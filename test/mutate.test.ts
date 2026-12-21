/**
 * `scripts/mutate.mjs` 的纯函数口径：变异助手存在的唯一理由是「变异没生效不能伪装成
 * 变异成功」，所以这里只固化两件事——命中计数准不准、第 N 次替换是不是真的只改那一处。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { countOf, replaceNth } from '../scripts/mutate.mjs'

test('countOf 数的是不重叠的字面量命中', () => {
  assert.equal(countOf('aaa', 'a'), 3)
  assert.equal(countOf('aaa', 'aa'), 1, '不重叠：aa 在 aaa 里只出现一次')
  assert.equal(countOf('abcabc', 'abc'), 2)
  assert.equal(countOf('abc', 'x'), 0)
  assert.equal(countOf('abc', ''), 0, '空串不算命中——否则任何文件都会被判成命中无限次')
})

test('countOf 把 $ ( ) 当普通字符，不当正则', () => {
  assert.equal(countOf('a$b(c)', '$b('), 1)
  assert.equal(countOf('x.y.z', '.'), 2)
})

test('replaceNth 只替换第 N 次命中，其余原样保留', () => {
  const text = 'x = 1; y = 1; z = 1;'
  assert.equal(replaceNth(text, '1', '9', 1), 'x = 9; y = 1; z = 1;')
  assert.equal(replaceNth(text, '1', '9', 2), 'x = 1; y = 9; z = 1;')
  assert.equal(replaceNth(text, '1', '9', 3), 'x = 1; y = 1; z = 9;')
})

test('replaceNth 在越界时原样返回（由调用方负责报错）', () => {
  assert.equal(replaceNth('abc', 'b', 'x', 2), 'abc')
})

test('replaceNth 的替换文本不参与后续匹配（避免自我扩散）', () => {
  // 把 a 换成 aa：若实现边替换边扫描，同一个位置会被反复命中。
  assert.equal(replaceNth('aba', 'a', 'aa', 2), 'abaa')
})
