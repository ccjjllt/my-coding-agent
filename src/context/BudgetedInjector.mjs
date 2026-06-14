import { estimateTokens, truncateToEstimatedTokens } from './TokenEstimator.mjs'

export class BudgetedInjector {
  inject(sections, tokenBudget) {
    // 升序：priority 数值越小优先级越高（与 ContextRebuilder 及全代码库约定一致）。
    // 此前是降序（b.priority - a.priority），会把低优先级段先填满，与约定相反。
    const sorted = [...sections].sort((a, b) => a.priority - b.priority)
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
