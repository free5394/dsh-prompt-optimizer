/**
 * `browser.mjs` 的类型声明：给 TS 侧（如 `test/browser-path.test.ts`）import 用。
 * 实现只有一份，在 `browser.mjs`；改签名请两边一起改。
 */

export declare function playwrightBrowserPaths(options?: {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
}): string[]

export declare function resolveBrowserPath(): string

export declare function launchBrowser(options?: Record<string, unknown>): Promise<unknown>

export declare function readTextTable(base: Record<string, string>): Record<string, string>

export declare function requireBaseUrl(): string

export declare function probeDir(defaultDir: string): string

export declare function openProbePage(options?: {
  launchOptions?: Record<string, unknown>
  contextOptions?: Record<string, unknown>
  pageOptions?: Record<string, unknown>
}): Promise<{ browser: unknown; page: unknown; logs: string[] }>
