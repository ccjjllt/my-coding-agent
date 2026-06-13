// ============================================================
// 内置格式化工具定?// ============================================================

/**
 * 格式化工具定
   * @param {object} def - 工具定义
 * @returns {object} 完整的工具定? */
function defineFormatter(def) {
  return {
    disabled: false,
    environment: {},
    ...def,
  }
}

// ================================================================
// JavaScript/TypeScript 格式化工?// ================================================================

/**
 * Prettier 格式化工? */
export const prettier = defineFormatter({
  name: 'prettier',
  extensions: [
    '.js', '.jsx', '.mjs', '.cjs',
    '.ts', '.tsx', '.mts', '.cts',
    '.html', '.htm', '.css', '.scss', '.sass', '.less',
    '.vue', '.svelte',
    '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml',
    '.md', '.mdx', '.graphql', '.gql',
  ],
  command: ['prettier', '--write', '$FILE'],
  environment: { BUN_BE_BUN: '1' },
  configFile: 'package.json',
  checkAvailable: async (cwd) => {
    // 检?package.json 中是否有 prettier 依赖
    try {
      const pkgPath = join(cwd, 'package.json')
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
        if (pkg.dependencies?.prettier || pkg.devDependencies?.prettier) {
          return ['npx', 'prettier', '--write', '$FILE']
        }
      }
    } catch {}
    return false
  },
})

/**
 * Biome 格式化工? */
export const biome = defineFormatter({
  name: 'biome',
  extensions: [
    '.js', '.jsx', '.mjs', '.cjs',
    '.ts', '.tsx', '.mts', '.cts',
    '.html', '.htm', '.css', '.scss', '.sass', '.less',
    '.vue', '.svelte',
    '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml',
    '.md', '.mdx', '.graphql', '.gql',
  ],
  command: ['biome', 'format', '--write', '$FILE'],
  environment: { BUN_BE_BUN: '1' },
  configFile: 'biome.json',
  checkAvailable: async (cwd) => {
    const configs = ['biome.json', 'biome.jsonc']
    for (const config of configs) {
      if (existsSync(join(cwd, config))) {
        return ['npx', '@biomejs/biome', 'format', '--write', '$FILE']
      }
    }
    return false
  },
})

/**
 * ESLint (通过 Prettier) 格式化工? */
export const eslint = defineFormatter({
  name: 'eslint',
  extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'],
  command: ['eslint', '--fix', '$FILE'],
  configFile: '.eslintrc*',
  checkAvailable: async (cwd) => {
    const configs = ['.eslintrc.js', '.eslintrc.json', '.eslintrc.yml', 'eslint.config.js']
    for (const config of configs) {
      if (existsSync(join(cwd, config))) {
        return ['npx', 'eslint', '--fix', '$FILE']
      }
    }
    return false
  },
})

// ================================================================
// Python 格式化工?// ================================================================

/**
 * Ruff 格式化工? */
export const ruff = defineFormatter({
  name: 'ruff',
  extensions: ['.py', '.pyi'],
  command: ['ruff', 'format', '$FILE'],
  checkAvailable: async (cwd) => {
    // 检?ruff 是否可用
    try {
      if (!hasExecutable('ruff')) return false
      return ['ruff', 'format', '$FILE']
    } catch {}
    return false
  },
})

/**
 * Black 格式化工? */
export const black = defineFormatter({
  name: 'black',
  extensions: ['.py', '.pyi'],
  command: ['black', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('black')) return false
      return ['black', '$FILE']
    } catch {}
    return false
  },
})

// ================================================================
// Go 格式化工?// ================================================================

/**
 * gofmt 格式化工? */
export const gofmt = defineFormatter({
  name: 'gofmt',
  extensions: ['.go'],
  command: ['gofmt', '-w', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('gofmt')) return false
      return ['gofmt', '-w', '$FILE']
    } catch {}
    return false
  },
})

