import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readBudgeted, readBudgetedSectionAware } from '../BudgetedReader.mjs'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

describe('BudgetedReader', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'reader-test-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('reads file within budget', async () => {
    const filePath = join(tempDir, 'small.txt')
    await writeFile(filePath, 'Hello World', 'utf-8')
    
    const result = await readBudgeted(filePath, 100)
    assert.equal(result.text, 'Hello World')
    assert.equal(result.truncated, false)
  })

  it('truncates file exceeding budget', async () => {
    const filePath = join(tempDir, 'large.txt')
    await writeFile(filePath, 'a'.repeat(1000), 'utf-8')
    
    const result = await readBudgeted(filePath, 10)
    assert.ok(result.truncated)
    assert.ok(result.text.length < 1000)
  })

  it('returns undefined for non-existent file', async () => {
    const result = await readBudgeted(join(tempDir, 'missing.txt'), 100)
    assert.equal(result, undefined)
  })

  it('fails explicitly when the context path exists but is not readable as a file', async () => {
    const filePath = join(tempDir, 'directory-backed-context.md')
    mkdirSync(filePath)

    await assert.rejects(
      () => readBudgeted(filePath, 100),
      /Failed to read context file/
    )
  })

  it('reads markdown sections within budget', async () => {
    const filePath = join(tempDir, 'sections.md')
    await writeFile(filePath, `# Title

## Section 1
Content 1

## Section 2
Content 2
`, 'utf-8')
    
    const result = await readBudgetedSectionAware(filePath, 100)
    assert.ok(result.text.includes('Section 1'))
  })

  it('fails explicitly for section-aware reads when the path is not a file', async () => {
    const filePath = join(tempDir, 'directory-backed-sections.md')
    mkdirSync(filePath)

    await assert.rejects(
      () => readBudgetedSectionAware(filePath, 100),
      /Failed to read context file/
    )
  })
})
