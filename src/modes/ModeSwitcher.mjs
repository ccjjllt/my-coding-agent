// ============================================================
// ModeSwitcher �?运行时模式切�?// 管理当前模式、切换历史、模式回�?// ============================================================

import { EventEmitter } from 'events'
import { getModeRegistry } from './ModeRegistry.mjs'

/**
 * 模式切换�? * - 追踪当前模式
 * - 管理切换历史
 * - 触发模式变更事件
 * - 支持 Tab 键循环切�? */
export class ModeSwitcher extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} [options.initialMode] - 初始模式
   * @param {number} [options.maxHistory] - 最大历史记录数
   */
  constructor(options = {}) {
    super()
    this.registry = getModeRegistry()
    this.currentMode = options.initialMode || 'build'
    this.maxHistory = options.maxHistory || 50
    /** @type {Array<{ mode: string, timestamp: number, reason?: string }>} */
    this.history = []
    this._validateMode(this.currentMode)
  }

  /**
   * 获取当前模式
   */
  getCurrent() {
    return this.registry.get(this.currentMode)
  }

  /**
   * 获取当前模式名称
   */
  getCurrentName() {
    return this.currentMode
  }

  /**
   * 切换到指定模�?   * @param {string} modeName - 目标模式
   * @param {string} [reason] - 切换原因
   * @returns {boolean} 是否切换成功
   */
  switchTo(modeName, reason) {
    if (!this._validateMode(modeName)) return false
    if (modeName === this.currentMode) return true  // 已在目标模式

    const prevMode = this.currentMode
    this.currentMode = modeName

    // 记录历史
    this._recordHistory(modeName, reason)

    // 触发事件
    this.emit('modeChange', {
      from: prevMode,
      to: modeName,
      mode: this.registry.get(modeName),
      reason,
    })

    return true
  }

  /**
   * 切换到下一个初级模式（Tab 循环�?   * @param {string} [reason] - 切换原因
   * @returns {string|null} 切换后的模式名称
   */
  switchNext(reason) {
    const next = this.registry.getNextPrimary(this.currentMode)
    if (next) {
      this.switchTo(next.name, reason || 'tab_cycle')
      return next.name
    }
    return null
  }

  /**
   * 切换�?Build 模式
   */
  toBuild(reason) {
    return this.switchTo('build', reason)
  }

  /**
   * 切换�?Plan 模式
   */
  toPlan(reason) {
    return this.switchTo('plan', reason)
  }

  /**
   * 切换�?Compose 模式
   */
  toCompose(reason) {
    return this.switchTo('compose', reason)
  }

  /**
   * 检查当前模式是否为指定模式
   */
  is(modeName) {
    return this.currentMode === modeName
  }

  /**
   * 检查当前模式是否为 Build
   */
  isBuild() {
    return this.is('build')
  }

  /**
   * 检查当前模式是否为 Plan
   */
  isPlan() {
    return this.is('plan')
  }

  /**
   * 检查当前模式是否为 Compose
   */
  isCompose() {
    return this.is('compose')
  }

  /**
   * 检查当前模式是否允许指定工�?   */
  canUseTool(toolName) {
    const permission = this.registry.checkToolPermission(this.currentMode, toolName)
    return permission === 'allow' || permission === 'ask'
  }

  /**
   * 检查当前模式是否为只读
   */
  isReadOnly() {
    return this.isPlan()
  }

  /**
   * 获取切换历史
   */
  getHistory() {
    return [...this.history]
  }

  /**
   * 清空历史
   */
  clearHistory() {
    this.history = []
  }

  /**
   * 获取状态摘�?   */
  getStatus() {
    const mode = this.getCurrent()
    return {
      currentMode: this.currentMode,
      description: mode?.description,
      color: mode?.color,
      icon: mode?.icon,
      isPrimary: mode?.isPrimary,
      isSubagent: mode?.isSubagent,
      historyCount: this.history.length,
    }
  }

  /**
   * 验证模式名称
   */
  _validateMode(modeName) {
    const mode = this.registry.get(modeName)
    if (!mode) {
      this.emit('error', new Error(`Unknown mode: ${modeName}`))
      return false
    }
    return true
  }

  /**
   * 记录切换历史
   */
  _recordHistory(modeName, reason) {
    this.history.push({
      mode: modeName,
      timestamp: Date.now(),
      reason,
    })
    // 限制历史长度
    if (this.history.length > this.maxHistory) {
      this.history = this.history.slice(-this.maxHistory)
    }
  }
}

// 单例
let _instance = null

/**
 * 获取模式切换器单�? */
export function getModeSwitcher(options) {
  if (!_instance) {
    _instance = new ModeSwitcher(options)
  }
  return _instance
}

/**
 * 重置模式切换器（用于测试�? */
export function resetModeSwitcher() {
  _instance = null
}
