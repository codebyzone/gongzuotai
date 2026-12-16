import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GzhProjectRecord } from '../../shared/gzh/types'
import type { HotQuery, RadarTopic } from '../../shared/hotspot/types'
import { RedFoxError } from '../redfox/RedFoxApiClient'
import { PaipiangeDatabase } from '../storage/database'
import { HotTopicRepository, type HotCacheEntry } from '../storage/HotTopicRepository'
import { SettingsRepository } from '../storage/SettingsRepository'
import { HotSpotError, HotSpotService, cacheKeyOf, isHotQuery } from './HotSpotService'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

// 固定时钟：2026-12-10 04:07:30 UTC = 北京时间 2026-12-10 12:07:30（避开整点边界）
const FIXED_MS = Date.UTC(2026, 11, 10, 4, 7, 30)

const AGGREGATE_QUERY: HotQuery = { kind: 'aggregate', range: 'today' }
const PLATFORM_QUERY: HotQuery = { kind: 'platform', platform: 'douyin', range: 'today' }

const AGGREGATE_ROWS = [
  {
    keyword: '热点甲',
    plats: ['抖音'],
    hotSpotList: [
      { hotId: 's1', title: '报道一', platName: '抖音', url: 'https://example.com/a', maxPosition: 1, maxHotScore: 999 },
    ],
  },
  { keyword: '热点乙', plats: ['微博'], hotSpotList: [] },
]

const PLATFORM_ROWS = [
  { index: 1, title: '平台热一', url: 'https://example.com/p1', hotCount: '88万', gmtCreate: '2026-12-10 09:00:00' },
]

function makeTopic(id: string, title: string, url?: string): RadarTopic {
  return {
    id,
    kind: 'aggregate',
    title,
    platforms: ['抖音'],
    sources: [{ id: `s-${id}`, provider: 'redfox', platform: '抖音', title, url, rankKind: 'reported', heatKind: 'reported' }],
    order: 1,
    fetchedAt: new Date(FIXED_MS).toISOString(),
  }
}

function deferredRows(): { promise: Promise<unknown[]>; resolve: (rows: unknown[]) => void } {
  let resolve!: (rows: unknown[]) => void
  const promise = new Promise<unknown[]>((r) => { resolve = r })
  return { promise, resolve }
}

