/**
 * 服务端插件入口。
 *
 * 承担五件事：
 * 1. 提供 7 项配置的 schemastery 描述，让宿主设置页能渲染并持久化默认值；
 * 2. 注册 `GET /templates`、`POST /reload`、`POST /optimize` 三条业务路由；
 * 3. 保留 issue #1 的两条只读契约探针路由；
 * 4. 注册模型工具 `optimize_prompt`，与 `/optimize` 共用一条优化管线；
 * 5. 把宿主的 `llm` / `agentDefaultModel` / `connection` 服务适配成依赖。
 */

import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import z from '@deepseek-ai/schemastery'

import { OPTIMIZE_PATH, RELOAD_PATH, TEMPLATES_PATH } from './shared/api.ts'
import { CONFIG_DEFAULTS, CONFIG_KEYS, type PromptOptimizerConfig } from './shared/config.ts'
import type { ProbeResult } from './shared/probes.ts'
import { runServerProbes } from './server/probes.ts'
import { sendJson } from './server/http.ts'
import type { AgentDefaultModelLike, LlmLike } from './server/host.ts'
import {
  optimizeHandler,
  reloadHandler,
  templatesHandler,
  type RouteDeps,
} from './server/routes.ts'
import { createTemplateProvider } from './server/template-provider.ts'
import { OPTIMIZE_TOOL_NAME } from './server/tool.ts'
import { createOptimizeTool, type ToolsLike } from './server/tool-host.ts'

/** 插件版本；`dist/index.js` 与 `src/index.ts` 到 package.json 都是上一级。 */
const PACKAGE_VERSION = ((): string => {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

/**
 * 宿主 Cordis 上下文的最小面。
 *
 * 不 import `@deepseek-ai/cordis`：该包由宿主提供，插件不应把宿主类型带进
 * 自己的依赖图；这里只声明实际调用到的成员。
 */
export interface HostContext {
  effect(callback: () => (() => void) | void, label?: string): () => void
  get?(serviceName: string): unknown
  /**
   * Cordis 的惰性依赖：服务就绪后执行回调，服务变化时卸载并重跑。
   *
   * 用于不能放进 `export const inject` 的依赖——放进 `inject` 会让整个插件在
   * 服务缺失时不加载，而工具只应「等到服务出现再注册」，不该拖住 HTTP 路由。
   */
  inject(deps: readonly string[], callback: (scope: HostContext) => void): unknown
  /** Cordis 日志器；宿主未提供时静默跳过。 */
  readonly logger?: { readonly warn?: (message: string) => void }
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
  stream: z
    .boolean()
    .default(CONFIG_DEFAULTS.stream)
    .description('是否默认使用 SSE 流式返回')
    .volatile(),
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
  autoStart: z
    .boolean()
    .default(CONFIG_DEFAULTS.autoStart)
    .description('打开卡片后是否自动开始倒计时')
    .volatile(),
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
    { requestRejection?: (request: IncomingMessage) => 401 | 403 | undefined } | undefined
  const reject = connection?.requestRejection
  if (typeof reject !== 'function') return 503
  try {
    // 宿主的方法依赖 `this`（内部读 `this.ctx`、`this.admit`）；取出后必须带 receiver 调用。
    return reject.call(connection, req)
  } catch {
    return 503
  }
}

/** 只读路由的方法校验：非 GET 直接 405。 */
function rejectMethod(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'GET') return false
  sendJson(res, 405, { rejected: 405, reason: '探针路由只接受 GET' }, { allow: 'GET' })
  return true
}

/**
 * 解开 Cordis 的 volatile 包装。
 *
 * 不同版本的宿主可能把配置值包成带 `get()` 的包装、带 `value` 的对象，或
 * 两者嵌套；七项配置都是标量，这里逐层拆到标量为止。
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
function readConfig(source: unknown): PromptOptimizerConfig {
  const entries = CONFIG_KEYS.map((key: string) => [key, readConfigValue(source, key)])
  return Object.fromEntries(entries) as unknown as PromptOptimizerConfig
}

/** 从 schema 实例读取默认值（探针用）。 */
function readConfigDefaults(): PromptOptimizerConfig {
  return readConfig(new Config({}))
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
    // 与业务路由一致：先鉴权、再判方法，未认证的写方法不该拿到 405。
    const rejection = rejectRequest(ctx, req)
    if (rejection === 503) {
      sendJson(res, 503, {
        rejected: 503,
        reason: 'connection.requestRejection 不可用',
        probes: [],
      })
      return
    }
    if (rejection !== undefined) {
      sendJson(res, rejection, { rejected: rejection, probes: [] satisfies ProbeResult[] })
      return
    }
    if (rejectMethod(req, res)) return
    const probes = runServerProbes(collectProbeInput(ctx))
    sendJson(res, 200, { generatedAt: new Date().toISOString(), probes })
  }
}

