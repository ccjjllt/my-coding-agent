import { Box, Text } from 'ink'
import type { SidebarItem, SidebarSection } from '../types'
import { getTheme } from '../theme'
import { truncateSidebarValue } from '../sidebar'

function toneColor(tone: SidebarItem['tone'], t: ReturnType<typeof getTheme>): string {
  if (tone === 'info') return t.info.hex()
  if (tone === 'success') return t.success.hex()
  if (tone === 'warning') return t.warning.hex()
  if (tone === 'danger') return t.danger.hex()
  if (tone === 'muted') return t.dim.hex()
  return t.text.hex()
}

export function SidebarPanel({
  sections,
  width,
}: {
  sections: SidebarSection[]
  width: number
}) {
  const t = getTheme()
  if (!sections.length || width < 24) return null

  const labelWidth = Math.min(12, Math.max(8, Math.floor(width * 0.36)))
  const valueWidth = Math.max(10, width - labelWidth - 5)

  return (
    <Box flexDirection="column" width={width} marginLeft={2} paddingLeft={1}>
      {sections.map((section, sectionIndex) => (
        <Box key={section.id || section.title} flexDirection="column" marginTop={sectionIndex ? 1 : 0}>
          <Text color={t.brand.hex()} bold>{truncateSidebarValue(section.title, width - 4)}</Text>
          {section.items.map((item, index) => (
            <Box key={`${item.label}:${index}`} width={Math.max(1, width - 4)}>
              <Box width={labelWidth}>
                <Text color={t.dim.hex()}>{truncateSidebarValue(item.label, labelWidth - 1)}</Text>
              </Box>
              <Text color={toneColor(item.tone, t)}>{truncateSidebarValue(item.value, valueWidth)}</Text>
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  )
}
