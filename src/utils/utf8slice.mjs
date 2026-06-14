// ============================================================
// utf8slice — UTF-8 安全的字符串截断
//
// C5 修复：此前的 slice(0, maxChars) / slice(0, maxBytes) 会劈开多字节
// 字符（CJK、emoji），产生乱码或无效 UTF-8。本模块按码点/字符边界截断。
// ============================================================

/**
 * 按字符（码点）数安全截断。返回最多 maxChars 个完整字符。
 * 不会劈开代理对（emoji）或组合字符序列的首字符。
 * @param {string} str
 * @param {number} maxChars 最大字符数
 * @returns {string}
 */
export function sliceUtf8(str, maxChars) {
  const s = String(str ?? '')
  if (maxChars <= 0) return ''
  if (s.length <= maxChars) return s
  // Array.from 按码点拆分（正确处理代理对）；再取前 maxChars 个再 join。
  // 注意：组合字符（如 é = e + ◌́ ）仍可能被拆，但至少不会产生无效 UTF-8。
  const chars = Array.from(s)
  return chars.slice(0, maxChars).join('')
}

/**
 * 按 UTF-8 字节数安全截断。回退到最后一个完整字符边界，不劈开多字节字符。
 * @param {string} str
 * @param {number} maxBytes 最大 UTF-8 字节数
 * @returns {string}
 */
export function sliceUtf8Bytes(str, maxBytes) {
  const s = String(str ?? '')
  if (maxBytes <= 0) return ''
  // 快速路径：纯 ASCII
  if (s.length * 2 <= maxBytes && /^[\x00-\x7f]*$/.test(s)) return s

  let bytes = 0
  let cutAt = s.length
  for (let i = 0; i < s.length; i++) {
    const code = s.codePointAt(i)
    // UTF-8 字节数：1(0-7F) / 2(80-7FF) / 3(800-FFFF) / 4(10000+)
    const size = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
    if (bytes + size > maxBytes) {
      cutAt = i
      break
    }
    bytes += size
    // 代理对占 2 个 char 单位，跳过下一个
    if (code > 0xffff) i++
  }
  return s.slice(0, cutAt)
}

/**
 * 截断并附加省略标记（若发生截断）。
 * @param {string} str
 * @param {number} maxChars
 * @param {string} [ellipsis='...']
 * @returns {string}
 */
export function truncateUtf8(str, maxChars, ellipsis = '...') {
  const s = String(str ?? '')
  const cut = sliceUtf8(s, maxChars)
  if (cut.length < s.length || (Array.from(s).length > maxChars)) {
    return cut + ellipsis
  }
  return cut
}
