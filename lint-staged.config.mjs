// 只处理暂存文件：先让 oxlint 自动修可修项，再用 prettier 收口格式，
// 保证进仓库的内容同时满足 lint 与 format:check 两条判据。
//
// Markdown 单列一条，直接复用 `scripts/format-md.mjs` 这个入口：`.prettierignore`
// 排除了 `*.md`，上面那条 prettier 规则不覆盖它；lint-staged 会把暂存文件当 argv
// 传进来，脚本默认就是 `--write` 这些文件。这样标记与 `format:md` 共用同一套
// prettier 参数，不会出现「钩子排一种、verify 排另一种」。
export default {
  '*.{ts,tsx,mjs}': ['oxlint --fix', 'prettier --write'],
  '*.{json,yml,yaml}': ['prettier --write'],
  '*.md': ['node scripts/format-md.mjs'],
}
