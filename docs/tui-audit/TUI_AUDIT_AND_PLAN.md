# Chovy Code TUI Audit, Refactor Plan, and Verification

Audit date: 2026-06-15

Scope: `bin/tui.mjs`, `src/tui/`, TUI runtime command wiring, related REPL command parity, proxy/provider compatibility, and shutdown stability paths.

Reference baseline: `D:\Desktop\cc-haha-main` was used as a product and orchestration reference for command surfacing, coordinator-style delegation, and release-gate expectations.

## Audit Findings

| ID | Area | Finding | Status |
|---|---|---|---|
| P0-1 | Mascot rendering | GIF assets existed but were not rendered through the TUI layout; users only saw a text badge. | done |
| P0-2 | Goal loop | `QueryEngine` had reactive goal APIs, but TUI/REPL users could not set, inspect, or clear a goal. | done |
| P0-3 | TUI app state | `TUIApp` kept unused `Logo`/`Container` members while rendering through `TUILayoutRenderer`. | done |
| P1-1 | Markdown renderer | Dead loop state in `core/markdown.mjs` added noise and maintenance risk. | done |
| P1-2 | Terminal input | CSI modifier decoding treated `alt` and `meta` as identical, causing ambiguous key events. | done |
| P1-3 | Tool result rendering | `stripRipgrepPrefix()` was a stub, so Grep/Glob output could retain noisy absolute paths. | done |
| P1-4 | Render performance | Spinner/streaming updates forced whole-screen redraws, causing avoidable flicker and write volume. | done |
| P1-5 | InputBox legacy render | Initial audit marked `InputBox.render()` as dead, but `src/tui/TUIController.mjs` still calls it. | false positive |
| R-1 | Mascot layout | Mascot output needed layered fallback: inline image when supported, ASCII block otherwise. | done |
| R-2 | Header/layout | Mascot rendering needed its own layout block to avoid being consumed during measurement. | done |
| R-3 | Coordinator access | `Coordinator` existed as a tool, but there was no explicit slash command for users. | done |
| S-1 | Provider failover | Custom/mock provider objects passed to `query()` could be omitted from proxy failover chains. | done |
| S-2 | Shutdown stability | Command history persistence failures could throw during `QueryEngine.close()` in restricted environments. | done |

## Execution Plan

| Phase | Work | Result |
|---|---|---|
| A | Refactor mascot rendering into inline-image and ASCII fallback paths. | done |
| B | Add `/goal` to shared command catalog, TUI, and REPL. | done |
| C | Remove unused TUI app members and switch rendering to diff-frame output. | done |
| D | Clean small logic defects: markdown dead state, CSI modifiers, Grep path rendering. | done |
| E | Add explicit `/coordinator` and `/coord` command entry points. | done |
| F | Harden provider/shutdown edges discovered during full verification. | done |
| G | Add focused regression tests and run full release verification. | done |

## Implemented Changes

| Area | Files |
|---|---|
| Mascot rendering and layout | `src/tui/MascotManager.mjs`, `src/tui/app/TUILayoutRenderer.mjs` |
| Diff-frame TUI rendering and cleanup | `src/tui/app/index.mjs` |
| Goal commands | `src/tui/CommandCatalog.mjs`, `src/tui/commands/TUICommandHandler.mjs`, `src/services/repl.mjs` |
| Coordinator commands | `src/tui/CommandCatalog.mjs`, `src/tui/commands/TUICommandHandler.mjs`, `src/services/repl.mjs` |
| Terminal input parsing | `src/tui/ScreenManager.mjs` |
| Rich tool result rendering | `src/tui/runtime/TUIRuntime.mjs` |
| Markdown cleanup | `src/tui/core/markdown.mjs` |
| Proxy/provider compatibility | `src/proxy/proxyStream.mjs` |
| QueryEngine close resilience | `src/query/QueryEngine.mjs` |

## New or Updated Tests

| Coverage | Files |
|---|---|
| Frame diff rendering and CSI modifier parsing | `src/tui/command-input-keybinds.test.mjs` |
| Mascot ASCII fallback and inline image single-render behavior | `src/tui/tui-runtime.test.mjs` |
| TUI `/goal` set/show/clear | `src/tui/tui-runtime.test.mjs` |
| REPL `/goal` set/show/clear | `src/services/repl.test.mjs` |
| TUI `/coordinator` parse and runtime tool route | `src/tui/tui-runtime.test.mjs` |
| REPL `/coordinator` runtime tool route | `src/services/repl.test.mjs` |
| Grep absolute path prefix reduction | `src/tui/__tests__/u2-u4-render.test.mjs` |
| QueryEngine close history error degradation | `src/query/QueryEngine.test.mjs` |

## Verification

| Command | Result |
|---|---|
| `D:\Apps\node\node.exe --test src\tui\*.test.mjs src\tui\__tests__\*.test.mjs` | 155 tests / 155 pass / 0 fail |
| `D:\Apps\node\npm.cmd test` | 1472 tests / 1464 pass / 0 fail / 8 skipped |
| `D:\Apps\node\npm.cmd run verify` | all checks passed |

`npm run verify` covered UTF-8 checks, `.env.example` validation, package metadata, ESM/syntax gates, full test suite, `npm audit`, provider mock smoke, install smoke, and package dry-run contents. The dry-run package still contains 327 files and no forbidden paths.

## Commercial Readiness Notes

The offline release gate is green. Remaining commercial hardening that requires external state should be tracked separately:

| Area | Required external input |
|---|---|
| Live provider matrix | Real API keys and explicit `CHOVY_LIVE_TEST=1` / live smoke runs. |
| Long-running stability | Multi-hour TUI sessions with real streaming providers and large workspaces. |
| Performance benchmark | Baseline vs optimized terminal write volume and end-to-end latency on target terminals. |
| Security sign-off | Final review of permission prompts, workspace boundary handling, and package contents before public distribution. |
