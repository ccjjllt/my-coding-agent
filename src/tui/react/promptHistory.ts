export interface PromptHistoryState {
  entries: string[]
  index: number | null
  draft: string
}

export function normalizePromptHistoryLimit(limit = 100): number {
  const value = Math.floor(Number(limit))
  if (!Number.isFinite(value) || value <= 0) return 100
  return Math.min(500, value)
}

export function addPromptHistoryEntry(
  entries: string[],
  entry: string,
  limit = 100,
): string[] {
  const value = String(entry || '')
  if (!value.trim()) return Array.isArray(entries) ? [...entries] : []

  const source = Array.isArray(entries) ? entries.map(item => String(item || '')) : []
  if (source[source.length - 1] === value) return source

  const max = normalizePromptHistoryLimit(limit)
  return [...source, value].slice(-max)
}

export function createPromptHistoryState(entries: string[] = []): PromptHistoryState {
  return {
    entries: Array.isArray(entries) ? entries.map(item => String(item || '')).filter(item => item.trim()) : [],
    index: null,
    draft: '',
  }
}

export function resetPromptHistoryNavigation(state: PromptHistoryState): PromptHistoryState {
  return {
    entries: Array.isArray(state?.entries) ? [...state.entries] : [],
    index: null,
    draft: '',
  }
}

export function recordPromptHistory(
  state: PromptHistoryState,
  entry: string,
  limit = 100,
): PromptHistoryState {
  return {
    entries: addPromptHistoryEntry(state?.entries || [], entry, limit),
    index: null,
    draft: '',
  }
}

export function navigatePromptHistory(
  state: PromptHistoryState,
  currentText: string,
  direction: -1 | 1,
): { state: PromptHistoryState; text: string; changed: boolean } {
  const entries = Array.isArray(state?.entries) ? [...state.entries] : []
  const currentIndex = Number.isInteger(state?.index) ? Math.max(0, Math.min(entries.length - 1, state.index as number)) : null
  const current = String(currentText || '')

  if (!entries.length) {
    return {
      state: { entries, index: null, draft: '' },
      text: current,
      changed: false,
    }
  }

  if (direction < 0) {
    const nextIndex = currentIndex === null ? entries.length - 1 : Math.max(0, currentIndex - 1)
    if (currentIndex === nextIndex) {
      return {
        state: { entries, index: nextIndex, draft: state?.draft || '' },
        text: entries[nextIndex],
        changed: false,
      }
    }
    return {
      state: {
        entries,
        index: nextIndex,
        draft: currentIndex === null ? current : String(state?.draft || ''),
      },
      text: entries[nextIndex],
      changed: true,
    }
  }

  if (currentIndex === null) {
    return {
      state: { entries, index: null, draft: String(state?.draft || '') },
      text: current,
      changed: false,
    }
  }

  if (currentIndex >= entries.length - 1) {
    const draft = String(state?.draft || '')
    return {
      state: { entries, index: null, draft: '' },
      text: draft,
      changed: true,
    }
  }

  const nextIndex = currentIndex + 1
  return {
    state: { entries, index: nextIndex, draft: String(state?.draft || '') },
    text: entries[nextIndex],
    changed: true,
  }
}
