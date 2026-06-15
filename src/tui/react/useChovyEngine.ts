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
  // @ts-ignore
  const providerMod = await import('../../services/providers.mjs')
  return { runtimeMod, cmdMod, providerMod }
}

export interface PickerModelOption {
  label: string
  value: string
  providerKey: string
  providerName: string
  model: string
  protocol: string
  ready: boolean
  current: boolean
}

export interface PickerSessionOption {
  id: string
  title: string
  updatedAt: string
  current: boolean
}

export interface PickerState {
  kind: string
  resolve: (v: string | null) => void
  options?: Array<PickerModelOption | PickerSessionOption>
}

function isConfiguredProvider(provider: any) {
  return Boolean(provider?.options?.apiKey || provider?.apiKey || (provider?.apiKeyEnv && process.env[provider.apiKeyEnv]))
}

function formatSessionUpdatedAt(value: unknown) {
  const stamp = typeof value === 'number' ? value : Number(value || 0)
  if (!Number.isFinite(stamp) || stamp <= 0) return '-'
  return new Date(stamp).toLocaleString()
}

export function buildModelPickerOptions(runtime: any, providers: Record<string, any> = {}): PickerModelOption[] {
  const currentProvider = String(runtime?.resolved?.providerKey || '')
  const currentModel = String(runtime?.resolved?.model || '')
  const disabled = new Set(Array.isArray(runtime?.config?.disabled_providers) ? runtime.config.disabled_providers : [])
  const enabled = Array.isArray(runtime?.config?.enabled_providers) && runtime.config.enabled_providers.length > 0
    ? new Set(runtime.config.enabled_providers)
    : null
  const options: PickerModelOption[] = []

  for (const [providerKey, provider] of Object.entries(providers || {})) {
    if (!provider || disabled.has(providerKey) || (enabled && !enabled.has(providerKey))) continue
    const models = Array.isArray((provider as any).models) && (provider as any).models.length > 0
      ? (provider as any).models
      : [(provider as any).defaultModel].filter(Boolean)
    for (const model of models) {
      const modelName = String(model)
      options.push({
        label: `${(provider as any).name || providerKey} / ${modelName}`,
        value: `${providerKey}/${modelName}`,
        providerKey,
        providerName: (provider as any).name || providerKey,
        model: modelName,
        protocol: (provider as any).protocol || 'unknown',
        ready: isConfiguredProvider(provider),
        current: providerKey === currentProvider && modelName === currentModel,
      })
    }
  }

  return options.sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1
    if (a.ready !== b.ready) return a.ready ? -1 : 1
    return a.label.localeCompare(b.label)
  })
}

export function buildSessionPickerOptions(runtime: any): PickerSessionOption[] {
  const currentId = String(runtime?.currentSession?.id || '')
  const sessions = runtime?.sessionBridge?.list?.(30) || []
  return sessions.map((session: any) => ({
    id: String(session.id || ''),
    title: String(session.title || 'Untitled session'),
    updatedAt: formatSessionUpdatedAt(session?.time?.updated ?? session?.updatedAt ?? session?.updated_at),
    current: String(session.id || '') === currentId,
  })).filter((session: PickerSessionOption) => session.id)
}

export interface EngineController {
  state: BridgeState
  toasts: Toast[]
  /** 当前激活的交互式选择器（model/theme/session/help），无则 null。 */
  picker: PickerState | null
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
  /** 设置消息历史窗口滚动偏移。 */
  setScrollOffset: (offset: number) => void
  dismissToast: (id: number) => void
}

let toastSeq = 0

