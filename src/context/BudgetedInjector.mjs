import { estimateTokens, truncateToEstimatedTokens } from './TokenEstimator.mjs'

export class BudgetedInjector {
  inject(sections, tokenBudget) {
    const sorted = [...sections].sort((a, b) => b.priority - a.priority)
    const result = []
    let used = 0

    for (const section of sorted) {
      const tokens = estimateTokens(section.content)
      if (used + tokens <= tokenBudget) {
        result.push({ ...section })
        used += tokens
      } else {
        const remaining = tokenBudget - used
        if (remaining > 0) {
          result.push({ ...section, content: truncateToEstimatedTokens(section.content, remaining) })
        }
        break
      }
    }

    return result
  }
}
