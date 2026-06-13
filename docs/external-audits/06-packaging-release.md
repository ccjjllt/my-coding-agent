[90m[MiMo (OpenAI) / mimo-v2.5-pro / build][0m

[33m
Tool: TodoWrite[0m
[90m  Done[0m
[33m
Tool: Coordinator[0m
[90m  Done[0m
Let me read the key files directly in parallel.[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Bash[0m
[33m
Tool: Bash[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: Glob[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[33m
Tool: Read[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Now let me check a few more critical items:[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[33m
Tool: Glob[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
I have gathered all the evidence. Here is the complete audit report.

---

# npm 发布工程审计报告 — `chovy-code`

## 审计范围

package.json 配置、npm pack 内容、bin 入口、依赖关系、install smoke、安全审计、README/发布文档、市场发布风险。逐项标注问题严重度。

---

## 严重度: P0 — 阻断发布

### 1. 无 LICENSE 文件，package.json 无 `license` 字段

**证据:**
- 项目根目录不存在 `LICENSE`、`LICENSE.md`、`LICENSE.txt` 任何变体
- `package.json` 无 `license` 字段
- npm 会发出 `npm WARN ... No license field`，且法律上用户无法合法使用此包

**修复建议:**
- 在 `package.json` 添加 `"license": "MIT"` (或你选择的许可证)
- 在项目根目录创建 `LICENSE` 文件
- 将 `LICENSE` 加入 `files` 数组

---

### 2. `.env.example` 中硬编码了真实 API Key（密钥泄露）

**证据:**
`.env.example` 第 22 行:
```
MIMO_API_KEY=<redacted>
```

其他 key 都是空占位符，唯独 MiMo key 是真实值。该密钥已随 git 历史提交，已泄露。

**修复建议:**
1. 立即轮换 (rotate) 该 MIMO API Key
2. 将 `.env.example` 中该行改为空值: `MIMO_API_KEY=`
3. 用 `git filter-branch` 或 `BFG Repo Cleaner` 清理 git 历史中的泄露密钥

---

### 3. `agent` bin 名称过于通用，与现有包冲突

**证据:**
```json
"bin": {
    "agent": "./bin/agent.mjs",
    ...
}
```

npm 上已有 `agent` 包。全局安装后 `agent` 命令极可能与其他工具冲突。且 `agent` 名称完全不体现 `chovy-code` 品牌。

**修复建议:**
- 移除 `"agent"` bin 条目，只保留 `"chovy"` 和 `"chovy-tui"` / `"chovy-ppt"`
- 或将 `"agent"` 改为 `"chovy-agent"`

---

## 严重度: P1 — 发布质量严重缺陷

### 4. `files` 字段打包了 66+ 个测试文件和 38+ 个 `__tests__/` 目录

**证据:**
`package.json` 的 `files` 包含 `"src/"`，这意味着 `src/` 下所有文件都会被打包。Glob 搜索发现:
- 28 个顶层 `*.test.mjs` 文件 (如 `src/query/query.test.mjs`)
- 38 个 `__tests__/` 子目录中的测试文件
- 合计 66 个测试文件，对终端用户完全无用

**修复建议:**
```json
"files": [
    "bin/",
    "src/",
    "!src/**/*.test.mjs",
    "!src/**/__tests__/",
    "README.md",
    "LICENSE"
]
```

---

### 5. `files` 字段打包了 `docs/` 和 `scripts/` 开发产物

**证据:**
```json
"files": ["assets/", "bin/", "docs/", "scripts/", "src/", "README.md", "AGENTS.md"]
```

- `docs/external-audits/` 含 21 个文件（含 `.err.log` 日志文件），都是开发审计记录
- `scripts/` 含 `verify.mjs`、`provider-smoke.mjs`、`install-smoke.mjs`，都是开发脚本
- `AGENTS.md` 是开发者向文档，非用户文档

**修复建议:**
从 `files` 中移除 `"docs/"`、`"scripts/"`、`"AGENTS.md"`

---

### 6. `assets/mascots/*.gif` 打入了 5 个动画 GIF

**证据:**
```
assets/mascots/chovy-tool.gif
assets/mascots/chovy-thinking.gif
assets/mascots/chovy-success.gif
assets/mascots/chovy-idle.gif
assets/mascots/chovy-error.gif
```

动画 GIF 通常几百 KB 到几 MB。对一个 CLI 工具来说，这些资源不应随 npm 包分发（除非 TUI 运行时需要）。

**修复建议:**
- 如果 TUI 运行时需要这些 GIF，保留但压缩
- 如果仅用于 README 展示，从 `files` 中移除 `"assets/"`，改用 CDN 链接

---

### 7. 无 `engines` 字段

**证据:**
README 明确要求 "Node.js 20 or newer"，但 `package.json` 无 `engines` 字段。

Node 18 用户 `npm install -g chovy-code` 后运行时会遇到难以诊断的 ESM/语法错误。

**修复建议:**
```json
"engines": {
    "node": ">=20.0.0"
}
```

---

### 8. 无 `prepublishOnly` 生命周期钩子

**证据:**
项目有完善的 `scripts/verify.mjs` 发布门禁，但 `package.json` 的 `scripts` 中无:
```json
"prepublishOnly": "node scripts/verify.mjs"
```

这意味着开发者可以直接 `npm publish` 绕过所有验证。

**修复建议:**
```json
"scripts": {
    "prepublishOnly": "node scripts/verify.mjs"
}
```

---

## 严重度: P2 — npm 市场质量与可发现性

### 9. 缺少 `description` 字段

**证据:** `package.json` 无 `description`。

**修复建议:** 添加 `"description": "A pure JavaScript coding agent inspired by Claude Code — multi-provider LLM, tools, TUI, sub-agents"`

---

### 10. 缺少 `keywords` 字段

**证据:** `package.json` 无 `keywords`。

**修复建议:**
```json
"keywords": ["coding-agent", "llm", "cli", "anthropic", "openai", "tui", "mimo"]
```

---

### 11. 缺少 `repository` 字段

**证据:** `package.json` 无 `repository`。npm 页面不会显示源码链接。

**修复建议:**
```json
"repository": {
    "type": "git",
    "url": "https://github.com/yourname/chovy-code.git"
}
```

---

### 12. 缺少 `author` 字段

**证据:** `package.json` 无 `author`。

**修复建议:** 添加 `"author": "Your Name <email@example.com>"`

---

### 13. 无 CHANGELOG.md

**证据:** 根目录无 `CHANGELOG.md`。用户无法了解版本间变化。

**修复建议:** 创建 `CHANGELOG.md`，遵循 [Keep a Changelog](https://keepachangelog.com/) 格式。

---

### 14. README 缺少关键内容

**证据:**
- 无 npm 版本 badge、CI 状态 badge、许可证 badge
- 无全局安装说明 (`npm install -g chovy-code`)
- 无 License 节
- 无 Contributing 节
- 无 API/编程使用说明

**修复建议:** 补充 badges、全局安装指令、License 节、Contributing 节。

---

## 严重度: P3 — 改进建议

### 15. 无 `main` 或 `exports` 字段

**证据:** `package.json` 无 `main` 也无 `exports`。如果用户 `import('chovy-code')` 会得到空结果。虽然这是 CLI 工具，但未来可能需要导出 QueryEngine 等核心模块。

**修复建议:** 至少添加 `"exports"` 映射，或明确标记 `"type": "module"` (已有) + `"main": "./bin/agent.mjs"`。

---

### 16. native 依赖 `better-sqlite3` 增加安装摩擦

**证据:**
```json
"better-sqlite3": "^12.10.0"
```

`better-sqlite3` 需要 C++ 编译工具链 (node-gyp + Python + C++ compiler)。在 CI、Docker alpine、Windows 无 dev tools 等环境下安装会失败。

**修复建议:**
- 考虑使用 `better-sqlite3` 的 prebuild 机制（它已支持）
- 或评估 `sql.js` (纯 WASM SQLite) 替代方案
- 在 README 中明确说明 native 依赖的系统要求

---

### 17. `version: "1.0.0"` 对首次发布过早

**证据:** `package.json` `"version": "1.0.0"`。首次发布使用 `1.0.0` 暗示 API 已稳定，后续 breaking change 需要 `2.0.0`。

**修复建议:** 从 `0.1.0` 开始，在 API 稳定后升至 `1.0.0`。

---

### 18. `.gitignore` 过于简陋

**证据:**
```
node_modules/
.env
*.log
.claude/memory/
```

缺少: `*.tgz`、`coverage/`、`.nyc_output/`、`dist/`、`*.local`。

**修复建议:** 扩充 `.gitignore`。

---

### 19. `uuid` v14 和 `openai` v6 版本过新

**证据:**
```json
"uuid": "^14.0.0",
"openai": "^6.39.1"
```

这些版本非常新，可能在某些 Node 版本或环境下有兼容性问题。

**修复建议:** 验证在 Node 20 和 22 上均正常运行。考虑使用更成熟的版本范围。

---

### 20. verify.mjs 不检查 LICENSE 存在性

**证据:** `scripts/verify.mjs` 的 `FORBIDDEN_PACKAGE_PATHS` 只检查禁止项 (`.env`, `.git`, `node_modules`, `package-lock.json`)，不检查必要项 (LICENSE)。

**修复建议:** 在 verify 中添加 "assert LICENSE exists" 检查。

---

## 汇总矩阵

| # | 严重度 | 类别 | 问题 | 阻断发布? |
|---|--------|------|------|-----------|
| 1 | P0 | 法律 | 无 LICENSE 文件和字段 | 是 |
| 2 | P0 | 安全 | .env.example 泄露真实 API Key | 是 |
| 3 | P0 | 品牌 | `agent` bin 名冲突 | 是 |
| 4 | P1 | 包体积 | 66+ 测试文件打入包 | 否 |
| 5 | P1 | 包体积 | docs/ 和 scripts/ 打入包 | 否 |
| 6 | P1 | 包体积 | 5 个 GIF 动图打入包 | 否 |
| 7 | P1 | 兼容性 | 无 engines 字段 | 否 |
| 8 | P1 | 流程 | 无 prepublishOnly 钩子 | 否 |
| 9 | P2 | 可发现性 | 无 description | 否 |
| 10 | P2 | 可发现性 | 无 keywords | 否 |
| 11 | P2 | 可发现性 | 无 repository | 否 |
| 12 | P2 | 元数据 | 无 author | 否 |
| 13 | P2 | 文档 | 无 CHANGELOG.md | 否 |
| 14 | P2 | 文档 | README 缺 badges/全局安装/许可证 | 否 |
| 15 | P3 | API | 无 main/exports | 否 |
| 16 | P3 | 依赖 | better-sqlite3 native 编译 | 否 |
| 17 | P3 | 版本 | 1.0.0 对首次发布过早 | 否 |
| 18 | P3 | 清理 | .gitignore 不完整 | 否 |
| 19 | P3 | 依赖 | uuid v14 / openai v6 版本过新 | 否 |
| 20 | P3 | 流程 | verify 不检查 LICENSE | 否 |

---

## 亮点 (做得好的地方)

- `verify.mjs` 发布门禁相当完善: 语法检查 + 测试 + audit + pack 内容验证 + install smoke
- `install-smoke.mjs` 从 tarball 真实安装并测试全部 4 个 bin 命令 —— 这是很强的发布保障
- `files` 字段正确排除了 `.env`、`node_modules`、`package-lock.json`
- bin 入口都有正确的 `#!/usr/bin/env node` shebang
- 锁文件 lockfileVersion 3 与 Node 20+ 匹配
- ESM-only (`"type": "module"`) 现代化正确

---

## 建议的测试命令

```bash
# 验证包内容
npm pack --dry-run

# 检查是否包含敏感文件
npm pack --dry-run 2>&1 | grep -E '\.(env|git|log)'

# 验证 bin 可执行
npm pack && npm install -g ./chovy-code-1.0.0.tgz
agent --help
chovy --help
chovy-tui --help
chovy-ppt --help
npm uninstall -g chovy-code

# 安全审计
npm audit --audit-level=moderate

# 检查包体积
npm pack --dry-run 2>&1 | tail -1
# 目标: < 500KB (不含 node_modules)
```[90m
  in:0 / out:0 / ctx:3%
[0m
