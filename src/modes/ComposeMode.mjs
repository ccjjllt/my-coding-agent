// ============================================================
// ComposeMode 锟?缁勫悎妯″紡鎶€鑳界紪锟?// 绠＄悊鎶€鑳藉簱銆佹妧鑳介€夋嫨銆佸伐浣滄祦鎵ц
// ============================================================

import { EventEmitter } from 'events'
import { getModeRegistry } from './ModeRegistry.mjs'

/**
 * 鎶€鑳藉畾
   * @typedef {Object} SkillDefinition
 * @property {string} name - 鎶€鑳藉悕锟?(compose:xxx)
 * @property {string} description - 鎶€鑳芥弿
   * @property {string} category - 鎶€鑳界被锟?(test/debug/collaborate/meta)
 * @property {string[]} triggers - 瑙﹀彂鍏抽敭
   * @property {Function} handler - 鎶€鑳藉鐞嗗嚱锟? */

const BUILTIN_SKILLS = {
  'compose:tdd': skill('compose:tdd', 'Test-driven development workflow', 'test', ['tdd', 'test-driven', 'test driven'], [
    'Write the smallest failing test that captures the behavior.',
    'Implement the minimal code needed to pass.',
    'Refactor while keeping tests green.',
    'Repeat until the requested behavior is complete.',
  ], ['FileWrite', 'FileEdit', 'Bash']),
  'compose:debug': skill('compose:debug', 'Systematic debugging workflow', 'debug', ['debug', 'fix', 'bug', 'error'], [
    'Reproduce the failure or collect the closest observable evidence.',
    'Isolate the smallest failing path.',
    'Identify the root cause before editing.',
    'Patch the issue and add a regression check when practical.',
    'Verify the fix with targeted tests.',
  ], ['Bash', 'FileRead', 'FileEdit', 'Grep', 'Glob']),
  'compose:verify': skill('compose:verify', 'Pre-finish verification workflow', 'debug', ['verify', 'validate', 'check'], [
    'Run the most relevant targeted tests first.',
    'Check syntax and configuration boundaries touched by the change.',
    'Inspect edge cases and user-facing failure states.',
    'Summarize remaining risk with concrete evidence.',
  ], ['Bash', 'FileRead']),
  'compose:brainstorm': skill('compose:brainstorm', 'Collaborative option exploration', 'collaborate', ['brainstorm', 'ideas', 'explore options'], [
    'Clarify the goal and constraints.',
    'Offer several viable approaches with tradeoffs.',
    'Recommend the smallest useful next step.',
  ], ['AskUserQuestion']),
  'compose:plan': skill('compose:plan', 'Implementation planning workflow', 'collaborate', ['plan', 'strategy', 'approach', '制定', '实施', '实施计', '鍒跺畾', '瀹炴柦', '疄鏂借', '鍒跺畾涓€涓疄鏂借'], [
    'Analyze the request and the current code shape.',
    'Break the work into ordered tasks.',
    'Identify risks, tests, and rollback points.',
    'Produce a concise implementation plan.',
  ], ['FileWrite', 'FileEdit', 'AskUserQuestion']),
  'compose:execute': skill('compose:execute', 'Execute an approved plan', 'collaborate', ['execute', 'implement', 'build'], [
    'Read the plan and current repository state.',
    'Apply changes step by step.',
    'Keep progress visible through todos or status updates.',
    'Verify each meaningful stage before moving on.',
  ], ['FileRead', 'FileWrite', 'FileEdit', 'Bash', 'TodoWrite']),
  'compose:parallel': skill('compose:parallel', 'Parallel sub-agent decomposition', 'collaborate', ['parallel', 'concurrent', 'simultaneous'], [
    'Identify independent read-only or bounded tasks.',
    'Assign each worker a self-contained prompt and deliverable.',
    'Merge results into one decision path.',
  ], ['Agent']),
  'compose:review': skill('compose:review', 'Code review workflow', 'collaborate', ['review', 'code review', 'pr review'], [
    'Collect changed files and relevant context.',
    'Prioritize bugs, regressions, security, and missing tests.',
    'Report findings with file and line references.',
  ], ['Bash', 'FileRead', 'Grep', 'Glob']),
  'compose:feedback': skill('compose:feedback', 'Apply review feedback', 'collaborate', ['feedback', 'apply changes', 'address comments'], [
    'Parse feedback into actionable items.',
    'Address the highest-risk items first.',
    'Verify fixes and note any intentionally deferred work.',
  ], ['FileEdit', 'FileRead', 'Bash']),
  'compose:worktree': skill('compose:worktree', 'Isolated git worktree workflow', 'collaborate', ['worktree', 'git worktree', 'isolate'], [
    'Create or select an isolated worktree.',
    'Run the requested implementation there.',
    'Verify and summarize changes before cleanup.',
  ], ['Bash']),
  'compose:merge': skill('compose:merge', 'Branch integration workflow', 'collaborate', ['merge', 'integrate', 'finish branch'], [
    'Ensure tests pass on the source branch.',
    'Update the target branch and resolve conflicts.',
    'Merge, verify, and clean up temporary state.',
  ], ['Bash', 'FileRead']),
  'compose:subagent': skill('compose:subagent', 'Delegate work to sub-agents', 'collaborate', ['subagent', 'delegate', 'spawn agent'], [
    'Split the task into sub-agent scopes.',
    'Select agent types and tool boundaries.',
    'Monitor results and combine only verified findings.',
  ], ['Agent']),
  'compose:new-skill': skill('compose:new-skill', 'Create a reusable Chovy skill', 'meta', ['new skill', 'create skill', 'skill'], [
    'Define the skill name, trigger, and purpose.',
    'Write clear execution instructions and allowed tools.',
    'Add focused tests or usage examples.',
  ], ['FileWrite', 'FileEdit']),
  'compose:design': skill('compose:design', 'Design-first compose workflow', 'collaborate', ['design first', 'spec plan', 'compose design'], [
    'Use Compose to create a SPEC with goals, constraints, risks, and acceptance criteria.',
    'Create a PLAN before implementation.',
    'Write artifacts under .chovy/memory/compose/<runId>/.',
    'Run VERIFY and preserve traceable context.',
  ], ['Compose', 'FileRead', 'FileWrite', 'TodoWrite']),
  'compose:multiagent': skill('compose:multiagent', 'Chovy multi-agent coordination workflow', 'collaborate', ['multiagent', 'multi-agent', 'swarm', 'coordinator'], [
    'Split the task into self-contained worker prompts with readOnly, agentType, and deliverable fields.',
    'Use Coordinator for dispatch: read-only work may run in parallel, write work stays serial.',
    'Require structured worker results and synthesize rather than replacing worker implementation.',
    'Base the final answer on worker evidence and verification results.',
  ], ['Coordinator', 'Agent', 'TodoWrite']),
}

