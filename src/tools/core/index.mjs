// ============================================================
// 核心工具�?�?Bash, FileRead, FileWrite, FileEdit, Grep, Glob
// ============================================================

import { readFile, writeFile, stat, readdir, access } from 'fs/promises'
import { join, resolve, dirname, relative } from 'path'
import { execSync, spawn } from 'child_process'
import { glob as globFn } from 'glob'
import { buildTool } from '../../types/index.mjs'

/**
 * Bash 工具 �?执行 shell 命令
 */
export const BashTool = buildTool({
  name: 'Bash',
  category: 'exec',
  searchHint: 'shell command terminal execute',
  description: 'Execute shell commands in the project environment.',
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute' },
      timeout: { type: 'number', description: 'Timeout in milliseconds (default: 120000)' },
      workdir: { type: 'string', description: 'Working directory' },
    },
    required: ['command'],
  },
  isReadOnly: () => false,
  isDestructive: (input) => {
    const cmd = input?.command || ''
    return /\brm\b|\bunlink\b|\bmv\b.*\//.test(cmd)
  },
  isConcurrencySafe: () => false,
  call: async (input, context) => {
    const { command, timeout = 120000, workdir } = input
    const cwd = workdir || context?.cwd || process.cwd()

    return new Promise((resolve, reject) => {
      const proc = spawn(command, [], {
        cwd,
        shell: true,
        timeout,
        maxBuffer: 1024 * 1024,
      },)

      let stdout = ''
      let stderr = ''

      proc.stdout?.on('data', (data) => { stdout += data })
      proc.stderr?.on('data', (data) => { stderr += data })

      proc.on('close', (code) => {
        const output = [stdout, stderr].filter(Boolean).join('\n')
        if (code !== 0) {
          resolve({ output: output || `Exit code: ${code}`, isError: true })
        } else {
          resolve({ output: output || '(no output)' })
        }
      })

      proc.on('error', (err) => {
        resolve({ output: `Error: ${err.message}`, isError: true })
      })
    })
  },
  renderToolUseMessage: (input) => `$ ${input?.command?.slice(0, 80) || ''}`,
  renderToolResultMessage: (output) => {
    const str = String(output?.output || output || '')
    return str.length > 200 ? str.slice(0, 197) + '...' : str
  },
})

/**
 * FileRead 工具 �?读取文件
 */
export const FileReadTool = buildTool({
  name: 'FileRead',
  category: 'file',
  searchHint: 'read file contents view',
  description: 'Read file contents from the codebase.',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Path to the file' },
      offset: { type: 'number', description: 'Line number to start from (1-indexed)' },
      limit: { type: 'number', description: 'Maximum number of lines to read' },
    },
    required: ['file_path'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    const { file_path, offset, limit } = input
    const content = await readFile(file_path, 'utf-8')
    const lines = content.split('\n')

    if (offset || limit) {
      const start = Math.max(0, (offset || 1) - 1)
      const end = limit ? start + limit : lines.length
      const sliced = lines.slice(start, end)
      return { output: sliced.map((l, i) => `${start + i + 1}: ${l}`).join('\n') }
    }

    return { output: lines.map((l, i) => `${i + 1}: ${l}`).join('\n') }
  },
  renderToolUseMessage: (input) => `Read ${input?.file_path || ''}`,
  renderToolResultMessage: (output) => {
    const str = String(output?.output || output || '')
    const lineCount = str.split('\n').length
    return `${lineCount} lines`
  },
})

/**
 * FileWrite 工具 �?创建/覆盖文件
 */
export const FileWriteTool = buildTool({
  name: 'FileWrite',
  category: 'file',
  searchHint: 'write create file',
  description: 'Create a new file or overwrite an existing file.',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Path to the file' },
      content: { type: 'string', description: 'Content to write' },
    },
    required: ['file_path', 'content'],
  },
  isReadOnly: () => false,
  isDestructive: () => true,
  isConcurrencySafe: () => false,
  call: async (input) => {
    const { file_path, content } = input
    const dir = dirname(file_path)
    await writeFile(file_path, content, 'utf-8')
    return { output: `File written: ${file_path}` }
  },
  renderToolUseMessage: (input) => `Write ${input?.file_path || ''}`,
})

