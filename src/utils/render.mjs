import { box, c, color, getTerminalWidth } from './ansi.mjs'
import { PRODUCT_NAME, PRODUCT_VERSION } from '../version.mjs'

export function renderToolUse(name, input, status = 'running') {
  const inputPreview = formatToolInput(name, input)
  const statusIcon = {
    running: `${color.yellow}${box.dot}${color.reset}`,
    success: `${color.green}${box.check}${color.reset}`,
    error: `${color.red}${box.cross}${color.reset}`,
  }[status] || `${color.yellow}${box.dot}${color.reset}`

  const nameStr = c.bold(name)
  const inputStr = inputPreview ? c.gray(`(${inputPreview})`) : ''

  return `${statusIcon} ${nameStr}${inputStr ? ' ' + inputStr : ''}`
}

export function renderToolResult(output, isError = false, maxLines = 8) {
  const lines = String(output ?? '').split('\n')
  const truncated = lines.length > maxLines
  const displayLines = truncated ? lines.slice(0, maxLines) : lines

  const resultLines = displayLines.map((line, i) => {
    const isLast = i === displayLines.length - 1 && !truncated
    const prefix = isLast ? box.lastBranch : box.branch
    const colored = isError ? c.red(line) : c.gray(line)
    return `${box.pipe}${prefix}${colored}`
  })

  if (truncated) {
    const remaining = lines.length - maxLines
    resultLines.push(`${box.pipe}${box.lastBranch}${c.gray(`... (${remaining} more lines)`)}`)
  }

  return resultLines.join('\n')
}

export function renderStreamingText(text, isComplete = false) {
  return text
}

function formatToolInput(name, input) {
  if (!input || typeof input !== 'object') return ''
  switch (name) {
    case 'Bash': return input.command?.slice(0, 60) || ''
    case 'FileRead':
    case 'FileWrite':
    case 'FileEdit': return input.file_path || ''
    case 'Glob': return input.pattern || ''
    case 'Grep': return input.pattern || ''
    case 'WebFetch': return input.url || ''
    case 'WebSearch': return input.query || ''
    case 'Agent': return input.prompt?.slice(0, 40) || ''
    case 'NotebookEdit': return input.notebook_path || ''
    case 'LSP': return `${input.action || input.operation || ''} ${input.file || ''}`.trim()
    case 'AskUserQuestion': return input.question?.slice(0, 40) || input.questions?.[0]?.question?.slice(0, 40) || ''
    case 'TodoWrite': return `${input.items?.length || input.todos?.length || 0} items`
    default: return JSON.stringify(input).slice(0, 60)
  }
}

export function renderHeader(provider, model) {
  return [
    '',
    `${c.cyan(c.bold(PRODUCT_NAME))} ${c.gray(`v${PRODUCT_VERSION}`)}`,
    `${c.gray('Provider:')} ${provider}`,
    `${c.gray('Model:')}    ${model}`,
    '',
  ].join('\n')
}

export function renderPrompt() {
  return `${c.cyan('you')}${c.gray('> ')}`
}

export function renderAgentPrompt() {
  return `${c.green('agent')}${c.gray('> ')}`
}

export function renderSpinner(frame) {
  return `${color.yellow}${frame}${color.reset}`
}

export function renderDivider(char = '-', width) {
  const w = width || getTerminalWidth()
  return c.gray(char.repeat(w))
}

export function renderSelectList(items, selectedIndex, title) {
  const lines = []
  if (title) {
    lines.push(c.yellow(c.bold(title)))
    lines.push('')
  }

  items.forEach((item, i) => {
    const isSelected = i === selectedIndex
    const marker = isSelected ? `${color.cyan}${box.arrow}${color.reset}` : '  '
    const text = isSelected ? `${color.cyan}${item}${color.reset}` : c.gray(item)
    lines.push(`${marker} ${text}`)
  })

  lines.push('')
  lines.push(c.gray('  Up/Down select  Enter confirm  Esc cancel'))

  return lines.join('\n')
}

export function renderPermissionDialog(toolName, input, reason) {
  const lines = []
  lines.push('')
  lines.push(`${c.yellow('!')} ${c.bold('Permission request')}: ${c.bold(toolName)}`)
  if (reason) lines.push(`  ${c.gray('Reason:')} ${reason}`)
  const preview = JSON.stringify(input).slice(0, 120)
  lines.push(`  ${c.gray('Input:')} ${c.gray(preview)}`)
  lines.push(`  ${c.cyan('[y]')} allow  ${c.red('[n]')} deny`)
  return lines.join('\n')
}

export function renderHelp() {
  return [
    '',
    c.yellow(c.bold('Available commands')),
    '',
    `  ${c.cyan('/help')}          Show help`,
    `  ${c.cyan('/clear')}         Clear the current conversation`,
    `  ${c.cyan('/history')}       Show conversation history`,
    `  ${c.cyan('/delete')}        Delete a conversation turn interactively`,
    `  ${c.cyan('/compact')}       Compact the current context`,
    `  ${c.cyan('/provider')}      Show the current provider`,
    `  ${c.cyan('/providers')}     List available providers`,
    `  ${c.cyan('/save')}          Save conversation to disk`,
    `  ${c.cyan('/quit')}          Quit`,
    '',
    c.gray('  Shortcuts: Ctrl+C interrupt  Ctrl+L clear screen  Up/Down history'),
    '',
  ].join('\n')
}
