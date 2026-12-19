/**
 * 模板正文渲染。
 *
 * 规则（`docs/spec/05-templates.md` §4）：
 * 1. 单次扫描，替换结果不参与二次展开；
 * 2. `\{{` 是字面量转义，输出 `{{`；
 * 3. `{{name}}` 取变量值，缺失按空串处理；
 * 4. 位于 `<evidence>` 块内部的值按 JSON 字符串字面量转义。
 */

/** `<evidence>` 开标记。 */
const EVIDENCE_OPEN = '<evidence>'

/** `<evidence>` 闭标记。 */
const EVIDENCE_CLOSE = '</evidence>'

/** 模板标记：转义字面量 `\{{` 或变量 `{{name}}`，两处扫描共用同一套匹配。 */
const TEMPLATE_TOKEN = /\\\{\{|\{\{(.*?)\}\}/gs

/** 一个待渲染片段；`inEvidence` 决定变量值的转义方式。 */
interface Segment {
  readonly text: string
  readonly inEvidence: boolean
}

/** 把正文按 `<evidence>` / `</evidence>` 切成片段。 */
function splitEvidence(content: string): Segment[] {
  const segments: Segment[] = []
  let rest = content
  let inEvidence = false
  for (;;) {
    const marker = inEvidence ? EVIDENCE_CLOSE : EVIDENCE_OPEN
    const at = rest.indexOf(marker)
    if (at < 0) {
      segments.push({ text: rest, inEvidence })
      return segments
    }
    segments.push({ text: rest.slice(0, at), inEvidence })
    segments.push({ text: marker, inEvidence })
    rest = rest.slice(at + marker.length)
    inEvidence = !inEvidence
  }
}

/**
 * 取 JSON 字符串字面量的内层，用于 evidence 块内的值。
 *
 * 除 JSON 自身的引号/反斜杠/换行/控制字符外，额外把 `<` `>` 转成 `\u003c`
 * `\u003e`：用户原文里的 `</evidence>` 不能提前闭合证据块（`05-templates.md`
 * §3 规则 4 承诺「变量无法闭合标签」）。两者都等价于原字符，`JSON.parse` 能还原。
 */
function escapeJsonInner(value: string): string {
  return JSON.stringify(value).slice(1, -1).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
}

/** 渲染单个片段；空变量名 `{{}}` 按字面量保留，其余未知变量按空串处理。 */
function renderSegment(
  text: string,
  inEvidence: boolean,
  variables: Record<string, string>,
): string {
  let out = ''
  let last = 0
  for (const hit of text.matchAll(TEMPLATE_TOKEN)) {
    out += text.slice(last, hit.index)
    const name = hit[1]
    if (name === undefined) {
      out += inEvidence ? escapeJsonInner('{{') : '{{'
    } else {
      const trimmed = name.trim()
      if (trimmed.length === 0) {
        const kept = `{{${name}}}`
        out += inEvidence ? escapeJsonInner(kept) : kept
      } else {
        const value = variables[trimmed] ?? ''
        out += inEvidence ? escapeJsonInner(value) : value
      }
    }
    last = hit.index + hit[0].length
  }
  out += text.slice(last)
  return out
}

/** 渲染一段模板正文。 */
export function renderText(content: string, variables: Record<string, string>): string {
  return splitEvidence(content)
    .map((segment) => renderSegment(segment.text, segment.inEvidence, variables))
    .join('')
}

/** 从正文里提取 `{{name}}` 变量名，去重保序。 */
export function extractVariables(content: string): string[] {
  const names: string[] = []
  for (const hit of content.matchAll(TEMPLATE_TOKEN)) {
    if (hit[1] === undefined) continue
    const name = hit[1].trim()
    if (name.length > 0 && !names.includes(name)) names.push(name)
  }
  return names
}
