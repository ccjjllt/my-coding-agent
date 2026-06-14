// ============================================================
// Compose - "design first, then code" orchestrator
//
// Pipeline:
//   1. Spec      - extract intent, constraints, success criteria
//   2. Plan      - DAG of atomic implementation steps
//   3. Implement - synchronous tool-using agent per step
//   4. Verify    - independent verifier confirms acceptance
//
// Each phase persists its artifact under
//   .chovy/memory/compose/<runId>/{spec,plan,verify}.md
// so context can be reloaded across sessions and so the user can
// inspect the design before code is touched.
// ============================================================

import { mkdir, readFile } from 'fs/promises'
import { join } from 'path'
import { randomBytes } from 'crypto'

import { createLLMClient } from '../services/llmClient.mjs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

const SPEC_SYSTEM = `You are a senior software architect.
You turn a user request into a precise SPEC.
Reply with a JSON object:
{
  "title": "short title",
  "intent": "one-paragraph intent",
  "constraints": ["..."],
  "acceptance": ["concrete, verifiable criteria"],
  "open_questions": ["..."],
  "risks": ["..."]
}
Be concrete. Quote file paths only if the user mentioned them. Do NOT invent file paths.`

const PLAN_SYSTEM = `You are a senior software architect designing an implementation plan.
You receive a SPEC and produce a small DAG of atomic engineering steps.
Reply with JSON:
{
  "steps": [
    {
      "id": "step1",
      "title": "...",
      "goal": "what this step achieves",
      "deliverables": ["..."],
      "tools": ["FileWrite", "FileEdit", "Bash"],
      "dependsOn": []
    }
  ]
}
Rules:
- 1-7 steps. Prefer small, independently verifiable steps.
- Use only these tool names if known: FileRead, FileWrite, FileEdit, Glob, Grep, Bash, AgentTool, WebFetch, WebSearch, NotebookEdit.
- Each step's deliverables must be observable (file paths created/modified, commands to run).
- A later step can depend on earlier step ids.`

const VERIFY_SYSTEM = `You are a verifier.
Given a SPEC and a transcript of what was implemented, decide if every acceptance criterion is satisfied.
Reply with JSON:
{
  "ok": true|false,
  "passed": ["criterion text..."],
  "failed": [{"criterion": "...", "reason": "..."}],
  "notes": "..."
}`

function newRunId() {
  return 'cmp-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex')
}

async function writeArtifact(dir, name, body) {
  await mkdir(dir, { recursive: true })
  await atomicWriteFile(join(dir, name), body, 'utf-8')
}

function renderSpec(spec) {
  const lines = []
  lines.push(`# Spec: ${spec.title || '(untitled)'}`)
  lines.push('')
  if (spec.intent) { lines.push('## Intent'); lines.push(spec.intent); lines.push('') }
  if (spec.constraints?.length) {
    lines.push('## Constraints')
    spec.constraints.forEach(c => lines.push('- ' + c))
    lines.push('')
  }
  if (spec.acceptance?.length) {
    lines.push('## Acceptance Criteria')
    spec.acceptance.forEach(c => lines.push('- ' + c))
    lines.push('')
  }
  if (spec.open_questions?.length) {
    lines.push('## Open Questions')
    spec.open_questions.forEach(c => lines.push('- ' + c))
    lines.push('')
  }
  if (spec.risks?.length) {
    lines.push('## Risks')
    spec.risks.forEach(c => lines.push('- ' + c))
    lines.push('')
  }
  return lines.join('\n')
}

function renderPlan(plan) {
  const lines = ['# Plan', '']
  for (const s of plan.steps || []) {
    lines.push(`## ${s.id}: ${s.title || ''}`)
    if (s.goal) lines.push(s.goal)
    if (s.deliverables?.length) {
      lines.push('')
      lines.push('Deliverables:')
      s.deliverables.forEach(d => lines.push('- ' + d))
    }
    if (s.tools?.length) {
      lines.push('')
      lines.push('Tools: ' + s.tools.join(', '))
    }
    if (s.dependsOn?.length) {
      lines.push('')
      lines.push('Depends on: ' + s.dependsOn.join(', '))
    }
    lines.push('')
  }
  return lines.join('\n')
}