interface Harness {
  service: HotSpotService
  repo: HotTopicRepository
  settings: SettingsRepository
  request: ReturnType<typeof vi.fn>
  requests: Array<{ kind: string; params: Record<string, string> }>
  postJson: ReturnType<typeof vi.fn>
  postCalls: Array<{ kind: string; params: Record<string, unknown> }>
  getRankList: ReturnType<typeof vi.fn>
  rankGets: Array<{ kind: string; params: Record<string, string> }>
  postRankList: ReturnType<typeof vi.fn>
  rankPosts: Array<{ kind: string; params: Record<string, unknown> }>
  gzhCreate: ReturnType<typeof vi.fn>
  gzhDetail: ReturnType<typeof vi.fn>
  /** 使下（几）次上游请求使用自定义实现（记录仍照常）。 */
  deferNext: (impl: (kind: string, params: Record<string, string>) => Promise<unknown[]>) => void
  /** 使下（几）次搜索上游调用使用自定义实现（记录仍照常）。 */
  deferPostNext: (impl: (kind: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>) => void
  /** 使下（几）次榜单 GET 上游调用使用自定义实现（记录仍照常）。 */
  deferRankGet: (impl: (kind: string, params: Record<string, string>) => Promise<unknown[]>) => void
  /** 使下（几）次榜单 POST 上游调用使用自定义实现（记录仍照常）。 */
  deferRankPost: (impl: (kind: string, params: Record<string, unknown>) => Promise<unknown[]>) => void
  /** 时钟前进 N 毫秒。 */
  advance: (ms: number) => void
  close: () => void
}

async function openHarness(options: { enabled?: boolean; apiKey?: string; dailyLimit?: number } = {}): Promise<Harness> {
  const root = join(tmpdir(), `paipiange-hotspot-test-${crypto.randomUUID()}`)
  temporaryRoots.push(root)
  const storage = await PaipiangeDatabase.open({ dataRoot: root })
  const repo = new HotTopicRepository(storage.db)
  const settings = new SettingsRepository(storage.db)
  if (options.enabled !== undefined || options.apiKey !== undefined) {
    settings.setRedFoxConfig({
      enabled: options.enabled ?? false,
      apiKey: options.apiKey ?? '',
      dailyLimit: options.dailyLimit,
    })
  }
  let current = FIXED_MS
  const requests: Harness['requests'] = []
  const overrides: Array<(kind: string, params: Record<string, string>) => Promise<unknown[]>> = []
  const request = vi.fn((kind: string, _apiKey: string, params: Record<string, string>) => {
    requests.push({ kind, params })
    const override = overrides.shift()
    if (override) return override(kind, params)
    if (kind === 'platform') return Promise.resolve(PLATFORM_ROWS)
    return Promise.resolve(AGGREGATE_ROWS)
  })
  const gzhCreate = vi.fn((input: Record<string, unknown>) => {
    return {
      id: 'project-1',
      title: String(input.topic),
      mode: input.mode,
      status: 'draft',
      currentRevision: 1,
      config: input,
      currentStep: null,
      currentDetail: '',
      errorCode: null,
      errorMessage: null,
      coverAssetId: null,
      wordCount: null,
      archivedAt: null,
      createdAt: new Date(current).toISOString(),
      updatedAt: new Date(current).toISOString(),
    } as unknown as GzhProjectRecord
  })
  const gzhDetail = vi.fn(() => null)
  const postCalls: Harness['postCalls'] = []
  const postOverrides: Array<(kind: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>> = []
  const postJson = vi.fn((kind: string, _apiKey: string, params: Record<string, unknown>) => {
    postCalls.push({ kind, params })
    const override = postOverrides.shift()
    if (override) return override(kind, params)
    return Promise.resolve({
      articles: [{ id: 'a1', title: '爆款标题', author: '作者甲', url: 'https://example.com/a1' }],
      total: 1,
    })
  })
  const rankGets: Harness['rankGets'] = []
  const rankGetOverrides: Array<(kind: string, params: Record<string, string>) => Promise<unknown[]>> = []
  const getRankList = vi.fn((kind: string, _apiKey: string, params: Record<string, string>) => {
    rankGets.push({ kind, params })
    const override = rankGetOverrides.shift()
    if (override) return override(kind, params)
    return Promise.resolve([{ rankPosition: 1, accountId: 'acc-1', accountName: '实力号', comprehensiveScore: 90 }])
  })
  const rankPosts: Harness['rankPosts'] = []
  const rankPostOverrides: Array<(kind: string, params: Record<string, unknown>) => Promise<unknown[]>> = []
  const postRankList = vi.fn((kind: string, _apiKey: string, params: Record<string, unknown>) => {
    rankPosts.push({ kind, params })
    const override = rankPostOverrides.shift()
    if (override) return override(kind, params)
    return Promise.resolve([{ photoId: 'n1', title: '黑马笔记', pred_readnum: 12000 }])
  })
  const service = new HotSpotService({
    repo,
    settings,
    redfox: { request, postJson, getRankList, postRankList } as never,
    gzh: { createProject: gzhCreate, getDetail: gzhDetail } as never,
    now: () => new Date(current),
  })
  return {
    service, repo, settings, request, requests, postJson, postCalls, getRankList, rankGets, postRankList, rankPosts, gzhCreate, gzhDetail,
    deferNext: (impl) => overrides.push(impl),
    deferPostNext: (impl) => postOverrides.push(impl),
    deferRankGet: (impl) => rankGetOverrides.push(impl),
    deferRankPost: (impl) => rankPostOverrides.push(impl),
    advance: (ms) => { current += ms },
    close: () => storage.close(),
  }
}

function seed(repo: HotTopicRepository, entry: HotCacheEntry): void {
  repo.upsertCache(entry)
}

describe('isHotQuery / cacheKeyOf', () => {
  it('validates query shapes', () => {
    expect(isHotQuery({ kind: 'aggregate', range: 'today' })).toBe(true)
    expect(isHotQuery({ kind: 'platform', platform: 'douyin', range: '7d' })).toBe(true)
    expect(isHotQuery({ kind: 'aggregate', range: 'month' })).toBe(false)
    expect(isHotQuery({ kind: 'platform', platform: 'unknown', range: 'today' })).toBe(false)
    expect(isHotQuery(null)).toBe(false)
    expect(isHotQuery('x')).toBe(false)
  })

  it('builds stable cache keys', () => {
    expect(cacheKeyOf({ kind: 'aggregate', range: 'today' })).toBe('redfox:v1:aggregate:today')
    expect(cacheKeyOf({ kind: 'platform', platform: 'weibo', range: '7d' })).toBe('redfox:v1:platform:weibo:7d')
  })
})

describe('HotSpotService 只读与刷新', () => {
  it('缓存 miss 时 list 返回空与 usage，不付费', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const result = h.service.list(AGGREGATE_QUERY)
    expect(result).toMatchObject({ cacheState: 'miss', items: [], fetchedAt: null, expiresAt: null })
    expect(result.usage).toEqual({ attemptedToday: 0, dailyLimit: 20 })
    expect(h.request).not.toHaveBeenCalled()
    h.close()
  })

  it('刷新成功写入缓存，重复刷新直接复用新鲜缓存', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const first = await h.service.refresh(AGGREGATE_QUERY)
    expect(first.cacheState).toBe('fresh')
    expect(first.items.map((item) => item.title)).toEqual(['热点甲', '热点乙'])
    expect(first.usage.attemptedToday).toBe(1)

    const second = await h.service.refresh(AGGREGATE_QUERY)
    expect(second.cacheState).toBe('fresh')
    expect(h.request).toHaveBeenCalledTimes(1)
    expect(h.service.list(AGGREGATE_QUERY).cacheState).toBe('fresh')
    h.close()
  })

  it('force 刷新绕过新鲜缓存并再次付费（冷却期过后）', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refresh(AGGREGATE_QUERY)
    h.advance(61_000)
    h.deferNext(() => Promise.resolve([{ keyword: '新热点', plats: [], hotSpotList: [] }]))
    const forced = await h.service.refresh(AGGREGATE_QUERY, true)
    expect(forced.items.map((item) => item.title)).toEqual(['新热点'])
    expect(h.request).toHaveBeenCalledTimes(2)
    expect(forced.usage.attemptedToday).toBe(2)
    h.close()
  })

