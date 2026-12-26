const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { Disposable } = require("lumine");

describe("LumineUpdater", () => {
  let pack, workspaceElement;
  beforeEach(async () => {
    lumine.config.set("lumine-updater.checkForUpdatesOnLaunch", false);
    workspaceElement = lumine.views.getView(lumine.workspace);
    pack = await lumine.packages.activatePackage("lumine-updater");
    pack.mainModule.cache?.empty("last-update-check");
  });

  afterEach(async () => {
    pack.mainModule.cache?.empty("last-update-check");
    await lumine.packages.deactivatePackage("lumine-updater");
  });

  describe("when lumine-updater:check-for-update is triggered", () => {
    beforeEach(async (t) => {
      const checkForUpdatesResult = Promise.resolve();
      t.mock.method(pack.mainModule, "checkForUpdates", () => checkForUpdatesResult);
    });
    it("triggers a manual update check in the command's window", () => {
      lumine.commands.dispatch(workspaceElement, "lumine-updater:check-for-update");
      assert.deepEqual(
        pack.mainModule.checkForUpdates.mock.calls.map((call) => call.arguments),
        [
          [
            {
              manual: true,
              window: lumine.workspace.getMainWindow(),
            },
          ],
        ],
      );
    });
  });

  describe("the manual update service", () => {
    let service, subscription, updater, destination;

    beforeEach(() => {
      updater = pack.mainModule;
      destination = { isDestroyed: () => false };
      subscription = lumine.packages.serviceHub.consume(
        "lumine-updater.check",
        "^1.0.0",
        (provider) => {
          service = provider;
          return new Disposable(() => {
            service = null;
          });
        },
      );
    });

    afterEach(() => subscription.dispose());

    it("reports an up-to-date release in the requested window after the lookup", async (t) => {
      let finish;
      const release = new Promise((resolve) => (finish = resolve));
      t.mock.method(updater, "findNewestRelease", () => release);
      const info = t.mock.method(lumine.notifications, "addInfo", () => {});

      const pending = service.checkForUpdates(destination);
      assert.equal(info.mock.callCount(), 0);
      finish(lumine.application.getVersion());
      await pending;

      assert.deepEqual(
        info.mock.calls.map((call) => call.arguments),
        [
          [
            "Lumine is already up to date.",
            {
              dismissable: true,
              window: destination,
            },
          ],
        ],
      );
    });

    it("warns about a failed lookup in the requested window", async (t) => {
      const findNewestReleaseFailure = new Error("Offline");
      t.mock.method(updater, "findNewestRelease", () => Promise.reject(findNewestReleaseFailure));
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});

      await service.checkForUpdates(destination);

      assert.deepEqual(
        warning.mock.calls.map((call) => call.arguments),
        [
          [
            "Unable to check for Lumine updates.",
            {
              detail: "Offline",
              dismissable: true,
              window: destination,
            },
          ],
        ],
      );
    });

    it("discards the lookup result when the requested window closes", async (t) => {
      let finish;
      const release = new Promise((resolve) => (finish = resolve));
      t.mock.method(updater, "findNewestRelease", () => release);
      const info = t.mock.method(lumine.notifications, "addInfo", () => {});
      const destroyed = t.mock.method(destination, "isDestroyed", () => false);

      const pending = service.checkForUpdates(destination);
      destroyed.mock.mockImplementation(() => true);
      finish(lumine.application.getVersion());
      await pending;

      assert.equal(info.mock.callCount(), 0);
    });

    it("withdraws the service and aborts its pending lookup on deactivation", async (t) => {
      let signal;
      const find = t.mock.method(updater, "findNewestRelease", (options) => {
        signal = options.signal;
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        );
      });
      const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      const retired = service;
      const pending = retired.checkForUpdates(destination);

      await lumine.packages.deactivatePackage("lumine-updater");
      assert.equal(service, null);
      assert.equal(signal.aborted, true);
      await assert.doesNotReject(pending);
      await assert.doesNotReject(retired.checkForUpdates(destination));
      assert.equal(find.mock.callCount(), 1);
      assert.equal(warning.mock.callCount(), 0);
    });
  });

  describe("when the remote version is greater than ours", () => {
    beforeEach((t) => {
      t.mock.method(lumine.application, "getVersion", () => "1.0.0");
      t.mock.method(pack.mainModule, "findNewestRelease", () => {
        return "2.0.0";
      });
      t.mock.method(pack.mainModule, "notifyAboutUpdate");
      t.mock.method(pack.mainModule, "notifyAboutCurrent");
    });

    afterEach(() => {
      pack.mainModule.notifyAboutUpdate.mock.resetCalls();
      pack.mainModule.notifyAboutCurrent.mock.resetCalls();
    });

    it("signals that the user should update", async () => {
      await lumine.commands.dispatch(workspaceElement, "lumine-updater:check-for-update");
      assert.ok(
        pack.mainModule.notifyAboutUpdate.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["2.0.0"]),
        ),
      );
      assert.equal(pack.mainModule.notifyAboutCurrent.mock.callCount(), 0);
    });
  });

  describe("when the remote version is equal to ours", () => {
    beforeEach((t) => {
      t.mock.method(lumine.application, "getVersion", () => "1.0.5");
      t.mock.method(pack.mainModule, "findNewestRelease", () => {
        return "1.0.5";
      });
      t.mock.method(pack.mainModule, "notifyAboutUpdate", () => {});
      t.mock.method(pack.mainModule, "notifyAboutCurrent", () => {});
    });

    it("takes no action", async () => {
      await lumine.commands.dispatch(workspaceElement, "lumine-updater:check-for-update");
      assert.equal(pack.mainModule.notifyAboutUpdate.mock.callCount(), 0);
      assert.ok(
        pack.mainModule.notifyAboutCurrent.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["1.0.5", true, lumine.workspace.getMainWindow()]),
        ),
      );
    });
  });

  describe("when no full release has been published", () => {
    let updater, info, warning;

    beforeEach((t) => {
      updater = pack.mainModule;
      t.mock.method(updater, "findNewestRelease", async () => "0.0.0");
      info = t.mock.method(lumine.notifications, "addInfo", () => {});
      warning = t.mock.method(lumine.notifications, "addWarning", () => {});
    });

    it("keeps an automatic check quiet", async () => {
      await assert.doesNotReject(updater.checkForUpdates());
      assert.equal(updater.findNewestRelease.mock.callCount(), 1);
      assert.equal(info.mock.callCount(), 0);
      assert.equal(warning.mock.callCount(), 0);
      assert.equal(updater.notification, null);
    });

    it("reports a manual check as current without a warning", async () => {
      await assert.doesNotReject(updater.checkForUpdates({ manual: true }));
      assert.equal(updater.findNewestRelease.mock.callCount(), 1);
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
      assert.equal(warning.mock.callCount(), 0);
      assert.equal(updater.notification, null);
    });
  });

  describe("when the release lookup fails", () => {
    let updater, info, warning, log;

    beforeEach((t) => {
      updater = pack.mainModule;
      const findNewestReleaseFailure2 = new Error("Offline");
      t.mock.method(updater, "findNewestRelease", () => Promise.reject(findNewestReleaseFailure2));
      info = t.mock.method(lumine.notifications, "addInfo", () => {});
      warning = t.mock.method(lumine.notifications, "addWarning", () => {});
      log = t.mock.method(console, "warn", () => {});
    });

    it("silently completes an automatic check without changing the cached release", async (t) => {
      const write = t.mock.method(updater.cache, "setCacheItem", () => {});
      await assert.doesNotReject(updater.checkForUpdates());
      assert.equal(info.mock.callCount(), 0);
      assert.equal(warning.mock.callCount(), 0);
      assert.equal(log.mock.callCount(), 0);
      assert.equal(write.mock.callCount(), 0);
    });

    it("reports a failed manual command once without logging or claiming the editor is current", async (t) => {
      const check = t.mock.method(updater, "checkForUpdates");
      lumine.commands.dispatch(workspaceElement, "lumine-updater:check-for-update");
      await assert.doesNotReject(check.mock.calls.at(-1).result);
      assert.equal(info.mock.callCount(), 0);
      assert.deepEqual(
        warning.mock.calls.map((call) => call.arguments),
        [
          [
            "Unable to check for Lumine updates.",
            {
              detail: "Offline",
              dismissable: true,
              window: lumine.workspace.getMainWindow(),
            },
          ],
        ],
      );
      assert.equal(log.mock.callCount(), 0);
    });
  });

  it("silently completes a failed launch check scheduled while the window is idle", async (t) => {
    await lumine.packages.deactivatePackage("lumine-updater");
    const idle = t.mock.method(window, "requestIdleCallback", () => 0);
    t.mock.method(window, "cancelIdleCallback", () => {});
    lumine.config.set("lumine-updater.checkForUpdatesOnLaunch", true);
    pack = await lumine.packages.activatePackage("lumine-updater");
    const updater = pack.mainModule;
    const findNewestReleaseFailure3 = new Error("Connection timed out");
    t.mock.method(updater, "findNewestRelease", () => Promise.reject(findNewestReleaseFailure3));
    const warning = t.mock.method(lumine.notifications, "addWarning", () => {});
    const log = t.mock.method(console, "warn", () => {});
    await assert.doesNotReject(idle.mock.calls.at(-1).arguments[0]());
    assert.equal(warning.mock.callCount(), 0);
    assert.equal(log.mock.callCount(), 0);
  });

  describe("when the user tells us to ignore until the next version", () => {
    let latestVersion = "1.0.6";
    beforeEach((t) => {
      t.mock.method(lumine.application, "getVersion", () => "1.0.5");
      t.mock.method(pack.mainModule, "findNewestRelease", () => {
        return latestVersion;
      });
      t.mock.method(pack.mainModule, "notifyAboutUpdate");
      t.mock.method(pack.mainModule, "notifyAboutCurrent");
    });

    it("subsequent checks do not result in notifications", async () => {
      await lumine.commands.dispatch(workspaceElement, "lumine-updater:check-for-update");

      assert.ok(
        pack.mainModule.notifyAboutUpdate.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["1.0.6"]),
        ),
      );
      assert.equal(pack.mainModule.notifyAboutCurrent.mock.callCount(), 0);

      pack.mainModule.ignoreForThisVersion("1.0.6");
      // Calling the method directly here because eventually we'll want a
      // user-initiated check for updates to ignore this cache.
      await pack.mainModule.checkForUpdates();

      assert.equal(pack.mainModule.notifyAboutUpdate.mock.callCount(), 1);
      assert.equal(pack.mainModule.notifyAboutCurrent.mock.callCount(), 0);

      latestVersion = "1.0.7";

      await pack.mainModule.checkForUpdates();
      assert.ok(
        pack.mainModule.notifyAboutUpdate.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["1.0.7"]),
        ),
      );
      assert.equal(pack.mainModule.notifyAboutCurrent.mock.callCount(), 0);
    });
  });

  describe("pending checks and notifications", () => {
    let updater, cache;

    function deferred() {
      let resolve;
      const promise = new Promise((done) => {
        resolve = done;
      });
      return { promise, resolve };
    }

    beforeEach(() => {
      updater = pack.mainModule;
      cache = updater.cache;
      cache.empty(`installMethod.${lumine.application.getVersion()}`);
    });

    afterEach(() => cache.empty(`installMethod.${lumine.application.getVersion()}`));

    it("ignores a release response from a deactivated package", async (t) => {
      const response = deferred();
      const findNewestReleaseResult = response.promise;
      t.mock.method(updater, "findNewestRelease", () => findNewestReleaseResult);
      const notify = t.mock.method(updater, "notifyAboutUpdate");
      const pending = updater.checkForUpdates();
      await lumine.packages.deactivatePackage("lumine-updater");
      response.resolve("2.0.0");
      await assert.doesNotReject(pending);
      assert.equal(notify.mock.callCount(), 0);
    });

    it("keeps the newer check when release responses arrive out of order", async (t) => {
      const response = deferred();
      t.mock.method(
        updater,
        "findNewestRelease",
        (
          (values) => () =>
            values.shift()
        )([response.promise, Promise.resolve("3.0.0")]),
      );
      const notify = t.mock.method(updater, "notifyAboutUpdate", async () => {});
      const first = updater.checkForUpdates();
      await updater.checkForUpdates();
      response.resolve("2.0.0");
      await first;
      assert.deepEqual(
        notify.mock.calls.map((call) => call.arguments),
        [["3.0.0"]],
      );
    });

    it("honors a version dismissal made while its release request is pending", async (t) => {
      const response = deferred();
      const findNewestReleaseResult2 = response.promise;
      t.mock.method(updater, "findNewestRelease", () => findNewestReleaseResult2);
      const notify = t.mock.method(updater, "notifyAboutUpdate", async () => {});
      const pending = updater.checkForUpdates();
      updater.ignoreForThisVersion("2.0.0");
      response.resolve("2.0.0");
      await pending;
      assert.equal(notify.mock.callCount(), 0);
    });

    it("does not cache or notify after installation discovery outlives deactivation", async (t) => {
      const response = deferred();
      const findInstallMethodResult = response.promise;
      t.mock.method(updater, "findInstallMethod", () => findInstallMethodResult);
      const write = t.mock.method(cache, "setCacheItem");
      const info = t.mock.method(lumine.notifications, "addInfo", () => {});
      const pending = updater.notifyAboutUpdate("2.0.0");
      await lumine.packages.deactivatePackage("lumine-updater");
      response.resolve({ installMethod: "Manual Installation" });
      await assert.doesNotReject(pending);
      assert.equal(write.mock.callCount(), 0);
      assert.equal(info.mock.callCount(), 0);
    });

    it("honors a dismissal while installation discovery is pending", async (t) => {
      const response = deferred();
      const findInstallMethodResult2 = response.promise;
      t.mock.method(updater, "findInstallMethod", () => findInstallMethodResult2);
      const info = t.mock.method(lumine.notifications, "addInfo", () => {});
      const pending = updater.notifyAboutUpdate("2.0.0");
      updater.ignoreForThisVersion("2.0.0");
      response.resolve({ installMethod: "Manual Installation" });
      await pending;
      assert.equal(info.mock.callCount(), 0);
      assert.equal(cache.getCacheItem("last-update-check").shouldUpdate, false);
    });

    async function showUpdate(t, version) {
      cache.setCacheItem(`installMethod.${lumine.application.getVersion()}`, {
        installMethod: "Manual Installation",
      });
      t.mock.method(updater, "getNotificationText", () => "A release is available.");
      const info = t.mock.method(lumine.notifications, "addInfo");
      await updater.notifyAboutUpdate(version);
      return info.mock.calls.at(-1).result;
    }

    it("removes its notification and safely retires its buttons on deactivation", async (t) => {
      const notification = await showUpdate(t, "2.0.0");
      const click = { preventDefault() {} };
      const open = t.mock.method(lumine.shell, "openExternal", async () => {});
      await lumine.packages.deactivatePackage("lumine-updater");
      assert.equal(notification.isDismissed(), true);
      for (const button of notification.getOptions().buttons) {
        if (button) assert.doesNotThrow(() => button.onDidClick(click));
      }
      assert.equal(open.mock.callCount(), 0);
    });

    it("keeps the download URL bound to the release its notification describes", async (t) => {
      const notification = await showUpdate(t, "2.0.0");
      cache.setCacheItem("last-update-check", { latestVersion: "3.0.0", shouldUpdate: true });
      const open = t.mock.method(lumine.shell, "openExternal", async () => {});
      notification
        .getOptions()
        .buttons.at(-1)
        .onDidClick({ preventDefault() {} });
      assert.deepEqual(
        open.mock.calls.map((call) => call.arguments),
        [["https://github.com/lumine-code/lumine/releases/tag/2.0.0"]],
      );
    });

    it("retires a new notification when dismissing its predecessor deactivates the package", async (t) => {
      const first = await showUpdate(t, "2.0.0");
      first.onDidDismiss(() => updater.deactivate());
      await assert.doesNotReject(updater.notifyAboutUpdate("3.0.0"));
      const newest = lumine.notifications.addInfo.mock.calls.at(-1).result;
      assert.equal(first.isDismissed(), true);
      assert.equal(newest.isDismissed(), true);
      assert.equal(updater.notification, null);
    });

    it("removes owned notification cleanup after each dismissal", async (t) => {
      cache.setCacheItem(`installMethod.${lumine.application.getVersion()}`, {
        installMethod: "Manual Installation",
      });
      t.mock.method(updater, "getNotificationText", () => "A release is available.");
      const count = updater.disposables.disposables.size;
      await updater.notifyAboutUpdate("2.0.0");
      const first = updater.notification;
      await updater.notifyAboutUpdate("3.0.0");
      assert.equal(first.isDismissed(), true);
      assert.equal(updater.disposables.disposables.size, count + 1);
      updater.notification.dismiss();
      assert.equal(updater.notification, null);
      assert.equal(updater.disposables.disposables.size, count);
    });
  });
});
