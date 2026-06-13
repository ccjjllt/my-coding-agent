import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readClaudeMd } from './builder.mjs'

describe('system prompt CLAUDE.md loading', () => {
  it('returns empty context when CLAUDE.md files are genuinely missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-claude-md-missing-'))
    try {
      assert.equal(await readClaudeMd(root), '')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('surfaces non-missing CLAUDE.md read failures with path diagnostics', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-claude-md-failure-'))
    const claudePath = join(root, 'CLAUDE.md')
    await mkdir(claudePath)

    try {
      await assert.rejects(
        () => readClaudeMd(root),
        (err) => {
          assert.match(err.message, /Failed to read CLAUDE\.md context/)
          assert.match(err.message, /CLAUDE\.md/)
          assert.ok(err.cause)
          return true
        },
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('collects root and nested CLAUDE.md context when both are readable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-claude-md-readable-'))
    try {
      await writeFile(join(root, 'CLAUDE.md'), 'root rules\n', 'utf-8')
      await mkdir(join(root, '.claude'), { recursive: true })
      await writeFile(join(root, '.claude', 'CLAUDE.md'), 'nested rules\n', 'utf-8')

      const context = await readClaudeMd(root)

      assert.match(context, /root rules/)
      assert.match(context, /nested rules/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
