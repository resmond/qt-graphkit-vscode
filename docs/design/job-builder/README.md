# The job builder in VS Code: what goes where

**Status:** partly superseded, 2026-12-02, by proposal B (`../core-and-projectors/`, ADR 0006
in the programme). Superseded: everything that puts the draft, the writes or the rules in the
app (the "app" rows of the boundary rule, "What changes in the app", and `link-contract.yaml`).
These move to graphkit-core, and the app becomes an optional presenter. Still useful: the list
of aspects in `aspects.yaml`, as a checklist for the scan model, and the native-or-webview
discussion. **Purpose:** decide which parts of the job builder's UI the VS Code extension holds,
and which stay in qt-graphkit-app, the graph UI and execution proxy.

The job builder turns a work item into a **job definition**, in eight guided steps, from
reusable parts in the **parts catalog**. It refines the job through dry runs and pilot runs, then
saves it and runs it now or queues it as a sweep. Terms and decisions so far are in
qt-graphkit's `docs/plan.md` ("Queued: job builder").

A Python prototype exists in qt-graphkit-app's `job_builder/`:
- `draft.py` (the draft and its eight steps), `parts.py` (the catalog) and `tools.py` (Claude's
  tools) have no Qt. They stay as they are and later move to graphkit-core.
- `widget.py` is the Qt window. It is the only part to be replaced.

## The files

| File | What it holds |
|---|---|
| `aspects.yaml` | Each aspect of the design: what the prototype does, what it needs, the kind of UI, a proposed home, why, and questions |
| `link-contract.yaml` | The tools, methods and notifications the editor link would need for that split: what exists, what would be added |

## The rule proposed for the boundary

An aspect goes where what it needs is:

| It needs | It goes in |
|---|---|
| Forms, lists, text and YAML files in the repository | **VS Code**: where the person works, with editors, diffs and git |
| The graph view, the source (Neo4j) and its credentials | **The app** |
| Running anything: queries, dry runs, pilot runs, sweeps, models | **The app**: VS Code starts it and shows the outcome |
| Shared state that Claude and the person both change: the draft | **The app**, Qt-free: one copy, which every client sees |
| Writing versioned files: parts, job definitions, iterations | **The app**: the format and the versioning stay in one place, as for work items |
| Reasoning | **Claude Code**, through the MCP bridge, with the same tools |

So most of the builder's UI moves to VS Code. Three things stay in the app: anything shown on
the graph (previews, pilot results, results overlays), anything that runs, and the draft
itself.

## Where each aspect would go

| Aspect | Proposed | In short |
|---|---|---|
| Opening the builder, reopening saved jobs | VS Code | From the Work Items tree; a Jobs node under each work item |
| The eight steps and their state | VS Code | The panel's navigation; state from the shared draft |
| 1 Intent | VS Code | The charter and iteration, already in Markdown preview |
| 2 Selection: named query | split | Form in VS Code; preview runs in the graph |
| 2 Selection: query part (Cypher) | **after tomorrow** | The Cypher deep dive decides |
| 2 Parameter set | VS Code | A pick from files |
| 3 Traversal plan | split | Pick in VS Code; the walk drawn in the graph (later) |
| 4 Context policy | split | Pick in VS Code; the pack preview as a read-only document |
| 5 Task | VS Code | Prompts and schemas are text and YAML |
| 6 Dry run | split | Runs through the app; its table in VS Code |
| 7 Pilot run | split | Runs in the app with results on the graph; records reviewed in VS Code |
| 8 Save | VS Code | The person's button; the app writes the files |
| 8 Run now, queue a sweep | split | The confirmation in VS Code; the run in the app |
| Parts catalog | VS Code | A Parts tree view |
| Pinning and editing parts | VS Code | "Edit as new version", diffs |
| The draft | app | One draft for the panel, Claude and the tools |
| Asking Claude about a step | VS Code | The step becomes the editor focus |
| Claude filling steps | app | As today, shown live in the panel |
| Cypher viewer | **after tomorrow** | One presenter, or the page in both |
| Results collections | split | Overlay on the graph; records as text |
| The Qt builder window | app | Hidden by default once the panel works |

## How the VS Code side could be built

Two ways, which can be mixed:

**1. Native VS Code parts:** tree views (Steps, Parts, Jobs), quick picks, input boxes, text
editors and Markdown previews.
- It looks and behaves like VS Code: keyboard, themes, accessibility.
- No HTML to secure.
- Little layout control. A form with several fields becomes a series of prompts, as the
  capture form is today.

**2. A webview panel:** one page (HTML and TypeScript) with the steps on the left and a form on
the right, like the Qt window.
- Full layout control: tables for dry runs, side-by-side comparison, live highlights of
  Claude's changes.
- More to build, plus a content security policy.
- Messages pass between the page and the extension, and it must follow the theme.

**Proposed:** a mix.
- **Native:** the Parts and Jobs trees, editors for part files, and Markdown previews for packs
  and pages.
- **One webview panel:** the eight steps with their forms, and the dry run table.
- **No link code in the webview:** the extension owns the link, and the page only exchanges
  messages with the extension.

## What changes in the app

From `link-contract.yaml`:
1. **The draft no longer belongs to the window.** The app keeps the open draft independently of
   any window, and offers `read_job_draft` and `fill_job_step` whenever a draft is open.
2. **Opening, closing and saving become tools:** `open_job_draft`, `close_job_draft`, and
   `save_job`. `save_job` is user-only, so no model can save a job.
3. **New notifications:** `jobDraft.changed` and `parts.changed`, and later `run.progress`.
4. **Later, when codegraph's runner exists:** `dry_run`, `pilot_run` and `queue_sweep`.

None of this needs Qt, so it lands where graphkit-core will be.

## Questions for the discussion

The `questions` in `aspects.yaml` in full; these decide the most:

1. **The draft:** one open at a time or one per work item? Should a scratch copy let it survive
   an app restart?
2. **Building:** a webview panel for the steps, native parts, or the mix proposed?
3. **The catalog:** should the extension read part files directly, or always go through the
   app's tools?
4. **Saving a job:** a user-only tool or a host method?
5. **Asking Claude about a step:** is the editor focus enough, or do we need a way to hand a
   prompt to Claude Code?
6. **After tomorrow:** where query parts are authored and tried, and whether the Cypher viewer
   also shows in VS Code.
