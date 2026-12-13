# qt-graphkit-vscode

VS Code extension (TypeScript) for qt-graphkit-app's work items and materials. It talks to a
running app over the editor link: JSON-RPC 2.0, one message per line, on a local socket.
Protocol: `../qt-graphkit-app/docs/editor-link.md`. Decision: `../qt-graphkit/docs/decisions.md`
D18. Programme plan: cadcam-kg `program/plans/2026-12-02-headless-core-and-front-ends.md`.

## Rules for Claude
1. Never write work item, material or part files from here: every change is a tool call over
   the link (`initiator: "user"` for what the person does in VS Code). Format and logic live in
   the app (later graphkit-core), never duplicated in TypeScript.
2. `src/link.ts` uses no VS Code API (the protocol client); UI code lives in other modules.
3. Credentials never reach the extension: queries run in the app.
4. `npm run check` and `npm run build` pass before each commit; commit after each working
   change.
5. No host names, addresses or personal paths in committed files (this repository is public).

## Commands the user would run
Don't give the user a command to copy and paste. Ask with the question dialog (AskUserQuestion): say
in plain words what it does, show the exact command, and offer Yes and No (the dialog adds Other). On
Yes, run exactly that with the Bash tool, its output also in `~/claude-logs/<name>.log`; one command
per question. Only what needs the user's own terminal (a sudo password, an interactive login) is
given as text. A refused or blocked command is not tried again another way.
