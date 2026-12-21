/**
 * 优化工作区：卡片中间那一块（`GLOSSARY.md` 三区固定布局的「优化工作区」）。
 *
 * 运行期与 DONE 共用同一套外壳与三行（跨相位同构，06 §4）：行1 当前组与版本条、
 * 行2 结果/原文分段胶囊、行3 结果视图、底部信息行（运行期放状态、DONE 放动作）。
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
  readonly resultView: 'original' | 'result'
  readonly setResultView: (next: 'original' | 'result') => void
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
  readonly resultRef: React.RefObject<HTMLPreElement | null>
}

/** 渲染优化工作区。 */
export function OptRegion(props: OptRegionProps): ReactNode {
  const { t, state, view, locked } = props
  const { group, version } = view
  const isReady = state.phase === 'ready'
  const isError = state.phase === 'error'
  const errorCode: ErrorCode = state.errorCode ?? 'E_INTERNAL'
  const groupLabel = locked ? view.runningGroupNumber : view.groupNumber

  return (
    <div className="dsh-po-compare__result dsh-po-opt-region" data-dsh-po-opt-region="">
      {/* 区域头复用三区共用的 RegionHead：优化区不可折叠，open 恒置、不给 headProps。 */}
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
            {group === undefined ? null : (
              <VersionChips
                versions={group.versions}
                selectedId={group.selectedVersionId}
                inline
                disabled={locked}
                t={t}
                versionBaseNumber={view.versionBaseNumber}
                onSelect={props.onSelectVersion}
              />
            )}
          </div>
          {/* 行2：结果 / 原文 分段胶囊（结果在前）；运行期整组禁用。 */}
          <div className="dsh-po-segrow" data-dsh-po-segrow="">
            <div className="dsh-po-segs" role="tablist" aria-label={t('result.viewSwitch')}>
              <button
                type="button"
                role="tab"
                id="dsh-po-result-tab-result"
                aria-controls={
                  locked || props.resultView === 'result' ? 'dsh-po-result-panel-result' : undefined
                }
                aria-selected={locked || props.resultView === 'result'}
                disabled={locked}
                className={
                  locked || props.resultView === 'result'
                    ? 'dsh-po-seg dsh-po-seg--on'
                    : 'dsh-po-seg'
                }
                onClick={() => props.setResultView('result')}
              >
                {t('result.tabResult')}
              </button>
              <button
                type="button"
                role="tab"
                id="dsh-po-result-tab-edit"
                aria-controls={
                  locked || props.resultView !== 'original' ? undefined : 'dsh-po-result-panel-edit'
                }
                aria-selected={!locked && props.resultView === 'original'}
                disabled={locked}
                className={
                  !locked && props.resultView === 'original'
                    ? 'dsh-po-seg dsh-po-seg--on'
                    : 'dsh-po-seg'
                }
                onClick={() => props.setResultView('original')}
              >
                {t('result.tabOriginal')}
              </button>
            </div>
          </div>
          {/* 行3：默认「结果」视图是只读 `pre.dsh-po-textbox.dsh-po-doc-md`（三者共用
              `.dsh-po-textbox` 几何，结果框另加 `.dsh-po-doc-md` 取 160 px 最小高）；
              「原文」视图是 `textarea.dsh-po-src-edit`，两者样式不同（06 §4）。 */}
          {locked || props.resultView === 'result' ? (
            <pre
              ref={locked ? props.resultRef : undefined}
              id="dsh-po-result-panel-result"
              role="tabpanel"
              aria-labelledby="dsh-po-result-tab-result"
              className="dsh-po-textbox dsh-po-doc-md"
              aria-live={locked ? 'polite' : undefined}
              data-dsh-po-result=""
            >
              {locked ? props.preview : (version?.text ?? '')}
            </pre>
          ) : (
            <div
              role="tabpanel"
              id="dsh-po-result-panel-edit"
              aria-labelledby="dsh-po-result-tab-edit"
            >
              <textarea
                className="dsh-po-src-edit"
                aria-label={t('result.editLabel')}
                data-dsh-po-result=""
                value={version?.text ?? ''}
                onChange={(event) => props.onEdit(event.target.value)}
                onKeyDown={props.onResultKeyDown}
              />
            </div>
          )}
          {/* 常驻底部信息行：运行期放状态位，DONE 放动作行与提示（跨相位同构，计划 D5）。 */}
          <div className="dsh-po-opt-foot" data-dsh-po-opt-foot="">
            {locked ? (
              <p className="dsh-po-status dsh-po-status--running" data-dsh-po-status="running">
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
