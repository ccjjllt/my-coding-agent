// ============================================================
// MemoryRecall - Selective recall of project memory files
// (Inspired by cc-haha findRelevantMemories.ts / scanMemoryFiles)
//
// Walks the project memory tree (recursively, .md only), reads
// each file's frontmatter description + mtime, and lets callers
// pick relevant files for the current query via:
//   1) LLM selector (when an llmClient is provided)
//   2) Simple BM25-ish keyword fallback
//
// Designed for "near-infinite context": we keep many small markdown
// notes on disk, and only inject the few that match the current
// turn, instead of loading the entire MEMORY.md every time.
// ============================================================

import { readdir, readFile, stat } from 'fs/promises'
import { join, basename, sep, posix } from 'path'

const MAX_MEMORY_FILES = 200
const FRONTMATTER_MAX_LINES = 30
const ENTRYPOINT_NAME = 'MEMORY.md'

// C6：召回默认预算，集中定义供所有调用方统一引用（此前 QueryEngine 用
// limit:4/maxBytes:1500，REPL/Tool 用 limit:5/maxBytes:6000，不一致）。
export const DEFAULT_RECALL_OPTIONS = Object.freeze({
  limit: 5,
  maxBytes: 6_000,
})

/**
 * C6：判断是否应使用 LLM 召回。集中化 CHOVY_RECALL_LLM 逻辑（此前仅
 * QueryEngine 一处查阅）。默认有可用 llm 时启用；CHOVY_RECALL_LLM=0 关闭。
 */
export function shouldUseLlmRecall(llmClient) {
  if (!llmClient) return false
  const flag = process.env.CHOVY_RECALL_LLM
  return flag !== '0' && flag !== 'false' && flag !== 'off'
}

/**
 * @typedef {Object} MemoryHeader
 * @property {string} filename - 相对于 baseDir 的相对路径
 * @property {string} filePath - 绝对路径
 * @property {number} mtimeMs
 * @property {string|null} description - frontmatter description
 * @property {string|null} type - frontmatter type (rule/decision/pattern/...)
 * @property {string|null} source - frontmatter source (hierarchical-compact/precipitate-deterministic/dream/distill/manual/...)
 */

/**
 * 计算 mtime 到现在的天数
 */
export function memoryAgeDays(mtimeMs, nowMs = Date.now()) {
  return Math.max(0, Math.floor((nowMs - mtimeMs) / 86_400_000))
}

export function memoryAge(mtimeMs, nowMs = Date.now()) {
  const d = memoryAgeDays(mtimeMs, nowMs)
  if (d === 0) return 'today'
  if (d === 1) return 'yesterday'
  return `${d} days ago`
}

export function memoryFreshnessNote(mtimeMs, nowMs = Date.now()) {
  const d = memoryAgeDays(mtimeMs, nowMs)
  if (d <= 1) return ''
  return `<system-reminder>This memory is ${d} days old. Memories are point-in-time observations, not live state - verify against current code before asserting as fact.</system-reminder>\n`
}

/**
 * 解析非常宽松的 YAML frontmatter（取 description / type / source 字段）
 * P1.7 Bug#11 修复：此前只解析 description/type，source 永远 undefined，
 * 导致 recall 块的 source 标签总是回退到 type，溯源信息丢失。
 */
function parseFrontmatter(text) {
  if (!text.startsWith('---')) return { description: null, type: null, source: null }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { description: null, type: null, source: null }
  const block = text.slice(3, end)
  const out = { description: null, type: null, source: null }
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^\s*(description|type|source)\s*:\s*(.+?)\s*$/i)
    if (m) {
      let v = m[2]
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1)
      }
      out[m[1].toLowerCase()] = v
    }
  }
  return out
}

async function readHead(filePath, maxLines = FRONTMATTER_MAX_LINES) {
  const buf = await readFile(filePath, 'utf-8')
  return buf.split(/\r?\n/, maxLines + 1).slice(0, maxLines).join('\n')
}

function isMissingPathError(err) {
  return err && err.code === 'ENOENT'
}

