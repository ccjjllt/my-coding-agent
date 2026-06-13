import { describe, it } from 'node:test'
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const scriptPath = resolve(repoRoot, 'scripts/provider-smoke.mjs')
const PROVIDER_KEY_NAMES = [
  'ANTHROPIC_API_KEY',
  'MIMO_API_KEY',
  'DEEPSEEK_API_KEY',
  'GLM_API_KEY',
  'KIMI_API_KEY',
  'MINIMAX_API_KEY',
]

function cleanEnv() {
  const env = { ...process.env, FORCE_COLOR: '0' }
  for (const key of PROVIDER_KEY_NAMES) delete env[key]
  return env
}

function runScript(args, options = {}) {
  return new Promise((resolveRun) => {
    const tempCwd = mkdtempSync(resolve(tmpdir(), 'chovy-provider-smoke-'))
    if (typeof options.setup === 'function') options.setup(tempCwd)
    const child = spawn(process.execPath, [scriptPath, '--cwd', tempCwd, ...args], {
      cwd: repoRoot,
      env: cleanEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', data => { stdout += data })
    child.stderr.on('data', data => { stderr += data })
    child.on('close', code => {
      rmSync(tempCwd, { recursive: true, force: true })
      resolveRun({ code, stdout, stderr })
    })
    child.on('error', err => {
      rmSync(tempCwd, { recursive: true, force: true })
      resolveRun({ code: 1, stdout, stderr: stderr + err.message })
    })
  })
}

describe('provider smoke script', () => {
  it('keeps the offline smoke deterministic without provider keys', async () => {
    const result = await runScript([])

    assert.strictEqual(result.code, 0)
    assert.match(result.stdout, /mock provider stream OK/)
    assert.match(result.stdout, /live provider skipped/)
  })

  it('does not treat an all-skipped live matrix as a release pass', async () => {
    const result = await runScript(['--matrix'])

    assert.notStrictEqual(result.code, 0)
    assert.match(result.stdout, /matrix summary: 0 passed, 6 skipped, 0 failed/)
    assert.match(result.stderr, /no configured providers to test/)
  })

  it('fails strict matrix mode when a required provider key is missing', async () => {
    const result = await runScript([
      '--matrix',
      '--strict',
      '--models',
      'mimo_anthropic/mimo-v2.5-pro',
    ])

    assert.notStrictEqual(result.code, 0)
    assert.match(result.stdout, /matrix failed: mimo_anthropic\/mimo-v2\.5-pro \(missing MIMO_API_KEY\)/)
    assert.match(result.stderr, /live provider matrix failed/)
  })

  it('honors project config model before automatic provider key ordering in live mode', async () => {
    const result = await runScript(['--live'], {
      setup: cwd => {
        writeFileSync(resolve(cwd, 'mimocode.json'), JSON.stringify({ model: 'minimax/MiniMax-M2.7' }))
      },
    })

    assert.notStrictEqual(result.code, 0)
    assert.match(result.stderr, /MINIMAX_API_KEY/)
  })
})
