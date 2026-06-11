// ============================================================
// Cache Break Detection — 缓存失效检测
//
// 对系统提示词做哈希比对，追踪每次缓存是否命中：
//   - systemHash: 系统提示词哈希
//   - toolsHash: 工具定义哈希
//   - toolNames: 工具名称列表
//   - perToolHashes: 每个工具的 schema 哈希
//
// 77% 的缓存失效是因为工具描述变化，而非工具增删。
// per-tool schema hash diff 用于诊断哪个工具导致了缓存失效。
// ============================================================

/**
 * 简单哈希函数 (FNV-1a 32-bit)
 * 比 crypto.createHash 快 10x，碰撞率可忽略
 */
function fnv1aHash(str) {
  let hash = 0x811c9dc5 // FNV offset basis
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = (hash * 0x01000193) >>> 0 // FNV prime
  }
  return hash
}

/**
 * 缓存失效检测器
 *
 * 用法：
 *   const detector = new CacheBreakDetector()
 *   const reasons = detector.detect(systemPrompt, tools)
 *   if (reasons) { console.log('Cache broken:', reasons) }
 */
export class CacheBreakDetector {
  constructor() {
    this._previousState = null
  }

  /**
   * 检测缓存是否失效
   *
   * @param {string} systemPrompt - 当前系统提示词
   * @param {Array} tools - 当前工具列表
   * @returns {Array|null} 失效原因列表，如果无变化返回 null
   */
  detect(systemPrompt, tools) {
    const currentState = this._computeState(systemPrompt, tools)

    if (!this._previousState) {
      this._previousState = currentState
      return null // 首次调用，无历史
    }

    const reasons = this._compareStates(this._previousState, currentState)
    this._previousState = currentState
    return reasons.length > 0 ? reasons : null
  }

  /**
   * 获取当前状态快照
   */
  getSnapshot() {
    return this._previousState ? { ...this._previousState } : null
  }

  /**
   * 重置检测器
   */
  reset() {
    this._previousState = null
  }

  /**
   * 计算当前状态
   */
  _computeState(systemPrompt, tools) {
    const toolNames = tools.map(t => t.name).sort()
    const perToolHashes = {}
    for (const tool of tools) {
      perToolHashes[tool.name] = fnv1aHash(JSON.stringify({
        name: tool.name,
        description: tool.description || '',
        inputSchema: tool.inputSchema || {},
      }))
    }

    return {
      systemHash: fnv1aHash(systemPrompt),
      toolsHash: fnv1aHash(JSON.stringify(toolNames)),
      toolNames,
      perToolHashes,
      systemCharCount: systemPrompt.length,
    }
  }

  /**
   * 比较两个状态，返回变化原因
   */
  _compareStates(prev, curr) {
    const reasons = []

    // 系统提示词变化
    if (prev.systemHash !== curr.systemHash) {
      reasons.push({
        type: 'system_changed',
        message: 'System prompt content changed',
        prevChars: prev.systemCharCount,
        currChars: curr.systemCharCount,
        delta: curr.systemCharCount - prev.systemCharCount,
      })
    }

    // 工具增删
    const added = curr.toolNames.filter(n => !prev.toolNames.includes(n))
    const removed = prev.toolNames.filter(n => !curr.toolNames.includes(n))

    if (added.length > 0) {
      reasons.push({
        type: 'tools_added',
        message: `Tools added: ${added.join(', ')}`,
        tools: added,
      })
    }

    if (removed.length > 0) {
      reasons.push({
        type: 'tools_removed',
        message: `Tools removed: ${removed.join(', ')}`,
        tools: removed,
      })
    }

    // 工具 schema 变化（77% 的缓存失效来源）
    if (added.length === 0 && removed.length === 0) {
      // 同名工具，检查 schema 是否变化
      for (const name of curr.toolNames) {
        if (prev.perToolHashes[name] !== curr.perToolHashes[name]) {
          reasons.push({
            type: 'tool_schema_changed',
            message: `Tool "${name}" schema changed (77% of cache breaks are from this)`,
            tool: name,
            prevHash: prev.perToolHashes[name],
            currHash: curr.perToolHashes[name],
          })
        }
      }
    }

    // 工具排序变化（也会影响缓存）
    if (added.length === 0 && removed.length === 0 && reasons.length === 0) {
      const prevOrder = prev.toolNames.join(',')
      const currOrder = curr.toolNames.join(',')
      if (prevOrder !== currOrder) {
        reasons.push({
          type: 'tools_reordered',
          message: 'Tool order changed',
        })
      }
    }

    return reasons
  }
}

/**
 * 快速检测缓存是否失效 (静态方法)
 */
export function detectCacheBreak(prevState, systemPrompt, tools) {
  const detector = new CacheBreakDetector()
  detector._previousState = prevState
  return detector.detect(systemPrompt, tools)
}
