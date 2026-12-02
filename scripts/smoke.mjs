// Smoke test of the link client against a running qt-graphkit-app (needs --editor-link).
// Usage: npm run smoke -- [repository directory]   (default: the current directory)
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { forDirectory, LinkClient, instances } = require("../dist/link.js");

const repo = process.argv[2] ?? process.cwd();
console.log("apps with the link open:", instances().map((i) => `${i.pid} ${i.work_items_dir}`));
const inst = forDirectory(repo);
if (!inst) {
  console.error(`no qt-graphkit-app with the editor link open on ${repo}`);
  process.exit(1);
}
const link = await LinkClient.connect(inst, "smoke");
console.log("hello:", link.hello);
const user = await link.tools("user");
const agent = await link.tools("agent");
console.log(`${user.length} tools for the user, ${agent.length} for an agent`);
const out = await link.tool("list_work_items", {});
const items = JSON.parse(out.content).items;
console.log("work items:", items.map((i) => `${i.title} [${i.status}] ${i.iterations.length} iteration(s)`));
try {
  await link.call("no.such.method");
} catch (e) {
  console.log("unknown method ->", e.code, e.message);
}
link.close();
