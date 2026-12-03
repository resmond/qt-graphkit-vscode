// The connection to graphkit-core, the repository's sidecar (qt-graphkit D21), shared by the
// views and commands: start or find it on demand, keep the status bar in step, pass on its
// notifications, and remember the target work item. The editor focus also goes to
// qt-graphkit-app while it is open, for its own chat.

import * as vscode from "vscode";
import { APP_DIR, CORE_DIR, forDirectory, LinkClient, runtimeDir, startCore, ToolInfo } from "./link";

export class Session implements vscode.Disposable {
  private link: LinkClient | undefined;
  private app: LinkClient | undefined; // qt-graphkit-app, for the focus only
  private starting: Promise<void> | undefined;
  /** Why the last connect failed, for the Work Items view. */
  lastError = "";
  private toolsCache: ToolInfo[] | undefined;
  private readonly status: vscode.StatusBarItem;
  readonly log: vscode.OutputChannel;
  private readonly changed = new vscode.EventEmitter<string>();
  /** Fires when the app says something changed ("workItems.changed"), or the link opens or closes. */
  readonly onChanged = this.changed.event;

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

  /** The work item new materials go to (chosen in the Work Items view or when asked). */
  get target(): string | undefined {
    return this.state.get<string>("qtGraphkit.target");
  }

  async setTarget(id: string | undefined): Promise<void> {
    await this.state.update("qtGraphkit.target", id);
    this.showStatus();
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
    this.toolsCache = undefined;
    this.lastError = "";
    this.link.on("notification", (method: string, params: unknown) => {
      this.log.appendLine(`${new Date().toISOString()} ${method} ${JSON.stringify(params ?? {})}`);
      if (method === "workItems.changed") {
        this.changed.fire(method);
      }
    });
    this.link.on("close", () => {
      this.log.appendLine("graphkit-core closed the link");
      this.dropped();
    });
    this.log.appendLine(`connected to graphkit-core pid ${inst.pid}: ${String(this.link.hello.work_items_dir)}`);
    this.showStatus();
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

  /** Tell the core what is selected, for the editor_focus tool, and qt-graphkit-app too while
   *  it is open (its own chat asks it); quietly skipped without a link. */
  async focus(selected: Record<string, string | undefined>): Promise<void> {
    const params = Object.fromEntries(Object.entries({ ...selected, target: this.target }).filter(([, v]) => v));
    for (const link of [this.link, await this.appLink()]) {
      // only open links: a selection never starts the core
      const methods = (link?.hello.methods as string[] | undefined) ?? [];
      if (!link || !methods.includes("editor.focus")) {
        continue;
      }
      try {
        await link.call("editor.focus", params);
      } catch (e) {
        this.log.appendLine(`editor.focus: ${(e as Error).message}`);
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

  /** The values a tool's argument may take (its schema's enum), e.g. material types. */
  async choices(tool: string, arg: string): Promise<string[]> {
    const link = await this.connect(true);
    if (!link) {
      return [];
    }
    this.toolsCache ??= await link.tools("user");
    const spec = this.toolsCache.find((t) => t.name === tool);
    const props = (spec?.schema as { properties?: Record<string, { enum?: string[] }> })?.properties;
    return props?.[arg]?.enum ?? [];
  }

  private dropped(): void {
    const had = this.link !== undefined;
    this.link = undefined;
    this.toolsCache = undefined;
    this.showStatus();
    if (had) {
      this.changed.fire("disconnected");
    }
  }

  private showStatus(): void {
    const target = this.target ? `\nNew materials go to: ${this.target}` : "";
    if (this.link) {
      this.status.text = "$(type-hierarchy) graphkit";
      this.status.tooltip = `Connected to graphkit-core (pid ${this.link.instance.pid})\n${String(this.link.hello.work_items_dir)}${target}`;
    } else {
      this.status.text = "$(debug-disconnect) graphkit";
      this.status.tooltip = "Not connected: click to start or connect to graphkit-core for this repository";
    }
  }
}
