// ============================================================
// Keybinds 系统测试
// ============================================================

import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert'
import { KeybindManager } from './KeybindManager.mjs'

describe('KeybindManager', () => {
  let manager

  beforeEach(() => {
    manager = new KeybindManager()
  })

  it('应创建管理器', () => {
    assert.ok(manager)
    assert.ok(manager.getKeybinds())
  })

  it('应获取默认快捷键', () => {
    const keybinds = manager.getKeybinds()
    assert.strictEqual(keybinds.leader, 'ctrl+x')
    assert.strictEqual(keybinds.input_submit, 'return')
  })

  it('应设置快捷键', () => {
    manager.setKeybind('test_action', 'ctrl+t')
    assert.strictEqual(manager.getKeybinds().test_action, 'ctrl+t')
  })

  it('应禁用快捷键', () => {
    manager.setKeybind('test_action', 'ctrl+t')
    manager.disableKeybind('test_action')
    assert.strictEqual(manager.getKeybinds().test_action, 'none')
    assert.strictEqual(manager.isDisabled('test_action'), true)
  })

  it('应匹配快捷键', () => {
    manager.setKeybind('test', 'ctrl+a')
    const result = manager.match('test', { key: 'a', ctrl: true, shift: false, alt: false, meta: false })
    assert.strictEqual(result, true)
  })

  it('应匹配多个快捷键组合', () => {
    manager.setKeybind('test', 'ctrl+a,ctrl+b')
    assert.strictEqual(manager.match('test', { key: 'a', ctrl: true, shift: false, alt: false, meta: false }), true)
    assert.strictEqual(manager.match('test', { key: 'b', ctrl: true, shift: false, alt: false, meta: false }), true)
    assert.strictEqual(manager.match('test', { key: 'c', ctrl: true, shift: false, alt: false, meta: false }), false)
  })

  it('应匹配修饰键', () => {
    manager.setKeybind('test', 'shift+ctrl+a')
    assert.strictEqual(manager.match('test', { key: 'a', ctrl: true, shift: true, alt: false, meta: false }), true)
    assert.strictEqual(manager.match('test', { key: 'a', ctrl: true, shift: false, alt: false, meta: false }), false)
  })

  it('应匹配 alt 键', () => {
    manager.setKeybind('test', 'alt+f')
    assert.strictEqual(manager.match('test', { key: 'f', ctrl: false, shift: false, alt: true, meta: false }), true)
  })

  it('应匹配特殊键', () => {
    manager.setKeybind('test', 'return')
    assert.strictEqual(manager.match('test', { key: 'return', ctrl: false, shift: false, alt: false, meta: false }), true)
  })

  it('禁用的快捷键应返?false', () => {
    manager.setKeybind('test', 'none')
    assert.strictEqual(manager.match('test', { key: 'a', ctrl: true, shift: false, alt: false, meta: false }), false)
  })

  it('应处理按键事件', () => {
    manager.setKeybind('custom_action', 'ctrl+shift+z')
    const action = manager.handleKey({ key: 'z', ctrl: true, shift: true, alt: false, meta: false })
    assert.strictEqual(action, 'custom_action')
  })

  it('无匹配时应返?null', () => {
    manager.setKeybind('test', 'ctrl+shift+z')
    const action = manager.handleKey({ key: 'z', ctrl: false, shift: false, alt: false, meta: false })
    assert.strictEqual(action, null)
  })

  it('应获取帮助信', () => {
    const help = manager.getHelp()
    assert.ok(help.includes('Keyboard Shortcuts'))
  })

  it('应触?leader 超时', async () => {
    let timeoutFired = false
    manager.on('leaderTimeout', () => { timeoutFired = true })

    manager.handleKey({ key: 'x', ctrl: true, shift: false, alt: false, meta: false })

    // 等待超时
    await new Promise(resolve => setTimeout(resolve, 2100))
    assert.strictEqual(timeoutFired, true)
  })
})
