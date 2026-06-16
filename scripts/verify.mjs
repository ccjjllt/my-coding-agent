#!/usr/bin/env node

import { spawn } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { dirname, join } from 'path'
import { TextDecoder } from 'util'

function npmCommand(args) {
  const npmCli = process.env.npm_execpath
  if (npmCli && existsSync(npmCli)) return [process.execPath, [npmCli, ...args]]

  const bundledCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (existsSync(bundledCli)) return [process.execPath, [bundledCli, ...args]]

  return [process.platform === 'win32' ? 'npm.cmd' : 'npm', args]
}

const [npmTestExecutable, npmTestArgs] = npmCommand(['test'])
const [npmAuditExecutable, npmAuditArgs] = npmCommand(['audit', '--audit-level=moderate'])
const [npmPackExecutable, npmPackArgs] = npmCommand(['pack', '--dry-run', '--json'])
const FORBIDDEN_PACKAGE_PATHS = [
  /^\.env(?:$|\.)/,
  /^\.git(?:\/|$)/,
  /^docs\/audits(?:\/|$)/,
  /^docs\/tui-audit(?:\/|$)/,
  /^docs\/compose(?:\/|$)/,
  /^docs\/design-history(?:\/|$)/,
  /^docs\/external-audits(?:\/|$)/,
  /^node_modules\//,
  /^package-lock\.json$/,
  /^scripts\/legacy\//,
  /^src\/.*\.test\.mjs$/,
  /^src\/.*\/__tests__\//,
  /^src\/tui-legacy\//,
  /^tui-test-out\.txt$/,
  /^tui_npm_err\.log$/,
]
const REQUIRED_PACKAGE_PATHS = [
  'README.md',
  'README.zh-CN.md',
  'AGENTS.md',
  'LICENSE',
  'package.json',
  'bin/tui.mjs',
]
const EXAMPLE_SECRET_KEYS = [
  'ANTHROPIC_API_KEY',
  'DEEPSEEK_API_KEY',
  'GLM_API_KEY',
  'KIMI_API_KEY',
  'MINIMAX_API_KEY',
  'MIMO_API_KEY',
]
const REQUIRED_BIN_NAMES = ['chovy', 'chovycode', 'cc']
const FORBIDDEN_BIN_NAMES = ['agent', 'chovy-agent', 'chovy-tui', 'chovy-ppt']

const checks = [
  ['utf8', null, null],
  ['env-example', null, null],
  ['local-env-secrets', null, null],
  ['package-metadata', null, null],
  ['esm', null, null],
  ['build:tui', process.execPath, ['scripts/build-tui.mjs']],
  ['syntax:tui', process.execPath, ['--check', 'bin/tui.mjs']],
  ['syntax:install-smoke', process.execPath, ['--check', 'scripts/install-smoke.mjs']],
  ['syntax:runtime-smoke', process.execPath, ['--check', 'scripts/runtime-smoke.mjs']],
  ['syntax:provider-smoke', process.execPath, ['--check', 'scripts/provider-smoke.mjs']],
  ['test', npmTestExecutable, npmTestArgs],
  ['audit', npmAuditExecutable, npmAuditArgs],
  ['runtime-smoke', process.execPath, ['scripts/runtime-smoke.mjs']],
  ['provider-smoke', process.execPath, ['scripts/provider-smoke.mjs']],
  ['install-smoke', process.execPath, ['scripts/install-smoke.mjs']],
]

function walkFiles(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) walkFiles(path, files)
    else files.push(path)
  }
  return files
}

function validateUtf8TextFiles() {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const roots = ['bin', 'src', 'scripts', 'docs'].filter(existsSync)
  const bad = []
  for (const root of roots) {
    for (const file of walkFiles(root)) {
      if (!/\.(mjs|js|json|md)$/i.test(file)) continue
      try {
        decoder.decode(readFileSync(file))
      } catch {
        bad.push(file.replace(/\\/g, '/'))
      }
    }
  }

  if (bad.length > 0) {
    throw new Error(`invalid UTF-8 text files: ${bad.join(', ')}`)
  }
}

