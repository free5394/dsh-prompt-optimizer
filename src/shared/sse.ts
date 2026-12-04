/**
 * SSE 增量解析器。
 *
 * 两端共用：服务端不需要它，客户端用 `push` 喂文本块、`end` 收尾。解析只认
 * `event` 与 `data` 两个字段，注释行（keep-alive）直接丢弃。
 */

import type { SseEventName, SseFrame } from './api.ts'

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
    return { event: name as SseEventName, data: parsed } as SseFrame
  }
}

/** 帧的静态校验；返回问题描述或 undefined。 */
function problemOf(name: string, payload: string): string | undefined {
  if (name.length === 0) return payload.length === 0 ? undefined : '数据帧缺少 event 名'
  if (!EVENT_NAMES.includes(name as SseEventName)) return `未知事件 ${name}`
  if (payload.length === 0) return `事件 ${name} 缺少 data`
  return undefined
}

/** 一次性解析完整文本，便于测试与日志回放。 */
export function parseSse(text: string): SseFrame[] {
  const parser = new SseParser()
  return [...parser.push(text), ...parser.end()]
}
