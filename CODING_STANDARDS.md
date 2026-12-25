# 编码与评审标准（判断类）

本文件供**评审阶段**读取，只收机器检查覆盖不了的**判断类**规则。能由脚本判定的规则不写在这里——它们在仓库门禁里，跑 `pnpm run verify:full` 即可覆盖（步骤与顺序以 `package.json` 的 `verify` 为准）。

通用编码准则与门禁细节见 `CONTRIBUTING.md`；本文件只补充机器检查覆盖不了的判断项。

## 评审要守的判断项

- **遵循既有分层与风格**：新代码贴合周边模块的职责边界（`src/server` 服务端、`src/client` 浏览器侧、`src/shared` 共用契约），不为一事引入新模式；模式变更只在规格要求时发生。
- **术语一致**：标识符、议题与测试名一律取自根目录 `GLOSSARY.md`，不另造同义说法。
- **规格是活文档**：行为或接口变了要回写 `docs/spec/` 对应篇目；路径一致性由 `check-spec-paths` 兜底，语义一致性由评审把关。
- **外科手术式修改**：只改与目标相关的行；顺手重构另开提交。
- **冲突显性化**：发现规格、代码、测试相互矛盾时，报告并列证据，不折中掩盖。
- **失败要显性**：不吞异常、不用空 catch 兜底，错误路径要有可观察结果。
- **选择器优先 data-\*，不断言文案**：测试要找某个交互元素时，用稳定的结构标记（如 `data-dsh-po-action`、`data-dsh-po-entry`、`data-dsh-po-backdrop`），不要靠 `textContent === 文案` 或 `getByRole({name})` 定位。文案会随产品改词、随语言切换而变，删掉一个按钮后按文案查找会静默返回 `undefined`，`?.click()` 一跳过，用例就从「测了」退化成「没测但仍绿」（#58 的 `findButton('action.close')` 即此）。只有在被测对象本身就是「用户看到的文案」时才断言文本。宿主界面探针里改用类名定位（`.dsh-po-xxx`）同样不行：改一个 BEM 修饰符就会让证据指向空气，而失败只报「找不到」。这一条已机械化——`scripts/check-probe-selectors.mjs` 扫描 `scripts/ui-*.mjs` 的 `locator` / `querySelector` / `waitForSelector` 字符串实参，命中 `.dsh-po-` 即判失败；同时扫描 `test/*.test.ts` 的 `findButton` / `findButtonIn` / `clickLabel`，传 `action.*` / `history.*` / `iterate.*` 文案键即判失败，动作按钮统一 `findAction` / `clickAction`。唯一例外是 `#dsh-po-config-*` 这类 id：它是 `<label htmlFor>` 的绑定目标，改名必须是显式改动，不会静默失配。
- **探针观测值必须从现场读**：探针写进证据的字段（如 `open`、`locked`、可见性、几何值）必须直接读当前 DOM、计算样式或接口响应，不得在采集函数里回填期望常量。回到常量等于把「验过了」写成事实：DOM 变了证据也不会变红，断言对着写死的值永远通过。样式类名不可读时读计算样式或锚点属性，仍读不到就明确记 `null` 并让判定侧暴露，不要猜。
- **测试区分度**：新增或修改的测试必须能区分它声称覆盖的生产改动——回退该改动（注释掉新增分支/字段）后，对应测试应转红；回退后仍绿说明该用例只测了既有行为，需改断言入口或补用例。属判断项，由评审人看 diff 判定；「文案键被删了调用点」这一子类已由 `check-locale-keys` 的死键检查机械化兜底，其余仍需人看。红验用 `node scripts/mutate.mjs --file <path> --find <原文> --replace <新文> --cmd <命令>`（`mutate.mjs` 行见 `CONTRIBUTING.md`「门禁脚本」表），不要手工 `cp` 备份 + `git show` 覆盖——替换未命中时它会直接失败，不会给出「测试没抓住」的假结论。**「恒真 CSS 断言」不算覆盖**：断言某个在元素类型上恒真的 CSS 值（例如对 flex 容器断言 `grid-template-columns === 'none'`、对普通块断言 `display: block` 的默认值）在回退改动后仍然通过，它测不到布局。几何断言必须读 `getBoundingClientRect` 或锚点的声明值/计算值中真正随改动变化的那一个，并在评审报告里写明它为何会随回退转红。
- **git 子进程与夹具隔离**：新增或修改的脚本若调用 git，必须走 `scripts/check-lib.mjs` 的 `gitEnv`/`gitAt`/`gitResult`/`gitOutput`/`gitQuiet`，不得直接 `spawnSync('git')` 继承环境——钩子里的 `GIT_DIR`/`GIT_WORK_TREE` 会压过 `cwd`，夹具提交会落到真实仓库（2026-12-21 两次污染真实分支）。夹具必须放系统临时目录、git 失败必须抛错（不静默忽略）、`init` 后必须断言 `--show-toplevel` 等于夹具目录。
- **确定逻辑优先**：能从确定输入推出的用确定逻辑，只在真正需要判断处引入模型调用。

## 不写在这里

- 任何可用脚本判定的规则（格式、导入形状、文件落位、命名正则）→ 进 `lint` / `probe:quality` / CI。
- 提交信息格式与粒度 → 见 `AGENTS.md`「质量门」。
