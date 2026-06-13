import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import {
  FileReadTool,
  MAX_FILE_READ_LIMIT,
  MAX_FILE_READ_SCAN_BYTES,
} from './FileReadTool.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'fileread-tool-'))
  return Promise.resolve(fn(cwd)).finally(() => rmSync(cwd, { recursive: true, force: true }))
}

describe('FileReadTool', () => {
  it('reads a bounded line range with stable line numbers', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'sample.txt'), 'alpha\nbeta\ngamma\ndelta\n', 'utf-8')

    const result = await FileReadTool.call({ file_path: 'sample.txt', offset: 1, limit: 2 }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.output, '2\tbeta\n3\tgamma')
    assert.equal(result.metadata.returnedLines, 2)
    assert.equal(result.metadata.truncated, false)
  }))

  it('clamps very large requested limits to the product maximum', async () => withTempDir(async (cwd) => {
    const content = Array.from({ length: MAX_FILE_READ_LIMIT + 5 }, (_, i) => `line-${i + 1}`).join('\n')
    writeFileSync(join(cwd, 'large.txt'), content, 'utf-8')

    const result = await FileReadTool.call({ file_path: 'large.txt', limit: MAX_FILE_READ_LIMIT + 1000 }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.returnedLines, MAX_FILE_READ_LIMIT)
    assert.equal(result.metadata.truncated, true)
    assert.equal(result.metadata.scanTruncated, false)
    assert.equal(result.metadata.lineTruncated, false)
    assert.match(result.output, /limit clamped/)
  }))

  it('rejects binary-looking files before decoding them as text', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'payload.bin'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]))

    const result = await FileReadTool.call({ file_path: 'payload.bin' }, { cwd })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.binary, true)
    assert.match(result.output, /binary file/)
  }))

  it('returns an aborted result when the parent signal is already cancelled', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'sample.txt'), 'alpha\n', 'utf-8')
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    const result = await FileReadTool.call({ file_path: 'sample.txt' }, { cwd, signal: controller.signal })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.aborted, true)
    assert.match(result.output, /cancelled/)
  }))

  it('stops scanning oversized single-line text files', async () => withTempDir(async (cwd) => {
    writeFileSync(join(cwd, 'one-line.txt'), 'x'.repeat(MAX_FILE_READ_SCAN_BYTES + 2048), 'utf-8')

    const result = await FileReadTool.call({ file_path: 'one-line.txt', limit: 1 }, { cwd })

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.truncated, true)
    assert.equal(result.metadata.scanTruncated, true)
    assert.equal(result.metadata.lineTruncated, true)
    assert.ok(result.metadata.scannedBytes <= MAX_FILE_READ_SCAN_BYTES)
    assert.match(result.output, /stopped after scanning/)
    assert.match(result.output, /one or more lines were shortened/)
  }))
})
