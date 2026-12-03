// Capture commands: keep an editor selection, the clipboard or a file as a material of the
// target work item. The app writes it (private until shared); this module only gathers the
// text and its provenance: the repository-relative path, lines and commit (D18).

import * as path from "path";
import * as vscode from "vscode";
import { Session } from "./session";
import { WorkItem } from "./workItems";

const CODE_FORMATS = new Set(["py", "c", "h", "cc", "cpp", "cxx", "hpp", "js", "ts", "sh", "cmake", "scad", "csg", "fcmacro"]);
const TEST_FORMATS = new Set(["csg", "scad", "fcstd"]); // a whole file of these is usually a test case

interface Where {
  originFile?: string;
  commit?: string;
  notes: string[];
}

/** The work item to add to: the target, or one the user picks (which becomes the target). */
export async function chooseTarget(session: Session, ask = false): Promise<string | undefined> {
  if (session.target && !ask) {
    return session.target;
  }
  const out = await session.tool<{ items: WorkItem[] }>("list_work_items", {});
  if (!out) {
    return undefined;
  }
  if (out.items.length === 0) {
    void vscode.window.showWarningMessage("qt-graphkit: no work items yet: ask Claude to create one, or create one in qt-graphkit-app.");
    return undefined;
  }
  const pick = await vscode.window.showQuickPick(
    out.items.map((i) => ({ label: i.title, description: i.status, detail: i.id, id: i.id })),
    { placeHolder: "Which work item should new materials go to?" },
  );
  if (pick) {
    await session.setTarget(pick.id);
  }
  return pick?.id;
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

interface Answers {
  title: string;
  label: string;
  type: string;
  why: string;
  summary: string;
  url?: string;
  format?: string;
}

/** The short form: title, type, why, summary (and url and format when asked). */
async function ask(
  session: Session,
  what: string,
  defaults: { title: string; type: string; format?: string; label?: string },
  extra: { url?: boolean; formats?: string[] },
): Promise<Answers | undefined> {
  const steps = 5 + (extra.url ? 1 : 0) + (extra.formats ? 1 : 0);
  let step = 0;
  const label = () => `${what} (${++step}/${steps})`;
  const title = await vscode.window.showInputBox({ title: label(), prompt: "Title", value: defaults.title, ignoreFocusOut: true });
  if (!title?.trim()) {
    return undefined;
  }
  const short = await vscode.window.showInputBox({
    title: label(),
    prompt: `Short label for the tree (at most ${LABEL_MAX} characters; empty: the title)`,
    value: suggestLabel(defaults.label ?? title),
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim().length > LABEL_MAX ? `${v.trim().length}/${LABEL_MAX} characters` : undefined),
  });
  if (short === undefined) {
    return undefined;
  }
  const types = await session.choices("add_material", "type");
  const type = await vscode.window.showQuickPick(
    types.map((t) => ({ label: t, picked: t === defaults.type, description: t === defaults.type ? "suggested" : "" })),
    { title: label(), placeHolder: "Type of material", ignoreFocusOut: true },
  );
  if (!type) {
    return undefined;
  }
  let format = defaults.format;
  if (extra.formats) {
    const f = await vscode.window.showQuickPick(extra.formats, { title: label(), placeHolder: "Format of the text", ignoreFocusOut: true });
    if (!f) {
      return undefined;
    }
    format = f;
  }
  let url: string | undefined;
  if (extra.url) {
    url = await vscode.window.showInputBox({ title: label(), prompt: "Where it came from (URL; optional)", ignoreFocusOut: true });
    if (url === undefined) {
      return undefined;
    }
  }
  const why = await vscode.window.showInputBox({ title: label(), prompt: "Why keep it? (optional)", ignoreFocusOut: true });
  if (why === undefined) {
    return undefined;
  }
  const summary = await vscode.window.showInputBox({ title: label(), prompt: "One-line summary (optional)", ignoreFocusOut: true });
  if (summary === undefined) {
    return undefined;
  }
  return { title: title.trim(), label: short.trim(), type: type.label, why, summary, url, format };
}

