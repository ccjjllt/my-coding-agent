import { buildTool } from '../types/index.mjs'
import { GoalManager } from '../goal/GoalManager.mjs'

const goalManager = new GoalManager()

export const GoalTool = buildTool({
  name: 'Goal',
  description: `Set and manage stop conditions for the session.
- When a goal is set, the agent continues until the condition is met
- An independent judge evaluates if the condition is satisfied
- Prevents premature stopping in autonomous work`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['set', 'get', 'clear'],
            description: 'Action to perform',
          },
          condition: { type: 'string', description: 'Stop condition' },
          session_id: { type: 'string', description: 'Session ID' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['get'].includes(input?.operation?.action),
  category: 'other',
  searchHint: 'goal stop condition judge',

  call: async (input, context) => {
    const op = input.operation
    const sessionId = op.session_id || 'current'

    switch (op.action) {
      case 'set': {
        goalManager.set(sessionId, op.condition)
        return {
          output: `Goal set: "${op.condition}"`,
          metadata: { condition: op.condition },
        }
      }

      case 'get': {
        const goal = goalManager.get(sessionId)
        if (!goal) return { output: 'No goal set' }
        return {
          output: `Current goal: "${goal.condition}"\nRe-entry count: ${goal.react}`,
          metadata: { condition: goal.condition, react: goal.react },
        }
      }

      case 'clear': {
        goalManager.clear(sessionId)
        return { output: 'Goal cleared' }
      }

      default:
        return { output: `Unknown action: ${op.action}`, isError: true }
    }
  },
})
