// ============================================================
// Agent 绯荤粺娴嬭瘯
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { AgentRegistry, AgentMode, resetAgentRegistry } from './AgentRegistry.mjs'
import { AgentLoader, fromJSON, fromMarkdown } from './AgentLoader.mjs'
import { loadCustomAgents, parseAgentFromMarkdown } from './loadAgentsDir.mjs'
import { resolveAgentRuntime, runAgent, runAgentSync, deriveAgentPermissionContext } from './runAgent.mjs'
import { PermissionContext } from '../services/permission.mjs'
import {
  buildAgent,
  planAgent,
  generalAgent,
  exploreAgent,
  getBuiltinAgents,
  getVisibleBuiltinAgents,
  getPrimaryAgents,
  getSubagentAgents,
} from './builtin-agents.mjs'

describe('AgentRegistry', () => {
  let registry

  beforeEach(() => {
    resetAgentRegistry()
    registry = new AgentRegistry()
  })

  it('搴旀敞鍐屼唬', () => {
    registry.register({ name: 'test', description: 'Test agent', mode: 'primary' })
    assert.ok(registry.has('test'))
  })

  it('娉ㄥ唽閲嶅浠ｇ悊搴旀姏鍑洪敊', () => {
    registry.register({ name: 'test', description: 'Test', mode: 'primary' })
    assert.throws(() => {
      registry.register({ name: 'test', description: 'Test', mode: 'primary' })
    })
  })

  it('搴旀壒閲忔敞鍐屼唬', () => {
    registry.registerAll([
      { name: 'a', description: 'A', mode: 'primary' },
      { name: 'b', description: 'B', mode: 'subagent' },
    ])
    assert.ok(registry.has('a'))
    assert.ok(registry.has('b'))
  })

  it('搴斿垪鍑烘墍鏈変唬', () => {
    registry.registerAll([
      { name: 'a', description: 'A', mode: 'primary' },
      { name: 'b', description: 'B', mode: 'subagent' },
      { name: 'c', description: 'C', mode: 'primary', hidden: true },
    ])
    const list = registry.list()
    assert.strictEqual(list.length, 2) // hidden 榛樿涓嶆樉
    })

  it('搴斿垪鍑轰富浠ｇ悊', () => {
    registry.registerAll([
      { name: 'a', description: 'A', mode: 'primary' },
      { name: 'b', description: 'B', mode: 'subagent' },
    ])
    const primaries = registry.listPrimary()
    assert.strictEqual(primaries.length, 1)
    assert.strictEqual(primaries[0].name, 'a')
  })

  it('搴斿垪鍑哄瓙浠ｇ悊', () => {
    registry.registerAll([
      { name: 'a', description: 'A', mode: 'primary' },
      { name: 'b', description: 'B', mode: 'subagent' },
    ])
    const subagents = registry.listSubagents()
    assert.strictEqual(subagents.length, 1)
    assert.strictEqual(subagents[0].name, 'b')
  })

  it('搴旀悳绱唬', () => {
    registry.registerAll([
      { name: 'build', description: 'Build agent', mode: 'primary' },
      { name: 'plan', description: 'Plan agent', mode: 'primary' },
    ])
    const results = registry.search('build')
    assert.strictEqual(results.length, 1)
    assert.strictEqual(results[0].name, 'build')
  })

  it('搴旇缃綋鍓嶄唬', () => {
    registry.register({ name: 'test', description: 'Test', mode: 'primary' })
    const result = registry.setCurrent('test')
    assert.strictEqual(result, true)
    assert.strictEqual(registry.getCurrentName(), 'test')
  })

  it('璁剧疆涓嶅瓨鍦ㄧ殑浠ｇ悊搴旇繑?false', () => {
    const result = registry.setCurrent('nonexistent')
    assert.strictEqual(result, false)
  })

  it('搴旇Е?agentChange 浜嬩欢', () => {
    let eventFired = false
    registry.on('agentChange', () => { eventFired = true })

    registry.register({ name: 'test', description: 'Test', mode: 'primary' })
    registry.setCurrent('test')
    assert.strictEqual(eventFired, true)
  })

  it('搴斿垏鎹㈠埌涓嬩竴涓富浠ｇ悊', () => {
    registry.registerAll([
      { name: 'build', description: 'Build', mode: 'primary' },
      { name: 'plan', description: 'Plan', mode: 'primary' },
    ])

    registry.setCurrent('build')
    const next = registry.switchNext()
    assert.strictEqual(next, 'plan')

    const next2 = registry.switchNext()
    assert.strictEqual(next2, 'build')
  })

  it('搴旇幏鍙栭粯璁や唬', () => {
    registry.registerAll([
      { name: 'plan', description: 'Plan', mode: 'primary' },
      { name: 'build', description: 'Build', mode: 'primary' },
    ])
    const defaultAgent = registry.getDefault()
    assert.strictEqual(defaultAgent.name, 'build')
  })

  it('搴旇幏鍙栫姸鎬佹憳', () => {
    registry.registerAll([
      { name: 'build', description: 'Build', mode: 'primary' },
      { name: 'plan', description: 'Plan', mode: 'primary' },
      { name: 'explore', description: 'Explore', mode: 'subagent' },
    ])
    const status = registry.getStatus()
    assert.strictEqual(status.total, 3)
    assert.strictEqual(status.primary, 2)
    assert.strictEqual(status.subagent, 1)
  })
})

