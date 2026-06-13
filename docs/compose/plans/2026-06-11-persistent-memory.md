# Persistent Memory System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add session-to-session persistent memory with SQLite storage and Markdown files, giving the agent the ability to remember facts, preferences, and decisions across sessions.

**Architecture:** Hybrid storage 鈥?SQLite for structured searchable entries, Markdown for human-readable project notes. Two new tools (`MemoryWrite`, `MemorySearch`) + system prompt integration at session start.

**Tech Stack:** `better-sqlite3` (SQLite), Node.js built-in `node:test` + `node:assert` for testing.

---

### Task 1: Install Dependencies & Setup Test Runner

**Covers:** [S7]

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Add better-sqlite3 dependency**

```bash
npm install better-sqlite3
```

- [ ] **Step 2: Add test script to package.json**

Add to `scripts` in `package.json`:
```json
"test": "node --test src/**/*.test.mjs"
```

- [ ] **Step 3: Verify test runner works**

Create `src/memory/__tests__/smoke.test.mjs`:
```javascript
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

describe('smoke', () => {
  it('test runner works', () => {
    assert.ok(true)
  })
})
```

Run: `npm test`
Expected: 1 passing

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json src/memory/__tests__/smoke.test.mjs
git commit -m "chore: add better-sqlite3 and test runner setup"
```

---

### Task 2: Project Hash Utility

**Covers:** [S5]

**Files:**
- Create: `src/memory/projectHash.mjs`
- Create: `src/memory/__tests__/projectHash.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/memory/__tests__/projectHash.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { projectHash, memoryDir } from '../projectHash.mjs'

describe('projectHash', () => {
  it('returns consistent hash for same path', () => {
    const h1 = projectHash('/home/user/project')
    const h2 = projectHash('/home/user/project')
    assert.equal(h1, h2)
  })

  it('returns different hash for different paths', () => {
    const h1 = projectHash('/home/user/project-a')
    const h2 = projectHash('/home/user/project-b')
    assert.notEqual(h1, h2)
  })

  it('returns 12 character hash', () => {
    const h = projectHash('/home/user/project')
    assert.equal(h.length, 12)
  })
})

