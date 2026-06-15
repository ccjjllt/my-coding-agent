// U2（结构化工具结果渲染）+ U4（最小 markdown 渲染）验证。
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { renderToolResult, compactToolResult } from '../runtime/TUIRuntime.mjs'
import { Message, Style } from '../core/styled.mjs'
import { renderMarkdown, renderInline, markdownEnabled } from '../core/markdown.mjs'

describe('U2: renderToolResult structured per-tool rendering', () => {
  it('Bash: framed box with command header and truncation marker', () => {
    const out = renderToolResult('Bash', { command: 'ls -la', cwd: '/work' }, { content: [{ content: Array(60).fill('file.js').join('\n') }] })
    assert.ok(out, 'expected a Bash rendering')
    assert.ok(out.includes('bash'), 'header should name bash')
    assert.ok(out.includes('ls -la'), 'header should include the command')
    assert.ok(out.includes('output truncated'), 'long output should be truncated with a marker')
    assert.ok(out.split('\n').length <= 45, 'should cap rendered lines')
  })

  it('Grep: match count + path list, folded when many', () => {
    const matches = Array(30).fill(0).map((_, i) => `src/mod${i}.js:42:hit`).join('\n')
    const out = renderToolResult('Grep', { pattern: 'hit', path: 'src' }, { content: [{ content: matches }] })
    assert.ok(out.includes('30 matches'), 'should report the match count')
    assert.ok(out.includes('src/mod0.js'), 'should list a path')
    assert.ok(out.includes('more'), 'should fold the tail with a more marker')
  })

  it('Grep: strips noisy absolute ripgrep prefixes while preserving relative paths', () => {
    const matches = [
      String.raw`D:\work\proj\src\app.mjs:12:hit`,
      '/home/me/proj/src/api.mjs:4:9:hit',
      'src/local.mjs:8:hit',
    ].join('\n')
    const out = renderToolResult('Grep', { pattern: 'hit', path: 'src' }, { content: [{ content: matches }] })

    assert.ok(out.includes('app.mjs:12:hit'))
    assert.ok(out.includes('api.mjs:4:9:hit'))
    assert.ok(out.includes('src/local.mjs:8:hit'))
    assert.doesNotMatch(out, /D:\\work\\proj/)
    assert.doesNotMatch(out, /\/home\/me\/proj/)
  })

  it('Glob: 0 matches reported cleanly', () => {
    const out = renderToolResult('Glob', { pattern: '*.none' }, { content: [{ content: '' }] })
    assert.ok(out.includes('0 matches'))
  })

  it('FileRead: file header + line range + numbered preview', () => {
    const out = renderToolResult('FileRead', { file_path: '/work/app.js', offset: 10, limit: 5 }, { content: [{ content: 'a\nb\nc\nd\ne' }] })
    assert.ok(out.includes('FileRead'), 'should name the tool')
    assert.ok(out.includes('/work/app.js'), 'should include the path')
    assert.ok(out.includes('L10-L14'), 'should show the line range')
    assert.ok(out.includes('10│ a'), 'should number the first preview line')
  })

  it('renders persisted tool results as a managed summary', () => {
    const out = renderToolResult('Bash', { command: 'cat huge.log' }, {
      metadata: {
        persistedToolResult: true,
        displayPath: '.chovy/memory/sessions/s1/tool-results/Bash-abc.txt',
        originalChars: 120000,
      },
      content: [{
        content: [
          '[Large tool result persisted]',
          'Tool: Bash',
          'Original chars: 120000',
          'Full content path: .chovy/memory/sessions/s1/tool-results/Bash-abc.txt',
          '',
          'Preview:',
          'first line',
          'second line',
          '',
          '[...full tool result saved to .chovy/memory/sessions/s1/tool-results/Bash-abc.txt]',
        ].join('\n'),
      }],
    })

    assert.ok(out.includes('Bash output managed'))
    assert.ok(out.includes('saved full output: .chovy/memory/sessions/s1/tool-results/Bash-abc.txt'))
    assert.ok(out.includes('original: 120000 chars'))
    assert.ok(out.includes('first line'))
    assert.doesNotMatch(out, /cat huge\.log/)
  })

  it('compactToolResult renders batch-budget truncation metadata', () => {
    const out = compactToolResult({
      metadata: {
        truncatedByBatchBudget: true,
        batchOriginalChars: 90000,
        batchBudgetChars: 200000,
      },
      content: [{ content: 'partial text\n\n[Tool result truncated by batch budget: original 90000 chars, limit 200000 chars.]' }],
    })

    assert.ok(out.includes('Tool output managed'))
    assert.ok(out.includes('truncated by batch budget'))
    assert.ok(out.includes('budget: 200000 chars, original: 90000 chars'))
  })

  it('returns null for tools without a structured renderer (fallback)', () => {
    assert.equal(renderToolResult('WebFetch', { url: 'x' }, { content: [{ content: 'hi' }] }), null)
    assert.equal(renderToolResult('TodoWrite', {}, { content: [{ content: 'ok' }] }), null)
  })

  it('can be disabled via CHOVY_TUI_RICH_RESULTS=0', () => {
    const prev = process.env.CHOVY_TUI_RICH_RESULTS
    process.env.CHOVY_TUI_RICH_RESULTS = '0'
    try {
      assert.equal(renderToolResult('Bash', { command: 'ls' }, { content: [{ content: 'x' }] }), null)
    } finally {
      if (prev === undefined) delete process.env.CHOVY_TUI_RICH_RESULTS
      else process.env.CHOVY_TUI_RICH_RESULTS = prev
    }
  })
})

