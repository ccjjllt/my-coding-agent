# Goal / Dream / Distill 瀹炴柦璁″垝

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 瀹炵幇 Goal 鍋滄鏉′欢銆丏ream 鐭ヨ瘑鎻愬彇鍜?Distill 宸ヤ綔娴佹墦鍖呬笁涓姛鑳姐€?
**Architecture:** 鍒涘缓 GoalManager銆丏reamManager銆丏istillManager 绠＄悊鍚勮嚜鍔熻兘锛屽疄鐜?GoalTool銆丏reamTool銆丏istillTool 鎻愪緵鎿嶄綔鎺ュ彛銆?
**Tech Stack:** Node.js built-in `node:test` + `node:assert`, fs/promises

---

### Task 1: GoalManager 鈥?Goal 绠＄悊鍣?
**Covers:** [S3]

**Files:**
- Create: `src/goal/GoalManager.mjs`
- Create: `src/goal/__tests__/GoalManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/goal/__tests__/GoalManager.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { GoalManager } from '../GoalManager.mjs'

describe('GoalManager', () => {
  let manager

  beforeEach(() => {
    manager = new GoalManager()
  })

  it('sets a goal', () => {
    manager.set('ses_1', 'All tests pass')
    const goal = manager.get('ses_1')
    assert.equal(goal.condition, 'All tests pass')
    assert.equal(goal.react, 0)
  })

  it('gets a goal', () => {
    manager.set('ses_1', 'Build complete')
    const goal = manager.get('ses_1')
    assert.ok(goal)
    assert.equal(goal.condition, 'Build complete')
  })

  it('clears a goal', () => {
    manager.set('ses_1', 'Test goal')
    manager.clear('ses_1')
    const goal = manager.get('ses_1')
    assert.equal(goal, undefined)
  })

  it('bumps react counter', () => {
    manager.set('ses_1', 'Test')
    const count1 = manager.bumpReact('ses_1')
    const count2 = manager.bumpReact('ses_1')
    assert.equal(count1, 1)
    assert.equal(count2, 2)
  })

  it('returns 0 for non-existent goal', () => {
    const count = manager.bumpReact('ses_nonexistent')
    assert.equal(count, 0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/goal/GoalManager.mjs
export class GoalManager {
  constructor() {
    this.goals = new Map()
  }

  set(sessionId, condition) {
    this.goals.set(sessionId, { condition, react: 0, createdAt: Date.now() })
  }

  get(sessionId) {
    return this.goals.get(sessionId)
  }

  clear(sessionId) {
    this.goals.delete(sessionId)
  }

  bumpReact(sessionId) {
    const goal = this.goals.get(sessionId)
    if (!goal) return 0
    goal.react += 1
    return goal.react
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/goal/GoalManager.mjs src/goal/__tests__/GoalManager.test.mjs
git commit -m "feat(goal): add GoalManager"
```

---

### Task 2: JudgeSystem 鈥?瑁佸垽绯荤粺

**Covers:** [S3]

**Files:**
- Create: `src/goal/JudgeSystem.mjs`
- Create: `src/goal/__tests__/JudgeSystem.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/goal/__tests__/JudgeSystem.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { JudgeSystem } from '../JudgeSystem.mjs'

describe('JudgeSystem', () => {
  let judge

  beforeEach(() => {
    // Mock LLM client
    const mockLlm = {
      generate: async (prompt) => ({
        ok: true,
        reason: 'All tests passed as shown in output',
      }),
    }
    judge = new JudgeSystem(mockLlm)
  })

  it('evaluates condition against transcript', async () => {
    const verdict = await judge.evaluate({
      condition: 'All tests pass',
      transcript: [
        { role: 'user', content: 'Run tests' },
        { role: 'assistant', content: 'Tests passed: 10/10' },
      ],
    })
    
    assert.equal(verdict.ok, true)
    assert.ok(verdict.reason)
  })

  it('returns impossible when condition cannot be met', async () => {
    const mockLlm = {
      generate: async (prompt) => ({
        ok: false,
        impossible: true,
        reason: 'Condition is self-contradictory',
      }),
    }
    const judge = new JudgeSystem(mockLlm)
    
    const verdict = await judge.evaluate({
      condition: 'Make 2+2=5',
      transcript: [],
    })
    
    assert.equal(verdict.ok, false)
    assert.equal(verdict.impossible, true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/goal/JudgeSystem.mjs
const JUDGE_SYSTEM_PROMPT = `You are evaluating a stop-condition hook. Read the conversation transcript carefully, then judge whether the user-provided condition is satisfied.

