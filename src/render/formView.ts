// The form of the node selected in a described tree, drawn in one webview (proposal B,
// decision 3: "one webview for the selected node's form, drawn from describe.form"). Forms
// with a single field keep their quick pick; this view takes the rest, all fields on one page.
//
// The webview gets the form as data (postMessage) and builds its elements with textContent:
// no text from the core or from people is ever parsed as HTML, and the content security policy
// allows only this view's own script (by nonce) and styles. It keeps no state: the extension
// holds the node shown, and the core holds the values. Values go back with events.submit; the
// core merges them with changes made meanwhile, or refuses (D23).

import * as crypto from "crypto";
import * as vscode from "vscode";
import type { Session } from "../session";
import { DescribedForm, problem } from "./form";

interface Shown {
  panel: string;
  node: string;
  form: string;
}

type FromView =
  | { type: "ready" }
  | { type: "dirty"; dirty: boolean }
  | { type: "submit"; values: Record<string, string> }
  | { type: "reload" };

export class FormView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly id = "qtGraphkit.form";
  private view?: vscode.WebviewView;
  private shown?: Shown;
  private form?: DescribedForm;
  private dirty = false;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly session: Session) {
    this.subscriptions.push(session.onChanged(() => void this.changed()));
  }

  dispose(): void {
    this.subscriptions.forEach((d) => d.dispose());
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = page(crypto.randomBytes(16).toString("base64"), view.webview.cspSource);
    view.webview.onDidReceiveMessage((m: FromView) => void this.received(m), undefined, this.subscriptions);
    view.onDidDispose(() => (this.view = undefined), undefined, this.subscriptions);
  }

  /** Show a node's form here. ``reveal``: bring the view forward (a click, not a selection). */
  async show(panel: string, node: string, form: string, reveal: boolean): Promise<void> {
    const same = this.shown?.panel === panel && this.shown.node === node;
    if (same && this.dirty) {
      if (reveal) {
        this.view?.show(true);
      }
      return; // keep what the person is typing
    }
    this.shown = { panel, node, form };
    this.dirty = false;
    if (reveal && !this.view) {
      await vscode.commands.executeCommand(`${FormView.id}.focus`);
    } else if (reveal) {
      this.view?.show(true);
    }
    await this.load();
  }

  /** Nothing to show (the job was closed, or a row without a form was selected). */
  clear(text: string): void {
    this.shown = undefined;
    this.form = undefined;
    this.dirty = false;
    void this.view?.webview.postMessage({ type: "empty", text });
  }

  private async load(): Promise<void> {
    if (!this.shown) {
      return;
    }
    try {
      this.form = await this.session.request<DescribedForm>("describe.form", {
        form: this.shown.form,
        facts: { panel: this.shown.panel, node: this.shown.node },
      });
      void this.view?.webview.postMessage({ type: "form", form: this.form });
    } catch (e) {
      this.clear((e as Error).message);
    }
  }

  /** The core says something changed: show the node's values now, unless the person is
   *  editing them; then say so, and Set merges (D23). */
  private async changed(): Promise<void> {
    if (!this.shown) {
      return;
    }
    if (this.dirty) {
      void this.view?.webview.postMessage({
        type: "notice",
        text: "Changed meanwhile. Set keeps others' changes to the fields you did not touch.",
      });
      return;
    }
    await this.load();
  }

  private async received(m: FromView): Promise<void> {
    if (m.type === "ready") {
      if (this.form) {
        void this.view?.webview.postMessage({ type: "form", form: this.form });
      } else {
        this.clear("Select a row of the Job Builder to see its values here.");
      }
    } else if (m.type === "dirty") {
      this.dirty = m.dirty;
    } else if (m.type === "reload") {
      this.dirty = false;
      await this.load();
    } else if (m.type === "submit") {
      await this.submit(m.values);
    }
  }

  private async submit(values: Record<string, string>): Promise<void> {
    const form = this.form;
    if (!form) {
      return;
    }
    const problems: Record<string, string> = {};
    for (const f of form.fields) {
      const p = f.kind === "readonly" ? undefined : problem(f, values[f.key] ?? "");
      if (p) {
        problems[f.key] = p;
      }
    }
    if (Object.keys(problems).length) {
      void this.view?.webview.postMessage({ type: "result", ok: false, problems });
      return;
    }
    try {
      const out = await this.session.request<{ message?: string }>("events.submit", {
        form: form.form,
        context: form.context ?? {},
        values,
      });
      this.dirty = false;
      await this.load();
      void this.view?.webview.postMessage({ type: "result", ok: true, message: out.message ?? "Set." });
    } catch (e) {
      void this.view?.webview.postMessage({ type: "result", ok: false, message: (e as Error).message });
    }
  }
}

