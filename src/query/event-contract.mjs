// Stable runtime event contracts for engine, tool orchestration, and CLI JSONL output.

function event(dataFields = [], options = {}) {
  return {
    dataFields,
    topLevelFields: options.topLevelFields || [],
    nullableData: options.nullableData || false,
    description: options.description || '',
  }
}

export const ENGINE_EVENT_CONTRACT = Object.freeze({
  user_message: event(['text'], { description: 'A user message was accepted by the engine.' }),
  token_estimate: event(['tokens'], { description: 'Estimated current transcript token count.' }),
  token_warning: event(['level', 'percent'], { description: 'Context window warning state.' }),
  context_blocked: event(['message', 'tokens', 'percent'], { description: 'The turn cannot continue without compaction.' }),
  compact_start: event(['reason', 'tokens', 'percent'], { description: 'Automatic compaction started.' }),
  compact_end: event(['compactCount', 'freed'], { description: 'Automatic compaction completed.' }),
  compact_failed: event([], { description: 'Automatic compaction failed and the engine will retry or continue.' }),
  text_delta: event(['text'], { description: 'Assistant streamed text delta.' }),
  tool_use_start: event(['id', 'name'], { description: 'Assistant started a tool call in the streamed response.' }),
  usage: event([], { description: 'Provider or engine token/cost usage update.' }),
  aborted: event(['reason'], { nullableData: true, description: 'The active turn was cancelled.' }),
  goal_continue: event(['reason'], { description: 'Goal hook requested another reasoning/tool turn.' }),
  turn_complete: event(['reason'], { description: 'A model or tool-use turn completed.' }),
  tools_start: event(['count'], { description: 'Tool execution phase started.' }),
  tool_result: event(['name', 'result'], { description: 'A tool result was appended to the transcript.' }),
  max_turns_reached: event(['maxTurns'], { description: 'The engine stopped after reaching its turn limit.' }),
})

export const TOOL_EVENT_CONTRACT = Object.freeze({
  batch_start: event(['count', 'concurrent'], { description: 'A concurrent read-only tool batch started.' }),
  tool_start: event(['name', 'id'], { description: 'A serial tool call started.' }),
  tool_result: event(['block', 'message'], { description: 'A tool call finished with a transcript message.' }),
  aborted: event(['reason'], { description: 'Tool execution stopped because the signal was aborted.' }),
})

export const CLI_JSON_EVENT_CONTRACT = Object.freeze({
  run_start: event([], {
    topLevelFields: ['sessionId', 'provider', 'model', 'mode', 'restoredMessages'],
    description: 'JSONL run metadata emitted before engine events.',
  }),
  ...ENGINE_EVENT_CONTRACT,
  share: event([], { description: 'A session share artifact was written.' }),
  run_complete: event([], {
    topLevelFields: ['sessionId', 'stats', 'tokenUsage'],
    description: 'JSONL run summary emitted after session persistence.',
  }),
  error: event([], { topLevelFields: ['error'], description: 'Fatal run error.' }),
})

export function getEventTypes(contract) {
  return Object.keys(contract).sort()
}

export function validateRuntimeEvent(eventObject, contract = ENGINE_EVENT_CONTRACT) {
  const errors = []
  if (!eventObject || typeof eventObject !== 'object') {
    return { ok: false, errors: ['event must be an object'] }
  }

  const type = eventObject.type
  if (!type || typeof type !== 'string') {
    errors.push('event.type must be a string')
    return { ok: false, errors }
  }

  const spec = contract[type]
  if (!spec) {
    errors.push(`unknown event type: ${type}`)
    return { ok: false, errors }
  }

  for (const field of spec.topLevelFields) {
    if (!Object.prototype.hasOwnProperty.call(eventObject, field)) {
      errors.push(`missing top-level field: ${field}`)
    }
  }

  const data = eventObject.data
  if (data == null) {
    if (!spec.nullableData && spec.dataFields.length > 0) {
      errors.push('event.data must be an object')
    }
    return { ok: errors.length === 0, errors }
  }

  if (typeof data !== 'object' || Array.isArray(data)) {
    errors.push('event.data must be an object')
    return { ok: false, errors }
  }

  for (const field of spec.dataFields) {
    if (!Object.prototype.hasOwnProperty.call(data, field)) {
      errors.push(`missing data field: ${field}`)
    }
  }

  return { ok: errors.length === 0, errors }
}
