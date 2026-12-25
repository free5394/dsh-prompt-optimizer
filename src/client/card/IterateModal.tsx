/**
 * 「继续优化」模态框：portal 到 `document.body`，带模态 Tab 焦点循环。
 *
 * 打开时的聚焦、Esc 与关闭后的焦点归还由卡片统一处理（Esc 先关模态框，
 * 关闭后焦点回到「继续优化」按钮），这里只负责面板本身：遮罩点击关闭、
 * 面板内 Tab 循环、方向输入与提交（规格 06 §14）。
 */

import {
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import type { TemplateSummary } from '../../shared/api.ts'
import { DIRECTION_COUNTER_VISIBLE_AT, MAX_DIRECTION_CHARS } from '../../shared/api.ts'
import { charCount } from '../../shared/text.ts'
import { templateName } from '../template-groups.ts'
import type { Translate } from '../types.ts'
import { trapTabFocus } from './focus.ts'

/** 模态框属性。 */
export interface IterateModalProps {
  readonly t: Translate
  /** 卡片挂载时快照的界面语言；模态框沿用该语言，不随宿主切换（08 §4 第 8 条）。 */
  readonly language: 'zh' | 'en'
  /** 内置迭代模板；缺失时下拉退化成通用迭代组标题。 */
  readonly template: TemplateSummary | undefined
  readonly templateValue: string
  readonly direction: string
  readonly setDirection: (next: string) => void
  readonly directionRef: RefObject<HTMLTextAreaElement | null>
  readonly canSubmit: boolean
  readonly onSubmit: () => void
  readonly onClose: () => void
}

/** 面板内可聚焦元素的选择器（与卡片 Tab 循环一致）。 */
const FOCUSABLE =
  'button:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

/** 渲染「继续优化」模态框。 */
export function IterateModal(props: IterateModalProps): ReactNode {
  const { t, template, templateValue, direction, setDirection, directionRef, canSubmit, language } =
    props
  const panelRef = useRef<HTMLDivElement>(null)

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return
    const list = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    trapTabFocus(event, list)
  }

  return createPortal(
    <div
      className="dsh-po-modal"
      role="presentation"
      data-dsh-po-modal=""
      onClick={(event) => {
        // 点遮罩只关闭模态框，停留 DONE（规格 06 §14）。
        if (event.target === event.currentTarget) props.onClose()
      }}
    >
      <div
        className="dsh-po-modal__panel"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dsh-po-iterate-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onPanelKeyDown}
      >
        <div className="dsh-po-modal__title">
          {/* aria-labelledby 指向纯文本标题，关闭 X 不并入对话框可访问名。 */}
          <span id="dsh-po-iterate-title">{t('iterate.title')}</span>
          {/* 关闭 X：与 Esc、点界面外同义，只关界面，不丢结果、不改选中（06 §14）。 */}
          <button
            type="button"
            className="dsh-po-card__close"
            aria-label={t('action.close')}
            data-dsh-po-action="closeIterate"
            onClick={props.onClose}
          >
            ×
          </button>
        </div>
        <div className="dsh-po-card__section">
          <label className="dsh-po-card__label" htmlFor="dsh-po-iterate-template">
            {t('iterate.template')}
          </label>
          {/* 单项下拉：只有内置「通用迭代模板」，自定义来源本期不提供（06 §14）。 */}
          <select
            id="dsh-po-iterate-template"
            className="dsh-po-select"
            data-dsh-po-iterate-template=""
            value={templateValue}
            disabled
          >
            <option value={templateValue}>
              {template === undefined
                ? t('iterate.group.general')
                : templateName(template, language)}
            </option>
          </select>
        </div>
        <div className="dsh-po-card__section">
          <label className="dsh-po-card__label" htmlFor="dsh-po-iterate-direction">
            {t('iterate.direction')}
          </label>
          <textarea
            id="dsh-po-iterate-direction"
            ref={directionRef}
            className="dsh-po-input"
            data-dsh-po-iterate-direction=""
            rows={3}
            maxLength={MAX_DIRECTION_CHARS}
            value={direction}
            placeholder={t('iterate.placeholder')}
            onChange={(event) => setDirection(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canSubmit) {
                event.preventDefault()
                props.onSubmit()
              }
            }}
          />
          {charCount(direction) > DIRECTION_COUNTER_VISIBLE_AT ? (
            <span className="dsh-po-counter">
              {t('direction.counter', {
                count: charCount(direction),
                max: MAX_DIRECTION_CHARS,
              })}
            </span>
          ) : null}
        </div>
        <div className="dsh-po-modal__actions">
          <button
            type="button"
            className="dsh-po-btn dsh-po-btn--primary"
            data-dsh-po-action="iterateSubmit"
            disabled={!canSubmit}
            onClick={props.onSubmit}
          >
            {t('iterate.submit')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
