# 命令行参考

Languages: [English](cli.md) | **简体中文**

```text
chovy [path]                      在 <path> 启动（默认当前目录）
  -m, --model <id>                provider/model 选择
  --mode <build|plan|...>         工作模式
  --permission <mode>             权限模式
  --port <num>                    编辑器桥接端口
  --no-build                      跳过 dist/tui 自动重建
  --print-providers               打印已配置服务商后退出
  --print-config                  打印解析后的配置后退出
  --help                          打印完整帮助
  --dangerously-skip-permissions  bypassPermissions 别名（仅限可信本地）
```

可执行别名：`chovy`、`chovycode`、`cc`。

## 斜杠命令（TUI 内）

| 命令 | 作用 |
|---|---|
| `/help` | 内置命令帮助 |
| `/mode` | 切换工作模式 |
| `/permission` | 切换权限模式 |
| `/model` | 切换模型 |
| `/agents` | 列出/选择子 Agent |
| `/memory` / `/memory write <text>` | 查看或追加记忆 |
| `/goal [set <text>\|clear]` | 查看或设置当前目标 |
| `/distill` | 提炼重复出现的工作流 |
| `/diff` | 通过 argv 安全的 git 调用打印变更 |
| `/clear` | 清空对话区 |
| `/exit` | 退出 |

## 编辑器桥接

```bash
node bin/tui.mjs --port 27654
```

仅监听 localhost 的控制面：

```
GET  http://localhost:27654/app
POST http://localhost:27654/tui/append-prompt
```

追加一段 prompt：

```json
{ "text": "In @src/app.mjs#L12-L20", "submit": false }
```

`submit: true` 时立即按主流程提交。手工输入、REPL、语音输入与编辑器追加
共用同一份 `InputProcessor`，安全/上下文规则一致。
