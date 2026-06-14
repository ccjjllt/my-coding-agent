// ============================================================
// Permission 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  PermissionAction,
  wildcardMatch,
  expandHome,
  fromConfig,
  mergeRulesets,
  createRule,
  isEditTool,
} from './PermissionRules.mjs'
import {
  evaluate,
  checkPermission,
  getDisabledTools,
  checkExternalDirectory,
  detectDoomLoop,
} from './PermissionEvaluator.mjs'
import { PermissionManager } from './PermissionManager.mjs'
import { PermissionContext } from './permissions.mjs'
import { permissionModeFromString } from './PermissionMode.mjs'

describe('PermissionRules', () => {
  it('通配�?* 应匹配任意字符串', () => {
    assert.strictEqual(wildcardMatch('*', 'anything'), true)
    assert.strictEqual(wildcardMatch('*', ''), true)
  })

  it('通配�?? 应匹配单个字�', () => {
    assert.strictEqual(wildcardMatch('?', 'a'), true)
    assert.strictEqual(wildcardMatch('?', 'ab'), false)
  })

  it('应支持组合通配�', () => {
    assert.strictEqual(wildcardMatch('git *', 'git status'), true)
    assert.strictEqual(wildcardMatch('git *', 'git push'), true)
    assert.strictEqual(wildcardMatch('git *', 'npm install'), false)
  })

  it('应支持多级通配�', () => {
    assert.strictEqual(wildcardMatch('*.md', 'README.md'), true)
    assert.strictEqual(wildcardMatch('*.md', 'test.js'), false)
    assert.strictEqual(wildcardMatch('packages/*/src/*.ts', 'packages/web/src/index.ts'), true)
  })

  it('应从简单配置创建规则集', () => {
    const ruleset = fromConfig({ bash: 'allow', edit: 'deny' })
    assert.strictEqual(ruleset.length, 2)
    assert.ok(ruleset.some(r => r.permission === 'bash' && r.action === 'allow'))
    assert.ok(ruleset.some(r => r.permission === 'edit' && r.action === 'deny'))
  })

  it('应从细粒度配置创建规则集', () => {
    const ruleset = fromConfig({
      bash: {
        '*': 'ask',
        'git *': 'allow',
        'rm *': 'deny',
      },
    })
    assert.strictEqual(ruleset.length, 3)
  })

  it('应从全局字符串配置创建规则集', () => {
    const ruleset = fromConfig('allow')
    assert.strictEqual(ruleset.length, 1)
    assert.strictEqual(ruleset[0].permission, '*')
    assert.strictEqual(ruleset[0].action, 'allow')
  })

  it('应展开主目录路�', () => {
    const expanded = expandHome('~/projects/*')
    // Windows �?homedir 可能不是 / 开�
    assert.ok(expanded.includes('projects'))
    assert.ok(!expanded.startsWith('~/'))
  })

  it('应合并规则集', () => {
    const r1 = [{ permission: 'bash', pattern: '*', action: 'allow' }]
    const r2 = [{ permission: 'edit', pattern: '*', action: 'deny' }]
    const merged = mergeRulesets(r1, r2)
    assert.strictEqual(merged.length, 2)
  })

  it('应检测编辑工�', () => {
    assert.strictEqual(isEditTool('edit'), true)
    assert.strictEqual(isEditTool('write'), true)
    assert.strictEqual(isEditTool('FileEdit'), true)
    assert.strictEqual(isEditTool('FileWrite'), true)
    assert.strictEqual(isEditTool('Bash'), false)
    assert.strictEqual(isEditTool('read'), false)
  })
})

