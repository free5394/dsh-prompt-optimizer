/**
 * 服务端探针与客户端解析器的单元测试。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CONFIG_DEFAULTS } from '../src/shared/config.ts'
import { configEvidence, runServerProbes, type ServerProbeInput } from '../src/server/probes.ts'

function fullInput(overrides: Partial<ServerProbeInput> = {}): ServerProbeInput {
  return {
    webServer: { register: () => () => {} },
    connection: { admit: () => ({ peer: {} }) },
    llm: { stream: async () => undefined },
    llmModels: { list: async () => [] },
    agentDefaultModel: {
      base: 'deepseek',
      currentSelection(this: { base: string }) {
        return { provider: this.base, model: 'chat' }
      },
    },
    tools: { register: () => {} },
    configDefaults: CONFIG_DEFAULTS,
    configSchema: { uid: 'config', meta: {} },
    ...overrides,
  }
}

describe('runServerProbes', () => {
  it('服务齐全时七项探针全部 pass', () => {
    const results = runServerProbes(fullInput())
    assert.equal(results.length, 7)
    assert.deepEqual(
      results.map((result) => result.id),
      [
        'webServer.register',
        'connection.admit',
        'llm.stream',
        'llmModels',
        'agentDefaultModel.currentSelection',
        'tools.register',
        'schemastery.Config',
      ],
    )
    assert.ok(results.every((result) => result.status === 'pass'))
    const selection = results.find((result) => result.id === 'agentDefaultModel.currentSelection')
    assert.match(selection?.evidence ?? '', /deepseek/)
  })

  it('缺 llmModels 时判 fail 并写明降级路径', () => {
    const results = runServerProbes(fullInput({ llmModels: undefined }))
    const probe = results.find((result) => result.id === 'llmModels')
    assert.equal(probe?.status, 'fail')
    assert.match(probe?.evidence ?? '', /降级为 ctx\.llm/)
  })

  it('llmModels 证据不硬编码宿主版本号', () => {
    const results = runServerProbes(fullInput({ llmModels: undefined }))
    const evidence = results.find((result) => result.id === 'llmModels')?.evidence ?? ''
    assert.doesNotMatch(evidence, /\d+\.\d+\.\d+/)
    assert.match(evidence, /宿主未暴露 llmModels 服务/)
  })

  it('四条存在性判据的证据只陈述「为函数」，不声称行为已验证', () => {
    const results = runServerProbes(fullInput())
    const existenceOnly = [
      ['webServer.register', 'ctx.webServer.register 为函数'],
      ['connection.admit', 'ctx.connection.admit 为函数'],
      ['llm.stream', 'ctx.llm.stream 为函数'],
      ['tools.register', 'ctx.tools.register 为函数'],
    ] as const
    for (const [id, expected] of existenceOnly) {
      const evidence = results.find((result) => result.id === id)?.evidence ?? ''
      assert.equal(evidence, expected)
      assert.doesNotMatch(evidence, /路由已注册|调用成功|放行/)
    }
  })

  it('currentSelection 抛错时记录错误信息', () => {
    const results = runServerProbes(
      fullInput({
        agentDefaultModel: {
          currentSelection: () => {
            throw new Error('no model')
          },
        },
      }),
    )
    const probe = results.find((result) => result.id === 'agentDefaultModel.currentSelection')
    assert.equal(probe?.status, 'fail')
    assert.match(probe?.evidence ?? '', /no model/)
  })

  it('缺服务时逐项 fail', () => {
    const results = runServerProbes({
      webServer: undefined,
      connection: undefined,
      llm: undefined,
      llmModels: undefined,
      agentDefaultModel: undefined,
      tools: undefined,
      configDefaults: CONFIG_DEFAULTS,
      configSchema: undefined,
    })
    assert.equal(results.filter((result) => result.status === 'fail').length, 7)
  })

  it('接受可调用的 schemastery schema', () => {
    function schema(this: unknown) {}
    Object.assign(schema, { uid: 'config', meta: {} })
    const results = runServerProbes(fullInput({ configSchema: schema }))
    const probe = results.find((result) => result.id === 'schemastery.Config')
    assert.equal(probe?.status, 'pass')
  })

  it('默认值被改动时 Config 探针 fail', () => {
    const results = runServerProbes(
      fullInput({ configDefaults: { ...CONFIG_DEFAULTS, maxInputChars: 25_000 } }),
    )
    const probe = results.find((result) => result.id === 'schemastery.Config')
    assert.equal(probe?.status, 'fail')
  })
})

describe('configEvidence', () => {
  it('按固定键序输出一行 JSON', () => {
    assert.equal(
      configEvidence(CONFIG_DEFAULTS),
      '{"defaultTemplateId":"user-basic","templateDir":"~/.dsh/prompt-optimizer/templates","maxInputChars":20000}',
    )
  })

  it('旧对象多带 modelOverride 与 stream 时证据不包含这些键', () => {
    const legacy = {
      ...CONFIG_DEFAULTS,
      modelOverride: 'deepseek-official/deepseek-chat',
      stream: true,
    } as unknown as typeof CONFIG_DEFAULTS
    const evidence = configEvidence(legacy)
    assert.equal(
      evidence,
      '{"defaultTemplateId":"user-basic","templateDir":"~/.dsh/prompt-optimizer/templates","maxInputChars":20000}',
    )
    assert.equal(evidence.includes('modelOverride'), false)
    assert.equal(evidence.includes('stream'), false)
  })
})