describe('U4: renderMarkdown minimal markdown', () => {
  it('renders headings as bold highlight', () => {
    const out = renderMarkdown('# Title\n## Sub')
    assert.ok(out.some(l => l.includes(Style.TEXT_HIGHLIGHT_BOLD) && l.includes('Title')))
  })

  it('renders unordered and ordered lists with markers', () => {
    const out = renderMarkdown('- one\n- two\n1. first')
    assert.ok(out.some(l => l.includes('\u2022') && l.includes('one')), 'unordered list should use bullet')
    assert.ok(out.some(l => l.includes('1.') && l.includes('first')), 'ordered list should keep number')
  })

  it('renders inline code and bold', () => {
    const inline = renderInline('use `npm test` and **bold** here')
    assert.ok(inline.includes(Style.TEXT_SUCCESS) && inline.includes('npm test'), 'inline code should be colored')
    assert.ok(inline.includes(Style.TEXT_HIGHLIGHT_BOLD) && inline.includes('bold'), 'bold should be colored')
  })

  it('renders fenced code blocks with a box', () => {
    const md = '```js\nconst x = 1\nconst y = 2\n```\n'
    const out = renderMarkdown(md)
    // 代码块应有顶/底边框（┌ / └）和内容行（│）。
    assert.ok(out.some(l => l.includes('\u250c')), 'code fence should have a top border')
    assert.ok(out.some(l => l.includes('\u2514')), 'code fence should have a bottom border')
    assert.ok(out.some(l => l.includes('const x = 1')), 'code content should be present')
  })

  it('renders blockquote and horizontal rule', () => {
    const out = renderMarkdown('> quoted\ntext\n---')
    assert.ok(out.some(l => l.includes('|') && l.includes('quoted')), 'blockquote should be rendered')
    assert.ok(out.some(l => l.includes('---') || l.includes('\u2500')), 'horizontal rule should be rendered')
  })

  it('markdownEnabled respects CHOVY_TUI_MARKDOWN', () => {
    const prev = process.env.CHOVY_TUI_MARKDOWN
    process.env.CHOVY_TUI_MARKDOWN = '0'
    try {
      assert.equal(markdownEnabled(), false)
    } finally {
      if (prev === undefined) delete process.env.CHOVY_TUI_MARKDOWN
      else process.env.CHOVY_TUI_MARKDOWN = prev
    }
    assert.equal(markdownEnabled(), true)
  })
})

describe('U4: Message renders assistant markdown', () => {
  it('assistant message with heading renders bold (markdown path)', () => {
    const msg = new Message({ role: 'assistant', content: '# Plan\nDo things' })
    msg.setBounds(0, 0, 100, 20)
    const out = msg.render()
    assert.ok(out.includes(Style.TEXT_HIGHLIGHT_BOLD), 'heading should be bold-highlight')
    assert.ok(out.includes('Plan'))
  })

  it('tool-kind system message stays plain (no markdown)', () => {
    const msg = new Message({ role: 'system', content: '# not a heading', kind: 'tool' })
    msg.setBounds(0, 0, 100, 20)
    const out = msg.render()
    // system 消息不进 markdown 分支，# 原样保留。
    assert.ok(out.includes('# not a heading'))
  })
})