describe('PermissionEvaluator', () => {
  it('应评估单个规�', () => {
    const ruleset = [
      { permission: 'bash', pattern: '*', action: 'allow' },
    ]
    const result = evaluate('bash', 'git status', ruleset)
    assert.strictEqual(result.action, 'allow')
  })

  it('最后匹配规则应优先', () => {
    const ruleset = [
      { permission: 'bash', pattern: '*', action: 'ask' },
      { permission: 'bash', pattern: 'git *', action: 'allow' },
      { permission: 'bash', pattern: 'rm *', action: 'deny' },
    ]
    assert.strictEqual(evaluate('bash', 'git status', ruleset).action, 'allow')
    assert.strictEqual(evaluate('bash', 'rm -rf /', ruleset).action, 'deny')
    assert.strictEqual(evaluate('bash', 'npm install', ruleset).action, 'ask')
  })

  it('无匹配规则应返回 ask', () => {
    const result = evaluate('unknown', '*', [])
    assert.strictEqual(result.action, 'ask')
  })

  it('应检查工具权�', () => {
    const ruleset = [
      { permission: 'bash', pattern: '*', action: 'allow' },
      { permission: 'edit', pattern: '*', action: 'deny' },
    ]
    const bashResult = checkPermission('Bash', { command: 'ls' }, ruleset)
    assert.strictEqual(bashResult.allowed, true)

    const editResult = checkPermission('FileEdit', { file_path: 'test.js' }, ruleset)
    assert.strictEqual(editResult.allowed, false)
  })

  it('编辑工具应共�?edit 权限', () => {
    const ruleset = [
      { permission: 'edit', pattern: '*', action: 'deny' },
    ]
    const writeResult = checkPermission('FileWrite', { file_path: 'test.js' }, ruleset)
    assert.strictEqual(writeResult.allowed, false)

    const notebookResult = checkPermission('NotebookEdit', { notebook_path: 'test.ipynb' }, ruleset)
    assert.strictEqual(notebookResult.allowed, false)
  })

  it('应获取禁用工具列�', () => {
    const ruleset = [
      { permission: 'bash', pattern: '*', action: 'deny' },
      { permission: 'edit', pattern: '*', action: 'deny' },
    ]
    const disabled = getDisabledTools(['Bash', 'FileRead', 'FileEdit', 'FileWrite'], ruleset)
    assert.ok(disabled.has('Bash'))
    assert.ok(disabled.has('FileEdit'))
    assert.ok(disabled.has('FileWrite'))
    assert.ok(!disabled.has('FileRead'))
  })

  it('应检查外部目录权�', () => {
    const ruleset = [
      { permission: 'external_directory', pattern: '*', action: 'allow' },
    ]
    const allowed = checkExternalDirectory('/tmp/test', '/home/user/current', ruleset)
    assert.strictEqual(allowed.allowed, true)

    const denyRuleset = [
      { permission: 'external_directory', pattern: '*', action: 'deny' },
    ]
    const denied = checkExternalDirectory('/tmp/test', '/home/user/current', denyRuleset)
    assert.strictEqual(denied.allowed, false)
  })

  it('工作目录内的路径应总是允许', () => {
    const ruleset = []
    const result = checkExternalDirectory('/home/user/current/src/test.js', '/home/user/current', ruleset)
    assert.strictEqual(result.allowed, true)
  })

  it('does not treat sibling paths with the same prefix as inside the workspace', () => {
    const ruleset = [
      { permission: 'external_directory', pattern: '*', action: 'deny' },
    ]
    const result = checkExternalDirectory('/workspace/project2/secret.txt', '/workspace/project', ruleset)
    assert.strictEqual(result.allowed, false)
  })

  it('应检�?doom loop', () => {
    const calls = [
      { tool: 'Bash', inputKey: 'npm install' },
      { tool: 'Bash', inputKey: 'npm install' },
      { tool: 'Bash', inputKey: 'npm install' },
    ]
    const result = detectDoomLoop('Bash', 'npm install', calls, 3)
    assert.strictEqual(result.detected, true)
    assert.strictEqual(result.count, 3)
  })

  it('不同输入不应触发 doom loop', () => {
    const calls = [
      { tool: 'Bash', inputKey: 'npm install' },
      { tool: 'Bash', inputKey: 'npm test' },
      { tool: 'Bash', inputKey: 'npm build' },
    ]
    const result = detectDoomLoop('Bash', 'npm install', calls, 3)
    assert.strictEqual(result.detected, false)
    assert.strictEqual(result.count, 1)
  })
})

