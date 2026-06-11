// ============================================================
// AgentTool — 启动子 Agent（完整版）
// ============================================================

import { buildTool } from '../types/index.mjs'

export const AgentTool = buildTool({
  name: 'Agent',
  description: `Launch a sub-agent to handle complex, multi-step tasks. Each agent type has specialized capabilities:

Available agent types:
- general-purpose: Catch-all for research, code analysis, multi-step tasks. Has all tools.
- Explore: Fast read-only code search. Use for finding files, patterns, understanding codebases. Very fast (Haiku model).
- Plan: Software architect. Produces implementation plans with critical files and risks. Read-only.
- verification: Adversarial verification specialist. Runs in background. Checks correctness, completeness, regressions.
- claude-code-guide: Documentation lookup. Answers questions about Claude Code features.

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
        description: 'Agent type: general-purpose, Explore, Plan, verification, claude-code-guide',
        enum: ['general-purpose', 'Explore', 'Plan', 'verification', 'claude-code-guide', 'statusline-setup'],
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

    // 1. 查找 Agent 定义
    const agentDef = getBuiltInAgent(agentType)
      || getAgentDefinition(agentType, context.cwd || process.cwd())

    if (!agentDef) {
      return {
        output: `Unknown agent type: "${agentType}". Available: general-purpose, Explore, Plan, verification, claude-code-guide`,
        isError: true,
      }
    }

    // 2. 显示颜色
    const color = agentDef.color || AGENT_COLORS[agentType] || 'white'

    // 3. 后台执行
    if (input.run_in_background || agentDef.background) {
      return await runInBackground(agentDef, input, context, onProgress)
    }

    // 4. 同步执行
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
    })

    return finalizeAgentTool(result)
  },
})

/**
 * 后台执行 Agent
 */
async function runInBackground(agentDef, input, context, onProgress) {
  const { runAgent } = await import('../agents/index.mjs')

  // 创建后台任务 ID
  const taskId = `agent-${Date.now().toString(36)}`

  // 启动后台执行（不等待完成）
  const runInBackgroundTask = async () => {
    let output = ''
    const startTime = Date.now()

    try {
      for await (const event of runAgent({
        prompt: input.prompt,
        agentDef,
        parentMessages: context.messages || [],
        parentModel: context.model || 'claude-sonnet-4-20250514',
        cwd: context.cwd || process.cwd(),
        provider: context.provider,
        providerKey: context.providerKey,
      })) {
        if (event.type === 'text_delta') {
          output += event.data.text
        }
        if (event.type === 'agent_complete') {
          // 通知完成
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
          if (onProgress) {
            onProgress({
              type: 'background_agent_complete',
              data: {
                taskId,
                agentType: agentDef.agentType,
                output: event.data.output,
                elapsed,
                tokens: event.data.tokens,
              },
            })
          }
        }
      }
    } catch (err) {
      if (onProgress) {
        onProgress({
          type: 'background_agent_error',
          data: { taskId, agentType: agentDef.agentType, error: err.message },
        })
      }
    }
  }

  // 不等待 — 立即返回
  runInBackgroundTask().catch(() => {})

  return {
    output: `Background agent started (${agentDef.agentType}). Task ID: ${taskId}`,
    metadata: {
      taskId,
      agentType: agentDef.agentType,
      background: true,
    },
  }
}
