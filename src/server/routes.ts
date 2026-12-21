/**
 * HTTP 路由层：`GET /templates`、`GET /models`、`POST /reload`、`POST /optimize`。
 *
 * 只做与 socket 相关的事，业务判断都在 `optimize.ts` 与 `templates.ts` 里，
 * 便于脱离 HTTP 单测；SSE 的帧形、心跳与背压搬到 `sse-writer.ts`。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

import type {
  ApiErrorBody,
  ErrorCode,
  ModelFailure,
  ModelInfo,
  ModelsResponse,
  ProviderModels,
  ReloadResponse,
  TemplatesResponse,
} from '../shared/api.ts'
import { MAX_BODY_BYTES } from '../shared/api.ts'
import { ERROR_STATUS, messageOf } from '../shared/errors.ts'
import type { LlmLike, LlmModelInfo, LlmStreamChunk } from './host.ts'
import { canRespond, sendJson } from './http.ts'
import { checkOptimizeBody, createRequestId } from './optimize.ts'
import { collectCompletion, prepareOptimize, type OptimizeDeps } from './pipeline.ts'
import { writeSseStream } from './sse-writer.ts'
import { pickLanguage } from './templates.ts'

/** 路由依赖；由插件入口注入。鉴权由宿主 WebServer 在进入 handler 前完成。 */
export interface RouteDeps extends OptimizeDeps {
  /** 插件版本，`GET /templates` 的 `version` 字段。 */
  version: string
}

/** `/optimize` 只接受 JSON 请求体（`04-api.md` §1；也是 CSRF 约束之一）。 */
const JSON_CONTENT_TYPE = /^application\/json\b/i

/** 模型清单缓存有效期（毫秒）。 */
const MODELS_CACHE_TTL_MS = 60_000

/** 进程内模型清单缓存；按 `llm` 句柄身份失效，句柄更换即重读。 */
let modelsCache:
  { readonly llm: LlmLike; readonly at: number; readonly body: ModelsResponse } | undefined

/** 清空模型清单缓存。 */
export function clearModelsCache(): void {
  modelsCache = undefined
}

/**
 * 统一错误响应；状态码默认取自共享码表。
 */
function sendError(
  res: ServerResponse,
  code: ErrorCode,
  message: string,
  extra: {
    status?: number
    headers?: Record<string, string>
    requestId?: string
  } = {},
): void {
  const body: ApiErrorBody = {
    code,
    message,
    ...(extra.requestId === undefined ? {} : { requestId: extra.requestId }),
  }
  sendJson(res, extra.status ?? ERROR_STATUS[code], body, extra.headers ?? {})
}

/**
 * 方法检查；返回 true 表示响应已结束。三个 handler 共用同一段前置。
 *
 * 鉴权已由宿主 WebServer 在路由层（`auth: 'required'`）完成，这里不再自检。
 */
function preflight(req: IncomingMessage, res: ServerResponse, method: 'GET' | 'POST'): boolean {
  if (req.method !== method) {
    sendError(res, 'E_BAD_REQUEST', `只接受 ${method}`, {
      status: 405,
      headers: { allow: method },
    })
    return true
  }
  return false
}

/** 读请求体；超过上限时返回 `undefined`。 */
function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (value: Buffer | undefined): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        finish(undefined)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => finish(Buffer.concat(chunks)))
    // Promise 已 settle 后的再次 reject 是空操作，无需重复 settled 守卫。
    req.on('error', reject)
  })
}

/** `GET /templates`：返回清单，不含正文。 */
export function templatesHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (preflight(req, res, 'GET')) return
    const snapshot = deps.templates().snapshot()
    const body: TemplatesResponse = {
      version: deps.version,
      templates: snapshot.templates,
      errors: snapshot.errors,
      templateDirExists: snapshot.directoryExists,
    }
    sendJson(res, 200, body)
  }
}

