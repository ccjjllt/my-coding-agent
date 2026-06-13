import { readFile } from 'fs/promises'
import { estimateTokens } from './TokenEstimator.mjs'

function isMissingFile(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

async function readOptionalText(filePath) {
  try {
    return await readFile(filePath, 'utf-8')
  } catch (err) {
    if (isMissingFile(err)) return undefined
    throw new Error(`Failed to read context file ${filePath}: ${err.message}`, { cause: err })
  }
}

function truncateByTokenRatio(text, tokenBudget, tokens) {
  const ratio = tokenBudget / tokens
  const charLimit = Math.floor(text.length * ratio)
  return text.slice(0, charLimit)
}

export async function readBudgeted(filePath, tokenBudget) {
  const text = await readOptionalText(filePath)
  if (text === undefined) return undefined

  const tokens = estimateTokens(text)
  if (tokens <= tokenBudget) {
    return { text, truncated: false }
  }

  return { text: truncateByTokenRatio(text, tokenBudget, tokens), truncated: true }
}

export async function readBudgetedSectionAware(filePath, tokenBudget) {
  const text = await readOptionalText(filePath)
  if (text === undefined) return undefined

  const tokens = estimateTokens(text)
  if (tokens <= tokenBudget) {
    return { text, truncated: false }
  }

  const sections = text.split(/(?=^## )/m)
  let result = ''
  let usedTokens = 0

  for (const section of sections) {
    const sectionTokens = estimateTokens(section)
    if (usedTokens + sectionTokens <= tokenBudget) {
      result += section
      usedTokens += sectionTokens
      continue
    }

    const remaining = tokenBudget - usedTokens
    if (remaining > 0) {
      result += truncateByTokenRatio(section, remaining, sectionTokens)
    }
    break
  }

  return { text: result, truncated: true }
}
