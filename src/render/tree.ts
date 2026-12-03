// A tree view drawn from graphkit-core's description of a panel (describe.tree, proposal B3).
// It knows nothing of what the rows are: the core gives each row's label, icon, tooltip, the
// file or form a click opens, a decoration and the actions on offer, and decides what each
// action does and what a form's values mean.

import * as vscode from "vscode";
import type { Session } from "../session";
import { askForm, DescribedForm } from "./form";
import type { FormView } from "./formView";

export interface DescribedAction {
  id: string;
  label: string;
  confirm?: string;
}

export interface DescribedNode {
  id: string;
  label: string;
  description?: string;
  icon?: string;
  tooltip?: string; // Markdown; text from people and the web is escaped by the core
  state?: "empty" | "filled" | "problem";
  open?: string;
  form?: string; // a click asks for this form: describe.form {form, facts: {panel, node}}
  decoration?: { badge: string; tooltip: string };
  actions?: DescribedAction[];
  children?: DescribedNode[];
  lazy?: boolean;
  expanded?: boolean;
}

/** A row that is not the core's: "Not connected...". */
interface LocalRow {
  local: true;
  text: string;
}
export type Row = DescribedNode | LocalRow;

function isLocal(row: Row): row is LocalRow {
  return (row as LocalRow).local === true;
}

/** The scheme of the URIs given to decorated rows, so the decoration provider finds them. */
const SCHEME = "qt-graphkit-node";

const STATE_ICONS: Record<string, string> = { empty: "circle-large-outline", filled: "pass", problem: "warning" };

export class DescribedTree implements vscode.TreeDataProvider<Row>, vscode.FileDecorationProvider {
  private readonly changed = new vscode.EventEmitter<Row | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly decorationsChanged = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.decorationsChanged.event;
  private readonly decorations = new Map<string, vscode.FileDecoration>();
  private readonly rows = new WeakSet<object>();
  /** Where this view's forms with several fields are drawn (the Job Builder's); without it,
   *  every form is asked with quick picks. */
  formView?: FormView;

  constructor(
    private readonly session: Session,
    readonly panel: string,
  ) {
    session.onChanged(() => this.refresh());
  }

  refresh(): void {
    this.changed.fire(undefined);
  }

  async getChildren(row?: Row): Promise<Row[]> {
    if (row && isLocal(row)) {
      return [];
    }
    if (row && !row.lazy) {
      return row.children ?? [];
    }
    if (!(await this.session.connect(true))) {
      return row ? [] : [{ local: true, text: `Not connected: ${this.session.lastError || "graphkit-core is not running"}` }];
    }
    const out = await this.session.describe<{ nodes: DescribedNode[] }>("describe.tree", {
      panel: this.panel,
      ...(row ? { node: row.id } : {}),
    });
    return out?.nodes ?? [];
  }

  /** Whether this view drew ``row`` (commands on rows find their view by it). */
  owns(row: Row | undefined): boolean {
    return !!row && this.rows.has(row);
  }

  getTreeItem(row: Row): vscode.TreeItem {
    this.rows.add(row);
    const C = vscode.TreeItemCollapsibleState;
    if (isLocal(row)) {
      const t = new vscode.TreeItem(row.text, C.None);
      t.iconPath = new vscode.ThemeIcon("info");
      return t;
    }
    const branch = row.lazy || (row.children?.length ?? 0) > 0;
    const t = new vscode.TreeItem(row.label, branch ? (row.expanded ? C.Expanded : C.Collapsed) : C.None);
    t.id = `${this.panel}:${row.id}`;
    t.description = row.description;
    const icon = row.icon || (row.state ? STATE_ICONS[row.state] : "");
    if (icon) {
      t.iconPath = new vscode.ThemeIcon(icon, row.state === "problem" ? new vscode.ThemeColor("problemsWarningIcon.foreground") : undefined);
    }
    if (row.tooltip) {
      const md = new vscode.MarkdownString(row.tooltip);
      md.isTrusted = false; // no command links
      t.tooltip = md;
    }
    if (row.open) {
      t.command = { command: "qtGraphkit.openFile", title: "Open", arguments: [row.open] };
    } else if (row.form) {
      t.command = { command: "qtGraphkit.editNode", title: "Edit", arguments: [row] };
    }
    if (row.decoration) {
      const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${this.panel}/${row.id}` });
      this.decorations.set(uri.toString(), new vscode.FileDecoration(row.decoration.badge, row.decoration.tooltip));
      t.resourceUri = uri;
    }
    // menus pick their rows by these words (package.json, "viewItem =~")
    t.contextValue = [row.actions?.length ? "actions" : "", row.form ? "form" : ""].filter(Boolean).join(" ") || undefined;
    return t;
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    return uri.scheme === SCHEME ? this.decorations.get(uri.toString()) : undefined;
  }

  /** Ask which of a row's actions to do, then ask the core to do it. */
  async runAction(row: Row | undefined): Promise<void> {
    if (!row || isLocal(row) || !row.actions?.length) {
      return;
    }
    const pick = await vscode.window.showQuickPick(
      row.actions.map((a) => ({ label: a.label, action: a })),
      { placeHolder: row.label },
    );
    if (!pick) {
      return;
    }
    if (pick.action.confirm) {
      const ok = await vscode.window.showWarningMessage(pick.action.confirm, { modal: true }, pick.action.label);
      if (ok !== pick.action.label) {
        return;
      }
    }
    const out = await this.session.describe<{ open?: string; as?: string; message?: string; show?: string }>("events.action", {
      panel: this.panel,
      node: row.id,
      action: pick.action.id,
    });
    if (out?.open) {
      await vscode.commands.executeCommand("qtGraphkit.openFile", out.open, out.as);
    }
    if (out?.show) {
      await vscode.commands.executeCommand(`qtGraphkit.${out.show}.focus`);
    }
    if (out?.message) {
      void vscode.window.showInformationMessage(`qt-graphkit: ${out.message}`);
    }
  }

  /** Ask for a row's form, then send the values; the core checks and applies them. */
  async edit(row: Row | undefined): Promise<void> {
    if (!row || isLocal(row) || !row.form) {
      return;
    }
    const form = await this.session.describe<DescribedForm>("describe.form", {
      form: row.form,
      facts: { panel: this.panel, node: row.id },
    });
    if (!form) {
      return;
    }
    if (this.formView && form.fields.filter((f) => f.kind !== "readonly").length > 1) {
      await this.formView.show(this.panel, row.id, row.form, true); // all fields on one page
      return;
    }
    const values = await askForm(form);
    if (!values) {
      return;
    }
    const out = await this.session.describe<{ message?: string }>("events.submit", {
      form: form.form,
      context: form.context ?? {},
      values,
    });
    if (out?.message) {
      void vscode.window.setStatusBarMessage(`qt-graphkit: ${out.message}`, 4000);
    }
  }

  /** The person selected a row: the core makes it the editor focus. */
  async select(row: Row | undefined): Promise<void> {
    if (row && !isLocal(row)) {
      await this.session.select(this.panel, row.id);
    }
    if (this.formView) {
      if (row && !isLocal(row) && row.form) {
        await this.formView.show(this.panel, row.id, row.form, false);
      } else if (row) {
        this.formView.clear(isLocal(row) ? row.text : `${row.label}: nothing to set here.`);
      }
    }
  }
}
