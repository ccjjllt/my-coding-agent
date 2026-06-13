# 璁板繂绯荤粺澧炲己瀹炴柦璁″垝

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 澧炲己鐜版湁璁板繂绯荤粺锛屾坊鍔?FTS5 鍏ㄦ枃鎼滅储銆佷細璇濇鏌ョ偣銆佺瑪璁扮郴缁熷拰浠诲姟杩涘睍杩借釜銆?
**Architecture:** 鎵╁睍鐜版湁 MemoryStore 娣诲姞 FTS5 绱㈠紩锛屾柊寤?CheckpointManager銆丯otesManager銆乀askProgressManager 绠＄悊鍚勭被璁板繂鏂囦欢锛屾坊鍔犵浉搴斿伐鍏凤紝鏈€鍚庨泦鎴愬埌 QueryEngine銆?
**Tech Stack:** better-sqlite3 (FTS5), Node.js built-in `node:test` + `node:assert`

---

### Task 1: FTS5 绱㈠紩鍜?Reconcile

**Covers:** [S3]

**Files:**
- Modify: `src/memory/MemoryStore.mjs`
- Create: `src/memory/__tests__/fts.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/fts.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryStore FTS5', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'fts-test-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates memory and indexes in FTS', () => {
    const id = store.create({
      category: 'fact',
      content: 'Uses PostgreSQL database on port 5433',
      projectHash: 'abc123',
      sessionId: 'sess-1',
    })
    
    const results = store.ftsSearch('PostgreSQL')
    assert.ok(results.length >= 1)
    assert.ok(results.some(r => r.content.includes('PostgreSQL')))
  })

  it('FTS search supports category filter', () => {
    store.create({ category: 'preference', content: 'Prefers tabs', projectHash: null, sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses spaces', projectHash: null, sessionId: 's1' })
    
    const results = store.ftsSearch('tabs', { category: 'preference' })
    assert.ok(results.every(r => r.category === 'preference'))
  })

  it('FTS search supports scope filter', () => {
    store.create({ category: 'fact', content: 'Project memory', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Global memory', projectHash: null, sessionId: 's1' })
    
    const results = store.ftsSearch('memory', { projectHash: 'proj1' })
    assert.ok(results.every(r => r.projectHash === 'proj1'))
  })

  it('reconcileSync indexes existing memories', () => {
    // Create some memories
    store.create({ category: 'fact', content: 'Test reconcile', projectHash: 'test', sessionId: 's1' })
    
    // Reconcile
    const stats = store.reconcileSync()
    assert.ok(stats.indexed >= 1)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

鍦?`MemoryStore.mjs` 涓坊鍔?FTS5 鏀寔锛?
```javascript
// 鍦?_init() 鏂规硶涓坊鍔?FTS5 琛?_init() {
  // 鍘熸湁 memories 琛?  this.db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      project_hash TEXT,
      session_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_accessed DATETIME,
      access_count INTEGER DEFAULT 0
    )
  `)

  // FTS5 铏氭嫙琛?  this.db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      content,
      category,
      project_hash,
      content='memories',
      content_rowid='id'
    )
  `)

  // 瑙﹀彂鍣細鎻掑叆鏃跺悓姝?FTS
  this.db.exec(`
    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, content, category, project_hash)
      VALUES (new.id, new.content, new.category, new.project_hash);
    END
  `)

  // 瑙﹀彂鍣細鏇存柊鏃跺悓姝?FTS
  this.db.exec(`
    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content, category, project_hash)
      VALUES ('delete', old.id, old.content, old.category, old.project_hash);
      INSERT INTO memories_fts(rowid, content, category, project_hash)
      VALUES (new.id, new.content, new.category, new.project_hash);
    END
  `)

  // 瑙﹀彂鍣細鍒犻櫎鏃跺悓姝?FTS
  this.db.exec(`
    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content, category, project_hash)
      VALUES ('delete', old.id, old.content, old.category, old.project_hash);
    END
  `)
}

