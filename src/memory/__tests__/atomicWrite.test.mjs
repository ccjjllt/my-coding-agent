import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { atomicWriteFile } from '../atomicWrite.mjs'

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
})
