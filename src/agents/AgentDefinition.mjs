// ============================================================
// Agent 定义类型 — BaseAgentDefinition + 三种变体
// ============================================================

/**
 * 创建 Agent 定义的工厂函数（类似 buildTool）
 * @param {object} def - Agent 定义
 * @returns {object} 完整的 Agent 定义
 */
export function defineAgent(def) {
  return {
    // 基础字段
    agentType: def.agentType,
    whenToUse: def.whenToUse || '',
    source: def.source || 'built-in',

    // 工具配置
    tools: def.tools || ['*'],           // ['*'] = 所有工具
    disallowedTools: def.disallowedTools || [],

    // 模型配置
    model: def.model || 'inherit',       // 'inherit' | 'haiku' | 'sonnet' | 具体模型名
    provider: def.provider,              // provider id, e.g. 'mimo' or 'deepseek'
    providerKey: def.providerKey,
    apiKey: def.apiKey,
    baseURL: def.baseURL || def.baseUrl,
    effort: def.effort,                  // 'low' | 'medium' | 'high'

    // 执行配置
    maxTurns: def.maxTurns || 30,
    background: def.background || false,  // 是否后台运行
    permissionMode: def.permissionMode,   // 'bubble' | 'dontAsk' | 'acceptEdits' | 'plan'
    isolation: def.isolation,             // 'worktree' | 'remote'

    // 上下文配置
    omitClaudeMd: def.omitClaudeMd || false,  // 是否跳过 CLAUDE.md（省 token）
    color: def.color,
    baseDir: def.baseDir || 'built-in',

    // 系统提示词
    getSystemPrompt: def.getSystemPrompt || (() => ''),

    // 回调
    callback: def.callback,

    // Markdown/JSON 来源
    filename: def.filename,
  }
}

/**
 * 创建内置 Agent 定义
 */
export function builtInAgent(def) {
  return defineAgent({ ...def, source: 'built-in' })
}

/**
 * 创建自定义 Agent 定义（来自用户项目）
 */
export function customAgent(def, source = 'userSettings') {
  return defineAgent({ ...def, source, baseDir: def.baseDir || '.claude/agents' })
}
