# lumine-updater.check

Requests a manual Lumine update check from another package.

|             |                                                   |
| ----------- | ------------------------------------------------- |
| Version     | `1.0.0`                                           |
| Provided by | A package's `provideLumineUpdaterCheck()` method. |
| Consumed by | Packages that offer a manual update action.       |
| Owner       | Lumine Updater.                                   |

## Registration

```json
{
  "consumedServices": {
    "lumine-updater.check": {
      "versions": { "^1.0.0": "consumeLumineUpdaterCheck" }
    }
  }
}
```

## Contract

```ts
type LumineUpdaterCheck = {
  checkForUpdates(window?: EditorWindow): Promise<void>;
};
```

Pass the action's presentation window so the result appears there even if focus moves while the request runs. Omitting the window uses the main window. The provider reports a newer release, confirms that Lumine is current, or displays a warning if the request fails.

## Minimal example

```js
const { Disposable } = require("lumine");

module.exports = {
  consumeLumineUpdaterCheck(service) {
    this.updater = service;
    return new Disposable(() => {
      if (this.updater === service) this.updater = null;
    });
  },

  async checkForUpdates(event) {
    const window = lumine.workspace.getWindowForElement(event.currentTarget);
    await this.updater?.checkForUpdates(window ?? undefined);
  },
};
```

## Behavior

A manual check can show a newer release that the user previously dismissed. Starting another check supersedes the pending request. If the supplied window closes during the request, its result is discarded.

## Teardown

The consumer releases its service reference when its provider edge disappears. Deactivating the updater cancels the pending check and retires the published service.

## Versioning

Providers declare `1.0.0` and consumers declare `^1.0.0`.
