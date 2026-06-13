import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { Auth } from './auth/Auth.mjs'
import { deleteAgentMemory, listAgentMemories, loadAgentMemory, saveAgentMemory } from './agents/memory/agentMemory.mjs'
import { FileSnapshot } from './git/FileSnapshot.mjs'
import { CommandHistory } from './history/CommandHistory.mjs'
import { atomicWriteFile } from './memory/atomicWrite.mjs'
import { CheckpointManager } from './memory/CheckpointManager.mjs'
import { MemoryManager } from './memory/MemoryManager.mjs'
import { NotesManager } from './memory/NotesManager.mjs'
import { TaskProgressManager } from './memory/TaskProgressManager.mjs'
import { checkpointPath, notesPath, progressPath } from './memory/memoryPaths.mjs'
import { projectHash } from './memory/projectHash.mjs'
import { RulesLoader } from './rules/RulesLoader.mjs'
import { SessionManager } from './session/SessionManager.mjs'
import { SessionStore } from './session/SessionStore.mjs'
import { ConversationStore } from './services/conversation-store.mjs'
import { SessionSharer } from './share/Share.mjs'
import { JSONStorage, SQLiteStorage } from './storage/Storage.mjs'
import { TUIConfig } from './tui/TUIConfig.mjs'
import { Worktree } from './worktree/Worktree.mjs'

let tempRoots = []

async function makeTempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

