// ============================================================
// ComposeMode �?组合模式技能编�?// 管理技能库、技能选择、工作流执行
// ============================================================

import { EventEmitter } from 'events'
import { getModeRegistry } from './ModeRegistry.mjs'

/**
 * 技能定
   * @typedef {Object} SkillDefinition
 * @property {string} name - 技能名�?(compose:xxx)
 * @property {string} description - 技能描
   * @property {string} category - 技能类�?(test/debug/collaborate/meta)
 * @property {string[]} triggers - 触发关键
   * @property {Function} handler - 技能处理函�? */

/**
 * 内置技能定�? */
const BUILTIN_SKILLS = {
  'compose:tdd': {
    name: 'compose:tdd',
    description: '测试驱动开发工作流',
    category: 'test',
    triggers: ['tdd', 'test-driven', 'test driven'],
    handler: async (input, context) => ({
      instructions: [
        '1. 编写失败的测�',
        '2. 编写最小实现使测试通过',
        '3. 重构代码',
        '4. 重复',
      ],
      tools: ['FileWrite', 'FileEdit', 'Bash'],
    }),
  },

  'compose:debug': {
    name: 'compose:debug',
    description: '系统化调试方法论',
    category: 'debug',
    triggers: ['debug', 'fix', 'bug', 'error'],
    handler: async (input, context) => ({
      instructions: [
        '1. 复现问题',
        '2. 隔离最小复现案�',
        '3. 分析根因',
        '4. 实现修复',
        '5. 验证修复',
        '6. 编写回归测试',
      ],
      tools: ['Bash', 'FileRead', 'FileEdit', 'Grep', 'Glob'],
    }),
  },

  'compose:verify': {
    name: 'compose:verify',
    description: '完成前验�',
    category: 'debug',
    triggers: ['verify', 'validate', 'check'],
    handler: async (input, context) => ({
      instructions: [
        '1. 运行所有相关测�',
        '2. 检查类型错�',
        '3. 检�?lint 错误',
        '4. 验证功能正确�',
        '5. 检查边界情�',
      ],
      tools: ['Bash', 'FileRead'],
    }),
  },

  'compose:brainstorm': {
    name: 'compose:brainstorm',
    description: '与用户头脑风�',
    category: 'collaborate',
    triggers: ['brainstorm', 'ideas', 'explore options'],
    handler: async (input, context) => ({
      instructions: [
        '1. 理解需求和约束',
        '2. 提出多种方案',
        '3. 评估各方案优�',
        '4. 与用户确认方�',
      ],
      tools: ['AskUserQuestion'],
    }),
  },

  'compose:plan': {
    name: 'compose:plan',
    description: '撰写实施计划',
    category: 'collaborate',
    triggers: ['plan', 'strategy', 'approach', '计划', '规划', '实施计', '实施计划'],
    handler: async (input, context) => ({
      instructions: [
        '1. 分析任务需�',
        '2. 拆解为子任务',
        '3. 估算复杂�',
        '4. 编写计划文档',
        '5. 请求用户批准',
      ],
      tools: ['FileWrite', 'FileEdit', 'AskUserQuestion'],
    }),
  },

  'compose:execute': {
    name: 'compose:execute',
    description: '执行已批准的计划',
    category: 'collaborate',
    triggers: ['execute', 'implement', 'build'],
    handler: async (input, context) => ({
      instructions: [
        '1. 读取计划文档',
        '2. 按步骤执�',
        '3. 每步完成后验�',
        '4. 记录进度',
        '5. 完成后总结',
      ],
      tools: ['FileRead', 'FileWrite', 'FileEdit', 'Bash', 'TodoWrite'],
    }),
  },

  'compose:parallel': {
    name: 'compose:parallel',
    description: '派发并行代理',
    category: 'collaborate',
    triggers: ['parallel', 'concurrent', 'simultaneous'],
    handler: async (input, context) => ({
      instructions: [
        '1. 识别可并行的任务',
        '2. 为每个任务创建子代理',
        '3. 同时执行',
        '4. 等待所有完�',
        '5. 合并结果',
      ],
      tools: ['Agent'],
    }),
  },

  'compose:review': {
    name: 'compose:review',
    description: '请求代码审查',
    category: 'collaborate',
    triggers: ['review', 'code review', 'pr review'],
    handler: async (input, context) => ({
      instructions: [
        '1. 收集变更文件',
        '2. 分析代码质量',
        '3. 检查潜在问�',
        '4. 提出改进建议',
        '5. 总结审查意见',
      ],
      tools: ['Bash', 'FileRead', 'Grep', 'Glob'],
    }),
  },

  'compose:feedback': {
    name: 'compose:feedback',
    description: '接收并应用审查反�',
    category: 'collaborate',
    triggers: ['feedback', 'apply changes', 'address comments'],
    handler: async (input, context) => ({
      instructions: [
        '1. 解析审查意见',
        '2. 分类优先�',
        '3. 逐项实现修改',
        '4. 验证修改',
        '5. 更新审查状�',
      ],
      tools: ['FileEdit', 'FileRead', 'Bash'],
    }),
  },

  'compose:worktree': {
    name: 'compose:worktree',
    description: '�?git worktree 中工�',
    category: 'collaborate',
    triggers: ['worktree', 'git worktree', 'isolate'],
    handler: async (input, context) => ({
      instructions: [
        '1. 创建 worktree',
        '2. 切换�?worktree',
        '3. 执行工作',
        '4. 提交变更',
        '5. 清理 worktree',
      ],
      tools: ['Bash'],
    }),
  },

  'compose:merge': {
    name: 'compose:merge',
    description: '完成开发分�',
    category: 'collaborate',
    triggers: ['merge', 'integrate', 'finish branch'],
    handler: async (input, context) => ({
      instructions: [
        '1. 确保测试通过',
        '2. 更新目标分支',
        '3. 解决冲突',
        '4. 合并分支',
        '5. 清理分支',
      ],
      tools: ['Bash', 'FileRead'],
    }),
  },

  'compose:subagent': {
    name: 'compose:subagent',
    description: '子代理驱动开�',
    category: 'collaborate',
    triggers: ['subagent', 'delegate', 'spawn agent'],
    handler: async (input, context) => ({
      instructions: [
        '1. 分析任务',
        '2. 拆分为子任务',
        '3. 为每个子任务创建子代�',
        '4. 监控执行',
        '5. 合并结果',
      ],
      tools: ['Agent'],
    }),
  },

  'compose:new-skill': {
    name: 'compose:new-skill',
    description: '编写新技�',
    category: 'meta',
    triggers: ['new skill', 'create skill', 'skill'],
    handler: async (input, context) => ({
      instructions: [
        '1. 定义技能名称和描述',
        '2. 设计触发条件',
        '3. 编写执行逻辑',
        '4. 测试技�',
        '5. 注册技�',
      ],
      tools: ['FileWrite', 'FileEdit'],
    }),
  },

  'compose:design': {
    name: 'compose:design',
    description: '设计优先的 Compose 编排流程',
    category: 'collaborate',
    triggers: ['design first', 'spec plan', 'compose design', '先设计', '设计再编码', '编排'],
    handler: async (input, context) => ({
      instructions: [
        '1. 使用 Compose 工具生成 SPEC，明确目标、约束、验收标准和风险',
        '2. 基于 SPEC 生成可拓扑排序的 PLAN，先设计再编码',
        '3. 按步骤 IMPLEMENT，并将产物写入 .claude/memory/compose/<runId>/',
        '4. 执行 VERIFY，检查验收标准并记录失败项',
        '5. 将 spec.json、plan.json、verify.json 和 transcript.md 作为可追溯上下文保留',
      ],
      tools: ['Compose', 'FileRead', 'FileWrite', 'TodoWrite'],
    }),
  },

  'compose:multiagent': {
    name: 'compose:multiagent',
    description: 'Claude Code 风格多智能体协作编排',
    category: 'collaborate',
    triggers: ['multiagent', 'multi-agent', 'swarm', 'coordinator', '多智能体', '协作', '分派'],
    handler: async (input, context) => ({
      instructions: [
        '1. 将任务拆成自包含 worker prompt，标注 readOnly、agentType 和交付物',
        '2. 使用 Coordinator 工具分派任务：只读任务并行，写任务串行',
        '3. 每个 worker 必须产出结构化结果，Coordinator 只综合，不替 worker 实现',
        '4. 汇总 <task-notification> XML，说明 actor、状态、产物和错误',
        '5. 最终答复只基于 worker 结果和验证证据合成',
      ],
      tools: ['Coordinator', 'Agent', 'TodoWrite'],
    }),
  },
}