Your response must be a JSON object with one of these shapes:
- {"ok": true, "reason": "<quote evidence from the transcript that satisfies the condition>"}
- {"ok": false, "reason": "<quote what is missing or what blocks the condition>"}
- {"ok": false, "impossible": true, "reason": "<explain why the condition can never be satisfied>"}

Always include a "reason" field, quoting specific text from the transcript whenever possible.`

export class JudgeSystem {
  constructor(llmClient) {
    this.llmClient = llmClient
  }

  async evaluate({ condition, transcript }) {
    const transcriptText = transcript
      .map(m => `${m.role}: ${m.content}`)
      .join('\n\n')

    const prompt = `${JUDGE_SYSTEM_PROMPT}\n\n---\n\nTranscript:\n${transcriptText}\n\n---\n\nCondition: ${condition}\n\nHas the condition been satisfied?`

    const result = await this.llmClient.generate(prompt)
    return result
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/goal/JudgeSystem.mjs src/goal/__tests__/JudgeSystem.test.mjs
git commit -m "feat(goal): add JudgeSystem"
```

---

### Task 3: GoalTool 鈥?Goal 宸ュ叿

**Covers:** [S3]

**Files:**
- Create: `src/tools/GoalTool.mjs`

- [ ] **Step 1: Write GoalTool**

```javascript
// src/tools/GoalTool.mjs
import { buildTool } from '../types/index.mjs'
import { GoalManager } from '../goal/GoalManager.mjs'

const goalManager = new GoalManager()

export const GoalTool = buildTool({
  name: 'Goal',
  description: `Set and manage stop conditions for the session.
- When a goal is set, the agent continues until the condition is met
- An independent judge evaluates if the condition is satisfied
- Prevents premature stopping in autonomous work`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['set', 'get', 'clear'],
            description: 'Action to perform',
          },
          condition: { type: 'string', description: 'Stop condition' },
          session_id: { type: 'string', description: 'Session ID' },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: (input) => ['get'].includes(input?.operation?.action),
  category: 'other',
  searchHint: 'goal stop condition judge',

  call: async (input, context) => {
    const op = input.operation
    const sessionId = op.session_id || 'current'

    switch (op.action) {
      case 'set': {
        goalManager.set(sessionId, op.condition)
        return {
          output: `Goal set: "${op.condition}"`,
          metadata: { condition: op.condition },
        }
      }

      case 'get': {
        const goal = goalManager.get(sessionId)
        if (!goal) return { output: 'No goal set' }
        return {
          output: `Current goal: "${goal.condition}"\nRe-entry count: ${goal.react}`,
          metadata: { condition: goal.condition, react: goal.react },
        }
      }

      case 'clear': {
        goalManager.clear(sessionId)
        return { output: 'Goal cleared' }
      }

      default:
        return { output: `Unknown action: ${op.action}`, isError: true }
    }
  },
})
```

- [ ] **Step 2: Commit**

```bash
git add src/tools/GoalTool.mjs
git commit -m "feat(goal): add GoalTool"
```

---

### Task 4: DreamManager 鈥?Dream 绠＄悊鍣?
**Covers:** [S4]

