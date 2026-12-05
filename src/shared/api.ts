/**
 * 服务端与浏览器端共用的接口契约。
 *
 * 字段与 `docs/spec/04-api.md` 一一对应；两端都从这里取类型，避免各写一份。
 */

/** 插件路由前缀；宿主 `webServer.register` 使用相对路径。 */
export const ROUTE_BASE = '/dsh-prompt-optimizer'

/** `GET`：模板清单，不含正文。 */
export const TEMPLATES_PATH = `${ROUTE_BASE}/templates`

/** `POST`：执行一次优化；SSE 或 JSON。 */
export const OPTIMIZE_PATH = `${ROUTE_BASE}/optimize`

/** `POST`：幂等重扫用户模板目录。 */
export const RELOAD_PATH = `${ROUTE_BASE}/reload`

/** 请求体上限（256 KiB）。 */
export const MAX_BODY_BYTES = 256 * 1024

/** 渲染后消息总长上限（128 KiB）。 */
export const MAX_RENDERED_BYTES = 128 * 1024

/** 优化方向的最大字符数。 */
export const MAX_DIRECTION_CHARS = 500

/** 方向输入显示计数器的阈值。 */
export const DIRECTION_COUNTER_VISIBLE_AT = 450

/** 错误码。 */
export type ErrorCode =
  | 'E_BAD_REQUEST'
  | 'E_AUTH'
  | 'E_NO_MODEL'
  | 'E_TOO_LONG'
  | 'E_ABORTED'
  | 'E_MODEL_FAILED'
  | 'E_INTERNAL'

/** 优化模式。 */
export type OptimizeMode = 'user' | 'system' | 'iterate'

/** 全部模式，顺序即界面分组顺序。 */
export const OPTIMIZE_MODES: readonly OptimizeMode[] = ['user', 'system', 'iterate']

/** 模板语言。 */
export type TemplateLanguage = 'zh' | 'en'

/** 双语文本。 */
export interface LocalizedText {
  readonly zh: string
  readonly en: string
}

/** `GET /templates` 返回的单条模板摘要；不含正文。 */
export interface TemplateSummary {
  readonly id: string
  readonly name: LocalizedText
  readonly description: LocalizedText
  readonly mode: OptimizeMode
  readonly builtin: boolean
  /** 模板自身的语义化版本；内置固定 `1.0.0`，用户模板缺省 `1.0.0`。 */
  readonly version: string
  readonly variables: readonly string[]
}

/** 模板加载期问题；不阻断清单返回。 */
export interface TemplateLoadError {
  readonly file: string
  readonly message: string
}

/** `GET /templates` 响应体。 */
export interface TemplatesResponse {
  readonly version: string
  readonly templates: readonly TemplateSummary[]
  readonly errors: readonly TemplateLoadError[]
  /** 用户模板目录是否存在；不存在时卡片提示「未找到自定义模板目录」。 */
  readonly templateDirExists: boolean
}

/** `POST /reload` 响应体；`count` 是重扫后可用用户模板数（不含内置）。 */
export interface ReloadResponse {
  readonly reloaded: true
  readonly count: number
  readonly errors: readonly TemplateLoadError[]
}

/** 模型路由。 */
export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

/** `POST /optimize` 请求体。 `templateId` 与 `direction` 缺省时省略字段。 */
export interface OptimizeRequestBody {
  readonly prompt: string
  readonly mode: OptimizeMode
  readonly templateId?: string
  readonly direction?: string
  readonly stream?: boolean
}

/** `POST /optimize` 的非流式响应体。 */
export interface OptimizeResultBody {
  readonly requestId: string
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly text: string
  readonly durationMs: number
  readonly model: ModelRoute
}

/** 统一错误体。 */
export interface ApiErrorBody {
  readonly code: ErrorCode
  readonly message: string
  readonly requestId?: string
}

/** 流式帧 `start`。 */
export interface SseStart {
  readonly requestId: string
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly model: ModelRoute
}

/** 流式帧 `delta`。 */
export interface SseDelta {
  readonly requestId: string
  readonly text: string
}

/** 流式帧 `done`；`text` 是完整结果。 */
export interface SseDone {
  readonly requestId: string
  readonly text: string
  readonly durationMs: number
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
}

/** 流式帧 `error`。 */
export interface SseError {
  readonly requestId: string
  readonly code: ErrorCode
  readonly message: string
  readonly retryable: boolean
}

/** 一条 SSE 帧。 */
export type SseFrame =
  | { readonly event: 'start'; readonly data: SseStart }
  | { readonly event: 'delta'; readonly data: SseDelta }
  | { readonly event: 'done'; readonly data: SseDone }
  | { readonly event: 'error'; readonly data: SseError }

/** 帧事件名。 */
export type SseEventName = SseFrame['event']