function withPathError(message, filePath, err) {
  const detail = err && err.message ? `: ${err.message}` : ''
  const wrapped = new Error(`${message} ${filePath}${detail}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err && err.code) wrapped.code = err.code
  return wrapped
}

async function walkMarkdown(dir, { missingRootOk = false } = {}) {
  const out = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    if (missingRootOk && isMissingPathError(err)) return out
    throw withPathError('Failed to list memory directory', dir, err)
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      const sub = await walkMarkdown(full)
      out.push(...sub)
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
      out.push(full)
    }
  }
  return out
}

/**
 * 扫描整个 memory 目录，返回 header 列表（按 mtime 倒序）
 * @param {string} memoryDir
 * @returns {Promise<MemoryHeader[]>}
 */
export async function scanMemoryFiles(memoryDir) {
  const files = await walkMarkdown(memoryDir, { missingRootOk: true })

  const headers = []
  for (const filePath of files) {
    const rel = filePath.slice(memoryDir.length + 1).split(sep).join(posix.sep)
    if (basename(filePath) === ENTRYPOINT_NAME) continue
    try {
      const st = await stat(filePath)
      const head = await readHead(filePath)
      const fm = parseFrontmatter(head)
      headers.push({
        filename: rel,
        filePath,
        mtimeMs: st.mtimeMs,
        description: fm.description,
        type: fm.type,
        source: fm.source,
      })
    } catch (err) {
      throw withPathError('Failed to read memory header', filePath, err)
    }
  }

  return headers
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, MAX_MEMORY_FILES)
}

/**
 * 将 memory headers 格式化为 manifest 文本
 */
export function formatMemoryManifest(memories) {
  return memories
    .map(m => {
      const tag = m.type ? `[${m.type}] ` : ''
      const ts = new Date(m.mtimeMs).toISOString().slice(0, 10)
      return m.description
        ? `- ${tag}${m.filename} (${ts}): ${m.description}`
        : `- ${tag}${m.filename} (${ts})`
    })
    .join('\n')
}

/**
 * 简单关键词打分（BM25-like，零依赖）
 * @returns {Array<{header: MemoryHeader, score: number}>}
 */
export function keywordRank(query, memories, { limit = 5 } = {}) {
  const q = String(query || '').toLowerCase()
  const terms = q.split(/\W+/u).filter(t => t.length >= 2)
  if (terms.length === 0) return memories.slice(0, limit).map(h => ({ header: h, score: 0 }))

  const scored = memories.map(h => {
    const hay = `${h.filename} ${h.description || ''}`.toLowerCase()
    let s = 0
    for (const t of terms) {
      if (!t) continue
      let idx = 0
      while ((idx = hay.indexOf(t, idx)) >= 0) { s += 1; idx += t.length }
    }
    // freshness boost (decay over 90 days)
    const age = memoryAgeDays(h.mtimeMs)
    const boost = Math.max(0, 1 - age / 90)
    return { header: h, score: s + boost * 0.5 }
  })

  return scored
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/**
 * 让 LLM 从 manifest 中挑选相关 memory
 * @param {string} query
 * @param {MemoryHeader[]} memories
 * @param {{generateJson: (prompt: string)=>Promise<object>}} llmClient
 * @returns {Promise<MemoryHeader[]>}
 */
export async function llmSelectMemories(query, memories, llmClient, { limit = 5 } = {}) {
  if (!memories.length || !llmClient || typeof llmClient.generateJson !== 'function') return []
  const manifest = formatMemoryManifest(memories)
  const prompt = [
    'You are selecting project-memory files that will be useful to the coding agent for the user query below.',
    'Return up to ' + limit + ' filenames from the manifest exactly as written. If none are clearly useful, return an empty list.',
    'Only pick files that are clearly relevant. Be selective.',
    '',
    'Query: ' + query,
    '',
    'Available memories:',
    manifest,
    '',
    'Respond with a JSON object like {"selected": ["a.md", "b.md"]}.',
  ].join('\n')

  let parsed
  try {
    parsed = await llmClient.generateJson(prompt)
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.selected)) {
    throw new Error('Memory selector returned invalid JSON shape')
  }
  const valid = new Set(memories.map(m => m.filename))
  return parsed.selected
    .filter(name => valid.has(name))
    .map(name => memories.find(m => m.filename === name))
    .filter(Boolean)
}

/**
 * 主入口：给定查询，返回最多 N 个 memory 文件的内容片段
 * 优先 LLM 选择，失败则回退关键词排序
 *
 * @returns {Promise<Array<{header: MemoryHeader, content: string}>>}
 */
export async function recallMemories(query, memoryDir, { llmClient = null, limit = 5, maxBytes = 6_000 } = {}) {
  const headers = await scanMemoryFiles(memoryDir)
  if (!headers.length) return []

  let picked = []
  if (llmClient) {
    picked = await llmSelectMemories(query, headers, llmClient, { limit })
  }
  if (picked.length === 0) {
    picked = keywordRank(query, headers, { limit }).map(x => x.header)
  }

  const results = []
  for (const h of picked) {
    try {
      const buf = await readFile(h.filePath, 'utf-8')
      const slice = buf.length > maxBytes ? buf.slice(0, maxBytes) + '\n\n[... truncated]' : buf
      results.push({ header: h, content: memoryFreshnessNote(h.mtimeMs) + slice })
    } catch (err) {
      throw withPathError('Failed to read memory content', h.filePath, err)
    }
  }
  return results
}
