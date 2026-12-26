const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const findInstallChannel = require("../../src/find-install-channel.js");
const childProcess = require("child_process");
const fs = require("fs");

const COMMAND_CHANNELS = [
  {
    name: "Windows Chocolatey",
    check: findInstallChannel.windows_chocoInstalled,
    command: "choco",
    args: ["list", "--local-only"],
    output: "lumine 1.0.0",
  },
  {
    name: "Windows winget",
    check: findInstallChannel.windows_wingetInstalled,
    command: "winget",
    args: ["show", "Lumine"],
    output: "Lumine 1.0.0",
  },
  {
    name: "Linux/macOS Homebrew",
    check: findInstallChannel.linux_macos_homebrewInstalled,
    command: "brew",
    args: ["list", "lumine"],
    output: "/opt/homebrew/Caskroom/lumine/1.0.0",
  },
  {
    name: "Linux Deb-Get",
    check: findInstallChannel.linux_debGetInstalled,
    command: "deb-get",
    args: ["list", "--installed"],
    output: "lumine 1.0.0",
  },
];

describe("lumine-updater findInstallChannel", () => {
  for (const channel of COMMAND_CHANNELS) {
    describe(`${channel.name} install`, () => {
      let execFile;

      beforeEach((t) => {
        execFile = t.mock.method(childProcess, "execFile", () => {});
      });

      it("runs the package manager with separate arguments and a timeout", async () => {
        execFile.mock.mockImplementation((_command, _args, _options, callback) => {
          callback(null, channel.output);
        });

        assert.equal(await channel.check(), true);
        assert.equal(execFile.mock.callCount(), 1);
        const [command, args, options, callback] = execFile.mock.calls.at(-1).arguments;
        assert.equal(command, channel.command);
        assert.deepEqual(args, channel.args);
        assert.deepEqual(options, { shell: false, windowsHide: true, timeout: 10_000 });
        assert.equal(typeof callback, "function");
      });

      it("waits for the package manager to finish", async () => {
        let finish;
        let settled = false;
        execFile.mock.mockImplementation((_command, _args, _options, callback) => {
          finish = callback;
        });

        const result = channel.check().then((installed) => {
          settled = true;
          return installed;
        });
        await Promise.resolve();
        assert.equal(settled, false);

        finish(null, channel.output);
        assert.equal(await result, true);
      });

      for (const output of ["", "not-installed"]) {
        it(`returns false for ${output ? "unrelated" : "empty"} output`, async () => {
          execFile.mock.mockImplementation((_command, _args, _options, callback) => {
            callback(null, output);
          });

          assert.equal(await channel.check(), false);
        });
      }

      const failures = [
        { name: "a missing executable", details: { code: "ENOENT" } },
        { name: "a nonzero exit code", details: { code: 1 } },
        { name: "a timeout", details: { killed: true, signal: "SIGTERM" } },
      ];
      for (const failure of failures) {
        it(`returns false for ${failure.name}, even with matching output`, async () => {
          execFile.mock.mockImplementation((_command, _args, _options, callback) => {
            const error = Object.assign(new Error(failure.name), failure.details);
            callback(error, channel.output);
          });

          assert.equal(await channel.check(), false);
        });
      }
    });
  }

  describe("Linux Nix install", () => {
    let readdir;
    let chdir;
    let execFile;
    let originalCwd;
    let storeEntries;
    let storeError;

    beforeEach((t) => {
      const originalReaddir = fs.promises.readdir;
      storeEntries = [];
      storeError = null;
      readdir = t.mock.method(fs.promises, "readdir", (directory, ...args) => {
        if (directory !== "/nix/store") return originalReaddir(directory, ...args);
        return storeError ? Promise.reject(storeError) : Promise.resolve(storeEntries);
      });
      chdir = t.mock.method(process, "chdir", () => {});
      execFile = t.mock.method(childProcess, "execFile");
      originalCwd = process.cwd();
    });

    it("finds the action by its filename without changing cwd or spawning find", async () => {
      storeEntries = ["unrelated", "hash-lumine.nemo_action"];

      assert.equal(await findInstallChannel.linux_nixInstalled(), true);
      const storeCalls = readdir.mock.calls
        .map((call) => call.arguments)
        .filter(([directory]) => directory === "/nix/store");
      assert.deepEqual(storeCalls, [["/nix/store"]]);
      assert.equal(chdir.mock.callCount(), 0);
      assert.equal(execFile.mock.callCount(), 0);
      assert.equal(process.cwd(), originalCwd);
    });

    it("does not accept a name with characters after the action suffix", async () => {
      storeEntries = ["hash-lumine.nemo_action.backup"];

      assert.equal(await findInstallChannel.linux_nixInstalled(), false);
    });

    it("returns false when the store contains no matching action", async () => {
      storeEntries = ["hash-unrelated", "hash-lumine-1.0.0"];

      assert.equal(await findInstallChannel.linux_nixInstalled(), false);
    });

    for (const code of ["ENOENT", "EACCES"]) {
      it(`returns false when reading the store fails with ${code}`, async () => {
        storeError = Object.assign(new Error(code), { code });

        assert.equal(await findInstallChannel.linux_nixInstalled(), false);
        assert.equal(chdir.mock.callCount(), 0);
      });
    }
  });

  describe("Linux Flatpak install", () => {
    let originalFlatpakId;

    beforeEach(() => {
      originalFlatpakId = process.env.FLATPAK_ID;
    });

    afterEach(() => {
      if (originalFlatpakId === undefined) {
        delete process.env.FLATPAK_ID;
      } else {
        process.env.FLATPAK_ID = originalFlatpakId;
      }
    });

    it("returns false when FLATPAK_ID is absent", () => {
      delete process.env.FLATPAK_ID;
      assert.equal(findInstallChannel.linux_flatpakInstalled(), false);
    });

    it("returns false when FLATPAK_ID names another application", () => {
      process.env.FLATPAK_ID = "not-lumine";
      assert.equal(findInstallChannel.linux_flatpakInstalled(), false);
    });

    it("returns true when FLATPAK_ID names Lumine", () => {
      process.env.FLATPAK_ID = "io.github.lumine-code.lumine";
      assert.equal(findInstallChannel.linux_flatpakInstalled(), true);
    });
  });
});