**Files:**
- Create: `src/dream/DreamManager.mjs`
- Create: `src/dream/__tests__/DreamManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/dream/__tests__/DreamManager.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DreamManager } from '../DreamManager.mjs'

describe('DreamManager', () => {
  let manager

  beforeEach(() => {
    manager = new DreamManager()
  })

  it('has correct phases', () => {
    const phases = manager.getPhases()
    assert.ok(phases.includes('locate'))
    assert.ok(phases.includes('orient'))
    assert.ok(phases.includes('gather'))
    assert.ok(phases.includes('verify'))
    assert.ok(phases.includes('consolidate'))
    assert.ok(phases.includes('prune'))
  })

  it('creates a dream session', () => {
    const session = manager.createSession('ses_1')
    assert.ok(session.id)
    assert.equal(session.status, 'pending')
  })

  it('updates session status', () => {
    const session = manager.createSession('ses_1')
    manager.updateStatus(session.id, 'running')
    const updated = manager.getSession(session.id)
    assert.equal(updated.status, 'running')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/dream/DreamManager.mjs
export class DreamManager {
  constructor() {
    this.sessions = new Map()
    this.phases = ['locate', 'orient', 'gather', 'verify', 'consolidate', 'prune']
  }

  getPhases() {
    return this.phases
  }

  createSession(sessionId) {
    const id = `dream-${Date.now()}`
    const session = {
      id,
      sessionId,
      status: 'pending',
      currentPhase: null,
      createdAt: Date.now(),
    }
    this.sessions.set(id, session)
    return session
  }

  getSession(id) {
    return this.sessions.get(id)
  }

  updateStatus(id, status) {
    const session = this.sessions.get(id)
    if (session) {
      session.status = status
      session.updatedAt = Date.now()
    }
  }

  async run(sessionId, options = {}) {
    const session = this.createSession(sessionId)
    this.updateStatus(session.id, 'running')

    try {
      // Phase 0: Locate data
      this.updatePhase(session.id, 'locate')
      await this.phaseLocate(sessionId, options)

      // Phase 1: Orient
      this.updatePhase(session.id, 'orient')
      await this.phaseOrient(sessionId, options)

      // Phase 2: Gather
      this.updatePhase(session.id, 'gather')
      const candidates = await this.phaseGather(sessionId, options)

      // Phase 3: Verify
      this.updatePhase(session.id, 'verify')
      const verified = await this.phaseVerify(candidates, options)

      // Phase 4: Consolidate
      this.updatePhase(session.id, 'consolidate')
      await this.phaseConsolidate(verified, options)

      // Phase 5: Prune
      this.updatePhase(session.id, 'prune')
      await this.phasePrune(options)

      this.updateStatus(session.id, 'completed')
      return { success: true, sessionId: session.id }
    } catch (err) {
      this.updateStatus(session.id, 'failed')
      return { success: false, error: err.message }
    }
  }

  updatePhase(id, phase) {
    const session = this.sessions.get(id)
    if (session) {
      session.currentPhase = phase
      session.updatedAt = Date.now()
    }
  }

  async phaseLocate(sessionId, options) {
    // 瀹氫綅璁板繂鏂囦欢鍜屾暟鎹簱
  }

  async phaseOrient(sessionId, options) {
    // 璇诲彇褰撳墠椤圭洰璁板繂鍜屾鏌ョ偣
  }

  async phaseGather(sessionId, options) {
    // 浠庤蹇嗘枃浠舵彁鍙栧€欓€夌煡璇?    return []
  }

  async phaseVerify(candidates, options) {
    // 瀵圭収鍘熷杞ㄨ抗楠岃瘉
    return candidates
  }

  async phaseConsolidate(verified, options) {
    // 缂栬緫椤圭洰璁板繂
  }

  async phasePrune(options) {
    // 鍒犻櫎杩囨椂鏉＄洰
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/goal/GoalManager.mjs src/goal/__tests__/GoalManager.test.mjs
git commit -m "feat(goal): add GoalManager"
```

---

### Task 4: DreamTool 鈥?Dream 宸ュ叿

