/**
 * 优化工作区：卡片中间那一块（`GLOSSARY.md` 三区固定布局的「优化工作区」）。
 *
 * 运行期与 DONE 共用同一套外壳（跨相位同构，06 §4）：行1 当前组与版本条、
 * 唯一的结果 textarea、底部信息行（运行期放状态、DONE 放动作）。
 * `locked` 只影响可交互性与 aria-disabled，不改变任何 open、不增删任何行。
 */

import type { ReactNode } from 'react'

import type { ErrorCode } from '../../shared/api.ts'
import { ERROR_I18N_KEY } from '../../shared/errors.ts'
import type { CardState } from '../../shared/card.ts'
import type { CardViewModel } from './card-view.ts'
import { RegionHead } from './Region.tsx'
import { VersionChips } from './VersionChips.tsx'
import { ResultActions, type ResultAction } from '../ResultActions.tsx'
import type { Translate } from '../types.ts'

/** 宿主设置页路径；缺少模型时从错误卡片跳转到这里。 */
const SETTINGS_PATH = '/settings'

/**
 * 浏览器是否支持 `field-sizing: content`（让 textarea 随内容长高）。
 * 不支持时用 rows 回退：按字符数估算行数，保证结果框有可见高度。
 */
const cssSupportsFieldSizing: boolean =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('field-sizing', 'content')
    : false
const fallbackRows = (text: string): number =>
  Math.min(24, Math.max(3, Math.ceil(text.length / 60)))

/** 替换失败 / 取消的提示文案键。 */
const REPLACE_NOTICE_KEY = {
  changed: 'replace.notWritten',
  failed: 'replace.failed',
} as const

/** 工作区属性。 */
export interface OptRegionProps {
  readonly t: Translate
  readonly state: CardState
  readonly view: CardViewModel
  /** 运行期（RUNNING/STOPPING）：只锁可交互性，不改开合。 */
  readonly locked: boolean
  readonly maxInputChars: number
  readonly onSelectVersion: (versionId: string) => void
  readonly onEdit: (text: string) => void
  readonly onResultKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  /** 结果横幅；ERROR 时挂在错误块顶部。 */
  readonly banner: ReactNode
  /** 底部信息行的状态文案（运行期）。 */
  readonly statusText: string
  readonly replaceNotice: keyof typeof REPLACE_NOTICE_KEY | null
  readonly canSetDraft: boolean
  readonly resultActions: readonly ResultAction[]
  /** 结果区当前显示的文本（运行期是流缓冲）。 */
  readonly preview: string
  readonly resultRef: React.RefObject<HTMLTextAreaElement | null>
}

/** 渲染优化工作区。 */
export function OptRegion(props: OptRegionProps): ReactNode {
  const { t, state, view, locked } = props
  const isReady = state.phase === 'ready'
  const isError = state.phase === 'error'
  const errorCode: ErrorCode = state.errorCode ?? 'E_INTERNAL'
  const groupLabel = locked ? view.runningGroupNumber : view.groupNumber

  return (
    <div className="dsh-po-compare__result dsh-po-opt-region" data-dsh-po-opt-region="">
      {/* 区域头复用三区共用的 RegionHead：优化区不可折叠，传 disclosure={false} 不放箭头。 */}
      <RegionHead
        title={t('result.optimizeRegion')}
        meta={
          <span
            className="dsh-po-region-meta"
            data-dsh-po-region-meta=""
            data-dsh-po-opt-region-meta=""
          />
        }
        open
        disclosure={false}
      />
      {isReady ? (
        <div className="dsh-po-ready" data-dsh-po-empty="">
          <p className="dsh-po-card__hint">{t('state.ready')}</p>
        </div>
      ) : null}
      {isError ? (
        <div className="dsh-po-empty" role="alert" data-dsh-po-error="">
          {props.banner}
          <p className="dsh-po-empty__title">{t('state.error')}</p>
          <p className="dsh-po-error-text">
            {t(ERROR_I18N_KEY[errorCode] ?? 'error.internal', {
              max: props.maxInputChars,
            })}
          </p>
          {state.errorCode === 'E_NO_MODEL' ? (
            <a className="dsh-po-link" href={SETTINGS_PATH} target="_blank" rel="noreferrer">
              {t('action.openSettings')}
            </a>
          ) : null}
          {state.errorCode !== undefined ? (
            <p className="dsh-po-card__hint">{t('error.code', { code: state.errorCode })}</p>
          ) : null}
        </div>
      ) : null}
      {!isReady && !isError ? (
        <>
          {/* 行1：当前优化组 N + 版本条（运行期禁用，位置与间距不变）。 */}
          <div className="dsh-po-opt-head" data-dsh-po-opt-head="">
            <span className="dsh-po-opt-gname" data-dsh-po-opt-gname="">
              {t('result.currentGroup', { n: groupLabel })}
            </span>
            {view.chipVersions.length === 0 ? null : (
              <VersionChips
                versions={view.chipVersions}
                selectedId={view.chipSelectedId}
                inline
                disabled={locked}
                t={t}
                versionBaseNumber={view.versionBaseNumber}
                onSelect={props.onSelectVersion}
              />
            )}
          </div>
          {/* 结果框：有可展示内容才渲染（首段前不渲染）；运行期只读显示流缓冲，DONE 可编辑。 */}
          {view.resultVisible ? (
            <textarea
              ref={props.resultRef}
              className="dsh-po-src-edit"
              aria-label={t('result.editLabel')}
              readOnly={locked}
              data-dsh-po-result=""
              rows={cssSupportsFieldSizing ? undefined : fallbackRows(props.preview)}
              value={props.preview}
              onChange={(event) => props.onEdit(event.target.value)}
              onKeyDown={props.onResultKeyDown}
            />
          ) : null}
          {/* 常驻底部信息行：运行期放状态位，DONE 放动作行与提示（跨相位同构，计划 D5）。 */}
          <div className="dsh-po-opt-foot" data-dsh-po-opt-foot="">
            {locked ? (
              <p
                className="dsh-po-status dsh-po-status--running"
                data-dsh-po-status="running"
                aria-live="polite"
              >
                {props.statusText}
              </p>
            ) : (
              <>
                {props.replaceNotice === null ? null : (
                  <p className="dsh-po-card__hint" role="status">
                    {t(REPLACE_NOTICE_KEY[props.replaceNotice])}
                  </p>
                )}
                {props.canSetDraft ? null : (
                  <p className="dsh-po-card__hint">{t('replace.manualPaste')}</p>
                )}
                <div className="dsh-po-actions dsh-po-actions--result" data-dsh-po-actions="">
                  <ResultActions actions={props.resultActions} />
                </div>
              </>
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}
