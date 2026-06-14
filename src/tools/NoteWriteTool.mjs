import { buildTool } from '../types/index.mjs'
import { NotesManager } from '../memory/NotesManager.mjs'
import { join } from 'path'

export const NoteWriteTool = buildTool({
  name: 'NoteWrite',
  description: `Write a note to the session scratchpad.
- Notes are temporary and session-scoped.
- Use for quick thoughts, ideas, or things to remember.`,
  inputSchema: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'Note content to write' },
      sessionId: { type: 'string', description: 'Session ID to write note for' },
    },
    required: ['content'],
  },

  isReadOnly: () => false,
  category: 'other',
  searchHint: 'note write scratchpad temporary',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = new NotesManager(baseDir)

    const sessionId = input.sessionId || context.sessionId || 'current'

    await manager.write(sessionId, input.content)

    return {
      output: `Note saved`,
      metadata: { sessionId },
    }
  },
})
