// ============================================================
// PromptInput.tsx
// Pure display component for the React/Ink prompt input.
// Keyboard handling and submission live in App.tsx so the input has one
// source of truth.
// ============================================================

import { Box, Text } from 'ink'
import { getTheme } from '../theme'
import { buildPromptHintView } from '../frameChrome'
import { splitPromptAtCursor } from '../promptEditor'

export function PromptInput({
  text,
  cursor,
  width,
  mode,
  permissionMode,
}: {
  text: string
  cursor?: number
  width: number
  mode: string
  permissionMode: string
}) {
  const t = getTheme()
  const value = String(text || '')
  const rule = '-'.repeat(Math.max(24, Math.min(width, 120)))
  const hint = buildPromptHintView({ mode, permissionMode, width })
  const cursorView = splitPromptAtCursor({ text: value, cursor: cursor ?? value.length })

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={t.borderDim.hex()}>{rule}</Text>
      <Box>
        <Text color={t.brand.hex()} bold>{'> '}</Text>
        {value ? (
          <>
            <Text color={t.text.hex()}>{cursorView.before}</Text>
            <Text color={t.text.hex()} inverse>{cursorView.cursor}</Text>
            <Text color={t.text.hex()}>{cursorView.after}</Text>
          </>
        ) : (
          <Text color={t.muted.hex()}>Ask Chovy to build, inspect, edit, run, or /help</Text>
        )}
      </Box>
      <Box>
        {hint.hint ? <Text color={t.muted.hex()} dim>{hint.hint}{hint.spacer}</Text> : null}
        <Text color={modeBadgeColor(mode).hex()} bold>{hint.modeBadge}</Text>
        {hint.permissionBadge ? <Text> </Text> : null}
        {hint.permissionBadge ? <Text color={permBadgeColor(permissionMode, t).hex()} bold>{hint.permissionBadge}</Text> : null}
      </Box>
    </Box>
  )
}

function modeBadgeColor(mode: string) {
  const t = getTheme()
  if (mode === 'plan') return t.info
  if (mode === 'compose') return t.warning
  return t.success
}

function permBadgeColor(perm: string, t: ReturnType<typeof getTheme>) {
  if (perm === 'bypassPermissions') return t.danger
  if (perm === 'dontAsk') return t.warning
  if (perm === 'acceptEdits') return t.success
  if (perm === 'plan') return t.info
  return t.dim
}
