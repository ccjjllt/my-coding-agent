import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { InputProcessor } from './InputProcessor.mjs'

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

