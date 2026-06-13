// ============================================================
// DistillManager - "package repeated workflows into reusable assets"
// Inspired by MiMo-Code distill.txt.
//
// Workflow:
//   Phase 0: read recent conversations from ConversationStore
//   Phase 1: ask LLM to discover repeated user workflows
//   Phase 2: for each shortlisted skill -> write a SKILL.md
//   Phase 3: report what was added / extended / skipped
//
// Outputs (under <cwd>/.claude/skills/<slug>/SKILL.md):
//   ---
//   name: <slug>
//   description: <one-line description>
//   ---
//   # <Title>
//   <body>
// ============================================================

import { mkdir } from 'fs/promises'
import { join } from 'path'

import { ConversationStore } from '../services/conversation-store.mjs'
import { createLLMClient } from '../services/llmClient.mjs'
import { findConfiguredProvider } from '../services/providers.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { WorkspaceLockBusyError, withWorkspaceLock } from '../memory/workspaceLock.mjs'

const DISTILL_SYSTEM = `You are the Distill agent.
You search recent sessions for repeated user workflows worth packaging as skills.

Reply with JSON:
{
  "shortlist": [
    {
      "name":        "<kebab-case-slug>",
      "title":       "Short Title",
      "description": "One-line, imperative description (when to use this).",
      "evidence":    "<one sentence quoting/citing the recurrence>",
      "steps":       ["Concrete step 1", "Concrete step 2", "..."],
      "form":        "skill" | "command" | "extend-existing" | "skip",
      "reason":      "why this form"
    }
  ],
  "summary": "one-line summary of the pass"
}

Hard rules:
- Only include items with evidence of recurrence in the signals.
- Up to 5 items. Fewer is better.
- A "skill" must be self-contained, reusable, and have a clear stopping condition.
- Use kebab-case slugs. No path separators.
- Output JSON only - no markdown, no commentary.`

function toSlug(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'unnamed-skill'
}

function renderSkillMd(item) {
  const desc = String(item.description || '').replace(/\n/g, ' ').trim()
  const front = `---\nname: ${toSlug(item.name)}\ndescription: ${JSON.stringify(desc)}\n---\n`
  const lines = [front, `# ${item.title || item.name || 'Skill'}`, '']
  if (item.description) lines.push(item.description, '')
  if (item.evidence) lines.push(`> ${item.evidence}`, '')
  if (Array.isArray(item.steps) && item.steps.length) {
    lines.push('## Steps')
    item.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`))
    lines.push('')
  }
  if (item.reason) lines.push(`Why this form: ${item.reason}`, '')
  return lines.join('\n')
}

function wrapDistillSignalError(source, err) {
  const wrapped = new Error(`Failed to collect distill ${source} signals: ${err.message}`)
  wrapped.cause = err
  if (err?.path) wrapped.path = err.path
  if (err?.code) wrapped.code = err.code
  wrapped.source = source
  return wrapped
}

async function collectSignals({ sessionLimit = 8, perSessionBytes = 3000, conversationStore = null } = {}) {
  const store = conversationStore || new ConversationStore()
  let convs
  try {
    await store.load()
    convs = store.list().slice(0, sessionLimit)
  } catch (err) {
    throw wrapDistillSignalError('conversation', err)
  }

  const sessions = []
  for (const c of convs) {
    const text = (c.messages || [])
      .slice(-20)
      .map(m => {
        const content = Array.isArray(m.content)
          ? m.content.map(b => (b.text ?? b.content ?? '')).join(' ')
          : (m.content ?? '')
        return `${m.role}: ${content}`
      })
      .join('\n')
      .slice(0, perSessionBytes)
    sessions.push({ id: c.id, title: c.title, text })
  }
  return sessions
}

function renderSignals(sessions) {
  if (!sessions.length) return '(no recent sessions)'
  const parts = []
  for (const s of sessions) {
    parts.push(`### ${s.title || s.id}`)
    parts.push(s.text || '(empty)')
    parts.push('')
  }
  return parts.join('\n')
}

