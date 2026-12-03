// A form drawn from graphkit-core's description (describe.form, proposal B3): one input box or
// quick pick per field, in order, as decided on 2026-12-02 (a webview comes with the first form
// that needs several fields on one page). The person's values go back with events.submit; the
// core checks them again and decides what they do.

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
  kind: "text" | "choice";
  value?: string;
  choices?: DescribedChoice[];
  required?: boolean;
  max?: number;
  placeholder?: string;
}

export interface DescribedForm {
  form: string;
  title: string;
  fields: DescribedField[];
  submit?: string;
  context?: Record<string, unknown>;
}

/** Ask each field in turn; the values, or undefined if the person cancelled. */
export async function askForm(form: DescribedForm): Promise<Record<string, string> | undefined> {
  const values: Record<string, string> = {};
  const total = form.fields.length;
  for (const [i, field] of form.fields.entries()) {
    const title = `${form.title} (${i + 1}/${total})`;
    const value = field.kind === "choice" ? await askChoice(field, title) : await askText(field, title);
    if (value === undefined) {
      return undefined;
    }
    values[field.key] = value;
  }
  return values;
}

function problem(field: DescribedField, value: string): string | undefined {
  const v = value.trim();
  if (field.required && !v) {
    return "Required";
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
  const items = (field.choices ?? []).map((c) => ({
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
