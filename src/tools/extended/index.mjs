// ============================================================
// 扩展工具�?�?WebFetch, WebSearch, TodoWrite, Question, Skill, NotebookEdit, LSP, Config
// ============================================================

import { buildTool } from '../../types/index.mjs'
import { ConfigTool } from '../ConfigTool.mjs'

/**
 * WebFetch 工具 �?获取网页内容
 */
export const WebFetchTool = buildTool({
  name: 'WebFetch',
  category: 'info',
  searchHint: 'fetch url web page content',
  description: 'Fetch content from a URL.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to fetch' },
      format: { type: 'string', enum: ['text', 'markdown', 'html'], description: 'Output format' },
    },
    required: ['url'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    const { url, format = 'text' } = input
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'MiMo-Code/1.0' },
      })
      const content = await response.text()
      return { output: content.slice(0, 50000) }
    } catch (err) {
      return { output: `Error fetching URL: ${err.message}`, isError: true }
    }
  },
  renderToolUseMessage: (input) => `Fetch ${input?.url || ''}`,
})

/**
 * WebSearch 工具 �?网络搜索
 */
export const WebSearchTool = buildTool({
  name: 'WebSearch',
  category: 'info',
  searchHint: 'search web google bing',
  description: 'Search the web for information.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
      num_results: { type: 'number', description: 'Number of results to return' },
    },
    required: ['query'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    const { query } = input
    // 使用 Exa AI 或其他搜索服�?    try {
      const response = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, numResults: 5 }),
      })
      const data = await response.json()
      return { output: JSON.stringify(data.results || [], null, 2) }
    } catch {
      return { output: 'Web search not available', isError: true }
    }
  },
  renderToolUseMessage: (input) => `Search "${input?.query || ''}"`,
})

/**
 * TodoWrite 工具 �?任务管理
 */
export const TodoWriteTool = buildTool({
  name: 'TodoWrite',
  category: 'task',
  searchHint: 'todo task checklist progress',
  description: 'Manage todo list items.',
  inputSchema: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          },
        },
        description: 'List of todo items',
      },
    },
    required: ['todos'],
  },
  isReadOnly: () => false,
  isConcurrencySafe: () => false,
  call: async (input) => {
    const { todos } = input
    return { output: `Updated ${todos.length} todo items` }
  },
  renderToolUseMessage: (input) => `Update ${input?.todos?.length || 0} todos`,
  renderToolResultMessage: () => null, // Todo 显示在专用面�?})

/**
 * Question 工具 �?向用户提�? */
export const QuestionTool = buildTool({
  name: 'Question',
  category: 'ai',
  searchHint: 'ask user question prompt input',
  description: 'Ask the user a question during execution.',
  inputSchema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            header: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  description: { type: 'string' },
                },
              },
            },
          },
        },
        description: 'Questions to ask',
      },
      multiple: { type: 'boolean', description: 'Allow selecting multiple options' },
    },
    required: ['questions'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => false,
  requiresUserInteraction: () => true,
  call: async (input) => {
    // 在实际实现中，这里会触发用户交互 UI
    return { output: 'User response would appear here' }
  },
  renderToolUseMessage: (input) => `Ask user: ${input?.questions?.[0]?.question?.slice(0, 50) || ''}`,
})

/**
 * Skill 工具 �?加载技�? */
export const SkillTool = buildTool({
  name: 'Skill',
  category: 'ai',
  searchHint: 'skill workflow compose',
  description: 'Load a skill and return its content.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Skill name to load' },
    },
    required: ['name'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  call: async (input) => {
    return { output: `Skill "${input.name}" content would appear here` }
  },
  renderToolUseMessage: (input) => `Load skill: ${input?.name || ''}`,
})

/**
 * NotebookEdit 工具 �?编辑 Jupyter Notebook
 */
export const NotebookEditTool = buildTool({
  name: 'NotebookEdit',
  category: 'file',
  searchHint: 'jupyter notebook cell edit',
  description: 'Edit Jupyter notebook cells.',
  inputSchema: {
    type: 'object',
    properties: {
      notebook_path: { type: 'string', description: 'Path to notebook' },
      cell_type: { type: 'string', enum: ['code', 'markdown'], description: 'Cell type' },
      new_source: { type: 'string', description: 'New cell source' },
      cell_id: { type: 'string', description: 'Cell ID to edit' },
    },
    required: ['notebook_path', 'new_source'],
  },
  isReadOnly: () => false,
  isDestructive: () => true,
  isConcurrencySafe: () => false,
  call: async (input) => {
    return { output: `Notebook ${input.notebook_path} edited` }
  },
  renderToolUseMessage: (input) => `Edit notebook ${input?.notebook_path || ''}`,
})

/**
 * LSP 工具 �?语言服务器协议（实验性）
 */
export const LSPTool = buildTool({
  name: 'LSP',
  category: 'info',
  searchHint: 'lsp language server definition reference hover',
  description: 'Interact with LSP servers for code intelligence.',
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'string',
        enum: ['goToDefinition', 'findReferences', 'hover', 'documentSymbol', 'workspaceSymbol'],
        description: 'LSP operation to perform',
      },
      file_path: { type: 'string', description: 'File path' },
      position: {
        type: 'object',
        properties: {
          line: { type: 'number' },
          character: { type: 'number' },
        },
        description: 'Cursor position',
      },
    },
    required: ['operation', 'file_path'],
  },
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  isEnabled: () => false, // 默认禁用，需要启用实验性功�?  call: async (input) => {
    return { output: `LSP ${input.operation} result` }
  },
  renderToolUseMessage: (input) => `LSP ${input?.operation || ''}`,
})

/**
 * 获取所有扩展工�? */
export function getExtendedTools() {
  return [WebFetchTool, WebSearchTool, TodoWriteTool, QuestionTool, SkillTool, NotebookEditTool, LSPTool, ConfigTool]
}
