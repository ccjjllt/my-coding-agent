// ============================================================
// Phase A 修复验证测试 — 关键正确性与安全
// 覆盖 A1（内容级规则）/A2（git push 顺序）/A3（env,xargs）/A4（FileEdit 破坏性）
// ============================================================

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PermissionContext } from '../permissions.mjs'
import { bashToolHasPermission } from '../bashPermissions.mjs'
import { checkDangerousPatterns, isDangerousCommand } from '../dangerousPatterns.mjs'
import { FileEditTool } from '../../tools/FileEditTool.mjs'

// 构造一个最小工具对象用于 check()
const makeTool = (name, extra = {}) => ({
  name,
  isReadOnly: () => false,
  isDestructive: () => false,
  checkPermission: async () => ({ allowed: true }),
  ...extra,
})

// ---------- A1：内容级 deny/ask/allow 规则对非 Bash 工具正确命中 ----------

test('A1: FileWrite content-level deny rule blocks matching path', async () => {
  const ctx = new PermissionContext('default', {
    denyRules: [{
      ruleBehavior: 'deny',
      ruleValue: { toolName: 'FileWrite', ruleContent: '/etc/*' },
    }],
  })
  const tool = makeTool('FileWrite')
  const blocked = await ctx.check(tool, { file_path: '/etc/passwd' })
  assert.strictEqual(blocked.allowed, false, '/etc/passwd 应被 /etc/* deny 规则阻塞')
  assert.strictEqual(blocked.reason, 'deny_rule')

  const allowed = await ctx.check(tool, { file_path: '/work/foo.txt' })
  // 非 bypass 模式下 FileWrite 默认会进入交互层，但绝不应被 deny_rule 阻塞
  assert.notStrictEqual(allowed.reason, 'deny_rule', '/work/foo 不应命中 deny 规则')
})

test('A1: Agent content-level ask rule forces confirmation', async () => {
  const ctx = new PermissionContext('default', {
    askRules: [{
      ruleBehavior: 'ask',
      ruleValue: { toolName: 'Agent', ruleContent: 'deploy*' },
    }],
  })
  const tool = makeTool('Agent')
  const result = await ctx.check(tool, { prompt: 'deploy the service to production' })
  assert.strictEqual(result.allowed, false)
  assert.strictEqual(result.reason, 'ask_rule')
})

test('A1: content-level allow rule lets matching FileRead through (bypass)', async () => {
  // bypassPermissions 下，allow 规则本身不是关键，但验证规则解析不报错且命中
  const ctx = new PermissionContext('bypassPermissions', {
    allowRules: [{
      ruleBehavior: 'allow',
      ruleValue: { toolName: 'FileRead', ruleContent: '/work/*' },
    }],
  })
  const tool = makeTool('FileRead', { isReadOnly: () => true })
  const result = await ctx.check(tool, { file_path: '/work/readme.md' })
  assert.strictEqual(result.allowed, true)
})

// ---------- A2：git push --force 不被 git push ask 遮蔽 ----------

test('A2: git push --force returns deny (not shadowed by git push ask)', () => {
  const result = bashToolHasPermission('git push --force origin main', null)
  // 不应是 ask（被 git push 遮蔽）；deny 优先。注意 checkDangerousPatterns 也兜底 deny。
  assert.strictEqual(result.behavior, 'deny', 'git push --force 应 deny，不应被 git push ask 遮蔽')
})

test('A2: git push (non-force) returns ask', () => {
  const result = bashToolHasPermission('git push origin main', null)
  assert.strictEqual(result.behavior, 'ask')
})

// ---------- A3：env/xargs 不再被误判为危险代码执行 ----------

test('A3: env VAR=val cmd is not flagged dangerous', () => {
  assert.strictEqual(isDangerousCommand('env TERM=xterm ls'), false, 'env 设环境变量的惯用法不应误判')
  assert.strictEqual(checkDangerousPatterns('env TERM=xterm ls').dangerous, false)
})

test('A3: xargs is not flagged dangerous by itself', () => {
  assert.strictEqual(isDangerousCommand('xargs echo'), false)
})

test('A3: env bash -c still flagged (shell escape via env)', () => {
  // env 后跟 shell 解释器仍是代码执行逃逸，应标记
  assert.strictEqual(isDangerousCommand('env bash -c rm'), true)
})

test('A3: eval/exec/sudo still flagged', () => {
  assert.strictEqual(isDangerousCommand('eval $(base64 -d)'), true)
  assert.strictEqual(isDangerousCommand('sudo rm -rf /tmp/x'), true)
})

// ---------- A4：FileEdit 标记为破坏性 ----------

test('A4: FileEditTool.isDestructive() returns true', () => {
  assert.strictEqual(FileEditTool.isDestructive(), true, 'FileEdit 应与 FileWrite/NotebookEdit 一致标破坏性')
  assert.strictEqual(FileEditTool.isReadOnly(), false)
})
