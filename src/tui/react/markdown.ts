// ============================================================
// markdown.ts — 最小 Markdown 渲染（对标 ClaudeCode）。
// 从旧 core/markdown.mjs 移植，改为返回已着色字符串行（用 theme/chalk）。
// 覆盖：标题 / 列表 / 粗体 / 行内代码 / 围栏代码块 / 引用 / 水平线。
// ============================================================

import { getTheme } from './theme'

/** 渲染 markdown 文本为已着色字符串行数组（每行含 ANSI）。 */
export function renderMarkdownLines(text: string): string[] {
  const t = getTheme()
  const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const out: string[] = []
  const lines = src.split('\n')
  let inCodeFence = false
  let codeLang = ''
  let codeLines: string[] = []

  const flushCode = () => {
    if (!codeLines.length) { inCodeFence = false; codeLang = ''; return }
    out.push(`${t.dim.bold('┌ ' + (codeLang || 'code'))}`)
    for (const cl of codeLines) out.push(`${t.border('│ ')}${t.success(cl)}`)
    out.push(`${t.dim.bold('└')}`)
    codeLines = []
    inCodeFence = false
    codeLang = ''
  }

  for (const raw of lines) {
    const line = raw
    const fence = /^(\s*)(```+|~~~+)(.*)$/.exec(line)
    if (fence) {
      if (!inCodeFence) { inCodeFence = true; codeLang = (fence[3] || '').trim(); codeLines = [] }
      else { flushCode() }
      continue
    }
    if (inCodeFence) { codeLines.push(line); continue }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) { out.push(`${t.brandBold(renderInline(heading[2]))}`); continue }

    const ul = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (ul) { out.push(`${t.brand('  •')} ${renderInline(ul[1])}`); continue }

    const ol = /^\s*(\d+)\.\s+(.*)$/.exec(line)
    if (ol) { out.push(`${t.brand('  ' + ol[1] + '.')} ${renderInline(ol[2])}`); continue }

    const quote = /^>\s?(.*)$/.exec(line)
    if (quote) { out.push(`${t.dim('  │ ' + renderInline(quote[1]))}`); continue }

    if (/^(\s*([-*_])\s*){3,}$/.test(line) && line.trim().length >= 3) {
      out.push(`${t.dim('-'.repeat(40))}`); continue
    }

    if (line.trim() === '') { out.push('') } else { out.push(renderInline(line)) }
  }
  if (inCodeFence) flushCode()
  return out
}

/** 行内渲染：`code`、**bold**、*italic*。 */
export function renderInline(text: string): string {
  const t = getTheme()
  let s = String(text || '')
  s = s.replace(/`([^`]+)`/g, (_m, c: string) => t.success(c))
  s = s.replace(/\*\*([^*]+)\*\*/g, (_m, c: string) => t.brandBold(c))
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (_m, pre: string, c: string) => `${pre}\x1b[3m${c}\x1b[0m`)
  return s
}
