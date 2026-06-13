// ============================================================
// FileWriteTool - 写入文件
// ============================================================

import { resolve } from 'path'
import { buildTool } from '../types/index.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { checkPathSafety } from '../permissions/filesystem.mjs'

export const FILE_WRITE_TOOL_NAME = 'FileWrite'
export const MAX_FILE_WRITE_BYTES = 10 * 1024 * 1024

export const FileWriteTool = buildTool({
  name: FILE_WRITE_TOOL_NAME,
  description: `Write content to a file, creating it if it doesn't exist.
- Creates parent directories automatically.
- Overwrites existing files completely.
- Use FileEdit for partial modifications.`,
  inputSchema: {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'Absolute path to the file to write',
      },
      content: {
        type: 'string',
        description: 'The content to write to the file',
      },
    },
    required: ['file_path', 'content'],
  },

  isReadOnly: () => false,
  isDestructive: () => true,

  call: async (input, context) => {
    const cwd = context?.cwd || process.cwd()
    const filePath = resolve(cwd, input.file_path)

    try {
      if (context?.signal?.aborted) return abortedWriteResult(filePath, context.signal.reason)

      const safety = checkPathSafety(input.file_path, cwd)
      if (!safety.safe) {
        return { output: `Error: ${safety.message}`, isError: true, metadata: { filePath, safety: false } }
      }

      const bytesWritten = Buffer.byteLength(input.content, 'utf-8')
      if (bytesWritten > MAX_FILE_WRITE_BYTES) {
        return {
          output: `Error: content is too large for FileWrite (${bytesWritten} bytes; limit ${MAX_FILE_WRITE_BYTES}).`,
          isError: true,
          metadata: { filePath, bytesWritten, sizeLimitBytes: MAX_FILE_WRITE_BYTES },
        }
      }

      await atomicWriteFile(filePath, input.content, 'utf-8')
      return {
        output: `Successfully wrote ${input.content.length} characters to ${filePath}`,
        metadata: { filePath, bytesWritten, atomic: true },
      }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedWriteResult(filePath, err)
      return { output: `Error writing file: ${err.message}`, isError: true }
    }
  },
})

function abortedWriteResult(filePath, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `FileWrite aborted: ${detail}`,
    isError: true,
    metadata: { filePath, aborted: true },
  }
}
