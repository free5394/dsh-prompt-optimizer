/**
 * `scripts/ui-config-probe.mjs` 写出的 config-evidence.json 的判定口径。
 *
 * 探针只负责「记录真实宿主设置页里看到了什么」，判定放在这里：它决定 `verify:ui`
 * 是否以非零退出。为什么需要这一层——`ui-config-probe` 早就存在、`CONTRIBUTING.md`
 * 也写了它的用法，但脚本末尾只 `writeFile`，全脚本没有一条断言；设置页控件形态
 * （`06-ui.md` §11：默认模板是下拉、两个数字字段是「滑块 + 数字输入」）改回文本框
 * 时 `verify:full` 与 `verify:ui` 都全绿。证据躺在 `.scratch/` 里，没人读就等于没验。
 *
 * 判定项来自 `docs/spec/06-ui.md` §11：控件形态、分组与顺序、越界拒绝、保存回写。
 * 纯函数、无 IO，便于逐条单测。
 */

import type { AssertionResult } from './ui-probe-assert.ts'

export interface ConfigEvidence {
  detailVisible?: number
  configSection?: number
  fieldCount?: number
  templateTag?: string | null
  templateOptions?: string[]
  templateGroups?: (string | null)[]
  rangeCount?: number
  labels?: string[]
  values?: string[]
  title?: string | null
  invalidModelMessage?: string[]
  invalidMessage?: string[]
  minAcceptedMessage?: string[]
  minAcceptedValue?: string
  savedMessage?: string[]
  maxInputAfterSave?: string
  logs?: string[]
}

/** 默认模板下拉的两个分组，顺序与卡片下拉一致（06-ui §11）。 */
const TEMPLATE_GROUPS = ['用户提示词', '系统提示词'] as const

/** 本期不进下拉的模板前缀：迭代模板只在「继续优化」界面出现（06-ui §14）。 */
const EXCLUDED_PREFIX = 'iterate'

/** 越界保存后应出现的提示语片段（06-ui §11 校验口径）。 */
const RANGE_MESSAGE = '1000–200000'

/** 保存成功文案。 */
const SAVED_TEXT = '已保存'

/** 探针回写后重新读到的输入上限值。 */
const SAVED_MAX_INPUT = '30000'

/** 判定一次 `ui-config-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateConfigEvidence(evidence: ConfigEvidence): AssertionResult {
  const failures: string[] = []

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

  if (evidence.templateTag !== 'SELECT') {
    failures.push(
      `默认模板应是原生下拉（SELECT）：实际 ${String(evidence.templateTag ?? '未记录')}` +
        '（§11 控件形态，降级为文本输入只在取不到清单时成立）',
    )
  }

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

  if (evidence.rangeCount !== 2) {
    failures.push(
      `两个数字字段都应是「滑块 + 数字输入」：期望 2 个 input[type=range]，` +
        `实际 ${String(evidence.rangeCount ?? '未记录')}（§11 控件形态）`,
    )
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
