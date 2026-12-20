/**
 * 服务端插件入口。
 *
 * 承担五件事：
 * 1. 提供 6 项配置的 schemastery 描述，让宿主设置页能渲染并持久化默认值；
 * 2. 注册 `GET /templates`、`GET /models`、`POST /reload`、`POST /optimize` 四条业务路由；
 * 3. 保留 issue #1 的两条只读契约探针路由；
 * 4. 注册模型工具 `optimize_prompt`，与 `/optimize` 共用一条优化管线；
 * 5. 把宿主的 `llm` / `agentDefaultModel` / `connection` 服务适配成工具与探针依赖。
 *
 * HTTP 鉴权不在此做：所有路由注册为 `auth: 'required'`，由宿主 WebServer 在
 * 进入 handler 前完成准入，插件不再自检（宿主 0.3.0-rc.4 已移除插件原先依赖
 * 的 `connection.requestRejection`）。
 */

import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { MODELS_PATH, OPTIMIZE_PATH, RELOAD_PATH, TEMPLATES_PATH } from './shared/api.ts'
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

import type { AgentDefaultModelLike, LlmLike } from './server/host.ts'
import { Config, readConfig } from './server/confige-schema.ts'
import { probeHandler, readService, streamHandler } from './server/prober-wiring.ts'
import {
  modelsHandler,
  optimizeHandler,
  reloadHandler,
  templatesHandler,
  type RouteDeps,
} from './server/routes.ts'
import { createTemplateProvider } from './server/template-provider.ts'
import { OPTIMIZE_TOOL_NAME } from './server/tool.ts'
import { createOptimizeTool, type ToolsLike } from './server/tool-host.ts'

/** 宿主按此导出渲染设置页；定义在 `server/confige-schema.ts`。 */
export { Config }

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
 * Cordis 函数插件名（插件树里的显示名）。
 *
 * 与包名 `dsh-prompt-optimizer` 不是同一个值：`cordis.patch.yml` 用包名加载
 * 本插件，这里只标注插件自身。
 */
export const name = 'prompt-optimizer'

/**
 * 服务端需要的宿主服务；缺少时插件不加载，避免半可用状态。
 *
 * `connection` 不再放进 `inject`：它只被探针可选读取（核对宿主准入句柄 `admit`
 * 存在），缺失时探针判 fail，不影响插件加载。HTTP 鉴权由宿主 WebServer 的
 * `auth: 'required'` 在路由层完成。
 */
export const inject = ['webServer']

/** 探针路由：一次返回全部服务端探针结果。 */
export const PROBE_PATH = '/dsh-prompt-optimizer/probe'

/** SSE 探针路由：三帧、约 360ms 结束，用来观察是否被缓冲。 */
export const PROBE_STREAM_PATH = '/dsh-prompt-optimizer/probe/stream'

/** 宿主 webServer 的最小面。与宿主 `WebRoute` 对齐：仅声明插件实际用到的字段。 */
interface WebServerLike {
  register: (route: {
    kind: 'exact'
    path: string
    /** 准入策略；未提供时宿主默认 `required`，插件显式写出以防默认值漂移。 */
    auth?: 'required'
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
    { path: PROBE_STREAM_PATH, handler: streamHandler() },
    { path: TEMPLATES_PATH, handler: templatesHandler(deps) },
    { path: MODELS_PATH, handler: modelsHandler(deps) },
    { path: RELOAD_PATH, handler: reloadHandler(deps) },
    { path: OPTIMIZE_PATH, handler: optimizeHandler(deps) },
  ]

  for (const route of routes) {
    ctx.effect(
      // 全部路由统一要求宿主准入；未登录由宿主在进入 handler 前拒绝。
      () =>
        webServer.register({
          kind: 'exact',
          path: route.path,
          auth: 'required',
          handler: route.handler,
        }),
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
