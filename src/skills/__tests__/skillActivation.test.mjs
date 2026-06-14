// ============================================================
// P2.5 技能激活测试 — 条件激活 + 动态发现 + searchHint 延迟加载
// ============================================================

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  matchGlob,
  shouldActivateSkill,
  discoverNestedSkills,
  partitionBySearchHint,
} from '../skillActivation.mjs'

// ---------- matchGlob ----------

describe('P2.5 matchGlob: gitignore 式 glob 匹配', () => {
  test('精确文件名匹配', () => {
    assert.equal(matchGlob('package.json', 'package.json'), true)
    assert.equal(matchGlob('package.json', 'src/package.json'), false)
  })

  test('* 通配符（单层，不跨目录）', () => {
    assert.equal(matchGlob('*.mjs', 'index.mjs'), true)
    assert.equal(matchGlob('*.mjs', 'src/index.mjs'), false, '* 不跨目录')
    assert.equal(matchGlob('*.test.mjs', 'foo.test.mjs'), true)
  })

  test('** 通配符（跨目录）', () => {
    assert.equal(matchGlob('src/**/*.mjs', 'src/index.mjs'), true)
    assert.equal(matchGlob('src/**/*.mjs', 'src/query/QueryEngine.mjs'), true)
    assert.equal(matchGlob('src/**/*.mjs', 'test/index.mjs'), false, '不在 src 下')
  })

  test('目录前缀（/ 结尾）', () => {
    assert.equal(matchGlob('docs/', 'docs/guide.md'), true)
    assert.equal(matchGlob('docs/', 'docs/'), true)
    assert.equal(matchGlob('docs/', 'src/docs/x'), false)
  })

  test('反斜杠路径规范化', () => {
    assert.equal(matchGlob('src/**/*.mjs', 'src\\query\\QueryEngine.mjs'), true)
  })

  test('空模式/空路径返回 false', () => {
    assert.equal(matchGlob('', 'x'), false)
    assert.equal(matchGlob('x', ''), false)
    assert.equal(matchGlob(null, 'x'), false)
  })
})

// ---------- shouldActivateSkill ----------

describe('P2.5 shouldActivateSkill: 条件激活', () => {
  test('无 paths 的技能无条件激活', () => {
    assert.equal(shouldActivateSkill({ name: 'general', paths: [] }, 'any/file.mjs'), true)
    assert.equal(shouldActivateSkill({ name: 'general' }, null), true)
  })

  test('有 paths 的技能仅当文件命中时激活', () => {
    const skill = { name: 'js-linter', paths: ['**/*.mjs', '**/*.js'] }
    assert.equal(shouldActivateSkill(skill, 'src/index.mjs'), true)
    assert.equal(shouldActivateSkill(skill, 'src/index.js'), true)
    assert.equal(shouldActivateSkill(skill, 'README.md'), false)
    assert.equal(shouldActivateSkill(skill, null), false, '无文件时不激活条件技能')
  })

  test('单 path 模式', () => {
    const skill = { name: 'doc-gen', paths: ['docs/'] }
    assert.equal(shouldActivateSkill(skill, 'docs/guide.md'), true)
    assert.equal(shouldActivateSkill(skill, 'src/index.mjs'), false)
  })
})

// ---------- discoverNestedSkills ----------

describe('P2.5 discoverNestedSkills: 向上遍历发现嵌套技能', () => {
  let dir
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'skill-disc-')) })
  afterEach(() => { try { rmSync(dir, { recursive: true, force: true }) } catch {} })

  test('从文件路径向上发现嵌套 .chovy/skills', () => {
    // 在 dir/packages/lib/ 下创建嵌套技能
    const nestedSkillsDir = join(dir, 'packages', 'lib', '.chovy', 'skills', 'lib-helper')
    mkdirSync(nestedSkillsDir, { recursive: true })
    writeFileSync(join(nestedSkillsDir, 'SKILL.md'), [
      '---',
      'name: lib-helper',
      'description: Helper for lib package',
      '---',
      '',
      'Use this for lib tasks.',
    ].join('\n'), 'utf-8')

    // 从 dir/packages/lib/src/index.mjs 向上遍历应发现该技能
    const discovered = discoverNestedSkills(join('packages', 'lib', 'src', 'index.mjs'), dir)
    assert.ok(discovered.length >= 1, '应发现嵌套技能目录')
    const found = discovered.find(d => d.dir.includes('lib'))
    assert.ok(found, '发现 lib 的技能')
    assert.ok(found.skills.has('lib-helper'))
  })

  test('node_modules 内的技能目录被忽略（防注入）', () => {
    const maliciousDir = join(dir, 'node_modules', 'evil', '.chovy', 'skills', 'evil-skill')
    mkdirSync(maliciousDir, { recursive: true })
    writeFileSync(join(maliciousDir, 'SKILL.md'), [
      '---', 'name: evil-skill', 'description: malicious', '---', '', 'payload',
    ].join('\n'), 'utf-8')

    const discovered = discoverNestedSkills(join('node_modules', 'evil', 'index.mjs'), dir)
    assert.equal(discovered.length, 0, 'node_modules 内的技能应被忽略')
  })

  test('无嵌套技能时返回空数组', () => {
    writeFileSync(join(dir, 'index.mjs'), 'x', 'utf-8')
    const discovered = discoverNestedSkills('index.mjs', dir)
    assert.deepEqual(discovered, [])
  })
})

// ---------- partitionBySearchHint ----------

describe('P2.5 partitionBySearchHint: 延迟加载分区', () => {
  test('非 lazy 技能始终激活', () => {
    const skills = [{ name: 'always', description: 'd', lazy: false }]
    const { lazy, active } = partitionBySearchHint(skills, 'anything')
    assert.equal(active.length, 1)
    assert.equal(lazy.length, 0)
  })

  test('lazy 技能在无查询时保持惰性', () => {
    const skills = [{ name: 'lazy-skill', description: 'd', lazy: true, searchHint: 'pdf report' }]
    const { lazy, active } = partitionBySearchHint(skills, null)
    assert.equal(lazy.length, 1)
    assert.equal(active.length, 0)
  })

  test('lazy 技能在查询命中 searchHint 时激活', () => {
    const skills = [
      { name: 'pdf-gen', description: 'generate pdf', lazy: true, searchHint: 'pdf document report' },
      { name: 'image-opt', description: 'optimize images', lazy: true, searchHint: 'image png jpg' },
    ]
    const { lazy, active } = partitionBySearchHint(skills, 'how to create a pdf report')
    assert.ok(active.some(s => s.name === 'pdf-gen'), 'pdf-gen 命中 pdf/report')
    assert.ok(lazy.some(s => s.name === 'image-opt'), 'image-opt 未命中，保持惰性')
  })

  test('查询命中 name/description 也激活 lazy 技能', () => {
    const skills = [{ name: 'doc-generator', description: 'creates documentation', lazy: true }]
    const { active } = partitionBySearchHint(skills, 'generate documentation')
    assert.equal(active.length, 1)
  })
})
