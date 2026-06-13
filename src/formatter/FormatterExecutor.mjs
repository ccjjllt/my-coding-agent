// ============================================================
// FormatterExecutor �?格式化工具执行器
// 在文件写�?编辑后运行格式化工具
// ============================================================

import { spawnSync } from 'child_process'

/**
 * 格式化执行器
 * - 根据文件扩展名查找格式化工具
 * - 执行格式化命
   * - 处理 $FILE 占位�? */
export class FormatterExecutor {
  /**
   * @param {object} options
   * @param {object} options.registry - 格式化工具注册表
   * @param {string} [options.cwd] - 工作目录
   * @param {number} [options.timeout] - 超时时间 (ms)
   */
  constructor(options = {}) {
    this.registry = options.registry
    this.cwd = options.cwd || process.cwd()
    this.timeout = options.timeout || 30000
  }

  /**
   * 格式化文
   * @param {string} filePath - 文件路径
   * @param {object} [options] - 选项
   * @returns {Promise<{ success: boolean, formatter: string, error?: string }>}
   */
  async format(filePath, options = {}) {
    const formatter = this.registry.findFirstByExtension(filePath)
    if (!formatter) {
      return { success: false, formatter: 'none', error: 'No formatter found for this file type' }
    }

    return this._runFormatter(formatter, filePath, options)
  }

  /**
   * 使用指定的格式化工具格式化文
   * @param {string} formatterName - 工具名称
   * @param {string} filePath - 文件路径
   * @param {object} [options] - 选项
   * @returns {Promise<{ success: boolean, formatter: string, error?: string }>}
   */
  async formatWith(formatterName, filePath, options = {}) {
    const formatter = this.registry.get(formatterName)
    if (!formatter) {
      return { success: false, formatter: formatterName, error: `Formatter "${formatterName}" not found` }
    }

    if (formatter.disabled) {
      return { success: false, formatter: formatterName, error: `Formatter "${formatterName}" is disabled` }
    }

    return this._runFormatter(formatter, filePath, options)
  }

  /**
   * 批量格式化多个文
   * @param {string[]} filePaths - 文件路径列表
   * @param {object} [options] - 选项
   * @returns {Promise<Array>} 结果列表
   */
  async formatMany(filePaths, options = {}) {
    const results = []
    for (const filePath of filePaths) {
      const result = await this.format(filePath, options)
      results.push({ filePath, ...result })
    }
    return results
  }

  /**
   * 执行格式化工
   * @private
   */
  async _runFormatter(formatter, filePath, options = {}) {
    try {
      // 构建命令
      const command = this._buildCommand(formatter, filePath)

      // 执行命令
      const result = this._exec(command, {
        cwd: options.cwd || this.cwd,
        timeout: options.timeout || this.timeout,
        env: { ...process.env, ...formatter.environment },
      })

      if (result.exitCode !== 0) {
        return {
          success: false,
          formatter: formatter.name,
          error: result.stderr || `Formatter exited with code ${result.exitCode}`,
        }
      }

      return { success: true, formatter: formatter.name }
    } catch (err) {
      return {
        success: false,
        formatter: formatter.name,
        error: err.message,
      }
    }
  }

  /**
   * 构建命令
   * @private
   */
  _buildCommand(formatter, filePath) {
    // 替换 $FILE 占位�
    return formatter.command.map(arg => {
      if (arg === '$FILE') return filePath
      return arg
    })
  }

  /**
   * 执行命令
   * @private
   */
  _exec(command, options = {}) {
    try {
      const [cmd, ...args] = command
      let result = spawnSync(cmd, args, {
        cwd: options.cwd || this.cwd,
        timeout: options.timeout || this.timeout,
        env: options.env || process.env,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      if (result.error?.code === 'ENOENT' && process.platform === 'win32') {
        if (!this._canShellFallback(command)) {
          throw new Error('Formatter command could not be started safely without shell fallback')
        }
        result = spawnSync(this._quoteForShell(command), [], {
          cwd: options.cwd || this.cwd,
          timeout: options.timeout || this.timeout,
          env: options.env || process.env,
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: true,
        })
      }

      if (result.error) throw result.error

      return {
        stdout: result.stdout || '',
        stderr: result.stderr || '',
        exitCode: result.status ?? 0,
      }
    } catch (err) {
      return {
        stdout: err.stdout || '',
        stderr: err.stderr || err.message,
        exitCode: err.status || 1,
      }
    }
  }

  _quoteForShell(command) {
    return command.map(arg => {
      const text = String(arg)
      if (!/[\s"&|<>^]/.test(text)) return text
      return `"${text.replace(/"/g, '\\"')}"`
    }).join(' ')
  }

  _canShellFallback(command) {
    return command.every(arg => !/[\r\n&|<>^%]/.test(String(arg)))
  }

  /**
   * 获取格式化建
   * @param {string} filePath - 文件路径
   * @returns {object[]} 建议列表
   */
  getSuggestions(filePath) {
    const formatters = this.registry.findByExtension(filePath)
    return formatters.map(f => ({
      name: f.name,
      command: f.command.join(' '),
      disabled: f.disabled,
    }))
  }

  /**
   * 检查文件是否支持格式化
   * @param {string} filePath - 文件路径
   * @returns {boolean}
   */
  isFormattable(filePath) {
    return this.registry.findByExtension(filePath).length > 0
  }
}
