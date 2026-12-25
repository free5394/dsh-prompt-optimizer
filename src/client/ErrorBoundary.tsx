/**
 * 卡片渲染错误边界。
 *
 * 只兜住卡片内部的渲染异常（FR-29 / AC-30）：一旦子树抛错就换成一行错误文案，
 * 输入框与入口按钮等 slot 其余部分不受影响；关闭卡片后再打开会重新挂载，错误
 * 状态随之清空。
 */

import { Component, type ReactNode } from 'react'

import type { Translate } from './types.ts'

interface ErrorBoundaryProps {
  readonly t: Translate
  readonly children: ReactNode
}

interface ErrorBoundaryState {
  readonly failed: boolean
}

/** 渲染异常兜底；捕获后向下渲染一行文案。 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    // 仅记录错误类型名，不输出原始异常对象或其 message/栈，避免渲染值经控制台泄露（07 §6）。
    const kind = error instanceof Error ? error.name : 'UnknownError'
    // oxlint-disable-next-line eslint/no-console -- 渲染兜底仅输出固定前缀与不含敏感信息的错误类型名
    console.error('[dsh-prompt-optimizer] 卡片渲染异常', kind)
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="dsh-po-error-text" role="alert">
          {this.props.t('error.boundary')}
        </div>
      )
    }
    return this.props.children
  }
}
