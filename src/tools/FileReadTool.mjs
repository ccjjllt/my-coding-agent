// ============================================================
// FileReadTool - 读取文件内容
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile, stat } from 'fs/promises'
import { resolve } from 'path'

export const FILE_READ_TOOL_NAME = 'FileRead'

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

  call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)
    const offset = input.offset || 0
    const limit = input.limit || 2000

    try {
      const fileStat = await stat(filePath)
      if (fileStat.isDirectory()) {
        return { output: `Error: ${filePath} is a directory, not a file`, isError: true }
      }

      const content = await readFile(filePath, 'utf-8')
      const lines = content.split('\n')
      const selectedLines = lines.slice(offset, offset + limit)

      // 添加行号
      const numberedLines = selectedLines.map(
        (line, i) => `${offset + i + 1}\t${line}`
      ).join('\n')

      const totalInfo = lines.length > offset + limit
        ? `\n\n... (${lines.length - offset - limit} more lines, ${lines.length} total)`
        : ''

      return {
        output: numberedLines + totalInfo,
        metadata: { totalLines: lines.length, filePath },
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { output: `Error: File not found: ${filePath}`, isError: true }
      }
      if (err.code === 'EACCES') {
        return { output: `Error: Permission denied: ${filePath}`, isError: true }
      }
      return { output: `Error reading file: ${err.message}`, isError: true }
    }
  },
})
