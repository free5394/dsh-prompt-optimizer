/**
 * 浏览器端接口层单测：SSE 断连、错误帧与 HTTP 错误映射。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { ApiFailure, runOptimize } from '../src/client/api.ts'
import type { ErrorCode, SseError, SseStart } from '../src/shared/api.ts'
import { ERROR_RETRYABLE } from '../src/shared/errors.ts'

const originalFetch = globalThis.fetch
const encoder = new TextEncoder()

afterEach(() => {
  globalThis.fetch = originalFetch
})

function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

function mockFetch(response: Response): void {
  globalThis.fetch = async () => response
}

describe('runOptimize', () => {
  it('流在 done 之前结束时抛出可重试的 E_MODEL_FAILED', async () => {
    mockFetch(
      sseResponse([
        'event: start\ndata: {"requestId":"req_1","templateId":"user-basic","mode":"user","model":{"provider":"p","model":"m"}}\n\n',
        'event: delta\ndata: {"requestId":"req_1","text":"半截"}\n\n',
      ]),
    )
    const started: SseStart[] = []
    await assert.rejects(
      runOptimize(
        { prompt: '原始提示词', mode: 'user', stream: true },
        {
          onStart: (frame) => started.push(frame),
          onDelta: () => {},
          onDone: () => {},
          onError: () => {},
        },
      ),
      (error: unknown) => {
        assert.ok(error instanceof ApiFailure)
        assert.equal(error.code, 'E_MODEL_FAILED')
        assert.equal(error.retryable, true)
        return true
      },
    )
    assert.equal(started.length, 1)
  })

  it('error 帧交给 onError 而不是抛异常', async () => {
    mockFetch(
      sseResponse([
        'event: error\ndata: {"requestId":"req_2","code":"E_MODEL_FAILED","message":"上游失败","retryable":true}\n\n',
      ]),
    )
    const errors: SseError[] = []
    await runOptimize(
      { prompt: '原始提示词', mode: 'user', stream: true },
      { onDelta: () => {}, onDone: () => {}, onError: (frame) => errors.push(frame) },
    )
    assert.deepEqual(errors, [
      { requestId: 'req_2', code: 'E_MODEL_FAILED', message: '上游失败', retryable: true },
    ])
  })

  it('HTTP 409 映射成 E_NO_MODEL', async () => {
    mockFetch(
      new Response(JSON.stringify({ code: 'E_NO_MODEL', message: '未配置可用模型' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    )
    await assert.rejects(
      runOptimize(
        { prompt: '原始提示词', mode: 'user', stream: true },
        { onDelta: () => {}, onDone: () => {}, onError: () => {} },
      ),
      (error: unknown) => {
        assert.ok(error instanceof ApiFailure)
        assert.equal(error.code, 'E_NO_MODEL')
        assert.equal(error.retryable, false)
        return true
      },
    )
  })

  it('帧形状错误按 E_MODEL_FAILED 归因', async () => {
    mockFetch(
      sseResponse([
        'event: start\ndata: {"requestId":"req_3","templateId":"user-basic","mode":"user","model":{"provider":"p","model":"m"}}\n\n',
        'event: delta\ndata: {"requestId":"req_3"}\n\n',
      ]),
    )
    await assert.rejects(
      runOptimize(
        { prompt: '原始提示词', mode: 'user', stream: true },
        { onDelta: () => {}, onDone: () => {}, onError: () => {} },
      ),
      (error: unknown) => {
        assert.ok(error instanceof ApiFailure)
        assert.equal(error.code, 'E_MODEL_FAILED')
        assert.equal(error.retryable, true)
        return true
      },
    )
  })
})

describe('toFailure 的状态码兜底', () => {
  /** 没有错误体可读时，状态码如何归因；D-1 已裁决 502 / 499 维持现状。 */
  const CASES: readonly (readonly [number, ErrorCode])[] = [
    [401, 'E_AUTH'],
    [403, 'E_AUTH'],
    [409, 'E_NO_MODEL'],
    [413, 'E_TOO_LONG'],
    [500, 'E_INTERNAL'],
    [502, 'E_INTERNAL'],
    [503, 'E_INTERNAL'],
    [499, 'E_BAD_REQUEST'],
    [418, 'E_BAD_REQUEST'],
  ]

  for (const [status, code] of CASES) {
    it(`HTTP ${String(status)} 映射成 ${code}`, async () => {
      mockFetch(new Response('没有错误体', { status, headers: { 'content-type': 'text/plain' } }))
      await assert.rejects(
        runOptimize(
          { prompt: '原始提示词', mode: 'user', stream: true },
          { onDelta: () => {}, onDone: () => {}, onError: () => {} },
        ),
        (error: unknown) => {
          assert.ok(error instanceof ApiFailure)
          assert.equal(error.code, code)
          assert.equal(error.retryable, ERROR_RETRYABLE[code])
          return true
        },
      )
    })
  }

  it('流式响应 body 为 null 时抛 E_INTERNAL（S-10）', async () => {
    mockFetch(
      new Response(null, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      }),
    )
    await assert.rejects(
      runOptimize(
        { prompt: '原始提示词', mode: 'user', stream: true },
        { onDelta: () => {}, onDone: () => {}, onError: () => {} },
      ),
      (error: unknown) => {
        assert.ok(error instanceof ApiFailure)
        assert.equal(error.code, 'E_INTERNAL')
        assert.equal(error.retryable, ERROR_RETRYABLE.E_INTERNAL)
        return true
      },
    )
  })
})
