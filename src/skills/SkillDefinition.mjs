// ============================================================
// 鎶€鑳藉畾涔?鈥?鎶€鑳界被鍨嬪拰鍔犺浇鍣?
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { assertSafeExtensionName } from '../utils/extensionNames.mjs'

// 把 frontmatter 里的字符串值解析成字符串数组。
// 支持 JSON 数组字面量（["a", "b"]）和逗号分隔（a, b）。
function parseStringList(value) {
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean)
  const s = String(value || '').trim()
  if (!s) return []
  // 尝试 JSON 数组
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s)
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean)
    } catch {}
  }
  // 退化为逗号分隔
  return s.split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
}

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
    // P2.5：条件激活与延迟加载字段
    searchHint: def.searchHint || '',
    lazy: def.lazy || false,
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
        case 'aliases':
          // aliases 在 frontmatter 里通常是 JSON 数组字面量，如 ["a", "b"]，
          // 或逗号分隔的 a, b。解析成真正的数组，否则 defineSkill 会拒绝字符串。
          meta.aliases = parseStringList(value)
          break
        case 'paths':
          // P2.5：条件激活——paths frontmatter（gitignore 式 glob），命中文件才激活
          meta.paths = parseStringList(value)
          break
        case 'search-hint':
          // P2.5：searchHint 关键词，用于延迟加载时的关键词匹配
          meta.searchHint = value
          break
        case 'lazy':
          // P2.5：lazy:true 表示默认不加载正文，仅加载索引，命中查询才加载
          meta.lazy = value === 'true'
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
