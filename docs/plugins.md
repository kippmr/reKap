# Plugins

A plugin adds destinations to the export menu of the editor: “Upload to …”, next to Copy to Clipboard, Save to Disk, Open With and Share…. Plugins are packages on npm. reKap finds, downloads and runs them itself: it needs no npm and no Node, and a plugin gets nothing of the system that it did not ask for.

[examples/plugin](../examples/plugin) is a complete plugin to start from.

## What a plugin is

A package with two files:

- `package.json`, with the keyword `rekap-plugin` (how reKap finds it on npm) and a `rekap` entry that says what the plugin offers and what it uses;
- one script, in plain JavaScript.

```json
{
  "name": "rekap-plugin-example",
  "version": "1.0.0",
  "description": "Uploads an export to example.com and copies its link",
  "keywords": ["rekap-plugin"],
  "files": ["plugin.js"],
  "rekap": {
    "apiVersion": 1,
    "title": "Example",
    "main": "plugin.js",
    "shareServices": [{"title": "Upload to Example", "formats": ["gif", "mp4", "webm", "apng"]}],
    "permissions": {"network": ["api.example.com"], "clipboard": true, "notifications": true},
    "config": {
      "token": {"title": "API token", "type": "string", "required": true}
    }
  }
}
```

| `rekap` key                 |                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `apiVersion`                | `1`. reKap does not install a plugin made for another version of the API.                                                          |
| `title`                     | The name of the plugin in the Preferences. Defaults to the name of the package.                                                    |
| `main`                      | The script, a `.js` file of the package. Defaults to `plugin.js`.                                                                  |
| `shareServices`             | What the plugin adds to the export menu: a `title` each, and the `formats` it takes (`gif`, `mp4`, `webm`, `apng`, `av1`, `hevc`). |
| `permissions.network`       | The hosts the plugin sends requests to: `api.example.com`, or `*.example.com` for every host under example.com.                    |
| `permissions.clipboard`     | `true` when the plugin puts text on the clipboard.                                                                                 |
| `permissions.notifications` | `true` when the plugin shows notifications.                                                                                        |
| `config`                    | The settings of the plugin, a schema per key (see below).                                                                          |

The menu is built from package.json alone: the script only runs when someone exports with one of its share services.

## The script

```js
module.exports = {
  shareServices: [
    {
      title: 'Upload to Example',
      async action(context) {
        const response = await context.request({
          url: 'https://api.example.com/v1/uploads',
          method: 'POST',
          headers: {authorization: `Bearer ${context.config.get('token')}`},
          form: {file: context.file},
        });

        if (!response.ok) {
          throw new Error(`example.com answered ${response.status}`);
        }

        context.copyToClipboard(response.json().url);
      },
    },
  ],
};
```

`action` runs once the export is converted. The export is completed when the promise it returns resolves, and failed with the message of what it throws.

The script runs in JavaScriptCore, in a context of its own for each export. It has the JavaScript language, `setTimeout`, `clearTimeout` and `console.log` (which writes to the log of reKap), and `context`. There is no `require`, no `fetch`, no file system and no `process`: a plugin with dependencies bundles them into its one script before publishing (`esbuild plugin-source.js --bundle --format=cjs --outfile=plugin.js`).

### `context`

|                                                                |                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `format`, `prettyFormat`                                       | `'gif'` and `'GIF'`, `'hevc'` and `'MP4 (H265)'`, …                                              |
| `fileName`                                                     | A name for the file, with its extension.                                                         |
| `file`                                                         | Stands for the exported file in a request. The script cannot read the file or learn where it is. |
| `config.get(key)`, `config.has(key)`, `config.set(key, value)` | The settings of the plugin.                                                                      |
| `request(options)`                                             | Sends an HTTP request, see below.                                                                |
| `setProgress(text, fraction)`                                  | What the Exports window shows; `fraction` from 0 to 1, or left out.                              |
| `copyToClipboard(text)`                                        | Needs `permissions.clipboard`.                                                                   |
| `notify(text)`                                                 | Needs `permissions.notifications`.                                                               |

### Requests

```js
const response = await context.request({url, method, headers, body});
const response = await context.request({url, method, headers, form, fileName});
```

- `url` is `https` and on a host of `permissions.network`. Anything else is refused, and so is a redirect to anywhere else.
- `body` is text, an object (sent as JSON), or `context.file` to send the export as the body.
- `form` sends `multipart/form-data`: a field per key, with `context.file` as the value of the one that is the file. `fileName` names the file (it defaults to `context.fileName`).
- The answer has `status`, `ok` (a status from 200 to 299), `headers` (names in lower case), `body` (text) and `json()`. A status like 404 is an answer, not an error.
- While the export is being sent, reKap shows the progress of the upload itself.
- Requests carry no cookies and nothing is kept between exports. An export that is canceled cancels its requests.

## Settings

Each key of `config` is a setting, shown in the settings sheet of the plugin (the gear next to it in the Preferences):

```json
"config": {
	"token": {"title": "API token", "description": "From your account page", "type": "string", "required": true},
	"private": {"title": "Private uploads", "type": "boolean", "default": true},
	"quality": {"title": "Quality", "enum": ["low", "high"], "default": "high"},
	"tint": {"title": "Tint", "customType": "hexColor"}
}
```

`type` is `string`, `number` or `boolean`; `enum` makes a menu of options; `customType` is `hexColor` or `keyboardShortcut`. A share service of a plugin with a `required` setting that is empty opens the settings instead of running. The values are stored in `plugin-config.json` in the data folder of reKap, as plain text.

## Installing

Preferences → Plugins → Discover lists the packages on npm with the keyword `rekap-plugin`. Installing one downloads the latest version from the registry, checks it against the checksum the registry lists, and unpacks it into `plugins/<name>` in the data folder of reKap. No script of the package runs at that point and its dependencies are not installed.

`REKAP_PLUGIN_REGISTRY` in the environment of reKap makes it use another registry (a mirror, or one of your own).

## Writing one

Link the folder of your plugin into the plugins folder (Preferences → Plugins → Open the plugins folder), under the name of the package (`@scope/name` as `@scope+name`):

```sh
ln -s ~/code/rekap-plugin-example ~/Library/Application\ Support/reKap/plugins/rekap-plugin-example
```

The plugin is listed when the Preferences are opened again, and the script is read anew for every export. Publish with `npm publish` when it works.

## What a plugin cannot do

- Edit the recording, or change how reKap records: plugins are share services only.
- Reach a host it did not declare, the file system, other apps, or the clipboard and notifications without declaring them.
- Run anything at install time.

A script is not stopped when it takes long: one that never finishes keeps its export “in progress” until the export is canceled.
