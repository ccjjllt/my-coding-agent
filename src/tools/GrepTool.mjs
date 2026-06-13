// ============================================================
// GrepTool - 内容搜索
// ============================================================

import { spawn } from 'child_process'
import { readFile, stat } from 'fs/promises'
import { resolve } from 'path'
import { glob } from 'glob'
import { buildTool } from '../types/index.mjs'
import { pathInWorkingPath, resolveSymlinks } from '../permissions/filesystem.mjs'
import { isLikelyBinaryFile } from './FileReadTool.mjs'

export const GREP_TOOL_NAME = 'Grep'
export const DEFAULT_GREP_MAX_RESULTS = 50
export const MAX_GREP_RESULTS = 200
export const MAX_GREP_OUTPUT_BYTES = 512 * 1024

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
  isConcurrencySafe: () => true,

  call: async (input, context) => {
    try {
      if (context?.signal?.aborted) return abortedGrepResult(context.signal.reason)

      const cwd = context?.cwd || process.cwd()
      const searchPath = resolve(cwd, input.path || '.')
      const realSearchPath = resolveSymlinks(searchPath)
      if (!pathInWorkingPath(realSearchPath, cwd)) {
        return {
          output: `Error: search path must stay within the workspace: ${input.path || '.'}`,
          isError: true,
          metadata: { searchPath, pathOutsideWorkspace: true },
        }
      }

      const maxResults = normalizeMaxResults(input.max_results)
      const tool = await chooseSearchTool(cwd)
      if (tool === 'js') {
        const jsResult = await runJsSearch(input, searchPath, { maxResults, signal: context?.signal })
        return formatSearchResult(jsResult, input, 'js', searchPath, maxResults)
      }

      const args = tool === 'rg'
        ? buildRgArgs(input, searchPath, maxResults)
        : buildGrepArgs(input, searchPath, maxResults)

      const run = await runSearch(tool, args, { cwd, signal: context?.signal })
      if (run.error) {
        if (run.error.name === 'AbortError' || run.error.code === 'ABORT_ERR') return abortedGrepResult(run.error)
        if (isSearchExecutableUnavailable(run.error)) {
          const jsResult = await runJsSearch(input, searchPath, { maxResults, signal: context?.signal })
          return formatSearchResult(jsResult, input, 'js', searchPath, maxResults)
        }
        return { output: `Error during grep: ${run.error.message}`, isError: true }
      }
      if (run.code !== 0 && run.code !== 1 && run.stderr.trim()) {
        return {
          output: `Error during grep: ${run.stderr.trim()}`,
          isError: true,
          metadata: { command: tool, exitCode: run.code },
        }
      }

      return formatSearchResult({ lines: run.stdout.trim() ? run.stdout.trim().split('\n') : [], outputTruncated: run.outputTruncated }, input, tool, searchPath, maxResults)
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedGrepResult(err)
      return { output: `Error during grep: ${err.message}`, isError: true }
    }
  },
})

function normalizeMaxResults(value) {
  const n = Number(value ?? DEFAULT_GREP_MAX_RESULTS)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_GREP_MAX_RESULTS
  return Math.min(Math.floor(n), MAX_GREP_RESULTS)
}

async function chooseSearchTool(cwd) {
  const rg = await runSearch('rg', ['--version'], { cwd, maxOutputBytes: 4096 })
  if (!rg.error) return 'rg'
  const grep = await runSearch('grep', ['--version'], { cwd, maxOutputBytes: 4096 })
  return grep.error ? 'js' : 'grep'
}

function isSearchExecutableUnavailable(error) {
  return ['ENOENT', 'EACCES', 'EPERM'].includes(error?.code) || /spawn .*\b(ENOENT|EACCES|EPERM)\b/i.test(error?.message || '')
}

function buildRgArgs(input, searchPath, maxResults) {
  const args = ['-n', '--no-heading', '--color', 'never', '-m', String(maxResults)]
  if (input.case_insensitive) args.push('-i')
  if (input.glob) args.push('-g', String(input.glob))
  args.push(String(input.pattern), searchPath)
  return args
}

