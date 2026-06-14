// ============================================================
// diff.mjs — 轻量行级 diff（LCS），无第三方依赖。
// 用于 TUI 渲染 FileEdit/FileWrite/NotebookEdit 的代码变更（对标 Claude Code 的编辑 diff）。
// ============================================================

/**
 * 计算两段文本的行级 diff（基于 LCS，O(n*m) DP）。
 *
 * @param {string} oldText
 * @param {string} newText
 * @returns {{changes: Array<{type:'add'|'remove'|'context', oldLine?:number, newLine?:number, text:string}>, added:number, removed:number, unchanged:number}}
 */
export function computeLineDiff(oldText, newText) {
  const oldLines = splitLines(String(oldText || ''))
  const newLines = splitLines(String(newText || ''))

  const n = oldLines.length
  const m = newLines.length

  // LCS DP 表
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldLines[i] === newLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  // 回溯生成 changes
  const changes = []
  let i = 0
  let j = 0
  let added = 0
  let removed = 0
  let unchanged = 0
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      changes.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: oldLines[i] })
      unchanged++
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      changes.push({ type: 'remove', oldLine: i + 1, text: oldLines[i] })
      removed++
      i++
    } else {
      changes.push({ type: 'add', newLine: j + 1, text: newLines[j] })
      added++
      j++
    }
  }
  while (i < n) {
    changes.push({ type: 'remove', oldLine: i + 1, text: oldLines[i] })
    removed++
    i++
  }
  while (j < m) {
    changes.push({ type: 'add', newLine: j + 1, text: newLines[j] })
    added++
    j++
  }

  return { changes, added, removed, unchanged }
}

/**
 * 用 `\n`/`\r\n` 切行，保留每行内容（不含换行符）。
 */
function splitLines(text) {
  if (!text) return []
  // 统一换行后切分；末尾空行（源自结尾换行）保留语义。
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  // split 会因结尾 \n 产生一个空串元素；若原文以换行结尾，该空串代表"最后一行是空行"，保留。
  return normalized.split('\n')
}

/**
 * 把 diff 的 changes 折叠成"块状"形式，用于渲染紧凑 diff（context 上下文 + 变更块）。
 *
 * @param {Array} changes - computeLineDiff 返回的 changes
 * @param {number} [contextLines=3] - 每个变更块前后保留的 context 行数
 * @returns {Array<{type:'hunk-header'|'add'|'remove'|'context', text:string, oldLine?:number, newLine?:number}>}
 */
export function toHunks(changes, contextLines = 3) {
  if (!changes || !changes.length) return []

  // 找出所有变更行的下标
  const changeIdx = []
  for (let k = 0; k < changes.length; k++) {
    if (changes[k].type !== 'context') changeIdx.push(k)
  }
  if (!changeIdx.length) return []

  // 计算需要保留的 context 范围
  const keep = new Set()
  for (const idx of changeIdx) {
    for (let k = Math.max(0, idx - contextLines); k <= Math.min(changes.length - 1, idx + contextLines); k++) {
      keep.add(k)
    }
  }

  // 排序并折叠成连续块，块间插入 hunk-header
  const sorted = [...keep].sort((a, b) => a - b)
  const result = []
  let prev = -2
  for (const k of sorted) {
    if (k > prev + 1) {
      // 新块：插入 hunk header（oldStart,oldLen newStart,newLen 近似）
      const first = changes[k]
      result.push({
        type: 'hunk-header',
        text: hunkHeaderText(changes, k, sorted),
      })
    }
    result.push(changes[k])
    prev = k
  }
  return result
}

function hunkHeaderText(changes, startIdx, sortedIdx) {
  const startPos = sortedIdx.indexOf(startIdx)
  // 找该块起始的 old/new 行号
  let oldStart = null
  let newStart = null
  let oldCount = 0
  let newCount = 0
  for (let p = startPos; p < sortedIdx.length; p++) {
    const k = sortedIdx[p]
    if (p > startPos && k > sortedIdx[p - 1] + 1) break // 块结束
    const c = changes[k]
    if (c.type === 'context' || c.type === 'remove') {
      if (oldStart === null) oldStart = c.oldLine
      oldCount++
    }
    if (c.type === 'context' || c.type === 'add') {
      if (newStart === null) newStart = c.newLine
      newCount++
    }
  }
  const os = oldStart || 1
  const ns = newStart || 1
  return `@@ -${os},${oldCount} +${ns},${newCount} @@`
}

/**
 * 判断两段文本是否完全相同（用于 FileWrite 新建文件的场景：oldText 可能为空）。
 */
export function isUnchanged(oldText, newText) {
  return String(oldText || '') === String(newText || '')
}
