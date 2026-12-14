import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerInspirationSaveRoutes } from './inspiration'
import type { ApiDeps, RegisterRoute } from './shared'

afterEach(() => vi.restoreAllMocks())

function routeFixture() {
  const savedInspirations = {
    add: vi.fn((input: Record<string, unknown>) => ({ inspiration: { id: 'i1', ...input }, reused: false })),
    list: vi.fn(() => ({ items: [], total: 0 })),
    delete: vi.fn(() => true),
  }
  const routes = new Map<string, Array<{ methods: string[]; handler: Parameters<RegisterRoute>[2] }>>()
  const register: RegisterRoute = (path, methods, handler) => {
    const list = routes.get(path) ?? []
    list.push({ methods, handler })
    routes.set(path, list)
  }
  const deps = { savedInspirations } as unknown as ApiDeps
  registerInspirationSaveRoutes(deps, register)
  const call = (name: string, method: string, body?: unknown, query?: Record<string, string>) => {
    const qs = query ? `?${new URLSearchParams(query).toString()}` : ''
    const request = new Request(`https://host.example/api/paipiange.inspiration.${name}${qs}`, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    const entry = (routes.get(`/api/paipiange.inspiration.${name}`) ?? []).find((item) => item.methods.includes(method))!
    return entry.handler(request)
  }
  return { call, savedInspirations, routes }
}

describe('灵感收藏路由', () => {
  it('注册全部契约路径且方法正确', () => {
    const { routes } = routeFixture()
    const expected: Record<string, string[]> = {
      '/api/paipiange.inspiration.add': ['POST'],
      '/api/paipiange.inspiration.list': ['GET'],
      '/api/paipiange.inspiration.delete': ['POST'],
    }
    for (const [path, methods] of Object.entries(expected)) {
      expect((routes.get(path) ?? []).flatMap((item) => item.methods)).toEqual(methods)
    }
  })

  it('add 校验标题与平台枚举，只透传白名单字段', async () => {
    const { call, savedInspirations } = routeFixture()
    const noTitle = await call('add', 'POST', { sourcePlatform: 'gzh' })
    expect(noTitle.status).toBe(400)
    expect(savedInspirations.add).not.toHaveBeenCalled()

    const badPlatform = await call('add', 'POST', { title: '标题', sourcePlatform: 'weibo' })
    expect(badPlatform.status).toBe(400)
    expect(savedInspirations.add).not.toHaveBeenCalled()

    const ok = await call('add', 'POST', {
      title: '  标题  ', summary: '摘要', author: '作者', sourceUrl: 'https://example.com/a',
      sourcePlatform: 'xhs', sourceLabel: '小红书 · 日榜', coverUrl: 'https://example.com/c.jpg', junk: 'x',
    })
    expect(ok.status).toBe(200)
    const sent = savedInspirations.add.mock.calls[0][0] as Record<string, unknown>
    expect(sent.title).toBe('标题') // trimmed
    expect(sent).not.toHaveProperty('junk')
    expect(await ok.json()).toEqual({ inspiration: { id: 'i1', ...sent }, reused: false })
  })

  it('list 透传 limit/offset', async () => {
    const { call, savedInspirations } = routeFixture()
    const response = await call('list', 'GET', undefined, { limit: '20', offset: '10' })
    expect(response.status).toBe(200)
    expect(savedInspirations.list).toHaveBeenCalledWith({ limit: 20, offset: 10 })
  })

  it('delete 必须携带 id', async () => {
    const { call, savedInspirations } = routeFixture()
    const missing = await call('delete', 'POST', {})
    expect(missing.status).toBe(400)
    expect(savedInspirations.delete).not.toHaveBeenCalled()
    const ok = await call('delete', 'POST', { id: 'i1' })
    expect(ok.status).toBe(200)
    expect(savedInspirations.delete).toHaveBeenCalledWith('i1')
    expect(await ok.json()).toEqual({ ok: true })
  })
})
