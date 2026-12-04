# Proposal B: one Python core, thin projectors

**Status:** proposal for discussion, 2026-12-02. **Decision behind it:** the programme's ADR 0006
(logic in a UI-free Python core; hosts are thin projectors). **Replaces:** the parts of
`../job-builder/` that put the draft, the writes or the rules in the app. Its list of aspects
still holds as a checklist.

## Terms

| Name | What it is |
|---|---|
| **vs-ext** | This VS Code extension, *together with* the graphkit-core process it starts |
| **graphkit-core** (the core) | Python, with no UI toolkit. It holds the session state, the rules and policies, the scan model, the stores, and every write |
| **vs-ext shell** | The extension's TypeScript. It renders what the core describes and passes on the person's events |
| **ui-srv** | qt-graphkit-app, as a presenter of graph panels and a forwarder of events. Optional |
| **Claude Code** | The reasoning, in the person's terminal. It reaches the core over MCP |

## The biases this proposal follows

As the owner stated them, 2026-12-02:

1. vs-ext is the single source of truth.
2. vs-ext alone reasons. In practice that means Claude Code, attached to vs-ext.
3. vs-ext is the only part that writes. The one exception may be the session token file that
   ui-srv writes at start-up.
4. vs-ext gathers every known fact and keeps the working state in memory.
5. vs-ext projects that state onto panels, and ui-srv presents them over RPC.
6. ui-srv refreshes its panels when vs-ext sends a presentation event.
7. ui-srv sends back only events of note:
   - the selection of a node, by its unique id;
   - focus set on a node;
   - actions of note;
   - a query's outcome.

   It never sends mouse movement, zoom or panning.
8. ui-srv runs the queries it shows through its own Neo4j connection. It reports back only what
   matters as prompt context, such as "graph focus set to id:xxx".
9. Logic, rules and policies are written in Python, in their own module (ADR 0006). The UI
   scaffolding is written in the host's language where the host requires it, and kept thin.
10. The builder's hierarchy lives in a VS Code panel: the parent/child structure of an executable
    scan through the graph.
11. The Qt graph editor is an editing input device and, when present, a strong cross-platform
    graph query viewer. Nothing may require it to be installed or running.

Points 1 to 4 and point 9 fit together like this: **the truth is held by the Python process
that the extension starts and owns**. Seen from outside, vs-ext is one thing that holds the
truth and alone writes. Inside, the TypeScript only draws.

## The shape

```
            Claude Code (reasoning, slow loop)
                    │  MCP (stdio), approved once in Claude Code
                    ▼
 ┌──────────────── vs-ext ────────────────────────────────┐
 │  graphkit-core (Python)                                │
 │    session state (in memory, versioned)                │
 │    rules and policies (fast loop, no model)            │
 │    scan model, stores, versioned files: sole writer    │
 │    sources: Neo4j facts the rules need                 │
 │        ▲  │ describe.* (trees, forms as data)          │
 │ events │  ▼                                            │
 │  vs-ext shell (TypeScript)                             │
 │    tree views, forms in one webview, git facts         │
 └───────────────▲───────────────│────────────────────────┘
                 │ events.*      │ present.*   (RPC link, token file)
                 │               ▼
          ui-srv: qt-graphkit-app (optional)
            graph panels, Cypher viewer, its own Neo4j connection
```

The core is the hub. The shell and ui-srv are both projectors, and both send events to the
core. Neither keeps state that the core does not have.

## Two loops

| Loop | Who | What happens | How fast |
|---|---|---|---|
| **Fast** | The core's rules | The person picks a part, or clicks a node in the graph. The core validates it, fills defaults, recomputes each step's state, and sends the new projection | Immediately, no model |
| **Slow** | Claude Code | It reads the state and the recent events of note through MCP, reasons, and proposes or makes changes through the core's tools. These go through the same rules as the person's edits | One turn |

Claude never sees mouse movement or zoom. It sees the events of note, collected as
`recent_events` in the state, which it can read as prompt context.

## Echoes, staleness and bursts

- **Every state has a version number.** Each projection carries it. An event carries the
  version it was made against, and its origin (`vs-ext`, `ui-srv` or `claude`).