/**
 * 组合模式管理
   * - 管理技能库
 * - 根据输入选择技
   * - 执行技能工作流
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
   * 注册内置技�?   */
  _registerBuiltin() {
    for (const [name, def] of Object.entries(BUILTIN_SKILLS)) {
      this.skills.set(name, { ...def })
    }
  }

  /**
   * 注册自定义技�?   */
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
   * 获取技能定�?   */
  getSkill(name) {
    return this.skills.get(name)
  }

  /**
   * 列出所有技�?   */
  listSkills() {
    return Array.from(this.skills.values())
  }

  /**
   * 按类别列出技�?   */
  listSkillsByCategory() {
    const categories = {}
    for (const skill of this.skills.values()) {
      if (!categories[skill.category]) categories[skill.category] = []
      categories[skill.category].push(skill)
    }
    return categories
  }

  /**
   * 根据输入匹配技
   * @param {string} input - 用户输入
   * @returns {SkillDefinition|null} 匹配的技�?   */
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
   * 根据 Compose 模式的技能列表匹
   * @param {string} input - 用户输入
   * @returns {SkillDefinition|null} 匹配的技�?   */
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
   * 执行技
   * @param {string} skillName - 技能名
   * @param {object} input - 输入参数
   * @param {object} context - 上下文（tools, session, etc.
   * @returns {Promise<object>} 执行结果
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
   * 自动选择并执行技
   * @param {string} input - 用户输入
   * @param {object} context - 上下
   * @returns {Promise<{ skill: string, result: object } | null>}
   */
  async autoExecute(input, context) {
    const skill = this.matchFromComposeSkills(input)
    if (!skill) return null

    const result = await this.executeSkill(skill.name, input, context)
    return { skill: skill.name, result }
  }

  /**
   * 获取技能帮助信�?   */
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

// 单例
let _instance = null

/**
 * 获取组合模式管理器单�? */
export function getComposeMode() {
  if (!_instance) {
    _instance = new ComposeMode()
  }
  return _instance
}

/**
 * 重置组合模式管理器（用于测试�? */
export function resetComposeMode() {
  _instance = null
}
