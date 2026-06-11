// ============================================================
// ConfigMerger �?配置深度合并
// 支持多层配置合并，数组去重，优先级规�?// ============================================================

/**
 * 配置合并�? * - 深度合并配置对象
 * - 数组字段合并去重
 * - 优先级规�? */
export class ConfigMerger {
  constructor() {
    // 需要合并（而非覆盖）的数组字段
    this.arrayMergeFields = new Set(['instructions', 'plugin', 'disabled_providers'])
  }

  /**
   * 深度合并多个配置
   * @param {...object} configs - 配置对象（优先级从低到高�?   * @returns {object} 合并后的配置
   */
  mergeAll(...configs) {
    return configs.reduce((result, config) => this.merge(result, config), {})
  }

  /**
   * 合并两个配置
   * @param {object} target - 目标配置（低优先级）
   * @param {object} source - 源配置（高优先级�?   * @returns {object} 合并后的配置
   */
  merge(target, source) {
    if (!source || typeof source !== 'object') return target
    if (!target || typeof target !== 'object') return this.deepClone(source)

    const result = this.deepClone(target)

    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) continue

      if (Array.isArray(value)) {
        result[key] = this.mergeArray(key, result[key], value)
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        result[key] = this.merge(result[key] || {}, value)
      } else {
        result[key] = value
      }
    }

    return result
  }

  /**
   * 合并数组字段
   * @param {string} key - 字段�?   * @param {Array} target - 目标数组
   * @param {Array} source - 源数�?   * @returns {Array} 合并后的数组
   */
  mergeArray(key, target, source) {
    const targetArr = target || []

    // 特定字段：合并去�?    if (this.arrayMergeFields.has(key)) {
      return [...new Set([...targetArr, ...source])]
    }

    // 其他数组：直接覆�?    return source
  }

  /**
   * 深拷贝对�?   * @param {*} obj - 要拷贝的对象
   * @returns {*} 深拷贝后的对�?   */
  deepClone(obj) {
    if (obj === null || typeof obj !== 'object') return obj
    if (Array.isArray(obj)) return obj.map(item => this.deepClone(item))

    const result = {}
    for (const [key, value] of Object.entries(obj)) {
      result[key] = this.deepClone(value)
    }
    return result
  }

  /**
   * 比较两个配置的差�?   * @param {object} base - 基础配置
   * @param {object} modified - 修改后的配置
   * @returns {object} 差异对象
   */
  diff(base, modified) {
    const changes = {}

    const allKeys = new Set([...Object.keys(base || {}), ...Object.keys(modified || {})])

    for (const key of allKeys) {
      const baseVal = base?.[key]
      const modVal = modified?.[key]

      if (JSON.stringify(baseVal) !== JSON.stringify(modVal)) {
        changes[key] = {
          from: baseVal,
          to: modVal,
        }
      }
    }

    return changes
  }

  /**
   * 应用补丁到配�?   * @param {object} config - 原始配置
   * @param {object} patch - 补丁对象
   * @returns {object} 应用补丁后的配置
   */
  applyPatch(config, patch) {
    return this.merge(config, patch)
  }

  /**
   * 过滤配置（移�?undefined 值）
   * @param {object} config - 配置对象
   * @returns {object} 过滤后的配置
   */
  filterUndefined(config) {
    if (!config || typeof config !== 'object') return config

    const result = {}
    for (const [key, value] of Object.entries(config)) {
      if (value === undefined) continue

      if (Array.isArray(value)) {
        result[key] = value
      } else if (value && typeof value === 'object') {
        result[key] = this.filterUndefined(value)
      } else {
        result[key] = value
      }
    }

    return result
  }
}
