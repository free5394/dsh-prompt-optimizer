/**
 * 宿主契约探针的共享词汇：状态、编号、结果结构与汇总。
 *
 * 该模块不依赖 React 或 Node API，客户端、服务端与单元测试共用同一套
 * 编号与判定语义，避免两端各写一套字符串。
 */

/** 单条探针的判定结果。`skipped` 表示需要人工触发，尚未运行。 */
export type ProbeStatus = 'pass' | 'fail' | 'unknown' | 'skipped'

/** 探针编号；同时也是文档 `docs/spikes/host-contract-probes.md` 的行标识。 */
export type ProbeId =
  | 'webServer.register'
  | 'connection.requestRejection'
  | 'llm.stream'
  | 'llmModels'
  | 'agentDefaultModel.currentSelection'
  | 'tools.register'
  | 'schemastery.Config'
  | 'slot.conversation.input.left'
  | 'slot.shell.overlay'
  | 'useInput.draft'
  | 'useInput.draftRev'
  | 'inputActions.setDraft'
  | 'portal.card'
  | 'card.positioning'
  | 'sse.stream'

/** 一条探针记录。`evidence` 必须能让人复核，不能只写「正常」。 */
export interface ProbeResult {
  readonly id: ProbeId
  readonly title: string
  readonly status: ProbeStatus
  readonly evidence: string
}

/** 服务端结果的中文标题与兼容回退；客户端卡片已改用 locale 键。 */
export const PROBE_TITLES: Record<ProbeId, string> = {
  'webServer.register': 'webServer.register 路由注册',
  'connection.requestRejection': 'connection.requestRejection 鉴权',
  'llm.stream': 'llm.stream 流式调用',
  llmModels: 'llmModels 服务',
  'agentDefaultModel.currentSelection': 'agentDefaultModel.currentSelection',
  'tools.register': 'tools.register 工具注册',
  'schemastery.Config': 'schemastery Config 默认值',
  'slot.conversation.input.left': 'conversation.input.left 槽位',
  'slot.shell.overlay': 'shell.overlay 浮层槽位',
  'useInput.draft': 'useInput 草稿读取',
  'useInput.draftRev': 'draftRev 可读且为整数',
  'inputActions.setDraft': 'inputActions.setDraft 写回',
  'portal.card': '卡片 portal 到 document.body',
  'card.positioning': '卡片不遮挡输入区',
  'sse.stream': 'SSE 在宿主开发服务器下的分块到达',
}

/** 服务端探针编号；客户端拉取失败时按此列表逐项标记 unknown。 */
export const SERVER_PROBE_IDS = [
  'webServer.register',
  'connection.requestRejection',
  'llm.stream',
  'llmModels',
  'agentDefaultModel.currentSelection',
  'tools.register',
  'schemastery.Config',
] as const satisfies readonly ProbeId[]

/** 客户端探针编号。 */
export const CLIENT_PROBE_IDS = [
  'slot.conversation.input.left',
  'slot.shell.overlay',
  'useInput.draft',
  'useInput.draftRev',
  'inputActions.setDraft',
  'portal.card',
  'card.positioning',
  'sse.stream',
] as const satisfies readonly ProbeId[]

/** 构造一条探针记录；标题缺省取 {@link PROBE_TITLES}。 */
export function probeResult(
  id: ProbeId,
  status: ProbeStatus,
  evidence: string,
  title = PROBE_TITLES[id],
): ProbeResult {
  return { id, title, status, evidence }
}

/** 汇总计数，用于卡片头部与服务端日志。 */
export function summarizeProbes(results: readonly ProbeResult[]): {
  pass: number
  fail: number
  unknown: number
  skipped: number
} {
  const summary = { pass: 0, fail: 0, unknown: 0, skipped: 0 }
  for (const result of results) summary[result.status] += 1
  return summary
}

/**
 * 草稿逐字符一致性判定。
 *
 * `useInput` 的 `draft` 是剪贴板文本投影，输入框 DOM 的 `innerText` 是浏览器
 * 持有的同一份文本。两者必须完全相等（含换行与首尾空白），否则卡片展示的
 * 「原文」会与用户看到的输入框内容不一致。
 */
export function draftsMatch(input: {
  readonly draft: string
  readonly composerValue: string | null
}): boolean {
  return input.composerValue !== null && input.draft === input.composerValue
}

/** 草稿长度的可读描述，空草稿与纯空白分开表达。 */
export function describeDraft(draft: string): string {
  if (draft.length === 0) return '空草稿'
  if (draft.trim().length === 0) return `${draft.length} 字符（全为空白）`
  return `${draft.length} 字符 / ${draft.split('\n').length} 行`
}
