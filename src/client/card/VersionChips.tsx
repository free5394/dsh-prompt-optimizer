/**
 * 版本 chip 组：结果区与历史组共用同一套渲染与选择语义（06 §4/§7）。
 *
 * `inline` 只影响布局（历史组与组名同一行，R-05）；`onSelect` 由调用方提供：
 * 本次结果派发 reducer 的 `version`，历史组写本地选中；缺省时点击不动状态。
 */

import type { ReactNode } from 'react'

import type { ResultVersion } from '../../shared/card.ts'
import type { Translate } from '../types.ts'

/** chip 组属性。 */
export interface VersionChipsProps {
  readonly versions: readonly ResultVersion[]
  readonly selectedId: string
  readonly disabled?: boolean
  /** 与组名同一行、允许折行（历史组）。 */
  readonly inline?: boolean
  /**
   * 选中处理；缺省时只发 aria/disabled，点击不动状态。
   *
   * 调用方一般都会给：本次结果派发 reducer 的 `version`，历史组写本地选中。
   */
  readonly onSelect?: (versionId: string) => void
  readonly t: Translate
  /** 迭代版本要显示的「基于第 N 版」；`initial` 与没有基准时不显示。 */
  readonly versionBaseNumber: (baseVersionId: string | null) => number | undefined
}

/** 渲染版本 chip 组。 */
export function VersionChips(props: VersionChipsProps): ReactNode {
  const {
    versions,
    selectedId,
    disabled = false,
    inline = false,
    onSelect,
    versionBaseNumber,
    t,
  } = props
  const sorted = [...versions].sort((left, right) => right.version - left.version)
  return (
    <div
      className={inline ? 'dsh-po-versions dsh-po-versions--inline' : 'dsh-po-versions'}
      role="group"
      aria-label={t('version.groupLabel')}
      aria-disabled={disabled ? 'true' : undefined}
      data-dsh-po-versions=""
    >
      {sorted.map((item) => {
        const active = item.id === selectedId
        const base = versionBaseNumber(item.baseVersionId)
        const tooltip =
          item.kind === 'initial' || base === undefined
            ? t('version.tooltip.initial')
            : t('version.tooltip.iterate', { n: base })
        return (
          <button
            key={item.id}
            type="button"
            className={active ? 'dsh-po-version dsh-po-version--active' : 'dsh-po-version'}
            aria-pressed={active}
            aria-label={tooltip}
            title={tooltip}
            disabled={disabled}
            onClick={() => {
              if (disabled) return
              onSelect?.(item.id)
            }}
          >
            {t('version.label', { n: item.version })}
          </button>
        )
      })}
    </div>
  )
}
