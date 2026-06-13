// ============================================================
// Auth �?认证系统
// OAuth + API Key 管理
// ============================================================

import { readFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { homedir } from 'os'
import { atomicWriteFile } from '../memory/atomicWrite.mjs'

export class Auth {
  constructor(options = {}) {
    this.configDir = options.configDir || join(homedir(), '.config', 'cc')
    this.credentials = new Map()
  }

  async init() {
    await mkdir(this.configDir, { recursive: true })
    await this._loadCredentials()
    return this
  }

  async getApiKey(provider) {
    // 1. 检查内存缓�
    if (this.credentials.has(provider)) {
      return this.credentials.get(provider)
    }

    // 2. 检查环境变�
    const envKey = `${provider.toUpperCase()}_API_KEY`
    if (process.env[envKey]) {
      return process.env[envKey]
    }

    // 3. 检查凭证文�
    const creds = await this._readCredentials()
    if (creds[provider]?.apiKey) {
      return creds[provider].apiKey
    }

    return null
  }

  async setApiKey(provider, apiKey) {
    const creds = await this._readCredentials()
    const nextCreds = { ...creds, [provider]: { apiKey, updatedAt: Date.now() } }
    await this._writeCredentials(nextCreds)
    this.credentials.set(provider, apiKey)
    return true
  }

  async removeApiKey(provider) {
    const creds = await this._readCredentials()
    const nextCreds = { ...creds }
    delete nextCreds[provider]
    await this._writeCredentials(nextCreds)
    this.credentials.delete(provider)
    return true
  }

  async listProviders() {
    const creds = await this._readCredentials()
    return Object.keys(creds)
  }

  async validateApiKey(provider) {
    const key = await this.getApiKey(provider)
    if (!key) return { valid: false, reason: 'No API key configured' }

    // 基本格式验证
    if (provider === 'anthropic' && !key.startsWith('sk-ant-')) {
      return { valid: false, reason: 'Invalid Anthropic API key format' }
    }
    if (provider === 'openai' && !key.startsWith('sk-')) {
      return { valid: false, reason: 'Invalid OpenAI API key format' }
    }

    return { valid: true }
  }

  async _loadCredentials() {
    const creds = await this._readCredentials()
    for (const [provider, data] of Object.entries(creds)) {
      if (data.apiKey) {
        this.credentials.set(provider, data.apiKey)
      }
    }
  }

  async _readCredentials() {
    const path = join(this.configDir, 'credentials.json')
    let content
    try {
      content = await readFile(path, 'utf-8')
    } catch (err) {
      if (err.code === 'ENOENT') return {}
      throw err
    }

    let creds
    try {
      creds = JSON.parse(content)
    } catch (err) {
      throw new Error(`Failed to parse credentials JSON at ${path}: ${err.message}`)
    }
    if (!creds || typeof creds !== 'object' || Array.isArray(creds)) {
      throw new Error(`Credentials JSON must be an object: ${path}`)
    }
    for (const [provider, data] of Object.entries(creds)) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(`Credentials entry for "${provider}" must be an object: ${path}`)
      }
    }
    return creds
  }

  async _writeCredentials(creds) {
    const path = join(this.configDir, 'credentials.json')
    await atomicWriteFile(path, JSON.stringify(creds, null, 2), 'utf-8')
  }
}

let _instance = null
export async function getAuth(options) {
  if (!_instance) {
    _instance = new Auth(options)
    await _instance.init()
  }
  return _instance
}
