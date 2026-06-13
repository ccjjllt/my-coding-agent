// ============================================================
// Proactive �?主动式代理功�?//
// 功能�?// - 自动建议（基于上下文�?// - 智能操作推荐
// - 后台任务管理
// - 预测性操�?// ============================================================

import { EventEmitter } from 'events'
import { join } from 'path'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { resolveShellCommand } from '../tools/BashTool.mjs'

export const MAX_PROACTIVE_TASK_OUTPUT_BYTES = 200 * 1024
export const DEFAULT_PROACTIVE_TASK_TIMEOUT_MS = 30_000

function trimToByteLimit(text, maxBytes) {
  let used = 0
  let out = ''
  for (const ch of text) {
    const bytes = Buffer.byteLength(ch, 'utf8')
    if (used + bytes > maxBytes) break
    out += ch
    used += bytes
  }
  return { text: out, bytes: used }
}

/**
 * @typedef {Object} ProactiveSuggestion
 * @property {string} id - 建议 ID
 * @property {string} type - 建议类型
 * @property {string} title - 标题
 * @property {string} description - 描述
 * @property {string} command - 建议执行的命
   * @property {number} priority - 优先�?(1-10)
 * @property {string} reason - 推荐原因
 */

/**
 * @typedef {Object} BackgroundTask
 * @property {string} id - 任务 ID
 * @property {string} name - 任务
   * @property {string} command - 命令
 * @property {'running'|'completed'|'failed'} status - 状
   * @property {number} startTime - 开始时
   * @property {number} [endTime] - 结束时间
 * @property {string} [output] - 输出
 */

/**
 * 主动式代理管理器
 */
export class ProactiveAgent extends EventEmitter {
  constructor(options = {}) {
    super()
    this.cwd = options.cwd || process.cwd()
    this.taskTimeoutMs = Number.isFinite(options.taskTimeoutMs) ? Math.max(1, options.taskTimeoutMs) : DEFAULT_PROACTIVE_TASK_TIMEOUT_MS
    this.maxTaskOutputBytes = Number.isFinite(options.maxTaskOutputBytes) ? Math.max(1, options.maxTaskOutputBytes) : MAX_PROACTIVE_TASK_OUTPUT_BYTES
    this.suggestions = []
    this.backgroundTasks = new Map()
    this._taskProcesses = new Map()
    this._suggestionRules = []
    this._taskQueue = []
    this._maxConcurrent = options.maxConcurrent || 3
  }

  // ================================================================
  // 建议系统
  // ================================================================

  /**
   * 生成建议
   */
  generateSuggestions(context) {
    const suggestions = []

    // 1. 测试建议
    if (context.hasTests && !context.testsRan) {
      suggestions.push(this._createSuggestion({
        type: 'test',
        title: 'Run tests',
        description: 'Run the test suite to verify changes',
        command: this._detectTestCommand(context),
        priority: 8,
        reason: 'Tests available but not yet run',
      }))
    }

    // 2. 构建建议
    if (context.hasBuildScript && !context.buildRan) {
      suggestions.push(this._createSuggestion({
        type: 'build',
        title: 'Build project',
        description: 'Run the build script to check for errors',
        command: this._detectBuildCommand(context),
        priority: 7,
        reason: 'Build script available',
      }))
    }

    // 3. Lint 建议
    if (context.hasLintConfig) {
      suggestions.push(this._createSuggestion({
        type: 'lint',
        title: 'Run linter',
        description: 'Check code style and quality',
        command: this._detectLintCommand(context),
        priority: 6,
        reason: 'Lint configuration found',
      }))
    }

    // 4. Git 建议
    if (context.gitStatus?.modified?.length > 0) {
      suggestions.push(this._createSuggestion({
        type: 'git',
        title: 'Commit changes',
        description: `You have ${context.gitStatus.modified.length} modified files`,
        command: 'git add -A && git commit',
        priority: 5,
        reason: 'Uncommitted changes detected',
      }))
    }

    // 5. 类型检查建�
    if (context.hasTypeScript && !context.typesRan) {
      suggestions.push(this._createSuggestion({
        type: 'typecheck',
        title: 'Run type check',
        description: 'Check for TypeScript errors',
        command: this._detectTypeCheckCommand(context),
        priority: 7,
        reason: 'TypeScript project without recent type check',
      }))
    }

    // 6. 依赖安装建议
    if (context.hasPackageJson && context.nodeModulesMissing) {
      suggestions.push(this._createSuggestion({
        type: 'install',
        title: 'Install dependencies',
        description: 'node_modules is missing or outdated',
        command: this._detectInstallCommand(context),
        priority: 9,
        reason: 'Dependencies need to be installed',
      }))
    }

    // 7. 文档生成建议
    if (context.hasSourceFiles && !context.hasDocumentation) {
      suggestions.push(this._createSuggestion({
        type: 'docs',
        title: 'Generate documentation',
        description: 'Create or update project documentation',
        command: 'npm run docs',
        priority: 3,
        reason: 'No documentation found',
      }))
    }

    // 按优先级排序
    suggestions.sort((a, b) => b.priority - a.priority)

    this.suggestions = suggestions
    this.emit('suggestions', suggestions)

    return suggestions
  }

