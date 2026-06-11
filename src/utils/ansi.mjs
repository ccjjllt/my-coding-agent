// ============================================================
// ANSI 终端工具 — 纯标准库实现，无额外依赖
// ============================================================

/** 光标控制 */
export const cursor = {
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
  save: '\x1b7',
  restore: '\x1b8',
  up: (n = 1) => `\x1b[${n}A`,
  down: (n = 1) => `\x1b[${n}B`,
  right: (n = 1) => `\x1b[${n}C`,
  left: (n = 1) => `\x1b[${n}D`,
  clearLine: '\x1b[2K',
  clearToEnd: '\x1b[0K',
  moveTo: (row, col) => `\x1b[${row};${col}H`,
}

/** 颜色 */
export const color = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m',
  bgCyan: '\x1b[46m',
  bgWhite: '\x1b[47m',
}

/** 彩色文字快捷函数 */
export const c = {
  red: (s) => `${color.red}${s}${color.reset}`,
  green: (s) => `${color.green}${s}${color.reset}`,
  yellow: (s) => `${color.yellow}${s}${color.reset}`,
  blue: (s) => `${color.blue}${s}${color.reset}`,
  cyan: (s) => `${color.cyan}${s}${color.reset}`,
  gray: (s) => `${color.gray}${s}${color.reset}`,
  bold: (s) => `${color.bold}${s}${color.reset}`,
  dim: (s) => `${color.dim}${s}${color.reset}`,
  magenta: (s) => `${color.magenta}${s}${color.reset}`,
  bgRed: (s) => `${color.bgRed}${color.white}${s}${color.reset}`,
  bgGreen: (s) => `${color.bgGreen}${color.white}${s}${color.reset}`,
  bgCyan: (s) => `${color.bgCyan}${color.white}${s}${color.reset}`,
}

/** Box-drawing 字符 */
export const box = {
  // 树形结构
  branch: '├── ',
  lastBranch: '└── ',
  pipe: '│   ',
  space: '    ',
  // 边框
  tl: '╭', tr: '╮', bl: '╰', br: '╯',
  h: '─', v: '│',
  // 状态指示
  dot: '●', circle: '○', check: '✓', cross: '✗',
  arrow: '▸', bullet: '•',
  // 旋转加载
  spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
}

/**
 * 获取终端宽度
 */
export function getTerminalWidth() {
  return process.stdout.columns || 80
}

/**
 * 截断文本以适应宽度
 */
export function truncate(text, maxWidth) {
  const lines = text.split('\n')
  return lines.map(line => {
    if (line.length <= maxWidth) return line
    return line.slice(0, maxWidth - 3) + '...'
  }).join('\n')
}

/**
 * 将文本包裹到指定宽度
 */
export function wrap(text, maxWidth) {
  const words = text.split(' ')
  const lines = []
  let current = ''
  for (const word of words) {
    if (current.length + word.length + 1 > maxWidth && current) {
      lines.push(current)
      current = word
    } else {
      current = current ? `${current} ${word}` : word
    }
  }
  if (current) lines.push(current)
  return lines.join('\n')
}
