/**
 * 热点雷达 Host API 客户端。GET 只读缓存；POST refresh/test 必须带 confirmPaid。
 */

import type {
  AccountSearchQuery,
  AccountSearchResult,
  AccountWorksResult,
  AccountWorkQuery,
  ArticleSearchQuery,
  ArticleSearchResult,
  HotFavorite,
  HotFavoriteListResult,
  HotListResult,
  HotQuery,
  RankQuery,
  RankResult,
  RedFoxSummary,
} from '../../../shared/hotspot/types'
import { apiFetch } from './client'

export type {
  AccountInfoItem,
  AccountSearchQuery,
  AccountSearchResult,
  AccountSortType,
  AccountWorkItem,
  AccountWorkQuery,
  AccountWorksResult,
  ArticleSearchItem,
  ArticleSearchPlatform,
  ArticleSearchQuery,
  ArticleSearchRange,
  ArticleSearchResult,
  HotFavorite,
  HotFavoriteListResult,
  HotListResult,
  HotQuery,
  HotRange,
  HotPlatform,
  RadarTopic,
  RankItem,
  RankKind,
  RankMetric,
  RankPlatform,
  RankQuery,
  RankResult,
  RedFoxSummary,
} from '../../../shared/hotspot/types'

export async function getHotSpotSettings(): Promise<RedFoxSummary> {
  const data = await apiFetch<{ settings: RedFoxSummary }>('.hotspot.settings')
  return data.settings
}

export async function updateHotSpotSettings(patch: {
  enabled?: boolean
  apiKey?: string
  clearApiKey?: boolean
  cacheTtlMinutes?: 30 | 60 | 120
  dailyLimit?: number
}): Promise<RedFoxSummary> {
  const data = await apiFetch<{ settings: RedFoxSummary }>('.hotspot.settings', {
    method: 'POST',
    body: JSON.stringify(patch),
  })
  return data.settings
}

/** 测试连接（与刷新同一路径，产生一次聚合调用，可能收费）。 */
export async function testHotSpotConnection(): Promise<HotListResult> {
  return apiFetch<HotListResult>('.hotspot.test', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true }),
  })
}

/** 只读列表：绝不产生第三方请求。 */
export async function getHotSpotList(query: HotQuery): Promise<HotListResult> {
  const qs = new URLSearchParams({ kind: query.kind, range: query.range })
  if (query.kind === 'platform') qs.set('platform', query.platform)
  return apiFetch<HotListResult>(`.hotspot.list?${qs.toString()}`)
}

/** 付费刷新（同 key 并发合并；需用户确认）。 */
export async function refreshHotSpot(query: HotQuery, force = false): Promise<HotListResult> {
  return apiFetch<HotListResult>('.hotspot.refresh', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true, query, force }),
  })
}

/** 爆款文章搜索（每次查询/翻页均为真实上游调用，可能收费）。 */
export async function searchHotArticles(query: ArticleSearchQuery): Promise<ArticleSearchResult> {
  return apiFetch<ArticleSearchResult>('.hotspot.searchArticles', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true, ...query }),
  })
}

/** 只读榜单：只读本地缓存，绝不产生第三方请求。 */
export async function getHotRankList(query: RankQuery): Promise<RankResult> {
  const qs = new URLSearchParams({ kind: query.kind })
  if (query.category) qs.set('category', query.category)
  if (query.rankDate) qs.set('rankDate', query.rankDate)
  if (query.rankType) qs.set('rankType', query.rankType)
  if (query.page) qs.set('page', String(query.page))
  if (query.startDate) qs.set('startDate', query.startDate)
  if (query.endDate) qs.set('endDate', query.endDate)
  return apiFetch<RankResult>(`.hotspot.rank?${qs.toString()}`)
}

/** 付费榜单刷新（需用户确认）。 */
export async function refreshHotRank(query: RankQuery, force = false): Promise<RankResult> {
  return apiFetch<RankResult>('.hotspot.rank.refresh', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true, query, force }),
  })
}

/** 账号搜索（每次查询均为真实上游调用，可能收费）。 */
export async function searchHotAccounts(query: AccountSearchQuery): Promise<AccountSearchResult> {
  return apiFetch<AccountSearchResult>('.hotspot.searchAccounts', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true, ...query }),
  })
}

/** 账号作品列表（每次翻页均为真实上游调用，可能收费）。 */
export async function getAccountWorks(query: AccountWorkQuery): Promise<AccountWorksResult> {
  return apiFetch<AccountWorksResult>('.hotspot.accountWorks', {
    method: 'POST',
    body: JSON.stringify({ confirmPaid: true, ...query }),
  })
}

export async function listHotFavorites(params?: { status?: string; q?: string; limit?: number; offset?: number }): Promise<HotFavoriteListResult> {
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.q) qs.set('q', params.q)
  if (params?.limit) qs.set('limit', String(params.limit))
  if (params?.offset) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch<HotFavoriteListResult>(`.hotspot.favorites${suffix}`)
}

export async function addHotFavorite(topicId: string, query: HotQuery): Promise<HotFavorite> {
  const data = await apiFetch<{ favorite: HotFavorite }>('.hotspot.favorite', {
    method: 'POST',
    body: JSON.stringify({ topicId, query }),
  })
  return data.favorite
}

export async function updateHotFavorite(topicId: string, patch: { note?: string; status?: string }): Promise<HotFavorite> {
  const data = await apiFetch<{ favorite: HotFavorite }>('.hotspot.favorite.update', {
    method: 'POST',
    body: JSON.stringify({ topicId, ...patch }),
  })
  return data.favorite
}

export async function deleteHotFavorite(topicId: string): Promise<boolean> {
  const data = await apiFetch<{ ok: boolean }>('.hotspot.favorite.delete', {
    method: 'POST',
    body: JSON.stringify({ topicId }),
  })
  return data.ok
}

export interface HotSpotGzhDraftResult {
  project: { id: string; title: string }
  favorite: HotFavorite
  reused: boolean
}

/** 一键写公众号：由收藏快照创建工坊项目（幂等）。 */
export async function createHotSpotGzhDraft(topicId: string, input?: { styleId?: string; extraRequirement?: string }): Promise<HotSpotGzhDraftResult> {
  return apiFetch<HotSpotGzhDraftResult>('.hotspot.createGzhDraft', {
    method: 'POST',
    body: JSON.stringify({ topicId, ...(input ?? {}) }),
  })
}
