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

import type { OptimizeMode, TemplateLoadError, TemplateSummary } from '../shared/api.ts'
import { messageOf } from '../shared/errors.ts'
import type { TemplateDescriptor } from './templates.ts'

import { BUILTIN_TEMPLATES } from './builtin-templates.ts'
import { assertTemplateFileSize, assertTemplateStatSize, parseTemplate } from './template-parse.ts'
import { compareTemplates, summarize } from './templates.ts'

/** 内置模板的 id；用户文件与它重名时只告警、不进 errors。 */
const BUILTIN_IDS = new Set(BUILTIN_TEMPLATES.map((template) => template.id))

/** 不跟随符号链接：模板目录可能被指向任意路径。读不到视为非链接。 */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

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
interface TemplateSnapshot {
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
interface TemplateLibraryOptions {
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

  /** 刷新后的完整视图；四个只读方法每次调用都走同一次刷新与同一份拷贝。 */
  const view = (): TemplateSnapshot => {
    refresh()
    return { templates: list(), errors: [...state.errors], directoryExists: state.exists }
  }

  return {
    snapshot: view,

    list(): TemplateSummary[] {
      return view().templates
    },

    errors(): TemplateLoadError[] {
      return view().errors
    },

    directoryExists(): boolean {
      return view().directoryExists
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
  const names = jsonNames(dir)

  if (names === undefined) {
    return 'missing'
  }

  const parts: string[] = []

  for (const name of names) {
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

/** 列出目录顶层的 `*.json`（按文件名排序）；目录不存在时返回 `undefined`。 */
function jsonNames(dir: string): string[] | undefined {
  let names: string[]

  try {
    names = readdirSync(dir)
  } catch {
    return undefined
  }

  return names.filter((name) => name.endsWith('.json')).sort()
}

/** 扫描目录；单个文件失败不影响其余文件。 */
function scan(
  dir: string,
  signature: string,
  warned: Set<string>,
  logger: { warn?(message: string): void } | undefined,
): ScanState {
  const names = jsonNames(dir)

  if (names === undefined) {
    return { signature, exists: false, templates: [], errors: [] }
  }

  const templates: TemplateDescriptor[] = []
  const errors: TemplateLoadError[] = []
  const seen = new Set(BUILTIN_IDS)

  for (const name of names) {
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
      assertTemplateStatSize(stat.size)
      text = readFileSync(path, 'utf8')
      assertTemplateFileSize(text)
    } catch (error) {
      errors.push({ file: name, message: messageOf(error) })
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
      errors.push({ file: name, message: messageOf(error) })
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
