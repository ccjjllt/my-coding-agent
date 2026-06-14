// ============================================================
// FileEditTool - 编辑文件（替换指定内容）
// ============================================================

import { readFile, stat } from 'fs/promises'
import { resolve } from 'path'
import { buildTool } from '../types/index.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { checkPathSafety } from '../permissions/filesystem.mjs'
import { isLikelyBinaryFile } from './FileReadTool.mjs'

export const FILE_EDIT_TOOL_NAME = 'FileEdit'
export const MAX_FILE_EDIT_BYTES = 5 * 1024 * 1024

export const FileEditTool = buildTool({
  name: FILE_EDIT_TOOL_NAME,
  description: `Edit a file by replacing exact string content.
- old_string must match exactly (including whitespace/indentation).
- If replace_all is true, replaces all occurrences.
- Use this for surgical edits instead of rewriting entire files.`,
  inputSchema: {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'Absolute path to the file to edit',
      },
      old_string: {
        type: 'string',
        description: 'The exact string to find and replace',
      },
      new_string: {
        type: 'string',
        description: 'The replacement string',
      },
      replace_all: {
        type: 'boolean',
        description: 'Replace all occurrences (default: false)',
        default: false,
      },
    },
    required: ['file_path', 'old_string', 'new_string'],
  },

  isReadOnly: () => false,
  // FileEdit 通过 atomicWriteFile 覆写整个文件，与 FileWrite/NotebookEdit
  // 一样属于破坏性操作（可能覆盖既有内容），标记 isDestructive 以保持一致。
  isDestructive: () => true,

  call: async (input, context) => {
    const cwd = context?.cwd || process.cwd()
    const filePath = resolve(cwd, input.file_path)

    try {
      if (context?.signal?.aborted) return abortedEditResult(filePath, context.signal.reason)

      const safety = checkPathSafety(input.file_path, cwd)
      if (!safety.safe) {
        return { output: `Error: ${safety.message}`, isError: true, metadata: { filePath, safety: false } }
      }

      const fileStat = await stat(filePath)
      if (fileStat.isDirectory()) {
        return { output: `Error: ${filePath} is a directory, not a file`, isError: true }
      }
      if (fileStat.size > MAX_FILE_EDIT_BYTES) {
        return {
          output: `Error: ${filePath} is too large for FileEdit (${fileStat.size} bytes; limit ${MAX_FILE_EDIT_BYTES}).`,
          isError: true,
          metadata: { filePath, fileSizeBytes: fileStat.size, sizeLimitBytes: MAX_FILE_EDIT_BYTES },
        }
      }
      if (fileStat.size > 0 && await isLikelyBinaryFile(filePath, fileStat.size)) {
        return {
          output: `Error: ${filePath} appears to be a binary file. FileEdit only modifies text content.`,
          isError: true,
          metadata: { filePath, fileSizeBytes: fileStat.size, binary: true },
        }
      }

      let content = await readFile(filePath, 'utf-8')

      if (!content.includes(input.old_string)) {
        return {
          output: `Error: old_string not found in ${filePath}. Make sure it matches exactly.`,
          isError: true,
        }
      }

      const count = content.split(input.old_string).length - 1
      if (!input.replace_all && count > 1) {
        return {
          output: `Error: Found ${count} occurrences of old_string. Use replace_all=true or provide a more specific match.`,
          isError: true,
        }
      }

      content = input.replace_all
        ? content.replaceAll(input.old_string, input.new_string)
        : content.replace(input.old_string, input.new_string)
      await atomicWriteFile(filePath, content, 'utf-8')

      return {
        output: input.replace_all
          ? `Replaced ${count} occurrence(s) in ${filePath}`
          : `Successfully edited ${filePath}`,
        metadata: { filePath, replacements: input.replace_all ? count : 1, atomic: true },
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { output: `Error: File not found: ${filePath}`, isError: true }
      }
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedEditResult(filePath, err)
      return { output: `Error editing file: ${err.message}`, isError: true }
    }
  },
})

function abortedEditResult(filePath, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `FileEdit aborted: ${detail}`,
    isError: true,
    metadata: { filePath, aborted: true },
  }
}
