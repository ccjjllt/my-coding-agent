// ============================================================
// Team Memory（P2.2）— 跨成员共享记忆
//
// 对标 cc-haha 的 team memory：在 <cwd>/.chovy/memory/team/ 下存放跨成员
// 共享的记忆，让多个 agent/worker/sub-agent 复用同一组事实与约定。
//
// 安全：team memory 跨成员共享，写入前过 secretGuard 扫描，防止凭据泄漏。
// 读取时与个人 memory 同源（recallMemories 已递归扫描整个 memory 目录，
// team/ 子目录的 .md 会被自动纳入 manifest）。
// ============================================================

import { join } from 'path'
import { mkdir, readFile, readdir } from 'fs/promises'
import { atomicWriteFile } from './atomicWrite.mjs'
import { withWorkspaceLock } from './workspaceLock.mjs'
import { assertNoSecrets, scanForSecrets } from './secretGuard.mjs'

/** team memory 根目录（相对于项目 .chovy/memory） */
export function teamMemoryDir(memoryDir) {
  return join(memoryDir, 'team')
}

/**
 * 写入一条 team memory（跨成员共享）。
 * 写入前强制 secretGuard 扫描——命中凭据则拒绝写入。
 *
 * @param {object} params
 * @param {string} params.memoryDir - .chovy/memory 目录
 * @param {string} params.name - 记忆文件名（不含扩展名，会加 .md）
 * @param {string} params.description - frontmatter description
 * @param {string} params.type - frontmatter type（fact/rule/decision/...）
 * @param {string} params.content - 记忆正文
 * @param {string} [params.source='team'] - frontmatter source
 * @returns {Promise<{path: string, safe: boolean, findings?: object}>}
 * @throws {Error} 检测到敏感信息时抛 SECRET_DETECTED
 */
export async function writeTeamMemory({ memoryDir, name, description, type, content, source = 'team' }) {
  const teamDir = teamMemoryDir(memoryDir)
  const lockDir = join(teamDir, '.lock')

  // 先扫描内容（无锁，快速失败）
  const scan = scanForSecrets(content)
  if (!scan.safe) {
    const err = new Error(`Refused team memory write: detected potential secrets (${scan.findings.map(f => f.type).join(', ')}).`)
    err.code = 'SECRET_DETECTED'
    err.findings = scan.findings
    throw err
  }

  // 也扫描 description（可能含凭据）
  assertNoSecrets(description, 'team memory description')

  // 净化文件名：只允许 \w 和 -，移除 . / \ 等（防止 .. 路径遍历；扩展名自动加 .md）
  const safeName = String(name || 'unnamed').replace(/[^\w-]/g, '_').replace(/_{2,}/g, '_')
  const filePath = join(teamDir, `${safeName}.md`)

  await withWorkspaceLock(lockDir, async () => {
    await mkdir(teamDir, { recursive: true })
    const fm = [
      '---',
      `description: ${String(description || '').replace(/\n/g, ' ')}`,
      `type: ${type || 'fact'}`,
      `source: ${source}`,
      `shared: team`,
      '---',
      '',
      content,
    ].join('\n')
    await atomicWriteFile(filePath, fm, 'utf-8')
  })

  return { path: filePath, safe: true }
}

/**
 * 列出所有 team memory 文件（相对路径）。
 * 读取由 recallMemories 统一处理（它递归扫描整个 memory 目录）。
 */
export async function listTeamMemory(memoryDir) {
  const teamDir = teamMemoryDir(memoryDir)
  let entries
  try {
    entries = await readdir(teamDir, { withFileTypes: true })
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
  const files = []
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith('.md')) files.push(`team/${e.name}`)
  }
  return files.sort()
}

/**
 * 读取一条 team memory（含 frontmatter）。
 */
export async function readTeamMemory(memoryDir, name) {
  const safeName = String(name || '').replace(/[^\w-]/g, '_').replace(/_{2,}/g, '_')
  const filePath = join(teamMemoryDir(memoryDir), `${safeName}.md`)
  try {
    return await readFile(filePath, 'utf-8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}
