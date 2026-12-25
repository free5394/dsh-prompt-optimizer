/**
 * 统一错误码。
 *
 * 服务端与客户端共用同一份码表：服务端决定 HTTP 状态与 `retryable`，客户端
 * 用 `ERROR_I18N_KEY` 查本地化文案。码表顺序即判定优先级。
 */

import type { ErrorCode } from './api.ts'

/** 判定优先级：鉴权 > 参数 > 长度 > 模板/模型解析 > 模型调用 > 内部。 */
export const ERROR_CODES: readonly ErrorCode[] = [
  'E_AUTH',
  'E_BAD_REQUEST',
  'E_TOO_LONG',
  'E_NO_MODEL',
  'E_MODEL_FAILED',
  'E_ABORTED',
  'E_INTERNAL',
]

/** 每个错误码的 HTTP 状态；已发 start 之后这些状态不再改变响应码。 */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  E_BAD_REQUEST: 400,
  E_AUTH: 403,
  E_NO_MODEL: 409,
  E_TOO_LONG: 413,
  E_ABORTED: 499,
  E_MODEL_FAILED: 502,
  E_INTERNAL: 500,
}

/**
 * 客户端展示用的 locale 键。
 *
 * `E_ABORTED` 是内部取消信号，没有专属文案键；正常用户停止走 `stopped` 收尾，
 * 若异常路径写入 `CardState.errorCode`，UI 兜底展示 `error.internal`（`04-api.md` §6）。
 */
export const ERROR_I18N_KEY: Partial<Record<ErrorCode, string>> = {
  E_BAD_REQUEST: 'error.badRequest',
  E_AUTH: 'error.auth',
  E_NO_MODEL: 'error.noModel',
  E_TOO_LONG: 'error.tooLong',
  E_MODEL_FAILED: 'error.modelFailed',
  E_INTERNAL: 'error.internal',
}

/** 判断未知字符串是否为合法错误码。 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value)
}

/**
 * 没有错误体时按 HTTP 状态码兜底。
 *
 * 502 / 499 两个分叉维持现状（502 → `E_INTERNAL`、499 → `E_BAD_REQUEST`），
 * 不按 {@link ERROR_STATUS} 逆查；`docs/dev/analysis/20261220-…重构方案…md` §4.5 D-1 已裁决。
 */
export function codeForStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'E_AUTH'
  if (status === 409) return 'E_NO_MODEL'
  if (status === 413) return 'E_TOO_LONG'
  if (status >= 500) return 'E_INTERNAL'
  return 'E_BAD_REQUEST'
}

/** 从任意异常里取可读信息；HTTP 错误体与工具错误共用同一份取法。 */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/** 是否允许用户直接重试。 */
export const ERROR_RETRYABLE: Record<ErrorCode, boolean> = {
  E_BAD_REQUEST: false,
  E_AUTH: false,
  E_NO_MODEL: false,
  E_TOO_LONG: false,
  E_ABORTED: false,
  E_MODEL_FAILED: true,
  E_INTERNAL: true,
}
