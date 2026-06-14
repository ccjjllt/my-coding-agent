// diff.mjs 单元测试 — LCS 行级 diff 正确性。
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { computeLineDiff, toHunks, isUnchanged } from '../diff.mjs'

describe('computeLineDiff', () => {
  it('returns empty changes when both inputs are equal', () => {
    const r = computeLineDiff('a\nb\nc', 'a\nb\nc')
    assert.equal(r.added, 0)
    assert.equal(r.removed, 0)
    assert.equal(r.unchanged, 3)
    assert.equal(r.changes.length, 3)
    assert.ok(r.changes.every(c => c.type === 'context'))
  })

  it('marks pure additions', () => {
    const r = computeLineDiff('a\nc', 'a\nb\nc')
    assert.equal(r.added, 1)
    assert.equal(r.removed, 0)
    const add = r.changes.find(c => c.type === 'add')
    assert.equal(add.text, 'b')
  })

  it('marks pure removals', () => {
    const r = computeLineDiff('a\nb\nc', 'a\nc')
    assert.equal(r.added, 0)
    assert.equal(r.removed, 1)
    const rem = r.changes.find(c => c.type === 'remove')
    assert.equal(rem.text, 'b')
  })

  it('detects a modified line as remove+add pair', () => {
    const r = computeLineDiff('x = 1', 'x = 2')
    assert.equal(r.removed, 1)
    assert.equal(r.added, 1)
    assert.equal(r.changes[0].text, 'x = 1')
    assert.equal(r.changes[1].text, 'x = 2')
  })

  it('handles CRLF and CR line endings', () => {
    const r = computeLineDiff('a\r\nb', 'a\nb\nnew')
    assert.equal(r.added, 1)
    assert.equal(r.removed, 0)
    assert.equal(r.changes.find(c => c.type === 'add').text, 'new')
  })

  it('handles empty old text (new file)', () => {
    const r = computeLineDiff('', 'line1\nline2')
    assert.equal(r.added, 2)
    assert.equal(r.removed, 0)
    assert.ok(r.changes.every(c => c.type === 'add'))
  })

  it('handles empty new text (full deletion)', () => {
    const r = computeLineDiff('line1\nline2', '')
    assert.equal(r.removed, 2)
    assert.equal(r.added, 0)
  })

  it('produces a stable, minimal edit (LCS optimal) for interleaved changes', () => {
    const r = computeLineDiff('a\nb\nc\nd\ne', 'a\nB\nc\nD\ne')
    assert.equal(r.removed, 2)
    assert.equal(r.added, 2)
    assert.equal(r.unchanged, 3)
  })
})

describe('toHunks', () => {
  it('returns empty array when there are no changes', () => {
    assert.deepEqual(toHunks(computeLineDiff('a', 'a').changes), [])
  })

  it('includes a hunk-header before the first changed region', () => {
    const changes = computeLineDiff('l1\nl2\nl3\nl4\nl5\nCHANGE\nl7', 'l1\nl2\nl3\nl4\nl5\nNEW\nl7').changes
    const hunks = toHunks(changes, 1)
    assert.ok(hunks.some(h => h.type === 'hunk-header' && h.text.startsWith('@@')))
  })
})

describe('isUnchanged', () => {
  it('true for identical strings', () => assert.equal(isUnchanged('x', 'x'), true))
  it('false for differing strings', () => assert.equal(isUnchanged('x', 'y'), false))
  it('treats empty as equal', () => assert.equal(isUnchanged('', ''), true))
})