const LABEL_MAX = 40;

/** A label to start from: the text shortened at a word, without a leading "Issue #N:". */
function suggestLabel(text: string): string {
  let t = text.replace(/^(?:issue|pr|pull request)?\s*#\d+\s*:\s*/i, "").replace(/\s+/g, " ").trim();
  if (t.length > LABEL_MAX) {
    t = t.slice(0, LABEL_MAX - 1);
    const cut = t.lastIndexOf(" ");
    t = (cut > 15 ? t.slice(0, cut) : t) + "…";
  }
  return t;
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

function kept(session: Session, out: { title: string } | undefined): void {
  if (out) {
    void vscode.window.showInformationMessage(`qt-graphkit: kept "${out.title}" as a private material of ${session.target}.`);
  }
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
  const id = await chooseTarget(session);
  if (!id) {
    return;
  }
  const lines = `${startLine + 1}-${endLine + 1}`;
  const ext = path.extname(doc.fileName).slice(1).toLowerCase();
  const formats = await session.choices("add_material", "format");
  const format = formats.includes(ext) ? ext : "txt";
  const name = path.basename(doc.fileName);
  const answers = await ask(session, `Keep ${name}:${lines}`, {
    title: `${name}:${lines}`,
    type: CODE_FORMATS.has(format) ? "code" : "excerpt",
    format,
  }, {});
  if (!answers) {
    return;
  }
  const where = doc.uri.scheme === "file" ? await locate(doc.uri, doc.isDirty) : { notes: [] };
  const out = await session.tool<{ title: string }>("add_material", {
    id,
    title: answers.title,
    label: answers.label,
    text,
    type: answers.type,
    summary: answers.summary,
    why: answers.why,
    format,
    ...originArgs(where, lines),
  });
  kept(session, out);
}

export async function pasteClipboard(session: Session): Promise<void> {
  const text = await vscode.env.clipboard.readText();
  if (!text.trim()) {
    void vscode.window.showWarningMessage("qt-graphkit: the clipboard holds no text.");
    return;
  }
  const id = await chooseTarget(session);
  if (!id) {
    return;
  }
  const answers = await ask(session, `Keep the clipboard (${text.split("\n").length} lines)`, {
    title: text.trim().split("\n")[0].slice(0, 60),
    type: "excerpt",
  }, { url: true, formats: ["md", "txt", "log"] });
  if (!answers) {
    return;
  }
  const out = await session.tool<{ title: string }>("add_material", {
    id,
    title: answers.title,
    label: answers.label,
    text,
    type: answers.type,
    summary: answers.summary,
    why: answers.why,
    format: answers.format ?? "md",
    ...(answers.url ? { url: answers.url } : {}),
  });
  kept(session, out);
}

export async function importFile(session: Session, uri?: vscode.Uri): Promise<void> {
  if (!uri) {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Keep as material" });
    uri = picked?.[0];
  }
  if (!uri || uri.scheme !== "file") {
    return;
  }
  const id = await chooseTarget(session);
  if (!id) {
    return;
  }
  const name = path.basename(uri.fsPath);
  const ext = path.extname(name).slice(1).toLowerCase();
  const answers = await ask(session, `Keep ${name}`, {
    title: path.parse(name).name,
    type: ext === "log" ? "log" : TEST_FORMATS.has(ext) ? "test-case" : CODE_FORMATS.has(ext) ? "code" : "file",
  }, {});
  if (!answers) {
    return;
  }
  const where = await locate(uri, false); // the app reads the file on disk, not an editor's buffer
  const out = await session.tool<{ title: string }>("import_material", {
    id,
    path: uri.fsPath,
    title: answers.title,
    label: answers.label,
    type: answers.type,
    summary: answers.summary,
    why: answers.why,
    ...originArgs(where),
  });
  kept(session, out);
}
