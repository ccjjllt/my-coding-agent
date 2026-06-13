// ============================================================
// ComposeTool - "design first, then code" pipeline.
//
// Wraps the ComposeRun pipeline so that the main agent can request
// a full SPEC -> PLAN -> IMPLEMENT -> VERIFY pass. Per-step
// implementation is delegated to runAgentSync(general-purpose),
// scoped to the synthesised step prompt.
// ============================================================

import { buildTool } from '../types/index.mjs'
import { ComposeRun } from '../compose/Compose.mjs'
import { runAgentSync } from '../agents/runAgent.mjs'
import { getBuiltInAgent } from '../agents/builtInAgents.mjs'

function buildStepPrompt({ step, spec, runId }) {
  const acceptance = (spec.acceptance || []).map(a => `- ${a}`).join('\n') || '(none)'
  const deliverables = (step.deliverables || []).map(d => `- ${d}`).join('\n') || '(none)'
  return [
    `You are implementing step "${step.id}" of compose run ${runId}.`,
    '',
    `Step title: ${step.title || ''}`,
    `Step goal:  ${step.goal || ''}`,
    '',
    'Spec intent: ' + (spec.intent || ''),
    '',
    'Spec acceptance criteria:',
    acceptance,
    '',
    'This step must deliver:',
    deliverables,
    '',
    'Use the available tools to actually make the changes. Do NOT just describe them.',
    'When the step is done, write a one-paragraph confirmation explaining what changed.',
  ].join('\n')
}

export const ComposeTool = buildTool({
  name: 'Compose',
  description: 'Run a design-first SPEC -> PLAN -> IMPLEMENT -> VERIFY pipeline for a task. Persists artifacts under .claude/memory/compose/<runId>/.',
  inputSchema: {
    type: 'object',
    properties: {
      task: { type: 'string', description: 'User task / request to design and implement.' },
      dryRun: { type: 'boolean', description: 'If true, skip per-step sub-agent execution.' },
    },
    required: ['task'],
  },
  isReadOnly: () => false,
  category: 'ai',
  searchHint: 'compose plan design spec verify pipeline',

  call: async (input, context) => {
    const task = String(input.task || '').trim()
    if (!task) return { output: 'compose: empty task', isError: true }

    const dryRun = !!input.dryRun

    const run = new ComposeRun({
      cwd: context.cwd,
      providerKey: context.providerKey,
      provider: context.provider,
      model: context.model,
      signal: context.signal,
    })
    const implementStep = dryRun
      ? null
      : async ({ step, spec, runId, signal }) => {
          const agentDef = getBuiltInAgent('general-purpose')
          if (!agentDef) return '(no general-purpose agent available)'
          const prompt = buildStepPrompt({ step, spec, runId })
          const { output, isError } = await runAgentSync({
            prompt,
            agentDef,
            cwd: context.cwd,
            parentMessages: context.messages || [],
            parentModel: context.model,
            provider: context.provider,
            providerKey: context.providerKey,
            config: context.runtimeConfig,
            permissionCtx: context.permissionCtx,
            signal,
          })
          return isError ? `STEP ERROR: ${output}` : output
        }
    run.implementStep = implementStep

    let result
    try {
      result = await run.run(task)
    } catch (err) {
      return { output: `compose failed: ${err.message}`, isError: true }
    }

    const verdict = result.verdict || {}
    const lines = [
      `Compose run ${result.runId} -> ${verdict.ok ? 'PASS' : 'FAIL'}`,
      `Artifacts: ${result.dir}`,
      `Steps: ${result.results.length}`,
    ]
    if (Array.isArray(verdict.failed) && verdict.failed.length) {
      lines.push('Failed criteria:')
      for (const f of verdict.failed) lines.push(`  - ${f.criterion}: ${f.reason}`)
    }
    return {
      output: lines.join('\n'),
      metadata: { runId: result.runId, ok: !!verdict.ok, dir: result.dir },
    }
  },
})
