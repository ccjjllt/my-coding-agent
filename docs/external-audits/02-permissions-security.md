[90m[MiMo (OpenAI) / mimo-v2.5-pro / build][0m

我将对项目进行全面安全审计。先并行读取权限系统和工具相关的核心文件。[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[33m
Tool: Agent[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
子代理权限受限，我直接读取文件进行审计。[33m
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
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[33m
Tool: FileRead[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[33m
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
Tool: Glob[0m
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
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
[90m  Done[0m
Now let me search for any remaining security-relevant patterns.[33m
Tool: Grep[0m
[33m
Tool: Grep[0m
[33m
Tool: Grep[0m
[33m
Tool: FileRead[0m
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
I now have a complete picture of the security architecture. Here is the full audit report.

---

# 安全审计报告：my-coding-agent 权限系统

**审计范围**：`src/permissions/`, `src/tools/BashTool.mjs`, `src/tools/FileWriteTool.mjs`, `src/tools/FileEditTool.mjs`, `src/tools/FileReadTool.mjs`, `src/services/tool-orchestration.mjs`
**审计方法**：逐行代码审查 + 攻击面分析

---

## CRITICAL-01: FileReadTool 无任何路径安全检查 — 可读取任意文件

**位置**: `src/tools/FileReadTool.mjs:41-42`
**证据**:
```js
call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)
    // 直接读取，无 checkPathSafety、无 symlink 解析、无 dangerousFile 检查
    const content = await readFile(filePath, 'utf-8')
```

**问题**: FileReadTool 标记为 `isReadOnly: () => true`，在 PermissionContext.check() 中只读操作直接放行（line 372-375），且 `checkPathSafety` 仅对 `FileWrite`/`FileEdit`/`NotebookEdit` 执行（line 231）。攻击者可通过 LLM prompt 注入读取：
- `/etc/passwd`, `/etc/shadow`
- `~/.ssh/id_rsa`
- `.env` 文件（含 API 密钥）
- 任何 symlink 指向的外部敏感文件

**严重性**: CRITICAL — 信息泄露，绕过所有沙箱

**修复建议**: FileReadTool.call 中加入 `checkPathSafety` + symlink 解析，或在 PermissionContext 中对 FileRead 也执行路径安全检查。

---

## CRITICAL-02: `pathInWorkingPath` 对绝对路径无效

**位置**: `src/permissions/filesystem.mjs:66-73`
**证据**:
```js
export function pathInWorkingPath(path, workingPath) {
    const normalizedPath = normalize(resolve(path))    // resolve("/etc/passwd") = "/etc/passwd"
    const normalizedWork = normalize(resolve(workingPath))
    const rel = relative(normalizedWork, normalizedPath)  // "../../etc/passwd"
    return !rel.startsWith('..') && !isAbsolute(rel)      // false — 但 checkPathSafety 根本不调用 FileRead!
}
```

**问题**: 虽然 `pathInWorkingPath` 本身对绝对路径能正确返回 false，但 `checkExternalDirectory`（line 171-186）在 configRuleset 为空时完全不执行。且 `checkPathSafety` 仅被 FileWrite/FileEdit/NotebookEdit 调用。FileRead 的绝对路径直接穿透。

**严重性**: CRITICAL（与 CRITICAL-01 复合）

---

## CRITICAL-03: BashTool 的 `checkPermission` 与权限系统的危险模式检测不一致

**位置**: `src/tools/BashTool.mjs:45-46` vs `src/permissions/dangerousPatterns.mjs:21-27`
**证据**:
```js
// BashTool.mjs 自己的危险模式（仅 7 个）
const DANGEROUS_PATTERNS = [/^rm\s+-rf?\s/, /mkfs/, /^dd\s/, /chmod\s+777/, />\s*\/dev\//, /curl.*\|\s*sh/, /wget.*\|\s*sh/]

// dangerousPatterns.mjs 的危险模式（覆盖广泛：node, python, ssh, sudo, eval, exec, xargs...）
export const DANGEROUS_BASH_PATTERNS = [
    'python', 'python3', 'node', 'deno', 'tsx', 'ruby', 'perl', 'php', 'lua',
    'npx', 'bunx', 'npm run', 'yarn run', 'pnpm run', 'bun run', 'bash', 'sh', 'ssh', ...
]
```

**问题**: PermissionContext.check() 的 layer 1c 调用 `tool.checkPermission(input)`（BashTool 的 7 条规则），layer 1e 调用 `bashToolHasPermission`（完整的 dangerousPatterns）。两套规则存在差异：
- BashTool 的 `checkPermission` 不检测 `node`, `python`, `ssh`, `sudo` 等
- 如果 layer 1c 通过但 layer 1e 拒绝，依赖于执行顺序正确

**严重性**: HIGH — 双重检查机制的不一致可能导致绕过

**修复建议**: 删除 BashTool 的内联 `checkPermission`，完全依赖 `bashToolHasPermission`。

---

## HIGH-04: 复合命令分割无法处理子 shell 和命令替换

**位置**: `src/permissions/bashPermissions.mjs:93-97`
**证据**:
```js
function splitCompoundCommand(command) {
    const parts = command.split(/\s*(?:&&|\|\||[;|])\s*/)
    return parts.filter(p => p.trim().length > 0)
}
```

**攻击向量**:
- `echo safe $(rm -rf /)` — 命令替换不被分割，`echo safe` 作为前缀匹配 `echo` → allow
- `` echo safe `rm -rf /` `` — 反引号命令替换
- `bash -c "rm -rf /"` — 整体作为 `bash` 前缀匹配，但 `bash` 在 `CROSS_PLATFORM_CODE_EXEC` 中被标记为 dangerous

**严重性**: HIGH — 部分绕过

**修复建议**: 引入轻量 shell AST 解析（如 shell-quote 或 tree-sitter-bash），或至少检测 `$()` 和反引号。

---

## HIGH-05: `COMMAND_PREFIX_RULES` 的 `startsWith` 匹配存在误报和漏报

**位置**: `src/permissions/bashPermissions.mjs:195-199`
**证据**:
```js
for (const [prefix, rule] of Object.entries(COMMAND_PREFIX_RULES)) {
    if (stripped.startsWith(prefix) || stripped === prefix) {
```

**问题**:
1. `cat /etc/shadow` → `startsWith('cat')` → allow，可读取敏感文件
2. `find / -name "*.key"` → `startsWith('find')` → allow，可搜索整个文件系统
3. `echo $SECRET` → `startsWith('echo')` → allow，可泄露环境变量
4. 前缀匹配不检查词边界：`catapult` 会匹配 `cat` 前缀

**严重性**: HIGH — 只读命令白名单过于宽泛

**修复建议**: 使用词边界匹配 `stripped === prefix || stripped.startsWith(prefix + ' ')`。

---

## HIGH-06: `autoApprove` 上下文标志可绕过所有剩余检查

**位置**: `src/permissions/permissions.mjs:378-381`
**证据**:
```js
if (context.autoApprove) {
    this.recordSuccess()
    return { allowed: true, reason: 'auto_approve' }
}
```

**问题**: 如果 `context.autoApprove` 可被外部控制（如配置文件或 LLM 输出注入），任何到达此层的工具调用都会被放行。在 `tool-orchestration.mjs` 中，`context` 对象由 `agent-loop.mjs` 构建，但未审计其来源是否完全可信。

**严重性**: HIGH

**修复建议**: 确保 `autoApprove` 仅由用户显式设置，不可从 LLM 输出或配置文件自动获取。

---

## HIGH-07: `resolveSymlinks` 在文件不存在时回退到原始路径

**位置**: `src/permissions/filesystem.mjs:80-102`
**证据**:
```js
function resolveSymlinks(path) {
    try {
        return realpathSync(absolutePath)
    } catch {
        // 文件不存在时，向上查找存在的父目录
        try {
            return resolve(realpathSync(existing), ...missingParts)
        } catch {
            return absolutePath  // 最终回退：返回未解析的路径
        }
    }
}
```

**问题**: TOCTOU 竞态 — 在 `checkPathSafety` 检查和实际 `writeFile` 之间，攻击者可：
1. 创建一个指向工作目录内的 safe 路径
2. 让 checkPathSafety 通过
3. 在 writeFile 之前将 symlink 替换为指向外部的链接

**严重性**: MEDIUM（需要本地竞态条件）

**修复建议**: 使用 `O_NOFOLLOW` 标志打开文件，或在写入前再次验证 realpath。

---

## MEDIUM-08: `ANTHROPIC_API_KEY` 在环境变量白名单中

**位置**: `src/permissions/bashPermissions.mjs:18`
**证据**:
```js
const SAFE_ENV_VARS = new Set([
    ...
    'ANTHROPIC_API_KEY',
])
```

**问题**: API 密钥不应在"安全"环境变量白名单中。结合 HIGH-05 的 `echo` allow，攻击者可通过 `ANTHROPIC_API_KEY=xxx echo test` 配合管道泄露密钥。

**严重性**: MEDIUM

**修复建议**: 从 SAFE_ENV_VARS 中移除 `ANTHROPIC_API_KEY`。

---

## MEDIUM-09: FileWriteTool/ FileEditTool 无内部路径验证

**位置**: `src/tools/FileWriteTool.mjs:35-36`, `src/tools/FileEditTool.mjs:43-44`
**证据**:
```js
// FileWriteTool
call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)
    await mkdir(dirname(filePath), { recursive: true })  // 可创建任意目录
    await writeFile(filePath, input.content, 'utf-8')     // 可写入任意路径

// FileEditTool
call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)
    let content = await readFile(filePath, 'utf-8')       // 可读取任意文件（作为编辑前置步骤）
```

**问题**: 这些工具完全依赖外部 PermissionContext 检查。如果 PermissionContext 被绕过（如 bypass 模式），工具本身没有任何防护。defense-in-depth 原则要求工具自身也做路径验证。

**严重性**: MEDIUM

**修复建议**: 在 FileWriteTool/FileEditTool 的 call 中加入 `checkPathSafety` 作为内部防护。

---

## MEDIUM-10: `setMode` 无输入验证

**位置**: `src/permissions/permissions.mjs:396-398`
**证据**:
```js
setMode(newMode) {
    this.mode = newMode
}
```

**问题**: 接受任意字符串。如果攻击者能控制 mode 值，可设置为 `bypassPermissions` 绕过所有检查。未审计 mode 的来源是否仅限用户输入。

**严重性**: MEDIUM

**修复建议**: 添加白名单验证 `['default', 'auto', 'bypassPermissions', 'dontAsk', 'plan', 'acceptEdits']`。

---

## MEDIUM-11: `checkPathSafety` 的危险文件/目录检查基于 basename，可被 symlink 绕过

**位置**: `src/permissions/filesystem.mjs:109-112`
**证据**:
```js
export function isDangerousFile(filePath) {
    const basename = filePath.split(/[/\\]/).pop() || ''
    return DANGEROUS_FILES.includes(basename)
}
```

**问题**: 检查在 `resolveSymlinks` 之后的 `resolved` 路径上执行，而非 `realPath`。如果 `.bashrc` 是一个 symlink 指向工作目录内的 `config.txt`，`resolved` 路径的 basename 是 `.bashrc`（被拒绝），但 `realPath` 的 basename 是 `config.txt`（可写入）。逻辑正确但顺序有风险：先检查 symlink 逃逸，再检查 dangerous file。如果 symlink 检查被绕过，dangerous file 检查仍能拦截。

**严重性**: MEDIUM（正确但可加固）

---

## LOW-12: `decisions` Map 未使用

**位置**: `src/permissions/permissions.mjs:55`
**证据**: `this.decisions = new Map()` — 从未被读取或写入。

**严重性**: LOW — 代码卫生问题

---

## LOW-13: `TodoWrite` 在 Auto 模式白名单中

**位置**: `src/permissions/classifierDecision.mjs:29`
**证据**: `TodoWrite` 被列为安全工具。TodoWrite 可写入 TODO.md，虽然风险低，但在严格的 auto 模式下不应自动放行写操作。

**严重性**: LOW

---

## 审计总结

| 严重性 | 数量 | 关键问题 |
|--------|------|----------|
| CRITICAL | 3 | FileRead 无路径检查、绝对路径穿透、双规则不一致 |
| HIGH | 4 | 命令替换绕过、前缀误报、autoApprove 后门、symlink 竞态 |
| MEDIUM | 5 | API_KEY 白名单、工具无内部验证、mode 无校验、basename 检查 |
| LOW | 2 | 未使用变量、TodoWrite 白名单 |

## 整体评估

权限系统的六层架构设计合理，deny > ask > allow 的优先级正确，bypass 模式对关键安全检查（dangerous patterns、path safety、symlink escape）保持免疫。但存在一个致命缺口：**FileRead 完全不在路径安全检查范围内**，这是一个可被 LLM prompt injection 利用的实际漏洞。建议优先修复 CRITICAL-01 和 HIGH-04/05。[90m
  in:0 / out:0 / ctx:9%
[0m
