# 配置说明

Languages: [English](configuration.md) | **简体中文**

两个入口：

- `.env`：密钥与行为开关。已加入 `.gitignore`。
- `chovy.json`：项目级默认值（model、默认 agent、权限模式、主题、
  启用/禁用的服务商）。

## .env

把 `.env.example` 复制为 `.env`，至少填入一个 provider key。
未填写的服务商会被跳过。`npm run verify` 强制要求 `.env.example`
里只能是占位符。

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

不进 TUI 即可查看解析后的配置：

```bash
node bin/tui.mjs --print-config
node bin/tui.mjs --print-providers
```

## 行为开关

完整开关表见仓库根 README。所有开关可选；默认值均为安全开。
关闭某项功能：默认开启的设 `CHOVY_*=0`，默认关闭的设为 `1`（参考表中标注）。
