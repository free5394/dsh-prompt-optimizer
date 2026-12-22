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

import type { AssertionResult } from './ui-probe-assert.ts'

/**
 * 只声明判定真正读的字段：探针多写的诊断字段（`sectionHtml`、`logs`）留给人工看，
 * 不进类型——类型里挂着却永不读，就是「采集了不判定」的温床。
 */
export interface ConfigEvidence {
  detailVisible?: number
  configSection?: number
  sectionText?: string
  configFieldCount?: number
  configFieldLabels?: string[]
  modelFieldCount?: number
  streamFieldCount?: number
  toggleFieldCount?: number
  templateTag?: string | null
  templateOptions?: string[]
  templateGroups?: (string | null)[]
  rangeCount?: number
  numberInputCount?: number
  numberFields?: { key: string; present: boolean; type?: string | null }[]
  degradeSection?: number
  degradeTag?: string | null
  degradeText?: string
  invalidMessage?: string[]
  minAcceptedMessage?: string[]
  minAcceptedValue?: string
  savedMessage?: string[]
  maxInputAfterSave?: string
  configCard?: number
  configFieldHeights?: number[]
  /** 各设置字段的几何（left / width）：单列时逐项相等，两列时不等。 */
  configFieldRects?: { readonly left: number; readonly width: number }[]
  configControlStyle?: {
    borderTopWidth?: string
    declaredBorder?: string
    borderRadius?: string
  } | null
  configFocusRing?: { width?: string; style?: string } | null
}

/** 数字字段的键，与卡片与设置页共用同一份草稿键名（§11）。 */
const NUMBER_FIELD_KEYS = ['maxInputChars'] as const

/** 默认模板下拉的两个分组，顺序与卡片下拉一致（06-ui §11）。 */
const TEMPLATE_GROUPS = ['用户提示词', '系统提示词'] as const

/** 设置页应渲染的 3 个字段标签（06-ui §11，countdownSeconds、指定模型与流式输出已移除）。 */
const CONFIG_FIELD_LABELS = ['默认模板', '用户模板目录', '输入上限'] as const

/** 已移除的倒计时字段标签，不得再出现在设置页（issue #94）。 */
const REMOVED_COUNTDOWN_LABEL = '倒计时秒数'

/** 已移除的指定模型字段标签，不得再出现在设置页。 */
const REMOVED_MODEL_LABEL = '指定模型'

/** 已移除的流式输出字段标签，不得再出现在设置页。 */
const REMOVED_STREAM_LABEL = '流式输出'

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

/** 设置页控件统一高度（px，§11 / DESIGN.md：34px 控件、36px 保存按钮）。 */
const CONTROL_HEIGHT = '34px'

/** 控件描边与圆角的期望（§11：0.5px border-l4、radius 12）。 */
const CONTROL_BORDER_WIDTH = '0.5px'
/** 计算值在 Chromium 里把 0.5px 发丝描边报成 1px；计算值命中这两者时，以样式表声明值为准。 */
const CRISP_BORDER_COMPUTED = ['0.5px', '1px']
const CONTROL_RADIUS = '12px'

/** 焦点环宽度下限（px）：2px 业务色环，offset 2px。 */
const FOCUS_RING_MIN_WIDTH = 2

/** 字符串形式的像素值转数字，取不到时返回 0。 */
function px(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? '')
  return Number.isFinite(parsed) ? parsed : 0
}

