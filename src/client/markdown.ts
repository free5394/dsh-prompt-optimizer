/**
 * 极简、安全的 Markdown 渲染（无第三方依赖）。
 *
 * 设计取舍：先对每个文本片段做 HTML 转义，再做块级/行内变换，**永不输出原始 HTML、
 * 永不生成带属性的标签**，因此模型输出里的 `<script>`、`onerror=`、`javascript:` 等
 * 一律被转义成纯文本，不存在注入面。只覆盖提示词优化结果常用的子集：
 * 标题、段落、无序/有序列表、引用、行内 `code`、**加粗**、*斜体*、围栏代码块。
 *
 * 之所以不引 npm 渲染器：浏览器 bundle 只能 require 宿主白名单模块（见 types.ts），
 * 第三方渲染器需另配净化（DOMPurify）与体积评估；本实现零依赖、零注入面，满足
 * 「结果以 Markdown 呈现、只读」的最小需求。
 */

/** 转义 HTML 特殊字符；这是所有输出安全性的唯一来源。 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 行内变换：作用在已转义文本上，只加无属性的标签。 */
function inline(raw: string): string {
  return escapeHtml(raw)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}

const FENCE = /^\s*```/
const HEADING = /^(#{1,4})\s+(.*)$/
const QUOTE = /^\s*>\s?/
const UL_ITEM = /^\s*[-*+]\s+/
const OL_ITEM = /^\s*\d+\.\s+/
const BLOCK_START = /^(?:\s*#{1,4}\s|\s*[-*+]\s|\s*\d+\.\s|\s*>\s?|\s*```)/

/** 把 Markdown 源渲染成安全的 HTML 字符串。空输入返回空串。 */
export function renderMarkdown(source: string): string {
  if (source.trim() === '') return ''
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i] ?? ''

    if (FENCE.test(line)) {
      const buf: string[] = []
      i += 1
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) {
        buf.push(lines[i] ?? '')
        i += 1
      }
      i += 1
      out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`)
      continue
    }

    const heading = HEADING.exec(line)
    if (heading !== null) {
      const level = (heading[1] ?? '#').length
      out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`)
      i += 1
      continue
    }

    if (QUOTE.test(line)) {
      const buf: string[] = []
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        buf.push(inline((lines[i] ?? '').replace(QUOTE, '')))
        i += 1
      }
      out.push(`<blockquote>${buf.join('<br>')}</blockquote>`)
      continue
    }

    if (UL_ITEM.test(line)) {
      const items: string[] = []
      while (i < lines.length && UL_ITEM.test(lines[i] ?? '')) {
        items.push(`<li>${inline((lines[i] ?? '').replace(UL_ITEM, ''))}</li>`)
        i += 1
      }
      out.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    if (OL_ITEM.test(line)) {
      const items: string[] = []
      while (i < lines.length && OL_ITEM.test(lines[i] ?? '')) {
        items.push(`<li>${inline((lines[i] ?? '').replace(OL_ITEM, ''))}</li>`)
        i += 1
      }
      out.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    if (line.trim() === '') {
      i += 1
      continue
    }

    const para: string[] = []
    while (i < lines.length) {
      const cur = lines[i] ?? ''
      if (cur.trim() === '' || BLOCK_START.test(cur)) break
      para.push(inline(cur))
      i += 1
    }
    out.push(`<p>${para.join('<br>')}</p>`)
  }

  return out.join('')
}
