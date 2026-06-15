import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

let distOk = false
let buildBuiltinSidebarSections, mergeSidebarSections, truncateSidebarValue
try {
  const mod = await import('../../../dist/tui/index.mjs')
  buildBuiltinSidebarSections = mod.buildBuiltinSidebarSections
  mergeSidebarSections = mod.mergeSidebarSections
  truncateSidebarValue = mod.truncateSidebarValue
  distOk = typeof buildBuiltinSidebarSections === 'function'
    && typeof mergeSidebarSections === 'function'
    && typeof truncateSidebarValue === 'function'
} catch {
  distOk = false
}

describe('React TUI sidebar helpers', { skip: !distOk }, () => {
  it('builds bounded runtime, context, and activity sections', () => {
    const sections = buildBuiltinSidebarSections({
      runtime: {
        model: 'minimax/MiniMax-M2.7-extra-long-model-name-for-display',
        providerName: 'MiniMax',
        mode: 'build',
        permissionMode: 'default',
        sessionId: 'session-1234567890',
        version: 'test',
        cwd: process.cwd(),
      },
      metrics: {
        tokens: 123456,
        contextPercent: 91,
        costUSD: 0.012345,
        toolsRunning: 1,
        toolsDone: 3,
        compactCount: 2,
        lastTool: 'Bash',
        lastEvent: 'Running Bash command with a long status message that should not overflow',
      },
      toolEvents: [
        {
          id: 1,
          name: 'Bash',
          label: 'Bash',
          status: 'running',
          startedAt: Date.now(),
          input: '',
          output: '',
        },
      ],
    })

    assert.deepEqual(sections.map((section) => section.id), ['runtime', 'context', 'activity'])
    assert.equal(sections[1].items.find((item) => item.label === 'usage').tone, 'danger')
    assert.ok(sections[0].items.find((item) => item.label === 'model').value.includes('...'))
    assert.ok(sections[2].items.some((item) => item.label === 'Bash' && item.value === 'running'))
  })

  it('merges custom sidebar sections with bounded text', () => {
    const builtin = [{ id: 'runtime', title: 'Runtime', items: [{ label: 'model', value: 'm' }] }]
    const custom = [
      { id: 'runtime', title: 'Runtime Override', items: [{ label: 'very-long-label-for-sidebar', value: 'x'.repeat(80) }] },
      { id: 'plugin', title: 'Plugin', items: [{ label: 'state', value: 'ready' }] },
    ]

    const sections = mergeSidebarSections(builtin, custom, 2)

    assert.equal(sections.length, 2)
    assert.equal(sections[0].title, 'Runtime Override')
    assert.equal(sections[1].id, 'plugin')
    assert.equal(truncateSidebarValue('abcdefghijklmnopqrstuvwxyz', 10), 'abcde...yz')
  })
})