/** SSE 探针处理器：三帧、间隔 120ms，用于观察首帧到达时间。 */
function streamHandler(ctx: HostContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    // 与探针路由一致：先鉴权、再判方法。
    const rejection = rejectRequest(ctx, req)
    if (rejection === 503) {
      sendJson(res, 503, { rejected: 503, reason: 'connection.requestRejection 不可用' })
      return
    }
    if (rejection !== undefined) {
      sendJson(res, rejection, { rejected: rejection })
      return
    }
    if (rejectMethod(req, res)) return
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

/** 宿主 webServer 的最小面。 */
interface WebServerLike {
  register: (route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void
  }) => () => void
}

/** 插件主体：注册配置、模型工具与业务/探针路由。 */
export function apply(ctx: HostContext, config?: unknown): void {
  const templates = createTemplateProvider(() => readConfig(config).templateDir, ctx.logger)

  const deps: RouteDeps = {
    version: PACKAGE_VERSION,
    config: () => readConfig(config),
    templates,
    llm: () => readService(ctx, 'llm') as LlmLike | undefined,
    defaultModel: () => readService(ctx, 'agentDefaultModel') as AgentDefaultModelLike | undefined,
    reject: (req) => rejectRequest(ctx, req),
  }

  // 工具与 HTTP 路由解耦：没有 webServer 时工具照旧注册，反之亦然。
  registerTool(ctx, deps)

  const webServer = readService(ctx, 'webServer') as WebServerLike | undefined
  if (webServer === undefined) {
    ctx.logger?.warn?.('dsh-prompt-optimizer: 宿主没有 webServer，HTTP 路由未注册')
    return
  }

  const routes: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void }[] = [
    { path: PROBE_PATH, handler: probeHandler(ctx) },
    { path: PROBE_STREAM_PATH, handler: streamHandler(ctx) },
    { path: TEMPLATES_PATH, handler: templatesHandler(deps) },
    { path: RELOAD_PATH, handler: reloadHandler(deps) },
    { path: OPTIMIZE_PATH, handler: optimizeHandler(deps) },
  ]

  for (const route of routes) {
    ctx.effect(
      () => webServer.register({ kind: 'exact', path: route.path, handler: route.handler }),
      `prompt-optimizer: ${route.path}`,
    )
  }
}

/**
 * 注册模型工具 `optimize_prompt`。
 *
 * `tools` 用惰性 `inject` 等待，而不是在 `apply` 时读一次：宿主 `tools` 服务
 * 可能晚于本插件就绪，读一次会让工具静默丢失。`inject` 在服务就绪后执行回调，
 * 服务变化时卸载并重跑，注销由 `scope.effect` 接管；服务始终缺失时回调不执行，
 * 但 HTTP 路由照常可用。
 */
function registerTool(ctx: HostContext, deps: RouteDeps): void {
  ctx.inject(['tools'], (scope) => {
    const tools = readService(scope, 'tools') as ToolsLike | undefined
    if (tools === undefined) return
    scope.effect(
      () => tools.register(createOptimizeTool(deps)),
      `prompt-optimizer: ${OPTIMIZE_TOOL_NAME}`,
    )
  })
}
