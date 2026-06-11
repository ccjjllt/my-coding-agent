// ============================================================
// 竞速机制 — 多条"赛道"并行，第一个返回结果的赢
// ============================================================

/**
 * 竞速执行器
 *
 * 多个决策源并行执行，第一个返回有效结果的胜出：
 * - 用户对话框
 * - PermissionRequest 钩子
 * - Bash 分类器
 *
 * @param {Array<Function>} racers - 竞速函数数组，每个返回 Promise<{behavior, message}>
 * @param {object} [options]
 * @param {number} [options.timeoutMs] - 总超时
 * @returns {Promise<{behavior: string, message?: string, source: number}>}
 */
export async function racePermissionDecision(racers, options = {}) {
  const timeout = options.timeoutMs || 30_000

  return new Promise((resolve) => {
    let resolved = false
    const results = []

    // 总超时
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true
        resolve({
          behavior: 'deny',
          message: '权限决策超时',
          source: -1,
        })
      }
    }, timeout)

    // 启动所有竞速者
    racers.forEach((racer, index) => {
      racer()
        .then(result => {
          if (resolved) return

          // 只有非 passthrough 的结果才胜出
          if (result.behavior !== 'passthrough') {
            resolved = true
            clearTimeout(timer)
            resolve({ ...result, source: index })
          }
        })
        .catch(err => {
          results[index] = { behavior: 'error', message: err.message }

          // 所有竞速者都失败
          if (results.filter(Boolean).length === racers.length && !resolved) {
            resolved = true
            clearTimeout(timer)
            resolve({
              behavior: 'deny',
              message: '所有权限决策源都失败',
              source: -1,
            })
          }
        })
    })
  })
}

/**
 * 带超时的单个决策执行
 *
 * @param {Function} fn - 执行函数
 * @param {number} timeoutMs - 超时
 * @returns {Promise<{behavior: string, message?: string}>}
 */
export async function withTimeout(fn, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ behavior: 'passthrough', message: '超时' })
    }, timeoutMs)

    fn()
      .then(result => {
        clearTimeout(timer)
        resolve(result)
      })
      .catch(err => {
        clearTimeout(timer)
        resolve({ behavior: 'passthrough', message: err.message })
      })
  })
}
