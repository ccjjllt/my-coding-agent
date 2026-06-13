# 鏅鸿兘涓婁笅鏂囩鐞嗗疄鏂借鍒?
> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 瀹炵幇鏅鸿兘涓婁笅鏂囩鐞嗭紝鍖呮嫭鑷姩妫€鏌ョ偣銆佷笂涓嬫枃閲嶅缓鍜岄绠楀寲娉ㄥ叆銆?
**Architecture:** 鍒涘缓 ContextManager 妯″潡锛屽寘鍚?TokenEstimator銆丱verflowDetector銆丅udgetedReader銆丄utoCheckpoint銆丆ontextRebuilder銆丅udgetedInjector 缁勪欢锛岄泦鎴愬埌 QueryEngine銆?
**Tech Stack:** Node.js built-in `node:test` + `node:assert`, fs/promises

---

### Task 1: Token 浼扮畻鍣?
**Covers:** [S3]

**Files:**
- Create: `src/context/TokenEstimator.mjs`
- Create: `src/context/__tests__/TokenEstimator.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/TokenEstimator.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTokens, estimateBatch } from '../TokenEstimator.mjs'

describe('TokenEstimator', () => {
  it('estimates tokens for empty string', () => {
    assert.equal(estimateTokens(''), 0)
  })

  it('estimates tokens for simple text', () => {
    // 16 chars / 4 = 4 tokens
    assert.equal(estimateTokens('Hello, World!'), 3)
  })

  it('estimates tokens for longer text', () => {
    const text = 'a'.repeat(100)
    assert.equal(estimateTokens(text), 25)
  })

  it('estimateBatch sums multiple texts', () => {
    const texts = ['Hello', 'World', 'Test']
    const total = estimateBatch(texts)
    assert.ok(total > 0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/TokenEstimator.mjs
const CHARS_PER_TOKEN = 4

export function estimateTokens(text) {
  return Math.max(0, Math.round((text || '').length / CHARS_PER_TOKEN))
}

export function estimateBatch(texts) {
  return texts.reduce((sum, text) => sum + estimateTokens(text), 0)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/context/TokenEstimator.mjs src/context/__tests__/TokenEstimator.test.mjs
git commit -m "feat(context): add TokenEstimator"
```

---

### Task 2: 婧㈠嚭妫€娴嬪櫒

**Covers:** [S4]

**Files:**
- Create: `src/context/OverflowDetector.mjs`
- Create: `src/context/__tests__/OverflowDetector.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/OverflowDetector.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { getUsableTokens, getPressureLevel, isOverflow } from '../OverflowDetector.mjs'

describe('OverflowDetector', () => {
  const model = { contextWindow: 120000, maxOutputTokens: 8192 }

  it('calculates usable tokens', () => {
    const usable = getUsableTokens(model)
    // 120000 - 8192 - 20000 = 91808
    assert.equal(usable, 91808)
  })

  it('returns pressure level 0 for low usage', () => {
    assert.equal(getPressureLevel(10000, model), 0)
  })

  it('returns pressure level 1 for 60% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.6)
    assert.equal(getPressureLevel(tokens, model), 1)
  })

  it('returns pressure level 2 for 75% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.75)
    assert.equal(getPressureLevel(tokens, model), 2)
  })

  it('returns pressure level 3 for 90% usage', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.9)
    assert.equal(getPressureLevel(tokens, model), 3)
  })

  it('detects overflow', () => {
    const tokens = Math.floor(getUsableTokens(model) * 0.9)
    assert.equal(isOverflow(tokens, model), true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/OverflowDetector.mjs
const COMPACTION_BUFFER = 20000
const OUTPUT_CAP = 20000

export function getUsableTokens(model) {
  const context = model.contextWindow || 120000
  const outputReserve = Math.min(model.maxOutputTokens || 8192, OUTPUT_CAP)
  return Math.max(0, context - outputReserve - COMPACTION_BUFFER)
}

export function getPressureLevel(tokenCount, model) {
  const limit = getUsableTokens(model)
  if (limit === 0) return 0
  const ratio = tokenCount / limit
  if (ratio < 0.50) return 0
  if (ratio < 0.70) return 1
  if (ratio < 0.85) return 2
  return 3
}

export function isOverflow(tokenCount, model) {
  return getPressureLevel(tokenCount, model) >= 3
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/context/OverflowDetector.mjs src/context/__tests__/OverflowDetector.test.mjs
git commit -m "feat(context): add OverflowDetector"
```

