// 只处理暂存文件：先让 oxlint 自动修可修项，再用 prettier 收口格式，
// 保证进仓库的内容同时满足 lint 与 format:check 两条判据。
export default {
  '*.{ts,tsx,mjs}': ['oxlint --fix', 'prettier --write'],
  '*.{json,yml,yaml}': ['prettier --write'],
}
