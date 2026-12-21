/**
 * `scripts/ui-config-probe.mjs` 写出的 config-evidence.json 的判定口径。
 *
 * 探针只负责「记录真实宿主设置页里看到了什么」，判定放在这里：它决定 `verify:ui`
 * 是否以非零退出。为什么需要这一层——`ui-config-probe` 早就存在、`CONTRIBUTING.md`
 * 也写了它的用法，但脚本末尾只 `writeFile`，全脚本没有一条断言；设置页控件形态
 * （`06-ui.md` §11：默认模板是下拉、数字字段是数字输入框（含上下步进））改回文本框
 * 时 `verify:full` 与 `verify:ui` 都全绿。证据躺在 `.scratch/` 里，没人读就等于没验。
 *
 * 判定项来自 `docs/spec/06-ui.md` §11：控件形态、分组与顺序、越界拒绝、保存回写。
 * 纯函数、无 IO，便于逐条单测。
 */

import { readFileSync } from 'node:fs'

import type { AssertionResult } from './ui-probe-assert.ts'

/** 中文词典：设置页字段标签从这里反查，避免文案改了断言还硬编码旧标签。 */
const ZH_DICT = JSON.parse(
  readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'),
) as Record<string, string>

/**
 * 只声明判定真正读的字段：类型里挂着却永不读，就是「采集了不判定」的温床。
 *
 * `sectionHtml` 与 `logs` 都进类型并被判定：前者认宿主崩溃占位，后者认页面级
 * 未捕获异常（2026-12-21 设置页整块崩溃时，唯一的信号就在 `logs` 里，
 * 当时判据一个都没读它）。
 */
export interface ConfigEvidence {
  detailVisible?: number
  configSection?: number
  /** 配置区 `innerHTML` 前 1500 字：用来认宿主的 `data-slot-error` 崩溃占位。 */
  sectionHtml?: string
  /** 浏览器控制台与页面异常；`pageerror:` 前缀是未捕获异常，必须为 0。 */
  logs?: string[]
  sectionText?: string
  templateTag?: string | null
  templateOptions?: string[]
  templateGroups?: (string | null)[]
  rangeCount?: number
  numberInputCount?: number
  numberFields?: { key: string; present: boolean; type?: string | null }[]
  degradeSection?: number
  degradeTag?: string | null
  degradeText?: string
  invalidModelMessage?: string[]
  invalidMessage?: string[]
  minAcceptedMessage?: string[]
  minAcceptedValue?: string
  savedMessage?: string[]
  maxInputAfterSave?: string
  modelTag?: string | null
  modelOptions?: string[]
  modelGroups?: (string | null)[]
  modelValueInitial?: string | null
  effortTag?: string | null
  effortDisabledInitial?: boolean
  effortAfterModel?: boolean
  modelEffortStates?: ModelEffortState[]
  savedModelValue?: string | null
  savedEffortValue?: string | null
  degradeModelTag?: string | null
  degradeEffortTag?: string | null
  /** 保存模型与等级后驱动入口按钮捕获到的真实宿主 `/optimize` 请求体（AC-M3）。 */
  optimizeRequestBody?: OptimizeRequestEvidence | null
  /** 模型清单挂起（加载中）时配置区的匹配数量（06-ui §11「两个下拉禁用」）。 */
  loadingSection?: number
  loadingModelTag?: string | null
  loadingEffortTag?: string | null
  loadingModelDisabled?: boolean | null
  loadingEffortDisabled?: boolean | null
  loadingModelOptions?: string[]
  /** 切回「跟随主会话默认」保存后的回写值（AC-M4）。 */
  restoredModelValue?: string | null
  restoredEffortValue?: string | null
  /** 恢复默认后再次驱动入口按钮捕获到的 `/optimize` 请求体（AC-M4）。 */
  restoredOptimizeRequestBody?: OptimizeRequestEvidence | null
}

/** 真实宿主 `/optimize` 请求体里本任务关心的字段。 */
export interface OptimizeRequestEvidence {
  readonly prompt?: string
  readonly mode?: string
  readonly templateId?: string
  readonly reasoningEffort?: string
  readonly sessionModel?: {
    readonly provider?: string
    readonly model?: string
    readonly reasoningEffort?: string
  }
}

