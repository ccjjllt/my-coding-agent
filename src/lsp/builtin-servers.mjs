// ============================================================
// 内置 LSP 服务器定�?// ============================================================

import { spawnSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

export function hasExecutable(name) {
  if (!/^[A-Za-z0-9_.-]+$/.test(String(name || ''))) return false
  const checker = process.platform === 'win32' ? 'where' : 'which'
  const result = spawnSync(checker, [name], { stdio: ['ignore', 'ignore', 'ignore'] })
  return result.status === 0
}

/**
 * LSP 服务器定
   * @param {object} def - 服务器定
   * @returns {object} 完整的服务器定义
 */
function defineLSPServer(def) {
  return {
    disabled: false,
    env: {},
    initialization: {},
    ...def,
  }
}

// ================================================================
// JavaScript/TypeScript LSP 服务�?// ================================================================

/**
 * TypeScript Language Server
 */
export const typescript = defineLSPServer({
  name: 'typescript',
  extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'],
  command: ['typescript-language-server', '--stdio'],
  initialization: {},
  checkAvailable: async (cwd) => {
    // 检查项目是否有 TypeScript 依赖
    try {
      const pkgPath = join(cwd, 'package.json')
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
        if (pkg.dependencies?.typescript || pkg.devDependencies?.typescript) {
          return ['typescript-language-server', '--stdio']
        }
      }
    } catch {}
    return false
  },
})

/**
 * ESLint Language Server
 */
export const eslint = defineLSPServer({
  name: 'eslint',
  extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue'],
  command: ['vscode-eslint-language-server', '--stdio'],
  checkAvailable: async (cwd) => {
    try {
      const pkgPath = join(cwd, 'package.json')
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
        if (pkg.dependencies?.eslint || pkg.devDependencies?.eslint) {
          return ['vscode-eslint-language-server', '--stdio']
        }
      }
    } catch {}
    return false
  },
})

/**
 * Biome Language Server
 */
export const biome = defineLSPServer({
  name: 'biome',
  extensions: [
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts',
    '.json', '.jsonc', '.vue', '.astro', '.svelte', '.css', '.graphql', '.gql', '.html',
  ],
  command: ['biome', 'lsp-proxy', '--stdio'],
  checkAvailable: async (cwd) => {
    const configs = ['biome.json', 'biome.jsonc']
    for (const config of configs) {
      if (existsSync(join(cwd, config))) {
        return ['npx', '@biomejs/biome', 'lsp-proxy', '--stdio']
      }
    }
    return false
  },
})

// ================================================================
// Python LSP 服务�?// ================================================================

/**
 * Pyright Language Server
 */
export const pyright = defineLSPServer({
  name: 'pyright',
  extensions: ['.py', '.pyi'],
  command: ['pyright-langserver', '--stdio'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('pyright-langserver')) return false
      return ['pyright-langserver', '--stdio']
    } catch {}
    return false
  },
})

// ================================================================
// Go LSP 服务�?// ================================================================

/**
 * gopls Language Server
 */
export const gopls = defineLSPServer({
  name: 'gopls',
  extensions: ['.go'],
  command: ['gopls'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('gopls')) return false
      return ['gopls']
    } catch {}
    return false
  },
})

// ================================================================
// Rust LSP 服务�?// ================================================================

/**
 * rust-analyzer Language Server
 */
export const rustAnalyzer = defineLSPServer({
  name: 'rust',
  extensions: ['.rs'],
  command: ['rust-analyzer'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('rust-analyzer')) return false
      return ['rust-analyzer']
    } catch {}
    return false
  },
})

// ================================================================
// C/C++ LSP 服务�?// ================================================================

/**
 * clangd Language Server
 */
export const clangd = defineLSPServer({
  name: 'clangd',
  extensions: ['.c', '.cpp', '.cc', '.cxx', '.c++', '.h', '.hpp', '.hh', '.hxx', '.h++'],
  command: ['clangd', '--background-index', '--clang-tidy'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('clangd')) return false
      return ['clangd', '--background-index', '--clang-tidy']
    } catch {}
    return false
  },
})

// ================================================================
// Shell LSP 服务�?// ================================================================

/**
 * Bash Language Server
 */
export const bashLS = defineLSPServer({
  name: 'bash',
  extensions: ['.sh', '.bash', '.zsh', '.ksh'],
  command: ['bash-language-server', 'start'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('bash-language-server')) return false
      return ['bash-language-server', 'start']
    } catch {}
    return false
  },
})

// ================================================================
// 其他语言 LSP 服务�?// ================================================================

/**
 * Vue Language Server
 */
export const vueLS = defineLSPServer({
  name: 'vue',
  extensions: ['.vue'],
  command: ['vue-language-server', '--stdio'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('vue-language-server')) return false
      return ['vue-language-server', '--stdio']
    } catch {}
    return false
  },
})

/**
 * Dart Language Server
 */
export const dartLS = defineLSPServer({
  name: 'dart',
  extensions: ['.dart'],
  command: ['dart', 'language-server', '--lsp'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('dart')) return false
      return ['dart', 'language-server', '--lsp']
    } catch {}
    return false
  },
})

/**
 * Zig Language Server (zls)
 */
export const zls = defineLSPServer({
  name: 'zls',
  extensions: ['.zig', '.zon'],
  command: ['zls'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('zls')) return false
      return ['zls']
    } catch {}
    return false
  },
})

/**
 * Terraform Language Server
 */
export const terraformLS = defineLSPServer({
  name: 'terraform',
  extensions: ['.tf', '.tfvars'],
  command: ['terraform-ls', 'serve'],
  checkAvailable: async (cwd) => {
    try {
      if (!hasExecutable('terraform-ls')) return false
      return ['terraform-ls', 'serve']
    } catch {}
    return false
  },
})

// ================================================================
// 获取所有内�?LSP 服务�?// ================================================================

/**
 * 获取所有内�?LSP 服务
   * @returns {Array} 服务器列�? */
export function getBuiltinLSPServers() {
  return [
    typescript,
    eslint,
    biome,
    pyright,
    gopls,
    rustAnalyzer,
    clangd,
    bashLS,
    vueLS,
    dartLS,
    zls,
    terraformLS,
  ]
}
