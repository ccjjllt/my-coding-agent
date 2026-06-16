# CLI Reference

Languages: **English** | [简体中文](cli.zh-CN.md)

```text
chovy [path]                      Open project at <path> (default: cwd)
  -m, --model <id>                provider/model selector
  --mode <build|plan|...>         work mode
  --permission <mode>             permission mode
  --port <num>                    editor bridge port
  --no-build                      skip auto rebuild of dist/tui
  --print-providers               list configured providers and exit
  --print-config                  print resolved config and exit
  --help                          show full help
  --dangerously-skip-permissions  alias for bypassPermissions
```

Installed bins: `chovy`, `chovycode`, `cc`.

## Slash commands (in TUI)

| Command | Effect |
|---|---|
| `/help` | Built-in command reference |
| `/mode` | Switch work mode |
| `/permission` | Switch permission mode |
| `/model` | Switch model |
| `/agents` | List/select sub-agents |
| `/memory` / `/memory write <text>` | Show or append memory |
| `/goal [set <text>\|clear]` | Show or set the current goal |
| `/distill` | Mine repeated workflows |
| `/diff` | Workspace diff via argv-safe `git` |
| `/clear` | Clear the transcript window |
| `/exit` | Quit |

## Editor bridge

```bash
node bin/tui.mjs --port 27654
```

Localhost-only control surface:

```
GET  http://localhost:27654/app
POST http://localhost:27654/tui/append-prompt
```

Append a prompt:

```json
{ "text": "In @src/app.mjs#L12-L20", "submit": false }
```

Submit immediately by setting `"submit": true`. The same `InputProcessor` is
used for manual prompts, REPL prompts, voice submission, and editor appends.
