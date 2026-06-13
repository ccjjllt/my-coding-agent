# Chovy Code TUI Product Hardening Audit

This document records the current audit and refactor plan for making Chovy Code a TUI-only coding agent product. The review was informed by local reference implementations while keeping Chovy's pure JavaScript, ESM-first architecture.

## Reference Takeaways

- A mature coding agent should have one obvious product entrypoint. The TUI should own session start/resume/fork, model selection, permissions, slash commands, shell intents, file references, tool visibility, and failure rendering.
- Runtime contracts should be shared rather than duplicated. The TUI must use the same `QueryEngine`, provider resolver, permission context, tool registry, session bridge, and input parser as the rest of Chovy.
- Product packaging should not publish old CLI surfaces. Installed commands should be branded aliases for the TUI only.
- UI reliability is part of product quality: help must be stable, startup failures must be visible, aborted/context-blocked/max-turn states must not look successful, and full-screen layout must fit common terminal sizes.
- Naming must be coherent. Chovy-owned files, agent names, config files, paths, and docs should use `chovy`, `chovycode`, or `cc`; external provider/model identifiers such as `mimo`, `mimo_anthropic`, `MIMO_API_KEY`, and Claude model ids remain provider facts.

## High-Risk Findings

1. Public entrypoints were split across legacy chat/run/provider commands, a standalone PPT command, and the TUI. This created competing product paths and stale tests/docs.
2. TUI startup imported broad runtime modules, so unrelated syntax damage in shared modules could break `node bin/tui.mjs --help` before users reached the UI.
3. The event contract still described a retired JSONL run wrapper instead of the TUI/runtime event surface.
4. Project-owned names and default paths still referenced old product identities in files, docs, comments, tests, and compatibility modules.
5. Release docs and package smoke checks still described removed bins, which would mislead users and weaken package validation.
6. Compose mode contained damaged string literals in built-in workflow definitions, making the TUI entrypoint fail during mode-registry imports.

## Implemented Refactor

1. TUI-only product entrypoint:
   - Removed the retired non-TUI product entrypoints.
   - Kept package bins limited to `chovy`, `chovycode`, and `cc`, all pointing at `bin/tui.mjs`.
   - Updated `npm start` and `npm run dev` to start/watch `bin/tui.mjs`.
   - Changed TUI help to `Usage: chovy [options] [project]`.

2. Runtime and test alignment:
   - Removed the retired non-TUI JSONL event contract from `src/query/event-contract.mjs`.
   - Updated event-contract tests to cover engine and tool orchestration events only.
   - Updated TUI entrypoint smoke tests to call `bin/tui.mjs --help` directly.
   - Updated install smoke to validate only `chovy`, `chovycode`, and `cc`.
   - Updated release verification syntax checks to cover `bin/tui.mjs` and release scripts, not retired entrypoints.

3. Chovy naming cleanup:
   - Replaced the project config file with `chovy.json`.
   - Renamed the built-in guide agent to `chovy-code-guide` and moved its implementation to `src/agents/built-in/chovyCodeGuideAgent.mjs`.
   - Renamed hint extraction to `extractChovyCodeHints()` and the hint module to `src/permissions/chovyCodeHints.mjs`.
   - Changed Chovy-owned default directories from old product paths to `.chovy` and `.chovy-code` where appropriate.
   - Updated Chovy-owned comments, test labels, user-agent headers, and docs to use Chovy naming.

4. TUI startup hardening:
   - Fixed `SessionManager.forkSession()` syntax damage in the transaction block.
   - Rebuilt `ComposeMode` built-in workflow definitions with clean Chovy workflow instructions.
   - Verified `node bin/tui.mjs --help` exits successfully without starting the full-screen app.

5. TUI capability alignment:
   - TUI runtime now constructs `QueryEngine` with the production tool pool from `getAllTools()` and `assembleToolPool()`.
   - The TUI uses `InputProcessor` for prompt, slash-command, shell, and file-reference parsing.
   - The TUI uses `SessionRuntimeBridge` for create/resume/fork/save/export behavior.
   - TUI command tests prove every advertised slash command and alias is handled, active tools can be listed, session export is workspace-contained, branch/save persistence is awaited, and async command failures render through the command error path.
   - Layout tests cover compact suggestions, file suggestions, common terminal heights, and visible abort/error rendering.

## Verification Evidence

- `node --check bin\tui.mjs` passes.
- `node --check scripts\verify.mjs` passes.
- `node --check src\session\SessionManager.mjs` passes.
- `node --check src\modes\ComposeMode.mjs` passes.
- `node bin\tui.mjs --help` prints `Usage: chovy [options] [project]` and exits with code 0.
- `node --test src\tui\command-input-keybinds.test.mjs src\tui\tui-runtime.test.mjs` passes: 34 tests across 10 suites.
- `node --test src\query\event-contract.test.mjs src\compat\chovy-compat.test.mjs src\config\config.test.mjs` passes: 60 tests across 8 suites.

## Current Plan

1. Keep the TUI as the only product entrypoint and reject regressions that reintroduce public non-TUI bins.
2. Keep Chovy-owned naming consistent while preserving real external provider/model identifiers.
3. Run the full test suite and release verifier after each broad naming or entrypoint refactor.
4. Continue improving TUI polish in the existing layout system: quiet status surfaces, compact command affordances, visible error states, stable dimensions, and predictable session/tool controls.
5. Treat any future chat/run/PPT workflows as TUI commands or internal tools, not separate product entrypoints.

## Remaining Risk

- Live provider validation still depends on valid API keys and provider quota.
- Some internal reference docs under `docs/external-audits/` and `works/` intentionally quote older systems; they are not shipped in the npm package, but they should not be used as current product instructions.
- Full completion requires `npm test` and `npm run verify` to pass after the final naming cleanup.