---

### Task 3: 棰勭畻鍖栬鍙栧櫒

**Covers:** [S5]

**Files:**
- Create: `src/context/BudgetedReader.mjs`
- Create: `src/context/__tests__/BudgetedReader.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/BudgetedReader.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readBudgeted, readBudgetedSectionAware } from '../BudgetedReader.mjs'
import { mkdtempSync, rmSync, writeFile } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('BudgetedReader', () => {
  let tempDir

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'reader-test-'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('reads file within budget', async () => {
    const filePath = join(tempDir, 'small.txt')
    await writeFile(filePath, 'Hello World', 'utf-8')
    
    const result = await readBudgeted(filePath, 100)
    assert.equal(result.text, 'Hello World')
    assert.equal(result.truncated, false)
  })

  it('truncates file exceeding budget', async () => {
    const filePath = join(tempDir, 'large.txt')
    await writeFile(filePath, 'a'.repeat(1000), 'utf-8')
    
    const result = await readBudgeted(filePath, 10)
    assert.ok(result.truncated)
    assert.ok(result.text.length < 1000)
  })

  it('returns undefined for non-existent file', async () => {
    const result = await readBudgeted(join(tempDir, 'missing.txt'), 100)
    assert.equal(result, undefined)
  })

  it('reads markdown sections within budget', async () => {
    const filePath = join(tempDir, 'sections.md')
    await writeFile(filePath, `# Title

## Section 1
Content 1

## Section 2
Content 2
`, 'utf-8')
    
    const result = await readBudgetedSectionAware(filePath, 100)
    assert.ok(result.text.includes('Section 1'))
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/BudgetedReader.mjs
import { readFile } from 'fs/promises'
import { estimateTokens } from './TokenEstimator.mjs'

export async function readBudgeted(filePath, budgetTokens) {
  const fullText = await readFile(filePath, 'utf-8').catch(() => undefined)
  if (fullText === undefined) return undefined
  
  const totalTokens = estimateTokens(fullText)
  if (totalTokens <= budgetTokens) {
    return { text: fullText, truncated: false, totalTokens }
  }
  
  const ratio = budgetTokens / totalTokens
  const truncatedText = fullText.slice(0, Math.floor(fullText.length * ratio * 0.95))
  const lastNewline = truncatedText.lastIndexOf('\n')
  const clean = lastNewline > 0 ? truncatedText.slice(0, lastNewline) : truncatedText
  
  const hint = `\n\n鈿狅笍 Truncated at ~${budgetTokens} tokens. ` +
    `${filePath} is ~${totalTokens} tokens total.`
  
  return { text: clean + hint, truncated: true, totalTokens }
}

function parseSections(text) {
  const preamble = []
  const sections = []
  let current = null
  
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      if (current) sections.push(current)
      current = { header: line, body: [] }
      continue
    }
    if (current) {
      current.body.push(line)
    } else {
      preamble.push(line)
    }
  }
  if (current) sections.push(current)
  return { preamble, sections }
}

export async function readBudgetedSectionAware(filePath, budgetTokens) {
  const fullText = await readFile(filePath, 'utf-8').catch(() => undefined)
  if (fullText === undefined) return undefined
  
  const totalTokens = estimateTokens(fullText)
  if (totalTokens <= budgetTokens) {
    return { text: fullText, truncated: false, totalTokens }
  }
  
  const { preamble, sections } = parseSections(fullText)
  const out = [...preamble]
  let used = estimateTokens(out.join('\n'))
  
  for (const sec of sections) {
    const headerTokens = estimateTokens(sec.header)
    if (used + headerTokens <= budgetTokens) {
      out.push(sec.header)
      used += headerTokens
      
      const body = sec.body.join('\n')
      const bodyTokens = estimateTokens(body)
      
      if (used + bodyTokens <= budgetTokens) {
        out.push(body)
        used += bodyTokens
      } else {
        const remaining = budgetTokens - used
        if (remaining > 50) {
          const cutLen = Math.floor(body.length * (remaining / bodyTokens) * 0.95)
          out.push(body.slice(0, cutLen))
        }
      }
      out.push('')
    }
  }
  
  const hint = `\n\n鈿狅笍 Truncated at ~${budgetTokens} tokens. ` +
    `${filePath} is ~${totalTokens} tokens total.`
  
  return { text: out.join('\n') + hint, truncated: true, totalTokens }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/context/BudgetedReader.mjs src/context/__tests__/BudgetedReader.test.mjs
git commit -m "feat(context): add BudgetedReader"
```