describe('memoryDir', () => {
  it('returns path with hash', () => {
    const dir = memoryDir('/home/user/project')
    assert.ok(dir.includes(projectHash('/home/user/project')))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL with "Cannot find module" or similar

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/projectHash.mjs
import { createHash } from 'crypto'
import { join } from 'path'

const MEMORY_BASE = '.chovy/memory'

export function projectHash(projectPath) {
  return createHash('sha256')
    .update(projectPath)
    .digest('hex')
    .slice(0, 12)
}

export function memoryDir(projectPath) {
  return join(MEMORY_BASE, 'projects', projectHash(projectPath))
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/projectHash.mjs src/memory/__tests__/projectHash.test.mjs
git commit -m "feat(memory): add project hash utility"
```

---

### Task 3: MemoryStore 鈥?SQLite CRUD

**Covers:** [S3]

**Files:**
- Create: `src/memory/MemoryStore.mjs`
- Create: `src/memory/__tests__/MemoryStore.test.mjs`

- [ ] **Step 1: Write the failing tests**

```javascript
// src/memory/__tests__/MemoryStore.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStore } from '../MemoryStore.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryStore', () => {
  let store
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'memory-test-'))
    store = new MemoryStore(join(tempDir, 'test.db'))
  })

  after(() => {
    store.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates and retrieves a memory', () => {
    const id = store.create({
      category: 'fact',
      content: 'The API uses REST',
      projectHash: 'abc123',
      sessionId: 'sess-1',
    })

    const mem = store.get(id)
    assert.equal(mem.content, 'The API uses REST')
    assert.equal(mem.category, 'fact')
    assert.equal(mem.projectHash, 'abc123')
  })

  it('searches memories by content', () => {
    store.create({ category: 'fact', content: 'Uses PostgreSQL database', projectHash: 'abc123', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses Redis for caching', projectHash: 'abc123', sessionId: 's1' })

    const results = store.search('PostgreSQL')
    assert.ok(results.length >= 1)
    assert.ok(results.some(m => m.content.includes('PostgreSQL')))
  })

  it('filters by category', () => {
    store.create({ category: 'preference', content: 'Prefers tabs', projectHash: null, sessionId: 's1' })
    store.create({ category: 'fact', content: 'Uses spaces', projectHash: null, sessionId: 's1' })

    const prefs = store.search('tabs', { category: 'preference' })
    assert.ok(prefs.every(m => m.category === 'preference'))
  })

  it('gets all memories for a project', () => {
    store.create({ category: 'fact', content: 'Project fact 1', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Project fact 2', projectHash: 'proj1', sessionId: 's1' })
    store.create({ category: 'fact', content: 'Other project fact', projectHash: 'proj2', sessionId: 's1' })

    const mems = store.getByProject('proj1')
    assert.ok(mems.every(m => m.projectHash === 'proj1'))
  })

  it('gets global memories (projectHash is null)', () => {
    store.create({ category: 'preference', content: 'Global pref', projectHash: null, sessionId: 's1' })

    const globals = store.getGlobal()
    assert.ok(globals.some(m => m.content === 'Global pref'))
  })

  it('updates access tracking', () => {
    const id = store.create({ category: 'fact', content: 'Track me', projectHash: null, sessionId: 's1' })
    store.recordAccess(id)
    store.recordAccess(id)

    const mem = store.get(id)
    assert.equal(mem.accessCount, 2)
    assert.ok(mem.lastAccessed)
  })

  it('deletes a memory', () => {
    const id = store.create({ category: 'fact', content: 'Delete me', projectHash: null, sessionId: 's1' })
    store.delete(id)
    assert.equal(store.get(id), null)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/MemoryStore.mjs
import Database from 'better-sqlite3'

export class MemoryStore {
  constructor(dbPath) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this._init()
  }

  _init() {
    this.db.exec(`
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
  }

  create({ category, content, projectHash = null, sessionId = null }) {
    const stmt = this.db.prepare(`
      INSERT INTO memories (category, content, project_hash, session_id)
      VALUES (?, ?, ?, ?)
    `)
    const result = stmt.run(category, content, projectHash, sessionId)
    return result.lastInsertRowid
  }

  get(id) {
    const stmt = this.db.prepare('SELECT * FROM memories WHERE id = ?')
    return stmt.get(id) || null
  }

  search(query, { category = null, limit = 10 } = {}) {
    let sql = 'SELECT * FROM memories WHERE content LIKE ?'
    const params = [`%${query}%`]

    if (category) {
      sql += ' AND category = ?'
      params.push(category)
    }

    sql += ' ORDER BY access_count DESC, updated_at DESC LIMIT ?'
    params.push(limit)

    return this.db.prepare(sql).all(...params)
  }

  getByProject(projectHash) {
    return this.db.prepare(
      'SELECT * FROM memories WHERE project_hash = ? ORDER BY updated_at DESC'
    ).all(projectHash)
  }

  getGlobal() {
    return this.db.prepare(
      'SELECT * FROM memories WHERE project_hash IS NULL ORDER BY updated_at DESC'
    ).all()
  }

  recordAccess(id) {
    this.db.prepare(`
      UPDATE memories
      SET access_count = access_count + 1, last_accessed = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(id)
  }

  delete(id) {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
  }

  close() {
    this.db.close()
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/MemoryStore.mjs src/memory/__tests__/MemoryStore.test.mjs
git commit -m "feat(memory): add MemoryStore with SQLite CRUD operations"
```

---

### Task 4: MemoryManager 鈥?Orchestration

**Covers:** [S5]

**Files:**
- Create: `src/memory/MemoryManager.mjs`
- Create: `src/memory/__tests__/MemoryManager.test.mjs`

- [ ] **Step 1: Write the failing tests**

```javascript
// src/memory/__tests__/MemoryManager.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryManager } from '../MemoryManager.mjs'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('MemoryManager', () => {
  let manager
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'memmgr-test-'))
    manager = new MemoryManager(tempDir)
  })

  after(() => {
    manager.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('writes a memory to SQLite', async () => {
    const id = await manager.write({
      category: 'fact',
      content: 'Test fact',
      scope: 'project',
      projectPath: '/test/project',
    })
    assert.ok(id > 0)
  })

  it('writes global memory', async () => {
    const id = await manager.write({
      category: 'preference',
      content: 'Prefers dark mode',
      scope: 'global',
    })
    assert.ok(id > 0)
  })

  it('searches memories', async () => {
    await manager.write({ category: 'fact', content: 'Uses TypeScript', scope: 'project', projectPath: '/proj' })
    const results = await manager.search('TypeScript')
    assert.ok(results.length >= 1)
  })

  it('loads memories for a project', async () => {
    await manager.write({ category: 'fact', content: 'Proj fact', scope: 'project', projectPath: '/my/proj' })
    const context = await manager.loadContext('/my/proj')
    assert.ok(typeof context === 'string')
    assert.ok(context.includes('Proj fact'))
  })

  it('creates markdown file on write', async () => {
    await manager.write({
      category: 'decision',
      content: 'Chose SQLite',
      scope: 'project',
      projectPath: '/md/test',
    })
    const { memoryDir } = await import('../projectHash.mjs')
    const mdPath = join(memoryDir('/md/test'), 'MEMORY.md')
    const { existsSync } = await import('fs')
    assert.ok(existsSync(mdPath))
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/memory/MemoryManager.mjs
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { MemoryStore } from './MemoryStore.mjs'
import { projectHash, memoryDir } from './projectHash.mjs'

const TOKEN_BUDGET = 2000

export class MemoryManager {
  constructor(baseDir) {
    this.baseDir = baseDir
    this.store = new MemoryStore(join(baseDir, 'memories.db'))
  }

  async write({ category, content, scope = 'project', projectPath = null }) {
    const projectHashValue = scope === 'project' && projectPath
      ? projectHash(projectPath)
      : null

    const id = this.store.create({
      category,
      content,
      projectHash: projectHashValue,
      sessionId: `manual-${Date.now()}`,
    })

    // Also write to markdown
    if (scope === 'global') {
      await this._appendToMarkdown(
        join(this.baseDir, 'global', 'MEMORY.md'),
        `[${category}] ${content}`
      )
    } else if (projectPath) {
      const dir = join(this.baseDir, 'projects', projectHash(projectPath))
      await this._appendToMarkdown(join(dir, 'MEMORY.md'), `[${category}] ${content}`)
    }

    return id
  }

  async search(query, { category = null, limit = 10 } = {}) {
    return this.store.search(query, { category, limit })
  }

  async loadContext(projectPath) {
    const parts = []

    // Global memories
    const globals = this.store.getGlobal()
    if (globals.length > 0) {
      parts.push('### User Preferences')
      for (const m of globals) {
        parts.push(`- [${m.category}] ${m.content}`)
        this.store.recordAccess(m.id)
      }
    }

    // Project memories
    if (projectPath) {
      const hash = projectHash(projectPath)
      const projectMems = this.store.getByProject(hash)
      if (projectMems.length > 0) {
        parts.push('### Project Context')
        for (const m of projectMems) {
          parts.push(`- [${m.category}] ${m.content}`)
          this.store.recordAccess(m.id)
        }
      }

      // Read markdown file
      try {
        const mdPath = join(this.baseDir, 'projects', hash, 'MEMORY.md')
        const md = await readFile(mdPath, 'utf-8')
        if (md.trim()) {
          parts.push('### Detailed Notes')
          parts.push(md)
        }
      } catch {}
    }

    const full = parts.join('\n')

    // Truncate to token budget (~4 chars per token)
    const maxChars = TOKEN_BUDGET * 4
    if (full.length > maxChars) {
      return full.slice(0, maxChars) + '\n\n[... truncated]'
    }
    return full
  }

  async _appendToMarkdown(filePath, line) {
    const dir = join(filePath, '..')
    await mkdir(dir, { recursive: true })

    let existing = ''
    try { existing = await readFile(filePath, 'utf-8') } catch {}

    const timestamp = new Date().toISOString().split('T')[0]
    const entry = `${existing ? '\n' : ''}- ${line} (${timestamp})`
    await writeFile(filePath, existing + entry, 'utf-8')
  }

  close() {
    this.store.close()
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/memory/MemoryManager.mjs src/memory/__tests__/MemoryManager.test.mjs
git commit -m "feat(memory): add MemoryManager orchestration layer"
```

---

### Task 5: MemoryWrite Tool

**Covers:** [S4]

**Files:**
- Create: `src/tools/MemoryWriteTool.mjs`

- [ ] **Step 1: Write the tool**

```javascript
// src/tools/MemoryWriteTool.mjs
import { buildTool } from '../types/index.mjs'

export const MemoryWriteTool = buildTool({
  name: 'MemoryWrite',
  description: `Write a memory entry for future sessions.
- Stores in SQLite for search and in Markdown for human readability.
- Use scope="global" for cross-project preferences (e.g., coding style).
- Use scope="project" for project-specific facts, decisions, context.`,
  inputSchema: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: ['fact', 'preference', 'decision', 'project_context', 'user'],
        description: 'Memory category',
      },
      content: {
        type: 'string',
        description: 'The memory content to store',
      },
      scope: {
        type: 'string',
        enum: ['global', 'project'],
        description: 'global = across all projects, project = current project only (default: project)',
        default: 'project',
      },
    },
    required: ['category', 'content'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'memory remember store save note',

  call: async (input, context) => {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')
    const { join } = await import('path')

    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = new MemoryManager(baseDir)

    try {
      const id = await manager.write({
        category: input.category,
        content: input.content,
        scope: input.scope || 'project',
        projectPath: context.cwd,
      })

      return {
        output: `Memory saved (ID: ${id})\nCategory: ${input.category}\nScope: ${input.scope || 'project'}`,
        metadata: { memoryId: id },
      }
    } finally {
      manager.close()
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/MemoryWriteTool.mjs
git commit -m "feat(memory): add MemoryWrite tool"
```

---

### Task 6: MemorySearch Tool

**Covers:** [S4]

**Files:**
- Create: `src/tools/MemorySearchTool.mjs`

- [ ] **Step 1: Write the tool**

```javascript
// src/tools/MemorySearchTool.mjs
import { buildTool } from '../types/index.mjs'

export const MemorySearchTool = buildTool({
  name: 'MemorySearch',
  description: `Search memories from past sessions.
- Find facts, preferences, decisions, and project context stored previously.
- Filter by category for more precise results.
- Returns most relevant and recently accessed entries first.`,
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Search keywords to find relevant memories',
      },
      category: {
        type: 'string',
        enum: ['fact', 'preference', 'decision', 'project_context', 'user'],
        description: 'Filter by memory category (optional)',
      },
      limit: {
        type: 'number',
        description: 'Maximum results (default: 10)',
        default: 10,
      },
    },
    required: ['query'],
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'memory search find recall retrieve',

  call: async (input, context) => {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')
    const { join } = await import('path')

    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = new MemoryManager(baseDir)

    try {
      const results = await manager.search(input.query, {
        category: input.category,
        limit: input.limit || 10,
      })

      if (results.length === 0) {
        return { output: `No memories found for "${input.query}"` }
      }

      const formatted = results.map((m, i) =>
        `${i + 1}. [${m.category}] ${m.content}\n   (accessed ${m.access_count}x, last: ${m.last_accessed || 'never'})`
      ).join('\n\n')

      return {
        output: `Found ${results.length} memories:\n\n${formatted}`,
        metadata: { count: results.length, results },
      }
    } finally {
      manager.close()
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/MemorySearchTool.mjs
git commit -m "feat(memory): add MemorySearch tool"
```

---

### Task 7: Register Tools in Index

**Covers:** [S4]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

Add after the existing tool exports (around line 18):
```javascript
export { MemoryWriteTool } from './MemoryWriteTool.mjs'
export { MemorySearchTool } from './MemorySearchTool.mjs'
```

Add after the existing tool imports (around line 32):
```javascript
import { MemoryWriteTool } from './MemoryWriteTool.mjs'
import { MemorySearchTool } from './MemorySearchTool.mjs'
```

- [ ] **Step 2: Add to getAllTools array**

In the `getAllTools()` function, add to the tools array:
```javascript
// Memory (2)
MemoryWriteTool,
MemorySearchTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(memory): register MemoryWrite and MemorySearch tools"
```

---

### Task 8: Integrate with QueryEngine

**Covers:** [S5]

**Files:**
- Modify: `src/query/QueryEngine.mjs`

- [ ] **Step 1: Add memory loading to buildSystemPrompt**

In `buildSystemPrompt()` method, after loading git status and projectInstructions, add:
```javascript
// Load persistent memories
if (this._memoryContext === undefined) {
  this._memoryContext = null
  try {
    const { MemoryManager } = await import('../memory/MemoryManager.mjs')
    const { join } = await import('path')
    const baseDir = join(this.cwd, '.chovy', 'memory')
    const manager = new MemoryManager(baseDir)
    this._memoryContext = await manager.loadContext(this.cwd)
    manager.close()
  } catch {}
}
```

In the default prompt builder options, add `memoryContext: this._memoryContext`.

- [ ] **Step 2: Clear memory cache on clear()**

In the `clear()` method, add:
```javascript
this._memoryContext = undefined
```

- [ ] **Step 3: Commit**

```bash
git add src/query/QueryEngine.mjs
git commit -m "feat(memory): integrate persistent memories into QueryEngine"
```

---

### Task 9: Update System Prompt Builder

**Covers:** [S5]

**Files:**
- Modify: `src/system-prompt/builder.mjs` (or wherever the default prompt is built)

- [ ] **Step 1: Inject memory context into system prompt**

Find where the system prompt is assembled and add memory context:
```javascript
if (options.memoryContext && options.memoryContext.trim()) {
  sections.push(`## Memory\n\n${options.memoryContext}`)
}
```

- [ ] **Step 2: Commit**

```bash
git add src/system-prompt/builder.mjs
git commit -m "feat(memory): inject memory context into system prompt"
```

---

### Task 10: Update REPL /memory Command

**Covers:** [S5]

**Files:**
- Modify: `src/services/repl.mjs`

- [ ] **Step 1: Update cmdMemory to show memories**

Replace the existing `cmdMemory` method:
```javascript
async cmdMemory() {
  const { MemoryManager } = await import('../memory/MemoryManager.mjs')
  const { join } = await import('path')

  const baseDir = join(this.engine.cwd, '.chovy', 'memory')
  const manager = new MemoryManager(baseDir)

  try {
    const context = await manager.loadContext(this.engine.cwd)
    if (context.trim()) {
      console.log(c.yellow('\nMemories:'))
      console.log(context)
    } else {
      console.log(c.gray('\nNo memories stored yet. Use MemoryWrite to save some.\n'))
    }
  } finally {
    manager.close()
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/services/repl.mjs
git commit -m "feat(memory): update REPL /memory command to show memories"
```

---

### Task 11: Gitignore Update

**Covers:** General cleanup

**Files:**
- Modify: `.gitignore`

- [ ] **Step 1: Add memory directory to gitignore**

Add to `.gitignore`:
```
.chovy/memory/
```

- [ ] **Step 2: Commit**

```bash
git add .gitignore
git commit -m "chore: gitignore memory database files"
```

---

### Task 12: Integration Test

**Covers:** [S8]

**Files:**
- Create: `src/memory/__tests__/integration.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/memory/__tests__/integration.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryManager } from '../MemoryManager.mjs'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Memory Integration', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mem-integration-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('write 鈫?search 鈫?load context flow', async () => {
    const projectPath = join(tempDir, 'test-project')

    // Write memories
    const mgr1 = new MemoryManager(join(tempDir, '.chovy', 'memory'))
    await mgr1.write({ category: 'fact', content: 'Uses TypeScript', scope: 'project', projectPath })
    await mgr1.write({ category: 'preference', content: 'Prefers functional style', scope: 'global' })
    await mgr1.write({ category: 'decision', content: 'Chose SQLite for memory', scope: 'project', projectPath })
    mgr1.close()

    // Search in new manager instance
    const mgr2 = new MemoryManager(join(tempDir, '.chovy', 'memory'))
    const results = await mgr2.search('TypeScript')
    assert.ok(results.some(m => m.content.includes('TypeScript')))

    // Load context
    const context = await mgr2.loadContext(projectPath)
    assert.ok(context.includes('Uses TypeScript'))
    assert.ok(context.includes('Prefers functional style'))
    assert.ok(context.includes('Chose SQLite'))
    mgr2.close()
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/memory/__tests__/integration.test.mjs
git commit -m "test(memory): add integration test for memory flow"
```
