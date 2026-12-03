// Capture commands: keep an editor selection, the clipboard or a file as a material. The shell
// gathers what only it has (the text, its file, lines and commit) and graphkit-core does the
// rest (B3): it describes the questions with their defaults (describe.form), checks the answers
// and writes the material, private until shared (events.submit). The work item is the core's
// target; with none set, the form asks for it first.

import * as path from "path";
import * as vscode from "vscode";
import { askForm, DescribedForm } from "./render/form";
import { Session } from "./session";

interface Where {
  originFile?: string;
  commit?: string;
  notes: string[];
}

/** Choose the work item new materials go to (the core's target). */
export async function chooseTarget(session: Session): Promise<void> {
  const form = await session.describe<DescribedForm>("describe.form", { form: "target" });
  if (!form) {
    return;
  }
  const values = await askForm(form);
  if (values) {
    await submit(session, form, values, {});
  }
}

/** Ask the core's questions for ``facts``, then send the answers with the payload. */
async function capture(session: Session, facts: Record<string, unknown>, payload: () => Promise<Record<string, unknown>>): Promise<void> {
  const form = await session.describe<DescribedForm>("describe.form", { form: "capture", facts });
  if (!form) {
    return;
  }
  const values = await askForm(form);
  if (values) {
    await submit(session, form, values, await payload());
  }
}

async function submit(session: Session, form: DescribedForm, values: Record<string, string>, payload: Record<string, unknown>): Promise<void> {
  const out = await session.describe<{ message?: string }>("events.submit", {
    form: form.form,
    context: form.context ?? {},
    values,
    payload,
  });
  if (out?.message) {
    void vscode.window.showInformationMessage(`qt-graphkit: ${out.message}`);
  }
}

/** Where a file is in its git repository, at which commit, and whether it differs from it. */
async function locate(uri: vscode.Uri, unsaved: boolean): Promise<Where> {
  const notes: string[] = [];
  if (unsaved) {
    notes.push("unsaved changes");
  }
  const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitAPI }>("vscode.git");
  if (!ext) {
    return { notes };
  }
  const api = (ext.isActive ? ext.exports : await ext.activate()).getAPI(1);
  const repo = api.getRepository(uri);
  if (!repo) {
    return { notes };
  }
  const rel = path.relative(repo.rootUri.fsPath, uri.fsPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { notes };
  }
  const changes = [...repo.state.workingTreeChanges, ...repo.state.indexChanges];
  if (changes.some((c) => c.uri.fsPath === uri.fsPath)) {
    notes.push("uncommitted changes");
  }
  return { originFile: rel.split(path.sep).join("/"), commit: repo.state.HEAD?.commit, notes };
}

// The part of the git extension's API used here.
interface GitAPI {
  getRepository(uri: vscode.Uri): GitRepository | null;
}
interface GitRepository {
  rootUri: vscode.Uri;
  state: {
    HEAD?: { commit?: string };
    workingTreeChanges: { uri: vscode.Uri }[];
    indexChanges: { uri: vscode.Uri }[];
  };
}

function originArgs(where: Where, lines?: string): Record<string, string> {
  const args: Record<string, string> = {};
  if (where.originFile) {
    args.origin_file = where.originFile;
  }
  if (lines) {
    args.lines = lines;
  }
  if (where.commit) {
    args.commit = where.commit;
  }
  if (where.notes.length) {
    args.origin_note = where.notes.join("; ");
  }
  return args;
}

export async function addSelection(session: Session): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showWarningMessage("qt-graphkit: open a file and select the text to keep.");
    return;
  }
  const doc = editor.document;
  const sel = editor.selection;
  // whole lines, so the recorded line numbers match the text kept; no selection: the file
  let startLine = 0;
  let endLine = doc.lineCount - 1;
  if (!sel.isEmpty) {
    startLine = sel.start.line;
    endLine = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
  }
  const range = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).text.length);
  const text = doc.getText(range) + "\n";
  if (!text.trim()) {
    void vscode.window.showWarningMessage("qt-graphkit: nothing selected to keep.");
    return;
  }
  const lines = `${startLine + 1}-${endLine + 1}`;
  const facts = {
    source: "selection",
    name: path.basename(doc.fileName),
    lines,
    format: path.extname(doc.fileName).slice(1).toLowerCase(),
  };
  await capture(session, facts, async () => {
    const where = doc.uri.scheme === "file" ? await locate(doc.uri, doc.isDirty) : { notes: [] };
    return { text, ...originArgs(where, lines) };
  });
}

export async function pasteClipboard(session: Session): Promise<void> {
  const text = await vscode.env.clipboard.readText();
  if (!text.trim()) {
    void vscode.window.showWarningMessage("qt-graphkit: the clipboard holds no text.");
    return;
  }
  const facts = { source: "clipboard", line_count: text.split("\n").length, first_line: text.trim().split("\n")[0] };
  await capture(session, facts, async () => ({ text }));
}

export async function importFile(session: Session, uri?: vscode.Uri): Promise<void> {
  if (!uri) {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Keep as material" });
    uri = picked?.[0];
  }
  if (!uri || uri.scheme !== "file") {
    return;
  }
  const file = uri;
  // the core reads the file on disk, not an editor's buffer
  await capture(session, { source: "file", name: path.basename(file.fsPath) }, async () => ({
    path: file.fsPath,
    ...originArgs(await locate(file, false)),
  }));
}
