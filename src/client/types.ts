/**
 * 客户端用到的宿主契约最小面。
 *
 * 这些类型不引用 `@deepseek-ai/dsh-client-*` 包：浏览器 bundle 只能 require
 * 宿主壳提供的白名单模块，类型层也不引入未随宿主发布的依赖。字段名与
 * `dsh-client-ui-conversation` 的 `InputState` / `InputActions` 保持一致。
 */

import type { ComponentType } from 'react'

/** 翻译函数；键缺省时回退到中文词典。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string

/** 输入框状态切片；只声明本插件读取的字段。 */
export interface InputState {
  /** 剪贴板文本投影，与 textarea.value 应逐字符一致。 */
  readonly draft: string
  /** 草稿版本号，每次变更严格递增。 */
  readonly draftRev: number
  /** 输入框阶段；非 plain 时入口按钮禁用。 */
  readonly phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'
}

/** 输入框动作；本票只使用 setDraft 与 submit。 */
export interface InputActions {
  setDraft(text: string): void
  submit(): void
}

/** 快照选择器 hook；选择器返回值变化时触发重渲染。 */
export interface SnapshotSelectorHook<T> {
  <S>(selector: (state: T) => S): S
}

/** 会话当前模型选择（宿主 `modelSelection` 投影里的条目）。 */
export interface SessionModelSelection {
  readonly provider?: string
  readonly model?: string
  readonly reasoningEffort?: string
}

/** 会话 `modelSelection` 投影：待生效优先，其次上次生效。 */
export interface ModelSelectionProjection {
  readonly lastUsed: SessionModelSelection | null
  readonly pending: SessionModelSelection | null
}

/** 宿主全局默认模型投影：`agentDefaultModel.currentSelection()` 的浏览器侧视图。 */
export interface DefaultModelProjection {
  readonly provider?: string
  readonly model?: string
  readonly reasoningEffort?: string
}

/** 本插件读取的两条宿主投影：会话 `modelSelection` 与全局 `defaultModel`。 */
export type ProjectionKey = 'modelSelection' | 'defaultModel'

/** 投影 key 到投影值的映射；hook 的 selector 类型据此收窄。 */
interface ProjectionValues {
  readonly modelSelection: ModelSelectionProjection
  readonly defaultModel: DefaultModelProjection
}

/** 投影读取 hook；只声明本插件读取的两条投影。 */
export type UseProjectionHook = <K extends ProjectionKey, S>(
  key: K,
  selector: (value: ProjectionValues[K] | undefined) => S,
) => S

/** 槽位组件拿到的标准 props（session scope）。 */
export interface SessionSlotProps {
  readonly useInput?: SnapshotSelectorHook<InputState>
  readonly inputActions?: InputActions
  readonly useProjection?: UseProjectionHook
}

/** 带 locale 的槽位 props。 */
export interface LocalizedSlotProps extends SessionSlotProps {
  readonly t?: Translate
  /** 打开卡片时读取的配置快照；测试或宿主缺省时回落到默认值。 */
  readonly config?: () => RuntimeConfig
}

/** 客户端需要的配置子集。 */
export interface RuntimeConfig {
  readonly maxInputChars: number
  readonly defaultTemplateId: string
  readonly stream: boolean
  /** 指定模型（provider/model）；缺省表示会话默认模型。仅用于卡片底部展示。 */
  readonly modelOverride?: string | null
  /** 指定推理等级；缺省表示跟随模型默认。 */
  readonly reasoningEffort?: string | null
}

/** 槽位注册选项；只声明本插件用到的字段。 */
export interface SlotOptions {
  readonly name: string
  readonly id?: string
  readonly key?: string
  readonly order?: number
  readonly locale?: string
  /**
   * 槽位注入回调：宿主传入该槽位组件将收到的 props，返回注入给组件的额外属性。
   *
   * 声明成 `LocalizedSlotProps` 是本仓库唯一依赖的宿主契约面（`useInput` /
   * `useProjection` 等），设置页据此读取会话投影。实参是可选的：真实宿主对
   * `plugins.bundle.config` 无参调用，实现必须容错取值。
   */
  readonly inject?: (props?: LocalizedSlotProps) => Record<string, unknown>
}

/** 宿主配置表单快照；字段与 `dsh-client-ui-settings` 的 ConfigFormSnapshot 一致。 */
export interface ConfigFormSnapshot<T> {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly value: T | undefined
  readonly base: unknown
  readonly user: unknown
  readonly revision: number | undefined
  readonly writable: boolean
}

/** 宿主配置表单句柄；字段与 `dsh-client-ui-settings` 的 ConfigForm 一致。 */
export interface ConfigFormHandle<T> {
  getSnapshot(): ConfigFormSnapshot<T>
  subscribe(listener: () => void): () => void
  mutate(
    ops: readonly { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[],
    expectedRevision?: number,
  ): Promise<boolean>
}

/** 客户端 Cordis 上下文的最小面。 */
export interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): () => void
  readonly locale: {
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void
    bind(ns: string): Translate
  }
  readonly slots: {
    inject(slotName: string, callback: () => () => void): () => void
    register(options: SlotOptions, component: ComponentType<LocalizedSlotProps>): () => void
  }
  readonly configForms?: {
    get<T>(namespace: string): ConfigFormHandle<T>
  }
}
