import { readdir, stat } from 'fs/promises'
import { basename, extname, join, resolve } from 'path'
import { homedir } from 'os'
import { pathToFileURL } from 'url'
import { validateToolInput } from './ToolSchema.mjs'
import { assertSafeToolName } from '../../utils/extensionNames.mjs'

function isMissingPath(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
}

async function optionalDirectoryExists(dir) {
  try {
    const info = await stat(dir)
    if (!info.isDirectory()) throw new Error(`Custom tool source is not a directory: ${dir}`)
    return true
  } catch (err) {
    if (isMissingPath(err)) return false
    if (err.message?.startsWith('Custom tool source is not a directory:')) throw err
    throw new Error(`Failed to inspect custom tool directory ${dir}: ${err.message}`, { cause: err })
  }
}

function normalizeInputSchema(def = {}) {
  return def.args || def.inputSchema || {}
}

export function createTool(def) {
  if (def.name !== undefined) assertSafeToolName(def.name, 'Tool name')
  if (!def.description) throw new Error('Tool must have a description')
  if (typeof def.execute !== 'function') throw new Error('Tool must have an execute function')

  return {
    name: def.name || 'unnamed',
    description: def.description,
    inputSchema: normalizeInputSchema(def),
    handler: def.execute,
    source: def.source || 'custom',
    category: def.category || 'custom',
  }
}

export class CustomToolLoader {
  constructor(options = {}) {
    this.cwd = options.cwd || process.cwd()
    this.globalDir = options.globalDir || join(homedir(), '.config', 'mimocode')
    this.legacyGlobalDir = options.legacyGlobalDir || join(homedir(), '.config', 'cc')
    this.tools = new Map()
  }

  async loadAll() {
    const tools = new Map()

    for (const dir of [join(this.legacyGlobalDir, 'tools'), join(this.globalDir, 'tools')]) {
      const globalTools = await this.loadFromDirectory(dir)
      for (const [name, tool] of globalTools) tools.set(name, tool)
    }

    for (const dir of [join(this.cwd, '.cc', 'tools'), join(this.cwd, '.mimocode', 'tools')]) {
      const projectTools = await this.loadFromDirectory(dir)
      for (const [name, tool] of projectTools) tools.set(name, tool)
    }

    for (const [name, tool] of this.tools) tools.set(name, tool)
    return tools
  }

  register(name, handler, options = {}) {
    assertSafeToolName(name, 'Tool name')
    if (this.tools.has(name)) throw new Error(`Tool "${name}" already registered`)
    if (typeof handler !== 'function') throw new Error(`Tool "${name}" handler must be a function`)

    const tool = {
      name,
      description: options.description || `Custom tool: ${name}`,
      inputSchema: options.inputSchema || options.args || {},
      handler,
      source: options.source || 'runtime',
      category: options.category || 'custom',
    }
    this.tools.set(name, tool)
    return tool
  }

  unregister(name) {
    return this.tools.delete(name)
  }

  has(name) {
    return this.tools.has(name)
  }

  toToolDefs() {
    return Array.from(this.tools.values()).map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema || {},
      category: tool.category || 'custom',
      searchHint: tool.searchHint || tool.description || tool.name,
      isReadOnly: () => false,
      isDestructive: () => false,
      isConcurrencySafe: () => false,
      call: async (input, context = {}) => {
        const result = await tool.handler(input, context)
        return typeof result === 'object' && result && 'output' in result ? result : { output: String(result) }
      },
    }))
  }

  loadFromConfig(config = []) {
    for (const item of config) {
      if (!item || item.type !== 'custom') continue
      this.register(item.name, item.handler, item)
    }
    return this
  }

  async loadFromDirectory(dir) {
    const tools = new Map()
    if (!await optionalDirectoryExists(dir)) return tools

    let files
    try {
      files = await readdir(dir, { withFileTypes: true })
    } catch (err) {
      throw new Error(`Failed to list custom tool directory ${dir}: ${err.message}`, { cause: err })
    }

    for (const entry of files) {
      if (!entry.isFile()) continue
      const ext = extname(entry.name)
      if (ext !== '.js' && ext !== '.mjs' && ext !== '.ts') continue

      const filepath = join(dir, entry.name)
      const name = basename(entry.name, ext)
      assertSafeToolName(name, `Custom tool filename "${entry.name}"`)
      const loaded = await this.loadTool(filepath, name)
      for (const tool of Array.isArray(loaded) ? loaded : [loaded]) {
        if (tool) tools.set(tool.name, tool)
      }
    }

    return tools
  }

  async loadTool(filepath, defaultName) {
    try {
      const resolvedPath = resolve(filepath)
      const resolvedName = defaultName || basename(resolvedPath, extname(resolvedPath))
      assertSafeToolName(resolvedName, 'Tool name')
      const fileUrl = pathToFileURL(resolvedPath).href
      const mod = await import(fileUrl)

      if (mod.default) return this._processToolExport(mod.default, resolvedName, filepath)

      const tools = []
      for (const [exportName, exportValue] of Object.entries(mod)) {
        if (exportName.startsWith('_')) continue
        if (typeof exportValue !== 'object' && typeof exportValue !== 'function') continue
        assertSafeToolName(exportName, `Custom tool export "${exportName}"`)

        const toolName = `${resolvedName}_${exportName}`
        const tool = this._processToolExport(exportValue, toolName, filepath)
        if (tool) tools.push(tool)
      }

      return tools.length === 1 ? tools[0] : tools
    } catch (err) {
      throw new Error(`Failed to load tool from ${filepath}: ${err.message}`, { cause: err })
    }
  }

  _processToolExport(exportValue, name, source) {
    assertSafeToolName(name, 'Tool name')
    if (typeof exportValue === 'function') {
      return {
        name,
        description: exportValue.description || `Custom tool: ${name}`,
        inputSchema: {},
        handler: exportValue,
        source,
        category: 'custom',
      }
    }

    if (exportValue && typeof exportValue === 'object') {
      const handler = exportValue.execute || exportValue.handler
      if (typeof handler !== 'function') {
        throw new Error(`Custom tool "${exportValue.name || name}" must export an execute or handler function`)
      }
      const toolName = exportValue.name || name
      assertSafeToolName(toolName, 'Tool name')
      return {
        name: toolName,
        description: exportValue.description || `Custom tool: ${name}`,
        inputSchema: normalizeInputSchema(exportValue),
        handler,
        source,
        category: exportValue.category || 'custom',
      }
    }

    return null
  }

  validateInput(tool, input) {
    return validateToolInput(tool.inputSchema, input)
  }

  async execute(tool, input, context = {}) {
    const validation = this.validateInput(tool, input)
    if (!validation.valid) {
      return { output: `Validation error: ${validation.errors.join(', ')}`, isError: true }
    }

    try {
      const result = await tool.handler(validation.data, context)
      if (typeof result === 'object' && result && 'output' in result) return result
      return { output: String(result) }
    } catch (err) {
      return { output: `Error: ${err.message}`, isError: true }
    }
  }
}
