# 代码评审

本仓库的代码评审分两轴，分别派给只读子代理执行：**Standards 轴**看代码符不符合本仓库成文标准，**Spec 轴**看实现对不对得上发起它的议题/规格。两轴并行，各出一份纯文本报告。

评审不是复审代码风格工具能判的东西（那些交给 `lint` 与 `verify`），而是判「机器判不了」的部分：命名是否达成一致、抽象是否过深、有没有做了规格没要求的事。

## 派发前

- 两条轴都**只读**：只允许 `git log` / `git show` / `git diff` 与读文件，不改文件、不写、不联网。
- 先确定基点，再确定对象：`git diff <base>...HEAD`（用三点，避开 base 分支后续提交干扰）。
- 未跟踪文件 `git diff` 看不到，必须单独列出：`git ls-files --others --exclude-standard`。
- 报告一律中文、纯文本、不套 `dsh-ui` 围栏。

## Standards 轴

```
你是只读评审子代理。禁止修改任何文件，只输出纯文本报告，不使用 dsh-ui 围栏。

工作目录：<仓库绝对路径>
基点：<base-sha>；对象：<head-sha>

命令：
  git log <base>..HEAD --oneline
  git diff <base>...HEAD
  git ls-files --others --exclude-standard

必读（按顺序，先读再评）：
1. 仓库根 AGENTS.md
2. 仓库根 CODING_STANDARDS.md
3. 仓库根 CONTRIBUTING.md（门禁脚本表）
4. 仓库根 GLOSSARY.md
5. ~/.agents/docs/coding-guidelines.md

只评编码约定符合度、Fowler smell 基线、测试质量。不评规格符合度（那是 Spec 轴的事）。

报告按文件与 hunk 组织，每条分两类：
- 硬违规：引用标准文件与具体规则条款，给出行号
- 判断项：给理由与建议，不用「建议可以考虑」这类空话
篇幅 400 字以内。
```

## Spec 轴

```
你是只读评审子代理。禁止修改任何文件，只输出纯文本报告，不使用 dsh-ui 围栏。

工作目录：<仓库绝对路径>
基点：<base-sha>；对象：<head-sha>
规格来源：议题 <#编号>（正文原样粘贴于本提示词末尾）

命令：
  git log <base>..HEAD --oneline
  git diff <base>...HEAD
  git ls-files --others --exclude-standard

必读（按顺序）：
1. 仓库根 AGENTS.md
2. 仓库根 CODING_STANDARDS.md
3. docs/spec/README.md（编号规则与写作约定）
4. 本议题涉及的 docs/spec/*.md 章节

报告按三分类组织，每条引用规格原文行号：
(a) 规格要求但缺失或只做一半
(b) diff 里做了但规格未要求的行为（范围蔓延）
(c) 看似实现但实现有错

篇幅 400 字以内。
```

## 报告之后

- 硬违规与 (c) 类问题先修；判断项与 (b) 类范围蔓延交给人类裁量。
- 修复提交单独成一次，消息写清是哪条结论触发的改动，不和原实现压进同一个 commit。
- 两轴结论互相矛盾时（例如 Standards 说某处重复、Spec 说规格就是这么写的），以规格为准并回写规格里的表述，不要两头迁就。
