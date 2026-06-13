// ============================================================
// Git 模块 — 程序化 Git 操作
// ============================================================

import { spawn, spawnSync } from 'child_process'

export const MAX_GIT_RUN_OUTPUT_BYTES = 10 * 1024 * 1024

export class Git {
  constructor(cwd) {
    this.cwd = cwd
    this._gitExe = null
  }

  gitExe() {
    if (this._gitExe) return this._gitExe
    if (process.platform === 'win32') {
      try {
        const result = spawnSync('where', ['git'], { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] })
        if (result.status !== 0) throw new Error(result.stderr || 'where git failed')
        this._gitExe = result.stdout.trim().split('\n')[0].trim()
      } catch {
        this._gitExe = 'git'
      }
    } else {
      this._gitExe = 'git'
    }
    return this._gitExe
  }

  async run(args, options = {}) {
    const exe = this.gitExe()
    const cwd = options.cwd || this.cwd
    return runGitProcess(exe, args, {
      cwd,
      timeout: options.timeout || 30000,
      maxOutputBytes: options.maxOutputBytes || MAX_GIT_RUN_OUTPUT_BYTES,
    })
  }

  async isGitRepo(cwd) {
    const { error } = await this.run(['rev-parse', '--git-dir'], { cwd: cwd || this.cwd })
    return !error
  }

  async root(cwd) {
    const { stdout } = await this.run(['rev-parse', '--show-toplevel'], { cwd })
    return stdout || null
  }

  async branch(cwd) {
    const { stdout } = await this.run(['branch', '--show-current'], { cwd })
    return stdout || 'HEAD'
  }

  async defaultBranch(cwd) {
    for (const name of ['main', 'master', 'develop', 'dev']) {
      const { error } = await this.run(['rev-parse', '--verify', `refs/heads/${name}`], { cwd })
      if (!error) return name
    }
    return 'main'
  }

  async status() {
    const branch = await this.branch()
    const defaultBranch = await this.defaultBranch()
    const { stdout } = await this.run(['status', '--porcelain=v1'])
    const staged = []
    const modified = []
    const untracked = []
    const deleted = []

    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      const indexStatus = line[0]
      const workStatus = line[1]
      const path = line.substring(3).trim()

      if (indexStatus === '?' && workStatus === '?') {
        untracked.push(path)
      } else if (indexStatus === 'D' || workStatus === 'D') {
        deleted.push(path)
      } else if (indexStatus !== ' ' && indexStatus !== '?') {
        staged.push(path)
      } else if (workStatus !== ' ' && workStatus !== '?') {
        modified.push(path)
      }
    }

    return {
      branch,
      defaultBranch,
      staged,
      modified,
      untracked,
      deleted,
      isClean: staged.length === 0 && modified.length === 0 && untracked.length === 0 && deleted.length === 0,
    }
  }

  async diff(options = {}) {
    const args = ['diff', '--numstat']
    if (options.staged) args.push('--cached')
    const { stdout } = await this.run(args)
    const files = []
    let additions = 0
    let deletions = 0

    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      const [add, del, path] = line.split('\t')
      const a = parseInt(add) || 0
      const d = parseInt(del) || 0
      additions += a
      deletions += d
      files.push({ path, additions: a, deletions: d })
    }

    return { additions, deletions, files }
  }

  async commit(message, options = {}) {
    const args = ['commit', '-m', message]
    const { stdout, error } = await this.run(args)
    if (error) return { success: false, error: error.message }
    return { success: true, message: stdout }
  }

  async log(options = {}) {
    const count = options.count || 10
    const args = ['log', `-${count}`, '--format=%H|%s|%an|%ai']
    const { stdout } = await this.run(args)
    return stdout.split('\n').filter(Boolean).map(line => {
      const [hash, message, author, dateStr] = line.split('|')
      return { hash, message, author, date: new Date(dateStr) }
    })
  }

  async worktreeList() {
    const { stdout } = await this.run(['worktree', 'list', '--porcelain'])
    const worktrees = []
    let current = {}
    for (const line of stdout.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) worktrees.push(current)
        current = { path: line.substring(10) }
      } else if (line.startsWith('HEAD ')) {
        current.head = line.substring(5)
      } else if (line.startsWith('branch ')) {
        current.branch = line.substring(7)
      }
    }
    if (current.path) worktrees.push(current)
    return worktrees
  }

  async worktreeAdd(path, branch) {
    const args = ['worktree', 'add', path]
    if (branch) args.push('-b', branch)
    const { error } = await this.run(args)
    return { success: !error }
  }

  async worktreeRemove(path, force = false) {
    const args = ['worktree', 'remove', path]
    if (force) args.push('--force')
    const { error } = await this.run(args)
    return { success: !error }
  }
}

function runGitProcess(exe, args, options) {
  return new Promise((resolve) => {
    if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) {
      const error = new Error('Git arguments must be an array of strings')
      return resolve({ stdout: '', stderr: error.message, error })
    }

    let stdout = Buffer.alloc(0)
    let stderr = Buffer.alloc(0)
    let truncated = false
    let timedOut = false
    let settled = false
    let child

    const append = (current, chunk) => {
      if (current.length >= options.maxOutputBytes) {
        truncated = true
        return current
      }
      const next = Buffer.concat([current, chunk])
      if (next.length <= options.maxOutputBytes) return next
      truncated = true
      return next.subarray(0, options.maxOutputBytes)
    }

    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (truncated) result.truncated = true
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      child?.kill('SIGTERM')
    }, options.timeout)

    try {
      child = spawn(exe, args, { cwd: options.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      clearTimeout(timer)
      return resolve({ stdout: '', stderr: err.message, error: err })
    }

    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk) })
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk) })
    child.on('error', (err) => finish({ stdout: stdout.toString('utf-8').trim(), stderr: err.message, error: err }))
    child.on('close', (code) => {
      const out = stdout.toString('utf-8').trim()
      const errText = stderr.toString('utf-8').trim()
      if (timedOut) {
        const error = new Error(`git timed out after ${options.timeout}ms`)
        return finish({ stdout: out, stderr: errText || error.message, error })
      }
      if (code) {
        const error = new Error(errText || `git exited with code ${code}`)
        error.code = code
        return finish({ stdout: out, stderr: errText || error.message, error })
      }
      finish({ stdout: out, stderr: errText })
    })
  })
}

let _instance = null
export function getGit(cwd) {
  if (!_instance || (cwd && cwd !== _instance.cwd)) {
    _instance = new Git(cwd)
  }
  return _instance
}

export function createGit(cwd) {
  return new Git(cwd)
}
