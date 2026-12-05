/**
 * 服务端 HTTP 响应的最小工具。
 *
 * 探针路由与业务路由共用同一份 JSON 输出逻辑，避免两处各自拼响应头。
 */

import type { ServerResponse } from 'node:http'

/** 响应是否还能写：已结束或已发出响应头都不行。 */
export function canRespond(res: ServerResponse): boolean {
  return !res.writableEnded && !res.headersSent
}

/** 统一的 JSON 响应。 */
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (!canRespond(res)) return
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
    ...headers,
  })
  res.end(payload)
}
