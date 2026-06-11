// ============================================================
// FileEditTool - 编辑文件（替换指定内容）
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile, writeFile } from 'fs/promises'
import { resolve } from 'path'

export const FILE_EDIT_TOOL_NAME = 'FileEdit'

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

  call: async (input, context) => {
    const filePath = resolve(context.cwd, input.file_path)

    try {
      let content = await readFile(filePath, 'utf-8')

      if (!content.includes(input.old_string)) {
        return {
          output: `Error: old_string not found in ${filePath}. Make sure it matches exactly.`,
          isError: true,
        }
      }

      if (input.replace_all) {
        const count = content.split(input.old_string).length - 1
        content = content.replaceAll(input.old_string, input.new_string)
        await writeFile(filePath, content, 'utf-8')
        return {
          output: `Replaced ${count} occurrence(s) in ${filePath}`,
          metadata: { filePath, replacements: count },
        }
      } else {
        const count = content.split(input.old_string).length - 1
        if (count > 1) {
          return {
            output: `Error: Found ${count} occurrences of old_string. Use replace_all=true or provide a more specific match.`,
            isError: true,
          }
        }
        content = content.replace(input.old_string, input.new_string)
        await writeFile(filePath, content, 'utf-8')
        return {
          output: `Successfully edited ${filePath}`,
          metadata: { filePath },
        }
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { output: `Error: File not found: ${filePath}`, isError: true }
      }
      return { output: `Error editing file: ${err.message}`, isError: true }
    }
  },
})
