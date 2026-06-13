import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import { GrepTool, MAX_GREP_RESULTS } from './GrepTool.mjs'
import { GlobTool, RETURNED_GLOB_RESULTS } from './GlobTool.mjs'
import { FileEditTool, MAX_FILE_EDIT_BYTES } from './FileEditTool.mjs'
import { FileWriteTool, MAX_FILE_WRITE_BYTES } from './FileWriteTool.mjs'
import { NotebookEditTool, MAX_NOTEBOOK_EDIT_BYTES, MAX_NOTEBOOK_SOURCE_BYTES } from './NotebookEditTool.mjs'

function withTempDir(fn) {
  const root = mkdtempSync(join(tmpdir(), 'search-edit-tools-'))
  return Promise.resolve(fn(root)).finally(() => rmSync(root, { recursive: true, force: true }))
}

describe('GrepTool hardening', () => {
  it('treats shell-looking patterns as data instead of commands', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'notes.txt'), 'needle; touch hacked\nplain needle\n', 'utf-8')

    const result = await GrepTool.call({ pattern: 'needle; touch hacked', path: '.' }, { cwd })

    assert.equal(result.isError || false, false)
    assert.match(result.output, /needle; touch hacked/)
    assert.equal(existsSync(join(cwd, 'hacked')), false)
  }))

  it('rejects search paths outside the workspace', async () => withTempDir(async (root) => {
    const cwd = join(root, 'workspace')
    await mkdir(cwd)
    await writeFile(join(root, 'outside.txt'), 'secret needle\n', 'utf-8')

    const result = await GrepTool.call({ pattern: 'needle', path: '..' }, { cwd })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.pathOutsideWorkspace, true)
  }))

  it('clamps very large max_results requests', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'many.txt'), Array.from({ length: MAX_GREP_RESULTS + 5 }, (_, i) => `needle-${i}`).join('\n'), 'utf-8')

    const result = await GrepTool.call({ pattern: 'needle', max_results: MAX_GREP_RESULTS + 1000 }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.maxResults, MAX_GREP_RESULTS)
    assert.equal(result.metadata.truncated, true)
  }))
})

describe('GlobTool hardening', () => {
  it('rejects search roots outside the workspace', async () => withTempDir(async (root) => {
    const cwd = join(root, 'workspace')
    await mkdir(cwd)
    await writeFile(join(root, 'outside.txt'), 'secret\n', 'utf-8')

    const result = await GlobTool.call({ pattern: '**/*.txt', path: '..' }, { cwd })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.pathOutsideWorkspace, true)
  }))

  it('returns a bounded file list with truncation metadata', async () => withTempDir(async (cwd) => {
    for (let i = 0; i < RETURNED_GLOB_RESULTS + 5; i++) {
      writeFileSync(join(cwd, `file-${String(i).padStart(3, '0')}.txt`), 'x', 'utf-8')
    }

    const result = await GlobTool.call({ pattern: '**/*.txt' }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.returned, RETURNED_GLOB_RESULTS)
    assert.equal(result.metadata.truncated, true)
    assert.equal(result.metadata.files.length, RETURNED_GLOB_RESULTS)
  }))
})

describe('FileEditTool hardening', () => {
  it('edits text files through the atomic write path', async () => withTempDir(async (cwd) => {
    const filePath = join(cwd, 'sample.txt')
    writeFileSync(filePath, 'alpha beta\n', 'utf-8')

    const result = await FileEditTool.call({ file_path: 'sample.txt', old_string: 'beta', new_string: 'gamma' }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.atomic, true)
    assert.equal(readFileSync(filePath, 'utf-8'), 'alpha gamma\n')
  }))

  it('rejects dangerous write targets internally', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, '.env'), 'TOKEN=old\n', 'utf-8')

    const result = await FileEditTool.call({ file_path: '.env', old_string: 'old', new_string: 'new' }, { cwd })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.safety, false)
    assert.equal(readFileSync(join(cwd, '.env'), 'utf-8'), 'TOKEN=old\n')
  }))

  it('rejects binary-looking files and oversized edits', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'payload.bin'), Buffer.from([0x00, 0xff, 0x01, 0x02]))
    writeFileSync(join(cwd, 'huge.txt'), 'x'.repeat(MAX_FILE_EDIT_BYTES + 1), 'utf-8')

    const binary = await FileEditTool.call({ file_path: 'payload.bin', old_string: 'x', new_string: 'y' }, { cwd })
    const huge = await FileEditTool.call({ file_path: 'huge.txt', old_string: 'x', new_string: 'y' }, { cwd })

    assert.equal(binary.isError, true)
    assert.equal(binary.metadata.binary, true)
    assert.equal(huge.isError, true)
    assert.equal(huge.metadata.sizeLimitBytes, MAX_FILE_EDIT_BYTES)
  }))
})

