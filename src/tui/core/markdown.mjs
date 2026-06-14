// ============================================================
// markdown.mjs — 最小 Markdown 渲染（对标 Claude Code 的 Markdown+代码高亮）。
// 无第三方依赖，覆盖最常见结构：标题 / 列表 / 粗体 / 行内代码 / 围栏代码块。
// 返回已着色的字符串行（含 ANSI 转义），调用方按行输出。
//
// 受 CHOVY_TUI_MARKDOWN=0 关闭（调用方应回退纯文本）。
// ============================================================

import { Style } from './styled.mjs'

/**
 * 渲染 Markdown 文本为带色的终端行数组。
 * @param {string} text
 * @returns {string[]} 已着色的行（每行含 ANSI，已去掉 Markdown 语法标记）
 */
export function renderMarkdown(text) {
  const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const outLines = []
  const lines = src.split('\n')
  let i = 0
  let inCodeFence = false
  let codeLang = ''
  let codeLines = []

  const flushCode = () => {
    if (!codeLines.length) { inCodeFence = false; codeLang = ''; return }
    outLines.push(`${Style.TEXT_DIM_BOLD}\u250c ${codeLang || 'code'}${Style.RESET}`)
    for (const cl of codeLines) outLines.push(`${Style.TEXT_HIGHLIGHT}\u2502 ${Style.TEXT_SUCCESS}${cl}${Style.RESET}`)
    outLines.push(`${Style.TEXT_DIM_BOLD}\u2514${Style.RESET}`)
    codeLines = []
    inCodeFence = false
    codeLang = ''
  }

  for (const raw of lines) {
    const line = raw

    // 围栏代码块（``` 或 ~~~）
    const fence = /^(\s*)(```+|~~~+)(.*)$/.exec(line)
    if (fence) {
      if (!inCodeFence) {
        inCodeFence = true
        codeLang = (fence[3] || '').trim()
        codeLines = []
      } else {
        flushCode()
      }
      continue
    }
    if (inCodeFence) {
      codeLines.push(line)
      continue
    }

    // 标题 # / ## / ###
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      const txt = renderInline(heading[2])
      outLines.push(`${Style.TEXT_HIGHLIGHT_BOLD}${txt}${Style.RESET}`)
      continue
    }

    // 无序列表 - * +
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (ul) {
      outLines.push(`${Style.TEXT_HIGHLIGHT}  \u2022${Style.RESET} ${renderInline(ul[1])}`)
      continue
    }

    // 有序列表 1. 2.
    const ol = /^\s*(\d+)\.\s+(.*)$/.exec(line)
    if (ol) {
      outLines.push(`${Style.TEXT_HIGHLIGHT}  ${ol[1]}.${Style.RESET} ${renderInline(ol[2])}`)
      continue
    }

    // 引用 >
    const quote = /^>\s?(.*)$/.exec(line)
    if (quote) {
      outLines.push(`${Style.TEXT_DIM}  | ${renderInline(quote[1])}${Style.RESET}`)
      continue
    }

    // 水平线 --- / ***
    if (/^(\s*([-*_])\s*){3,}$/.test(line) && line.trim().length >= 3) {
      outLines.push(`${Style.TEXT_DIM}${'-'.repeat(40)}${Style.RESET}`)
      continue
    }

    // 普通行（空行保留）
    if (line.trim() === '') {
      outLines.push('')
    } else {
      outLines.push(renderInline(line))
    }
    i++
  }
  // 文件末尾若仍在代码块内，flush
  if (inCodeFence) flushCode()
  return outLines
}

/**
 * 行内渲染：`code`、**bold**、*italic*。
 */
export function renderInline(text) {
  let s = String(text || '')
  // 行内代码 `...`
  s = s.replace(/`([^`]+)`/g, (m, c) => `${Style.TEXT_SUCCESS}${c}${Style.RESET}`)
  // 粗体 **...**
  s = s.replace(/\*\*([^*]+)\*\*/g, (m, c) => `${Style.TEXT_HIGHLIGHT_BOLD}${c}${Style.RESET}`)
  // 斜体 *...*（在粗体之后处理，避免吞掉 **）
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (m, pre, c) => `${pre}${'\x1b[3m'}${c}${Style.RESET}`)
  return s
}

/**
 * 是否启用 markdown 渲染（env CHOVY_TUI_MARKDOWN=0 关闭）。
 */
export function markdownEnabled() {
  return process.env.CHOVY_TUI_MARKDOWN !== '0'
}
