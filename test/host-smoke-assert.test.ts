/**
 * `host-smoke-assert` 的判定口径单测：一条全部成立的接口证据判 PASS；未登录未拒绝、
 * 模板接口非 200、模板为空、探针项非 pass、缺失或解析失败，任一都要给出对应失败原因。
 * 这里不碰真实宿主，也不起浏览器。
 *
 * 夹具只留判定真正读取的字段——采集了却不判的字段等于没验，留着只会让夹具漂移。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  evaluateHostSmokeEvidence,
  type HostSmokeEvidence,
  type HostSmokeProbeItem,
} from '../scripts/host-smoke-assert.ts'

/** 真实宿主（0.3.0-rc.4）验收时的探针结果：只有 llmModels 允许 fail。 */
function passEvidence(): HostSmokeEvidence {
  return {
    unauthTemplatesStatus: 401,
    unauthProbeStatus: 401,
    unauthModelsStatus: 401,
    sessionCookie: true,
    templatesStatus: 200,
    templatesCount: 7,
    templatesError: null,
    modelsStatus: 200,
    modelsProvidersCount: 1,
    modelsFailuresCount: 0,
    modelsError: null,
    probeStatus: 200,
    probes: [
      { id: 'webServer.register', status: 'pass' },
      { id: 'connection.admit', status: 'pass' },
      { id: 'llm.stream', status: 'pass' },
      { id: 'llmModels', status: 'fail' },
      { id: 'agentDefaultModel.currentSelection', status: 'pass' },
      { id: 'tools.register', status: 'pass' },
      { id: 'schemastery.Config', status: 'pass' },
    ],
    probeError: null,
    fatalError: null,
  }
}

/** 在通过夹具上改一条探针项的状态；不存在时追加。 */
function withProbe(id: string, status: string | undefined): HostSmokeProbeItem[] {
  const probes = (passEvidence().probes ?? []).map((one) =>
    one.id === id ? { ...one, status } : one,
  )
  return probes.some((one) => one.id === id) ? probes : [...probes, { id, status }]
}

function expectFail(evidence: HostSmokeEvidence, ...needles: string[]): void {
  const result = evaluateHostSmokeEvidence(evidence)
  assert.equal(result.ok, false)
  for (const needle of needles) assert.ok(result.failures.some((one) => one.includes(needle)))
}

test('全部成立的接口证据判 PASS（llmModels 允许 fail）', () => {
  const result = evaluateHostSmokeEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('llmModels 为 pass 同样通过', () => {
  const result = evaluateHostSmokeEvidence({
    ...passEvidence(),
    probes: withProbe('llmModels', 'pass'),
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('未带会话访问模板接口未被拒绝 → 失败', () => {
  expectFail({ ...passEvidence(), unauthTemplatesStatus: 200 }, '未带会话', '模板接口', '401')
})

test('未带会话访问模型清单接口未被拒绝 → 失败', () => {
  expectFail({ ...passEvidence(), unauthModelsStatus: 200 }, '未带会话', '模型清单', '401')
})

test('带会话访问模型清单非 200 → 失败', () => {
  expectFail(
    { ...passEvidence(), modelsStatus: 404, modelsProvidersCount: null },
    '模型清单接口应 200',
    '404',
  )
})

test('模型清单响应缺 providers 数组 → 失败', () => {
  expectFail({ ...passEvidence(), modelsProvidersCount: null }, 'providers')
})

test('模型清单响应缺 failures 数组 → 失败', () => {
  expectFail({ ...passEvidence(), modelsFailuresCount: null }, 'failures')
})

test('模型清单响应解析失败 → 失败', () => {
  expectFail({ ...passEvidence(), modelsError: '200 响应不是 JSON' }, '模型清单接口响应无法解析')
})

test('未带会话访问探针接口未被拒绝 → 失败', () => {
  expectFail({ ...passEvidence(), unauthProbeStatus: 303 }, '未带会话', '探针接口', '401')
})

test('启动令牌没有换到会话 cookie → 失败', () => {
  expectFail({ ...passEvidence(), sessionCookie: false }, 'cookie')
})

test('模板接口 503（鉴权契约失效的故障形态）→ 失败', () => {
  expectFail(
    { ...passEvidence(), templatesStatus: 503, templatesCount: null },
    '模板接口应 200',
    '503',
  )
})

test('带会话访问模板接口仍被拒（cookie 无效）→ 失败', () => {
  expectFail(
    { ...passEvidence(), templatesStatus: 401, templatesCount: null },
    '模板接口应 200',
    '401',
    'templates 为空',
  )
})

test('模板接口 templates 为空 → 失败', () => {
  expectFail({ ...passEvidence(), templatesCount: 0 }, 'templates 为空')
})

test('模板接口 200 但响应不是 JSON → 失败', () => {
  expectFail(
    { ...passEvidence(), templatesCount: null, templatesError: '200 响应不是 JSON：Unexpected' },
    '无法解析',
  )
})

test('探针接口非 200 → 失败', () => {
  expectFail({ ...passEvidence(), probeStatus: 503, probes: null }, '探针接口应 200', '503')
})

test('探针接口 200 但响应不是 JSON → 失败', () => {
  expectFail(
    { ...passEvidence(), probes: null, probeError: '200 响应不是 JSON：Unexpected' },
    '探针接口响应无法解析',
  )
})

test('探针接口响应缺少 probes 数组 → 失败', () => {
  expectFail({ ...passEvidence(), probes: null }, '缺少 probes 数组')
})

test('connection.admit 非 pass → 失败', () => {
  expectFail(
    { ...passEvidence(), probes: withProbe('connection.admit', 'fail') },
    'connection.admit',
    'pass',
  )
})

test('必需探针项缺失 → 失败', () => {
  const probes = (passEvidence().probes ?? []).filter((one) => one.id !== 'tools.register')
  expectFail({ ...passEvidence(), probes }, 'tools.register', '缺失')
})

test('llmModels 缺失 → 失败', () => {
  const probes = (passEvidence().probes ?? []).filter((one) => one.id !== 'llmModels')
  expectFail({ ...passEvidence(), probes }, 'llmModels', '缺失')
})

test('llmModels 为 unknown → 失败', () => {
  expectFail(
    { ...passEvidence(), probes: withProbe('llmModels', 'unknown') },
    'llmModels',
    'pass 或 fail',
  )
})

test('冒烟未跑完只报根因 → 失败', () => {
  assert.deepEqual(evaluateHostSmokeEvidence({ fatalError: 'connect ECONNREFUSED' }), {
    ok: false,
    failures: ['接口冒烟未跑完：connect ECONNREFUSED'],
  })
})
