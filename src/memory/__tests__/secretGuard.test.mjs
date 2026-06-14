// ============================================================
// P2.2 secretGuard + teamMemory 测试
// ============================================================

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { scanForSecrets, assertNoSecrets } from '../secretGuard.mjs'
import { writeTeamMemory, listTeamMemory, readTeamMemory, teamMemoryDir } from '../teamMemory.mjs'

// ---------- secretGuard ----------

describe('P2.2 secretGuard: scanForSecrets 检测', () => {
  test('安全内容返回 safe:true', () => {
    assert.equal(scanForSecrets('Use ESM modules for all new files.').safe, true)
    assert.equal(scanForSecrets('The project uses SQLite with FTS5.').safe, true)
    assert.equal(scanForSecrets('').safe, true)
    assert.equal(scanForSecrets(null).safe, true)
  })

  test('环境变量赋值（API_KEY=...）被检测', () => {
    const r = scanForSecrets('ANTHROPIC_API_KEY=sk-abc123def456')
    assert.equal(r.safe, false)
    assert.ok(r.findings.some(f => f.type === 'env-credential' || f.type === 'credential-prefix'))
  })

  test('OpenAI/Anthropic key 前缀（sk-）被检测', () => {
    const r = scanForSecrets('the key is sk-abcdefghijklmnopqrstuvwxyz123456')
    assert.equal(r.safe, false)
    assert.ok(r.findings.some(f => f.type === 'credential-prefix'))
  })

  test('AWS access key（AKIA...）被检测', () => {
    const r = scanForSecrets('AWS key: AKIAIOSFODNN7EXAMPLE')
    assert.equal(r.safe, false)
  })

  test('GitHub PAT（ghp_...）被检测', () => {
    const r = scanForSecrets('token: ghp_1234567890abcdefghijklmnopqrstuvwxyz')
    assert.equal(r.safe, false)
  })

  test('私钥标记被检测', () => {
    const r = scanForSecrets('-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA...')
    assert.equal(r.safe, false)
    assert.ok(r.findings.some(f => f.type === 'private-key'))
  })

  test('高熵随机 token 被检测', () => {
    // 64 字符的 base64-like 高熵串
    const token = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3BxcnN0dXY'
    const r = scanForSecrets(`auth: ${token}`)
    assert.equal(r.safe, false)
    assert.ok(r.findings.some(f => f.type === 'high-entropy-token'))
  })

  test('普通文件路径/hash 不被误报', () => {
    // SHA256 commit hash（64 hex）不应触发高熵（太规律）
    assert.equal(scanForSecrets('commit abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789').safe, true)
    // 普通文件路径
    assert.equal(scanForSecrets('see src/query/QueryEngine.mjs for details').safe, true)
  })

  test('密码变量名被检测', () => {
    const r = scanForSecrets('DB_PASSWORD=hunter2passwordextra')
    assert.equal(r.safe, false)
  })
})

describe('P2.2 secretGuard: assertNoSecrets', () => {
  test('安全内容不抛错', () => {
    assert.doesNotThrow(() => assertNoSecrets('safe content here'))
  })

  test('敏感内容抛 SECRET_DETECTED', () => {
    assert.throws(
      () => assertNoSecrets('ANTHROPIC_API_KEY=sk-realsupersecretkey1234567890abcd'),
      (err) => {
        assert.equal(err.code, 'SECRET_DETECTED')
        assert.ok(err.findings?.length > 0)
        return true
      },
    )
  })
})

// ---------- teamMemory ----------

describe('P2.2 teamMemory: 写入与读取', () => {
  let dir
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'team-mem-'))
  })
  afterEach(() => {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  test('writeTeamMemory 成功写入安全内容', async () => {
    const result = await writeTeamMemory({
      memoryDir: dir,
      name: 'conventions',
      description: 'Project coding conventions',
      type: 'rule',
      content: 'All source files use .mjs extension. Chinese comments allowed.',
    })
    assert.ok(result.path.endsWith('conventions.md'))
    assert.equal(result.safe, true)
  })

  test('writeTeamMemory 拒绝含凭据的内容', async () => {
    await assert.rejects(
      () => writeTeamMemory({
        memoryDir: dir,
        name: 'secrets',
        description: 'credentials',
        type: 'fact',
        content: 'ANTHROPIC_API_KEY=sk-realsupersecretkey1234567890abcd',
      }),
      (err) => {
        assert.equal(err.code, 'SECRET_DETECTED')
        return true
      },
    )
  })

  test('writeTeamMemory 拒绝含凭据的 description', async () => {
    await assert.rejects(
      () => writeTeamMemory({
        memoryDir: dir,
        name: 'bad-desc',
        description: 'token: ghp_1234567890abcdefghijklmnopqrstuvwxyz',
        type: 'fact',
        content: 'safe content',
      }),
      (err) => {
        // assertNoSecrets 抛 SECRET_DETECTED code，message 含 'potential secrets'
        assert.equal(err.code, 'SECRET_DETECTED')
        assert.match(err.message, /potential secrets/i)
        return true
      },
    )
  })

  test('writeTeamMemory + readTeamMemory 往返一致', async () => {
    await writeTeamMemory({
      memoryDir: dir,
      name: 'architecture',
      description: 'System architecture',
      type: 'fact',
      content: 'QueryEngine is the primary loop.',
    })
    const content = await readTeamMemory(dir, 'architecture')
    assert.ok(content.includes('QueryEngine is the primary loop.'))
    assert.ok(content.includes('description: System architecture'))
    assert.ok(content.includes('source: team'))
    assert.ok(content.includes('shared: team'))
  })

  test('listTeamMemory 列出已写入的 team 记忆', async () => {
    await writeTeamMemory({ memoryDir: dir, name: 'a', description: 'a', type: 'fact', content: 'a' })
    await writeTeamMemory({ memoryDir: dir, name: 'b', description: 'b', type: 'fact', content: 'b' })
    const list = await listTeamMemory(dir)
    assert.ok(list.includes('team/a.md'))
    assert.ok(list.includes('team/b.md'))
    assert.equal(list.length, 2)
  })

  test('listTeamMemory 目录不存在时返回空数组', async () => {
    const list = await listTeamMemory(join(dir, 'nonexistent'))
    assert.deepEqual(list, [])
  })

  test('readTeamMemory 文件不存在时返回 null', async () => {
    const content = await readTeamMemory(dir, 'nope')
    assert.equal(content, null)
  })

  test('teamMemoryDir 路径正确', () => {
    assert.ok(teamMemoryDir(dir).endsWith(join('team')) || teamMemoryDir(dir).includes('team'))
  })

  test('文件名含非法字符时被净化（防路径遍历）', async () => {
    const result = await writeTeamMemory({
      memoryDir: dir,
      name: '../escape',
      description: 'test',
      type: 'fact',
      content: 'safe',
    })
    // 非法字符被替换为 _，不应逃出 team 目录
    assert.ok(!result.path.includes('..'))
  })
})
