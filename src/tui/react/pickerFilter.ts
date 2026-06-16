// ============================================================
// pickerFilter.ts
// 通用 picker 模糊过滤：用于 Model/Session/Theme picker 的 type-ahead。
// 设计：纯函数，输入 (items, query) → 过滤后下标数组。
// ============================================================

export interface PickerFilterable {
  label?: string
  value?: string
  id?: string
  title?: string
  providerName?: string
  providerKey?: string
  protocol?: string
}

function flatten(item: PickerFilterable | string): string {
  if (typeof item === 'string') return item.toLowerCase()
  return [
    item.label,
    item.value,
    item.id,
    item.title,
    item.providerName,
    item.providerKey,
    item.protocol,
  ].filter(Boolean).join(' ').toLowerCase()
}

/** 对 items 应用 query 过滤，返回保留的原始下标数组（保持原顺序）。*/
export function filterPickerIndices<T extends PickerFilterable | string>(items: T[] = [], query = ''): number[] {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return items.map((_, i) => i)
  const tokens = q.split(/\s+/).filter(Boolean)
  const out: number[] = []
  for (let i = 0; i < items.length; i++) {
    const hay = flatten(items[i])
    if (tokens.every((t) => hay.includes(t))) out.push(i)
  }
  return out
}

/** 把"在过滤后空间中的索引"映射回原始下标；过滤为空则返回 0。*/
export function pickerSelectedOriginalIndex(filtered: number[], filteredSelected: number): number {
  if (filtered.length === 0) return 0
  const idx = Math.max(0, Math.min(filtered.length - 1, Math.floor(filteredSelected || 0)))
  return filtered[idx] ?? 0
}

/** 把"原始下标"映射到过滤后下标；不在过滤内则返回 0。*/
export function pickerFilteredIndex(filtered: number[], originalIndex: number): number {
  const i = filtered.indexOf(originalIndex)
  return i < 0 ? 0 : i
}
