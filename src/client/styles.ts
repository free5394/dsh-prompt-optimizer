/**
 * 插件自有样式。
 *
 * 颜色、圆角、描边、阴影、字号一律走宿主 `--dsw-*` token，类名统一 `dsh-po-` 前缀，
 * 避免与宿主或其它插件冲突。样式以单个 `<style>` 注入，卸载时移除。
 *
 * 造型口径对齐 deepseek-harness（06-ui §8）：圆角 8/12/16、0.5px 发丝描边、
 * `--dsw-elevation-panel` 阴影、字号收敛为 11/12/13/14/32 五档、间距 4 的倍数。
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
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.dsh-po-entry:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-po-entry:focus-visible:not(:disabled) {
  color: var(--dsw-alias-label-primary);
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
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
  border-radius: var(--dsw-radius-sm, 8px);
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
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  box-shadow: var(--dsw-elevation-panel);
}
.dsh-po-card--centered {
  transform: translate(-50%, -50%);
}
.dsh-po-card:focus {
  outline: none;
}
/* 高度过渡只在量到自然高度后开启（见 Card.tsx 的 heightAnimated），挂载首帧不动。 */
/* 运行期内容增减才平滑，120ms 低于 06 §8 的 150ms 上限。 */
.dsh-po-card--height-anim {
  transition: height 120ms ease;
}
/* 用户要求减少动态效果时把时长归零：保留 height 过渡声明，只去掉动画本身。 */
@media (prefers-reduced-motion: reduce) {
  .dsh-po-card--height-anim {
    transition-duration: 0s;
  }
}
.dsh-po-card__header {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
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
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  cursor: pointer;
}
.dsh-po-card__close:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-po-card__close:focus-visible {
  color: var(--dsw-alias-label-primary);
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsh-po-card__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 14px 12px;
}
.dsh-po-modal__panel > .dsh-po-card__section + .dsh-po-card__section {
  margin-top: 16px;
}
.dsh-po-card__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-card__hint {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-ready {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 4px 0;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 20px 12px;
  color: var(--dsw-alias-label-secondary);
  text-align: center;
}
.dsh-po-empty__title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-po-card__footer {
  box-sizing: border-box;
  flex: none;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  height: 54px;
  min-height: 54px;
  padding: 8px 14px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-po-template-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 -14px;
  padding: 10px 14px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.dsh-po-template-bar__field {
  display: flex;
  flex: 1 1 auto;
  flex-direction: row;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.dsh-po-template-bar__hint {
  flex: 0 0 auto;
  align-self: center;
  font-size: 11.5px;
  line-height: 18px;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}
/* 模板条标签不换行、不被下拉挤压，字间距拉开（仅模板条，06 §2）。 */
.dsh-po-template-bar .dsh-po-card__label {
  flex: 0 0 auto;
  white-space: nowrap;
  letter-spacing: 0.5px;
}
.dsh-po-runbar {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-po-runbar__field {
  display: flex;
  flex: 1 1 200px;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-po-runbar__action {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.dsh-po-btn {
  padding: 5px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.dsh-po-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-po-btn:focus-visible:not(:disabled) {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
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
.dsh-po-btn--primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover);
}
.dsh-po-btn--lg {
  padding: 7px 20px;
  font-size: 13px;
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
.dsh-po-config__field select {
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
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.dsh-po-select:focus-visible,
.dsh-po-input:focus-visible {
  border-color: var(--dsw-alias-border-l1);
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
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
  list-style: none;
}
.dsh-po-details > summary::-webkit-details-marker {
  display: none;
}
.dsh-po-details > summary::before {
  content: '▸';
  display: inline-block;
  margin-right: 4px;
}
.dsh-po-details[open] > summary::before {
  transform: rotate(90deg);
}
.dsh-po-opt-details > summary::before {
  font-size: 11px;
  line-height: 1;
  color: var(--dsw-alias-label-tertiary);
}
#dsh-po-history > summary::before {
  font-size: 11px;
  line-height: 1;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-preview {
  margin: 0;
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 13px;
  line-height: 20px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-po-original > summary {
  cursor: pointer;
  list-style: none;
  margin-bottom: 6px;
}
.dsh-po-original > summary::-webkit-details-marker {
  display: none;
}
.dsh-po-original > summary::before {
  content: '▸';
  display: inline-block;
  margin-right: 4px;
  font-size: 11px;
  line-height: 1;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-original[open] > summary::before {
  transform: rotate(90deg);
}
.dsh-po-preview--original {
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-meta {
  margin: 0 0 0 8px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 400;
  color: var(--dsw-alias-label-tertiary);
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
  margin: 0;
  font-size: 11px;
  font-weight: 400;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-status--running::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary);
  animation: fade 150ms ease;
}
.dsh-po-banner {
  margin-bottom: 8px;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-sm, 8px);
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
.dsh-po-btn--text {
  border-color: transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-compare {
  display: flex;
  flex-direction: column;
}
.dsh-po-compare__result {
  display: flex;
  flex-direction: column;
}
.dsh-po-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.dsh-po-actions--result {
  justify-content: flex-end;
}
/* 底部信息行内的动作行由 .dsh-po-opt-foot 的 gap 提供间距，避免叠加 8px；
  历史条目里的 .dsh-po-actions 不受影响（历史区布局保持现状）。 */
.dsh-po-opt-foot .dsh-po-actions {
  margin-top: 0;
}
.dsh-po-link {
  display: inline-block;
  margin-top: 6px;
  color: var(--dsw-alias-link);
  font-size: 12px;
  text-decoration: underline;
}
.dsh-po-countdown {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  text-align: center;
}
/* COUNTDOWN 整块在内容区剩余高度内水平 + 垂直居中（06 §3）。 */
.dsh-po-countdown-host {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dsh-po-countdown__number {
  font-size: 32px;
  line-height: 1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary);
  transition: color 150ms ease;
}
.dsh-po-countdown__number--urgent {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-po-countdown__hint {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-po-countdown__context {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-versions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 4px 0 8px;
  padding-bottom: 2px;
}
.dsh-po-version {
  flex: 0 0 auto;
  padding: 2px 9px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 11.5px;
  line-height: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.dsh-po-version:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-po-version:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsh-po-version--active {
  border-color: var(--dsw-alias-state-business-primary);
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-po-versions--inline {
  margin: 0;
}
.dsh-po-history .dsh-po-group-title {
  flex-wrap: wrap;
  gap: 0;
}
.dsh-po-history .dsh-po-group-title .dsh-po-versions--inline {
  margin-left: 12px;
}
.dsh-po-history__restore {
  margin-left: auto;
}
.dsh-po-hist-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-top: 10px;
}
.dsh-po-history {
  padding: 9px 10px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-po-modal {
  position: fixed;
  inset: 0;
  z-index: 42;
  display: grid;
  place-items: center;
  padding: 16px;
  background: color-mix(in srgb, var(--dsw-alias-bg-mask-1) 45%, transparent);
}
.dsh-po-modal__panel {
  box-sizing: border-box;
  width: 100%;
  max-width: 420px;
  max-height: 80vh;
  overflow: auto;
  padding: 16px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-panel);
}
.dsh-po-modal__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}
.dsh-po-modal__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
.dsh-po-iterate-preview {
  margin: 8px 0;
}
.dsh-po-iterate-preview summary {
  cursor: pointer;
  list-style: none;
}
.dsh-po-iterate-preview summary::-webkit-details-marker {
  display: none;
}
.dsh-po-iterate-preview summary::before {
  content: '▸';
  display: inline-block;
  margin-right: 4px;
}
.dsh-po-iterate-preview[open] summary::before {
  transform: rotate(90deg);
}
/* ===== v3 定稿布局：底部模型名 / 优化区域 / 分段胶囊 / 结果文档视觉 / 版本行 ===== */
.dsh-po-foot-model {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-right: auto;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-opt-region {
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  margin-top: 10px;
  padding-top: 11px;
}
.dsh-po-opt-foot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 30px;
  margin-top: 8px;
}
.dsh-po-region-head {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  margin-bottom: 4px;
}
.dsh-po-region-head[aria-disabled='true'],
.dsh-po-card__label[aria-disabled='true'] {
  cursor: default;
}
.dsh-po-region-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-po-opt-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0;
  min-height: 26px;
  margin: 6px 0 8px;
}
.dsh-po-opt-gname {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-po-opt-head .dsh-po-versions--inline {
  margin-left: 12px;
}
.dsh-po-segrow {
  display: flex;
  margin: 0 0 8px;
}
.dsh-po-segs {
  display: inline-flex;
  padding: 2px;
  border-radius: 7px;
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-po-seg {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  padding: 3px 10px;
  border-radius: 5px;
  cursor: pointer;
}
.dsh-po-seg--on {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-bg-mask-1) 30%, transparent);
}
.dsh-po-seg:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.dsh-po-doc-md {
  margin: 6px 0 0;
  min-height: 160px;
  box-sizing: border-box;
  padding: 11px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-po-src-edit {
  margin: 6px 0 0;
  min-height: 160px;
  box-sizing: border-box;
  width: 100%;
  padding: 11px 12px;
  border: 0.5px solid var(--dsw-alias-state-business-primary);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family);
  font-size: 12.5px;
  line-height: 1.7;
  resize: none;
  field-sizing: content;
  outline: none;
}
.dsh-po-src-edit:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
`