function normalizeStepId(id, index) {
  const s = String(id || '').trim()
  if (!s) throw new Error(`Compose: plan step at index ${index} is missing id`)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s)) {
    throw new Error(`Compose: invalid plan step id ${JSON.stringify(s)}`)
  }
  return s
}

function normalizeStringList(value, field, stepId) {
  if (value == null) return []
  if (!Array.isArray(value)) throw new Error(`Compose: step ${stepId} field ${field} must be an array`)
  return value.map(v => String(v || '').trim()).filter(Boolean)
}

function validatePlan(plan) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    throw new Error('Compose: model produced no plan steps')
  }
  if (plan.steps.length > 7) throw new Error(`Compose: plan has too many steps (${plan.steps.length}); maximum is 7`)

  const seen = new Set()
  const normalized = plan.steps.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new Error(`Compose: plan step at index ${index} must be an object`)
    const id = normalizeStepId(raw.id, index)
    if (seen.has(id)) throw new Error(`Compose: duplicate plan step id ${id}`)
    seen.add(id)
    return {
      ...raw,
      id,
      title: String(raw.title || '').trim(),
      goal: String(raw.goal || '').trim(),
      deliverables: normalizeStringList(raw.deliverables, 'deliverables', id),
      tools: normalizeStringList(raw.tools, 'tools', id),
      dependsOn: normalizeStringList(raw.dependsOn, 'dependsOn', id),
    }
  })

  for (const step of normalized) {
    for (const dep of step.dependsOn) {
      if (!seen.has(dep)) throw new Error(`Compose: step ${step.id} depends on unknown step ${dep}`)
      if (dep === step.id) throw new Error(`Compose: step ${step.id} cannot depend on itself`)
    }
  }

  const state = new Map()
  const stack = []
  const visit = step => {
    const mark = state.get(step.id)
    if (mark === 'done') return
    if (mark === 'visiting') {
      const start = stack.indexOf(step.id)
      const cycle = stack.slice(start).concat(step.id).join(' -> ')
      throw new Error(`Compose: dependency cycle detected: ${cycle}`)
    }
    state.set(step.id, 'visiting')
    stack.push(step.id)
    for (const dep of step.dependsOn) visit(normalized.find(s => s.id === dep))
    stack.pop()
    state.set(step.id, 'done')
  }
  for (const step of normalized) visit(step)

  return { ...plan, steps: normalized }
}

/**
 * Compose orchestrator. Drives a "design-first" run.
 *
 * If callerOptions.implementStep is provided, it is invoked per step and
 * its return value (string) is collected as the step transcript. This
 * keeps the implementation pluggable - the tool layer wires it to a
 * sub-agent runner, but unit tests can swap in a deterministic mock.
 */
