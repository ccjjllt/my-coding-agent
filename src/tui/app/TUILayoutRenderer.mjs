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
    const statusHeight = 1
    const spinnerLines = app.spinner.visible ? 1 : 0
    const fixedBottom = inputLines + suggestionLines + statusHeight + spinnerLines
    const compactHeader = width >= 100 && height >= 28 ? 8 : 4
    const roomyHeader = width >= 100 && height >= 34
      ? Math.min(14, Math.max(8, height - fixedBottom - 12))
      : compactHeader
    const headerLines = Math.min(roomyHeader, Math.max(2, height - fixedBottom - 3))
    const bodyHeight = Math.max(1, height - headerLines - fixedBottom)

    const parts = []
    parts.push(...this.renderHeader(width, headerLines))
    parts.push(...this.renderBody(width, bodyHeight))
    if (app.spinner.visible) parts.push(app.spinner.render())
    parts.push(...this.renderSuggestions(width))
    parts.push(...this.renderInput(width, inputLines))
    app.statusBar.setBounds(0, height - 1, width, statusHeight)
    parts.push(app.statusBar.render())
    return parts.join('\n')
  }

  renderHeader(width, targetLines) {
    const app = this.app
    const mascotImage = app.mascot.renderInlineImage({ widthCells: 16 })
    const mascot = app.mascot.renderTextBadge()
    if (width < 100) {
      return [
        `${Style.TEXT_HIGHLIGHT_BOLD}Chovy Code${Style.RESET} ${Style.TEXT_DIM}v${app.version}${Style.RESET}`,
        `${mascotImage}${Style.TEXT_DIM}${mascot}${Style.RESET}`,
        this.rule(width),
        ...Array(Math.max(0, targetLines - 3)).fill(''),
      ]
    }

    const logo = app.logo.render().split('\n').filter(Boolean).slice(0, 6)
    const status = this.renderSidePanel(36)
    const rows = []
    for (let i = 0; i < Math.max(logo.length, status.length, targetLines - 1); i++) {
      const left = padVisible(logo[i] || '', width - 40)
      const right = status[i] || ''
      rows.push(`${left}${right}`)
    }
    rows.splice(1, 0, `${mascotImage}${Style.TEXT_DIM}${mascot}${Style.RESET}`)
    while (rows.length < targetLines - 1) rows.push('')
    return rows.slice(0, targetLines - 1).concat(this.rule(width))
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

  rule(width) {
    return `${Style.TEXT_DIM}${'-'.repeat(width)}${Style.RESET}`
  }
}
