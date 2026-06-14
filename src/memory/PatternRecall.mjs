// ============================================================
// PatternRecall.mjs — 跨会话代码模式自动复用（创新功能）。
//
// 灵感：开发者在一个项目里反复解决相似问题（同样的错误处理结构、配置加载、
// 测试脚手架、日志封装）。LLM 每次都"重新发明轮子"，既慢又可能偏离项目既有约定。
// 本模块把"被验证过的代码模式"沉淀为可检索的记忆，跨会话自动建议给 LLM。
//
// 工作流：
//   1. extractPatterns(content, filePath) — 启发式抽取可复用代码模式
//      （错误处理、配置加载、导入组织、测试结构、类骨架、API 端点）。
//   2. storePattern(manager, pattern, projectPath) — 写入记忆，source='pattern'。
//   3. recallPatterns(manager, task, projectPath, {limit}) — FTS 召回相关模式。
//   4. buildPatternContext(task, cwd) — 拼成"建议复用模式"注入块，供 system prompt / 工具使用。
//
// 受 CHOVY_PATTERN_RECALL=0 关闭。
// ============================================================

import { join } from 'path'

export const PATTERN_CATEGORY = 'pattern'
export const PATTERN_SOURCE = 'pattern'

/**
 * 启发式抽取可复用代码模式。返回 [{kind, signature, snippet, filePath}]。
 * 只抽取"结构清晰、可复用"的片段，不抽业务逻辑。
 *
 * 识别的模式：
 *  - error-handling: try/catch 或 .catch() 块的结构
 *  - config-loader: 读取/校验配置的模式
 *  - import-block:  文件顶部的 import/require 组织
 *  - test-scaffold: describe/it/test 块骨架
 *  - class-skeleton: class 定义骨架
 *  - api-endpoint:  路由/端点定义
 */
