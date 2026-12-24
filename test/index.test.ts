/**
 * 插件主体的注册行为：`optimize_prompt` 走惰性 `inject` 等 `tools` 服务，
 * 拿到后经 `scope.effect` 注册，卸载交给 Cordis。
 *
 * 只测「注册路径」；真实宿主里 `tools` 何时就绪、注册后如何被调用，
 * 需要宿主环境，不在单测覆盖范围。
 */

import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { describe, it } from 'node:test'

import { apply, type HostContext } from '../src/index.ts'

interface FakeTools {
  registered: { name: string }[]
  disposed: boolean
  service: { register: (definition: { name: string }) => () => void }
}

function makeTools(): FakeTools {
  const fake: FakeTools = {
    registered: [],
    disposed: false,
    service: {
      register(definition) {
        fake.registered.push(definition)
        return () => {
          fake.disposed = true
        }
      },
    },
  }
  return fake
}

function makeCtx(services: Record<string, unknown>): {
  ctx: HostContext
  injectDeps: (readonly string[])[]
  effectLabels: string[]
  disposers: (() => void)[]
} {
  const injectDeps: (readonly string[])[] = []
  const effectLabels: string[] = []
  const disposers: (() => void)[] = []
  const ctx: HostContext = {
    effect(callback, label) {
      effectLabels.push(label ?? '')
      const disposer = callback()
      if (typeof disposer === 'function') disposers.push(disposer)
      return () => {}
    },
    get(name) {
      return services[name]
    },
    inject(deps, callback) {
      injectDeps.push(deps)
      callback(ctx)
      return undefined
    },
  }
  return { ctx, injectDeps, effectLabels, disposers }
}

describe('optimize_prompt 工具注册', () => {
  it('通过惰性 inject 等待 tools 服务', () => {
    const tools = makeTools()
    const { ctx, injectDeps } = makeCtx({ tools: tools.service })
    apply(ctx)
    assert.deepEqual(injectDeps, [['tools']])
  })

  it('tools 就绪后注册 optimize_prompt，并用 scope.effect 接管卸载', () => {
    const tools = makeTools()
    const { ctx, effectLabels, disposers } = makeCtx({ tools: tools.service })
    apply(ctx)
    assert.equal(tools.registered.length, 1)
    assert.equal(tools.registered[0]?.name, 'optimize_prompt')
    assert.ok(effectLabels.includes('prompt-optimizer: optimize_prompt'))
    assert.equal(disposers.length, 1)
    disposers[0]?.()
    assert.equal(tools.disposed, true)
  })

  it('没有 tools 服务时不注册、不抛错', () => {
    const { ctx, effectLabels } = makeCtx({})
    assert.doesNotThrow(() => apply(ctx))
    assert.equal(effectLabels.includes('prompt-optimizer: optimize_prompt'), false)
  })
})

describe('插件图标资源', () => {
  it('icon/icon.png 存在且不超过 256 KiB（FR-26 / AC-28）', () => {
    const size = statSync(new URL('../icon/icon.png', import.meta.url)).size
    assert.ok(size > 0 && size <= 256 * 1024, `icon.png 体积超出 256 KiB：${String(size)}`)
  })
})
