// ============================================================
// RulesManager �?规则管理�?// 管理规则生命周期、优先级、合�?// ============================================================

import { EventEmitter } from 'events'
import { RulesLoader } from './RulesLoader.mjs'
import { CustomInstructions } from './CustomInstructions.mjs'

/**
 * 规则管理
   * - 加载和合并所有规
   * - 管理规则优先
   * - 支持动态更�? */
export class RulesManager extends EventEmitter {
  constructor(options = {}) {
    super()
    this.loader = new RulesLoader(options)
    this.customInstructions = new CustomInstructions(options)
    this.cwd = options.cwd || process.cwd()
    /** @type {string} 当前加载的规则内�?*/
    this.currentRules = ''
    /** @type {string[]} 已加载的规则文件路径 */
    this.loadedPaths = []
  }

  /**
   * 加载所有规
   * @param {object} [config] - 配置对象（包�?instructions 字段
   * @returns {Promise<string>} 合并后的规则内容
   */
  async load(config) {
    // 1. 加载项目和全局规则
    const { allRules: baseRules, projectRules, globalRules } = await this.loader.loadAll()

    // 2. 加载自定义指�
    const { content: customContent, paths: customPaths } = await this.customInstructions.loadFromConfig(config)

    // 3. 合并所有规�
    const parts = [baseRules, ...customContent].filter(Boolean)
    this.currentRules = parts.join('\n\n---\n\n')

    // 4. 记录已加载的路径
    this.loadedPaths = []
    if (projectRules) this.loadedPaths.push('AGENTS.md (project)')
    if (globalRules) this.loadedPaths.push('AGENTS.md (global)')
    this.loadedPaths.push(...customPaths)

    this.emit('loaded', {
      rules: this.currentRules,
      paths: this.loadedPaths,
    })

    return this.currentRules
  }

  /**
   * 获取当前规则内容
   * @returns {string}
   */
  getRules() {
    return this.currentRules
  }

  /**
   * 获取已加载的路径
   * @returns {string[]}
   */
  getLoadedPaths() {
    return this.loadedPaths
  }

  /**
   * 获取规则摘要
   * @returns {object}
   */
  getSummary() {
    return {
      hasRules: this.currentRules.length > 0,
      length: this.currentRules.length,
      paths: this.loadedPaths,
      lineCount: this.currentRules.split('\n').length,
    }
  }

  /**
   * 验证规则文件
   * @param {string} content - 规则内容
   * @returns {{ valid: boolean, warnings: string[] }}
   */
  validate(content) {
    const warnings = []

    if (!content || !content.trim()) {
      warnings.push('Rules file is empty')
    }

    if (content.length > 100000) {
      warnings.push('Rules file is very large (>100KB)')
    }

    // 检查常见的格式问题
    if (content.includes('{{') || content.includes('}}')) {
      warnings.push('Rules file contains template syntax ({{ }})')
    }

    return {
      valid: warnings.length === 0,
      warnings,
    }
  }

  /**
   * 创建 AGENTS.md 文件
   * @param {string} [dir] - 目录路径
   * @returns {Promise<string>} 创建的文件路�?   */
  async createRulesFile(dir) {
    const targetDir = dir || this.cwd
    return this.loader.createDefault(targetDir)
  }
}
