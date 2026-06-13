import { readFile, mkdir, readdir, unlink } from 'fs/promises'
import { basename, join } from 'path'
import { homedir } from 'os'
import { existsSync } from 'fs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

const STORE_DIR = join(homedir(), '.chovy-code', 'conversations')
const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]+$/

function assertSafeConversationId(id, filePath = null) {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error(`Conversation file ${filePath} must contain a non-empty string id`)
  }
  if (!CONVERSATION_ID_PATTERN.test(id)) {
    const location = filePath ? ` in ${filePath}` : ''
    throw new Error(`Conversation id${location} contains unsafe characters: ${id}`)
  }
}

function parseConversationJSON(content, filePath) {
  let conv
  try {
    conv = JSON.parse(content)
  } catch (err) {
    const wrapped = new Error(`Failed to parse conversation JSON at ${filePath}: ${err.message}`)
    wrapped.cause = err
    throw wrapped
  }

  if (!conv || typeof conv !== 'object' || Array.isArray(conv)) {
    throw new Error(`Conversation file ${filePath} must contain an object`)
  }
  assertSafeConversationId(conv.id, filePath)
  if (!Array.isArray(conv.messages)) {
    throw new Error(`Conversation file ${filePath} messages must be an array`)
  }
  if (basename(filePath) !== `${conv.id}.json`) {
    throw new Error(`Conversation file ${filePath} id must match its file name`)
  }

  return conv
}

function wrapConversationDiskError(operation, err, filePath) {
  const wrapped = new Error(`Failed to ${operation} conversation file ${filePath}: ${err.message}`)
  wrapped.cause = err
  wrapped.path = filePath
  if (err?.code) wrapped.code = err.code
  return wrapped
}

async function ensureStoreDir(storeDir = STORE_DIR) {
  if (!existsSync(storeDir)) {
    await mkdir(storeDir, { recursive: true })
  }
}

export class ConversationStore {
  constructor(options = {}) {
    this.storeDir = options.storeDir || STORE_DIR
    this.conversations = new Map()
    this._loadFailed = null
  }

  create(title = 'New Conversation') {
    const id = `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const conversation = {
      id,
      title,
      messages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    this.conversations.set(id, conversation)
    return conversation
  }

  get(id) {
    return this.conversations.get(id)
  }

  list() {
    return Array.from(this.conversations.values())
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
  }

  updateMessages(id, messages) {
    const conv = this.conversations.get(id)
    if (!conv) return false
    conv.messages = messages
    conv.updatedAt = new Date().toISOString()
    return true
  }

  updateTitle(id, title) {
    const conv = this.conversations.get(id)
    if (!conv) return false
    conv.title = title
    conv.updatedAt = new Date().toISOString()
    return true
  }

  delete(id) {
    return this.conversations.delete(id)
  }

  deleteMultiple(ids) {
    let deleted = 0
    for (const id of ids) {
      if (this.conversations.delete(id)) deleted++
    }
    return deleted
  }

  deleteMessage(convId, messageIndex) {
    const conv = this.conversations.get(convId)
    if (!conv) return false
    if (messageIndex < 0 || messageIndex >= conv.messages.length) return false
    conv.messages.splice(messageIndex, 1)
    conv.updatedAt = new Date().toISOString()
    return true
  }

  deleteMessages(convId, indices) {
    const conv = this.conversations.get(convId)
    if (!conv) return 0
    const sorted = [...new Set(indices)].sort((a, b) => b - a)
    let deleted = 0
    for (const idx of sorted) {
      if (idx >= 0 && idx < conv.messages.length) {
        conv.messages.splice(idx, 1)
        deleted++
      }
    }
    if (deleted > 0) conv.updatedAt = new Date().toISOString()
    return deleted
  }

  async save() {
    if (this._loadFailed) {
      throw new Error(`Refusing to overwrite conversations after failed load from ${this.storeDir}: ${this._loadFailed.message}`)
    }
    await ensureStoreDir(this.storeDir)
    for (const [id, conv] of this.conversations) {
      assertSafeConversationId(id)
      assertSafeConversationId(conv.id)
      if (id !== conv.id) {
        throw new Error(`Conversation map key ${id} does not match conversation id ${conv.id}`)
      }
      const filePath = join(this.storeDir, `${id}.json`)
      await atomicWriteFile(filePath, JSON.stringify(conv, null, 2), 'utf-8')
    }
  }

  async load() {
    await ensureStoreDir(this.storeDir)
    const files = await readdir(this.storeDir)
    const loaded = new Map(this.conversations)
    try {
      for (const file of files) {
        if (!file.endsWith('.json')) continue
        const filePath = join(this.storeDir, file)
        const content = await readFile(filePath, 'utf-8')
        const conv = parseConversationJSON(content, filePath)
        loaded.set(conv.id, conv)
      }
    } catch (err) {
      this._loadFailed = err
      throw err
    }
    this.conversations = loaded
    this._loadFailed = null
  }

  async deleteFromDisk(id) {
    assertSafeConversationId(id)
    await ensureStoreDir(this.storeDir)
    const filePath = join(this.storeDir, `${id}.json`)
    try {
      await unlink(filePath)
      return true
    } catch (err) {
      if (err?.code !== 'ENOENT') throw wrapConversationDiskError('delete', err, filePath)
      return false
    }
  }
}
