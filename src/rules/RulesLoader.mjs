// ============================================================
// RulesLoader - project, global, and Claude-compatible rules
// ============================================================

import { access, readFile, stat } from 'fs/promises'
import { constants } from 'fs'
import { dirname, join, parse, resolve } from 'path'
import { homedir } from 'os'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

const RULES_FILES = ['AGENTS.md', 'CLAUDE.md']

const GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'mimocode')
const LEGACY_GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'cc')
const CLAUDE_DIR = join(homedir(), '.claude')

async function fileExists(filepath) {
  try {
    await access(filepath, constants.F_OK)
    return true
  } catch (err) {
    if (err?.code === 'ENOENT') return false
    throw new Error(`Failed to inspect rules file ${filepath}: ${err.message}`, { cause: err })
  }
}

async function optionalDirectoryExists(dir) {
  try {
    const info = await stat(dir)
    if (!info.isDirectory()) {
      throw new Error(`Rules directory is not a directory: ${dir}`)
    }
    return true
  } catch (err) {
    if (err?.code === 'ENOENT') return false
    if (err?.message?.startsWith('Rules directory is not a directory:')) throw err
    throw new Error(`Failed to inspect rules directory ${dir}: ${err.message}`, { cause: err })
  }
}

async function readExistingRulesFile(filepath) {
  try {
    return await readFile(filepath, 'utf-8')
  } catch (err) {
    throw new Error(`Failed to read rules file ${filepath}: ${err.message}`, { cause: err })
  }
}

export class RulesLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || GLOBAL_CONFIG_DIR
    this.legacyGlobalDir = options.legacyGlobalDir || LEGACY_GLOBAL_CONFIG_DIR
    this.claudeDir = options.claudeDir || CLAUDE_DIR
    this.disableClaudeCode = options.disableClaudeCode || process.env.MIMOCODE_DISABLE_CLAUDE_CODE === '1'
    this.disableClaudePrompt = options.disableClaudePrompt || process.env.MIMOCODE_DISABLE_CLAUDE_CODE_PROMPT === '1'
  }

  async loadAll() {
    const projectRules = await this.loadProjectRules()
    const globalRules = await this.loadGlobalRules()
    const claudeRules = this.disableClaudeCode || this.disableClaudePrompt ? '' : await this.loadClaudeRules()

    const allRules = [projectRules, globalRules, claudeRules]
      .filter(Boolean)
      .join('\n\n---\n\n')

    return { projectRules, globalRules, allRules }
  }

  async loadProjectRules() {
    let dir = resolve(this.cwd)
    const root = parse(dir).root

    while (dir !== root) {
      for (const file of RULES_FILES) {
        const filepath = join(dir, file)
        if (!await fileExists(filepath)) continue

        const content = await readExistingRulesFile(filepath)
        if (content.trim()) return content
      }

      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }

    return ''
  }

  async loadGlobalRules() {
    for (const dir of [this.globalDir, this.legacyGlobalDir]) {
      if (!await optionalDirectoryExists(dir)) continue
      const rulesPath = join(dir, 'AGENTS.md')
      if (await fileExists(rulesPath)) {
        return readExistingRulesFile(rulesPath)
      }
    }

    if (!this.disableClaudeCode && !this.disableClaudePrompt) {
      if (!await optionalDirectoryExists(this.claudeDir)) return ''
      const claudePath = join(this.claudeDir, 'CLAUDE.md')
      if (await fileExists(claudePath)) {
        return readExistingRulesFile(claudePath)
      }
    }

    return ''
  }

  async loadClaudeRules() {
    if (this.disableClaudeCode || this.disableClaudePrompt) return ''

    if (!await optionalDirectoryExists(this.claudeDir)) return ''
    const claudePath = join(this.claudeDir, 'CLAUDE.md')
    if (!await fileExists(claudePath)) return ''
    return readExistingRulesFile(claudePath)
  }

  async findRulesFile(dir) {
    for (const file of RULES_FILES) {
      const filepath = join(dir, file)
      if (await fileExists(filepath)) return filepath
    }
    return null
  }

  async loadFile(filepath) {
    if (!await fileExists(filepath)) return ''
    return readExistingRulesFile(filepath)
  }

  async createDefault(dir) {
    const filepath = join(dir, 'AGENTS.md')
    const content = `# Project Rules

## Project Structure

<!-- Describe your project structure here -->

## Code Standards

<!-- Describe your coding standards here -->

## Development Guidelines

<!-- Add your development guidelines here -->
`
    await atomicWriteFile(filepath, content, 'utf-8')
    return filepath
  }
}
