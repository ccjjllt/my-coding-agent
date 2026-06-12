// ============================================================
// ActorTool — Actor 子代理管理工具（Shell 风格的操作接口）
// ============================================================

import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

export const ActorTool = buildTool({
  name: 'Actor',
  description: `Manage sub-agents with lifecycle tracking.
- Spawn, list, get, status, cancel sub-agents
- Supports background execution for parallel work
- Automatically integrates with checkpoint system`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['spawn', 'list', 'get', 'status', 'cancel'],
            description: 'Action to perform',
          },
          actor_id: { type: 'string', description: 'Actor ID' },
          description: { type: 'string', description: 'Actor description' },
          agent_type: { type: 'string', description: 'Agent type (Explore, Plan, etc.)' },
          task: { type: 'string', description: 'Task for the agent' },
          session_id: { type: 'string', description: 'Session ID' },
          background: { type: 'boolean', description: 'Run in background' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['list', 'get', 'status'].includes(input?.operation?.action),
  category: 'ai',
  searchHint: 'actor spawn subagent background parallel',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new SpawnManager(baseDir)
    const op = input.operation
    const sessionId = op.session_id || 'current'

    try {
      switch (op.action) {
        case 'spawn': {
          const result = await manager.spawn({
            sessionId,
            agentType: op.agent_type || 'Explore',
            task: op.task || op.description,
            description: op.description || 'Subagent task',
            contextMode: 'full',
            background: op.background || false,
          })
          return {
            output: `Spawned ${result.actorId} in session ${result.sessionId}`,
            metadata: { actorId: result.actorId, sessionId: result.sessionId },
          }
        }

        case 'list': {
          const actors = await manager.listActive()
          const lines = actors.map(a => `${a.actor_id} ${a.status} — ${a.description}`)
          return {
            output: lines.length ? lines.join('\n') : 'No active actors',
            metadata: { count: actors.length },
          }
        }

        case 'get': {
          const actor = await manager.getStatus(sessionId, op.actor_id)
          if (!actor) return { output: `Actor ${op.actor_id} not found`, isError: true }
          return {
            output: JSON.stringify(actor, null, 2),
            metadata: { actorId: actor.actor_id, status: actor.status },
          }
        }

        case 'status': {
          const actor = await manager.getStatus(sessionId, op.actor_id)
          if (!actor) return { output: `Actor ${op.actor_id} not found`, isError: true }
          return {
            output: `${actor.actor_id}: ${actor.status} (${actor.agent})`,
            metadata: { actorId: actor.actor_id, status: actor.status },
          }
        }

        case 'cancel': {
          const cancelled = await manager.cancel(sessionId, op.actor_id)
          return {
            output: cancelled ? `Cancelled ${op.actor_id}` : `Failed to cancel ${op.actor_id}`,
            metadata: { actorId: op.actor_id, cancelled },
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
