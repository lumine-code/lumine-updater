const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const https = require("node:https");
const net = require("node:net");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const releaseRequest = require("../../src/release-request.js");

const repositoryUrl = "https://api.github.com/repos/lumine-code/lumine/releases";

function response({ status = 200, headers = {} } = {}) {
  return Object.assign(new PassThrough(), { statusCode: status, headers });
}

function mockResponses(t, ...responses) {
  let index = 0;
  return t.mock.method(https, "get", (_url, _options, callback) => {
    const request = new EventEmitter();
    queueMicrotask(() => callback(responses[index++]));
    return request;
  });
}

describe("lumine-updater release request", () => {
  it("uses Node HTTPS and reads UTF-8 JSON across response chunks", async (t) => {
    const incoming = response();
    const transport = mockResponses(t, incoming);
    const browserFetch = t.mock.method(global, "fetch", () => {});
    const signal = new AbortController().signal;
    const headers = { Accept: "application/vnd.github+json" };
    const pending = releaseRequest.fetch(repositoryUrl, { headers, signal });
    const body = Buffer.from('{"name":"Luminé"}');
    incoming.write(body.subarray(0, body.length - 3));
    incoming.end(body.subarray(body.length - 3));

    const result = await pending;
    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { name: "Luminé" });
    assert.equal(String(transport.mock.calls.at(0).arguments[0]), repositoryUrl);
    assert.deepEqual(transport.mock.calls.at(0).arguments[1], { headers, signal });
    assert.equal(browserFetch.mock.callCount(), 0);
  });

  it("returns unsuccessful HTTP status after consuming its response", async (t) => {
    const incoming = response({ status: 503 });
    mockResponses(t, incoming);
    const pending = releaseRequest.fetch(repositoryUrl);
    incoming.end('{"message":"Unavailable"}');

    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
    assert.equal(incoming.readableEnded, true);
    assert.deepEqual(await result.json(), { message: "Unavailable" });
  });

  it("rejects JSON parsing errors when the body is read", async (t) => {
    const incoming = response();
    mockResponses(t, incoming);
    const pending = releaseRequest.fetch(repositoryUrl);
    incoming.end("invalid JSON");

    const result = await pending;
    await assert.rejects(result.json(), SyntaxError);
  });

  it("rejects connection failures", async (t) => {
    const request = new EventEmitter();
    t.mock.method(https, "get", () => request);
    const pending = releaseRequest.fetch(repositoryUrl);
    request.emit("error", new Error("Offline"));

    await assert.rejects(pending, (error) => error instanceof Error && error.message === "Offline");
  });

  it("rejects when the response body cannot finish", async (t) => {
    const incoming = response();
    mockResponses(t, incoming);
    const pending = releaseRequest.fetch(repositoryUrl);
    await Promise.resolve();
    incoming.write("{");
    incoming.destroy(new Error("Connection closed"));

    await assert.rejects(
      pending,
      (error) => error instanceof Error && error.message === "Connection closed",
    );
  });

  it("follows relative HTTPS redirects and consumes their responses", async (t) => {
    const redirect = response({ status: 302, headers: { location: "releases/latest" } });
    const incoming = response();
    const transport = mockResponses(t, redirect, incoming);
    const signal = new AbortController().signal;
    const headers = { Accept: "application/vnd.github+json" };
    const pending = releaseRequest.fetch(repositoryUrl, { headers, signal });
    redirect.end("Redirecting");
    incoming.end('{"tag_name":"1.2.3"}');

    assert.deepEqual(await (await pending).json(), { tag_name: "1.2.3" });
    assert.equal(String(transport.mock.calls.at(-1).arguments[0]), `${repositoryUrl}/latest`);
    assert.deepEqual(transport.mock.calls.at(-1).arguments[1], { headers, signal });
    assert.equal(redirect.readableEnded, true);
  });

  it("rejects a redirect loop after five hops", async (t) => {
    const redirects = Array.from({ length: 6 }, () =>
      response({ status: 301, headers: { location: repositoryUrl } }),
    );
    const transport = mockResponses(t, ...redirects);
    const pending = releaseRequest.fetch(repositoryUrl);
    for (const redirect of redirects) redirect.end();

    await assert.rejects(
      pending,
      (error) => error instanceof Error && /redirect limit/.test(error.message),
    );
    assert.equal(transport.mock.callCount(), 6);
  });

  it("rejects redirects away from HTTPS", async (t) => {
    const redirect = response({ status: 302, headers: { location: "http://example.test/" } });
    const transport = mockResponses(t, redirect);
    const pending = releaseRequest.fetch(repositoryUrl);
    redirect.end();

    await assert.rejects(
      pending,
      (error) => error instanceof Error && /requires HTTPS/.test(error.message),
    );
    assert.equal(transport.mock.callCount(), 1);
  });

  it("does not connect when the check has already been cancelled", async (t) => {
    const transport = t.mock.method(https, "get", () => {});
    const signal = AbortSignal.abort();

    await assert.rejects(releaseRequest.fetch(repositoryUrl, { signal }));
    assert.equal(transport.mock.callCount(), 0);
  });

  it("observes cancellation after receiving the body and before parsing it", async (t) => {
    const incoming = response();
    mockResponses(t, incoming);
    const controller = new AbortController();
    const pending = releaseRequest.fetch(repositoryUrl, { signal: controller.signal });
    incoming.end("[]");
    const result = await pending;
    controller.abort();

    await assert.rejects(result.json());
  });

  it("cancels a real HTTPS connection before its TLS handshake finishes", async () => {
    const controller = new AbortController();
    let connection;
    const server = net.createServer((socket) => {
      connection = socket;
      controller.abort();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(2000)]);
      await assert.rejects(
        releaseRequest.fetch(`https://127.0.0.1:${server.address().port}/`, { signal }),
        (error) => error instanceof Error && /aborted/i.test(error.message),
      );
      assert.equal(controller.signal.aborted, true);
    } finally {
      connection?.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("times out a real HTTPS connection whose TLS handshake stalls", async () => {
    let connection;
    const server = net.createServer((socket) => {
      connection = socket;
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const signal = AbortSignal.timeout(100);
      await assert.rejects(
        releaseRequest.fetch(`https://127.0.0.1:${server.address().port}/`, { signal }),
        (error) => error instanceof Error && /aborted/i.test(error.message),
      );
      assert.equal(signal.aborted, true);
      assert.notEqual(connection, undefined);
    } finally {
      connection?.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