function page(nonce: string, cspSource: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  body { padding: 4px 8px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  h3 { margin: 6px 0 10px; font-weight: 600; }
  label { display: block; margin: 8px 0 3px; }
  input, select { width: 100%; box-sizing: border-box; padding: 3px 5px; color: var(--vscode-input-foreground);
    background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  input:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); }
  .hint { opacity: 0.75; font-size: 0.9em; margin-top: 2px; }
  .readonly { padding: 3px 0; opacity: 0.85; }
  .problem { color: var(--vscode-errorForeground); font-size: 0.9em; margin-top: 2px; }
  .bar { margin-top: 12px; display: flex; gap: 6px; }
  button { padding: 4px 12px; border: none; color: var(--vscode-button-foreground); background: var(--vscode-button-background); cursor: pointer; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .message { margin-top: 8px; }
  .message.bad { color: var(--vscode-errorForeground); }
  .notice { margin: 6px 0; padding: 4px 6px; border-left: 3px solid var(--vscode-editorWarning-foreground); }
  .empty { opacity: 0.75; }
</style>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const root = document.getElementById("root");
let form = null;
let dirty = false;
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const FLAG = [{ value: "false", label: "Off" }, { value: "true", label: "On" }];

function setDirty(d) {
  if (d !== dirty) {
    dirty = d;
    vscode.postMessage({ type: "dirty", dirty });
  }
}

function values() {
  const out = {};
  for (const f of form.fields) {
    if (f.kind === "readonly") continue;
    const input = document.getElementById("f-" + f.key);
    out[f.key] = input ? input.value.trim() : "";
  }
  return out;
}

function render(f) {
  form = f;
  root.replaceChildren();
  root.appendChild(el("h3", "", f.title));
  const notice = el("div", "notice");
  notice.id = "notice";
  notice.hidden = true;
  root.appendChild(notice);
  for (const field of f.fields) {
    const label = el("label", "", field.label + (field.required ? " *" : ""));
    root.appendChild(label);
    if (field.kind === "readonly") {
      root.appendChild(el("div", "readonly", field.value || ""));
      continue;
    }
    let input;
    if (field.kind === "choice" || field.kind === "flag") {
      input = el("select");
      const choices = field.choices && field.choices.length ? field.choices : FLAG;
      for (const c of choices) {
        const o = el("option", "", c.label + (c.description ? "  (" + c.description + ")" : ""));
        o.value = c.value;
        if (c.detail) o.title = c.detail;
        input.appendChild(o);
      }
      input.value = field.value || "";
    } else {
      input = el("input");
      input.type = field.kind === "number" ? "number" : "text";
      if (field.kind === "number") {
        input.min = String(field.min ?? 0);
        if (field.max) input.max = String(field.max);
      } else if (field.max) {
        input.maxLength = field.max;
      }
      input.value = field.value || "";
      if (field.placeholder) input.placeholder = field.placeholder;
    }
    input.id = "f-" + field.key;
    label.htmlFor = input.id;
    input.addEventListener("input", () => setDirty(true));
    input.addEventListener("change", () => setDirty(true));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && input.tagName === "INPUT") submit();
    });
    root.appendChild(input);
    const p = el("div", "problem");
    p.id = "p-" + field.key;
    root.appendChild(p);
  }
  const bar = el("div", "bar");
  const set = el("button", "", f.submit || "Set");
  set.addEventListener("click", submit);
  const reset = el("button", "secondary", "Reset");
  reset.title = "Show the values the core holds now";
  reset.addEventListener("click", () => vscode.postMessage({ type: "reload" }));
  bar.append(set, reset);
  root.appendChild(bar);
  const msg = el("div", "message");
  msg.id = "message";
  root.appendChild(msg);
  setDirty(false);
}

function submit() {
  if (!form) return;
  for (const p of document.querySelectorAll(".problem")) p.textContent = "";
  vscode.postMessage({ type: "submit", values: values() });
}

window.addEventListener("message", (event) => {
  const m = event.data;
  if (m.type === "form") {
    render(m.form);
  } else if (m.type === "empty") {
    form = null;
    root.replaceChildren(el("p", "empty", m.text));
    setDirty(false);
  } else if (m.type === "notice") {
    const n = document.getElementById("notice");
    if (n) {
      n.textContent = m.text;
      n.hidden = false;
    }
  } else if (m.type === "result") {
    const msg = document.getElementById("message");
    if (m.problems) {
      for (const [key, text] of Object.entries(m.problems)) {
        const p = document.getElementById("p-" + key);
        if (p) p.textContent = text;
      }
    }
    if (msg) {
      msg.textContent = m.message || (m.ok ? "" : "Fix the fields marked.");
      msg.className = "message" + (m.ok ? "" : " bad");
    }
  }
});
vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