describe('PermissionManager', () => {
  let manager

  beforeEach(() => {
    manager = new PermissionManager()
  })

  it('应加载配�', () => {
    manager.loadConfig({ bash: 'allow', edit: 'deny' })
    assert.strictEqual(manager.globalRuleset.length, 2)
  })

  it('应设置代理权�', () => {
    manager.loadConfig({ bash: 'ask' })
    manager.setAgentPermission('build', { bash: 'allow' })

    const buildRules = manager.getAgentRuleset('build')
    assert.ok(buildRules.some(r => r.permission === 'bash' && r.action === 'allow'))
  })

  it('应检查工具权�', () => {
    manager.loadConfig({ bash: 'allow', edit: 'deny' })

    const bashResult = manager.check('Bash', { command: 'ls' })
    assert.strictEqual(bashResult.allowed, true)

    const editResult = manager.check('FileEdit', { file_path: 'test.js' })
    assert.strictEqual(editResult.allowed, false)
  })

  it('代理权限应覆盖全局权限', () => {
    manager.loadConfig({ bash: 'deny' })
    manager.setAgentPermission('build', { bash: 'allow' })

    const globalResult = manager.check('Bash', { command: 'ls' })
    assert.strictEqual(globalResult.allowed, false)

    const buildResult = manager.check('Bash', { command: 'ls' }, 'build')
    assert.strictEqual(buildResult.allowed, true)
  })

  it('应记录工具调�', () => {
    manager.recordCall('Bash', { command: 'npm install' })
    manager.recordCall('Bash', { command: 'npm install' })
    manager.recordCall('Bash', { command: 'npm install' })

    assert.strictEqual(manager.recentCalls.length, 3)
  })

  it('应检�?doom loop', () => {
    manager.recordCall('Bash', { command: 'npm install' })
    manager.recordCall('Bash', { command: 'npm install' })
    manager.recordCall('Bash', { command: 'npm install' })

    const result = manager.checkDoomLoop('Bash', { command: 'npm install' })
    assert.strictEqual(result.detected, true)
  })

  it('应清空已批准列表', () => {
    manager.approved.push({ permission: 'bash', pattern: '*', action: 'allow' })
    manager.clearApproved()
    assert.strictEqual(manager.approved.length, 0)
  })

  it('应获取状态摘�', () => {
    manager.loadConfig({ bash: 'allow' })
    manager.setAgentPermission('build', { edit: 'allow' })

    const status = manager.getStatus()
    assert.strictEqual(status.globalRules, 1)
    assert.strictEqual(status.agentRules.build, 1)
  })

  it('应触�?ask 事件', async () => {
    manager.loadConfig({ bash: 'ask' })

    let askRequest = null
    manager.on('ask', (req) => { askRequest = req })

    const promise = manager.request('Bash', { command: 'ls' })

    // 等待 ask 事件
    await new Promise(r => setTimeout(r, 10))
    assert.ok(askRequest)
    assert.strictEqual(askRequest.toolName, 'Bash')

    // 回复
    manager.reply(askRequest.id, 'once')
    const result = await promise
    assert.strictEqual(result.allowed, true)
  })
})

