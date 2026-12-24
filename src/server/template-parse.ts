/**
 * 用户模板文件的解析与校验（纯函数）。
 *
 * 规则来自 `docs/spec/05-templates.md`：id 形状、双语名称与说明、正文三种形态
 * （字符串 / 消息数组 / 按语言分组）、单条与总量上限、变量白名单、iterate 模式的
 * 必用变量。这里只吃「已读进内存的模板文本」，不碰文件系统——目录扫描、缓存与
 * 重名合并留给 `template-library.ts`。
 */

import type { LocalizedText, OptimizeMode, TemplateLanguage } from '../shared/api.ts'
import { extractVariables } from '../shared/render.ts'
import { byteCount } from '../shared/text.ts'
import type { TemplateDescriptor, TemplateMessage } from './templates.ts'
import { templateVariables } from './templates.ts'

/** 模板 id 的形状；与规格中的正则一致。 */
const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/

/** 名称与说明的长度上限（按码点计）。 */
const MAX_NAME_CHARS = 64
const MAX_DESCRIPTION_CHARS = 200

/** 单个模板文件的大小上限。 */
const MAX_TEMPLATE_BYTES = 64 * 1024

/** 单条消息的大小上限。 */
const MAX_MESSAGE_BYTES = 32 * 1024

/** 单个模板允许的消息条数。 */
const MAX_MESSAGES = 8

/** 用户模板缺省版本号。 */
const DEFAULT_VERSION = '1.0.0'

/** 四种允许出现的变量；其余变量名视为模板写错（数量上限同样由它兜住）。 */
const ALLOWED_VARIABLES = new Set([
  'originalPrompt',
  'direction',
  'lastOptimizedPrompt',
  'iterateInput',
])

/** 模板文件校验失败；消息直接进 `errors[].message`。 */
export class TemplateFileError extends Error {}

/** 校验文本是否在给定字节上限内；超限即按给定消息失败。 */
function assertBytes(text: string, max: number, message: string): void {
  if (byteCount(text) > max) {
    throw new TemplateFileError(message)
  }
}

/**
 * 读取前的体积预检：扫描侧只看 `stat.size`，不整份读入。
 *
 * 与 {@link assertTemplateFileSize} 共用同一条错误消息；它挡在 `readFileSync` 之前，
 * 避免把超过上限的文件整份读进内存。
 */
export function assertTemplateStatSize(size: number): void {
  if (size > MAX_TEMPLATE_BYTES) {
    throw new TemplateFileError(`模板文件不能超过 ${String(MAX_TEMPLATE_BYTES)} 字节`)
  }
}

/**
 * 文件大小兜底：对已读入的文本按字节再判一次（覆盖只有文本、没有 stat 的调用方与单测）。
 */
export function assertTemplateFileSize(text: string): void {
  assertBytes(text, MAX_TEMPLATE_BYTES, `模板文件不能超过 ${String(MAX_TEMPLATE_BYTES)} 字节`)
}

/** 校验并规范化单个模板文件的内容。 */
export function parseTemplate(input: unknown): TemplateDescriptor {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TemplateFileError('模板必须是 JSON 对象')
  }

  const raw = input as Record<string, unknown>
  const id = readText(raw.id, 'id')

  if (!TEMPLATE_ID_PATTERN.test(id)) {
    throw new TemplateFileError(`模板 id 不合法：${id}`)
  }

  const mode = readMode(raw.mode)
  const name = readLocalized(raw.name, 'name', MAX_NAME_CHARS)
  const description = readLocalized(raw.description, 'description', MAX_DESCRIPTION_CHARS)
  const version = readVersion(raw.version)
  const content = readContent(raw.content)

  // 单数组与字符串形态让 zh/en 共用同一份消息数组（同一引用）；按引用去重后
  // 再计字节，64 KiB 约束的是「正文总量」，不是「两种语言各算一遍」。
  let total = 0
  for (const messages of new Set([content.zh, content.en])) {
    for (const message of messages) {
      assertBytes(
        message.text,
        MAX_MESSAGE_BYTES,
        `content 单条消息不能超过 ${String(MAX_MESSAGE_BYTES)} 字节`,
      )
      total += byteCount(message.text)
    }
  }
  if (total > MAX_TEMPLATE_BYTES) {
    throw new TemplateFileError(`模板正文合计不能超过 ${String(MAX_TEMPLATE_BYTES)} 字节`)
  }

  // 防 Prompt Injection：禁止 system 消息引用用户可控变量（05 §6.3、07 §5）。
  for (const messages of new Set([content.zh, content.en])) {
    for (const message of messages) {
      if (message.role !== 'system') continue
      const injected = extractVariables(message.text).filter((name) => ALLOWED_VARIABLES.has(name))
      if (injected.length > 0) {
        throw new TemplateFileError(`system 消息禁止引用用户变量：${injected.join('、')}`)
      }
    }
  }

  const variables = templateVariables(content)
  // 白名单只有四种变量，数量约束由它自己兜住（05 §5.2 的「最多 10 个」因此恒成立），
  // 不再单列一条不可达的上限判定——留着就是一条永远为假的死分支。
  const unknown = variables.filter((name) => !ALLOWED_VARIABLES.has(name))
  if (unknown.length > 0) {
    throw new TemplateFileError(`出现未知变量：${unknown.join('、')}`)
  }

  if (
    mode === 'iterate' &&
    !(variables.includes('lastOptimizedPrompt') && variables.includes('iterateInput'))
  ) {
    throw new TemplateFileError(
      'iterate 模式的模板必须同时使用 lastOptimizedPrompt 与 iterateInput',
    )
  }

  return { id, mode, name, description, version, content }
}

