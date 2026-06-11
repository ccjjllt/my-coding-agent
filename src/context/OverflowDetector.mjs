const COMPACTION_BUFFER = 20000
const OUTPUT_CAP = 20000

export function getUsableTokens(model) {
  const context = model.contextWindow || 120000
  const outputReserve = Math.min(model.maxOutputTokens || 8192, OUTPUT_CAP)
  return Math.max(0, context - outputReserve - COMPACTION_BUFFER)
}

export function getPressureLevel(tokenCount, model) {
  const limit = getUsableTokens(model)
  if (limit === 0) return 0
  const ratio = tokenCount / limit
  if (ratio < 0.50) return 0
  if (ratio < 0.70) return 1
  if (ratio < 0.85) return 2
  return 3
}

export function isOverflow(tokenCount, model) {
  return getPressureLevel(tokenCount, model) >= 3
}
