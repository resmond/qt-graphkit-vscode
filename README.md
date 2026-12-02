# qt-graphkit-vscode

A VS Code extension for [qt-graphkit-app](https://github.com/resmond/qt-graphkit-app): the work
items and materials of the repository you have open, while qt-graphkit-app keeps the graph view,
the Python console, scripts and its configuration. The two talk over qt-graphkit-app's **editor
link**, a local socket that only your user can reach (protocol: qt-graphkit-app
`docs/editor-link.md`).

Early: version 0.0.1 connects and opens work items. Planned next:
- a Work Items tree (items, versions, materials with their provenance);
- capture commands:
  - **Add selection as material**: records the repository-relative path, the lines and the
    commit;
  - **Paste clipboard as material**, with its URL;
  - **Import file**;
- **Reveal in graph** and **Open in editor**;
- **Run in graphkit** for query parts.

## Use

1. Start qt-graphkit-app on the repository with the editor link open: `qt-graphkit-app
   --editor-link`, **Work items > Editor link**, or `editor_link = true` in its settings.
2. Open the repository in VS Code. The status bar shows **graphkit** when connected; click it
   to connect again.
3. Run **qt-graphkit: Open Work Item...** from the command palette.

The extension never writes work item files itself: every change goes through the app, which
keeps their format (immutable version files) and asks for approval where a model is involved.

## Build

Needs Node.js 20 or later and npm (`scripts/install-tools.sh` installs them on Debian or
Ubuntu). Then:

```
npm install
npm run check      # type-check
npm run build      # dist/extension.js
```

Press F5 in VS Code to try it in an Extension Development Host. `npm run smoke -- <repository>`
checks the link against a running app, without VS Code. `npm run package` makes a `.vsix`
(it fetches `@vscode/vsce` with npx).

## License

LGPL-2.1-or-later, like qt-graphkit.
