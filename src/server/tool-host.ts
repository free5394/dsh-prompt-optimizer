/**
 * `optimize_prompt` 的宿主适配层。
 *
 * 只有这个文件在运行时依赖宿主包：
 * - `defineTool`（`@deepseek-ai/dsh-tools`）把纯逻辑包装成 `ToolDefinition`；
 * - `HarnessError`（`@deepseek-ai/dsh-error`）是宿主唯一保留 `code` 的失败形态，
 *   与 `@deepseek-ai/dsh-llm` 再导出的那个是同一个类。
 *
 * 逻辑本身在 `tool.ts`，那里不 import 宿主运行时包，方便脱离宿主单测。
 *
 * 两个包在 `package.json` 里是**必装** peer（不是 optional）：这里是顶层
 * import，宿主缺包时整插件会在加载阶段失败。宁可显性失败，也不要「标了
 * optional 却照崩」——后者只是把必装项写成可选，掩盖真实约束。
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'

import { messageOf } from '../shared/errors.ts'
import type { OptimizeDeps } from './pipeline.ts'
import {
  OPTIMIZE_OUTPUT_SCHEMA,
  OPTIMIZE_PARAMETERS,
  OPTIMIZE_TOOL_DESCRIPTION,
  OPTIMIZE_TOOL_NAME,
  ToolFailure,
  renderOptimizeTool,
  runOptimizeTool,
} from './tool.ts'

/** `tools` 服务的最小形状；与 `host.ts` 同一个取舍，不 import 宿主包。 */
export interface ToolsLike {
  register(definition: ToolDefinition): () => void
}

/**
 * 构造工具定义。
 *
 * `deps` 与路由用同一组闭包，所以配置热更新、模板库重载对两侧同时生效。
 */
export function createOptimizeTool(deps: OptimizeDeps): ToolDefinition {
  return defineTool({
    name: OPTIMIZE_TOOL_NAME,
    description: OPTIMIZE_TOOL_DESCRIPTION,
    parameters: OPTIMIZE_PARAMETERS,
    output: {
      schema: OPTIMIZE_OUTPUT_SCHEMA,
      render: (_args, value) => renderOptimizeTool(value),
    },
    // 声明并发安全即承诺转发 exec.signal：runOptimizeTool 会把取消传到模型调用。
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      try {
        return await runOptimizeTool(deps, args, exec.signal)
      } catch (error) {
        // 只换失败形态，不换错误码：宿主工具层据此呈现结构化错误。
        if (error instanceof ToolFailure) throw new HarnessError(error.message, error.code)
        // 规格 §7.1 要求失败一律带 code；意外异常兜成 E_INTERNAL，
        // messageOf 只取 message，不会把堆栈带进模型可见文本。
        throw new HarnessError(messageOf(error), 'E_INTERNAL')
      }
    },
  })
}
