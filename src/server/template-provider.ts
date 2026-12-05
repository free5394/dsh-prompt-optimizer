/**
 * 配置目录到模板库实例的适配。
 *
 * 单独成文件是为了能直接单测：`src/index.ts` 依赖宿主注入的 schemastery，
 * 在测试里无法加载；这里只有 `node:os` / `node:path` 与模板库本身。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

import { createTemplateLibrary, type TemplateLibrary } from './template-library.ts'

/**
 * 展开配置里的 `~`。
 *
 * 只处理 `~` 与 `~/...` 两种写法；其余原样返回，由扫描器自行处理不存在的情况。
 */
export function expandHome(dir: string): string {
  if (dir === '~') return homedir()
  if (dir.startsWith('~/') || dir.startsWith('~\\')) return join(homedir(), dir.slice(2))
  return dir
}

/**
 * 按当前配置提供模板库。
 *
 * 配置里的 `templateDir` 变了就重建扫描器，否则复用同一个实例 —— 扫描器本身
 * 会按目录 mtime 自动重扫，不必每次请求都重扫磁盘。
 */
export function createTemplateProvider(
  readDir: () => string,
  logger?: { warn?(message: string): void },
): () => TemplateLibrary {
  let current: TemplateLibrary | undefined
  let currentDir: string | undefined

  return () => {
    const dir = expandHome(readDir())
    if (current === undefined || currentDir !== dir) {
      currentDir = dir
      current = createTemplateLibrary({ dir, ...(logger === undefined ? {} : { logger }) })
    }
    return current
  }
}
