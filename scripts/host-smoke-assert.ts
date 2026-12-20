/**
 * `scripts/host-smoke.mjs` 写出的 host-smoke-evidence.json 的判定口径。
 *
 * 为什么要有这一层：界面探针把 `/templates` 拦截成桩响应，`verify:ui` 从没访问过插件
 * 真正注册在宿主上的路由。宿主鉴权契约变化（0.3.0-rc.4 移除
 * `connection.requestRejection`）时界面全绿、模板接口 503。接口冒烟直连真实路由，
 * 本模块决定证据是否成立。
 *
 * 纯函数、无 IO，便于逐条单测。
 */

import type { AssertionResult } from './ui-probe-assert.ts'

/** `/probe` 返回的单项探针结果（只声明判定真正读的字段）。 */
export interface HostSmokeProbeItem {
  readonly id?: string
  readonly status?: string
  readonly evidence?: string
}

/**
 * 只声明判定真正读的字段：探针多写的诊断字段（`templatesBodySnippet`、
 * `probeBodySnippet`）留给人工看，不进类型——类型里挂着却永不读，就是「采集了
 * 不判定」的温床。
 */
export interface HostSmokeEvidence {
  /** 未带会话访问模板接口的 HTTP 状态码。 */
  readonly unauthTemplatesStatus?: number | null
  /** 未带会话访问探针接口的 HTTP 状态码。 */
  readonly unauthProbeStatus?: number | null
  /** 未带会话访问模型清单接口的 HTTP 状态码。 */
  readonly unauthModelsStatus?: number | null
  /** 启动令牌是否换到了 `dsh-auth-*` 会话 cookie。 */
  readonly sessionCookie?: boolean
  /** 带会话访问模板接口的 HTTP 状态码。 */
  readonly templatesStatus?: number | null
  /** 模板接口返回的 `templates.length`。 */
  readonly templatesCount?: number | null
  /** 模板接口 200 响应解析失败信息。 */
  readonly templatesError?: string | null
  /** 带会话访问模型清单接口的 HTTP 状态码。 */
  readonly modelsStatus?: number | null
  /** 模型清单返回的 providers.length。 */
  readonly modelsProvidersCount?: number | null
  /** 模型清单返回的 failures.length。 */
  readonly modelsFailuresCount?: number | null
  /** 模型清单 200 响应解析失败信息。 */
  readonly modelsError?: string | null
  /** 带会话访问探针接口的 HTTP 状态码。 */
  readonly probeStatus?: number | null
  /** 探针接口返回的探针项。 */
  readonly probes?: readonly HostSmokeProbeItem[] | null
  /** 探针接口 200 响应解析失败信息。 */
  readonly probeError?: string | null
  /** 冒烟未跑完的原因（缺地址、连不上宿主、超时等）。 */
  readonly fatalError?: string | null
}

/**
 * 必须 pass 的探针项：对应本插件依赖的宿主契约（路由注册、连接准入、模型流、
 * 默认模型、工具注册、配置 schema）。`connection.admit` 是 0.3.0-rc.4 迁移后的
 * 新鉴权入口，必须由真实宿主确认它仍是函数且可用。
 */
export const REQUIRED_PASS_PROBES = [
  'webServer.register',
  'connection.admit',
  'llm.stream',
  'agentDefaultModel.currentSelection',
  'tools.register',
  'schemastery.Config',
] as const

/** 允许 fail 但必须存在的探针项：验收宿主没配模型凭据时 `llmModels` 会 fail。 */
export const TOLERATED_FAIL_PROBES = ['llmModels'] as const

/** 判定一次 `host-smoke` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateHostSmokeEvidence(evidence: HostSmokeEvidence): AssertionResult {
  const failures: string[] = []

  // 冒烟本身没跑完时只报根因：其余字段都没采到，逐项报「未记录」只会淹没真正的原因。
  if (typeof evidence.fatalError === 'string' && evidence.fatalError.length > 0) {
    return { ok: false, failures: [`接口冒烟未跑完：${evidence.fatalError}`] }
  }

  if (evidence.unauthTemplatesStatus !== 401) {
    failures.push(
      `未带会话访问模板接口应被宿主拒绝（401）：实际 ${String(evidence.unauthTemplatesStatus ?? '未记录')}`,
    )
  }
  if (evidence.unauthProbeStatus !== 401) {
    failures.push(
      `未带会话访问探针接口应被宿主拒绝（401）：实际 ${String(evidence.unauthProbeStatus ?? '未记录')}`,
    )
  }
  if (evidence.unauthModelsStatus !== 401) {
    failures.push(
      `未带会话访问模型清单接口应被宿主拒绝（401）：实际 ${String(evidence.unauthModelsStatus ?? '未记录')}`,
    )
  }
  if (evidence.sessionCookie !== true) {
    failures.push(
      '启动地址的 ?token= 没有换到会话 cookie（Set-Cookie 缺 dsh-auth-*）：带会话路径无法验证',
    )
  }

  if (typeof evidence.templatesError === 'string' && evidence.templatesError.length > 0) {
    failures.push(`模板接口响应无法解析：${evidence.templatesError}`)
  }
  if (evidence.templatesStatus !== 200) {
    failures.push(`带会话访问模板接口应 200：实际 ${String(evidence.templatesStatus ?? '未记录')}`)
  }
  if (typeof evidence.templatesCount !== 'number' || evidence.templatesCount <= 0) {
    failures.push(
      `模板接口 templates 为空：期望 > 0，实际 ${String(evidence.templatesCount ?? '未记录')}`,
    )
  }

  if (typeof evidence.modelsError === 'string' && evidence.modelsError.length > 0) {
    failures.push(`模型清单接口响应无法解析：${evidence.modelsError}`)
  }
  if (evidence.modelsStatus !== 200) {
    failures.push(`带会话访问模型清单接口应 200：实际 ${String(evidence.modelsStatus ?? '未记录')}`)
  }
  if (typeof evidence.modelsProvidersCount !== 'number') {
    failures.push('模型清单接口响应缺少 providers 数组')
  }
  if (typeof evidence.modelsFailuresCount !== 'number') {
    failures.push('模型清单接口响应缺少 failures 数组')
  }

  if (typeof evidence.probeError === 'string' && evidence.probeError.length > 0) {
    failures.push(`探针接口响应无法解析：${evidence.probeError}`)
  }
  if (evidence.probeStatus !== 200) {
    failures.push(`带会话访问探针接口应 200：实际 ${String(evidence.probeStatus ?? '未记录')}`)
  }

  const probes = evidence.probes
  if (!Array.isArray(probes)) {
    failures.push('探针接口响应缺少 probes 数组')
    return { ok: failures.length === 0, failures }
  }

  const byId = new Map(probes.map((one) => [one.id, one.status]))
  for (const id of REQUIRED_PASS_PROBES) {
    if (!byId.has(id)) {
      failures.push(`探针项 ${id} 缺失：真实宿主上没有观察到它`)
      continue
    }
    const status = byId.get(id)
    if (status !== 'pass') {
      failures.push(`探针项 ${id} 期望 pass：实际 ${String(status ?? '未记录')}`)
    }
  }
  for (const id of TOLERATED_FAIL_PROBES) {
    if (!byId.has(id)) {
      failures.push(`探针项 ${id} 缺失：真实宿主上没有观察到它`)
      continue
    }
    const status = byId.get(id)
    if (status !== 'pass' && status !== 'fail') {
      failures.push(`探针项 ${id} 期望 pass 或 fail：实际 ${String(status ?? '未记录')}`)
    }
  }

  return { ok: failures.length === 0, failures }
}
