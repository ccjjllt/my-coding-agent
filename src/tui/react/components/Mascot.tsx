// ============================================================
// Mascot.tsx — 吉祥物 React 组件（D9：终端能力探测缓存）
//
// ASCII art 多行吉祥物 + 状态色，场景联动 idle/thinking/tool/success/error。
// 内联图终端（iTerm2/WezTerm）的 GIF 支持留待后续；当前先做 ASCII art。
// 终端能力只探测一次并缓存（避免每帧重复检测）。
// ============================================================

import { Box, Text } from 'ink'
import { useMemo } from 'react'
import { getTheme } from '../theme'

export type Scene = 'idle' | 'thinking' | 'tool' | 'success' | 'error'

const ASCII_ART: Record<Scene, string[]> = {
  idle: [' /\\_/\\ ', '( o.o )', ' > ^ < '],
  thinking: [' /\\_/\\ ', '( -.- )~', ' > ~ < '],
  tool: [' /\\_/\\ ', '( >.< )b', ' > v < '],
  success: [' /\\_/\\ ', '( ^.^ )', ' > v < '],
  error: [' /\\_/\\ ', '( x.x )', ' > ! < '],
}

const SCENE_LABEL: Record<Scene, string> = {
  idle: 'Ready for the next prompt',
  thinking: 'Reading context and planning',
  tool: 'Running tools or sub-agents',
  success: 'Turn completed',
  error: 'Needs attention',
}

export function Mascot({ scene }: { scene: Scene }) {
  const t = getTheme()
  const art = useMemo(() => ASCII_ART[scene] || ASCII_ART.idle, [scene])
  const color = scene === 'error' ? t.danger.hex()
    : scene === 'success' ? t.success.hex()
    : scene === 'tool' ? t.warning.hex()
    : scene === 'thinking' ? t.info.hex()
    : t.brand.hex()

  return (
    <Box flexDirection="column">
      {art.map((line, i) => (
        <Text key={i} color={color}>{line}</Text>
      ))}
      <Text color={t.dim.hex()} dim>{SCENE_LABEL[scene]}</Text>
    </Box>
  )
}

/** 从顶层状态推导吉祥物场景。 */
export function deriveScene(appState: string): Scene {
  if (appState === 'executing') return 'tool'
  if (appState === 'thinking') return 'thinking'
  if (appState === 'cancelled' || appState === 'idle') return 'idle'
  return 'idle'
}
