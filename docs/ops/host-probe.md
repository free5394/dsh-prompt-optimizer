# 宿主界面探针

本文件承接从 `CONTRIBUTING.md` 拆出的宿主界面探针实操细则，仅在改前端、服务端路由/宿主契约、验收脚本或排查 `verify:ui:host` 失败时按需阅读。速查入口见 [CONTRIBUTING.md](../../CONTRIBUTING.md#宿主界面探针)。

## 一条命令

**一条命令**（worktree 里；会先检查浏览器，再依次准备 profile、启动宿主、取 token、跑 `verify:ui`，最后停宿主并 `remove` 插件）：

```pwsh
pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099
```

```bash
pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099
```

`--profile` 省略时按 worktree 目录名推导（`dsh-<后缀>` → `po-<后缀>`）；`--port` 默认 3099。脚本会先解析浏览器路径（找不到立即以退出码 2 报候选路径，不等宿主起完），再补齐 profile 的 `@deepseek-ai/dsh-web-app`（版本取 `dsh --version`，与宿主对齐）、bundles 与 `pnpm-workspace.yaml` 的 `dangerouslyAllowAllBuilds: true`，`pnpm install` 后从日志里取 token（不打印），`finally` 里停监听并带包名 `remove dsh-prompt-optimizer`（不删 profile 目录）。

排查失败时加 `--keep`：不停止宿主、不移除插件，保留现场给手工探针（带 token 的地址在 `.scratch/verify-ui-host.log`；用完自己收掉监听者并 `remove` 插件）。

## 等价的手工步骤

排查脚本失败时逐段照做，`<DIR>` 是 worktree 绝对路径：

```pwsh
dsh plugin --profile po-<worktree 后缀> add <DIR>          # 把该 profile 的安装指向本 worktree 的构建产物
dsh --profile po-<worktree 后缀> --port 3099 --no-open     # 启动宿主，token 只在横幅里出现一次
$env:DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>"; pnpm run verify:ui
```

```bash
dsh plugin --profile po-<worktree 后缀> add <DIR>          # 把该 profile 的安装指向本 worktree 的构建产物
dsh --profile po-<worktree 后缀> --port 3099 --no-open     # 启动宿主，token 只在横幅里出现一次
DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>" pnpm run verify:ui
```

端口被上一次的宿主占住（`EADDRINUSE`）时先收掉监听者，别换端口——`DSH_UI_URL` 与 PR 证据都按 3099 记：

```pwsh
Get-NetTCPConnection -LocalPort 3099 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

```bash
lsof -ti tcp:3099 -sTCP:LISTEN | xargs -r kill
```

## 哪些改动必须过 verify:ui

`scripts/ui-*.mjs` 用本机浏览器打开真实宿主页面做验收，不进发布产物，也不进 `verify`（CI 上没有宿主与浏览器）。但**改过前端、服务端路由/宿主契约、验收脚本或其判定单测的推送必须过 `verify:ui`**（完整触发面见下方 `pre-push-ui-guard.ts` 条目）：

```bash
pnpm run build
dsh plugin --profile po-<worktree 后缀> add .
dsh --profile po-<worktree 后缀> --port 3099 --no-open
DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>" pnpm run verify:ui
```

## 后台起宿主时拿不到 token

`?token=` 只在 `dsh` 的启动横幅里出现一次，横幅走 stdout，被后台任务的日志吞掉就再也拿不到。把 stdout 重定向到文件再读：

```pwsh
Start-Process -FilePath node.exe -ArgumentList '…\dsh\lib\bin.js','--profile','po-<worktree 后缀>','--port','3099','--no-open' -RedirectStandardOutput .scratch/host3099.log
Select-String -Path .scratch/host3099.log -Pattern 'token='
```

```bash
nohup dsh --profile po-<worktree 后缀> --port 3099 --no-open > .scratch/host3099.log 2>&1 &
grep -o 'http://[^ ]*token=[^ ]*' .scratch/host3099.log
```

token 由宿主的 `processLaunchToken()` 现生成、只写进横幅与 `authenticatedUrl()`，**没有配置文件可查**——不要在 `node_modules` 里搜它的来源（2026-12-08 实测白搜一轮）。前台交互 shell 里起宿主会被后续 `pre-push` 卡住，自动化一律走后台 + 重定向。

## 宿主停在 waiting for services

**宿主一直停在 `waiting for services: webServer, connection`、3099 不监听、日志里也没提缺什么**：新建的 profile 只带 `dsh-base`，没有 `@deepseek-ai/dsh-web-app`，服务等不到就永远 pending（2026-12-15 实测；日志里没有「缺 bundle」这类字样，最容易往 token、端口、构建上白查一轮）。在 profile 的 `package.json` 里补依赖与 bundle，装完重启宿主。**版本必须与 `dsh --version` 一致**（2026-12-19 实测宿主 0.3.0-rc.4：写死 `0.2.2-rc.5` 会被判与宿主不兼容，`web-runtime` 整行被禁用，stderr 报 `disabling profile plugin row "web-runtime"`，宿主同样起不来）：

```json
{
  "dependencies": {
    "@deepseek-ai/dsh-web-app": "<dsh --version 的输出>"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-prompt-optimizer"]
    }
  }
}
```

```pwsh
cd ~/.dsh/profiles/po-<worktree 后缀>; pnpm install
```

```bash
cd ~/.dsh/profiles/po-<worktree 后缀> && pnpm install
```

本机还要在同一个 profile 的 `pnpm-workspace.yaml` 写 `dangerouslyAllowAllBuilds: true`：`koffi` 的原生构建默认被拦，装不上就还是停在同一处。这一行必须**顶格**写——带前导空格会被 YAML 当成上一行标量的续行，`pnpm install` 直接报 `ERR_PNPM_INVALID_SETTING` / `invalid boolean`（2026-12-19 实测）。

## 触发面、断言与踩坑记录

- `pre-push` 的 `scripts/pre-push-ui-guard.ts` 用 `merge-base HEAD origin/main` 判改动面：命中 `src/client/**`、`src/index.ts`、`src/server/**`、`src/shared/api.ts`、`src/shared/probes.ts`、`scripts/ui-*`、`scripts/host-smoke*`、`scripts/verify-ui.ts`、`scripts/verify-ui-host.mjs`、`test/ui-probe-assert.test.ts`、`test/ui-config-assert.test.ts`、`test/ui-language-assert.test.ts`、`test/host-smoke-assert.test.ts` 任一类时，有 `DSH_UI_URL` 就跑 `verify:ui`，没有则自动跑 `pnpm run verify:ui:host`（按 worktree 推导 profile，起宿主到停宿主一步完成）；确无宿主可用时 `DSH_UI_SKIP=1` 才放行，并在 PR 描述里写明「ui-probe 未跑」及原因。服务端也算进来的原因：界面探针把 `/templates` 拦截成桩响应，只改路由/鉴权时界面全绿（0.3.0-rc.4 移除 `connection.requestRejection` 就是这样漏掉的），`host-smoke` 才直连真实路由。
- **worktree 里这条路径同样成立**：`add .` 装的就是当前 worktree 的构建产物，先 `pnpm run build` 再 `add`。profile 必须按 worktree 取名（`po-<worktree 后缀>`，例如 `po-65`），不要共用 `po-web`——共用会把上一个 worktree 的构建当成当前产物验收。跑完 `dsh plugin --profile po-<worktree 后缀> remove dsh-prompt-optimizer` 收口（不带包名会报 `ERR_PNPM_MUST_REMOVE_SOMETHING`）。
- **瞬态相位（`READY`）要先把窗口撑开再采样**：首次打开的卡片在模板清单就绪后立即自动开始（`src/client/card/use-card-run.ts` 的自动开始分支），`READY` 可能只存在几十毫秒。探针若直接打开卡片再采 `READY` 的主按钮，会拿到空数组——`verify:ui:host` 曾在真实宿主首跑时因此失败（`readyPrimaryButtons` 为 `[]`，修复提交 `190ff55`）。做法：`page.route` 拦截首次 `**/dsh-prompt-optimizer/templates` 响应并延迟约 1.5 秒再 `fulfill`，同时 `waitForSelector` 等目标锚点（如 `[data-dsh-po-card] [data-dsh-po-action="start"]`）出现，再读 `readyPrimaryButtons` 与其他相位字段。断言侧对「必采相位字段缺失/为空」判失败，而不是让空值落成跳过。
- **把「`verify:full` 全绿」当成本次工作的全部验收是错的**：`verify` 与 `verify:full` 只覆盖 `format` / `lint` / `typecheck` / `test` / `peers:check` / `build` 与门禁自检，不含真实宿主与浏览器。改过前端、服务端路由/宿主契约、验收脚本或其判定单测的推送，除 `verify:full` 外还必须跑 `verify:ui:host`（或带 `DSH_UI_URL` 的 `verify:ui`），并在 PR 描述里附上证据目录名（`.scratch/ui-probe/verify-<sha>/`）；确实无宿主可用而 `DSH_UI_SKIP=1` 放行时，在 PR 里写明「ui-probe 未跑」及原因。CI 只跑 `verify` + `probe:quality`，这条路径是真实宿主验收的唯一防线。
- `verify:ui` = `build` + `ui-optimize-probe` + `ui-probe-assert` 判定 + `ui-config-probe` + `ui-config-assert` 判定 + `ui-language-probe` + `ui-language-assert` 判定 + `host-smoke` + `host-smoke-assert` 判定。探针只负责记录证据，**退出码由断言决定**（`scripts/ui-probe-assert.ts`）：首次打开未自动开始或自动开始超过一次、三区顺序或区域头样式不统一、优化区可折叠或带交互、历史区缺失/空态不对、结果为空或结果动作行缺「复制」「替换」「继续优化」、复制/替换不一致、关闭或中止后卡片仍在、空草稿打开卡片或缺少提示语、optimize 非 200，任一成立即 1。证据写到 `.scratch/ui-probe/verify-<sha>/evidence.json`；工作树有未提交改动时目录名为 `verify-<sha>-dirty-<内容哈希前 8 位>`（哈希含 `git status --porcelain` 与相对 HEAD 的完整 diff），避免脏树证据顶着旧 HEAD 的名字被误认成当前提交的证据。
- **跨相位几何统一用相对共享锚点**：`getBoundingClientRect().top` 是视口绝对坐标，两态内容高度不同会让底部锚定的整张卡片平移（跨相位样式稳定实测：5 条 `top` 断言全正好差 90px，被误判为布局漂移）。比较前先减去 `[data-dsh-po-compare]` 的 `top`，把各节点 `top` 折算成相对 compare 顶的偏移，并固定视口与滚动位置；`left`/`width` 严格相等，折算后的 `top` 容差 ≤0.5px。做法见 `scripts/ui-optimize-probe.mjs` 的 `readCrossPhaseFrame()`。
- 设置页由 `scripts/ui-config-assert.ts` 判定（06 §11 控件形态）：配置区没渲染、字段数不是 3 个、仍出现「指定模型」或「流式输出」字段/文案/控件（含已移除的流式输出字段与 toggle 开关形态字段）、默认模板退回 `<input>`、下拉缺「用户提示词/系统提示词」分组或分组顺序与卡片不一致、下拉混入 `iterate-*`、唯一的数字字段不是数字输入框（`input[type=number]` 数不等于 1，或出现 `input[type=range]`）、`maxInputChars` 越界仍能保存、保存后没有回写输入上限，任一成立即 1。证据写到同一目录的 `config-evidence.json`。**只记录不判定等于没验**——这条断言是补上「设置页控件形态改回文本框而门禁全绿」的缺口。
- 语言切换由 `scripts/ui-language-probe.mjs` + `scripts/ui-language-assert.ts` 判定（AC-27、08 §4 第 8 条）：入口按钮随宿主语言即时切换 aria-label；已打开卡片在宿主切语言后仍保持挂载时整卡语言（文案、模板名与继续优化设置都不重渲染）；关设置后卡片仍在，关卡片重开才全界面英文、模板名英文；切回中文后入口复原。任一不成立即 1。证据写到同一目录的 `language-evidence.json` 与 `language-en-open.png`、`language-en-reopened.png`。卡片是 modal，backdrop 盖住整页，只能用 DOM 点宿主账号菜单打开设置；设置对话框的 backdrop 在卡片之上，用对话框自己的关闭按钮关设置（不用 Escape，Card 的全局 Escape 会顺带关卡片）。
- 真实宿主接口由 `scripts/host-smoke.mjs` + `scripts/host-smoke-assert.ts` 判定（纯 HTTP，不起浏览器）：未带会话访问 `/dsh-prompt-optimizer/templates` 与 `/dsh-prompt-optimizer/probe` 都应 401；用启动地址的 `?token=` 换会话 cookie 后，`/templates` 应 200 且 `templates.length > 0`（内置模板真的读得到），`/probe` 应 200 且 `webServer.register`、`connection.admit`、`llm.stream`、`agentDefaultModel.currentSelection`、`tools.register`、`schemastery.Config` 为 pass、`llmModels` 允许 fail，任一不成立即 1。证据写到同一目录的 `host-smoke-evidence.json`。**为什么需要它**：两条界面探针都会把 `/templates` 拦截成桩响应，真实路由 503 时界面照样全绿。

## 手工逐项验收

```bash
node scripts/ui-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
node scripts/ui-config-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
node scripts/ui-language-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
```

- 浏览器路径按 `EDGE_PATH` → 常见 Microsoft Edge 安装位置 → Playwright 默认缓存里的 Chromium（`PLAYWRIGHT_BROWSERS_PATH` 可覆盖缓存根）解析，找不到时脚本以退出码 2 列出候选路径；换 Chrome 或缓存不在默认位置时把 `EDGE_PATH` 指向其可执行文件。
- **容器 / 无 Edge 的机器**上，只要 Playwright 缓存（如 `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`）存在，脚本会自动发现；仍找不到时再用 `EDGE_PATH` 指定，例如 `EDGE_PATH=/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099`。
- 宿主文案集中在脚本顶部的 `TEXT` 表；宿主改文案后用 `--text=<键>=<值>` 覆盖，`--text=<值>` 单独覆盖「继续」。
- 证据写到 `outDir` 下的 `evidence.json`（或 `config-evidence.json`、`language-evidence.json`、`host-smoke-evidence.json`）与截图，只读操作，不改宿主数据。
- `ui-probe` 覆盖卡片五态、原始提示词展开、错误分支、焦点陷阱与卡片/输入区重叠；`ui-config-probe` 覆盖配置表单字段、越界拒绝与保存，其证据由 `ui-config-assert` 判定控件形态（06 §11）；`ui-language-probe` 覆盖宿主语言切换与卡片挂载语言快照（AC-27、08 §4 第 8 条）。
- `UI_PROBE_REAL_MODEL=1` 关闭 optimize 的 mock SSE，走宿主真实模型联调（`ui-optimize-probe` 与 `ui-probe` 都认）；不设时默认打桩。真实模型慢且结果不确定，`verify:ui` 默认不打桩会超时/断言不稳，所以只在手工联调时设。
