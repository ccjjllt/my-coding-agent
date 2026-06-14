import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { InputProcessor, parseFileReferenceToken } from './InputProcessor.mjs'

test('InputProcessor classifies slash commands', async () => {
  const processor = new InputProcessor({ cwd: process.cwd() })
  const intent = await processor.parse('/compact now')
  assert.equal(intent.type, 'command')
  assert.equal(intent.raw, '/compact now')
})

test('InputProcessor classifies shell input', async () => {
  const processor = new InputProcessor({ cwd: process.cwd() })
  const intent = await processor.parse('!npm test')
  assert.equal(intent.type, 'shell')
  assert.equal(intent.command, 'npm test')
})

test('InputProcessor expands workspace file references', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-input-'))
  try {
    await writeFile(join(dir, 'notes.txt'), 'hello from file', 'utf-8')
    const processor = new InputProcessor({ cwd: dir })
    const intent = await processor.parse('summarize @notes.txt')

    assert.equal(intent.type, 'prompt')
    assert.equal(intent.references.length, 1)
    assert.equal(intent.references[0].ok, true)
    assert.match(intent.content[1].text, /Referenced file: notes\.txt/)
    assert.match(intent.content[1].text, /hello from file/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('InputProcessor expands single-line file references from editor prompts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-input-'))
  try {
    await writeFile(join(dir, 'notes.txt'), ['one', 'two', 'three'].join('\n'), 'utf-8')
    const processor = new InputProcessor({ cwd: dir })
    const intent = await processor.parse('explain @notes.txt#L2')

    assert.equal(intent.references.length, 1)
    assert.equal(intent.references[0].ok, true)
    assert.deepEqual(intent.references[0].range, { start: 2, end: 2 })
    assert.match(intent.content[1].text, /Referenced file: notes\.txt#L2/)
    assert.match(intent.content[1].text, /```\ntwo\n```/)
    assert.doesNotMatch(intent.content[1].text, /one|three/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('InputProcessor expands multi-line file references from editor selections', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-input-'))
  try {
    await writeFile(join(dir, 'notes.txt'), ['one', 'two', 'three', 'four'].join('\n'), 'utf-8')
    const processor = new InputProcessor({ cwd: dir })
    const intent = await processor.parse('review @notes.txt#L2-L3 and @notes.txt#L3-4')

    assert.equal(intent.references.length, 2)
    assert.deepEqual(intent.references[0].range, { start: 2, end: 3 })
    assert.deepEqual(intent.references[1].range, { start: 3, end: 4 })
    assert.match(intent.content[1].text, /Referenced file: notes\.txt#L2-L3/)
    assert.match(intent.content[1].text, /```\ntwo\nthree\n```/)
    assert.match(intent.content[2].text, /Referenced file: notes\.txt#L3-L4/)
    assert.match(intent.content[2].text, /```\nthree\nfour\n```/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('InputProcessor reports invalid or out-of-range file line references', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-input-'))
  try {
    await writeFile(join(dir, 'notes.txt'), 'one\ntwo', 'utf-8')
    const processor = new InputProcessor({ cwd: dir })
    const outOfRange = await processor.parse('read @notes.txt#L9')
    const invalid = await processor.parse('read @notes.txt#L3-L2')

    assert.equal(outOfRange.references[0].ok, false)
    assert.equal(outOfRange.references[0].error, 'line 9 is outside file')
    assert.match(outOfRange.content[1].text, /File reference unavailable: @notes\.txt#L9 - line 9 is outside file/)
    assert.equal(invalid.references[0].ok, false)
    assert.equal(invalid.references[0].error, 'invalid line range')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('parseFileReferenceToken separates editor line suffixes from paths', () => {
  assert.deepEqual(parseFileReferenceToken('src/app.mjs'), { ok: true, pathToken: 'src/app.mjs', range: null })
  assert.deepEqual(parseFileReferenceToken('src/app.mjs#L7'), { ok: true, pathToken: 'src/app.mjs', range: { start: 7, end: 7 } })
  assert.deepEqual(parseFileReferenceToken('src/app.mjs#L7-9'), { ok: true, pathToken: 'src/app.mjs', range: { start: 7, end: 9 } })
  assert.deepEqual(parseFileReferenceToken('src/app.mjs#L7-L9'), { ok: true, pathToken: 'src/app.mjs', range: { start: 7, end: 9 } })
  assert.deepEqual(parseFileReferenceToken('src/app.mjs#L9-L7'), { ok: false, error: 'invalid line range' })
})

test('InputProcessor rejects file references outside workspace', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chovy-input-'))
  try {
    const processor = new InputProcessor({ cwd: dir })
    const intent = await processor.parse('read @../secret.txt')

    assert.equal(intent.type, 'prompt')
    assert.equal(intent.references[0].ok, false)
    assert.equal(intent.references[0].error, 'outside workspace')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

