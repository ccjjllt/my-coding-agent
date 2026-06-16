# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project adheres to
Semantic Versioning.

## [Unreleased]

### Added

- Public-facing user docs under `docs/user/`.
- GitHub Actions CI matrix (Linux/macOS/Windows x Node 20/22).
- Open-source governance files: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`, issue & PR templates.
- Bilingual user documentation: `README.zh-CN.md` plus
  `docs/user/*.zh-CN.md`. Each English page links to its Chinese
  counterpart and vice versa.

### Changed

- Trimmed `package.json#files` so the npm tarball ships only public docs.
- Strengthened `scripts/verify.mjs` package-content guard with explicit
  forbidden paths for internal audits, design history, and build residue.
- Tightened `.gitignore` for local agent state and one-shot codemods.

### Removed

- `src/tui-legacy/` (pre-React ANSI TUI backup; superseded by `src/tui/react/`).
- `scripts/legacy/` (one-shot codemods that already landed).
- `docs/audits/`, `docs/external-audits/`, `docs/tui-audit/`, and several
  internal-only design / audit / release-readiness docs.
- `docs/compose/` historical design plans and specs.
- Tracked `.claude/memory.md` placeholder.
- Run residue: `tui-test-out.txt`, `tui_npm_err.log`.
