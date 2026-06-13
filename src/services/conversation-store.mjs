// ============================================================
// 对话持久化 + 删除功能
// ============================================================

import { readFile, mkdir, readdir, unlink } from 'fs/promises'
import { join, resolve } from 'path'
import { homedir } from 'os'
import { existsSync } from 'fs'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

const STORE_DIR = join(homedir(), '.chovy-code', 'conversations')

/**
 * 确保存储目录存在
 */
async function ensureStoreDir(storeDir = STORE_DIR) {
  if (!existsSync(storeDir)) {
    await mkdir(storeDir, { recursive: true })
  }
}

/**
 * 对话存储管理
 */
export class ConversationStore {
  constructor(options = {}) {
    this.storeDir = options.storeDir || STORE_DIR
    this.conversations = new Map() // id → { id, title, messages, createdAt, updatedAt }
  }

  /**
   * 创建新对话
   */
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

  /**
   * 获取对话
   */
  get(id) {
    return this.conversations.get(id)
  }

  /**
   * 列出所有对话
   */
  list() {
    return Array.from(this.conversations.values())
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
  }

  /**
   * 更新对话消息
   */
  updateMessages(id, messages) {
    const conv = this.conversations.get(id)
    if (!conv) return false
    conv.messages = messages
    conv.updatedAt = new Date().toISOString()
    return true
  }

  /**
   * 更新对话标题
   */
  updateTitle(id, title) {
    const conv = this.conversations.get(id)
    if (!conv) return false
    conv.title = title
    conv.updatedAt = new Date().toISOString()
    return true
  }

  /**
   * 删除对话
   */
  delete(id) {
    return this.conversations.delete(id)
  }

  /**
   * 批量删除对话
   */
  deleteMultiple(ids) {
    let deleted = 0
    for (const id of ids) {
      if (this.conversations.delete(id)) deleted++
    }
    return deleted
  }

  /**
   * 删除对话中的指定消息
   */
  deleteMessage(convId, messageIndex) {
    const conv = this.conversations.get(convId)
    if (!conv) return false
    if (messageIndex < 0 || messageIndex >= conv.messages.length) return false
    conv.messages.splice(messageIndex, 1)
    conv.updatedAt = new Date().toISOString()
    return true
  }

  /**
   * 删除对话中的多条消息
   */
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

  /**
   * 持久化到磁盘
   */
  async save() {
    await ensureStoreDir(this.storeDir)
    for (const [id, conv] of this.conversations) {
      const filePath = join(this.storeDir, `${id}.json`)
      await atomicWriteFile(filePath, JSON.stringify(conv, null, 2), 'utf-8')
    }
  }

  /**
   * 从磁盘加载
   */
  async load() {
    await ensureStoreDir(this.storeDir)
    try {
      const files = await readdir(this.storeDir)
      for (const file of files) {
        if (!file.endsWith('.json')) continue
        try {
          const content = await readFile(join(this.storeDir, file), 'utf-8')
          const conv = JSON.parse(content)
          this.conversations.set(conv.id, conv)
        } catch {
          // 跳过损坏的文件
        }
      }
    } catch {
      // 目录不存在或为空
    }
  }

  /**
   * 从磁盘删除对话文件
   */
  async deleteFromDisk(id) {
    await ensureStoreDir(this.storeDir)
    const filePath = join(this.storeDir, `${id}.json`)
    try {
      await unlink(filePath)
      return true
    } catch {
      return false
    }
  }
}
