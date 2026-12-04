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
