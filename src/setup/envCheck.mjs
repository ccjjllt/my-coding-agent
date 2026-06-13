import { accessSync, constants } from 'fs'
import { runGitSync } from '../git/syncGit.mjs'
import { NODE_MIN_MAJOR } from '../version.mjs'

/**
 * 检查 Node.js 版本。
 * @param {string} [version]
 * @returns {{ok: boolean, version?: string, error?: string}}
 */
export function checkNodeVersion(version = process.version) {
  const major = parseInt(String(version).replace(/^v/, '').split('.')[0], 10)

  if (!Number.isFinite(major) || major < NODE_MIN_MAJOR) {
    return {
      ok: false,
      version,
      error: `Node.js >=${NODE_MIN_MAJOR} required, got ${version}`,
    }
  }

  return { ok: true, version }
}

/**
 * 检查 Git 是否可用。
 * @returns {{ok: boolean, version?: string, error?: string}}
 */
export function checkGit() {
  const result = runGitSync(['--version'], { timeout: 5000 })
  if (!result.error) return { ok: true, version: result.stdout }
  return { ok: false, error: 'Git not found' }
}

/**
 * 检查当前目录是否为 Git 仓库。
 * @param {string} cwd
 * @returns {boolean}
 */
export function isGitRepo(cwd, options = {}) {
  const run = options.runGitSync || runGitSync
  const result = run(['rev-parse', '--is-inside-work-tree'], { cwd, timeout: 5000 })
  return !result.error
}

function gitInfoFailure(command, cwd, result) {
  const message = result?.stderr || result?.error?.message || `git ${command.join(' ')} failed`
  return {
    cwd,
    command: `git ${command.join(' ')}`,
    status: result?.status,
    signal: result?.signal,
    error: message,
  }
}

/**
 * 获取 Git 信息。
 * @param {string} cwd
 * @returns {{branch?: string, commitHash?: string, isClean?: boolean, remoteUrl?: string}}
 */
export function getGitInfo(cwd, options = {}) {
  const run = options.runGitSync || runGitSync
  if (!isGitRepo(cwd, { runGitSync: run })) return {}

  const opts = { cwd, timeout: 5000 }

  try {
    const branchCommand = ['rev-parse', '--abbrev-ref', 'HEAD']
    const commitCommand = ['rev-parse', '--short', 'HEAD']
    const statusCommand = ['status', '--porcelain']
    const branchResult = run(branchCommand, opts)
    const commitResult = run(commitCommand, opts)
    const statusResult = run(statusCommand, opts)
    if (branchResult.error) return gitInfoFailure(branchCommand, cwd, branchResult)
    if (commitResult.error) return gitInfoFailure(commitCommand, cwd, commitResult)
    if (statusResult.error) return gitInfoFailure(statusCommand, cwd, statusResult)

    const branch = branchResult.stdout
    const commitHash = commitResult.stdout
    const isClean = statusResult.stdout.length === 0

    let remoteUrl
    try {
      const remoteResult = run(['remote', 'get-url', 'origin'], opts)
      if (!remoteResult.error) remoteUrl = remoteResult.stdout
    } catch {
      // 没有 remote。
    }

    return { branch, commitHash, isClean, remoteUrl }
  } catch (err) {
    return { cwd, error: err?.message || String(err) }
  }
}

/**
 * 检查目录权限。
 * @param {string} cwd
 * @returns {{readable: boolean, writable: boolean}}
 */
export function checkDirectoryPermissions(cwd) {
  let readable = false
  let writable = false

  try {
    accessSync(cwd, constants.R_OK)
    readable = true
  } catch {}

  try {
    accessSync(cwd, constants.W_OK)
    writable = true
  } catch {}

  return { readable, writable }
}

/**
 * 运行所有环境检查。
 * @param {string} cwd
 * @returns {{ok: boolean, checks: object}}
 */
export function runAllChecks(cwd) {
  const checks = {
    node: checkNodeVersion(),
    git: checkGit(),
    gitRepo: isGitRepo(cwd),
    gitInfo: getGitInfo(cwd),
    permissions: checkDirectoryPermissions(cwd),
  }

  const ok = checks.node.ok && checks.git.ok && checks.permissions.readable

  return { ok, checks }
}
