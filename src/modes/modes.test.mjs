// ============================================================
// Work Modes 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { ModeRegistry, ToolPermission, getModeRegistry } from './ModeRegistry.mjs'
import { ModeSwitcher, resetModeSwitcher } from './ModeSwitcher.mjs'
import { ComposeMode, resetComposeMode } from './ComposeMode.mjs'
import { normalizePermissionRules, normalizeToolNames, toolMatchesSelector } from '../tools/ToolCatalog.mjs'
import { assembleToolPool } from '../tools/ToolPool.mjs'

const fakeTools = [
  { name: 'FileRead' },
  { name: 'FileWrite' },
  { name: 'FileEdit' },
  { name: 'NotebookEdit' },
  { name: 'Bash' },
  { name: 'Grep' },
  { name: 'Glob' },
  { name: 'WebFetch' },
  { name: 'WebSearch' },
  { name: 'Compose' },
  { name: 'Coordinator' },
  { name: 'TodoWrite' },
]

function names(tools) {
  return tools.map(tool => tool.name).sort()
}

describe('ModeRegistry', () => {
  let registry

  beforeEach(() => {
    registry = new ModeRegistry()
  })

  it('应注册内置模�', () => {
    assert.ok(registry.get('build'))
    assert.ok(registry.get('plan'))
    assert.ok(registry.get('compose'))
    assert.ok(registry.get('general'))
    assert.ok(registry.get('explore'))
  })

  it('应列出所有模�', () => {
    const modes = registry.list()
    assert.ok(modes.length >= 5)
  })

  it('应列出初级模�', () => {
    const primaries = registry.listPrimary()
    assert.ok(primaries.length >= 3)
    assert.ok(primaries.some(m => m.name === 'build'))
    assert.ok(primaries.some(m => m.name === 'plan'))
    assert.ok(primaries.some(m => m.name === 'compose'))
  })

  it('应列出子代理模式', () => {
    const subagents = registry.listSubagents()
    assert.ok(subagents.length >= 2)
    assert.ok(subagents.some(m => m.name === 'general'))
    assert.ok(subagents.some(m => m.name === 'explore'))
  })

  it('Build 模式应允许所有工�', () => {
    assert.strictEqual(registry.checkToolPermission('build', 'Bash'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('build', 'FileWrite'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('build', 'FileEdit'), ToolPermission.ALLOW)
  })

  it('Plan 模式应禁止写入工�', () => {
    assert.strictEqual(registry.checkToolPermission('plan', 'FileWrite'), ToolPermission.DENY)
    assert.strictEqual(registry.checkToolPermission('plan', 'FileEdit'), ToolPermission.DENY)
    assert.strictEqual(registry.checkToolPermission('plan', 'NotebookEdit'), ToolPermission.DENY)
    assert.strictEqual(registry.checkToolPermission('plan', 'Bash'), ToolPermission.DENY)
  })

  it('Plan 模式应允许读取工�', () => {
    assert.strictEqual(registry.checkToolPermission('plan', 'FileRead'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('plan', 'Grep'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('plan', 'Glob'), ToolPermission.ALLOW)
  })

  it('Compose 模式应允许所有工�', () => {
    assert.strictEqual(registry.checkToolPermission('compose', 'Bash'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('compose', 'FileWrite'), ToolPermission.ALLOW)
  })

  it('Explore 模式应只允许白名单工�', () => {
    assert.strictEqual(registry.checkToolPermission('explore', 'Grep'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('explore', 'Glob'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('explore', 'FileRead'), ToolPermission.ALLOW)
    assert.strictEqual(registry.checkToolPermission('explore', 'FileWrite'), ToolPermission.DENY)
    assert.strictEqual(registry.checkToolPermission('explore', 'FileEdit'), ToolPermission.DENY)
  })

  it('应检查工具是否被禁用', () => {
    assert.strictEqual(registry.isToolDisabled('plan', 'FileWrite'), true)
    assert.strictEqual(registry.isToolDisabled('plan', 'FileRead'), false)
    assert.strictEqual(registry.isToolDisabled('build', 'FileWrite'), false)
  })

  it('应检查工具是否在白名单中', () => {
    assert.strictEqual(registry.isToolAllowlisted('explore', 'Grep'), true)
    assert.strictEqual(registry.isToolAllowlisted('explore', 'FileWrite'), false)
    // Build 模式无白名单 = 全部允许
    assert.strictEqual(registry.isToolAllowlisted('build', 'AnyTool'), true)
  })

  it('应获取模式的可用技�', () => {
    const skills = registry.getSkills('compose')
    assert.ok(skills.length === 13)
    assert.ok(skills.includes('compose:tdd'))
    assert.ok(skills.includes('compose:debug'))
  })

  it('应获取下一个初级模�', () => {
    const next = registry.getNextPrimary('build')
    assert.ok(next)
    assert.strictEqual(next.name, 'plan')

    const next2 = registry.getNextPrimary('plan')
    assert.ok(next2)
    assert.strictEqual(next2.name, 'compose')

    const next3 = registry.getNextPrimary('compose')
    assert.ok(next3)
    assert.strictEqual(next3.name, 'build')
  })

  it('应注册自定义模式', () => {
    registry.register('custom', {
      description: 'Custom mode',
      color: '#ff0000',
      toolPermissions: { Bash: ToolPermission.DENY },
    })

    const custom = registry.get('custom')
    assert.ok(custom)
    assert.strictEqual(custom.description, 'Custom mode')
    assert.strictEqual(registry.checkToolPermission('custom', 'Bash'), ToolPermission.DENY)
  })

  it('注册重复模式应抛出错�', () => {
    assert.throws(() => {
      registry.register('build', { description: 'Duplicate' })
    }, /already exists/)
  })
})

describe('Tool catalog and mode assembly', () => {
  beforeEach(() => {
    resetModeSwitcher()
  })

  it('expands stable tool aliases', () => {
    assert.deepStrictEqual(
      normalizeToolNames(['edit', 'bash']).sort(),
      ['Bash', 'FileEdit', 'FileWrite', 'NotebookEdit'].sort()
    )
  })

  it('normalizes permission aliases into concrete tool names', () => {
    assert.deepStrictEqual(normalizePermissionRules({ edit: 'deny' }), {
      FileWrite: 'deny',
      FileEdit: 'deny',
      NotebookEdit: 'deny',
    })
  })

  it('matches direct names, aliases, groups, and wildcards', () => {
    assert.strictEqual(toolMatchesSelector({ name: 'FileWrite' }, 'edit'), true)
    assert.strictEqual(toolMatchesSelector({ name: 'FileRead' }, 'group:read'), true)
    assert.strictEqual(toolMatchesSelector({ name: 'mcp_search' }, 'mcp_*'), true)
    assert.strictEqual(toolMatchesSelector({ name: 'FileRead' }, 'edit'), false)
  })

  it('assembles plan mode as read-only project inspection', () => {
    const pool = assembleToolPool({ baseTools: fakeTools, mode: 'plan' })
    assert.ok(names(pool).includes('FileRead'))
    assert.ok(names(pool).includes('Grep'))
    assert.ok(names(pool).includes('Glob'))
    assert.ok(!names(pool).includes('FileWrite'))
    assert.ok(!names(pool).includes('FileEdit'))
    assert.ok(!names(pool).includes('NotebookEdit'))
    assert.ok(!names(pool).includes('Bash'))
    assert.ok(!names(pool).includes('Compose'))
    assert.ok(!names(pool).includes('Coordinator'))
  })

  it('assembles explore mode as a narrow sub-agent toolset', () => {
    assert.deepStrictEqual(names(assembleToolPool({ baseTools: fakeTools, mode: 'explore' })), [
      'Bash',
      'FileRead',
      'Glob',
      'Grep',
      'WebFetch',
      'WebSearch',
    ].sort())
  })

  it('keeps compose workflow tools available', () => {
    const pool = assembleToolPool({ baseTools: fakeTools, mode: 'compose' })
    assert.ok(names(pool).includes('Compose'))
    assert.ok(names(pool).includes('Coordinator'))
    assert.ok(names(pool).includes('FileWrite'))
  })

  it('applies allowlists, denylists, and permission rules after mode policy', () => {
    assert.deepStrictEqual(names(assembleToolPool({ baseTools: fakeTools, allowedTools: ['read', 'grep'] })), ['FileRead', 'Grep'])

    const denied = names(assembleToolPool({ baseTools: fakeTools, permissionRules: { edit: 'deny' } }))
    assert.ok(!denied.includes('FileWrite'))
    assert.ok(!denied.includes('FileEdit'))
    assert.ok(!denied.includes('NotebookEdit'))

    const noWeb = names(assembleToolPool({ baseTools: fakeTools, mode: 'explore', disallowedTools: ['web*'] }))
    assert.deepStrictEqual(noWeb, ['Bash', 'FileRead', 'Glob', 'Grep'])
  })
})

describe('ModeSwitcher', () => {
  let switcher

  beforeEach(() => {
    resetModeSwitcher()
    switcher = new ModeSwitcher()
  })

  it('应初始化�?build 模式', () => {
    assert.strictEqual(switcher.getCurrentName(), 'build')
  })

  it('应切换到指定模式', () => {
    const result = switcher.switchTo('plan')
    assert.strictEqual(result, true)
    assert.strictEqual(switcher.getCurrentName(), 'plan')
  })

  it('切换到相同模式应返回 true', () => {
    const result = switcher.switchTo('build')
    assert.strictEqual(result, true)
    assert.strictEqual(switcher.getCurrentName(), 'build')
  })

  it('切换到不存在的模式应返回 false', () => {
    // 忽略错误事件
    switcher.on('error', () => {})
    const result = switcher.switchTo('nonexistent')
    assert.strictEqual(result, false)
    assert.strictEqual(switcher.getCurrentName(), 'build')
  })

  it('应触�?modeChange 事件', () => {
    let eventFired = false
    let eventData = null
    switcher.on('modeChange', (data) => {
      eventFired = true
      eventData = data
    })

    switcher.switchTo('plan', 'test')
    assert.strictEqual(eventFired, true)
    assert.strictEqual(eventData.from, 'build')
    assert.strictEqual(eventData.to, 'plan')
    assert.strictEqual(eventData.reason, 'test')
  })

  it('应切换到下一个初级模�', () => {
    switcher.switchNext()
    assert.strictEqual(switcher.getCurrentName(), 'plan')

    switcher.switchNext()
    assert.strictEqual(switcher.getCurrentName(), 'compose')

    switcher.switchNext()
    assert.strictEqual(switcher.getCurrentName(), 'build')
  })

  it('应记录切换历�', () => {
    switcher.switchTo('plan')
    switcher.switchTo('compose')
    switcher.switchTo('build')

    const history = switcher.getHistory()
    assert.strictEqual(history.length, 3)
    assert.strictEqual(history[0].mode, 'plan')
    assert.strictEqual(history[1].mode, 'compose')
    assert.strictEqual(history[2].mode, 'build')
  })

  it('应清空历�', () => {
    switcher.switchTo('plan')
    switcher.clearHistory()
    assert.strictEqual(switcher.getHistory().length, 0)
  })

  it('应检查当前模�', () => {
    assert.strictEqual(switcher.isBuild(), true)
    assert.strictEqual(switcher.isPlan(), false)

    switcher.switchTo('plan')
    assert.strictEqual(switcher.isPlan(), true)
    assert.strictEqual(switcher.isBuild(), false)
  })

  it('应检查工具是否可�', () => {
    assert.strictEqual(switcher.canUseTool('Bash'), true)
    assert.strictEqual(switcher.canUseTool('FileWrite'), true)

    switcher.switchTo('plan')
    assert.strictEqual(switcher.canUseTool('Bash'), false)
    assert.strictEqual(switcher.canUseTool('FileWrite'), false)
    assert.strictEqual(switcher.canUseTool('FileRead'), true)
  })

  it('应检查只读模�', () => {
    assert.strictEqual(switcher.isReadOnly(), false)

    switcher.switchTo('plan')
    assert.strictEqual(switcher.isReadOnly(), true)
  })

  it('应获取状态摘�', () => {
    const status = switcher.getStatus()
    assert.strictEqual(status.currentMode, 'build')
    assert.ok(status.description)
    assert.ok(status.color)
  })
})

describe('ComposeMode', () => {
  let compose

  beforeEach(() => {
    resetComposeMode()
    compose = new ComposeMode()
  })

  it('应注册内置技�', () => {
    const skills = compose.listSkills()
    assert.ok(skills.length >= 13)
  })

  it('应获取技能定�', () => {
    const skill = compose.getSkill('compose:tdd')
    assert.ok(skill)
    assert.strictEqual(skill.name, 'compose:tdd')
    assert.strictEqual(skill.category, 'test')
  })

  it('应按类别列出技�', () => {
    const categories = compose.listSkillsByCategory()
    assert.ok(categories.test)
    assert.ok(categories.debug)
    assert.ok(categories.collaborate)
    assert.ok(categories.meta)
  })

  it('应根据输入匹配技�', () => {
    const skill = compose.matchSkill('让我�?TDD 方式实现')
    assert.ok(skill)
    assert.strictEqual(skill.name, 'compose:tdd')
  })

  it('应匹配调试技�', () => {
    const skill = compose.matchSkill('帮我调试这个 bug')
    assert.ok(skill)
    assert.strictEqual(skill.name, 'compose:debug')
  })

  it('应匹配计划技�', () => {
    const skill = compose.matchSkill('帮我制定一个实施计')
    assert.ok(skill)
    assert.strictEqual(skill.name, 'compose:plan')
  })

  it('无匹配时返回 null', () => {
    const skill = compose.matchSkill('今天天气怎么')
    assert.strictEqual(skill, null)
  })

  it('应执行技�', async () => {
    const result = await compose.executeSkill('compose:tdd', 'test input')
    assert.ok(result)
    assert.ok(result.instructions)
    assert.ok(result.tools)
  })

  it('执行不存在的技能应抛出错误', async () => {
    try {
      await compose.executeSkill('nonexistent')
      assert.fail('Should have thrown')
    } catch (e) {
      assert.ok(e.message.includes('Unknown skill'))
    }
  })

  it('应触发技能事�', async () => {
    let startFired = false
    let completeFired = false

    compose.on('skillStart', () => { startFired = true })
    compose.on('skillComplete', () => { completeFired = true })

    await compose.executeSkill('compose:tdd', 'test')
    assert.strictEqual(startFired, true)
    assert.strictEqual(completeFired, true)
  })

  it('应注册自定义技�', () => {
    compose.registerSkill('compose:custom', {
      description: 'Custom skill',
      category: 'custom',
      triggers: ['custom'],
      handler: async () => ({ result: 'custom' }),
    })

    const skill = compose.getSkill('compose:custom')
    assert.ok(skill)
    assert.strictEqual(skill.description, 'Custom skill')
  })

  it('注册重复技能应抛出错误', () => {
    assert.throws(() => {
      compose.registerSkill('compose:tdd', { description: 'Duplicate' })
    }, /already exists/)
  })

  it('应获取技能帮助信�', () => {
    const help = compose.getSkillsHelp()
    assert.ok(help.includes('Compose Skills'))
    assert.ok(help.includes('compose:tdd'))
    assert.ok(help.includes('compose:debug'))
  })
})
