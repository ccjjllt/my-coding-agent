import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { renderEngineStatusEvent, renderWorkerEvent } from './repl.mjs'

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

describe('REPL runtime status rendering', () => {
  it('renders terminal and warning engine events for interactive users', () => {
    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'context_blocked',
      data: { message: 'Context too large' },
    })), /Context blocked: Context too large/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'compact_failed',
      data: {},
    })), /Context compaction failed/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'aborted',
      data: { reason: 'user interrupt' },
    })), /Turn cancelled: user interrupt/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'max_turns_reached',
      data: { maxTurns: 5 },
    })), /Max turns reached: 5/)

    assert.match(stripAnsi(renderEngineStatusEvent({
      type: 'goal_continue',
      data: { reason: 'needs verification' },
    })), /Continuing goal: needs verification/)
  })

  it('ignores engine events that do not need direct REPL status lines', () => {
    assert.equal(renderEngineStatusEvent({ type: 'usage', data: {} }), null)
    assert.equal(renderEngineStatusEvent({ type: 'text_delta', data: { text: 'hello' } }), null)
  })

  it('renders cancelled worker lifecycle events distinctly', () => {
    const rendered = stripAnsi(renderWorkerEvent('cancelled', {
      actorId: 'actor-1',
      error: 'parent aborted',
    }))
    assert.match(rendered, /\[worker\] actor-1 cancelled: parent aborted/)
  })
})
