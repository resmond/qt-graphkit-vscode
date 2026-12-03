// Smoke test of the link client: start (or find) graphkit-core for a repository, as the
// extension does, and call it (read only: nothing is written). qt-graphkit-app is reported when its editor link is open.
// Usage: npm run smoke -- [repository directory] [graphkit-core command]
//   (defaults: the current directory; $GRAPHKIT_CORE or graphkit-core on PATH)
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { APP_DIR, CORE_DIR, forDirectory, LinkClient, runtimeDir, startCore } = require("../dist/link.js");

const repo = process.argv[2] ?? process.cwd();
const command = process.argv[3] ?? process.env.GRAPHKIT_CORE ?? "graphkit-core";
const ready = await startCore(command, repo);
console.log(ready.already_running ? "graphkit-core already running:" : "graphkit-core started:", ready.pid);
const inst = forDirectory(repo, runtimeDir(CORE_DIR));
const link = await LinkClient.connect(inst, "smoke");
console.log("hello:", { app: link.hello.app, pid: link.hello.pid, work_items_dir: link.hello.work_items_dir });
const user = await link.tools("user");
const agent = await link.tools("agent");
console.log(`${user.length} tools for the user, ${agent.length} for an agent`);
const out = await link.tool("list_work_items", {});
const items = JSON.parse(out.content).items;
console.log("work items:", items.map((i) => `${i.title} [${i.status}] ${i.iterations.length} iteration(s)`));
// the projections (B3): the Work Items view and the capture questions, as the core describes them
const state = await link.call("session.state");
console.log("session:", state);
const top = await link.call("describe.tree", { panel: "workItems" });
const show = (n, depth) => console.log(`${"  ".repeat(depth)}${n.label}${n.description ? `  (${n.description})` : ""}${n.lazy ? "  [lazy]" : ""}`);
for (const n of top.nodes.slice(0, 2)) {
  show(n, 1);
  for (const c of n.children ?? []) {
    show(c, 2);
    if (c.lazy) {
      for (const m of (await link.call("describe.tree", { panel: "workItems", node: c.id })).nodes) {
        show(m, 3);
      }
    }
  }
}
// the Job Builder (B4): the job open in the builder, if any, with each node's state
const builderTree = await link.call("describe.tree", { panel: "builder" });
const walk = (n, depth) => {
  console.log(`${"  ".repeat(depth)}${n.state ? `[${n.state}] ` : ""}${n.label}${n.description ? `  (${n.description})` : ""}`);
  for (const c of n.children ?? []) walk(c, depth + 1);
};
console.log("job builder:");
builderTree.nodes.forEach((n) => walk(n, 1));
const form = await link.call("describe.form", { form: "capture", facts: { source: "file", name: "box.scad" } });
console.log(`form "${form.title}":`, form.fields.map((f) => `${f.key}${f.value ? `=${f.value}` : ""}`).join(", "));
try {
  await link.call("no.such.method");
} catch (e) {
  console.log("unknown method ->", e.code, e.message);
}
link.close();
const app = forDirectory(repo, runtimeDir(APP_DIR));
console.log(app ? `qt-graphkit-app open on it: pid ${app.pid}` : "qt-graphkit-app: not open on it");
console.log("graphkit-core stops by itself about 10 s after its last client leaves.");