export function useChovyEngine(options: {
  cwd: string
  model: string
  provider: { name: string; id?: string } | null
  resolved?: unknown
  config?: Record<string, unknown>
  args?: Record<string, unknown>
  mode: string
  permissionMode: string
  version: string
  onAppendPrompt?: (text: string, options: { submit?: boolean }) => string | void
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
      onAppendPrompt: options.onAppendPrompt,
    })
  }
  const app = appRef.current
  app.onAppendPrompt = options.onAppendPrompt

  // runtime/handler 在 effect 里异步创建
  const runtimeRef = useRef<{ runtime: any; handler: any; providers?: Record<string, any> } | null>(null)

  // 用 reducer 跟踪 shim 状态
  const [state, setState] = useState<BridgeState>(() => app.getState())
  const [toasts, setToasts] = useState<Toast[]>([])
  // Phase 4b：交互式选择器覆盖层（model/theme/session/help）
  const [picker, setPicker] = useState<PickerState | null>(null)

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
      const runtime = runtimeRef.current?.runtime
      const providers = runtimeRef.current?.providers || {}
      const next: PickerState = { kind: req.kind, resolve: req.resolve }
      if (req.kind === 'model') next.options = buildModelPickerOptions(runtime, providers)
      if (req.kind === 'session') next.options = buildSessionPickerOptions(runtime)
      setPicker(next)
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
      const { runtimeMod, cmdMod, providerMod } = await importRuntime()
      if (cancelled) return

      const TUIRuntime = runtimeMod.TUIRuntime
      const TUICommandHandler = cmdMod.TUICommandHandler

      const runtimeConfig = {
        ...(options.config || {}),
        cwd: options.cwd,
        model: (options.config?.model as string | undefined) || options.model,
        default_agent: (options.config?.default_agent as string | undefined) || options.mode,
        permissionMode: (options.config?.permissionMode as string | undefined) || options.permissionMode,
      }
      const runtimeArgs = {
        ...(options.args || {}),
        cwd: options.cwd,
        model: (options.args?.model as string | undefined) || options.model,
        mode: (options.args?.mode as string | undefined) || options.mode,
        permission: (options.args?.permission as string | undefined) || options.permissionMode,
      }

      const runtime = new TUIRuntime({
        cwd: options.cwd,
        config: runtimeConfig,
        args: runtimeArgs,
        app,
        resolved: options.resolved,
      })
      const handler = new TUICommandHandler(runtime)
      runtimeRef.current = { runtime, handler, providers: providerMod.PROVIDERS || {} }

      runtime.startSession()
      app.setSession(runtime.currentSession.id)
      runtime.subscribeRuntimeEvents()
      runtime.updateRuntimeStatus()
      runtime.getEngine()

      // 接通 submit/command/exit
      const onSubmit = ({ text }: { text: string }) => runtime.handleSubmit(text)
      const onCommand = (payload: { command: string; args: string }) => handler.handle(payload)
      const onExit = async () => {
        try { await runtime.close() } catch {}
      }
      app.on('submit', onSubmit)
      app.on('command', onCommand)
      app.on('exit', onExit)
      unsubscribers.push(() => app.off('submit', onSubmit))
      unsubscribers.push(() => app.off('command', onCommand))
      unsubscribers.push(() => app.off('exit', onExit))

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
      const pluginSummary = await runtime.pluginRuntime?.load?.()
      if (cancelled) return
      if (pluginSummary) {
        for (const section of runtime.pluginRuntime.buildSidebarSections(pluginSummary)) {
          app.appendSidebarSection?.(section)
        }
        if (pluginSummary.errors?.length) pushToast('Plugin runtime loaded with warnings', 'warning')
      }
      await runtime.startControlServer?.()
    })()

    return () => {
      cancelled = true
      for (const unsub of unsubscribers) {
        try { unsub() } catch {}
      }
      const runtime = runtimeRef.current?.runtime
      if (runtime) void runtime.close?.()
      runtimeRef.current = null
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

  const setScrollOffset = useCallback((offset: number) => {
    app.setScrollOffset(offset)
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
    setScrollOffset,
    dismissToast,
  }), [state, toasts, picker, submit, command, resolveDialog, resolvePicker, exit, setScrollOffset, dismissToast])
}
