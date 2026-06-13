import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createClientsFromConfig, MCPClient } from './client.mjs'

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
})
