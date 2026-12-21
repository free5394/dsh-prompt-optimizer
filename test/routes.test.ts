/**
 * 路由层单测：方法校验、清单不含正文、SSE 帧序列与非流式回退。
 *
 * 鉴权由宿主 WebServer 在路由层完成，路由处理器不再自检，因此这里不再有
 * 401/403 拒绝用例；对应断言移到 `probe-routes.test.ts` 的 `auth: 'required'`
 * 注册检查，真实宿主下的准入行为在 `docs/spikes/host-contract-probes.md` §6
 * 的临时实例实测中验证（未登录 401、带会话 200）。
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { parseSse } from '../src/shared/sse.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'
import { MAX_BODY_BYTES } from '../src/shared/api.ts'
import { sendJson } from '../src/server/http.ts'
import { BUILTIN_TEMPLATES } from '../src/server/builtin-templates.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import type { LlmLike, LlmStreamChunk } from '../src/server/host.ts'
import {
  optimizeHandler,
  reloadHandler,
  templatesHandler,
  type RouteDeps,
} from '../src/server/routes.ts'
import { runOptimizeTool } from '../src/server/tool.ts'

const CONFIG: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

/** 只含内置模板的库；目录不存在时按空目录处理。 */
const MISSING_TEMPLATE_DIR = mkdtempSync(join(tmpdir(), 'dsh-po-routes-'))
rmSync(MISSING_TEMPLATE_DIR, { recursive: true, force: true })
const TEMPLATES = createTemplateLibrary({ dir: MISSING_TEMPLATE_DIR })

class FakeRequest extends EventEmitter {
  method = 'POST'
  headers: Record<string, string> = {
    'accept-language': 'zh-CN',
    'content-type': 'application/json',
  }
  destroyed = false
  private readonly payload: string | undefined

  constructor(payload?: string) {
    super()
    this.payload = payload
  }

  start(): void {
    if (this.payload !== undefined) this.emit('data', Buffer.from(this.payload, 'utf8'))
    this.emit('end')
  }

  destroy(): void {
    this.destroyed = true
  }
}

class FakeResponse extends EventEmitter {
  statusCode = 0
  headers: Record<string, string> = {}
  chunks: string[] = []
  writableEnded = false
  headersSent = false
  private resolveFinished: (() => void) | undefined
  readonly finished = new Promise<void>((resolve) => {
    this.resolveFinished = resolve
  })

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.statusCode = status
    this.headers = { ...headers }
    this.headersSent = true
    return this
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }

  end(payload?: string): this {
    if (payload !== undefined) this.chunks.push(payload)
    if (!this.writableEnded) {
      this.writableEnded = true
      this.resolveFinished?.()
      this.emit('finish')
    }
    return this
  }

  body(): string {
    return this.chunks.join('')
  }
}

function deps(overrides: Partial<RouteDeps> = {}): RouteDeps {
  return {
    config: () => CONFIG,
    templates: () => TEMPLATES,
    llm: () => undefined,
    defaultModel: () => ({
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
    }),
    version: '0.1.0',
    ...overrides,
  }
}

