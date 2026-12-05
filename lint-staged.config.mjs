// 只处理暂存文件：先让 oxlint 自动修可修项，再用 prettier 收口格式，
// 保证进仓库的内容同时满足 lint 与 format:check 两条判据。
//
// Markdown 单列一条：`.prettierignore` 里排除了 `*.md`，所以上面那条规则不覆盖它；
// 而 `pnpm run format:md` 是全仓写入，不适合挂在提交钩子上。这里用同一个自包含
// 忽略清单按文件收口，参数与 `format:md` 保持一致，避免两条命令排出两种结果。
const markdownArgs = [
  '--ignore-path .prettierignore.md',
  '--prose-wrap preserve',
  '--embedded-language-formatting off',
].join(' ')

export default {
  '*.{ts,tsx,mjs}': ['oxlint --fix', 'prettier --write'],
  '*.{json,yml,yaml}': ['prettier --write'],
  '*.md': [`prettier --write ${markdownArgs}`],
}
