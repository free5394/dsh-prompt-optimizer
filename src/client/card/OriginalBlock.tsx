/**
 * 原始文本块：只读、提供折叠控件且默认折叠；展开后保留原始空白与换行、
 * 不截断，超长内容由预览区的最大高度 + 内部滚动承载（规格 06 §4、FR-18）。
 */

import { charCount } from '../../shared/text.ts'
import { Region } from './Region.tsx'
import type { Translate } from '../types.ts'

/** 原始文本块属性。 */
export interface OriginalBlockProps {
  readonly t: Translate
  readonly text: string
  readonly open: boolean
  readonly setOpen: (open: boolean) => void
  readonly locked: boolean
}

/** 原始文本块（未完成态与 DONE 态各复用一次）。 */
export function OriginalBlock(props: OriginalBlockProps) {
  const { t, text, open, setOpen, locked } = props
  return (
    <Region
      className="dsh-po-original"
      anchor="data-dsh-po-original"
      open={open}
      setOpen={setOpen}
      locked={locked}
      title={t('result.original')}
      meta={
        <span
          className="dsh-po-region-meta"
          data-dsh-po-region-meta=""
          data-dsh-po-original-count=""
        >
          {charCount(text)}
        </span>
      }
    >
      <pre className="dsh-po-textbox" data-dsh-po-original-text="">
        {text}
      </pre>
    </Region>
  )
}
