// Phase 3 UX 验证：编辑 diff 渲染 + 状态栏 cost 可见。
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { renderEditDiff, compactToolResult } from '../runtime/TUIRuntime.mjs'
import { Message, Style } from '../core/styled.mjs'
import { TUILayoutRenderer } from '../app/TUILayoutRenderer.mjs'

describe('U1: renderEditDiff produces a colored-edit preview for edit tools', () => {
  it('returns a FileEdit diff with +/- markers and a stat header', () => {
    const diff = renderEditDiff('FileEdit', {
      file_path: '/work/app.js',
      old_string: 'const x = 1\nconsole.log(x)',
      new_string: 'const x = 2\nconsole.log(x)',
    })
    assert.ok(diff, 'expected a diff string for FileEdit')
    assert.ok(diff.includes('FileEdit'), 'header should name the tool')
    assert.ok(diff.includes('/work/app.js'), 'header should include the path')
    assert.ok(diff.includes('+const x = 2'), 'should show the added line')
    assert.ok(diff.includes('-const x = 1'), 'should show the removed line')
    assert.ok(/\+\d+ -\d+/.test(diff), 'should include a (+N -M) stat')
  })

  it('treats FileWrite of a new file as pure additions', () => {
    // pathLabel 指向一个不存在的临时路径，模拟新建文件。
    const diff = renderEditDiff('FileWrite', {
      file_path: '/nonexistent-tmp-path-' + Date.now() + '.js',
      content: 'export const NEW = true\n',
    })
    assert.ok(diff)
    assert.ok(diff.includes('+export const NEW = true'))
    assert.ok(/-0/.test(diff), 'no removals for a brand-new file')
  })

  it('returns null for non-edit tools (falls back to compactToolResult)', () => {
    assert.equal(renderEditDiff('Bash', { command: 'ls' }), null)
    assert.equal(renderEditDiff('Grep', { pattern: 'x' }), null)
  })

  it('can be disabled via CHOVY_TUI_DIFF=0', () => {
    const prev = process.env.CHOVY_TUI_DIFF
    process.env.CHOVY_TUI_DIFF = '0'
    try {
      assert.equal(renderEditDiff('FileEdit', { old_string: 'a', new_string: 'b' }), null)
    } finally {
      if (prev === undefined) delete process.env.CHOVY_TUI_DIFF
      else process.env.CHOVY_TUI_DIFF = prev
    }
  })
})

describe('U1: Message renders kind:diff with color codes', () => {
  it('colors added lines green and removed lines red', () => {
    const msg = new Message({ role: 'system', content: '+new line\n-old line\n @@ hunk', kind: 'diff' })
    msg.setBounds(0, 0, 100, 10)
    const out = msg.render()
    // + 行应包含 success 色（绿），- 行应包含 danger 色（红），@@ 行应含 dim-bold。
    assert.ok(out.includes(Style.TEXT_SUCCESS), 'added line should be colored green')
    assert.ok(out.includes(Style.TEXT_DANGER), 'removed line should be colored red')
    assert.ok(out.includes(Style.TEXT_DIM_BOLD), 'hunk header should be dim-bold')
  })
})

describe('U3: status header shows cost', () => {
  it('renders cost in the header status line', () => {
    // 构造一个最小 app，仅提供 renderHeader 读取的字段。
    const app = {
      mascot: { renderTextBadge: () => ':)' },
      version: '1.0.0',
      provider: { name: 'mock' },
      sessionId: 'ses-cost-test-12345',
      model: 'mock-model',
      mode: 'build',
      permissionMode: 'default',
      metrics: { contextPercent: 12, tokens: 4000, costUSD: 0.0123 },
    }
    const renderer = new TUILayoutRenderer(app)
    const header = renderer.renderHeader(120, 3)
    const statusLine = header[1]
    assert.ok(statusLine.includes('cost:'), 'status line should include cost')
    assert.ok(statusLine.includes('$0.0123'), 'status line should show the cost value')
  })

  it('shows 2-decimal cost when >= $0.01', () => {
    const app = {
      mascot: { renderTextBadge: () => ':)' },
      version: '1.0.0',
      provider: { name: 'mock' },
      sessionId: 'ses-cost-test-2',
      model: 'mock-model',
      mode: 'build',
      permissionMode: 'default',
      metrics: { contextPercent: 50, tokens: 100000, costUSD: 1.5 },
    }
    const renderer = new TUILayoutRenderer(app)
    const statusLine = renderer.renderHeader(120, 3)[1]
    assert.ok(statusLine.includes('cost:$1.50'), 'expected cost:$1.50, got: ' + statusLine)
  })
})
