import { readFile } from 'fs/promises'
import { estimateTokens } from './TokenEstimator.mjs'

export async function readBudgeted(filePath, tokenBudget) {
  try {
    const text = await readFile(filePath, 'utf-8')
    const tokens = estimateTokens(text)
    if (tokens <= tokenBudget) {
      return { text, truncated: false }
    }
    // Truncate based on character ratio
    const ratio = tokenBudget / tokens
    const charLimit = Math.floor(text.length * ratio)
    return { text: text.slice(0, charLimit), truncated: true }
  } catch {
    return undefined
  }
}

export async function readBudgetedSectionAware(filePath, tokenBudget) {
  try {
    const text = await readFile(filePath, 'utf-8')
    const tokens = estimateTokens(text)
    if (tokens <= tokenBudget) {
      return { text, truncated: false }
    }
    
    // Split by markdown sections (## headers)
    const sections = text.split(/(?=^## )/m)
    let result = ''
    let usedTokens = 0
    
    for (const section of sections) {
      const sectionTokens = estimateTokens(section)
      if (usedTokens + sectionTokens <= tokenBudget) {
        result += section
        usedTokens += sectionTokens
      } else {
        // Try to fit partial section
        const remaining = tokenBudget - usedTokens
        if (remaining > 0) {
          const ratio = remaining / sectionTokens
          const charLimit = Math.floor(section.length * ratio)
          result += section.slice(0, charLimit)
        }
        break
      }
    }
    
    return { text: result, truncated: true }
  } catch {
    return undefined
  }
}