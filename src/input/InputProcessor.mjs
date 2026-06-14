import { readFile, stat } from 'fs/promises'
import { isAbsolute, relative, resolve } from 'path'

const DEFAULT_MAX_FILE_BYTES = 64 * 1024
const LINE_REF_PATTERN = /#L(\d+)(?:-(?:L)?(\d+))?$/i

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

      const refToken = parseFileReferenceToken(token)
      if (!refToken.ok) {
        refs.push({ token, ok: false, error: refToken.error })
        continue
      }

      const path = this._resolveSafePath(refToken.pathToken)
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

        const fullContent = await readFile(path, 'utf-8')
        const selected = selectLineRange(fullContent, refToken.range)
        if (!selected.ok) {
          refs.push({ token, path, ok: false, error: selected.error })
          continue
        }

        const content = selected.content
        const truncated = Buffer.byteLength(content, 'utf-8') > this.maxFileBytes
        refs.push({
          token,
          path,
          relativePath: relative(this.cwd, path),
          range: selected.range,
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
      const range = formatLineRange(ref.range)
      blocks.push({
        type: 'text',
        text: `\n\n[Referenced file: ${ref.relativePath}${range}]\n\`\`\`\n${ref.content}${suffix}\n\`\`\``,
      })
    }

    return blocks
  }
}

export function parseFileReferenceToken(token) {
  const raw = String(token || '')
  if (!raw) return { ok: false, error: 'empty file reference' }
  const match = raw.match(LINE_REF_PATTERN)
  if (!match) return { ok: true, pathToken: raw, range: null }

  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : start
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    return { ok: false, error: 'invalid line range' }
  }

  const pathToken = raw.slice(0, match.index)
  if (!pathToken) return { ok: false, error: 'missing file path' }
  return { ok: true, pathToken, range: { start, end } }
}

function selectLineRange(content, range) {
  if (!range) return { ok: true, content, range: null }
  const lines = String(content || '').split(/\r?\n/)
  if (range.start > lines.length) return { ok: false, error: `line ${range.start} is outside file` }
  const end = Math.min(range.end, lines.length)
  return {
    ok: true,
    range: { start: range.start, end },
    content: lines.slice(range.start - 1, end).join('\n'),
  }
}

function formatLineRange(range) {
  if (!range) return ''
  return range.start === range.end ? `#L${range.start}` : `#L${range.start}-L${range.end}`
}

