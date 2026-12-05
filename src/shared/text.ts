/**
 * 文本长度工具。
 *
 * 规格里的「字符」一律按 Unicode 码点计数；服务端校验与客户端预检共用同一
 * 实现，避免表情、代理对在两处算出不同结果。
 */

/** 按 Unicode 码点计数。 */
export function charCount(text: string): number {
  return [...text].length
}

const encoder = new TextEncoder()

/** UTF-8 字节数；模板大小上限按字节计。 */
export function byteCount(text: string): number {
  return encoder.encode(text).byteLength
}

/**
 * 草稿文本归一化：跨渲染器比较前先走这里。
 *
 * 同一段草稿在不同通道上的字面量并不相同——Windows 剪贴板回读是 `\r\n`，宿主
 * 编辑器（Lexical）把每个段落导出成独立行，段与段之间多出一个空行，空草稿甚至
 * 是 `"\n"` 而不是 `""`。归一化把这些渲染差异压掉，只留内容差异：
 *
 * - 换行统一为 `\n`，行尾空白去掉；
 * - 连续空行压成一个换行；
 * - 首尾空白裁掉。
 *
 * 真实宿主探针（`scripts/ui-optimize-probe.mjs`）用它比对剪贴板与写入结果。产品侧
 * 判「草稿是否被改动」走 `src/shared/card.ts` 的 `draftChanged`，那里的归一化只把
 * 全空白草稿折成空串、**不压空行**——改动本身可能只是换了行距，压平会把真实改动
 * 判成没变。两处是不同的问题，别合并。
 */
export function normalizeDraftText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
