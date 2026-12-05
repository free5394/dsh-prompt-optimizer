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
    // 保留原始异常到控制台，便于定位是哪个组件抛的。
    console.error('[dsh-prompt-optimizer] 卡片渲染异常', error)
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
