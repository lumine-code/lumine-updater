const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const findNewestRelease = require("../../src/find-newest-release.js");
const releaseRequest = require("../../src/release-request.js");

const repositoryUrl = "https://api.github.com/repos/lumine-code/lumine";

function fetchReturning({ ok = true, status = 200, body }) {
  return Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
  });
}

function fetchLatest(t, body) {
  return t.mock.method(
    releaseRequest,
    "fetch",
    (
      (values) => () =>
        values.shift()
    )([
      fetchReturning({ body: [{ tag_name: "1.0.0", prerelease: false, draft: false }] }),
      fetchReturning({ body }),
    ]),
  );
}

describe("lumine-updater findNewestRelease", () => {
  it("requests the full release designated latest by GitHub after finding a full release", async (t) => {
    const request = fetchLatest(t, { tag_name: "1.2.3", prerelease: false, draft: false });

    assert.equal(await findNewestRelease(), "1.2.3");
    assert.deepEqual(
      request.mock.calls.map((call) => call.arguments).map(([url]) => url),
      [`${repositoryUrl}/releases?per_page=100&page=1`, `${repositoryUrl}/releases/latest`],
    );
  });

  it("returns the sentinel without requesting /latest when the repository has no releases", async (t) => {
    const fetchResult = fetchReturning({ body: [] });
    const request = t.mock.method(releaseRequest, "fetch", () => fetchResult);

    assert.equal(await findNewestRelease(), "0.0.0");
    assert.equal(request.mock.callCount(), 1);
    assert.equal(
      request.mock.calls.at(0).arguments[0],
      `${repositoryUrl}/releases?per_page=100&page=1`,
    );
  });

  it("does not turn an unavailable repository into the no-release sentinel", async (t) => {
    const fetchResult2 = fetchReturning({ ok: false, status: 404, body: {} });
    const request = t.mock.method(releaseRequest, "fetch", () => fetchResult2);
    await assert.rejects(
      findNewestRelease(),
      (error) => error instanceof Error && /release lookup.*404/.test(error.message),
    );
    assert.equal(request.mock.callCount(), 1);
  });

  it("observes cancellation while the release list request is pending", async (t) => {
    const controller = new AbortController();
    let finish;
    const request = t.mock.method(
      releaseRequest,
      "fetch",
      () => new Promise((reply) => (finish = reply)),
    );
    const pending = findNewestRelease({ signal: controller.signal });
    controller.abort();
    finish({ ok: true, json: () => Promise.resolve([]) });
    await assert.rejects(pending);
    assert.equal(request.mock.callCount(), 1);
  });

  for (const flag of ["draft", "prerelease"]) {
    it(`returns the sentinel without requesting /latest when only ${flag} releases exist`, async (t) => {
      const fetchResult3 = fetchReturning({ body: [{ tag_name: "2.0.0-beta.1", [flag]: true }] });
      const request = t.mock.method(releaseRequest, "fetch", () => fetchResult3);
      assert.equal(await findNewestRelease(), "0.0.0");
      assert.equal(request.mock.callCount(), 1);
    });

    it(`rejects an unexpected ${flag} returned as the full latest release`, async (t) => {
      fetchLatest(t, { tag_name: "2.0.0-beta.1", [flag]: true });
      await assert.rejects(
        findNewestRelease(),
        (error) => error instanceof Error && /full release/.test(error.message),
      );
    });
  }

  it("finds a full release beyond the first page of prereleases", async (t) => {
    const request = t.mock.method(
      releaseRequest,
      "fetch",
      (
        (values) => () =>
          values.shift()
      )([
        fetchReturning({ body: Array.from({ length: 100 }, () => ({ prerelease: true })) }),
        fetchReturning({ body: [{ tag_name: "1.0.0" }] }),
        fetchReturning({ body: { tag_name: "1.2.3" } }),
      ]),
    );
    assert.equal(await findNewestRelease(), "1.2.3");
    assert.deepEqual(
      request.mock.calls.map((call) => call.arguments).map(([url]) => url),
      [
        `${repositoryUrl}/releases?per_page=100&page=1`,
        `${repositoryUrl}/releases?per_page=100&page=2`,
        `${repositoryUrl}/releases/latest`,
      ],
    );
  });

  it("returns the sentinel when every page contains only prereleases", async (t) => {
    const request = t.mock.method(
      releaseRequest,
      "fetch",
      (
        (values) => () =>
          values.shift()
      )([
        fetchReturning({ body: Array.from({ length: 100 }, () => ({ prerelease: true })) }),
        fetchReturning({ body: [] }),
      ]),
    );
    assert.equal(await findNewestRelease(), "0.0.0");
    assert.equal(request.mock.callCount(), 2);
    assert.equal(
      request.mock.calls.at(-1).arguments[0],
      `${repositoryUrl}/releases?per_page=100&page=2`,
    );
  });

  for (const tag_name of ["", undefined, 123]) {
    it(`rejects a latest release with invalid tag ${String(tag_name)}`, async (t) => {
      fetchLatest(t, { tag_name });
      await assert.rejects(
        findNewestRelease(),
        (error) => error instanceof Error && /tag name/.test(error.message),
      );
    });
  }

  it("accepts the designated full release independently of build or backport chronology", async (t) => {
    const request = t.mock.method(
      releaseRequest,
      "fetch",
      (
        (values) => () =>
          values.shift()
      )([
        fetchReturning({ body: [{ tag_name: "v1.3.0" }, { tag_name: "v1.2.1" }] }),
        fetchReturning({
          body: {
            tag_name: "v1.2.1",
            created_at: "2025-01-01T00:00:00Z",
            published_at: "2026-10-08T00:00:00Z",
          },
        }),
      ]),
    );
    assert.equal(await findNewestRelease(), "v1.2.1");
    assert.equal(request.mock.callCount(), 2);
  });

  for (const body of [null, {}, [null], ["1.2.3"]]) {
    it(`rejects a malformed release list ${JSON.stringify(body)}`, async (t) => {
      const fetchResult4 = fetchReturning({ body });
      const request = t.mock.method(releaseRequest, "fetch", () => fetchResult4);
      await assert.rejects(
        findNewestRelease(),
        (error) => error instanceof Error && /invalid release list/.test(error.message),
      );
      assert.equal(request.mock.callCount(), 1);
    });
  }

  it("rejects a malformed latest release", async (t) => {
    fetchLatest(t, null);
    await assert.rejects(
      findNewestRelease(),
      (error) => error instanceof Error && /invalid full release/.test(error.message),
    );
  });

  it("rejects when the request fails", async (t) => {
    t.mock.method(releaseRequest, "fetch", () => Promise.reject(new Error("network failure")));

    await assert.rejects(
      findNewestRelease(),
      (error) => error instanceof Error && error.message === "network failure",
    );
  });

  it("rejects an unsuccessful release list HTTP response", async (t) => {
    const fetchResult5 = fetchReturning({ ok: false, status: 503, body: [] });
    t.mock.method(releaseRequest, "fetch", () => fetchResult5);
    await assert.rejects(
      findNewestRelease(),
      (error) => error instanceof Error && /503/.test(error.message),
    );
  });

  it("rejects an unsuccessful latest release HTTP response", async (t) => {
    t.mock.method(
      releaseRequest,
      "fetch",
      (
        (values) => () =>
          values.shift()
      )([
        fetchReturning({ body: [{ tag_name: "1.0.0" }] }),
        fetchReturning({ ok: false, status: 503, body: {} }),
      ]),
    );
    await assert.rejects(
      findNewestRelease(),
      (error) => error instanceof Error && /503/.test(error.message),
    );
  });

  it("does not request a release when cancellation happened before the read", async (t) => {
    const fetch = t.mock.method(releaseRequest, "fetch", () => {});
    const signal = AbortSignal.abort();
    await assert.rejects(findNewestRelease({ signal }));
    assert.equal(fetch.mock.callCount(), 0);
  });

  it("observes cancellation while the release list body is being read", async (t) => {
    let finish;
    const controller = new AbortController();
    const fetchResult6 = {
      ok: true,
      json: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    };
    const request = t.mock.method(releaseRequest, "fetch", async () => fetchResult6);
    const pending = findNewestRelease({ signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    finish(Array.from({ length: 100 }, () => ({ prerelease: true })));
    await assert.rejects(pending);
    assert.equal(request.mock.callCount(), 1);
  });

  it("observes cancellation while the latest release body is being read", async (t) => {
    let finish;
    const controller = new AbortController();
    const entered = new Promise((resolve) => {
      t.mock.method(
        releaseRequest,
        "fetch",
        (
          (values) => () =>
            values.shift()
        )([
          fetchReturning({ body: [{ tag_name: "1.0.0" }] }),
          Promise.resolve({
            ok: true,
            json: () =>
              new Promise((reply) => {
                finish = reply;
                resolve();
              }),
          }),
        ]),
      );
    });
    const pending = findNewestRelease({ signal: controller.signal });
    await entered;
    controller.abort();
    finish({ tag_name: "2.0.0" });
    await assert.rejects(pending);
  });
});
