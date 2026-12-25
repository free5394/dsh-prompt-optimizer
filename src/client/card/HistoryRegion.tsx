/**
 * 历史优化区：当前组之外的优化组，按创建时间倒序（`GLOSSARY.md`「历史优化」）。
 *
 * 只读：可切版本、恢复为当前、复制、替换；不提供继续优化（06 §4/§7）。
 * 运行期（`locked`）只展示条目，锁掉版本 chip、恢复与动作行。
 */

import type { ReactNode } from 'react'

import { createResultActions } from './result-actions.ts'
import { Region } from './Region.tsx'
import type { CardViewModel } from './card-view.ts'
import { VersionChips } from './VersionChips.tsx'
import { ResultActions } from '../ResultActions.tsx'
import type { Translate } from '../types.ts'

/** 回显 id 的前缀；完整 id 为 `前缀:组 id`，各组独立计时。 */
const HISTORY_COPIED = 'history-copied'
const HISTORY_REPLACED = 'history-replaced'

/** 历史区属性。 */
export interface HistoryRegionProps {
  readonly t: Translate
  readonly history: CardViewModel['history']
  readonly expanded: boolean
  readonly setExpanded: (next: boolean) => void
  /** 运行期锁定：折叠与条目操作一律禁用。 */
  readonly locked: boolean
  readonly canSetDraft: boolean
  /** 本地选中版本；缺省取组自身的 `selectedVersionId`（已在 `history` 里算好）。 */
  readonly onSelectVersion: (groupId: string, versionId: string) => void
  readonly onRestore: (groupId: string, versionId: string) => void
  readonly flash: {
    readonly showing: ReadonlySet<string>
    readonly flash: (id: string, exclusivePrefix?: string) => void
  }
  /** 历史组替换：只写回、不动主状态。 */
  readonly writeBack: (text: string) => boolean
}

/** 渲染历史优化区。 */
export function HistoryRegion(props: HistoryRegionProps): ReactNode {
  const {
    t,
    history,
    expanded,
    setExpanded,
    locked,
    canSetDraft,
    onSelectVersion,
    onRestore,
    flash,
    writeBack,
  } = props
  const isFlashing = (id: string): boolean => flash.showing.has(id)
  /** 历史组回显是「同一时刻只回显被点的那一组」：带上前缀，清掉同前缀的旧回显。 */
  const flashExclusive = (id: string): void => {
    const sep = id.lastIndexOf(':')
    flash.flash(id, sep < 0 ? id : id.slice(0, sep))
  }

  return (
    <div className="dsh-po-card__section">
      <Region
        id="dsh-po-history"
        className="dsh-po-details"
        anchor="data-dsh-po-history"
        open={expanded}
        setOpen={setExpanded}
        locked={locked}
        title={t('history.titlePrefix')}
        meta={
          <span
            className="dsh-po-region-meta"
            data-dsh-po-region-meta=""
            data-dsh-po-history-count=""
          >
            {t('history.countLabel', { count: history.length })}
          </span>
        }
      >
        <div className="dsh-po-hist-list">
          {history.length === 0 ? (
            <p className="dsh-po-hist-empty" data-dsh-po-history-empty="">
              {t('history.empty')}
            </p>
          ) : null}
          {history.map((entry) => {
            const item = entry.group
            const selected = entry.selectedId
            const selectedText = item.versions.find((each) => each.id === selected)?.text
            const groupVersionBaseNumber = (baseVersionId: string | null): number | undefined => {
              if (baseVersionId === null) return undefined
              return item.versions.find((each) => each.id === baseVersionId)?.version
            }
            return (
              <div key={item.id} className="dsh-po-history" data-dsh-po-history-group="">
                <div className="dsh-po-group-title" data-dsh-po-group-title="">
                  <span>{t('result.groupLabel', { n: entry.ordinal })}</span>
                  {/* R-05：历史组版本 chip 与组名同一行、可折行；restore 右对齐，不单列一行。 */}
                  <VersionChips
                    versions={item.versions}
                    selectedId={selected}
                    inline
                    disabled={locked}
                    t={t}
                    versionBaseNumber={groupVersionBaseNumber}
                    onSelect={(versionId) => onSelectVersion(item.id, versionId)}
                  />
                  <button
                    type="button"
                    className="dsh-po-btn dsh-po-btn--text dsh-po-history__restore"
                    data-dsh-po-action="restore"
                    disabled={locked}
                    onClick={() => onRestore(item.id, selected)}
                  >
                    {t('history.restore')}
                  </button>
                </div>
                <pre className="dsh-po-textbox" data-dsh-po-result="">
                  {selectedText ?? ''}
                </pre>
                {locked ? null : <p className="dsh-po-card__hint">{t('history.readonly')}</p>}
                {locked || canSetDraft ? null : (
                  <p className="dsh-po-card__hint">{t('replace.manualPaste')}</p>
                )}
                {/* 06 §4/§7：历史组结果右下角复制 + 替换，不提供继续优化。运行期锁定不渲染。 */}
                {locked ? null : (
                  <div className="dsh-po-actions dsh-po-actions--result" data-dsh-po-actions="">
                    <ResultActions
                      actions={createResultActions(selectedText, {
                        copyFlashId: `${HISTORY_COPIED}:${item.id}`,
                        replaceFlashId: `${HISTORY_REPLACED}:${item.id}`,
                        onCopied: flashExclusive,
                        isFlashing,
                        writeBack,
                        canReplace: canSetDraft,
                        copiedLabel: t('action.copied'),
                        copyLabel: t('action.copy'),
                        replacedLabel: t('action.replaced'),
                        replaceLabel: t('action.replace'),
                      })}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Region>
    </div>
  )
}
