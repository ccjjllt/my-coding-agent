import { createHash } from 'crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'fs'
import { mkdir, readFile, readdir } from 'fs/promises'
import { basename, dirname, join, relative } from 'path'

import { atomicWriteFile, atomicWriteFileSync } from '../memory/atomicWrite.mjs'
import { truncateUtf8 } from '../utils/utf8slice.mjs'

const DEFAULT_MAX_PERSIST_CHARS = 50_000
const DEFAULT_PREVIEW_CHARS = 4_000
const DEFAULT_ORPHAN_GRACE_DAYS = 7
const DEFAULT_CLEANUP_MAX_DIRS = 1_000
const MAX_PERSIST_CHARS = 2_000_000
const MAX_PREVIEW_CHARS = 50_000
const MAX_ORPHAN_GRACE_DAYS = 365
const MAX_CLEANUP_DIRS = 100_000

function isFalseLike(value) {
  if (value === false) return true
  if (typeof value !== 'string') return false
  return ['0', 'false', 'off', 'no'].includes(value.trim().toLowerCase())
}

function isPersistenceEnabled(context = {}) {
  const raw = context.persistLargeToolResults
    ?? context.runtimeConfig?.tools?.persistLargeToolResults
    ?? process.env.CHOVY_PERSIST_LARGE_TOOL_RESULTS
  return !isFalseLike(raw)
}

function parsePositiveLimit(raw, fallback, max) {
  const parsed = Number(raw ?? fallback)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.max(1, Math.min(max, Math.floor(parsed)))
}

function parseNonNegativeLimit(raw, fallback, max) {
  const parsed = Number(raw ?? fallback)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(max, Math.floor(parsed))
}

function getPersistLimit(context = {}) {
  return parsePositiveLimit(
    context.maxToolResultPersistChars
      ?? context.runtimeConfig?.tools?.maxToolResultPersistChars
      ?? process.env.CHOVY_MAX_TOOL_RESULT_PERSIST_CHARS,
    DEFAULT_MAX_PERSIST_CHARS,
    MAX_PERSIST_CHARS,
  )
}

function getPreviewLimit(context = {}) {
  return parsePositiveLimit(
    context.toolResultPreviewChars
      ?? context.runtimeConfig?.tools?.toolResultPreviewChars
      ?? process.env.CHOVY_TOOL_RESULT_PREVIEW_CHARS,
    DEFAULT_PREVIEW_CHARS,
    MAX_PREVIEW_CHARS,
  )
}

function safeSegment(value, fallback) {
  const raw = String(value || fallback || 'current')
  const safe = raw
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
  if (safe && safe === raw && safe !== '.' && safe !== '..') return safe
  const suffix = createHash('sha256').update(raw).digest('hex').slice(0, 8)
  const base = (safe || fallback || 'current').slice(0, 87).replace(/-+$/g, '') || 'current'
  return `${base}-${suffix}`
}

function resultHash(toolUseId, content) {
  return createHash('sha256')
    .update(String(toolUseId || 'tool'))
    .update('\0')
    .update(content)
    .digest('hex')
    .slice(0, 16)
}

function contentHash(content) {
  return createHash('sha256').update(content).digest('hex')
}

function displayPath(cwd, filePath) {
  return relative(cwd || process.cwd(), filePath).replace(/\\/g, '/')
}

function toolResultSessionsRoot(cwd) {
  return join(cwd || process.cwd(), '.chovy', 'memory', 'sessions')
}

export function toolResultSessionDir(cwd, sessionId) {
  const sessionSegment = safeSegment(sessionId || 'current', 'session')
  return join(toolResultSessionsRoot(cwd), sessionSegment, 'tool-results')
}

function toolResultSessionDisplayDir(cwd, sessionId) {
  return displayPath(cwd || process.cwd(), toolResultSessionDir(cwd, sessionId))
}

function replaceAllText(value, replacements) {
  let next = value
  for (const [from, to] of replacements) {
    if (!from || from === to) continue
    next = next.split(from).join(to)
  }
  return next
}

