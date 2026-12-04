/**
 * 服务端插件入口。
 *
 * 本票只承担两件事：
 * 1. 提供 7 项配置的 schemastery 描述，让宿主设置页能渲染并持久化默认值；
 * 2. 暴露两条只读契约探针路由，供浏览器端记录 `webServer.register`、
 *    `requestRejection`、`llm`、`agentDefaultModel`、`tools.register` 与
 *    SSE 分块行为的真实结果。
 *
 * 真正的优化路由（`/templates`、`/optimize`、`/reload`）属于后续票，不在此实现。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import z from '@deepseek-ai/schemastery'

import { CONFIG_DEFAULTS, CONFIG_KEYS, type PromptOptimizerConfig } from './shared/config.ts'
import type { ProbeResult } from './shared/probes.ts'
import { runServerProbes } from './server/probes.ts'

/**
 * 宿主 Cordis 上下文的最小面。
 *
 * 不 import `@deepseek-ai/cordis`：该包由宿主提供，插件不应把宿主类型带进
 * 自己的依赖图；这里只声明实际调用到的成员。
 */
export interface HostContext {
  effect(callback: () => (() => void) | void, label?: string): () => void
  get?(serviceName: string): unknown
}

/**
 * Cordis 函数插件名（插件树里的显示名）。
 *
 * 与包名 `dsh-prompt-optimizer` 不是同一个值：`cordis.patch.yml` 用包名加载
 * 本插件，这里只标注插件自身。
 */
export const name = 'prompt-optimizer'

/** 服务端需要的宿主服务；缺少时插件不加载，避免半可用状态。 */
export const inject = ['webServer', 'connection']

/** 探针路由：一次返回全部服务端探针结果。 */
export const PROBE_PATH = '/dsh-prompt-optimizer/probe'

/** SSE 探针路由：三帧、约 360ms 结束，用来观察是否被缓冲。 */
export const PROBE_STREAM_PATH = '/dsh-prompt-optimizer/probe/stream'

/** 配置类型与 {@link PromptOptimizerConfig} 同形；单独声明便于宿主生成表单。 */
export type Config = PromptOptimizerConfig

/** 七项配置的 schemastery 描述；默认值来自共享常量。 */
export const Config = z.object({
  defaultTemplateId: z
    .string()
    .default(CONFIG_DEFAULTS.defaultTemplateId)
    .description('新建优化组时预选的模板 id')
    .volatile(),
  templateDir: z
    .string()
    .default(CONFIG_DEFAULTS.templateDir)
    .description('用户模板目录；~ 在读取时展开')
    .volatile(),
  maxInputChars: z
    .natural()
    .min(1000)
    .max(200_000)
    .default(CONFIG_DEFAULTS.maxInputChars)
    .description('单次优化的草稿长度上限（字符）')
    .volatile(),
  stream: z.boolean().default(CONFIG_DEFAULTS.stream).description('是否默认使用 SSE 流式返回').volatile(),
  modelOverride: z
    .union([z.string(), z.const(null)])
    .default(CONFIG_DEFAULTS.modelOverride)
    .description('固定模型选择；null 表示跟随 agentDefaultModel')
    .volatile(),
  countdownSeconds: z
    .natural()
    .min(0)
    .max(60)
    .default(CONFIG_DEFAULTS.countdownSeconds)
    .description('「开始优化」的默认倒计时秒数')
    .volatile(),
  autoStart: z.boolean().default(CONFIG_DEFAULTS.autoStart).description('打开卡片后是否自动开始倒计时').volatile(),
})

/** 从 Context 读取服务；服务未加载时返回 undefined。 */
function readService(ctx: HostContext, serviceName: string): unknown {
  const carrier = ctx as unknown as { get?: (name: string) => unknown }
  return carrier.get?.(serviceName)
}

/**
 * 同源鉴权。
 *
 * 返回 401/403 表示宿主拒绝了这次请求；返回 503 表示鉴权能力本身不可用。
 * 探针路由按「默认拒绝」处理：拿不到 `requestRejection` 时不能放行。
 */
