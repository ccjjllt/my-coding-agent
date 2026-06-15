// ============================================================
// TUI mascot state and terminal image rendering
//
// 分层渲染（P0-1 修复）：
//   - 支持内联图的终端（iTerm2 / WezTerm / CHOVY_TUI_IMAGES=1）→ 显示真实 GIF
//   - 其余终端 → 渲染多行 ASCII art 吉祥物 + 状态色边框（替代单行文本表情）
// 每次只显示一个形象，场景联动引擎事件（idle/thinking/tool/success/error）。
// 同场景防抖（minImageIntervalMs）避免高频流式时重复发图。
// ============================================================

import { existsSync, readFileSync, statSync } from 'fs'
import { basename, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

export const MASCOT_ASSET_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'mascots')

function mascotPath(file) {
  return resolve(MASCOT_ASSET_DIR, file)
}

export const DEFAULT_MASCOTS = {
  idle: mascotPath('chovy-idle.gif'),
  thinking: mascotPath('chovy-thinking.gif'),
  tool: mascotPath('chovy-tool.gif'),
  success: mascotPath('chovy-success.gif'),
  error: mascotPath('chovy-error.gif'),
}

// 场景 → 人类可读标签（供 ASCII art 与 badge 复用）
export const MASCOT_SCENES = {
  idle: 'Ready for the next prompt',
  thinking: 'Reading context and planning',
  tool: 'Running tools or sub-agents',
  success: 'Turn completed',
  error: 'Needs attention',
}

// 场景 → 状态色 ANSI 前缀（与 core/styled.mjs 色板对齐）
const SCENE_COLOR = {
  idle: '\x1b[96m',       // cyan（高亮）
  thinking: '\x1b[94m',   // blue（信息）
  tool: '\x1b[93m',       // yellow（进行中）
  success: '\x1b[92m',    // green（成功）
  error: '\x1b[91m',      // red（错误）
}
const RESET = '\x1b[0m'
const DIM = '\x1b[90m'

// 每个场景的多行 ASCII art 吉祥物（普通终端回退用）。
// 对齐到同一宽度，配状态色边框，比单行 (=^.^=) 更有存在感。
const ASCII_ART = {
  idle: [
    '   /\\_/\\   ',
    '  ( o.o )  ',
    '   > ^ <   ',
  ],
  thinking: [
    '   /\\_/\\   ',
    '  ( -.- )~ ',
    '   > ~ <   ',
  ],
  tool: [
    '   /\\_/\\   ',
    '  ( >.< )  ',
    '   >* *<   ',
  ],
  success: [
    '   /\\_/\\   ',
    '  ( ^.^ )/ ',
    '   > v <   ',
  ],
  error: [
    '   /\\_/\\   ',
    '  ( x.x )  ',
    '   > ! <   ',
  ],
}

const DEFAULT_IDLE_TIMEOUT_MS = 60_000

export class MascotManager {
  constructor(options = {}) {
    this.paths = { ...DEFAULT_MASCOTS, ...(options.paths || {}) }
    this.scene = options.scene || 'idle'
    this.lastRenderedScene = null
    this.lastRenderedAt = 0
    // 同场景重复发图的最小间隔（毫秒）。高频流式 text_delta 每帧 setScene('thinking')，
    // 没有防抖会反复向终端灌 base64 GIF，导致闪烁 + 性能问题。
    this.minImageIntervalMs = options.minImageIntervalMs || 1500
    this.imageEnabled = options.imageEnabled !== false
    this.asciiEnabled = options.asciiEnabled !== false
    // 长时间停留在 thinking/tool 后自动回 idle（避免吉祥物卡在"思考中"假死状态）。
    this.idleTimeoutMs = Number.isFinite(options.idleTimeoutMs) ? options.idleTimeoutMs : DEFAULT_IDLE_TIMEOUT_MS
    this._idleTimer = null
    this._onSceneChange = options.onSceneChange || null
  }

  /**
   * 切换场景。仅当目标场景存在于 paths 时才切换（防止任意字符串注入）。
   * 触发空闲回退计时器：thinking/tool 状态超过 idleTimeoutMs 后自动回 idle。
   * @returns {object} 当前场景信息（current()）
   */
  setScene(scene) {
    if (!this.paths[scene]) return this.current()
    const changed = this.scene !== scene
    this.scene = scene
    this._armIdleTimer()
    if (changed && this._onSceneChange) this._onSceneChange(scene)
    return this.current()
  }

  current() {
    const path = this.paths[this.scene] || this.paths.idle
    return {
      scene: this.scene,
      path,
      file: basename(path),
      label: MASCOT_SCENES[this.scene] || this.scene,
      exists: existsSync(path),
      bytes: this._fileBytes(path),
    }
  }

  _fileBytes(path) {
    try { return statSync(path).size } catch { return 0 }
  }

  /**
   * 终端是否支持内联图（iTerm2 / WezTerm 协议或显式开启）。
   */
  supportsImage() {
    if (!this.imageEnabled) return false
    return supportsInlineImages()
  }