---

### Task 4: 鑷姩妫€鏌ョ偣

**Covers:** [S6]

**Files:**
- Create: `src/context/AutoCheckpoint.mjs`
- Create: `src/context/__tests__/AutoCheckpoint.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/AutoCheckpoint.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { AutoCheckpoint } from '../AutoCheckpoint.mjs'

describe('AutoCheckpoint', () => {
  let checkpoint

  beforeEach(() => {
    checkpoint = new AutoCheckpoint(null, 5)
  })

  it('does not checkpoint before interval', async () => {
    for (let i = 0; i < 4; i++) {
      assert.equal(await checkpoint.shouldCheckpoint(), false)
    }
  })

  it('checkpoints at interval', async () => {
    for (let i = 0; i < 5; i++) {
      await checkpoint.shouldCheckpoint()
    }
    assert.equal(await checkpoint.shouldCheckpoint(), true)
  })

  it('resets after checkpoint', async () => {
    for (let i = 0; i < 5; i++) {
      await checkpoint.shouldCheckpoint()
    }
    await checkpoint.save('ses_1', {})
    for (let i = 0; i < 4; i++) {
      assert.equal(await checkpoint.shouldCheckpoint(), false)
    }
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/AutoCheckpoint.mjs
export class AutoCheckpoint {
  constructor(checkpointManager, interval = 5) {
    this.checkpointManager = checkpointManager
    this.interval = interval
    this.turnCount = 0
  }

  async shouldCheckpoint() {
    this.turnCount++
    return this.turnCount % this.interval === 0
  }

  async save(sessionId, context) {
    if (this.checkpointManager) {
      await this.checkpointManager.save(sessionId, context)
    }
    this.turnCount = 0
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/context/AutoCheckpoint.mjs src/context/__tests__/AutoCheckpoint.test.mjs
git commit -m "feat(context): add AutoCheckpoint"
```

---

### Task 5: 涓婁笅鏂囬噸寤哄櫒

**Covers:** [S7]

**Files:**
- Create: `src/context/ContextRebuilder.mjs`
- Create: `src/context/__tests__/ContextRebuilder.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/ContextRebuilder.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { ContextRebuilder } from '../ContextRebuilder.mjs'
import { mkdtempSync, rmSync, writeFile, mkdir } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('ContextRebuilder', () => {
  let rebuilder
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'rebuilder-test-'))
    
    // Create test files
    const memoryDir = join(tempDir, '.claude', 'memory', 'sessions', 'ses_1')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(memoryDir, 'checkpoint.md'), '# Checkpoint\nActive: Test', 'utf-8')
    await writeFile(join(memoryDir, 'notes.md'), 'Note 1\nNote 2', 'utf-8')
    
    rebuilder = new ContextRebuilder(join(tempDir, '.claude', 'memory'))
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('rebuilds context from available sources', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const context = await rebuilder.rebuild('ses_1', model, [])
    
    assert.ok(context.includes('Session checkpoint') || context.includes('Checkpoint'))
  })

  it('handles missing checkpoint gracefully', async () => {
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const context = await rebuilder.rebuild('ses_nonexistent', model, [])
    
    assert.ok(typeof context === 'string')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/ContextRebuilder.mjs
import { readFile } from 'fs/promises'
import { join } from 'path'
import { getUsableTokens } from './OverflowDetector.mjs'
import { estimateTokens } from './TokenEstimator.mjs'
import { readBudgeted } from './BudgetedReader.mjs'

export class ContextRebuilder {
  constructor(baseDir) {
    this.baseDir = baseDir
  }

  async rebuild(sessionId, model, recentMessages = []) {
    const budget = getUsableTokens(model)
    const sections = []

    // 1. 鍔犺浇妫€鏌ョ偣 (棰勭畻: 30%)
    const checkpointPath = join(this.baseDir, 'sessions', sessionId, 'checkpoint.md')
    const checkpoint = await readBudgeted(checkpointPath, budget * 0.3)
    if (checkpoint) {
      sections.push({ name: 'checkpoint', content: checkpoint.text, priority: 5 })
    }

    // 2. 鍔犺浇绗旇 (棰勭畻: 10%)
    const notesPath = join(this.baseDir, 'sessions', sessionId, 'notes.md')
    const notes = await readBudgeted(notesPath, budget * 0.1)
    if (notes) {
      sections.push({ name: 'notes', content: notes.text, priority: 3 })
    }

    // 3. 淇濈暀杩戞湡娑堟伅 (棰勭畻: 15%)
    if (recentMessages.length > 0) {
      const recentText = recentMessages.slice(-5).join('\n\n')
      const recentTokens = estimateTokens(recentText)
      if (recentTokens <= budget * 0.15) {
        sections.push({ name: 'recent', content: recentText, priority: 2 })
      }
    }

    return this.formatContext(sections)
  }

  formatContext(sections) {
    if (sections.length === 0) return ''

    const lines = [
      'The following blocks are auto-loaded from your session memory.',
      '',
    ]

    for (const section of sections.sort((a, b) => b.priority - a.priority)) {
      lines.push(`## ${section.name.charAt(0).toUpperCase() + section.name.slice(1)}`)
      lines.push(section.content)
      lines.push('')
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
git add src/context/ContextRebuilder.mjs src/context/__tests__/ContextRebuilder.test.mjs
git commit -m "feat(context): add ContextRebuilder"
```

---

### Task 6: 棰勭畻鍖栨敞鍏ュ櫒

**Covers:** [S8]

**Files:**
- Create: `src/context/BudgetedInjector.mjs`
- Create: `src/context/__tests__/BudgetedInjector.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/context/__tests__/BudgetedInjector.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { BudgetedInjector } from '../BudgetedInjector.mjs'

