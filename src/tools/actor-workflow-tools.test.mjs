import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

import { ActorTool } from './ActorTool.mjs'
import { AgentTool } from './AgentTool.mjs'
import { WorkflowTool } from './WorkflowTool.mjs'
import { resetSharedSpawnManagersForTests } from '../actor/sharedSpawnManager.mjs'

function tempContext(factory) {
  const cwd = mkdtempSync(join(tmpdir(), 'actor-workflow-tools-'))
  return {
    cwd,
    spawnManagerFactory: factory,
    cleanup: () => rmSync(cwd, { recursive: true, force: true }),
  }
}

describe('ActorTool', () => {
  it('renders camelCase actor records without undefined IDs', async () => {
    const context = tempContext(() => ({
      listActive: async () => [{ actorId: 'Explore-1', status: 'running', description: 'scan code' }],
      getStatus: async () => ({ actorId: 'Explore-1', status: 'completed', agent: 'Explore' }),
      close() {},
    }))
    try {
      const list = await ActorTool.call({ operation: { action: 'list' } }, context)
      assert.match(list.output, /Explore-1 running - scan code/)
      assert.doesNotMatch(list.output, /undefined/)

      const status = await ActorTool.call({ operation: { action: 'status', actor_id: 'Explore-1' } }, context)
      assert.equal(status.output, 'Explore-1: completed (Explore)')
      assert.deepEqual(status.metadata, { actorId: 'Explore-1', status: 'completed' })
    } finally {
      context.cleanup()
    }
  })

  it('reports spawn failures as tool errors', async () => {
    const context = tempContext(() => ({
      spawn: async () => ({ actorId: 'Explore-1', sessionId: 'current', status: 'failed', error: 'No provider configured' }),
      close() {},
    }))
    try {
      const result = await ActorTool.call({ operation: { action: 'spawn', task: 'run' } }, context)
      assert.equal(result.isError, true)
      assert.match(result.output, /No provider configured/)
      assert.equal(result.metadata.status, 'failed')
    } finally {
      context.cleanup()
    }
  })

  it('passes runtime and permission context when spawning actors', async () => {
    let captured = null
    const permissionCtx = { mode: 'acceptEdits' }
    const provider = { name: 'Mock Provider' }
    const runtimeConfig = { provider: { mock: { apiKey: 'test-key' } } }
    const messages = [{ role: 'user', content: 'parent message' }]
    const context = tempContext(() => ({
      spawn: async (params) => {
        captured = params
        return { actorId: 'Explore-1', sessionId: 'current', status: 'completed' }
      },
      close() {},
    }))
    Object.assign(context, {
      model: 'mock-model',
      provider,
      providerKey: 'mock',
      runtimeConfig,
      permissionCtx,
      messages,
    })

    try {
      const result = await ActorTool.call({ operation: { action: 'spawn', task: 'run', agent_type: 'Explore' } }, context)

      assert.equal(result.isError, undefined)
      assert.equal(captured.cwd, context.cwd)
      assert.strictEqual(captured.parentMessages, messages)
      assert.equal(captured.parentModel, 'mock-model')
      assert.strictEqual(captured.provider, provider)
      assert.equal(captured.providerKey, 'mock')
      assert.strictEqual(captured.runtimeConfig, runtimeConfig)
      assert.strictEqual(captured.permissionCtx, permissionCtx)
    } finally {
      context.cleanup()
    }
  })

  it('keeps a background actor cancellable across separate tool calls', async () => {
    let closeCalled = false
    let releaseIdle
    const idle = new Promise(resolve => { releaseIdle = resolve })
    const manager = {
      spawn: async () => ({ actorId: 'Explore-1', sessionId: 'ses-bg', status: 'running' }),
      cancel: async (sessionId, actorId) => {
        assert.equal(sessionId, 'ses-bg')
        assert.equal(actorId, 'Explore-1')
        return true
      },
      waitForIdle: async () => idle,
      close: () => { closeCalled = true },
    }
    const context = tempContext(() => manager)

    try {
      const spawned = await ActorTool.call({
        operation: { action: 'spawn', session_id: 'ses-bg', agent_type: 'Explore', task: 'long scan', background: true },
      }, context)

      assert.equal(spawned.metadata.actorId, 'Explore-1')
      assert.equal(closeCalled, false)

      const cancelled = await ActorTool.call({
        operation: { action: 'cancel', session_id: 'ses-bg', actor_id: 'Explore-1' },
      }, context)

      assert.equal(cancelled.metadata.cancelled, true)
      assert.equal(closeCalled, false)

      releaseIdle()
      await new Promise(resolve => setTimeout(resolve, 0))
      assert.equal(closeCalled, true)
    } finally {
      resetSharedSpawnManagersForTests()
      context.cleanup()
    }
  })

  it('routes Agent background mode through the tracked actor manager', async () => {
    let captured = null
    let releaseIdle
    const idle = new Promise(resolve => { releaseIdle = resolve })
    const context = tempContext(() => ({
      spawn: async (params) => {
        captured = params
        return { actorId: 'verification-1', sessionId: params.sessionId, status: 'running' }
      },
      waitForIdle: async () => idle,
      close() {},
    }))
    Object.assign(context, { sessionId: 'ses-agent-bg' })

    try {
      const result = await AgentTool.call({
        prompt: 'verify the latest changes',
        subagent_type: 'verification',
        run_in_background: true,
      }, context)

      assert.equal(result.isError, undefined)
      assert.equal(result.metadata.actorId, 'verification-1')
      assert.equal(result.metadata.runId, 'ses-agent-bg:verification-1')
      assert.equal(captured.sessionId, 'ses-agent-bg')
      assert.equal(captured.agentType, 'verification')
      assert.equal(captured.background, true)
      assert.ok(captured.agentDef)

      releaseIdle()
      await new Promise(resolve => setTimeout(resolve, 0))
    } finally {
      resetSharedSpawnManagersForTests()
      context.cleanup()
    }
  })
})

