import { afterEach, describe, expect, it, vi } from 'vitest'
import { HotSpotError } from '../../hotspot/HotSpotService'
import { registerHotSpotRoutes } from './hotspot'
import type { ApiDeps, RegisterRoute } from './shared'

afterEach(() => vi.restoreAllMocks())

function routeFixture() {
  const hotspot = {
    getSettings: vi.fn(() => ({ enabled: true, hasApiKey: true, cacheTtlMinutes: 60, dailyLimit: 20 })),
    setSettings: vi.fn((patch: Record<string, unknown>) => ({ enabled: true, hasApiKey: true, cacheTtlMinutes: 60, dailyLimit: 20, patch })),
    testConnection: vi.fn(() => Promise.resolve({ items: [], cacheState: 'fresh' })),
    list: vi.fn(() => ({ items: [], cacheState: 'miss', fetchedAt: null, expiresAt: null, usage: { attemptedToday: 0, dailyLimit: 20 } })),
    refresh: vi.fn(() => Promise.resolve({ items: [], cacheState: 'fresh' })),
    searchArticles: vi.fn(() => Promise.resolve({ platform: 'gzh', items: [], total: 0, fallbackItems: [], relatedSearches: [], hasMore: false, usage: { attemptedToday: 1, dailyLimit: 20 } })),
    listRank: vi.fn(() => ({ kind: 'gzh-headline', label: '头条增长', items: [], total: null, cacheState: 'miss', fetchedAt: null, expiresAt: null, needsFetch: true, usage: { attemptedToday: 0, dailyLimit: 20 } })),
    refreshRank: vi.fn(() => Promise.resolve({ kind: 'gzh-headline', label: '头条增长', items: [], total: null, cacheState: 'fresh', fetchedAt: '2026-12-14T00:00:00.000Z', expiresAt: null, needsFetch: false, usage: { attemptedToday: 1, dailyLimit: 20 } })),
    searchAccounts: vi.fn(() => Promise.resolve({ platform: 'gzh', keyword: 'AI', items: [], total: 0, hasMore: false, usage: { attemptedToday: 1, dailyLimit: 20 } })),
    getAccountWorks: vi.fn(() => Promise.resolve({ platform: 'gzh', account: { id: 'a1', name: 'x' }, items: [], hasMore: false, usage: { attemptedToday: 1, dailyLimit: 20 } })),
    getWorkDetail: vi.fn(() => Promise.resolve({ platform: 'gzh', title: 't', author: 'a', content: '正文', extra: {}, usage: { attemptedToday: 1, dailyLimit: 20 } })),
    submitComments: vi.fn(() => Promise.resolve({ taskId: 'task-1', message: '已提交', usage: { attemptedToday: 1, dailyLimit: 20 } })),
    getCommentResult: vi.fn(() => Promise.resolve({ status: 'pending', taskId: 'task-1', items: [], message: '未完成', usage: { attemptedToday: 1, dailyLimit: 20 } })),
    submitTranscript: vi.fn(() => Promise.resolve({ taskId: 'task-2', message: '已提交', usage: { attemptedToday: 1, dailyLimit: 20 } })),
    getTranscriptResult: vi.fn(() => Promise.resolve({ status: 'done', taskId: 'task-2', title: '视频', text: '转写文本', usage: { attemptedToday: 1, dailyLimit: 20 } })),
    createWorkGzhDraft: vi.fn(() => ({ project: { id: 'p2', title: 't' } })),
    listFavorites: vi.fn(() => ({ items: [], total: 0 })),
    favorite: vi.fn(() => ({ topicId: 't1' })),
    updateFavorite: vi.fn(() => ({ topicId: 't1' })),
    deleteFavorite: vi.fn(() => true),
    createGzhDraft: vi.fn(() => Promise.resolve({ project: { id: 'p1' }, favorite: { topicId: 't1' }, reused: false })),
  }
  const routes = new Map<string, Array<{ methods: string[]; handler: Parameters<RegisterRoute>[2] }>>()
  const register: RegisterRoute = (path, methods, handler) => {
    const list = routes.get(path) ?? []
    list.push({ methods, handler })
    routes.set(path, list)
  }
  const deps = { hotspot } as unknown as ApiDeps
  registerHotSpotRoutes(deps, register)
  const call = (name: string, method: string, body?: unknown, query?: Record<string, string>) => {
    const qs = query ? `?${new URLSearchParams(query).toString()}` : ''
    const request = new Request(`https://host.example/api/paipiange.hotspot.${name}${qs}`, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    const entry = (routes.get(`/api/paipiange.hotspot.${name}`) ?? []).find((item) => item.methods.includes(method))!
    return entry.handler(request)
  }
  return { call, hotspot, routes }
}

const VALID_QUERY = { kind: 'aggregate', range: 'today' }

describe('热点雷达路由', () => {
  it('注册全部契约路径且方法正确', () => {
    const { routes } = routeFixture()
    const expected: Record<string, string[]> = {
      '/api/paipiange.hotspot.settings': ['GET', 'POST'],
      '/api/paipiange.hotspot.test': ['POST'],
      '/api/paipiange.hotspot.list': ['GET'],
      '/api/paipiange.hotspot.refresh': ['POST'],
      '/api/paipiange.hotspot.searchArticles': ['POST'],
      '/api/paipiange.hotspot.rank': ['GET'],
      '/api/paipiange.hotspot.rank.refresh': ['POST'],
      '/api/paipiange.hotspot.searchAccounts': ['POST'],
      '/api/paipiange.hotspot.accountWorks': ['POST'],
      '/api/paipiange.hotspot.workDetail': ['POST'],
      '/api/paipiange.hotspot.commentTask.submit': ['POST'],
      '/api/paipiange.hotspot.commentTask.result': ['POST'],
      '/api/paipiange.hotspot.transcriptTask.submit': ['POST'],
      '/api/paipiange.hotspot.transcriptTask.result': ['POST'],
      '/api/paipiange.hotspot.createWorkGzhDraft': ['POST'],
      '/api/paipiange.hotspot.favorites': ['GET'],
      '/api/paipiange.hotspot.favorite': ['POST'],
      '/api/paipiange.hotspot.favorite.update': ['POST'],
      '/api/paipiange.hotspot.favorite.delete': ['POST'],
      '/api/paipiange.hotspot.createGzhDraft': ['POST'],
    }
    for (const [path, methods] of Object.entries(expected)) {
      expect((routes.get(path) ?? []).flatMap((item) => item.methods)).toEqual(methods)
    }
  })

  it('GET settings 返回脱敏摘要', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('settings', 'GET')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      settings: { enabled: true, hasApiKey: true, cacheTtlMinutes: 60, dailyLimit: 20 },
    })
    expect(hotspot.getSettings).toHaveBeenCalled()
  })

  it('POST settings 只透传合法字段', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('settings', 'POST', {
      enabled: true, apiKey: 'key-x', clearApiKey: true, cacheTtlMinutes: 120, dailyLimit: 42, junk: 'x',
    })
    expect(response.status).toBe(200)
    expect(hotspot.setSettings).toHaveBeenCalledWith({ enabled: true, apiKey: 'key-x', clearApiKey: true, cacheTtlMinutes: 120, dailyLimit: 42 })
    expect(JSON.stringify(hotspot.setSettings.mock.calls[0][0])).not.toContain('junk')
  })

  it('POST test 必须 confirmPaid 确认', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('test', 'POST', {})
    expect(refused.status).toBe(400)
    expect(hotspot.testConnection).not.toHaveBeenCalled()
    const ok = await call('test', 'POST', { confirmPaid: true })
    expect(ok.status).toBe(200)
    expect(hotspot.testConnection).toHaveBeenCalledTimes(1)
  })

  it('GET list 校验查询参数且只读', async () => {
    const { call, hotspot } = routeFixture()
    const ok = await call('list', 'GET', undefined, { kind: 'aggregate', range: 'today' })
    expect(ok.status).toBe(200)
    expect(hotspot.list).toHaveBeenCalledWith(VALID_QUERY)
    const bad = await call('list', 'GET', undefined, { kind: 'aggregate', range: 'month' })
    expect(bad.status).toBe(400)
    expect(hotspot.list).toHaveBeenCalledTimes(1)
  })

  it('POST refresh 必须 confirmPaid 且校验 query/force', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('refresh', 'POST', { query: VALID_QUERY })
    expect(refused.status).toBe(400)
    expect(hotspot.refresh).not.toHaveBeenCalled()
    const bad = await call('refresh', 'POST', { confirmPaid: true, query: { kind: 'platform', platform: 'x', range: 'today' } })
    expect(bad.status).toBe(400)
    const ok = await call('refresh', 'POST', { confirmPaid: true, query: VALID_QUERY, force: true })
    expect(ok.status).toBe(200)
    expect(hotspot.refresh).toHaveBeenCalledWith(VALID_QUERY, true)
  })

  it('POST searchArticles 必须 confirmPaid 且透传查询字段', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('searchArticles', 'POST', { platform: 'gzh', keyword: 'AI', range: '7d' })
    expect(refused.status).toBe(400)
    expect(hotspot.searchArticles).not.toHaveBeenCalled()
    const ok = await call('searchArticles', 'POST', {
      confirmPaid: true, platform: 'xhs', keyword: '穿搭', range: 'custom', customStartDate: '2026-12-01', pageNum: 3,
    })
    expect(ok.status).toBe(200)
    expect(hotspot.searchArticles).toHaveBeenCalledWith({
      platform: 'xhs', keyword: '穿搭', range: 'custom', customStartDate: '2026-12-01', pageNum: 3,
    })
  })

  it('GET favorites 透传过滤与分页', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('favorites', 'GET', undefined, { status: 'saved', q: '热点', limit: '10', offset: '2' })
    expect(response.status).toBe(200)
    expect(hotspot.listFavorites).toHaveBeenCalledWith({ status: 'saved', q: '热点', limit: 10, offset: 2 })
  })

  it('GET rank 只读透传榜单查询参数', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('rank', 'GET', undefined, {
      kind: 'gzh-tenw', category: '人文资讯', rankDate: '2026-12-13', rankType: 'day', page: '2', startDate: '2026-12-01', endDate: '2026-12-13',
    })
    expect(response.status).toBe(200)
    expect(hotspot.listRank).toHaveBeenCalledWith({
      kind: 'gzh-tenw', category: '人文资讯', rankDate: '2026-12-13', rankType: 'day', page: '2', startDate: '2026-12-01', endDate: '2026-12-13',
    })
  })

  it('POST rank.refresh 必须 confirmPaid 且透传 query/force', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('rank.refresh', 'POST', { query: { kind: 'xhs-daily' } })
    expect(refused.status).toBe(400)
    expect(hotspot.refreshRank).not.toHaveBeenCalled()
    const ok = await call('rank.refresh', 'POST', { confirmPaid: true, query: { kind: 'xhs-daily' }, force: true })
    expect(ok.status).toBe(200)
    expect(hotspot.refreshRank).toHaveBeenCalledWith({ kind: 'xhs-daily' }, true)
  })

  it('POST searchAccounts / accountWorks 必须 confirmPaid 且透传字段', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('searchAccounts', 'POST', { platform: 'gzh', keyword: 'AI' })
    expect(refused.status).toBe(400)
    expect(hotspot.searchAccounts).not.toHaveBeenCalled()
    const search = await call('searchAccounts', 'POST', { confirmPaid: true, platform: 'xhs', keyword: '穿搭', offset: 20, sortType: '_2' })
    expect(search.status).toBe(200)
    expect(hotspot.searchAccounts).toHaveBeenCalledWith({ platform: 'xhs', keyword: '穿搭', offset: 20, sortType: '_2' })

    const refusedWorks = await call('accountWorks', 'POST', { platform: 'gzh', accountId: 'a1' })
    expect(refusedWorks.status).toBe(400)
    expect(hotspot.getAccountWorks).not.toHaveBeenCalled()
    const works = await call('accountWorks', 'POST', { confirmPaid: true, platform: 'gzh', accountId: 'a1', accountName: 'x', offset: 0 })
    expect(works.status).toBe(200)
    expect(hotspot.getAccountWorks).toHaveBeenCalledWith({ platform: 'gzh', accountId: 'a1', accountName: 'x', offset: 0 })
  })

  it('POST favorite 校验 topicId 与 query', async () => {
    const { call, hotspot } = routeFixture()
    const missing = await call('favorite', 'POST', { query: VALID_QUERY })
    expect(missing.status).toBe(400)
    const ok = await call('favorite', 'POST', { topicId: 't1', query: VALID_QUERY })
    expect(ok.status).toBe(200)
    expect(hotspot.favorite).toHaveBeenCalledWith('t1', VALID_QUERY)
  })

  it('POST favorite.update / favorite.delete 行为正确', async () => {
    const { call, hotspot } = routeFixture()
    const updated = await call('favorite.update', 'POST', { topicId: 't1', note: '备注', status: 'used' })
    expect(updated.status).toBe(200)
    expect(hotspot.updateFavorite).toHaveBeenCalledWith('t1', { note: '备注', status: 'used' })
    const deleted = await call('favorite.delete', 'POST', { topicId: 't1' })
    expect(deleted.status).toBe(200)
    expect(hotspot.deleteFavorite).toHaveBeenCalledWith('t1')
  })

  it('POST createGzhDraft 透传风格与补充要求', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('createGzhDraft', 'POST', { topicId: 't1', styleId: 'paipiange', extraRequirement: 'x' })
    expect(response.status).toBe(200)
    expect(hotspot.createGzhDraft).toHaveBeenCalledWith('t1', { styleId: 'paipiange', extraRequirement: 'x' })
  })

  it('POST workDetail 必须 confirmPaid 且透传平台/作品标识', async () => {
    const { call, hotspot } = routeFixture()
    const refused = await call('workDetail', 'POST', { platform: 'xhs', workId: 'n1' })
    expect(refused.status).toBe(400)
    expect(hotspot.getWorkDetail).not.toHaveBeenCalled()
    const ok = await call('workDetail', 'POST', { confirmPaid: true, platform: 'xhs', workId: 'n1', url: 'https://www.xiaohongshu.com/explore/n1' })
    expect(ok.status).toBe(200)
    expect(hotspot.getWorkDetail).toHaveBeenCalledWith({ platform: 'xhs', workId: 'n1', url: 'https://www.xiaohongshu.com/explore/n1' })
  })

  it('POST 评论/转写任务路由必须 confirmPaid 且透传字段', async () => {
    const { call, hotspot } = routeFixture()
    const refusedSubmit = await call('commentTask.submit', 'POST', { platform: 'xhs', noteId: 'n1' })
    expect(refusedSubmit.status).toBe(400)
    expect(hotspot.submitComments).not.toHaveBeenCalled()
    const submit = await call('commentTask.submit', 'POST', { confirmPaid: true, platform: 'xhs', noteId: 'n1', dataNum: 20 })
    expect(submit.status).toBe(200)
    expect(hotspot.submitComments).toHaveBeenCalledWith({ platform: 'xhs', noteId: 'n1', dataNum: 20 })
    const result = await call('commentTask.result', 'POST', { confirmPaid: true, platform: 'xhs', taskId: 'task-1' })
    expect(result.status).toBe(200)
    expect(hotspot.getCommentResult).toHaveBeenCalledWith({ platform: 'xhs', taskId: 'task-1' })

    const refusedTranscript = await call('transcriptTask.submit', 'POST', { platform: 'xhs', url: 'https://www.xiaohongshu.com/explore/n1' })
    expect(refusedTranscript.status).toBe(400)
    expect(hotspot.submitTranscript).not.toHaveBeenCalled()
    const transcript = await call('transcriptTask.submit', 'POST', { confirmPaid: true, platform: 'xhs', url: 'https://www.xiaohongshu.com/explore/n1' })
    expect(transcript.status).toBe(200)
    expect(hotspot.submitTranscript).toHaveBeenCalledWith({ platform: 'xhs', url: 'https://www.xiaohongshu.com/explore/n1' })
    const transcriptResult = await call('transcriptTask.result', 'POST', { confirmPaid: true, platform: 'xhs', taskId: 'task-2' })
    expect(transcriptResult.status).toBe(200)
    expect(hotspot.getTranscriptResult).toHaveBeenCalledWith({ platform: 'xhs', taskId: 'task-2' })
  })

  it('POST createWorkGzhDraft 本地创建无需 confirmPaid', async () => {
    const { call, hotspot } = routeFixture()
    const response = await call('createWorkGzhDraft', 'POST', { title: '标题', content: '正文', url: 'https://example.com/a' })
    expect(response.status).toBe(200)
    expect(hotspot.createWorkGzhDraft).toHaveBeenCalledWith({ title: '标题', content: '正文', url: 'https://example.com/a' })
  })

  it('HotSpotError 映射为 REDFOX_ 错误码与对应状态', async () => {
    const { call, hotspot } = routeFixture()
    hotspot.refresh.mockRejectedValueOnce(new HotSpotError('INSUFFICIENT_BALANCE', 'RedFox 账户余额不足', 402))
    const response = await call('refresh', 'POST', { confirmPaid: true, query: VALID_QUERY })
    expect(response.status).toBe(402)
    expect(await response.json()).toEqual({ error: 'RedFox 账户余额不足', errorCode: 'REDFOX_INSUFFICIENT_BALANCE' })
  })

  it('供应商认证失败归类 502，不与 Harness 自身 401 混淆', async () => {
    const { call, hotspot } = routeFixture()
    hotspot.testConnection.mockRejectedValueOnce(new HotSpotError('AUTH', '请检查 RedFox API Key', 502))
    const response = await call('test', 'POST', { confirmPaid: true })
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: '请检查 RedFox API Key', errorCode: 'REDFOX_AUTH' })
  })

  it('未知异常返回 500 并标注 REDFOX_INTERNAL', async () => {
    const { call, hotspot } = routeFixture()
    hotspot.list.mockImplementationOnce(() => { throw new Error('boom') })
    const response = await call('list', 'GET', undefined, { kind: 'aggregate', range: 'today' })
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'boom', errorCode: 'REDFOX_INTERNAL' })
  })
})
