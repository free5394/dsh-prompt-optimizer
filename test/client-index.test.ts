/**
 * 浏览器端装配：设置页槽位的 `inject` 必须真的把会话投影接进去。
 *
 * 这里钉住的是**接线**而不是组件行为：`ConfigForm` 的「跟随主会话默认（当前：…）」
 * 已经在组件测试里覆盖，但那段文案的输入来自 `inject` 返回的 `currentModel` /
 * `defaultModel`。只要 `inject` 少传一个，文案就永远退回通用写法，而组件测试
 * 照样全绿（总审核报告 B-1 / S-1 / OCR-34）。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import './jsdom.ts'

import { apply, name, inject } from '../src/client/index.tsx'
import { selectSessionModel } from '../src/client/EntryButton.tsx'
import type {
  ClientContext,
  LocalizedSlotProps,
  SessionModelSelection,
  SlotOptions,
  UseProjectionHook,
} from '../src/client/types.ts'

interface RegisteredSlot {
  readonly options: SlotOptions
  readonly injected: Record<string, unknown>
}

interface FakeClient {
  readonly ctx: ClientContext
  readonly slots: RegisteredSlot[]
  readonly effects: string[]
  readonly injectCalls: string[]
  readonly disposeAll: () => void
}

/** 构造一个最小客户端上下文：记录槽位注册与注入结果。 */
function makeClient(): FakeClient {
  const slots: RegisteredSlot[] = []
  const effects: string[] = []
  const injectCalls: string[] = []
  const disposers: (() => void)[] = []
  const ctx: ClientContext = {
    effect(callback, label) {
      effects.push(label ?? '')
      const disposer = callback()
      if (typeof disposer === 'function') disposers.push(disposer)
      return () => {}
    },
    locale: {
      register: () => () => {},
      bind: () => (key: string) => key,
    },
    slots: {
      inject(slotName, callback) {
        injectCalls.push(slotName)
        return callback()
      },
      register(options, _component) {
        // 宿主先调用 `inject` 拿注入属性，再把它们与槽位 props 合并传给组件；
        // 这里只关心注入结果，不渲染组件。
        const props: LocalizedSlotProps = {}
        const injected = options.inject === undefined ? {} : options.inject(props)
        slots.push({ options, injected })
        return () => {}
      },
    },
    configForms: {
      get: () =>
        ({
          getSnapshot: () => ({ status: 'ready', value: {}, revision: 0, writable: true }),
          subscribe: () => () => {},
          mutate: async () => true,
        }) as never,
    },
  }
  return {
    ctx,
    slots,
    effects,
    injectCalls,
    disposeAll: () => {
      for (const dispose of disposers) dispose()
    },
  }
}

/** 固定一条会话投影：按 key 返回给定值。 */
function projectionFrom(
  values: Partial<{
    modelSelection: {
      lastUsed: SessionModelSelection | null
      pending: SessionModelSelection | null
    }
    defaultModel: SessionModelSelection | null
  }>,
): UseProjectionHook {
  return ((key: string, selector: (value: unknown) => unknown) =>
    selector(values[key as keyof typeof values])) as UseProjectionHook
}

/** 取出设置页槽位注册项。 */
function configSlot(client: FakeClient): RegisteredSlot {
  const slot = client.slots.find((item) => item.options.name === 'plugins.bundle.config')
  assert.ok(slot !== undefined, '设置页槽位已注册')
  return slot
}

describe('浏览器端装配', () => {
  it('插件名与服务依赖保持稳定', () => {
    assert.equal(name, 'prompt-optimizer')
    assert.deepEqual(inject, ['slots', 'locale', 'configForms'])
  })

  it('inject 在没有实参时也不抛错（真实宿主无参调用）', () => {
    const client = makeClient()
    apply(client.ctx)
    const { options } = configSlot(client)
    // 真实宿主的 plugins.bundle.config 以无参形式调用 inject：直接读实参属性会
    // 抛 TypeError，整个设置页槽位被宿主替换成 data-slot-error 占位。
    const injected = options.inject?.() as { useProjection?: unknown; form?: unknown }
    assert.equal(injected.useProjection, undefined)
    assert.ok(injected.form !== undefined)
  })

  it('设置页 inject 把会话投影 hook 透传给 ConfigForm', () => {
    const client = makeClient()
    apply(client.ctx)
    const projection = projectionFrom({})
    const { options } = configSlot(client)
    const injected = options.inject?.({ useProjection: projection })
    assert.equal(injected?.useProjection, projection, 'useProjection 必须接线')
  })

  it('会话模型选择透传进「跟随主会话默认（当前：…）」的取值', () => {
    const client = makeClient()
    apply(client.ctx)
    // 宿主把带会话投影的 props 交给 inject。
    const { options } = configSlot(client)
    const injected = options.inject?.({
      useProjection: projectionFrom({
        modelSelection: {
          lastUsed: { provider: 'deepseek-official', model: 'deepseek-chat' },
          pending: null,
        },
      }),
    }) as { useProjection: UseProjectionHook }
    assert.deepEqual(injected.useProjection('modelSelection', selectSessionModel), {
      provider: 'deepseek-official',
      model: 'deepseek-chat',
    })
  })

  it('待生效选择优先于上次生效选择', () => {
    const client = makeClient()
    apply(client.ctx)
    const { options } = configSlot(client)
    const injected = options.inject?.({
      useProjection: projectionFrom({
        modelSelection: {
          lastUsed: { provider: 'p1', model: 'm1' },
          pending: { provider: 'p2', model: 'm2', reasoningEffort: 'high' },
        },
      }),
    }) as { useProjection: UseProjectionHook }
    assert.deepEqual(injected.useProjection('modelSelection', selectSessionModel), {
      provider: 'p2',
      model: 'm2',
      reasoningEffort: 'high',
    })
  })

  it('宿主不提供会话投影时透传 undefined，不凭空造 hook', () => {
    const client = makeClient()
    apply(client.ctx)
    const { options } = configSlot(client)
    const injected = options.inject?.({}) as { useProjection?: UseProjectionHook }
    assert.equal(injected.useProjection, undefined)
  })

  it('新会话没有选择时由 defaultModel 兜底，与服务端解析同序', () => {
    const client = makeClient()
    apply(client.ctx)
    const { options } = configSlot(client)
    const injected = options.inject?.({
      useProjection: projectionFrom({
        modelSelection: { lastUsed: null, pending: null },
        defaultModel: { provider: 'magpie', model: 'auto' },
      }),
    }) as { useProjection: UseProjectionHook }
    assert.equal(injected.useProjection('modelSelection', selectSessionModel), undefined)
    assert.deepEqual(
      injected.useProjection('defaultModel', (value) => value?.provider),
      'magpie',
    )
  })
})
