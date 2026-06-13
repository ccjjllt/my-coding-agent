import { estimateTokens, truncateToEstimatedTokens } from '../query/tokenCounter.mjs'

export { estimateTokens, truncateToEstimatedTokens }

export function estimateBatch(texts) {
  return texts.reduce((sum, text) => sum + estimateTokens(text), 0)
}
