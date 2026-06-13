// ============================================================
// LSP 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { LSPRegistry, resetLSPRegistry } from './LSPRegistry.mjs'
import { LSPClient, LSPClientStatus } from './LSPClient.mjs'
import { getBuiltinLSPServers, typescript, pyright, gopls, rustAnalyzer } from './builtin-servers.mjs'

function createFakeProcess() {
  const child = new EventEmitter()
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.exitCode = null
  child.killed = false
  child.kill = (signal = 'SIGTERM') => {
    child.killed = true
    child.exitCode = null
    queueMicrotask(() => child.emit('exit', null, signal))
    return true
  }
  return child
}

function encodeLSP(message) {
  const body = JSON.stringify(message)
  return `Content-Length: ${Buffer.byteLength(body, 'utf-8')}\r\n\r\n${body}`
}

function decodeLSPFrames(raw) {
  const frames = []
  let buffer = raw
  while (buffer.length > 0) {
    const headerEnd = buffer.indexOf('\r\n\r\n')
    if (headerEnd === -1) break
    const header = buffer.slice(0, headerEnd)
    const match = /^Content-Length:\s*(\d+)\s*$/im.exec(header)
    if (!match) break
    const bodyStart = headerEnd + 4
    const bodyEnd = bodyStart + Number(match[1])
    if (buffer.length < bodyEnd) break
    frames.push(JSON.parse(buffer.slice(bodyStart, bodyEnd)))
    buffer = buffer.slice(bodyEnd)
  }
  return frames
}

function createLSPClientWithFakeProcess(server = {}) {
  const child = createFakeProcess()
  const writes = []
  child.stdin.on('data', chunk => writes.push(chunk.toString('utf-8')))
  const spawnCalls = []
  const spawn = (command, args, options) => {
    spawnCalls.push({ command, args, options })
    return child
  }
  const client = new LSPClient({ name: 'fake-lsp', extensions: ['.js'], command: ['fake-lsp', '--stdio'], ...server }, { spawn, requestTimeoutMs: 100 })
  return { client, child, writes, spawnCalls }
}

function attachInitializeResponder(child, writes) {
  child.stdin.on('data', () => {
    for (const frame of decodeLSPFrames(writes.join(''))) {
      if (frame.method === 'initialize') {
        child.stdout.write(encodeLSP({ jsonrpc: '2.0', id: frame.id, result: { capabilities: {} } }))
        return
      }
    }
  })
}

describe('LSPRegistry', () => {
  let registry

  beforeEach(() => {
    resetLSPRegistry()
    registry = new LSPRegistry()
  })

  it('应注�?LSP 服务�', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.ok(registry.has('test'))
  })

  it('注册重复服务器应抛出错误', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    assert.throws(() => {
      registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    })
  })

  it('应批量注册服务器', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.ok(registry.has('a'))
    assert.ok(registry.has('b'))
  })

  it('应列出所有服务器', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    assert.strictEqual(registry.list().length, 2)
  })

  it('应列出启用的服务�', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'], disabled: true },
    ])
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应根据扩展名查找服务�', () => {
    registry.registerAll([
      { name: 'typescript', extensions: ['.ts', '.js'], command: ['tsls'] },
      { name: 'rust', extensions: ['.rs'], command: ['rust-analyzer'] },
    ])
    const tsServers = registry.findByExtension('test.ts')
    assert.strictEqual(tsServers.length, 1)
    assert.strictEqual(tsServers[0].name, 'typescript')

    const rsServers = registry.findByExtension('test.rs')
    assert.strictEqual(rsServers.length, 1)
    assert.strictEqual(rsServers[0].name, 'rust')
  })

  it('应查找第一个匹配的服务�', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.js'], command: ['b'] },
    ])
    const first = registry.findFirstByExtension('test.js')
    assert.ok(first)
    assert.strictEqual(first.name, 'a')
  })

  it('无匹配时应返�?null', () => {
    registry.register({ name: 'js', extensions: ['.js'], command: ['js'] })
    const result = registry.findFirstByExtension('test.py')
    assert.strictEqual(result, null)
  })

  it('应搜索服务器', () => {
    registry.registerAll([
      { name: 'typescript', extensions: ['.ts'], command: ['tsls'] },
      { name: 'pyright', extensions: ['.py'], command: ['pyright'] },
    ])
    const results = registry.search('typescript')
    assert.strictEqual(results.length, 1)
    assert.strictEqual(results[0].name, 'typescript')
  })

  it('应设置全局禁用', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    registry.setGlobalDisabled(true)
    assert.strictEqual(registry.listEnabled().length, 0)
    registry.setGlobalDisabled(false)
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应禁用特定服务器', () => {
    registry.register({ name: 'test', extensions: ['.js'], command: ['test'] })
    registry.setDisabled('test', true)
    assert.strictEqual(registry.listEnabled().length, 0)
    registry.setDisabled('test', false)
    assert.strictEqual(registry.listEnabled().length, 1)
  })

  it('应获取所有扩展名', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js', '.ts'], command: ['a'] },
      { name: 'b', extensions: ['.rs'], command: ['b'] },
    ])
    const extensions = registry.getAllExtensions()
    assert.ok(extensions.includes('.js'))
    assert.ok(extensions.includes('.ts'))
    assert.ok(extensions.includes('.rs'))
  })

  it('应获取状态摘�', () => {
    registry.registerAll([
      { name: 'a', extensions: ['.js'], command: ['a'] },
      { name: 'b', extensions: ['.ts'], command: ['b'] },
    ])
    const status = registry.getStatus()
    assert.strictEqual(status.total, 2)
    assert.strictEqual(status.enabled, 2)
    assert.strictEqual(status.globalDisabled, false)
  })
})

