const CHARS_PER_TOKEN = 4

export function estimateTokens(text) {
  return Math.max(0, Math.round((text || '').length / CHARS_PER_TOKEN))
}

export function estimateBatch(texts) {
  return texts.reduce((sum, text) => sum + estimateTokens(text), 0)
}
