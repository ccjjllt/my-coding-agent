// ============================================================
// NotebookEditTool — Jupyter Notebook 编辑
// ============================================================

import { buildTool } from '../types/index.mjs'
import { readFile, stat } from 'fs/promises'
import { extname, resolve } from 'path'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { checkPathSafety } from '../permissions/filesystem.mjs'

export const MAX_NOTEBOOK_EDIT_BYTES = 5 * 1024 * 1024
export const MAX_NOTEBOOK_SOURCE_BYTES = 1024 * 1024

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

  isReadOnly: () => false,
  isDestructive: () => true,

  call: async (input, context) => {
    const cwd = context?.cwd || process.cwd()
    const path = resolve(cwd, input.notebook_path)
    try {
      if (context?.signal?.aborted) return abortedNotebookResult(path, context.signal.reason)

      const safety = checkPathSafety(input.notebook_path, cwd)
      if (!safety.safe) {
        return { output: `Error: ${safety.message}`, isError: true, metadata: { filePath: path, safety: false } }
      }
      if (extname(path).toLowerCase() !== '.ipynb') {
        return { output: 'Error: NotebookEdit only edits .ipynb files.', isError: true, metadata: { filePath: path, invalidExtension: true } }
      }
      const sourceBytes = Buffer.byteLength(String(input.new_source ?? ''), 'utf-8')
      if (sourceBytes > MAX_NOTEBOOK_SOURCE_BYTES) {
        return {
          output: `Error: new_source is too large for NotebookEdit (${sourceBytes} bytes; limit ${MAX_NOTEBOOK_SOURCE_BYTES}).`,
          isError: true,
          metadata: { filePath: path, sourceBytes, sourceLimitBytes: MAX_NOTEBOOK_SOURCE_BYTES },
        }
      }

      const fileStat = await stat(path)
      if (fileStat.isDirectory()) return { output: `Error: ${path} is a directory, not a notebook file`, isError: true }
      if (fileStat.size > MAX_NOTEBOOK_EDIT_BYTES) {
        return {
          output: `Error: ${path} is too large for NotebookEdit (${fileStat.size} bytes; limit ${MAX_NOTEBOOK_EDIT_BYTES}).`,
          isError: true,
          metadata: { filePath: path, fileSizeBytes: fileStat.size, sizeLimitBytes: MAX_NOTEBOOK_EDIT_BYTES },
        }
      }

      const raw = await readFile(path, 'utf-8')
      const notebook = JSON.parse(raw)

      if (typeof notebook !== 'object' || notebook === null || !Array.isArray(notebook.cells)) {
        return { output: 'Invalid notebook format', isError: true, metadata: { filePath: path, invalidNotebook: true } }
      }

      const idx = normalizeCellIndex(input.cell_number ?? 0)
      if (idx === null) return { output: 'Error: cell_number must be a non-negative integer', isError: true }
      const editMode = input.edit_mode || 'replace'

      if (editMode === 'delete') {
        if (idx < 0 || idx >= notebook.cells.length) return { output: `Cell ${idx} out of range`, isError: true }
        notebook.cells.splice(idx, 1)
      } else if (editMode === 'insert') {
        if (idx > notebook.cells.length) return { output: `Cell ${idx} out of range`, isError: true }
        const newCell = {
          cell_type: input.cell_type || 'code',
          source: sourceToNotebookLines(String(input.new_source ?? '')),
          metadata: {},
          outputs: [],
        }
        notebook.cells.splice(idx + 1, 0, newCell)
      } else {
        if (idx < 0 || idx >= notebook.cells.length) return { output: `Cell ${idx} out of range`, isError: true }
        notebook.cells[idx].source = sourceToNotebookLines(String(input.new_source ?? ''))
        if (input.cell_type) notebook.cells[idx].cell_type = input.cell_type
      }

      await atomicWriteFile(path, JSON.stringify(notebook, null, 1), 'utf-8')
      return { output: `Cell ${idx} ${editMode}d in ${path}`, metadata: { filePath: path, cell: idx, editMode, atomic: true } }
    } catch (err) {
      if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return abortedNotebookResult(path, err)
      return { output: `Error: ${err.message}`, isError: true }
    }
  },
})

function sourceToNotebookLines(source) {
  return source.split('\n').map((line, index, lines) => index < lines.length - 1 ? line + '\n' : line)
}

function normalizeCellIndex(value) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0) return null
  return number
}

function abortedNotebookResult(filePath, reason) {
  const detail = reason?.message || reason || 'operation aborted'
  return {
    output: `NotebookEdit aborted: ${detail}`,
    isError: true,
    metadata: { filePath, aborted: true },
  }
}