  /**
   * 应用建议
   */
  applySuggestion(suggestionId) {
    const suggestion = this.suggestions.find(s => s.id === suggestionId)
    if (!suggestion) return null

    this.emit('apply', suggestion)
    return suggestion
  }

  /**
   * 忽略建议
   */
  dismissSuggestion(suggestionId) {
    this.suggestions = this.suggestions.filter(s => s.id !== suggestionId)
    this.emit('dismiss', suggestionId)
  }

  // ================================================================
  // 后台任务管理
  // ================================================================

  /**
   * 启动后台任务
   */
  startBackgroundTask(name, command) {
    if (typeof command !== 'string' || command.trim() === '' || command.includes('\0')) {
      throw new Error('Background task command must be a non-empty string without NUL bytes')
    }

    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

    const task = {
      id,
      name,
      command,
      status: 'running',
      startTime: Date.now(),
      output: '',
      outputBytes: 0,
      outputTruncated: false,
      timedOut: false,
    }

    this.backgroundTasks.set(id, task)
    this.emit('task:start', task)

    // 启动进程
    const shell = resolveShellCommand(command)
    task.shell = shell.name
    const child = spawn(shell.file, shell.args, {
      cwd: existsSync(this.cwd) ? this.cwd : process.cwd(),
      env: { ...process.env, FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let settled = false
    let timeoutTimer = null
    let cancellationRequested = false
    let timeoutRequested = false

    const finish = (status, extra = {}) => {
      if (settled) return
      settled = true
      if (timeoutTimer) clearTimeout(timeoutTimer)
      this._taskProcesses.delete(id)
      task.status = status
      task.endTime = Date.now()
      Object.assign(task, extra)
      this.emit(status === 'cancelled' ? 'task:cancel' : 'task:complete', task)
    }

    this._taskProcesses.set(id, {
      child,
      cancel: () => {
        cancellationRequested = true
        try { child.kill('SIGTERM') } catch {}
        setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
        }, 1000).unref?.()
      },
    })

    const appendOutput = (data) => {
      if (task.outputTruncated) return ''
      const text = data.toString()
      const bytes = Buffer.byteLength(text, 'utf8')
      const remaining = this.maxTaskOutputBytes - task.outputBytes
      if (bytes <= remaining) {
        task.output += text
        task.outputBytes += bytes
        return text
      }

      task.outputTruncated = true
      let emitted = ''
      if (remaining > 0) {
        const trimmed = trimToByteLimit(text, remaining)
        task.output += trimmed.text
        task.outputBytes += trimmed.bytes
        emitted = trimmed.text
      }
      task.output += `\n[Output truncated after ${this.maxTaskOutputBytes} bytes]`
      return emitted
    }

    const stopForOutputLimit = () => {
      if (settled) return
      try { child.kill('SIGTERM') } catch {}
    }

    child.stdout.on('data', (data) => {
      const emitted = appendOutput(data)
      if (emitted) this.emit('task:output', { id, data: emitted })
      if (task.outputTruncated) stopForOutputLimit()
    })

    child.stderr.on('data', (data) => {
      const emitted = appendOutput(data)
      if (emitted) this.emit('task:output', { id, data: emitted })
      if (task.outputTruncated) stopForOutputLimit()
    })

    child.on('close', (code) => {
      if (cancellationRequested) {
        finish('cancelled', { cancelled: true })
        return
      }
      if (timeoutRequested) {
        finish('failed', { timedOut: true, exitCode: -1 })
        return
      }
      if (task.outputTruncated) {
        finish('failed', { outputTruncated: true, exitCode: -1 })
        return
      }
      finish(code === 0 ? 'completed' : 'failed', { exitCode: code })
    })

    child.on('error', (err) => {
      task.output += `\nError: ${err.message}`
      finish('failed', { error: err.message })
      this.emit('task:error', { id, error: err })
    })

    timeoutTimer = setTimeout(() => {
      if (settled) return
      timeoutRequested = true
      task.timedOut = true
      task.output += `\n[Timed out after ${this.taskTimeoutMs}ms]`
      try { child.kill('SIGTERM') } catch {}
    }, this.taskTimeoutMs)

    return id
  }

  /**
   * 获取后台任务状�?   */
  getTaskStatus(taskId) {
    return this.backgroundTasks.get(taskId) || null
  }

  /**
   * 列出所有后台任�?   */
  listBackgroundTasks() {
    return Array.from(this.backgroundTasks.values())
  }

  /**
   * 取消后台任务
   */
  cancelTask(taskId) {
    const task = this.backgroundTasks.get(taskId)
    if (!task || task.status !== 'running') return false

    const running = this._taskProcesses.get(taskId)
    if (running) {
      running.cancel()
      return true
    }

    // 这里需要实际的进程句柄来杀死进�
    task.status = 'cancelled'
    task.cancelled = true
    task.endTime = Date.now()
    this.emit('task:cancel', task)

    return true
  }

  // ================================================================
  // 智能操作推荐
  // ================================================================

  /**
   * 分析上下文并推荐操作
   */
  analyzeAndRecommend(context) {
    const recommendations = []

    // 分析文件变更
    if (context.recentEdits?.length > 0) {
      const fileTypes = this._analyzeFileTypes(context.recentEdits)

      // 如果修改了测试文件，建议运行测试
      if (fileTypes.hasTest) {
        recommendations.push({
          type: 'action',
          action: 'run_tests',
          reason: 'Test files were modified',
          confidence: 0.9,
        })
      }

      // 如果修改了配置文件，建议重启
      if (fileTypes.hasConfig) {
        recommendations.push({
          type: 'action',
          action: 'restart_server',
          reason: 'Configuration files were modified',
          confidence: 0.8,
        })
      }

      // 如果修改了多个相关文件，建议提交
      if (context.recentEdits.length > 3) {
        recommendations.push({
          type: 'action',
          action: 'commit_changes',
          reason: `${context.recentEdits.length} files were recently modified`,
          confidence: 0.7,
        })
      }
    }

    // 分析错误日志
    if (context.recentErrors?.length > 0) {
      recommendations.push({
        type: 'action',
        action: 'review_errors',
        reason: `${context.recentErrors.length} errors detected`,
        confidence: 0.95,
      })
    }

    return recommendations
  }

  // ================================================================
  // 内部方法
  // ================================================================

  _createSuggestion(options) {
    return {
      id: `sug_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      ...options,
      createdAt: Date.now(),
    }
  }

  _detectTestCommand(context) {
    if (context.packageJson?.scripts?.test) {
      return 'npm test'
    }
    if (context.hasJest) return 'jest'
    if (context.hasVitest) return 'vitest'
    if (context.hasMocha) return 'mocha'
    if (context.hasPytest) return 'pytest'
    return 'npm test'
  }

  _detectBuildCommand(context) {
    if (context.packageJson?.scripts?.build) {
      return 'npm run build'
    }
    if (context.hasMakefile) return 'make'
    if (context.hasCargoToml) return 'cargo build'
    if (context.hasGoMod) return 'go build'
    return 'npm run build'
  }

  _detectLintCommand(context) {
    if (context.packageJson?.scripts?.lint) {
      return 'npm run lint'
    }
    if (context.hasEslint) return 'eslint .'
    if (context.hasPrettier) return 'prettier --check .'
    if (context.hasBiome) return 'biome check .'
    return 'npm run lint'
  }

  _detectTypeCheckCommand(context) {
    if (context.packageJson?.scripts?.typecheck) {
      return 'npm run typecheck'
    }
    if (context.packageJson?.scripts?.['type-check']) {
      return 'npm run type-check'
    }
    if (context.hasTsc) return 'tsc --noEmit'
    return 'npx tsc --noEmit'
  }

  _detectInstallCommand(context) {
    if (context.hasLockFile?.npm) return 'npm ci'
    if (context.hasLockFile?.yarn) return 'yarn install --frozen-lockfile'
    if (context.hasLockFile?.pnpm) return 'pnpm install --frozen-lockfile'
    if (context.hasLockFile?.bun) return 'bun install'
    return 'npm install'
  }

  _analyzeFileTypes(files) {
    const result = { hasTest: false, hasConfig: false, hasSource: false }

    for (const file of files) {
      if (file.includes('.test.') || file.includes('.spec.') || file.includes('__tests__')) {
        result.hasTest = true
      }
      if (file.includes('config') || file.includes('.rc') || file.includes('.config.')) {
        result.hasConfig = true
      }
      if (file.includes('.ts') || file.includes('.js') || file.includes('.py') || file.includes('.go')) {
        result.hasSource = true
      }
    }

    return result
  }
}

// ============================================================
// 单例导出
// ============================================================

let _instance = null

export function getProactiveAgent(options) {
  if (!_instance) {
    _instance = new ProactiveAgent(options)
  }
  return _instance
}

export function resetProactiveAgent() {
  _instance = null
}
