/**
 * 浏览器端插件入口。
 *
 * 只做四件事：注入样式、注册 locale、把入口按钮挂到
 * `conversation.input.left`、把探针节点挂到 `shell.overlay`。
 */

import { ConfigForm } from './ConfigForm.tsx'
import { fetchTemplates } from './api.ts'
import { configFromValues } from './config-ops.ts'
import { EntryButton } from './EntryButton.tsx'
import { EN, NS, translator, ZH } from './locale.ts'
import { STYLES, STYLE_ELEMENT_ID } from './styles.ts'
import { CONFIG_DEFAULTS } from '../shared/config.ts'
import type { ClientContext, LocalizedSlotProps, RuntimeConfig } from './types.ts'

/** 客户端插件名。 */
export const name = 'prompt-optimizer'

/** 依赖的宿主服务；缺任一服务时宿主不会调用 apply。 */
export const inject = ['slots', 'locale', 'configForms']

/** 透明探针节点：验证 `shell.overlay` 的层级与 pointer-events。 */
function OverlayProbe() {
  return (
    <div
      data-dsh-po-overlay-probe=""
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        pointerEvents: 'none',
      }}
    />
  )
}

/** 注入样式表；重复 apply 时复用已有节点。 */
function installStyles(): () => void {
  const existing = document.getElementById(STYLE_ELEMENT_ID)
  if (existing !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.textContent = STYLES
  document.head.appendChild(style)
  return () => style.remove()
}

/** 读取宿主设置页里的配置快照；不可用时回落默认值。 */
function readRuntimeConfig(ctx: ClientContext): RuntimeConfig {
  const fallback = CONFIG_DEFAULTS
  try {
    const handle = ctx.configForms?.get<Record<string, unknown>>('dsh-prompt-optimizer')
    const value = handle?.getSnapshot().value
    if (value === undefined) return fallback
    // 只取 RuntimeConfig 的四个字段，并保留末端的 typeof 语义：宿主快照里
    // 数字即使是 NaN/Infinity 也照原样透传（与设置页保存路径的 Number.isFinite
    // 归一不同），modelOverride 只接受字符串，其余一律回落默认值。
    const picked = configFromValues(fallback, value)
    return {
      maxInputChars:
        typeof value.maxInputChars === 'number' ? value.maxInputChars : picked.maxInputChars,
      defaultTemplateId:
        typeof value.defaultTemplateId === 'string'
          ? value.defaultTemplateId
          : picked.defaultTemplateId,
      stream: typeof value.stream === 'boolean' ? value.stream : picked.stream,
      modelOverride:
        typeof value.modelOverride === 'string' ? value.modelOverride : fallback.modelOverride,
      reasoningEffort:
        typeof value.reasoningEffort === 'string'
          ? value.reasoningEffort
          : fallback.reasoningEffort,
    }
  } catch {
    return fallback
  }
}

/** 注册入口按钮与浮层探针。 */
export function apply(ctx: ClientContext): void {
  ctx.effect(installStyles, 'prompt-optimizer: styles')
  ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'prompt-optimizer: locale')

  ctx.effect(
    () =>
      ctx.slots.inject('conversation.input.left', () =>
        ctx.slots.register(
          { name: 'conversation.input.left', id: 'prompt-optimizer.entry', order: 10, locale: NS },
          (props: LocalizedSlotProps) => (
            <EntryButton {...props} t={translator(props.t)} config={() => readRuntimeConfig(ctx)} />
          ),
        ),
      ),
    'prompt-optimizer: entry',
  )

  ctx.effect(
    () =>
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          { name: 'shell.overlay', id: 'prompt-optimizer.overlay-probe', order: 1000 },
          OverlayProbe,
        ),
      ),
    'prompt-optimizer: overlay probe',
  )

  const configForms = ctx.configForms
  if (configForms !== undefined) {
    ctx.effect(
      () =>
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.bundle.config',
              key: 'dsh-prompt-optimizer',
              locale: NS,
              inject: (props?: LocalizedSlotProps) => ({
                form: configForms.get('dsh-prompt-optimizer'),
                // 设置页下拉复用卡片同一条模板清单接口（06-ui §11）。
                templates: async () => (await fetchTemplates()).templates,
                // 设置页要显示「跟随主会话默认（当前：…）」（`06-ui.md` §11、
                // `08-acceptance.md` AC-M1）。设置页槽位不拿会话上下文，投影
                // hook 只能从槽位 props 里取、由 ConfigForm 在渲染期调用；
                // 新会话没有会话选择时回落到宿主全局默认模型，与服务端
                // `resolveModelRoute` 同序。
                //
                // 宿主的 inject 实参并不保证存在（`plugins.bundle.config` 在
                // 真实宿主上以无参形式调用），因此必须容错取值：直接读
                // `props.useProjection` 会让整个设置页槽位抛错，被宿主替换成
                // `data-slot-error` 占位。
                useProjection: props?.useProjection,
              }),
            },
            ConfigForm,
          ),
        ),
      'prompt-optimizer: configuration form',
    )
  }
}
