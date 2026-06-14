import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { SkillRegistry } from './SkillRegistry.mjs'
import { defineSkill, parseSkillFromMarkdown } from './SkillDefinition.mjs'

describe('SkillRegistry', () => {
  let dir
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'skills-'))
    // 一个项目技能，应覆盖同名内置技能
    const skillDir = join(dir, '.chovy', 'skills', 'commit')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), [
      '---',
      'name: commit',
      'description: project-local commit skill',
      'aliases: ["ci"]',
      '---',
      'commit the changes',
    ].join('\n'), 'utf-8')
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('loads lazily on first access', () => {
    const reg = new SkillRegistry(dir)
    assert.equal(reg.loaded, false)
    reg.list()
    assert.equal(reg.loaded, true)
  })

  it('get returns a registered skill', () => {
    const reg = new SkillRegistry(dir)
    const skill = reg.get('commit')
    assert.ok(skill)
    assert.equal(skill.name, 'commit')
  })

  it('project skills override bundled skills of the same name', () => {
    const reg = new SkillRegistry(dir)
    const skill = reg.get('commit')
    // 项目技能的 description 是 'project-local commit skill'，应覆盖内置
    assert.match(skill.description, /project-local/)
  })

  it('list hides non-userInvocable and isHidden skills', () => {
    const reg = new SkillRegistry(dir)
    reg.register(defineSkill({
      name: 'hidden-one',
      description: 'd',
      isHidden: true,
      getPromptForCommand: () => [{ type: 'text', text: 'x' }],
    }))
    reg.register(defineSkill({
      name: 'not-invocable',
      description: 'd',
      userInvocable: false,
    }))
    const names = reg.list().map(s => s.name)
    assert.ok(!names.includes('hidden-one'))
    assert.ok(!names.includes('not-invocable'))
  })

  it('listNames includes aliases', () => {
    const reg = new SkillRegistry(dir)
    const names = reg.listNames()
    // 项目 commit 技能声明了 alias 'ci'
    assert.ok(names.includes('commit'))
    assert.ok(names.includes('ci'))
  })

  it('search matches name, description, and aliases', () => {
    const reg = new SkillRegistry(dir)
    const byName = reg.search('commit')
    assert.ok(byName.some(s => s.name === 'commit'))
    const byAlias = reg.search('ci')
    assert.ok(byAlias.some(s => s.name === 'commit'))
  })

  it('register adds a custom skill retrievable via get', () => {
    const reg = new SkillRegistry(dir)
    reg.register(defineSkill({ name: 'custom-x', description: 'custom', aliases: ['cx'] }))
    assert.ok(reg.get('custom-x'))
    assert.ok(reg.listNames().includes('cx'))
  })

  it('checkTokenBudget reports estimated tokens and budget status', () => {
    const reg = new SkillRegistry(dir)
    const skill = defineSkill({
      name: 'big',
      description: 'd',
      getPromptForCommand: () => [{ type: 'text', text: 'x'.repeat(4000) }], // ~1000 tokens
    })
    const budget = reg.checkTokenBudget(skill)
    assert.ok(budget.estimated > 0)
    assert.ok(typeof budget.budget === 'number')
    assert.equal(typeof budget.ok, 'boolean')
  })
})

describe('defineSkill', () => {
  it('normalizes a minimal definition', () => {
    const s = defineSkill({ name: 'x', description: 'y' })
    assert.equal(s.name, 'x')
    assert.deepEqual(s.aliases, [])
    assert.equal(s.userInvocable, true)
    assert.equal(s.isHidden, false)
    assert.deepEqual(s.getPromptForCommand(), [])
  })

  it('rejects non-array aliases', () => {
    assert.throws(() => defineSkill({ name: 'x', description: 'y', aliases: 'notarray' }), /aliases must be an array/)
  })
})

describe('parseSkillFromMarkdown', () => {
  it('parses frontmatter and body into a skill', () => {
    const md = [
      '---',
      'name: review',
      'description: review code',
      'aliases: ["rv", "cr"]',
      'user-invocable: false',
      '---',
      'review the diff carefully',
    ].join('\n')
    const skill = parseSkillFromMarkdown(md, '/tmp/review', '/tmp/review/SKILL.md')
    assert.equal(skill.name, 'review')
    assert.equal(skill.description, 'review code')
    assert.deepEqual(skill.aliases, ['rv', 'cr'])
    assert.equal(skill.userInvocable, false)
    assert.ok(skill.getPromptForCommand)
    const prompt = skill.getPromptForCommand('do it')
    assert.ok(Array.isArray(prompt))
  })

  it('throws on markdown missing frontmatter', () => {
    assert.throws(() => parseSkillFromMarkdown('no frontmatter', '/x', '/x/SKILL.md'), /missing frontmatter/)
  })
})
