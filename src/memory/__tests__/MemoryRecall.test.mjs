import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { scanMemoryFiles, keywordRank, llmSelectMemories, recallMemories, memoryAgeDays } from '../MemoryRecall.mjs'

describe('MemoryRecall', () => {
  let dir
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'mem-recall-'))
    mkdirSync(join(dir, 'sub'), { recursive: true })
    writeFileSync(join(dir, 'a.md'), '---\ndescription: project init rules\ntype: rule\n---\nrule body')
    writeFileSync(join(dir, 'b.md'), '---\ndescription: docker compose decision\ntype: decision\n---\ndecision body')
    writeFileSync(join(dir, 'sub', 'c.md'), 'plain note about LSP')
    writeFileSync(join(dir, 'MEMORY.md'), '# entrypoint - should be excluded')
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('scans markdown headers and excludes MEMORY.md', async () => {
    const headers = await scanMemoryFiles(dir)
    const names = headers.map(h => h.filename).sort()
    assert.deepEqual(names, ['a.md', 'b.md', 'sub/c.md'])
    const a = headers.find(h => h.filename === 'a.md')
    assert.equal(a.description, 'project init rules')
    assert.equal(a.type, 'rule')
  })

  it('keywordRank picks topics that overlap', async () => {
    const headers = await scanMemoryFiles(dir)
    const ranked = keywordRank('docker compose', headers, { limit: 3 })
    assert.ok(ranked.length >= 1)
    assert.equal(ranked[0].header.filename, 'b.md')
  })

  it('memoryAgeDays returns 0 for fresh files', async () => {
    const headers = await scanMemoryFiles(dir)
    for (const h of headers) {
      assert.equal(memoryAgeDays(h.mtimeMs), 0)
    }
  })

  it('llmSelectMemories falls back when llmClient returns nothing', async () => {
    const headers = await scanMemoryFiles(dir)
    const out = await llmSelectMemories('does not matter', headers, {
      generateJson: async () => ({ selected: [] }),
    })
    assert.equal(out.length, 0)
  })

  it('recallMemories injects content using fallback when no LLM', async () => {
    const matches = await recallMemories('docker', dir, { llmClient: null, limit: 2 })
    assert.ok(matches.length >= 1)
    assert.ok(matches[0].content.includes('decision body') || matches[0].content.includes('rule body'))
  })

  it('recallMemories prefers llm picks when provided', async () => {
    const matches = await recallMemories('any query', dir, {
      llmClient: { generateJson: async () => ({ selected: ['a.md'] }) },
      limit: 5,
    })
    assert.equal(matches.length, 1)
    assert.equal(matches[0].header.filename, 'a.md')
  })
})
