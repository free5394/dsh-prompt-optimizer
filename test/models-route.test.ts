/**
 * `GET /models` 单测：清单聚合、部分失败、宿主缺接口降级、缓存与 200 空清单。
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, it } from 'node:test'

import type { ModelsResponse } from '../src/shared/api.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'
import type { LlmLike, LlmModelInfo } from '../src/server/host.ts'
import { clearModelsCache, modelsHandler, type RouteDeps } from '../src/server/routes.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'

const CONFIG: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

const TEMPLATES = createTemplateLibrary({ dir: mkdtempSync(join(tmpdir(), 'dsh-po-models-')) })

class FakeRequest extends EventEmitter {
  method = 'GET'
  headers: Record<string, string> = {}
}

class FakeResponse extends EventEmitter {
  statusCode = 0
  headers: Record<string, string> = {}
  chunks: string[] = []
  writableEnded = false
  headersSent = false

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
    this.writableEnded = true
    this.emit('finish')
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

/** 调一次 `GET /models`，返回状态码与解析后的响应体。 */
async function getModels(routeDeps: RouteDeps): Promise<{ status: number; body: ModelsResponse }> {
  const req = new FakeRequest()
  const res = new FakeResponse()
  modelsHandler(routeDeps)(req as unknown as IncomingMessage, res as unknown as ServerResponse)
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { status: res.statusCode, body: JSON.parse(res.body()) as ModelsResponse }
}

const MODELS: Record<string, readonly LlmModelInfo[]> = {
  alpha: [
    { id: 'a1', name: 'Alpha One' },
    { id: 'a2', name: 'Alpha Two' },
  ],
  beta: [{ id: 'b1', name: 'Beta One' }],
}

function fullLlm(overrides: Partial<LlmLike> = {}): LlmLike {
  return {
    stream: async function* () {},
    listProviders: () => [
      { id: 'alpha', name: 'Alpha' },
      { id: 'beta', name: 'Beta' },
    ],
    listModels: async (provider) => MODELS[provider] ?? [],
    resolveModelInfo: async (provider) =>
      provider === 'alpha'
        ? {
            reasoning: {
              efforts: [
                { id: 'low', name: '低' },
                { id: 'high', name: '高' },
              ],
              defaultEffort: 'low',
            },
          }
        : { reasoning: { efforts: [{ id: 'medium', name: '中' }] } },
    ...overrides,
  }
}

beforeEach(() => {
  clearModelsCache()
})

describe('GET /models', () => {
  it('聚合 provider、模型与推理等级', async () => {
    const { status, body } = await getModels(deps({ llm: () => fullLlm() }))
    assert.equal(status, 200)
    assert.deepEqual(body.failures, [])
    assert.deepEqual(body.providers, [
      {
        id: 'alpha',
        name: 'Alpha',
        models: [
          {
            id: 'a1',
            name: 'Alpha One',
            reasoning: {
              efforts: [
                { id: 'low', name: '低' },
                { id: 'high', name: '高' },
              ],
              defaultEffort: 'low',
            },
          },
          {
            id: 'a2',
            name: 'Alpha Two',
            reasoning: {
              efforts: [
                { id: 'low', name: '低' },
                { id: 'high', name: '高' },
              ],
              defaultEffort: 'low',
            },
          },
        ],
      },
      {
        id: 'beta',
        name: 'Beta',
        models: [
          {
            id: 'b1',
            name: 'Beta One',
            reasoning: { efforts: [{ id: 'medium', name: '中' }] },
          },
        ],
      },
    ])
  })

  it('单条失败只记 failures，其余照常返回', async () => {
    const llm = fullLlm({
      listModels: async (provider) => {
        if (provider === 'beta') throw new Error('beta 不可用')
        return MODELS.alpha ?? []
      },
      resolveModelInfo: async (provider, model) => {
        if (model === 'a2') throw new Error('模型元数据读取失败')
        return { reasoning: { efforts: [{ id: 'low', name: '低' }] } }
      },
    })
    const { status, body } = await getModels(deps({ llm: () => llm }))
    assert.equal(status, 200)
    assert.deepEqual(
      body.providers.map((provider) => provider.id),
      ['alpha'],
    )
    assert.deepEqual(body.providers[0]?.models, [
      { id: 'a1', name: 'Alpha One', reasoning: { efforts: [{ id: 'low', name: '低' }] } },
      { id: 'a2', name: 'Alpha Two', reasoning: { efforts: [] } },
    ])
    assert.deepEqual(
      body.failures.map((failure) => failure.id),
      ['alpha/a2', 'beta'],
    )
  })

  it('宿主缺清单接口时退回默认模型单条', async () => {
    const llm: LlmLike = { stream: async function* () {} }
    const { status, body } = await getModels(deps({ llm: () => llm }))
    assert.equal(status, 200)
    assert.deepEqual(body.failures, [])
    assert.deepEqual(body.providers, [
      {
        id: 'deepseek-official',
        name: 'deepseek-official',
        models: [{ id: 'deepseek-flash', name: 'deepseek-flash', reasoning: { efforts: [] } }],
      },
    ])
  })

  it('降级路径同样解析默认模型的等级与默认等级（M-6 / OCR-23）', async () => {
    const llm: LlmLike = {
      stream: async function* () {},
      resolveModelInfo: async () => ({
        id: 'deepseek-flash',
        name: 'DeepSeek Flash',
        reasoning: {
          efforts: [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
          ],
          defaultEffort: 'low',
        },
      }),
    }
    const { status, body } = await getModels(deps({ llm: () => llm }))
    assert.equal(status, 200)
    assert.deepEqual(body.failures, [])
    assert.deepEqual(body.providers[0]?.models[0], {
      id: 'deepseek-flash',
      name: 'deepseek-flash',
      reasoning: {
        efforts: [
          { id: 'low', name: '低' },
          { id: 'high', name: '高' },
        ],
        defaultEffort: 'low',
      },
    })
  })

  it('宿主缺清单接口且无默认模型时返回空清单', async () => {
    const llm: LlmLike = { stream: async function* () {} }
    const { status, body } = await getModels(
      deps({ llm: () => llm, defaultModel: () => undefined }),
    )
    assert.equal(status, 200)
    assert.deepEqual(body.providers, [])
    assert.equal(body.failures.length, 1)
  })

  it('宿主没有 llm 服务时返回 200 空清单', async () => {
    const { status, body } = await getModels(deps())
    assert.equal(status, 200)
    assert.deepEqual(body.providers, [])
    assert.equal(body.failures.length, 1)
  })

  it('listProviders 抛错时返回 200 空清单并记 failure', async () => {
    const llm = fullLlm({
      listProviders: () => {
        throw new Error('宿主接口异常')
      },
    })
    const { status, body } = await getModels(deps({ llm: () => llm }))
    assert.equal(status, 200)
    assert.deepEqual(body.providers, [])
    assert.deepEqual(body.failures, [{ id: 'listProviders', message: '宿主接口异常' }])
  })

  it('60 秒内命中缓存，不重复读宿主', async () => {
    let calls = 0
    const llm = fullLlm({
      listProviders: () => {
        calls += 1
        return [{ id: 'alpha', name: 'Alpha' }]
      },
    })
    const routeDeps = deps({ llm: () => llm })
    await getModels(routeDeps)
    await getModels(routeDeps)
    assert.equal(calls, 1)
  })

  it('非 GET 方法返回 405', async () => {
    const req = new FakeRequest()
    req.method = 'POST'
    const res = new FakeResponse()
    modelsHandler(deps())(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    assert.equal(res.statusCode, 405)
  })
})
