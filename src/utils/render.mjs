// ============================================================
// Claude Code 风格渲染器
// ============================================================

import { c, box, getTerminalWidth, color } from './ansi.mjs'

/**
 * 渲染工具调用（Claude Code 风格）
 *
 * 格式:
 *   ● Bash(npm install)
 *   ├── exited with code 0
 *   └── (output...)
 */
export function renderToolUse(name, input, status = 'running') {
  const width = getTerminalWidth()
  const inputPreview = formatToolInput(name, input)

  const statusIcon = {
    running: `${color.yellow}${box.dot}${color.reset}`,
    success: `${color.green}${box.check}${color.reset}`,
    error: `${color.red}${box.cross}${color.reset}`,
  }[status]

  const nameStr = c.bold(name)
  const inputStr = inputPreview ? c.gray(`(${inputPreview})`) : ''

  return `${statusIcon} ${nameStr}${inputStr ? ' ' + inputStr : ''}`
}

/**
 * 渲染工具结果（树形结构）
 */
export function renderToolResult(output, isError = false, maxLines = 8) {
  const lines = output.split('\n')
  const truncated = lines.length > maxLines
  const displayLines = truncated ? lines.slice(0, maxLines) : lines

  const prefix = truncated ? box.branch : box.lastBranch
  const resultLines = displayLines.map((line, i) => {
    const isLast = i === displayLines.length - 1 && !truncated
    const p = isLast ? box.lastBranch : box.branch
    const colored = isError ? c.red(line) : c.gray(line)
    return `${box.pipe}${p}${colored}`
  })

  if (truncated) {
    const remaining = lines.length - maxLines
    resultLines.push(`${box.pipe}${box.lastBranch}${c.gray(`... (${remaining} more lines)`)} `)
  }

  return resultLines.join('\n')
}

/**
 * 渲染流式文本（带打字效果指示）
 */
export function renderStreamingText(text, isComplete = false) {
  return text
}

/**
 * 格式化工具输入为人类可读的预览
 */
function formatToolInput(name, input) {
  if (!input || typeof input !== 'object') return ''
  switch (name) {
    case 'Bash': return input.command?.slice(0, 60) || ''
    case 'FileRead': case 'FileWrite': case 'FileEdit': return input.file_path || ''
    case 'Glob': return input.pattern || ''
    case 'Grep': return input.pattern || ''
    case 'WebFetch': return input.url || ''
    case 'WebSearch': return input.query || ''
    case 'Agent': return input.prompt?.slice(0, 40) || ''
    case 'NotebookEdit': return input.notebook_path || ''
    case 'LSP': return `${input.action} ${input.file || ''}`
    case 'AskUserQuestion': return input.question?.slice(0, 40) || ''
    case 'TodoWrite': return `${input.items?.length || 0} items`
    default: return JSON.stringify(input).slice(0, 60)
  }
}

/**
 * 渲染 Claude Code 风格的头部
 */
export function renderHeader(provider, model) {
  return [
    '',
    `${c.cyan(c.bold('🤖 My Coding Agent'))} ${c.gray('v1.0.0')}`,
    `${c.gray('提供商:')} ${provider}`,
    `${c.gray('模型:')}   ${model}`,
    '',
  ].join('\n')
}

/**
 * 渲染提示符
 */
export function renderPrompt() {
  return `${c.cyan('you')}${c.gray('> ')}`
}

/**
 * 渲染 Agent 回复的开头
 */
export function renderAgentPrompt() {
  return `${c.green('agent')}${c.gray('> ')}`
}

/**
 * 渲染 spinner 帧
 */
export function renderSpinner(frame) {
  return `${color.yellow}${frame}${color.reset}`
}

/**
 * 渲染分隔线
 */
export function renderDivider(char = '─', width) {
  const w = width || getTerminalWidth()
  return c.gray(char.repeat(w))
}

/**
 * 渲染交互式选择列表
 */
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
  lines.push(c.gray('  ↑↓ 选择  Enter 确认  Esc 取消'))

  return lines.join('\n')
}

/**
 * 渲染权限确认对话框
 */
export function renderPermissionDialog(toolName, input, reason) {
  const lines = []
  lines.push('')
  lines.push(`${c.yellow('⚠')} ${c.bold('权限请求')}: ${c.bold(toolName)}`)
  if (reason) lines.push(`  ${c.gray('原因:')} ${reason}`)
  const preview = JSON.stringify(input).slice(0, 120)
  lines.push(`  ${c.gray('输入:')} ${c.gray(preview)}`)
  lines.push(`  ${c.cyan('[y]')} 允许  ${c.red('[n]')} 拒绝`)
  return lines.join('\n')
}

/**
 * 渲染帮助信息
 */
export function renderHelp() {
  return [
    '',
    c.yellow(c.bold('可用命令')),
    '',
    `  ${c.cyan('/help')}          显示帮助`,
    `  ${c.cyan('/clear')}         清空当前对话`,
    `  ${c.cyan('/history')}       查看对话历史`,
    `  ${c.cyan('/delete')}        交互式选择删除对话轮次`,
    `  ${c.cyan('/compact')}       手动压缩上下文`,
    `  ${c.cyan('/provider')}      查看当前提供商`,
    `  ${c.cyan('/providers')}     列出所有可用提供商`,
    `  ${c.cyan('/save')}          保存对话到磁盘`,
    `  ${c.cyan('/quit')}          退出`,
    '',
    c.gray('  快捷键: Ctrl+C 中断  Ctrl+L 清屏  ↑↓ 历史记录'),
    '',
  ].join('\n')
}
