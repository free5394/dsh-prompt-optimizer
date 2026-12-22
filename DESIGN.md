# DESIGN.md — 提示词优化设置页与卡片视觉口径

> 状态：v1（2026-12-23，页面布局与视觉重设计）
> 作用：本次重设计的视觉决定单一口径。规格行为仍以 `docs/spec/06-ui.md` 为准，本文件只沉淀视觉层。
> 宿主基线：DeepSeek Harness 0.3.0-rc.4（本机主题包与基础组件 CSS 静态核对值）。

## 1. 原生 token 真值

| 项            | 真值                                                                                                                              | 备注                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 层次底色      | 浅色下 `--dsw-alias-bg-layer-1/2/3` 全是纯白；下沉面用 `--dsw-alias-bg-module-platform`（浅色 #f5f6f7）                           | 浅色主题不做「白上白」层级                                                         |
| 阴影          | `--dsw-elevation-panel` / `--dsw-elevation-prominent`                                                                             | 两者均自带 0.5px 描边；主卡与模态不再叠自己的 border                               |
| 边框          | `--dsw-alias-border-l1/l2/l3/l4`（浅色 .04/.10/.12/.16）                                                                          | 可编辑结果框静止态 l2、hover l3，禁止用 business 色做常驻边                        |
| 主按钮        | `--dsw-alias-button-primary-fill` / `--dsw-alias-button-primary-hover` / `--dsw-alias-label-primary-foreground`                   | 墨色反相：浅色深色主按钮、深色浅色主按钮；蓝色只留给焦点环、运行点、链接与业务状态 |
| 错误色        | `--dsw-alias-state-error-primary`                                                                                                 | `--dsw-alias-label-error` 在 0.3.0-rc.4 不存在                                     |
| 圆角刻度      | `--dsw-radius-xs` 4、`--dsw-radius-sm` 8、`--dsw-radius-md` 12、`--dsw-radius-lg` 16、`--dsw-radius-xl` 20、`--dsw-radius-2xl` 28 | 主卡 r20、模态 r28                                                                 |
| 字体/字号刻度 | 11（计数/状态）/ 12（meta）/ 13（正文）/ 14（区标题）/ 16（模态标题）                                                             | 11 只给计数与状态                                                                  |
| 原生设置输入  | 高 34px、0.5px border-l4、r8、13px                                                                                                | 设置卡 r16、单列、0.5px 分隔                                                       |
| 焦点环        | `--dsw-focus-ring-width` 2px，`:focus-visible` 缺省 business-primary                                                              | 设置页 `:is(input, select):focus-visible` 统一                                     |

## 2. 设计决定

1. **栅格**：全部 4 的倍数——4 / 8 / 12 / 16 / 20 / 24；去掉 5、6、9、10、14 这类零头。
2. **字号**：收敛到 11 / 12 / 13 / 14 / 16 五档。
3. **圆角**：控件 r8、输入 r12、设置卡与模板带 r12、主卡 r20、模态面板 r28；同一类元素只用一个值。
4. **层次**：浅色主题用 `--dsw-alias-bg-module-platform` 做下沉面；卡片本体 `--dsw-alias-bg-layer-2` + `--dsw-elevation-prominent`，不再自己叠 border。
5. **主色**：主按钮走墨色反相 token；business 色只留给 focus-visible 环、运行点、链接、业务状态，不做正文框常驻边与版本 chip 选中底。
6. **层级语义**：每相位只有一个主按钮（READY/ERROR 是「开始优化」，DONE 是「继续优化」，RUNNING/STOPPING 没有）；不可折叠的区域不画箭头；可折叠区用 16px 线性 chevron 取代字符 `▸`；三区标题字号、字重、左缘一致，meta 只做辅助。
7. **字号实际落位**：11 / 12 / 13 / 14 / 16 五档用于计数与状态、meta、控件与短行、区标题、模态标题；三区正文与结果编辑框沿用既有口径 `12.5px` / `line-height: 1.7`（06-ui §8），未并入 13px，属本次计划未列明具体替换规则的遗留项。

## 3. 与计划原文的偏差说明

- 计划 B 段按「4 个字段 + `stream` 开关」写，但基线 `9989b57` 已随 #104 移除流式输出设置项，现配置只有 `defaultTemplateId` / `templateDir` / `maxInputChars` 三个字段；本次按现状三字段落地，未恢复 `stream` 字段与开关。
- 未新增「结果/原文」分段胶囊（计划明确不做）。
- 计划 C5 字面写「保留 copyVariant 参数、由调用方传 secondary」；实现直接把复制按钮固定为次按钮、删去该参数并同步单测。行为等价且更简单，记录为取舍。
- 历史区为实现标题与另两区同一左缘，改为透明底、组容器无缩进；06-ui §8 已同步为「下沉面/模板带取 bg-module-platform，历史区透明」。
- 字号台账：11 / 12 / 13 / 14 / 16 五档之外仍有两处档外值——模板条副标 11.5px、设置页标题 15px（沿用重设计前取值，计划未指定替换值）；正文 12.5px 沿用 06-ui §8 既有口径。三项登记为遗留，待后续统一。
