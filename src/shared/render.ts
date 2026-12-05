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

/** 取 JSON 字符串字面量的内层，用于 evidence 块内的值。 */
function escapeJsonInner(value: string): string {
  return JSON.stringify(value).slice(1, -1)
}

/** 渲染单个片段；变量名不合法时按字面量原样保留。 */
function renderSegment(
  text: string,
  inEvidence: boolean,
  variables: Record<string, string>,
): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const char = text[i]
    if (char === '\\' && text.startsWith('{{', i + 1)) {
      out += '{{'
      i += 3
      continue
    }
    if (char === '{' && text[i + 1] === '{') {
      const close = text.indexOf('}}', i + 2)
      if (close < 0) {
        out += text.slice(i)
        break
      }
      const name = text.slice(i + 2, close).trim()
      if (name.length === 0) {
        out += text.slice(i, close + 2)
        i = close + 2
        continue
      }
      const value = variables[name] ?? ''
      out += inEvidence ? escapeJsonInner(value) : value
      i = close + 2
      continue
    }
    out += char
    i += 1
  }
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
  let i = 0
  while (i < content.length) {
    if (content[i] === '\\' && content.startsWith('{{', i + 1)) {
      i += 3
      continue
    }
    if (content[i] === '{' && content[i + 1] === '{') {
      const close = content.indexOf('}}', i + 2)
      if (close < 0) break
      const name = content.slice(i + 2, close).trim()
      if (name.length > 0 && !names.includes(name)) names.push(name)
      i = close + 2
      continue
    }
    i += 1
  }
  return names
}