describe('WorkflowTool', () => {
  it('returns a stable session:actor run_id and leaves background managers alive until idle', async () => {
    let closed = false
    let waited = false
    let releaseIdle
    const idle = new Promise(resolve => { releaseIdle = resolve })
    const context = tempContext(() => ({
      spawn: async ({ sessionId, background }) => ({ actorId: 'general-1', sessionId, status: background ? 'running' : 'completed' }),
      waitForIdle: async () => { waited = true; await idle },
      close: () => { closed = true },
    }))
    try {
      const result = await WorkflowTool.call({ operation: { action: 'run', name: 'demo' } }, context)
      assert.equal(result.isError, undefined)
      assert.match(result.metadata.runId, /^workflow-\d+:general-1$/)
      assert.equal(result.metadata.actorId, 'general-1')
      assert.equal(closed, false)

      await new Promise(resolve => setTimeout(resolve, 0))
      assert.equal(waited, true)
      assert.equal(closed, false)
      releaseIdle()
      await new Promise(resolve => setTimeout(resolve, 0))
      assert.equal(closed, true)
    } finally {
      context.cleanup()
    }
  })

  it('looks up workflow status by the returned session:actor run_id', async () => {
    const context = tempContext(() => ({
      getStatus: async (sessionId, actorId) => {
        assert.equal(sessionId, 'workflow-123')
        assert.equal(actorId, 'general-1')
        return { actorId, status: 'completed' }
      },
      close() {},
    }))
    try {
      const result = await WorkflowTool.call({ operation: { action: 'status', run_id: 'workflow-123:general-1' } }, context)
      assert.equal(result.output, 'general-1: completed')
      assert.deepEqual(result.metadata, {
        runId: 'workflow-123:general-1',
        sessionId: 'workflow-123',
        actorId: 'general-1',
        status: 'completed',
      })
    } finally {
      context.cleanup()
    }
  })

  it('rejects malformed workflow run IDs instead of querying impossible sessions', async () => {
    const context = tempContext(() => ({ close() {} }))
    try {
      const result = await WorkflowTool.call({ operation: { action: 'status', run_id: 'general-1' } }, context)
      assert.equal(result.isError, true)
      assert.match(result.output, /session:actor/)
    } finally {
      context.cleanup()
    }
  })

  it('passes runtime and permission context when starting workflows', async () => {
    let captured = null
    const permissionCtx = { mode: 'acceptEdits' }
    const provider = { name: 'Mock Provider' }
    const runtimeConfig = { provider: { mock: { apiKey: 'test-key' } } }
    const messages = [{ role: 'user', content: 'parent message' }]
    const context = tempContext(() => ({
      spawn: async (params) => {
        captured = params
        return { actorId: 'general-1', sessionId: params.sessionId, status: 'running' }
      },
      waitForIdle: async () => {},
      close() {},
    }))
    Object.assign(context, {
      model: 'mock-model',
      provider,
      providerKey: 'mock',
      runtimeConfig,
      permissionCtx,
      messages,
    })

    try {
      const result = await WorkflowTool.call({ operation: { action: 'run', name: 'demo' } }, context)

      assert.equal(result.isError, undefined)
      assert.equal(captured.cwd, context.cwd)
      assert.strictEqual(captured.parentMessages, messages)
      assert.equal(captured.parentModel, 'mock-model')
      assert.strictEqual(captured.provider, provider)
      assert.equal(captured.providerKey, 'mock')
      assert.strictEqual(captured.runtimeConfig, runtimeConfig)
      assert.strictEqual(captured.permissionCtx, permissionCtx)
    } finally {
      context.cleanup()
    }
  })
})
