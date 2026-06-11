// ============================================================
// GlobTool - 文件模式匹配搜索
// ============================================================

import { buildTool } from '../types/index.mjs'
import { glob } from 'glob'
import { resolve } from 'path'

export const GLOB_TOOL_NAME = 'Glob'

export const GlobTool = buildTool({
  name: GLOB_TOOL_NAME,
  description: `Fast file pattern matching using glob patterns.
- Supports patterns like "**/*.ts", "src/**/*.js", "**/README.md"
- Returns matching file paths sorted by modification time.
- Use this to find files by name/pattern, not by content.`,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: {
        type: 'string',
        description: 'The glob pattern to match files against',
      },
      path: {
        type: 'string',
        description: 'Directory to search in (default: current working directory)',
      },
    },
    required: ['pattern'],
  },

  isReadOnly: () => true,

  call: async (input, context) => {
    const searchPath = input.path ? resolve(context.cwd, input.path) : context.cwd

    try {
      const files = await glob(input.pattern, {
        cwd: searchPath,
        absolute: false,
        nodir: true,
        ignore: ['**/node_modules/**', '**/.git/**'],
      })

      if (files.length === 0) {
        return { output: `No files found matching pattern: ${input.pattern}` }
      }

      const fileList = files.slice(0, 100).join('\n')
      const truncation = files.length > 100
        ? `\n\n... and ${files.length - 100} more files`
        : ''

      return {
        output: `Found ${files.length} file(s):\n${fileList}${truncation}`,
        metadata: { count: files.length, files: files.slice(0, 100) },
      }
    } catch (err) {
      return { output: `Error executing glob: ${err.message}`, isError: true }
    }
  },
})
