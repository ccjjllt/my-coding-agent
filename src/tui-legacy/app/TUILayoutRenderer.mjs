// ============================================================
// TUI page layout renderer
// ============================================================

import { Message } from '../core/styled.mjs'
import { Style, padVisible, truncateVisible, visibleLength, wrapText } from '../core/styled.mjs'

const MAX_RENDER_LINES = 400

export class TUILayoutRenderer {
  constructor(app) {
    this.app = app
  }

  render({ width, height }) {
    const app = this.app
    const inputLines = Math.min(app.input.maxHeight + 2, Math.max(3, app.input.lines.length + 2))
    const suggestionLines = app.suggestions.visible ? Math.min(8, app.suggestions.items.length + 2) : 0
    const dialogText = app.dialog?.detailVisible && app.dialog?.detail ? app.dialog.detail : app.dialog?.message
    const dialogCap = app.dialog?.detailVisible ? Math.min(20, Math.max(12, Math.floor(height * 0.55))) : 12
    const dialogLines = app.dialog?.visible ? Math.min(dialogCap, Math.max(5, String(dialogText || '').split('\n').length + app.dialog.options.length + 4)) : 0
    const statusHeight = 1
    const spinnerLines = app.spinner.visible ? 1 : 0
    // header 固定 3 行（品牌 / 状态 / 分隔线），吉祥物行按需附加在 header 与 body 之间。
    const mascotRows = this.renderMascot(width)
    const mascotLines = mascotRows.length
    const fixedBottom = inputLines + suggestionLines + dialogLines + statusHeight + spinnerLines
    const headerLines = 3 + mascotLines
    const bodyHeight = Math.max(1, height - headerLines - fixedBottom)

    const parts = []
    parts.push(...this.renderHeader(width, 3))
    parts.push(...mascotRows)
    parts.push(...this.renderBody(width, bodyHeight))
    if (app.dialog?.visible) parts.push(...this.renderDialog(width, dialogLines))
    if (app.spinner.visible) parts.push(app.spinner.render())
    parts.push(...this.renderSuggestions(width))
    parts.push(...this.renderInput(width, inputLines))
    app.statusBar.setBounds(0, height - 1, width, statusHeight)
    parts.push(app.statusBar.render())
    return parts.join('\n')
  }

  renderHeader(width, targetLines) {
    const app = this.app

    // ClaudeCode-style compact header: brand + status + rule
    // 吉祥物不再挤在品牌行（P0-1 修复）：它有独立的 renderMascot 区块，展示 GIF 或 ASCII art。
    const brand = Style.TEXT_HIGHLIGHT_BOLD + 'Chovy Code' + Style.RESET + ' ' + Style.TEXT_DIM + 'v' + app.version + Style.RESET
    const provider = app.provider?.name || app.provider?.id || 'provider'
    const session = app.sessionId ? app.sessionId.slice(0, 8) : 'new'
    const ctx = app.metrics.contextPercent || 0
    const tokens = app.metrics.tokens || 0
    const cost = Number(app.metrics.costUSD || 0)
    // U3：状态栏显示 cost，对标 Claude Code 的实时成本可见。
    // cost<$0.10 时显示 4 位小数避免小额成本抖动到 $0.00/$0.01；否则 2 位小数。
    const costDigits = cost > 0 && cost < 0.1 ? cost.toFixed(4) : cost.toFixed(2)
    const costStr = String.fromCharCode(36) + costDigits
    const statusText = app.model + ' ' + provider + ' ' + app.mode + ' ' + app.permissionMode + ' ctx:' + ctx + '% tok:' + tokens + ' cost:' + costStr + ' s:' + session
    const status = Style.TEXT_DIM + truncateVisible(statusText, width) + Style.RESET

    const rows = [brand, status, this.rule(width)]
    while (rows.length < targetLines) rows.push('')
    return rows.slice(0, targetLines)
  }

  /**
   * 吉祥物渲染区块（P0-1 修复）。
   * 内联图终端（iTerm2/WezTerm）→ 显示真实 GIF；其余 → 多行 ASCII art + 状态色边框。
   * 每次只出现一个形象，场景联动 idle/thinking/tool/success/error。
   * 返回行数组（可能为空，例如吉祥物被禁用）。
   */
  renderMascot(width) {
    const app = this.app
    if (!app.mascot) return []
    // ASCII art 标签行对齐到终端宽度的一部分，留出右侧空间给消息区。
    const labelWidth = Math.min(Math.max(28, Math.floor(width * 0.4)), 52)
    try {
      return app.mascot.renderBlock({ widthCells: 18, labelWidth }).map(line => (
        isInlineImageSequence(line) ? line : truncateVisible(line, width)
      ))
    } catch {
      // 任何渲染异常都回退到文本 badge，绝不让吉祥物崩溃中断整个 TUI 渲染。
      const badge = app.mascot.renderTextBadge?.() || ''
      return badge ? [Style.TEXT_DIM + badge + Style.RESET] : []
    }
  }