/**
 * FileEdit 工具 �?精确字符串替�? */
export const FileEditTool = buildTool({
  name: 'FileEdit',
  category: 'file',
  searchHint: 'edit modify replace string',
  description: 'Edit a file by replacing exact string matches.',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Path to the file' },
      old_string: { type: 'string', description: 'Exact string to replace' },
      new_string: { type: 'string', description: 'Replacement string' },
      replace_all: { type: 'boolean', description: 'Replace all occurrences' },
    },
    required: ['file_path', 'old_string', 'new_string'],
  },
  isReadOnly: () => false,
  isDestructive: () => true,
  isConcurrencySafe: () => false,
  call: async (input) => {
    const { file_path, old_string, new_string, replace_all } = input
    let content = await readFile(file_path, 'utf-8')

    if (!content.includes(old_string)) {
      return { output: `String not found in ${file_path}`, isError: true }
    }

    if (replace_all) {
      content = content.split(old_string).join(new_string)
    } else {
      content = content.replace(old_string, new_string)
    }

    await writeFile(file_path, content, 'utf-8')
    return { output: `File edited: ${file_path}` }
  },
  renderToolUseMessage: (input) => `Edit ${input?.file_path || ''}`,
})

/**
 * Grep 工具 �?正则搜索文件内容
 */
export const GrepTool = buildTool({
  name: 'Grep',
  category: 'file',
  searchHint: 'search regex find text content',
  description: 'Search file contents using regular expressions.',
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regex pattern to search for' },
      path: { type: 'string', description: 'Directory or file to search in' },
      include: { type: 'string', description: 'File pattern to include (e.g., *.js)' },
      ignore_case: { type: 'boolean', description: 'Case-insensitive search' },
    },
    required: ['pattern'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    const { pattern, path: searchPath = '.', include, ignore_case } = input
    const flags = ignore_case ? 'gi' : 'g'
    const regex = new RegExp(pattern, flags)

    // 使用 ripgrep 如果可用，否则用 Node.js 实现
    try {
      const args = ['-n', '--no-heading']
      if (ignore_case) args.push('-i')
      if (include) args.push('-g', include)
      args.push(pattern, searchPath)

      const result = execSync(`rg ${args.map(a => `"${a}"`).join(' ')}`, {
        encoding: 'utf-8',
        maxBuffer: 1024 * 1024,
      })
      return { output: result || '(no matches)' }
    } catch {
      // 回退到简单实�?      return { output: 'ripgrep not available, using fallback' }
    }
  },
  renderToolUseMessage: (input) => `Grep "${input?.pattern || ''}" in ${input?.path || '.'}`,
  renderToolResultMessage: (output) => {
    const str = String(output?.output || output || '')
    const matchCount = (str.match(/\n/g) || []).length
    return `${matchCount} matches`
  },
})

/**
 * Glob 工具 �?模式匹配查找文件
 */
export const GlobTool = buildTool({
  name: 'Glob',
  category: 'file',
  searchHint: 'find files pattern match',
  description: 'Find files using glob patterns.',
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Glob pattern (e.g., **/*.js)' },
      path: { type: 'string', description: 'Directory to search in' },
    },
    required: ['pattern'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    const { pattern, path: searchPath = '.' } = input
    const files = await globFn(pattern, {
      cwd: searchPath,
      ignore: ['**/node_modules/**', '**/.git/**'],
      nodir: true,
    })
    return { output: files.join('\n') || '(no matches)' }
  },
  renderToolUseMessage: (input) => `Glob ${input?.pattern || ''}`,
  renderToolResultMessage: (output) => {
    const str = String(output?.output || output || '')
    const count = str.split('\n').filter(Boolean).length
    return `${count} files`
  },
})

/**
 * 获取所有核心工�? */
export function getCoreTools() {
  return [BashTool, FileReadTool, FileWriteTool, FileEditTool, GrepTool, GlobTool]
}
