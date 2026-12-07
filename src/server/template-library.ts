/**
 * 用户模板目录的扫描、校验与合并。
 *
 * 规格（`docs/spec/05-templates.md`）要求：
 * - 只扫描 `templateDir` 顶层的 `*.json`，不递归；
 * - 单个文件损坏只跳过该文件，并把 `{file,message}` 记进 `errors`；
 * - 重名时内置优先，用户文件之间按文件名顺序先到先得；
 * - 目录内容变化（mtime/size）后自动重扫，`reload()` 可强制重扫。
 */

import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type {
  LocalizedText,
  OptimizeMode,
  TemplateLanguage,
  TemplateLoadError,
  TemplateSummary,
} from '../shared/api.ts'
import { byteCount } from '../shared/text.ts'
import type { TemplateDescriptor, TemplateMessage } from './templates.ts'

import { BUILTIN_TEMPLATES } from './builtin-templates.ts'
import { compareTemplates, summarize, templateVariables } from './templates.ts'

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

/** 单个模板允许声明的变量数。 */
const MAX_VARIABLES = 10

/** 用户模板缺省版本号。 */
const DEFAULT_VERSION = '1.0.0'

/** 四种允许出现的变量；其余变量名视为模板写错。 */
const ALLOWED_VARIABLES = new Set([
  'originalPrompt',
  'direction',
  'lastOptimizedPrompt',
  'iterateInput',
])

const BUILTIN_IDS = new Set(BUILTIN_TEMPLATES.map((template) => template.id))

/** 不跟随符号链接：模板目录可能被指向任意路径。读不到视为非链接。 */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** 模板文件校验失败；消息直接进 `errors[].message`。 */
class TemplateFileError extends Error {}

/** 扫描结果。 */
interface ScanState {
  /** 目录签名；用于判断是否需要重扫。 */
  signature: string
  /** 目录是否存在；不存在时按空目录处理，但界面要提示。 */
  exists: boolean
  templates: TemplateDescriptor[]
  errors: TemplateLoadError[]
}

/** 一次扫描的完整视图；`GET /templates` 用一次快照避免重复扫盘。 */
export interface TemplateSnapshot {
  readonly templates: TemplateSummary[]
  readonly errors: TemplateLoadError[]
  readonly directoryExists: boolean
}

/** 模板库对外接口。 */
export interface TemplateLibrary {
  /** 一次刷新后的完整视图。 */
  snapshot(): TemplateSnapshot
  /** 可用模板清单（内置 + 用户），已按模式与名称排序。 */
  list(): TemplateSummary[]
  /** 最近一次扫描跳过的文件。 */
  errors(): TemplateLoadError[]
  /** 用户模板目录是否存在；不存在时卡片提示「未找到自定义模板目录」。 */
  directoryExists(): boolean
  /** 解析模板；显式 id 不存在或模式不符时返回 undefined。 */
  resolve(
    templateId: string | undefined,
    mode: OptimizeMode,
    defaultTemplateId: string,
  ): TemplateDescriptor | undefined
  /** 强制重扫；`count` 只统计可用的用户模板。 */
  reload(): { count: number; errors: TemplateLoadError[] }
}

/** 模板库选项。 */
export interface TemplateLibraryOptions {
  /** 用户模板目录；不存在时按空目录处理。 */
  dir: string
  /** 宿主 logger；同名 id 只告警一次。 */
  logger?: { warn?(message: string): void }
}

/** 创建模板库；首次调用即完成一次扫描。 */
export function createTemplateLibrary(options: TemplateLibraryOptions): TemplateLibrary {
  const { dir } = options
  const warned = new Set<string>()
  let state = scan(dir, directorySignature(dir), warned, options.logger)

  const refresh = (): void => {
    const signature = directorySignature(dir)
    if (signature !== state.signature) {
      state = scan(dir, signature, warned, options.logger)
    }
  }

  const list = (): TemplateSummary[] => {
    const builtins = BUILTIN_TEMPLATES.map((template) => summarize(template, true))
    const users = state.templates.map((template) => summarize(template, false))
    return [...builtins, ...users].sort(compareTemplates)
  }

  return {
    snapshot(): TemplateSnapshot {
      refresh()
      return {
        templates: list(),
        errors: [...state.errors],
        directoryExists: state.exists,
      }
    },

    list(): TemplateSummary[] {
      refresh()
      return list()
    },

    errors(): TemplateLoadError[] {
      refresh()
      return [...state.errors]
    },

    directoryExists(): boolean {
      refresh()
      return state.exists
    },

    resolve(templateId, mode, defaultTemplateId) {
      refresh()
      const all = [...BUILTIN_TEMPLATES, ...state.templates]

      if (templateId !== undefined) {
        const found = all.find((template) => template.id === templateId)
        return found !== undefined && found.mode === mode ? found : undefined
      }

      const byDefault = all.find((template) => template.id === defaultTemplateId)
      if (byDefault !== undefined && byDefault.mode === mode) {
        return byDefault
      }

      return all.find((template) => template.mode === mode)
    },

    reload() {
      state = scan(dir, directorySignature(dir), warned, options.logger)
      return { count: state.templates.length, errors: [...state.errors] }
    },
  }
}

/**
 * 目录签名：是否存在 + 文件名 + mtime + 大小。
 *
 * 前缀区分「目录缺失」与「目录为空」：两者内容都是空，但 `templateDirExists`
 * 需要给出不同答案，签名相同会让新建的空目录永远不被重扫。
 */