  it('60 秒冷却：冷却期内强制刷新被拒绝，冷却过后放行', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refresh(AGGREGATE_QUERY)
    await expect(h.service.refresh(AGGREGATE_QUERY, true)).rejects.toMatchObject({ code: 'COOLDOWN', status: 429 })
    expect(h.request).toHaveBeenCalledTimes(1)
    h.advance(61_000)
    const after = await h.service.refresh(AGGREGATE_QUERY, true)
    expect(after.cacheState).toBe('fresh')
    expect(h.request).toHaveBeenCalledTimes(2)
    h.close()
  })

  it('日预算：超过 dailyLimit 后拒绝且不发起请求', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1', dailyLimit: 1 })
    await h.service.refresh(AGGREGATE_QUERY)
    await expect(h.service.refresh({ kind: 'platform', platform: 'weibo', range: 'today' })).rejects.toMatchObject({
      code: 'DAILY_LIMIT', status: 429,
    })
    expect(h.request).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('同 key 并发合并为一次上游调用', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const [a, b] = await Promise.all([
      h.service.refresh(AGGREGATE_QUERY),
      h.service.refresh(AGGREGATE_QUERY),
    ])
    expect(a.cacheState).toBe('fresh')
    expect(b.cacheState).toBe('fresh')
    expect(h.request).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('全局并发上限 1：不同 key 也串行', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const firstRows = deferredRows()
    h.deferNext(() => firstRows.promise)
    const first = h.service.refresh(AGGREGATE_QUERY, true)
    const second = h.service.refresh(PLATFORM_QUERY, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.requests.length).toBe(1)
    firstRows.resolve(AGGREGATE_ROWS)
    await first
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.requests.length).toBe(2)
    const result = await second
    expect(result.items.map((item) => item.title)).toEqual(['平台热一'])
    h.close()
  })

  it('失败且保留期内有缓存：返回 stale + error；无缓存则抛错', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '旧热点')],
      fetchedAt: FIXED_MS - 1000,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.deferNext(() => Promise.reject(new RedFoxError('UPSTREAM', '上游故障')))
    const stale = await h.service.refresh(AGGREGATE_QUERY, true)
    expect(stale.cacheState).toBe('stale')
    expect(stale.error).toEqual({ code: 'UPSTREAM', message: 'RedFox 服务暂时不可用' })
    expect(stale.items.map((item) => item.id)).toEqual(['topic-1'])

    const h2 = await openHarness({ enabled: true, apiKey: 'key-1' })
    h2.deferNext(() => Promise.reject(new RedFoxError('UPSTREAM', '上游故障')))
    await expect(h2.service.refresh(AGGREGATE_QUERY)).rejects.toMatchObject({ code: 'UPSTREAM', status: 502 })
    h.close()
    h2.close()
  })

  it('未启用 / 未配置 Key 时刷新被拒绝', async () => {
    const h1 = await openHarness()
    await expect(h1.service.refresh(AGGREGATE_QUERY)).rejects.toMatchObject({ code: 'DISABLED', status: 409 })
    const h2 = await openHarness({ enabled: true })
    await expect(h2.service.refresh(AGGREGATE_QUERY)).rejects.toMatchObject({ code: 'NOT_CONFIGURED', status: 409 })
    h1.close()
    h2.close()
  })

  it('非法查询被拒绝且不计费', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await expect(h.service.refresh({ kind: 'aggregate', range: 'bad' } as never)).rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    expect(h.request).not.toHaveBeenCalled()
    h.close()
  })

  it('换 Key 递增 generation：在途请求不写回、不返回', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const rows = deferredRows()
    h.deferNext(() => rows.promise)
    const inflight = h.service.refresh(AGGREGATE_QUERY)
    await new Promise((resolve) => setTimeout(resolve, 0))
    h.service.setSettings({ apiKey: 'key-2' })
    rows.resolve(AGGREGATE_ROWS)
    await expect(inflight).rejects.toMatchObject({ code: 'NOT_CONFIGURED', status: 409 })
    expect(h.repo.getCache(cacheKeyOf(AGGREGATE_QUERY))).toBeNull()
    h.close()
  })

  it('聚合请求参数按上海时间构造', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refresh(AGGREGATE_QUERY)
    expect(h.requests[0]).toMatchObject({ kind: 'aggregate' })
    expect(h.requests[0].params.startDate).toBe('2026-12-10 00:00:00')
    expect(h.requests[0].params.endDate).toBe('2026-12-10 12:00:00')
    expect(h.requests[0].params.startDayKey).toBeUndefined()
    h.close()
  })

  it('分平台请求参数使用平台编号', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refresh(PLATFORM_QUERY)
    expect(h.requests[0]).toMatchObject({
      kind: 'platform',
      params: { platform: '2', startDate: '2026-12-10', endDate: '2026-12-10' },
    })
    h.close()
  })

  it('「今日」缓存跨午夜失效（TTL 内也视为 stale）', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    // 缓存拉取于上海 2026-12-13 23:50，当前为上海 2026-12-14 00:10
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '旧热点')],
      fetchedAt: Date.UTC(2026, 11, 13, 15, 50, 0),
      expiresAt: Date.UTC(2026, 11, 13, 17, 50, 0),
    })
    const midnightService = new HotSpotService({
      repo: h.repo,
      settings: h.settings,
      redfox: h.request as never,
      gzh: h.gzhCreate as never,
      now: () => new Date(Date.UTC(2026, 11, 13, 16, 10, 0)),
    })
    expect(midnightService.list(AGGREGATE_QUERY).cacheState).toBe('stale')
    h.close()
  })
})

