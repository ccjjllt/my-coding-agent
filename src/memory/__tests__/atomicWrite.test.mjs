import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { readdir, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { atomicWriteFile, atomicWriteFileSync, atomicWriteWithTempFile } from '../atomicWrite.mjs'

describe('atomicWriteFile', () => {
  it('replaces an existing file and leaves no temporary files behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atomic-write-'))
    try {
      const filePath = join(dir, 'checkpoint.md')

      await atomicWriteFile(filePath, 'first', 'utf-8')
      await atomicWriteFile(filePath, 'second', 'utf-8')

      assert.equal(await readFile(filePath, 'utf-8'), 'second')
      assert.deepEqual((await readdir(dir)).sort(), ['checkpoint.md'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('supports external writers that produce a temp file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'atomic-temp-writer-'))
    try {
      const filePath = join(dir, 'deck.pptx')
      let tempPathSeen = ''

      await atomicWriteWithTempFile(filePath, async tempPath => {
        tempPathSeen = tempPath
        await writeFile(tempPath, 'ppt-bytes', 'utf-8')
      })

      assert.match(tempPathSeen, /\.tmp\.pptx$/)
      assert.equal(await readFile(filePath, 'utf-8'), 'ppt-bytes')
      assert.deepEqual((await readdir(dir)).sort(), ['deck.pptx'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('supports synchronous replacement without leaving temporary files behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atomic-write-sync-'))
    try {
      const filePath = join(dir, 'settings.json')

      atomicWriteFileSync(filePath, '{"value":1}', 'utf-8')
      atomicWriteFileSync(filePath, '{"value":2}', 'utf-8')

      assert.equal(await readFile(filePath, 'utf-8'), '{"value":2}')
      assert.deepEqual((await readdir(dir)).sort(), ['settings.json'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
