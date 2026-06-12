# Interaction, Session, and Context Redesign

This note records the Chovy Code refactor direction after studying MiMo Code docs, MiMo-Code-main, and cc-haha-main. It extracts architectural ideas without copying implementation details.

## Design Targets

- Treat terminal input as an intent pipeline before it reaches the agent loop.
- Treat sessions as structured, recoverable project-scoped state rather than ad hoc JSON transcripts.
- Keep runtime message format separate from durable storage format.
- Keep context compaction as a session lifecycle feature, not only a QueryEngine private detail.

## Reference Takeaways

MiMo Code docs emphasize a compact product contract: `@file` references, `!shell`, slash commands, mode switching, interruption, project-scoped persisted sessions, `--continue`, `--session`, `--fork`, `/sessions`, `/compact`, JSON import/export, and configurable compaction.

MiMo-Code-main shows a stronger separation between prompt/composer behavior and session APIs: user input is routed as prompt, command, or shell intent; session APIs own create/load/fork/list/summarize behavior.

cc-haha-main shows why long-running coding agents need durable transcript/search/context machinery, prompt cache stability, and explicit session resumption semantics. The key lesson is not the UI shape, but that storage, prompt assembly, and context trimming must stay independently testable.

## Chovy Architecture

### Input Layer

`src/input/InputProcessor.mjs` normalizes raw input into:

- `command`: slash commands remain routed through REPL command handlers.
- `shell`: `!command` executes locally and appends the result back into session context.
- `prompt`: normal user text, optionally expanded with safe workspace-local `@file` references.

This keeps both REPL and TUI logic simple and gives future desktop frontends a shared parser.

### Session Runtime Bridge

`src/session/SessionRuntimeBridge.mjs` is the adapter between QueryEngine runtime messages and SQLite session storage.

It supports:

- New session creation scoped to absolute `cwd`.
- Restore latest session for a project.
- Restore by session id.
- Fork from a restored session.
- Save and reload runtime messages.
- List/export sessions via CLI.

The bridge intentionally does full message replacement on save for now. That is simple, deterministic, and safe enough for the current single-process REPL/TUI paths. A later streaming/event model can move to append-only persistence.

### Context Layer

QueryEngine still owns immediate token pressure checks and LLM summarization. `SessionRuntimeBridge` persists `compactSummary` as a first-class compaction part, so `/compact`, auto-compact, resume, and export share the same boundary state instead of treating summaries as ordinary chat text.

## Current CLI Contract

- `node bin/agent.mjs chat --continue`
- `node bin/agent.mjs chat --session <id>`
- `node bin/agent.mjs chat --session <id> --fork`
- `node bin/agent.mjs sessions --list --max-count 20`
- `node bin/agent.mjs sessions --list --format json`
- `node bin/agent.mjs sessions --export <id> --out session.json`
- `node bin/agent.mjs sessions --import session.json`

Inside REPL and TUI:

- `/new` creates a fresh persisted session; `/clear` clears the current session context and persists that cleared tail.
- `/sessions`, `/resume`, and `/continue` list stored sessions and switch context.
- `!command` runs a shell command and adds command output to the conversation.
- `@path/to/file` attaches workspace-local file content to the prompt.

The standalone TUI entrypoint also accepts `--continue`, `--session <id>`, and `--fork`, using the same `SessionRuntimeBridge` as the REPL.

## Remaining Work

- Move or deprecate the legacy `conversations` command after existing JSON conversation users have a migration path.
- Consider append-only persistence for streaming/tool events if concurrent frontends become a requirement.
