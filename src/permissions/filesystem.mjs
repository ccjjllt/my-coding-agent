// ============================================================
// 鏂囦欢绯荤粺娌欑 鈥?璺緞楠岃瘉銆佸嵄闄╂枃浠朵繚鎶?
// ============================================================

import { resolve, relative, normalize, sep, join, isAbsolute, dirname } from 'path'
import { existsSync, realpathSync } from 'fs'

// 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
// 鍗遍櫓鏂囦欢/鐩綍鍒楄〃锛堝鎵€鏈夋ā寮忓厤鐤級
// 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

/**
 * 涓嶅彲淇敼鐨勬枃浠?鈥?鍙鍒╃敤鎵ц浠绘剰浠ｇ爜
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
  '.chovy.json',
  '.npmrc',
  '.yarnrc',
  '.env',
  '.env.local',
  '.env.production',
]

/**
 * 涓嶅彲淇敼鐨勭洰褰?鈥?鐗堟湰鎺у埗鏍稿績銆両DE 璁剧疆
 */
export const DANGEROUS_DIRECTORIES = [
  '.git',
  '.vscode',
  '.idea',
  '.chovy',
  '.mypy_cache',
  '.pytest_cache',
  '__pycache__',
  'node_modules',
]

// 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
// 璺緞瀹夊叏妫€鏌?
// 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€

/**
 * 灏嗚矾寰勮浆涓?POSIX 椋庢牸锛堢粺涓€鐢?/锛?
 * @param {string} path
 * @returns {string}
 */
export function toPosixPath(path) {
  return path.replace(/\\/g, '/')
}

/**
 * 妫€鏌ヨ矾寰勬槸鍚﹀湪宸ヤ綔鐩綍鍐?
 * @param {string} path - 瑕佹鏌ョ殑璺緞
 * @param {string} workingPath - 宸ヤ綔鐩綍
 * @returns {boolean}
 */
export function pathInWorkingPath(path, workingPath) {
  const normalizedPath = normalize(resolve(path))
  const normalizedWork = normalize(resolve(workingPath))
  const rel = relative(normalizedWork, normalizedPath)

  // 濡傛灉鐩稿璺緞浠?.. 寮€澶达紝鍒欏湪宸ヤ綔鐩綍澶?
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * 瑙ｆ瀽绗﹀彿閾炬帴锛堥槻姝㈣蒋閾炬帴閫冮€革級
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
 * 妫€鏌ヨ矾寰勬槸鍚︿负鍗遍櫓鏂囦欢
 * @param {string} filePath
 * @returns {boolean}
 */
export function isDangerousFile(filePath) {
  const basename = filePath.split(/[/\\]/).pop() || ''
  return DANGEROUS_FILES.includes(basename)
}

/**
 * 妫€鏌ヨ矾寰勬槸鍚﹀湪鍗遍櫓鐩綍鍐?
 * @param {string} filePath
 * @returns {boolean}
 */
export function isInDangerousDirectory(filePath) {
  const parts = filePath.split(/[/\\]/)
  return parts.some(part => DANGEROUS_DIRECTORIES.includes(part))
}

/**
 * Windows 鐗瑰畾瀹夊叏妫€鏌?
 * 妫€鏌?NTFS 浜ゆ浛鏁版嵁娴併€?.3 鐭悕銆丏OS 璁惧鍚嶇瓑
 * @param {string} path
 * @returns {boolean} 鏄惁鏈夊彲鐤戞ā寮?
 */
export function hasSuspiciousWindowsPathPattern(path) {
  // NTFS 浜ゆ浛鏁版嵁娴? file.txt::$DATA
  if (/::\$DATA$/i.test(path)) return true

  // 8.3 鐭悕: GIT~1
  if (/~\d+/i.test(path.split(/[/\\]/).pop() || '')) return true

  // 闀胯矾寰勫墠缂€: \\?\C:\
  if (/^\\\\\?\\/i.test(path)) return true

  // 灏鹃殢鐐瑰拰绌烘牸: .git.
  const basename = path.split(/[/\\]/).pop() || ''
  if (basename !== basename.replace(/[. ]+$/, '')) return true

  // DOS 璁惧鍚?
  const dosDevices = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4',
    'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4',
    'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9']
  const nameNoExt = basename.split('.')[0].toUpperCase()
  if (dosDevices.includes(nameNoExt)) return true

  // 涓変釜鎴栨洿澶氳繛缁偣
  if (/\.{3,}/.test(path)) return true

  // UNC 璺緞
  if (/^\\\\/.test(path)) return true

  return false
}

/**
 * 瀹屾暣鐨勮矾寰勫畨鍏ㄦ鏌ワ紙鐢ㄤ簬鑷姩缂栬緫锛?
 * @param {string} path - 瑕佹鏌ョ殑璺緞
 * @param {string} [cwd] - 宸ヤ綔鐩綍
 * @returns {{safe: boolean, message?: string}}
 */
export function checkPathSafety(path, cwd) {
  const resolved = resolve(cwd || process.cwd(), path)

  // 1. 绗﹀彿閾炬帴瑙ｆ瀽
  const realPath = resolveSymlinks(resolved)
  if (!pathInWorkingPath(realPath, cwd || process.cwd())) {
    return { safe: false, message: 'Path resolves outside the workspace (symlink escape)' }
  }

  // 2. Windows 鐗瑰畾妫€鏌?
  if (process.platform === 'win32' && hasSuspiciousWindowsPathPattern(resolved)) {
    return { safe: false, message: 'Path contains a suspicious Windows pattern' }
  }

  // 3. 鍗遍櫓鏂囦欢妫€鏌?
  if (isDangerousFile(resolved)) {
    return { safe: false, message: `Refusing to modify protected file: ${path}` }
  }

  // 4. 鍗遍櫓鐩綍妫€鏌?
  if (isInDangerousDirectory(resolved)) {
    return { safe: false, message: `Refusing to modify protected directory: ${path}` }
  }

  return { safe: true }
}

/**
 * 妫€鏌ヨ矾寰勬槸鍚﹀湪鍏佽鐨勫伐浣滅洰褰曞唴
 * @param {string} path
 * @param {string[]} allowedDirs - 鍏佽鐨勭洰褰曞垪琛?
 * @returns {boolean}
 */
export function pathInAllowedDirectories(path, allowedDirs) {
  if (allowedDirs.length === 0) return true
  return allowedDirs.some(dir => pathInWorkingPath(path, dir))
}

/**
 * 鏍囧噯鍖栬矾寰勶紙澶у皬鍐欎笉鏁忔劅姣旇緝鐢級
 * @param {string} path
 * @returns {string}
 */
export function normalizeCaseForComparison(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path
}
