// ============================================================
// 鎶€鑳藉畾涔?鈥?鎶€鑳界被鍨嬪拰鍔犺浇鍣?
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

/**
 * 鍒涘缓鎶€鑳藉畾涔?
 * @param {object} def
 * @returns {object}
 */
export function defineSkill(def) {
  assertSafeExtensionName(def?.name, 'Skill name')
  if (def.aliases !== undefined && !Array.isArray(def.aliases)) {
    throw new Error(`Skill "${def.name}" aliases must be an array`)
  }
  for (const alias of def.aliases || []) {
    assertSafeExtensionName(alias, `Skill alias for "${def.name}"`)
  }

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
 * 浠?SKILL.md 瑙ｆ瀽鎶€鑳?
 * @param {string} content - 鏂囦欢鍐呭
 * @param {string} skillDir - 鎶€鑳界洰褰曞悕
 * @returns {object|null}
 */
export function parseSkillFromMarkdown(content, skillDir, filePath = null) {
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!frontmatterMatch) {
    throw new Error(`Invalid skill file${filePath ? ` at ${filePath}` : ''}: missing frontmatter block`)
  }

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
  if (typeof meta.name !== 'string' || meta.name.trim() === '') {
    throw new Error(`Invalid skill file${filePath ? ` at ${filePath}` : ''}: name must be a non-empty string`)
  }
  assertSafeExtensionName(meta.name, `Skill name${filePath ? ` in ${filePath}` : ''}`)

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
 * 鎶€鑳藉姞杞借矾寰?
 */
const SKILL_SOURCES = [
  { name: 'legacy-user', path: join(homedir(), '.chovy-code', 'skills') },
  { name: 'claude-user', path: join(homedir(), '.chovy', 'skills') },
  { name: 'user', path: join(homedir(), '.config', 'chovy', 'skills') },
  { name: 'legacy-project', path: '.chovy-code/skills' },
  { name: 'project', path: '.chovy/skills' },
]

/**
 * 浠庣洰褰曞姞杞芥妧鑳?
 * @param {string} cwd - 宸ヤ綔鐩綍
 * @returns {Map<string, object>}
 */
export function loadSkillsFromDir(cwd) {
  const skills = new Map()

  for (const source of SKILL_SOURCES) {
    const dirPath = source.path.startsWith('.') ? join(cwd, source.path) : source.path

    if (!existsSync(dirPath)) continue

    let entries
    try {
      entries = readdirSync(dirPath, { withFileTypes: true })
    } catch (err) {
      throw new Error(`Failed to list skill directory at ${dirPath}: ${err.message}`, { cause: err })
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const skillMdPath = join(dirPath, entry.name, 'SKILL.md')
      if (!existsSync(skillMdPath)) continue

      let content
      try {
        content = readFileSync(skillMdPath, 'utf-8')
      } catch (err) {
        throw new Error(`Failed to read skill file at ${skillMdPath}: ${err.message}`, { cause: err })
      }

      const skill = parseSkillFromMarkdown(content, entry.name, skillMdPath)
      skills.set(skill.name, { ...skill, source: source.name })
    }
  }

  return skills
}
