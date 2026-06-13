import { describe, it } from 'node:test'
import assert from 'node:assert'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { AgentLoader } from '../agents/AgentLoader.mjs'
import { CommandLoader } from '../commands/CommandLoader.mjs'
import { CommandTemplate } from '../commands/CommandTemplate.mjs'
import { FormatterExecutor } from '../formatter/FormatterExecutor.mjs'
import { FormatterRegistry } from '../formatter/FormatterRegistry.mjs'
import { initDefaultFormatters, resetFormatters } from '../formatter/index.mjs'
import { LSPRegistry } from '../lsp/LSPRegistry.mjs'
import { initDefaultLSPServers, resetLSP } from '../lsp/index.mjs'
import { fromConfig } from '../mcp/MCPConfig.mjs'
import { MCPManager } from '../mcp/MCPManager.mjs'
import { defineSkill, loadSkillsFromDir } from '../skills/SkillDefinition.mjs'
import { CustomToolLoader } from '../tools/custom/CustomToolLoader.mjs'
import { validateConfig } from '../config/ConfigSchema.mjs'

describe('MiMo compatibility paths', () => {
  it('loads .mimocode commands after legacy commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-commands-'))
    try {
      mkdirSync(join(dir, '.cc', 'commands'), { recursive: true })
      mkdirSync(join(dir, '.mimocode', 'commands'), { recursive: true })
      writeFileSync(join(dir, '.cc', 'commands', 'deploy.md'), 'legacy deploy')
      writeFileSync(join(dir, '.mimocode', 'commands', 'deploy.md'), 'mimo deploy')

      const loader = new CommandLoader({ cwd: dir, globalDir: join(dir, 'global') })
      await loader.load()
      assert.strictEqual(loader.get('deploy').template, 'mimo deploy')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('loads .mimocode agents', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-agents-'))
    try {
      mkdirSync(join(dir, '.mimocode', 'agents'), { recursive: true })
      writeFileSync(join(dir, '.mimocode', 'agents', 'audit.md'), `---
description: Audit code
mode: subagent
---

Audit the code.`)

      const loader = new AgentLoader({ cwd: dir, globalDir: join(dir, 'global') })
      const agents = await loader.load()
      assert.ok(agents.some(agent => agent.name === 'audit'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('loads .mimocode skills after legacy skills', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-skills-'))
    try {
      mkdirSync(join(dir, '.chovy-code', 'skills', 'review'), { recursive: true })
      mkdirSync(join(dir, '.mimocode', 'skills', 'review'), { recursive: true })
      writeFileSync(join(dir, '.chovy-code', 'skills', 'review', 'SKILL.md'), `---
name: review
description: Legacy review
---

legacy`)
      writeFileSync(join(dir, '.mimocode', 'skills', 'review', 'SKILL.md'), `---
name: review
description: MiMo review
---

mimo`)

      const skills = loadSkillsFromDir(dir)
      assert.strictEqual(skills.get('review').description, 'MiMo review')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('skips skill directories without SKILL.md', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-skills-missing-'))
    try {
      mkdirSync(join(dir, '.mimocode', 'skills', 'empty'), { recursive: true })

      const skills = loadSkillsFromDir(dir)
      assert.strictEqual(skills.has('empty'), false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails explicitly on invalid skill markdown', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-skills-invalid-'))
    try {
      mkdirSync(join(dir, '.mimocode', 'skills', 'broken'), { recursive: true })
      writeFileSync(join(dir, '.mimocode', 'skills', 'broken', 'SKILL.md'), 'missing frontmatter')

      assert.throws(
        () => loadSkillsFromDir(dir),
        /Invalid skill file.*SKILL\.md.*missing frontmatter block/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects unsafe skill names and aliases', () => {
    assert.throws(
      () => defineSkill({ name: '../escape', description: 'Bad skill' }),
      /Skill name contains invalid characters/
    )
    assert.throws(
      () => defineSkill({ name: 'safe', aliases: ['bad/name'] }),
      /Skill alias for "safe" contains invalid characters/
    )
  })

  it('rejects unsafe skill names from SKILL.md frontmatter', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-skills-unsafe-name-'))
    try {
      mkdirSync(join(dir, '.mimocode', 'skills', 'escape'), { recursive: true })
      writeFileSync(join(dir, '.mimocode', 'skills', 'escape', 'SKILL.md'), `---
name: ../escape
description: Bad skill
---

bad`)

      assert.throws(
        () => loadSkillsFromDir(dir),
        /Skill name.*contains invalid characters/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails explicitly when a skill source path cannot be listed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-skills-list-error-'))
    try {
      mkdirSync(join(dir, '.mimocode'), { recursive: true })
      writeFileSync(join(dir, '.mimocode', 'skills'), 'not a directory')

      assert.throws(
        () => loadSkillsFromDir(dir),
        /Failed to list skill directory.*\.mimocode.*skills/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('MiMo custom tools', () => {
  it('loads .mimocode tools and supports single-file multiple exports', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mimo-tools-'))
    try {
      mkdirSync(join(dir, '.mimocode', 'tools'), { recursive: true })
      writeFileSync(join(dir, '.mimocode', 'tools', 'math.mjs'), `
        export const add = { description: 'Add', execute: async () => 3 }
        export const multiply = { description: 'Multiply', execute: async () => 6 }
      `)

      const loader = new CustomToolLoader({ cwd: dir, globalDir: join(dir, 'global') })
      const tools = await loader.loadAll()
      assert.ok(tools.has('math_add'))
      assert.ok(tools.has('math_multiply'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves structured custom tool output', async () => {
    const loader = new CustomToolLoader()
    const result = await loader.execute({
      name: 'structured',
      inputSchema: {},
      handler: async () => ({ output: 'ok', metadata: { stable: true } }),
    }, {})
    assert.deepStrictEqual(result, { output: 'ok', metadata: { stable: true } })
  })
})

describe('MiMo template and config behavior', () => {
  it('resolves home file references in command templates', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'mimo-template-home-'))
    const file = join(homeDir, `mimo-template-${Date.now()}.txt`)
    try {
      writeFileSync(file, 'Home content here')
      const template = new CommandTemplate({ silent: true, homeDir })
      const result = await template.process(`Check @~/${file.split(/[\\/]/).pop()}`)
      assert.ok(result.includes('Home content here'))
    } finally {
      rmSync(homeDir, { recursive: true, force: true })
    }
  })

  it('applies formatter config overrides and keeps file paths as argv entries', () => {
    const registry = new FormatterRegistry()
    registry.register({ name: 'prettier', extensions: ['.js'], command: ['prettier', '$FILE'] })
    registry.applyConfig({
      prettier: { disabled: true },
      custom: { command: ['custom-fmt', '$FILE'], extensions: ['.custom'] },
    })

    const executor = new FormatterExecutor({ registry })
    assert.strictEqual(registry.get('prettier').disabled, true)
    assert.strictEqual(registry.findFirstByExtension('x.custom').name, 'custom')
    assert.deepStrictEqual(executor._buildCommand({ command: ['tool', '$FILE'] }, 'dir with spaces/file.js'), ['tool', 'dir with spaces/file.js'])
  })

  it('applies LSP config overrides', () => {
    const registry = new LSPRegistry()
    registry.register({ name: 'typescript', extensions: ['.ts'], command: ['tsls'] })
    registry.applyConfig({
      typescript: { disabled: true, initialization: { preferences: { importModuleSpecifierPreference: 'relative' } } },
      custom: { command: ['custom-lsp', '--stdio'], extensions: ['.custom'] },
    })

    assert.strictEqual(registry.get('typescript').disabled, true)
    assert.strictEqual(registry.get('typescript').initialization.preferences.importModuleSpecifierPreference, 'relative')
    assert.strictEqual(registry.findFirstByExtension('x.custom').name, 'custom')
  })

  it('normalizes MCP disabled and args compatibility fields', () => {
    const config = fromConfig('local', {
      command: 'node',
      args: ['server.mjs'],
      disabled: true,
    })

    assert.deepStrictEqual(config.command, ['node', 'server.mjs'])
    assert.strictEqual(config.enabled, false)
  })

  it('accepts documented false switches for formatter and LSP config', () => {
    const result = validateConfig({ formatter: false, lsp: false })
    assert.strictEqual(result.valid, true)
  })

  it('applies formatter and LSP config during default initialization', () => {
    try {
      const formatters = initDefaultFormatters({ prettier: { disabled: true } })
      const lspServers = initDefaultLSPServers({ typescript: { disabled: true } })

      assert.strictEqual(formatters.get('prettier').disabled, true)
      assert.strictEqual(lspServers.get('typescript').disabled, true)
    } finally {
      resetFormatters()
      resetLSP()
    }
  })

  it('does not crash on MCP connection error without an error listener', async () => {
    const manager = new MCPManager()
    await manager.add('bad', { command: ['definitely-not-a-real-mcp-command'] })
    assert.strictEqual(manager.getServerStatus('bad').status, 'error')
  })

  it('uses MCP tool annotations for read-only and destructive metadata', () => {
    const manager = new MCPManager()
    const readonly = manager._convertTool('server', {
      name: 'read',
      annotations: { readOnlyHint: true },
    })
    const destructive = manager._convertTool('server', {
      name: 'write',
      annotations: { destructiveHint: true },
    })

    assert.strictEqual(readonly.isReadOnly(), true)
    assert.strictEqual(readonly.isConcurrencySafe(), true)
    assert.strictEqual(destructive.isReadOnly(), false)
    assert.strictEqual(destructive.isDestructive(), true)
  })
})
