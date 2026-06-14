// ============================================================
// Skill Activation (P2.5) - conditional activation + dynamic discovery + lazy loading
// 对标 cc-haha loadSkillsDir conditional skills & dynamic discovery.
// ============================================================

import { existsSync, readFileSync, readdirSync } from 'fs'
import { join, dirname, relative } from 'path'
import { parseSkillFromMarkdown } from './SkillDefinition.mjs'

/**
 * gitignore-style glob matching (simplified: single-star, double-star, dir prefix).
 */
export function matchGlob(pattern, filePath) {
  if (!pattern || !filePath) return false
  const p = String(filePath).replace(/\\/g, '/')
  const pat = String(pattern).replace(/\\/g, '/')

  if (pat.endsWith('/')) {
    return p.startsWith(pat) || p === pat.slice(0, -1)
  }

  // Convert glob to regex. double-star-slash matches zero+ dir segments;
  // double-star matches anything (incl /); single-star matches non-slash.
  const DS = '\uE000'
  const DSLASH = '\uE001'
  let re = pat.replace(/\*\*\//g, DSLASH).replace(/\*\*/g, DS)
  re = re.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  re = re.replace(/\*/g, '[^/]*')
  re = re.replace(new RegExp(DSLASH, 'g'), '(?:.*/)?')
  re = re.replace(new RegExp(DS, 'g'), '.*')
  re = '^' + re + '$'

  try {
    return new RegExp(re).test(p)
  } catch {
    return false
  }
}

/**
 * Whether a skill should activate for the given file path.
 * Skills without paths activate unconditionally; skills with paths
 * activate only when a path pattern matches the file.
 */
export function shouldActivateSkill(skill, filePath) {
  if (!skill) return false
  if (!Array.isArray(skill.paths) || skill.paths.length === 0) return true
  if (!filePath) return false
  return skill.paths.some(pattern => matchGlob(pattern, filePath))
}

/**
 * P2.5 dynamic discovery: walk up from a file path to find nested .chovy/skills dirs.
 * Common-ignored dirs (node_modules etc.) are skipped to prevent injection.
 */
export function discoverNestedSkills(filePath, cwd) {
  if (!filePath || !cwd) return []
  const results = []
  const absFile = join(cwd, filePath)

  let dir = dirname(absFile)
  const cwdAbs = join(cwd)
  const visited = new Set()

  while (dir && !visited.has(dir) && dir.startsWith(cwdAbs)) {
    visited.add(dir)
    const skillsDir = join(dir, '.chovy', 'skills')
    if (existsSync(skillsDir) && isIgnoredSafe(dir, cwd)) {
      try {
        const skills = loadSkillsFromDirectory(skillsDir)
        if (skills.size > 0) results.push({ dir: skillsDir, skills })
      } catch {
        // skip on load failure
      }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  return results
}

function isIgnoredSafe(dir, cwd) {
  const rel = relative(cwd, dir).replace(/\\/g, '/')
  if (!rel) return true
  const ignored = ['node_modules', '.git', 'dist', 'build', '.next', 'vendor']
  return !ignored.some(seg => rel.split('/').includes(seg))
}

function loadSkillsFromDirectory(skillsDir) {
  const skills = new Map()
  let entries
  try {
    entries = readdirSync(skillsDir, { withFileTypes: true })
  } catch {
    return skills
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const skillMd = join(skillsDir, entry.name, 'SKILL.md')
    if (!existsSync(skillMd)) continue
    try {
      const content = readFileSync(skillMd, 'utf-8')
      const skill = parseSkillFromMarkdown(content, entry.name, skillMd)
      skills.set(skill.name, skill)
    } catch {
      // skip parse failures
    }
  }
  return skills
}

/**
 * P2.5 searchHint lazy loading: partition skills into lazy (index-only) and
 * active (load body) based on whether the query matches name/description/searchHint.
 */
export function partitionBySearchHint(skills, query) {
  if (!Array.isArray(skills)) return { lazy: [], active: [] }
  if (!query) {
    return {
      lazy: skills.filter(s => s.lazy),
      active: skills.filter(s => !s.lazy),
    }
  }
  const q = String(query).toLowerCase()
  const terms = q.split(/\W+/).filter(t => t.length >= 2)

  const lazy = []
  const active = []
  for (const skill of skills) {
    if (!skill.lazy) {
      active.push(skill)
      continue
    }
    const haystack = `${skill.name} ${skill.description || ''} ${skill.searchHint || ''}`.toLowerCase()
    const hit = terms.some(term => haystack.includes(term))
    if (hit) active.push(skill)
    else lazy.push(skill)
  }
  return { lazy, active }
}