export function rewriteToolResultSessionReferences(value, cwd, sourceSessionId, targetSessionId) {
  if (!sourceSessionId || !targetSessionId || sourceSessionId === targetSessionId) return value

  const sourceDir = toolResultSessionDir(cwd, sourceSessionId)
  const targetDir = toolResultSessionDir(cwd, targetSessionId)
  const sourceDisplay = toolResultSessionDisplayDir(cwd, sourceSessionId)
  const targetDisplay = toolResultSessionDisplayDir(cwd, targetSessionId)
  const replacements = [
    [sourceDir, targetDir],
    [sourceDir.replace(/\\/g, '/'), targetDir.replace(/\\/g, '/')],
    [sourceDisplay, targetDisplay],
  ]

  if (typeof value === 'string') return replaceAllText(value, replacements)
  if (Array.isArray(value)) {
    return value.map(item => rewriteToolResultSessionReferences(item, cwd, sourceSessionId, targetSessionId))
  }
  if (value && typeof value === 'object') {
    const next = {}
    for (const [key, item] of Object.entries(value)) {
      next[key] = rewriteToolResultSessionReferences(item, cwd, sourceSessionId, targetSessionId)
    }
    return next
  }
  return value
}

function rewriteManifestObject(manifest, cwd, sourceSessionId, targetSessionId) {
  const next = rewriteToolResultSessionReferences(manifest, cwd, sourceSessionId, targetSessionId)
  if (!next || !Array.isArray(next.records)) return next

  const targetDir = toolResultSessionDir(cwd, targetSessionId)
  for (const record of next.records) {
    if (!record || typeof record !== 'object') continue
    const currentName = basename(record.filePath || record.displayPath || '')
    if (!currentName || currentName === '.' || currentName === '..') continue
    record.filePath = join(targetDir, currentName)
    record.displayPath = displayPath(cwd || process.cwd(), record.filePath)
    record.replacement = rewriteToolResultSessionReferences(record.replacement, cwd, sourceSessionId, targetSessionId)
  }
  return next
}

function rewriteManifestContent(content, cwd, sourceSessionId, targetSessionId) {
  try {
    const manifest = JSON.parse(content)
    return JSON.stringify(rewriteManifestObject(manifest, cwd, sourceSessionId, targetSessionId), null, 2)
  } catch {
    return rewriteToolResultSessionReferences(content, cwd, sourceSessionId, targetSessionId)
  }
}

function rewriteManifestFileSync(cwd, sourceSessionId, targetSessionId) {
  const manifestPath = join(toolResultSessionDir(cwd, targetSessionId), 'manifest.json')
  if (!existsSync(manifestPath)) return
  const content = readFileSync(manifestPath, 'utf-8')
  atomicWriteFileSync(
    manifestPath,
    rewriteManifestContent(content, cwd, sourceSessionId, targetSessionId),
    'utf-8',
  )
}

export function copyToolResultSessionArtifactsSync(cwd, sourceSessionId, targetSessionId) {
  const sourceDir = toolResultSessionDir(cwd, sourceSessionId)
  if (!existsSync(sourceDir)) return false

  const targetDir = toolResultSessionDir(cwd, targetSessionId)
  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(dirname(targetDir), { recursive: true })
  cpSync(sourceDir, targetDir, { recursive: true })
  rewriteManifestFileSync(cwd, sourceSessionId, targetSessionId)
  return true
}

export function removeToolResultSessionArtifactsSync(cwd, sessionId) {
  rmSync(toolResultSessionDir(cwd, sessionId), { recursive: true, force: true })
}

function toolResultCleanupConfig(options = {}) {
  const rawEnabled = options.enabled
    ?? options.runtimeConfig?.tools?.toolResultCleanup
    ?? process.env.CHOVY_TOOL_RESULT_CLEANUP
  return {
    enabled: !isFalseLike(rawEnabled),
    orphanGraceDays: parseNonNegativeLimit(
      options.orphanGraceDays
        ?? options.runtimeConfig?.tools?.toolResultOrphanGraceDays
        ?? process.env.CHOVY_TOOL_RESULT_ORPHAN_GRACE_DAYS,
      DEFAULT_ORPHAN_GRACE_DAYS,
      MAX_ORPHAN_GRACE_DAYS,
    ),
    maxDirs: parsePositiveLimit(
      options.maxDirs
        ?? options.runtimeConfig?.tools?.toolResultCleanupMaxDirs
        ?? process.env.CHOVY_TOOL_RESULT_CLEANUP_MAX_DIRS,
      DEFAULT_CLEANUP_MAX_DIRS,
      MAX_CLEANUP_DIRS,
    ),
    now: Number.isFinite(options.now) ? options.now : Date.now(),
  }
}

