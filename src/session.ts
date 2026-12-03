// The connection to graphkit-core, the repository's sidecar (qt-graphkit D21), shared by the
// views and commands: start or find it on demand, keep the status bar in step, pass on its
// notifications. The core holds the session's state (the target work item, the editor focus);
// the focus also goes to qt-graphkit-app while it is open, for its own chat.

import * as vscode from "vscode";
import { APP_DIR, CORE_DIR, forDirectory, LinkClient, runtimeDir, startCore } from "./link";

/** The methods this extension needs from graphkit-core (B3); an older core lacks them. */
const NEEDS = ["describe.tree", "describe.form", "events.select", "events.action", "events.submit", "session.state"];
/** Where versions up to 0.0.7 kept the target work item (now the core's). */
const OLD_TARGET = "qtGraphkit.target";

export class Session implements vscode.Disposable {
  private link: LinkClient | undefined;
  private app: LinkClient | undefined; // qt-graphkit-app, for the focus only
  private starting: Promise<void> | undefined;
  /** Why the last connect failed, for the Work Items view. */
  lastError = "";
  private readonly status: vscode.StatusBarItem;
  readonly log: vscode.OutputChannel;
  private readonly changed = new vscode.EventEmitter<string>();
  /** Fires when the core says something shown changed (describe.changed), or the link opens or closes. */
  readonly onChanged = this.changed.event;
  /** The target work item, from the core (session.state). */
  target: string | undefined;
  private targetTitle = "";

  constructor(private readonly state: vscode.Memento) {
    this.log = vscode.window.createOutputChannel("qt-graphkit");
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.status.command = "qtGraphkit.connect";
    this.showStatus();
    this.status.show();
  }

  dispose(): void {
    this.link?.close();
    this.app?.close();
    this.status.dispose();
    this.log.dispose();
    this.changed.dispose();
  }

  get connected(): boolean {
    return this.link !== undefined;
  }

  /** Read the core's session state (the target) and show it in the status bar. */
  private async readState(): Promise<void> {
    if (!this.link) {
      return;
    }
    try {
      const st = (await this.link.call("session.state")) as { target: string | null; target_title: string };
      this.target = st.target ?? undefined;
      this.targetTitle = st.target_title;
    } catch (e) {
      this.log.appendLine(`session.state: ${(e as Error).message}`);
    }
    this.showStatus();
  }

  /** A target this window remembered before the core held it: hand it over once. */
  private async handOverTarget(): Promise<void> {
    const old = this.state.get<string>(OLD_TARGET);
    if (!old || !this.link) {
      return;
    }
    await this.state.update(OLD_TARGET, undefined);
    if (this.target) {
      return; // the core has one already
    }
    try {
      await this.link.call("events.submit", { form: "target", values: { work_item: old } });
      await this.readState();
    } catch (e) {
      this.log.appendLine(`the old target ${old} was not kept: ${(e as Error).message}`);
    }
  }

  repository(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  /** The core's link, starting the core first if none runs on the repository; undefined (and a
   *  message unless quiet) if it cannot be started or reached. */
  async connect(quiet = false): Promise<LinkClient | undefined> {
    const repo = this.repository();
    if (!repo) {
      if (!quiet) {
        void vscode.window.showWarningMessage("qt-graphkit: open a repository folder first.");
      }
      return undefined;
    }
    let inst = forDirectory(repo, runtimeDir(CORE_DIR));
    if (!inst) {
      try {
        this.starting ??= this.start(repo).finally(() => (this.starting = undefined));
        await this.starting;
      } catch (e) {
        this.lastError = (e as Error).message;
        this.log.appendLine(this.lastError);
        this.dropped();
        if (!quiet) {
          void vscode.window.showErrorMessage(`qt-graphkit: ${this.lastError}`);
        }
        return undefined;
      }
      inst = forDirectory(repo, runtimeDir(CORE_DIR));
    }
    if (!inst) {
      this.dropped();
      if (!quiet) {
        void vscode.window.showErrorMessage("qt-graphkit: graphkit-core started but cannot be found.");
      }
      return undefined;
    }
    if (this.link && this.link.instance.pid === inst.pid) {
      return this.link;
    }
    this.link?.close();
    try {
      this.link = await LinkClient.connect(inst);
    } catch (e) {
      this.dropped();
      if (!quiet) {
        void vscode.window.showErrorMessage(`qt-graphkit: cannot connect: ${(e as Error).message}`);
      }
      return undefined;
    }
    const missing = NEEDS.filter((m) => !((this.link?.hello.methods as string[] | undefined) ?? []).includes(m));
    if (missing.length) {
      this.lastError = `graphkit-core (pid ${inst.pid}) is older than this extension: update it, then stop it so it restarts`;
      this.log.appendLine(`${this.lastError} (missing ${missing.join(", ")})`);
      this.link.close();
      this.dropped();
      if (!quiet) {
        void vscode.window.showErrorMessage(`qt-graphkit: ${this.lastError}`);
      }
      return undefined;
    }
    this.lastError = "";
    this.link.on("notification", (method: string, params: unknown) => {
      this.log.appendLine(`${new Date().toISOString()} ${method} ${JSON.stringify(params ?? {})}`);
      if (method === "describe.changed") {
        void this.readState().then(() => this.changed.fire(method));
      }
    });
    this.link.on("close", () => {
      this.log.appendLine("graphkit-core closed the link");
      this.dropped();
    });
    this.log.appendLine(`connected to graphkit-core pid ${inst.pid}: ${String(this.link.hello.work_items_dir)}`);
    await this.readState();
    await this.handOverTarget();
    this.changed.fire("connected");
    return this.link;
  }

  /** Start graphkit-core with the configured command (qtGraphkit.coreCommand). */
  private async start(repo: string): Promise<void> {
    const command = vscode.workspace.getConfiguration("qtGraphkit").get<string>("coreCommand") || "graphkit-core";
    this.log.appendLine(`starting ${command} --directory ${repo}`);
    try {
      const ready = await startCore(command, repo);
      this.log.appendLine(
        ready.already_running ? `graphkit-core already running (pid ${ready.pid})` : `graphkit-core started (pid ${ready.pid})`,
      );
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code === "ENOENT") {
        throw new Error(
          `cannot start graphkit-core: "${command}" not found. Set qtGraphkit.coreCommand to its path ` +
            "(for example <python environment>/bin/graphkit-core).",
        );
      }
      throw new Error(`cannot start graphkit-core: ${err.message}`);
    }
  }

