// ============================================================
// 模块 8: 工具编排 — 并发/串行执行
// ============================================================

import { createToolResultMessage } from '../types/messages.mjs'
import { assertSafeToolName, assertSafeToolUseId } from '../utils/extensionNames.mjs'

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
  const permission = await permissionCtx.check(tool, input)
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
    const result = await tool.call(input, context)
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
    const isSafe = tool?.isReadOnly(block.input) ?? false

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

      const promises = batch.blocks.map(async (block) => {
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

      const results = await Promise.all(promises)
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