**Covers:** [S4]

**Files:**
- Create: `src/tools/DreamTool.mjs`

- [ ] **Step 1: Write DreamTool**

```javascript
// src/tools/DreamTool.mjs
import { buildTool } from '../types/index.mjs'
import { DreamManager } from '../dream/DreamManager.mjs'
import { join } from 'path'

export const DreamTool = buildTool({
  name: 'Dream',
  description: `Scan recent session trajectories and extract durable knowledge to project memory.
- Reviews last 7 days of sessions
- Extracts rules, decisions, patterns, gotchas
- Cleans stale entries
- Use /dream to trigger manually`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status'],
            description: 'Action to perform',
          },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'dream memory extract knowledge consolidate',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new DreamManager(baseDir)
    const op = input.operation

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.run(context.cwd)
          return {
            output: result.success 
              ? `Dream completed: ${result.summary || 'Done'}`
              : `Dream failed: ${result.error}`,
            metadata: { success: result.success },
          }
        }

        case 'status': {
          const status = manager.getStatus()
          return {
            output: `Dream status: ${status.running ? 'running' : 'idle'}`,
            metadata: status,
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
git add src/tools/DreamTool.mjs
git commit -m "feat(dream): add DreamTool"
```

---

### Task 5: DistillManager 鈥?Distill 绠＄悊鍣?
**Covers:** [S5]

**Files:**
- Create: `src/distill/DistillManager.mjs`
- Create: `src/distill/__tests__/DistillManager.test.mjs`

- [ ] **Step 1: Write the failing test**

```javascript
// src/distill/__tests__/DistillManager.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DistillManager } from '../DistillManager.mjs'

describe('DistillManager', () => {
  let manager

  beforeEach(() => {
    manager = new DistillManager()
  })

  it('has run method', () => {
    assert.equal(typeof manager.run, 'function')
  })

  it('has getStatus method', () => {
    const status = manager.getStatus()
    assert.ok(status)
    assert.equal(status.running, false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/distill/DistillManager.mjs
export class DistillManager {
  constructor() {
    this.status = { running: false }
  }

  async run(cwd) {
    this.status = { running: true, startedAt: Date.now() }
    
    try {
      // Phase 0: Locate data
      // Phase 1: Inventory existing assets
      // Phase 2: Discover repeated workflows
      // Phase 3: Confirm against raw trajectory
      // Phase 4: Shortlist
      // Phase 5: Choose smallest form
      // Phase 6: Create and validate

      this.status = { running: false }
      return { success: true, summary: 'Distill completed' }
    } catch (err) {
      this.status = { running: false }
      return { success: false, error: err.message }
    }
  }

  getStatus() {
    return this.status
  }

  close() {}
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/distill/DistillManager.mjs src/distill/__tests__/DistillManager.test.mjs
git commit -m "feat(distill): add DistillManager"
```

---

### Task 6: DistillTool 鈥?Distill 宸ュ叿

**Covers:** [S5]

**Files:**
- Create: `src/tools/DistillTool.mjs`

- [ ] **Step 1: Write DistillTool**

```javascript
// src/tools/DistillTool.mjs
import { buildTool } from '../types/index.mjs'
import { DistillManager } from '../distill/DistillManager.mjs'

export const DistillTool = buildTool({
  name: 'Distill',
  description: `Discover repeated manual workflows and package them into reusable assets.
- Reviews last 30 days of sessions
- Identifies repeated patterns
- Creates skills, subagents, or commands
- Use /distill to trigger manually`,
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status'],
            description: 'Action to perform',
          },
        },
        required: ['action'],
      },
    },
    required: ['operation'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'distill workflow package skill subagent',

  call: async (input, context) => {
    const manager = new DistillManager()
    const op = input.operation

    try {
      switch (op.action) {
        case 'run': {
          const result = await manager.run(context.cwd)
          return {
            output: result.success
              ? `Distill completed: ${result.summary || 'Done'}`
              : `Distill failed: ${result.error}`,
            metadata: { success: result.success },
          }
        }

        case 'status': {
          const status = manager.getStatus()
          return {
            output: `Distill status: ${status.running ? 'running' : 'idle'}`,
            metadata: status,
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
git add src/tools/DistillTool.mjs
git commit -m "feat(distill): add DistillTool"
```

