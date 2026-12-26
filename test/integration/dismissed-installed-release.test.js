const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Dismissed releases after installing an update", () => {
  let updater, cache, installKey, info;

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      t.mock.method(lumine.shell, method, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    lumine.config.set("lumine-updater.checkForUpdatesOnLaunch", false);
    updater = (await lumine.packages.activatePackage("lumine-updater")).mainModule;
    cache = updater.cache;
    installKey = `installMethod.${lumine.application.getVersion()}`;
    cache.empty("last-update-check");
    cache.setCacheItem(installKey, { installMethod: "Manual Installation" });
    info = t.mock.method(lumine.notifications, "addInfo");
  });

  afterEach(async () => {
    cache.empty("last-update-check");
    cache.empty(installKey);
    if (lumine.packages.isPackageLoaded("lumine-updater")) {
      await lumine.packages.deactivatePackage("lumine-updater");
      await lumine.packages.unloadPackage("lumine-updater");
    }
  });

  it("reports the installed release as current even if it was dismissed earlier", async (t) => {
    const installed = lumine.application.getVersion();
    updater.ignoreForThisVersion(installed);
    t.mock.method(updater, "findNewestRelease", async () => installed);
    await updater.checkForUpdates({ manual: true });
    assert.deepEqual(
      info.mock.calls.map((call) => call.arguments),
      [
        [
          "Lumine is already up to date.",
          {
            dismissable: true,
            window: undefined,
          },
        ],
      ],
    );
    assert.equal(updater.notification, null);
  });

  it("lets a manual service check show a dismissed newer release in the requested window", async (t) => {
    const window = lumine.workspace.getMainWindow();
    updater.ignoreForThisVersion("999.0.0");
    t.mock.method(updater, "findNewestRelease", async () => "999.0.0");
    await updater.provideLumineUpdaterCheck().checkForUpdates(window);
    assert.equal(info.mock.calls.at(-1).arguments[0], "An update for Lumine is available.");
    assert.equal(updater.notification.getOptions().window, window);
    assert.ok(updater.notification.getOptions().description.includes("999.0.0"));
  });

  it("keeps an automatic check quiet for a dismissed release that is newer", async (t) => {
    updater.ignoreForThisVersion("999.0.0");
    t.mock.method(updater, "findNewestRelease", async () => "999.0.0");
    await updater.checkForUpdates();
    assert.equal(info.mock.callCount(), 0);
    assert.equal(updater.notification, null);
  });
});