  /** Call a tool as the user; the parsed JSON result, or undefined after showing the error. */
  async tool<T>(name: string, args: Record<string, unknown>, quiet = false): Promise<T | undefined> {
    const link = await this.connect(quiet);
    if (!link) {
      return undefined;
    }
    let out;
    try {
      out = await link.tool(name, args, "user");
    } catch (e) {
      void vscode.window.showErrorMessage(`qt-graphkit: ${name}: ${(e as Error).message}`);
      return undefined;
    }
    if (out.is_error) {
      void vscode.window.showErrorMessage(`qt-graphkit: ${name}: ${out.content}`);
      return undefined;
    }
    try {
      return JSON.parse(out.content) as T;
    } catch {
      return out.content as unknown as T;
    }
  }

  /** Call one of the core's projection methods (describe.*, events.*); the result, or
   *  undefined after showing the error. */
  async describe<T>(method: string, params: Record<string, unknown>): Promise<T | undefined> {
    const link = await this.connect(true);
    if (!link) {
      return undefined;
    }
    try {
      return (await link.call(method, params)) as T;
    } catch (e) {
      void vscode.window.showErrorMessage(`qt-graphkit: ${(e as Error).message}`);
      return undefined;
    }
  }

  /** Call one of the core's projection methods; the result, or an Error saying what went
   *  wrong, for a caller that shows it in place (the form view). */
  async request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const link = await this.connect(true);
    if (!link) {
      throw new Error(this.lastError || "graphkit-core is not running");
    }
    return (await link.call(method, params)) as T;
  }

  /** A row was selected: the core makes it the editor focus (the editor_focus tool), and
   *  qt-graphkit-app hears it too while it is open (its own chat asks it). Only an open link:
   *  a selection never starts the core. */
  async select(panel: string, node: string): Promise<void> {
    if (!this.link) {
      return;
    }
    let focus: Record<string, string> = {};
    try {
      focus = ((await this.link.call("events.select", { panel, node })) as { focus: Record<string, string> }).focus;
    } catch (e) {
      this.log.appendLine(`events.select: ${(e as Error).message}`);
      return;
    }
    const app = await this.appLink();
    if (app && ((app.hello.methods as string[] | undefined) ?? []).includes("editor.focus")) {
      try {
        await app.call("editor.focus", focus);
      } catch (e) {
        this.log.appendLine(`editor.focus (app): ${(e as Error).message}`);
      }
    }
  }

  /** qt-graphkit-app's link when it is open on the repository; never a message. */
  private async appLink(): Promise<LinkClient | undefined> {
    const repo = this.repository();
    const inst = repo ? forDirectory(repo, runtimeDir(APP_DIR)) : undefined;
    if (!inst) {
      this.app?.close();
      this.app = undefined;
      return undefined;
    }
    if (this.app && this.app.instance.pid === inst.pid) {
      return this.app;
    }
    this.app?.close();
    try {
      this.app = await LinkClient.connect(inst);
      this.app.on("close", () => (this.app = undefined));
    } catch {
      this.app = undefined;
    }
    return this.app;
  }

  private dropped(): void {
    const had = this.link !== undefined;
    this.link = undefined;
    this.showStatus();
    if (had) {
      this.changed.fire("disconnected");
    }
  }

  private showStatus(): void {
    const target = this.target ? `\nNew materials go to: ${this.targetTitle || this.target}` : "";
    if (this.link) {
      this.status.text = "$(type-hierarchy) graphkit";
      this.status.tooltip = `Connected to graphkit-core (pid ${this.link.instance.pid})\n${String(this.link.hello.work_items_dir)}${target}`;
    } else {
      this.status.text = "$(debug-disconnect) graphkit";
      this.status.tooltip = "Not connected: click to start or connect to graphkit-core for this repository";
    }
  }
}