describe('FileWriteTool hardening', () => {
  it('writes through the atomic write path', async () => withTempDir(async (cwd) => {
    const result = await FileWriteTool.call({ file_path: 'nested/sample.txt', content: 'hello\n' }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.atomic, true)
    assert.equal(readFileSync(join(cwd, 'nested', 'sample.txt'), 'utf-8'), 'hello\n')
  }))

  it('rejects dangerous targets and oversized content internally', async () => withTempDir(async (cwd) => {
    const dangerous = await FileWriteTool.call({ file_path: '.env', content: 'TOKEN=new\n' }, { cwd })
    const huge = await FileWriteTool.call({ file_path: 'huge.txt', content: 'x'.repeat(MAX_FILE_WRITE_BYTES + 1) }, { cwd })

    assert.equal(dangerous.isError, true)
    assert.equal(dangerous.metadata.safety, false)
    assert.equal(existsSync(join(cwd, '.env')), false)
    assert.equal(huge.isError, true)
    assert.equal(huge.metadata.sizeLimitBytes, MAX_FILE_WRITE_BYTES)
  }))
})

describe('NotebookEditTool hardening', () => {
  it('edits notebook cells through the atomic write path', async () => withTempDir(async (cwd) => {
    const notebookPath = join(cwd, 'demo.ipynb')
    writeFileSync(notebookPath, JSON.stringify({ cells: [{ cell_type: 'code', source: ['old\n'], metadata: {}, outputs: [] }], metadata: {}, nbformat: 4, nbformat_minor: 5 }), 'utf-8')

    const result = await NotebookEditTool.call({ notebook_path: 'demo.ipynb', cell_number: 0, new_source: 'new\ncode' }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.atomic, true)
    const notebook = JSON.parse(readFileSync(notebookPath, 'utf-8'))
    assert.deepEqual(notebook.cells[0].source, ['new\n', 'code'])
  }))

  it('rejects dangerous targets and non-notebook extensions', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, '.env'), '{}', 'utf-8')
    writeFileSync(join(cwd, 'notes.txt'), '{}', 'utf-8')

    const dangerous = await NotebookEditTool.call({ notebook_path: '.env', new_source: 'x' }, { cwd })
    const extension = await NotebookEditTool.call({ notebook_path: 'notes.txt', new_source: 'x' }, { cwd })

    assert.equal(dangerous.isError, true)
    assert.equal(dangerous.metadata.safety, false)
    assert.equal(extension.isError, true)
    assert.equal(extension.metadata.invalidExtension, true)
  }))

  it('rejects oversized notebook and source payloads', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'huge.ipynb'), 'x'.repeat(MAX_NOTEBOOK_EDIT_BYTES + 1), 'utf-8')
    writeFileSync(join(cwd, 'demo.ipynb'), JSON.stringify({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }), 'utf-8')

    const hugeFile = await NotebookEditTool.call({ notebook_path: 'huge.ipynb', new_source: 'x' }, { cwd })
    const hugeSource = await NotebookEditTool.call({ notebook_path: 'demo.ipynb', new_source: 'x'.repeat(MAX_NOTEBOOK_SOURCE_BYTES + 1) }, { cwd })

    assert.equal(hugeFile.isError, true)
    assert.equal(hugeFile.metadata.sizeLimitBytes, MAX_NOTEBOOK_EDIT_BYTES)
    assert.equal(hugeSource.isError, true)
    assert.equal(hugeSource.metadata.sourceLimitBytes, MAX_NOTEBOOK_SOURCE_BYTES)
  }))
})
