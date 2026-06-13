import { spawn } from 'child_process'
import { resolve } from 'path'
import { pathInWorkingPath, resolveSymlinks } from '../permissions/filesystem.mjs'

export const MAX_GIT_DIFF_BYTES = 1024 * 1024

export async function runGitDiff(cwd, filePath = '', options = {}) {
  const repoCwd = resolve(cwd || process.cwd())
  const args = ['diff', '--']
  const normalizedPath = String(filePath || '').trim()

  if (normalizedPath) {
    const target = resolve(repoCwd, normalizedPath)
    const realTarget = resolveSymlinks(target)
    if (!pathInWorkingPath(realTarget, repoCwd)) {
      return {
        stdout: '',
        stderr: 'Path is outside the workspace.',
        exitCode: 1,
        isError: true,
        metadata: { rejected: true, pathOutsideWorkspace: true },
      }
    }
    args.push(normalizedPath)
  }

  return spawnGit(args, { cwd: repoCwd, signal: options.signal, timeoutMs: options.timeoutMs || 30000 })
}

function spawnGit(args, { cwd, signal, timeoutMs }) {
  return new Promise((resolveResult) => {
    let child
    let settled = false
    let timedOut = false
    let truncated = false
    let stdout = Buffer.alloc(0)
    let stderr = Buffer.alloc(0)

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', abortHandler)
      resolveResult({ ...result, metadata: { ...(result.metadata || {}), truncated } })
    }

    const append = (current, chunk) => {
      if (current.length >= MAX_GIT_DIFF_BYTES) {
        truncated = true
        return current
      }
      const next = Buffer.concat([current, chunk])
      if (next.length <= MAX_GIT_DIFF_BYTES) return next
      truncated = true
      return next.subarray(0, MAX_GIT_DIFF_BYTES)
    }

    const abortHandler = () => {
      child?.kill('SIGTERM')
      finish({ stdout: stdout.toString('utf-8'), stderr: 'git diff aborted', exitCode: 1, isError: true, metadata: { aborted: true } })
    }

    const timer = setTimeout(() => {
      timedOut = true
      child?.kill('SIGTERM')
    }, timeoutMs)

    if (signal?.aborted) {
      clearTimeout(timer)
      return resolveResult({ stdout: '', stderr: 'git diff aborted', exitCode: 1, isError: true, metadata: { aborted: true } })
    }

    try {
      child = spawn('git', args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      clearTimeout(timer)
      return resolveResult({ stdout: '', stderr: err.message, exitCode: 1, isError: true, metadata: { startError: true } })
    }

    signal?.addEventListener?.('abort', abortHandler, { once: true })
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk) })
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk) })
    child.on('error', (err) => finish({ stdout: stdout.toString('utf-8'), stderr: err.message, exitCode: 1, isError: true, metadata: { startError: true } }))
    child.on('close', (code) => {
      if (timedOut) {
        return finish({ stdout: stdout.toString('utf-8'), stderr: 'git diff timed out', exitCode: 1, isError: true, metadata: { timedOut: true } })
      }
      finish({
        stdout: stdout.toString('utf-8'),
        stderr: stderr.toString('utf-8'),
        exitCode: code || 0,
        isError: Boolean(code),
      })
    })
  })
}
