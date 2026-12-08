/**
 * `scripts/ui-optimize-probe.mjs` 写出的 evidence.json 的判定口径。
 *
 * 探针只负责「记录真实宿主里看到了什么」，判定放在这里：它决定 `verify:ui` 是否
 * 以非零退出，从而让「界面行为没被验证」变成可见失败，而不是一份躺在 `.scratch/`
 * 里的 JSON。纯函数、无 IO，便于逐条单测。
 *
 * 判定项来自 `docs/spec/06-ui.md` §4/§5/§7：COUNTDOWN 只给「停止」、DONE 才在结果
 * 右下角出现「复制」「替换」「继续优化」、空草稿不打开卡片只弹 toast。
 */

export interface ProbeResponse {
  url: string
  status: number
}

export interface OptimizeEvidence {
  countdownVisible?: boolean
  startVisibleInCountdown?: boolean
  doneText?: string
  actions?: string[]
  clipboardMatchesResult?: boolean
  composerMatchesResult?: boolean
  cardAfterClose?: number
  cardAfterAbort?: number
  emptyCardCount?: number
  emptyToastText?: string
  responses?: ProbeResponse[]
}

export interface AssertionResult {
  ok: boolean
  failures: string[]
}

/** DONE 结果右下角的三个动作（06-ui.md §4 DONE 行）。 */
const RESULT_ACTIONS = ['复制', '替换', '继续优化'] as const

/** 空草稿提示语（06-ui.md §4 的 EMPTY 说明）。 */
const EMPTY_TOAST = '请在输入内容之后重试'

/** 判定一次 `ui-optimize-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateOptimizeEvidence(evidence: OptimizeEvidence): AssertionResult {
  const failures: string[] = []

  if (evidence.countdownVisible !== true) {
    failures.push('首次打开没有倒计时：COUNTDOWN 应出现「即将开始优化…」')
  }
  if (evidence.startVisibleInCountdown === true) {
    failures.push('倒计时里出现「开始优化」：COUNTDOWN 应只有「停止」')
  }
  if (typeof evidence.doneText !== 'string' || evidence.doneText.trim().length === 0) {
    failures.push('DONE 结果为空：结果区没有可读文本（textarea 需按 value 读取）')
  }
  const actions = evidence.actions ?? []
  const missing = RESULT_ACTIONS.filter((one) => !actions.includes(one))
  if (missing.length > 0) {
    failures.push(`DONE 结果动作行缺少 ${missing.join('、')}：实际 ${actions.join('、') || '空'}`)
  }
  if (evidence.clipboardMatchesResult !== true) {
    failures.push('复制内容与结果不一致：剪贴板未拿到当前版本全文')
  }
  if (evidence.composerMatchesResult !== true) {
    failures.push('替换写回内容与结果不一致：输入框未整段写回当前版本')
  }
  if (evidence.cardAfterClose !== 0) {
    failures.push(`关闭后卡片仍在：期望 0 个，实际 ${String(evidence.cardAfterClose)}`)
  }
  if (evidence.cardAfterAbort !== 0) {
    failures.push(`中止后卡片仍在：期望 0 个，实际 ${String(evidence.cardAfterAbort)}`)
  }
  if (evidence.emptyCardCount !== 0) {
    failures.push(`空草稿仍打开卡片：期望 0 个，实际 ${String(evidence.emptyCardCount)}`)
  }
  if (!(evidence.emptyToastText ?? '').includes(EMPTY_TOAST)) {
    failures.push(`空草稿没有弹「${EMPTY_TOAST}」：实际 ${evidence.emptyToastText ?? '空'}`)
  }
  const optimize = evidence.responses?.filter((item) => item.url.includes('/optimize')) ?? []
  if (!optimize.some((item) => item.status === 200)) {
    failures.push('未观察到 optimize 请求的 200 响应')
  }

  return { ok: failures.length === 0, failures }
}
