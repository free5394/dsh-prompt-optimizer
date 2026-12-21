/**
 * 插件配置的 schemastery 描述与读取。
 *
 * 六项配置的形状与默认值来自 `shared/config.ts`；宿主按 `Config` 导出渲染设置页并
 * 持久化。`volatile()` 字段在 Cordis 中是带 `get()` 的实时包装，读取时逐层拆到标量。
 */

import z from '@deepseek-ai/schemastery'

import { CONFIG_DEFAULTS, CONFIG_KEYS, type PromptOptimizerConfig } from '../shared/config.ts'

/** 配置类型与 {@link PromptOptimizerConfig} 同形；单独声明便于宿主生成表单。 */
export type Config = PromptOptimizerConfig

/** 给一项 schema 补齐默认值、描述与 volatile 包装。 */
function describe<T>(schema: Schemastery<any, T, any>, defaultValue: T, description: string) {
  return schema.default(defaultValue).description(description).volatile()
}

/** 六项配置的 schemastery 描述；默认值来自共享常量。 */
export const Config = z.object({
  defaultTemplateId: describe(
    z.string(),
    CONFIG_DEFAULTS.defaultTemplateId,
    '新建优化组时预选的模板 id',
  ),
  templateDir: describe(z.string(), CONFIG_DEFAULTS.templateDir, '用户模板目录；~ 在读取时展开'),
  maxInputChars: describe(
    z.natural().min(1000).max(200_000),
    CONFIG_DEFAULTS.maxInputChars,
    '单次优化的草稿长度上限（字符）',
  ),
  stream: describe(z.boolean(), CONFIG_DEFAULTS.stream, '是否默认使用 SSE 流式返回'),
  modelOverride: describe(
    z.union([z.string(), z.const(null)]),
    CONFIG_DEFAULTS.modelOverride,
    '固定模型选择；null 表示跟随 agentDefaultModel',
  ),
  reasoningEffort: describe(
    z.union([z.string(), z.const(null)]),
    CONFIG_DEFAULTS.reasoningEffort,
    '推理等级；null 表示跟随模型默认',
  ),
})

/**
 * 解开 Cordis 的 volatile 包装。
 *
 * 不同版本的宿主可能把配置值包成带 `get()` 的包装、带 `value` 的对象，或
 * 两者嵌套；六项配置都是标量（`reasoningEffort` 亦可为 `null`，仍是标量），
 * 这里逐层拆到标量为止。
 */
function unwrapConfigValue(value: unknown): unknown {
  let current = value
  for (let depth = 0; depth < 3; depth += 1) {
    if (current === null || typeof current !== 'object') break
    const holder = current as { get?: () => unknown; value?: unknown }
    if (typeof holder.get === 'function') {
      try {
        current = holder.get()
        continue
      } catch {
        return undefined
      }
    }
    if ('value' in holder) {
      current = holder.value
      continue
    }
    break
  }
  return current
}

/**
 * 读取单个配置值。
 *
 * `volatile()` 字段在 Cordis 中是带 `get()` 的实时包装；直接 JSON 序列化会得到
 * `{}`，所以这里先尝试 `get()`，再退回普通属性与共享默认值。
 */
function readConfigValue(source: unknown, key: string): unknown {
  const holder = source as Record<string, unknown> | undefined
  const value = holder?.[key]
  const resolved = unwrapConfigValue(value)
  if (resolved !== undefined) return resolved
  return (CONFIG_DEFAULTS as unknown as Record<string, unknown>)[key]
}

/** 把 schema 实例或普通对象规范化为配置快照。 */
export function readConfig(source: unknown): PromptOptimizerConfig {
  const entries = CONFIG_KEYS.map((key: string) => [key, readConfigValue(source, key)])
  return Object.fromEntries(entries) as unknown as PromptOptimizerConfig
}

/** 从 schema 实例读取默认值（探针用）。 */
export function readConfigDefaults(): PromptOptimizerConfig {
  return readConfig(new Config({}))
}
