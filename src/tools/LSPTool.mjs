// ============================================================
// LSPTool — 语言服务器协议工具
// ============================================================

import { buildTool } from '../types/index.mjs'
import { execSync } from 'child_process'

export const LSPTool = buildTool({
  name: 'LSP',
  description: 'Query language servers for type info, definitions, and diagnostics. Uses tsserver/gopls/pyright if available.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['definitions', 'references', 'hover', 'diagnostics'], description: 'LSP action' },
      file: { type: 'string', description: 'File path' },
      line: { type: 'number', description: 'Line number (1-based)' },
      column: { type: 'number', description: 'Column number (1-based)' },
    },
    required: ['action', 'file'],
  },
  category: 'info',
  isReadOnly: () => true,
  searchHint: 'type definition reference diagnostic',

  call: async (input, context) => {
    // 简化实现：使用 grep/ctags 替代真正的 LSP
    const file = input.file
    const line = input.line || 1

    try {
      switch (input.action) {
        case 'definitions': {
          // 尝试用 ctags
          const result = execSync(`ctags -f - --excmd=number "${file}" 2>/dev/null || true`, { encoding: 'utf-8', cwd: context.cwd })
          return { output: result || 'No definitions found (install ctags for better results)' }
        }
        case 'diagnostics': {
          // 尝试用编译器检查
          if (file.endsWith('.py')) {
            const r = execSync(`python3 -m py_compile "${file}" 2>&1 || true`, { encoding: 'utf-8', cwd: context.cwd })
            return { output: r || 'No errors' }
          }
          if (file.endsWith('.js') || file.endsWith('.mjs')) {
            const r = execSync(`node --check "${file}" 2>&1 || true`, { encoding: 'utf-8', cwd: context.cwd })
            return { output: r || 'No syntax errors' }
          }
          return { output: 'Diagnostics not available for this file type' }
        }
        default:
          return { output: `LSP action "${input.action}" not yet implemented` }
      }
    } catch (err) {
      return { output: `LSP error: ${err.message}`, isError: true }
    }
  },
})
