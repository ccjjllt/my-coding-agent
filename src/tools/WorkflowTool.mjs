// ============================================================
// WorkflowTool — 工作流编排工具（多子代理协作）
// ============================================================

import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

export const WorkflowTool = buildTool({
  name: 'Workflow',
  description: `Manage workflows with multiple sub-agents.
- Run, status, wait, cancel workflows
- Orchestrate complex multi-step tasks`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status', 'wait', 'cancel'],
            description: 'Action to perform',
          },
          run_id: { type: 'string', description: 'Workflow run ID' },
          name: { type: 'string', description: 'Workflow name' },
          script: { type: 'string', description: 'Workflow script' },
          timeout_ms: { type: 'number', description: 'Timeout in milliseconds' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['status'].includes(input?.operation?.action),
  category: 'ai',
  searchHint: 'workflow run orchestrate parallel',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new SpawnManager(baseDir)
    const op = input.operation

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.spawn({
            sessionId: `workflow-${Date.now()}`,
            agentType: 'general',
            task: op.script || op.name || 'Workflow task',
            description: `Workflow: ${op.name || 'custom'}`,
            contextMode: 'full',
            background: true,
          })
          return {
            output: `Workflow started. run_id: ${result.actorId}`,
            metadata: { runId: result.actorId },
          }
        }

        case 'status': {
          const actor = await manager.getStatus(`workflow-${op.run_id}`, op.run_id)
          if (!actor) return { output: `Workflow ${op.run_id} not found`, isError: true }
          return {
            output: `${actor.actor_id}: ${actor.status}`,
            metadata: { runId: op.run_id, status: actor.status },
          }
        }

        case 'wait': {
          const timeout = op.timeout_ms || 60000
          const start = Date.now()
          while (Date.now() - start < timeout) {
            const actor = await manager.getStatus(`workflow-${op.run_id}`, op.run_id)
            if (!actor || actor.status === 'idle') {
              return {
                output: `Workflow ${op.run_id}: ${actor?.status || 'completed'}`,
                metadata: { runId: op.run_id, status: actor?.status },
              }
            }
            await new Promise(r => setTimeout(r, 1000))
          }
          return {
            output: `Workflow ${op.run_id}: timeout after ${timeout}ms`,
            metadata: { runId: op.run_id, status: 'timeout' },
          }
        }

        case 'cancel': {
          const cancelled = await manager.cancel(`workflow-${op.run_id}`, op.run_id)
          return {
            output: cancelled ? `Cancelled ${op.run_id}` : `Failed to cancel ${op.run_id}`,
            metadata: { runId: op.run_id, cancelled },
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      manager.close()
    }
  },
})
