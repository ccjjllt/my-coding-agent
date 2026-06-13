// ============================================================
// 模块 8: 工具编排 — 并发/串行执行
// ============================================================

import { createToolResultMessage } from '../types/messages.mjs'
import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

const DEFAULT_MAX_CONCURRENT_READ_TOOLS = 8

function assertSafeToolUseBlock(block, index) {
  const label = `Tool use block ${index}`
  if (!block || typeof block !== 'object') {
    throw new Error(`${label} must be an object`)
  }
  assertSafeToolUseId(block.id, `${label} id`)
  assertSafeToolName(block.name, `${label} name`)
  if (block.input !== undefined && (block.input === null || typeof block.input !== 'object' || Array.isArray(block.input))) {
    throw new Error(`${label} input must be an object`)
  }
}

function assertSafeToolUseBlocks(toolUseBlocks) {
  if (!Array.isArray(toolUseBlocks)) {
    throw new Error('Tool use blocks must be an array')
  }
  toolUseBlocks.forEach((block, index) => assertSafeToolUseBlock(block, index))
}

function getReadConcurrencyLimit(context = {}) {
  const raw = context.maxConcurrentReadTools
    ?? context.runtimeConfig?.tools?.maxConcurrentReadTools
    ?? process.env.CHOVY_MAX_CONCURRENT_READ_TOOLS
  const parsed = Number(raw ?? DEFAULT_MAX_CONCURRENT_READ_TOOLS)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_CONCURRENT_READ_TOOLS
  return Math.max(1, Math.min(32, Math.floor(parsed)))
}

function isReadOnlyCall(tool, input) {
  if (!tool?.isReadOnly) return false
  try {
    return !!tool.isReadOnly(input)
  } catch {
    return false
  }
}

function normalizeToolOutput(result) {
  if (typeof result === 'string') {
    return { output: result, isError: false }
  }
  if (!result || typeof result !== 'object') {
    return { output: String(result ?? ''), isError: true }
  }
  return {
    output: result.output === undefined ? '' : String(result.output),
    isError: !!result.isError,
    metadata: result.metadata,
  }
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * 执行单个工具调用
 */
async function executeSingleTool(tool, input, context, permissionCtx) {
  const startTime = Date.now()

  if (context.signal?.aborted) {
    return {
      message: createToolResultMessage('__pending__', `Tool execution aborted before start: ${context.signal.reason?.message || 'aborted'}`, true),
      duration: Date.now() - startTime,
      aborted: true,
    }
  }

  // 权限检查
  let permission
  try {
    permission = await permissionCtx.check(tool, input)
  } catch (err) {
    return {
      message: createToolResultMessage(
        '__pending__',
        `Permission check error: ${err.message}`,
        true
      ),
      duration: Date.now() - startTime,
    }
  }
  if (!permission.allowed) {
    return {
      message: createToolResultMessage(
        '__pending__',
        `Permission denied: ${permission.reason}`,
        true
      ),
      duration: Date.now() - startTime,
    }
  }

  try {
    const result = normalizeToolOutput(await tool.call(input, context))
    return {
      message: createToolResultMessage(
        '__pending__',
        result.output,
        result.isError || false
      ),
      duration: Date.now() - startTime,
      metadata: result.metadata,
    }
  } catch (err) {
    return {
      message: createToolResultMessage(
        '__pending__',
        `Tool execution error: ${err.message}`,
        true
      ),
      duration: Date.now() - startTime,
    }
  }
}

/**
 * 将 tool_use 块分区为可并发和需串行的批次
 */
function partitionToolCalls(toolUseBlocks, tools) {
  const batches = []
  let currentBatch = null

  for (const block of toolUseBlocks) {
    const tool = tools.find(t => t.name === block.name)
    const isSafe = isReadOnlyCall(tool, block.input)

    if (isSafe && currentBatch?.type === 'concurrent') {
      currentBatch.blocks.push(block)
    } else if (isSafe) {
      if (currentBatch) batches.push(currentBatch)
      currentBatch = { type: 'concurrent', blocks: [block] }
    } else {
      if (currentBatch) batches.push(currentBatch)
      currentBatch = null
      batches.push({ type: 'serial', blocks: [block] })
    }
  }

  if (currentBatch) batches.push(currentBatch)
  return batches
}

/**
 * 执行所有工具调用（智能并发/串行）
 * @returns {AsyncGenerator<{type: string, data: any}>}
 */
export async function* runTools(toolUseBlocks, tools, context, permissionCtx) {
  assertSafeToolUseBlocks(toolUseBlocks)
  const batches = partitionToolCalls(toolUseBlocks, tools)

  for (const batch of batches) {
    if (context.signal?.aborted) {
      yield { type: 'aborted', data: { reason: context.signal.reason?.message || 'aborted' } }
      return
    }

    if (batch.type === 'concurrent') {
      // 并发执行只读工具
      yield { type: 'batch_start', data: { count: batch.blocks.length, concurrent: true } }

      const limit = getReadConcurrencyLimit(context)
      const results = await mapWithConcurrency(batch.blocks, limit, async (block) => {
        const tool = tools.find(t => t.name === block.name)
        if (!tool) {
          return {
            block,
            message: createToolResultMessage(block.id, `Unknown tool: ${block.name}`, true),
          }
        }
        const result = await executeSingleTool(tool, block.input, context, permissionCtx)
        result.message.content[0].tool_use_id = block.id
        return { block, ...result }
      })

      for (const result of results) {
        if (result.aborted) {
          yield { type: 'aborted', data: { reason: context.signal?.reason?.message || 'aborted' } }
          return
        }
        yield { type: 'tool_result', data: result }
      }
    } else {
      // 串行执行写入工具
      for (const block of batch.blocks) {
        if (context.signal?.aborted) {
          yield { type: 'aborted', data: { reason: context.signal.reason?.message || 'aborted' } }
          return
        }

        yield { type: 'tool_start', data: { name: block.name, id: block.id } }

        const tool = tools.find(t => t.name === block.name)
        if (!tool) {
          yield {
            type: 'tool_result',
            data: {
              block,
              message: createToolResultMessage(block.id, `Unknown tool: ${block.name}`, true),
            },
          }
          continue
        }

        const result = await executeSingleTool(tool, block.input, context, permissionCtx)
        result.message.content[0].tool_use_id = block.id
        yield { type: 'tool_result', data: { block, ...result } }
      }
    }
  }
}
