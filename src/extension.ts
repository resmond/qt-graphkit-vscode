// qt-graphkit for VS Code: the work items and materials of the repository you have open, kept
// by graphkit-core, the repository's sidecar, which this extension starts when none runs
// (qt-graphkit D21). The core describes the Work Items and Job Builder views and the capture
// questions as data; this extension draws them and passes on what the person does (proposal B,
// B3 and B4). It never writes work item files itself. qt-graphkit-app keeps the graph, the Python console, scripts
// and configuration.

import * as vscode from "vscode";
import { addSelection, chooseTarget, importFile, pasteClipboard } from "./capture";
import { FormView } from "./render/formView";
import { DescribedTree, Row } from "./render/tree";
import { Session } from "./session";

export function activate(ctx: vscode.ExtensionContext): void {
  const session = new Session(ctx.workspaceState);
  const view = new DescribedTree(session, "workItems");
  const tree = vscode.window.createTreeView("qtGraphkit.workItems", { treeDataProvider: view, showCollapseAll: true });
  const builder = new DescribedTree(session, "builder");
  const builderTree = vscode.window.createTreeView("qtGraphkit.builder", { treeDataProvider: builder });
  // the builder says when the graph is there to show its nodes and fill node ids (B5)
  const graphShown = () => (builderTree.description = session.graph ? "graph open" : "");
  // the perspective the graph shows and the saved ones; Show in Graph asks the app (D25 step 5)
  const perspectives = new DescribedTree(session, "perspectives");
  const perspectivesTree = vscode.window.createTreeView("qtGraphkit.perspectives", { treeDataProvider: perspectives });
  const formView = new FormView(session);
  builder.formView = formView;
  // a command on a row goes to the view that drew it (from a menu), else the focused view's selection
  const owner = (row?: Row): [DescribedTree, Row | undefined] => {
    if (row) {
      return [builder.owns(row) ? builder : perspectives.owns(row) ? perspectives : view, row];
    }
    if (perspectivesTree.visible && perspectivesTree.selection[0]) {
      return [perspectives, perspectivesTree.selection[0]];
    }
    return builderTree.visible && builderTree.selection[0] ? [builder, builderTree.selection[0]] : [view, tree.selection[0]];
  };
  const command = (name: string, fn: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(`qtGraphkit.${name}`, fn);
  ctx.subscriptions.push(
    session,
    tree,
    builderTree,
    perspectivesTree,
    session.onChanged(graphShown),
    formView,
    vscode.window.registerWebviewViewProvider(FormView.id, formView),
    tree.onDidChangeSelection((e) => void view.select(e.selection[0])),
    builderTree.onDidChangeSelection((e) => void builder.select(e.selection[0])),
    perspectivesTree.onDidChangeSelection((e) => void perspectives.select(e.selection[0])),
    vscode.window.registerFileDecorationProvider(view),
    command("openFile", (file: string, as?: string) => openFile(file, as)),
    command("connect", async () => {
      await session.connect(false);
      view.refresh();
      builder.refresh();
      perspectives.refresh();
    }),
    command("refresh", () => {
      view.refresh();
      builder.refresh();
      perspectives.refresh();
    }),
    command("openWorkItem", () => openWorkItem(session)),
    command("chooseTarget", () => chooseTarget(session)),
    command("nodeActions", (row?: Row) => {
      const [panel, r] = owner(row);
      return panel.runAction(r);
    }),
    command("editNode", (row?: Row) => {
      const [panel, r] = owner(row);
      return panel.edit(r);
    }),
    command("addSelection", () => addSelection(session)),
    command("pasteClipboard", () => pasteClipboard(session)),
    command("importFile", (uri?: vscode.Uri) => importFile(session, uri)),
  );
  void session.connect(true);
}

export function deactivate(): void {
  // the Session is disposed with the extension's subscriptions
}

/** Open a file: Markdown in its preview or as text (qtGraphkit.openMarkdownAs), unless the
 *  core asks for text (a material's provenance). */
async function openFile(file: string, as?: string): Promise<void> {
  const uri = vscode.Uri.file(file);
  const preview =
    as !== "text" && vscode.workspace.getConfiguration("qtGraphkit").get<string>("openMarkdownAs", "preview") === "preview";
  if (preview && file.toLowerCase().endsWith(".md")) {
    await vscode.commands.executeCommand("markdown.showPreview", uri);
  } else {
    await vscode.commands.executeCommand("vscode.open", uri, { preview: as === "text" });
  }
}

interface ListedItem {
  id: string;
  title: string;
  status: string;
  charter_path: string;
  iterations: string[];
  iteration_paths: string[];
  updated: string;
}

/** Pick a work item and open its latest iteration (else its charter). */
async function openWorkItem(session: Session): Promise<void> {
  const out = await session.tool<{ directory: string; items: ListedItem[] }>("list_work_items", {});
  if (!out) {
    return;
  }
  if (out.items.length === 0) {
    void vscode.window.showInformationMessage(`qt-graphkit: no work items in ${out.directory}`);
    return;
  }
  const pick = await vscode.window.showQuickPick(
    out.items.map((i) => ({
      label: i.title,
      description: i.status,
      detail: `${i.id} · ${i.iterations.length} iteration(s) · ${i.updated}`,
      item: i,
    })),
    { placeHolder: "Open a work item's latest iteration" },
  );
  if (pick) {
    await openFile(pick.item.iteration_paths[pick.item.iteration_paths.length - 1] ?? pick.item.charter_path);
  }
}
