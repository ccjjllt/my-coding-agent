// ============================================================
// FileWriteTool - 写入文件
// ============================================================

import { buildTool } from '../types/index.mjs'
import { writeFile, mkdir } from 'fs/promises'
import { resolve, dirname } from 'path'

export const FILE_WRITE_TOOL_NAME = 'FileWrite'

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
    const filePath = resolve(context.cwd, input.file_path)

    try {
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, input.content, 'utf-8')
      return {
        output: `Successfully wrote ${input.content.length} characters to ${filePath}`,
        metadata: { filePath, bytesWritten: Buffer.byteLength(input.content) },
      }
    } catch (err) {
      return { output: `Error writing file: ${err.message}`, isError: true }
    }
  },
})
