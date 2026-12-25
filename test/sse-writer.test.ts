/**
 * SSE 写侧单测：帧形、单帧上限、心跳间隔与「半死连接不挂死写侧」。
 *
 * 路由层的事务性用例（参数校验、模板解析、非流式回退）仍在
 * `test/routes.test.ts`；这里只给 `sse-writer.ts` 一个不建优化请求的最小口。
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { describe, it } from 'node:test'

import { parseSse } from '../src/shared/sse.ts'
import type { LlmStreamChunk } from '../src/server/host.ts'
import { MAX_SSE_FRAME_BYTES, frame, sseError, writeSseStream } from '../src/server/sse-writer.ts'

/** 等一拍；写侧全是微任务 + 事件，20ms 足够。 */
/** 只实现写侧用到的成员；`write` 的返回值可注入，用来制造背压。 */
class FakeResponse extends EventEmitter {
  headers: Record<string, string> = {}
  chunks: string[] = []
  writableEnded = false
  destroyed = false
  /** `write` 的返回值；返回 false 表示等 drain。 */
  acceptWrites = true

  writeHead(_status: number, headers: Record<string, string> = {}): this {
    this.headers = { ...headers }
    return this
  }

  write(chunk: string): boolean {
    if (this.destroyed) {
      this.emit('close')
      return false
    }
    this.chunks.push(chunk)
    return this.acceptWrites
  }

  end(): this {
    if (!this.writableEnded) {
      this.writableEnded = true
      this.emit('finish')
    }
    return this
  }

  body(): string {
    return this.chunks.join('')
  }
}

const FLUSH = () => new Promise((resolve) => setTimeout(resolve, 20))

function streamOf(chunks: LlmStreamChunk[]): AsyncIterable<LlmStreamChunk> {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

/** 永不完结的流：用来观察等流期间的心跳。 */
function stalling(): AsyncIterable<LlmStreamChunk> {
  return {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }),
  }
}

function write(
  res: FakeResponse,
  chunks: AsyncIterable<LlmStreamChunk>,
  signal = new AbortController(),
  keepAliveMs?: number,
): { finished: () => boolean } {
  let finished = false
  writeSseStream({
    res: res as unknown as ServerResponse,
    chunks,
    requestId: 'req_test',
    templateId: 'user-basic',
    mode: 'user',
    route: { provider: 'p', model: 'm' },
    startedAt: Date.now() - 5,
    controller: signal,
    markFinished: () => {
      finished = true
    },
    ...(keepAliveMs === undefined ? {} : { keepAliveMs }),
  })
  return { finished: () => finished }
}

describe('frame / sseError', () => {
  it('frame 是「event + data + 空行」三段式，data 为 JSON', () => {
    assert.equal(frame('delta', { text: '你好' }), 'event: delta\ndata: {"text":"你好"}\n\n')
  })

  it('sseError 的 retryable 取自共享码表', () => {
    assert.deepEqual(sseError('req_1', 'E_MODEL_FAILED', '失败'), {
      requestId: 'req_1',
      code: 'E_MODEL_FAILED',
      message: '失败',
      retryable: true,
    })
    assert.equal(sseError('req_1', 'E_BAD_REQUEST', '参数').retryable, false)
  })
})