export function extractPatterns(content, filePath = '') {
  const text = String(content || '')
  if (!text.trim()) return []
  const patterns = []
  const lines = text.split('\n')

  // error-handling: try { ... } catch (err) { ...处理... }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*try\s*\{/.test(line)) {
      // 找匹配的 catch
      let depth = 1
      let j = i + 1
      const block = [line]
      while (j < lines.length && depth > 0) {
        block.push(lines[j])
        for (const ch of lines[j]) {
          if (ch === '{') depth++
          else if (ch === '}') depth--
        }
        if (lines[j].includes('catch') && depth <= 0) break
        j++
        if (j - i > 40) break // 防止巨型 try 块
      }
      const snippet = block.join('\n')
      // 只保留有实质 catch 处理的（非空 catch）
      if (/catch\s*\(/.test(snippet) && /throw|return|console|log|emit|publish|notify|report|handle/i.test(snippet)) {
        patterns.push({ kind: 'error-handling', signature: summarize(snippet), snippet: truncate(snippet, 800), filePath })
      }
    }
  }

  // config-loader: 读取 env / 读 JSON 配置
  if (/process\.env\.|readFileSync\(.*config|JSON\.parse\(.*readFile|loadConfig|dotenv/.test(text)) {
    const idx = lines.findIndex(l => /process\.env\.|readFileSync\(.*config|JSON\.parse\(.*readFile|loadConfig|dotenv/.test(l))
    if (idx >= 0) {
      const snippet = lines.slice(Math.max(0, idx - 1), Math.min(lines.length, idx + 12)).join('\n')
      patterns.push({ kind: 'config-loader', signature: summarize(snippet), snippet: truncate(snippet, 800), filePath })
    }
  }

  // import-block: 顶部 import 区
  const importLines = lines.filter(l => /^\s*import\s+|^\s*const\s+\w+\s*=\s*require\(/.test(l))
  if (importLines.length >= 3) {
    patterns.push({ kind: 'import-block', signature: `${importLines.length} imports`, snippet: truncate(importLines.join('\n'), 600), filePath })
  }

  // test-scaffold: describe/it/test 块
  if (/\b(describe|it|test)\s*\(/.test(text)) {
    const m = /\b(describe|it|test)\s*\(\s*['"`]([^'"`]+)/.exec(text)
    if (m) {
      patterns.push({ kind: 'test-scaffold', signature: `${m[1]}("${m[2]}")`, snippet: truncate(extractBlock(text, m.index, 600), 600), filePath })
    }
  }

  // class-skeleton: class 定义
  const classMatch = /^\s*(export\s+)?class\s+(\w+)/m.exec(text)
  if (classMatch) {
    const className = classMatch[2]
    const block = extractBlock(text, classMatch.index, 700)
    patterns.push({ kind: 'class-skeleton', signature: `class ${className}`, snippet: truncate(block, 700), filePath })
  }

  // api-endpoint: 路由定义（Express/Koa/Fastify 风格）
  const routeMatch = /^\s*(app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`]([^'"`]+)/m.exec(text)
  if (routeMatch) {
    patterns.push({ kind: 'api-endpoint', signature: `${routeMatch[1]}.${routeMatch[2]}("${routeMatch[3]}")`, snippet: truncate(extractBlock(text, routeMatch.index, 600), 600), filePath })
  }

  // 去重（同 kind 只保留第一个）
  const seen = new Set()
  return patterns.filter(p => {
    if (seen.has(p.kind)) return false
    seen.add(p.kind)
    return true
  })
}

function summarize(snippet) {
  // 取首行非空内容作为签名
  const first = String(snippet || '').split('\n').map(l => l.trim()).find(Boolean) || ''
  return truncate(first.replace(/[{}]/g, '').trim(), 80)
}

function truncate(s, max) {
  const str = String(s || '')
  if (str.length <= max) return str
  return str.slice(0, max - 1) + '…'
}

function extractBlock(text, startIdx, maxLen) {
  // 从 startIdx 开始，提取到下一个顶层 } 或 maxLen
  let depth = 0
  let started = false
  const sub = text.slice(startIdx)
  let end = 0
  for (let i = 0; i < sub.length && i < maxLen * 2; i++) {
    const ch = sub[i]
    if (ch === '{') { depth++; started = true }
    else if (ch === '}') { depth-- }
    if (started && depth <= 0) { end = i + 1; break }
    end = i + 1
  }
  return sub.slice(0, Math.min(end, maxLen))
}

/**
 * 把抽取的模式写进记忆（source='pattern'）。
 * 返回写入的条数。
 */
export async function storePatterns(manager, patterns, projectPath = null) {
  if (!patterns || !patterns.length) return 0
  let n = 0
  for (const p of patterns) {
    const content = `[${p.kind}] ${p.signature}\n${p.snippet}`
    try {
      await manager.write({
        category: PATTERN_CATEGORY,
        content,
        scope: projectPath ? 'project' : 'global',
        projectPath,
        source: PATTERN_SOURCE,
      })
      n++
    } catch {
      // 单条失败不影响其他
    }
  }
  return n
}

/**
 * 召回与当前任务相关的代码模式（FTS）。
 * 任务描述经关键词提取（去停用词、拆驼峰），按 token 做 OR 合并召回——
 * 避免 FTS5 默认 AND 把"任务含多个相关词但每条模式只命中其中部分"的情况漏召回。
 * 命中越多 token 的模式排序越靠前。
 */
export async function recallPatterns(manager, task, projectPath = null, { limit = 5 } = {}) {
  const keywords = extractKeywords(task)
  if (!keywords) return []
  const tokens = keywords.split(' ')
  if (!tokens.length) return []
  try {
    // 对每个 token 单独 FTS 查询，按出现频次合并去重。
    const scored = new Map() // id -> {row, score}
    for (const tok of tokens) {
      const results = await manager.search(tok, { category: PATTERN_CATEGORY, limit: limit * 2 })
      for (const r of results) {
        if (r.source !== PATTERN_SOURCE && r.source != null) continue
        const existing = scored.get(r.id)
        if (existing) existing.score++
        else scored.set(r.id, { row: r, score: 1 })
      }
    }
    return [...scored.values()]
      .sort((a, b) => b.score - a.score || (b.row.accessCount || 0) - (a.row.accessCount || 0))
      .slice(0, limit)
      .map(e => e.row)
  } catch {
    return []
  }
}

const STOPWORDS = new Set(['a', 'an', 'the', 'to', 'for', 'and', 'or', 'of', 'in', 'on', 'at', 'by', 'with', 'add', 'new', 'create', 'make', 'build', 'implement', 'write', 'do', 'is', 'are', 'this', 'that', 'it', 'i', 'you', 'we', 'my', 'code', 'function', 'method'])

function extractKeywords(task) {
  const text = String(task || '')
  // 提取词、技术标识符（驼峰/连字符/下划线词）、去停用词
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/i)
    .filter(Boolean)
    .flatMap(t => t.split(/(?=[A-Z])/)) // 拆驼峰
    .map(t => t.toLowerCase())
    .filter(t => t.length >= 3 && !STOPWORDS.has(t))
  const unique = [...new Set(tokens)]
  return unique.slice(0, 6).join(' ')
}

/**
 * 构造"建议复用模式"注入块文本（供 system prompt 注入或工具直接返回）。
 * 无匹配模式时返回空串。
 */
export async function buildPatternContext(task, cwd, { limit = 3 } = {}) {
  if (process.env.CHOVY_PATTERN_RECALL === '0') return ''
  if (!task || String(task).trim().length < 3) return ''
  try {
    const { getMemoryManager } = await import('./sharedManager.mjs')
    const baseDir = join(cwd, '.chovy', 'memory')
    const manager = getMemoryManager(baseDir)
    const patterns = await recallPatterns(manager, task, cwd, { limit })
    if (!patterns.length) return ''
    const lines = ['## Reusable code patterns (from past sessions)', 'The following verified patterns may be relevant. Reuse/adapt them to match project conventions:']
    for (let i = 0; i < patterns.length; i++) {
      const p = patterns[i]
      lines.push(`### Pattern ${i + 1} (accessed ${p.accessCount || 0}x)`)
      lines.push(p.content)
    }
    return lines.join('\n')
  } catch {
    return ''
  }
}

/**
 * 在一次成功的代码写入后，抽取并存储模式。
 * 返回抽取的模式数（0 表示无模式或已禁用）。
 */
export async function capturePatternsFromWrite(content, filePath, cwd) {
  if (process.env.CHOVY_PATTERN_RECALL === '0') return 0
  if (!content || String(content).trim().length < 50) return 0
  try {
    const patterns = extractPatterns(content, filePath)
    if (!patterns.length) return 0
    const { getMemoryManager } = await import('./sharedManager.mjs')
    const baseDir = join(cwd, '.chovy', 'memory')
    const manager = getMemoryManager(baseDir)
    return await storePatterns(manager, patterns, cwd)
  } catch {
    return 0
  }
}

export function patternRecallEnabled() {
  return process.env.CHOVY_PATTERN_RECALL !== '0'
}
