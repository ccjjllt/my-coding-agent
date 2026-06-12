// ============================================================
// 技能定义 — 技能类型和加载器
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'

/**
 * 创建技能定义
 * @param {object} def
 * @returns {object}
 */
export function defineSkill(def) {
  return {
    name: def.name,
    description: def.description || '',
    aliases: def.aliases || [],
    whenToUse: def.whenToUse || '',
    argumentHint: def.argumentHint || '',
    allowedTools: def.allowedTools || [],
    model: def.model,
    effort: def.effort,
    disableModelInvocation: def.disableModelInvocation || false,
    userInvocable: def.userInvocable !== false,
    context: def.context || 'inline',  // 'inline' | 'fork'
    agent: def.agent,
    source: def.source || 'bundled',
    hooks: def.hooks,
    paths: def.paths || [],
    version: def.version || '1.0.0',
    getPromptForCommand: def.getPromptForCommand || (() => []),
    files: def.files,
    isHidden: def.isHidden || false,
  }
}

/**
 * 从 SKILL.md 解析技能
 * @param {string} content - 文件内容
 * @param {string} skillDir - 技能目录名
 * @returns {object|null}
 */
export function parseSkillFromMarkdown(content, skillDir) {
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!frontmatterMatch) return null

  const [, frontmatter, prompt] = frontmatterMatch
  const meta = {}

  for (const line of frontmatter.split('\n')) {
    const match = line.match(/^([\w-]+):\s*(.+)$/)
    if (match) {
      const [, key, value] = match
      switch (key) {
        case 'allowed-tools':
          meta.allowedTools = value.split(',').map(s => s.trim())
          break
        case 'disable-model-invocation':
          meta.disableModelInvocation = value === 'true'
          break
        case 'user-invocable':
          meta.userInvocable = value === 'true'
          break
        case 'argument-hint':
          meta.argumentHint = value
          break
        case 'when-to-use':
          meta.whenToUse = value
          break
        default:
          meta[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value
      }
    }
  }

  if (!meta.name) meta.name = skillDir

  return defineSkill({
    ...meta,
    source: 'project',
    getPromptForCommand: () => [{
      type: 'text',
      text: prompt.trim(),
    }],
  })
}

/**
 * 技能加载路径
 */
const SKILL_SOURCES = [
  { name: 'legacy-user', path: join(homedir(), '.chovy-code', 'skills') },
  { name: 'claude-user', path: join(homedir(), '.claude', 'skills') },
  { name: 'user', path: join(homedir(), '.config', 'mimocode', 'skills') },
  { name: 'legacy-project', path: '.chovy-code/skills' },
  { name: 'project', path: '.mimocode/skills' },
]

/**
 * 从目录加载技能
 * @param {string} cwd - 工作目录
 * @returns {Map<string, object>}
 */
export function loadSkillsFromDir(cwd) {
  const skills = new Map()

  for (const source of SKILL_SOURCES) {
    const dirPath = source.path.startsWith('.') ? join(cwd, source.path) : source.path

    if (!existsSync(dirPath)) continue

    try {
      const entries = readdirSync(dirPath)
      for (const entry of entries) {
        const skillMdPath = join(dirPath, entry, 'SKILL.md')
        if (!existsSync(skillMdPath)) continue

        try {
          const content = readFileSync(skillMdPath, 'utf-8')
          const skill = parseSkillFromMarkdown(content, entry)
          if (skill) {
            skills.set(skill.name, { ...skill, source: source.name })
          }
        } catch {}
      }
    } catch {}
  }

  return skills
}
