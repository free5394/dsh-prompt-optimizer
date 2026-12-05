/**
 * 探针路由的单元测试。
 *
 * 意图：两条诊断探针路由必须「默认拒绝」——只接受 GET，鉴权能力缺失时返回 503，
 * 而不是静默放行。这里用 fake ctx 捕获 `webServer.register` 注册的 handler，
 * 再喂入构造出来的 req/res，验证状态码与响应头。
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'

import { apply, PROBE_PATH, PROBE_STREAM_PATH, type HostContext } from '../src/index.ts'

interface CapturedResponse {
  status: number
  headers: Record<string, string | number>
  body: string
  ended: boolean
}

interface Handler {
  path: string
  run: (req: FakeRequest, res: FakeResponse) => void
}

/** 最小的 IncomingMessage 替身：只需要 method 与 close 事件。 */
class FakeRequest extends EventEmitter {
  constructor(readonly method: string) {
    super()
  }
}

/** 最小的 ServerResponse 替身：记录 writeHead / write / end。 */
class FakeResponse {
  status = 0
  headers: Record<string, string | number> = {}
  chunks: string[] = []
  ended = false

  writeHead(status: number, headers: Record<string, string | number> = {}): this {
    this.status = status
    this.headers = { ...headers }
    return this
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.chunks.push(chunk)
    this.ended = true
    return this
  }

  snapshot(): CapturedResponse {
    return {
      status: this.status,
      headers: this.headers,
      body: this.chunks.join(''),
      ended: this.ended,
    }
  }
}

/** 构造 fake ctx：`ctx.get` 返回给定服务表，`webServer.register` 捕获 handler。 */
function fakeCtx(services: Record<string, unknown>): { ctx: HostContext; handlers: Handler[] } {
  const handlers: Handler[] = []
  const webServer = {
    register(route: { path: string; handler: (req: never, res: never) => void }) {
      handlers.push({ path: route.path, run: route.handler as unknown as Handler['run'] })
      return () => {}
    },
  }
  const table: Record<string, unknown> = { webServer, ...services }
  const ctx: HostContext = {
    effect(callback: () => (() => void) | void) {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    get(name: string) {
      return table[name]
    },
    // fake 环境里服务视作「立即就绪」：直接同步执行惰性回调。
    inject(_deps: readonly string[], callback: (scope: HostContext) => void) {
      callback(ctx)
      return undefined
    },
  }
  return { ctx, handlers }
}

function handlerFor(handlers: Handler[], path: string): Handler {
  const found = handlers.find((handler) => handler.path === path)
  assert.ok(found, `未注册路由 ${path}`)
  return found
}

function invoke(handler: Handler, method: string): { req: FakeRequest; res: FakeResponse } {
  const req = new FakeRequest(method)
  const res = new FakeResponse()
  handler.run(req, res)
  return { req, res }
}

describe('探针路由：方法收紧', () => {
  for (const path of [PROBE_PATH, PROBE_STREAM_PATH]) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      it(`${path} 拒绝 ${method} 并声明 allow: GET`, () => {
        const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => undefined } })
        apply(ctx)
        const { res } = invoke(handlerFor(handlers, path), method)
        const snapshot = res.snapshot()

        assert.equal(snapshot.status, 405)
        assert.equal(snapshot.headers.allow, 'GET')
        assert.equal(snapshot.headers['cache-control'], 'no-store')
        assert.equal(JSON.parse(snapshot.body).rejected, 405)
        assert.equal(snapshot.ended, true)
      })
    }
  }

  it('HEAD 同样不是 GET，返回 405', () => {
    const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => undefined } })
    apply(ctx)
    const { res } = invoke(handlerFor(handlers, PROBE_PATH), 'HEAD')
    assert.equal(res.status, 405)
  })
})

describe('探针路由：鉴权能力缺失即拒绝', () => {
  for (const path of [PROBE_PATH, PROBE_STREAM_PATH]) {
    it(`${path} 在 connection 缺失时返回 503`, () => {
      const { ctx, handlers } = fakeCtx({})
      apply(ctx)
      const { res } = invoke(handlerFor(handlers, path), 'GET')
      const snapshot = res.snapshot()

      assert.equal(snapshot.status, 503)
      assert.equal(snapshot.headers['cache-control'], 'no-store')
      assert.match(JSON.parse(snapshot.body).reason, /requestRejection 不可用/)
    })

    it(`${path} 在 requestRejection 抛错时返回 503`, () => {
      const { ctx, handlers } = fakeCtx({
        connection: {
          requestRejection() {
            throw new Error('boom')
          },
        },
      })
      apply(ctx)
      const { res } = invoke(handlerFor(handlers, path), 'GET')
      assert.equal(res.status, 503)
    })
  }
})

describe('探针路由：鉴权正常时行为不变', () => {
  for (const path of [PROBE_PATH, PROBE_STREAM_PATH]) {
    it(`${path} 透传 requestRejection 的 401`, () => {
      const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => 401 } })
      apply(ctx)
      const { res } = invoke(handlerFor(handlers, path), 'GET')
      const snapshot = res.snapshot()

      assert.equal(snapshot.status, 401)
      assert.equal(snapshot.headers['cache-control'], 'no-store')
      assert.equal(JSON.parse(snapshot.body).rejected, 401)
    })
  }

  it('GET probe 同源放行时返回 200 与七项探针', () => {
    // 不覆盖 webServer：注册桩本身就带 register 方法，正好让该项探针判 pass。
    const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => undefined } })
    apply(ctx)
    const { res } = invoke(handlerFor(handlers, PROBE_PATH), 'GET')
    const snapshot = res.snapshot()

    assert.equal(snapshot.status, 200)
    assert.equal(snapshot.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(snapshot.headers['cache-control'], 'no-store')
    const body = JSON.parse(snapshot.body) as { probes: Array<{ id: string }> }
    assert.equal(body.probes.length, 7)
    assert.equal(body.probes[0]?.id, 'webServer.register')
  })

  it('未认证的 POST 返回 403 而不是 405', () => {
    const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => 403 } })
    apply(ctx)
    const { res } = invoke(handlerFor(handlers, PROBE_PATH), 'POST')
    const snapshot = res.snapshot()

    assert.equal(snapshot.status, 403)
    assert.equal(JSON.parse(snapshot.body).rejected, 403)
  })

  it('GET stream 放行时返回 SSE 响应头', () => {
    const { ctx, handlers } = fakeCtx({ connection: { requestRejection: () => undefined } })
    apply(ctx)
    const { req, res } = invoke(handlerFor(handlers, PROBE_STREAM_PATH), 'GET')

    assert.equal(res.status, 200)
    assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8')
    assert.equal(res.headers['cache-control'], 'no-cache, no-transform')
    assert.equal(res.headers['x-accel-buffering'], 'no')
    // 关掉 120ms 定时器，避免测试进程被拖住。
    req.emit('close')
  })
})
