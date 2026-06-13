import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { HOOK_NAMES, PluginRegistry } from './Plugin.mjs'

async function makeTempDir(prefix) {
  return mkdtemp(join(tmpdir(), prefix))
}

async function writePlugin(root, name, manifest, entry = 'export const hooks = {}\n') {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  if (entry !== null) {
    await writeFile(join(dir, manifest.main || 'index.mjs'), entry, 'utf-8')
  }
  return dir
}

describe('PluginRegistry loading diagnostics', () => {
  it('rejects malformed runtime plugin registrations', async () => {
    const registry = new PluginRegistry()

    await assert.rejects(
      () => registry.register({ name: '../escape', version: '1.0.0' }),
      /Plugin name contains invalid characters/
    )
  })

  it('loads local plugins and executes registered hooks', async () => {
    const root = await makeTempDir('plugin-local-')
    try {
      const pluginsRoot = join(root, 'plugins')
      await writePlugin(pluginsRoot, 'echo', { name: 'echo', version: '1.0.0' }, `
        export const hooks = {
          '${HOOK_NAMES.MESSAGE_BEFORE}': async (ctx) => ({ ...ctx.data, touched: true })
        }
      `)
      const registry = new PluginRegistry({ configDir: root })

      await registry.load()

      assert.equal(registry.list().length, 1)
      assert.deepEqual(await registry.executeHook(HOOK_NAMES.MESSAGE_BEFORE, { text: 'hi' }), { text: 'hi', touched: true })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('loads project plugins from the configured cwd', async () => {
    const root = await makeTempDir('plugin-project-')
    try {
      await writePlugin(join(root, '.cc', 'plugins'), 'project-echo', { name: 'project-echo', version: '1.0.0' })
      const registry = new PluginRegistry({ cwd: root })

      await registry.load()

      assert.equal(registry.list()[0].name, 'project-echo')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('fails explicitly on malformed plugin manifests', async () => {
    const root = await makeTempDir('plugin-bad-manifest-')
    try {
      const dir = join(root, 'plugins', 'broken')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'plugin.json'), '{bad json', 'utf-8')
      const registry = new PluginRegistry({ configDir: root })

      await assert.rejects(
        () => registry.load(),
        /Failed to parse plugin manifest.*broken.*plugin\.json/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects plugin manifests whose names do not match their directories', async () => {
    const root = await makeTempDir('plugin-name-mismatch-')
    try {
      await writePlugin(join(root, 'plugins'), 'real-name', { name: 'other-name', version: '1.0.0' })
      const registry = new PluginRegistry({ configDir: root })

      await assert.rejects(
        () => registry.load(),
        /manifest name "other-name" must match directory "real-name"/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('fails explicitly when plugin entry files are missing', async () => {
    const root = await makeTempDir('plugin-missing-entry-')
    try {
      await writePlugin(join(root, 'plugins'), 'missing-entry', { name: 'missing-entry', version: '1.0.0', main: 'missing.mjs' }, null)
      const registry = new PluginRegistry({ configDir: root })

      await assert.rejects(
        () => registry.load(),
        /Entry file for plugin "missing-entry" not found/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects plugin entry paths that escape the plugin directory', async () => {
    const root = await makeTempDir('plugin-entry-escape-')
    try {
      await writePlugin(join(root, 'plugins'), 'escape', { name: 'escape', version: '1.0.0', main: '../outside.mjs' }, null)
      const registry = new PluginRegistry({ configDir: root })

      await assert.rejects(
        () => registry.load(),
        /Entry file for plugin "escape" escapes plugin directory/
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
