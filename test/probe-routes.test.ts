/**
 * 探针路由的单元测试。
 *
 * 意图：两条诊断探针路由必须「默认拒绝」——路由以 `auth: 'required'` 注册，由宿主
 * WebServer 在进入 handler 前完成准入；插件自身只接受 GET，非 GET 返回 405。
 * 这里用 fake ctx 捕获 `webServer.register` 注册的 handler 与 `auth`，再喂入构造
 * 出来的 req/res，验证状态码、响应头与注册的准入策略。
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'

import { apply, PROBE_PATH, PROBE_STREAM_PATH, type HostContext } from '../src/index.ts'
import { OPTIMIZE_PATH, RELOAD_PATH, TEMPLATES_PATH } from '../src/shared/api.ts'

interface CapturedResponse {
  status: number
  headers: Record<string, string | number>
  body: string
  ended: boolean
}

interface Handler {
  kind?: string
  path: string
  auth?: string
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
    register(route: {
      kind?: string
      path: string
      auth?: string
      handler: (req: never, res: never) => void
    }) {
      handlers.push({
        kind: route.kind,
        path: route.path,
        auth: route.auth,
        run: route.handler as unknown as Handler['run'],
      })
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

/** 跑一条探针路由：建 fake ctx、apply、取 handler 并 invoke，返回 res。 */
function callRoute(services: Record<string, unknown>, path: string, method: string): FakeResponse {
  const { ctx, handlers } = fakeCtx(services)
  apply(ctx)
  return invoke(handlerFor(handlers, path), method).res
}

describe('探针路由：方法收紧', () => {
  for (const path of [PROBE_PATH, PROBE_STREAM_PATH]) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      it(`${path} 拒绝 ${method} 并声明 allow: GET`, () => {
        const res = callRoute({ connection: { admit: () => ({}) } }, path, method)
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
    const res = callRoute({ connection: { admit: () => ({}) } }, PROBE_PATH, 'HEAD')
    assert.equal(res.status, 405)
  })
})

describe('探针路由：路由注册显式声明 auth: required', () => {
  it('五条路由都注册为 auth: required', () => {
    const { ctx, handlers } = fakeCtx({ connection: { admit: () => ({}) } })
    apply(ctx)
    assert.deepEqual(
      handlers.map((handler) => [handler.path, handler.auth]),
      [
        [PROBE_PATH, 'required'],
        [PROBE_STREAM_PATH, 'required'],
        [TEMPLATES_PATH, 'required'],
        [RELOAD_PATH, 'required'],
        [OPTIMIZE_PATH, 'required'],
      ],
    )
  })

  it('五条路由都注册为 kind: exact，避免前缀匹配吞掉相邻路径', () => {
    const { ctx, handlers } = fakeCtx({ connection: { admit: () => ({}) } })
    apply(ctx)
    assert.deepEqual(
      handlers.map((handler) => [handler.path, handler.kind]),
      [
        [PROBE_PATH, 'exact'],
        [PROBE_STREAM_PATH, 'exact'],
        [TEMPLATES_PATH, 'exact'],
        [RELOAD_PATH, 'exact'],
        [OPTIMIZE_PATH, 'exact'],
      ],
    )
  })
})

describe('探针路由：不再自检鉴权，由宿主准入把关', () => {
  it('connection 缺失时插件不返回 503，GET probe 仍产出七项探针（admit 项 fail）', () => {
    const res = callRoute({}, PROBE_PATH, 'GET')
    const snapshot = res.snapshot()

    assert.equal(snapshot.status, 200)
    const body = JSON.parse(snapshot.body) as { probes: Array<{ id: string; status: string }> }
    assert.equal(body.probes.length, 7)
    const admit = body.probes.find((probe) => probe.id === 'connection.admit')
    assert.equal(admit?.status, 'fail')
  })

  it('connection 缺失时 GET stream 仍进入 SSE 响应', () => {
    const { ctx, handlers } = fakeCtx({})
    apply(ctx)
    const { req, res } = invoke(handlerFor(handlers, PROBE_STREAM_PATH), 'GET')

    assert.equal(res.status, 200)
    assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8')
    req.emit('close')
  })
})

describe('探针路由：正常行为不变', () => {
  it('GET probe 返回 200 与七项探针', () => {
    // 不覆盖 webServer：注册桩本身就带 register 方法，正好让该项探针判 pass。
    const res = callRoute({ connection: { admit: () => ({}) } }, PROBE_PATH, 'GET')
    const snapshot = res.snapshot()

    assert.equal(snapshot.status, 200)
    assert.equal(snapshot.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(snapshot.headers['cache-control'], 'no-store')
    const body = JSON.parse(snapshot.body) as {
      probes: Array<{ id: string; status: string; evidence: string }>
    }
    assert.equal(body.probes.length, 7)
    assert.equal(body.probes[0]?.id, 'webServer.register')
    const admit = body.probes.find((probe) => probe.id === 'connection.admit')
    assert.equal(admit?.status, 'pass')
    assert.equal(admit?.evidence, 'ctx.connection.admit 为函数')
  })

  it('GET stream 返回 SSE 响应头', () => {
    const { ctx, handlers } = fakeCtx({ connection: { admit: () => ({}) } })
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
