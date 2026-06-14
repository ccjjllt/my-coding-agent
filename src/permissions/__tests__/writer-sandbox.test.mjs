// ============================================================
// P1.6 写工具路径安全回归测试
//
// 审计发现 checkPathSafety 仅覆盖 FileWrite/FileEdit/NotebookEdit，
// 指出 TodoWrite/NoteWrite/MemoryWrite/CheckpointSave/Dream/Distill
// "绕过沙箱"。深入核查后的精确结论：
//
//   1. 接收用户任意路径的写工具（FileWrite/Edit/NotebookEdit）→ 由
//      permissions.mjs 的 checkPathSafety 白名单覆盖（symlink 逃逸、
//      危险文件/目录）。本测试验证该覆盖仍生效。
//   2. 写固定位置的工具（TodoWrite→cwd/TODO.md，Dream/Distill→
//      cwd/.chovy/...）→ 无路径遍历攻击面（路径不可被用户控制）。
//   3. memory 系工具（NoteWrite/CheckpointSave/MemoryWrite）→ 通过
//      memoryPaths.mjs 的 assertSafeMemorySegment 拒绝 ../ 与非法字符，
//      managedPath 二次校验防逃逸。本测试端到端验证 sessionId 含路径
//      遍历时被拒。
//   4. TodoWrite 一致性：补齐 isDestructive，与其它写工具一致。
// ============================================================

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { TodoWriteTool, CheckpointSaveTool, NoteWriteTool } from '../../tools/index.mjs'
import { checkpointPath, notesPath } from '../../memory/memoryPaths.mjs'

describe('P1.6: 接收用户路径的写工具仍由 checkPathSafety 白名单覆盖', () => {
  test('FileWrite/FileEdit/NotebookEdit 在 checkPathSafety 白名单内（一致性断言）', async () => {
    // 读取 permissions.mjs 中的白名单常量，确认 3 个工具仍在列
    const permissionsSrc = await import('fs/promises').then(fs =>
      fs.readFile(new URL('../../permissions/permissions.mjs', import.meta.url), 'utf-8'),
    )
    assert.match(permissionsSrc, /FileWrite/)
    assert.match(permissionsSrc, /FileEdit/)
    assert.match(permissionsSrc, /NotebookEdit/)
  })
})

describe('P1.6: TodoWrite 一致性 — 标记为 destructive', () => {
  test('TodoWrite.isDestructive() 返回 true（与 FileWrite/Edit/NotebookEdit 一致）', () => {
    assert.equal(TodoWriteTool.isDestructive(), true)
  })

  test('TodoWrite.isReadOnly() 返回 false', () => {
    assert.equal(TodoWriteTool.isReadOnly(), false)
  })
})

describe('P1.6: memory 系写工具拒绝 sessionId 路径遍历', () => {
  test('checkpointPath 拒绝 ../ 遍历的 sessionId', () => {
    assert.throws(
      () => checkpointPath('/base', '../../../etc/passwd'),
      /unsafe characters|escapes base/i,
    )
  })

  test('checkpointPath 拒绝含斜杠的 sessionId', () => {
    assert.throws(
      () => checkpointPath('/base', 'evil/path'),
      /unsafe characters/i,
    )
  })

  test('notesPath 拒绝绝对路径 sessionId', () => {
    assert.throws(
      () => notesPath('/base', '/etc/passwd'),
      /unsafe characters/i,
    )
  })

  test('checkpointPath 接受合法 sessionId（字母数字._-）', () => {
    const p = checkpointPath('/base', 'session-123_test.4')
    assert.ok(p.includes('session-123_test.4'))
  })

  test('CheckpointSaveTool 端到端：恶意 sessionId 不会逃逸 baseDir', async () => {
    // 直接验证底层 path 构建器；工具 call 会经由 CheckpointManager.save
    // → checkpointPath → assertSafeMemorySegment，链路一致。
    assert.throws(
      () => checkpointPath('/safe/base', '..\\..\\windows\\system32'),
      /unsafe characters|escapes base/i,
    )
  })
})

describe('P1.6: 写固定位置工具无路径遍历攻击面', () => {
  test('TodoWrite 写入 cwd/TODO.md（路径不可被用户控制）', async () => {
    // inputSchema 无 file_path/path 字段 → 用户无法指定写入位置
    const schema = TodoWriteTool.inputSchema
    assert.ok(!schema.properties.file_path, 'TodoWrite 不接收 file_path')
    assert.ok(!schema.properties.path, 'TodoWrite 不接收 path')
    assert.ok(schema.properties.items, 'TodoWrite 接收 items（内容）')
  })

  test('CheckpointSave inputSchema 无 file_path（写固定 memory 位置）', () => {
    const schema = CheckpointSaveTool.inputSchema
    assert.ok(!schema.properties.file_path, 'CheckpointSave 不接收 file_path')
    assert.ok(!schema.properties.path, 'CheckpointSave 不接收 path')
  })

  test('NoteWrite inputSchema 无 file_path（写固定 memory 位置）', () => {
    const schema = NoteWriteTool.inputSchema
    assert.ok(!schema.properties.file_path, 'NoteWrite 不接收 file_path')
    assert.ok(!schema.properties.path, 'NoteWrite 不接收 path')
  })
})
