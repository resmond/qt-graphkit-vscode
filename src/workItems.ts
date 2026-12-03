// The Work Items view (Explorer): work items, then each one's charter, its iterations and its
// materials sorted into folders by category. Read through the app's tools; files are opened at
// the paths the app gives.

import * as path from "path";
import * as vscode from "vscode";
import { Session } from "./session";

export interface WorkItem {
  id: string;
  title: string;
  status: string;
  charter: string; // charter-v1-0c4e
  charter_path: string;
  charters: string[];
  iterations: string[]; // oldest first
  iteration_paths: string[];
  updated: string;
}

/** The file a work item opens to: its latest iteration, else its charter. */
export function currentFile(item: WorkItem): string {
  return item.iteration_paths[item.iteration_paths.length - 1] ?? item.charter_path;
}

export interface Material {
  material: string;
  title: string;
  label?: string;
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

/** The folders materials are sorted into, in the order shown. */
const CATEGORIES = [
  { key: "tests", label: "Test cases", icon: "beaker" },
  { key: "issues", label: "Issues & PRs", icon: "issues" },
  { key: "sources", label: "Excerpts & pages", icon: "book" },
  { key: "notes", label: "Notes", icon: "note" },
  { key: "code", label: "Code", icon: "code" },
  { key: "logs", label: "Logs", icon: "output" },
  { key: "files", label: "Files", icon: "file" },
] as const;
type Category = (typeof CATEGORIES)[number]["key"];

export type Node =
  | { kind: "item"; item: WorkItem }
  | { kind: "charter"; item: WorkItem }
  | { kind: "group"; item: WorkItem; group: "iterations" | "materials" }
  | { kind: "iteration"; item: WorkItem; name: string; path: string; latest: boolean }
  | { kind: "category"; item: WorkItem; category: Category; materials: Material[] }
  | { kind: "material"; item: WorkItem; material: Material }
  | { kind: "message"; text: string };

/** The issue or pull request a material came from: "#31390", or undefined. */
export function issueNumber(m: Material): { number: string; pull: boolean } | undefined {
  const hit = /\/(issues|pull)\/(\d+)/.exec(m.origin?.url ?? "");
  return hit ? { number: `#${hit[2]}`, pull: hit[1] === "pull" } : undefined;
}

export function category(m: Material): Category {
  if (m.type === "test-case") {
    return "tests";
  }
  if (issueNumber(m) && ["excerpt", "web-page", "literature", "note", "feature-request"].includes(m.type)) {
    return "issues";
  }
  switch (m.type) {
    case "excerpt":
    case "web-page":
    case "literature":
      return "sources";
    case "note":
    case "feature-request":
      return "notes";
    case "code":
      return "code";
    case "log":
      return "logs";
    default:
      return "files";
  }
}

/** The short name shown: the label, or the title without "Issue #N:", "#N test case:" and the like. */
export function shortName(m: Material): string {
  if (m.label?.trim()) {
    return m.label.trim();
  }
  const trimmed = m.title
    .replace(/^(?:open\s+)?(?:issue|pr|pull request)?\s*#\d+\s*(?:\([^)]*\))?\s*(?:test case)?\s*:\s*/i, "")
    .trim();
  return trimmed || m.title;
}

/** What a row is, for the app's editor_focus tool. */
export function focusOf(node: Node): Record<string, string | undefined> {
  switch (node.kind) {
    case "item":
      return { work_item: node.item.id, kind: "work item", title: node.item.title };
    case "charter":
      return { work_item: node.item.id, kind: "charter", file: node.item.charter, path: node.item.charter_path };
    case "iteration":
      return { work_item: node.item.id, kind: "iteration", file: node.name, path: node.path };
    case "material":
      return {
        work_item: node.item.id,
        material: node.material.material,
        kind: `material (${node.material.type})`,
        title: node.material.title,
        path: node.material.path,
      };
    case "group":
    case "category":
      return { work_item: node.item.id, kind: node.kind === "category" ? `materials: ${node.category}` : node.group };
    default:
      return {};
  }
}

/** The scheme of the URIs given to material rows, so the decoration provider can mark them. */
export const MATERIAL_SCHEME = "qt-graphkit-material";

/** A red dot at the end of a private material's row (VS Code's way of marking file states). */
export class PrivateDecorations implements vscode.FileDecorationProvider {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme !== MATERIAL_SCHEME || uri.query !== "private") {
      return undefined;
    }
    // an emoji badge keeps its own colour; a decoration colour would tint the name as well
    return new vscode.FileDecoration("🔴", "Private: kept out of git");
  }
}

/** Open a file the way the settings say: Markdown in its preview (default) or as text. */
export function openCommand(file: string): vscode.Command {
  return { command: "qtGraphkit.openFile", title: "Open", arguments: [file] };
}