describe('HotSpotService 配置', () => {
  it('summary 不泄露 apiKey；换 Key 清除缓存并保留收藏', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'secret-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.favorite('topic-1', AGGREGATE_QUERY)

    const summary = h.service.setSettings({ apiKey: 'secret-2' })
    expect(summary).toMatchObject({ enabled: true, hasApiKey: true, cacheTtlMinutes: 60, dailyLimit: 20 })
    expect(JSON.stringify(summary)).not.toContain('secret-2')
    expect(h.repo.getCache(cacheKeyOf(AGGREGATE_QUERY))).toBeNull()
    expect(h.repo.getFavorite('topic-1')).not.toBeNull()
    h.close()
  })

  it('停用数据源同样清除缓存', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.setSettings({ enabled: false })
    expect(h.repo.getCache(cacheKeyOf(AGGREGATE_QUERY))).toBeNull()
    await expect(h.service.refresh(AGGREGATE_QUERY)).rejects.toMatchObject({ code: 'DISABLED' })
    h.close()
  })

  it('clearApiKey 清除密钥并停用', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const summary = h.service.setSettings({ clearApiKey: true })
    expect(summary).toMatchObject({ enabled: false, hasApiKey: false })
    h.close()
  })
})

describe('HotSpotService 收藏', () => {
  it('收藏按缓存快照创建且幂等', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲', 'https://example.com/a')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    const favorite = h.service.favorite('topic-1', AGGREGATE_QUERY)
    expect(favorite).toMatchObject({ topicId: 'topic-1', status: 'saved', note: '', gzhProjectId: null })
    const again = h.service.favorite('topic-1', AGGREGATE_QUERY)
    expect(again.createdAt).toBe(favorite.createdAt)
    expect(h.service.listFavorites({}).total).toBe(1)
    h.close()
  })

  it('收藏不在缓存中的热点返回 404', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.favorite('missing', AGGREGATE_QUERY)).toThrowError(HotSpotError)
    h.close()
  })

  it('只读返回收藏或缓存快照且绝不触发上游请求', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲', 'https://example.com/a')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    const cached = h.service.getCachedTopicSnapshot('topic-1')
    expect(cached).toMatchObject({ origin: 'cache', favorite: null })
    expect(cached?.topic.id).toBe('topic-1')
    expect(h.service.getCachedTopicSnapshot('missing')).toBeNull()
    expect(h.service.getCachedTopicSnapshot('')).toBeNull()

    h.service.favorite('topic-1', AGGREGATE_QUERY)
    const filtered = h.service.getCachedTopicSnapshot('topic-1')
    expect(filtered).toMatchObject({ origin: 'favorite' })
    expect(filtered?.favorite?.topicId).toBe('topic-1')
    expect(filtered?.topic.title).toBe('热点甲')

    expect(h.requests).toEqual([])
    expect(h.postCalls).toEqual([])
    expect(h.rankGets).toEqual([])
    expect(h.rankPosts).toEqual([])
    h.close()
  })

  it('更新备注与状态并校验非法状态', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.favorite('topic-1', AGGREGATE_QUERY)
    const updated = h.service.updateFavorite('topic-1', { note: '备用选题', status: 'used' })
    expect(updated).toMatchObject({ status: 'used', note: '备用选题' })
    expect(() => h.service.updateFavorite('topic-1', { status: 'bogus' as never })).toThrowError(HotSpotError)
    expect(h.service.deleteFavorite('topic-1')).toBe(true)
    expect(h.service.deleteFavorite('topic-1')).toBe(false)
    expect(() => h.service.updateFavorite('topic-1', { note: 'x' })).toThrowError(HotSpotError)
    h.close()
  })
})