  renderSidePanel(width) {
    const app = this.app
    const provider = app.provider?.name || app.provider?.id || 'provider'
    const session = app.sessionId ? app.sessionId.slice(0, 12) : 'new'
    const rows = [
      `${Style.TEXT_HIGHLIGHT_BOLD}Runtime${Style.RESET}`,
      `model       ${truncateVisible(app.model, width - 12)}`,
      `provider    ${truncateVisible(provider, width - 12)}`,
      `mode        ${app.mode}`,
      `permission  ${app.permissionMode}`,
      `session     ${session}`,
      `${Style.TEXT_HIGHLIGHT_BOLD}Activity${Style.RESET}`,
      `ctx         ${app.metrics.contextPercent || 0}%`,
      `tokens      ${app.metrics.tokens || 0}`,
      `tools       ${app.metrics.toolsRunning || 0} run / ${app.metrics.toolsDone || 0} done`,
      `compact     ${app.metrics.compactCount || 0}`,
      `cost        $${Number(app.metrics.costUSD || 0).toFixed(4)}`,
      `last        ${truncateVisible(app.metrics.lastEvent || 'Ready', width - 12)}`,
    ]
    return rows.map(row => truncateVisible(row, width))
  }

  renderBody(width, bodyHeight) {
    const app = this.app
    const rendered = []
    for (const msg of app.messages) {
      msg.setBounds(0, 0, width, bodyHeight)
      rendered.push(...msg.render().split('\n'), '')
    }
    if (app.liveAssistant) {
      const live = new Message({ role: 'assistant', content: app.liveAssistant, model: app.model, kind: 'streaming' })
      live.setBounds(0, 0, width, bodyHeight)
      rendered.push(...live.render().split('\n'), '')
    }
    const lines = rendered.slice(-MAX_RENDER_LINES)
    const start = Math.max(0, lines.length - bodyHeight - app.scrollOffset)
    const visible = lines.slice(start, start + bodyHeight)
    while (visible.length < bodyHeight) visible.unshift('')
    return visible.map(line => truncateVisible(line, width))
  }

  renderInput(width, inputLines) {
    const app = this.app
    const border = this.rule(width)
    const text = app.input.getText()
    const visibleInput = text ? text.split('\n') : [Style.TEXT_DIM + app.input.placeholder + Style.RESET]
    const rows = [border]
    const prefix = `${Style.TEXT_HIGHLIGHT_BOLD}>${Style.RESET} `
    const contentWidth = width - 2
    for (let i = Math.max(0, visibleInput.length - inputLines + 1); i < visibleInput.length; i++) {
      const line = visibleInput[i] || ''
      const wrapped = wrapText(line, contentWidth - visibleLength(prefix)).slice(0, 1)
      rows.push(truncateVisible(prefix + (wrapped[0] || ''), width))
    }
    rows.push(`${Style.TEXT_DIM}Enter send | Ctrl+J newline | / commands | ! shell | @file attach | Ctrl+C exit${Style.RESET}`)
    while (rows.length < inputLines) rows.splice(1, 0, '')
    return rows.slice(0, inputLines)
  }

  renderSuggestions(width) {
    const { suggestions } = this.app
    if (!suggestions.visible || !suggestions.items.length) return []

    const title = suggestions.type === 'file' ? 'Files' : 'Commands'
    const rows = [
      `${Style.TEXT_DIM}${title}${Style.RESET}`,
    ]
    for (let i = 0; i < suggestions.items.length; i++) {
      const selected = i === suggestions.selectedIndex
      const item = suggestions.items[i]
      const marker = selected ? `${Style.TEXT_HIGHLIGHT_BOLD}>${Style.RESET}` : ' '
      const label = suggestions.type === 'file'
        ? item.displayPath || item.relativePath
        : `/${item.name}`
      const detail = suggestions.type === 'command' && item.description
        ? `  ${Style.TEXT_DIM}${item.description}${Style.RESET}`
        : ''
      rows.push(truncateVisible(`${marker} ${label}${detail}`, width))
    }
    rows.push(`${Style.TEXT_DIM}Tab accept | Esc close${Style.RESET}`)
    return rows
  }

  renderDialog(width, dialogLines) {
    const dialogWidth = Math.min(width, 76)
    this.app.dialog.setBounds(0, 0, dialogWidth, dialogLines)
    const rows = this.app.dialog.render().split('\n').map(row => truncateVisible(row, width))
    while (rows.length < dialogLines) rows.push('')
    return rows.slice(0, dialogLines)
  }

  rule(width) {
    return `${Style.TEXT_DIM}${'-'.repeat(width)}${Style.RESET}`
  }
}

function isInlineImageSequence(line) {
  return String(line || '').startsWith('\x1b]1337;File=')
}
