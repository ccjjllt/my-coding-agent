// ============================================================
// CoordinatorTool - dispatch a batch of worker sub-agent tasks
// in a single tool call. Mirrors cc-haha "coordinator" workflow.
//
// Input:
//   {
//     tasks: [{prompt, agentType?, description?, readOnly?, maxTurns?, model?, tier?}, ...],
//     arbitrate?: boolean,   // 完成后用裁判模型聚合 worker 输出
//     autoRoute?: boolean,   // 用 ModelRouter 按任务档位自动选模型（默认 false，尊重显式 model）
//     task?: string,         // 原始任务描述，供裁判提升聚合质量
//     sessionId?: string,
//   }
// Output:
//   - human readable summary lines
//   - metadata.notifications: array of <task-notification> XML strings
//   - 当 arbitrate 时，额外包含 <arbitration> 聚合结论
//   - 当 autoRoute 时，额外包含 [model-routing ...] 摘要
// ============================================================

import { buildTool } from '../types/index.mjs'
import { Coordinator } from '../swarm/Coordinator.mjs'
import { ModelRouter, renderRouteSummary } from '../services/model-router.mjs'

export const CoordinatorTool = buildTool({
  name: 'Coordinator',
  description: 'Fan out a batch of worker sub-agent tasks. Read-only tasks run in parallel; write tasks run sequentially. Set arbitrate=true to aggregate worker outputs via a judge model into one standardized conclusion; set autoRoute=true to let the model router pick a cost-appropriate model per task tier. Returns <task-notification> blocks for each worker.',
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
            model: { type: 'string', description: 'Override model for this worker, e.g. "glm/glm-4-flash". Enables multi-model composition.' },
            tier: { type: 'string', description: 'Hint the router: cheap-explore | standard | strong-reason | verify.' },
          },
          required: ['prompt'],
        },
      },
      arbitrate: { type: 'boolean', description: 'Aggregate worker outputs via a judge model into one standardized conclusion.', default: false },
      autoRoute: { type: 'boolean', description: 'Let the model router pick a cost-appropriate model per task tier (only fills model when the task does not specify one).', default: false },
      task: { type: 'string', description: 'The original task description, passed to the judge for higher-quality aggregation.' },
      sessionId: { type: 'string' },
    },
    required: ['tasks'],
  },
  isReadOnly: () => false,
  category: 'ai',
  searchHint: 'coordinator swarm fanout dispatch parallel workers arbitrate judge aggregate multi-model',

  call: async (input, context) => {
    let tasks = Array.isArray(input.tasks) ? input.tasks : []
    if (!tasks.length) return { output: 'coordinator: no tasks', isError: true }
    if (tasks.length > 100) {
      return { output: `coordinator: at most 100 worker tasks are allowed per dispatch; got ${tasks.length}`, isError: true }
    }

    // 多模型智能调度：可选地用 ModelRouter 给每个 task 填充 model（不覆盖显式 model）
    let routeSummary = null
    if (input.autoRoute === true) {
      const router = new ModelRouter({ config: context.runtimeConfig || {} })
      const routed = router.routeTasks(tasks)
      tasks = routed.tasks
      routeSummary = routed.summary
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
      results = await coord.runTasks(tasks, {
        arbitrate: input.arbitrate === true,
        task: input.task || '',
      })
    } finally {
      coord.close()
    }

    const summaryLines = []
    const notifications = []
    for (const r of results) {
      summaryLines.push(`${r.agent} ${r.actorId || '(no-actor)'}: ${r.status}${r.error ? ` (${r.error})` : ''}`)
      if (r.notification) notifications.push(r.notification)
    }

    const outParts = [summaryLines.join('\n'), '', notifications.join('\n\n')]

    // 裁判聚合结论（arbitrate=true 时由 Coordinator 产出）
    if (coord.lastArbitration) {
      notifications.push(...(coord.notifications.filter(n => n.includes('<arbitration>'))))
    }
    if (routeSummary) {
      outParts.push('', renderRouteSummary(routeSummary))
    }

    return {
      output: outParts.join('\n').trim(),
      metadata: {
        count: results.length,
        notifications,
        ...(routeSummary ? { routing: routeSummary } : {}),
        ...(coord.lastArbitration ? { arbitration: coord.lastArbitration } : {}),
      },
    }
  },
})