function rejectRequest(ctx: HostContext, req: IncomingMessage): 401 | 403 | 503 | undefined {
  const connection = readService(ctx, 'connection') as
    | { requestRejection?: (request: IncomingMessage) => 401 | 403 | undefined }
    | undefined
  const reject = connection?.requestRejection
  if (typeof reject !== 'function') return 503
  try {
    return reject(req)
  } catch {
    return 503
  }
}

/** 统一的 JSON 响应；额外响应头用于 `allow` 等方法声明。 */
function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string | number> = {},
): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...extraHeaders,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/**
 * 只读路由的方法校验：非 GET 直接 405。
 *
 * 返回 true 表示响应已结束，调用方应立即 return。
 */
function rejectMethod(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'GET') return false
  sendJson(res, 405, { rejected: 405, reason: '探针路由只接受 GET' }, { allow: 'GET' })
  return true
}

/**
 * 从 schema 实例读取默认值。
 *
 * `volatile()` 字段在 Cordis 中是带 `get()` 的实时包装；直接 JSON 序列化会得到
 * `{}`，所以这里逐个解包，读不到时回落到共享常量。
 */
function readConfigDefaults(): PromptOptimizerConfig {
  const instance = new Config({}) as unknown as Record<string, { get?: () => unknown } | undefined>
  const entries = CONFIG_KEYS.map((key: string) => [key, instance[key]?.get?.() ?? (CONFIG_DEFAULTS as unknown as Record<string, unknown>)[key]])
  return Object.fromEntries(entries) as unknown as PromptOptimizerConfig
}

/** 收集服务端探针读取的句柄与配置。 */
function collectProbeInput(ctx: HostContext) {
  return {
    webServer: readService(ctx, 'webServer'),
    connection: readService(ctx, 'connection'),
    llm: readService(ctx, 'llm'),
    llmModels: readService(ctx, 'llmModels'),
    agentDefaultModel: readService(ctx, 'agentDefaultModel'),
    tools: readService(ctx, 'tools'),
    configDefaults: readConfigDefaults(),
    configSchema: Config,
  }
}

/** 探针路由处理器。 */
function probeHandler(ctx: HostContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectMethod(req, res)) return
    const rejection = rejectRequest(ctx, req)
    if (rejection === 503) {
      sendJson(res, 503, { rejected: 503, reason: 'connection.requestRejection 不可用', probes: [] })
      return
    }
    if (rejection !== undefined) {
      sendJson(res, rejection, { rejected: rejection, probes: [] satisfies ProbeResult[] })
      return
    }
    const probes = runServerProbes(collectProbeInput(ctx))
    sendJson(res, 200, { generatedAt: new Date().toISOString(), probes })
  }
}

/** SSE 探针处理器：三帧、间隔 120ms，用于观察首帧到达时间。 */
function streamHandler(ctx: HostContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectMethod(req, res)) return
    const rejection = rejectRequest(ctx, req)
    if (rejection === 503) {
      sendJson(res, 503, { rejected: 503, reason: 'connection.requestRejection 不可用' })
      return
    }
    if (rejection !== undefined) {
      sendJson(res, rejection, { rejected: rejection })
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    })
    let index = 0
    const timer = setInterval(() => {
      res.write(`event: probe
data: ${JSON.stringify({ index, at: Date.now() })}

`)
      index += 1
      if (index >= 3) {
        clearInterval(timer)
        res.end()
      }
    }, 120)
    req.on('close', () => clearInterval(timer))
  }
}

/** 插件主体：注册配置与探针路由。 */
export function apply(ctx: HostContext): void {
  const webServer = readService(ctx, 'webServer') as
    | {
        register: (route: {
          kind: 'exact'
          path: string
          handler: (req: IncomingMessage, res: ServerResponse) => void
        }) => () => void
      }
    | undefined
  if (webServer === undefined) return

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: PROBE_PATH,
        handler: probeHandler(ctx),
      }),
    `prompt-optimizer: GET ${PROBE_PATH}`,
  )

  ctx.effect(
    () =>
      webServer.register({
        kind: 'exact',
        path: PROBE_STREAM_PATH,
        handler: streamHandler(ctx),
      }),
    `prompt-optimizer: GET ${PROBE_STREAM_PATH}`,
  )
}
