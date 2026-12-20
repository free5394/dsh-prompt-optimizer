/**
 * 服务端探针的接线：读宿主服务、跑探针、出两条只读探针路由的处理器。
 *
 * 探针只读宿主服务的存在性与默认值，不调模型、不改配置（`docs/spec/07-security-nfr.md`）。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

import type { HostContext } from '../index.ts'
import { Config, readConfigDefaults } from './confige-schema.ts'
import { runServerProbes } from './probes.ts'
import { sendJson } from './http.ts'

/** 从 Context 读取服务；服务未加载时返回 undefined。 */
export function readService(ctx: HostContext, serviceName: string): unknown {
  const carrier = ctx as unknown as { get?: (name: string) => unknown }
  return carrier.get?.(serviceName)
}

/** 只读路由的方法校验：非 GET 直接 405。 */
function rejectMethod(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method === 'GET') return false
  sendJson(res, 405, { rejected: 405, reason: '探针路由只接受 GET' }, { allow: 'GET' })
  return true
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
export function probeHandler(ctx: HostContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    // 鉴权由宿主 WebServer 在路由层完成，这里只保留方法校验。
    if (rejectMethod(req, res)) return
    const probes = runServerProbes(collectProbeInput(ctx))
    sendJson(res, 200, { generatedAt: new Date().toISOString(), probes })
  }
}

/** SSE 探针处理器：三帧、间隔 120ms，用于观察首帧到达时间。 */
export function streamHandler() {
  return (req: IncomingMessage, res: ServerResponse): void => {
    // 鉴权由宿主 WebServer 在路由层完成，这里只保留方法校验。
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
