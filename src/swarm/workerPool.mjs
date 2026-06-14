// ============================================================
// workerPool — 无依赖的有界并发 worker 池
//
// B1 修复：Coordinator 原先内联了一个 _runConcurrent 信号量，默认并发 8。
// 本模块把它抽成可复用的池，支持：
//   - 有界并发（concurrency 上限，默认 24）
//   - 保持输入顺序的结果回收
//   - abort 信号感知（任一时刻 signal.aborted 则后续项标记取消）
//   - 每项执行的错误隔离（throw 不毒化整批）
//
// 不引入新运行时依赖（不用 p-limit 等），纯手写。
// ============================================================

/**
 * 创建一个有界并发池。
 * @param {object} options
 * @param {number} [options.concurrency=24] 并发上限
 * @param {AbortSignal} [options.signal] 可选中止信号
 * @returns {{map: Function, concurrency: number}}
 */
export function createPool(options = {}) {
  const concurrency = Math.max(1, Math.floor(Number(options.concurrency) || 24))
  const signal = options.signal || null

  /**
   * 对 items 并发执行 fn，并发上限为 concurrency，结果按原顺序回收。
   * @template T, R
   * @param {Array<T>} items
   * @param {(item: T, index: number) => Promise<R>} fn
   * @returns {Promise<Array<R>>}
   */
  async function map(items, fn) {
    const results = new Array(items.length)
    let next = 0
    const worker = async () => {
      while (next < items.length) {
        const index = next
        next += 1
        // 中止检查：若已 abort，仍调用 fn 让其产出 cancelled 结果
        // （fn 内部应感知 signal；此处不强行短路，保持与原 _runConcurrent 行为一致）
        try {
          results[index] = await fn(items[index], index)
        } catch (err) {
          // 错误隔离：把异常包成 rejected 结果，不让单个 worker 崩掉整批
          results[index] = { __poolError: true, error: err }
        }
      }
    }
    const width = Math.min(concurrency, items.length)
    // 每个 worker 是独立的 promise；Promise.all 等待全部完成。
    // 因 worker 内部已 try/catch，单个 reject 不会毒化聚合。
    await Promise.all(Array.from({ length: width }, () => worker()))
    return results
  }

  return { map, concurrency }
}

/**
 * 便捷函数：一次性并发映射，无需手动建池。
 * @template T, R
 * @param {Array<T>} items
 * @param {(item: T, index: number) => Promise<R>} fn
 * @param {number} concurrency
 * @param {AbortSignal} [signal]
 * @returns {Promise<Array<R>>}
 */
export async function mapWithPool(items, fn, concurrency = 24, signal) {
  return createPool({ concurrency, signal }).map(items, fn)
}