describe('BudgetedInjector', () => {
  it('injects sections within budget', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'a', content: 'Content A', priority: 1 },
      { name: 'b', content: 'Content B', priority: 2 },
    ]
    
    const result = injector.inject(sections, 1000)
    assert.equal(result.length, 2)
  })

  it('truncates sections exceeding budget', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'a', content: 'x'.repeat(5000), priority: 1 },
      { name: 'b', content: 'y'.repeat(5000), priority: 2 },
    ]
    
    const result = injector.inject(sections, 100)
    assert.ok(result.length <= 2)
  })

  it('respects priority ordering', () => {
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'low', content: 'Low priority', priority: 1 },
      { name: 'high', content: 'High priority', priority: 10 },
    ]
    
    const result = injector.inject(sections, 50)
    assert.equal(result[0].name, 'high')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/context/BudgetedInjector.mjs
import { estimateTokens } from './TokenEstimator.mjs'

export class BudgetedInjector {
  inject(sections, totalBudget) {
    const result = []
    let used = 0

    const sorted = [...sections].sort((a, b) => b.priority - a.priority)

    for (const section of sorted) {
      const tokens = estimateTokens(section.content)
      if (used + tokens <= totalBudget) {
        result.push(section)
        used += tokens
      } else {
        const remaining = totalBudget - used
        if (remaining > 100) {
          result.push({
            ...section,
            content: this.truncate(section.content, remaining),
            truncated: true,
          })
        }
        break
      }
    }

    return result
  }

