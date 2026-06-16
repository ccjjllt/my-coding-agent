# Configuration

Languages: **English** | [简体中文](configuration.zh-CN.md)

Two surfaces:

- `.env` — secrets and behavior flags. Git-ignored.
- `chovy.json` — per-project defaults (model, default agent, permission mode,
  theme, enabled/disabled providers).

## .env

Copy `.env.example` to `.env` and fill in at least one provider key. Empty
keys are skipped. `npm run verify` enforces that `.env.example` only contains
placeholders.

## chovy.json

```json
{
  "model": "minimax/MiniMax-M2.7",
  "default_agent": "build",
  "permissionMode": "default",
  "theme": "terminal",
  "enabled_providers": null,
  "disabled_providers": null
}
```

Inspect the resolved configuration without entering the TUI:

```bash
node bin/tui.mjs --print-config
node bin/tui.mjs --print-providers
```

## Behavior flags

See the flag table in the project README. All flags are optional; defaults
ship safe-on. Disable an individual feature by exporting `CHOVY_*=0` (or `1`
for the explicit-disable flags noted in the table).
