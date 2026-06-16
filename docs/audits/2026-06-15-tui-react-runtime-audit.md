# Chovy Code TUI React Runtime Audit

Date: 2026-06-15

Updated: 2026-06-16

## Scope

This audit focused on the production TUI path used by `bin/tui.mjs`, the React/Ink app under `src/tui/react/`, the runtime bridge in `src/tui/runtime/TUIRuntime.mjs`, and the command/tool integration surface.

Reference projects reviewed:

- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/component/prompt/index.tsx`
- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/component/prompt/history.tsx`
- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/component/dialog-command.tsx`
- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/plugin/runtime.ts`
- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/feature-plugins/sidebar/context.tsx`
- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/context/event.ts`
- `D:/Desktop/cc-haha-main/src/main.tsx`
- `D:/Desktop/cc-haha-main/src/utils/earlyInput.ts`
- `D:/Desktop/cc-haha-main/src/utils/gracefulShutdown.ts`
- `D:/Desktop/cc-haha-main/src/utils/permissions/permissionSetup.ts`
- `D:/Desktop/cc-haha-main/docs/ui-clone/02-ui-design-spec.md`

Current Chovy capability inventory:

- Slash command catalog: 54 built-in commands from `src/tui/CommandCatalog.mjs`
- Tool registry: 34 tools from `src/tools/index.mjs`
- Product entrypoint: `bin/tui.mjs` loads the built React TUI from `dist/tui/index.mjs`

## Audit Findings

### P0: React TUI dropped entrypoint provider/model/config

`bin/tui.mjs` resolved provider, model, permission mode, and config correctly, but `src/tui/react/useChovyEngine.ts` created `TUIRuntime` with only `{ cwd }` and empty args. This could make the UI show one model while the engine ran another provider/model selected by fallback resolution.

Status: fixed.

Changed files:

- `bin/tui.mjs`
- `src/tui/react/index.tsx`
- `src/tui/react/useChovyEngine.ts`
- `src/tui/runtime/TUIRuntime.mjs`

### P0: Prompt input had two independent sources of truth

`App.tsx` handled keyboard input and submission with one `useInputState`, while `PromptInput.tsx` rendered a separate `useInputState`. Typed content could be submitted but not displayed, which is a hard usability break for the main coding-agent loop.

Status: fixed.

Changed files:

- `src/tui/react/components/App.tsx`
- `src/tui/react/components/PromptInput.tsx`

### P0/P1: Control server was implemented but not started in React path

`TUIRuntime.startControlServer()` supports `--port` and external prompt append/submit flows, but the React engine hook never called it. The feature existed in runtime tests but was absent from the product path.

Status: fixed.

Changed file:

- `src/tui/react/useChovyEngine.ts`

### P1: Theme command contract was broken in React shim

Slash command handling expects `app.setTheme(name)` to return the applied theme name or a falsy value. `ReactAppShim.setTheme()` mutated local state and returned `undefined`, so `/theme ios` could be reported as unknown even after state changed.

Status: fixed.

Changed file:

- `src/tui/react/engineBridge.ts`

### P1: Header/prompt separators were invisible

`Header.tsx` and `PromptInput.tsx` rendered zero-length rules with `repeat(0)`. This weakened the intended iOS-simple, ClaudeCode-like terminal structure.

Status: fixed.

Changed files:

- `src/tui/react/components/Header.tsx`
- `src/tui/react/components/PromptInput.tsx`
- `src/tui/react/components/StatusLine.tsx`

### P1: Model/session pickers were placeholders

The React bridge exposed `openModelPicker()` and `openSessionPicker()`, and the codebase already had dialog components, but the production App rendered only static instructions for model/session picker flows. `/model` without arguments could open a picker that returned no useful model, and `/resume` without a session id could not use the picker at all.

Status: fixed.

Changed files:

- `src/tui/react/useChovyEngine.ts`
- `src/tui/react/components/App.tsx`
- `src/tui/react/components/dialogs/ModelDialog.tsx`
- `src/tui/react/components/dialogs/SessionListDialog.tsx`
- `src/tui/react/components/dialogs/ThemeDialog.tsx`
- `src/tui/commands/TUICommandHandler.mjs`

### P1: React prompt autocomplete was not wired

The legacy full-screen TUI supported slash-command and `@file` suggestions, but the React TUI had only the state shape for suggestions. The production React input did not instantiate `SlashCommands`/`FileReference`, did not generate suggestions as text changed, and did not render or accept suggestions with keyboard controls.

Status: fixed.

