// ============================================================
// Spinner.tsx — 加载动画（对标 ClaudeCode spinner）
// ============================================================

import { Text } from 'ink'
import { useState, useEffect } from 'react'
import { getTheme } from '../theme'

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

export function Spinner({ message, active }: { message: string; active: boolean }) {
  const t = getTheme()
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setFrame((f) => (f + 1) % FRAMES.length), 100)
    return () => clearInterval(id)
  }, [active])

  if (!active) return null
  return (
    <Text>
      <Text color={t.brand.hex()}>{FRAMES[frame]}</Text>
      <Text color={t.dim.hex()}> {message}</Text>
    </Text>
  )
}
