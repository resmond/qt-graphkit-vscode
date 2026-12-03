// The editor link client: find a running graphkit-core (the repository's sidecar) or
// qt-graphkit-app, and call it over JSON-RPC. Protocol: qt-graphkit-app docs/editor-link.md
// (decisions D18 and D21 in qt-graphkit). No VS Code API here, so the same module can serve tests
// and other front ends.

import { spawn } from "child_process";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";

export const PROTOCOL = 1;
/** Discovery directories: the app's editor link, and the core's sidecar (graphkit-core D21). */
export const APP_DIR = "qt-graphkit-app";
export const CORE_DIR = "graphkit-core";

export interface Instance {
  pid: number;
  socket: string;
  token: string;
  protocol: number;
  work_items_dir: string;
  file: string;
}

export interface ToolResult {
  content: string;
  is_error: boolean;
}

export interface ToolInfo {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  needs_approval: boolean;
  group: string;
}

export type Initiator = "user" | "agent";

export class LinkError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** Where running processes write their discovery files (graphkit-core's rpc/discovery.py). */
export function runtimeDir(name: string = APP_DIR): string {
  const base = process.env.XDG_RUNTIME_DIR;
  if (base) {
    return path.join(base, name);
  }
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : os.userInfo().username;
  return path.join(os.tmpdir(), `${name}-${uid}`);
}

export interface CoreReady {
  pid: number;
  socket: string;
  work_items_dir: string;
  already_running: boolean;
}

/** Start graphkit-core for the repository (or find the one running) and wait until it listens.
 *  `command` is its executable; it runs in its own process group and stops by itself once its
 *  last client has gone, so it is not tied to this window. */
export function startCore(command: string, repository: string, timeoutMs = 20000): Promise<CoreReady> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["--directory", repository], {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let settled = false;
    const finish = (fn: () => void): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        child.stdout?.removeAllListeners();
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        fn();
      }
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error(`${command} did not report ready within ${timeoutMs / 1000} s`))),
      timeoutMs,
    );
    child.on("error", (e) => finish(() => reject(e)));
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      out += chunk;
      const end = out.indexOf("\n");
      if (end < 0) {
        return;
      }
      try {
        const ready = JSON.parse(out.slice(0, end));
        if (ready.error) {
          finish(() => reject(new Error(String(ready.error))));
        } else {
          finish(() => resolve(ready as CoreReady));
        }
      } catch {
        finish(() => reject(new Error(`${command} printed: ${out.slice(0, end)}`)));
      }
    });
    child.on("exit", (code) =>
      finish(() => reject(new Error(`${command} exited (${code}) before it was ready: ${err.trim().split("\n").pop() ?? ""}`))),
    );
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The running processes with a link open, newest first (the app's by default). */
export function instances(dir: string = runtimeDir()): Instance[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const found: { inst: Instance; mtime: number }[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const inst: Instance = {
        pid: Number(data.pid),
        socket: String(data.socket),
        token: String(data.token),
        protocol: Number(data.protocol),
        work_items_dir: String(data.work_items_dir ?? ""),
        file,
      };
      if (alive(inst.pid)) {
        found.push({ inst, mtime: fs.statSync(file).mtimeMs });
      }
    } catch {
      // unreadable or half-written: skip
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime).map((f) => f.inst);
}

/** The running process whose work items directory is `dir` or inside it (a repository). */
export function forDirectory(dir: string, runtime: string = runtimeDir()): Instance | undefined {
  const root = path.resolve(dir);
  return instances(runtime).find((inst) => {
    if (!inst.work_items_dir) {
      return false;
    }
    const wid = path.resolve(inst.work_items_dir);
    return wid === root || wid.startsWith(root + path.sep);
  });
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/** One connection. Emits "notification" (method, params) and "close". */
export class LinkClient extends EventEmitter {
  hello: Record<string, unknown> = {};
  private buf = "";
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private constructor(
    private readonly sock: net.Socket,
    readonly instance: Instance,
  ) {
    super();
    sock.setEncoding("utf8");
    sock.on("data", (chunk: string) => this.received(chunk));
    sock.on("close", () => this.closed());
    sock.on("error", () => this.closed());
  }

  static connect(inst: Instance, client = "vscode"): Promise<LinkClient> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(inst.socket);
      sock.once("error", reject);
      sock.once("connect", () => {
        sock.removeListener("error", reject);
        const link = new LinkClient(sock, inst);
        link
          .call("rpc.hello", { token: inst.token, client, protocol: PROTOCOL })
          .then((hello) => {
            link.hello = hello as Record<string, unknown>;
            resolve(link);
          })
          .catch((e: Error) => {
            link.close();
            reject(e);
          });
      });
    });
  }

  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.sock.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async tools(initiator: Initiator = "user"): Promise<ToolInfo[]> {
    return (await this.call("tools.list", { initiator })) as ToolInfo[];
  }

  async tool(name: string, args: Record<string, unknown>, initiator: Initiator = "user"): Promise<ToolResult> {
    return (await this.call("tools.call", { name, args, initiator })) as ToolResult;
  }

  close(): void {
    this.sock.end();
    this.sock.destroy();
  }

  private received(chunk: string): void {
    this.buf += chunk;
    let end: number;
    while ((end = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, end).trim();
      this.buf = this.buf.slice(end + 1);
      if (!line) {
        continue;
      }
      let msg: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id === undefined || msg.id === null) {
        this.emit("notification", msg.method, msg.params);
        continue;
      }
      const waiting = this.pending.get(msg.id);
      if (!waiting) {
        continue;
      }
      this.pending.delete(msg.id);
      if (msg.error) {
        waiting.reject(new LinkError(msg.error.code, msg.error.message, msg.error.data));
      } else {
        waiting.resolve(msg.result);
      }
    }
  }

  private closed(): void {
    for (const p of this.pending.values()) {
      p.reject(new Error("the link was closed"));
    }
    this.pending.clear();
    if (this.listenerCount("close") > 0) {
      this.emit("close");
    }
    this.removeAllListeners("close");
  }
}
