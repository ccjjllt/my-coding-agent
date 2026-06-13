import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import {
  CommandTemplate,
  MAX_TEMPLATE_SHELL_COMMANDS,
  MAX_TEMPLATE_SHELL_COMMAND_LENGTH,
} from './CommandTemplate.mjs'

function withTempDir(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'command-template-'))
  try {
    return fn(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe('CommandTemplate shell injection boundary', () => {
  it('allows read-only shell output injection', async () => withTempDir(async (cwd) => {
    const template = new CommandTemplate({ cwd, silent: true })

    const result = await template.process('Here: !`echo hello`')

    assert.equal(result, 'Here: hello')
  }))

  it('blocks unknown or write-like shell commands by default', async () => withTempDir(async (cwd) => {
    const template = new CommandTemplate({ cwd, silent: true })
    const marker = join(cwd, 'hacked.txt')

    const result = await template.process('Run: !`touch hacked.txt`')

    assert.match(result, /Command blocked:/)
    assert.equal(existsSync(marker), false)
  }))

  it('blocks compound shell injections with unsafe subcommands', async () => withTempDir(async (cwd) => {
    const template = new CommandTemplate({ cwd, silent: true })
    const marker = join(cwd, 'hacked.txt')

    const result = await template.process('Run: !`echo ok && touch hacked.txt`')

    assert.match(result, /Command blocked:/)
    assert.equal(existsSync(marker), false)
  }))

  it('bounds command count and command length', async () => withTempDir(async (cwd) => {
    const template = new CommandTemplate({ cwd, silent: true })
    const tooMany = Array.from({ length: MAX_TEMPLATE_SHELL_COMMANDS + 1 }, () => '!`echo ok`').join(' ')
    const tooLong = '!`' + 'echo ' + 'x'.repeat(MAX_TEMPLATE_SHELL_COMMAND_LENGTH) + '`'

    const manyResult = await template.process(tooMany)
    const longResult = await template.process(tooLong)

    assert.match(manyResult, /too many shell injections/)
    assert.match(longResult, /command too long/)
  }))
})