describe('PermissionContext config rules', () => {
  const readTool = { name: 'FileRead', isReadOnly: () => true }
  const editTool = { name: 'FileEdit', isReadOnly: () => false }
  const bashTool = { name: 'Bash', isReadOnly: () => false }

  it('normalizes public permission mode aliases to engine mode names', async () => {
    assert.strictEqual(permissionModeFromString('bypass'), 'bypassPermissions')
    assert.strictEqual(permissionModeFromString('accept-edits'), 'acceptEdits')
    assert.strictEqual(permissionModeFromString('dont-ask'), 'dontAsk')

    const ctx = new PermissionContext('bypass')
    assert.strictEqual(ctx.mode, 'bypassPermissions')

    ctx.setMode('accept')
    assert.strictEqual(ctx.mode, 'acceptEdits')
  })

  it('应应用配置中的细粒度 bash 规则', async () => {
    const ctx = new PermissionContext('default', {
      permission: {
        bash: {
          '*': 'ask',
          'git *': 'allow',
          'rm *': 'deny',
        },
      },
    })

    assert.strictEqual((await ctx.check(bashTool, { command: 'git status' })).allowed, true)
    assert.strictEqual((await ctx.check(bashTool, { command: 'rm -rf dist' })).allowed, false)
  })

  it('Bash config allow does not bypass structural shell confirmation gates', async () => {
    const ctx = new PermissionContext('default', {
      permission: {
        bash: { '*': 'allow' },
      },
    })

    const result = await ctx.check(bashTool, { command: 'echo hi > pwned' })
    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'bash_ask')
  })

  it('plan 模式不应被配置 allow 绕过', async () => {
    const ctx = new PermissionContext('plan', { permission: 'allow' })
    const result = await ctx.check(editTool, { file_path: 'src/a.mjs' })
    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'plan_mode')
  })

  it('应按 external_directory 配置拒绝工作区外路径', async () => {
    const ctx = new PermissionContext('default', {
      cwd: '/workspace/project',
      permission: {
        read: 'allow',
        external_directory: { '*': 'deny' },
      },
    })
    const result = await ctx.check(readTool, { file_path: '/tmp/secret.txt' })
    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'external_directory')
  })

  it('requires confirmation before FileRead reads outside the workspace by default', async () => {
    const ctx = new PermissionContext('default', { cwd: '/workspace/project' })
    const result = await ctx.check(readTool, { file_path: '/tmp/secret.txt' })

    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'external_directory')
  })

  it('allows external FileRead only when external_directory is explicitly allowed', async () => {
    const ctx = new PermissionContext('default', {
      cwd: '/workspace/project',
      permission: {
        external_directory: { '*': 'allow' },
      },
    })
    const result = await ctx.check(readTool, { file_path: '/tmp/secret.txt' })

    assert.strictEqual(result.allowed, true)
    assert.strictEqual(result.reason, 'readonly')
  })

  it('requires confirmation before FileRead follows a workspace symlink outside the workspace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'chovy-read-perm-'))
    const workspace = join(root, 'workspace')
    const outside = join(root, 'outside')
    const link = join(workspace, 'linked-outside')

    mkdirSync(workspace)
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.txt'), 'secret')

    try {
      try {
        symlinkSync(outside, link, 'dir')
      } catch (err) {
        if (process.platform === 'win32') symlinkSync(outside, link, 'junction')
        else throw err
      }

      const ctx = new PermissionContext('default', { cwd: workspace })
      const result = await ctx.check(readTool, { file_path: join(link, 'secret.txt') })
      assert.strictEqual(result.allowed, false)
      assert.strictEqual(result.reason, 'external_directory')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('acceptEdits rejects writes through symlinks that escape the workspace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'chovy-perm-'))
    const workspace = join(root, 'workspace')
    const outside = join(root, 'outside')
    const link = join(workspace, 'linked-outside')

    mkdirSync(workspace)
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.txt'), 'secret')

    try {
      try {
        symlinkSync(outside, link, 'dir')
      } catch (err) {
        if (process.platform === 'win32') symlinkSync(outside, link, 'junction')
        else throw err
      }

      const ctx = new PermissionContext('acceptEdits', { cwd: workspace })
      const result = await ctx.check(editTool, { file_path: join(link, 'secret.txt') })
      assert.strictEqual(result.allowed, false)
      assert.strictEqual(result.reason, 'safety_check')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('Bash deny rules override read-only auto-allow behavior', async () => {
    const ctx = new PermissionContext('default', {
      denyRules: [{
        ruleBehavior: 'deny',
        ruleValue: { toolName: 'Bash', ruleContent: 'ls secret' },
      }],
    })

    const result = await ctx.check(bashTool, { command: 'ls secret' })
    assert.strictEqual(result.allowed, false)
    // A1 修复后，内容级 deny 规则在 Layer 1a 即命中（ruleContentKey 现在用真实命令串），
    // 早于 Layer 1e 的 bashToolHasPermission。被拒绝的操作仍被拒绝，
    // reason 从 'bash_check' 变为更精确的 'deny_rule'（用户显式规则优先报告其自身原因）。
    assert.strictEqual(result.reason, 'deny_rule')
  })

  it('Bash ask rules force confirmation before read-only auto-allow behavior', async () => {
    const ctx = new PermissionContext('default', {
      askRules: [{
        ruleBehavior: 'ask',
        ruleValue: { toolName: 'Bash', ruleContent: 'ls secret' },
      }],
    })

    const result = await ctx.check(bashTool, { command: 'ls secret' })
    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'bash_ask')
  })

  it('allows confirmPermission to approve a confirmable operation once', async () => {
    const seen = []
    const ctx = new PermissionContext('default', {
      confirmPermission: async (request) => {
        seen.push([request.tool.name, request.input.command, request.decision.reason])
        return { action: 'allow' }
      },
    })

    const result = await ctx.check(bashTool, { command: 'echo hi > out.txt' })

    assert.strictEqual(result.allowed, true)
    assert.strictEqual(result.reason, 'allow')
    assert.deepStrictEqual(seen, [['Bash', 'echo hi > out.txt', 'bash_ask']])
  })

  it('caches allow_session confirmations for the same tool input', async () => {
    let prompts = 0
    const ctx = new PermissionContext('default', {
      confirmPermission: async () => {
        prompts++
        return { action: 'allow_session' }
      },
    })

    const first = await ctx.check(bashTool, { command: 'echo hi > out.txt' })
    const second = await ctx.check(bashTool, { command: 'echo hi > out.txt' })

    assert.strictEqual(first.allowed, true)
    assert.strictEqual(second.allowed, true)
    assert.strictEqual(first.reason, 'allow_session')
    assert.strictEqual(second.reason, 'allow_session')
    assert.strictEqual(prompts, 1)
  })

  it('treats denied confirmations as user_denied', async () => {
    const ctx = new PermissionContext('default', {
      confirmPermission: async () => ({ action: 'deny', message: 'Nope' }),
    })

    const result = await ctx.check(bashTool, { command: 'echo hi > out.txt' })

    assert.strictEqual(result.allowed, false)
    assert.strictEqual(result.reason, 'user_denied')
    assert.strictEqual(result.message, 'Nope')
  })

  it('tool safety checks override config allow and bypass modes', async () => {
    const rejectingTool = {
      name: 'DangerousTool',
      isReadOnly: () => false,
      checkPermission: async () => ({ allowed: false, reason: 'tool-level rejection' }),
    }

    const configAllowed = new PermissionContext('default', { permission: 'allow' })
    const configResult = await configAllowed.check(rejectingTool, {})
    assert.strictEqual(configResult.allowed, false)
    assert.strictEqual(configResult.reason, 'tool_check')

    const bypass = new PermissionContext('bypassPermissions', { permission: 'allow' })
    const bypassResult = await bypass.check(rejectingTool, {})
    assert.strictEqual(bypassResult.allowed, false)
    assert.strictEqual(bypassResult.reason, 'tool_check')
  })
})
