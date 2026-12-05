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