/** 逐个具体模型切过去后记录到的等级下拉状态。 */
export interface ModelEffortState {
  readonly model?: string
  readonly disabled?: boolean
  readonly efforts?: string[]
}

/** 数字字段的键，与卡片与设置页共用同一份草稿键名（§11）。 */
const NUMBER_FIELD_KEYS = ['maxInputChars'] as const

/** 默认模板下拉的两个分组，顺序与卡片下拉一致（06-ui §11）。 */
const TEMPLATE_GROUPS = ['用户提示词', '系统提示词'] as const

/**
 * 设置页应渲染的 6 个字段标签（06-ui §11）：从 `locale/zh.json` 的 `config.field.*`
 * 反查，词典键序即字段顺序；改文案不必再同步断言里的硬编码。
 */
const CONFIG_FIELD_LABELS = Object.entries(ZH_DICT)
  .filter(([key]) => key.startsWith('config.field.'))
  .map(([, value]) => value)

/** 已移除的倒计时字段标签，不得再出现在设置页（issue #94）。 */
const REMOVED_COUNTDOWN_LABEL = '倒计时秒数'

/** 本期不进下拉的模板前缀：迭代模板只在「继续优化」界面出现（06-ui §14）。 */
const EXCLUDED_PREFIX = 'iterate'

/** 越界保存后应出现的提示语片段（06-ui §11 校验口径）。 */
const RANGE_MESSAGE = '1000–200000'

/** 保存成功文案。 */
const SAVED_TEXT = '已保存'

/** 探针回写后重新读到的输入上限值。 */
const SAVED_MAX_INPUT = '30000'

/** 保存合法最小值后输入框应回显的值（§11 范围 1000–200000）。 */
const MIN_ACCEPTED_VALUE = '1000'

/**
 * 降级文本输入时字段说明里必须出现的字样（§11「降级状态在字段说明里可见」）。
 *
 * 两个键 `config.templateLoading` / `config.templateUnavailable` 都以「模板清单」开头，
 * 这里只认这个公共片段，改文案不至于把合法降级判红。
 */
const FALLBACK_HINT = '模板清单'

/** 模型清单降级时字段说明里必须出现的字样（`config.modelUnavailable`）。 */
const MODEL_FALLBACK_HINT = '模型清单'

/**
 * 宿主把崩溃的槽位替换成占位节点时打的标记（`dsh-client-ui-renderer`
 * 的 `data-slot-error={slotKey}`）；配置区里出现它，说明整个设置页槽位
 * 在渲染期抛错，后面每条字段判据都只会复述同一个后果。
 */
const SLOT_ERROR_ATTR = 'data-slot-error'

/**
 * `scripts/browser.mjs` 记页面级未捕获异常时加的前缀（`page.on('pageerror')`）。
 *
 * 与控制台的 `error:` 分开认：控制台里的 `error: Failed to load resource:
 * net::ERR_FAILED` 是探针主动 `route.abort()` 拦掉模型清单造成的，属预期
 * 噪声；`pageerror:` 才是「渲染期抛错」这一类的现场。
 */
const PAGE_ERROR_PREFIX = 'pageerror:'

/**
 * 认出「设置页槽位整块崩了」，命中时返回那一条失败原因。
 *
 * 三个现场信号任一成立即判定崩溃：配置区里出现宿主的 `data-slot-error`
 * 占位、配置区文本为空、或 `innerText` 采集本身抛错（`innerText failed:`）。
 */
function crashMarker(evidence: ConfigEvidence): string | undefined {
  const html = evidence.sectionHtml ?? ''
  const text = evidence.sectionText ?? ''
  const crashed =
    html.includes(SLOT_ERROR_ATTR) || text === '' || text.startsWith('innerText failed:')
  if (!crashed) return undefined
  const detail = html.includes(SLOT_ERROR_ATTR)
    ? `占位节点 ${SLOT_ERROR_ATTR}`
    : '配置区没有可读内容'
  return (
    `设置页槽位崩溃：配置区只剩 ${detail}` +
    '（宿主渲染期异常会让整个 plugins.bundle.config 被替换成占位节点；' +
    '根因看 logs 里的 pageerror，别按缺字段方向排查）'
  )
}