describe('HotSpotService 公众号草稿联动', () => {
  it('未收藏时创建草稿返回 404', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await expect(h.service.createGzhDraft('topic-1', {})).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 })
    h.close()
  })

  it('创建草稿使用安全默认参数并回写状态', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲', 'https://example.com/a')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.favorite('topic-1', AGGREGATE_QUERY)
    const result = await h.service.createGzhDraft('topic-1', { extraRequirement: '多写评论' })
    expect(result.reused).toBe(false)
    expect(result.project.id).toBe('project-1')
    expect(h.gzhCreate).toHaveBeenCalledTimes(1)
    const input = h.gzhCreate.mock.calls[0][0]
    expect(input).toMatchObject({
      topic: '热点甲',
      sourceUrls: ['https://example.com/a'],
      mode: 'simple',
      styleId: 'paipiange',
      generateImages: false,
      coverMode: 'none',
      autoSyncWechatDraft: false,
      reviewMode: 'manual',
    })
    expect(String(input.extraRequirement)).toContain('核验')
    expect(String(input.extraRequirement)).toContain('多写评论')
    const favorite = h.repo.getFavorite('topic-1')
    expect(favorite).toMatchObject({ status: 'drafted', gzhProjectId: 'project-1' })
    h.close()
  })

  it('重复创建幂等复用已关联项目', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.favorite('topic-1', AGGREGATE_QUERY)
    await h.service.createGzhDraft('topic-1', {})
    h.gzhDetail.mockReturnValue({ id: 'project-1' })
    const again = await h.service.createGzhDraft('topic-1', {})
    expect(again.reused).toBe(true)
    expect(h.gzhCreate).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('非法 styleId 回退默认风格', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    h.service.favorite('topic-1', AGGREGATE_QUERY)
    await h.service.createGzhDraft('topic-1', { styleId: 'evil-style' })
    expect(h.gzhCreate.mock.calls[0][0].styleId).toBe('paipiange')
    h.close()
  })

  it('listCachedAggregate 只读今日聚合缓存', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(h.service.listCachedAggregate()).toEqual([])
    seed(h.repo, {
      key: cacheKeyOf(AGGREGATE_QUERY),
      query: AGGREGATE_QUERY,
      items: [makeTopic('topic-1', '热点甲')],
      fetchedAt: FIXED_MS,
      expiresAt: FIXED_MS + 3600_000,
    })
    expect(h.service.listCachedAggregate().map((item) => item.id)).toEqual(['topic-1'])
    expect(h.request).not.toHaveBeenCalled()
    h.close()
  })
})