function sessionDirSegmentFor(cwd, sessionId) {
  return basename(dirname(toolResultSessionDir(cwd, sessionId)))
}

function maybeRemoveEmptySessionDir(sessionDir) {
  try {
    if (readdirSync(sessionDir).length === 0) rmSync(sessionDir, { force: true })
  } catch {
    // Best-effort tidy-up only; the tool-results directory was already handled.
  }
}

export function cleanupToolResultArtifactsSync(cwd, activeSessionIds = [], options = {}) {
  const config = toolResultCleanupConfig(options)
  const root = toolResultSessionsRoot(cwd)
  const summary = {
    enabled: config.enabled,
    root,
    scanned: 0,
    removed: 0,
    skippedActive: 0,
    skippedFresh: 0,
    skippedLimit: 0,
    errors: [],
    removedPaths: [],
  }
  if (!config.enabled) return summary

  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch (err) {
    if (err?.code === 'ENOENT') return summary
    summary.errors.push({ path: root, message: err.message })
    return summary
  }

  const activeSegments = new Set(Array.from(activeSessionIds || [], id => sessionDirSegmentFor(cwd, id)))
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const sessionDir = join(root, entry.name)
    const toolResultsDir = join(sessionDir, 'tool-results')
    if (!existsSync(toolResultsDir)) continue
    try {
      candidates.push({
        name: entry.name,
        sessionDir,
        toolResultsDir,
        mtimeMs: statSync(toolResultsDir).mtimeMs,
      })
    } catch (err) {
      summary.errors.push({ path: toolResultsDir, message: err.message })
    }
  }

  const graceMs = config.orphanGraceDays * 24 * 60 * 60 * 1000
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const candidate of candidates) {
    summary.scanned += 1
    if (activeSegments.has(candidate.name)) {
      summary.skippedActive += 1
      continue
    }
    if (config.now - candidate.mtimeMs < graceMs) {
      summary.skippedFresh += 1
      continue
    }
    if (summary.removed >= config.maxDirs) {
      summary.skippedLimit += 1
      continue
    }

    try {
      rmSync(candidate.toolResultsDir, { recursive: true, force: true })
      maybeRemoveEmptySessionDir(candidate.sessionDir)
      summary.removed += 1
      summary.removedPaths.push(displayPath(cwd || process.cwd(), candidate.toolResultsDir))
    } catch (err) {
      summary.errors.push({ path: candidate.toolResultsDir, message: err.message })
    }
  }

  return summary
}

function isSafeArtifactFileName(name) {
  return typeof name === 'string'
    && /^[A-Za-z0-9_.-]+$/.test(name)
    && name !== '.'
    && name !== '..'
}

export async function exportToolResultSessionArtifacts(cwd, sessionId) {
  const dir = toolResultSessionDir(cwd, sessionId)
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }

  const files = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !isSafeArtifactFileName(entry.name)) continue
    files.push({
      path: entry.name,
      content: await readFile(join(dir, entry.name), 'utf-8'),
    })
  }

  return files.length ? { version: 1, files } : null
}

export async function importToolResultSessionArtifacts(cwd, targetSessionId, payload, sourceSessionId = null) {
  if (!payload || !Array.isArray(payload.files)) return false

  const dir = toolResultSessionDir(cwd, targetSessionId)
  await mkdir(dir, { recursive: true })

  for (const file of payload.files) {
    if (!file || !isSafeArtifactFileName(file.path) || typeof file.content !== 'string') {
      throw new Error('Invalid tool result artifact export')
    }
    const content = file.path === 'manifest.json'
      ? rewriteManifestContent(file.content, cwd, sourceSessionId, targetSessionId)
      : file.content
    await atomicWriteFile(join(dir, file.path), content, 'utf-8')
  }

  return true
}

function getToolResultBlock(result) {
  return result?.message?.content?.[0]
}

async function readManifest(manifestPath) {
  try {
    const raw = await readFile(manifestPath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.records)) {
      throw new Error('manifest must contain a records array')
    }
    return { manifest: parsed, error: null }
  } catch (err) {
    if (err.code === 'ENOENT') return { manifest: { version: 1, records: [] }, error: null }
    return { manifest: { version: 1, records: [] }, error: err }
  }
}