// 娣诲姞 FTS 鎼滅储鏂规硶
ftsSearch(query, { category = null, projectHash = null, limit = 10 } = {}) {
  let sql = `
    SELECT m.*, 
           snippet(memories_fts, 0, '<<', '>>', '...', 32) AS snippet,
           rank AS score
    FROM memories_fts
    JOIN memories m ON m.id = memories_fts.rowid
    WHERE memories_fts MATCH ?
  `
  const params = [query]

  if (category) {
    sql += ' AND category = ?'
    params.push(category)
  }
  if (projectHash !== undefined) {
    if (projectHash === null) {
      sql += ' AND project_hash IS NULL'
    } else {
      sql += ' AND project_hash = ?'
      params.push(projectHash)
    }
  }

  sql += ' ORDER BY rank LIMIT ?'
  params.push(limit)

  return this.db.prepare(sql).all(...params).map(r => this._mapRow(r))
}

// Reconcile 鏂规硶
reconcileSync() {
  // 鑾峰彇鎵€鏈?memories
  const allMemories = this.db.prepare('SELECT * FROM memories').all()
  
  // 鑾峰彇 FTS 涓凡绱㈠紩鐨?rowid
  const indexed = new Set(
    this.db.prepare('SELECT rowid FROM memories_fts').all().map(r => r.rowid)
  )

  let indexedCount = 0

  // 绱㈠紩鏈储寮曠殑 memories
  for (const mem of allMemories) {
    if (!indexed.has(mem.id)) {
      this.db.prepare(`
        INSERT INTO memories_fts(rowid, content, category, project_hash)
        VALUES (?, ?, ?, ?)
      `).run(mem.id, mem.content, mem.category, mem.project_hash)
      indexedCount++
    }
  }

  return { indexed: indexedCount, pruned: 0 }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/MemoryStore.mjs src/memory/__tests__/fts.test.mjs
git commit -m "feat(memory): add FTS5 full-text search index"
```

---

### Task 2: 鏂囦欢璺緞宸ュ叿

**Covers:** [S4, S5, S6]

**Files:**
- Create: `src/memory/memoryPaths.mjs`
- Create: `src/memory/__tests__/memoryPaths.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/memoryPaths.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { memoryDir, checkpointPath, notesPath, tasksDir, progressPath } from '../memoryPaths.mjs'

describe('memoryPaths', () => {
  const baseDir = '/test/.claude/memory'
  const sessionId = 'ses_abc123'

  it('memoryDir returns correct path', () => {
    const dir = memoryDir(baseDir)
    assert.equal(dir, baseDir)
  })

  it('checkpointPath returns correct path', () => {
    const path = checkpointPath(baseDir, sessionId)
    assert.ok(path.includes(sessionId))
    assert.ok(path.endsWith('checkpoint.md'))
  })

  it('notesPath returns correct path', () => {
    const path = notesPath(baseDir, sessionId)
    assert.ok(path.includes(sessionId))
    assert.ok(path.endsWith('notes.md'))
  })

  it('tasksDir returns correct path', () => {
    const dir = tasksDir(baseDir, sessionId)
    assert.ok(dir.includes(sessionId))
    assert.ok(dir.endsWith('tasks'))
  })

  it('progressPath returns correct path', () => {
    const path = progressPath(baseDir, sessionId, 'T1')
    assert.ok(path.includes(sessionId))
    assert.ok(path.includes('T1'))
    assert.ok(path.endsWith('progress.md'))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/memoryPaths.mjs
import { join } from 'path'

export function memoryDir(baseDir) {
  return baseDir
}

export function checkpointPath(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'checkpoint.md')
}

export function notesPath(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'notes.md')
}

export function tasksDir(baseDir, sessionId) {
  return join(baseDir, 'sessions', sessionId, 'tasks')
}

export function progressPath(baseDir, sessionId, taskId) {
  return join(baseDir, 'sessions', sessionId, 'tasks', taskId, 'progress.md')
}

export function globalMemoryPath(baseDir) {
  return join(baseDir, 'global', 'MEMORY.md')
}

export function projectMemoryPath(baseDir, projectHash) {
  return join(baseDir, 'projects', projectHash, 'MEMORY.md')
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/memoryPaths.mjs src/memory/__tests__/memoryPaths.test.mjs
git commit -m "feat(memory): add memory path utilities"
```

---

### Task 3: CheckpointManager

**Covers:** [S4]

**Files:**
- Create: `src/memory/CheckpointManager.mjs`
- Create: `src/memory/__tests__/CheckpointManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/CheckpointManager.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CheckpointManager } from '../CheckpointManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('CheckpointManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'checkpoint-test-'))
    manager = new CheckpointManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('saves checkpoint', async () => {
    const sessionId = 'ses_test1'
    const content = {
      activeIntent: 'Building memory system',
      nextAction: 'Add FTS5 search',
      taskTree: '- T1: FTS5 (done)\n- T2: Checkpoint (pending)',
      currentWork: 'Implementing checkpoint manager',
    }

    await manager.save(sessionId, content)
    
    const loaded = await manager.load(sessionId)
    assert.ok(loaded.includes('Building memory system'))
    assert.ok(loaded.includes('Add FTS5 search'))
  })

  it('loads checkpoint as markdown', async () => {
    const sessionId = 'ses_test2'
    await manager.save(sessionId, {
      activeIntent: 'Test intent',
      taskTree: '- T1: Test',
    })

    const markdown = await manager.loadMarkdown(sessionId)
    assert.ok(markdown.includes('# Session Checkpoint'))
    assert.ok(markdown.includes('Test intent'))
  })

  it('returns null for non-existent checkpoint', async () => {
    const loaded = await manager.load('ses_nonexistent')
    assert.equal(loaded, null)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/CheckpointManager.mjs
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { checkpointPath } from './memoryPaths.mjs'

export class CheckpointManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async save(sessionId, content) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    await mkdir(dirname(filePath), { recursive: true })

    const markdown = this._toMarkdown(content)
    await writeFile(filePath, markdown, 'utf-8')
  }

  async load(sessionId) {
    const filePath = checkpointPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch {
      return null
    }
  }

  async loadMarkdown(sessionId) {
    return await this.load(sessionId)
  }

  _toMarkdown(content) {
    const lines = ['# Session Checkpoint', '']

    if (content.activeIntent) {
      lines.push('## Active Intent', content.activeIntent, '')
    }
    if (content.nextAction) {
      lines.push('## Next Action', content.nextAction, '')
    }
    if (content.directives) {
      lines.push('## Directives', content.directives, '')
    }
    if (content.taskTree) {
      lines.push('## Task Tree', content.taskTree, '')
    }
    if (content.currentWork) {
      lines.push('## Current Work', content.currentWork, '')
    }
    if (content.files) {
      lines.push('## Files', content.files, '')
    }
    if (content.learnings) {
      lines.push('## Learnings', content.learnings, '')
    }
    if (content.errors) {
      lines.push('## Errors', content.errors, '')
    }
    if (content.liveResources) {
      lines.push('## Live Resources', content.liveResources, '')
    }
    if (content.designDecisions) {
      lines.push('## Design Decisions', content.designDecisions, '')
    }
    if (content.openNotes) {
      lines.push('## Open Notes', content.openNotes, '')
    }

    return lines.join('\n')
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/CheckpointManager.mjs src/memory/__tests__/CheckpointManager.test.mjs
git commit -m "feat(memory): add CheckpointManager"
```

---

### Task 4: NotesManager

**Covers:** [S5]

**Files:**
- Create: `src/memory/NotesManager.mjs`
- Create: `src/memory/__tests__/NotesManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/NotesManager.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { NotesManager } from '../NotesManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('NotesManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'notes-test-'))
    manager = new NotesManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('writes note', async () => {
    const sessionId = 'ses_test1'
    await manager.write(sessionId, 'First note')
    
    const content = await manager.read(sessionId)
    assert.ok(content.includes('First note'))
  })

  it('appends notes', async () => {
    const sessionId = 'ses_test2'
    await manager.write(sessionId, 'Note 1')
    await manager.write(sessionId, 'Note 2')
    
    const content = await manager.read(sessionId)
    assert.ok(content.includes('Note 1'))
    assert.ok(content.includes('Note 2'))
  })

  it('clears notes', async () => {
    const sessionId = 'ses_test3'
    await manager.write(sessionId, 'To be cleared')
    await manager.clear(sessionId)
    
    const content = await manager.read(sessionId)
    assert.equal(content, '')
  })

  it('returns empty string for non-existent notes', async () => {
    const content = await manager.read('ses_nonexistent')
    assert.equal(content, '')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/NotesManager.mjs
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { notesPath } from './memoryPaths.mjs'

export class NotesManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async write(sessionId, note) {
    const filePath = notesPath(this.baseDir, sessionId)
    await mkdir(dirname(filePath), { recursive: true })

    let existing = ''
    try {
      existing = await readFile(filePath, 'utf-8')
    } catch {}

    const timestamp = new Date().toISOString()
    const entry = existing ? `\n\n[${timestamp}] ${note}` : `[${timestamp}] ${note}`
    await writeFile(filePath, existing + entry, 'utf-8')
  }

  async read(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch {
      return ''
    }
  }

  async clear(sessionId) {
    const filePath = notesPath(this.baseDir, sessionId)
    await writeFile(filePath, '', 'utf-8')
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/NotesManager.mjs src/memory/__tests__/NotesManager.test.mjs
git commit -m "feat(memory): add NotesManager"
```

---

### Task 5: TaskProgressManager

**Covers:** [S6]

**Files:**
- Create: `src/memory/TaskProgressManager.mjs`
- Create: `src/memory/__tests__/TaskProgressManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/TaskProgressManager.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TaskProgressManager } from '../TaskProgressManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('TaskProgressManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'progress-test-'))
    manager = new TaskProgressManager(tempDir)
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates task progress', async () => {
    const sessionId = 'ses_test1'
    await manager.create(sessionId, 'T1', 'Implement FTS5')
    
    const progress = await manager.read(sessionId, 'T1')
    assert.ok(progress.includes('Implement FTS5'))
    assert.ok(progress.includes('Status: pending'))
  })

  it('updates task status', async () => {
    const sessionId = 'ses_test2'
    await manager.create(sessionId, 'T2', 'Test task')
    await manager.updateStatus(sessionId, 'T2', 'in_progress')
    
    const progress = await manager.read(sessionId, 'T2')
    assert.ok(progress.includes('Status: in_progress'))
  })

  it('adds progress step', async () => {
    const sessionId = 'ses_test3'
    await manager.create(sessionId, 'T3', 'Step task')
    await manager.addStep(sessionId, 'T3', 'Step 1 completed')
    
    const progress = await manager.read(sessionId, 'T3')
    assert.ok(progress.includes('Step 1 completed'))
  })

  it('returns null for non-existent task', async () => {
    const progress = await manager.read('ses_nonexistent', 'T999')
    assert.equal(progress, null)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/TaskProgressManager.mjs
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join, dirname } from 'path'
import { progressPath } from './memoryPaths.mjs'

export class TaskProgressManager {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async create(sessionId, taskId, title) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    await mkdir(dirname(filePath), { recursive: true })

    const content = `# Task ${taskId}: ${title}

## Status: pending

## Progress

## Notes

## Decisions
`
    await writeFile(filePath, content, 'utf-8')
  }

  async read(sessionId, taskId) {
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    try {
      return await readFile(filePath, 'utf-8')
    } catch {
      return null
    }
  }

  async updateStatus(sessionId, taskId, status) {
    const content = await this.read(sessionId, taskId)
    if (!content) return false

    const updated = content.replace(
      /## Status: .*/,
      `## Status: ${status}`
    )
    
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    await writeFile(filePath, updated, 'utf-8')
    return true
  }

  async addStep(sessionId, taskId, step) {
    const content = await this.read(sessionId, taskId)
    if (!content) return false

    const updated = content.replace(
      /## Progress\n/,
      `## Progress\n- [ ] ${step}\n`
    )
    
    const filePath = progressPath(this.baseDir, sessionId, taskId)
    await writeFile(filePath, updated, 'utf-8')
    return true
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/TaskProgressManager.mjs src/memory/__tests__/TaskProgressManager.test.mjs
git commit -m "feat(memory): add TaskProgressManager"
```

---

### Task 6: CheckpointSave 鍜?CheckpointLoad 宸ュ叿

**Covers:** [S4]

**Files:**
- Create: `src/tools/CheckpointSaveTool.mjs`
- Create: `src/tools/CheckpointLoadTool.mjs`

- [ ] **Step 1: Write CheckpointSaveTool**

```javascript
// src/tools/CheckpointSaveTool.mjs
import { buildTool } from '../types/index.mjs'
import { CheckpointManager } from '../memory/CheckpointManager.mjs'
import { join } from 'path'

export const CheckpointSaveTool = buildTool({
  name: 'CheckpointSave',
  description: `Save current session state as a checkpoint.
- Captures active intent, next action, task tree, current work, etc.
- Use this to preserve context before switching tasks or ending session.`,
  inputSchema: {
    type: 'object',
    properties: {
      activeIntent: { type: 'string', description: 'What you are currently doing' },
      nextAction: { type: 'string', description: 'What to do next' },
      taskTree: { type: 'string', description: 'Task decomposition and status' },
      currentWork: { type: 'string', description: 'Current work details' },
      files: { type: 'string', description: 'Related files' },
      learnings: { type: 'string', description: 'Lessons learned' },
      errors: { type: 'string', description: 'Errors encountered' },
    },
    required: ['activeIntent'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'checkpoint save state session',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new CheckpointManager(baseDir)
    
    // Generate session ID from timestamp
    const sessionId = `ses_${Date.now().toString(36)}`
    
    await manager.save(sessionId, input)

    return {
      output: `Checkpoint saved for session ${sessionId}`,
      metadata: { sessionId },
    }
  },
})
```

- [ ] **Step 2: Write CheckpointLoadTool**

```javascript
// src/tools/CheckpointLoadTool.mjs
import { buildTool } from '../types/index.mjs'
import { CheckpointManager } from '../memory/CheckpointManager.mjs'
import { join } from 'path'

export const CheckpointLoadTool = buildTool({
  name: 'CheckpointLoad',
  description: `Load a session checkpoint to restore context.
- Returns the checkpoint content as markdown.
- Use this to resume work from a previous session.`,
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: { type: 'string', description: 'Session ID to load checkpoint from' },
    },
    required: ['sessionId'],
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'checkpoint load restore session',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new CheckpointManager(baseDir)
    
    const content = await manager.load(input.sessionId)
    
    if (!content) {
      return {
        output: `No checkpoint found for session ${input.sessionId}`,
        isError: true,
      }
    }

    return {
      output: content,
      metadata: { sessionId: input.sessionId },
    }
  },
})
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/CheckpointSaveTool.mjs src/tools/CheckpointLoadTool.mjs
git commit -m "feat(memory): add CheckpointSave and CheckpointLoad tools"
```

---

### Task 7: NoteWrite 鍜?NoteRead 宸ュ叿

**Covers:** [S5]

**Files:**
- Create: `src/tools/NoteWriteTool.mjs`
- Create: `src/tools/NoteReadTool.mjs`

- [ ] **Step 1: Write NoteWriteTool**

```javascript
// src/tools/NoteWriteTool.mjs
import { buildTool } from '../types/index.mjs'
import { NotesManager } from '../memory/NotesManager.mjs'
import { join } from 'path'

export const NoteWriteTool = buildTool({
  name: 'NoteWrite',
  description: `Write a note to the session scratchpad.
- Notes are temporary and session-scoped.
- Use for quick thoughts, ideas, or things to remember.`,
  inputSchema: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'Note content to write' },
    },
    required: ['content'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'note write scratchpad temporary',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new NotesManager(baseDir)
    
    // Use a default session ID for now
    const sessionId = 'current'
    
    await manager.write(sessionId, input.content)

    return {
      output: `Note saved`,
      metadata: { sessionId },
    }
  },
})
```

- [ ] **Step 2: Write NoteReadTool**

```javascript
// src/tools/NoteReadTool.mjs
import { buildTool } from '../types/index.mjs'
import { NotesManager } from '../memory/NotesManager.mjs'
import { join } from 'path'