  /**
   * 是否应再次发送内联图（防抖：同场景在 minImageIntervalMs 内不重复发）。
   */
  shouldRenderImage() {
    if (!this.supportsImage()) return false
    const now = Date.now()
    if (this.lastRenderedScene === this.scene && now - this.lastRenderedAt < this.minImageIntervalMs) return false
    return true
  }

  markRendered() {
    this.lastRenderedScene = this.scene
    this.lastRenderedAt = Date.now()
  }

  /**
   * 渲染内联 GIF（iTerm2 ESC ]1337;File=inline 协议）。
   * 仅在支持内联图 + 资源存在 + 通过防抖时返回图像序列；否则返回空串。
   */
  renderInlineImage({ widthCells = 18 } = {}) {
    const info = this.current()
    if (!info.exists || !this.shouldRenderImage()) return ''
    const data = readFileSync(info.path).toString('base64')
    this.markRendered()
    return `\x1b]1337;File=inline=1;width=${widthCells};preserveAspectRatio=1:${data}\x07`
  }

  /**
   * 渲染单行文本 badge（向后兼容，旧 header 调用路径）。
   */
  renderTextBadge() {
    const info = this.current()
    const face = {
      idle: '(=^.^=)',
      thinking: '(=o.o=)',
      tool: '(=^#^=)',
      success: '\\(^.^)/',
      error: '(=T.T=)',
    }[info.scene] || '(=^.^=)'
    return `${face} ${info.label}`
  }

  /**
   * 渲染多行 ASCII art 吉祥物块（普通终端的视觉主体）。
   * 返回带状态色边框的多行字符串数组（已着色，调用方按行输出）。
   * @param {object} opts
   * @param {number} opts.labelWidth 标签行对齐宽度（默认 36）
   * @returns {string[]} 着色后的行数组；ascii 禁用或无 art 时返回 []
   */
  renderAsciiArt({ labelWidth = 36 } = {}) {
    if (!this.asciiEnabled) return []
    const info = this.current()
    const art = ASCII_ART[info.scene] || ASCII_ART.idle
    const color = SCENE_COLOR[info.scene] || SCENE_COLOR.idle
    const label = info.label
    const pad = Math.max(0, labelWidth - label.length - 12)
    const tag = `${color}[${label}]${RESET}${DIM}${'·'.repeat(pad)}${RESET}`
    // 顶边框（状态色）+ art（状态色）+ 底边框（dim）
    const top = `${color}╭${RESET}${DIM}──────────────${RESET}${color}╮${RESET}`
    const bot = `${color}╰${RESET}${DIM}──────────────${RESET}${color}╯${RESET} ${tag}`
    const framed = art.map(line => `${color}│${RESET} ${color}${line}${RESET} ${color}│${RESET}`)
    return [top, ...framed, bot]
  }

  /**
   * 分层渲染总入口：内联图终端返回 GIF 序列（单行）；否则返回 ASCII art 行数组。
   * @returns {string[]} 待输出的行数组（GIF 场景为单元素数组）
   */
  renderBlock({ widthCells = 18, labelWidth = 36 } = {}) {
    if (this.supportsImage()) {
      const img = this.renderInlineImage({ widthCells })
      if (img) return [img]
      // 防抖窗口内或资源缺失 → 回退 ASCII，避免画面空白
    }
    return this.renderAsciiArt({ labelWidth })
  }

  /**
   * 装配空闲回退计时器。thinking/tool 场景超过 idleTimeoutMs 后自动回 idle，
   * 防止吉祥物卡在"思考中"而实际引擎已无响应（避免误导用户）。
   */
  _armIdleTimer() {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer)
      this._idleTimer = null
    }
    if (this.idleTimeoutMs <= 0) return
    if (this.scene === 'thinking' || this.scene === 'tool') {
      this._idleTimer = setTimeout(() => {
        this._idleTimer = null
        // 仅当仍处于活动场景时才回退（避免覆盖期间已切换到 success/error）
        if (this.scene === 'thinking' || this.scene === 'tool') {
          this.scene = 'idle'
          if (this._onSceneChange) this._onSceneChange('idle')
        }
      }, this.idleTimeoutMs)
    }
  }

  /**
   * 销毁：清理计时器，防止进程退出时残留句柄。
   */
  destroy() {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer)
      this._idleTimer = null
    }
  }
}

/**
 * 终端是否支持内联图。检测 iTerm2 / WezTerm，或 CHOVY_TUI_IMAGES=1 显式开启。
 * 可注入 env 便于测试。
 */
export function supportsInlineImages(env = process.env) {
  const termProgram = String(env.TERM_PROGRAM || '').toLowerCase()
  const term = String(env.TERM || '').toLowerCase()
  if (termProgram.includes('iterm')) return true
  if (termProgram.includes('wezterm')) return true
  if (term.includes('wezterm')) return true
  return env.CHOVY_TUI_IMAGES === '1'
}
