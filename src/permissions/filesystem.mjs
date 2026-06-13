// ============================================================
// 文件系统沙箱 — 路径验证、危险文件保护
// ============================================================

import { resolve, relative, normalize, sep, join, isAbsolute, dirname } from 'path'
import { existsSync, realpathSync } from 'fs'

// ─────────────────────────────────────────────
// 危险文件/目录列表（对所有模式免疫）
// ─────────────────────────────────────────────

/**
 * 不可修改的文件 — 可被利用执行任意代码
 */
export const DANGEROUS_FILES = [
  '.gitconfig',
  '.gitmodules',
  '.bashrc',
  '.bash_profile',
  '.zshrc',
  '.zprofile',
  '.profile',
  '.ripgreprc',
  '.mcp.json',
  '.claude.json',
  '.npmrc',
  '.yarnrc',
  '.env',
  '.env.local',
  '.env.production',
]

/**
 * 不可修改的目录 — 版本控制核心、IDE 设置
 */
export const DANGEROUS_DIRECTORIES = [
  '.git',
  '.vscode',
  '.idea',
  '.claude',
  '.mypy_cache',
  '.pytest_cache',
  '__pycache__',
  'node_modules',
]

// ─────────────────────────────────────────────
// 路径安全检查
// ─────────────────────────────────────────────

/**
 * 将路径转为 POSIX 风格（统一用 /）
 * @param {string} path
 * @returns {string}
 */
export function toPosixPath(path) {
  return path.replace(/\\/g, '/')
}

/**
 * 检查路径是否在工作目录内
 * @param {string} path - 要检查的路径
 * @param {string} workingPath - 工作目录
 * @returns {boolean}
 */
export function pathInWorkingPath(path, workingPath) {
  const normalizedPath = normalize(resolve(path))
  const normalizedWork = normalize(resolve(workingPath))
  const rel = relative(normalizedWork, normalizedPath)

  // 如果相对路径以 .. 开头，则在工作目录外
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * 解析符号链接（防止软链接逃逸）
 * @param {string} path
 * @returns {string}
 */
export function resolveSymlinks(path) {
  const absolutePath = resolve(path)

  try {
    return realpathSync(absolutePath)
  } catch {
    let existing = absolutePath
    const missingParts = []

    while (!existsSync(existing)) {
      const parent = dirname(existing)
      if (parent === existing) return absolutePath
      missingParts.unshift(existing.split(/[/\\]/).pop() || '')
      existing = parent
    }

    try {
      return resolve(realpathSync(existing), ...missingParts)
    } catch {
      return absolutePath
    }
  }
}

/**
 * 检查路径是否为危险文件
 * @param {string} filePath
 * @returns {boolean}
 */
export function isDangerousFile(filePath) {
  const basename = filePath.split(/[/\\]/).pop() || ''
  return DANGEROUS_FILES.includes(basename)
}

/**
 * 检查路径是否在危险目录内
 * @param {string} filePath
 * @returns {boolean}
 */
export function isInDangerousDirectory(filePath) {
  const parts = filePath.split(/[/\\]/)
  return parts.some(part => DANGEROUS_DIRECTORIES.includes(part))
}

/**
 * Windows 特定安全检查
 * 检查 NTFS 交替数据流、8.3 短名、DOS 设备名等
 * @param {string} path
 * @returns {boolean} 是否有可疑模式
 */
export function hasSuspiciousWindowsPathPattern(path) {
  // NTFS 交替数据流: file.txt::$DATA
  if (/::\$DATA$/i.test(path)) return true

  // 8.3 短名: GIT~1
  if (/~\d+/i.test(path.split(/[/\\]/).pop() || '')) return true

  // 长路径前缀: \\?\C:\
  if (/^\\\\\?\\/i.test(path)) return true

  // 尾随点和空格: .git.
  const basename = path.split(/[/\\]/).pop() || ''
  if (basename !== basename.replace(/[. ]+$/, '')) return true

  // DOS 设备名
  const dosDevices = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4',
    'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4',
    'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9']
  const nameNoExt = basename.split('.')[0].toUpperCase()
  if (dosDevices.includes(nameNoExt)) return true

  // 三个或更多连续点
  if (/\.{3,}/.test(path)) return true

  // UNC 路径
  if (/^\\\\/.test(path)) return true

  return false
}

/**
 * 完整的路径安全检查（用于自动编辑）
 * @param {string} path - 要检查的路径
 * @param {string} [cwd] - 工作目录
 * @returns {{safe: boolean, message?: string}}
 */
export function checkPathSafety(path, cwd) {
  const resolved = resolve(cwd || process.cwd(), path)

  // 1. 符号链接解析
  const realPath = resolveSymlinks(resolved)
  if (!pathInWorkingPath(realPath, cwd || process.cwd())) {
    return { safe: false, message: 'Path resolves outside the workspace (symlink escape)' }
  }

  // 2. Windows 特定检查
  if (process.platform === 'win32' && hasSuspiciousWindowsPathPattern(resolved)) {
    return { safe: false, message: 'Path contains a suspicious Windows pattern' }
  }

  // 3. 危险文件检查
  if (isDangerousFile(resolved)) {
    return { safe: false, message: `Refusing to modify protected file: ${path}` }
  }

  // 4. 危险目录检查
  if (isInDangerousDirectory(resolved)) {
    return { safe: false, message: `Refusing to modify protected directory: ${path}` }
  }

  return { safe: true }
}

/**
 * 检查路径是否在允许的工作目录内
 * @param {string} path
 * @param {string[]} allowedDirs - 允许的目录列表
 * @returns {boolean}
 */
export function pathInAllowedDirectories(path, allowedDirs) {
  if (allowedDirs.length === 0) return true
  return allowedDirs.some(dir => pathInWorkingPath(path, dir))
}

/**
 * 标准化路径（大小写不敏感比较用）
 * @param {string} path
 * @returns {string}
 */
export function normalizeCaseForComparison(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path
}