function streamOf(chunks: LlmStreamChunk[]): AsyncIterable<LlmStreamChunk> {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

/** 先吐一帧再永久挂起，用来模拟客户端断开时的进行中流。 */
function stallingLlm(): AsyncIterable<LlmStreamChunk> {
  return (async function* () {
    yield { type: 'text-delta' as const, text: '半' }
    await new Promise(() => undefined)
  })()
}

async function post(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  body: unknown,
): Promise<FakeResponse> {
  const req = new FakeRequest(JSON.stringify(body))
  const res = new FakeResponse()
  handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  req.start()
  await res.finished
  return res
}

describe('GET /templates', () => {
  it('返回清单且不含模板正文', () => {
    const req = new FakeRequest()
    req.method = 'GET'
    const res = new FakeResponse()
    templatesHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(res.body()) as {
      version: string
      templates: Record<string, unknown>[]
      errors: unknown[]
      templateDirExists: boolean
    }
    assert.equal(body.version, '0.1.0')
    assert.equal(body.templates.length, BUILTIN_TEMPLATES.length)
    assert.equal('content' in (body.templates[0] ?? {}), false)
    assert.equal(body.templates[0]?.version, '1.0.0')
    assert.deepEqual(body.errors, [])
    assert.equal(body.templateDirExists, false)
    assert.equal(res.headers['cache-control'], 'no-store')
  })

  it('非 GET 方法返回 405', () => {
    const req = new FakeRequest()
    req.method = 'POST'
    const res = new FakeResponse()
    templatesHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    assert.equal(res.statusCode, 405)
  })
})

describe('POST /reload', () => {
  it('重扫用户模板目录并返回可用数量', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-po-reload-'))
    try {
      writeFileSync(
        join(dir, 'custom.json'),
        JSON.stringify({
          id: 'user-custom',
          mode: 'user',
          name: { zh: '自定义', en: 'Custom' },
          description: { zh: '说明', en: 'Description' },
          content: {
            zh: [
              { role: 'system', text: '系统' },
              { role: 'user', text: '{{originalPrompt}}' },
            ],
            en: [
              { role: 'system', text: 'System' },
              { role: 'user', text: '{{originalPrompt}}' },
            ],
          },
        }),
        'utf8',
      )
      const library = createTemplateLibrary({ dir })
      const res = await post(reloadHandler(deps({ templates: () => library })), {})
      assert.equal(res.statusCode, 200)
      const body = JSON.parse(res.body()) as {
        reloaded: boolean
        count: number
        errors: unknown[]
      }
      assert.equal(body.reloaded, true)
      assert.equal(body.count, 1)
      assert.deepEqual(body.errors, [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('非 POST 方法返回 405 并声明 allow', () => {
    const req = new FakeRequest()
    req.method = 'GET'
    const res = new FakeResponse()
    reloadHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    assert.equal(res.statusCode, 405)
    assert.equal(res.headers.allow, 'POST')
  })
})

describe('POST /optimize', () => {
  it('无 llm 服务时返回 E_NO_MODEL', async () => {
    const res = await post(optimizeHandler(deps()), { prompt: '你好', mode: 'user' })
    assert.equal(res.statusCode, 409)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_NO_MODEL')
  })

  it('配置覆盖的模型不可用时返回 E_NO_MODEL', async () => {
    const llm = {
      stream: () => streamOf([]),
      resolveModelInfo: async () => {
        throw new Error('model not found')
      },
    }
    const res = await post(
      optimizeHandler(
        deps({ llm: () => llm, config: () => ({ ...CONFIG, modelOverride: 'foo/bar' }) }),
      ),
      { prompt: '你好', mode: 'user' },
    )
    assert.equal(res.statusCode, 409)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_NO_MODEL')
  })

  it('配置模型与请求体的推理等级一起下发到 llm.stream', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
      resolveModelInfo: async () => ({
        reasoning: {
          efforts: [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
          ],
        },
      }),
    }
    const res = await post(
      optimizeHandler(
        deps({
          llm: () => llm,
          config: () => ({ ...CONFIG, modelOverride: 'foo/bar', reasoningEffort: 'high' }),
        }),
      ),
      { prompt: '你好', mode: 'user', stream: false, reasoningEffort: 'low' },
    )
    assert.equal(res.statusCode, 200)
    assert.equal(seen?.provider, 'foo')
    assert.equal(seen?.model, 'bar')
    assert.equal(seen?.reasoningEffort, 'low')
  })

  it('配置模型不支持的推理等级返回 E_NO_MODEL', async () => {
    const llm = {
      stream: () => streamOf([]),
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'low', name: '低' }] } }),
    }
    const res = await post(
      optimizeHandler(
        deps({
          llm: () => llm,
          config: () => ({ ...CONFIG, modelOverride: 'foo/bar', reasoningEffort: 'bogus' }),
        }),
      ),
      { prompt: '你好', mode: 'user', stream: false },
    )
    assert.equal(res.statusCode, 409)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_NO_MODEL')
  })

  it('宿主未声明等级清单时放行配置的推理等级（空数组不等于不支持）', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
      // 宿主未提供等级信息：`efforts` 为空数组（`04-api.md` §5.3）。
      resolveModelInfo: async () => ({ reasoning: { efforts: [] } }),
    }
    const res = await post(
      optimizeHandler(
        deps({
          llm: () => llm,
          config: () => ({ ...CONFIG, modelOverride: 'foo/bar', reasoningEffort: 'high' }),
        }),
      ),
      { prompt: '你好', mode: 'user', stream: false },
    )
    assert.equal(res.statusCode, 200)
    assert.equal(seen?.reasoningEffort, 'high')
  })

  it('宿主未返回 reasoning 字段时同样放行配置的推理等级', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
      resolveModelInfo: async () => ({}),
    }
    const res = await post(
      optimizeHandler(
        deps({
          llm: () => llm,
          config: () => ({ ...CONFIG, modelOverride: 'foo/bar', reasoningEffort: 'high' }),
        }),
      ),
      { prompt: '你好', mode: 'user', stream: false },
    )
    assert.equal(res.statusCode, 200)
    assert.equal(seen?.reasoningEffort, 'high')
  })

  it('跟随会话默认时用 sessionModel 及其推理等级', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
      stream: false,
      sessionModel: { provider: 'session-p', model: 'session-m', reasoningEffort: 'medium' },
    })
    assert.equal(res.statusCode, 200)
    assert.equal(seen?.provider, 'session-p')
    assert.equal(seen?.model, 'session-m')
    assert.equal(seen?.reasoningEffort, 'medium')
  })

  it('形状非法的 sessionModel 按未提供回落，不返回 E_BAD_REQUEST（04-api §4.1）', async () => {
    let seen: { provider: string; model: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
      stream: false,
      sessionModel: { provider: 'session-p' },
    })
    assert.equal(res.statusCode, 200)
    // 回落到 defaultModel 的 currentSelection，而不是把整个请求判成 400。
    assert.equal(seen?.provider, 'deepseek-official')
    assert.equal(seen?.model, 'deepseek-flash')
  })

  it('sessionModel 的推理等级形状非法时同样只丢弃该字段', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
      stream: false,
      sessionModel: { provider: 'session-p', model: 'session-m', reasoningEffort: 42 },
    })
    assert.equal(res.statusCode, 200)
    assert.equal(seen?.provider, 'deepseek-official')
    assert.equal(seen?.model, 'deepseek-flash')
  })

  it('工具路径同样忽略形状非法的 sessionModel 与等级（M-7）', async () => {
    let seen: { provider: string; model: string; reasoningEffort?: string } | undefined
    const llm = {
      stream: (options: { provider: string; model: string; reasoningEffort?: string }) => {
        seen = options
        return streamOf([
          { type: 'text-delta', text: 'ok' },
          { type: 'finish', reason: { kind: 'stop' } },
        ])
      },
    }
    const depsFor = deps({ llm: () => llm })
    const result = await runOptimizeTool(
      depsFor,
      { prompt: '你好', mode: 'user', sessionModel: 'not-an-object', reasoningEffort: 7 },
      new AbortController().signal,
    )
    assert.equal(result.text, 'ok')
    // 工具调用只读配置：非法字段不影响路由解析。
    assert.equal(seen?.provider, 'deepseek-official')
    assert.equal(seen?.model, 'deepseek-flash')
  })

  it('流式返回 start/delta/done，done.text 为完整结果', async () => {
    const llm = {
      stream: () =>
        streamOf([
          { type: 'text-delta', text: '你' },
          { type: 'text-delta', text: '好' },
          { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
    })
    assert.equal(res.statusCode, 200)
    const frames = parseSse(res.body())
    assert.deepEqual(
      frames.map((frame) => frame.event),
      ['start', 'delta', 'delta', 'done'],
    )
    const done = frames.at(-1)?.data as { text: string; usage?: { inputTokens?: number } }
    assert.equal(done.text, '你好')
    assert.equal(done.usage?.inputTokens, 10)
  })

  it('模型 finish=error 时发 error 帧且 retryable=true', async () => {
    const llm = {
      stream: () =>
        streamOf([
          { type: 'text-delta', text: '半' },
          { type: 'finish', reason: { kind: 'error', failure: { message: '上游失败' } } },
        ]),
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
    })
    const frames = parseSse(res.body())
    assert.equal(frames.at(-1)?.event, 'error')
    const error = frames.at(-1)?.data as { code: string; retryable: boolean }
    assert.equal(error.code, 'E_MODEL_FAILED')
    assert.equal(error.retryable, true)
  })

  it('stream=false 时返回 JSON 结果', async () => {
    const llm = {
      stream: () =>
        streamOf([
          { type: 'text-delta', text: '完整结果' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
      stream: false,
    })
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(res.body()) as { text: string; requestId: string; templateId: string }
    assert.equal(body.text, '完整结果')
    assert.match(body.requestId, /^req_[a-z2-7]{26}$/)
    assert.equal(body.templateId, 'user-basic')
  })

  it('缺少 JSON Content-Type 时返回 400（04-api §1）', async () => {
    const req = new FakeRequest(JSON.stringify({ prompt: '你好', mode: 'user' }))
    delete req.headers['content-type']
    const res = new FakeResponse()
    optimizeHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    req.start()
    await res.finished

    assert.equal(res.statusCode, 400)
    const body = JSON.parse(res.body()) as { code: string; message: string; requestId?: string }
    assert.equal(body.code, 'E_BAD_REQUEST')
    assert.match(body.message, /Content-Type/)
    assert.match(body.requestId ?? '', /^req_[a-z2-7]{26}$/)
  })

  it('参数错误优先于长度错误（04-api §6 顺序）', async () => {
    const res = await post(optimizeHandler(deps()), {
      prompt: 'x'.repeat(CONFIG.maxInputChars + 1),
      mode: '不存在的模式',
    })
    assert.equal(res.statusCode, 400)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_BAD_REQUEST')
  })

  it('超长输入在调用模型前返回 413', async () => {
    const res = await post(optimizeHandler(deps({ llm: () => ({ stream: () => streamOf([]) }) })), {
      prompt: 'x'.repeat(CONFIG.maxInputChars + 1),
      mode: 'user',
    })
    assert.equal(res.statusCode, 413)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_TOO_LONG')
  })

  it('请求体超过 256 KiB 时返回 400 并断开请求', async () => {
    const req = new FakeRequest('x'.repeat(MAX_BODY_BYTES + 1))
    const res = new FakeResponse()
    optimizeHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    req.start()
    await res.finished

    assert.equal(res.statusCode, 400)
    const body = JSON.parse(res.body()) as { code: string; message: string }
    assert.equal(body.code, 'E_BAD_REQUEST')
    assert.match(body.message, /256 KiB/)
    assert.equal(req.destroyed, true)
  })

  it('非法 JSON 返回 400', async () => {
    const req = new FakeRequest('{')
    const res = new FakeResponse()
    optimizeHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    req.start()
    await res.finished

    assert.equal(res.statusCode, 400)
    assert.equal((JSON.parse(res.body()) as { code: string }).code, 'E_BAD_REQUEST')
  })

  it('非 POST 方法返回 405 并带 allow 头', async () => {
    const req = new FakeRequest()
    req.method = 'GET'
    const res = new FakeResponse()
    optimizeHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)

    assert.equal(res.statusCode, 405)
    assert.equal(res.headers.allow, 'POST')
  })

  it('stream=false 时把 usage 透传到响应体', async () => {
    const llm = {
      stream: () =>
        streamOf([
          { type: 'text-delta', text: '结果' },
          { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
      stream: false,
    })
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(res.body()) as { usage?: { inputTokens?: number } }
    assert.equal(body.usage?.inputTokens, 7)
  })

  it('客户端断开后中止上游请求', async () => {
    let signal: AbortSignal | undefined
    const llm = {
      stream: (options: { signal: AbortSignal }) => {
        signal = options.signal
        return (async function* () {
          yield { type: 'text-delta' as const, text: '半' }
          await new Promise(() => undefined)
        })()
      },
    }
    const req = new FakeRequest(JSON.stringify({ prompt: '你好', mode: 'user' }))
    const res = new FakeResponse()
    optimizeHandler(deps({ llm: () => llm }))(
      req as unknown as IncomingMessage,
      res as unknown as ServerResponse,
    )
    req.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    res.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.equal(signal?.aborted, true)
  })

  it('断开后不再追加写', async () => {
    const req = new FakeRequest(JSON.stringify({ prompt: '你好', mode: 'user' }))
    const res = new FakeResponse()
    optimizeHandler(deps({ llm: () => ({ stream: () => stallingLlm() }) }))(
      req as unknown as IncomingMessage,
      res as unknown as ServerResponse,
    )
    req.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    res.emit('close')
    const before = res.chunks.length
    await new Promise((resolve) => setTimeout(resolve, 40))

    assert.equal(res.chunks.length, before)
  })

  it('断开后不发 done 也不发 error 帧', async () => {
    const req = new FakeRequest(JSON.stringify({ prompt: '你好', mode: 'user' }))
    const res = new FakeResponse()
    optimizeHandler(deps({ llm: () => ({ stream: () => stallingLlm() }) }))(
      req as unknown as IncomingMessage,
      res as unknown as ServerResponse,
    )
    req.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    res.emit('close')
    await new Promise((resolve) => setTimeout(resolve, 20))

    const events = parseSse(res.body()).map((frame) => frame.event)
    assert.equal(events.includes('start'), true)
    assert.equal(events.includes('done'), false)
    assert.equal(events.includes('error'), false)
  })

  it('单帧输出超过 64 KiB 上限时转 error 帧 E_MODEL_FAILED', async () => {
    const llm = {
      stream: () =>
        streamOf([
          { type: 'text-delta', text: 'x'.repeat(64 * 1024 + 1) },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    }
    const res = await post(optimizeHandler(deps({ llm: () => llm })), {
      prompt: '你好',
      mode: 'user',
    })
    const frames = parseSse(res.body())
    const last = frames.at(-1)
    assert.equal(last?.event, 'error')
    assert.equal((last?.data as { code: string } | undefined)?.code, 'E_MODEL_FAILED')
    assert.equal(frames.filter((frame) => frame.event === 'done').length, 0, 'error 与 done 互斥')
  })

  it('写侧返回 false 时等 drain 再继续', async () => {
    class BlockingOnceResponse extends FakeResponse {
      private blocked = false

      override write(chunk: string): boolean {
        super.write(chunk)
        if (this.blocked) return true
        this.blocked = true
        return false
      }
    }
    const req = new FakeRequest(JSON.stringify({ prompt: '你好', mode: 'user' }))
    const res = new BlockingOnceResponse()
    const chunks: LlmStreamChunk[] = [
      { type: 'text-delta', text: '第一' },
      { type: 'text-delta', text: '第二' },
    ]
    optimizeHandler(deps({ llm: () => ({ stream: () => streamOf(chunks) }) }))(
      req as unknown as IncomingMessage,
      res as unknown as ServerResponse,
    )
    req.start()
    await new Promise((resolve) => setTimeout(resolve, 10))
    res.emit('drain')
    await res.finished

    assert.equal(res.statusCode, 200)
    const body = res.body()
    assert.match(body, /event: start/)
    assert.match(body, /event: delta/)
    assert.match(body, /event: done/)
  })
})

describe('响应守卫', () => {
  it('headersSent 为真时不再写响应', () => {
    const res = new FakeResponse()
    res.headersSent = true
    sendJson(res as unknown as ServerResponse, 200, { ok: true })

    assert.equal(res.statusCode, 0)
    assert.equal(res.chunks.length, 0)
    assert.equal(res.writableEnded, false)
  })
})

describe('工具与卡片一致', () => {
  it('同一输入下 text/templateId/mode 与 HTTP 响应相同', async () => {
    const llm = (): LlmLike => ({
      stream: () =>
        streamOf([
          { type: 'text-delta', text: '统一' },
          { type: 'text-delta', text: '结果' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
    })
    // 工具没有 Accept-Language，按正文判语言；这里用中文正文，与 accept-language: zh-CN 同一条模板。
    const res = await post(optimizeHandler(deps({ llm })), {
      prompt: '写清楚',
      mode: 'user',
      stream: false,
    })
    assert.equal(res.statusCode, 200)
    const body = JSON.parse(res.body()) as { text: string; templateId: string; mode: string }

    const value = await runOptimizeTool(
      {
        config: () => CONFIG,
        templates: () => TEMPLATES,
        llm,
        defaultModel: () => ({
          currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
        }),
      },
      { prompt: '写清楚', mode: 'user' },
      new AbortController().signal,
    )

    assert.equal(value.text, body.text)
    assert.equal(value.templateId, body.templateId)
    assert.equal(value.mode, body.mode)
  })
})
