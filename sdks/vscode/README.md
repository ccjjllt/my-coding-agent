# Chovy Code VS Code Extension

This is the first-party VS Code adapter for Chovy Code. It is intentionally thin: editor lifecycle code lives here, while reusable protocol behavior lives in `src/ide/`.

## Commands

- `chovy.openTerminal`: focus an existing Chovy terminal or start `chovy --port <port>`.
- `chovy.openNewTerminal`: always start a new Chovy terminal with a local control port.
- `chovy.addFilepathToTerminal`: append the active editor file reference, including selected line ranges such as `@src/app.mjs#L12-L20`.

## Development

Open this repository in VS Code, then use the extension manifest in `sdks/vscode/package.json` as the extension root. The extension entrypoint imports Chovy's ESM bridge directly from `../../src/ide/VscodeBridge.mjs`, so it is best used from the monorepo checkout until a bundled VSIX build is added.