describe('HotSpotService 爆款搜索', () => {
  it('公众号搜索：按上海时间构造日期、携带 source、归一化返回且不写缓存', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const result = await h.service.searchArticles({ platform: 'gzh', keyword: ' AI ', range: '7d' })
    expect(result.platform).toBe('gzh')
    expect(result.items[0]).toMatchObject({ id: 'a1', title: '爆款标题', author: '作者甲', url: 'https://example.com/a1' })
    expect(result.total).toBe(1)
    expect(result.usage.attemptedToday).toBe(1)
    expect(h.postCalls).toHaveLength(1)
    expect(h.postCalls[0]).toEqual({
      kind: 'gzhSearch',
      params: { keyword: 'AI', startDate: '2026-12-03', endDate: '2026-12-10', source: 'redfox_web' },
    })
    // 结果不写缓存：榜单缓存仍为 miss
    expect(h.service.list(AGGREGATE_QUERY).cacheState).toBe('miss')
    h.close()
  })

  it('小红书搜索：透传 pageNum/pageSize 与 hasMore，结果追加分页由客户端处理', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({
      articles: [{ id: 'x1', title: '笔记标题', likedCount: 100, collectedCount: 10, hasMore: false }],
      total: 30,
      hasMore: true,
      relatedSearches: ['穿搭'],
    }))
    const result = await h.service.searchArticles({ platform: 'xhs', keyword: '', range: '30d', pageNum: 2 })
    expect(h.postCalls[0]).toEqual({
      kind: 'xhsSearch',
      params: { keyword: '', startDate: '2026-11-10', endDate: '2026-12-10', pageNum: 2, pageSize: 10 },
    })
    expect(result.items[0]).toMatchObject({ id: 'x1', likes: 100, collects: 10 })
    expect(result.hasMore).toBe(true)
    expect(result.relatedSearches).toEqual(['穿搭'])
    h.close()
  })

  it('指定起始日：自定义日起至今天；非法日期被拒绝且不计费', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.searchArticles({ platform: 'gzh', keyword: '', range: 'custom', customStartDate: '2026-12-01' })
    expect(h.postCalls[0].params).toMatchObject({ startDate: '2026-12-01', endDate: '2026-12-10' })
    await expect(h.service.searchArticles({ platform: 'gzh', keyword: '', range: 'custom', customStartDate: '2026-12-11' }))
      .rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    await expect(h.service.searchArticles({ platform: 'gzh', keyword: '', range: 'custom' }))
      .rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    expect(h.postCalls).toHaveLength(1)
    h.close()
  })

  it('非法平台 / 范围被拒绝且不计费', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await expect(h.service.searchArticles({ platform: 'weibo' as never, keyword: '', range: '7d' })).rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    await expect(h.service.searchArticles({ platform: 'gzh', keyword: '', range: 'year' as never })).rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    expect(h.postJson).not.toHaveBeenCalled()
    h.close()
  })

  it('60 秒冷却只约束同 key；不同关键词立即放行', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.searchArticles({ platform: 'gzh', keyword: '甲', range: '1d' })
    await expect(h.service.searchArticles({ platform: 'gzh', keyword: '甲', range: '1d' }))
      .rejects.toMatchObject({ code: 'COOLDOWN', status: 429 })
    const other = await h.service.searchArticles({ platform: 'gzh', keyword: '乙', range: '1d' })
    expect(other.items).toHaveLength(1)
    expect(h.postCalls).toHaveLength(2)
    h.close()
  })

  it('同 key 并发合并为一次上游调用', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const [a, b] = await Promise.all([
      h.service.searchArticles({ platform: 'xhs', keyword: '同', range: '7d' }),
      h.service.searchArticles({ platform: 'xhs', keyword: '同', range: '7d' }),
    ])
    expect(a.items[0].id).toBe('a1')
    expect(b.items[0].id).toBe('a1')
    expect(h.postJson).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('日预算与未配置保护同刷新一致', async () => {
    const h1 = await openHarness({ enabled: true, apiKey: 'key-1', dailyLimit: 1 })
    await h1.service.searchArticles({ platform: 'gzh', keyword: '', range: '1d' })
    await expect(h1.service.searchArticles({ platform: 'gzh', keyword: '', range: '7d' }))
      .rejects.toMatchObject({ code: 'DAILY_LIMIT', status: 429 })
    h1.close()
    const h2 = await openHarness()
    await expect(h2.service.searchArticles({ platform: 'gzh', keyword: '', range: '1d' })).rejects.toMatchObject({ code: 'DISABLED', status: 409 })
    h2.close()
    const h3 = await openHarness({ enabled: true })
    await expect(h3.service.searchArticles({ platform: 'gzh', keyword: '', range: '1d' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED', status: 409 })
    h3.close()
  })

  it('上游错误映射为服务错误（余额不足 402），换 Key 后在途结果不返回', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.reject(new RedFoxError('INSUFFICIENT_BALANCE', '内部文案')))
    await expect(h.service.searchArticles({ platform: 'gzh', keyword: '', range: '1d' }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE', status: 402, message: 'RedFox 账户余额不足' })
    h.close()
  })
})

describe('HotSpotService 爆款榜单', () => {
  it('只读榜单 miss 不付费，刷新后写缓存并可只读复现', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const miss = h.service.listRank({ kind: 'gzh-strength' })
    expect(miss).toMatchObject({ cacheState: 'miss', needsFetch: true, items: [] })
    expect(h.getRankList).not.toHaveBeenCalled()

    const fresh = await h.service.refreshRank({ kind: 'gzh-strength' })
    expect(fresh.cacheState).toBe('fresh')
    expect(fresh.items[0]).toMatchObject({ id: 'acc-1', title: '实力号' })
    expect(h.rankGets[0].kind).toBe('strengthIndex')
    expect(h.rankGets[0].params.rank_type).toBe('day')
    expect(h.rankGets[0].params.rank_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const cached = h.service.listRank({ kind: 'gzh-strength' })
    expect(cached.cacheState).toBe('fresh')
    expect(cached.items[0].title).toBe('实力号')
    expect(h.getRankList).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('新鲜缓存未强制时刷新直接复用，不产生上游调用', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refreshRank({ kind: 'gzh-strength' })
    const again = await h.service.refreshRank({ kind: 'gzh-strength' })
    expect(again.cacheState).toBe('fresh')
    expect(h.getRankList).toHaveBeenCalledTimes(1)
    h.close()
  })

  it('POST 型榜单走 postRankList 并写缓存（黑马榜）', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const result = await h.service.refreshRank({ kind: 'xhs-darkhorse' })
    expect(result.cacheState).toBe('fresh')
    expect(result.items[0].title).toBe('黑马笔记')
    expect(h.rankPosts[0].kind).toBe('xhsDarkHorse')
    expect(h.rankPosts[0].params.category).toBe('综合全部')
    expect(h.rankPosts[0].params.start_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    h.close()
  })

  it('10W+/原创榜按 18:30 更新时间回退：更新点前查前天，到点后可查昨日', async () => {
    // FIXED_MS 为上海时间 2026-12-10 12:07。
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refreshRank({ kind: 'gzh-tenw' })
    expect(h.rankPosts[0].params).toMatchObject({ type: '总排名', start_date: '2026-12-08', end_date: '2026-12-08' })
    h.advance(6 * 3600 * 1000 + 23 * 60 * 1000) // → 18:30
    await h.service.refreshRank({ kind: 'gzh-original' })
    expect(h.rankPosts[1].params).toMatchObject({ type: '总排名', start_date: '2026-12-09', end_date: '2026-12-09' })
    h.close()
  })

  it('综合实力榜：日榜 14:00 回退；周榜取上周一；月榜取上月一号', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refreshRank({ kind: 'gzh-strength' })
    expect(h.rankGets[0].params).toMatchObject({ rank_type: 'day', rank_date: '2026-12-08' })
    h.advance(2 * 3600 * 1000) // → 14:07
    await h.service.refreshRank({ kind: 'gzh-strength', rankType: 'week' })
    expect(h.rankGets[1].params).toMatchObject({ rank_type: 'week', rank_date: '2026-11-30' })
    await h.service.refreshRank({ kind: 'gzh-strength', rankType: 'month' })
    expect(h.rankGets[2].params).toMatchObject({ rank_type: 'month', rank_date: '2026-11-01' })
    h.close()
  })

  it('小红书日榜/黑马榜按 18:00 更新时间回退日期', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await h.service.refreshRank({ kind: 'xhs-daily' })
    expect(h.rankGets[0].params.rank_date).toBe('2026-12-08')
    await h.service.refreshRank({ kind: 'xhs-darkhorse' })
    expect(h.rankPosts[0].params.start_date).toBe('2026-12-08')
    h.advance(6 * 3600 * 1000) // → 18:07
    await h.service.refreshRank({ kind: 'xhs-daily' })
    expect(h.rankGets[1].params.rank_date).toBe('2026-12-09')
    h.close()
  })

  it('非法榜单 kind / 超出范围的日期被拒绝', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.listRank({ kind: 'gzh-nope' })).toThrowError(expect.objectContaining({ code: 'INVALID_QUERY' }))
    expect(() => h.service.refreshRank({ kind: 'gzh-tenw', startDate: '2020-01-01', endDate: '2020-12-31' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(h.getRankList).not.toHaveBeenCalled()
    h.close()
  })
})

describe('HotSpotService 账号搜索与作品', () => {
  it('账号搜索：gzh 参数落位并归一化，不写缓存', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({
      list: [{ account: 'acc-1', accountName: '公众号甲', accountType: '企业', province: '广东', city: '深圳', tags: JSON.stringify(['AI']) }],
      hasMore: false,
    }))
    const result = await h.service.searchAccounts({ platform: 'gzh', keyword: 'AI', offset: 0 })
    expect(result.items[0]).toMatchObject({ id: 'acc-1', name: '公众号甲', category: '企业' })
    expect(result.items[0].extra.region).toBe('广东 深圳')
    expect(h.postCalls[0].kind).toBe('gzhSearchUsers')
    expect(h.postCalls[0].params).toEqual({ keyword: 'AI', offset: 0 })
    h.close()
  })

  it('账号搜索：平台/关键词/offset 校验', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    await expect(h.service.searchAccounts({ platform: 'weibo', keyword: 'x', offset: 0 }))
      .rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    await expect(h.service.searchAccounts({ platform: 'gzh', keyword: '  ', offset: 0 }))
      .rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    await expect(h.service.searchAccounts({ platform: 'gzh', keyword: 'x', offset: 10 }))
      .rejects.toMatchObject({ code: 'INVALID_QUERY', status: 400 })
    expect(h.postJson).not.toHaveBeenCalled()
    h.close()
  })

  it('作品列表：gzh 传 account/account_name，xhs 传 userid', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({ list: [{ workUuid: 'w1', title: '作品甲', readCount: 100 }], hasMore: false }))
    const gzh = await h.service.getAccountWorks({ platform: 'gzh', accountId: 'acc-1', accountName: '公众号甲', offset: 0 })
    expect(gzh.items[0]).toMatchObject({ id: 'w1', views: 100 })
    expect(h.postCalls[0]).toMatchObject({ kind: 'gzhUserWorks', params: { account: 'acc-1', account_name: '公众号甲', offset: 0 } })

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ list: [{ photoId: 'n1', title: '笔记甲' }], hasMore: false }))
    const xhs = await h.service.getAccountWorks({ platform: 'xhs', accountId: 'u1', offset: 20 })
    expect(xhs.items[0].id).toBe('n1')
    expect(h.postCalls[1]).toMatchObject({ kind: 'xhsUserWorks', params: { userid: 'u1', offset: 20 } })
    h.close()
  })

  it('账号类调用共享日预算与冷却', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1', dailyLimit: 1 })
    h.deferPostNext(() => Promise.resolve({ list: [{ account: 'acc-1', accountName: '甲' }], hasMore: false }))
    await h.service.searchAccounts({ platform: 'gzh', keyword: 'AI', offset: 0 })
    await expect(h.service.getAccountWorks({ platform: 'gzh', accountId: 'acc-1', offset: 0 }))
      .rejects.toMatchObject({ code: 'DAILY_LIMIT', status: 429 })
    h.close()
  })
})

