# qt-graphkit-vscode

A VS Code extension for the work items and materials of the repository you have open. They
are kept by [graphkit-core](https://github.com/resmond/graphkit-core), the repository's sidecar,
which the extension starts when none is running. [qt-graphkit-app](https://github.com/resmond/qt-graphkit-app)
keeps the graph view, the Python console, scripts and its configuration. All of them talk over
the **editor link**: a local socket that only your user can reach (protocol: qt-graphkit-app
`docs/editor-link.md`, decisions D18 and D21 in qt-graphkit).

Version 0.0.8:
- **Work Items** view in the Explorer: work items, each with its charter (intent and
  background, rarely revised), its iterations (where things stand, newest first) and its
  materials. Hovering over a material shows its summary, why it was kept and its origin.
  Clicking opens it. The view refreshes when graphkit-core reports a change.
- **Target work item:** where new materials go, kept by graphkit-core, so every window on the
  repository and Claude see the same one. Right-click a work item and choose **Actions... >
  Set as Target**, or use the target button on the view. With no target, a capture asks first.
- **Keep Selection as Material** (editor context menu): whole lines, recorded with the
  repository-relative path, the lines and the commit, and a note when the file has uncommitted
  or unsaved changes.
- **Keep Clipboard as Material...** (button on the view): for a forum post or a web page, with
  its URL.
- **Keep File as Material** (Explorer context menu): text files, and FreeCAD documents kept as
  they are.

Each capture asks for a title, a short label for the tree, a type, why it is kept and a
one-line summary. Materials are private (out of git) until shared.

In the view, materials are sorted into folders (Test cases, Issues & PRs, Notes, Code...). A
row shows the label, or the title without a leading "Issue #N:", and the issue or pull request
number from its URL. A red dot at the end of the row marks a private material. The in-app Claude can label existing
materials with `annotate_materials`. Markdown opens in its preview; set
`qtGraphkit.openMarkdownAs` to `source` to open it as text instead.

Since 0.0.8 the extension holds no knowledge of work items. graphkit-core describes the view's
rows (label, icon, tooltip, what a click opens, the actions on offer) and the capture questions
with their defaults, and the extension draws them: one input box or list per question. The
answers go back to the core, which checks them and writes (proposal B, step B3). It needs a
graphkit-core with these methods; an older one is reported in the view.

The **Job Builder** view (0.0.9, proposal B step B4) shows the job being built for a work item
as a tree: the job, its intent, selection, traversal passes, context, task and runs. Each row
shows its state (empty, filled, problem) and what is set; its tooltip says what is wrong or
missing. Select a row to see its values in **Job Builder: Values**, below it: all of
the row's fields on one page, set with **Set** (0.0.10). A row with one field asks it in a list
when clicked. A row's **Actions...** adds or removes traversal passes and saves the job. If
Claude or another window changes the row while you edit, the page says so; **Set** keeps their
changes to the fields you did not touch, and refuses if you both changed the same one. Open a job from a work item's **Actions... > Open
in Job Builder**. graphkit-core holds the job and its rules: every window on the repository,
and Claude Code through the bridge (`read_job_draft`, `fill_job_step`), see the same one, and
only you save it. The named queries and relationship types offered come from the job's source
in your source config, read without connecting.

**With qt-graphkit-app open** on the repository (its editor link on), graphkit-core shows the
job in its graph (0.0.11, proposal B step B5): selecting Selection runs the job's named query
there and selects its sample; a pass shows where it stops; Pilot shows its targets. **Pick in
Graph...** on those rows asks you to select nodes in the app; its **Done** fills the row's node
ids. The Job Builder view says "graph open" while this works. Without the app nothing changes:
type the node ids instead.

Selecting a row tells graphkit-core what you are looking at; the core passes it on to
qt-graphkit-app when it is open. What you select in the app's graph is passed to the core too. So in Claude Code, connected through the MCP bridge `qt-graphkit-mcp`, you can say "read the
selected material" and Claude finds it with the `editor_focus` tool.

The **Perspectives** view (0.0.12, perspectives step 5) lists the perspectives saved in the
repository's work items folder (`perspectives/`); a click opens the file. With qt-graphkit-app
open, it starts with the one the graph shows now, and a saved one's **Actions... > Show in
Graph** shows it there. Claude, in the app's chat or through the bridge, changes how the graph
is shown and saves it (`save_perspective`, which you approve); the core writes the file.

Planned: Reveal in graph / Open in editor, and Run in graphkit for query parts.

## Use

1. Install graphkit-core in a Python environment (3.11 or later), for example the one
   qt-graphkit-app uses. If its `graphkit-core` command is not on your PATH, set
   **qtGraphkit.coreCommand** to its full path, e.g. `<environment>/bin/graphkit-core`.
2. Open the repository in VS Code. The extension starts graphkit-core for it, or connects to the
   one already running: one per repository, shared by every window and by Claude Code's bridge.
   It stops by itself about 10 s after the last of them leaves. The status bar shows **graphkit**
   when connected; click it to connect again.
3. Use the **Work Items** view in the Explorer, or **qt-graphkit: Open Work Item...** in the
   command palette.
4. For the graph, start qt-graphkit-app on the repository with its editor link open
   (`qt-graphkit-app --editor-link`).

The extension never writes work item files itself: every change goes through graphkit-core,
which keeps their format (immutable version files).

## Build

Needs Node.js 20 or later and npm (`scripts/install-tools.sh` installs them on Debian or
Ubuntu). Then:

```
npm install
npm run check      # type-check
npm run build      # dist/extension.js
```

Press F5 in VS Code to try it in an Extension Development Host. `npm run smoke -- <repository> [<graphkit-core command>]`
starts or finds graphkit-core for the repository and calls it, as the extension does, without
VS Code: it prints the session, the first rows of the Work Items view, the Job Builder's tree
and a capture form, and writes nothing. `npm run package` makes a `.vsix`
(it fetches `@vscode/vsce` with npx).

## License

LGPL-2.1-or-later, like qt-graphkit.
