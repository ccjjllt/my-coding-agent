import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readChovyProjectInstructions, buildEffectiveSystemPrompt } from './builder.mjs'

describe('buildEffectiveSystemPrompt 5-layer cascade (P1.2: 生产路径单一真相源)', () => {
  const baseTools = [{ name: 'Bash', description: 'Run shell commands', isReadOnly: () => false, isDestructive: () => false }]

  it('Layer 0: overrideSystemPrompt 完全覆盖，忽略其它层', () => {
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      overrideSystemPrompt: 'OVERRIDE-ONLY',
      coordinatorPrompt: 'should be ignored',
      customSystemPrompt: 'also ignored',
    })
    assert.equal(prompt, 'OVERRIDE-ONLY')
  })

  it('Layer 1: coordinatorPrompt 走 buildCoordinatorPrompt，不进入 default', () => {
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      coordinatorPrompt: 'team-context-here',
      memoryContext: 'should not appear',
    })
    // coordinator 模板内容 + team context
    assert.match(prompt, /Coordinator Agent/)
    assert.match(prompt, /team-context-here/)
    assert.doesNotMatch(prompt, /should not appear/)
  })

  it('Layer 2: agentPrompt 走 buildAgentPrompt', () => {
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      agentPrompt: 'YOUR-TASK-INSTRUCTIONS',
    })
    assert.match(prompt, /YOUR-TASK-INSTRUCTIONS/)
    assert.match(prompt, /Available Tools/)
  })

  it('Layer 3+4: customSystemPrompt 拼接 default prompt', () => {
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      customSystemPrompt: 'CUSTOM-PREFIX',
    })
    assert.match(prompt, /CUSTOM-PREFIX/)
    assert.match(prompt, /---/) // 分隔符
  })

  it('P1.2 富选项透传：memoryContext/projectInstructions/gitStatus 出现在 default prompt', () => {
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      memoryContext: 'MEMORY-BLOCK-XYZ',
      projectInstructions: 'PROJECT-INSTRUCTIONS-ABC',
      gitStatus: { branch: 'main', status: 'M file.mjs', log: 'abc123 commit' },
      modelInfo: 'Model: test-model',
    })
    assert.match(prompt, /MEMORY-BLOCK-XYZ/)
    assert.match(prompt, /PROJECT-INSTRUCTIONS-ABC/)
    assert.match(prompt, /Branch: main/)
    assert.match(prompt, /test-model/)
  })

  it('P1.2 富选项在 coordinator/override 层不泄漏到 default（隔离正确）', () => {
    // override 层应完全不包含 default 富选项
    const prompt = buildEffectiveSystemPrompt({
      tools: baseTools,
      overrideSystemPrompt: 'PURE-OVERRIDE',
      memoryContext: 'SECRET-MEMORY',
    })
    assert.equal(prompt, 'PURE-OVERRIDE')
    assert.doesNotMatch(prompt, /SECRET-MEMORY/)
  })
})

describe('system prompt project instruction loading', () => {
  it('returns empty context when project instruction files are genuinely missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-missing-'))
    try {
      assert.equal(await readChovyProjectInstructions(root), '')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('surfaces non-missing AGENTS.md read failures with path diagnostics', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-failure-'))
    const agentsPath = join(root, 'AGENTS.md')
    await mkdir(agentsPath)

    try {
      await assert.rejects(
        () => readChovyProjectInstructions(root),
        (err) => {
          assert.match(err.message, /Failed to read project instructions/)
          assert.match(err.message, /AGENTS\.md/)
          assert.ok(err.cause)
          return true
        },
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('collects root and nested AGENTS.md context when both are readable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-readable-'))
    try {
      await writeFile(join(root, 'AGENTS.md'), 'root rules\n', 'utf-8')
      await mkdir(join(root, '.chovy'), { recursive: true })
      await writeFile(join(root, '.chovy', 'AGENTS.md'), 'nested rules\n', 'utf-8')

      const context = await readChovyProjectInstructions(root)

      assert.match(context, /root rules/)
      assert.match(context, /nested rules/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('ignores unrelated legacy-named project instruction files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'chovy-instructions-legacy-'))
    try {
      await writeFile(join(root, 'LEGACY.md'), 'legacy root rules\n', 'utf-8')

      const context = await readChovyProjectInstructions(root)

      assert.equal(context, '')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