function validateEsmModules() {
  // dist/ 是 esbuild 编译产物，不参与 ESM 扫描。
  const roots = ['bin', 'src', 'scripts'].filter(existsSync)
  const offenders = []
  for (const root of roots) {
    for (const file of walkFiles(root)) {
      if (!/\.mjs$/i.test(file)) continue
      const normalized = file.replace(/\\/g, '/')
      if (normalized.startsWith('dist/')) continue
      const content = readFileSync(file, 'utf-8')
      if (/\brequire\s*\(/.test(content)) offenders.push(normalized)
    }
  }

  if (offenders.length > 0) {
    throw new Error(`CommonJS require calls in ESM modules: ${offenders.join(', ')}`)
  }
}

function validatePackageMetadata() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf-8'))
  if (typeof pkg.description !== 'string' || pkg.description.trim() === '') {
    throw new Error('package.json must declare a non-empty description')
  }
  if (typeof pkg.license !== 'string' || pkg.license.trim() === '') {
    throw new Error('package.json must declare a non-empty license')
  }
  if (!Array.isArray(pkg.keywords) || pkg.keywords.some(keyword => typeof keyword !== 'string' || keyword.trim() === '') || pkg.keywords.length === 0) {
    throw new Error('package.json must declare non-empty keywords')
  }
  if (!pkg.engines || typeof pkg.engines.node !== 'string' || pkg.engines.node.trim() === '') {
    throw new Error('package.json must declare engines.node')
  }

  const bin = pkg.bin && typeof pkg.bin === 'object' ? pkg.bin : {}
  const missingBins = REQUIRED_BIN_NAMES.filter(name => typeof bin[name] !== 'string' || bin[name].trim() === '')
  if (missingBins.length > 0) {
    throw new Error(`package.json missing required branded bins: ${missingBins.join(', ')}`)
  }

  const forbiddenBins = FORBIDDEN_BIN_NAMES.filter(name => Object.prototype.hasOwnProperty.call(bin, name))
  if (forbiddenBins.length > 0) {
    throw new Error(`package.json must not publish generic bin names: ${forbiddenBins.join(', ')}`)
  }

  const missing = REQUIRED_PACKAGE_PATHS.filter(path => !existsSync(path))
  if (missing.length > 0) {
    throw new Error(`missing required package files: ${missing.join(', ')}`)
  }
}

function validateEnvExample() {
  if (!existsSync('.env.example')) return
  const content = readFileSync('.env.example', 'utf-8')
  const leaked = []
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Z0-9_]+)=(.*)$/)
    if (!match) continue
    const [, key, rawValue] = match
    if (!EXAMPLE_SECRET_KEYS.includes(key)) continue
    const value = rawValue.trim()
    if (value && !/^your[-_]/i.test(value) && value !== '<redacted>') leaked.push(key)
  }

  if (leaked.length > 0) {
    throw new Error(`.env.example must not contain real provider keys: ${leaked.join(', ')}`)
  }
}

/**
 * Local-only `.env` should never reach the published tarball. We rely on the
 * package-pack check to enforce that, but also do a fast structural scan
 * here so reviewers immediately see whether real secrets sit in the working
 * tree. We do not print the values; we print only key names that look like
 * provider tokens (high-entropy or known prefix). Set `CHOVY_VERIFY_ALLOW_LOCAL_ENV=1`
 * to silence this check in trusted environments.
 */
function validateLocalEnvSecrets() {
  if (process.env.CHOVY_VERIFY_ALLOW_LOCAL_ENV === '1') return
  if (!existsSync('.env')) return
  const content = readFileSync('.env', 'utf-8')
  const tokens = []
  const PREFIX_DENY = [/^sk-/, /^sk-ant-/, /^sk-or-/, /^AKIA/, /^ghp_/, /^glpat-/]
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Z0-9_]+)=(.*)$/)
    if (!match) continue
    const [, key, rawValue] = match
    if (!EXAMPLE_SECRET_KEYS.includes(key) && !/_API_KEY$/.test(key) && !/_TOKEN$/.test(key)) continue
    const value = String(rawValue || '').trim().replace(/^["']|["']$/g, '')
    if (!value) continue
    const looksReal = value.length >= 24 || PREFIX_DENY.some((p) => p.test(value))
    if (looksReal) tokens.push(`${key} (${value.length} chars)`)
  }
  if (tokens.length === 0) return
  // We do not fail the build here: the npm-pack content check is the actual
  // gate against shipping secrets. We do warn loudly so the developer notices.
  process.stderr.write(
    `[verify] local-env-secrets: working-tree .env contains likely real values:\n` +
    tokens.map((t) => `  - ${t}`).join('\n') + '\n' +
    '  These keys are gitignored and excluded from npm pack, but please double\n' +
    '  check before sharing the working tree. Set CHOVY_VERIFY_ALLOW_LOCAL_ENV=1\n' +
    '  to silence this warning.\n',
  )
}

