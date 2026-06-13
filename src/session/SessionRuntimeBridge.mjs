import { SessionManager } from './SessionManager.mjs'
import { resolve } from 'path'

export class SessionRuntimeBridge {
  constructor(options = {}) {
    this.cwd = resolve(options.cwd || process.cwd())
    this.manager = options.manager || new SessionManager({ cwd: this.cwd }).init()
    this.session = null
  }

  start(options = {}) {
    const { continueLast = false, sessionId, fork = false, title } = options

    if (fork && !(continueLast || sessionId)) {
      throw new Error('--fork requires --continue or --session')
    }

    if (sessionId || continueLast) {
      const source = this.manager.resumeSession(sessionId)
      if (!source) {
        throw new Error(sessionId ? `Session not found: ${sessionId}` : 'No session to continue')
      }
      this.session = fork ? this.manager.forkSession(source.id) : source
      return this.session
    }

    this.session = this.manager.createSession({ title })
    return this.session
  }

  list(limit = 50) {
    return this.manager.listSessions({ limit })
  }

  loadMessages(sessionId = this.session?.id) {
    if (!sessionId) return { messages: [], compactSummary: null }
    const messages = []
    let compactSummary = null

    for (const message of this.manager.getMessages(sessionId)) {
      const compaction = (message.parts || []).find(part => part.type === 'compaction')
      if (compaction) {
        compactSummary = compactSummary
          ? `${compactSummary}\n\n${compaction.data?.summary || ''}`
          : (compaction.data?.summary || '')
        continue
      }
      const runtime = this.toRuntimeMessage(message)
      if (runtime) messages.push(runtime)
    }

    return { messages, compactSummary }
  }

  saveMessages(messages, sessionId = this.session?.id, options = {}) {
    if (!sessionId) return false
    this.manager.store.transaction(() => {
      this.manager.store.deleteAllMessages(sessionId)
      if (options.compactSummary) {
        const summaryMsg = this.manager.addAssistantMessage(sessionId, {
          agent: 'compaction',
          model: options.model || 'unknown',
        })
        this.manager.addCompactionPart(summaryMsg.id, sessionId, {
          summary: options.compactSummary,
          tailStartId: null,
        })
      }
      for (const message of messages || []) {
        if (this._isSyntheticSummaryMessage(message, options.compactSummary)) continue
        this._storeRuntimeMessage(sessionId, message)
      }
      this.manager.store.touchSession(sessionId)
    })
    return true
  }

  rename(title, sessionId = this.session?.id) {
    if (!sessionId) return null
    this.session = this.manager.setTitle(sessionId, title)
    return this.session
  }

  export(sessionId = this.session?.id) {
    if (!sessionId) return null
    return this.manager.exportSession(sessionId)
  }

  import(data) {
    return this.manager.importSession(data)
  }

  close() {
    this.manager.close()
  }

  toRuntimeMessage(message) {
    const content = []
    for (const part of message.parts || []) {
      if (part.type === 'text') {
        content.push({ type: 'text', text: part.data?.text || '' })
      } else if (part.type === 'tool_use') {
        content.push({
          type: 'tool_use',
          id: part.data?.toolUseId || part.id,
          name: part.data?.toolName || part.data?.name || 'unknown',
          input: part.data?.input || {},
        })
      } else if (part.type === 'tool_result') {
        content.push({
          type: 'tool_result',
          tool_use_id: part.data?.toolUseId || part.data?.tool_use_id,
          content: part.data?.output || part.data?.content || '',
          is_error: !!part.data?.isError,
        })
      }
    }

    return {
      type: message.role,
      role: message.role,
      content,
      _sessionMessageId: message.id,
    }
  }

  _storeRuntimeMessage(sessionId, message) {
    if (!message || !message.role) return

    const msg = this.manager.store.addMessage({
      sessionId,
      role: message.role,
      model: message.model || null,
      tokens: message._usage ? {
        input: message._usage.inputTokens,
        output: message._usage.outputTokens,
        cacheRead: message._usage.cacheReadInputTokens,
        cacheWrite: message._usage.cacheCreationInputTokens,
      } : undefined,
      cost: message._cost || 0,
      metadata: message._sessionMetadata || null,
    })

    for (const block of message.content || []) {
      if (block.type === 'text') {
        this.manager.store.addPart({
          messageId: msg.id,
          sessionId,
          type: 'text',
          data: { text: block.text || '' },
        })
      } else if (block.type === 'tool_use') {
        this.manager.store.addPart({
          messageId: msg.id,
          sessionId,
          type: 'tool_use',
          data: { toolUseId: block.id, toolName: block.name, input: block.input || {} },
        })
      } else if (block.type === 'tool_result') {
        this.manager.store.addPart({
          messageId: msg.id,
          sessionId,
          type: 'tool_result',
          data: { toolUseId: block.tool_use_id, output: block.content || '', isError: !!block.is_error },
        })
      }
    }
  }

  _isSyntheticSummaryMessage(message, compactSummary) {
    if (!compactSummary || message?.role !== 'user') return false
    const blocks = Array.isArray(message.content) ? message.content : []
    if (blocks.length !== 1 || blocks[0]?.type !== 'text') return false
    const text = String(blocks[0].text || '')
    return text === `[Summary]\n${compactSummary}` || text === `[Previous conversation summary]\n${compactSummary}`
  }
}