export const NoteReadTool = buildTool({
  name: 'NoteRead',
  description: `Read notes from the session scratchpad.
- Returns all notes for the current session.`,
  inputSchema: {
    type: 'object',
    properties: {},
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'note read scratchpad temporary',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new NotesManager(baseDir)
    
    const sessionId = 'current'
    const content = await manager.read(sessionId)

    return {
      output: content || 'No notes yet',
      metadata: { sessionId },
    }
  },
})
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/NoteWriteTool.mjs src/tools/NoteReadTool.mjs
git commit -m "feat(memory): add NoteWrite and NoteRead tools"
```

---

### Task 8: TaskProgress 宸ュ叿

**Covers:** [S6]

**Files:**
- Create: `src/tools/TaskProgressTool.mjs`

- [ ] **Step 1: Write TaskProgressTool**

```javascript
// src/tools/TaskProgressTool.mjs
import { buildTool } from '../types/index.mjs'
import { TaskProgressManager } from '../memory/TaskProgressManager.mjs'
import { join } from 'path'

export const TaskProgressTool = buildTool({
  name: 'TaskProgress',
  description: `Update task progress tracking.
- Create new tasks, update status, add progress steps.
- Each task has its own progress.md file.`,
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['create', 'update_status', 'add_step', 'read'],
        description: 'Action to perform',
      },
      taskId: { type: 'string', description: 'Task ID (e.g., T1, T2)' },
      title: { type: 'string', description: 'Task title (for create)' },
      status: { type: 'string', description: 'New status (for update_status)' },
      step: { type: 'string', description: 'Progress step (for add_step)' },
    },
    required: ['action', 'taskId'],
  },

  isReadOnly: (input) => input?.action === 'read',
  category: 'task',
  searchHint: 'task progress track status',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new TaskProgressManager(baseDir)
    
    const sessionId = 'current'

    switch (input.action) {
      case 'create':
        await manager.create(sessionId, input.taskId, input.title || 'Untitled')
        return { output: `Task ${input.taskId} created` }

      case 'update_status':
        await manager.updateStatus(sessionId, input.taskId, input.status)
        return { output: `Task ${input.taskId} status updated to ${input.status}` }

      case 'add_step':
        await manager.addStep(sessionId, input.taskId, input.step)
        return { output: `Step added to task ${input.taskId}` }

      case 'read':
        const progress = await manager.read(sessionId, input.taskId)
        return {
          output: progress || `No progress found for task ${input.taskId}`,
          metadata: { taskId: input.taskId },
        }

      default:
        return { output: `Unknown action: ${input.action}`, isError: true }
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/TaskProgressTool.mjs
git commit -m "feat(memory): add TaskProgress tool"
```

---

### Task 9: 娉ㄥ唽宸ュ叿

**Covers:** [S7]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

鍦?`src/tools/index.mjs` 涓坊鍔狅細

```javascript
// 瀵煎嚭
export { CheckpointSaveTool } from './CheckpointSaveTool.mjs'
export { CheckpointLoadTool } from './CheckpointLoadTool.mjs'
export { NoteWriteTool } from './NoteWriteTool.mjs'
export { NoteReadTool } from './NoteReadTool.mjs'
export { TaskProgressTool } from './TaskProgressTool.mjs'

// 瀵煎叆
import { CheckpointSaveTool } from './CheckpointSaveTool.mjs'
import { CheckpointLoadTool } from './CheckpointLoadTool.mjs'
import { NoteWriteTool } from './NoteWriteTool.mjs'
import { NoteReadTool } from './NoteReadTool.mjs'
import { TaskProgressTool } from './TaskProgressTool.mjs'
```

- [ ] **Step 2: Add to getAllTools**

鍦?`getAllTools()` 鍑芥暟涓坊鍔狅細

```javascript
// Memory & Session (5)
CheckpointSaveTool,
CheckpointLoadTool,
NoteWriteTool,
NoteReadTool,
TaskProgressTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(memory): register new memory tools"
```

---

### Task 10: QueryEngine 闆嗘垚

**Covers:** [S7]

**Files:**
- Modify: `src/query/QueryEngine.mjs`

- [ ] **Step 1: 鍔犺浇妫€鏌ョ偣鍜岀瑪璁板埌涓婁笅鏂?*

鍦?`QueryEngine.mjs` 鐨?`buildSystemPrompt()` 鏂规硶涓坊鍔狅細

```javascript
// 鍔犺浇妫€鏌ョ偣鍜岀瑪璁?if (this._sessionContext === undefined) {
  this._sessionContext = null
  try {
    const { CheckpointManager } = await import('../memory/CheckpointManager.mjs')
    const { NotesManager } = await import('../memory/NotesManager.mjs')
    const { join } = await import('path')
    
    const baseDir = join(this.cwd, '.claude', 'memory')
    const checkpointMgr = new CheckpointManager(baseDir)
    const notesMgr = new NotesManager(baseDir)
    
    // 鍔犺浇鏈€杩戠殑妫€鏌ョ偣
    const checkpoint = await checkpointMgr.load('current')
    const notes = await notesMgr.read('current')
    
    if (checkpoint || notes) {
      const parts = []
      if (checkpoint) parts.push(`## Session Checkpoint\n\n${checkpoint}`)
      if (notes) parts.push(`## Session Notes\n\n${notes}`)
      this._sessionContext = parts.join('\n\n')
    }
  } catch {}
}
```

鍦?`clear()` 鏂规硶涓坊鍔狅細

```javascript
this._sessionContext = undefined
```

- [ ] **Step 2: Commit**

```bash
git add src/query/QueryEngine.mjs
git commit -m "feat(memory): integrate checkpoint and notes into QueryEngine"
```

---

### Task 11: 闆嗘垚娴嬭瘯

**Covers:** [S8]

**Files:**
- Create: `src/memory/__tests__/integration-full.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/memory/__tests__/integration-full.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { CheckpointManager } from '../CheckpointManager.mjs'
import { NotesManager } from '../NotesManager.mjs'
import { TaskProgressManager } from '../TaskProgressManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Memory System Integration', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mem-integration-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full memory flow: FTS 鈫?checkpoint 鈫?notes 鈫?task progress', async () => {
    const baseDir = join(tempDir, '.claude', 'memory')
    
    // 1. Create memories with FTS
    const store = new MemoryStore(join(baseDir, 'memories.db'))
    store.create({ category: 'fact', content: 'Uses TypeScript', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'preference', content: 'Prefers functional style', projectHash: null, sessionId: 's1' })
    
    const ftsResults = store.ftsSearch('TypeScript')
    assert.ok(ftsResults.length >= 1)
    store.close()

    // 2. Save checkpoint
    const checkpointMgr = new CheckpointManager(baseDir)
    await checkpointMgr.save('ses_1', {
      activeIntent: 'Building memory system',
      taskTree: '- T1: FTS5 (done)\n- T2: Checkpoint (pending)',
    })
    
    const checkpoint = await checkpointMgr.load('ses_1')
    assert.ok(checkpoint.includes('Building memory system'))

    // 3. Write notes
    const notesMgr = new NotesManager(baseDir)
    await notesMgr.write('ses_1', 'Remember to test edge cases')
    await notesMgr.write('ses_1', 'FTS5 needs Chinese tokenizer')
    
    const notes = await notesMgr.read('ses_1')
    assert.ok(notes.includes('Remember to test edge cases'))
    assert.ok(notes.includes('FTS5 needs Chinese tokenizer'))

    // 4. Track task progress
    const progressMgr = new TaskProgressManager(baseDir)
    await progressMgr.create('ses_1', 'T1', 'Implement FTS5')
    await progressMgr.updateStatus('ses_1', 'T1', 'in_progress')
    await progressMgr.addStep('ses_1', 'T1', 'Created FTS5 table')
    
    const progress = await progressMgr.read('ses_1', 'T1')
    assert.ok(progress.includes('Status: in_progress'))
    assert.ok(progress.includes('Created FTS5 table'))
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/memory/__tests__/integration-full.test.mjs
git commit -m "test(memory): add full integration test"
```
