/**
 * 插件自有样式。
 *
 * 颜色、边框、圆角一律走宿主 `--dsw-alias-*` token；类名统一 `dsh-po-` 前缀，
 * 避免与宿主或其它插件冲突。样式以单个 `<style>` 注入，卸载时移除。
 */

/** 注入到 document.head 的样式表 id。 */
export const STYLE_ELEMENT_ID = 'dsh-prompt-optimizer-styles'

/** 插件样式正文。 */
export const STYLES = `
.dsh-po-entry {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.dsh-po-entry:hover:not(:disabled),
.dsh-po-entry:focus-visible:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  outline: none;
}
.dsh-po-entry:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-po-tooltip {
  position: fixed;
  z-index: 70;
  max-width: 260px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--dsw-alias-tooltip-bg);
  color: var(--dsw-alias-tooltip-label);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--dsw-alias-bg-mask-1) 45%, transparent);
}
.dsh-po-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: transparent;
}
.dsh-po-card {
  position: fixed;
  z-index: 41;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 12px 32px color-mix(in srgb, var(--dsw-alias-bg-mask-1) 55%, transparent);
}
.dsh-po-card:focus {
  outline: none;
}
.dsh-po-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.dsh-po-card__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}
.dsh-po-card__close {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsh-po-card__close:hover,
.dsh-po-card__close:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  outline: none;
}
.dsh-po-card__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 12px 16px 16px;
}
.dsh-po-card__section + .dsh-po-card__section {
  margin-top: 16px;
}
.dsh-po-card__section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.dsh-po-card__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-card__meta {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-card__hint {
  margin: 0 0 6px;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-draft {
  margin: 0;
  max-height: 180px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-po-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 20px 12px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  text-align: center;
}
.dsh-po-empty__title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-po-empty__hint {
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-probes {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-po-probe {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 8px;
  padding: 6px 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-po-probe:first-child {
  border-top: none;
}
.dsh-po-probe__title {
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-primary);
}
.dsh-po-probe__evidence {
  grid-column: 1 / -1;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  word-break: break-word;
}
.dsh-po-probe__badge {
  align-self: start;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 14px;
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.dsh-po-probe__badge.is-pass { color: var(--dsw-alias-state-success-primary); }
.dsh-po-probe__badge.is-fail { color: var(--dsw-alias-label-error); }
.dsh-po-probe__badge.is-unknown { color: var(--dsw-alias-state-warn-primary); }
.dsh-po-probe__badge.is-skipped { color: var(--dsw-alias-label-tertiary); }
.dsh-po-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-po-card__footer-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-po-btn {
  padding: 5px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
}
.dsh-po-btn:hover:not(:disabled),
.dsh-po-btn:focus-visible:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  outline: none;
}
.dsh-po-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-po-btn--primary {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-po-btn--primary:hover:not(:disabled),
.dsh-po-btn--primary:focus-visible:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
}
.dsh-po-draft-source {
  display: none;
}
.dsh-po-config {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.dsh-po-config__title {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
}
.dsh-po-config__intro,
.dsh-po-config__status,
.dsh-po-config__hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-po-config__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
}
.dsh-po-config__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-po-config__field--toggle {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 4px 8px;
}
.dsh-po-config__field--toggle .dsh-po-config__hint {
  grid-column: 1 / -1;
}
.dsh-po-config__field input[type='text'],
.dsh-po-config__field input[type='number'] {
  box-sizing: border-box;
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.dsh-po-config__field input:focus-visible {
  border-color: var(--dsw-alias-border-l1);
  outline: 2px solid var(--dsw-alias-border-l1);
  outline-offset: 1px;
}
.dsh-po-config__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.dsh-po-config__save {
  padding: 5px 14px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  font: inherit;
  cursor: pointer;
}
.dsh-po-config__save:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
}
.dsh-po-config__save:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh-po-config__error {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-po-select,
.dsh-po-input {
  box-sizing: border-box;
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.dsh-po-select:focus-visible,
.dsh-po-input:focus-visible {
  border-color: var(--dsw-alias-border-l1);
  outline: 2px solid var(--dsw-alias-border-l1);
  outline-offset: 1px;
}
.dsh-po-select:disabled,
.dsh-po-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.dsh-po-counter {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  text-align: right;
}
.dsh-po-details > summary {
  cursor: pointer;
  margin-bottom: 6px;
}
.dsh-po-preview {
  margin: 0;
  max-height: 320px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 12px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-po-preview--original {
  max-height: 120px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-group-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-status {
  font-size: 11px;
  font-weight: 400;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-banner {
  margin-bottom: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
  color: var(--dsw-alias-label-error);
  font-size: 12px;
  line-height: 18px;
}
.dsh-po-error-text {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-error);
}
.dsh-po-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.dsh-po-link {
  display: inline-block;
  margin-top: 6px;
  color: var(--dsw-alias-button-primary-fill);
  font-size: 12px;
  text-decoration: underline;
}
.dsh-po-card__footer {
  justify-content: flex-start;
}
`
