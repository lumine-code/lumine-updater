const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const cache = require("../../src/cache.js");

describe("lumine-updater cache", () => {
  beforeEach(() => {});

  it("returns key for path", () => {
    let key = cache.cacheKeyForPath("test");
    assert.equal(key, "lumine-updater:test");
  });

  it("returns not expired properly according to date", () => {
    let expiry = cache.isItemExpired({ createdOn: Date.now() }, "some-key");
    assert.equal(expiry, false);
  });

  it("returns expired properly according to date", () => {
    let expiry = cache.isItemExpired({ createdOn: 0 }, "some-key");
    assert.equal(expiry, true);
  });

  it("returns not expired properly for last-update-check", () => {
    let expiry = cache.isItemExpired({ createdOn: 0 }, "last-update-check");
    assert.equal(expiry, false);
  });

  it("returns not expired if offline", (t) => {
    t.mock.getter(window.navigator, "onLine", () => false);

    let expiry = cache.isItemExpired({ createdOn: 0 }, "some-key");
    assert.equal(expiry, false);
  });
});
