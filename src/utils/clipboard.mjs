import { spawnSync } from 'child_process'

export function getClipboardCandidates(platform = process.platform) {
  if (platform === 'win32') return [['clip', []]]
  if (platform === 'darwin') return [['pbcopy', []]]
  return [['wl-copy', []], ['xclip', ['-selection', 'clipboard']], ['xsel', ['--clipboard', '--input']]]
}

export function copyToClipboard(text, options = {}) {
  const input = String(text || '')
  const platform = options.platform || process.platform
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync
  const candidates = options.candidates || getClipboardCandidates(platform)

  for (const [cmd, args] of candidates) {
    try {
      const result = spawnSyncImpl(cmd, args, { input, encoding: 'utf-8', stdio: ['pipe', 'ignore', 'ignore'] })
      if (result?.status === 0) return true
    } catch {}
  }

  return false
}
