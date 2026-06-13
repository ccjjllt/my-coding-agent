// ============================================================
// GlobTool - 文件模式匹配搜索
// ============================================================

import { stat } from 'fs/promises'
import { resolve } from 'path'
import { glob } from 'glob'
import { buildTool } from '../types/index.mjs'
import { pathInWorkingPath, resolveSymlinks } from '../permissions/filesystem.mjs'

export const GLOB_TOOL_NAME = 'Glob'
export const MAX_GLOB_RESULTS = 500
export const RETURNED_GLOB_RESULTS = 100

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
  isConcurrencySafe: () => true,

  call: async (input, context) => {
    const cwd = context?.cwd || process.cwd()
    const searchPath = input.path ? resolve(cwd, input.path) : cwd

    try {
      if (context?.signal?.aborted) return abortedGlobResult(context.signal.reason)

      const realSearchPath = resolveSymlinks(searchPath)
      if (!pathInWorkingPath(realSearchPath, cwd)) {
        return {
          output: `Error: search path must stay within the workspace: ${input.path || '.'}`,
          isError: true,
          metadata: { searchPath, pathOutsideWorkspace: true },
        }
      }

      const files = await glob(input.pattern, {
        cwd: searchPath,
        absolute: false,
        nodir: true,
        ignore: ['**/node_modules/**', '**/.git/**'],
        signal: context?.signal,
        maxDepth: 50,
      })

      const sorted = await sortByModifiedTime(files, searchPath)
      const bounded = sorted.slice(0, MAX_GLOB_RESULTS)

      if (bounded.length === 0) {
        return { output: `No files found matching pattern: ${input.pattern}` }
      }

      const visible = bounded.slice(0, RETURNED_GLOB_RESULTS)
      const fileList = visible.join('\n')
      const omitted = Math.max(files.length - visible.length, 0)
      const truncation = omitted > 0
        ? `\n\n... and ${omitted} more files`
        : ''

      return {
        output: `Found ${files.length} file(s):\n${fileList}${truncation}`,
        metadata: {
          count: files.length,
          returned: visible.length,
          resultLimit: MAX_GLOB_RESULTS,
          truncated: files.length > visible.length,
          files: visible,
        },
      }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedGlobResult(err)
      return { output: `Error executing glob: ${err.message}`, isError: true }
    }
  },
})

async function sortByModifiedTime(files, searchPath) {
  const withMtime = await Promise.all(files.map(async (file) => {
    try {
      const fileStat = await stat(resolve(searchPath, file))
      return { file, mtimeMs: fileStat.mtimeMs }
    } catch {
      return { file, mtimeMs: 0 }
    }
  }))
  withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file))
  return withMtime.map(entry => entry.file)
}

function abortedGlobResult(reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `Glob aborted: ${detail}`,
    isError: true,
    metadata: { aborted: true },
  }
}
