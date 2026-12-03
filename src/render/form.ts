// A form drawn from graphkit-core's description (describe.form, proposal B3): one input box or
// quick pick per field, as decided on 2026-12-02 (a webview comes with the first form that needs
// several fields on one page). A "steps" form asks every field in turn (something new); a
// "menu" form lists its fields with their values, and the person changes any of them before
// setting them (editing something that exists, B4). The person's values go back with
// events.submit; the core checks them again and decides what they do.

import * as vscode from "vscode";

export interface DescribedChoice {
  value: string;
  label: string;
  description?: string;
  detail?: string;
}

export interface DescribedField {
  key: string;
  label: string;
  kind: "text" | "choice" | "number" | "flag" | "readonly";
  value?: string;
  choices?: DescribedChoice[];
  required?: boolean;
  max?: number; // text: characters; number: the largest value
  min?: number; // number: the smallest value
  placeholder?: string;
}

export interface DescribedForm {
  form: string;
  title: string;
  fields: DescribedField[];
  submit?: string;
  context?: Record<string, unknown>;
  mode?: "steps" | "menu";
}

/** Ask the form's fields; the values, or undefined if the person cancelled. */
export async function askForm(form: DescribedForm): Promise<Record<string, string> | undefined> {
  return form.mode === "menu" ? askMenu(form) : askSteps(form);
}

function ask(field: DescribedField, title: string, value: string | undefined): Promise<string | undefined> {
  const f = { ...field, value };
  return field.kind === "choice" || field.kind === "flag" ? askChoice(f, title) : askText(f, title);
}

async function askSteps(form: DescribedForm): Promise<Record<string, string> | undefined> {
  const values: Record<string, string> = {};
  const asked = form.fields.filter((f) => f.kind !== "readonly");
  for (const [i, field] of asked.entries()) {
    const value = await ask(field, `${form.title} (${i + 1}/${asked.length})`, field.value);
    if (value === undefined) {
      return undefined;
    }
    values[field.key] = value;
  }
  return values;
}

/** Shown in the menu: a choice by its label, an empty value as such. */
function shown(field: DescribedField, value: string): string {
  if (field.kind === "choice" || field.kind === "flag") {
    const c = (field.choices ?? flagChoices).find((x) => x.value === value);
    return c ? c.label : value || "(none)";
  }
  return value || "(empty)";
}

const flagChoices: DescribedChoice[] = [
  { value: "false", label: "Off" },
  { value: "true", label: "On" },
];

async function askMenu(form: DescribedForm): Promise<Record<string, string> | undefined> {
  const values: Record<string, string> = {};
  for (const f of form.fields) {
    if (f.kind !== "readonly") {
      values[f.key] = f.value ?? "";
    }
  }
  const done = `$(check) ${form.submit ?? "Set"}`;
  for (;;) {
    const items: (vscode.QuickPickItem & { key?: string })[] = [
      { label: done, description: "keep these values" },
      { label: "", kind: vscode.QuickPickItemKind.Separator },
      ...form.fields.map((f) =>
        f.kind === "readonly"
          ? { label: `$(lock) ${f.label}`, description: f.value ?? "" }
          : { label: f.label, description: shown(f, values[f.key]), detail: problem(f, values[f.key]), key: f.key },
      ),
    ];
    const pick = await vscode.window.showQuickPick(items, { title: form.title, placeHolder: "Pick a field to change", ignoreFocusOut: true });
    if (!pick) {
      return undefined;
    }
    if (pick.label === done) {
      const wrong = form.fields.find((f) => f.kind !== "readonly" && problem(f, values[f.key]));
      if (!wrong) {
        return values;
      }
      void vscode.window.showWarningMessage(`qt-graphkit: ${wrong.label}: ${problem(wrong, values[wrong.key])}`);
      continue;
    }
    const field = form.fields.find((f) => f.key === pick.key);
    if (field) {
      const value = await ask(field, `${form.title}: ${field.label}`, values[field.key]);
      if (value !== undefined) {
        values[field.key] = value;
      }
    }
  }
}

/** What is wrong with a value as the person types it; the core checks again on submit. */
export function problem(field: DescribedField, value: string): string | undefined {
  const v = value.trim();
  if (field.required && !v) {
    return "Required";
  }
  if (field.kind === "number") {
    if (!v) {
      return undefined;
    }
    if (!/^-?\d+$/.test(v)) {
      return "A whole number";
    }
    const n = Number(v);
    const min = field.min ?? 0;
    if (n < min || (field.max && n > field.max)) {
      return field.max ? `From ${min} to ${field.max}` : `${min} or more`;
    }
    return undefined;
  }
  if (field.max && v.length > field.max) {
    return `${v.length}/${field.max} characters`;
  }
  return undefined;
}

async function askText(field: DescribedField, title: string): Promise<string | undefined> {
  const value = await vscode.window.showInputBox({
    title,
    prompt: field.label,
    value: field.value ?? "",
    placeHolder: field.placeholder,
    ignoreFocusOut: true,
    validateInput: (v) => problem(field, v),
  });
  return value === undefined ? undefined : value.trim();
}

async function askChoice(field: DescribedField, title: string): Promise<string | undefined> {
  const items = (field.choices ?? (field.kind === "flag" ? flagChoices : [])).map((c) => ({
    label: c.label,
    description: c.description,
    detail: c.detail,
    value: c.value,
  }));
  // the default first, so Enter takes it
  items.sort((a, b) => Number(b.value === field.value) - Number(a.value === field.value));
  const pick = await vscode.window.showQuickPick(items, {
    title,
    placeHolder: field.label,
    ignoreFocusOut: true,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return pick?.value;
}