describe('LSPClient', () => {
  it('应创建客户端', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo', 'hello'],
    })
    assert.strictEqual(client.name, 'test')
    assert.strictEqual(client.status, LSPClientStatus.DISCONNECTED)
  })

  it('应获取状�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    const status = client.getStatus()
    assert.strictEqual(status.name, 'test')
    assert.strictEqual(status.status, LSPClientStatus.DISCONNECTED)
  })

  it('应获取诊断信�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    const diagnostics = client.getDiagnostics('/test.js')
    assert.ok(Array.isArray(diagnostics))
    assert.strictEqual(diagnostics.length, 0)
  })

  it('应清除诊断信�', () => {
    const client = new LSPClient({
      name: 'test',
      extensions: ['.js'],
      command: ['echo'],
    })
    client.clearDiagnostics('/test.js')
    assert.strictEqual(client.getDiagnostics('/test.js').length, 0)
  })
  it('connects with standard LSP Content-Length framing', async () => {
    const { client, child, writes, spawnCalls } = createLSPClientWithFakeProcess()
    attachInitializeResponder(child, writes)

    await client.connect({ cwd: process.cwd() })

    assert.strictEqual(client.status, LSPClientStatus.CONNECTED)
    assert.strictEqual(spawnCalls[0].command, 'fake-lsp')
    assert.deepStrictEqual(spawnCalls[0].args, ['--stdio'])
    assert.match(writes.join(''), /^Content-Length: /)
    const frames = decodeLSPFrames(writes.join(''))
    assert.strictEqual(frames[0].method, 'initialize')
    assert.strictEqual(frames[1].method, 'initialized')
  })

  it('parses split standard LSP response frames without falling back to line parsing', async () => {
    const { client, child, writes } = createLSPClientWithFakeProcess()
    child.stdin.on('data', () => {
      const frame = decodeLSPFrames(writes.join('')).find(item => item.method === 'initialize')
      if (!frame) return
      const response = encodeLSP({ jsonrpc: '2.0', id: frame.id, result: { capabilities: {} } })
      child.stdout.write(response.slice(0, 12))
      queueMicrotask(() => child.stdout.write(response.slice(12)))
    })

    await client.connect()

    assert.strictEqual(client.status, LSPClientStatus.CONNECTED)
  })

  it('parses standard LSP frames by byte length when diagnostics contain multibyte text', () => {
    const { client, child } = createLSPClientWithFakeProcess()
    const seen = []
    client.on('diagnostics', event => seen.push(event))
    client._attachProcess(child)

    const message = {
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: 'file:///项目/文件.js',
        diagnostics: [{ message: '中文诊断', severity: 1 }],
      },
    }
    const frame = encodeLSP(message)
    child.stdout.write(Buffer.from(frame.slice(0, 20), 'utf-8'))
    child.stdout.write(Buffer.from(frame.slice(20), 'utf-8'))

    assert.strictEqual(seen.length, 1)
    assert.strictEqual(seen[0].uri, 'file:///项目/文件.js')
    assert.strictEqual(seen[0].diagnostics[0].message, '中文诊断')
  })

  it('does not throw an unhandled EventEmitter error when process startup fails', async () => {
    const { client, child } = createLSPClientWithFakeProcess()
    const diagnostics = []
    client.on('clientError', event => diagnostics.push(event.error.message))
    queueMicrotask(() => child.emit('error', Object.assign(new Error('missing binary'), { code: 'ENOENT' })))

    await assert.rejects(() => client.connect(), /missing binary/)
    assert.strictEqual(client.status, LSPClientStatus.ERROR)
    assert.match(client.error, /missing binary/)
    assert.strictEqual(diagnostics.length, 1)
  })

  it('rejects pending requests when the LSP process exits unexpectedly', async () => {
    const { client, child, writes } = createLSPClientWithFakeProcess()
    attachInitializeResponder(child, writes)
    await client.connect()

    const request = client._request('workspace/symbol', { query: 'x' })
    child.emit('exit', 1, null)

    await assert.rejects(request, /exited with code 1/)
    assert.strictEqual(client.status, LSPClientStatus.ERROR)
    assert.strictEqual(client.getStatus().pendingRequests, 0)
  })

  it('disconnect rejects pending requests and terminates the child process', async () => {
    const { client, child, writes } = createLSPClientWithFakeProcess()
    attachInitializeResponder(child, writes)
    await client.connect()

    const request = client._request('workspace/symbol', { query: 'x' })
    await client.disconnect()

    await assert.rejects(request, /disconnected/)
    assert.strictEqual(child.killed, true)
    assert.strictEqual(client.status, LSPClientStatus.DISCONNECTED)
    assert.strictEqual(client.getStatus().pendingRequests, 0)
  })
})

describe('Built-in LSP Servers', () => {
  it('应包含所有内置服务器', () => {
    const servers = getBuiltinLSPServers()
    assert.ok(servers.length >= 10)
  })

  it('应包�?typescript', () => {
    assert.ok(typescript)
    assert.ok(typescript.extensions.includes('.ts'))
    assert.ok(typescript.extensions.includes('.js'))
  })

  it('应包�?pyright', () => {
    assert.ok(pyright)
    assert.ok(pyright.extensions.includes('.py'))
  })

  it('应包�?gopls', () => {
    assert.ok(gopls)
    assert.ok(gopls.extensions.includes('.go'))
  })

  it('应包�?rust-analyzer', () => {
    assert.ok(rustAnalyzer)
    assert.ok(rustAnalyzer.extensions.includes('.rs'))
  })
})
