// ============================================================
// Project �?项目管理
// 项目检测、配置、模�?// ============================================================

import { readFile, readdir } from 'fs/promises'
import { join } from 'path'
import { existsSync } from 'fs'

export class ProjectManager {
  constructor(cwd) {
    this.cwd = cwd || process.cwd()
    this._info = null
  }

  async detect() {
    if (this._info) return this._info

    const info = {
      name: null,
      type: 'unknown',
      language: null,
      framework: null,
      hasTests: false,
      hasLint: false,
      hasTypeScript: false,
      hasGit: false,
      dependencies: {},
      scripts: {},
    }

    // 检�?package.json
    const pkgPath = join(this.cwd, 'package.json')
    if (existsSync(pkgPath)) {
      const pkg = await readPackageJSON(pkgPath)
      info.name = pkg.name
      info.type = 'node'
      info.dependencies = pkg.dependencies || {}
      info.scripts = pkg.scripts || {}
      info.hasTests = !!pkg.scripts?.test
      info.hasLint = !!pkg.scripts?.lint
    }

    // 检�?TypeScript
    if (existsSync(join(this.cwd, 'tsconfig.json'))) {
      info.hasTypeScript = true
      info.language = 'typescript'
    } else {
      info.language = 'javascript'
    }

    // 检�?Python
    if (existsSync(join(this.cwd, 'pyproject.toml')) || existsSync(join(this.cwd, 'setup.py'))) {
      info.type = 'python'
      info.language = 'python'
    }

    // 检�?Go
    if (existsSync(join(this.cwd, 'go.mod'))) {
      info.type = 'go'
      info.language = 'go'
    }

    // 检�?Rust
    if (existsSync(join(this.cwd, 'Cargo.toml'))) {
      info.type = 'rust'
      info.language = 'rust'
    }

    // 检测框�
    if (info.type === 'node') {
      if (info.dependencies['next']) info.framework = 'nextjs'
      else if (info.dependencies['nuxt']) info.framework = 'nuxt'
      else if (info.dependencies['react']) info.framework = 'react'
      else if (info.dependencies['vue']) info.framework = 'vue'
      else if (info.dependencies['express']) info.framework = 'express'
      else if (info.dependencies['fastify']) info.framework = 'fastify'
    }

    // 检�?Git
    info.hasGit = existsSync(join(this.cwd, '.git'))

    this._info = info
    return info
  }

  async getConfig() {
    const configPath = join(this.cwd, '.cc', 'config.json')
    if (!existsSync(configPath)) return {}
    const raw = await readFile(configPath, 'utf-8')
    let config
    try {
      config = JSON.parse(raw)
    } catch (err) {
      throw new Error(`Invalid project config JSON at ${configPath}: ${err.message}`)
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Invalid project config at ${configPath}: expected an object`)
    }
    return config
  }

  async listFiles(options = {}) {
    const { pattern, maxDepth = 10, ignore = ['node_modules', '.git', 'dist'] } = options
    const files = []
    await this._walkDir(this.cwd, files, 0, maxDepth, ignore, pattern)
    return files
  }

  async _walkDir(dir, files, depth, maxDepth, ignore, pattern) {
    if (depth > maxDepth) return
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (ignore.includes(entry.name)) continue
        const fullPath = join(dir, entry.name)
        const relativePath = fullPath.substring(this.cwd.length + 1)
        if (entry.isDirectory()) {
          await this._walkDir(fullPath, files, depth + 1, maxDepth, ignore, pattern)
        } else {
          if (!pattern || relativePath.includes(pattern)) {
            files.push(relativePath)
          }
        }
      }
    } catch (err) {
      throw new Error(`Failed to list project directory at ${dir}: ${err.message}`, { cause: err })
    }
  }
}

async function readPackageJSON(pkgPath) {
  let raw
  try {
    raw = await readFile(pkgPath, 'utf-8')
  } catch (err) {
    throw new Error(`Failed to read package.json at ${pkgPath}: ${err.message}`, { cause: err })
  }

  let pkg
  try {
    pkg = JSON.parse(raw)
  } catch (err) {
    throw new Error(`Failed to parse package.json at ${pkgPath}: ${err.message}`, { cause: err })
  }

  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw new Error(`Invalid package.json at ${pkgPath}: expected an object`)
  }

  return pkg
}

export function getProjectManager(cwd) {
  return new ProjectManager(cwd)
}