export class ComposeRun {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.baseDir = options.baseDir || join(this.cwd, '.chovy', 'memory', 'compose')
    this.runId = options.runId || newRunId()
    this.dir = join(this.baseDir, this.runId)
    this.llm = options.llm || createLLMClient({ providerKey: options.providerKey, model: options.model })
    this.implementStep = options.implementStep || null
    this.signal = options.signal || null
    this.events = []
  }

  _throwIfAborted() {
    if (this.signal?.aborted) {
      const reason = this.signal.reason?.message || this.signal.reason || 'aborted'
      throw new Error(`Compose aborted: ${reason}`)
    }
  }

  _emit(type, data) {
    const ev = { type, data, ts: Date.now() }
    this.events.push(ev)
    return ev
  }

  async _spec(userRequest) {
    this._throwIfAborted()
    const prompt = `User request:\n${userRequest}\n\nProduce the SPEC JSON now.`
    const json = await this.llm.generateJson(prompt, { system: SPEC_SYSTEM, maxTokens: 1024, signal: this.signal })
    if (!json) throw new Error('Compose: failed to parse SPEC JSON from model')
    return json
  }

  async _plan(spec) {
    this._throwIfAborted()
    const prompt = `SPEC JSON:\n${JSON.stringify(spec, null, 2)}\n\nProduce the PLAN JSON now.`
    const json = await this.llm.generateJson(prompt, { system: PLAN_SYSTEM, maxTokens: 2048, signal: this.signal })
    return validatePlan(json)
  }

  async _verify(spec, transcript) {
    this._throwIfAborted()
    const prompt = [
      'SPEC JSON:',
      JSON.stringify(spec, null, 2),
      '',
      'Implementation transcript:',
      transcript,
      '',
      'Produce the VERIFY JSON now.',
    ].join('\n')
    const json = await this.llm.generateJson(prompt, { system: VERIFY_SYSTEM, maxTokens: 1024, signal: this.signal })
    return json || { ok: false, passed: [], failed: [{ criterion: '*', reason: 'verifier returned no JSON' }] }
  }

  /**
   * Execute the full compose pipeline.
   * @param {string} userRequest
   * @returns {Promise<{runId, spec, plan, results, verdict, dir}>}
   */
  async run(userRequest) {
    this._throwIfAborted()
    this._emit('start', { runId: this.runId, dir: this.dir })

    const spec = await this._spec(userRequest)
    await writeArtifact(this.dir, 'spec.md', renderSpec(spec))
    await writeArtifact(this.dir, 'spec.json', JSON.stringify(spec, null, 2))
    this._emit('spec', { spec })

    const plan = await this._plan(spec)
    await writeArtifact(this.dir, 'plan.md', renderPlan(plan))
    await writeArtifact(this.dir, 'plan.json', JSON.stringify(plan, null, 2))
    this._emit('plan', { plan })

    const transcripts = []
    const results = []
    const done = new Set()

    // simple topological execution honoring dependsOn
    let progress = true
    while (progress) {
      this._throwIfAborted()
      progress = false
      for (const step of plan.steps) {
        this._throwIfAborted()
        if (done.has(step.id)) continue
        const deps = step.dependsOn || []
        if (deps.some(d => !done.has(d))) continue

        this._emit('step_start', { id: step.id, title: step.title })
        let transcript = ''
        if (this.implementStep) {
          try {
            transcript = await this.implementStep({
              step,
              spec,
              plan,
              cwd: this.cwd,
              runId: this.runId,
              previous: transcripts.slice(),
              signal: this.signal,
            })
          } catch (err) {
            transcript = `STEP ERROR: ${err.message}`
          }
        } else {
          transcript = `(no implementer wired; step "${step.title}" recorded)`
        }
        transcripts.push(`## ${step.id}: ${step.title}\n${transcript}`)
        results.push({ id: step.id, title: step.title, transcript })
        this._emit('step_end', { id: step.id, transcript })

        done.add(step.id)
        progress = true
      }
    }

    if (done.size !== plan.steps.length) {
      const pending = plan.steps.filter(s => !done.has(s.id)).map(s => s.id).join(', ')
      throw new Error(`Compose: validated plan stalled before completing steps: ${pending}`)
    }

    const transcript = transcripts.join('\n\n')
    await writeArtifact(this.dir, 'transcript.md', transcript || '(empty)')

    let verdict = await this._verify(spec, transcript)
    await writeArtifact(this.dir, 'verify.md', '# Verify\n\n' + JSON.stringify(verdict, null, 2))
    this._emit('verify', { verdict })

    // D2：verify 闭环。此前 verdict.ok===false 仅报告，不重试。
    // 现在失败时（且有 implementStep、未 abort、首次失败），把失败准则作为
    // 一个补救 implement step 重跑，再 verify 一次（上限 1 次重试，控成本）。
    if (!verdict.ok && this.implementStep && !this.signal?.aborted) {
      const failedCriteria = Array.isArray(verdict.failed)
        ? verdict.failed.map(f => `- ${f.criterion || '*'}: ${f.reason || '(no reason)'}`).join('\n')
        : JSON.stringify(verdict.failed || [])
      this._emit('verify_retry', { failedCriteria })
      try {
        const remediationTranscript = await this.implementStep({
          step: {
            id: 'remediation',
            title: 'Address failed verification criteria',
            deliverables: (verdict.failed || []).map(f => f.criterion || 'fix failures'),
          },
          spec,
          plan,
          cwd: this.cwd,
          runId: this.runId,
          previous: transcripts.slice(),
          signal: this.signal,
          failedCriteria,
        })
        transcripts.push(`## remediation: address failed criteria\n${remediationTranscript}`)
        await writeArtifact(this.dir, 'transcript.md', transcripts.join('\n\n'))
        // 重新验证
        verdict = await this._verify(spec, transcripts.join('\n\n'))
        verdict.retried = true
        await writeArtifact(this.dir, 'verify.md', '# Verify (after retry)\n\n' + JSON.stringify(verdict, null, 2))
        this._emit('verify_after_retry', { verdict })
      } catch (err) {
        this._emit('verify_retry_error', { error: err.message })
      }
    }

    this._emit('end', { ok: !!verdict.ok })
    return { runId: this.runId, spec, plan, results, verdict, dir: this.dir }
  }

  static async loadArtifact(baseDir, runId, name) {
    const artifactPath = join(baseDir, runId, name)
    try {
      return await readFile(artifactPath, 'utf-8')
    } catch (err) {
      if (err?.code === 'ENOENT') return null
      const wrapped = new Error(`Failed to read compose artifact ${artifactPath}: ${err.message}`)
      wrapped.cause = err
      wrapped.path = artifactPath
      if (err?.code) wrapped.code = err.code
      throw wrapped
    }
  }
}

