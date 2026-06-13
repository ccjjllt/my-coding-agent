# 鏍戠姸浠诲姟绯荤粺瀹炴柦璁″垝

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 瀹炵幇鏍戠姸浠诲姟绯荤粺锛屾敮鎸?T1, T1.1, T1.2... 鏍煎紡锛岃嚜鍔ㄤ笌妫€鏌ョ偣绯荤粺鑱斿姩銆?
**Architecture:** 鍒涘缓 TaskRegistry 鍜?TaskStore 绠＄悊浠诲姟锛屽疄鐜?TaskTool 鎻愪緵 shell 椋庢牸鎺ュ彛锛岄泦鎴愬埌 ContextRebuilder 瀹炵幇妫€鏌ョ偣鑱斿姩銆?
**Tech Stack:** better-sqlite3, Node.js built-in `node:test` + `node:assert`

---

### Task 1: TaskStore 鈥?SQLite 瀛樺偍

**Covers:** [S3]

**Files:**
- Create: `src/task/TaskStore.mjs`
- Create: `src/task/__tests__/TaskStore.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/task/__tests__/TaskStore.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskStore } from '../TaskStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-store-test-'))
    store = new TaskStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates a task', () => {
    const task = store.create({
      sessionId: 'ses_1',
      summary: 'Implement FTS5',
      parentId: null,
      owner: 'agent',
    })
    
    assert.equal(task.id, 'T1')
    assert.equal(task.status, 'open')
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('creates child task', () => {
    const child = store.create({
      sessionId: 'ses_1',
      summary: 'Create FTS5 table',
      parentId: 'T1',
      owner: 'agent',
    })
    
    assert.equal(child.id, 'T1.1')
    assert.equal(child.parentTaskId, 'T1')
  })

  it('lists tasks', () => {
    const tasks = store.list({ sessionId: 'ses_1' })
    assert.ok(tasks.length >= 2)
  })

  it('gets task by id', () => {
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.ok(task)
    assert.equal(task.summary, 'Implement FTS5')
  })

  it('updates task status', () => {
    store.start({ sessionId: 'ses_1', id: 'T1', owner: 'agent' })
    const task = store.get({ sessionId: 'ses_1', id: 'T1' })
    assert.equal(task.status, 'in_progress')
  })

  it('records events', () => {
    const events = store.events({ sessionId: 'ses_1', taskId: 'T1' })
    assert.ok(events.length >= 1)
    assert.equal(events[0].kind, 'created')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/task/TaskStore.mjs
import Database from 'better-sqlite3'

export class TaskStore {
  constructor(dbPath) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        parent_task_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        summary TEXT NOT NULL,
        owner TEXT,
        created_at INTEGER NOT NULL,
        last_event_at INTEGER NOT NULL,
        ended_at INTEGER,
        cleanup_after INTEGER,
        PRIMARY KEY (id, session_id)
      )
    `)

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT
      )
    `)
  }

  _nextChildId(parentId, sessionId) {
    const prefix = parentId ? `${parentId}.` : 'T'
    const siblings = this.db.prepare(`
      SELECT id FROM tasks 
      WHERE session_id = ? AND parent_task_id ${parentId ? '= ?' : 'IS NULL'}
    `).all(...(parentId ? [sessionId, parentId] : [sessionId]))

    const used = siblings
      .filter(s => parentId ? s.id.startsWith(prefix) : /^T\d+$/.test(s.id))
      .map(s => {
        const tail = s.id.slice(prefix.length)
        return /^\d+$/.test(tail) ? Number(tail) : 0
      })

    const next = used.length > 0 ? Math.max(...used) + 1 : 1
    return `${prefix}${next}`
  }

  create({ sessionId, summary, parentId = null, owner = null }) {
    const now = Date.now()
    const id = this._nextChildId(parentId, sessionId)

    this.db.prepare(`
      INSERT INTO tasks (id, session_id, parent_task_id, status, summary, owner, created_at, last_event_at)
      VALUES (?, ?, ?, 'open', ?, ?, ?, ?)
    `).run(id, sessionId, parentId, summary, owner, now, now)

    this._insertEvent(sessionId, id, 'created', undefined, now)

    return this.get({ sessionId, id })
  }

  list({ sessionId, status = null, includeTerminal = false, includeArchived = false }) {
    let sql = 'SELECT * FROM tasks WHERE session_id = ?'
    const params = [sessionId]

    if (status) {
      sql += ' AND status = ?'
      params.push(status)
    }

    if (!includeTerminal) {
      sql += " AND status IN ('open', 'in_progress', 'blocked')"
    }

    if (!includeArchived) {
      sql += ' AND (cleanup_after IS NULL OR cleanup_after > ?)'
      params.push(Date.now())
    }

    sql += ' ORDER BY created_at'
    return this.db.prepare(sql).all(...params)
  }

  get({ sessionId, id }) {
    return this.db.prepare(
      'SELECT * FROM tasks WHERE session_id = ? AND id = ?'
    ).get(sessionId, id) || null
  }

  start({ sessionId, id, owner = null, eventSummary = null }) {
    const now = Date.now()
    const existing = this.get({ sessionId, id })
    if (!existing) return null

    if (existing.status === 'done' || existing.status === 'abandoned') {
      return existing
    }

    this.db.prepare(`
      UPDATE tasks SET status = 'in_progress', owner = ?, last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(owner || existing.owner, now, sessionId, id)

    this._insertEvent(sessionId, id, 'started', eventSummary, now)
    return this.get({ sessionId, id })
  }

  block({ sessionId, id, eventSummary = null }) {
    const now = Date.now()
    this.db.prepare(`
      UPDATE tasks SET status = 'blocked', last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(now, sessionId, id)

    this._insertEvent(sessionId, id, 'blocked', eventSummary, now)
    return this.get({ sessionId, id })
  }

  unblock({ sessionId, id, eventSummary = null }) {
    const now = Date.now()
    this.db.prepare(`
      UPDATE tasks SET status = 'open', last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(now, sessionId, id)

    this._insertEvent(sessionId, id, 'unblocked', eventSummary, now)
    return this.get({ sessionId, id })
  }

  done({ sessionId, id, eventSummary = null }) {
    const now = Date.now()
    const cleanup = now + 7 * 24 * 60 * 60 * 1000 // 7 days

    this.db.prepare(`
      UPDATE tasks SET status = 'done', ended_at = ?, cleanup_after = ?, last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(now, cleanup, now, sessionId, id)

    this._insertEvent(sessionId, id, 'done', eventSummary, now)
    return this.get({ sessionId, id })
  }

  abandon({ sessionId, id, eventSummary = null }) {
    const now = Date.now()
    const cleanup = now + 7 * 24 * 60 * 60 * 1000

    this.db.prepare(`
      UPDATE tasks SET status = 'abandoned', ended_at = ?, cleanup_after = ?, last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(now, cleanup, now, sessionId, id)

    this._insertEvent(sessionId, id, 'abandoned', eventSummary, now)
    return this.get({ sessionId, id })
  }

  rename({ sessionId, id, summary }) {
    const now = Date.now()
    this.db.prepare(`
      UPDATE tasks SET summary = ?, last_event_at = ? WHERE session_id = ? AND id = ?
    `).run(summary, now, sessionId, id)

    this._insertEvent(sessionId, id, 'renamed', summary, now)
    return this.get({ sessionId, id })
  }

  events({ sessionId, taskId }) {
    return this.db.prepare(`
      SELECT * FROM task_events WHERE session_id = ? AND task_id = ? ORDER BY at
    `).all(sessionId, taskId)
  }

  _insertEvent(sessionId, taskId, kind, summary, now) {
    this.db.prepare(`
      INSERT INTO task_events (task_id, session_id, at, kind, summary) VALUES (?, ?, ?, ?, ?)
    `).run(taskId, sessionId, now, kind, summary || null)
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
git add src/task/TaskStore.mjs src/task/__tests__/TaskStore.test.mjs
git commit -m "feat(task): add TaskStore with SQLite storage"
```

---

### Task 2: TaskRegistry 鈥?浠诲姟娉ㄥ唽琛?
**Covers:** [S3]

**Files:**
- Create: `src/task/TaskRegistry.mjs`
- Create: `src/task/__tests__/TaskRegistry.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/task/__tests__/TaskRegistry.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskRegistry } from '../TaskRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskRegistry', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-registry-test-'))
    registry = new TaskRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates task with auto-generated ID', async () => {
    const task = await registry.create({
      sessionId: 'ses_1',
      summary: 'Implement feature',
    })
    
    assert.equal(task.id, 'T1')
    assert.equal(task.status, 'open')
  })

  it('creates child task with nested ID', async () => {
    const parent = await registry.create({
      sessionId: 'ses_1',
      summary: 'Parent task',
    })
    
    const child = await registry.create({
      sessionId: 'ses_1',
      summary: 'Child task',
      parentId: parent.id,
    })
    
    assert.equal(child.id, 'T1.1')
    assert.equal(child.parentTaskId, 'T1')
  })

  it('lists tasks with status filter', async () => {
    await registry.create({ sessionId: 'ses_2', summary: 'Task 1' })
    await registry.create({ sessionId: 'ses_2', summary: 'Task 2' })
    
    const all = await registry.list({ sessionId: 'ses_2' })
    assert.ok(all.length >= 2)
  })

  it('starts task', async () => {
    const task = await registry.create({
      sessionId: 'ses_3',
      summary: 'Startable task',
    })
    
    const started = await registry.start({
      sessionId: 'ses_3',
      id: task.id,
    })
    
    assert.equal(started.status, 'in_progress')
  })

  it('completes task', async () => {
    const task = await registry.create({
      sessionId: 'ses_4',
      summary: 'Completable task',
    })
    
    await registry.start({ sessionId: 'ses_4', id: task.id })
    const done = await registry.done({
      sessionId: 'ses_4',
      id: task.id,
      eventSummary: 'Finished',
    })
    
    assert.equal(done.status, 'done')
  })

  it('gets task events', async () => {
    const task = await registry.create({
      sessionId: 'ses_5',
      summary: 'Event task',
    })
    
    await registry.start({ sessionId: 'ses_5', id: task.id })
    const events = await registry.events({ sessionId: 'ses_5', taskId: task.id })
    
    assert.ok(events.length >= 2)
    assert.equal(events[0].kind, 'created')
    assert.equal(events[1].kind, 'started')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/task/TaskRegistry.mjs
import { TaskStore } from './TaskStore.mjs'
import { join } from 'path'

export class TaskRegistry {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.stores = new Map()
  }

  _getStore(sessionId) {
    if (!this.stores.has(sessionId)) {
      const dbPath = join(this.baseDir, `${sessionId}.db`)
      this.stores.set(sessionId, new TaskStore(dbPath))
    }
    return this.stores.get(sessionId)
  }

  async create({ sessionId, summary, parentId, owner }) {
    const store = this._getStore(sessionId)
    return store.create({ sessionId, summary, parentId, owner })
  }

  async list({ sessionId, status, includeTerminal, includeArchived }) {
    const store = this._getStore(sessionId)
    return store.list({ sessionId, status, includeTerminal, includeArchived })
  }

  async get({ sessionId, id }) {
    const store = this._getStore(sessionId)
    return store.get({ sessionId, id })
  }

  async start({ sessionId, id, owner, eventSummary }) {
    const store = this._getStore(sessionId)
    return store.start({ sessionId, id, owner, eventSummary })
  }

  async block({ sessionId, id, eventSummary }) {
    const store = this._getStore(sessionId)
    return store.block({ sessionId, id, eventSummary })
  }

  async unblock({ sessionId, id, eventSummary }) {
    const store = this._getStore(sessionId)
    return store.unblock({ sessionId, id, eventSummary })
  }

  async done({ sessionId, id, eventSummary }) {
    const store = this._getStore(sessionId)
    return store.done({ sessionId, id, eventSummary })
  }

  async abandon({ sessionId, id, eventSummary }) {
    const store = this._getStore(sessionId)
    return store.abandon({ sessionId, id, eventSummary })
  }

  async rename({ sessionId, id, summary }) {
    const store = this._getStore(sessionId)
    return store.rename({ sessionId, id, summary })
  }

  async events({ sessionId, taskId }) {
    const store = this._getStore(sessionId)
    return store.events({ sessionId, taskId })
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
git add src/task/TaskRegistry.mjs src/task/__tests__/TaskRegistry.test.mjs
git commit -m "feat(task): add TaskRegistry"
```

---

### Task 3: 缁熶竴瀵煎嚭

**Covers:** [S6]

**Files:**
- Create: `src/task/index.mjs`

- [ ] **Step 1: Create index file**

```javascript
// src/task/index.mjs
export { TaskStore } from './TaskStore.mjs'
export { TaskRegistry } from './TaskRegistry.mjs'
```

- [ ] **Step 2: Commit**

```bash
git add src/task/index.mjs
git commit -m "feat(task): add task module exports"
```

---

### Task 4: TaskTool 鈥?浠诲姟宸ュ叿

**Covers:** [S4]

**Files:**
- Create: `src/tools/TaskTool.mjs`

- [ ] **Step 1: Write TaskTool**

```javascript
// src/tools/TaskTool.mjs
import { buildTool } from '../types/index.mjs'
import { TaskRegistry } from '../task/TaskRegistry.mjs'
import { join } from 'path'

export const TaskTool = buildTool({
  name: 'Task',
  description: `Manage tasks with tree structure (T1, T1.1, T1.2...).
- Create, list, get, start, block, unblock, done, abandon, rename tasks
- Tasks persist across sessions via SQLite
- Automatically integrates with checkpoint system`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['create', 'list', 'get', 'start', 'block', 'unblock', 'done', 'abandon', 'rename'],
            description: 'Action to perform',
          },
          id: { type: 'string', description: 'Task ID (e.g., T1, T1.1)' },
          summary: { type: 'string', description: 'Task summary' },
          parent_id: { type: 'string', description: 'Parent task ID' },
          session_id: { type: 'string', description: 'Session ID' },
          status: { type: 'string', enum: ['open', 'in_progress', 'blocked', 'done', 'abandoned'] },
          event_summary: { type: 'string', description: 'Event note' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['list', 'get'].includes(input?.operation?.action),
  category: 'task',
  searchHint: 'task create list start done block',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory', 'tasks')
    const registry = new TaskRegistry(baseDir)
    const op = input.operation
    const sessionId = op.session_id || 'current'

    try {
      switch (op.action) {
        case 'create': {
          const task = await registry.create({
            sessionId,
            summary: op.summary,
            parentId: op.parent_id,
          })
          return {
            output: `Created ${task.id} (${task.status}): ${task.summary}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'list': {
          const tasks = await registry.list({
            sessionId,
            status: op.status,
            includeTerminal: op.include_terminal,
          })
          const lines = tasks.map(t => `${t.id} ${t.status} 鈥?${t.summary}`)
          return {
            output: lines.length ? lines.join('\n') : 'No tasks',
            metadata: { count: tasks.length, ids: tasks.map(t => t.id) },
          }
        }

        case 'get': {
          const task = await registry.get({ sessionId, id: op.id })
          if (!task) return { output: `Task ${op.id} not found`, isError: true }
          return {
            output: JSON.stringify(task, null, 2),
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'start': {
          const task = await registry.start({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `start 鈫?${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'block': {
          const task = await registry.block({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `block 鈫?${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'unblock': {
          const task = await registry.unblock({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `unblock 鈫?${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'done': {
          const task = await registry.done({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `done 鈫?${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'abandon': {
          const task = await registry.abandon({
            sessionId,
            id: op.id,
            eventSummary: op.event_summary,
          })
          return {
            output: `abandon 鈫?${task.status}`,
            metadata: { id: task.id, status: task.status },
          }
        }

        case 'rename': {
          const task = await registry.rename({
            sessionId,
            id: op.id,
            summary: op.summary,
          })
          return {
            output: `rename 鈫?"${task.summary}"`,
            metadata: { id: task.id, status: task.status },
          }
        }

        default:
          return { output: `Unknown action: ${op.action}`, isError: true }
      }
    } finally {
      registry.close()
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/TaskTool.mjs
git commit -m "feat(task): add TaskTool"
```

---

### Task 5: 娉ㄥ唽宸ュ叿

**Covers:** [S6]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

鍦?`src/tools/index.mjs` 涓坊鍔狅細

```javascript
// 瀵煎嚭
export { TaskTool } from './TaskTool.mjs'

// 瀵煎叆
import { TaskTool } from './TaskTool.mjs'
```

- [ ] **Step 2: Add to getAllTools**

鍦?`getAllTools()` 鍑芥暟涓坊鍔狅細

```javascript
// Task (1)
TaskTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(task): register TaskTool"
```

---

### Task 6: ContextRebuilder 闆嗘垚

**Covers:** [S5]

**Files:**
- Modify: `src/context/ContextRebuilder.mjs`

- [ ] **Step 1: Add task progress loading**

鍦?`ContextRebuilder.mjs` 涓坊鍔狅細

```javascript
// 鍦?rebuild 鏂规硶涓坊鍔犱换鍔¤繘搴﹀姞杞?async rebuild(sessionId, model, recentMessages = []) {
  const budget = getUsableTokens(model)
  const sections = []

  // 1. 鍔犺浇妫€鏌ョ偣 (棰勭畻: 30%)
  // ... 鐜版湁浠ｇ爜 ...

  // 2. 鍔犺浇浠诲姟杩涘害 (棰勭畻: 20%)
  const tasksPath = join(this.baseDir, 'sessions', sessionId, 'tasks')
  const tasks = await this.loadTaskProgress(sessionId, budget * 0.2)
  if (tasks) {
    sections.push({ name: 'tasks', content: tasks, priority: 4 })
  }

  // 3. 鍔犺浇绗旇 (棰勭畻: 10%)
  // ... 鐜版湁浠ｇ爜 ...

  return this.formatContext(sections)
}

async loadTaskProgress(sessionId, budget) {
  try {
    const { TaskRegistry } = await import('../task/TaskRegistry.mjs')
    const registry = new TaskRegistry(join(this.baseDir, 'tasks'))
    
    const tasks = await registry.list({ sessionId, includeTerminal: true })
    registry.close()

    if (tasks.length === 0) return null

    const statusIcons = {
      open: '馃數',
      in_progress: '馃攧',
      blocked: '馃煛',
      done: '鉁?,
      abandoned: '鉂?,
    }

    const lines = tasks.map(t => {
      const icon = statusIcons[t.status] || '鉂?
      const parent = t.parentTaskId ? ` (parent: ${t.parentTaskId})` : ''
      return `- ${t.id} ${icon} 鈥?${t.summary}${parent}`
    })

    const text = lines.join('\n')
    const { estimateTokens } = await import('./TokenEstimator.mjs')
    
    if (estimateTokens(text) > budget) {
      return text.slice(0, budget * 4) + '\n\n鈿狅笍 Truncated...'
    }
    
    return text
  } catch {
    return null
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/context/ContextRebuilder.mjs
git commit -m "feat(task): integrate task progress into ContextRebuilder"
```

---

### Task 7: 闆嗘垚娴嬭瘯

**Covers:** [S7]

**Files:**
- Create: `src/task/__tests__/integration.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/task/__tests__/integration.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskRegistry } from '../TaskRegistry.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Task System Integration', () => {
  let registry
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'task-integration-'))
    registry = new TaskRegistry(tempDir)
  })

  after(() => {
    registry.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full task lifecycle', async () => {
    // 1. Create parent task
    const parent = await registry.create({
      sessionId: 'ses_1',
      summary: 'Implement memory system',
    })
    assert.equal(parent.id, 'T1')

    // 2. Create child tasks
    const child1 = await registry.create({
      sessionId: 'ses_1',
      summary: 'FTS5 search',
      parentId: parent.id,
    })
    assert.equal(child1.id, 'T1.1')

    const child2 = await registry.create({
      sessionId: 'ses_1',
      summary: 'Checkpoint system',
      parentId: parent.id,
    })
    assert.equal(child2.id, 'T1.2')

    // 3. Start and complete child
    await registry.start({ sessionId: 'ses_1', id: child1.id })
    await registry.done({ sessionId: 'ses_1', id: child1.id, eventSummary: 'Done' })

    // 4. Block and unblock child
    await registry.start({ sessionId: 'ses_1', id: child2.id })
    await registry.block({ sessionId: 'ses_1', id: child2.id, eventSummary: 'Waiting' })
    await registry.unblock({ sessionId: 'ses_1', id: child2.id, eventSummary: 'Ready' })

    // 5. List tasks
    const tasks = await registry.list({ sessionId: 'ses_1' })
    assert.ok(tasks.length >= 3)

    // 6. Get events
    const events = await registry.events({ sessionId: 'ses_1', taskId: child1.id })
    assert.ok(events.length >= 3)
  })

  it('tree structure works', async () => {
    const root = await registry.create({
      sessionId: 'ses_2',
      summary: 'Root task',
    })

    const branch1 = await registry.create({
      sessionId: 'ses_2',
      summary: 'Branch 1',
      parentId: root.id,
    })

    const leaf1 = await registry.create({
      sessionId: 'ses_2',
      summary: 'Leaf 1',
      parentId: branch1.id,
    })

    assert.equal(root.id, 'T1')
    assert.equal(branch1.id, 'T1.1')
    assert.equal(leaf1.id, 'T1.1.1')
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/task/__tests__/integration.test.mjs
git commit -m "test(task): add integration test"
```
