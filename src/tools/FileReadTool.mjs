// ============================================================
// FileReadTool - 读取文件内容
// ============================================================

import { buildTool } from '../types/index.mjs'
import { createReadStream } from 'fs'
import { open, stat } from 'fs/promises'
import { resolve } from 'path'
import { StringDecoder } from 'string_decoder'

export const FILE_READ_TOOL_NAME = 'FileRead'
export const DEFAULT_FILE_READ_LIMIT = 2000
export const MAX_FILE_READ_LIMIT = 2000
export const BINARY_SNIFF_BYTES = 8192
export const MAX_FILE_READ_SCAN_BYTES = 10 * 1024 * 1024
export const MAX_FILE_READ_LINE_CHARS = 20000

export const FileReadTool = buildTool({
  name: FILE_READ_TOOL_NAME,
  description: `Read the contents of a file at the given path.
- Returns the file content with line numbers.
- Use offset and limit to read specific portions of large files.
- For images (png, jpg, gif, webp), the file is displayed visually.`,
  inputSchema: {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'Absolute path to the file to read',
      },
      offset: {
        type: 'number',
        description: 'Line number to start reading from (0-based)',
        default: 0,
      },
      limit: {
        type: 'number',
        description: 'Maximum number of lines to read (default: 2000)',
        default: 2000,
      },
    },
    required: ['file_path'],
  },

  isReadOnly: () => true,
  isConcurrencySafe: () => true,

  call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)
    const offset = normalizeLineNumber(input.offset, 0)
    const requestedLimit = normalizeLineNumber(input.limit, DEFAULT_FILE_READ_LIMIT)
    const limit = Math.min(requestedLimit, MAX_FILE_READ_LIMIT)

    try {
      if (context?.signal?.aborted) {
        return abortedReadResult(filePath, context.signal.reason)
      }

      const fileStat = await stat(filePath)
      if (fileStat.isDirectory()) {
        return { output: `Error: ${filePath} is a directory, not a file`, isError: true }
      }

      if (fileStat.size > 0 && await isLikelyBinaryFile(filePath, fileStat.size)) {
        return {
          output: `Error: ${filePath} appears to be a binary file. FileRead only returns text content.`,
          isError: true,
          metadata: { filePath, fileSizeBytes: fileStat.size, binary: true },
        }
      }

      const readResult = await readTextLines(filePath, { offset, limit, fileSize: fileStat.size, signal: context?.signal })
      const selectedLines = readResult.lines

      // 添加行号
      const numberedLines = selectedLines.map(
        (line, i) => `${offset + i + 1}\t${line}`
      ).join('\n')

      const totalInfo = buildReadSuffix(readResult, offset, limit, requestedLimit)

      return {
        output: numberedLines + totalInfo,
        metadata: {
          totalLines: readResult.totalLines,
          filePath,
          fileSizeBytes: fileStat.size,
          scannedBytes: readResult.scannedBytes,
          truncated: readResult.truncated || requestedLimit > limit,
          scanTruncated: readResult.scanTruncated,
          lineTruncated: readResult.lineTruncated,
          returnedLines: selectedLines.length,
        },
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { output: `Error: File not found: ${filePath}`, isError: true }
      }
      if (err.code === 'EACCES') {
        return { output: `Error: Permission denied: ${filePath}`, isError: true }
      }
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') {
        return abortedReadResult(filePath, err)
      }
      return { output: `Error reading file: ${err.message}`, isError: true }
    }
  },
})

function abortedReadResult(filePath, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `FileRead aborted: ${detail}`,
    isError: true,
    metadata: { filePath, aborted: true },
  }
}

function normalizeLineNumber(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) return fallback
  return Math.floor(n)
}

export async function isLikelyBinaryFile(filePath, size) {
  const handle = await open(filePath, 'r')
  try {
    const length = Math.min(BINARY_SNIFF_BYTES, size)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return isLikelyBinaryBuffer(buffer.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

export function isLikelyBinaryBuffer(buffer) {
  if (buffer.length === 0) return false
  let suspicious = 0
  for (const byte of buffer) {
    if (byte === 0) return true
    const isCommonTextControl = byte === 7 || byte === 8 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 27
    if (byte < 32 && !isCommonTextControl) suspicious++
  }
  return suspicious / buffer.length > 0.1
}

async function readTextLines(filePath, { offset, limit, fileSize, signal }) {
  const lines = []
  const decoder = new StringDecoder('utf8')
  let pending = ''
  let lineNumber = 0
  let scannedBytes = 0
  let scanTruncated = false
  let lineTruncated = false

  if (limit <= 0) {
    return { lines, totalLines: 0, scannedBytes: 0, truncated: false, scanTruncated: false, lineTruncated: false }
  }

  const stream = createReadStream(filePath, {
    start: 0,
    end: MAX_FILE_READ_SCAN_BYTES - 1,
    signal,
  })

  try {
    for await (const chunk of stream) {
      scannedBytes += chunk.length
      pending += decoder.write(chunk)

      let newlineIndex = pending.indexOf('\n')
      while (newlineIndex !== -1) {
        const line = normalizeTextLine(pending.slice(0, newlineIndex))
        if (line.truncated) lineTruncated = true
        if (lineNumber >= offset && lines.length < limit) lines.push(line.text)
        lineNumber++
        pending = pending.slice(newlineIndex + 1)

        if (lines.length >= limit) {
          stream.destroy()
          break
        }
        newlineIndex = pending.indexOf('\n')
      }
    }
  } catch (err) {
    if (err?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err
  }

  const tail = pending + decoder.end()
  if (scannedBytes >= MAX_FILE_READ_SCAN_BYTES && fileSize > MAX_FILE_READ_SCAN_BYTES) scanTruncated = true
  if (lines.length < limit && tail.length > 0) {
    const line = normalizeTextLine(tail)
    if (line.truncated) lineTruncated = true
    if (lineNumber >= offset) lines.push(line.text)
    lineNumber++
  }

  return {
    lines,
    totalLines: scanTruncated ? null : lineNumber,
    scannedBytes,
    truncated: scanTruncated || lineTruncated,
    scanTruncated,
    lineTruncated,
  }
}

function normalizeTextLine(rawLine) {
  const text = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
  if (text.length <= MAX_FILE_READ_LINE_CHARS) return { text, truncated: false }
  return {
    text: `${text.slice(0, MAX_FILE_READ_LINE_CHARS)}... [line truncated after ${MAX_FILE_READ_LINE_CHARS} chars]`,
    truncated: true,
  }
}

function buildReadSuffix(readResult, offset, limit, requestedLimit) {
  const suffixes = []
  if (requestedLimit > limit) {
    suffixes.push(`limit clamped to ${limit} lines`)
  }
  if (readResult.scanTruncated) {
    suffixes.push(`stopped after scanning ${MAX_FILE_READ_SCAN_BYTES} bytes; use a smaller offset/limit or a search tool`)
  }
  if (readResult.lineTruncated) {
    suffixes.push(`one or more lines were shortened to ${MAX_FILE_READ_LINE_CHARS} chars`)
  } else if (readResult.totalLines > offset + limit) {
    suffixes.push(`${readResult.totalLines - offset - limit} more lines, ${readResult.totalLines} total`)
  }
  return suffixes.length > 0 ? `\n\n... (${suffixes.join('; ')})` : ''
}
