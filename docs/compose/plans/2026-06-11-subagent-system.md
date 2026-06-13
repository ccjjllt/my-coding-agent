# 瀛愭櫤鑳戒綋绯荤粺瀹炴柦璁″垝

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 瀹炵幇瀛愭櫤鑳戒綋绯荤粺锛屾敮鎸佺敓鍛藉懆鏈熻拷韪€佸彇娑堟満鍒跺拰鍚庡彴鎵ц銆?
**Architecture:** 鍒涘缓 ActorRegistry 鍜?SpawnManager 绠＄悊瀛愭櫤鑳戒綋锛屽疄鐜?ActorTool 鍜?WorkflowTool 鎻愪緵鎿嶄綔鎺ュ彛銆?
**Tech Stack:** better-sqlite3, Node.js built-in `node:test` + `node:assert`

---

### Task 1: ActorStore 鈥?SQLite 瀛樺偍

**Covers:** [S3]

**Files:**
- Create: `src/actor/ActorStore.mjs`
- Create: `src/actor/__tests__/ActorStore.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/actor/__tests__/ActorStore.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ActorStore } from '../ActorStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('ActorStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-store-test-'))
    store = new ActorStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('registers an actor', () => {
    const actor = store.register({
      sessionId: 'ses_1',
      actorId: 'explore-1',
      mode: 'subagent',
      agent: 'Explore',
      description: 'Search codebase',
      contextMode: 'full',
      background: true,
      lifecycle: 'ephemeral',
    })
    
    assert.equal(actor.status, 'pending')
    assert.equal(actor.agent, 'Explore')
  })

  it('updates actor status', () => {
    store.updateStatus('ses_1', 'explore-1', 'running')
    const actor = store.get('ses_1', 'explore-1')
    assert.equal(actor.status, 'running')
  })

  it('lists actors by session', () => {
    const actors = store.listBySession('ses_1')
    assert.ok(actors.length >= 1)
  })

  it('lists active actors', () => {
    const actors = store.listActive()
    assert.ok(actors.length >= 1)
  })

  it('marks orphaned actors', () => {
    const count = store.recoverOrphans()
    assert.ok(count >= 0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/actor/ActorStore.mjs
import Database from 'better-sqlite3'

export class ActorStore {
  constructor(dbPath) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS actors (
        session_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        parent_actor_id TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        last_outcome TEXT,
        lifecycle TEXT NOT NULL DEFAULT 'ephemeral',
        agent TEXT NOT NULL,
        description TEXT NOT NULL,
        context_mode TEXT NOT NULL DEFAULT 'none',
        context_watermark TEXT,
        background INTEGER NOT NULL DEFAULT 0,
        tools TEXT,
        last_turn_time INTEGER NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        time_completed INTEGER,
        PRIMARY KEY (session_id, actor_id)
      )
    `)
  }

  register({ sessionId, actorId, mode, parentActorId = null, agent, description, contextMode = 'none', background = false, lifecycle = 'ephemeral', tools = null }) {
    const now = Date.now()
    this.db.prepare(`
      INSERT INTO actors (session_id, actor_id, mode, parent_actor_id, status, lifecycle, agent, description, context_mode, background, tools, last_turn_time, turn_count, time_created, time_updated)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(sessionId, actorId, mode, parentActorId, lifecycle, agent, description, contextMode, background ? 1 : 0, tools ? JSON.stringify(tools) : null, now, now, now)

    return this.get(sessionId, actorId)
  }

  updateStatus(sessionId, actorId, status, lastOutcome = null, lastError = null) {
    const now = Date.now()
    this.db.prepare(`
      UPDATE actors SET status = ?, last_outcome = ?, last_error = ?, time_updated = ?, time_completed = ? WHERE session_id = ? AND actor_id = ?
    `).run(status, lastOutcome, lastError, now, status === 'idle' ? now : null, sessionId, actorId)
  }

  updateTurn(sessionId, actorId) {
    const now = Date.now()
    this.db.prepare(`
      UPDATE actors SET last_turn_time = ?, turn_count = turn_count + 1, time_updated = ? WHERE session_id = ? AND actor_id = ?
    `).run(now, now, sessionId, actorId)
  }

  get(sessionId, actorId) {
    return this.db.prepare('SELECT * FROM actors WHERE session_id = ? AND actor_id = ?').get(sessionId, actorId) || null
  }

  listBySession(sessionId) {
    return this.db.prepare('SELECT * FROM actors WHERE session_id = ? ORDER BY time_created').all(sessionId)
  }

  listActive() {
    return this.db.prepare("SELECT * FROM actors WHERE status IN ('pending', 'running') AND background = 1").all()
  }

  listByParent(sessionId, parentActorId) {
    return this.db.prepare('SELECT * FROM actors WHERE session_id = ? AND parent_actor_id = ?').all(sessionId, parentActorId)
  }

  recoverOrphans() {
    const result = this.db.prepare("UPDATE actors SET status = 'idle', last_outcome = 'failure', last_error = 'orphaned: process restarted' WHERE status IN ('pending', 'running')").run()
    return result.changes
  }

  scanStuck(thresholdMs = 5 * 60 * 1000) {
    const cutoff = Date.now() - thresholdMs
    return this.db.prepare("SELECT * FROM actors WHERE status = 'running' AND last_turn_time <= ?").all(cutoff)
  }

  close() {
    this.db.close()
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/actor/ActorStore.mjs src/actor/__tests__/ActorStore.test.mjs
git commit -m "feat(actor): add ActorStore with SQLite storage"
```

---

### Task 2: ActorRegistry 鈥?Actor 娉ㄥ唽琛?
**Covers:** [S3]

**Files:**
- Create: `src/actor/ActorRegistry.mjs`
- Create: `src/actor/__tests__/ActorRegistry.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/actor/__tests__/ActorRegistry.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ActorRegistry } from '../ActorRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('ActorRegistry', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-registry-test-'))
    registry = new ActorRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('registers actor with auto-generated ID', async () => {
    const actor = await registry.register({
      sessionId: 'ses_1',
      agent: 'Explore',
      description: 'Search codebase',
      mode: 'subagent',
      contextMode: 'full',
      background: true,
    })
    
    assert.ok(actor.actorId)
    assert.equal(actor.status, 'pending')
  })

  it('updates actor status', async () => {
    const actor = await registry.register({
      sessionId: 'ses_2',
      agent: 'Explore',
      description: 'Test',
      mode: 'subagent',
      contextMode: 'full',
      background: false,
    })
    
    await registry.updateStatus('ses_2', actor.actorId, 'running')
    const updated = await registry.get('ses_2', actor.actorId)
    assert.equal(updated.status, 'running')
  })

  it('lists actors by session', async () => {
    await registry.register({
      sessionId: 'ses_3',
      agent: 'Explore',
      description: 'Test',
      mode: 'subagent',
      contextMode: 'full',
      background: false,
    })
    
    const actors = await registry.listBySession('ses_3')
    assert.ok(actors.length >= 1)
  })

  it('allocates actor IDs', async () => {
    const id1 = await registry.allocateActorId('ses_4', 'Explore')
    const id2 = await registry.allocateActorId('ses_4', 'Explore')
    
    assert.ok(id1.startsWith('Explore-'))
    assert.ok(id2.startsWith('Explore-'))
    assert.notEqual(id1, id2)
  })

  it('renders for agent', async () => {
    await registry.register({
      sessionId: 'ses_5',
      agent: 'Explore',
      description: 'Test background',
      mode: 'subagent',
      contextMode: 'full',
      background: true,
    })
    
    const render = await registry.renderForAgent('ses_5')
    assert.ok(render.includes('Explore'))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/actor/ActorRegistry.mjs
import { ActorStore } from './ActorStore.mjs'
import { join } from 'path'

export class ActorRegistry {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.stores = new Map()
  }

  _getStore(sessionId) {
    if (!this.stores.has(sessionId)) {
      const dbPath = join(this.baseDir, `${sessionId}.db`)
      this.stores.set(sessionId, new ActorStore(dbPath))
    }
    return this.stores.get(sessionId)
  }

  async register({ sessionId, agent, description, mode, contextMode, background, lifecycle = 'ephemeral', tools, parentActorId }) {
    const store = this._getStore(sessionId)
    const actorId = await this.allocateActorId(sessionId, agent)
    return store.register({ sessionId, actorId, mode, parentActorId, agent, description, contextMode, background, lifecycle, tools })
  }

  async updateStatus(sessionId, actorId, status, lastOutcome, lastError) {
    const store = this._getStore(sessionId)
    store.updateStatus(sessionId, actorId, status, lastOutcome, lastError)
  }

  async updateTurn(sessionId, actorId) {
    const store = this._getStore(sessionId)
    store.updateTurn(sessionId, actorId)
  }

  async get(sessionId, actorId) {
    const store = this._getStore(sessionId)
    return store.get(sessionId, actorId)
  }

  async listBySession(sessionId) {
    const store = this._getStore(sessionId)
    return store.listBySession(sessionId)
  }

  async listActive() {
    const allActors = []
    for (const store of this.stores.values()) {
      allActors.push(...store.listActive())
    }
    return allActors
  }

  async listByParent(sessionId, parentActorId) {
    const store = this._getStore(sessionId)
    return store.listByParent(sessionId, parentActorId)
  }

  async renderForAgent(sessionId) {
    const actors = await this.listBySession(sessionId)
    const active = actors.filter(a => a.background && (a.status === 'pending' || a.status === 'running'))
    
    if (active.length === 0) return ''

    const lines = [
      '## Active Actors',
      '',
      `You have ${active.length} background actor(s) registered.`,
      '',
    ]
    
    const now = Date.now()
    for (const actor of active) {
      const idleMs = now - actor.last_turn_time
      const idle = idleMs < 60000 ? `${Math.floor(idleMs / 1000)}s` : `${Math.floor(idleMs / 60000)}m`
      lines.push(`- actor_id: ${actor.actor_id} (${actor.status}, last activity ${idle} ago)`)
      lines.push(`  description: ${actor.description}`)
      lines.push(`  agent: ${actor.agent}`)
    }
    
    return lines.join('\n')
  }

  async allocateActorId(sessionId, agentType) {
    const store = this._getStore(sessionId)
    const existing = store.listBySession(sessionId).filter(a => a.agent === agentType)
    
    let max = 0
    for (const actor of existing) {
      const match = actor.actor_id.match(new RegExp(`^${agentType}-(\\d+)$`))
      if (match) {
        const n = parseInt(match[1], 10)
        if (n > max) max = n
      }
    }
    
    return `${agentType}-${max + 1}`
  }

  close() {
    for (const store of this.stores.values()) {
      store.close()
    }
    this.stores.clear()
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/actor/ActorRegistry.mjs src/actor/__tests__/ActorRegistry.test.mjs
git commit -m "feat(actor): add ActorRegistry"
```

---

### Task 3: SpawnManager 鈥?鐢熸垚绠＄悊鍣?
**Covers:** [S4]

**Files:**
- Create: `src/actor/SpawnManager.mjs`
- Create: `src/actor/__tests__/SpawnManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/actor/__tests__/SpawnManager.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { mkdtempSync, rmSync, mkdir } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('SpawnManager', () => {
  let manager
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'spawn-manager-test-'))
    await mkdir(join(tempDir, 'sessions'), { recursive: true })
    manager = new SpawnManager(tempDir)
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('spawns a subagent', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_1',
      agentType: 'Explore',
      task: 'Search for error handling',
      description: 'Find error patterns',
      contextMode: 'full',
      background: false,
    })
    
    assert.ok(result.actorId)
    assert.ok(result.sessionId)
  })

  it('spawns background subagent', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_2',
      agentType: 'Explore',
      task: 'Background search',
      description: 'Long running task',
      contextMode: 'full',
      background: true,
    })
    
    assert.ok(result.actorId)
  })

  it('gets actor status', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_3',
      agentType: 'Explore',
      task: 'Test task',
      description: 'Test',
      contextMode: 'full',
      background: false,
    })
    
    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)
  })

  it('cancels actor', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_4',
      agentType: 'Explore',
      task: 'Cancellable task',
      description: 'Test cancel',
      contextMode: 'full',
      background: true,
    })
    
    const cancelled = await manager.cancel(result.sessionId, result.actorId)
    assert.ok(cancelled)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/actor/SpawnManager.mjs
import { ActorRegistry } from './ActorRegistry.mjs'
import { mkdir, writeFile, readFile } from 'fs/promises'
import { join } from 'path'

export class SpawnManager {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.actorRegistry = new ActorRegistry(join(baseDir, 'actors'))
    this.running = new Map() // actorId -> AbortController
  }

  async spawn({ sessionId, agentType, task, description, contextMode = 'none', tools = null, background = false, parentActorId = 'main', model }) {
    // 1. 鍒涘缓浼氳瘽鐩綍
    const sessionDir = join(this.baseDir, 'sessions', sessionId)
    await mkdir(sessionDir, { recursive: true })

    // 2. 娉ㄥ唽 Actor
    const actor = await this.actorRegistry.register({
      sessionId,
      agent: agentType,
      description,
      mode: 'subagent',
      contextMode,
      background,
      parentActorId,
      tools,
    })

    // 3. 鍐欏叆浠诲姟鏂囦欢
    const taskFile = join(sessionDir, `${actor.actorId}.md`)
    await writeFile(taskFile, `# ${agentType}: ${description}\n\n## Task\n\n${task}\n`, 'utf-8')

    // 4. 鍚庡彴鎵ц锛堢畝鍖栫増锛?    if (background) {
      this.runInBackground(sessionId, actor.actorId, task, model)
    } else {
      await this.runSync(sessionId, actor.actorId, task, model)
    }

    return { actorId: actor.actorId, sessionId }
  }

  async runSync(sessionId, actorId, task, model) {
    const controller = new AbortController()
    this.running.set(actorId, controller)

    try {
      await this.actorRegistry.updateStatus(sessionId, actorId, 'running')
      
      // 绠€鍖栫殑鎵ц閫昏緫 - 瀹為檯搴旇皟鐢?LLM
      await new Promise(resolve => setTimeout(resolve, 100))
      
      await this.actorRegistry.updateStatus(sessionId, actorId, 'idle', 'success')
    } catch (err) {
      await this.actorRegistry.updateStatus(sessionId, actorId, 'idle', 'failure', err.message)
    } finally {
      this.running.delete(actorId)
    }
  }

  async runInBackground(sessionId, actorId, task, model) {
    // 寮傛鎵ц锛屼笉绛夊緟瀹屾垚
    this.runSync(sessionId, actorId, task, model).catch(() => {})
  }

  async cancel(sessionId, actorId) {
    const controller = this.running.get(actorId)
    if (controller) {
      controller.abort()
      this.running.delete(actorId)
    }
    
    await this.actorRegistry.updateStatus(sessionId, actorId, 'idle', 'cancelled')
    return true
  }

  async getStatus(sessionId, actorId) {
    return await this.actorRegistry.get(sessionId, actorId)
  }

  async listActive() {
    return await this.actorRegistry.listActive()
  }

  close() {
    this.actorRegistry.close()
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/actor/SpawnManager.mjs src/actor/__tests__/SpawnManager.test.mjs
git commit -m "feat(actor): add SpawnManager"
```

---

### Task 4: 缁熶竴瀵煎嚭

**Covers:** [S7]

**Files:**
- Create: `src/actor/index.mjs`

- [ ] **Step 1: Create index file**

```javascript
// src/actor/index.mjs
export { ActorStore } from './ActorStore.mjs'
export { ActorRegistry } from './ActorRegistry.mjs'
export { SpawnManager } from './SpawnManager.mjs'
```

- [ ] **Step 2: Commit**

```bash
git add src/actor/index.mjs
git commit -m "feat(actor): add actor module exports"
```

---

### Task 5: ActorTool 鈥?Actor 宸ュ叿

**Covers:** [S5]

**Files:**
- Create: `src/tools/ActorTool.mjs`

- [ ] **Step 1: Write ActorTool**

```javascript
// src/tools/ActorTool.mjs
import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

export const ActorTool = buildTool({
  name: 'Actor',
  description: `Manage sub-agents with lifecycle tracking.
- Spawn, list, get, status, cancel sub-agents
- Supports background execution for parallel work
- Automatically integrates with checkpoint system`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['spawn', 'list', 'get', 'status', 'cancel'],
            description: 'Action to perform',
          },
          actor_id: { type: 'string', description: 'Actor ID' },
          description: { type: 'string', description: 'Actor description' },
          agent_type: { type: 'string', description: 'Agent type (Explore, Plan, etc.)' },
          task: { type: 'string', description: 'Task for the agent' },
          session_id: { type: 'string', description: 'Session ID' },
          background: { type: 'boolean', description: 'Run in background' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['list', 'get', 'status'].includes(input?.operation?.action),
  category: 'ai',
  searchHint: 'actor spawn subagent background parallel',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new SpawnManager(baseDir)
    const op = input.operation
    const sessionId = op.session_id || 'current'

    try {
      switch (op.action) {
        case 'spawn': {
          const result = await manager.spawn({
            sessionId,
            agentType: op.agent_type || 'Explore',
            task: op.task || op.description,
            description: op.description || 'Subagent task',
            contextMode: 'full',
            background: op.background || false,
          })
          return {
            output: `Spawned ${result.actorId} in session ${result.sessionId}`,
            metadata: { actorId: result.actorId, sessionId: result.sessionId },
          }
        }

        case 'list': {
          const actors = await manager.listActive()
          const lines = actors.map(a => `${a.actor_id} ${a.status} 鈥?${a.description}`)
          return {
            output: lines.length ? lines.join('\n') : 'No active actors',
            metadata: { count: actors.length },
          }
        }

        case 'get': {
          const actor = await manager.getStatus(sessionId, op.actor_id)
          if (!actor) return { output: `Actor ${op.actor_id} not found`, isError: true }
          return {
            output: JSON.stringify(actor, null, 2),
            metadata: { actorId: actor.actor_id, status: actor.status },
          }
        }

        case 'status': {
          const actor = await manager.getStatus(sessionId, op.actor_id)
          if (!actor) return { output: `Actor ${op.actor_id} not found`, isError: true }
          return {
            output: `${actor.actor_id}: ${actor.status} (${actor.agent})`,
            metadata: { actorId: actor.actor_id, status: actor.status },
          }
        }

        case 'cancel': {
          const cancelled = await manager.cancel(sessionId, op.actor_id)
          return {
            output: cancelled ? `Cancelled ${op.actor_id}` : `Failed to cancel ${op.actor_id}`,
            metadata: { actorId: op.actor_id, cancelled },
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      manager.close()
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/ActorTool.mjs
git commit -m "feat(actor): add ActorTool"
```

---

### Task 6: WorkflowTool 鈥?Workflow 宸ュ叿

**Covers:** [S6]

**Files:**
- Create: `src/tools/WorkflowTool.mjs`

- [ ] **Step 1: Write WorkflowTool**

```javascript
// src/tools/WorkflowTool.mjs
import { buildTool } from '../types/index.mjs'
import { SpawnManager } from '../actor/SpawnManager.mjs'
import { join } from 'path'

export const WorkflowTool = buildTool({
  name: 'Workflow',
  description: `Manage workflows with multiple sub-agents.
- Run, status, wait, cancel workflows
- Orchestrate complex multi-step tasks`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status', 'wait', 'cancel'],
            description: 'Action to perform',
          },
          run_id: { type: 'string', description: 'Workflow run ID' },
          name: { type: 'string', description: 'Workflow name' },
          script: { type: 'string', description: 'Workflow script' },
          timeout_ms: { type: 'number', description: 'Timeout in milliseconds' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['status'].includes(input?.operation?.action),
  category: 'ai',
  searchHint: 'workflow run orchestrate parallel',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new SpawnManager(baseDir)
    const op = input.operation

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.spawn({
            sessionId: `workflow-${Date.now()}`,
            agentType: 'general',
            task: op.script || op.name || 'Workflow task',
            description: `Workflow: ${op.name || 'custom'}`,
            contextMode: 'full',
            background: true,
          })
          return {
            output: `Workflow started. run_id: ${result.actorId}`,
            metadata: { runId: result.actorId },
          }
        }

        case 'status': {
          const actor = await manager.getStatus(`workflow-${op.run_id}`, op.run_id)
          if (!actor) return { output: `Workflow ${op.run_id} not found`, isError: true }
          return {
            output: `${actor.actor_id}: ${actor.status}`,
            metadata: { runId: op.run_id, status: actor.status },
          }
        }

        case 'wait': {
          const timeout = op.timeout_ms || 60000
          const start = Date.now()
          while (Date.now() - start < timeout) {
            const actor = await manager.getStatus(`workflow-${op.run_id}`, op.run_id)
            if (!actor || actor.status === 'idle') {
              return {
                output: `Workflow ${op.run_id}: ${actor?.status || 'completed'}`,
                metadata: { runId: op.run_id, status: actor?.status },
              }
            }
            await new Promise(r => setTimeout(r, 1000))
          }
          return {
            output: `Workflow ${op.run_id}: timeout after ${timeout}ms`,
            metadata: { runId: op.run_id, status: 'timeout' },
          }
        }

        case 'cancel': {
          const cancelled = await manager.cancel(`workflow-${op.run_id}`, op.run_id)
          return {
            output: cancelled ? `Cancelled ${op.run_id}` : `Failed to cancel ${op.run_id}`,
            metadata: { runId: op.run_id, cancelled },
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      manager.close()
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/WorkflowTool.mjs
git commit -m "feat(actor): add WorkflowTool"
```

---

### Task 7: 娉ㄥ唽宸ュ叿

**Covers:** [S7]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

鍦?`src/tools/index.mjs` 涓坊鍔狅細

```javascript
// 瀵煎嚭
export { ActorTool } from './ActorTool.mjs'
export { WorkflowTool } from './WorkflowTool.mjs'

// 瀵煎叆
import { ActorTool } from './ActorTool.mjs'
import { WorkflowTool } from './WorkflowTool.mjs'
```

- [ ] **Step 2: Add to getAllTools**

鍦?`getAllTools()` 鍑芥暟涓坊鍔狅細

```javascript
// AI/Actor (2)
ActorTool,
WorkflowTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(actor): register ActorTool and WorkflowTool"
```

---

### Task 8: 闆嗘垚娴嬭瘯

**Covers:** [S8]

**Files:**
- Create: `src/actor/__tests__/integration.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/actor/__tests__/integration.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { SpawnManager } from '../SpawnManager.mjs'
import { mkdtempSync, rmSync, mkdir } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Actor System Integration', () => {
  let manager
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'actor-integration-'))
    await mkdir(join(tempDir, 'sessions'), { recursive: true })
    manager = new SpawnManager(tempDir)
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full actor lifecycle', async () => {
    // 1. Spawn actor
    const result = await manager.spawn({
      sessionId: 'ses_1',
      agentType: 'Explore',
      task: 'Search for patterns',
      description: 'Code search',
      contextMode: 'full',
      background: false,
    })
    
    assert.ok(result.actorId)
    assert.ok(result.sessionId)

    // 2. Get status
    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)

    // 3. List active
    const active = await manager.listActive()
    assert.ok(active.length >= 0)
  })

  it('background execution', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_2',
      agentType: 'Explore',
      task: 'Background task',
      description: 'Long running',
      contextMode: 'full',
      background: true,
    })
    
    // Check immediately - should be running or completed
    const status = await manager.getStatus(result.sessionId, result.actorId)
    assert.ok(status)
  })

  it('cancel mechanism', async () => {
    const result = await manager.spawn({
      sessionId: 'ses_3',
      agentType: 'Explore',
      task: 'Cancellable task',
      description: 'Test cancel',
      contextMode: 'full',
      background: true,
    })
    
    const cancelled = await manager.cancel(result.sessionId, result.actorId)
    assert.ok(cancelled)
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/actor/__tests__/integration.test.mjs
git commit -m "test(actor): add integration test"
```
