// ============================================================
// Agent 瀹氫箟绫诲瀷 鈥?BaseAgentDefinition + 涓夌鍙樹綋
// ============================================================

/**
 * 鍒涘缓 Agent 瀹氫箟鐨勫伐鍘傚嚱鏁帮紙绫讳技 buildTool锛?
 * @param {object} def - Agent 瀹氫箟
 * @returns {object} 瀹屾暣鐨?Agent 瀹氫箟
 */
export function defineAgent(def) {
  return {
    // 鍩虹瀛楁
    agentType: def.agentType,
    whenToUse: def.whenToUse || '',
    source: def.source || 'built-in',

    // 宸ュ叿閰嶇疆
    tools: def.tools || ['*'],           // ['*'] = 鎵€鏈夊伐鍏?
    disallowedTools: def.disallowedTools || [],

    // 妯″瀷閰嶇疆
    model: def.model || 'inherit',       // 'inherit' | 'haiku' | 'sonnet' | 鍏蜂綋妯″瀷鍚?    provider: def.provider,              // provider id, e.g. 'mimo' or 'deepseek'
    providerKey: def.providerKey,
    apiKey: def.apiKey,
    baseURL: def.baseURL || def.baseUrl,
    effort: def.effort,                  // 'low' | 'medium' | 'high'

    // 鎵ц閰嶇疆
    maxTurns: def.maxTurns || 30,
    background: def.background || false,  // 鏄惁鍚庡彴杩愯
    permissionMode: def.permissionMode,   // 'bubble' | 'dontAsk' | 'acceptEdits' | 'plan'
    isolation: def.isolation,             // 'worktree' | 'remote'

    // 涓婁笅鏂囬厤缃?
    omitProjectInstructions: def.omitProjectInstructions || false,
    color: def.color,
    baseDir: def.baseDir || 'built-in',

    // 绯荤粺鎻愮ず璇?
    getSystemPrompt: def.getSystemPrompt || (() => ''),

    // 鍥炶皟
    callback: def.callback,

    // Markdown/JSON 鏉ユ簮
    filename: def.filename,
  }
}

/**
 * 鍒涘缓鍐呯疆 Agent 瀹氫箟
 */
export function builtInAgent(def) {
  return defineAgent({ ...def, source: 'built-in' })
}

/**
 * 鍒涘缓鑷畾涔?Agent 瀹氫箟锛堟潵鑷敤鎴烽」鐩級
 */
export function customAgent(def, source = 'userSettings') {
  return defineAgent({ ...def, source, baseDir: def.baseDir || '.chovy/agents' })
}
