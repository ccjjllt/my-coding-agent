// ============================================================
// LSPTool - 轻量代码智能/诊断工具
// ============================================================

import { spawn } from 'child_process'
import { stat } from 'fs/promises'
import { resolve } from 'path'
import { buildTool } from '../types/index.mjs'
import { pathInWorkingPath, resolveSymlinks } from '../permissions/filesystem.mjs'

export const LSP_TOOL_NAME = 'LSP'
export const LSP_TIMEOUT_MS = 10_000
export const MAX_LSP_OUTPUT_BYTES = 256 * 1024

export const LSPTool = buildTool({
  name: LSP_TOOL_NAME,
  description: 'Query lightweight code intelligence helpers for definitions and diagnostics.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['definitions', 'references', 'hover', 'diagnostics'], description: 'LSP action' },
      file: { type: 'string', description: 'File path' },
      line: { type: 'number', description: 'Line number (1-based)' },
      column: { type: 'number', description: 'Column number (1-based)' },
    },
    required: ['action', 'file'],
  },
  category: 'info',
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  searchHint: 'type definition reference diagnostic',

  call: async (input, context = {}) => {
    const cwd = context.cwd || process.cwd()
    const filePath = resolve(cwd, input.file)

    try {
      if (context.signal?.aborted) return abortedLspResult(filePath, context.signal.reason)

      const safety = await validateReadableWorkspaceFile(input.file, cwd)
      if (!safety.ok) {
        return { output: `LSP error: ${safety.reason}`, isError: true, metadata: { filePath, rejected: true } }
      }

      switch (input.action) {
        case 'definitions': {
          const result = await runCommand('ctags', ['-f', '-', '--excmd=number', filePath], { cwd, signal: context.signal })
          if (result.startError) return { output: 'No definitions found (install ctags for better results)', metadata: { filePath, ctagsMissing: true } }
          if (result.isError && result.stderr.trim()) return formatCommandError('ctags', result)
          return {
            output: result.output || 'No definitions found (install ctags for better results)',
            metadata: commandMetadata(filePath, result),
          }
        }
        case 'diagnostics': {
          const command = diagnosticCommand(filePath)
          if (!command) return { output: 'Diagnostics not available for this file type', metadata: { filePath } }
          const result = await runCommand(command.file, command.args, { cwd, signal: context.signal })
          if (result.startError) return { output: `${command.label} is not available: ${result.startError.message}`, isError: true, metadata: { filePath, startError: true } }
          return {
            output: result.output || command.cleanMessage,
            isError: result.isError,
            metadata: commandMetadata(filePath, result),
          }
        }
        default:
          return { output: `LSP action "${input.action}" not yet implemented`, metadata: { filePath } }
      }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedLspResult(filePath, err)
      return { output: `LSP error: ${err.message}`, isError: true }
    }
  },
})

async function validateReadableWorkspaceFile(file, cwd) {
  const filePath = resolve(cwd, file)
  const realPath = resolveSymlinks(filePath)
  if (!pathInWorkingPath(realPath, cwd)) return { ok: false, reason: 'file path must stay within the workspace' }
  const fileStat = await stat(filePath).catch(err => ({ error: err }))
  if (fileStat.error) {
    if (fileStat.error.code === 'ENOENT') return { ok: false, reason: `file not found: ${filePath}` }
    return { ok: false, reason: fileStat.error.message }
  }
  if (fileStat.isDirectory()) return { ok: false, reason: `${filePath} is a directory, not a file` }
  return { ok: true, filePath }
}

function diagnosticCommand(filePath) {
  if (filePath.endsWith('.py')) {
    return { file: 'python3', args: ['-m', 'py_compile', filePath], label: 'python3', cleanMessage: 'No errors' }
  }
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
    return { file: process.execPath, args: ['--check', filePath], label: 'node', cleanMessage: 'No syntax errors' }
  }
  return null
}

function runCommand(file, args, { cwd, signal, timeoutMs = LSP_TIMEOUT_MS } = {}) {
  return new Promise((resolveRun) => {
    let settled = false
    let child
    let stdout = ''
    let stderr = ''
    let outputBytes = 0
    let outputTruncated = false
    let timeout

    const settle = (result) => {
      if (settled) return
      settled = true
      if (timeout) clearTimeout(timeout)
      signal?.removeEventListener?.('abort', onAbort)
      resolveRun({ stdout, stderr, output: [stdout, stderr].filter(Boolean).join('\n'), outputBytes, outputTruncated, ...result })
    }

    const appendOutput = (chunk, target) => {
      if (outputTruncated) return target
      const remaining = MAX_LSP_OUTPUT_BYTES - outputBytes
      if (chunk.length > remaining) {
        outputTruncated = true
        outputBytes = MAX_LSP_OUTPUT_BYTES
        try { child?.kill('SIGTERM') } catch {}
        return target + chunk.subarray(0, Math.max(remaining, 0)).toString('utf-8')
      }
      outputBytes += chunk.length
      return target + chunk.toString('utf-8')
    }

    const onAbort = () => {
      try { child?.kill('SIGTERM') } catch {}
      settle({ isError: true, aborted: true })
    }

    if (signal?.aborted) {
      settle({ isError: true, aborted: true })
      return
    }

    try {
      child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      settle({ isError: true, startError: err })
      return
    }

    child.stdout?.on('data', chunk => { stdout = appendOutput(chunk, stdout) })
    child.stderr?.on('data', chunk => { stderr = appendOutput(chunk, stderr) })
    child.on('error', err => settle({ isError: true, startError: err }))
    child.on('close', code => settle({ exitCode: code, isError: code !== 0 || outputTruncated }))
    signal?.addEventListener?.('abort', onAbort, { once: true })
    timeout = setTimeout(() => {
      try { child?.kill('SIGTERM') } catch {}
      settle({ isError: true, timedOut: true })
    }, timeoutMs)
  })
}

function formatCommandError(command, result) {
  return {
    output: `LSP error from ${command}: ${result.stderr.trim()}`,
    isError: true,
    metadata: { exitCode: result.exitCode, outputTruncated: result.outputTruncated },
  }
}

function commandMetadata(filePath, result) {
  return {
    filePath,
    exitCode: result.exitCode,
    timedOut: result.timedOut || false,
    aborted: result.aborted || false,
    outputTruncated: result.outputTruncated || false,
    outputBytes: result.outputBytes,
    maxOutputBytes: MAX_LSP_OUTPUT_BYTES,
  }
}

function abortedLspResult(filePath, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `LSP aborted: ${detail}`,
    isError: true,
    metadata: { filePath, aborted: true },
  }
}
