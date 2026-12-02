# qt-graphkit-vscode

A VS Code extension for [qt-graphkit-app](https://github.com/resmond/qt-graphkit-app): the work
items and materials of the repository you have open, while qt-graphkit-app keeps the graph view,
the Python console, scripts and its configuration. The two talk over qt-graphkit-app's **editor
link**, a local socket that only your user can reach (protocol: qt-graphkit-app
`docs/editor-link.md`).

Version 0.0.2:
- **Work Items** view in the Explorer: work items, each with its charter (intent and
  background, rarely revised), its iterations (where things stand, newest first) and its
  materials. Hovering over a material shows its summary, why it was kept and its origin.
  Clicking opens it. The view refreshes when the app reports a change.
- **Target work item:** where new materials go. Right-click a work item to set it, or use
  the target button on the view.
- **Keep Selection as Material** (editor context menu): whole lines, recorded with the
  repository-relative path, the lines and the commit, and a note when the file has uncommitted
  or unsaved changes.
- **Keep Clipboard as Material...** (button on the view): for a forum post or a web page, with
  its URL.
- **Keep File as Material** (Explorer context menu): text files, and FreeCAD documents kept as
  they are.

Each capture asks for a title, a short label for the tree, a type, why it is kept and a
one-line summary. Materials are private (out of git) until shared in the app.

In the view, materials are sorted into folders (Test cases, Issues & PRs, Notes, Code...). A
row shows the label, or the title without a leading "Issue #N:", and the issue or pull request
number from its URL. A red dot at the end of the row marks a private material. The in-app Claude can label existing
materials with `annotate_materials`. Markdown opens in its preview; set
`qtGraphkit.openMarkdownAs` to `source` to open it as text instead.

Selecting a row tells the app what you are looking at, so in Claude Code (connected to the app
through its MCP bridge, `qt-graphkit-mcp`) you can say "read the selected material" and Claude
finds it with the `editor_focus` tool.

Planned: Reveal in graph / Open in editor, and Run in graphkit for query parts.

## Use

1. Start qt-graphkit-app on the repository with the editor link open: `qt-graphkit-app
   --editor-link`, **Work items > Editor link**, or `editor_link = true` in its settings.
2. Open the repository in VS Code. The status bar shows **graphkit** when connected; click it
   to connect again.
3. Use the **Work Items** view in the Explorer, or **qt-graphkit: Open Work Item...** in the
   command palette.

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
