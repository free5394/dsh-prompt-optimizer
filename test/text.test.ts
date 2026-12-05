import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { byteCount, charCount, normalizeDraftText } from '../src/shared/text.ts'

describe('charCount / byteCount', () => {
  it('按 Unicode 码点计数：代理对只算 1 个字符', () => {
    assert.equal(charCount('a😀'), 2)
  })

  it('UTF-8 字节数：中文 3 字节、ASCII 1 字节', () => {
    assert.equal(byteCount('中'), 3)
    assert.equal(byteCount('ab'), 2)
  })

  it('空串两种计数都是 0', () => {
    assert.equal(charCount(''), 0)
    assert.equal(byteCount(''), 0)
  })
})

describe('normalizeDraftText', () => {
  it('把 CRLF 统一成 LF', () => {
    assert.equal(normalizeDraftText('第一行\r\n第二行'), '第一行\n第二行')
  })

  it('压平段落之间的空行（Lexical innerText 的形态）', () => {
    assert.equal(normalizeDraftText('第一行\n\n第二行\n\n\n第三行'), '第一行\n第二行\n第三行')
  })

  it('去掉行尾空白', () => {
    assert.equal(normalizeDraftText('第一行   \n第二行\t'), '第一行\n第二行')
  })

  it('空草稿的 "\\n" 归一为空串', () => {
    assert.equal(normalizeDraftText('\n'), '')
    assert.equal(normalizeDraftText('\r\n\r\n'), '')
  })

  it('保留行内空白，只裁首尾', () => {
    assert.equal(normalizeDraftText('  帮我  写一封邮件  '), '帮我  写一封邮件')
  })

  it('空串与仅空白等价', () => {
    assert.equal(normalizeDraftText(''), normalizeDraftText(' \n\t '))
  })
})