- **No echo.** A projector does not report back a change that came from a projection. ui-srv
  selecting a node because it was told to (`present.select`) does not send
  `events.selection`.
- **Stale events:**
  - A selection or focus from an older version is still applied, because it describes what the
    person did.
  - An edit made against an older version is applied only if it does not conflict. Otherwise
    the core refuses it and sends the current projection, and the panel shows "changed
    meanwhile".
- **Bursts coalesce.** If the person clicks quickly through nodes, ui-srv sends only the last
  selection after a short pause (about 300 ms). The core keeps only the latest focus in
  `recent_events`.

## The builder panel: an executable scan as a hierarchy

The VS Code panel shows one **job** as a tree. Each node has a state (empty, filled, problem),
and selecting a node opens its form. The full model is in `scan-model.yaml`.

```
Job: pad-callers   (work item 2026-12-02-pad-callers-7f3a, iteration v2-a91b)
├─ Intent                     ← from the charter and iteration (read-only here)
├─ Selection
│   ├─ query: callers-of-class@v2-a91b
│   └─ parameter set: freecad-pad@v1-0c4e
├─ Traversal
│   ├─ pass 1: up, CALLS, depth 2
│   └─ pass 2: down, OVERRIDES, depth 1
├─ Context: two-classes-back@v1-1d2e   (budget 6k tokens)
├─ Task
│   ├─ prompt: explain-override@v3-7c1e
│   └─ output schema: finding@v1-55aa
└─ Runs
    ├─ dry run  (12 targets, ~4 min)
    └─ pilot 1  (3 targets, 2 records)
```

- **The core describes the tree; the shell draws it.** The tree and its forms are sent as data
  (`projection.yaml`, `describe.*`). The extension holds no knowledge of what a traversal pass
  is. Adding a step or a field means changing only Python.
- **Where ui-srv joins in:**
  - Selecting "Selection" asks ui-srv to show the query's nodes.
  - Selecting a traversal pass shows the walk from a sample target.
  - Clicking a node in the graph while a form wants a node id fills that field. This is the
    "editing input device".
- **Without ui-srv:**
  - Every form still works. Node ids can be typed or picked from the core's query results,
    shown as a list.
  - Graph buttons are hidden, and the panel says once that the graph view is not running.

## What each part does, and does not do

| | Does | Does not |
|---|---|---|
| **graphkit-core** | Hold the state; apply rules; write files; read Neo4j for facts the rules need; serve MCP; describe the projections | Draw anything; import Qt or VS Code |
| **vs-ext shell** | Start and stop the core; draw its trees and forms; pass on the person's edits and clicks; add git facts (branch, dirty files); open files in editors | Validate, decide, or write work item files; hold credentials |
| **ui-srv** | Show graphs, results and the Cypher viewer; run the queries it shows through its own connection; report events of note | Write files (except its token file); keep builder state; reason |
| **Claude Code** | Reason; call the core's tools; ask the person once per tool (Claude Code's approval) | Write the core's files directly (the deny rule stays) |

## What changes from today

- The app's editor link already has the pieces ui-srv needs: `view.show`, `window.raise`,
  `editor.focus` and the token file. It gains `present.*` and `events.*` (see
  `projection.yaml`).
- The app's work item, materials, job builder and viewer tools move to the core, unchanged in
  behaviour. The app calls the core for them, or keeps its own copy only while H1 is under way.
- The MCP bridge (`qt-graphkit-mcp`) becomes the core's MCP server. Claude Code's registration
  changes its command, not its tools.
- The extension's `link.ts` talks to the core instead of the app. The core then talks to ui-srv.

## Trade-offs

**For:**
- One copy of every rule.
- Claude and the person use the same tools and see the same state.
- The graph app is optional, and VS Code works without it.
- Credentials stay in Python.
- The extension stays small.

**Against:**
- Python must be installed where VS Code is used, as well as the extension.
- There is one more process to manage. If the core crashes, the panel shows that it is offline
  and offers to restart it.
- A generic tree and form renderer is less polished than hand-made UI. Custom widgets, such as
  the dry-run table, are added to the renderer as new field kinds, one at a time.