function buildGrepArgs(input, searchPath, maxResults) {
  const args = ['-r', '-n', '-m', String(maxResults)]
  if (input.case_insensitive) args.push('-i')
  args.push(String(input.pattern), searchPath)
  return args
}

function runSearch(command, args, { cwd, signal, maxOutputBytes = MAX_GREP_OUTPUT_BYTES } = {}) {
  return new Promise((resolveRun) => {
    let stdout = ''
    let stderr = ''
    let outputBytes = 0
    let outputTruncated = false
    let settled = false

    const settle = (result) => {
      if (settled) return
      settled = true
      resolveRun({ stdout, stderr, outputTruncated, ...result })
    }

    let child
    try {
      child = spawn(command, args, { cwd, windowsHide: true, signal })
    } catch (error) {
      settle({ error })
      return
    }

    const capture = (chunk, stream) => {
      outputBytes += chunk.length
      if (outputBytes > maxOutputBytes) {
        outputTruncated = true
        child.kill('SIGTERM')
        return
      }
      if (stream === 'stdout') stdout += chunk.toString('utf-8')
      else stderr += chunk.toString('utf-8')
    }

    child.stdout?.on('data', chunk => capture(chunk, 'stdout'))
    child.stderr?.on('data', chunk => capture(chunk, 'stderr'))
    child.on('error', error => settle({ error }))
    child.on('close', code => settle({ code }))
  })
}

async function runJsSearch(input, searchPath, { maxResults, signal }) {
  const searchStat = await stat(searchPath)
  const files = searchStat.isDirectory()
    ? await glob(input.glob || '**/*', {
        cwd: searchPath,
        absolute: false,
        nodir: true,
        ignore: ['**/node_modules/**', '**/.git/**'],
        signal,
      })
    : [searchPath]
  const flags = input.case_insensitive ? 'i' : ''
  const regex = new RegExp(String(input.pattern), flags)
  const lines = []
  let outputBytes = 0
  let outputTruncated = false

  for (const file of files) {
    if (signal?.aborted) throw signal.reason || new DOMException('operation aborted', 'AbortError')
    const filePath = searchStat.isDirectory() ? resolve(searchPath, file) : file
    const fileStat = await stat(filePath).catch(() => null)
    if (!fileStat || fileStat.isDirectory()) continue
    if (fileStat.size > 0 && await isLikelyBinaryFile(filePath, fileStat.size)) continue
    const content = await readFile(filePath, 'utf-8')
    const fileLines = content.split('\n')
    for (let i = 0; i < fileLines.length; i++) {
      if (!regex.test(fileLines[i])) continue
      regex.lastIndex = 0
      const rel = searchStat.isDirectory() ? file : filePath
      const line = `${rel}:${i + 1}:${fileLines[i]}`
      outputBytes += Buffer.byteLength(line, 'utf-8') + 1
      if (outputBytes > MAX_GREP_OUTPUT_BYTES) {
        outputTruncated = true
        return { lines, outputTruncated }
      }
      lines.push(line)
      if (lines.length >= maxResults) return { lines, outputTruncated }
    }
  }
  return { lines, outputTruncated }
}

function formatSearchResult(searchResult, input, tool, searchPath, maxResults) {
  if (searchResult.lines.length === 0) {
    return {
      output: `No matches found for pattern: ${input.pattern}`,
      metadata: { matchCount: 0, command: tool, searchPath },
    }
  }

  const truncated = searchResult.lines.length >= maxResults || searchResult.outputTruncated
  const result = truncated
    ? searchResult.lines.slice(0, maxResults).join('\n') + `\n\n... (showing first ${maxResults} results)`
    : searchResult.lines.join('\n')

  return {
    output: `Found ${searchResult.lines.length} match(es):\n${result}`,
    metadata: {
      matchCount: searchResult.lines.length,
      command: tool,
      searchPath,
      maxResults,
      truncated,
      outputTruncated: searchResult.outputTruncated,
    },
  }
}

function abortedGrepResult(reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `Grep aborted: ${detail}`,
    isError: true,
    metadata: { aborted: true },
  }
}
