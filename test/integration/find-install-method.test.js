const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const findInstallMethod = require("../../src/find-install-method.js");

describe("find-install-method main", () => {
  const platform = process.platform;
  const arch = process.arch;

  it("reports the spec-mode install method, deferring to the release channel", async () => {
    // The lumine API cannot be mocked from a package, but a test run is by
    // definition in spec mode. A non-stable release channel (a -dev version)
    // outranks it, so derive the expectation instead of assuming one flavour.
    const expected =
      lumine.application.getReleaseChannel() !== "stable" ? "Custom Release Channel" : "Spec Mode";

    let method = await findInstallMethod();

    assert.equal(method.installMethod, expected);
    assert.equal(method.platform, platform);
    assert.equal(method.arch, arch);
  });
});