- Two Neo4j connections when ui-srv runs (the core's and the app's). They can share a
  connection profile, and the person enters the password once in the core.

## Steps

| Step | What | Where |
|---|---|---|
| B1 | Extract graphkit-core: qt-graphkit `model` and `sources`, plus the app's Qt-free modules (`core.yaml`). The app imports them | new graphkit-core repository (T2) |
| B2 | The core as a sidecar: stdio RPC for the extension, MCP for Claude Code, one session per repository | graphkit-core |
| B3 | A generic tree and form renderer in the extension, first used for work items and materials. **Done 2026-12-03** (qt-graphkit D22) | graphkit-core, qt-graphkit-vscode |
| B4 | The scan model and its rules in the core; the builder panel built with B3. **First cut 2026-12-03**: the rules, the panel with quick-pick forms (a "menu" form edits a node), Claude's draft tools on the same job. The webview form followed the same day (extension 0.0.10). Still to come: fan-out and budget estimates (they need counts), node-id fields filled by graph clicks (B5) | graphkit-core, qt-graphkit-vscode |
| B5 | ui-srv joins as a presenter: `present.*` in, `events.*` out; the Qt builder window retires. **Presenting done 2026-12-03**: the core connects to the app's editor link and sends `present.query`, `present.select`, `present.input`, `present.clear` and the editor focus; the app sends `events.selection`, `events.input`, `events.query` and `events.closing` as notifications; the extension no longer talks to the app. Step 1 of retiring the Qt builder window, the same day: it shows the core's job read-only beside the parts catalog, and its chat fills the core's job. Step 2, removing it, waits for a parts browser in VS Code (or the decision that none is needed) | graphkit-core, qt-graphkit-app, qt-graphkit-vscode |

B1 is the largest step, and it moves existing code without changing behaviour. Each step can be
used on its own.

## The files

| File | What it holds |
|---|---|
| `core.yaml` | What moves into graphkit-core and what stays in each host |
| `scan-model.yaml` | The hierarchy of an executable scan, its nodes, fields and rules |
| `projection.yaml` | The messages: `describe.*` (core → shell), `present.*` (core → ui-srv), `events.*` (back), `facts.*`; origin and version rules |

## Decided, 2026-12-02

1. **Session scope:** one core per repository. The first VS Code window starts it, and later
   windows on the same repository attach to it through the token file (so the core also listens
   on a local socket, not only stdio). It stops when the last window leaves. One core keeps one
   writer per `.work-items`.
2. **Neo4j:** the core reads the facts its rules need itself, through `qt_graphkit.sources`:
   named queries, relationship types, counts and node ids. ui-srv runs every query it shows.
   So the builder works without ui-srv. The two connections share one profile, and the password
   stays in the Python keyring.
3. **The renderer:** a native tree view for the hierarchy, and one webview for the selected
   node's form, drawn from `describe.form`. Quick picks serve nodes with a single field until the
   first node with several fields (a traversal pass) needs the webview.
4. **Traversal passes:** modelled now, marked provisional. codegraph owns the final schema (its
   brief item 3), and the core passes the spec through as it does for parts.

## Open

5. **The Cypher viewer** (deep dive, 2026-12-03): is it a ui-srv panel, a VS Code preview of the
   same page, or both? The pages already live in graphkit-core, so any host can show them.

   **An idea to weigh there: the viewer as a display server, as in the X Window System.** The
   usual roles are reversed:
   - The viewer, a webview in VS Code, ui-srv or a browser, is the *server*. It owns a library of
     templates (pages, forms, tables, graph overlays) and renders them.
   - The core and Claude are its *clients*. They send content and template names, never markup.

   Several viewers could serve one core at once, and a new template would appear in every host
   together. `describe.*` and `present.*` are already declarative, so they could become that
   display protocol.

   X's lessons to keep in mind:
   - Keep messages declarative, not drawing calls, so the protocol does not get chatty.
   - Keep the viewers stateless. The core holds the state and replays it when a viewer
     reconnects.
   - Lock the webview down with a content security policy.
