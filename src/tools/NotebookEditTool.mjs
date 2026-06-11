// ============================================================
// NotebookEditTool — Jupyter Notebook 编辑
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile, writeFile } from 'fs/promises'
import { resolve } from 'path'

export const NotebookEditTool = buildTool({
  name: 'NotebookEdit',
  description: 'Edit cells in a Jupyter Notebook (.ipynb) file. Can replace, insert, or delete cells.',
  inputSchema: {
    type: 'object',
    properties: {
      notebook_path: { type: 'string', description: 'Path to the .ipynb file' },
      cell_number: { type: 'number', description: '0-indexed cell number' },
      new_source: { type: 'string', description: 'New source code for the cell' },
      cell_type: { type: 'string', enum: ['code', 'markdown'], description: 'Cell type' },
      edit_mode: { type: 'string', enum: ['replace', 'insert', 'delete'], default: 'replace' },
    },
    required: ['notebook_path', 'new_source'],
  },
  category: 'file',

  call: async (input, context) => {
    const path = resolve(context.cwd, input.notebook_path)
    try {
      const raw = await readFile(path, 'utf-8')
      const notebook = JSON.parse(raw)

      if (!notebook.cells) return { output: 'Invalid notebook format', isError: true }

      const idx = input.cell_number ?? 0

      if (input.edit_mode === 'delete') {
        if (idx < 0 || idx >= notebook.cells.length) return { output: `Cell ${idx} out of range`, isError: true }
        notebook.cells.splice(idx, 1)
      } else if (input.edit_mode === 'insert') {
        const newCell = {
          cell_type: input.cell_type || 'code',
          source: input.new_source.split('\n').map((l, i, a) => i < a.length - 1 ? l + '\n' : l),
          metadata: {},
          outputs: [],
        }
        notebook.cells.splice(idx + 1, 0, newCell)
      } else {
        if (idx < 0 || idx >= notebook.cells.length) return { output: `Cell ${idx} out of range`, isError: true }
        notebook.cells[idx].source = input.new_source.split('\n').map((l, i, a) => i < a.length - 1 ? l + '\n' : l)
        if (input.cell_type) notebook.cells[idx].cell_type = input.cell_type
      }

      await writeFile(path, JSON.stringify(notebook, null, 1), 'utf-8')
      return { output: `Cell ${idx} ${input.edit_mode || 'replace'}d in ${path}` }
    } catch (err) {
      return { output: `Error: ${err.message}`, isError: true }
    }
  },
})
