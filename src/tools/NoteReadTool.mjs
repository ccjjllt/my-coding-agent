import { buildTool } from '../types/index.mjs'
import { NotesManager } from '../memory/NotesManager.mjs'
import { join } from 'path'

export const NoteReadTool = buildTool({
  name: 'NoteRead',
  description: `Read notes from the session scratchpad.
- Returns all notes for the current session.`,
  inputSchema: {
    type: 'object',
    properties: {},
  },

  isReadOnly: () => true,
  category: 'other',
  searchHint: 'note read scratchpad temporary',

  call: async (input, context) => {
    const baseDir = join(context.cwd, '.claude', 'memory')
    const manager = new NotesManager(baseDir)

    const sessionId = 'current'
    const content = await manager.read(sessionId)

    return {
      output: content || 'No notes yet',
      metadata: { sessionId },
    }
  },
})