async function writeManifest(manifestPath, manifest) {
  const normalized = {
    version: 1,
    records: Array.isArray(manifest.records) ? manifest.records : [],
  }
  await atomicWriteFile(manifestPath, JSON.stringify(normalized, null, 2), 'utf-8')
}

function findManifestRecord(manifest, toolUseId, hash) {
  return (manifest.records || []).find(record =>
    record?.kind === 'tool-result' &&
    record.toolUseId === toolUseId &&
    record.contentHash === hash &&
    typeof record.replacement === 'string'
  )
}

function upsertManifestRecord(manifest, record) {
  const records = Array.isArray(manifest.records) ? manifest.records : []
  const index = records.findIndex(existing =>
    existing?.kind === record.kind &&
    existing.toolUseId === record.toolUseId &&
    existing.contentHash === record.contentHash
  )
  if (index >= 0) records[index] = { ...records[index], ...record }
  else records.push(record)
  manifest.records = records
  return manifest
}

function buildPreview({ content, displayPath, toolName, originalChars, previewChars }) {
  const preview = truncateUtf8(content, previewChars, '')
  return [
    '[Large tool result persisted]',
    `Tool: ${toolName || 'unknown'}`,
    `Original chars: ${originalChars}`,
    `Full content path: ${displayPath}`,
    '',
    'Preview:',
    preview,
    '',
    `[...full tool result saved to ${displayPath}]`,
  ].join('\n')
}

/**
 * Persist oversized string tool results under .chovy/memory/sessions/<session>/tool-results/
 * and replace the model-facing content with a bounded preview plus a readable path.
 *
 * Persistence is best-effort. On write failure the original content is left intact and
 * metadata records the failure so the aggregate batch budget can still protect the turn.
 */
export async function persistLargeToolResult(result, context = {}) {
  const block = getToolResultBlock(result)
  if (!block || !isPersistenceEnabled(context)) return result

  const content = typeof block.content === 'string'
    ? block.content
    : (JSON.stringify(block.content) ?? String(block.content ?? ''))
  const originalChars = content.length
  const persistLimit = getPersistLimit(context)
  if (originalChars <= persistLimit) {
    block.content = content
    return result
  }

  const cwd = context.cwd || process.cwd()
  const sessionId = context.sessionId || 'current'
  const toolName = safeSegment(result.block?.name, 'tool')
  const hash = resultHash(block.tool_use_id, content)
  const fullHash = contentHash(content)
  const dir = toolResultSessionDir(cwd, sessionId)
  const filePath = join(dir, `${toolName}-${hash}.txt`)
  const resultDisplayPath = displayPath(cwd, filePath)
  const manifestPath = join(dir, 'manifest.json')
  const { manifest, error: manifestReadError } = await readManifest(manifestPath)

  try {
    await atomicWriteFile(filePath, content, 'utf-8')
  } catch (err) {
    result.metadata = {
      ...(result.metadata || {}),
      toolResultPersistError: err.message,
      originalChars,
    }
    block.content = content
    return result
  }

  const existingRecord = findManifestRecord(manifest, block.tool_use_id, fullHash)
  const nextContent = existingRecord?.replacement || buildPreview({
    content,
    displayPath: resultDisplayPath,
    toolName: result.block?.name || toolName,
    originalChars,
    previewChars: getPreviewLimit(context),
  })

  if (!manifestReadError && !existingRecord) {
    const record = {
      kind: 'tool-result',
      toolUseId: block.tool_use_id,
      toolName: result.block?.name || toolName,
      contentHash: fullHash,
      originalChars,
      filePath,
      displayPath: resultDisplayPath,
      replacement: nextContent,
      persistedAt: new Date().toISOString(),
      previewChars: getPreviewLimit(context),
      persistLimitChars: persistLimit,
    }
    try {
      await writeManifest(manifestPath, upsertManifestRecord(manifest, record))
    } catch (err) {
      result.metadata = {
        ...(result.metadata || {}),
        toolResultManifestError: err.message,
      }
    }
  }

  block.content = nextContent
  result.metadata = {
    ...(result.metadata || {}),
    persistedToolResult: true,
    reusedToolResultReplacement: !!existingRecord,
    originalChars,
    resultChars: nextContent.length,
    filePath,
    displayPath: resultDisplayPath,
    manifestPath,
    contentHash: fullHash,
    persistLimitChars: persistLimit,
    ...(manifestReadError ? { toolResultManifestError: manifestReadError.message } : {}),
  }
  return result
}
