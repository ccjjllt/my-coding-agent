import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { compactConversation, partialCompact } from './compactEngine.mjs'

function textMessage(role, text) {
  return { role, content: [{ type: 'text', text }] }
}

describe('compact engine stress behavior', () => {
  it('summarizes large transcripts while preserving recent turns', async () => {
    const messages = []
    for (let i = 0; i < 80; i++) {
      messages.push(textMessage('user', `early-user-${i} ` + 'alpha '.repeat(180)))
      messages.push(textMessage('assistant', `early-assistant-${i} ` + 'beta '.repeat(180)))
    }

    const result = await compactConversation(messages, async (prompt) => {
      assert.ok(prompt.includes('early-user-0'))
      assert.ok(!prompt.includes('early-user-79'))
      return 'Durable summary: decisions, files, risks, and next steps.'
    }, { keepTurns: 4 })

    assert.equal(result.error, undefined)
    assert.ok(result.freed > 0)
    assert.ok(result.tokensAfter < result.tokensBefore)
    assert.equal(result.summary, 'Durable summary: decisions, files, risks, and next steps.')
    assert.equal(result.messages.length, 10)
    assert.ok(String(result.messages[0].content).includes('[Conversation Summary]'))

    const recentText = JSON.stringify(result.messages.slice(-8))
    assert.ok(recentText.includes('early-user-76'))
    assert.ok(recentText.includes('early-assistant-79'))
  })

  it('preserves complete recent tool-using turns during compaction', async () => {
    const messages = [
      textMessage('user', 'old prompt 1'),
      textMessage('assistant', 'old answer 1'),
      textMessage('user', 'old prompt 2'),
      textMessage('assistant', 'old answer 2'),
      textMessage('user', 'inspect package file'),
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_pkg', name: 'FileRead', input: { file_path: 'package.json' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_pkg', content: '{"name":"chovy-code"}' }] },
      textMessage('assistant', 'package file inspected'),
    ]

    const result = await compactConversation(messages, async (prompt) => {
      assert.ok(prompt.includes('old prompt 1'))
      assert.ok(!prompt.includes('inspect package file'))
      return 'old turns summarized'
    }, { keepTurns: 1 })

    assert.equal(result.error, undefined)
    assert.equal(result.summary, 'old turns summarized')
    assert.deepEqual(result.messages.slice(-4).map(m => [m.role, m.content[0].type]), [
      ['user', 'text'],
      ['assistant', 'tool_use'],
      ['user', 'tool_result'],
      ['assistant', 'text'],
    ])
  })

  it('truncates oversized tool results without changing small results', () => {
    const small = { type: 'tool_result', tool_use_id: 'small', content: 'short result' }
    const large = { type: 'tool_result', tool_use_id: 'large', content: 'line '.repeat(4000) }
    const messages = [{ role: 'user', content: [small, large] }]

    const compacted = partialCompact(messages, 200)

    assert.equal(compacted[0].content[0].content, 'short result')
    assert.ok(compacted[0].content[1].content.length < large.content.length)
    assert.ok(compacted[0].content[1].content.includes('[...truncated'))
  })
})
