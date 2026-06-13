#!/usr/bin/env node

import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { mkdir, mkdtemp, rm } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import { tmpdir } from 'os'

function npmCommand(args) {
  const npmCli = process.env.npm_execpath
  if (npmCli && existsSync(npmCli)) return [process.execPath, [npmCli, ...args]]

  const bundledCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (existsSync(bundledCli)) return [process.execPath, [bundledCli, ...args]]

  return [process.platform === 'win32' ? 'npm.cmd' : 'npm', args]
}

function run(command, args, options = {}) {
  return new Promise((resolveResult) => {
    const child = spawn(command, args, {
      cwd: options.cwd || process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', ...options.env },
    })

    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', data => { stdout += data })
    child.stderr?.on('data', data => { stderr += data })

    child.on('close', code => resolveResult({ code: code ?? 1, stdout, stderr }))
    child.on('error', err => resolveResult({ code: 1, stdout, stderr: err.message }))
  })
}

async function runRequired(name, command, args, options = {}) {
  const result = await run(command, args, options)
  if (result.code !== 0) {
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
    throw new Error(`${name} failed with exit code ${result.code}`)
  }
  return result
}

function localBin(appDir, name) {
  const suffix = process.platform === 'win32' ? '.cmd' : ''
  return join(appDir, 'node_modules', '.bin', `${name}${suffix}`)
}

async function assertHelp(appDir, binName, expected) {
  const bin = localBin(appDir, binName)
  if (!existsSync(bin)) throw new Error(`missing installed bin: ${binName}`)

  const [command, args] = npmCommand(['exec', '--', binName, '--help'])
  const result = await runRequired(`${binName} --help`, command, args, { cwd: appDir })
  const output = `${result.stdout}\n${result.stderr}`
  if (!expected.test(output)) {
    throw new Error(`${binName} --help did not match ${expected}:\n${output}`)
  }
}

const root = process.cwd()
const tempRoot = await mkdtemp(join(tmpdir(), 'chovy-install-smoke-'))

try {
  const [npmPack, npmPackArgs] = npmCommand(['pack', '--json', '--pack-destination', tempRoot])
  const packed = await runRequired('npm pack', npmPack, npmPackArgs, { cwd: root })
  const packInfo = JSON.parse(packed.stdout)[0]
  const tarball = resolve(tempRoot, packInfo.filename)
  if (!existsSync(tarball)) throw new Error(`pack did not create tarball: ${tarball}`)

  const appDir = join(tempRoot, 'app')
  await mkdir(appDir)

  const [npmInstall, npmInstallArgs] = npmCommand(['install', '--no-audit', '--fund=false', tarball])
  await runRequired('npm install packed tarball', npmInstall, npmInstallArgs, { cwd: appDir })

  await assertHelp(appDir, 'chovy', /Usage: chovy/)
  await assertHelp(appDir, 'chovy-agent', /Usage: chovy/)
  await assertHelp(appDir, 'chovy-tui', /Usage: chovy-tui/)
  await assertHelp(appDir, 'chovy-ppt', /Usage: chovy-ppt/)

  console.log('[install-smoke] installed package bins are runnable')
} finally {
  await rm(tempRoot, { recursive: true, force: true })
}
