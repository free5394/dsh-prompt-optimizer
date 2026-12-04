/**
 * 浏览器端契约探针执行器。
 *
 * 分三类：
 * 1. 服务端探针：`GET /dsh-prompt-optimizer/probe` 返回的真实服务句柄结果；
 * 2. DOM 探针：portal、定位、`shell.overlay` 层级、草稿一致性；
 * 3. SSE 探针：读取三帧，记录首帧与总耗时，判断是否被缓冲。
 *
 * 任何一类失败都只产出 `fail` / `unknown` 记录，不抛错，避免卡片整体崩掉。
 */

import {
  probeResult,
  PROBE_TITLES,
  SERVER_PROBE_IDS,
  type ProbeId,
  type ProbeResult,
} from '../shared/probes.ts'

/** DOM 探针读取的上下文。 */
export interface DomProbeInput {
  readonly card: HTMLElement | null
  readonly anchor: HTMLElement | null
  readonly draft: string
  readonly draftRev: number
  readonly draftRevBaseline: number
  readonly composerRect: DOMRect | null
}

const KNOWN_IDS = new Set<string>([...SERVER_PROBE_IDS, ...Object.keys(PROBE_TITLES)])

/** 把服务端 JSON 解析成探针记录；形状不对时返回 undefined。 */
export function parseServerProbes(payload: unknown): ProbeResult[] | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const probes = (payload as { probes?: unknown }).probes
  if (!Array.isArray(probes)) return undefined
  const results: ProbeResult[] = []
  for (const entry of probes) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const id = record.id
    const status = record.status
    const evidence = record.evidence
    if (typeof id !== 'string' || !KNOWN_IDS.has(id)) continue
    if (status !== 'pass' && status !== 'fail' && status !== 'unknown' && status !== 'skipped') continue
    if (typeof evidence !== 'string') continue
    results.push(probeResult(id as ProbeId, status, evidence))
  }
  return results.length > 0 ? results : undefined
}

/** 服务端探针不可达时的降级记录。 */
export function serverProbesUnavailable(reason: string): ProbeResult[] {
  return SERVER_PROBE_IDS.map((id) => probeResult(id, 'unknown', `探针请求失败：${reason}`))
}

/**
 * 读取响应体并尝试按 JSON 解析；非 JSON（含空体）返回 `undefined`。
 *
 * 宿主拒绝同源请求时可能返回 HTML 错误页，直接 `response.json()` 会抛错，
 * 把「鉴权生效」这个明确结论一起吞掉。
 */
async function readJsonBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text()
    if (text.trim().length === 0) return undefined
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * 401/403 且响应体不是 JSON：只有鉴权探针能下结论，其余服务端探针无从评估。
 *
 * 非 JSON 的拒绝说明请求在进入业务路由前就被拦下了，不能据此判定
 * `webServer.register`、`llm.stream` 等服务是否可用。
 */
function requestRejectedProbes(status: number): ProbeResult[] {
  return SERVER_PROBE_IDS.map((id) =>
    id === 'connection.requestRejection'
      ? probeResult(id, 'fail', `requestRejection 返回 ${status}，响应体非 JSON；鉴权生效`)
      : probeResult(id, 'unknown', `未评估：探针请求被 ${status} 拒绝`),
  )
}

/** 拉取服务端探针：先看状态码，再决定是否解析响应体。 */
export async function fetchServerProbes(signal?: AbortSignal): Promise<ProbeResult[]> {
  try {
    const response = await fetch('/dsh-prompt-optimizer/probe', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    })
    const status = response.status
    const payload = await readJsonBody(response)
    if (status === 401 || status === 403) {
      if (payload === undefined) return requestRejectedProbes(status)
      return SERVER_PROBE_IDS.map((id) =>
        probeResult(id, 'fail', `requestRejection 返回 ${status}，同源请求被拒绝`),
      )
    }
    if (!response.ok) return serverProbesUnavailable(`HTTP ${status}`)
    if (payload === undefined) return serverProbesUnavailable('响应体不是 JSON')
    return parseServerProbes(payload) ?? serverProbesUnavailable('响应缺少 probes 数组')
  } catch (error) {
    return serverProbesUnavailable(error instanceof Error ? error.message : String(error))
  }
}

/**
 * 读取输入框当前值；找不到时返回 null。
 *
 * 宿主 composer 是 Lexical 驱动的 contenteditable
 * （`[data-composer-input]`），不是 textarea，因此按 innerText 读取。
 */
export function readComposerValue(anchor: HTMLElement | null): string | null {
  const composer = anchor?.closest('[data-composer-card]')
  const editor = composer?.querySelector('[data-composer-input]')
  if (!(editor instanceof HTMLElement)) return null
  // Lexical 的空段落会留下一个换行；空草稿按空串处理，避免误判不一致。
  return editor.innerText === '\n' ? '' : editor.innerText
}

