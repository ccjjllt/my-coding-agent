// ============================================================
// WorkflowTool - multi-agent workflow orchestration tool.
// ============================================================

import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'idle'])

function createManager(context, baseDir) {
  return context?.spawnManagerFactory ? context.spawnManagerFactory(baseDir) : new SpawnManager(baseDir)
}

function detachBackgroundManager(manager) {
  void manager.waitForIdle().finally(() => manager.close())
}

function makeRunId(sessionId, actorId) {
  return `${sessionId}:${actorId}`
}

function parseRunId(runId) {
  const value = String(runId || '')
  const separator = value.lastIndexOf(':')
  if (separator <= 0 || separator === value.length - 1) return null
  return { sessionId: value.slice(0, separator), actorId: value.slice(separator + 1) }
}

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
    const manager = createManager(context, baseDir)
    const op = input.operation
    let keepManagerAlive = false

    try {
      switch (op.action) {
        case 'run': {
          const sessionId = `workflow-${Date.now()}`
          const result = await manager.spawn({
            sessionId,
            agentType: 'general',
            task: op.script || op.name || 'Workflow task',
            description: `Workflow: ${op.name || 'custom'}`,
            contextMode: 'full',
            background: true,
            cwd: context.cwd,
            parentMessages: context.messages || [],
            parentModel: context.model,
            provider: context.provider,
            providerKey: context.providerKey,
            runtimeConfig: context.runtimeConfig,
            permissionCtx: context.permissionCtx,
          })
          const runId = makeRunId(result.sessionId || sessionId, result.actorId)
          if (result.status === 'failed') {
            return {
              output: `Workflow failed to start. run_id: ${runId}\n${result.error || ''}`.trim(),
              isError: true,
              metadata: { runId, sessionId: result.sessionId || sessionId, actorId: result.actorId, status: result.status },
            }
          }
          keepManagerAlive = true
          detachBackgroundManager(manager)
          return {
            output: `Workflow started. run_id: ${runId}`,
            metadata: { runId, sessionId: result.sessionId || sessionId, actorId: result.actorId, status: result.status },
          }
        }

        case 'status': {
          const ref = parseRunId(op.run_id)
          if (!ref) return { output: 'Workflow run_id must be in session:actor format', isError: true }
          const actor = await manager.getStatus(ref.sessionId, ref.actorId)
          if (!actor) return { output: `Workflow ${op.run_id} not found`, isError: true }
          return {
            output: `${actor.actorId}: ${actor.status}`,
            metadata: { runId: op.run_id, sessionId: ref.sessionId, actorId: ref.actorId, status: actor.status },
          }
        }

        case 'wait': {
          const ref = parseRunId(op.run_id)
          if (!ref) return { output: 'Workflow run_id must be in session:actor format', isError: true }
          const timeout = op.timeout_ms || 60000
          const start = Date.now()
          while (Date.now() - start < timeout) {
            const actor = await manager.getStatus(ref.sessionId, ref.actorId)
            if (!actor) return { output: `Workflow ${op.run_id} not found`, isError: true }
            if (TERMINAL_STATUSES.has(actor.status)) {
              return {
                output: `Workflow ${op.run_id}: ${actor.status}`,
                isError: actor.status === 'failed',
                metadata: { runId: op.run_id, sessionId: ref.sessionId, actorId: ref.actorId, status: actor.status },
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
          const ref = parseRunId(op.run_id)
          if (!ref) return { output: 'Workflow run_id must be in session:actor format', isError: true }
          const cancelled = await manager.cancel(ref.sessionId, ref.actorId)
          return {
            output: cancelled ? `Cancelled ${op.run_id}` : `Failed to cancel ${op.run_id}`,
            metadata: { runId: op.run_id, sessionId: ref.sessionId, actorId: ref.actorId, cancelled },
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