/** 判定一次 `ui-config-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateConfigEvidence(evidence: ConfigEvidence): AssertionResult {
  const failures: string[] = []

  if (evidence.detailVisible !== 1) {
    failures.push(
      `插件详情页没有打开：期望 1 个 [data-plugin-detail]，实际 ${String(evidence.detailVisible ?? '未记录')}`,
    )
  }

  // 槽位崩溃是唯一的根因，字段级判据在它面前只会重复同一条后果（2026-12-21
  // 实测：崩溃时 20 条失败全都指向「字段标签缺失」，没有一条说得出槽位崩了）。
  // 所以先认占位节点，命中就只报这一条，让读的人直接去看 `logs` 里的异常。
  const slotError = crashMarker(evidence)
  if (slotError !== undefined) {
    failures.push(slotError)
    return { ok: false, failures }
  }

  if (evidence.configSection !== 1) {
    failures.push(
      `配置区没有渲染：期望 1 个 [data-plugin-config]，实际 ${String(evidence.configSection ?? '未记录')}`,
    )
  }
  const sectionText = evidence.sectionText ?? ''
  const missingLabels = CONFIG_FIELD_LABELS.filter((label) => !sectionText.includes(label))
  if (missingLabels.length > 0) {
    failures.push(`设置页缺少字段标签：${missingLabels.join('、')}（§11 配置项）`)
  }
  if (sectionText.includes(REMOVED_COUNTDOWN_LABEL)) {
    failures.push(`设置页仍残留已移除的「${REMOVED_COUNTDOWN_LABEL}」字段（#94 移除倒计时）`)
  }
  const pageError = evidence.logs?.find((line) => line.startsWith(PAGE_ERROR_PREFIX))
  if (pageError !== undefined) {
    failures.push(
      `设置页出现未捕获异常：${pageError.slice(PAGE_ERROR_PREFIX.length)}` +
        '（渲染期抛错会让槽位整块消失，先修这个再谈字段）',
    )
  }

  // §11 允许两条路径：清单可用时是原生下拉，取不到清单时降级文本输入。
  // 判死其中任一条都会把规格内的合法分支当成回归，所以只要求「二者之一」，
  // 但降级必须留下可见的降级说明——静默降级才是真的改坏了。
  const tag = evidence.templateTag
  if (tag === 'INPUT') {
    if (!(evidence.sectionText ?? '').includes(FALLBACK_HINT)) {
      failures.push(
        `默认模板降级为文本输入时，字段说明里没有「${FALLBACK_HINT}」提示（§11 要求降级可见）`,
      )
    }
  } else if (tag !== 'SELECT') {
    failures.push(
      `默认模板应是原生下拉（SELECT）或降级文本输入（INPUT）：实际 ${String(tag ?? '未记录')}` +
        '（§11 控件形态）',
    )
  }

  if (tag === 'SELECT') {
    const groups = evidence.templateGroups ?? []
    if (groups.length !== TEMPLATE_GROUPS.length) {
      failures.push(
        `默认模板下拉应有 ${String(TEMPLATE_GROUPS.length)} 个分组（${TEMPLATE_GROUPS.join('、')}）：` +
          `实际 ${String(groups.length)} 个（${groups.join('、') || '空'}）`,
      )
    } else {
      const mismatch = TEMPLATE_GROUPS.filter((one, index) => groups[index] !== one)
      if (mismatch.length > 0) {
        failures.push(
          `默认模板分组应为 ${TEMPLATE_GROUPS.join('、')}（顺序同卡片下拉）：实际 ${groups.join('、')}`,
        )
      }
    }

    const options = evidence.templateOptions ?? []
    if (options.length === 0) {
      failures.push('默认模板下拉没有任何选项：模板清单没进设置页')
    }
    const leaked = options.filter((one) => one.startsWith(EXCLUDED_PREFIX))
    if (leaked.length > 0) {
      failures.push(`默认模板下拉混入迭代模板：${leaked.join('、')}（§14 只在继续优化界面出现）`)
    }
  }

  if (evidence.rangeCount !== 0) {
    failures.push(
      `数字字段不应再有滑块：期望 0 个 input[type=range]，` +
        `实际 ${String(evidence.rangeCount ?? '未记录')}（§11 控件形态：仅数字输入）`,
    )
  }
  if (evidence.numberInputCount !== 1) {
    failures.push(
      `数字字段应是数字输入框：期望 1 个 input[type=number]，` +
        `实际 ${String(evidence.numberInputCount ?? '未记录')}（§11 控件形态：数字输入含上下步进）`,
    )
  }

  // 去滑块后每个数字字段只剩一个数字输入框：必须逐个确认存在且 type=number。
  const numberFields = evidence.numberFields ?? []
  const missingFields = NUMBER_FIELD_KEYS.filter(
    (key) => !numberFields.some((one) => one.key === key),
  )
  if (missingFields.length > 0) {
    failures.push(`没有记录 ${missingFields.join('、')} 的数字输入框形态（§11 控件形态）`)
  }
  for (const key of NUMBER_FIELD_KEYS) {
    const one = numberFields.find((item) => item.key === key)
    if (one === undefined) continue
    if (!one.present) {
      failures.push(`${key} 找不到数字输入框（§11 控件形态）`)
      continue
    }
    if (one.type !== 'number') {
      failures.push(
        `${key} 应是数字输入框（input[type=number]）：实际 ${String(one.type ?? '未记录')}`,
      )
    }
  }

  // 降级路径也要被真实走一遍：清单为空时下拉退回文本输入，且降级说明可见。
  if (evidence.degradeSection !== 1) {
    failures.push(
      `模板清单为空时配置区应仍渲染：期望 1 个 [data-plugin-config]，实际 ${String(
        evidence.degradeSection ?? '未记录',
      )}`,
    )
  }
  if (evidence.degradeTag !== 'INPUT') {
    failures.push(
      `模板清单为空时默认模板应降级为文本输入（INPUT）：实际 ${String(
        evidence.degradeTag ?? '未记录',
      )}（§11 降级）`,
    )
  }
  if (!(evidence.degradeText ?? '').includes(FALLBACK_HINT)) {
    failures.push(`模板清单为空时降级说明里没有「${FALLBACK_HINT}」提示（§11 降级可见）`)
  }

  // 模型与推理等级控件（06-ui §11 / AC-M1、AC-M2）。
  const modelTag = evidence.modelTag
  if (modelTag !== 'SELECT') {
    failures.push(
      `模型字段应是原生下拉（SELECT）：实际 ${String(modelTag ?? '未记录')}（§11 模型控件）`,
    )
  } else {
    const modelOptions = evidence.modelOptions ?? []
    if (!modelOptions.includes('')) {
      failures.push('模型下拉缺少「跟随主会话默认」首项（value=""）')
    }
    if (modelOptions.every((one) => one === '')) {
      failures.push('模型下拉没有任何已配置模型选项：模型清单没进设置页')
    }
    const modelGroups = evidence.modelGroups ?? []
    if (modelGroups.length === 0) {
      failures.push('模型下拉没有任何 provider 分组（§11 模型控件）')
    }
  }
  if (evidence.modelValueInitial !== '') {
    failures.push(
      `首次打开时模型下拉应选中「跟随主会话默认」（value=""）：实际 ${String(
        evidence.modelValueInitial ?? '未记录',
      )}（AC-M2）`,
    )
  }
  if (evidence.effortTag !== 'SELECT') {
    failures.push(
      `推理等级应是原生下拉（SELECT）：实际 ${String(evidence.effortTag ?? '未记录')}（§11 模型控件）`,
    )
  }
  if (evidence.effortAfterModel !== true) {
    failures.push('推理等级下拉应紧随模型下拉之后且与它同排（AC-M1）')
  }
  if (evidence.effortDisabledInitial !== true) {
    failures.push('首次打开（跟随主会话默认）时推理等级下拉应置灰（AC-M2）')
  }
  const effortStates = evidence.modelEffortStates ?? []
  if (effortStates.length === 0) {
    failures.push('没有记录各模型下的推理等级状态（§11 模型控件）')
  }
  for (const state of effortStates) {
    const label = String(state.model ?? '未记录')
    // 等级下拉永远有首项「模型默认」（value=""），判断有无等级要看非空选项。
    const levels = (state.efforts ?? []).filter((one) => one !== '')
    if (levels.length === 0 && state.disabled !== true) {
      failures.push(`模型 ${label} 没有可选等级时推理等级下拉应置灰`)
    }
    if (levels.length > 0 && state.disabled === true) {
      failures.push(`模型 ${label} 有可选等级时推理等级下拉不应置灰`)
    }
  }
  // 模型清单加载中：模型与等级两个下拉都应存在并禁用（06-ui §11）。
  if ((evidence.loadingSection ?? 0) === 0) {
    failures.push('模型清单加载中没有打开设置页配置区：取不到任何加载态证据（§11 加载态）')
  }
  if (evidence.loadingModelTag !== 'SELECT' || evidence.loadingEffortTag !== 'SELECT') {
    failures.push(
      `模型清单加载中应同时渲染模型与等级两个下拉：实际 模型=${String(
        evidence.loadingModelTag ?? '未记录',
      )} 等级=${String(evidence.loadingEffortTag ?? '未记录')}（§11 加载态）`,
    )
  }
  if (evidence.loadingModelDisabled !== true || evidence.loadingEffortDisabled !== true) {
    failures.push(
      `模型清单加载中两个下拉都应禁用：实际 模型=${String(
        evidence.loadingModelDisabled,
      )} 等级=${String(evidence.loadingEffortDisabled)}（§11 加载态）`,
    )
  }
  const loadingOptions = evidence.loadingModelOptions ?? []
  if (!loadingOptions.some((one) => one.includes('正在加载模型清单'))) {
    failures.push(
      `模型清单加载中下拉应显示「正在加载模型清单…」：实际 ${loadingOptions.join('、') || '空'}`,
    )
  }
  if (typeof evidence.savedModelValue !== 'string' || evidence.savedModelValue === '') {
    failures.push(
      `选择具体模型与等级保存后没有回写模型值：实际 ${String(evidence.savedModelValue ?? '未记录')}（AC-M3）`,
    )
  }
  if (typeof evidence.savedEffortValue !== 'string' || evidence.savedEffortValue === '') {
    failures.push(
      `选择具体模型与等级保存后没有回写推理等级：实际 ${String(
        evidence.savedEffortValue ?? '未记录',
      )}（AC-M3）`,
    )
  }

  // AC-M3：保存模型与等级后打开卡片，真实宿主请求体必须带上该等级并透传主会话选择。
  if (typeof evidence.savedEffortValue === 'string' && evidence.savedEffortValue !== '') {
    const request = evidence.optimizeRequestBody
    if (request === undefined || request === null) {
      failures.push('保存模型与推理等级后没有捕获到 /optimize 请求体（AC-M3）')
    } else {
      if (typeof request.prompt !== 'string' || request.prompt.trim() === '') {
        failures.push('/optimize 请求体缺少 prompt（AC-M3）')
      }
      if (request.reasoningEffort !== evidence.savedEffortValue) {
        failures.push(
          `/optimize 请求体的 reasoningEffort 应等于配置保存的等级 ${evidence.savedEffortValue}：实际 ${String(
            request.reasoningEffort ?? '未携带',
          )}（AC-M3）`,
        )
      }
      // 新会话还没有模型选择时投影为 null，请求体合法地不带 sessionModel；
      // 带了就必须是合法的 provider/model（AC-M3）。
      const sessionModel = request.sessionModel
      if (
        sessionModel !== undefined &&
        sessionModel !== null &&
        (typeof sessionModel.provider !== 'string' ||
          sessionModel.provider === '' ||
          typeof sessionModel.model !== 'string' ||
          sessionModel.model === '')
      ) {
        failures.push(
          `/optimize 请求体的 sessionModel 缺少 provider/model：${JSON.stringify(
            sessionModel,
          )}（AC-M3）`,
        )
      }
    }
  }

  // AC-M4：切回「跟随主会话默认」保存后，模型与等级应回写为空。
  if (evidence.restoredModelValue !== '' || evidence.restoredEffortValue !== '') {
    failures.push(
      `切回「跟随主会话默认」保存后模型与等级应回写为空：实际 模型=${String(
        evidence.restoredModelValue ?? '未记录',
      )} 等级=${String(evidence.restoredEffortValue ?? '未记录')}（AC-M4）`,
    )
  }
  // AC-M4 的语义要求：光回写空值不证明请求真的回到「跟随主会话」——再采一次
  // 请求体，确认配置的等级没有继续下发（总审核报告 M-5 / P-9）。
  if (evidence.restoredModelValue === '' && evidence.restoredEffortValue === '') {
    const restored = evidence.restoredOptimizeRequestBody
    if (restored === undefined || restored === null) {
      failures.push('恢复「跟随主会话默认」后没有捕获到 /optimize 请求体（AC-M4）')
    } else {
      if (typeof restored.prompt !== 'string' || restored.prompt.trim() === '') {
        failures.push('/optimize 请求体缺少 prompt（AC-M4）')
      }
      if (restored.reasoningEffort !== undefined && restored.reasoningEffort !== null) {
        failures.push(
          `恢复默认后 /optimize 请求体不应再带配置的推理等级：实际 ${String(
            restored.reasoningEffort,
          )}（AC-M4）`,
        )
      }
    }
  }

  // 模型清单为空/失败时：模型字段退回文本输入，等级下拉隐藏，且降级提示可见。
  if (evidence.degradeModelTag !== 'INPUT') {
    failures.push(
      `模型清单为空时模型字段应降级为文本输入（INPUT）：实际 ${String(
        evidence.degradeModelTag ?? '未记录',
      )}（§11 降级）`,
    )
  }
  if (evidence.degradeEffortTag !== null && evidence.degradeEffortTag !== undefined) {
    failures.push(
      `模型清单降级为文本输入时不应渲染推理等级下拉：实际 ${String(evidence.degradeEffortTag)}`,
    )
  }
  if (!(evidence.degradeText ?? '').includes(MODEL_FALLBACK_HINT)) {
    failures.push(`模型清单降级时字段说明里没有「${MODEL_FALLBACK_HINT}」提示（§11 降级可见）`)
  }

  const invalidModel = evidence.invalidModelMessage ?? []
  if (!invalidModel.some((one) => one.includes('provider/model'))) {
    failures.push(
      `指定模型格式非法时没有拒绝保存：期望提示含 provider/model，实际 ${invalidModel.join('、') || '空'}`,
    )
  }

  const invalid = evidence.invalidMessage ?? []
  if (!invalid.some((one) => one.includes(RANGE_MESSAGE))) {
    failures.push(
      `输入上限越界时没有拒绝保存：期望提示含 ${RANGE_MESSAGE}，实际 ${invalid.join('、') || '空'}`,
    )
  }

  // 边界值必须被接受：只判「越界被拒」会放过「下限也一起拒了」。
  if (evidence.minAcceptedValue !== MIN_ACCEPTED_VALUE) {
    failures.push(
      `下限 ${MIN_ACCEPTED_VALUE} 应被接受并回写：实际 ${String(evidence.minAcceptedValue ?? '未记录')}`,
    )
  }
  const minMessage = evidence.minAcceptedMessage ?? []
  if (minMessage.some((one) => one.includes(RANGE_MESSAGE))) {
    failures.push(
      `下限 ${MIN_ACCEPTED_VALUE} 被误判为越界：${minMessage.join('、')}（§11 范围含端点）`,
    )
  }

  const saved = evidence.savedMessage ?? []
  if (!saved.some((one) => one.includes(SAVED_TEXT))) {
    failures.push(`合法值保存后没有回显「${SAVED_TEXT}」：实际 ${saved.join('、') || '空'}`)
  }
  if (evidence.maxInputAfterSave !== SAVED_MAX_INPUT) {
    failures.push(
      `保存后输入上限未回写：期望 ${SAVED_MAX_INPUT}，实际 ${String(evidence.maxInputAfterSave ?? '未记录')}`,
    )
  }

  return { ok: failures.length === 0, failures }
}
