/**
 * 模板下拉的分组与显示口径，卡片与设置页共用。
 *
 * 两处下拉必须同序同分组（06-ui §11 决策：设置页下拉「顺序与卡片内模板下拉一致」），
 * 各写一份迟早会漂。这里只做纯计算，文案键由调用方翻译，语言由调用方传入。
 */

import type { TemplateSummary } from '../shared/api.ts'

/** 卡片与设置页下拉都只展示这两类模板；`iterate` 不进主下拉。 */
export type TemplateGroupMode = 'user' | 'system'

/** 一组模板：`labelKey` 是组标题文案键，由调用方翻译。 */
export interface TemplateGroup {
  readonly labelKey: 'template.group.user' | 'template.group.system'
  readonly items: readonly TemplateSummary[]
}

/** 模板显示名；缺当前语言时回落中文。 */
export function templateName(template: TemplateSummary, language: 'zh' | 'en'): string {
  return template.name[language] ?? template.name.zh
}

/** 当前界面语言；宿主切换语言时重新挂载组件即可刷新。 */
export function uiLanguage(): 'zh' | 'en' {
  const lang =
    typeof document === 'undefined'
      ? 'zh'
      : document.documentElement.lang || navigator.language || 'zh'
  return /^zh/i.test(lang) ? 'zh' : 'en'
}

/**
 * 按 mode 分组并排序：用户 → 系统；组内内置在前、其余按当前语言名称升序。
 *
 * 空组不返回（06-ui §9「整组隐藏，不显示空标题」）。
 */
export function groupTemplates(
  templates: readonly TemplateSummary[],
  language: 'zh' | 'en',
): TemplateGroup[] {
  const order = (items: readonly TemplateSummary[]): TemplateSummary[] =>
    [...items].sort((a, b) => {
      if (a.builtin !== b.builtin) return a.builtin ? -1 : 1
      return templateName(a, language).localeCompare(
        templateName(b, language),
        language === 'zh' ? 'zh-Hans-CN' : 'en',
      )
    })
  const groups: TemplateGroup[] = [
    {
      labelKey: 'template.group.user',
      items: order(templates.filter((item) => item.mode === 'user')),
    },
    {
      labelKey: 'template.group.system',
      items: order(templates.filter((item) => item.mode === 'system')),
    },
  ]
  return groups.filter((group) => group.items.length > 0)
}
