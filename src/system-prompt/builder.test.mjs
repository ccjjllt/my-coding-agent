import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readChovyProjectInstructions } from './builder.mjs'

describe('system prompt project instruction loading', () => {
  it('returns empty context when project instruction files are genuinely missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-missing-'))
    try {
      assert.equal(await readChovyProjectInstructions(root), '')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('surfaces non-missing AGENTS.md read failures with path diagnostics', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-failure-'))
    const agentsPath = join(root, 'AGENTS.md')
    await mkdir(agentsPath)

    try {
      await assert.rejects(
        () => readChovyProjectInstructions(root),
        (err) => {
          assert.match(err.message, /Failed to read project instructions/)
          assert.match(err.message, /AGENTS\.md/)
          assert.ok(err.cause)
          return true
        },
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('collects root and nested AGENTS.md context when both are readable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-readable-'))
    try {
      await writeFile(join(root, 'AGENTS.md'), 'root rules\n', 'utf-8')
      await mkdir(join(root, '.chovy'), { recursive: true })
      await writeFile(join(root, '.chovy', 'AGENTS.md'), 'nested rules\n', 'utf-8')

      const context = await readChovyProjectInstructions(root)

      assert.match(context, /root rules/)
      assert.match(context, /nested rules/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('ignores unrelated legacy-named project instruction files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-legacy-'))
    try {
      await writeFile(join(root, 'LEGACY.md'), 'legacy root rules\n', 'utf-8')

      const context = await readChovyProjectInstructions(root)

      assert.equal(context, '')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
