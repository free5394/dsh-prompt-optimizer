/**
 * SSE 编解码单测：分块、CRLF、注释、错误帧与坏帧。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { parseSse, SseParseError, SseParser } from '../src/shared/sse.ts'

describe('SseParser', () => {
  it('跨 chunk 拼出完整帧', () => {
    const parser = new SseParser()
    assert.deepEqual(parser.push('event: delta\ndata: {"requestId":"req_x","text":"你'), [])
    const frames = parser.push('好"}\n\n')
    assert.equal(frames.length, 1)
    assert.equal(frames[0]?.event, 'delta')
    assert.deepEqual(frames[0]?.data, { requestId: 'req_x', text: '你好' })
  })

  it('支持 CRLF 与注释行', () => {
    const frames = parseSse(
      ': keep-alive\r\n\r\nevent: start\r\ndata: {"requestId":"r","templateId":"user-basic","mode":"user","model":{"provider":"p","model":"m"}}\r\n\r\n',
    )
    assert.equal(frames.length, 1)
    assert.equal(frames[0]?.event, 'start')
  })

  it('支持多行 data', () => {
    const frames = parseSse('event: delta\ndata: {"requestId":"r",\ndata: "text":"a"}\n\n')
    assert.equal(frames.length, 1)
    assert.deepEqual(frames[0]?.data, { requestId: 'r', text: 'a' })
  })

  it('delta 缺少 text 时抛 SseParseError', () => {
    assert.throws(() => parseSse('event: delta\ndata: {"requestId":"r"}\n\n'), SseParseError)
  })

  it('done 的 durationMs 非数字时抛 SseParseError', () => {
    assert.throws(
      () => parseSse('event: done\ndata: {"requestId":"r","text":"t","durationMs":"1"}\n\n'),
      SseParseError,
    )
  })

  it('start 缺少 model 时抛 SseParseError', () => {
    assert.throws(
      () => parseSse('event: start\ndata: {"requestId":"r","templateId":"t","mode":"user"}\n\n'),
      SseParseError,
    )
  })

  it('识别 error 帧', () => {
    const frames = parseSse(
      'event: error\ndata: {"requestId":"r","code":"E_MODEL_FAILED","message":"boom","retryable":true}\n\n',
    )
    const frame = frames[0]
    assert.ok(frame !== undefined)
    assert.equal(frame.event, 'error')
    assert.equal((frame.data as { code: string }).code, 'E_MODEL_FAILED')
  })

  it('未知事件名抛 SseParseError', () => {
    assert.throws(() => parseSse('event: mystery\ndata: {}\n\n'), SseParseError)
  })

  it('非法 JSON 抛 SseParseError', () => {
    assert.throws(() => parseSse('event: delta\ndata: {oops}\n\n'), SseParseError)
  })

  it('流结束时丢弃残留半帧', () => {
    const parser = new SseParser()
    assert.deepEqual(parser.push('event: delta\ndata: {"te'), [])
    assert.deepEqual(parser.end(), [])
  })

  it('接受 system 模式的 start 帧', () => {
    const frames = parseSse(
      'event: start\ndata: {"requestId":"r","templateId":"t","mode":"system","model":{"provider":"p","model":"m"}}\n\n',
    )
    const frame = frames[0]
    assert.ok(frame !== undefined)
    assert.equal((frame.data as { mode: string }).mode, 'system')
  })
})