// ================================================================
// Rust 格式化工?// ================================================================

/**
 * rustfmt 格式化工? */
export const rustfmt = defineFormatter({
  name: 'rustfmt',
  extensions: ['.rs'],
  command: ['rustfmt', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('rustfmt')) return false
      return ['rustfmt', '$FILE']
    } catch {}
    return false
  },
})

/**
 * cargo fmt 格式化工? */
export const cargofmt = defineFormatter({
  name: 'cargofmt',
  extensions: ['.rs'],
  command: ['cargo', 'fmt'],
  checkAvailable: async (cwd) => {
    if (existsSync(join(cwd, 'Cargo.toml'))) {
      try {
        if (!hasExecutable('cargo')) return false
        return ['cargo', 'fmt']
      } catch {}
    }
    return false
  },
})

// ================================================================
// 其他语言格式化工?// ================================================================

/**
 * clang-format 格式化工? */
export const clangFormat = defineFormatter({
  name: 'clang-format',
  extensions: ['.c', '.cc', '.cpp', '.cxx', '.c++', '.h', '.hh', '.hpp', '.hxx', '.h++', '.ino'],
  command: ['clang-format', '-i', '$FILE'],
  checkAvailable: async (cwd) => {
    if (existsSync(join(cwd, '.clang-format'))) {
      try {
        if (!hasExecutable('clang-format')) return false
        return ['clang-format', '-i', '$FILE']
      } catch {}
    }
    return false
  },
})

/**
 * ktlint 格式化工? */
export const ktlint = defineFormatter({
  name: 'ktlint',
  extensions: ['.kt', '.kts'],
  command: ['ktlint', '-F', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('ktlint')) return false
      return ['ktlint', '-F', '$FILE']
    } catch {}
    return false
  },
})

/**
 * dart format 格式化工? */
export const dartFormat = defineFormatter({
  name: 'dart',
  extensions: ['.dart'],
  command: ['dart', 'format', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('dart')) return false
      return ['dart', 'format', '$FILE']
    } catch {}
    return false
  },
})

/**
 * zig fmt 格式化工? */
export const zigFmt = defineFormatter({
  name: 'zig',
  extensions: ['.zig', '.zon'],
  command: ['zig', 'fmt', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('zig')) return false
      return ['zig', 'fmt', '$FILE']
    } catch {}
    return false
  },
})

/**
 * shfmt 格式化工? */
export const shfmt = defineFormatter({
  name: 'shfmt',
  extensions: ['.sh', '.bash'],
  command: ['shfmt', '-w', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('shfmt')) return false
      return ['shfmt', '-w', '$FILE']
    } catch {}
    return false
  },
})

/**
 * gofmt 格式化工? */
export const gofmt2 = defineFormatter({
  name: 'gofmt',
  extensions: ['.go'],
  command: ['gofmt', '-w', '$FILE'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('gofmt')) return false
      return ['gofmt', '-w', '$FILE']
    } catch {}
    return false
  },
})

// ================================================================
// 获取所有内置格式化工具
// ================================================================

/**
 * 获取所有内置格式化工具
 * @returns {Array} 工具列表
 */
export function getBuiltinFormatters() {
  return [
    prettier,
    biome,
    eslint,
    ruff,
    black,
    gofmt,
    rustfmt,
    cargofmt,
    clangFormat,
    ktlint,
    dartFormat,
    zigFmt,
    shfmt,
  ]
}

// ================================================================
// 辅助函数
// ================================================================

import { spawnSync } from 'child_process'
import { join } from 'path'
import { existsSync, readFileSync } from 'fs'

export function hasExecutable(name) {
  if (!/^[A-Za-z0-9_.-]+$/.test(String(name || ''))) return false
  const checker = process.platform === 'win32' ? 'where' : 'which'
  const result = spawnSync(checker, [name], { stdio: ['ignore', 'ignore', 'ignore'] })
  return result.status === 0
}
