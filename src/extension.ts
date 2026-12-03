// qt-graphkit for VS Code: the work items and materials of the repository you have open, kept
// by graphkit-core, the repository's sidecar, which this extension starts when none runs
// (qt-graphkit D21). qt-graphkit-app keeps the graph, the Python console, scripts and
// configuration. This extension never writes work item files itself.

import * as vscode from "vscode";
import { addSelection, chooseTarget, importFile, pasteClipboard } from "./capture";
import { Session } from "./session";
import { currentFile, focusOf, Node, openFile, PrivateDecorations, WorkItem, WorkItemsView } from "./workItems";

export function activate(ctx: vscode.ExtensionContext): void {
  const session = new Session(ctx.workspaceState);
  const view = new WorkItemsView(session);
  const tree = vscode.window.createTreeView("qtGraphkit.workItems", { treeDataProvider: view, showCollapseAll: true });
  const command = (name: string, fn: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(`qtGraphkit.${name}`, fn);
  ctx.subscriptions.push(
    session,
    tree,
    tree.onDidChangeSelection((e) => {
      const node = e.selection[0];
      if (node) {
        void session.focus(focusOf(node));
      }
    }),
    vscode.window.registerFileDecorationProvider(new PrivateDecorations()),
    command("openFile", (file: string) => openFile(file)),
    command("connect", async () => {
      await session.connect(false);
      view.refresh();
    }),
    command("refresh", () => view.refresh()),
    command("openWorkItem", () => openWorkItem(session)),
    command("chooseTarget", async () => {
      await chooseTarget(session, true);
      view.refresh();
    }),
    command("setTarget", async (node: Node) => {
      if (node?.kind === "item") {
        await session.setTarget(node.item.id);
        view.refresh();
      }
    }),
    command("openProvenance", async (node: Node) => {
      if (node?.kind === "material") {
        await vscode.window.showTextDocument(vscode.Uri.file(node.material.provenance_path), { preview: true });
      }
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

async function openWorkItem(session: Session): Promise<void> {
  const out = await session.tool<{ directory: string; items: WorkItem[] }>("list_work_items", {});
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
    await openFile(currentFile(pick.item));
  }
}
