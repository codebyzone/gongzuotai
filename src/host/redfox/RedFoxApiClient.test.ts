import { describe, expect, it, vi } from 'vitest'
import {
  RedFoxApiClient,
  RedFoxError,
  classify,
  type RedFoxRequestLog,
} from './RedFoxApiClient'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fetchMockFor(response: Response): { fetch: typeof globalThis.fetch; calls: RequestInfo[]; initOf: () => RequestInit | undefined } {
  const calls: RequestInfo[] = []
  let init: RequestInit | undefined
  const fetch: typeof globalThis.fetch = vi.fn(async (input: RequestInfo, options?: RequestInit) => {
    calls.push(input)
    init = options
    return response
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls, initOf: () => init }
}

describe('classify', () => {
  it.each([
    [401, 'AUTH'], [3103, 'AUTH'], [3105, 'AUTH'],
    [403, 'FORBIDDEN'],
    [3201, 'INSUFFICIENT_BALANCE'], [3202, 'INSUFFICIENT_BALANCE'],
    [429, 'RATE_LIMIT'], [4004, 'RATE_LIMIT'],
    [400, 'BAD_REQUEST'], [1001, 'BAD_REQUEST'],
    [500, 'UPSTREAM'], [503, 'UPSTREAM'],
  ] as const)('maps %i to %s', (code, expected) => {
    expect(classify(code)).toBe(expected)
  })
})

describe('RedFoxApiClient.request', () => {
  it('聚合请求 POST 到固定路径并携带密钥头与 JSON 参数', async () => {
    const harness = fetchMockFor(jsonResponse({ code: 2000, data: [{ keyword: '测试热点' }] }))
    const client = new RedFoxApiClient(harness.fetch)
    const rows = await client.request('aggregate', 'key-1', { startDate: '2026-12-10 00:00:00', endDate: '2026-12-10 12:00:00' })
    expect(rows).toEqual([{ keyword: '测试热点' }])
    expect(String(harness.calls[0])).toBe('https://redfox.hk/story/api/hotKeyword/list')
    const init = harness.initOf()
    expect(init).toMatchObject({
      method: 'POST',
      headers: { REDFOX_API_KEY: 'key-1', 'Content-Type': 'application/json' },
      redirect: 'error',
    })
    expect(JSON.parse(String(init?.body))).toEqual({ startDate: '2026-12-10 00:00:00', endDate: '2026-12-10 12:00:00' })
  })

  it('分平台请求 GET 并将参数放入 query', async () => {
    const harness = fetchMockFor(jsonResponse({ code: 2000, data: [{ title: '榜单' }] }))
    const client = new RedFoxApiClient(harness.fetch)
    await client.request('platform', 'key-1', { platform: '2', startDate: '2026-12-10', endDate: '2026-12-10' })
    expect(String(harness.calls[0])).toBe('https://redfox.hk/story/api/hotSpot/getListByPlatform?platform=2&startDate=2026-12-10&endDate=2026-12-10')
    const init = harness.initOf()
    expect(init?.method).toBe('GET')
    expect(init?.body).toBeUndefined()
  })

  it.each([
    [401, 'AUTH'], [403, 'FORBIDDEN'], [429, 'RATE_LIMIT'], [400, 'BAD_REQUEST'], [500, 'UPSTREAM'],
  ] as const)('HTTP %i 状态分类为 %s', async (status, code) => {
    const { fetch } = fetchMockFor(jsonResponse({}, status))
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code })
  })

  it('业务码非 2000 时按业务码分类', async () => {
    const { fetch } = fetchMockFor(jsonResponse({ code: 3201, msg: '余额不足（内部文案不透传）', data: [] }))
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
  })

  it('data 非数组视为结构错误', async () => {
    const { fetch } = fetchMockFor(jsonResponse({ code: 2000, data: { keyword: 'x' } }))
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('非 JSON 响应视为结构错误', async () => {
    const { fetch } = fetchMockFor(new Response('plain text not json', { status: 200 }))
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('响应体超过 2 MiB 上限被拒绝', async () => {
    const big = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1))
        controller.close()
      },
    }), { status: 200 })
    const client = new RedFoxApiClient(async () => big)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('网络失败归类 NETWORK 且不重试', async () => {
    const fetch: typeof globalThis.fetch = vi.fn(async () => { throw new TypeError('fetch failed') }) as unknown as typeof globalThis.fetch
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'NETWORK' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('超时归类 TIMEOUT 且不重试', async () => {
    const fetch: typeof globalThis.fetch = vi.fn(async (_input: RequestInfo, init?: RequestInit) => {
      await new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    }) as unknown as typeof fetch
    const client = new RedFoxApiClient(fetch, () => {}, 10)
    await expect(client.request('aggregate', 'key-1', {})).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('日志只记录种类/耗时/结果，绝不含密钥与响应原文', async () => {
    const logs: RedFoxRequestLog[] = []
    const okFetch = fetchMockFor(jsonResponse({ code: 2000, data: [] }))
    const okClient = new RedFoxApiClient(okFetch.fetch, (entry) => logs.push(entry))
    await okClient.request('aggregate', 'super-secret-key', {})
    const failFetch = fetchMockFor(jsonResponse({}, 401))
    const failClient = new RedFoxApiClient(failFetch.fetch, (entry) => logs.push(entry))
    await expect(failClient.request('platform', 'super-secret-key', {})).rejects.toMatchObject({ code: 'AUTH' })
    expect(logs).toHaveLength(2)
    expect(logs[0]).toMatchObject({ kind: 'aggregate', outcome: 'ok' })
    expect(logs[1]).toMatchObject({ kind: 'platform', outcome: 'error', errorCode: 'AUTH' })
    expect(JSON.stringify(logs)).not.toContain('super-secret-key')
    expect(JSON.stringify(logs)).not.toContain('余额不足')
  })

  it('成功空数组是合法结果', async () => {
    const { fetch } = fetchMockFor(jsonResponse({ code: 2000, data: [] }))
    const client = new RedFoxApiClient(fetch)
    await expect(client.request('aggregate', 'key-1', {})).resolves.toEqual([])
  })

  it('未知异常统一按 NETWORK 处理（不泄露内部错误）', async () => {
    const fetch: typeof globalThis.fetch = vi.fn(async () => { throw new Error('secret internal detail') }) as unknown as typeof fetch
    const client = new RedFoxApiClient(fetch)
    const error = await client.request('aggregate', 'key-1', {}).catch((cause) => cause) as RedFoxError
    expect(error).toBeInstanceOf(RedFoxError)
    expect(error.code).toBe('NETWORK')
    expect(error.message).not.toContain('secret internal detail')
  })
})

describe('RedFoxApiClient.postJson', () => {
  it('公众号搜索 POST 到固定路径，X-API-Key 与 REDFOX_API_KEY 双头，data 为对象', async () => {
    const harness = fetchMockFor(jsonResponse({ code: 2000, data: { articles: [{ id: 'a1', title: '爆款' }], total: 1 } }))
    const client = new RedFoxApiClient(harness.fetch)
    const data = await client.postJson('gzhSearch', 'key-1', { keyword: 'AI', startDate: '2026-12-01', endDate: '2026-12-10', source: 'redfox_web' })
    expect(data).toEqual({ articles: [{ id: 'a1', title: '爆款' }], total: 1 })
    expect(String(harness.calls[0])).toBe('https://redfox.hk/story/api/gzh/search/hotArticleNew')
    const init = harness.initOf()
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'X-API-Key': 'key-1', REDFOX_API_KEY: 'key-1', 'Content-Type': 'application/json' },
      redirect: 'error',
    })
    expect(JSON.parse(String(init?.body))).toEqual({ keyword: 'AI', startDate: '2026-12-01', endDate: '2026-12-10', source: 'redfox_web' })
  })

  it('小红书搜索指向爆款笔记洞察端点', async () => {
    const harness = fetchMockFor(jsonResponse({ code: 2000, data: { articles: [] } }))
    const client = new RedFoxApiClient(harness.fetch)
    await client.postJson('xhsSearch', 'key-1', { pageNum: 1, pageSize: 10 })
    expect(String(harness.calls[0])).toBe('https://redfox.hk/story/api/xhs/search/search')
  })

  it('评论结果端点走表单编码（上游丢弃 JSON body 报 1001）', async () => {
    const harness = fetchMockFor(jsonResponse({ code: 2000, data: { taskId: 'task-9', status: 'waiting' } }))
    const client = new RedFoxApiClient(harness.fetch)
    const data = await client.postJson('xhsCommentResult', 'key-1', { taskId: 'task-9' })
    expect(data).toMatchObject({ taskId: 'task-9', status: 'waiting' })
    const init = harness.initOf()
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/x-www-form-urlencoded' })
    expect(init?.body).toBe('taskId=task-9')
  })

  it('data 非对象（数组/缺失）视为结构错误', async () => {
    const arrayData = fetchMockFor(jsonResponse({ code: 2000, data: [] }))
    await expect(new RedFoxApiClient(arrayData.fetch).postJson('gzhSearch', 'key-1', {})).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
    const missing = fetchMockFor(jsonResponse({ code: 2000 }))
    await expect(new RedFoxApiClient(missing.fetch).postJson('gzhSearch', 'key-1', {})).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('业务错误与 HTTP 错误分类与 request 一致', async () => {
    const business = fetchMockFor(jsonResponse({ code: 3201, msg: '余额不足', data: {} }))
    await expect(new RedFoxApiClient(business.fetch).postJson('gzhSearch', 'key-1', {})).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    const http = fetchMockFor(jsonResponse({}, 429))
    await expect(new RedFoxApiClient(http.fetch).postJson('xhsSearch', 'key-1', {})).rejects.toMatchObject({ code: 'RATE_LIMIT' })
  })

  it('业务错误透传上游说明与业务码，超长说明截断', async () => {
    const business = fetchMockFor(jsonResponse({ code: 3203, msg: `优质库暂未收录${'很长的说明'.repeat(30)}`, data: {} }))
    const cause = await new RedFoxApiClient(business.fetch).postJson('xhsWorkDetail', 'key-1', {}).catch((error: unknown) => error) as RedFoxError
    expect(cause.code).toBe('UPSTREAM')
    expect(cause.businessCode).toBe(3203)
    expect(cause.message).toContain('RedFox 业务错误 3203：优质库暂未收录')
    expect(cause.message.length).toBeLessThanOrEqual(140)
  })

  it('日志 kind 使用搜索端点且不含密钥', async () => {
    const logs: RedFoxRequestLog[] = []
    const { fetch } = fetchMockFor(jsonResponse({ code: 2000, data: { articles: [] } }))
    const client = new RedFoxApiClient(fetch, (entry) => logs.push(entry))
    await client.postJson('gzhSearch', 'super-secret-key', {})
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ kind: 'gzhSearch', outcome: 'ok' })
    expect(JSON.stringify(logs)).not.toContain('super-secret-key')
  })
})
