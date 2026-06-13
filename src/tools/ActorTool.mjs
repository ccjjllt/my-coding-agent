// ============================================================
// ActorTool - sub-agent lifecycle management tool.
// ============================================================

import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

function createManager(context, baseDir) {
  return context?.spawnManagerFactory ? context.spawnManagerFactory(baseDir) : new SpawnManager(baseDir)
}

function detachBackgroundManager(manager) {
  void manager.waitForIdle().finally(() => manager.close())
}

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
    const manager = createManager(context, baseDir)
    const op = input.operation
    const sessionId = op.session_id || 'current'
    let keepManagerAlive = false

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
            cwd: context.cwd,
            parentMessages: context.messages || [],
            parentModel: context.model,
            provider: context.provider,
            providerKey: context.providerKey,
            runtimeConfig: context.runtimeConfig,
            permissionCtx: context.permissionCtx,
          })
          if (result.status === 'failed') {
            return {
              output: `Failed to spawn ${result.actorId} in session ${result.sessionId}: ${result.error || 'unknown error'}`,
              isError: true,
              metadata: { actorId: result.actorId, sessionId: result.sessionId, status: result.status },
            }
          }
          if (op.background) {
            keepManagerAlive = true
            detachBackgroundManager(manager)
          }
          return {
            output: `Spawned ${result.actorId} in session ${result.sessionId}`,
            metadata: { actorId: result.actorId, sessionId: result.sessionId, status: result.status },
          }
        }

        case 'list': {
          const actors = await manager.listActive()
          const lines = actors.map(a => `${a.actorId} ${a.status} - ${a.description || ''}`)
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
            metadata: { actorId: actor.actorId, status: actor.status },
          }
        }

        case 'status': {
          const actor = await manager.getStatus(sessionId, op.actor_id)
          if (!actor) return { output: `Actor ${op.actor_id} not found`, isError: true }
          return {
            output: `${actor.actorId}: ${actor.status} (${actor.agent})`,
            metadata: { actorId: actor.actorId, status: actor.status },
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
      if (!keepManagerAlive) manager.close()
    }
  },
})
