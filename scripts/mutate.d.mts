/**
 * `mutate.mjs` 的类型声明：给 `test/mutate.test.ts` import 纯函数用。
 * 实现只有一份，在 `mutate.mjs`；改签名请两边一起改。
 */

export declare function countOf(haystack: string, needle: string): number
export declare function replaceNth(text: string, find: string, replace: string, nth: number): string
