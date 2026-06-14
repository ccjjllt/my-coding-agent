import { buildTool } from '../types/index.mjs'
import { NotesManager } from '../memory/NotesManager.mjs'
import { join } from 'path'

export const NoteReadTool = buildTool({
  name: 'NoteRead',
  description: `Read notes from the session scratchpad.
- Returns all notes for the current session.`,
  inputSchema: {
    type: 'object',
    properties: {
      sessionId: { type: 'string', description: 'Session ID to read notes from' },
    },
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'note read scratchpad temporary',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.chovy', 'memory')
    const manager = new NotesManager(baseDir)

    const sessionId = input.sessionId || context.sessionId || 'current'
    const content = await manager.read(sessionId)

    return {
      output: content || 'No notes yet',
      metadata: { sessionId },
    }
  },
})
