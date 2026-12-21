/**
 * `check-lib.mjs` 的类型声明：给 TS 侧（`verify-ui.ts`、`pre-push-ui-guard.ts`）import 用。
 * 实现只有一份，在 `check-lib.mjs`；改签名请两边一起改。
 */

export declare function readOrNull(path: string): string | null
export declare function section(text: string, heading: string): string | null
export declare function rootFromArgv(defaultRoot: string): string
export declare function repoRootFromHere(): string
export declare function argValue(name: string, fallback?: string): string | undefined
export declare function fileFromArgv(fallback: string): string
export declare function gitEnv(extra?: Record<string, string | undefined>): NodeJS.ProcessEnv
export declare function gitRepoEnv(extra?: Record<string, string | undefined>): NodeJS.ProcessEnv
export declare function gitAt(
  cwd: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv },
): { status: number | null; stdout: string; stderr: string }
export declare function gitOrThrow(
  cwd: string,
  args: string[],
  label: string,
  run?: (
    cwd: string,
    args: string[],
  ) => {
    status: number | null
    stdout: string
    stderr: string
  },
): string
export declare function gitResult(
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): {
  status: number | null
  output: string
}
export declare function gitOutput(
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): string | null
export declare function gitQuiet(
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): string | null
export declare function runMain(main: () => void, name: string): void
