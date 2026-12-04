/**
 * 插件配置的规范默认值。
 *
 * 这里单独保存一份纯数据默认值，供三处共用：schemastery 的 `.default()`、
 * 契约探针对 `new Config({})` 的核对、以及单元测试。三处共用同一常量，
 * 避免默认值在设置页与探针之间漂移。
 */

/** 七项配置的 TypeScript 形状。 */
export interface PromptOptimizerConfig {
  /** 新建优化组时预选的模板 id。 */
  readonly defaultTemplateId: string
  /** 用户模板目录；`~` 由服务端在读取时展开。 */
  readonly templateDir: string
  /** 单次优化的草稿长度上限（字符）。 */
  readonly maxInputChars: number
  /** 是否默认使用 SSE 流式返回。 */
  readonly stream: boolean
  /** 固定模型选择；null 表示跟随 `agentDefaultModel`。 */
  readonly modelOverride: string | null
  /** 「开始优化」的默认倒计时秒数。 */
  readonly countdownSeconds: number
  /** 打开卡片后是否自动开始倒计时。 */
  readonly autoStart: boolean
}

/** 规范默认值；与规格 03-data-model.md 的默认值表一致。 */
export const CONFIG_DEFAULTS: PromptOptimizerConfig = {
  defaultTemplateId: 'user-basic',
  templateDir: '~/.dsh/prompt-optimizer/templates',
  maxInputChars: 20000,
  stream: true,
  modelOverride: null,
  countdownSeconds: 5,
  autoStart: true,
}

/** 配置项顺序；设置页按此顺序渲染，探针证据也按此顺序输出。 */
export const CONFIG_KEYS: readonly (keyof PromptOptimizerConfig)[] = [
  'defaultTemplateId',
  'templateDir',
  'maxInputChars',
  'stream',
  'modelOverride',
  'countdownSeconds',
  'autoStart',
]
