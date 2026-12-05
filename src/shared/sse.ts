/**
 * SSE 增量解析器。
 *
 * 两端共用：服务端不需要它，客户端用 `push` 喂文本块、`end` 收尾。解析只认
 * `event` 与 `data` 两个字段，注释行（keep-alive）直接丢弃。
 */

import { ERROR_CODES } from './errors.ts'
import type { ErrorCode, ModelRoute, OptimizeMode, SseDone, SseEventName, SseFrame } from './api.ts'

/** 协议内允许的帧事件名。 */
const EVENT_NAMES: readonly SseEventName[] = ['start', 'delta', 'done', 'error']

/** 数据不是合法 JSON 或事件名不在协议内。 */
export class SseParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SseParseError'
  }
}

/** 增量 SSE 解析器。 */
export class SseParser {
  private buffer = ''
  private eventName = ''
  private dataLines: string[] = []

  /** 喂入一段文本，返回本次凑齐的完整帧。 */
  push(chunk: string): SseFrame[] {
    this.buffer += chunk
    const frames: SseFrame[] = []
    for (;;) {
      const breakAt = this.buffer.search(/\r\n|\r|\n/)
      if (breakAt < 0) return frames
      const newlineLength = this.buffer.startsWith('\r\n', breakAt) ? 2 : 1
      const line = this.buffer.slice(0, breakAt)
      this.buffer = this.buffer.slice(breakAt + newlineLength)
      const frame = this.consumeLine(line)
      if (frame !== undefined) frames.push(frame)
    }
  }

  /** 流结束时调用；残留的半帧按协议丢弃。 */
  end(): SseFrame[] {
    this.buffer = ''
    this.eventName = ''
    this.dataLines = []
    return []
  }

  private consumeLine(line: string): SseFrame | undefined {
    if (line.length === 0) return this.dispatch()
    if (line.startsWith(':')) return undefined
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') this.eventName = value
    else if (field === 'data') this.dataLines.push(value)
    return undefined
  }

  private dispatch(): SseFrame | undefined {
    const name = this.eventName
    const payload = this.dataLines.join('\n')
    this.eventName = ''
    this.dataLines = []
    if (name.length === 0 && payload.length === 0) return undefined
    const problem = problemOf(name, payload)
    if (problem !== undefined) throw new SseParseError(problem)
    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch {
      throw new SseParseError(`事件 ${name} 的数据不是合法 JSON`)
    }
    return frameOf(name as SseEventName, parsed)
  }
}

/** 帧的静态校验；返回问题描述或 undefined。 */
function problemOf(name: string, payload: string): string | undefined {
  if (name.length === 0) return payload.length === 0 ? undefined : '数据帧缺少 event 名'
  if (!EVENT_NAMES.includes(name as SseEventName)) return `未知事件 ${name}`
  if (payload.length === 0) return `事件 ${name} 缺少 data`
  return undefined
}

function fail(name: SseEventName, detail: string): never {
  throw new SseParseError(`事件 ${name} 的 ${detail}`)
}

/** data 必须是普通对象；数组与 null 都不算。 */
function asRecord(value: unknown, name: SseEventName): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(name, 'data 不是对象')
  }
  return value as Record<string, unknown>
}

function textOf(record: Record<string, unknown>, key: string, name: SseEventName): string {
  const value = record[key]
  if (typeof value !== 'string') fail(name, `${key} 不是字符串`)
  return value
}

function numberOf(record: Record<string, unknown>, key: string, name: SseEventName): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(name, `${key} 不是有限数字`)
  return value
}

function booleanOf(record: Record<string, unknown>, key: string, name: SseEventName): boolean {
  const value = record[key]
  if (typeof value !== 'boolean') fail(name, `${key} 不是布尔值`)
  return value
}

function modeOf(record: Record<string, unknown>, name: SseEventName): OptimizeMode {
  const value = record.mode
  if (value !== 'user' && value !== 'system' && value !== 'iterate') {
    fail(name, 'mode 不是 user/system/iterate')
  }
  return value
}

function errorCodeOf(record: Record<string, unknown>, name: SseEventName): ErrorCode {
  const value = record.code
  if (typeof value !== 'string' || !ERROR_CODES.includes(value as ErrorCode)) {
    fail(name, 'code 不在错误码表内')
  }
  return value as ErrorCode
}

function modelOf(record: Record<string, unknown>, name: SseEventName): ModelRoute {
  const model = asRecord(record.model, name)
  return { provider: textOf(model, 'provider', name), model: textOf(model, 'model', name) }
}

function usageOf(record: Record<string, unknown>, name: SseEventName): SseDone['usage'] {
  const usage = record.usage
  if (usage === undefined) return undefined
  const source = asRecord(usage, name)
  const out: { inputTokens?: number; outputTokens?: number } = {}
  if (source.inputTokens !== undefined) {
    out.inputTokens = numberOf(source, 'inputTokens', name)
  }
  if (source.outputTokens !== undefined) {
    out.outputTokens = numberOf(source, 'outputTokens', name)
  }
  return out
}

/** 按事件名把 data 收敛成协议内的形状；字段缺失或类型不符一律抛 `SseParseError`。 */
function frameOf(name: SseEventName, parsed: unknown): SseFrame {
  const data = asRecord(parsed, name)
  switch (name) {
    case 'start':
      return {
        event: name,
        data: {
          requestId: textOf(data, 'requestId', name),
          templateId: textOf(data, 'templateId', name),
          mode: modeOf(data, name),
          model: modelOf(data, name),
        },
      }
    case 'delta':
      return {
        event: name,
        data: {
          requestId: textOf(data, 'requestId', name),
          text: textOf(data, 'text', name),
        },
      }
    case 'done':
      return {
        event: name,
        data: {
          requestId: textOf(data, 'requestId', name),
          text: textOf(data, 'text', name),
          durationMs: numberOf(data, 'durationMs', name),
          ...(data.usage === undefined ? {} : { usage: usageOf(data, name) }),
        },
      }
    case 'error':
      return {
        event: name,
        data: {
          requestId: textOf(data, 'requestId', name),
          code: errorCodeOf(data, name),
          message: textOf(data, 'message', name),
          retryable: booleanOf(data, 'retryable', name),
        },
      }
  }
}

/** 一次性解析完整文本，便于测试与日志回放。 */
export function parseSse(text: string): SseFrame[] {
  const parser = new SseParser()
  return [...parser.push(text), ...parser.end()]
}
