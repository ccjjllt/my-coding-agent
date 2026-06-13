// ============================================================
// TodoWriteTool — 写 TODO 列表
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

export const TodoWriteTool = buildTool({
  name: 'TodoWrite',
  description: 'Write a TODO list to TODO.md in the project root. Useful for tracking tasks across sessions.',
  inputSchema: {
    type: 'object',
    properties: {
      items: { type: 'array', items: { type: 'string' }, description: 'TODO items' },
      append: { type: 'boolean', description: 'Append to existing list (default: overwrite)', default: false },
    },
    required: ['items'],
  },
  category: 'other',

  call: async (input, context) => {
    const path = join(context.cwd, 'TODO.md')

    let content = ''
    if (input.append) {
      try { content = await readFile(path, 'utf-8') } catch {}
    }

    if (!content) content = '# TODO\n\n'
    const newItems = input.items.map(item => `- [ ] ${item}`).join('\n')
    content = input.append ? content + '\n' + newItems + '\n' : '# TODO\n\n' + newItems + '\n'

    await atomicWriteFile(path, content, 'utf-8')
    return { output: `Updated ${path} (${input.items.length} items)`, metadata: { path, count: input.items.length } }
  },
})
