// ============================================================
// Bash cwd 沙箱（P1.5）
//
// 背景：dangerousPatterns.mjs 此前仅用正则匹配 `cd / `、`cd /;`、`cd /&&`
// 来挡 Bash 的 cwd 逃逸。这些模式极易绕过：`cd ..&&`、`pushd /`、
// `(cd /tmp)`、`cd   /`（多空格）、`cd $X` 等都不被命中。
//
// 本模块提供结构化检测：把命令切分为片段（按 &&/||/;/| 与子shell 边界），
// 识别每个含 cd/pushd/chdir 的片段，解析其目标路径，判断是否离开 cwd。
// 对无法静态解析的情况（变量展开、命令替换、子 shell）保守判定为"越界"，
// 让权限层要求确认——宁可误报，不可漏放。
//
// 设计目标：零依赖（纯 JS），只做 cwd 沙箱这一件事；与现有
// dangerousPatterns 的模式匹配互补（模式匹配管 rm -rf 等，沙箱管 cd 逃逸）。
// ============================================================

import { resolve, isAbsolute, relative, sep } from 'path'

/** 会改变当前工作目录的命令 */
const CD_COMMANDS = new Set(['cd', 'pushd', 'chdir'])

/**
 * 命令片段分隔符（正则）：把这些 token 当作片段边界。
 * 顺序无关，因为用 split 一次性切分。注意 `||` 必须在 `|` 之前匹配，
 * `&&` 是两字符。用捕获组保留分隔符，便于分析。
 */
const SEGMENT_SPLIT_RE = /(\|\||&&|;|\|)/

/**
 * 检测命令是否包含子 shell / 命令替换 / 管道到 shell。
 * 这些构造使得 cd 目标无法静态解析，保守判定为需要确认。
 */
