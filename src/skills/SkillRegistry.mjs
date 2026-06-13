// ============================================================
// 技能注册表 — SkillTool + 技能预算
// ============================================================

import { buildTool } from '../types/index.mjs'
import { getBundledSkills, initBundledSkills } from './bundled/index.mjs'
import { loadSkillsFromDir } from './SkillDefinition.mjs'

/**
 * 最大 token 预算（约占上下文窗口的 1%）
 */
const SKILL_TOKEN_BUDGET = 8000

/**
 * 技能注册表
 */
export class SkillRegistry {
  constructor(cwd) {
    this.cwd = cwd || process.cwd()
    this.skills = new Map()
    this.loaded = false
  }

  /**
   * 加载所有技能
   */
  load() {
    if (this.loaded) return

    // 1. 加载内置技能
    const bundled = initBundledSkills()
    for (const [name, skill] of bundled) {
      this.skills.set(name, skill)
    }

    // 2. 加载项目技能
    const project = loadSkillsFromDir(this.cwd)
    for (const [name, skill] of project) {
      this.skills.set(name, skill) // 项目覆盖内置
    }

    this.loaded = true
  }

  /**
   * 获取技能
   * @param {string} name
   * @returns {object|undefined}
   */
  get(name) {
    if (!this.loaded) this.load()
    return this.skills.get(name)
  }

  /**
   * 列出所有可用技能
   * @returns {Array}
   */
  list() {
    if (!this.loaded) this.load()
    return Array.from(this.skills.values())
      .filter(s => !s.isHidden && s.userInvocable)
  }

  /**
   * 列出所有技能名（含别名）
   * @returns {string[]}
   */
  listNames() {
    if (!this.loaded) this.load()
    const names = []
    for (const skill of this.skills.values()) {
      if (skill.userInvocable) {
        names.push(skill.name)
        names.push(...skill.aliases)
      }
    }
    return names
  }

  /**
   * 搜索技能
   * @param {string} query
   * @returns {Array}
   */
  search(query) {
    if (!this.loaded) this.load()
    const lower = query.toLowerCase()
    return this.list().filter(s =>
      s.name.toLowerCase().includes(lower) ||
      s.description.toLowerCase().includes(lower) ||
      s.aliases.some(a => a.toLowerCase().includes(lower))
    )
  }

  /**
   * 检查技能 token 预算
   * @param {object} skill
   * @returns {{ok: boolean, estimated: number, budget: number}}
   */
  checkTokenBudget(skill) {
    const prompt = skill.getPromptForCommand('')
    const text = Array.isArray(prompt) ? prompt.map(b => b.text || '').join('\n') : ''
    const estimated = Math.ceil(text.length / 4) // 粗略估算

    return {
      ok: estimated <= SKILL_TOKEN_BUDGET,
      estimated,
      budget: SKILL_TOKEN_BUDGET,
    }
  }

  /**
   * 注册自定义技能
   * @param {object} skill
   */
  register(skill) {
    this.skills.set(skill.name, skill)
  }
}

/**
 * SkillTool — 通过 /skillname 调用技能
 */
export const SkillTool = buildTool({
  name: 'Skill',
  description: 'Execute a predefined skill (slash command). Skills provide multi-step workflows for common tasks like commit, review, debug, test.',
  inputSchema: {
    type: 'object',
    properties: {
      skill: {
        type: 'string',
        description: 'The skill name to execute (e.g., commit, review, debug, test)',
      },
      args: {
        type: 'string',
        description: 'Arguments to pass to the skill',
      },
    },
    required: ['skill'],
  },
  category: 'ai',
  isReadOnly: () => false,
  searchHint: 'skill slash command workflow',

  call: async (input, context) => {
    const registry = new SkillRegistry(context.cwd || process.cwd())
    registry.load()

    // 解析技能名
    const skillName = input.skill.replace(/^\//, '')
    const skill = registry.get(skillName)

    if (!skill) {
      const available = registry.list().map(s => s.name).join(', ')
      return {
        output: `Unknown skill: "${skillName}". Available: ${available}`,
        isError: true,
      }
    }

    // 检查 token 预算
    const budget = registry.checkTokenBudget(skill)
    if (!budget.ok) {
      return {
        output: `Skill "${skillName}" exceeds token budget (${budget.estimated} > ${budget.budget})`,
        isError: true,
      }
    }

    // 生成提示词
    const prompt = skill.getPromptForCommand(input.args || '')

    if (skill.context === 'fork') {
      // Fork 模式：在子 Agent 中执行
      const { runAgentSync, getBuiltInAgent } = await import('../agents/index.mjs')
      const agentDef = getBuiltInAgent(skill.agent || 'general-purpose')

      const result = await runAgentSync({
        prompt: Array.isArray(prompt) ? prompt.map(b => b.text || '').join('\n') : String(prompt),
        agentDef,
        cwd: context.cwd || process.cwd(),
        parentMessages: context.messages || [],
        parentModel: context.model,
        provider: context.provider,
        providerKey: context.providerKey,
        config: context.runtimeConfig,
        permissionCtx: context.permissionCtx,
      })

      return {
        output: result.output,
        metadata: { ...result.metadata, skill: skillName, status: 'forked' },
      }
    }

    // Inline 模式：返回提示词，注入到当前对话
    return {
      output: Array.isArray(prompt) ? prompt.map(b => b.text || '').join('\n') : String(prompt),
      metadata: {
        skill: skillName,
        status: 'inline',
        allowedTools: skill.allowedTools,
        model: skill.model,
      },
    }
  },
})

/**
 * 全局技能注册表实例
 * @type {SkillRegistry|null}
 */
let globalRegistry = null

/**
 * 获取全局技能注册表
 * @param {string} cwd
 * @returns {SkillRegistry}
 */
export function getGlobalSkillRegistry(cwd) {
  if (!globalRegistry) {
    globalRegistry = new SkillRegistry(cwd)
    globalRegistry.load()
  }
  return globalRegistry
}
