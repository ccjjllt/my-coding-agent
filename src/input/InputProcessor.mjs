import { readFile, stat } from 'fs/promises'
import { isAbsolute, relative, resolve } from 'path'

const DEFAULT_MAX_FILE_BYTES = 64 * 1024

/**
 * 将终端输入归一化为可执行意图。
 * 这里保持轻量：斜杠命令仍由 REPL 命令表处理，普通提示词可展开 @file 引用。
 */
export class InputProcessor {
  constructor(options = {}) {
    this.cwd = resolve(options.cwd || process.cwd())
    this.maxFileBytes = options.maxFileBytes || DEFAULT_MAX_FILE_BYTES
  }

  async parse(input) {
    const raw = String(input || '')
    const trimmed = raw.trim()
    if (!trimmed) return { type: 'empty' }

    if (trimmed.startsWith('/')) {
      return { type: 'command', raw: trimmed }
    }

    if (trimmed.startsWith('!')) {
      return { type: 'shell', command: trimmed.slice(1).trim(), raw: trimmed }
    }

    const references = await this._resolveFileReferences(raw)
    if (!references.length) {
      return { type: 'prompt', raw, content: raw, references: [] }
    }

    return {
      type: 'prompt',
      raw,
      content: this._buildContentBlocks(raw, references),
      references,
    }
  }

  async _resolveFileReferences(text) {
    const refs = []
    const seen = new Set()
    const pattern = /(^|\s)@([^\s]+)/g
    let match

    while ((match = pattern.exec(text)) !== null) {
      const token = match[2].replace(/[),.;:!?]+$/, '')
      if (!token || seen.has(token)) continue
      seen.add(token)

      const path = this._resolveSafePath(token)
      if (!path) {
        refs.push({ token, ok: false, error: 'outside workspace' })
        continue
      }

      try {
        const info = await stat(path)
        if (!info.isFile()) {
          refs.push({ token, path, ok: false, error: 'not a file' })
          continue
        }

        const content = await readFile(path, 'utf-8')
        const truncated = Buffer.byteLength(content, 'utf-8') > this.maxFileBytes
        refs.push({
          token,
          path,
          relativePath: relative(this.cwd, path),
          ok: true,
          truncated,
          content: truncated ? content.slice(0, this.maxFileBytes) : content,
        })
      } catch (err) {
        refs.push({ token, path, ok: false, error: err.message })
      }
    }

    return refs
  }

  _resolveSafePath(token) {
    const full = isAbsolute(token) ? resolve(token) : resolve(this.cwd, token)
    const rel = relative(this.cwd, full)
    if (rel.startsWith('..') || isAbsolute(rel)) return null
    return full
  }

  _buildContentBlocks(raw, references) {
    const blocks = [{ type: 'text', text: raw }]

    for (const ref of references) {
      if (!ref.ok) {
        blocks.push({
          type: 'text',
          text: `\n\n[File reference unavailable: @${ref.token} - ${ref.error}]`,
        })
        continue
      }

      const suffix = ref.truncated ? '\n[truncated]' : ''
      blocks.push({
        type: 'text',
        text: `\n\n[Referenced file: ${ref.relativePath}]\n\`\`\`\n${ref.content}${suffix}\n\`\`\``,
      })
    }

    return blocks
  }
}

