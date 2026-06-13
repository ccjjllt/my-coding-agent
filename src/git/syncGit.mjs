import { spawnSync } from 'child_process'

export const MAX_SYNC_GIT_OUTPUT_BYTES = 1024 * 1024

export function runGitSync(args, options = {}) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) {
    return { stdout: '', stderr: 'Git arguments must be an array of strings', status: 1, error: true }
  }

  const result = spawnSync('git', args, {
    cwd: options.cwd || process.cwd(),
    timeout: options.timeout || 5000,
    maxBuffer: options.maxOutputBytes || MAX_SYNC_GIT_OUTPUT_BYTES,
    encoding: 'utf-8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const stdout = String(result.stdout || '').trim()
  const stderr = String(result.stderr || result.error?.message || '').trim()
  return {
    stdout,
    stderr,
    status: result.status ?? (result.error ? 1 : 0),
    signal: result.signal,
    error: result.error || (result.status ? new Error(stderr || `git exited with code ${result.status}`) : null),
  }
}
