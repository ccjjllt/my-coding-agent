// ============================================================
// P2.3 多级压缩测试 — microCompact + snipCompact
// ============================================================

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { microCompact } from '../microCompact.mjs'
import { snipCompact, shouldSnip } from '../snipCompact.mjs'

// 构造一个 tool_result 块
function toolResult(toolUseId, content) {
  return { type: 'tool_result', tool_use_id: toolUseId, content }
}
function toolUse(id, name) {
  return { type: 'tool_use', id, name, input: {} }
}
function userMsg(...blocks) { return { role: 'user', content: blocks } }
function assistantMsg(...blocks) { return { role: 'assistant', content: blocks } }

// ---------- microCompact ----------

describe('P2.3 microCompact: 按工具类型裁剪旧 tool_result', () => {
  test('短历史（<minAgeTurns）不触发裁剪', () => {
    const msgs = [
      userMsg(toolResult('t1', 'x'.repeat(5000))),
      assistantMsg(toolUse('t1', 'Read'), { type: 'text', text: 'ok' }),
    ]
    const r = microCompact(msgs, { minAgeTurns: 6 })
    assert.equal(r.compacted, 0)
    assert.equal(r.savedTokens, 0)
  })

  test('高产出工具（Read）的旧大结果被裁剪为摘要', () => {
    // 构造 20 条消息（10 轮），前段的 Read 结果很大
    const big = 'line of file content\n'.repeat(300) // ~6K chars
    const msgs = []
    // 前 8 条（4 轮）含大的 Read tool_result
    for (let i = 0; i < 4; i++) {
      msgs.push(userMsg(toolResult(`r${i}`, big)))
      msgs.push(assistantMsg(toolUse(`r${i}`, 'Read'), { type: 'text', text: 'analyzed' }))
    }
    // 后 12 条（6 轮）近期
    for (let i = 0; i < 6; i++) {
      msgs.push(userMsg({ type: 'text', text: `q${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `a${i}` }))
    }

    const r = microCompact(msgs, { minAgeTurns: 3, minTokens: 500 })
    assert.ok(r.compacted >= 1, '至少裁剪一个旧的 Read 结果')
    assert.ok(r.savedTokens > 0, '释放了 token')
    // 裁剪后的内容应是摘要（含 [Read returned ... compacted]）
    const compactedBlock = r.messages
      .flatMap(m => m.content || [])
      .find(b => b.type === 'tool_result' && typeof b.content === 'string' && b.content.includes('compacted'))
    assert.ok(compactedBlock, '存在被裁剪为摘要的 tool_result')
  })

  test('低产出工具（AskUserQuestion/TodoWrite）不被裁剪', () => {
    const small = 'x'.repeat(100) // 小结果
    const msgs = []
    for (let i = 0; i < 4; i++) {
      msgs.push(userMsg(toolResult(`q${i}`, small)))
      msgs.push(assistantMsg(toolUse(`q${i}`, 'AskUserQuestion'), { type: 'text', text: 'ok' }))
    }
    for (let i = 0; i < 6; i++) {
      msgs.push(userMsg({ type: 'text', text: `q${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `a${i}` }))
    }
    const r = microCompact(msgs, { minAgeTurns: 3, minTokens: 50 })
    assert.equal(r.compacted, 0, 'AskUserQuestion 不在 HIGH_OUTPUT_TOOLS，不裁剪')
  })

  test('已截断的 tool_result（含 truncated 标记）不二次处理', () => {
    const alreadyTrunc = 'some content [...truncated (5000 tokens → 10000 tokens)]'
    const msgs = []
    for (let i = 0; i < 4; i++) {
      msgs.push(userMsg(toolResult(`r${i}`, alreadyTrunc + 'x'.repeat(5000))))
      msgs.push(assistantMsg(toolUse(`r${i}`, 'Read'), { type: 'text', text: 'ok' }))
    }
    for (let i = 0; i < 6; i++) {
      msgs.push(userMsg({ type: 'text', text: `q${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `a${i}` }))
    }
    const r = microCompact(msgs, { minAgeTurns: 3, minTokens: 100 })
    assert.equal(r.compacted, 0, '已截断的不二次处理')
  })

  test('体积小的 tool_result 不裁剪（<minTokens）', () => {
    const small = 'x'.repeat(100)
    const msgs = []
    for (let i = 0; i < 4; i++) {
      msgs.push(userMsg(toolResult(`r${i}`, small)))
      msgs.push(assistantMsg(toolUse(`r${i}`, 'Read'), { type: 'text', text: 'ok' }))
    }
    for (let i = 0; i < 6; i++) {
      msgs.push(userMsg({ type: 'text', text: `q${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `a${i}` }))
    }
    const r = microCompact(msgs, { minAgeTurns: 3, minTokens: 2000 })
    assert.equal(r.compacted, 0, '体积小的不裁剪')
  })

  test('空消息列表安全处理', () => {
    const r = microCompact([])
    assert.equal(r.compacted, 0)
    assert.deepEqual(r.messages, [])
  })
})

// ---------- snipCompact ----------

describe('P2.3 snipCompact: 超长会话中段裁剪', () => {
  test('短会话（<minTurns）不触发 snip', () => {
    const msgs = Array.from({ length: 20 }, (_, i) =>
      i % 2 === 0 ? userMsg({ type: 'text', text: `q${i}` }) : assistantMsg({ type: 'text', text: `a${i}` }),
    )
    const r = snipCompact(msgs, { minTurns: 80 })
    assert.equal(r.snipped, false)
    assert.equal(r.removedTurns, 0)
  })

  test('超长会话（≥80 轮）中段被替换为摘要锚点', () => {
    const msgs = []
    for (let i = 0; i < 200; i++) { // 100 轮
      msgs.push(userMsg({ type: 'text', text: `q${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `a${i}` }))
    }
    const r = snipCompact(msgs, { minTurns: 80, keepHeadTurns: 4, keepRecentTurns: 20 })
    assert.equal(r.snipped, true)
    assert.ok(r.removedTurns > 0, '裁剪了中段轮数')
    assert.ok(r.savedTokens >= 0)
    // 结果应含 snip 标记消息
    const snipMsg = r.messages.find(m =>
      Array.isArray(m.content) && m.content.some(b => b.text?.includes('[snipped')),
    )
    assert.ok(snipMsg, '存在 snip 锚点消息')
    // 首尾内容保留
    assert.ok(r.messages.length < msgs.length, '消息数减少')
  })

  test('shouldSnip 判断阈值', () => {
    assert.equal(shouldSnip([], { minTurns: 80 }), false)
    assert.equal(shouldSnip(Array.from({ length: 10 }), { minTurns: 80 }), false)
    assert.equal(shouldSnip(Array.from({ length: 200 }), { minTurns: 80 }), true)
  })

  test('snip 后保留首部上下文（开头消息不动）', () => {
    const msgs = []
    for (let i = 0; i < 200; i++) {
      msgs.push(userMsg({ type: 'text', text: `QUESTION-${i}` }))
      msgs.push(assistantMsg({ type: 'text', text: `ANSWER-${i}` }))
    }
    const r = snipCompact(msgs, { minTurns: 80, keepHeadTurns: 4, keepRecentTurns: 20 })
    // 首条消息应保留原始内容
    assert.ok(r.messages[0].content?.[0]?.text?.includes('QUESTION-0'), '首部保留')
    // 末条消息应保留
    const last = r.messages[r.messages.length - 1]
    assert.ok(last.content?.[0]?.text?.includes('ANSWER-199'), '尾部保留')
  })
})
