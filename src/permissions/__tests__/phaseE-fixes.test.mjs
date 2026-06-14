// ============================================================
// Phase E 修复验证测试 — 全局加固
// 覆盖 E2（mergeAgentDef 去重）/E3（feature flags 清理）/E4（权限别名）
// ============================================================

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { permissionModeFromString } from '../PermissionMode.mjs'
import { feature, setFeature, FEATURE_FLAGS } from '../../tools/index.mjs'
import { mergeAgentDef } from '../../agents/agentToolUtils.mjs'

// ---------- E2：mergeAgentDef 去重后仍正确工作 ----------

test('E2: mergeAgentDef from agentToolUtils merges correctly', () => {
  const base = { agentType: 'general-purpose', tools: ['*'], whenToUse: 'base', getSystemPrompt: () => 'base' }
  const override = { hasPrompt: true, getSystemPrompt: () => 'override', tools: ['FileRead'], disallowedTools: ['Bash'] }
  const merged = mergeAgentDef(base, override)
  assert.equal(merged.agentType, 'general-purpose')
  assert.equal(merged.whenToUse, 'base')
  assert.deepEqual(merged.tools, ['FileRead'])
  assert.deepEqual(merged.disallowedTools, ['Bash'])
  assert.equal(merged.getSystemPrompt(), 'override')
})

test('E2: mergeAgentDef handles null inputs', () => {
  assert.equal(mergeAgentDef(null, { a: 1 }).a, 1)
  assert.equal(mergeAgentDef({ a: 1 }, null).a, 1)
})

// ---------- E3：feature flags 清理 ----------

test('E3: FEATURE_FLAGS is empty (unused scaffolding removed)', () => {
  assert.equal(Object.keys(FEATURE_FLAGS).length, 0, 'no dormant flags should remain')
})

test('E3: feature() returns false for any flag', () => {
  assert.equal(feature('COORDINATOR_MODE'), false)
  assert.equal(feature('anything'), false)
})

test('E3: setFeature only sets existing flags (no-op for unknown)', () => {
  setFeature('NEW_FLAG', true)
  assert.equal(feature('NEW_FLAG'), false, 'unknown flag should not be settable')
})

// ---------- E4：权限模式别名 ----------

test('E4: yolo alias maps to bypassPermissions', () => {
  assert.equal(permissionModeFromString('yolo'), 'bypassPermissions')
})

test('E4: no-ask and dont-ask-me map to dontAsk', () => {
  assert.equal(permissionModeFromString('no-ask'), 'dontAsk')
  assert.equal(permissionModeFromString('dont-ask-me'), 'dontAsk')
})

test('E4: existing aliases still work', () => {
  assert.equal(permissionModeFromString('bypass'), 'bypassPermissions')
  assert.equal(permissionModeFromString('accept'), 'acceptEdits')
  assert.equal(permissionModeFromString('dont-ask'), 'dontAsk')
})

test('E4: canonical modes pass through', () => {
  for (const mode of ['default', 'plan', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk']) {
    assert.equal(permissionModeFromString(mode), mode)
  }
})
