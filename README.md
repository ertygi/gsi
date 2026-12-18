# GSI – Gani Script Injector

A script injector for Zen and Firefox. Write small JavaScript snippets and run them
on any website, automatically by URL or with one click from the toolbar. Includes a
community Script Store.

## Features

- Script list with a code editor (line numbers, Tab indent, ⌘S / Ctrl+S to save)
- Run **manually** from the toolbar popup, or **automatically** on matching pages
- Match and exclude patterns, run timing (start / end / idle), isolated or page context
- Enable and disable scripts from the popup; "New script for this site" shortcut
- Script Store: browse, read the code, install with one click, submit your own
- Import and export all scripts as JSON

## Try it in Zen

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…** and pick `src/manifest.json`
3. The dashboard opens. Click **Allow user scripts** so automatic scripts can run.

Or, with Node installed:

```bash
npm install
npm start        # launches Zen with the extension loaded in a temporary profile
```

## Development

```bash
npm run dev      # UI preview at http://127.0.0.1:8766 with a fake browser API
npm run lint     # Mozilla's add-on linter
npm run build    # dist/gsi-<version>.zip, ready to upload
```

Layout:

| Path | What |
| --- | --- |
| `src/manifest.json` | Manifest V3, Firefox 136+ |
| `src/lib.js` | Shared helpers: storage, match patterns, running scripts, store |
| `src/background.js` | Registers automatic scripts through the `userScripts` API |
| `src/dashboard.*` | Full-page editor, Script Store and settings |
| `src/popup.*` | Toolbar popup |
| `src/store/index.json` | Script Store catalogue (also bundled as an offline copy) |
| `dev/` | Preview server and mock API, not shipped |

## Script Store

The store is a single JSON file, `src/store/index.json`, served from this repository
on GitHub. The extension fetches it from `raw.githubusercontent.com` and falls back to
the bundled copy when offline.

People submit a script with the **Share** button, which opens a pre-filled GitHub
issue. A maintainer reviews the code and adds the entry to `index.json`. Nothing is
installed or run without the user clicking **Install**, and the code is shown first.

## Before publishing

- Zen users install extensions from [addons.mozilla.org](https://addons.mozilla.org/developers/).
  Run `npm run build` and upload the zip there. In the reviewer notes, explain that the
  add-on runs user-provided scripts through the `userScripts` API.

## License

[MIT](LICENSE)
