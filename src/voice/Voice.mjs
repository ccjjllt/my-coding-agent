// ============================================================
// Voice �?语音输入系统
// STT (Speech-to-Text)
// ============================================================

import { EventEmitter } from 'events'
import { spawn } from 'child_process'
import { createReadStream, existsSync } from 'fs'
import { join } from 'path'

export class VoiceInput extends EventEmitter {
  constructor(options = {}) {
    super()
    this.backend = options.backend || 'whisper'
    this.language = options.language || 'en'
    this.isRecording = false
    this._process = null
  }

  async transcribe(audioPath) {
    if (!existsSync(audioPath)) {
      throw new Error(`Audio file not found: ${audioPath}`)
    }

    if (this.backend === 'whisper') {
      return this._transcribeWhisper(audioPath)
    }

    throw new Error(`Unsupported backend: ${this.backend}`)
  }

  async _transcribeWhisper(audioPath) {
    return new Promise((resolve, reject) => {
      const args = [
        audioPath,
        '--language', this.language,
        '--output_format', 'json',
        '--output_dir', join(audioPath, '..'),
      ]

      const proc = spawn('whisper', args, { stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''

      proc.stdout.on('data', d => { stdout += d.toString() })
      proc.stderr.on('data', d => { stderr += d.toString() })

      proc.on('close', (code) => {
        if (code === 0) {
          try {
            const result = JSON.parse(stdout)
            resolve({ text: result.text || '', segments: result.segments || [] })
          } catch {
            resolve({ text: stdout.trim(), segments: [] })
          }
        } else {
          reject(new Error(stderr || 'Transcription failed'))
        }
      })

      proc.on('error', reject)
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
