// ============================================================
// Voice input system
// STT (Speech-to-Text)
// ============================================================

import { EventEmitter } from 'events'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'

export const DEFAULT_VOICE_TIMEOUT_MS = 120_000
export const MAX_VOICE_OUTPUT_BYTES = 2 * 1024 * 1024

function validateString(name, value) {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new Error(`${name} must be a non-empty string without NUL bytes`)
  }
}

function appendBounded(target, chunk, state) {
  if (state.truncated) return target
  const text = chunk.toString()
  const bytes = Buffer.byteLength(text, 'utf8')
  const remaining = state.maxBytes - state.bytes
  if (bytes <= remaining) {
    state.bytes += bytes
    return target + text
  }

  state.truncated = true
  if (remaining <= 0) return target

  let used = 0
  let slice = ''
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (used + chBytes > remaining) break
    slice += ch
    used += chBytes
  }
  state.bytes += used
  return target + slice
}

export class VoiceInput extends EventEmitter {
  constructor(options = {}) {
    super()
    this.backend = options.backend ?? 'whisper'
    this.language = options.language ?? 'en'
    this.timeout = Number.isFinite(options.timeout) ? Math.max(1, options.timeout) : DEFAULT_VOICE_TIMEOUT_MS
    this.maxOutputBytes = Number.isFinite(options.maxOutputBytes) ? Math.max(1, options.maxOutputBytes) : MAX_VOICE_OUTPUT_BYTES
    this.spawnImpl = options.spawnImpl || spawn
    this.whisperCommand = options.whisperCommand || 'whisper'
    this.isRecording = false
    this._process = null
  }

  async transcribe(audioPath) {
    validateString('audioPath', audioPath)
    if (!existsSync(audioPath)) {
      throw new Error(`Audio file not found: ${audioPath}`)
    }

    if (this.backend === 'whisper') {
      return this._transcribeWhisper(audioPath)
    }

    throw new Error(`Unsupported backend: ${this.backend}`)
  }

  async _transcribeWhisper(audioPath) {
    validateString('language', this.language)

    return new Promise((resolve, reject) => {
      const args = [
        audioPath,
        '--language', this.language,
        '--output_format', 'json',
        '--output_dir', join(audioPath, '..'),
      ]

      let proc
      try {
        proc = this.spawnImpl(this.whisperCommand, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      } catch (err) {
        reject(err)
        return
      }

      this._process = proc
      const state = { bytes: 0, maxBytes: this.maxOutputBytes, truncated: false }
      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false

      const finish = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this._process = null
        fn(value)
      }
      const stop = () => {
        try { proc.kill('SIGTERM') } catch {}
      }
      const timer = setTimeout(() => {
        timedOut = true
        stop()
      }, this.timeout)

      proc.stdout?.on('data', d => {
        stdout = appendBounded(stdout, d, state)
        if (state.truncated) stop()
      })
      proc.stderr?.on('data', d => {
        stderr = appendBounded(stderr, d, state)
        if (state.truncated) stop()
      })

      proc.on('close', (code) => {
        if (timedOut) {
          finish(reject, new Error(`Transcription timed out after ${this.timeout}ms`))
          return
        }
        if (state.truncated) {
          finish(reject, new Error(`Transcription output exceeded ${this.maxOutputBytes} bytes`))
          return
        }
        if (code === 0) {
          try {
            const result = JSON.parse(stdout)
            finish(resolve, { text: result.text || '', segments: result.segments || [] })
          } catch {
            finish(resolve, { text: stdout.trim(), segments: [] })
          }
        } else {
          finish(reject, new Error(stderr || 'Transcription failed'))
        }
      })

      proc.on('error', err => finish(reject, err))
    })
  }

  async startRecording() {
    this.isRecording = true
    this.emit('recording:start')
  }

  async stopRecording() {
    this.isRecording = false
    this.emit('recording:stop')
  }
}

let _instance = null
export function getVoiceInput(options) {
  if (!_instance) _instance = new VoiceInput(options)
  return _instance
}