/** 运行 DOM 探针。 */
export function runDomProbes(input: DomProbeInput): ProbeResult[] {
  const results: ProbeResult[] = []

  results.push(
    probeResult(
      'slot.conversation.input.left',
      input.anchor === null ? 'fail' : 'pass',
      input.anchor === null
        ? '入口按钮未挂载：缺少 anchor'
        : `入口按钮已挂载：${input.anchor.tagName.toLowerCase()}`,
    ),
  )

  const overlayProbe = document.querySelector('[data-dsh-po-overlay-probe]')
  if (overlayProbe === null) {
    results.push(
      probeResult('slot.shell.overlay', 'fail', '未找到 shell.overlay 探针元素'),
    )
  } else {
    // `shell.overlay` 的 slot 节点是 display:contents 包装，真正的图层在它上面；
    // 必须跳过 contents 包装才能看到 pointer-events:none 的层容器。
    let layer = overlayProbe.parentElement
    while (layer !== null && getComputedStyle(layer).display === 'contents') {
      layer = layer.parentElement
    }
    const layerPointerEvents = layer === null ? 'missing' : getComputedStyle(layer).pointerEvents
    const childPointerEvents = getComputedStyle(overlayProbe).pointerEvents
    results.push(
      probeResult(
        'slot.shell.overlay',
        layerPointerEvents === 'none' ? 'pass' : 'fail',
        `图层 pointer-events=${layerPointerEvents}，子元素=${childPointerEvents}`,
      ),
    )
  }

  const composerValue = readComposerValue(input.anchor)
  results.push(
    probeResult(
      'useInput.draft',
      composerValue !== null && composerValue === input.draft ? 'pass' : 'fail',
      composerValue === null
        ? '未找到 [data-composer-input]'
        : composerValue === input.draft
          ? `逐字符一致，长度 ${input.draft.length}`
          : `不一致：useInput=${input.draft.length} 字符，输入框=${composerValue.length} 字符`,
    ),
  )

  results.push(
    probeResult(
      'useInput.draftRev',
      Number.isInteger(input.draftRev) && input.draftRev >= input.draftRevBaseline ? 'pass' : 'fail',
      `draftRev 可读且为整数：当前=${input.draftRev}，插件加载时基线=${input.draftRevBaseline}；递增验证由 setDraft 探针承担`,
    ),
  )

  results.push(
    probeResult(
      'portal.card',
      input.card !== null && input.card.parentElement === document.body ? 'pass' : 'fail',
      input.card === null
        ? '卡片未挂载'
        : `卡片父节点=${input.card.parentElement?.tagName.toLowerCase() ?? 'null'}`,
    ),
  )

  if (input.card === null || input.composerRect === null) {
    results.push(probeResult('card.positioning', 'unknown', '卡片或输入区未就绪'))
  } else {
    const cardRect = input.card.getBoundingClientRect()
    const overlaps = cardRect.bottom > input.composerRect.top && cardRect.top < input.composerRect.bottom
    results.push(
      probeResult(
        'card.positioning',
        overlaps ? 'fail' : 'pass',
        `卡片 ${Math.round(cardRect.top)}–${Math.round(cardRect.bottom)}，输入区 ${Math.round(input.composerRect.top)}–${Math.round(input.composerRect.bottom)}`,
      ),
    )
  }

  return results
}

/** SSE 探针：返回帧数、首帧耗时与总耗时。 */
export async function runSseProbe(signal?: AbortSignal): Promise<ProbeResult> {
  const startedAt = performance.now()
  try {
    const response = await fetch('/dsh-prompt-optimizer/probe/stream', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'text/event-stream' },
      signal,
    })
    if (!response.ok || response.body === null) {
      return probeResult('sse.stream', 'fail', `HTTP ${response.status}，无响应体`)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    let firstChunkAt: number | undefined
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (firstChunkAt === undefined) firstChunkAt = performance.now() - startedAt
      text += decoder.decode(value, { stream: true })
    }
    const totalMs = performance.now() - startedAt
    const frames = text.split('event: probe').length - 1
    const firstMs = firstChunkAt ?? totalMs
    const buffered = frames > 1 && totalMs - firstMs < 80
    return probeResult(
      'sse.stream',
      frames >= 3 && !buffered ? 'pass' : 'fail',
      `帧数=${frames}，首帧=${Math.round(firstMs)}ms，总耗时=${Math.round(totalMs)}ms${buffered ? '（疑似整段缓冲）' : ''}`,
    )
  } catch (error) {
    return probeResult(
      'sse.stream',
      'fail',
      `读取失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