/** `POST /reload`：强制重扫用户模板目录，幂等。 */
export function reloadHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (preflight(req, res, 'POST')) return
    const { count, errors } = deps.templates().reload()
    const body: ReloadResponse = { reloaded: true, count, errors }
    sendJson(res, 200, body)
  }
}

/** `GET /models`：provider / 模型 / 推理等级清单；失败一律 200 + 空清单。 */
export function modelsHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (preflight(req, res, 'GET')) return
    // 清单读取失败也必须给出响应：`collectModels`/`readModels` 已把可预期的
    // 宿主异常收敛成 failures，走到这里还在抛的就是意料之外的情况，同样按
    // 200 + 空清单 + failures 返回，避免请求悬挂（总审核报告 M-9 / S-3）。
    void collectModels(deps).then(
      (body) => {
        if (!canRespond(res)) return
        sendJson(res, 200, body)
      },
      (error: unknown) => {
        if (!canRespond(res)) return
        sendJson(res, 200, {
          providers: [],
          failures: [{ id: 'listProviders', message: messageOf(error) }],
        })
      },
    )
  }
}

/** 取模型清单：命中缓存直接返回，否则读一次宿主并写缓存。 */
async function collectModels(deps: RouteDeps): Promise<ModelsResponse> {
  const llm = deps.llm()
  if (llm === undefined) {
    return { providers: [], failures: [{ id: 'llm', message: '宿主没有可用的 llm 服务' }] }
  }
  const cached = modelsCache
  if (cached !== undefined && cached.llm === llm && Date.now() - cached.at < MODELS_CACHE_TTL_MS) {
    return cached.body
  }
  const body = await readModels(llm, deps)
  modelsCache = { llm, at: Date.now(), body }
  return body
}

/** 读宿主模型清单；宿主缺接口时退回默认模型单条，逐条失败只记 failures。 */
async function readModels(llm: LlmLike, deps: RouteDeps): Promise<ModelsResponse> {
  const failures: ModelFailure[] = []
  if (llm.listProviders === undefined || llm.listModels === undefined) {
    const selection = deps.defaultModel()?.currentSelection()
    if (selection === undefined) {
      return {
        providers: [],
        failures: [{ id: 'listProviders', message: '宿主未提供模型清单接口' }],
      }
    }
    // 降级路径同样解析默认模型的等级与默认等级：设置页要靠这份清单渲染等级
    // 下拉，硬编码空清单会让「跟随主会话默认」失去等级信息（M-6 / P-6 / OCR-23）。
    const entry = await readModelInfo(
      llm,
      selection.provider,
      { id: selection.model, name: selection.model },
      failures,
    )
    return {
      providers: [{ id: selection.provider, name: selection.provider, models: [entry] }],
      failures,
    }
  }
  let providers
  try {
    providers = llm.listProviders()
  } catch (error) {
    return { providers: [], failures: [{ id: 'listProviders', message: messageOf(error) }] }
  }
  const out: ProviderModels[] = []
  for (const provider of providers) {
    let models: readonly LlmModelInfo[]
    try {
      models = await llm.listModels(provider.id)
    } catch (error) {
      failures.push({ id: provider.id, message: messageOf(error) })
      continue
    }
    const entries: ModelInfo[] = []
    for (const model of models) entries.push(await readModelInfo(llm, provider.id, model, failures))
    out.push({ id: provider.id, name: provider.name, models: entries })
  }
  return { providers: out, failures }
}

/** 读单条模型的推理等级；失败时保留模型并记一条 failure。 */
async function readModelInfo(
  llm: LlmLike,
  providerId: string,
  model: LlmModelInfo,
  failures: ModelFailure[],
): Promise<ModelInfo> {
  const base = { id: model.id, name: model.name }
  if (llm.resolveModelInfo === undefined) return { ...base, reasoning: { efforts: [] } }
  try {
    const info = await llm.resolveModelInfo(providerId, model.id)
    const reasoning = info.reasoning
    return {
      ...base,
      reasoning: {
        efforts: (reasoning?.efforts ?? []).map((effort) => ({
          id: effort.id,
          name: effort.name,
        })),
        ...(reasoning?.defaultEffort === undefined
          ? {}
          : { defaultEffort: reasoning.defaultEffort }),
      },
    }
  } catch (error) {
    failures.push({ id: `${providerId}/${model.id}`, message: messageOf(error) })
    return { ...base, reasoning: { efforts: [] } }
  }
}