function hasUnresolvableConstruct(command) {
  // 命令替换 $(...) 或反引号 `...`
  if (/\$\([^)]*\)/.test(command) || /`[^`]*`/.test(command)) return true
  // 子 shell (...)  —— 注意区分函数调用 foo()，这里只匹配以 ( 开头或 &&/( 形式
  if (/(?:^|[;&|]\s*)\([^)]/.test(command)) return true
  // 管道到 shell 解释器
  if (/\|\s*(?:bash|sh|zsh|fish|python|node|perl|ruby)\b/.test(command)) return true
  return false
}

/**
 * 把单个片段切分为 token（简易 shell 词法）。
 * 处理单引号、双引号、反斜杠转义。不支持 $var 展开（由上层判定）。
 */
function tokenize(segment) {
  const tokens = []
  let cur = ''
  let i = 0
  let inSingle = false
  let inDouble = false
  let hasToken = false

  while (i < segment.length) {
    const ch = segment[i]

    if (inSingle) {
      if (ch === "'") { inSingle = false }
      else { cur += ch }
    } else if (inDouble) {
      if (ch === '"' && segment[i - 1] !== '\\') { inDouble = false }
      else { cur += ch }
    } else {
      if (ch === '\\') {
        // 转义下一字符
        cur += segment[i + 1] || ''
        i += 1
        hasToken = true
      } else if (ch === "'") {
        inSingle = true
        hasToken = true
      } else if (ch === '"') {
        inDouble = true
        hasToken = true
      } else if (/\s/.test(ch)) {
        if (hasToken) { tokens.push(cur); cur = ''; hasToken = false }
      } else {
        cur += ch
        hasToken = true
      }
    }
    i += 1
  }
  if (hasToken) tokens.push(cur)
  return tokens
}

/**
 * 从片段中提取 cd 类命令的目标路径参数。
 * 处理 `cd -- path`、`cd -L/-P path`、`pushd path` 等变体。
 * 返回 { target: string|null, isVar: boolean }
 *   - target: 解析出的目标路径字面量（null 表示无显式参数或纯变量）
 *   - isVar: 目标是否为变量展开（$X / ${X}），无法静态解析
 */
function extractCdTarget(segment) {
  const tokens = tokenize(segment)
  if (tokens.length === 0) return { target: null, isVar: false }

  // 第一个 token 是命令名（可能是 cd/pushd/chdir）
  const cmd = tokens[0]
  if (!CD_COMMANDS.has(cmd)) return { target: null, isVar: false }

  // 跳过选项参数（--、-L、-P 等）
  let idx = 1
  while (idx < tokens.length && tokens[idx].startsWith('-') && tokens[idx] !== '-' && tokens[idx] !== '--') {
    idx++
  }
  // 跳过 `--`
  if (idx < tokens.length && tokens[idx] === '--') idx++

  if (idx >= tokens.length) {
    // 无参数 cd：回到 HOME，这通常离开 cwd → 需确认
    return { target: null, isVar: false, noArg: true }
  }

  const raw = tokens[idx]
  // 变量展开：$X / ${X} —— 无法静态判断目标，保守标记
  if (/^\$\{?\w+\}?$/.test(raw) || raw.includes('$')) {
    return { target: null, isVar: true }
  }

  return { target: raw, isVar: false }
}

/**
 * 判断目标路径是否在 cwd 之内（或就是 cwd 本身）。
 * 支持相对路径（相对 cwd 解析）与绝对路径。
 * @returns {boolean} true = 安全（在 cwd 内）；false = 越界
 */
function isWithinCwd(targetPath, cwd) {
  // 解析目标：相对路径相对 cwd，绝对路径直接用
  const resolved = isAbsolute(targetPath)
    ? targetPath
    : resolve(cwd, targetPath)

  const rel = relative(cwd, resolved)
  // relative 返回空串 = 同一目录；不以 '..' 开头 = 在 cwd 内
  if (rel === '') return true
  // Windows: relative 可能用反斜杠；统一判断
  const parts = rel.split(/[\\/]/)
  return !parts.some(p => p === '..')
}

/**
 * 主入口：检测命令是否会离开 cwd。
 *
 * @param {string} command - 完整 bash 命令
 * @param {string} cwd - 当前工作目录
 * @returns {{
 *   escapes: boolean,
 *   reason?: string,
 *   category?: 'absolute_escape'|'parent_escape'|'subshell'|'variable'|'no_arg',
 *   segment?: string,
 * }}
 */
export function detectCwdEscape(command, cwd) {
  if (!command || typeof command !== 'string') return { escapes: false }
  const cmd = command.trim()
  if (!cmd) return { escapes: false }

  // 1. 先整体检查不可解析的构造（命令替换、子 shell、管道到 shell）
  //    这些构造里的 cd 无法静态验证目标，保守判定为需要确认。
  //    但仅在确实含 cd 类命令时才触发，避免对普通 $(...) 命令误报。
  if (hasUnresolvableConstruct(cmd)) {
    // 仅当命令中确实出现 cd/pushd/chdir 时才判定逃逸
    if (/\b(?:cd|pushd|chdir)\b/.test(cmd)) {
      return {
        escapes: true,
        reason: 'command contains cd/pushd/chdir within command substitution, subshell, or pipe-to-shell; target cannot be statically verified',
        category: 'subshell',
        segment: cmd,
      }
    }
  }

  // 2. 切分片段，逐段检查 cd 目标
  const segments = cmd.split(SEGMENT_SPLIT_RE)
  for (const seg of segments) {
    const trimmed = seg.trim()
    if (!trimmed || SEGMENT_SPLIT_RE.test(trimmed)) continue // 跳过分隔符与空段

    // 检查片段是否以 cd 类命令开头
    if (!/^(?:cd|pushd|chdir)\b/.test(trimmed)) continue

    const { target, isVar, noArg } = extractCdTarget(trimmed)

    if (noArg) {
      // 裸 cd/pushd 无参数：cd 回 HOME，pushd 切换栈顶——都可能离开 cwd
      return {
        escapes: true,
        reason: `bare '${trimmed.split(/\s/)[0]}' with no argument may leave the working directory`,
        category: 'no_arg',
        segment: trimmed,
      }
    }

    if (isVar) {
      // cd $VAR —— 无法静态判断目标
      return {
        escapes: true,
        reason: `'${trimmed}' uses a variable as cd target; cannot verify it stays within the working directory`,
        category: 'variable',
        segment: trimmed,
      }
    }

    if (target !== null) {
      // 解析出字面量目标，判断是否在 cwd 内
      // 特殊目标：`cd -`（回到上一个目录）必离开 cwd
      if (target === '-') {
        return {
          escapes: true,
          reason: "'cd -' returns to a previous directory that may be outside the working directory",
          category: 'parent_escape',
          segment: trimmed,
        }
      }
      if (!isWithinCwd(target, cwd)) {
        const kind = isAbsolute(target) ? 'absolute_escape' : 'parent_escape'
        return {
          escapes: true,
          reason: `command '${trimmed}' targets a path outside the working directory (${target})`,
          category: kind,
          segment: trimmed,
        }
      }
    }
  }

  return { escapes: false }
}

/**
 * 便捷封装：判断命令是否应被 cwd 沙箱拦截。
 * @returns {boolean}
 */
export function wouldLeaveCwd(command, cwd) {
  return detectCwdEscape(command, cwd).escapes
}
