import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createClientsFromConfig, loadMCPConfig, MCPClient } from './client.mjs'

describe('legacy MCP service compatibility client', () => {
  it('does not report remote transports as connected without an implementation', async () => {
    const client = new MCPClient({
      name: 'remote',
      transport: 'sse',
      serverConfig: { url: 'https://example.com/mcp' },
    })

    await assert.rejects(
      () => client.connect(),
      /transport "sse" is not supported/
    )
    assert.equal(client.getStatus().state, 'failed')
  })

  it('rejects tool and resource calls instead of returning fabricated results', async () => {
    const client = new MCPClient({
      name: 'local',
      transport: 'stdio',
      serverConfig: { command: 'node', args: ['server.mjs'] },
    })

    await assert.rejects(() => client.callTool('fake', {}), /not connected/)
    await assert.rejects(() => client.readResource('file:///tmp/a'), /not supported/)
  })

  it('creates stdio and remote compatibility clients from legacy config shape', () => {
    const clients = createClientsFromConfig({
      local: { command: 'node', args: ['server.mjs'] },
      remote: { url: 'https://example.com/mcp' },
    })

    assert.equal(clients[0].transport, 'stdio')
    assert.equal(clients[1].transport, 'sse')
  })

  it('reports malformed MCP config files instead of silently disabling configured servers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'chovy-mcp-config-'))
    try {
      mkdirSync(join(dir, '.chovy-code'), { recursive: true })
      writeFileSync(join(dir, '.chovy-code', 'mcp.json'), '{ bad json')

      assert.throws(
        () => loadMCPConfig(dir),
        /Invalid MCP config JSON/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects non-object MCP config shapes before creating compatibility clients', () => {
    const dir = mkdtempSync(join(tmpdir(), 'chovy-mcp-config-'))
    try {
      mkdirSync(join(dir, '.chovy-code'), { recursive: true })
      writeFileSync(join(dir, '.chovy-code', 'mcp.json'), '[]')

      assert.throws(
        () => loadMCPConfig(dir),
        /expected an object of server definitions/
      )
      assert.throws(
        () => createClientsFromConfig({ broken: null }),
        /MCP server "broken" config must be an object/
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
