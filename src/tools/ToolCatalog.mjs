// Chovy tool catalog: stable names, permission groups, and mode-aware filters.

export const ToolGroups = Object.freeze({
  READ: 'read',
  EDIT: 'edit',
  EXEC: 'exec',
  WEB: 'web',
  AI: 'ai',
  TASK: 'task',
  MEMORY: 'memory',
  MODE: 'mode',
  NOTE: 'note',
  CHECKPOINT: 'checkpoint',
  OTHER: 'other',
})

export const TOOL_ALIASES = Object.freeze({
  bash: ['Bash'],
  shell: ['Bash'],
  read: ['FileRead'],
  grep: ['Grep'],
  glob: ['Glob'],
  edit: ['FileWrite', 'FileEdit', 'NotebookEdit'],
  write: ['FileWrite'],
  patch: ['FileEdit'],
  multiedit: ['FileEdit'],
  notebook: ['NotebookEdit'],
  webfetch: ['WebFetch'],
  websearch: ['WebSearch'],
  lsp: ['LSP'],
  question: ['AskUserQuestion'],
  todowrite: ['TodoWrite'],
  todo: ['TodoWrite'],
  agent: ['Agent', 'Actor'],
  workflow: ['Workflow', 'Compose', 'Coordinator'],
  compose: ['Compose'],
  memory: ['MemorySearch', 'MemoryWrite', 'MemoryRecall'],
  task: ['TaskDecompose', 'TaskUpdate', 'TaskProgress', 'Task'],
  checkpoint: ['CheckpointSave', 'CheckpointLoad'],
  note: ['NoteWrite', 'NoteRead'],
  goal: ['Goal'],
  dream: ['Dream'],
  distill: ['Distill'],
  skill: ['Skill'],
})

const TOOL_GROUPS = Object.freeze({
  FileRead: [ToolGroups.READ],
  Grep: [ToolGroups.READ],
  Glob: [ToolGroups.READ],
  LSP: [ToolGroups.READ],
  WebFetch: [ToolGroups.READ, ToolGroups.WEB],
  WebSearch: [ToolGroups.READ, ToolGroups.WEB],
  FileWrite: [ToolGroups.EDIT],
  FileEdit: [ToolGroups.EDIT],
  NotebookEdit: [ToolGroups.EDIT],
  Bash: [ToolGroups.EXEC],
  AskUserQuestion: [ToolGroups.AI],
  TodoWrite: [ToolGroups.TASK],
  Agent: [ToolGroups.AI],
  Actor: [ToolGroups.AI],
  Workflow: [ToolGroups.AI],
  Compose: [ToolGroups.AI, ToolGroups.MODE],
  Coordinator: [ToolGroups.AI, ToolGroups.MODE],
  TaskDecompose: [ToolGroups.TASK],
  TaskUpdate: [ToolGroups.TASK],
  TaskProgress: [ToolGroups.TASK],
  Task: [ToolGroups.TASK],
  MemorySearch: [ToolGroups.READ, ToolGroups.MEMORY],
  MemoryWrite: [ToolGroups.MEMORY],
  MemoryRecall: [ToolGroups.READ, ToolGroups.MEMORY],
  CheckpointSave: [ToolGroups.CHECKPOINT],
  CheckpointLoad: [ToolGroups.READ, ToolGroups.CHECKPOINT],
  NoteWrite: [ToolGroups.NOTE],
  NoteRead: [ToolGroups.READ, ToolGroups.NOTE],
  Goal: [ToolGroups.TASK],
  Dream: [ToolGroups.AI],
  Distill: [ToolGroups.AI],
  Skill: [ToolGroups.AI],
})

export function getToolGroups(toolName) {
  return TOOL_GROUPS[toolName] || [ToolGroups.OTHER]
}

export function normalizeToolNames(names = []) {
  const out = new Set()
  for (const name of names || []) {
    if (!name) continue
    const key = String(name).trim()
    const alias = TOOL_ALIASES[key.toLowerCase()]
    if (alias) {
      for (const toolName of alias) out.add(toolName)
    } else {
      out.add(key)
    }
  }
  return Array.from(out)
}

export function normalizePermissionRules(rules = null) {
  if (!rules) return null
  const normalized = {}
  for (const [key, value] of Object.entries(rules)) {
    const names = normalizeToolNames([key])
    for (const name of names) normalized[name] = value
  }
  return normalized
}

export function toolMatchesSelector(tool, selector) {
  if (!selector || selector === '*') return true
  if (selector.startsWith('group:')) {
    return getToolGroups(tool.name).includes(selector.slice('group:'.length))
  }
  if (selector.includes('*')) {
    const pattern = selector.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    return new RegExp(`^${pattern}$`, 'i').test(tool.name)
  }
  return normalizeToolNames([selector]).includes(tool.name)
}

export function selectTools(tools, selectors = null) {
  if (!selectors || selectors.length === 0) return [...tools]
  return tools.filter(tool => selectors.some(selector => toolMatchesSelector(tool, selector)))
}

export function removeTools(tools, selectors = []) {
  if (!selectors || selectors.length === 0) return [...tools]
  return tools.filter(tool => !selectors.some(selector => toolMatchesSelector(tool, selector)))
}