export async function openFile(file: string): Promise<void> {
  const uri = vscode.Uri.file(file);
  const preview = vscode.workspace.getConfiguration("qtGraphkit").get<string>("openMarkdownAs", "preview") === "preview";
  if (preview && file.toLowerCase().endsWith(".md")) {
    await vscode.commands.executeCommand("markdown.showPreview", uri);
  } else {
    await vscode.commands.executeCommand("vscode.open", uri);
  }
}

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
        const why = this.session.lastError || "graphkit-core is not running";
        return [{ kind: "message", text: `Not connected: ${why}` }];
      }
      const out = await this.session.tool<{ items: WorkItem[] }>("list_work_items", {}, true);
      const items = out?.items ?? [];
      return items.length
        ? items.map((item) => ({ kind: "item", item }))
        : [{ kind: "message", text: "No work items in this repository yet" }];
    }
    if (node.kind === "item") {
      return [
        { kind: "charter", item: node.item },
        { kind: "group", item: node.item, group: "iterations" },
        { kind: "group", item: node.item, group: "materials" },
      ];
    }
    if (node.kind === "group" && node.group === "iterations") {
      const its = node.item.iterations;
      if (!its.length) {
        return [{ kind: "message", text: "No iterations yet" }];
      }
      return its
        .map((name, i) => ({
          kind: "iteration" as const,
          item: node.item,
          name,
          path: node.item.iteration_paths[i],
          latest: i === its.length - 1,
        }))
        .reverse(); // newest first
    }
    if (node.kind === "group" && node.group === "materials") {
      const out = await this.session.tool<{ materials: Material[] }>("list_materials", { id: node.item.id }, true);
      const mats = out?.materials ?? [];
      if (!mats.length) {
        return [{ kind: "message", text: "No materials yet" }];
      }
      return CATEGORIES.map((c) => ({
        kind: "category" as const,
        item: node.item,
        category: c.key,
        materials: mats.filter((m) => category(m) === c.key),
      })).filter((c) => c.materials.length > 0);
    }
    if (node.kind === "category") {
      return [...node.materials]
        .sort((a, b) => shortName(a).localeCompare(shortName(b), undefined, { numeric: true }))
        .map((material) => ({ kind: "material", item: node.item, material }));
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
        t.tooltip = `${node.item.id}\n${node.item.iterations.length} iteration(s), updated ${node.item.updated}` +
          (target ? "\nNew materials go here" : "\nRight-click: Set as Target for new materials");
        t.iconPath = new vscode.ThemeIcon(target ? "target" : "checklist");
        t.contextValue = "workItem";
        t.id = `item:${node.item.id}`;
        return t;
      }
      case "charter": {
        const revisions = node.item.charters.length;
        const t = new vscode.TreeItem("Charter", C.None);
        t.description = revisions > 1 ? `v${revisions}` : "";
        t.iconPath = new vscode.ThemeIcon("milestone");
        t.tooltip = `${node.item.charter}: title, intent, background, related work\n${node.item.charter_path}`;
        t.command = openCommand(node.item.charter_path);
        t.id = `charter:${node.item.id}`;
        return t;
      }
      case "group": {
        const iterations = node.group === "iterations";
        const t = new vscode.TreeItem(iterations ? "Iterations" : "Materials", C.Collapsed);
        t.description = iterations ? `${node.item.iterations.length}` : "";
        t.iconPath = new vscode.ThemeIcon(iterations ? "history" : "library");
        t.id = `${node.group}:${node.item.id}`;
        return t;
      }
      case "iteration": {
        const t = new vscode.TreeItem(node.name, C.None);
        t.description = node.latest ? "latest" : "";
        t.iconPath = new vscode.ThemeIcon("markdown");
        t.command = openCommand(node.path);
        t.tooltip = node.path;
        return t;
      }
      case "category": {
        const c = CATEGORIES.find((x) => x.key === node.category)!;
        const t = new vscode.TreeItem(c.label, C.Collapsed);
        const hidden = node.materials.filter((m) => !m.shared).length;
        t.description = `${node.materials.length}` + (hidden ? ` · ${hidden} private` : "");
        t.iconPath = new vscode.ThemeIcon(c.icon);
        t.id = `category:${node.item.id}:${node.category}`;
        return t;
      }
      case "material": {
        const m = node.material;
        const issue = issueNumber(m);
        const t = new vscode.TreeItem(shortName(m), C.None);
        t.description = issue?.number ?? "";
        t.iconPath = new vscode.ThemeIcon(materialIcon(m, issue?.pull));
        t.resourceUri = vscode.Uri.from({ scheme: MATERIAL_SCHEME, path: `/${m.material}`, query: m.shared ? "" : "private" });
        t.tooltip = materialTooltip(m);
        // a native file (FreeCAD document) opens as its provenance: VS Code cannot show it
        t.command = openCommand(m.native ? m.provenance_path : m.path);
        t.contextValue = "material";
        t.id = `material:${node.item.id}:${m.material}`;
        return t;
      }
    }
  }
}

function materialIcon(m: Material, pull: boolean | undefined): string {
  if (m.native) {
    return "file-binary";
  }
  if (m.type === "test-case") {
    return "beaker";
  }
  if (pull !== undefined && category(m) === "issues") {
    return pull ? "git-pull-request" : "issues";
  }
  return CATEGORIES.find((c) => c.key === category(m))!.icon;
}

function materialTooltip(m: Material): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = false; // material text comes from outside: no command links
  md.appendMarkdown(`**${escape(m.title)}**\n\n${escape(m.type)} · ${m.shared ? "shared" : "private"}\n\n`);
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
