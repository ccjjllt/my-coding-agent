// ============================================================
// TUI mascot state and terminal image rendering
// ============================================================

import { existsSync, readFileSync } from 'fs'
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

export const MASCOT_SCENES = {
  idle: 'Ready for the next prompt',
  thinking: 'Reading context and planning',
  tool: 'Running tools or sub-agents',
  success: 'Turn completed',
  error: 'Needs attention',
}

export class MascotManager {
  constructor(options = {}) {
    this.paths = { ...DEFAULT_MASCOTS, ...(options.paths || {}) }
    this.scene = options.scene || 'idle'
    this.lastRenderedScene = null
    this.lastRenderedAt = 0
    this.minImageIntervalMs = options.minImageIntervalMs || 1500
    this.imageEnabled = options.imageEnabled !== false
  }

  setScene(scene) {
    if (this.paths[scene]) this.scene = scene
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
    }
  }

  shouldRenderImage() {
    if (!this.imageEnabled) return false
    const now = Date.now()
    if (this.lastRenderedScene === this.scene && now - this.lastRenderedAt < this.minImageIntervalMs) return false
    return supportsInlineImages()
  }

  markRendered() {
    this.lastRenderedScene = this.scene
    this.lastRenderedAt = Date.now()
  }

  renderInlineImage({ widthCells = 18 } = {}) {
    const info = this.current()
    if (!info.exists || !this.shouldRenderImage()) return ''
    const data = readFileSync(info.path).toString('base64')
    this.markRendered()
    return `\x1b]1337;File=inline=1;width=${widthCells};preserveAspectRatio=1:${data}\x07`
  }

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
}

export function supportsInlineImages(env = process.env) {
  const termProgram = String(env.TERM_PROGRAM || '').toLowerCase()
  const term = String(env.TERM || '').toLowerCase()
  if (termProgram.includes('iterm')) return true
  if (termProgram.includes('wezterm')) return true
  if (term.includes('wezterm')) return true
  return env.CHOVY_TUI_IMAGES === '1'
}
