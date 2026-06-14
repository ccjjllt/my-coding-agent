// ============================================================
// TodoWriteTool - durable TODO.md writer
// ============================================================

import { readFile } from 'fs/promises'
import { join } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { buildTool } from '../types/index.mjs'

async function readExistingTodo(path) {
  try {
    return await readFile(path, 'utf-8')
  } catch (err) {
    if (err?.code === 'ENOENT') return ''
    throw new Error(`Failed to read existing TODO file ${path}: ${err.message}`, { cause: err })
  }
}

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

  // P1.6：与其他文件写入工具（FileWrite/Edit/NotebookEdit）保持一致——
  // TodoWrite 会原子写入 cwd/TODO.md，应标记为 destructive，让权限系统
  // 一致地对待它（acceptEdits 自动放行、dontAsk/plan 模式拦截等）。
  isReadOnly: () => false,
  isDestructive: () => true,

  call: async (input, context) => {
    const path = join(context.cwd, 'TODO.md')

    try {
      const existing = input.append ? await readExistingTodo(path) : ''
      const newItems = input.items.map(item => `- [ ] ${item}`).join('\n')
      const base = existing || '# TODO\n\n'
      const content = input.append ? `${base}\n${newItems}\n` : `# TODO\n\n${newItems}\n`

      await atomicWriteFile(path, content, 'utf-8')
      return { output: `Updated ${path} (${input.items.length} items)`, metadata: { path, count: input.items.length, atomic: true } }
    } catch (err) {
      return { output: `Error writing TODO file: ${err.message}`, isError: true, metadata: { path } }
    }
  },
})