describe('writeSseStream', () => {
  it('正常流：start → delta → done，响应头按规格，收尾时 markFinished', async () => {
    const res = new FakeResponse()
    const result = write(
      res,
      streamOf([
        { type: 'text-delta', text: '第一段' },
        { type: 'text-delta', text: '第二段' },
        { type: 'usage', usage: { inputTokens: 3 } },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
    )
    await FLUSH()

    assert.deepEqual(
      parseSse(res.body()).map((item) => item.event),
      ['start', 'delta', 'delta', 'done'],
    )
    assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8')
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.headers['x-accel-buffering'], 'no')
    assert.equal(res.writableEnded, true)
    assert.equal(result.finished(), true)
  })

  it('单帧超上限：发 error 帧，不再发 done', async () => {
    const res = new FakeResponse()
    write(res, streamOf([{ type: 'text-delta', text: 'x'.repeat(MAX_SSE_FRAME_BYTES + 1) }]))
    await FLUSH()

    const frames = parseSse(res.body())
    assert.deepEqual(
      frames.map((item) => item.event),
      ['start', 'error'],
    )
    assert.match(JSON.stringify(frames.at(-1)?.data), /单帧输出超过 65536 字节上限/)
  })

  it('上游 aborted 分块：发 E_ABORTED error 帧，不再发 done', async () => {
    const res = new FakeResponse()
    write(
      res,
      streamOf([
        { type: 'text-delta', text: '半截' },
        { type: 'finish', reason: { kind: 'aborted' } },
      ]),
    )
    await FLUSH()

    const frames = parseSse(res.body())
    assert.deepEqual(
      frames.map((item) => item.event),
      ['start', 'delta', 'error'],
    )
    assert.deepEqual(frames.at(-1)?.data, {
      requestId: 'req_test',
      code: 'E_ABORTED',
      message: '模型调用失败',
      retryable: false,
    })
    assert.equal(res.writableEnded, true)
  })

  it('流进行中被 abort：立即收尾，不发 done，也不发 error', async () => {
    const res = new FakeResponse()
    const controller = new AbortController()
    write(
      res,
      (async function* () {
        controller.abort()
        yield { type: 'text-delta' as const, text: '半' }
        await new Promise(() => undefined)
      })(),
      controller,
    )
    await FLUSH()

    const events = parseSse(res.body()).map((item) => item.event)
    assert.equal(events.includes('done'), false)
    assert.equal(events.includes('error'), false)
    assert.equal(res.writableEnded, true)
  })

  it('响应已结束（headersSent 或 writableEnded）时直接返回，不写任何帧', () => {
    const res = new FakeResponse()
    res.writableEnded = true
    const result = write(res, streamOf([{ type: 'text-delta', text: 'x' }]))
    assert.equal(res.chunks.length, 0)
    assert.equal(result.finished(), false)
  })

  it('写侧返回 false 时等 drain 再写下一帧，超时也继续（退出码 0）', async () => {
    const res = new FakeResponse()
    res.acceptWrites = false
    write(
      res,
      streamOf([
        { type: 'text-delta', text: '甲' },
        { type: 'text-delta', text: '乙' },
      ]),
    )
    await FLUSH()
    assert.equal(res.chunks.length, 1, 'start 帧发出后卡在 delta 的背压上')

    res.emit('drain')
    res.acceptWrites = true
    await FLUSH()
    assert.deepEqual(
      parseSse(res.body()).map((item) => item.event),
      ['start', 'delta', 'delta', 'done'],
    )
  })

  it('等流期间按 keepAliveMs 发 keep-alive 注释帧', async () => {
    const res = new FakeResponse()
    write(res, stalling(), undefined, 20)
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.match(res.body(), /: keep-alive\n\n/)
  })

  it('提前结束的流不发 keep-alive 注释帧', async () => {
    const res = new FakeResponse()
    write(res, streamOf([{ type: 'finish', reason: { kind: 'stop' } }]), undefined, 20)
    await FLUSH()
    assert.equal(res.body().includes(': keep-alive'), false)
  })

  it('单帧精确等于 65536 字节时放行并正常 done（S-10）', async () => {
    const res = new FakeResponse()
    const base = frame('delta', { requestId: 'req_test', text: '' })
    const exactLen = MAX_SSE_FRAME_BYTES - Buffer.byteLength(base, 'utf8')
    write(res, streamOf([{ type: 'text-delta', text: 'x'.repeat(exactLen) }]))
    await FLUSH()

    const frames = parseSse(res.body())
    assert.deepEqual(
      frames.map((item) => item.event),
      ['start', 'delta', 'done'],
    )
  })

  it('单帧精确等于 65537 字节时触发 E_MODEL_FAILED 拒绝（S-10）', async () => {
    const res = new FakeResponse()
    const base = frame('delta', { requestId: 'req_test', text: '' })
    const overLen = MAX_SSE_FRAME_BYTES + 1 - Buffer.byteLength(base, 'utf8')
    write(res, streamOf([{ type: 'text-delta', text: 'x'.repeat(overLen) }]))
    await FLUSH()

    const frames = parseSse(res.body())
    assert.deepEqual(
      frames.map((item) => item.event),
      ['start', 'error'],
    )
    assert.match(JSON.stringify(frames.at(-1)?.data), /E_MODEL_FAILED/)
  })
})
