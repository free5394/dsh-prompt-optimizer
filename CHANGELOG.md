# Changelog

本文件记录用户可见的变更。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

只记录用户可见的新增、变更、移除、修复与安全口径；格式化、内部重构、测试与门禁调整不在此列。

## [Unreleased]

### 新增

- `README.md`：补齐产品简介、环境要求、安装步骤、3 个设置项说明、最短使用流程、常见报错排查与文档导航。
- `SECURITY.md`：对外说明信任边界、提示词注入防护与漏洞上报渠道。

### 安全

- 用户自定义模板在 `system` 消息中引用用户变量（`originalPrompt`、`direction`、`lastOptimizedPrompt`、`iterateInput`）时，加载期整份跳过并逐条列出原因，不再允许在系统指令中插值用户可控文本。

## [0.1.0]

当前 `package.json` 版本，尚未发布到 npm，尚无发布标签与发布日期；以本地目录方式安装到 DSH profile。

### 新增

- 输入框工具栏「优化提示词」按钮与浮层卡片：读取草稿快照，模板就绪后自动开始一次优化，流式显示结果，运行中可停止。
- 上下对照与就地编辑：原始提示词只读折叠展示，当前选中版本可在结果区编辑（仅内存，不改变版本号）。
- 版本链与历史优化：每个优化组内版本号递增；历史优化组默认折叠、只读，可恢复为当前。
- 继续优化：在继续优化设置界面选择迭代模板并填写优化方向（1–500 字符），在当前优化组内追加新版本。
- 结果动作：复制当前选中版本、替换回输入框（草稿变化时先确认；宿主不支持写回时降级为复制加手动粘贴）。
- 7 个内置模板：用户提示词 3 个（`user-basic`、`user-pro`、`user-plan`）、系统提示词 3 个（`system-basic`、`system-format`、`system-analytical`）、通用迭代模板 1 个（`iterate-general`）。
- 用户模板目录：读取目录顶层 `*.json`，不递归、跳过符号链接与非普通文件；加载失败的模板逐条提示原因。
- 3 个设置项：默认模板 `defaultTemplateId`（默认 `user-basic`）、用户模板目录 `templateDir`（默认 `~/.dsh/prompt-optimizer/templates`）、输入上限 `maxInputChars`（默认 `20000`）。
- 模型工具 `optimize_prompt`，与卡片共用同一模板库与模型调用实现。
- 7 个错误码：`E_AUTH`、`E_BAD_REQUEST`、`E_TOO_LONG`、`E_NO_MODEL`、`E_MODEL_FAILED`、`E_ABORTED`（内部取消信号）、`E_INTERNAL`；其中 `E_MODEL_FAILED` 与 `E_INTERNAL` 可重试。

### 安全

- HTTP 路由依赖宿主 WebServer 的 `auth: 'required'` 准入，宿主鉴权不可用时返回 503，不降级。
- 提示词原文、优化结果与版本链只在内存中处理，不写入文件、不进 URL、不写日志正文；不上报遥测。
- 内置模板把用户提示词文本隔离在 `user` 消息的 `<evidence>` 块内并做 JSON 转义；模型输出按纯文本渲染，不解析 HTML/Markdown，不自动执行。