export async function compose(userRequest, options = {}) {
  const run = new ComposeRun(options)
  return run.run(userRequest)
}

/**
 * 创建一个基于 runAgentSync 的 step 执行器，供 REPL/Tool 接线使用。
 *
 * 每个 step 会被翻译成一个自包含的 general-purpose 子代理 prompt，
 * 携带 spec 意图、step 目标与 deliverables，让子代理用工具真实落地代码。
 *
 * @param {object} options
 * @param {string} options.cwd
 * @param {object} [options.provider]
 * @param {string} [options.providerKey]
 * @param {string} [options.model]
 * @param {object} [options.permissionCtx]
 * @param {object} [options.config]
 * @param {AbortSignal} [options.signal]
 * @param {(params)=>AsyncGenerator} [options.runAgentImpl]  注入测试用
 * @returns {(ctx)=>Promise<string>}
 */
export function createAgentImplementer(options = {}) {
  const runAgentSyncImpl = options.runAgentImpl
    ? (params) => {
        // 测试注入的 impl 是异步生成器，runAgentSync 形态需适配
        let output = ''
        let metadata = {}
        const gen = options.runAgentImpl(params)
        return (async () => {
          for await (const event of gen) {
            if (event.type === 'text_delta') output += event.data.text
            if (event.type === 'agent_complete') metadata = event.data
            if (event.type === 'agent_error') return { output: 'Agent error: ' + (event.data?.error || 'unknown'), isError: true }
            if (event.type === 'aborted') return { output: `Agent aborted: ${event.data?.reason || 'aborted'}`, isError: true }
          }
          return { output, metadata }
        })()
      }
    : null

  return async (ctx) => {
    const { step, spec, cwd, signal } = ctx
    const deliverables = (step.deliverables || []).map(d => `- ${d}`).join('\n')
    const prompt = [
      `Task context (from Compose spec): ${spec?.title || '(untitled)'}`,
      `Intent: ${spec?.intent || ''}`,
      '',
      `Your step: ${step.id} — ${step.title}`,
      `Goal: ${step.goal}`,
      deliverables ? `Deliverables:\n${deliverables}` : '',
      '',
      'Implement this step now using your tools. Make the deliverables real (create/edit files, run commands).',
      'Then reply with a concise summary of what you did and which files/commands were affected.',
    ].filter(Boolean).join('\n')

    const params = {
      prompt,
      agentDef: { agentType: 'general-purpose', source: 'built-in' },
      cwd: options.cwd || cwd || process.cwd(),
      maxTurns: 15,
      provider: options.provider,
      providerKey: options.providerKey,
      config: options.config || {},
      signal: signal || options.signal,
      permissionCtx: options.permissionCtx,
    }

    let result
    try {
      result = runAgentSyncImpl
        ? await runAgentSyncImpl(params)
        : await (await import('../agents/runAgent.mjs')).runAgentSync(params)
    } catch (err) {
      return `STEP ERROR: ${err?.message || err}`
    }
    if (result?.isError) return `STEP ERROR: ${result.output || 'agent failed'}`
    return result?.output || '(no output)'
  }
}