describe('AgentLoader', () => {
  let tempDir
  let loader

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'agent-test-'))
    loader = new AgentLoader({
      cwd: tempDir,
      globalDir: join(tempDir, 'global'),
      legacyGlobalDir: join(tempDir, 'legacy-global'),
    })
  })

  it('搴斾粠 JSON 閰嶇疆鍒涘缓浠ｇ悊', () => {
    const agent = fromJSON('test', {
      description: 'Test agent',
      mode: 'subagent',
      model: 'gpt-4',
      temperature: 0.5,
    })
    assert.strictEqual(agent.name, 'test')
    assert.strictEqual(agent.description, 'Test agent')
    assert.strictEqual(agent.mode, 'subagent')
    assert.strictEqual(agent.model, 'gpt-4')
    assert.strictEqual(agent.temperature, 0.5)
  })

  it('preserves provider configuration for cheap subagents', () => {
    const agent = fromJSON('cheap-review', {
      description: 'Cheap review agent',
      mode: 'subagent',
      provider: 'mimo',
      model: 'mimo-v2.5-flash',
      apiKey: 'agent-key',
      baseURL: 'https://agent.example/v1',
      maxTurns: 3,
    })

    assert.strictEqual(agent.providerKey, 'mimo')
    assert.strictEqual(agent.model, 'mimo-v2.5-flash')
    assert.strictEqual(agent.apiKey, 'agent-key')
    assert.strictEqual(agent.baseURL, 'https://agent.example/v1')
    assert.strictEqual(agent.maxTurns, 3)
  })

  it('preserves explicit permissionMode and structured permission config from JSON', () => {
    const agent = fromJSON('secured-review', {
      description: 'Secured review agent',
      mode: 'subagent',
      permissionMode: 'dontAsk',
      permission: {
        bash: 'deny',
      },
    })

    assert.strictEqual(agent.permissionMode, 'dontAsk')
    assert.deepStrictEqual(agent.permission, { bash: 'deny' })
  })

  it('缂哄皯鍚嶇О搴旀姏鍑洪敊', () => {
    assert.throws(() => fromJSON('', {}))
  })

  it('rejects unsafe configured agent names', () => {
    assert.throws(
      () => fromJSON('../escape', { description: 'Bad agent' }),
      /Agent name contains invalid characters/
    )
  })

  it('搴斾粠 Markdown 鍒涘缓浠ｇ悊', () => {
    const agent = fromMarkdown('review', `---
description: Code review agent
mode: subagent
model: gpt-4
temperature: 0.1
tools:
  write: false
  edit: false
---

You are a code reviewer. Focus on quality and best practices.`)
    assert.strictEqual(agent.name, 'review')
    assert.strictEqual(agent.description, 'Code review agent')
    assert.strictEqual(agent.mode, 'subagent')
    assert.strictEqual(agent.model, 'gpt-4')
    assert.strictEqual(agent.temperature, 0.1)
    assert.deepStrictEqual(agent.tools, { write: false, edit: false })
    assert.ok(agent.prompt.includes('code reviewer'))
  })

  it('parses provider fields from Markdown frontmatter', () => {
    const agent = fromMarkdown('cheap-search', `---
description: Cheap search agent
mode: subagent
provider: mimo
model: mimo-v2.5-flash
apiKey: markdown-key
baseURL: https://markdown.example/v1
maxTurns: 2
---

Search cheaply.`)

    assert.strictEqual(agent.providerKey, 'mimo')
    assert.strictEqual(agent.model, 'mimo-v2.5-flash')
    assert.strictEqual(agent.apiKey, 'markdown-key')
    assert.strictEqual(agent.baseURL, 'https://markdown.example/v1')
    assert.strictEqual(agent.maxTurns, 2)
  })

  it('preserves explicit permissionMode from Markdown frontmatter', () => {
    const agent = fromMarkdown('safe-search', `---
description: Safe search agent
mode: subagent
permissionMode: plan
---

Search without edits.`)

    assert.strictEqual(agent.permissionMode, 'plan')
  })

  it('搴斾粠閰嶇疆鍔犺浇浠ｇ悊', async () => {
    await loader.load({
      agent: {
        test: {
          description: 'Test agent',
          mode: 'subagent',
        },
      },
    })
    const list = loader._loadFromConfig({ test: { description: 'Test agent', mode: 'subagent' } })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].name, 'test')
  })

  it('绂佺敤鐨勪唬鐞嗗簲琚烦', async () => {
    const list = loader._loadFromConfig({
      test: { description: 'Test', disable: true },
    })
    assert.strictEqual(list.length, 0)
  })

  it('搴斾粠 Markdown 鏂囦欢鍔犺浇浠ｇ悊', async () => {
    const agentDir = join(tempDir, '.cc', 'agents')
    mkdirSync(agentDir, { recursive: true })

    writeFileSync(join(agentDir, 'review.md'), `---
description: Review agent
mode: subagent
---

Review the code.`)

    const agents = await loader._loadFromDirectory(agentDir)
    assert.strictEqual(agents.length, 1)
    assert.strictEqual(agents[0].name, 'review')
  })

  it('rejects unsafe markdown agent filenames', async () => {
    assert.throws(
      () => fromMarkdown('bad/name', 'Prompt'),
      /Agent name contains invalid characters/
    )
  })
  it('keeps missing agent directories compatible', async () => {
    assert.deepStrictEqual(await loader.load(), [])
  })

  it('fails explicitly when an existing agent directory path is not a directory', async () => {
    writeFileSync(join(tempDir, 'agents'), 'not a directory')

    await assert.rejects(
      () => loader.load(),
      /Failed to inspect agent directory .*agents.*not a directory/
    )
  })

  it('fails explicitly when an existing agent markdown file cannot be read as a file', async () => {
    const agentDir = join(tempDir, '.chovy', 'agents')
    mkdirSync(join(agentDir, 'broken.md'), { recursive: true })

    await assert.rejects(
      () => loader.load(),
      /Failed to load agent "broken" from .*broken\.md/
    )
  })

  it('fails explicitly when agent config is malformed', async () => {
    await assert.rejects(
      () => loader.load({ agent: { broken: null } }),
      /Failed to load agent "broken" from config.*invalid agent config/
    )
  })
})

