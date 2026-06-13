// ============================================================
// RulesLoader �?规则文件加载�?// 加载 AGENTS.md、全局规则、Claude Code 兼容�?// ============================================================

import { readFile, stat, access } from 'fs/promises'
import { join, resolve, dirname } from 'path'
import { homedir } from 'os'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

/**
 * 规则文件名优先级
 */
const RULES_FILES = ['AGENTS.md', 'CLAUDE.md']

/**
 * 全局规则目录
 */
const GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'mimocode')
const LEGACY_GLOBAL_CONFIG_DIR = join(homedir(), '.config', 'cc')

/**
 * Claude Code 兼容目录
 */
const CLAUDE_DIR = join(homedir(), '.claude')

/**
 * 规则加载
   * - 从项目目录加载规
   * - 从全局目录加载规则
 * - 支持 Claude Code 兼容�? */
export class RulesLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || GLOBAL_CONFIG_DIR
    this.legacyGlobalDir = options.legacyGlobalDir || LEGACY_GLOBAL_CONFIG_DIR
    this.claudeDir = options.claudeDir || CLAUDE_DIR
    this.disableClaudeCode = options.disableClaudeCode || process.env.MIMOCODE_DISABLE_CLAUDE_CODE === '1'
    this.disableClaudePrompt = options.disableClaudePrompt || process.env.MIMOCODE_DISABLE_CLAUDE_CODE_PROMPT === '1'
  }

  /**
   * 加载所有规
   * @returns {Promise<{ projectRules: string, globalRules: string, allRules: string }>}
   */
  async loadAll() {
    const projectRules = await this.loadProjectRules()
    const globalRules = await this.loadGlobalRules()
    const claudeRules = this.disableClaudeCode || this.disableClaudePrompt ? '' : await this.loadClaudeRules()

    // 合并规则（项�?> 全局 > Claude Code�
    const allRules = [projectRules, globalRules, claudeRules]
      .filter(Boolean)
      .join('\n\n---\n\n')

    return { projectRules, globalRules, allRules }
  }

  /**
   * 加载项目级规
   * 从当前目录向上查�?AGENTS.md �?CLAUDE.md
   * @returns {Promise<string>}
   */
  async loadProjectRules() {
    let dir = this.cwd
    const root = resolve('/')

    while (dir !== root) {
      for (const file of RULES_FILES) {
        const filepath = join(dir, file)
        try {
          await access(filepath)
          const content = await readFile(filepath, 'utf-8')
          if (content.trim()) {
            return content
          }
        } catch {
          // 文件不存在，继续
        }
      }

      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }

    return ''
  }

  /**
   * 加载全局规则
   * @returns {Promise<string>}
   */
  async loadGlobalRules() {
    // 优先加载 MiMo Code 全局规则
    for (const dir of [this.globalDir, this.legacyGlobalDir]) {
      const rulesPath = join(dir, 'AGENTS.md')
      try {
        await access(rulesPath)
        return await readFile(rulesPath, 'utf-8')
      } catch {
        // 文件不存
      }
    }

    // 回退�?Claude Code 全局规则
    if (!this.disableClaudeCode && !this.disableClaudePrompt) {
      const claudePath = join(this.claudeDir, 'CLAUDE.md')
      try {
        await access(claudePath)
        return await readFile(claudePath, 'utf-8')
      } catch {
        // 文件不存
        }
    }

    return ''
  }

  /**
   * 加载 Claude Code 规则
   * @returns {Promise<string>}
   */
  async loadClaudeRules() {
    if (this.disableClaudeCode || this.disableClaudePrompt) return ''

    const claudePath = join(this.claudeDir, 'CLAUDE.md')
    try {
      await access(claudePath)
      return await readFile(claudePath, 'utf-8')
    } catch {
      return ''
    }
  }

  /**
   * 查找规则文件
   * @param {string} dir - 目录路径
   * @returns {Promise<string|null>} 规则文件路径
   */
  async findRulesFile(dir) {
    for (const file of RULES_FILES) {
      const filepath = join(dir, file)
      try {
        await access(filepath)
        return filepath
      } catch {
        // 文件不存
        }
    }
    return null
  }

  /**
   * 加载指定路径的规则文
   * @param {string} filepath - 文件路径
   * @returns {Promise<string>}
   */
  async loadFile(filepath) {
    try {
      await access(filepath)
      return await readFile(filepath, 'utf-8')
    } catch {
      return ''
    }
  }

  /**
   * 创建默认 AGENTS.md
   * @param {string} dir - 目录路径
   * @returns {Promise<string>} 创建的文件路�?   */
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

// 辅助函数