/** `POST /optimize`。 */
export function optimizeHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    void handleOptimize(deps, req, res).catch((error: unknown) => {
      if (!canRespond(res)) return
      sendError(res, 'E_INTERNAL', messageOf(error))
    })
  }
}

/** 处理一次优化请求；异常一律收敛到 `E_INTERNAL`。 */
async function handleOptimize(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (preflight(req, res, 'POST')) return

  // 先定一个请求 id：参数与 JSON 阶段的失败也能带上它，便于和日志对齐。
  let requestId = createRequestId()
  const fail = (code: ErrorCode, message: string): void => {
    sendError(res, code, message, { requestId })
  }

  if (!JSON_CONTENT_TYPE.test(req.headers['content-type'] ?? '')) {
    return fail('E_BAD_REQUEST', '只接受 Content-Type: application/json')
  }

  let raw: Buffer | undefined
  try {
    raw = await readBody(req)
  } catch {
    return fail('E_BAD_REQUEST', '读取请求体失败')
  }
  if (raw === undefined) {
    // 先挂 destroy 再结束响应：客户端能收到 400，服务端随即停止收包。
    res.once('finish', () => req.destroy())
    return fail('E_BAD_REQUEST', `请求体超过 ${MAX_BODY_BYTES / 1024} KiB`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    return fail('E_BAD_REQUEST', '请求体不是合法 JSON')
  }

  // 一次请求固定一份配置快照：长度判定与模板解析不能落在两次读取上。
  const config = deps.config()
  const checked = checkOptimizeBody(parsed, config.maxInputChars)
  if (!checked.ok) {
    return fail(checked.code, checked.message)
  }
  const request = checked.value

  // 模板解析、模型解析、覆盖校验都在共用管线里：工具走的是同一段代码。
  const prepared = await prepareOptimize(
    deps,
    config,
    request,
    pickLanguage(req.headers['accept-language']),
    'http',
  )
  if (!prepared.ok) {
    return fail(prepared.code, prepared.message)
  }
  requestId = prepared.requestId
  const { templateId, route, llm, reasoningEffort } = prepared

  const controller = new AbortController()
  let finished = false
  // 监听响应关闭而不是请求关闭：Node 在请求体读完时就触发 req 'close'，
  // 用它判断客户端断开会把每个请求刚发出就中止。
  res.on('close', () => {
    if (!finished) controller.abort()
  })

  const startedAt = Date.now()
  let chunks: AsyncIterable<LlmStreamChunk>
  try {
    chunks = llm.stream({
      provider: route.provider,
      model: route.model,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      messages: prepared.messages,
      system: prepared.system,
      signal: controller.signal,
    })
  } catch (error) {
    return fail('E_MODEL_FAILED', messageOf(error))
  }

  if (request.stream) {
    writeSseStream({
      res,
      chunks,
      requestId,
      templateId,
      mode: request.mode,
      route,
      startedAt,
      controller,
      markFinished: () => {
        finished = true
      },
    })
    return
  }

  const collected = await collectCompletion(chunks)
  finished = true
  if (collected.failure !== undefined) {
    if (controller.signal.aborted) return
    return fail(collected.failure.code, collected.failure.message)
  }
  const body = {
    requestId,
    templateId,
    mode: request.mode,
    text: collected.text,
    durationMs: Date.now() - startedAt,
    model: route,
    ...(collected.usage === undefined ? {} : { usage: collected.usage }),
  }
  sendJson(res, 200, body)
}