function skill(name, description, category, triggers, instructions, tools) {
  return {
    name,
    description,
    category,
    triggers,
    handler: async () => ({ instructions, tools }),
  }
}

/**
 * 缁勫悎妯″紡绠＄悊
   * - 绠＄悊鎶€鑳藉簱
 * - 鏍规嵁杈撳叆閫夋嫨鎶€
   * - 鎵ц鎶€鑳藉伐浣滄祦
 */
export class ComposeMode extends EventEmitter {
  constructor() {
    super()
    this.registry = getModeRegistry()
    /** @type {Map<string, SkillDefinition>} */
    this.skills = new Map()
    this._registerBuiltin()
  }

  /**
   * 娉ㄥ唽鍐呯疆鎶€锟?   */
  _registerBuiltin() {
    for (const [name, def] of Object.entries(BUILTIN_SKILLS)) {
      this.skills.set(name, { ...def })
    }
  }

  /**
   * 娉ㄥ唽鑷畾涔夋妧锟?   */
  registerSkill(name, definition) {
    if (this.skills.has(name)) {
      throw new Error(`Skill "${name}" already exists`)
    }
    this.skills.set(name, {
      name,
      description: definition.description || '',
      category: definition.category || 'custom',
      triggers: definition.triggers || [],
      handler: definition.handler,
    })
  }