/** 读取非空字符串；`trim` 为假时保留首尾空白（模板正文可能有意换行）。 */
function readText(value: unknown, field: string, trim = true): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TemplateFileError(`${field} 必须是非空字符串`)
  }
  return trim ? value.trim() : value
}

/** 读取版本号；缺省 `1.0.0`。 */
function readVersion(value: unknown): string {
  if (value === undefined) {
    return DEFAULT_VERSION
  }
  return readText(value, 'version')
}

/** 读取双语文本。 */
function readLocalized(value: unknown, field: string, max: number): LocalizedText {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TemplateFileError(`${field} 必须是 { zh, en } 对象`)
  }

  const record = value as Record<string, unknown>
  const zh = readText(record.zh, `${field}.zh`)
  const en = readText(record.en, `${field}.en`)

  for (const text of [zh, en]) {
    if ([...text].length > max) {
      throw new TemplateFileError(`${field} 不能超过 ${String(max)} 个字符`)
    }
  }

  return { zh, en }
}

/** 读取模式枚举。 */
function readMode(value: unknown): OptimizeMode {
  if (value === 'user' || value === 'system' || value === 'iterate') {
    return value
  }
  throw new TemplateFileError('mode 只能是 user、system 或 iterate')
}

/**
 * 读取正文。
 *
 * 规格允许两种形态：消息数组（`[{role, content}]`，用户模板常见）与按语言分组
 * 的 `{ zh: [...], en: [...] }`（内置模板使用）。单数组形态在两种语言下复用同一份正文；
 * 字符串形态视为单条 system 指令，原文由渲染阶段补成 user 消息（05 §4.1）。
 */
function readContent(value: unknown): Record<TemplateLanguage, TemplateMessage[]> {
  if (typeof value === 'string') {
    // 05 §4.1：字符串型模板 = system 正文 + 原文单独作为 user 消息。
    const text = readText(value, 'content', false)
    const messages: TemplateMessage[] = [
      { role: 'system', text },
      { role: 'user', text: '{{originalPrompt}}' },
    ]
    return { zh: messages, en: messages }
  }

  if (Array.isArray(value)) {
    const shared = readMessages(value, 'content')
    return { zh: shared, en: shared }
  }

  if (typeof value !== 'object' || value === null) {
    throw new TemplateFileError('content 必须是字符串、消息数组或 { zh, en } 对象')
  }

  const record = value as Record<string, unknown>
  return {
    zh: readMessages(record.zh, 'content.zh'),
    en: readMessages(record.en, 'content.en'),
  }
}

/** 读取一组消息。 */
function readMessages(value: unknown, field: string): TemplateMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) {
    throw new TemplateFileError(`${field} 必须是 1–${String(MAX_MESSAGES)} 条消息的数组`)
  }

  return value.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new TemplateFileError(`${field}[${String(index)}] 必须是对象`)
    }

    const record = item as Record<string, unknown>
    const role = record.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      throw new TemplateFileError(
        `${field}[${String(index)}].role 只能是 system、user 或 assistant`,
      )
    }

    const raw = record.content ?? record.text
    const text = readText(raw, `${field}[${String(index)}].content`, false)
    return { role, text }
  })
}
