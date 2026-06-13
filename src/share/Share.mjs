// ============================================================
// Share 鈥?浼氳瘽鍒嗕韩绯荤粺
// 瀵煎嚭/瀵煎叆浼氳瘽
// ============================================================

import { readFile, mkdir } from 'fs/promises'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'
import { join } from 'path'
import { createHash } from 'crypto'
import { randomBytes } from 'crypto'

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

    const content = JSON.stringify(shareData, null, 2)
    shareData.checksum = createHash('sha256').update(content).digest('hex')

    const filePath = join(this.shareDir, `${shareId}.json`)
    await atomicWriteFile(filePath, JSON.stringify(shareData, null, 2), 'utf-8')

    return { shareId, filePath, checksum: shareData.checksum }
  }

  async load(shareId) {
    const filePath = join(this.shareDir, `${shareId}.json`)
    const content = await readFile(filePath, 'utf-8')
    const data = JSON.parse(content)

    const checksum = createHash('sha256').update(JSON.stringify({ ...data, checksum: null })).digest('hex')
    if (data.checksum && data.checksum !== checksum) {
      throw new Error('Share data integrity check failed')
    }

    return data
  }

  async import(shareId, sessionStore) {
    const data = await this.load(shareId)
    const session = sessionStore.createSession({
      title: `[Imported] ${data.title}`,
      metadata: { importedFrom: shareId },
    })

    for (const msg of data.messages) {
      sessionStore.addMessage(session.id, {
        role: msg.role,
        content: msg.parts || [{ type: 'text', text: msg.content || '' }],
      })
    }

    return session
  }

  async list() {
    try {
      const { readdirSync } = await import('fs')
      const files = readdirSync(this.shareDir).filter(f => f.endsWith('.json'))
      return files.map(f => f.replace('.json', ''))
    } catch {
      return []
    }
  }
}

let _instance = null
export function getSessionSharer(options) {
  if (!_instance) _instance = new SessionSharer(options)
  return _instance
}
