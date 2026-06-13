export function isPromptUserMessage(message) {
  return message?.role === 'user' && message.content?.[0]?.type === 'text'
}

export function promptMessageText(message) {
  return isPromptUserMessage(message) ? String(message.content?.[0]?.text || '') : ''
}

export function listEditableTurns(messages, textLimit = 50) {
  const turns = []
  let n = 0
  for (let i = 0; i < (messages || []).length; i++) {
    const message = messages[i]
    if (!isPromptUserMessage(message)) continue
    n++
    const text = promptMessageText(message).replace(/\n/g, ' ').slice(0, textLimit)
    turns.push({ num: n, idx: i, text })
  }
  return turns
}

export function findTurnMessageIndices(messages, turnNumber) {
  const target = Number(turnNumber)
  if (!Number.isInteger(target) || target < 1) return []

  let currentTurn = 0
  let start = -1
  let end = -1

  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    const isPromptUser = isPromptUserMessage(message)
    if (!isPromptUser) continue

    currentTurn++
    if (currentTurn === target) {
      start = i
      end = messages.length
      for (let j = i + 1; j < messages.length; j++) {
        const nextIsPromptUser = isPromptUserMessage(messages[j])
        if (nextIsPromptUser) {
          end = j
          break
        }
      }
      break
    }
  }

  if (start < 0 || end <= start) return []
  return Array.from({ length: end - start }, (_, offset) => start + offset)
}

export function recentTurnMessages(messages, keepTurns = 12) {
  const source = (messages || []).filter(message => message?.role !== 'system')
  const targetTurns = Number(keepTurns)
  if (!Number.isFinite(targetTurns) || targetTurns <= 0) return []

  let seenTurns = 0
  let start = source.length
  for (let i = source.length - 1; i >= 0; i--) {
    if (isPromptUserMessage(source[i])) {
      seenTurns++
      if (seenTurns === targetTurns) {
        start = i
        break
      }
    }
  }

  if (seenTurns < targetTurns) start = 0
  return source.slice(start)
}

export function deleteTurnFromMessages(messages, turnNumber) {
  const indices = findTurnMessageIndices(messages, turnNumber)
  if (!indices.length) return false
  for (const index of indices.sort((a, b) => b - a)) messages.splice(index, 1)
  return true
}
