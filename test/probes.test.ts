/**
 * 共享探针工具与配置默认值的单元测试。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { CONFIG_DEFAULTS, CONFIG_KEYS } from '../src/shared/config.ts'
import {
  describeDraft,
  draftsMatch,
  probeResult,
  PROBE_TITLES,
  summarizeProbes,
} from '../src/shared/probes.ts'

describe('probeResult', () => {
  it('缺省标题取 PROBE_TITLES', () => {
    const result = probeResult('llm.stream', 'pass', '证据')
    assert.equal(result.title, PROBE_TITLES['llm.stream'])
    assert.equal(result.status, 'pass')
  })

  it('允许覆盖标题', () => {
    assert.equal(probeResult('llm.stream', 'fail', '证据', '自定义').title, '自定义')
  })
})

describe('summarizeProbes', () => {
  it('按状态计数', () => {
    const summary = summarizeProbes([
      probeResult('llm.stream', 'pass', ''),
      probeResult('llm.stream', 'pass', ''),
      probeResult('llm.stream', 'fail', ''),
      probeResult('llm.stream', 'unknown', ''),
      probeResult('llm.stream', 'skipped', ''),
    ])
    assert.deepEqual(summary, { pass: 2, fail: 1, unknown: 1, skipped: 1 })
  })
})

describe('draftsMatch', () => {
  it('逐字符一致才为真', () => {
    assert.equal(draftsMatch({ draft: '第一行\n第二行\n', composerValue: '第一行\n第二行\n' }), true)
  })

  it('末尾换行不同即不一致', () => {
    assert.equal(draftsMatch({ draft: '第一行\n', composerValue: '第一行' }), false)
  })

  it('textarea 缺失时判为不一致', () => {
    assert.equal(draftsMatch({ draft: '', composerValue: null }), false)
  })
})

describe('describeDraft', () => {
  it('区分空草稿、纯空白与普通草稿', () => {
    assert.equal(describeDraft(''), '空草稿')
    assert.equal(describeDraft('  \n '), '4 字符（全为空白）')
    assert.equal(describeDraft('a\nb'), '3 字符 / 2 行')
  })
})

describe('CONFIG_DEFAULTS', () => {
  it('七项默认值与规格一致', () => {
    assert.deepEqual(CONFIG_KEYS, [
      'defaultTemplateId',
      'templateDir',
      'maxInputChars',
      'stream',
      'modelOverride',
      'countdownSeconds',
      'autoStart',
    ])
    assert.deepEqual(CONFIG_DEFAULTS, {
      defaultTemplateId: 'user-basic',
      templateDir: '~/.dsh/prompt-optimizer/templates',
      maxInputChars: 20_000,
      stream: true,
      modelOverride: null,
      countdownSeconds: 5,
      autoStart: true,
    })
  })
})