async function assertNoAtomicTemps(dir) {
  const files = await readdir(dir)
  assert.deepEqual(files.filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
}

function shareChecksumForTest(data) {
  return createHash('sha256').update(JSON.stringify({ ...data, checksum: null }, null, 2)).digest('hex')
}

afterEach(async () => {
  await Promise.all(tempRoots.map(dir => rm(dir, { recursive: true, force: true })))
  tempRoots = []
})

describe('state file durability', () => {
  it('writes auth credentials atomically', async () => {
    const configDir = await makeTempDir('auth-durability-')
    const auth = await new Auth({ configDir }).init()

    await auth.setApiKey('mimo', 'sk-test')

    const content = JSON.parse(await readFile(join(configDir, 'credentials.json'), 'utf-8'))
    assert.equal(content.mimo.apiKey, 'sk-test')
    await assertNoAtomicTemps(configDir)
  })

  it('fails explicitly on malformed auth credentials without overwriting them', async () => {
    const configDir = await makeTempDir('auth-corrupt-')
    const credentialsPath = join(configDir, 'credentials.json')
    await writeFile(credentialsPath, '{bad json', 'utf-8')

    await assert.rejects(
      () => new Auth({ configDir }).init(),
      /Failed to parse credentials JSON/
    )

    const auth = new Auth({ configDir })
    await assert.rejects(
      () => auth.setApiKey('mimo', 'sk-test'),
      /Failed to parse credentials JSON/
    )
    assert.equal(await readFile(credentialsPath, 'utf-8'), '{bad json')
  })

  it('rejects invalid auth credential shape', async () => {
    const configDir = await makeTempDir('auth-invalid-shape-')
    await writeFile(join(configDir, 'credentials.json'), '[]', 'utf-8')

    await assert.rejects(
      () => new Auth({ configDir }).init(),
      /Credentials JSON must be an object/
    )
  })

  it('writes conversations atomically and supports isolated store directories', async () => {
    const storeDir = await makeTempDir('conversation-durability-')
    const store = new ConversationStore({ storeDir })
    const conversation = store.create('Durable conversation')
    store.updateMessages(conversation.id, [{ role: 'user', content: 'hello' }])

    await store.save()

    const saved = JSON.parse(await readFile(join(storeDir, `${conversation.id}.json`), 'utf-8'))
    assert.equal(saved.title, 'Durable conversation')
    assert.equal(saved.messages[0].content, 'hello')
    await assertNoAtomicTemps(storeDir)

    const reloaded = new ConversationStore({ storeDir })
    await reloaded.load()
    assert.equal(reloaded.get(conversation.id).title, 'Durable conversation')
  })

  it('loads an empty conversation store when the directory is missing', async () => {
    const root = await makeTempDir('conversation-missing-root-')
    const storeDir = join(root, 'nested', 'conversations')
    const store = new ConversationStore({ storeDir })

    await store.load()

    assert.deepEqual(store.list(), [])
    assert.deepEqual(await readdir(storeDir), [])
  })

  it('fails explicitly on malformed conversation JSON', async () => {
    const storeDir = await makeTempDir('conversation-corrupt-')
    await writeFile(join(storeDir, 'bad.json'), '{bad json', 'utf-8')
    const store = new ConversationStore({ storeDir })

    await assert.rejects(
      () => store.load(),
      /Failed to parse conversation JSON at .*bad\.json/
    )
  })

  it('rejects invalid conversation file shape', async () => {
    const storeDir = await makeTempDir('conversation-invalid-shape-')
    await writeFile(join(storeDir, 'bad.json'), '[]', 'utf-8')
    const store = new ConversationStore({ storeDir })

    await assert.rejects(
      () => store.load(),
      /Conversation file .*bad\.json must contain an object/
    )
  })

  it('rejects conversation files without a valid id', async () => {
    const storeDir = await makeTempDir('conversation-invalid-id-')
    await writeFile(join(storeDir, 'bad.json'), JSON.stringify({ id: ' ', messages: [] }), 'utf-8')
    const store = new ConversationStore({ storeDir })

    await assert.rejects(
      () => store.load(),
      /Conversation file .*bad\.json must contain a non-empty string id/
    )
  })

  it('rejects conversation files without a messages array', async () => {
    const storeDir = await makeTempDir('conversation-invalid-messages-')
    await writeFile(join(storeDir, 'bad.json'), JSON.stringify({ id: 'conv_bad', messages: {} }), 'utf-8')
    const store = new ConversationStore({ storeDir })

    await assert.rejects(
      () => store.load(),
      /Conversation file .*bad\.json messages must be an array/
    )
  })

  it('writes command history atomically and creates the parent directory', async () => {
    const root = await makeTempDir('history-durability-')
    const historyDir = join(root, 'nested')
    const history = new CommandHistory({ filePath: join(historyDir, 'history.json'), maxSize: 1 })

    await history.add({ command: 'first' })
    await history.add({ command: 'second' })

    const entries = JSON.parse(await readFile(join(historyDir, 'history.json'), 'utf-8'))
    assert.deepEqual(entries.map(entry => entry.command), ['second'])
    await assertNoAtomicTemps(historyDir)
  })

  it('fails explicitly on malformed command history without overwriting it', async () => {
    const root = await makeTempDir('history-corrupt-')
    const historyPath = join(root, 'history.json')
    await writeFile(historyPath, '{bad json', 'utf-8')
    const history = new CommandHistory({ filePath: historyPath })

    await assert.rejects(
      () => history.add({ command: 'next' }),
      /Failed to parse command history file/
    )
    assert.equal(await readFile(historyPath, 'utf-8'), '{bad json')
  })

  it('rejects invalid command history shape', async () => {
    const root = await makeTempDir('history-invalid-shape-')
    const historyPath = join(root, 'history.json')
    await writeFile(historyPath, '{}', 'utf-8')
    const history = new CommandHistory({ filePath: historyPath })

    await assert.rejects(
      () => history.load(),
      /Command history file must contain an array/
    )
  })

  it('writes JSON storage atomically', async () => {
    const root = await makeTempDir('json-storage-durability-')
    const storageDir = join(root, 'state')
    const storage = new JSONStorage(join(storageDir, 'state.json'))

    storage.set('agent.ready', true)
    await storage.save()

    const saved = JSON.parse(await readFile(join(storageDir, 'state.json'), 'utf-8'))
    assert.equal(saved.agent.ready, true)
    await assertNoAtomicTemps(storageDir)
  })

  it('fails explicitly on malformed JSON storage and refuses later overwrite', async () => {
    const root = await makeTempDir('json-storage-corrupt-')
    const storagePath = join(root, 'state.json')
    await writeFile(storagePath, '{bad json', 'utf-8')
    const storage = new JSONStorage(storagePath)

    await assert.rejects(
      () => storage.load(),
      /Failed to parse JSON storage file/
    )
    storage.set('agent.ready', true)
    await assert.rejects(
      () => storage.save(),
      /Refusing to overwrite JSON storage after failed load/
    )
    assert.equal(await readFile(storagePath, 'utf-8'), '{bad json')
  })

  it('rejects invalid JSON storage shape', async () => {
    const root = await makeTempDir('json-storage-invalid-shape-')
    const storagePath = join(root, 'state.json')
    await writeFile(storagePath, '[]', 'utf-8')
    const storage = new JSONStorage(storagePath)

    await assert.rejects(
      () => storage.load(),
      /JSON storage file must contain an object/
    )
  })

  it('round-trips SQLite storage values', async () => {
    const root = await makeTempDir('sqlite-storage-durability-')
    const storage = new SQLiteStorage(join(root, 'state', 'state.db')).init()

    try {
      storage.set('agent.ready', { ok: true })

      assert.deepEqual(storage.get('agent.ready'), { ok: true })
      assert.equal(storage.get('missing'), undefined)
    } finally {
      storage.close()
    }
  })

  it('reports corrupt SQLite storage JSON with key and database path', async () => {
    const root = await makeTempDir('sqlite-storage-corrupt-')
    const dbPath = join(root, 'state.db')
    const storage = new SQLiteStorage(dbPath).init()

    try {
      storage.db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)').run('bad.key', '{bad json', Date.now())

      assert.throws(
        () => storage.get('bad.key'),
        /Failed to parse SQLite storage value for key "bad\.key" in .*state\.db/
      )
    } finally {
      storage.close()
    }
  })

  it('fails explicitly when SQLite storage directory cannot be created', async () => {
    const root = await makeTempDir('sqlite-storage-dir-error-')
    await writeFile(join(root, 'state'), 'not a directory', 'utf-8')

    assert.throws(
      () => new SQLiteStorage(join(root, 'state', 'state.db')).init(),
      /Failed to create SQLite storage directory/
    )
  })

  it('writes TUI config atomically', async () => {
    const root = await makeTempDir('tui-config-durability-')
    const configDir = join(root, 'config')
    const configPath = join(configDir, 'tui.json')
    const config = new TUIConfig({ configPath })

    config.set('theme', 'contrast')
    await config.save()

    const saved = JSON.parse(await readFile(configPath, 'utf-8'))
    assert.equal(saved.theme, 'contrast')
    await assertNoAtomicTemps(configDir)
  })

  it('fails explicitly on malformed TUI config and refuses later overwrite', async () => {
    const root = await makeTempDir('tui-config-corrupt-')
    const configPath = join(root, 'tui.json')
    await writeFile(configPath, '{bad json', 'utf-8')
    const config = new TUIConfig({ configPath })

    await assert.rejects(
      () => config.load(),
      /Failed to parse TUI config/
    )
    config.set('theme', 'contrast')
    await assert.rejects(
      () => config.save(),
      /Refusing to overwrite TUI config after failed load/
    )
    assert.equal(await readFile(configPath, 'utf-8'), '{bad json')
  })

  it('rejects invalid TUI config shape', async () => {
    const root = await makeTempDir('tui-config-invalid-shape-')
    const configPath = join(root, 'tui.json')
    await writeFile(configPath, '[]', 'utf-8')
    const config = new TUIConfig({ configPath })

    await assert.rejects(
      () => config.load(),
      /TUI config must be an object/
    )
  })

  it('creates default project rules atomically', async () => {
    const rulesDir = await makeTempDir('rules-durability-')
    const loader = new RulesLoader({ cwd: rulesDir, globalDir: join(rulesDir, 'global'), claudeDir: join(rulesDir, '.claude') })

    const filePath = await loader.createDefault(rulesDir)

    const content = await readFile(filePath, 'utf-8')
    assert.match(content, /^# Project Rules/)
    await assertNoAtomicTemps(rulesDir)
  })

  it('writes share files atomically', async () => {
    const shareDir = await makeTempDir('share-durability-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Test' })

    const { shareId } = await sharer.share(store, session.id)

    const sharePath = join(shareDir, `${shareId}.json`)
    const data = JSON.parse(await readFile(sharePath, 'utf-8'))
    assert.equal(data.sessionId, session.id)
    assert.ok(data.checksum)
    await assertNoAtomicTemps(shareDir)
    store.close()
  })

  it('loads generated share files with a stable checksum', async () => {
    const shareDir = await makeTempDir('share-load-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Load Test' })
    store.addMessage({ sessionId: session.id, role: 'user' })

    const { shareId } = await sharer.share(store, session.id)
    const loaded = await sharer.load(shareId)

    assert.equal(loaded.id, shareId)
    assert.equal(loaded.title, 'Share Load Test')
    assert.equal(loaded.messages.length, 1)
    store.close()
  })

  it('rejects tampered share files', async () => {
    const shareDir = await makeTempDir('share-tamper-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Tamper Test' })

    const { shareId } = await sharer.share(store, session.id)
    const sharePath = join(shareDir, `${shareId}.json`)
    const data = JSON.parse(await readFile(sharePath, 'utf-8'))
    data.title = 'tampered'
    await atomicWriteFile(sharePath, JSON.stringify(data, null, 2), 'utf-8')

    await assert.rejects(
      () => sharer.load(shareId),
      /Share data integrity check failed/
    )
    store.close()
  })

  it('rejects share files without a checksum', async () => {
    const shareDir = await makeTempDir('share-missing-checksum-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Checksum Test' })

    const { shareId } = await sharer.share(store, session.id)
    const sharePath = join(shareDir, `${shareId}.json`)
    const data = JSON.parse(await readFile(sharePath, 'utf-8'))
    delete data.checksum
    await atomicWriteFile(sharePath, JSON.stringify(data, null, 2), 'utf-8')

    await assert.rejects(
      () => sharer.load(shareId),
      /Share data checksum must be a string/
    )
    store.close()
  })

  it('rejects unsafe share ids and malformed share JSON', async () => {
    const shareDir = await makeTempDir('share-invalid-')
    const sharer = new SessionSharer({ shareDir })

    await assert.rejects(
      () => sharer.load('../outside'),
      /Invalid share id/
    )

    await atomicWriteFile(join(shareDir, 'share_bad.json'), '{bad json', 'utf-8')
    await assert.rejects(
      () => sharer.load('share_bad'),
      /Failed to parse share JSON/
    )
  })

  it('rejects invalid share message and part shapes before import', async () => {
    const shareDir = await makeTempDir('share-invalid-shape-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Shape Test' })
    const message = store.addMessage({ sessionId: session.id, role: 'user' })
    store.addPart({ messageId: message.id, sessionId: session.id, type: 'text', data: { text: 'hello' } })

    const { shareId } = await sharer.share(store, session.id)
    const sharePath = join(shareDir, `${shareId}.json`)
    const missingRole = JSON.parse(await readFile(sharePath, 'utf-8'))
    delete missingRole.messages[0].role
    missingRole.checksum = shareChecksumForTest(missingRole)
    await atomicWriteFile(sharePath, JSON.stringify(missingRole, null, 2), 'utf-8')

    await assert.rejects(
      () => sharer.load(shareId),
      /Share data message 0\.role must be a non-empty string/
    )

    const missingPartType = JSON.parse(await readFile(sharePath, 'utf-8'))
    missingPartType.messages[0].role = 'user'
    delete missingPartType.messages[0].parts[0].type
    missingPartType.checksum = shareChecksumForTest(missingPartType)
    await atomicWriteFile(sharePath, JSON.stringify(missingPartType, null, 2), 'utf-8')

    await assert.rejects(
      () => sharer.import(shareId, store),
      /Share data message 0\.parts\[0\]\.type must be a non-empty string/
    )
    store.close()
  })

  it('imports share files into session store messages and parts', async () => {
    const shareDir = await makeTempDir('share-import-')
    const sharer = new SessionSharer({ shareDir })
    const store = new SessionStore(join(shareDir, 'test.db')).init()
    const session = store.createSession({ title: 'Share Import Source' })
    const message = store.addMessage({ sessionId: session.id, role: 'user' })
    store.addPart({ messageId: message.id, sessionId: session.id, type: 'text', data: { text: 'hello share' } })

    const { shareId } = await sharer.share(store, session.id)
    const imported = await sharer.import(shareId, store)
    const messages = store.listMessagesWithParts(imported.id)

    assert.equal(imported.title, '[Imported] Share Import Source')
    assert.equal(messages.length, 1)
    assert.equal(messages[0].parts[0].data.text, 'hello share')
    store.close()
  })

  it('writes session exports atomically', async () => {
    const dataDir = await makeTempDir('session-export-')
    const manager = new SessionManager({ dataDir, cwd: '/durability-test' }).init()
    const session = manager.createSession({ title: 'Export Durability' })
    manager.addUserMessage(session.id, { text: 'hello' })

    const outPath = join(dataDir, 'export.json')
    await manager.exportToFile(session.id, outPath)

    const exported = JSON.parse(await readFile(outPath, 'utf-8'))
    assert.equal(exported.session.title, 'Export Durability')
    await assertNoAtomicTemps(dataDir)
    manager.close()
  })

  it('writes worktree files and metadata atomically', async () => {
    const wtDir = await makeTempDir('worktree-durability-')
    const wt = new Worktree({ baseDir: wtDir, symlinkNodeModules: false })
    const fileDir = join(wtDir, 'wt_test')
    await mkdir(fileDir, { recursive: true })

    // Write content through Worktree.writeFile
    const meta = { id: 'wt_test', path: fileDir, branch: 'test', createdAt: Date.now() }
    const metaDir = join(wtDir, 'wt_test')
    await mkdir(metaDir, { recursive: true })
    await atomicWriteFile(join(metaDir, 'worktree.json'), JSON.stringify(meta, null, 2))
    await atomicWriteFile(join(fileDir, 'hello.txt'), 'worktree content')

    const readBack = await readFile(join(fileDir, 'hello.txt'), 'utf-8')
    assert.equal(readBack, 'worktree content')
    await assertNoAtomicTemps(wtDir)
  })

  it('fails explicitly on malformed worktree metadata', async () => {
    const wtDir = await makeTempDir('worktree-corrupt-')
    const metaDir = join(wtDir, 'wt_bad')
    await mkdir(metaDir, { recursive: true })
    await atomicWriteFile(join(metaDir, 'worktree.json'), '{bad json')

    const wt = new Worktree({ baseDir: wtDir, symlinkNodeModules: false })

    await assert.rejects(
      () => wt.getMetadata('wt_bad'),
      /Failed to load worktree metadata/
    )
    await assert.rejects(
      () => wt.list(),
      /Failed to load worktree metadata/
    )
  })

  it('rejects invalid worktree metadata shape', async () => {
    const wtDir = await makeTempDir('worktree-invalid-shape-')
    const metaDir = join(wtDir, 'wt_bad')
    await mkdir(metaDir, { recursive: true })
    await atomicWriteFile(join(metaDir, 'worktree.json'), '[]')

    const wt = new Worktree({ baseDir: wtDir, symlinkNodeModules: false })

    await assert.rejects(
      () => wt.getMetadata('wt_bad'),
      /Worktree metadata must be an object/
    )
  })

  it('writes file snapshot backups and metadata atomically', async () => {
    const snapDir = await makeTempDir('snapshot-durability-')
    const sourceFile = join(snapDir, 'source.txt')
    await atomicWriteFile(sourceFile, 'original content')

    const snapshot = new FileSnapshot({ baseDir: join(snapDir, 'snaps') })
    const snap = await snapshot.snapshot(sourceFile, 'edit')

    const backup = await readFile(snap.backupPath, 'utf-8')
    assert.equal(backup, 'original content')
    await assertNoAtomicTemps(join(snapDir, 'snaps'))
  })

  it('fails explicitly instead of overwriting unreadable memory markdown', async () => {
    const root = await makeTempDir('memory-markdown-read-error-')
    const baseDir = join(root, 'memory')
    const projectPath = join(root, 'project')
    const manager = new MemoryManager(baseDir)
    const projectMemoryPath = join(baseDir, 'projects', projectHash(projectPath), 'MEMORY.md')
    await mkdir(projectMemoryPath, { recursive: true })

    try {
      await assert.rejects(
        () => manager.write({ category: 'fact', content: 'must not overwrite directory', scope: 'project', projectPath }),
        /Failed to read memory file/
      )
      const entries = await readdir(projectMemoryPath)
      assert.deepEqual(entries, [])
    } finally {
      manager.close()
    }
  })

  it('fails explicitly when loadContext cannot read existing memory markdown', async () => {
    const root = await makeTempDir('memory-load-read-error-')
    const baseDir = join(root, 'memory')
    const manager = new MemoryManager(baseDir)
    await mkdir(join(baseDir, 'global', 'MEMORY.md'), { recursive: true })

    try {
      await assert.rejects(
        () => manager.loadContext(null),
        /Failed to read memory file/
      )
    } finally {
      manager.close()
    }
  })

  it('fails explicitly on notes read and clear errors while preserving missing-file semantics', async () => {
    const root = await makeTempDir('notes-read-error-')
    const manager = new NotesManager(root)

    assert.equal(await manager.read('missing-session'), '')
    await manager.clear('missing-session')

    const filePath = notesPath(root, 'ses_bad')
    await mkdir(filePath, { recursive: true })

    await assert.rejects(
      () => manager.read('ses_bad'),
      /Failed to read notes file/
    )
    await assert.rejects(
      () => manager.write('ses_bad', 'must not overwrite directory'),
      /Failed to read notes file/
    )
    await assert.rejects(
      () => manager.clear('ses_bad'),
      /Failed to clear notes file/
    )
  })

  it('fails explicitly on checkpoint read errors while preserving missing-file semantics', async () => {
    const root = await makeTempDir('checkpoint-read-error-')
    const manager = new CheckpointManager(root)

    assert.equal(await manager.load('missing-session'), null)
    const filePath = checkpointPath(root, 'ses_bad')
    await mkdir(filePath, { recursive: true })

    await assert.rejects(
      () => manager.load('ses_bad'),
      /Failed to read checkpoint file/
    )
  })

  it('fails explicitly on task progress read errors while preserving missing-file semantics', async () => {
    const root = await makeTempDir('progress-read-error-')
    const manager = new TaskProgressManager(root)

    assert.equal(await manager.read('missing-session', 'missing-task'), null)
    assert.equal(await manager.updateStatus('missing-session', 'missing-task', 'done'), false)

    const filePath = progressPath(root, 'ses_bad', 'task_bad')
    await mkdir(filePath, { recursive: true })

    await assert.rejects(
      () => manager.read('ses_bad', 'task_bad'),
      /Failed to read task progress file/
    )
    await assert.rejects(
      () => manager.addStep('ses_bad', 'task_bad', 'must not overwrite directory'),
      /Failed to read task progress file/
    )
  })

  it('writes agent memory atomically and preserves missing-file semantics', async () => {
    const root = await makeTempDir('agent-memory-durability-')
    const memoryDir = join(root, '.chovy-code', 'agent-memory')

    assert.equal(loadAgentMemory('custom-agent', 'project', root), '')
    assert.deepEqual(listAgentMemories('project', root), [])

    saveAgentMemory('custom-agent', 'project', 'remember this', root)

    assert.equal(loadAgentMemory('custom-agent', 'project', root), 'remember this')
    assert.deepEqual(listAgentMemories('project', root), ['custom-agent'])
    await assertNoAtomicTemps(memoryDir)

    deleteAgentMemory('custom-agent', 'project', root)
    assert.equal(loadAgentMemory('custom-agent', 'project', root), '')
  })

  it('fails explicitly on agent memory I/O errors', async () => {
    const root = await makeTempDir('agent-memory-io-error-')
    const memoryFile = join(root, '.chovy-code', 'agent-memory', 'custom-agent.md')
    await mkdir(memoryFile, { recursive: true })

    assert.throws(
      () => loadAgentMemory('custom-agent', 'project', root),
      /Failed to read agent memory file/
    )
    assert.throws(
      () => deleteAgentMemory('custom-agent', 'project', root),
      /Failed to delete agent memory file/
    )
    assert.throws(
      () => saveAgentMemory('custom-agent', 'project', 'must not overwrite directory', root),
      /Failed to save agent memory file/
    )
  })

  it('fails explicitly when agent memory directory cannot be listed', async () => {
    const root = await makeTempDir('agent-memory-list-error-')
    await mkdir(join(root, '.chovy-code'), { recursive: true })
    await writeFile(join(root, '.chovy-code', 'agent-memory'), 'not a directory', 'utf-8')

    assert.throws(
      () => listAgentMemories('project', root),
      /Failed to list agent memory directory/
    )
  })

  it('fails explicitly on malformed file snapshot metadata', async () => {
    const snapDir = await makeTempDir('snapshot-corrupt-')
    const sourceFile = join(snapDir, 'source.txt')
    await atomicWriteFile(sourceFile, 'original content')

    const snapshot = new FileSnapshot({ baseDir: join(snapDir, 'snaps') })
    const snap = await snapshot.snapshot(sourceFile, 'edit')
    await atomicWriteFile(join(dirname(snap.backupPath), `${snap.id}.meta.json`), '{bad json')

    await assert.rejects(
      () => snapshot.history(sourceFile),
      /Failed to parse snapshot metadata/
    )
    await assert.rejects(
      () => snapshot.stats(),
      /Failed to parse snapshot metadata/
    )
  })

  it('fails explicitly when file snapshot backup content is missing', async () => {
    const snapDir = await makeTempDir('snapshot-missing-backup-')
    const sourceFile = join(snapDir, 'source.txt')
    await atomicWriteFile(sourceFile, 'original content')

    const snapshot = new FileSnapshot({ baseDir: join(snapDir, 'snaps') })
    const snap = await snapshot.snapshot(sourceFile, 'edit')
    await rm(snap.backupPath, { force: true })

    await assert.rejects(
      () => snapshot.getContent(snap.id),
      /ENOENT|no such file/i
    )
    await assert.rejects(
      () => snapshot.diff(snap.id),
      /ENOENT|no such file/i
    )
  })
})
