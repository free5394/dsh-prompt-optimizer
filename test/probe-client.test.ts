/**
 * 探针客户端的响应处理单元测试。
 *
 * 核心意图：HTTP 状态判断必须先于响应体解析。宿主用 HTML 错误页拒绝同源请求时，
 * 客户端仍要能给出「鉴权生效」的结论，而不是因为 `response.json()` 抛错就把七项
 * 服务端探针整体降级成 unknown。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { fetchServerProbes } from '../src/client/probe-runner.ts'
import { SERVER_PROBE_IDS } from '../src/shared/probes.ts'

const originalFetch = globalThis.fetch

/** 用固定响应替换全局 fetch，并记录被调用的 URL。 */
function stubFetch(response: Response): { calls: string[] } {
  const calls: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls.push(String(input))
    return response
  }) as typeof fetch
  return { calls }
}

function byId(results: Awaited<ReturnType<typeof fetchServerProbes>>, id: string) {
  return results.find((result) => result.id === id)
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('fetchServerProbes 401/403 且响应体非 JSON', () => {
  for (const status of [401, 403]) {
    it(`${status} 时只把鉴权探针判 fail，其余 unknown 且不抛错`, async () => {
      stubFetch(new Response('<html><body>Unauthorized</body></html>', { status }))
      const results = await fetchServerProbes()

      assert.equal(results.length, SERVER_PROBE_IDS.length)
      assert.deepEqual(
        results.map((result) => result.id),
        [...SERVER_PROBE_IDS],
      )

      const rejection = byId(results, 'connection.requestRejection')
      assert.equal(rejection?.status, 'fail')
      assert.match(rejection?.evidence ?? '', new RegExp(`返回 ${status}`))
      assert.match(rejection?.evidence ?? '', /响应体非 JSON；鉴权生效/)

      const others = results.filter((result) => result.id !== 'connection.requestRejection')
      assert.equal(others.length, SERVER_PROBE_IDS.length - 1)
      for (const result of others) {
        assert.equal(result.status, 'unknown', `${result.id} 不应被连带判 fail`)
        assert.match(result.evidence, new RegExp(`未评估：探针请求被 ${status} 拒绝`))
      }
    })
  }

  it('响应体为空时同样按非 JSON 处理', async () => {
    stubFetch(new Response('', { status: 401 }))
    const results = await fetchServerProbes()
    assert.equal(byId(results, 'connection.requestRejection')?.status, 'fail')
    assert.equal(byId(results, 'llm.stream')?.status, 'unknown')
  })
})

describe('fetchServerProbes 401/403 且响应体为 JSON', () => {
  it('401 + JSON 时保持七项 fail 的既有行为', async () => {
    stubFetch(
      new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const results = await fetchServerProbes()

    assert.equal(results.length, SERVER_PROBE_IDS.length)
    for (const result of results) {
      assert.equal(result.status, 'fail')
      assert.match(result.evidence, /requestRejection 返回 401，同源请求被拒绝/)
    }
  })
})

describe('fetchServerProbes 200', () => {
  it('200 + JSON 时走解析分支', async () => {
    stubFetch(
      new Response(
        JSON.stringify({
          probes: [
            { id: 'webServer.register', status: 'pass', evidence: 'ctx.webServer.register 为函数' },
            { id: 'llm.stream', status: 'fail', evidence: '缺少 llm 服务' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    const results = await fetchServerProbes()

    assert.equal(results.length, 2)
    assert.equal(byId(results, 'webServer.register')?.status, 'pass')
    assert.equal(byId(results, 'llm.stream')?.status, 'fail')
    assert.equal(byId(results, 'webServer.register')?.evidence, 'ctx.webServer.register 为函数')
  })

  it('200 + 非 JSON 时七项全部 unknown', async () => {
    stubFetch(new Response('<html>ok</html>', { status: 200 }))
    const results = await fetchServerProbes()

    assert.equal(results.length, SERVER_PROBE_IDS.length)
    for (const result of results) {
      assert.equal(result.status, 'unknown')
      assert.match(result.evidence, /响应体不是 JSON/)
    }
  })
})

describe('fetchServerProbes 请求本身', () => {
  it('请求同源探针路由且不使用缓存', async () => {
    const { calls } = stubFetch(new Response('{}', { status: 200 }))
    await fetchServerProbes()
    assert.deepEqual(calls, ['/dsh-prompt-optimizer/probe'])
  })
})

describe('fetchServerProbes 200 但结果为空或无效', () => {
  it('probes 为空数组时七项降级为 unknown', async () => {
    stubFetch(new Response(JSON.stringify({ probes: [] }), { status: 200 }))
    const results = await fetchServerProbes()
    assert.equal(results.length, SERVER_PROBE_IDS.length)
    for (const result of results) {
      assert.equal(result.status, 'unknown')
      assert.match(result.evidence, /响应缺少 probes 数组/)
    }
  })

  it('只有未知 id 时同样按空结果降级', async () => {
    stubFetch(
      new Response(JSON.stringify({ probes: [{ id: 'nope', status: 'pass', evidence: 'x' }] }), {
        status: 200,
      }),
    )
    const results = await fetchServerProbes()
    assert.equal(results.length, SERVER_PROBE_IDS.length)
    assert.ok(results.every((result) => result.status === 'unknown'))
  })

  it('probes 不是数组时降级', async () => {
    stubFetch(new Response(JSON.stringify({ probes: {} }), { status: 200 }))
    const results = await fetchServerProbes()
    assert.equal(results.length, SERVER_PROBE_IDS.length)
    assert.ok(results.every((result) => /响应缺少 probes 数组/.test(result.evidence)))
  })
})

describe('fetchServerProbes 403 且响应体为 JSON', () => {
  it('403 + JSON 与 401 一致：七项 fail 并带状态码', async () => {
    stubFetch(new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }))
    const results = await fetchServerProbes()
    assert.equal(results.length, SERVER_PROBE_IDS.length)
    for (const result of results) {
      assert.equal(result.status, 'fail')
      assert.match(result.evidence, /requestRejection 返回 403，同源请求被拒绝/)
    }
  })
})

