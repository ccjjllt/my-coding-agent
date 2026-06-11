// ============================================================
// 交互式选择器 — 上下键选择，Enter 确认，Esc 取消
// ============================================================

import { cursor, color, c, box } from './ansi.mjs'

/**
 * 交互式列表选择器
 * @param {string[]} items - 可选项（已格式化的显示文本）
 * @param {Object} options
 * @param {string} [options.title] - 标题
 * @param {number} [options.initialIndex=0] - 初始选中索引
 * @param {number} [options.maxVisible=10] - 最大可见行数
 * @param {boolean} [options.multiSelect=false] - 是否多选
 * @returns {Promise<number[]|null>} 选中的索引数组，Esc 返回 null
 */
export function selectList(items, options = {}) {
  const {
    title = '',
    initialIndex = 0,
    maxVisible = 10,
    multiSelect = false,
  } = options

  return new Promise((resolve) => {
    if (items.length === 0) {
      resolve(null)
      return
    }

    let selectedIndex = initialIndex
    let scrollOffset = 0
    const selected = new Set()

    // 进入 raw mode
    const stdin = process.stdin
    const wasRaw = stdin.isRaw
    if (stdin.isTTY) stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')

    function render() {
      // 计算可见窗口
      if (selectedIndex < scrollOffset) scrollOffset = selectedIndex
      if (selectedIndex >= scrollOffset + maxVisible) scrollOffset = selectedIndex - maxVisible + 1

      const visibleItems = items.slice(scrollOffset, scrollOffset + maxVisible)
      const lines = []

      // 清除之前的输出（标题 + 选项 + 提示 = items + 3 行左右）
      const clearCount = Math.min(items.length, maxVisible) + 4
      lines.push(cursor.up(clearCount))
      lines.push(cursor.clearLine)

      if (title) {
        lines.push(`${cursor.clearLine}${c.yellow(c.bold(title))}`)
        lines.push(cursor.clearLine)
      }

      visibleItems.forEach((item, i) => {
        const actualIndex = scrollOffset + i
        const isSelected = actualIndex === selectedIndex
        const isMarked = multiSelect && selected.has(actualIndex)

        let marker, text
        if (multiSelect) {
          const check = isMarked ? `${c.green('●')}` : `${c.gray('○')}`
          marker = isSelected ? `${color.cyan}${box.arrow}${color.reset}` : '  '
          text = isSelected ? `${color.cyan}${item}${color.reset}` : item
          lines.push(`${cursor.clearLine}${marker}${check} ${text}`)
        } else {
          marker = isSelected ? `${color.cyan}${box.arrow}${color.reset}` : '  '
          text = isSelected ? `${color.cyan}${c.bold(item)}${color.reset}` : c.gray(item)
          lines.push(`${cursor.clearLine}${marker} ${text}`)
        }
      })

      // 滚动指示
      if (scrollOffset > 0) {
        lines.push(`${cursor.clearLine}${c.gray(`  ↑ 还有 ${scrollOffset} 项`)}`)
      } else {
        lines.push(cursor.clearLine)
      }

      if (scrollOffset + maxVisible < items.length) {
        lines.push(`${cursor.clearLine}${c.gray(`  ↓ 还有 ${items.length - scrollOffset - maxVisible} 项`)}`)
      } else {
        lines.push(cursor.clearLine)
      }

      // 提示
      const hint = multiSelect
        ? `${cursor.clearLine}${c.gray('  ↑↓ 移动  Space 选中  Enter 确认  Esc 取消')}`
        : `${cursor.clearLine}${c.gray('  ↑↓ 移动  Enter 确认  Esc 取消')}`
      lines.push(hint)

      process.stdout.write(lines.join('\n'))
    }

    // 首次渲染
    const initialLines = Math.min(items.length, maxVisible) + 4
    process.stdout.write('\n'.repeat(initialLines))
    render()

    function onKey(data) {
      const key = data.toString()

      // 解析特殊键
      if (key === '\x1b[A') {
        // 上箭头
        selectedIndex = Math.max(0, selectedIndex - 1)
        render()
      } else if (key === '\x1b[B') {
        // 下箭头
        selectedIndex = Math.min(items.length - 1, selectedIndex + 1)
        render()
      } else if (key === ' ' && multiSelect) {
        // 空格（多选模式）
        if (selected.has(selectedIndex)) {
          selected.delete(selectedIndex)
        } else {
          selected.add(selectedIndex)
        }
        render()
      } else if (key === '\r' || key === '\n') {
        // Enter
        cleanup()
        if (multiSelect) {
          const result = selected.size > 0 ? [...selected].sort((a, b) => a - b) : [selectedIndex]
          resolve(result)
        } else {
          resolve([selectedIndex])
        }
      } else if (key === '\x1b') {
        // Esc
        cleanup()
        resolve(null)
      } else if (key === '\x03') {
        // Ctrl+C
        cleanup()
        resolve(null)
      } else if (key === 'g') {
        // g - 跳到顶部
        selectedIndex = 0
        render()
      } else if (key === 'G') {
        // G - 跳到底部
        selectedIndex = items.length - 1
        render()
      }
    }

    function cleanup() {
      stdin.removeListener('data', onKey)
      if (stdin.isTTY) stdin.setRawMode(wasRaw || false)
      stdin.pause()
    }

    stdin.on('data', onKey)
  })
}

/**
 * 确认对话框
 * @param {string} message - 确认消息
 * @returns {Promise<boolean>}
 */
export function confirm(message) {
  return new Promise((resolve) => {
    const stdin = process.stdin
    const wasRaw = stdin.isRaw
    if (stdin.isTTY) stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')

    process.stdout.write(`\n${c.yellow('⚠')} ${message} ${c.gray('[y/N] ')}`)

    function onKey(data) {
      const key = data.toString().toLowerCase()
      cleanup()
      if (key === 'y') {
        process.stdout.write(c.green('是') + '\n')
        resolve(true)
      } else {
        process.stdout.write(c.red('否') + '\n')
        resolve(false)
      }
    }

    function cleanup() {
      stdin.removeListener('data', onKey)
      if (stdin.isTTY) stdin.setRawMode(wasRaw || false)
      stdin.pause()
    }

    stdin.on('data', onKey)
  })
}
