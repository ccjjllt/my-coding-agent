// ============================================================
// GrepTool - 内容搜索
// ============================================================

import { buildTool } from '../types/index.mjs'
import { execSync } from 'child_process'

export const GREP_TOOL_NAME = 'Grep'

export const GrepTool = buildTool({
  name: GREP_TOOL_NAME,
  description: `Content search using ripgrep (rg) or grep.
- Search for patterns in file contents.
- Supports full regex syntax.
- Returns matching lines with file paths and line numbers.
- Use glob parameter to filter file types.`,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: {
        type: 'string',
        description: 'The regex pattern to search for',
      },
      path: {
        type: 'string',
        description: 'File or directory to search in',
      },
      glob: {
        type: 'string',
        description: 'Glob pattern to filter files (e.g., "*.ts")',
      },
      case_insensitive: {
        type: 'boolean',
        description: 'Case insensitive search',
        default: false,
      },
      max_results: {
        type: 'number',
        description: 'Maximum number of results (default: 50)',
        default: 50,
      },
    },
    required: ['pattern'],
  },

  isReadOnly: () => true,

  call: async (input, context) => {
    const searchPath = input.path || '.'
    const flags = []
    if (input.case_insensitive) flags.push('-i')
    if (input.glob) flags.push(`-g "${input.glob}"`)

    // 优先用 ripgrep，fallback 到 grep
    const useRg = (() => {
      try { execSync('rg --version', { stdio: 'pipe' }); return true }
      catch { return false }
    })()

    const cmd = useRg
      ? `rg ${flags.join(' ')} -n --no-heading -m ${input.max_results} "${input.pattern}" "${searchPath}" 2>/dev/null || true`
      : `grep -rn ${flags.join(' ')} -m ${input.max_results} "${input.pattern}" "${searchPath}" 2>/dev/null || true`

    try {
      const output = execSync(cmd, {
        cwd: context.cwd,
        maxBuffer: 1024 * 1024,
        encoding: 'utf-8',
      }).trim()

      if (!output) {
        return { output: `No matches found for pattern: ${input.pattern}` }
      }

      const lines = output.split('\n')
      const truncated = lines.length >= input.max_results
      const result = truncated
        ? lines.slice(0, input.max_results).join('\n') + `\n\n... (showing first ${input.max_results} results)`
        : output

      return {
        output: `Found ${lines.length} match(es):\n${result}`,
        metadata: { matchCount: lines.length },
      }
    } catch (err) {
      return { output: `Error during grep: ${err.message}`, isError: true }
    }
  },
})