describe('Chovy custom agent loader', () => {
  it('loads .chovy/agents markdown definitions', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'chovy-agent-test-'))
    try {
      const agentDir = join(tempDir, '.chovy', 'agents')
      mkdirSync(agentDir, { recursive: true })
      writeFileSync(join(agentDir, 'review.md'), `---
agentType: code-review
whenToUse: When reviewing code
model: inherit
disallowedTools: Agent, FileWrite
maxTurns: 2
---
Review with care.`)

      const agents = loadCustomAgents(tempDir)
      assert.strictEqual(agents.length, 1)
      assert.strictEqual(agents[0].agentType, 'code-review')
      assert.deepStrictEqual(agents[0].disallowedTools, ['Agent', 'FileWrite'])
      assert.strictEqual(agents[0].maxTurns, 2)
      assert.strictEqual(agents[0].getSystemPrompt(), 'Review with care.')
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('keeps missing .chovy/agents directories compatible', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'chovy-agent-missing-'))
    try {
      assert.deepStrictEqual(loadCustomAgents(tempDir), [])
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when an existing custom agent markdown file is malformed', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'chovy-agent-bad-'))
    try {
      const agentDir = join(tempDir, '.chovy', 'agents')
      mkdirSync(agentDir, { recursive: true })
      writeFileSync(join(agentDir, 'broken.md'), 'missing frontmatter')

      assert.throws(
        () => loadCustomAgents(tempDir),
        /Failed to parse custom agent file .*broken\.md.*frontmatter block/
      )
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when .chovy/agents exists but is not a directory', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'chovy-agent-path-'))
    try {
      mkdirSync(join(tempDir, '.chovy'), { recursive: true })
      writeFileSync(join(tempDir, '.chovy', 'agents'), 'not a directory')

      assert.throws(
        () => loadCustomAgents(tempDir),
        /Failed to inspect custom agents directory .*\.chovy.*agents.*not a directory/
      )
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('rejects invalid maxTurns in custom agent frontmatter', () => {
    assert.throws(
      () => parseAgentFromMarkdown(`---
agentType: bad-turns
maxTurns: nope
---
Prompt`, 'bad-turns.md'),
      /invalid maxTurns/
    )
  })

  it('rejects unsafe Chovy agent types', () => {
    assert.throws(
      () => parseAgentFromMarkdown(`---
agentType: ../escape
---
Prompt`, 'escape.md'),
      /Agent type in escape\.md contains invalid characters/
    )
  })
})

describe('Agent runtime provider selection', () => {
  it('uses subagent-specific provider/model/API config before inheriting parent runtime', () => {
    const runtime = resolveAgentRuntime({
      agentDef: {
        agentType: 'cheap-review',
        provider: 'mimo',
        model: 'mimo-v2.5-flash',
        apiKey: 'agent-key',
        baseURL: 'https://agent.example/v1',
      },
      parentModel: 'mimo-v2.5-pro',
      parentProvider: { name: 'Parent MiMo', protocol: 'openai' },
      parentProviderKey: 'mimo',
      config: {},
    })

    assert.strictEqual(runtime.providerKey, 'mimo')
    assert.strictEqual(runtime.model, 'mimo-v2.5-flash')
    assert.strictEqual(runtime.provider.options.apiKey, 'agent-key')
    assert.strictEqual(runtime.provider.baseUrl, 'https://agent.example/v1')
  })

  it('keeps built-in Claude model aliases on the parent domestic model unless a provider is explicit', () => {
    const runtime = resolveAgentRuntime({
      agentDef: { agentType: 'Explore', model: 'haiku' },
      parentModel: 'mimo-v2.5-pro',
      parentProvider: { name: 'MiMo', protocol: 'openai' },
      parentProviderKey: 'mimo',
      config: {},
    })

    assert.strictEqual(runtime.providerKey, 'mimo')
    assert.strictEqual(runtime.model, 'mimo-v2.5-pro')
  })

  it('returns aborted immediately when the parent signal is already cancelled', async () => {
    const controller = new AbortController()
    controller.abort(new Error('parent aborted'))

    const events = []
    for await (const event of runAgent({
      prompt: 'do not call provider',
      agentDef: { agentType: 'general-purpose', model: 'inherit' },
      parentModel: 'mock-model',
      parentProvider: {
        name: 'Mock Provider',
        protocol: 'openai',
        options: {
          apiKey: 'mock-key',
          fetch: async () => {
            throw new Error('provider should not be called')
          },
        },
      },
      parentProviderKey: 'mock',
      signal: controller.signal,
    })) {
      events.push(event)
    }

    assert.strictEqual(events.length, 1)
    assert.strictEqual(events[0].type, 'aborted')
    assert.match(events[0].data.reason, /parent aborted/)
  })

  it('reports aborted events as errors from runAgentSync', async () => {
    const controller = new AbortController()
    controller.abort(new Error('sync parent aborted'))

    const result = await runAgentSync({
      prompt: 'do not call provider',
      agentDef: { agentType: 'general-purpose', model: 'inherit' },
      parentModel: 'mock-model',
      parentProvider: {
        name: 'Mock Provider',
        protocol: 'openai',
        options: {
          apiKey: 'mock-key',
          fetch: async () => {
            throw new Error('provider should not be called')
          },
        },
      },
      parentProviderKey: 'mock',
      signal: controller.signal,
    })

    assert.strictEqual(result.isError, true)
    assert.strictEqual(result.metadata.aborted, true)
    assert.match(result.output, /sync parent aborted/)
  })

  it('derives subagent permissions from the parent context instead of defaulting to bypass', async () => {
    const parent = new PermissionContext('acceptEdits', {
      denyRules: [{
        ruleBehavior: 'deny',
        ruleValue: { toolName: 'Bash', ruleContent: 'ls secret' },
      }],
    })

    const child = deriveAgentPermissionContext({ agentType: 'general-purpose' }, parent)

    assert.notStrictEqual(child, parent)
    assert.strictEqual(child.mode, 'acceptEdits')
    assert.strictEqual(child.getDenyRules().length, 1)

    child.addDenyRule({ ruleBehavior: 'deny', ruleValue: { toolName: 'Bash', ruleContent: 'cat secret' } })
    assert.strictEqual(parent.getDenyRules().length, 1)

    const result = await child.check({ name: 'Bash', isReadOnly: () => true }, { command: 'ls secret' })
    assert.strictEqual(result.allowed, false)
    // A1 修复后内容级 deny 规则在 Layer 1a 命中（ruleContentKey 用真实命令串），
    // 早于 Layer 1e。被拒仍被拒，reason 从 'bash_check' 变为 'deny_rule'。
    assert.strictEqual(result.reason, 'deny_rule')
  })

  it('lets explicit subagent permission modes override the inherited mode while keeping rules', () => {
    const parent = new PermissionContext('acceptEdits', {
      denyRules: [{
        ruleBehavior: 'deny',
        ruleValue: { toolName: 'FileWrite' },
      }],
    })

    const child = deriveAgentPermissionContext({ agentType: 'Plan', permissionMode: 'dontAsk' }, parent)

    assert.strictEqual(child.mode, 'dontAsk')
    assert.strictEqual(child.getDenyRules().length, 1)
  })
})

describe('Built-in Agents', () => {
  it('搴斿寘鍚墍鏈夊唴缃唬', () => {
    const agents = getBuiltinAgents()
    assert.ok(agents.length >= 7)
  })

  it('搴斿寘?Build 浠ｇ悊', () => {
    assert.strictEqual(buildAgent.name, 'build')
    assert.strictEqual(buildAgent.mode, AgentMode.PRIMARY)
  })

  it('搴斿寘?Plan 浠ｇ悊', () => {
    assert.strictEqual(planAgent.name, 'plan')
    assert.strictEqual(planAgent.mode, AgentMode.PRIMARY)
    assert.strictEqual(planAgent.tools.FileWrite, false)
  })

  it('搴斿寘?General 浠ｇ悊', () => {
    assert.strictEqual(generalAgent.name, 'general')
    assert.strictEqual(generalAgent.mode, AgentMode.SUBAGENT)
  })

  it('搴斿寘?Explore 浠ｇ悊', () => {
    assert.strictEqual(exploreAgent.name, 'explore')
    assert.strictEqual(exploreAgent.mode, AgentMode.SUBAGENT)
    assert.strictEqual(exploreAgent.tools.FileWrite, false)
  })

  it('搴旇繃婊ゅ彲瑙佷唬', () => {
    const visible = getVisibleBuiltinAgents()
    assert.ok(visible.every(a => !a.hidden))
  })

  it('搴旇幏鍙栦富浠ｇ悊', () => {
    const primaries = getPrimaryAgents()
    assert.ok(primaries.length >= 2)
    assert.ok(primaries.every(a => a.mode === AgentMode.PRIMARY && !a.hidden))
  })

  it('搴旇幏鍙栧瓙浠ｇ悊', () => {
    const subagents = getSubagentAgents()
    assert.ok(subagents.length >= 2)
    assert.ok(subagents.every(a => a.mode === AgentMode.SUBAGENT))
  })
})
