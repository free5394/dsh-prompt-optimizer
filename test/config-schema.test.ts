/**
 * 服务端配置 schema 单测：只声明三项配置，旧配置键在读取时被忽略。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Config, readConfig } from '../src/server/confige-schema.ts'
import { CONFIG_DEFAULTS } from '../src/shared/config.ts'

describe('服务端 Config schema', () => {
  it('只声明三项配置', () => {
    assert.deepEqual(Object.keys(Config.dict ?? {}).sort(), [
      'defaultTemplateId',
      'maxInputChars',
      'templateDir',
    ])
  })

  it('旧配置键在读取时被忽略且不报错', () => {
    const legacy = {
      ...CONFIG_DEFAULTS,
      templateDir: '~/legacy-templates',
      countdownSeconds: 5,
      stream: false,
    }
    const resolved = readConfig(new Config(legacy))

    assert.deepEqual(resolved, { ...CONFIG_DEFAULTS, templateDir: '~/legacy-templates' })
    assert.equal('countdownSeconds' in resolved, false)
    assert.equal('stream' in resolved, false)
  })

  it('maxInputChars 越界或非整数时由 schemastery 拒绝', () => {
    for (const invalid of [999, 200_001, 1000.5]) {
      assert.throws(() => new Config({ ...CONFIG_DEFAULTS, maxInputChars: invalid }))
    }
  })
})