export class DistillManager {
  constructor(options = {}) {
    this.status = { running: false }
    this.llm = options.llm || null
    this.disableLLM = options.llm === false
    this.baseDirOverride = options.skillsDir || null
    this.lockStaleMs = options.lockStaleMs
    this.conversationStore = options.conversationStore || null
    this.collectSignals = options.collectSignals || (() => collectSignals({ conversationStore: this.conversationStore }))
  }

  _resolveSkillsDir(cwd) {
    return this.baseDirOverride || join(cwd, '.claude', 'skills')
  }

  async run(cwd) {
    if (this.status.running) return { success: false, error: 'distill already running' }

    const skillsDir = this._resolveSkillsDir(cwd)
    const lockDir = join(skillsDir, '..', 'memory', 'locks', 'distill.lock')
    try {
      return await withWorkspaceLock(lockDir, () => this._runWithLock(cwd, skillsDir), { staleMs: this.lockStaleMs })
    } catch (err) {
      if (err instanceof WorkspaceLockBusyError || err?.code === 'ELOCKED') {
        return { success: false, error: 'distill already running', lockPath: lockDir }
      }
      this.status = { running: false, error: err.message }
      return { success: false, error: err.message }
    }
  }

  async _runWithLock(cwd, skillsDir) {
    this.status = { running: true, startedAt: Date.now() }

    try {
      await mkdir(skillsDir, { recursive: true })

      const sessions = await this.collectSignals()
      const llm = this.llm || (() => {
        if (this.disableLLM || !findConfiguredProvider()) return null
        try { return createLLMClient() } catch { return null }
      })()
      if (!sessions.length && !(llm && typeof llm.generateJson === 'function')) {
        this.status = { running: false, finishedAt: Date.now() }
        return { success: true, summary: 'Created nothing - no recent sessions to mine.', added: 0, updated: 0, deleted: 0, paths: [] }
      }

      let shortlist = []
      let modelSummary = null

      if (!llm || typeof llm.generateJson !== 'function') {
        const error = 'distill requires a configured LLM when recent sessions exist'
        this.status = { running: false, error }
        return { success: false, error, added: 0, updated: 0, deleted: 0, skipped: 0, paths: [] }
      }

      const prompt = [
        'Recent sessions:',
        renderSignals(sessions),
        '',
        'Produce the JSON now.',
      ].join('\n')
      const out = await llm.generateJson(prompt, { system: DISTILL_SYSTEM, maxTokens: 2000 })
      if (!out || typeof out !== 'object') {
        const error = 'distill LLM did not return valid shortlist JSON'
        this.status = { running: false, error }
        return { success: false, error, added: 0, updated: 0, deleted: 0, skipped: 0, paths: [] }
      }
      if (Array.isArray(out.shortlist)) shortlist = out.shortlist
      modelSummary = typeof out.summary === 'string' ? out.summary : 'distilled recent sessions'

      const added = []
      const skipped = []
      for (const item of shortlist.slice(0, 5)) {
        if (!item || typeof item !== 'object') continue
        if (item.form === 'skip') { skipped.push(item.name || 'unnamed'); continue }
        if (item.form !== 'skill') { skipped.push(`${item.name}(${item.form})`); continue }

        const slug = toSlug(item.name || item.title)
        const dir = join(skillsDir, slug)
        await mkdir(dir, { recursive: true })
        const path = join(dir, 'SKILL.md')
        await atomicWriteFile(path, renderSkillMd(item), 'utf-8')
        added.push(path)
      }

      this.status = { running: false, finishedAt: Date.now() }
      return {
        success: true,
        summary: modelSummary,
        added: added.length,
        updated: 0,
        deleted: 0,
        skipped: skipped.length,
        paths: added,
      }
    } catch (err) {
      this.status = { running: false, error: err.message }
      return { success: false, error: err.message }
    }
  }

  getStatus() {
    return this.status
  }

  close() {}
}
