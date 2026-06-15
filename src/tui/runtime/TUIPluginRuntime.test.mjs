import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TUIPluginRuntime, renderPluginRuntimeSummary } from './TUIPluginRuntime.mjs'

async function writePlugin(root, name, manifest, entry = 'export const hooks = {}\n') {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  await writeFile(join(dir, manifest.main || 'index.mjs'), entry, 'utf-8')
}

describe('TUIPluginRuntime', () => {
  it('loads project plugins and exposes summary/sidebar data', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-runtime-'))
    const cwd = join(rootDir, 'workspace')
    try {
      await writePlugin(join(cwd, '.cc', 'plugins'), 'echo', { name: 'echo', version: '1.0.0' }, `
        export const hooks = {
          'message.before': async (ctx) => ctx.data
        }
      `)
      const runtime = new TUIPluginRuntime({ cwd })

      const summary = await runtime.load()
      const section = runtime.buildSidebarSection(summary)
      const text = renderPluginRuntimeSummary(summary)

      assert.equal(summary.status, 'ready')
      assert.equal(summary.pluginCount, 1)
      assert.equal(summary.hookCount, 1)
      assert.equal(section.id, 'plugins')
      assert.equal(section.items.find(item => item.label === 'loaded').value, '1')
      assert.match(text, /echo\s+1\.0\.0\s+hooks:1/)
      runtime.dispose()
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('captures plugin load errors as degraded runtime state', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-runtime-error-'))
    const cwd = join(rootDir, 'workspace')
    try {
      await mkdir(join(cwd, '.cc', 'plugins', 'broken'), { recursive: true })
      await writeFile(join(cwd, '.cc', 'plugins', 'broken', 'plugin.json'), '{bad json', 'utf-8')
      const runtime = new TUIPluginRuntime({ cwd })

      const summary = await runtime.load()
      const section = runtime.buildSidebarSection(summary)

      assert.equal(summary.status, 'error')
      assert.equal(summary.errors.length, 1)
      assert.match(summary.errors[0].message, /Failed to parse project plugin manifest/)
      assert.equal(section.items.find(item => item.label === 'status').value, 'error')
      runtime.dispose()
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('collects plugin-owned sidebar sections and actions', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-contrib-'))
    const cwd = join(rootDir, 'workspace')
    try {
      await writePlugin(join(cwd, '.cc', 'plugins'), 'panel', { name: 'panel', version: '1.0.0' }, `
        export const tui = {
          sidebarSections: [{
            id: 'status',
            title: 'Panel',
            items: [{ label: 'state', value: 'ready', tone: 'success' }]
          }],
          actions: [{
            name: 'ping',
            description: 'Ping action',
            handler: async ({ args }) => 'pong ' + args
          }]
        }
      `)
      const runtime = new TUIPluginRuntime({ cwd })

      const summary = await runtime.load()
      const sections = runtime.buildSidebarSections(summary)
      const actions = runtime.listActions()
      const result = await runtime.runAction('panel.ping', 'hello')

      assert.equal(summary.sidebarCount, 1)
      assert.equal(summary.actionCount, 1)
      assert.equal(sections.some(section => section.id === 'plugin-panel-status'), true)
      assert.equal(actions[0].id, 'panel.ping')
      assert.equal(result, 'pong hello')
      runtime.dispose()
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it('supports function-style TUI plugin registration API', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'chovy-tui-plugin-api-'))
    const cwd = join(rootDir, 'workspace')
    try {
      await writePlugin(join(cwd, '.cc', 'plugins'), 'api-panel', { name: 'api-panel', version: '1.0.0' }, `
        export async function tui(api) {
          api.sidebar.register({
            id: 'metrics',
            title: 'API Panel',
            items: [{ label: 'cwd', value: api.cwd }]
          })
          api.actions.register({
            name: 'echo',
            description: 'Echo via API',
            handler: async ({ args, plugin }) => plugin + ':' + args
          })
        }
      `)
      const runtime = new TUIPluginRuntime({ cwd })

      const summary = await runtime.load()
      const result = await runtime.runAction('api-panel.echo', 'ok')

      assert.equal(summary.sidebarCount, 1)
      assert.equal(summary.actionCount, 1)
      assert.equal(result, 'api-panel:ok')
      runtime.dispose()
    } finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })
})
