// ============================================================
// CoordinatorTool - dispatch a batch of worker sub-agent tasks
// in a single tool call. Mirrors cc-haha "coordinator" workflow.
//
// Input:
//   { tasks: [{prompt, agentType?, description?, readOnly?, maxTurns?}, ...] }
// Output:
//   - human readable summary lines
//   - metadata.notifications: array of <task-notification> XML strings
// ============================================================

import { buildTool } from '../types/index.mjs'
import { Coordinator } from '../swarm/Coordinator.mjs'

export const CoordinatorTool = buildTool({
  name: 'Coordinator',
  description: 'Fan out a batch of worker sub-agent tasks. Read-only tasks run in parallel; write tasks run sequentially. Returns <task-notification> blocks for each worker.',
  inputSchema: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        description: 'List of worker tasks.',
        items: {
          type: 'object',
          properties: {
            prompt: { type: 'string', description: 'Self-contained worker prompt.' },
            agentType: { type: 'string', description: 'Built-in agent type (general-purpose, Explore, Plan, verification).' },
            description: { type: 'string', description: 'Short label for tracking.' },
            readOnly: { type: 'boolean', description: 'True if this worker only reads.' },
            maxTurns: { type: 'number' },
          },
          required: ['prompt'],
        },
      },
      sessionId: { type: 'string' },
    },
    required: ['tasks'],
  },
  isReadOnly: () => false,
  category: 'ai',
  searchHint: 'coordinator swarm fanout dispatch parallel workers',

  call: async (input, context) => {
    const tasks = Array.isArray(input.tasks) ? input.tasks : []
    if (!tasks.length) return { output: 'coordinator: no tasks', isError: true }
    if (tasks.length > 100) {
      return { output: `coordinator: at most 100 worker tasks are allowed per dispatch; got ${tasks.length}`, isError: true }
    }

    const coord = new Coordinator({
      cwd: context.cwd,
      sessionId: input.sessionId || context.sessionId,
      providerKey: context.providerKey,
      provider: context.provider,
      model: context.model,
      runtimeConfig: context.runtimeConfig,
      permissionCtx: context.permissionCtx,
      maxWorkers: 100,
      signal: context.signal,
    })
    let results
    try {
      results = await coord.runTasks(tasks)
    } finally {
      coord.close()
    }

    const summaryLines = []
    const notifications = []
    for (const r of results) {
      summaryLines.push(`${r.agent} ${r.actorId || '(no-actor)'}: ${r.status}${r.error ? ` (${r.error})` : ''}`)
      if (r.notification) notifications.push(r.notification)
    }

    return {
      output: [
        summaryLines.join('\n'),
        '',
        notifications.join('\n\n'),
      ].join('\n').trim(),
      metadata: { count: results.length, notifications },
    }
  },
})
