// qt-graphkit for VS Code: work with a running qt-graphkit-app from the repository you have open.
// This first version connects, shows the link in the status bar, and lists and opens work items.
// Material capture follows (see README). All writes go through the app; this extension never
// writes work item files itself.

import * as path from "path";
import * as vscode from "vscode";
import { forDirectory, LinkClient } from "./link";

let link: LinkClient | undefined;
let status: vscode.StatusBarItem;
let log: vscode.OutputChannel;

export function activate(ctx: vscode.ExtensionContext): void {
  log = vscode.window.createOutputChannel("qt-graphkit");
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = "qtGraphkit.connect";
  showStatus();
  status.show();
  ctx.subscriptions.push(
    log,
    status,
    vscode.commands.registerCommand("qtGraphkit.connect", () => connect(false)),
    vscode.commands.registerCommand("qtGraphkit.openWorkItem", openWorkItem),
    { dispose: () => link?.close() },
  );
  void connect(true);
}

export function deactivate(): void {
  link?.close();
}

function repository(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function showStatus(): void {
  if (link) {
    status.text = "$(type-hierarchy) graphkit";
    status.tooltip = `Connected to qt-graphkit-app (pid ${link.instance.pid})\n${String(link.hello.work_items_dir)}`;
  } else {
    status.text = "$(debug-disconnect) graphkit";
    status.tooltip = "Not connected: click to connect to a qt-graphkit-app open on this repository";
  }
}

async function connect(quiet: boolean): Promise<LinkClient | undefined> {
  const repo = repository();
  if (!repo) {
    if (!quiet) {
      void vscode.window.showWarningMessage("qt-graphkit: open a repository folder first.");
    }
    return undefined;
  }
  const inst = forDirectory(repo);
  if (!inst) {
    if (!quiet) {
      void vscode.window.showWarningMessage(
        "qt-graphkit: no qt-graphkit-app with the editor link open on this repository. " +
          "Start it with --editor-link, or turn on Work items > Editor link.",
      );
    }
    link = undefined;
    showStatus();
    return undefined;
  }
  if (link && link.instance.pid === inst.pid) {
    return link;
  }
  link?.close();
  try {
    link = await LinkClient.connect(inst);
  } catch (e) {
    link = undefined;
    showStatus();
    if (!quiet) {
      void vscode.window.showErrorMessage(`qt-graphkit: cannot connect: ${(e as Error).message}`);
    }
    return undefined;
  }
  link.on("notification", (method: string, params: unknown) => {
    log.appendLine(`${new Date().toISOString()} ${method} ${JSON.stringify(params ?? {})}`);
  });
  link.on("close", () => {
    link = undefined;
    showStatus();
    log.appendLine("the app closed the link");
  });
  log.appendLine(`connected to qt-graphkit-app pid ${inst.pid}: ${String(link.hello.work_items_dir)}`);
  showStatus();
  return link;
}

interface WorkItemSummary {
  id: string;
  title: string;
  status: string;
  versions: string[];
  updated: string;
}

async function openWorkItem(): Promise<void> {
  const l = await connect(false);
  if (!l) {
    return;
  }
  const out = await l.tool("list_work_items", {});
  if (out.is_error) {
    void vscode.window.showErrorMessage(`qt-graphkit: ${out.content}`);
    return;
  }
  const data = JSON.parse(out.content) as { directory: string; items: WorkItemSummary[] };
  if (data.items.length === 0) {
    void vscode.window.showInformationMessage(`qt-graphkit: no work items in ${data.directory}`);
    return;
  }
  const pick = await vscode.window.showQuickPick(
    data.items.map((i) => ({
      label: i.title,
      description: i.status,
      detail: `${i.id} · ${i.versions.length} version(s) · ${i.updated}`,
      item: i,
    })),
    { placeHolder: "Open a work item's latest version" },
  );
  if (!pick) {
    return;
  }
  const latest = pick.item.versions[pick.item.versions.length - 1];
  const file = path.join(data.directory, pick.item.id, `${latest}.md`);
  await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
}
