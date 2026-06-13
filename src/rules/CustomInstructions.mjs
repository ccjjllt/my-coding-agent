// ============================================================
// CustomInstructions - local, glob, and remote instruction loader
// ============================================================

import { readdir, readFile, stat } from 'fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'path'
import { homedir } from 'os'

function isMissing(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

function isRemoteInstruction(instruction) {
  return instruction.startsWith('http://') || instruction.startsWith('https://')
}

function hasGlobMagic(filepath) {
  return filepath.includes('*') || filepath.includes('?')
}

function globSegmentToRegExp(segment) {
  let source = ''
  for (const char of segment) {
    if (char === '*') {
      source += '.*'
    } else if (char === '?') {
      source += '.'
    } else if ('|\\{}()[]^$+.'.includes(char)) {
      source += `\\${char}`
    } else {
      source += char
    }
  }
  return new RegExp(`^${source}$`)
}

export class CustomInstructions {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'cc')
    this.timeout = options.timeout || 5000
  }

  async loadAll(instructions) {
    if (!instructions || !Array.isArray(instructions)) {
      return { content: [], paths: [] }
    }

    const content = []
    const paths = []

    for (const instruction of instructions) {
      if (typeof instruction !== 'string' || !instruction.trim()) {
        throw new Error(`Invalid custom instruction entry: ${JSON.stringify(instruction)}`)
      }

      if (isRemoteInstruction(instruction)) {
        const remoteContent = await this.loadRemote(instruction)
        if (remoteContent?.trim()) {
          content.push(`Instructions from: ${instruction}\n${remoteContent}`)
          paths.push(instruction)
        }
        continue
      }

      const localContent = await this.loadLocal(instruction)
      if (localContent) {
        content.push(localContent.content)
        paths.push(localContent.path)
      }
    }

    return { content, paths }
  }

  resolveLocalPath(instruction) {
    let resolvedInstruction = instruction
    if (instruction.startsWith('~/')) {
      resolvedInstruction = join(homedir(), instruction.slice(2))
    }

    if (!isAbsolute(resolvedInstruction)) {
      resolvedInstruction = resolve(this.cwd, resolvedInstruction)
    }

    return resolvedInstruction
  }

  async loadLocal(instruction) {
    const resolvedInstruction = this.resolveLocalPath(instruction)
    if (hasGlobMagic(resolvedInstruction)) {
      return this._loadGlob(resolvedInstruction)
    }

    try {
      const info = await stat(resolvedInstruction)
      if (!info.isFile()) {
        throw new Error(`Custom instruction path is not a file: ${resolvedInstruction}`)
      }
      const content = await readFile(resolvedInstruction, 'utf-8')
      if (content.trim()) {
        return { content: `Instructions from: ${resolvedInstruction}\n${content}`, path: resolvedInstruction }
      }
      return null
    } catch (err) {
      if (isMissing(err)) return null
      throw new Error(`Failed to load custom instruction ${resolvedInstruction}: ${err.message}`, { cause: err })
    }
  }

  async loadRemote(url) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), this.timeout)

    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) {
        throw new Error(`Remote instruction ${url} returned HTTP ${response.status}`)
      }

      return await response.text()
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`Timed out fetching remote instruction ${url}`, { cause: err })
      }
      throw new Error(`Failed to fetch remote instruction ${url}: ${err.message}`, { cause: err })
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async _loadGlob(pattern) {
    const dir = dirname(pattern)
    const filePattern = basename(pattern)
    const matcher = globSegmentToRegExp(filePattern)

    try {
      const entries = await readdir(dir, { withFileTypes: true })
      const matchingFiles = entries
        .filter(entry => entry.isFile() && matcher.test(entry.name))
        .map(entry => entry.name)
        .sort((a, b) => a.localeCompare(b))

      if (matchingFiles.length === 0) return null

      const filepath = join(dir, matchingFiles[0])
      const content = await readFile(filepath, 'utf-8')
      if (!content.trim()) return null
      return { content: `Instructions from: ${filepath}\n${content}`, path: filepath }
    } catch (err) {
      if (isMissing(err)) return null
      throw new Error(`Failed to load custom instruction glob ${pattern}: ${err.message}`, { cause: err })
    }
  }

  async loadFromConfig(config) {
    if (!config?.instructions) {
      return { content: [], paths: [] }
    }
    return this.loadAll(config.instructions)
  }
}
