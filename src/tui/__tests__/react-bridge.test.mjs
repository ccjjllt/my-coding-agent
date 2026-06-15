import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TUIRuntime } from '../runtime/TUIRuntime.mjs'

let distOk = false
let ReactAppShim, buildModelPickerOptions, buildSessionPickerOptions
try {
  const mod = await import('../../../dist/tui/index.mjs')
  ReactAppShim = mod.ReactAppShim
  buildModelPickerOptions = mod.buildModelPickerOptions
  buildSessionPickerOptions = mod.buildSessionPickerOptions
  distOk = typeof ReactAppShim === 'function'
} catch {
  distOk = false
}

function makeShim(options = {}) {
  return new ReactAppShim({
    cwd: process.cwd(),
    model: 'test-model',
    provider: { name: 'Test Provider' },
    mode: 'build',
    permissionMode: 'default',
    version: 'test',
    ...options,
  })
}

describe('React TUI bridge contract', { skip: !distOk }, () => {
  it('routes externally appended prompt text through the normal submit event', () => {
    const submitted = []
    const app = makeShim({
      onAppendPrompt: (text, options) => {
        assert.equal(options.submit, true)
        return `Review ${text}`
      },
    })
    app.on('submit', ({ text }) => submitted.push(text))

    const returned = app.appendPromptText('@src/index.mjs', { submit: true })

    assert.equal(returned, 'Review @src/index.mjs')
    assert.deepEqual(submitted, ['Review @src/index.mjs'])
    assert.equal(app.metrics.lastEvent, 'Prompt appended and submitted')
  })

  it('coalesces high-frequency streaming updates into one bridge change', async () => {
    const app = makeShim()
    const changes = []
    app.on('change', state => changes.push(state))

    app.appendAssistantDelta('hel')
    app.appendAssistantDelta('lo')
    app.appendThinkingDelta('thinking')
    app.updateMetrics({ tokens: 42 })

    assert.equal(app.getState().liveAssistant, 'hello')
    assert.equal(app.getState().liveThinking, 'thinking')
    assert.equal(app.getState().metrics.tokens, 42)
    assert.equal(changes.length, 0)

    await Promise.resolve()

    assert.equal(changes.length, 1)
    assert.equal(changes[0].liveAssistant, 'hello')
    assert.equal(changes[0].liveThinking, 'thinking')
    assert.equal(changes[0].metrics.tokens, 42)
  })

  it('flushes terminal assistant messages immediately without duplicate queued renders', async () => {
    const app = makeShim()
    const changes = []
    app.on('change', state => changes.push(state))

    app.appendAssistantDelta('done')
    app.finishAssistantMessage()

    assert.equal(changes.length, 1)
    assert.equal(changes[0].liveAssistant, '')
    assert.equal(changes[0].messages.at(-1).content, 'done')

    await Promise.resolve()

    assert.equal(changes.length, 1)
  })

  it('applies themes through the same return-value contract used by slash commands', () => {
    const app = makeShim()

    assert.equal(app.setTheme('ios'), 'ios')
    assert.equal(app.getState().theme, 'ios')
    assert.equal(app.setTheme('missing-theme'), null)
    assert.ok(app.getThemes().includes('terminal'))
  })

  it('exposes sidebar section slots through the bridge state', () => {
    const app = makeShim()

    app.setSidebarSections([{ id: 'plugin', title: 'Plugin', items: [{ label: 'A', value: 'B' }] }])
    assert.equal(app.getState().sidebarSections[0].id, 'plugin')

    app.appendSidebarSection({ id: 'plugin', title: 'Plugin 2', items: [{ label: 'C', value: 'D' }] })
    assert.equal(app.getState().sidebarSections.length, 1)
    assert.equal(app.getState().sidebarSections[0].title, 'Plugin 2')

    app.clearSidebarSections()
    assert.deepEqual(app.getState().sidebarSections, [])
  })

  it('tracks message scroll offset and resets it for fresh messages', () => {
    const app = makeShim()

    assert.equal(app.setScrollOffset(3), 3)
    assert.equal(app.getState().scrollOffset, 3)

    app.addMessage('assistant', 'older message', { keepScroll: true })
    assert.equal(app.getState().scrollOffset, 3)

    app.addMessage('assistant', 'new message')
    assert.equal(app.getState().scrollOffset, 0)
  })

  it('builds explicit model picker values from the provider registry', () => {
    const options = buildModelPickerOptions({
      resolved: { providerKey: 'beta', model: 'beta-model' },
      config: { disabled_providers: ['disabled'] },
    }, {
      alpha: {
        name: 'Alpha',
        protocol: 'openai',
        apiKeyEnv: 'ALPHA_API_KEY',
        options: { apiKey: 'test-key' },
        models: ['alpha-model'],
        defaultModel: 'alpha-model',
      },
      beta: {
        name: 'Beta',
        protocol: 'anthropic',
        apiKeyEnv: 'BETA_API_KEY',
        models: ['beta-model'],
        defaultModel: 'beta-model',
      },
      disabled: {
        name: 'Disabled',
        protocol: 'openai',
        apiKeyEnv: 'DISABLED_API_KEY',
        models: ['disabled-model'],
        defaultModel: 'disabled-model',
      },
    })

    assert.equal(options[0].value, 'beta/beta-model')
    assert.equal(options[0].current, true)
    assert.equal(options.find((item) => item.value === 'alpha/alpha-model').ready, true)
    assert.equal(options.some((item) => item.value.startsWith('disabled/')), false)
  })

  it('builds recent session picker options from the active session bridge', () => {
    const options = buildSessionPickerOptions({
      currentSession: { id: 'session-current' },
      sessionBridge: {
        list: () => [
          { id: 'session-current', title: 'Current', time: { updated: 1000 } },
          { id: 'session-old', title: 'Older', time: { updated: 500 } },
        ],
      },
    })

    assert.equal(options.length, 2)
    assert.equal(options[0].id, 'session-current')
    assert.equal(options[0].current, true)
    assert.equal(typeof options[0].updatedAt, 'string')
  })
})

describe('TUIRuntime constructor wiring', () => {
  it('prefers the entrypoint-resolved provider/model over re-resolving from partial React options', () => {
    const resolved = {
      model: 'entry-model',
      providerKey: 'entry-provider',
      provider: { name: 'Entry Provider' },
    }
    const runtime = new TUIRuntime({
      cwd: process.cwd(),
      config: { model: 'config-model' },
      args: { model: 'args-model' },
      app: {},
      resolved,
    })

    assert.equal(runtime.resolved, resolved)
  })
})
