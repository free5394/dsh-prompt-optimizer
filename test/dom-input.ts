import assert from 'node:assert/strict'

/** 用原生 value setter + input 事件驱动 React 19 的受控输入。 */
export function setInputValue(node: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')?.set
  assert.ok(typeof setter === 'function', '应能拿到 value setter')
  setter.call(node, value)
  node.dispatchEvent(new Event('input', { bubbles: true }))
}
