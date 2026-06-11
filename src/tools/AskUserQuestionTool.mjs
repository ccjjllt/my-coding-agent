// ============================================================
// AskUserQuestionTool — 向用户提问
// ============================================================

import { buildTool } from '../types/index.mjs'
import { createInterface } from 'readline'

export const AskUserQuestionTool = buildTool({
  name: 'AskUserQuestion',
  description: 'Ask the user a question and wait for their response. Use when you need clarification or a decision.',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The question to ask' },
      options: { type: 'array', items: { type: 'string' }, description: 'Optional multiple-choice options' },
    },
    required: ['question'],
  },
  category: 'other',
  isReadOnly: () => true,
  canUseWithoutAsk: true,

  call: async (input, context) => {
    return new Promise((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout })

      let prompt = `\n💬 ${input.question}`
      if (input.options?.length) {
        prompt += '\n' + input.options.map((o, i) => `  ${i + 1}. ${o}`).join('\n')
        prompt += '\n> '
      } else {
        prompt += '\n> '
      }

      rl.question(prompt, (answer) => {
        rl.close()
        resolve({ output: answer.trim() || '(no answer)' })
      })
    })
  },
})
