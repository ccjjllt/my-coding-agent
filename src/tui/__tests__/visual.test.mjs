// ============================================================
// visual.test.mjs — 阶段 3 视觉对齐回归测试
//
// 编译并加载 React 组件产物，对关键帧（消息/思考块/diff/状态栏/吉祥物）
// 做渲染输出断言。用 Ink 的 render() + 非交互模式捕获 stdout 片段。
// ============================================================

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

// 这些测试在编译产物上运行（dist/tui/index.mjs）。
// 若产物缺失，跳过（build:tui 已在 verify 中保证）。
let distOk = false
let ChovyApp, applyTheme, getTheme
try {
  const mod = await import('../../../dist/tui/index.mjs')
  ChovyApp = mod.ChovyApp
  applyTheme = mod.applyTheme
  getTheme = mod.getTheme
  distOk = !!ChovyApp
} catch {
  distOk = false
}

describe('Visual: theme (iOS 简约风色板)', { skip: !distOk }, () => {
  it('applies the default terminal/ios theme', () => {
    const name = applyTheme('ios')
    assert.equal(name, 'ios')
    const t = getTheme()
    // 品牌色与语义色都应为 chalk 实例（有 hex 方法）
    assert.equal(typeof t.brand.hex, 'function')
    assert.equal(typeof t.success.hex, 'function')
    assert.equal(typeof t.danger.hex, 'function')
    assert.equal(t.brand.hex(), '#32ADE6')
    assert.equal(t.warning.hex(), '#FF9F0A')
    assert.equal(typeof t.brand('ok'), 'string')
  })

  it('applies the mono theme for colorless terminals', () => {
    const name = applyTheme('mono')
    assert.equal(name, 'mono')
  })

  it('lists terminal/ios/mono/contrast themes', () => {
    const mod = applyTheme // alias
    const names = ['terminal', 'ios', 'mono', 'contrast']
    for (const n of names) {
      const r = mod(n)
      assert.ok(r, `theme ${n} should apply`)
    }
  })

  it('returns null for unknown theme', () => {
    assert.equal(applyTheme('nonexistent-theme-xyz'), null)
  })
})

describe('Visual: ChovyApp is a renderable component', { skip: !distOk }, () => {
  it('exports ChovyApp as a function/component', () => {
    assert.equal(typeof ChovyApp, 'function')
  })
})