/** 判定一次 `ui-config-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateConfigEvidence(evidence: ConfigEvidence): AssertionResult {
  const failures: string[] = []
  const expectZero = (count: number | undefined, name: string, detail: string): void => {
    if (count !== 0) {
      failures.push(`${name}：期望 0 个${detail}，实际 ${String(count ?? '未记录')}`)
    }
  }

  if (evidence.detailVisible !== 1) {
    failures.push(
      `插件详情页没有打开：期望 1 个 [data-plugin-detail]，实际 ${String(evidence.detailVisible ?? '未记录')}`,
    )
  }
  if (evidence.configSection !== 1) {
    failures.push(
      `配置区没有渲染：期望 1 个 [data-plugin-config]，实际 ${String(evidence.configSection ?? '未记录')}`,
    )
  }
  const sectionText = evidence.sectionText ?? ''
  const missingLabels = CONFIG_FIELD_LABELS.filter((label) => !sectionText.includes(label))
  if (missingLabels.length > 0) {
    failures.push(`设置页缺少字段标签：${missingLabels.join('、')}（§11 三项配置）`)
  }
  const fieldLabels = evidence.configFieldLabels ?? []
  if (
    fieldLabels.length !== CONFIG_FIELD_LABELS.length ||
    CONFIG_FIELD_LABELS.some((label, index) => fieldLabels[index] !== label)
  ) {
    failures.push(
      `设置页配置字段顺序不对：期望依次为 ${CONFIG_FIELD_LABELS.join('、')}，` +
        `实际 ${fieldLabels.join('、') || '未记录'}（§11 三项配置）`,
    )
  }
  if (evidence.configFieldCount !== CONFIG_FIELD_LABELS.length) {
    failures.push(
      `设置页配置字段数不对：期望 ${CONFIG_FIELD_LABELS.length} 个 .dsh-po-config__field，` +
        `实际 ${String(evidence.configFieldCount ?? '未记录')}（§11 三项配置）`,
    )
  }
  expectZero(
    evidence.modelFieldCount,
    `设置页仍残留已移除的「${REMOVED_MODEL_LABEL}」控件`,
    ' #dsh-po-config-modelOverride',
  )
  if (sectionText.includes(REMOVED_MODEL_LABEL)) {
    failures.push(`设置页仍残留已移除的「${REMOVED_MODEL_LABEL}」文案（FR-24 移除指定模型）`)
  }
  expectZero(
    evidence.streamFieldCount,
    `设置页仍残留已移除的「${REMOVED_STREAM_LABEL}」控件`,
    ' #dsh-po-config-stream',
  )
  expectZero(evidence.toggleFieldCount, '设置页仍残留开关形态字段（复选框）', '')
  if (sectionText.includes(REMOVED_STREAM_LABEL)) {
    failures.push(`设置页仍残留已移除的「${REMOVED_STREAM_LABEL}」文案（FR-24 移除流式输出）`)
  }
  if (sectionText.includes(REMOVED_COUNTDOWN_LABEL)) {
    failures.push(`设置页仍残留已移除的「${REMOVED_COUNTDOWN_LABEL}」字段（#94 移除倒计时）`)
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

  // 设置卡：单列排布、控件 34px 高、0.5px 边框、12px 圆角、焦点环 2px 业务色（§11 / DESIGN.md）。
  if (evidence.configCard !== 1) {
    failures.push(
      `设置页应有一个设置卡容器：期望 1 个 [data-dsh-po-config-card]，实际 ${String(
        evidence.configCard ?? '未记录',
      )}`,
    )
  }
  const fieldRects = evidence.configFieldRects ?? []
  const [firstRect] = fieldRects
  const singleColumn =
    firstRect !== undefined &&
    fieldRects.every((rect) => rect.left === firstRect.left && rect.width === firstRect.width)
  if (!singleColumn) {
    const seen = fieldRects.map((rect) => `left=${rect.left}, width=${rect.width}`).join('；')
    failures.push(`设置页应为单列排布：各字段 left/width 应一致，实际 ${seen || '未记录'}`)
  }
  const heights = evidence.configFieldHeights ?? []
  if (heights.length === 0 || heights.some((height) => height !== px(CONTROL_HEIGHT))) {
    failures.push(`设置页控件高度应为 ${CONTROL_HEIGHT}：实际 ${heights.join('、') || '未记录'}`)
  }
  const controlStyle = evidence.configControlStyle
  const computedBorder = controlStyle?.borderTopWidth ?? ''
  const borderOk =
    computedBorder === CONTROL_BORDER_WIDTH ||
    (CRISP_BORDER_COMPUTED.includes(computedBorder) &&
      controlStyle?.declaredBorder === CONTROL_BORDER_WIDTH)
  if (!borderOk) {
    const detail =
      computedBorder === ''
        ? '未记录'
        : `${computedBorder}（声明值 ${controlStyle?.declaredBorder || '未记录'}）`
    failures.push(`设置页控件边框应为 ${CONTROL_BORDER_WIDTH}：实际 ${detail}`)
  }
  if (controlStyle?.borderRadius !== CONTROL_RADIUS) {
    failures.push(
      `设置页控件圆角应为 ${CONTROL_RADIUS}：实际 ${String(
        controlStyle?.borderRadius ?? '未记录',
      )}`,
    )
  }
  const focus = evidence.configFocusRing
  if (px(focus?.width) < FOCUS_RING_MIN_WIDTH || focus?.style !== 'solid') {
    failures.push(
      `设置页焦点环应为 ≥${FOCUS_RING_MIN_WIDTH}px 实线：实际 ${String(
        focus?.width ?? '未记录',
      )} ${String(focus?.style ?? '未记录')}`,
    )
  }

  return { ok: failures.length === 0, failures }
}