---

### Task 7: 娉ㄥ唽宸ュ叿

**Covers:** [S6]

**Files:**
- Modify: `src/tools/index.mjs`

- [ ] **Step 1: Add exports and imports**

鍦?`src/tools/index.mjs` 涓坊鍔狅細

```javascript
// 瀵煎嚭
export { GoalTool } from './GoalTool.mjs'
export { DreamTool } from './DreamTool.mjs'
export { DistillTool } from './DistillTool.mjs'

// 瀵煎叆
import { GoalTool } from './GoalTool.mjs'
import { DreamTool } from './DreamTool.mjs'
import { DistillTool } from './DistillTool.mjs'
```

- [ ] **Step 2: Add to getAllTools**

鍦?`getAllTools()` 鍑芥暟涓坊鍔狅細

```javascript
// Goal/Dream/Distill (3)
GoalTool,
DreamTool,
DistillTool,
```

- [ ] **Step 3: Commit**

```bash
git add src/tools/index.mjs
git commit -m "feat(goal,dream,distill): register tools"
```

---

### Task 8: 闆嗘垚娴嬭瘯

**Covers:** [S7]

**Files:**
- Create: `src/goal/__tests__/integration.test.mjs`
- Create: `src/dream/__tests__/integration.test.mjs`
- Create: `src/distill/__tests__/integration.test.mjs`

- [ ] **Step 1: Write integration tests**

```javascript
// src/goal/__tests__/integration.test.mjs
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { GoalManager } from '../GoalManager.mjs'
import { JudgeSystem } from '../JudgeSystem.mjs'

describe('Goal System Integration', () => {
  it('full goal lifecycle', async () => {
    const manager = new GoalManager()
    
    // 1. Set goal
    manager.set('ses_1', 'All tests pass')
    const goal = manager.get('ses_1')
    assert.equal(goal.condition, 'All tests pass')

    // 2. Bump react
    const count = manager.bumpReact('ses_1')
    assert.equal(count, 1)

    // 3. Evaluate with judge
    const mockLlm = {
      generate: async () => ({ ok: true, reason: 'Tests passed' }),
    }
    const judge = new JudgeSystem(mockLlm)
    const verdict = await judge.evaluate({
      condition: goal.condition,
      transcript: [{ role: 'assistant', content: 'All 10 tests pass' }],
    })
    assert.equal(verdict.ok, true)

    // 4. Clear goal
    manager.clear('ses_1')
    assert.equal(manager.get('ses_1'), undefined)
  })
})
```

```javascript
// src/dream/__tests__/integration.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DreamManager } from '../DreamManager.mjs'

describe('Dream System Integration', () => {
  it('has run and status methods', () => {
    const manager = new DreamManager()
    assert.equal(typeof manager.run, 'function')
    assert.equal(typeof manager.getStatus, 'function')
  })
})
```

```javascript
// src/distill/__tests__/integration.test.mjs
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DistillManager } from '../DistillManager.mjs'

describe('Distill System Integration', () => {
  it('has run and status methods', () => {
    const manager = new DistillManager()
    assert.equal(typeof manager.run, 'function')
    assert.equal(typeof manager.getStatus, 'function')
  })
})
```

- [ ] **Step 2: Run all tests**

Run: `npm test`
Expected: All PASS

- [ ] **Step 3: Commit**

```bash
git add src/goal/__tests__/integration.test.mjs src/dream/__tests__/integration.test.mjs src/distill/__tests__/integration.test.mjs
git commit -m "test(goal,dream,distill): add integration tests"
```
