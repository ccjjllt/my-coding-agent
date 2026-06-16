# Contributing to Chovy Code

Thanks for your interest. This project is pure ESM JavaScript (`.mjs`) with
a React/Ink TUI.

## Dev setup

```bash
npm install
cp .env.example .env
npm run build
node bin/tui.mjs
```

## Workflow

1. Branch from `main`: `feat/<topic>`, `fix/<topic>`, or `chore/<topic>`.
2. Code: `.mjs` ESM only, no `require`, follow surrounding style (Chinese
   comments allowed near existing Chinese comments).
3. Tests: add `*.test.mjs` next to the change.
4. Local gate: `npm run verify` must be green.
5. Open a PR with the template; mark drafts during work-in-progress.

## Reporting bugs

Use GitHub Issues with:

- Steps to reproduce
- Expected vs actual
- `node --version`, OS, terminal
- Output of `node bin/tui.mjs --print-config` (redact keys)

## Security

See README "Security & Privacy". Use GitHub Security Advisories for private
reports.