  /**
   * 鑾峰彇鎶€鑳藉畾锟?   */
  getSkill(name) {
    return this.skills.get(name)
  }

  /**
   * 鍒楀嚭鎵€鏈夋妧锟?   */
  listSkills() {
    return Array.from(this.skills.values())
  }

  /**
   * 鎸夌被鍒垪鍑烘妧锟?   */
  listSkillsByCategory() {
    const categories = {}
    for (const skill of this.skills.values()) {
      if (!categories[skill.category]) categories[skill.category] = []
      categories[skill.category].push(skill)
    }
    return categories
  }

  /**
   * 鏍规嵁杈撳叆鍖归厤鎶€
   * @param {string} input - 鐢ㄦ埛杈撳叆
   * @returns {SkillDefinition|null} 鍖归厤鐨勬妧锟?   */
  matchSkill(input) {
    const lower = input.toLowerCase()
    for (const skill of this.skills.values()) {
      for (const trigger of skill.triggers) {
        if (lower.includes(trigger)) {
          return skill
        }
      }
    }
    return null
  }

  /**
   * 鏍规嵁 Compose 妯″紡鐨勬妧鑳藉垪琛ㄥ尮
   * @param {string} input - 鐢ㄦ埛杈撳叆
   * @returns {SkillDefinition|null} 鍖归厤鐨勬妧锟?   */
  matchFromComposeSkills(input) {
    const composeSkills = this.registry.getSkills('compose')
    const lower = input.toLowerCase()

    for (const skillName of composeSkills) {
      const skill = this.skills.get(skillName)
      if (!skill) continue

      for (const trigger of skill.triggers) {
        if (lower.includes(trigger)) {
          return skill
        }
      }
    }
    return null
  }

  /**
   * 鎵ц鎶€
   * @param {string} skillName - 鎶€鑳藉悕
   * @param {object} input - 杈撳叆鍙傛暟
   * @param {object} context - 涓婁笅鏂囷紙tools, session, etc.
   * @returns {Promise<object>} 鎵ц缁撴灉
   */
  async executeSkill(skillName, input, context = {}) {
    const skill = this.skills.get(skillName)
    if (!skill) {
      throw new Error(`Unknown skill: ${skillName}`)
    }

    this.emit('skillStart', { skill: skillName, input })

    try {
      const result = await skill.handler(input, context)
      this.emit('skillComplete', { skill: skillName, result })
      return result
    } catch (error) {
      this.emit('skillError', { skill: skillName, error })
      throw error
    }
  }

  /**
   * 鑷姩閫夋嫨骞舵墽琛屾妧
   * @param {string} input - 鐢ㄦ埛杈撳叆
   * @param {object} context - 涓婁笅
   * @returns {Promise<{ skill: string, result: object } | null>}
   */
  async autoExecute(input, context) {
    const skill = this.matchFromComposeSkills(input)
    if (!skill) return null

    const result = await this.executeSkill(skill.name, input, context)
    return { skill: skill.name, result }
  }

  /**
   * 鑾峰彇鎶€鑳藉府鍔╀俊锟?   */
  getSkillsHelp() {
    const categories = this.listSkillsByCategory()
    const lines = ['', '  Compose Skills', '']

    const categoryNames = {
      test: 'Testing',
      debug: 'Debugging',
      collaborate: 'Collaboration',
      meta: 'Meta',
      custom: 'Custom',
    }

    for (const [cat, skills] of Object.entries(categories)) {
      lines.push(`  ${categoryNames[cat] || cat}`)
      for (const skill of skills) {
        lines.push(`    ${skill.name.padEnd(25)} ${skill.description}`)
      }
      lines.push('')
    }

    return lines.join('\n')
  }
}

// 鍗曚緥
let _instance = null

/**
 * 鑾峰彇缁勫悎妯″紡绠＄悊鍣ㄥ崟锟? */
export function getComposeMode() {
  if (!_instance) {
    _instance = new ComposeMode()
  }
  return _instance
}

/**
 * 閲嶇疆缁勫悎妯″紡绠＄悊鍣紙鐢ㄤ簬娴嬭瘯锟? */
export function resetComposeMode() {
  _instance = null
}
