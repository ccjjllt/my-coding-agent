import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { bashToolHasPermission } from './bashPermissions.mjs'

function makePermissionCtx({ allowRules = [], askRules = [], denyRules = [] } = {}) {
  return {
    getAllowRules: () => allowRules,
    getAskRules: () => askRules,
    getDenyRules: () => denyRules,
  }
}

function rule(ruleBehavior, ruleContent) {
  return {
    ruleBehavior,
    ruleValue: { toolName: 'Bash', ruleContent },
  }
}

describe('bashToolHasPermission safety gates', () => {
  it('asks before allowing compound commands with write-like subcommands', () => {
    const result = bashToolHasPermission('ls && touch pwned')

    assert.equal(result.behavior, 'ask')
    assert.match(result.message, /touch pwned/)
  })

  it('asks before allowing output redirection from read-only-looking commands', () => {
    const result = bashToolHasPermission('echo hi > pwned')

    assert.equal(result.behavior, 'ask')
    assert.equal(result.reason, 'may modify files')
  })

  it('asks before allowing append redirection or tee writes', () => {
    for (const command of ['echo hi >> pwned', 'ls | tee pwned', 'ls | tee -a pwned']) {
      const result = bashToolHasPermission(command)

      assert.equal(result.behavior, 'ask', command)
      assert.equal(result.reason, 'may modify files', command)
    }
  })

  it('asks before allowing command substitution in read-only-looking commands', () => {
    for (const command of ['echo $(touch pwned)', 'echo `touch pwned`']) {
      const result = bashToolHasPermission(command)

      assert.equal(result.behavior, 'ask', command)
      assert.equal(result.reason, 'command substitution requires confirmation', command)
    }
  })

  it('asks before allowing process substitution in read-only-looking commands', () => {
    for (const command of ['cat <(touch pwned)', 'diff <(ls) >(touch pwned)']) {
      const result = bashToolHasPermission(command)

      assert.equal(result.behavior, 'ask', command)
      assert.equal(result.reason, 'process substitution requires confirmation', command)
    }
  })

  it('checks single ampersand command chains before read-only auto-allow', () => {
    const result = bashToolHasPermission('ls & touch pwned')

    assert.equal(result.behavior, 'ask')
    assert.match(result.message, /touch pwned/)
  })

  it('still allows compound commands when every subcommand is read-only', () => {
    const result = bashToolHasPermission('ls | rg foo')

    assert.equal(result.behavior, 'allow')
  })

  it('denies dangerous subcommands inside compound commands', () => {
    const result = bashToolHasPermission('git status && rm -rf dist')

    assert.equal(result.behavior, 'deny')
  })

  it('denies destructive git commands chained with single ampersand', () => {
    const result = bashToolHasPermission('git status & git reset --hard')

    assert.equal(result.behavior, 'deny')
  })

  it('does not treat commands that only share a read-only prefix as read-only', () => {
    for (const command of ['lsfoo', 'catastrophe README.md', 'git statusx', 'rgfoo pattern']) {
      const result = bashToolHasPermission(command)

      assert.equal(result.behavior, 'ask', command)
    }
  })

  it('does not let explicit allow rules bypass structural shell confirmation gates', () => {
    const ctx = makePermissionCtx({ allowRules: [rule('allow', '*')] })
    const cases = [
      ['echo hi > pwned', 'may modify files'],
      ['echo $(touch pwned)', 'command substitution requires confirmation'],
      ['cat <(touch pwned)', 'process substitution requires confirmation'],
      ['UNSAFE_TOKEN=1 ls', 'environment variable is not allowlisted'],
    ]

    for (const [command, reason] of cases) {
      const result = bashToolHasPermission(command, ctx)

      assert.equal(result.behavior, 'ask', command)
      assert.equal(result.reason, reason, command)
    }
  })

  it('applies explicit allow rules after structural gates for ordinary commands', () => {
    const ctx = makePermissionCtx({ allowRules: [rule('allow', 'npm install')] })
    const result = bashToolHasPermission('npm install', ctx)

    assert.equal(result.behavior, 'allow')
  })

  it('keeps deny and ask rules ahead of explicit allow rules', () => {
    const denied = bashToolHasPermission('npm install', makePermissionCtx({
      allowRules: [rule('allow', '*')],
      denyRules: [rule('deny', 'npm install')],
    }))
    const asked = bashToolHasPermission('npm install', makePermissionCtx({
      allowRules: [rule('allow', '*')],
      askRules: [rule('ask', 'npm install')],
    }))

    assert.equal(denied.behavior, 'deny')
    assert.equal(asked.behavior, 'ask')
  })
})
