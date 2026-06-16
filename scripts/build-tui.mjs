#!/usr/bin/env node
// ============================================================
// build-tui.mjs — esbuild 打包器：把 src/tui/react/ 下的 TSX 组件
// 编译成纯 ESM .mjs 产物，供 bin/tui.mjs 加载。
//
// 设计目标（遵守 chovy 的发布约束）：
//   - 无运行时编译：发布产物只含 .mjs，esbuild 仅作 dev/build 依赖。
//   - 纯 ESM：format=esm，platform=node，target=es2022，packages=external（依赖不打进 bundle）。
//   - JSX 自动运行时（react/jsx-runtime），TSX 源码用 jsx 语法。
//   - 产物入口：dist/tui/tui.mjs，bin/tui.mjs 从这里加载。
// ============================================================

import { build, context } from 'esbuild'
import { mkdir, rm } from 'fs/promises'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const entry = resolve(root, 'src', 'tui', 'react', 'index.tsx')
const outdir = resolve(root, 'dist', 'tui')
const watch = process.argv.includes('--watch')
const quiet = process.argv.includes('--quiet')

const commonOptions = {
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  // 依赖保持 external：react/ink/chalk 等从 node_modules 解析，不打进产物。
  packages: 'external',
  sourcemap: false,
  jsx: 'automatic',
  logLevel: quiet ? 'silent' : 'info',
  // .mjs/.mjs 入口需要明确 loader：tsx/ts 走默认 ts loader，.mjs 走 js。
  entryPoints: [entry],
  outdir,
  outExtension: { '.js': '.mjs' },
  // 保留文件名作为产物文件名（entry → dist/tui/tui.mjs）
  entryNames: '[name]',
  banner: {
    js: '// Built by esbuild from src/tui/react/*.tsx — do not edit. See scripts/build-tui.mjs',
  },
}

async function main() {
  // 清理旧产物，避免删除文件后残留
  await rm(outdir, { recursive: true, force: true })
  await mkdir(outdir, { recursive: true })

  if (watch) {
    const ctx = await context(commonOptions)
    await ctx.watch()
    if (!quiet) console.log('[build-tui] watching src/tui/react/ for changes...')
  } else {
    const t0 = Date.now()
    const result = await build(commonOptions)
    const ms = Date.now() - t0
    const outputs = result.outputFiles?.length ?? result.metafile?.outputs ? Object.keys(result.metafile.outputs).length : 1
    if (!quiet) console.log(`[build-tui] built in ${ms}ms (${outputs} output(s)) → ${outdir}`)
  }
}

main().catch((err) => {
  console.error('[build-tui] failed:', err)
  process.exit(1)
})
