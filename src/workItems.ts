// The Work Items view (Explorer): work items, then their versions and materials. Read through
// the app's tools; files are opened at the paths the app gives.

import * as path from "path";
import * as vscode from "vscode";
import { Session } from "./session";

export interface WorkItem {
  id: string;
  title: string;
  status: string;
  versions: string[];
  paths: string[];
  updated: string;
}

export interface Material {
  material: string;
  title: string;
  type: string;
  summary: string;
  why: string;
  origin: Record<string, string>;
  captured: string;
  shared: boolean;
  anchors: string[];
  path: string;
  provenance_path: string;
  native: boolean;
}

export type Node =
  | { kind: "item"; item: WorkItem }
  | { kind: "group"; item: WorkItem; group: "versions" | "materials" }
  | { kind: "version"; item: WorkItem; name: string; path: string }
  | { kind: "material"; item: WorkItem; material: Material }
  | { kind: "message"; text: string };

export class WorkItemsView implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly session: Session) {
    session.onChanged(() => this.refresh());
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!node) {
      if (!(await this.session.connect(true))) {
        return [{ kind: "message", text: "Not connected: start qt-graphkit-app with the editor link" }];
      }
      const out = await this.session.tool<{ items: WorkItem[] }>("list_work_items", {}, true);
      const items = out?.items ?? [];
      return items.length
        ? items.map((item) => ({ kind: "item", item }))
        : [{ kind: "message", text: "No work items in this repository yet" }];
    }
    if (node.kind === "item") {
      return [
        { kind: "group", item: node.item, group: "versions" },
        { kind: "group", item: node.item, group: "materials" },
      ];
    }
    if (node.kind === "group" && node.group === "versions") {
      return node.item.versions
        .map((name, i) => ({ kind: "version" as const, item: node.item, name, path: node.item.paths[i] }))
        .reverse(); // newest first
    }
    if (node.kind === "group" && node.group === "materials") {
      const out = await this.session.tool<{ materials: Material[] }>("list_materials", { id: node.item.id }, true);
      const mats = out?.materials ?? [];
      return mats.length
        ? mats.map((material) => ({ kind: "material", item: node.item, material }))
        : [{ kind: "message", text: "No materials yet" }];
    }
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const C = vscode.TreeItemCollapsibleState;
    switch (node.kind) {
      case "message": {
        const t = new vscode.TreeItem(node.text, C.None);
        t.iconPath = new vscode.ThemeIcon("info");
        return t;
      }
      case "item": {
        const target = this.session.target === node.item.id;
        const t = new vscode.TreeItem(node.item.title, C.Collapsed);
        t.description = node.item.status + (target ? " · target" : "");
        t.tooltip = `${node.item.id}\n${node.item.versions.length} version(s), updated ${node.item.updated}` +
          (target ? "\nNew materials go here" : "\nRight-click: Set as Target for new materials");
        t.iconPath = new vscode.ThemeIcon(target ? "target" : "checklist");
        t.contextValue = "workItem";
        t.id = `item:${node.item.id}`;
        return t;
      }
      case "group": {
        const label = node.group === "versions" ? `Versions (${node.item.versions.length})` : "Materials";
        const t = new vscode.TreeItem(label, C.Collapsed);
        t.iconPath = new vscode.ThemeIcon(node.group === "versions" ? "versions" : "library");
        t.id = `${node.group}:${node.item.id}`;
        return t;
      }
      case "version": {
        const t = new vscode.TreeItem(node.name, C.None);
        t.iconPath = new vscode.ThemeIcon("markdown");
        t.command = { command: "vscode.open", title: "Open", arguments: [vscode.Uri.file(node.path)] };
        t.tooltip = node.path;
        return t;
      }
      case "material": {
        const m = node.material;
        const t = new vscode.TreeItem(m.title, C.None);
        t.description = `${m.type}${m.shared ? "" : " · private"}`;
        t.iconPath = new vscode.ThemeIcon(m.native ? "file-binary" : "note");
        t.tooltip = materialTooltip(m);
        // a native file (FreeCAD document) opens as its provenance: VS Code cannot show it
        const open = m.native ? m.provenance_path : m.path;
        t.command = { command: "vscode.open", title: "Open", arguments: [vscode.Uri.file(open)] };
        t.contextValue = "material";
        t.id = `material:${node.item.id}:${m.material}`;
        return t;
      }
    }
  }
}

function materialTooltip(m: Material): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = false; // material text comes from outside: no command links
  md.appendMarkdown(`**${escape(m.title)}** (${escape(m.type)}${m.shared ? ", shared" : ", private"})\n\n`);
  if (m.summary) {
    md.appendMarkdown(`${escape(m.summary)}\n\n`);
  }
  if (m.why) {
    md.appendMarkdown(`*Why:* ${escape(m.why)}\n\n`);
  }
  const origin = Object.entries(m.origin ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
  if (origin) {
    md.appendMarkdown(`*Origin:* ${escape(origin)}\n\n`);
  }
  md.appendMarkdown(`*Captured:* ${escape(m.captured)} · ${escape(path.basename(m.path))}`);
  return md;
}

function escape(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");
}
