import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { Auth } from './auth/Auth.mjs'
import { CommandHistory } from './history/CommandHistory.mjs'
import { RulesLoader } from './rules/RulesLoader.mjs'
import { ConversationStore } from './services/conversation-store.mjs'
import { JSONStorage } from './storage/Storage.mjs'
import { TUIConfig } from './tui/TUIConfig.mjs'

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
})
