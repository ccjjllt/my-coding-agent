const DEFAULT_EXTENSION_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/
const TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]+$/
const TOOL_USE_ID_PATTERN = /^[A-Za-z0-9_.:-]+$/

export function assertSafeExtensionName(value, label = 'Extension name', options = {}) {
  const {
    allowDot = true,
    maxLength = 128,
  } = options

  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string`)
  }
  if (value.length === 0 || value !== value.trim()) {
    throw new Error(`${label} must be a non-empty safe identifier`)
  }
  if (value === '.' || value === '..') {
    throw new Error(`${label} must not be a path segment alias`)
  }
  if (value.length > maxLength) {
    throw new Error(`${label} must be ${maxLength} characters or fewer`)
  }

  const pattern = allowDot ? DEFAULT_EXTENSION_NAME_PATTERN : TOOL_NAME_PATTERN
  if (!pattern.test(value)) {
    throw new Error(`${label} contains invalid characters`)
  }
}

export function assertSafeToolName(value, label = 'Tool name') {
  assertSafeExtensionName(value, label, { allowDot: false, maxLength: 64 })
}

export function assertSafeToolUseId(value, label = 'Tool use id') {
  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string`)
  }
  if (value.length === 0 || value !== value.trim()) {
    throw new Error(`${label} must be a non-empty safe identifier`)
  }
  if (value.length > 128) {
    throw new Error(`${label} must be 128 characters or fewer`)
  }
  if (value === '.' || value === '..') {
    throw new Error(`${label} must not be a path segment alias`)
  }
  if (!TOOL_USE_ID_PATTERN.test(value)) {
    throw new Error(`${label} contains invalid characters`)
  }
}
