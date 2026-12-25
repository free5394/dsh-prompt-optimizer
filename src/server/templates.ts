/**
 * 模板模型的公共类型与纯函数。
 *
 * 内置模板正文在 `builtin-templates.ts`，用户模板的目录扫描与合并冲突裁决在
 * `template-library.ts`；这里只保留两侧都要用、且不依赖文件系统的部分。
 */

import type {
  LocalizedText,
  OptimizeMode,
  TemplateLanguage,
  TemplateSummary,
} from '../shared/api.ts'

import { extractVariables, renderText } from '../shared/render.ts'
import { byteCount } from '../shared/text.ts'

/** 模板消息的角色；`assistant` 用于需要预置示例对话的模板。 */
type TemplateRole = 'system' | 'user' | 'assistant'

/** 模板中的一条消息；渲染时逐条替换变量。 */
export interface TemplateMessage {
  role: TemplateRole
  text: string
}

/** 模板正文与元数据；内置模板与用户模板共用同一形状。 */
export interface TemplateDescriptor {
  id: string
  mode: OptimizeMode
  name: LocalizedText
  description: LocalizedText
  /** 模板自身的语义化版本；用户模板缺省 `1.0.0`，随正文变更升版。 */
  version: string
  content: Record<TemplateLanguage, readonly TemplateMessage[]>
}

/** 变量名到取值的映射；缺失变量按空串渲染。 */
type TemplateVariables = Record<string, string>

/** 发给模型的单条消息；`assistant` 用于多轮示例，不改写角色。 */
export interface LlmMessage {
  role: 'user' | 'assistant'
  content: Array<{ type: 'text'; text: string }>
}

/** 渲染结果：system 指令、user 消息与 UTF-8 字节数。 */
interface RenderedPrompt {
  system: string
  messages: LlmMessage[]
  bytes: number
}

/**
 * 按 `Accept-Language` 选择模板语言。
 *
 * 规格只区分中文与其他：`zh` 开头（含 `zh-CN`、`zh-Hans-CN`）用中文，
 * 其余语言与缺失头一律回退英文。
 */
export function pickLanguage(acceptLanguage: string | undefined): TemplateLanguage {
  return acceptLanguage !== undefined && /^\s*zh\b/i.test(acceptLanguage) ? 'zh' : 'en'
}

/**
 * 按待优化文本判断模板语言，供没有 `Accept-Language` 的调用方使用。
 *
 * 模型工具 `optimize_prompt` 拿不到请求头，只能从调用方给的内容判断：出现
 * 汉字即用中文模板，否则按 `04-api.md` §1 的兜底规则回退英文。判定只看
 * 有没有汉字，不做语言识别——两种模板的差别是正文语言，不是翻译质量。
 */
export function pickLanguageForPrompt(text: string): TemplateLanguage {
  return /[\u3400-\u4dbf\u4e00-\u9fff]/.test(text) ? 'zh' : 'en'
}

/**
 * 从正文解析变量名：去重保序，两种语言的正文一起看。
 *
 * 规格要求 `variables` 由正文解析得出而不是手写，避免正文与清单不一致。
 */
export function templateVariables(
  content: Record<TemplateLanguage, readonly TemplateMessage[]>,
): string[] {
  return [
    ...new Set([...content.zh, ...content.en].flatMap((message) => extractVariables(message.text))),
  ]
}

/** 把模板压成清单项；正文不进入响应。 */
export function summarize(template: TemplateDescriptor, builtin: boolean): TemplateSummary {
  return {
    id: template.id,
    name: { ...template.name },
    description: { ...template.description },
    mode: template.mode,
    builtin,
    version: template.version,
    variables: templateVariables(template.content),
  }
}

/**
 * 清单排序：内置在前、用户在后，组内按中文名升序。
 *
 * 与 `docs/spec/04-api.md` §3.2 一致，给出与语言无关的稳定基线顺序；
 * 卡片再按 `mode` 分组、按当前界面语言重排（`06-ui.md` §9）。
 * 中文名相同时用 id 兜底，保证结果稳定（`localeCompare` 对相同字符串返回 0）。
 */
export function compareTemplates(a: TemplateSummary, b: TemplateSummary): number {
  if (a.builtin !== b.builtin) {
    return a.builtin ? -1 : 1
  }
  const byName = a.name.zh.localeCompare(b.name.zh, 'zh-Hans-CN')
  return byName !== 0 ? byName : a.id.localeCompare(b.id, 'en')
}

/**
 * 把请求参数摊成模板变量。
 *
 * `iterate` 模式用「上一版 + 本次要求」，其余模式用「原文」；`direction`
 * 两种模式都提供，缺省为空串。
 */
export function templateValues(
  mode: OptimizeMode,
  prompt: string,
  direction: string | undefined,
): TemplateVariables {
  return mode === 'iterate'
    ? { lastOptimizedPrompt: prompt, iterateInput: direction ?? '', direction: direction ?? '' }
    : { originalPrompt: prompt, direction: direction ?? '' }
}

/**
 * 渲染指定语言的模板正文。
 *
 * `system` 消息以空行连接后作为系统指令；`user` 消息各成一条 LLM 消息。
 * `bytes` 是两者的 UTF-8 字节总和，用于长度上限判定。
 */
export function renderPrompt(
  template: TemplateDescriptor,
  language: TemplateLanguage,
  values: TemplateVariables,
): RenderedPrompt {
  const messages = template.content[language]
  const systemParts: string[] = []
  const llmMessages: LlmMessage[] = []
  let bytes = 0

  for (const message of messages) {
    const text = renderText(message.text, values)
    bytes += byteCount(text)

    if (message.role === 'system') {
      systemParts.push(text)
      continue
    }

    llmMessages.push({ role: message.role, content: [{ type: 'text', text }] })
  }

  const system = systemParts.join('\n\n')
  if (systemParts.length > 1) {
    bytes += (systemParts.length - 1) * 2
  }
  return { system, messages: llmMessages, bytes }
}