function directorySignature(dir: string): string {
  let names: string[]

  try {
    names = readdirSync(dir)
  } catch {
    return 'missing'
  }

  const parts: string[] = []

  for (const name of names.sort()) {
    if (!name.endsWith('.json')) {
      continue
    }

    try {
      if (isSymlink(join(dir, name))) {
        continue
      }
      const stat = statSync(join(dir, name))
      if (stat.isFile()) {
        parts.push(`${name}:${String(stat.mtimeMs)}:${String(stat.size)}`)
      }
    } catch {
      // 读不到 stat 的文件在扫描阶段统一记进 errors。
    }
  }

  return `ok:${parts.join('|')}`
}

/** 扫描目录；单个文件失败不影响其余文件。 */
function scan(
  dir: string,
  signature: string,
  warned: Set<string>,
  logger: { warn?(message: string): void } | undefined,
): ScanState {
  let names: string[]

  try {
    names = readdirSync(dir)
  } catch {
    return { signature, exists: false, templates: [], errors: [] }
  }

  const templates: TemplateDescriptor[] = []
  const errors: TemplateLoadError[] = []
  const seen = new Set(BUILTIN_IDS)

  for (const name of names.sort()) {
    if (!name.endsWith('.json')) {
      continue
    }

    const path = join(dir, name)
    let text: string

    try {
      if (isSymlink(path)) {
        continue
      }
      const stat = statSync(path)
      if (!stat.isFile()) {
        continue
      }
      if (stat.size > MAX_TEMPLATE_BYTES) {
        throw new TemplateFileError(`模板文件不能超过 ${String(MAX_TEMPLATE_BYTES)} 字节`)
      }
      text = readFileSync(path, 'utf8')
    } catch (error) {
      errors.push({ file: name, message: errorMessage(error) })
      continue
    }

    try {
      const template = parseTemplate(JSON.parse(text) as unknown)
      if (seen.has(template.id)) {
        // 规格 §6.2：与内置重名只告警一次、不进 errors；用户之间冲突才记进 errors。
        const conflict = BUILTIN_IDS.has(template.id) ? '内置模板' : '其他用户模板'
        if (conflict === '其他用户模板') {
          errors.push({ file: name, message: `模板 id ${template.id} 与${conflict}重名，已忽略` })
        }
        warnDuplicate(warned, logger, template.id, conflict, name)
        continue
      }
      seen.add(template.id)
      templates.push(template)
    } catch (error) {
      errors.push({ file: name, message: errorMessage(error) })
    }
  }

  return { signature, exists: true, templates, errors }
}

/** 同一个 id 只告警一次，避免每次重扫都刷日志。 */
function warnDuplicate(
  warned: Set<string>,
  logger: { warn?(message: string): void } | undefined,
  id: string,
  conflict: string,
  file: string,
): void {
  if (warned.has(id)) {
    return
  }
  warned.add(id)
  logger?.warn?.(`[prompt-optimizer] 用户模板 ${id} 与${conflict}重名，已忽略 ${file}`)
}

/** 校验并规范化单个模板文件的内容。 */
function parseTemplate(input: unknown): TemplateDescriptor {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TemplateFileError('模板必须是 JSON 对象')
  }

  const raw = input as Record<string, unknown>
  const id = readString(raw.id, 'id')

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
  const uniqueContents = [...new Set([content.zh, content.en])]

  for (const messages of uniqueContents) {
    for (const message of messages) {
      if (byteCount(message.text) > MAX_MESSAGE_BYTES) {
        throw new TemplateFileError(`content 单条消息不能超过 ${String(MAX_MESSAGE_BYTES)} 字节`)
      }
    }
  }

  const total = uniqueContents.reduce(
    (sum, messages) =>
      messages.reduce((bytes, message) => bytes + byteCount(message.text), 0) + sum,
    0,
  )
  if (total > MAX_TEMPLATE_BYTES) {
    throw new TemplateFileError(`模板正文合计不能超过 ${String(MAX_TEMPLATE_BYTES)} 字节`)
  }

  const variables = templateVariables(content)
  if (variables.length > MAX_VARIABLES) {
    throw new TemplateFileError(`变量不能超过 ${String(MAX_VARIABLES)} 个`)
  }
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

/** 读取正文：保留首尾空白（模板正文可能有意换行），但拒绝全空白。 */
function readBody(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TemplateFileError(`${field} 必须是非空字符串`)
  }
  return value
}

/** 读取非空字符串并去首尾空白。 */
function readString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TemplateFileError(`${field} 必须是非空字符串`)
  }
  return value.trim()
}

/** 读取版本号；缺省 `1.0.0`。 */
function readVersion(value: unknown): string {
  if (value === undefined) {
    return DEFAULT_VERSION
  }
  return readString(value, 'version')
}

/** 读取双语文本。 */
function readLocalized(value: unknown, field: string, max: number): LocalizedText {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TemplateFileError(`${field} 必须是 { zh, en } 对象`)
  }

  const record = value as Record<string, unknown>
  const zh = readString(record.zh, `${field}.zh`)
  const en = readString(record.en, `${field}.en`)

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
    const text = readBody(value, 'content')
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
    const text = readBody(raw, `${field}[${String(index)}].content`)
    return { role, text }
  })
}

/** 把任意异常转成可直接展示的消息。 */
function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}
