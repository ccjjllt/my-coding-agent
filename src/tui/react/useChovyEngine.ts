// ============================================================
// useChovyEngine.ts — React hook：装配 ReactAppShim + TUIRuntime + TUICommandHandler
//
// 这是 React 渲染层与现有 .mjs 运行时层的唯一接缝。
//   - 创建 ReactAppShim（鸭子类型 app）
//   - 用它构造 TUIRuntime（原样复用 .mjs）
//   - 用 runtime 构造 TUICommandHandler
//   - 接通 submit/command/exit 事件
//   - D4：补齐十余个未订阅的 eventBus 事件 → toast 通知
//
// 动态 import .mjs 模块（esbuild bundle 时 packages=external，
// 但这些是项目内 .mjs，会被打进 bundle，所以可用静态 import）。
// 为安全起见用动态 import，避免循环依赖与加载顺序问题。
// ============================================================

import { useEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react'
import type { BridgeState } from './engineBridge'
import { ReactAppShim } from './engineBridge'
import type { Toast } from './types'

// 动态 import 现有运行时层（.mjs，esbuild 会打进 bundle）
// 用 createRequire 风格的动态 import 以避免 TS 对 .mjs 后缀的解析抱怨。
const importRuntime = async () => {
  // @ts-ignore — .mjs 后缀在 bundler 下合法
  const runtimeMod = await import('../runtime/TUIRuntime.mjs')
  // @ts-ignore
  const cmdMod = await import('../commands/TUICommandHandler.mjs')
  return { runtimeMod, cmdMod }
}

export interface EngineController {
  state: BridgeState
  toasts: Toast[]
  /** 当前激活的交互式选择器（model/theme/session/help），无则 null。 */
  picker: { kind: string; resolve: (v: string | null) => void } | null
  /** 用户提交一条 prompt。 */
  submit: (text: string) => void
  /** 用户执行一条斜杠命令（command 已被 InputBox 解析）。 */
  command: (payload: { command: string; args: string }) => void
  /** 用户按了斜杠前缀（由 InputBox 直接处理为 command 事件）。 */
  resolveDialog: (result: string | null) => void
  /** 用户关闭/选择了交互式选择器。 */
  resolvePicker: (value: string | null) => void
  /** 退出。 */
  exit: () => void
  dismissToast: (id: number) => void
}

let toastSeq = 0

export function useChovyEngine(options: {
  cwd: string
  model: string
  provider: { name: string; id?: string } | null
  mode: string
  permissionMode: string
  version: string
}): EngineController {
  // app shim 只创建一次
  const appRef = useRef<ReactAppShim | null>(null)
  if (appRef.current === null) {
    appRef.current = new ReactAppShim({
      cwd: options.cwd,
      model: options.model,
      provider: options.provider,
      mode: options.mode,
      permissionMode: options.permissionMode,
      version: options.version,
    })
  }
  const app = appRef.current

  // runtime/handler 在 effect 里异步创建
  const runtimeRef = useRef<{ runtime: any; handler: any } | null>(null)

  // 用 reducer 跟踪 shim 状态
  const [state, setState] = useState<BridgeState>(() => app.getState())
  const [toasts, setToasts] = useState<Toast[]>([])
  // Phase 4b：交互式选择器覆盖层（model/theme/session/help）
  const [picker, setPicker] = useState<{ kind: string; resolve: (v: string | null) => void } | null>(null)

  const pushToast = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    const id = ++toastSeq
    setToasts((prev) => [...prev.slice(-4), { id, message, kind, createdAt: Date.now() }])
    // 自动消失（info/success 3.5s，warning/danger 6s）
    const ttl = kind === 'warning' || kind === 'danger' ? 6000 : 3500
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, ttl)
  }, [])

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  // 订阅 shim 的 change 事件
  useEffect(() => {
    const onChange = (s: BridgeState) => setState(s)
    app.on('change', onChange)
    return () => { app.off('change', onChange) }
  }, [app])

  // 订阅 openPicker 事件（Phase 4b）
  useEffect(() => {
    const onOpenPicker = (req: { kind: string; resolve: (v: string | null) => void }) => {
      setPicker(req)
    }
    app.on('openPicker', onOpenPicker)
    return () => { app.off('openPicker', onOpenPicker) }
  }, [app])

  /** 用户关闭/选择了 picker；resolve 并清除覆盖层。 */
  const resolvePicker = useCallback((value: string | null) => {
    setPicker((prev) => {
      if (prev) prev.resolve(value)
      return null
    })
  }, [])

  // 装配 runtime + handler + 事件订阅（D4 补齐）
  useEffect(() => {
    let cancelled = false
    const unsubscribers: Array<() => void> = []

    ;(async () => {
      const { runtimeMod, cmdMod } = await importRuntime()
      if (cancelled) return

      const TUIRuntime = runtimeMod.TUIRuntime
      const TUICommandHandler = cmdMod.TUICommandHandler

      const runtime = new TUIRuntime({
        cwd: options.cwd,
        config: { cwd: options.cwd },
        args: {},
        app,
      })
      const handler = new TUICommandHandler(runtime)
      runtimeRef.current = { runtime, handler }

      runtime.startSession()
      app.setSession(runtime.currentSession.id)
      runtime.subscribeRuntimeEvents()
      runtime.updateRuntimeStatus()
      runtime.getEngine()

      // 接通 submit/command/exit
      app.on('submit', ({ text }: { text: string }) => runtime.handleSubmit(text))
      app.on('command', (payload: { command: string; args: string }) => handler.handle(payload))
      app.on('exit', async () => {
        try { await runtime.close() } catch {}
      })

      // ---- D4：补齐十余个未订阅的 eventBus 事件 ----
      const bus = runtime.eventBus
      const subscribe = (type: string, cb: (data: any) => void) => {
        const unsub = bus.subscribe(type, cb)
        unsubscribers.push(unsub)
      }

      subscribe('compact:micro', (d: any) => pushToast(`Micro-compact: ${d?.compacted ?? 0} tool result(s) summarized`, 'info'))
      subscribe('compact:snip', (d: any) => pushToast(`Snip-compact: trimmed ${d?.snipped ?? 0} old turn(s)`, 'info'))
      subscribe('compact:precipitated', () => pushToast('Context precipitated to long-term memory', 'success'))
      subscribe('compact:precipitate:error', () => pushToast('Failed to precipitate memory', 'warning'))
      subscribe('pattern:captured', (d: any) => pushToast(`Captured ${d?.count ?? 0} workflow pattern(s)`, 'info'))
      subscribe('checkpoint:saved', (d: any) => pushToast(`Checkpoint saved (${d?.reason ?? 'turn'})`, 'success'))
      subscribe('checkpoint:error', () => pushToast('Checkpoint save failed', 'warning'))
      subscribe('dream:end', () => pushToast('Dream consolidation complete', 'success'))
      subscribe('dream:error', () => pushToast('Dream consolidation failed', 'warning'))
      subscribe('dream:skip', () => pushToast('Dream skipped', 'info'))
      subscribe('distill:end', () => pushToast('Distill complete', 'success'))
      subscribe('distill:error', () => pushToast('Distill failed', 'warning'))
      subscribe('distill:skip', () => pushToast('Distill skipped', 'info'))
      subscribe('memory:context:invalidated', () => pushToast('Memory context refreshed', 'info'))
      subscribe('memory:context:error', () => pushToast('Memory context load error', 'warning'))
      subscribe('history:error', () => pushToast('History save error', 'warning'))

      // ---- D3：让 TUIRuntime 的 markCancelled 在中断时生效 ----
      // 通过包装 _finishTerminalTurn 不现实（runtime 已构造），
      // 改为监听 eventBus 上没有的路径：handleSubmit 的 aborted 终态
      // 已在 shim 端处理（markCancelled 由 React 渲染层在 tool_event failed:aborted 时触发）。

      app.start()
    })()

    return () => {
      cancelled = true
      for (const unsub of unsubscribers) {
        try { unsub() } catch {}
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = useCallback((text: string) => {
    app.emit('submit', { text })
  }, [app])

  const command = useCallback((payload: { command: string; args: string }) => {
    app.emit('command', payload)
  }, [app])

  const resolveDialog = useCallback((result: string | null) => {
    app.resolveDialog(result)
  }, [app])

  const exit = useCallback(() => {
    app.emit('exit')
  }, [app])

  return useMemo(() => ({
    state,
    toasts,
    picker,
    submit,
    command,
    resolveDialog,
    resolvePicker,
    exit,
    dismissToast,
  }), [state, toasts, picker, submit, command, resolveDialog, resolvePicker, exit, dismissToast])
}
