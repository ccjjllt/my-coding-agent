# Chovy Code TUI React Runtime Audit

Date: 2026-06-15

Updated: 2026-06-16

## Scope

This audit focused on the production TUI path used by `bin/tui.mjs`, the React/Ink app under `src/tui/react/`, the runtime bridge in `src/tui/runtime/TUIRuntime.mjs`, and the command/tool integration surface.

Reference projects reviewed:

- `D:/Desktop/MiMo-Code-main/packages/opencode/src/cli/cmd/tui/component/prompt/index.tsx`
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

Next recommended phases:

1. Performance pass: benchmark render frequency during long tool streams and compact high-volume message updates.
2. Plugin panel polish: add richer plugin-side rendering affordances only after the compact sidebar/action API proves stable.
3. Full interactive smoke: run a manual TTY session with real provider credentials and exercise model/session/plugin flows.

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
- `bin/tui.mjs` now returns help before checking or importing the React bundle.
- `src/tui/__tests__/react-autocomplete.test.mjs`, `src/tui/__tests__/react-bridge.test.mjs`, and `src/tui/tui-runtime.test.mjs` cover the new React input, bridge, runtime, and command contracts.

## Verification

Passed targeted verification:

- `npm run build`
- `node --check bin/tui.mjs`
- `node --check src/tui/runtime/TUIRuntime.mjs`
- `node --check src/tui/commands/TUICommandHandler.mjs`
- `node --test src/tui/__tests__/react-autocomplete.test.mjs`
- `node --test src/tui/__tests__/react-bridge.test.mjs`
- `node --test src/tui/__tests__/react-sidebar.test.mjs`
- `node --test src/tui/runtime/TUIEarlyInput.test.mjs src/tui/runtime/TUIShutdown.test.mjs`
- `node --test src/tui/runtime/TUIPluginRuntime.test.mjs`
- `node --test src/tui/tui-runtime.test.mjs`
- `node --test src/tui/__tests__/visual.test.mjs src/tui/__tests__/defects.test.mjs`

Passed full-suite verification:

- `node --test src/**/*.test.mjs`: 1684 tests, 1676 passed, 8 live tests skipped, 0 failed
- `D:\Apps\node\npm.cmd run verify`: all checks passed, including UTF-8, `.env.example`, package metadata, ESM constraints, TUI build, syntax checks, full tests, `npm audit`, provider smoke, install smoke, and pack contents; package dry-run contains 363 files and no forbidden paths
- `git diff --check`: passed; Git reported only Windows LF-to-CRLF working-copy warnings