Changed files:

- `src/tui/react/autocomplete.ts`
- `src/tui/react/components/App.tsx`
- `src/tui/react/components/SuggestionList.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-autocomplete.test.mjs`

### P1: React prompt history was absent from the primary input path

MiMo Code's TUI wraps the app in `PromptHistoryProvider`, persists bounded prompt history, and routes `history_previous`/`history_next` from the prompt keydown path when autocomplete is not active. Chovy's React path had no equivalent: submitted prompts were not remembered, Up/Down did nothing outside suggestion dialogs, and users could not recall or edit previous prompts without using transcript history commands. The React input state now owns an in-memory bounded prompt history, records successful command/user submits, restores the active draft when navigating back to the newest position, and advertises the shortcut in the bounded prompt hint.

Status: fixed.

Changed files:

- `src/tui/react/promptHistory.ts`
- `src/tui/react/hooks/useInputState.ts`
- `src/tui/react/components/App.tsx`
- `src/tui/react/frameChrome.ts`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-prompt-history.test.mjs`

### P1: React prompt editing was append-only and cursorless

MiMo Code maps `input_*` keybinds into its textarea, including left/right, Ctrl+A/E, Alt/Ctrl word movement, Ctrl+K/U, Ctrl+W, Delete, and multiline Up/Down behavior. Chovy's React prompt had no cursor model: all typing appended to the end, Backspace only deleted the final UTF-16 code unit, and Ctrl+A/E/K/W/Alt+B/F/D/Left/Right could not edit an existing prompt. This made prompt history recall and mid-line command/file completion much weaker than the reference TUI. The React input now uses a code-point cursor state machine, supports line/word movement and deletion, avoids splitting emoji/surrogate pairs, uses cursor position for autocomplete detection, and renders an inverse cursor in the prompt.

Status: fixed.

Changed files:

- `src/tui/react/promptEditor.ts`
- `src/tui/react/hooks/useInputState.ts`
- `src/tui/react/components/App.tsx`
- `src/tui/react/components/PromptInput.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-prompt-editor.test.mjs`

### P1: Sidebar/context extension slots were missing

MiMo Code exposes sidebar-oriented plugin/context surfaces, while Chovy's React TUI had no equivalent slot for runtime context, tool activity, or future plugin panels. The only dense status surface was the one-line footer, which made wide terminals underused and left plugin-style additions without a stable UI contract.

Status: fixed.

Changed files:

- `src/tui/react/types.ts`
- `src/tui/react/sidebar.ts`
- `src/tui/react/components/App.tsx`
- `src/tui/react/components/SidebarPanel.tsx`
- `src/tui/react/engineBridge.ts`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-sidebar.test.mjs`
- `src/tui/__tests__/react-bridge.test.mjs`

### P0/P1: React theme color access could crash at render time

React/Ink components used `t.brand.hex()` and similar calls as if the semantic theme object returned raw Ink color values. Chalk's native `.hex()` requires a color argument, so rendering affected components could throw a `TypeError`. The theme layer now augments semantic chalk instances so the existing UI contract works both for text styling and Ink color props.

Status: fixed.

Changed files:

- `src/tui/react/theme.ts`
- `src/tui/__tests__/visual.test.mjs`

### P1: Plugin runtime was not observable from the production TUI

Chovy had a core `PluginRegistry` with hooks, but the TUI command created a short-lived registry only for `/plugins` output. React startup, sidebar state, and plugin load errors had no shared runtime summary. A malformed project plugin could surface as a command failure instead of a degraded plugin state, and wide-terminal plugin slots had no data source.

Status: fixed.

Changed files:

- `src/tui/runtime/TUIPluginRuntime.mjs`
- `src/tui/runtime/TUIRuntime.mjs`
- `src/tui/react/useChovyEngine.ts`
- `src/tui/commands/TUICommandHandler.mjs`
- `src/tui/CommandCatalog.mjs`
- `src/tui/runtime/TUIPluginRuntime.test.mjs`
- `src/tui/tui-runtime.test.mjs`

### P1: Plugins could not contribute TUI panels or actions

MiMo Code's TUI plugin runtime has explicit UI contribution points, but Chovy's plugin surface stopped at hooks and `/plugins` metadata. Plugin authors could not add compact sidebar panels or expose low-risk TUI actions without modifying core commands.

Status: fixed.

Changed files:

- `src/plugins/Plugin.mjs`
- `src/tui/runtime/TUIPluginRuntime.mjs`
- `src/tui/commands/TUICommandHandler.mjs`
- `src/tui/CommandCatalog.mjs`
- `src/tui/react/useChovyEngine.ts`
- `src/tui/runtime/TUIPluginRuntime.test.mjs`
- `src/tui/tui-runtime.test.mjs`

### P1: Entrypoint help loaded the React bundle before returning

`bin/tui.mjs --help` checked and imported the built React TUI bundle before parsing the help flag. In slower or sandboxed environments this made help output unnecessarily slow and could make the smoke test flaky. The help path now parses args and returns before dist build/import work.

Status: fixed.

Changed file:

- `bin/tui.mjs`

### P1: Startup keystrokes could be lost before React prompt readiness

cc-haha captures early terminal input so fast typists do not lose prompt text typed while the app initializes. Chovy previously had no equivalent startup buffer. The entrypoint now captures interactive TTY input after help parsing, consumes it before rendering, and passes it as `initialInput` to the React prompt without auto-submitting.

Status: fixed.

Changed files:

- `bin/tui.mjs`
- `src/tui/runtime/TUIEarlyInput.mjs`
- `src/tui/runtime/TUIEarlyInput.test.mjs`
- `src/tui/react/index.tsx`
- `src/tui/react/components/App.tsx`

### P1: Shutdown cleanup was not idempotent or terminal-safe

The entrypoint handled signals with direct `unmount()` plus `process.exit()`, and `TUIRuntime.close()` could stop midway if any cleanup step threw. The TUI now has a small shutdown helper that resets terminal modes synchronously, bounds stalled Ink unmount, handles unhandled rejections through the same path, and makes runtime close best-effort/idempotent.

Status: fixed.

Changed files:

- `bin/tui.mjs`
- `src/tui/runtime/TUIShutdown.mjs`
- `src/tui/runtime/TUIShutdown.test.mjs`
- `src/tui/runtime/TUIRuntime.mjs`
- `src/tui/tui-runtime.test.mjs`

### P1: Streaming updates rendered at token/event granularity

`ReactAppShim` emitted a React `change` event on every assistant delta, thinking delta, and metrics update. During long model streams this could schedule one React render per small chunk, even though the UI only needs the latest accumulated live text and metrics within the same tick. The bridge now coalesces these high-frequency paths into one microtask-level change while keeping terminal assistant messages, dialogs, tool completions, theme changes, and sidebar updates immediate.

Status: fixed.

Changed files:

- `src/tui/react/engineBridge.ts`
- `src/tui/__tests__/react-bridge.test.mjs`

### P1: React help panel used a static reduced command list

`CommandCatalog.mjs` already exposed the full slash-command surface, but the React `/help` overlay carried a hand-written subset. This made shipped capabilities such as token usage, plugins, MCP, watcher, voice, LSP, and worktrees harder to discover from the primary ClaudeCode-style command surface. After switching to the full catalog, the panel also needed a bounded viewport so small terminals would not be flooded by all commands at once. The help panel now builds from the shared command catalog, paginates the flattened rows, and supports Up/Down/PageUp/PageDown/Home/End navigation while keeping command metadata, usage strings, categories, and keybind hints in one source of truth.

Status: fixed.

Changed files:

- `src/tui/react/components/dialogs/HelpDialog.tsx`
- `src/tui/react/components/App.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-help.test.mjs`

### P1: Message history relied on terminal scrollback instead of a TUI viewport

`MessageList.tsx` rendered every message and left PageUp/PageDown to terminal scrollback. This made the React TUI grow without a stable message viewport, so the prompt, status line, dialogs, and sidebars could be pushed around by long sessions instead of behaving like a bounded ClaudeCode-style terminal app. The React path now flattens the message timeline into a bounded window, tracks scroll offset in the bridge state, and uses PageUp/PageDown to move through older/newer history while fresh messages return to the latest view.

Status: fixed.

Changed files:

- `src/tui/react/messageWindow.ts`
- `src/tui/react/components/MessageList.tsx`
- `src/tui/react/components/App.tsx`
- `src/tui/react/engineBridge.ts`
- `src/tui/react/useChovyEngine.ts`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-message-window.test.mjs`
- `src/tui/__tests__/react-bridge.test.mjs`

### P1: Single long messages could still overflow the bounded viewport

After the message timeline became item-windowed, one very long assistant answer, thinking block, diff, or tool result could still render hundreds of lines inside a single visible item. That meant the terminal frame could still push the prompt and status line off-screen during long tool output or verbose model streaming. Message content now has a second line-level display budget, including live streaming blocks, and renders a compact omitted-lines marker when content exceeds the current terminal-sized budget. Live streaming blocks preserve the newest visible lines so the user can still see current generation progress after older streamed lines are folded.

Status: fixed.

Changed files:

- `src/tui/react/messageContent.ts`
- `src/tui/react/components/MessageRow.tsx`
- `src/tui/react/components/MessageList.tsx`
- `src/tui/react/components/App.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-message-content.test.mjs`

### P1: Status line could wrap on long model/provider labels

The React footer rendered raw model, provider, mode, token, cost, and session fields without a width budget. Long model/provider names could wrap the status line in narrow terminals, which breaks the fixed-frame TUI contract and can push the prompt or sidebar boundary around. The status line now uses a bounded view model that truncates low-priority labels first, compacts token counts when needed, and preserves high-value context, cost, and session information within the current main-column width.

Status: fixed.

Changed files:

- `src/tui/react/statusLine.ts`
- `src/tui/react/components/StatusLine.tsx`
- `src/tui/react/components/App.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-status-line.test.mjs`

### P1: Header and prompt hint chrome could wrap in narrow terminals

After the footer was bounded, the top header and prompt hint still rendered raw provider/mode labels and a long fixed shortcut string. At the minimum 60-column layout, the prompt hint plus mode/permission badges could wrap, and long provider names could wrap the header. The fixed frame chrome now uses width-bounded view helpers for both regions, keeping the header rule, provider label, hint text, and mode/permission badges within the current column width.

Status: fixed.

Changed files:

- `src/tui/react/frameChrome.ts`
- `src/tui/react/components/Header.tsx`
- `src/tui/react/components/PromptInput.tsx`
- `src/tui/react/index.tsx`
- `src/tui/__tests__/react-frame-chrome.test.mjs`

## Execution Plan

Completed in this pass:

1. Keep CLI-resolved provider/model/config as the source of truth from `bin/tui.mjs` into `TUIRuntime`.
2. Collapse React prompt input into one App-owned state and make `PromptInput` a pure view.
3. Wire external prompt append/submit through `ReactAppShim.appendPromptText()` and the normal submit event.
4. Start the runtime control server from the production React TUI lifecycle.
5. Make React theme switching use the same theme registry contract as the slash command layer.
6. Replace invisible separators and fragile block status glyphs with stable compact terminal UI.
7. Add regression tests for React bridge submission, theme contract, and resolved-provider constructor wiring.
8. Replace placeholder model/session picker panels with real provider/session options and keyboard-driven selection.
9. Route `/resume` without arguments through the React session picker when available.
10. Add React prompt autocomplete for slash commands and `@file` references, including keyboard navigation and acceptance.
11. Add a wide-terminal sidebar slot model for runtime, context, tool activity, and future plugin sections.
12. Expose sidebar set/append/clear methods through `ReactAppShim` and the bundled React TUI entrypoint.
13. Fix semantic theme color access so React/Ink components can safely use theme colors at render time.
14. Add a TUI-facing plugin runtime wrapper that converts plugin registry state into command output and sidebar state.
15. Load plugin runtime status during React startup and degrade malformed plugins into warning state instead of crashing the TUI surface.
16. Make `bin/tui.mjs --help` return before React bundle build/import work.
17. Add plugin-owned TUI sidebar/action contributions with `/plugin actions` and `/plugin run <plugin.action>` command support.
18. Capture early startup keystrokes and prefill the React prompt as non-submitted `initialInput`.
19. Add terminal-safe, idempotent shutdown helpers and best-effort runtime close.
20. Coalesce high-frequency streaming/metrics bridge updates to reduce React render pressure during long turns.
21. Drive the React `/help` overlay from the shared slash-command catalog so every built-in capability is discoverable.
22. Bound and paginate the React `/help` overlay so the full command catalog remains usable on small terminals.
23. Add a bounded React message-history viewport with PageUp/PageDown scrolling instead of relying on terminal scrollback.
24. Add per-message and live-stream line budgets so a single long content block cannot overflow the bounded TUI frame.
25. Preserve the newest visible lines for over-budget live assistant/thinking streams instead of freezing the view on the earliest streamed lines.
26. Bound the React footer status line by terminal width so long provider/model labels cannot wrap the fixed TUI frame.
27. Bound the React header and prompt hint chrome so provider labels, shortcuts, and mode badges remain single-line in narrow terminals.
28. Add bounded React prompt history with Up/Down recall and draft restoration in the primary input path.
29. Add cursor-aware React prompt editing with line/word movement, deletion, multiline navigation, and cursor-position autocomplete.

Next recommended phases:

1. Full interactive smoke: run a manual TTY session with real provider credentials and exercise model/session/plugin flows.
2. Plugin panel polish: add richer plugin-side rendering affordances only after the compact sidebar/action API proves stable.
3. Deep performance trace: capture real terminal frame timing for long tool streams and optimize renderer hot spots beyond bridge event coalescing.

## Implemented Code

The optimized code is in the working tree. Main implementation points:

- `bin/tui.mjs` now passes `resolved`, `config`, and normalized `args` into `startTUI()`.
- `src/tui/runtime/TUIRuntime.mjs` accepts an injected `resolved` provider/model object and prefers it over re-resolution.
- `src/tui/react/useChovyEngine.ts` now builds runtime config/args from the entrypoint options, subscribes/unsubscribes engine events cleanly, starts the control server, and closes runtime on unmount.
- `src/tui/react/engineBridge.ts` now applies real themes, exposes theme names, and routes appended prompt text into normal submit flow.
- `src/tui/react/components/App.tsx` owns prompt state, including an input text ref for stable external append handling.
- `PromptInput`, `Header`, and `StatusLine` were simplified into compact, stable terminal views.
- `src/tui/react/useChovyEngine.ts` now builds model picker options from the provider registry and session picker options from the active session bridge.
- `ModelDialog`, `SessionListDialog`, and `ThemeDialog` are controlled display components driven by App-level keyboard state.
- `src/tui/commands/TUICommandHandler.mjs` routes `/resume` without arguments through the React session picker when available.
- `src/tui/react/autocomplete.ts` centralizes slash-command and `@file` suggestion detection, generation, movement, and acceptance.
- `src/tui/react/components/SuggestionList.tsx` renders compact command/file suggestions directly above the prompt.
- `src/tui/react/sidebar.ts` builds bounded runtime/context/activity side panels and merges custom sidebar sections.
- `src/tui/react/components/SidebarPanel.tsx` renders a low-noise wide-terminal sidebar without changing narrow terminal behavior.
- `src/tui/react/engineBridge.ts` exposes `setSidebarSections()`, `appendSidebarSection()`, and `clearSidebarSections()` for runtime/plugin use.
- `src/tui/react/theme.ts` now gives semantic chalk theme entries a no-argument `.hex()` color contract for Ink rendering.
- `src/tui/runtime/TUIPluginRuntime.mjs` wraps `PluginRegistry` with load/error summary, command rendering, and sidebar-section generation.
- `src/plugins/Plugin.mjs` now preserves plugin-exported `tui` contributions alongside hook registration.
- `src/tui/runtime/TUIPluginRuntime.mjs` normalizes plugin-owned sidebar sections and bounded action registrations.
- `src/tui/commands/TUICommandHandler.mjs` reuses the runtime plugin summary for `/plugins`, lists `/plugin actions`, runs `/plugin run <plugin.action>`, and updates the React sidebar when available.
- `src/tui/react/useChovyEngine.ts` loads plugin runtime state during startup and warns without taking down the TUI when plugin loading degrades.
- `src/tui/runtime/TUIEarlyInput.mjs` captures startup keystrokes from interactive TTY stdin and feeds them into React as `initialInput`.
- `src/tui/runtime/TUIShutdown.mjs` centralizes terminal reset, signal/exception shutdown, and bounded Ink unmount.
- `src/tui/runtime/TUIRuntime.mjs` now closes resources once, continues after cleanup failures, and records close errors for inspection.
- `src/tui/react/engineBridge.ts` now batches assistant/thinking deltas and metrics updates into one bridge change per microtask.
- `src/tui/react/components/dialogs/HelpDialog.tsx` now renders command groups from `CommandCatalog.mjs` instead of a static reduced list and slices them into a scrollable viewport.
- `src/tui/react/messageWindow.ts` and `src/tui/react/components/MessageList.tsx` now bound the visible conversation timeline and expose older/newer markers for PgUp/PgDn history navigation.
- `src/tui/react/messageContent.ts` centralizes newline normalization, head/tail display-line budgeting, and omitted-line marker formatting.
- `src/tui/react/components/MessageRow.tsx` and `src/tui/react/components/MessageList.tsx` now cap plain text, markdown, diff, thinking, tool, and live-stream blocks with the same line-budget contract.
- Live assistant/thinking blocks use tail-mode line budgeting and render earlier-line omission above the newest streamed lines.
- `src/tui/react/statusLine.ts` now builds a width-bounded status view that truncates long model/provider/mode labels before dropping critical context/cost/session indicators.
- `src/tui/react/components/StatusLine.tsx` renders the bounded view within `mainWidth` instead of allowing the footer to wrap.
- `src/tui/react/frameChrome.ts` now builds width-bounded header and prompt-hint views for the fixed top/bottom TUI chrome.
- `src/tui/react/components/Header.tsx` and `src/tui/react/components/PromptInput.tsx` render those bounded views so long provider names and shortcut text do not wrap the frame.
- `src/tui/react/promptHistory.ts` centralizes bounded prompt history recording, navigation, and draft restoration.
- `src/tui/react/hooks/useInputState.ts` now owns prompt-history state in addition to editable text.
- `src/tui/react/components/App.tsx` records submitted prompts and routes Up/Down to history recall when no picker, dialog, or suggestion list is active.
- `src/tui/react/frameChrome.ts` now includes the Up history shortcut in the first prompt hint variant while preserving width-bounded fallbacks.
- `src/tui/react/promptEditor.ts` centralizes code-point-safe cursor editing, line/word movement, deletion, newline insertion, and cursor rendering segments.
- `src/tui/react/hooks/useInputState.ts` now stores `{text,cursor}` and delegates editing keys to the shared prompt editor helper.
- `src/tui/react/components/App.tsx` normalizes Ink key events, sends cursor position into autocomplete detection, and lets Up/Down navigate prompt history only at input boundaries.
- `src/tui/react/components/PromptInput.tsx` renders the current cursor with inverse video instead of displaying append-only text.
- `bin/tui.mjs` now returns help before checking or importing the React bundle.
- `src/tui/__tests__/react-autocomplete.test.mjs`, `src/tui/__tests__/react-bridge.test.mjs`, `src/tui/__tests__/react-frame-chrome.test.mjs`, `src/tui/__tests__/react-help.test.mjs`, `src/tui/__tests__/react-message-content.test.mjs`, `src/tui/__tests__/react-message-window.test.mjs`, `src/tui/__tests__/react-status-line.test.mjs`, and `src/tui/tui-runtime.test.mjs` cover the new React input, bridge, fixed frame chrome, help catalog, message content/window budgets, bounded status line, runtime, and command contracts.
- `src/tui/__tests__/react-prompt-history.test.mjs` covers prompt history recording, draft restoration, and the bounded shortcut hint.
- `src/tui/__tests__/react-prompt-editor.test.mjs` covers cursor insertion, Unicode-safe deletion, multiline movement, word editing, and cursor-index conversion for autocomplete.

## Verification

Passed targeted verification:

- `npm run build`
- `node --check bin/tui.mjs`
- `node --check src/tui/runtime/TUIRuntime.mjs`
- `node --check src/tui/commands/TUICommandHandler.mjs`
- `node --test src/tui/__tests__/react-autocomplete.test.mjs`
- `node --test src/tui/__tests__/react-bridge.test.mjs`
- `node --test src/tui/__tests__/react-frame-chrome.test.mjs`
- `node --test src/tui/__tests__/react-help.test.mjs`
- `node --test src/tui/__tests__/react-message-content.test.mjs`
- `node --test src/tui/__tests__/react-message-window.test.mjs`
- `node --test src/tui/__tests__/react-prompt-editor.test.mjs`
- `node --test src/tui/__tests__/react-prompt-history.test.mjs`
- `node --test src/tui/__tests__/react-sidebar.test.mjs`
- `node --test src/tui/__tests__/react-status-line.test.mjs`
- `node --test src/tui/runtime/TUIEarlyInput.test.mjs src/tui/runtime/TUIShutdown.test.mjs`
- `node --test src/tui/runtime/TUIPluginRuntime.test.mjs`
- `node --test src/tui/tui-runtime.test.mjs`
- `node --test src/tui/__tests__/visual.test.mjs src/tui/__tests__/defects.test.mjs`

Passed full-suite verification:

- `node --test src/**/*.test.mjs`: 1713 tests, 1705 passed, 8 live tests skipped, 0 failed
- `D:\Apps\node\npm.cmd run verify`: all checks passed, including UTF-8, `.env.example`, package metadata, ESM constraints, TUI build, syntax checks, full tests, `npm audit`, provider smoke, install smoke, and pack contents; package dry-run contains 369 files and no forbidden paths
- `git diff --check`: passed; Git reported only Windows LF-to-CRLF working-copy warnings