function runCheck([name, command, args]) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env, FORCE_COLOR: '1' },
    })

    child.on('close', code => resolve({ name, code: code ?? 1 }))
    child.on('error', err => {
      console.error(`[verify] ${name} failed to start: ${err.message}`)
      resolve({ name, code: 1 })
    })
  })
}

function runBufferedCheck([name, command, args]) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    })

    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', data => { stdout += data })
    child.stderr?.on('data', data => { stderr += data })

    child.on('close', code => resolve({ name, code: code ?? 1, stdout, stderr }))
    child.on('error', err => {
      console.error(`[verify] ${name} failed to start: ${err.message}`)
      resolve({ name, code: 1, stdout, stderr: err.message })
    })
  })
}

function validatePackageContents(output) {
  const packages = JSON.parse(output)
  const files = packages.flatMap(pkg => pkg.files || []).map(file => file.path.replace(/\\/g, '/'))
  const forbidden = files.filter(path => FORBIDDEN_PACKAGE_PATHS.some(pattern => pattern.test(path)))
  if (forbidden.length > 0) {
    throw new Error(`forbidden package files: ${forbidden.join(', ')}`)
  }
  const missing = REQUIRED_PACKAGE_PATHS.filter(path => !files.includes(path))
  if (missing.length > 0) {
    throw new Error(`required package files missing from npm pack: ${missing.join(', ')}`)
  }
  return { fileCount: files.length }
}

for (const check of checks) {
  console.log(`\n[verify] ${check[0]}`)
  if (check[0] === 'utf8') {
    try {
      validateUtf8TextFiles()
    } catch (err) {
      console.error(`\n[verify] utf8 failed: ${err.message}`)
      process.exit(1)
    }
    continue
  }
  if (check[0] === 'esm') {
    try {
      validateEsmModules()
    } catch (err) {
      console.error(`\n[verify] esm failed: ${err.message}`)
      process.exit(1)
    }
    continue
  }
  if (check[0] === 'env-example') {
    try {
      validateEnvExample()
    } catch (err) {
      console.error(`\n[verify] env-example failed: ${err.message}`)
      process.exit(1)
    }
    continue
  }
  if (check[0] === 'local-env-secrets') {
    try {
      validateLocalEnvSecrets()
    } catch (err) {
      console.error(`\n[verify] local-env-secrets failed: ${err.message}`)
      process.exit(1)
    }
    continue
  }
  if (check[0] === 'package-metadata') {
    try {
      validatePackageMetadata()
    } catch (err) {
      console.error(`\n[verify] package-metadata failed: ${err.message}`)
      process.exit(1)
    }
    continue
  }
  const result = await runCheck(check)
  if (result.code !== 0) {
    console.error(`\n[verify] ${result.name} failed with exit code ${result.code}`)
    process.exit(result.code)
  }
}

console.log('\n[verify] pack')
const packResult = await runBufferedCheck(['pack', npmPackExecutable, npmPackArgs])
if (packResult.code !== 0) {
  process.stdout.write(packResult.stdout)
  process.stderr.write(packResult.stderr)
  console.error(`\n[verify] ${packResult.name} failed with exit code ${packResult.code}`)
  process.exit(packResult.code)
}

try {
  const { fileCount } = validatePackageContents(packResult.stdout)
  console.log(`[verify] pack contains ${fileCount} files and no forbidden paths`)
} catch (err) {
  process.stdout.write(packResult.stdout)
  process.stderr.write(packResult.stderr)
  console.error(`\n[verify] pack validation failed: ${err.message}`)
  process.exit(1)
}

console.log('\n[verify] all checks passed')
