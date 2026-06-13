// ============================================================
// AgentTool 鈥?鍚姩瀛?Agent锛堝畬鏁寸増锛?
// ============================================================

import { buildTool } from '../types/index.mjs'
import { acquireSpawnManager } from '../actor/sharedSpawnManager.mjs'
import { join } from 'path'

function mergeAgentDef(base, override) {
  if (!override) return base
  if (!base) return override
  return {
    ...base,
    ...override,
    agentType: base.agentType || override.agentType,
    whenToUse: override.whenToUse || override.description || base.whenToUse || '',
    getSystemPrompt: override.hasPrompt ? override.getSystemPrompt : base.getSystemPrompt,
    tools: override.tools || base.tools,
    disallowedTools: override.disallowedTools || base.disallowedTools,
  }
}

export const AgentTool = buildTool({
  name: 'Agent',
  description: `Launch a sub-agent to handle complex, multi-step tasks. Each agent type has specialized capabilities:

Available agent types:
- general-purpose: Catch-all for research, code analysis, multi-step tasks. Has all tools.
- Explore: Fast read-only code search. Use for finding files, patterns, understanding codebases. Very fast (Haiku model).
- Plan: Software architect. Produces implementation plans with critical files and risks. Read-only.
- verification: Adversarial verification specialist. Runs in background. Checks correctness, completeness, regressions.
- chovy-code-guide: Documentation lookup. Answers questions about Chovy Code features.

When to use:
- Fan out independent work to multiple agents in parallel
- Delegate time-consuming research while you continue working
- Use Explore for broad codebase searches (faster than doing it yourself)
- Use Plan before major refactors or new features
- Use verification after significant code changes`,

  inputSchema: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description: 'The task for the agent to perform',
      },
      description: {
        type: 'string',
        description: 'Short 3-5 word description of the task',
      },
      subagent_type: {
        type: 'string',
        description: 'Agent type. Built-ins include general-purpose, Explore, Plan, verification, chovy-code-guide; project custom agents are also allowed.',
      },
      model: {
        type: 'string',
        description: 'Optional model override (e.g. haiku, sonnet, opus, or specific model ID)',
      },
      run_in_background: {
        type: 'boolean',
        description: 'Set to true to run this agent in the background. You will be notified when it completes.',
      },
      isolation: {
        type: 'string',
        enum: ['worktree'],
        description: 'Isolation mode. "worktree" creates a temporary git worktree.',
      },
    },
    required: ['prompt'],
  },

  category: 'ai',
  isReadOnly: () => false,
  searchHint: 'sub-agent delegate task parallel background',

  call: async (input, context, canUseTool, parentMessage, onProgress) => {
    const {
      getAgentDefinition,
      getBuiltInAgent,
      runAgentSync,
      finalizeAgentTool,
      AGENT_COLORS,
    } = await import('../agents/index.mjs')

    const agentType = input.subagent_type || 'general-purpose'

    // 1. 鏌ユ壘 Agent 瀹氫箟
    const configuredAgent = await getConfiguredAgent(agentType, context)
    const agentDef = mergeAgentDef(
      getBuiltInAgent(agentType) || getAgentDefinition(agentType, context.cwd || process.cwd()),
      configuredAgent,
    )

    if (!agentDef) {
      return {
        output: `Unknown agent type: "${agentType}". Available: general-purpose, Explore, Plan, verification, chovy-code-guide`,
        isError: true,
      }
    }

    // 2. 鏄剧ず棰滆壊
    const color = agentDef.color || AGENT_COLORS[agentType] || 'white'

    // 3. 鍚庡彴鎵ц
    if (input.run_in_background || agentDef.background) {
      return await runInBackground(agentDef, input, context, onProgress)
    }

    // 4. 鍚屾鎵ц
    const result = await runAgentSync({
      prompt: input.prompt,
      agentDef,
      parentMessages: context.messages || [],
      parentModel: context.model || 'claude-sonnet-4-20250514',
      cwd: context.cwd || process.cwd(),
      onProgress,
      maxTurns: agentDef.maxTurns,
      provider: context.provider,
      providerKey: context.providerKey,
      config: context.runtimeConfig,
      permissionCtx: context.permissionCtx,
      signal: context.signal,
    })

    return finalizeAgentTool(result)
  },
})

/**
 * 鍚庡彴鎵ц Agent
 */
async function runInBackground(agentDef, input, context, onProgress) {
  const baseDir = join(context.cwd || process.cwd(), '.chovy', 'memory')
  const acquired = acquireSpawnManager(baseDir, { factory: context?.spawnManagerFactory })
  const manager = acquired.manager
  let backgroundStarted = false

  try {
    const result = await manager.spawn({
      sessionId: context.sessionId || 'current',
      agentType: agentDef.agentType || input.subagent_type || 'general-purpose',
      task: input.prompt,
      description: input.description || (input.prompt || '').slice(0, 80) || 'Background agent',
      contextMode: 'full',
      background: true,
      cwd: context.cwd || process.cwd(),
      parentMessages: context.messages || [],
      parentModel: context.model || 'claude-sonnet-4-20250514',
      provider: context.provider,
      providerKey: context.providerKey,
      runtimeConfig: context.runtimeConfig,
      permissionCtx: context.permissionCtx,
      agentDef,
    })

    if (result.status === 'failed') {
      return {
        output: `Background agent failed to start (${agentDef.agentType}). Actor: ${result.actorId || '(none)'}\n${result.error || ''}`.trim(),
        isError: true,
        metadata: {
          actorId: result.actorId,
          sessionId: result.sessionId,
          agentType: agentDef.agentType,
          status: result.status,
          background: true,
        },
      }
    }

    backgroundStarted = true
    onProgress?.({
      type: 'background_agent_started',
      data: {
        actorId: result.actorId,
        sessionId: result.sessionId,
        agentType: agentDef.agentType,
      },
    })

    return {
      output: `Background agent started (${agentDef.agentType}). Actor: ${result.sessionId}:${result.actorId}`,
      metadata: {
        actorId: result.actorId,
        sessionId: result.sessionId,
        runId: `${result.sessionId}:${result.actorId}`,
        agentType: agentDef.agentType,
        background: true,
        status: result.status,
      },
    }
  } finally {
    acquired.release({ background: backgroundStarted })
  }
}

async function getConfiguredAgent(agentType, context) {
  const { AgentLoader } = await import('../agents/AgentLoader.mjs')
  const loader = new AgentLoader({ cwd: context.cwd || process.cwd() })
  const agents = await loader.load(context.runtimeConfig || {})
  const agent = agents.find(a => a.name === agentType || a.agentType === agentType)
  if (!agent) return null
  return {
    agentType: agent.agentType || agent.name,
    whenToUse: agent.description || '',
    source: agent.source || 'config',
    tools: agent.tools || ['*'],
    model: agent.model || 'inherit',
    provider: agent.provider,
    providerKey: agent.providerKey || agent.provider,
    apiKey: agent.apiKey,
    baseURL: agent.baseURL,
    maxTurns: agent.maxTurns || agent.steps || 12,
    permissionMode: typeof agent.permissionMode === 'string'
      ? agent.permissionMode
      : typeof agent.permission === 'string' ? agent.permission : undefined,
    color: agent.color,
    hasPrompt: !!agent.prompt,
    getSystemPrompt: () => agent.prompt || '',
  }
}