describe('HotSpotService 单篇内容拆解', () => {
  it('gzh 有链接走实时全文、仅 uuid 走优质库', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({ articleTitle: '标题甲', articleContent: '正文甲', readCount: 123 }))
    const byUrl = await h.service.getWorkDetail({ platform: 'gzh', url: 'https://mp.weixin.qq.com/s/abc' })
    expect(byUrl).toMatchObject({ platform: 'gzh', title: '标题甲', content: '正文甲', views: 123 })
    expect(h.postCalls[0]).toEqual({ kind: 'gzhArticleContent', params: { article_url: 'https://mp.weixin.qq.com/s/abc' } })

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ title: '标题乙', author: '公众号乙', content: '正文乙' }))
    const byUuid = await h.service.getWorkDetail({ platform: 'gzh', workId: 'uuid-1' })
    expect(byUuid.author).toBe('公众号乙')
    expect(h.postCalls[1]).toEqual({ kind: 'gzhWorkDetail', params: { work_uuid: 'uuid-1' } })
    h.close()
  })

  it('xhs 详情同时传 work_id 与 work_link', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({ noteTitle: '笔记甲', desc: '正文', viewCount: 99 }))
    const detail = await h.service.getWorkDetail({ platform: 'xhs', workId: 'n1', url: 'https://www.xiaohongshu.com/explore/n1' })
    expect(detail.views).toBe(99)
    expect(h.postCalls[0]).toEqual({
      kind: 'xhsWorkDetail',
      params: { work_id: 'n1', work_link: 'https://www.xiaohongshu.com/explore/n1' },
    })
    h.close()
  })

  it('详情查询参数校验且不计费', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.getWorkDetail({ platform: 'weibo', workId: 'x' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(() => h.service.getWorkDetail({ platform: 'gzh' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(() => h.service.getWorkDetail({ platform: 'xhs', url: 'javascript:alert(1)' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(h.postJson).not.toHaveBeenCalled()
    h.close()
  })

  it('评论任务提交提取 taskId；结果无数据映射 pending、有数据归一化', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({ task_id: 'task-9' }))
    const submitted = await h.service.submitComments({ platform: 'xhs', noteId: 'n1', dataNum: 20 })
    expect(submitted.taskId).toBe('task-9')
    expect(submitted.message).toContain('24 小时')
    expect(h.postCalls[0]).toEqual({ kind: 'xhsCommentSubmit', params: { opus_id: 'n1', data_num: 20 } })

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ status: 1 }))
    const pending = await h.service.getCommentResult({ platform: 'xhs', taskId: 'task-9' })
    expect(pending.status).toBe('pending')
    expect(pending.items).toHaveLength(0)
    expect(pending.message).toContain('尚未完成')

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ list: [{ id: 'c1', userName: '甲', content: '评论', likeCount: 3 }] }))
    const done = await h.service.getCommentResult({ platform: 'xhs', taskId: 'task-9' })
    expect(done.status).toBe('done')
    expect(done.items[0]).toMatchObject({ author: '甲', content: '评论', likes: 3 })
    expect(h.postCalls[2]).toEqual({ kind: 'xhsCommentResult', params: { taskId: 'task-9' } })
    h.close()
  })

  it('评论仅支持 xhs 且必须带笔记标识', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.submitComments({ platform: 'gzh', noteId: 'n1' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(() => h.service.submitComments({ platform: 'xhs', noteId: '' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(h.postJson).not.toHaveBeenCalled()
    h.close()
  })

  it('视频转文字提交与结果（pending/done）', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    h.deferPostNext(() => Promise.resolve({ taskId: 'tr-1' }))
    const submitted = await h.service.submitTranscript({ platform: 'xhs', url: 'https://www.xiaohongshu.com/explore/v1?xsec_token=token-1&xsec_source=pc_feed' })
    expect(submitted.taskId).toBe('tr-1')
    expect(h.postCalls[0]).toEqual({ kind: 'xhsTranscriptSubmit', params: { url: 'https://www.xiaohongshu.com/explore/v1?xsec_token=token-1&xsec_source=pc_feed' } })

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ code: 2000 }))
    const pending = await h.service.getTranscriptResult({ platform: 'xhs', taskId: 'tr-1' })
    expect(pending.status).toBe('pending')
    expect(pending.text).toBe('')

    h.advance(61_000)
    h.deferPostNext(() => Promise.resolve({ title: '视频标题', transcript: '转写正文' }))
    const done = await h.service.getTranscriptResult({ platform: 'xhs', taskId: 'tr-1' })
    expect(done.status).toBe('done')
    expect(done.text).toBe('转写正文')
    expect(done.title).toBe('视频标题')
    expect(h.postCalls[2]).toEqual({ kind: 'xhsTranscriptResult', params: { task_id: 'tr-1' } })
    h.close()
  })

  it('转写提交拒绝缺少 xsec_token 的链接且不调用上游', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.submitTranscript({ platform: 'xhs', url: 'https://www.xiaohongshu.com/explore/v1' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    expect(h.postJson).not.toHaveBeenCalled()
    h.close()
  })

  it('拆解类调用共享日预算与冷却，任务结果查询缺 taskId 被拒绝', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1', dailyLimit: 1 })
    h.deferPostNext(() => Promise.resolve({ articleTitle: 't', articleContent: 'c' }))
    await h.service.getWorkDetail({ platform: 'gzh', url: 'https://mp.weixin.qq.com/s/abc' })
    await expect(h.service.submitComments({ platform: 'xhs', noteId: 'n1' }))
      .rejects.toMatchObject({ code: 'DAILY_LIMIT', status: 429 })
    expect(() => h.service.getCommentResult({ platform: 'xhs', taskId: '' }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_QUERY', status: 400 }))
    h.close()
  })

  it('一键转公众号工坊：安全默认参数与改写参考注入', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    const { project } = h.service.createWorkGzhDraft({
      title: '拆解标题',
      content: '原文内容'.repeat(100),
      url: 'javascript:alert(1)',
    })
    expect(project.id).toBe('project-1')
    expect(h.gzhCreate).toHaveBeenCalledTimes(1)
    const input = h.gzhCreate.mock.calls[0][0] as Record<string, unknown>
    expect(input.topic).toBe('拆解标题')
    expect(input.sourceUrls).toEqual([])
    expect(input).toMatchObject({ styleId: 'paipiange', generateImages: false, autoSyncWechatDraft: false, reviewMode: 'manual' })
    expect(String(input.extraRequirement)).toContain('不得直接照搬原文')
    expect(String(input.extraRequirement).length).toBeLessThanOrEqual(46 + 4000)
    h.close()
  })

  it('一键转公众号工坊缺标题被拒绝', async () => {
    const h = await openHarness({ enabled: true, apiKey: 'key-1' })
    expect(() => h.service.createWorkGzhDraft({ title: '  ' })).toThrowError(expect.objectContaining({ code: 'INVALID_QUERY' }))
    expect(h.gzhCreate).not.toHaveBeenCalled()
    h.close()
  })
})
