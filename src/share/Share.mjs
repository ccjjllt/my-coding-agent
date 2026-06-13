// ============================================================
// Share 鈥?浼氳瘽鍒嗕韩绯荤粺
// 瀵煎嚭/瀵煎叆浼氳瘽
// ============================================================

import { readFile, mkdir, readdir } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { join } from 'path'
import { createHash } from 'crypto'
import { randomBytes } from 'crypto'

function assertSafeShareId(shareId) {
  if (typeof shareId !== 'string' || !/^share_[A-Za-z0-9_-]+$/.test(shareId)) {
    throw new Error(`Invalid share id: ${shareId}`)
  }
}

function shareChecksum(data) {
  return createHash('sha256').update(JSON.stringify({ ...data, checksum: null }, null, 2)).digest('hex')
}

function parseShareJSON(content, filePath) {
  try {
    return JSON.parse(content)
  } catch (err) {
    throw new Error(`Failed to parse share JSON at ${filePath}: ${err.message}`)
  }
}

function validateShareData(data, filePath) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Share data must be an object: ${filePath}`)
  }
  if (typeof data.id !== 'string') {
    throw new Error(`Share data id must be a string: ${filePath}`)
  }
  if (typeof data.title !== 'string') {
    throw new Error(`Share data title must be a string: ${filePath}`)
  }
  if (!Array.isArray(data.messages)) {
    throw new Error(`Share data messages must be an array: ${filePath}`)
  }
  if (typeof data.checksum !== 'string') {
    throw new Error(`Share data checksum must be a string: ${filePath}`)
  }

  for (const [messageIndex, msg] of data.messages.entries()) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      throw new Error(`Share data message ${messageIndex} must be an object: ${filePath}`)
    }
    if (typeof msg.role !== 'string' || msg.role.length === 0) {
      throw new Error(`Share data message ${messageIndex}.role must be a non-empty string: ${filePath}`)
    }
    if (!Array.isArray(msg.parts)) {
      throw new Error(`Share data message ${messageIndex}.parts must be an array: ${filePath}`)
    }

    for (const [partIndex, part] of msg.parts.entries()) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        throw new Error(`Share data message ${messageIndex}.parts[${partIndex}] must be an object: ${filePath}`)
      }
      if (typeof part.type !== 'string' || part.type.length === 0) {
        throw new Error(`Share data message ${messageIndex}.parts[${partIndex}].type must be a non-empty string: ${filePath}`)
      }
    }
  }
}

export class SessionSharer {
  constructor(options = {}) {
    this.shareDir = options.shareDir || join(process.cwd(), '.cc', 'shares')
  }

  async share(sessionStore, sessionId, options = {}) {
    await mkdir(this.shareDir, { recursive: true })

    const state = sessionStore.getSessionState(sessionId)
    if (!state) throw new Error(`Session not found: ${sessionId}`)

    const shareId = `share_${randomBytes(8).toString('hex')}`
    const shareData = {
      id: shareId,
      sessionId,
      title: state.session.title,
      messages: state.messages.slice(-(options.maxMessages || 100)),
      exportedAt: Date.now(),
      checksum: null,
    }

    shareData.checksum = shareChecksum(shareData)

    const filePath = join(this.shareDir, `${shareId}.json`)
    await atomicWriteFile(filePath, JSON.stringify(shareData, null, 2), 'utf-8')

    return { shareId, filePath, checksum: shareData.checksum }
  }

  async load(shareId) {
    assertSafeShareId(shareId)
    const filePath = join(this.shareDir, `${shareId}.json`)
    const content = await readFile(filePath, 'utf-8')
    const data = parseShareJSON(content, filePath)
    validateShareData(data, filePath)
    if (data.id !== shareId) {
      throw new Error(`Share data id mismatch: expected ${shareId}, got ${data.id}`)
    }

    const checksum = shareChecksum(data)
    if (data.checksum !== checksum) {
      throw new Error('Share data integrity check failed')
    }

    return data
  }

  async import(shareId, sessionStore) {
    const data = await this.load(shareId)
    let session = null
    sessionStore.transaction(() => {
      session = sessionStore.createSession({
        title: `[Imported] ${data.title}`,
        metadata: { importedFrom: shareId },
      })

      for (const msg of data.messages) {
        const importedMessage = sessionStore.addMessage({
          sessionId: session.id,
          role: msg.role || 'user',
          agent: msg.agent,
          model: msg.model,
          tokens: msg.tokens,
          cost: msg.cost,
          error: msg.error,
          metadata: msg.metadata,
        })

        for (const part of msg.parts || [{ type: 'text', data: { text: msg.content || '' } }]) {
          sessionStore.addPart({
            messageId: importedMessage.id,
            sessionId: session.id,
            type: part.type || 'text',
            data: part.data ?? { text: part.text || '' },
          })
        }
      }
    })

    return session
  }

  async list() {
    try {
      const files = (await readdir(this.shareDir)).filter(f => f.endsWith('.json'))
      return files.map(f => f.replace('.json', ''))
    } catch (err) {
      if (err.code === 'ENOENT') return []
      throw err
    }
  }
}

let _instance = null
export function getSessionSharer(options) {
  if (!_instance) _instance = new SessionSharer(options)
  return _instance
}