  truncate(text, budgetTokens) {
    const maxChars = budgetTokens * 4
    if (text.length <= maxChars) return text
    const truncated = text.slice(0, maxChars)
    const lastNewline = truncated.lastIndexOf('\n')
    return (lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated) +
      `\n\n鈿狅笍 Truncated at ~${budgetTokens} tokens.`
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/context/BudgetedInjector.mjs src/context/__tests__/BudgetedInjector.test.mjs
git commit -m "feat(context): add BudgetedInjector"
```

---

### Task 7: 缁熶竴瀵煎嚭

**Covers:** [S9]

**Files:**
- Create: `src/context/index.mjs`

- [ ] **Step 1: Create index file**

```javascript
// src/context/index.mjs
export { estimateTokens, estimateBatch } from './TokenEstimator.mjs'
export { getUsableTokens, getPressureLevel, isOverflow } from './OverflowDetector.mjs'
export { readBudgeted, readBudgetedSectionAware } from './BudgetedReader.mjs'
export { AutoCheckpoint } from './AutoCheckpoint.mjs'
export { ContextRebuilder } from './ContextRebuilder.mjs'
export { BudgetedInjector } from './BudgetedInjector.mjs'
```

- [ ] **Step 2: Commit**

```bash
git add src/context/index.mjs
git commit -m "feat(context): add context module exports"
```

---

### Task 8: QueryEngine 闆嗘垚

**Covers:** [S9]

**Files:**
- Modify: `src/query/QueryEngine.mjs`

- [ ] **Step 1: Integrate context management**

鍦?`QueryEngine.mjs` 涓坊鍔狅細

```javascript
// 鍦?constructor 涓坊鍔?this._autoCheckpoint = null
this._contextRebuilder = null

// 鍦?buildSystemPrompt 鏂规硶涓坊鍔犱笂涓嬫枃閲嶅缓閫昏緫
async buildSystemPrompt() {
  // ... 鐜版湁浠ｇ爜 ...
  
  // 鍔犺浇鏅鸿兘涓婁笅鏂?  if (this._smartContext === undefined) {
    this._smartContext = null
    try {
      const { ContextRebuilder } = await import('../context/ContextRebuilder.mjs')
      const { join } = await import('path')
      
      const baseDir = join(this.cwd, '.claude', 'memory')
      this._contextRebuilder = new ContextRebuilder(baseDir)
      
      // 鑾峰彇鏈€杩戞秷鎭敤浜庝笂涓嬫枃閲嶅缓
      const recentMessages = this.messages.slice(-5).map(m => 
        m.content?.[0]?.text || ''
      ).filter(Boolean)
      
      this._smartContext = await this._contextRebuilder.rebuild(
        'current',
        { contextWindow: this.provider.contextWindow || 120000, maxOutputTokens: this.maxTokens },
        recentMessages
      )
    } catch {}
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/query/QueryEngine.mjs
git commit -m "feat(context): integrate smart context into QueryEngine"
```

---

### Task 9: 闆嗘垚娴嬭瘯

**Covers:** [S10]

**Files:**
- Create: `src/context/__tests__/integration.test.mjs`

- [ ] **Step 1: Write integration test**

```javascript
// src/context/__tests__/integration.test.mjs
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { TokenEstimator } from '../TokenEstimator.mjs'
import { OverflowDetector } from '../OverflowDetector.mjs'
import { BudgetedReader } from '../BudgetedReader.mjs'
import { AutoCheckpoint } from '../AutoCheckpoint.mjs'
import { ContextRebuilder } from '../ContextRebuilder.mjs'
import { BudgetedInjector } from '../BudgetedInjector.mjs'
import { mkdtempSync, rmSync, writeFile, mkdir } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

describe('Smart Context Integration', () => {
  let tempDir

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'context-integration-'))
    
    // Create test memory structure
    const memoryDir = join(tempDir, '.claude', 'memory', 'sessions', 'ses_1')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(memoryDir, 'checkpoint.md'), '# Checkpoint\n\n## Active Intent\nBuilding context system', 'utf-8')
    await writeFile(join(memoryDir, 'notes.md'), '## [2026-06-11]\nNote about context management', 'utf-8')
  })

  after(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('full context management flow', async () => {
    // 1. Token estimation
    const tokens = TokenEstimator.estimateTokens('Hello World')
    assert.ok(tokens > 0)

    // 2. Overflow detection
    const model = { contextWindow: 120000, maxOutputTokens: 8192 }
    const pressure = OverflowDetector.getPressureLevel(tokens, model)
    assert.ok(pressure >= 0)

    // 3. Budgeted reading
    const checkpointPath = join(tempDir, '.claude', 'memory', 'sessions', 'ses_1', 'checkpoint.md')
    const result = await BudgetedReader.readBudgeted(checkpointPath, 1000)
    assert.ok(result.text.includes('Building context system'))

    // 4. Context rebuild
    const rebuilder = new ContextRebuilder(join(tempDir, '.claude', 'memory'))
    const context = await rebuilder.rebuild('ses_1', model, ['Recent message'])
    assert.ok(context.length > 0)

    // 5. Budgeted injection
    const injector = new BudgetedInjector()
    const sections = [
      { name: 'checkpoint', content: context, priority: 5 },
    ]
    const injected = injector.inject(sections, 5000)
    assert.ok(injected.length > 0)
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/context/__tests__/integration.test.mjs
git commit -m "test(context): add integration test"
```
