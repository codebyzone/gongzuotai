/**
 * 热点雷达核心服务：缓存、预算、并发合并、收藏与公众号草稿联动。
 *
 * - GET/list 绝不发起 RedFox 请求；POST refresh/test 才是付费入口；
 * - 同 key 并发合并为一次上游调用；全局并发上限 1；
 * - 新鲜缓存直接复用；强制刷新受 60 秒冷却与日预算约束；
 * - 失败但缓存仍在保留期时返回 stale + error；无缓存时抛错，绝不 mock 兜底；
 * - 换 Key / 清除 Key / 切换启用状态递增配置 generation：旧账号在途请求
 *   不得写回缓存或结果，并清除旧账号缓存（收藏保留）；
 * - 预算按北京时间自然日，调用前预留（网络失败也可能已计费）。
 */

import type { GzhProjectRecord, GzhStyleId } from '../../shared/gzh/types'
import { isKnownStyleId } from '../../shared/gzh/validation'
import type {
  AccountSearchQuery,
  AccountSearchResult,
  AccountWorksResult,
  AccountWorkQuery,
  ArticleSearchPlatform,
  ArticleSearchQuery,
  ArticleSearchRange,
  ArticleSearchResult,
  HotFavorite,
  HotFavoriteListResult,
  HotFavoriteStatus,
  HotListResult,
  HotQuery,
  RadarTopic,
  RankItem,
  RankKind,
  RankPlatform,
  RankQuery,
  RankResult,
  RedFoxSummary,
} from '../../shared/hotspot/types'
import {
  HOT_PLATFORM_IDS,
  HOT_PLATFORM_LABELS,
  REDFOX_ERROR_MESSAGES,
  RANK_META,
} from '../../shared/hotspot/types'
import type { GzhPipelineService } from '../gzh/GzhPipelineService'
import {
  RedFoxApiClient,
  RedFoxError,
  type RankEndpointKind,
  type RFErrorCode,
} from '../redfox/RedFoxApiClient'
import { normalizeAggregate, normalizePlatform } from '../redfox/normalize'
import { normalizeArticleSearch } from '../redfox/normalizeArticles'
import {
  normalizeGzhAccounts,
  normalizeGzhArticles,
  normalizeGzhGrowth,
  normalizeGzhHeadline,
  normalizeGzhStrength,
  normalizeGzhWorks,
  normalizeXhsAccounts,
  normalizeXhsNotes,
  normalizeXhsWorks,
} from '../redfox/normalizeRanks'
import {
  buildAggregateParams,
  buildArticleSearchDateRange,
  buildPlatformParams,
  DAY_MS,
  isValidDateKey,
  queryDayKey,
  shanghaiDayKey,
  shiftShanghaiDay,
  type AggregateTimeRange,
  type PlatformTimeRange,
} from '../redfox/timeRange'
import type { HotCacheEntry, HotTopicRepository } from '../storage/HotTopicRepository'
import type { SettingsRepository } from '../storage/SettingsRepository'

export type HotSpotErrorCode = RFErrorCode | 'NOT_CONFIGURED' | 'DISABLED' | 'DAILY_LIMIT'
  | 'COOLDOWN' | 'INVALID_QUERY' | 'NOT_FOUND' | 'INVALID_INPUT'

export class HotSpotError extends Error {
  constructor(
    readonly code: HotSpotErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'HotSpotError'
  }
}

export interface HotSpotDeps {
  repo: HotTopicRepository
  settings: SettingsRepository
  redfox: RedFoxApiClient
  gzh: GzhPipelineService
  /** 可注入时钟（测试用）。 */
  now?: () => Date
}

const SCHEMA_VERSION = 'v1'
const COOLDOWN_MS = 60_000
const RETENTION_MS = 7 * DAY_MS
const USAGE_RETENTION_MS = 90 * DAY_MS
const NOTE_MAX = 2000
const QUERY_MAX = 100
const ARTICLE_KEYWORD_MAX = 100
const ARTICLE_PAGE_SIZE = 10
const ARTICLE_PAGE_MAX = 50
const ACCOUNT_KEYWORD_MAX = 100
const ACCOUNT_PAGE_SIZE = 20
const ACCOUNT_OFFSET_MAX = 500
const ACCOUNT_ITEMS_MAX = 50
const RANK_DATE_MAX_BACK_DAYS = 30
const TENW_SPAN_MAX_DAYS = 60
const HEADLINE_PAGE_MAX = 5

export function isHotQuery(value: unknown): value is HotQuery {
  if (!value || typeof value !== 'object') return false
  const query = value as Record<string, unknown>
  const range = query.range
  if (range !== 'today' && range !== 'yesterday' && range !== '7d') return false
  if (query.kind === 'aggregate') return true
  if (query.kind === 'platform') return HOT_PLATFORM_IDS.includes(query.platform as never)
  return false
}

export function cacheKeyOf(query: HotQuery): string {
  if (query.kind === 'aggregate') return `redfox:${SCHEMA_VERSION}:aggregate:${query.range}`
  return `redfox:${SCHEMA_VERSION}:platform:${query.platform}:${query.range}`
}

export class HotSpotService {
  private readonly now: () => Date
  private readonly inflight = new Map<string, Promise<HotListResult>>()
  private readonly searchInflight = new Map<string, Promise<ArticleSearchResult>>()
  private readonly rankInflight = new Map<string, Promise<RankResult>>()
  private readonly accountSearchInflight = new Map<string, Promise<AccountSearchResult>>()
  private readonly accountWorksInflight = new Map<string, Promise<AccountWorksResult>>()
  private readonly cooldownUntil = new Map<string, number>()
  private readonly favoriteLocks = new Map<string, Promise<unknown>>()
  private upstreamChain: Promise<void> = Promise.resolve()
  private generation = 0

  constructor(private readonly deps: HotSpotDeps) {
    this.now = deps.now ?? (() => new Date())
    // 启动时清理过期缓存与久远预算记录（不删收藏）。
    try {
      deps.repo.pruneCache(RETENTION_MS, this.nowMs())
      deps.repo.pruneUsage(USAGE_RETENTION_MS, this.nowMs())
    } catch {
      // 清理失败不阻断服务启动
    }
  }

  private nowMs(): number {
    return this.now().getTime()
  }

  // ---------- 配置 ----------

  getSettings(): RedFoxSummary {
    return this.deps.settings.getRedFoxSummary()
  }

  /** 更新配置；密钥变化递增 generation、清除旧账号缓存（收藏保留）。 */
  setSettings(patch: {
    enabled?: boolean
    apiKey?: string
    clearApiKey?: boolean
    cacheTtlMinutes?: 30 | 60 | 120
    dailyLimit?: number
  }): RedFoxSummary {
    const before = this.deps.settings.getRedFoxConfig()
    const after = this.deps.settings.setRedFoxConfig(patch)
    const keyChanged = before.apiKey !== after.apiKey
    const enabledChanged = before.enabled !== after.enabled
    if (keyChanged || enabledChanged) {
      this.generation += 1
      this.deps.repo.clearCache()
      this.inflight.clear()
      this.cooldownUntil.clear()
    }
    return this.deps.settings.getRedFoxSummary()
  }

  private assertEnabled(): { apiKey: string; ttlMs: number; dailyLimit: number } {
    const config = this.deps.settings.getRedFoxConfig()
    if (!config.enabled) throw new HotSpotError('DISABLED', REDFOX_ERROR_MESSAGES.DISABLED, 409)
    if (!config.apiKey) throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
    return { apiKey: config.apiKey, ttlMs: config.cacheTtlMinutes * 60_000, dailyLimit: config.dailyLimit }
  }

  private usageOf(): { attemptedToday: number; dailyLimit: number } {
    return {
      attemptedToday: this.deps.repo.getAttempted(shanghaiDayKey(this.now())),
      dailyLimit: this.deps.settings.getRedFoxConfig().dailyLimit,
    }
  }

  // ---------- 只读与刷新 ----------

  /** 只读列表：只查本地缓存，绝不产生第三方请求。 */
  list(query: HotQuery): HotListResult {
    if (!isHotQuery(query)) throw new HotSpotError('INVALID_QUERY', '查询参数无效', 400)
    const entry = this.deps.repo.getCache(cacheKeyOf(query))
    const usage = this.usageOf()
    if (!entry) return { items: [], cacheState: 'miss', fetchedAt: null, expiresAt: null, usage }
    if (this.isFresh(entry, query)) {
      return {
        items: entry.items,
        cacheState: 'fresh',
        fetchedAt: new Date(entry.fetchedAt).toISOString(),
        expiresAt: new Date(entry.expiresAt).toISOString(),
        usage,
      }
    }
    return {
      items: entry.items,
      cacheState: 'stale',
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      usage,
    }
  }

  /** 付费刷新入口（同 key 并发合并；新鲜缓存未强制时直接复用）。 */
  refresh(query: HotQuery, force = false): Promise<HotListResult> {
    if (!isHotQuery(query)) {
      return Promise.reject(new HotSpotError('INVALID_QUERY', '查询参数无效', 400))
    }
    const key = cacheKeyOf(query)
    const existing = this.inflight.get(key)
    if (existing) return existing
    const cached = this.deps.repo.getCache(key)
    if (!force && cached && this.isFresh(cached, query)) {
      return Promise.resolve(this.toResult(cached, 'fresh'))
    }
    const work = Promise.resolve().then(() => this.doRefresh(query, key, cached))
    this.inflight.set(key, work)
    return work.finally(() => {
      this.inflight.delete(key)
    })
  }

  /** 设置页「测试连接」：与刷新同一路径（一次聚合调用，成功即写入缓存）。 */
  testConnection(): Promise<HotListResult> {
    return this.refresh({ kind: 'aggregate', range: 'today' }, false)
  }

  private async doRefresh(query: HotQuery, key: string, cached: HotCacheEntry | null): Promise<HotListResult> {
    const config = this.assertEnabled()
    const nowMs = this.nowMs()
    const cooldownAt = this.cooldownUntil.get(key) ?? 0
    if (nowMs < cooldownAt) {
      throw new HotSpotError('COOLDOWN', `刷新过于频繁，请 ${Math.ceil((cooldownAt - nowMs) / 1000)} 秒后再试`, 429)
    }
    const generation = this.generation
    const usageDay = shanghaiDayKey(this.now())
    if (!this.deps.repo.reserveAttempt(usageDay, config.dailyLimit)) {
      throw new HotSpotError('DAILY_LIMIT', REDFOX_ERROR_MESSAGES.DAILY_LIMIT, 429)
    }
    this.cooldownUntil.set(key, nowMs + COOLDOWN_MS)
    try {
      const rows = await this.callUpstream(query, config.apiKey)
      if (generation !== this.generation) {
        // 配置已切换：旧账号结果不写回、不返回
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const items = this.normalize(rows, query)
      const ttlMs = config.ttlMs
      const entry: HotCacheEntry = {
        key,
        query,
        items,
        fetchedAt: this.nowMs(),
        expiresAt: this.nowMs() + ttlMs,
      }
      this.deps.repo.upsertCache(entry)
      return this.toResult(entry, 'fresh')
    } catch (cause) {
      if (generation !== this.generation) {
        // 配置已切换：旧账号结果不写回、不返回，也不得用旧缓存兜底
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const failure = this.toServiceError(cause)
      if (cached && cached.fetchedAt >= this.nowMs() - RETENTION_MS) {
        return { ...this.toResult(cached, 'stale'), error: { code: failure.code, message: failure.message } }
      }
      throw failure
    }
  }

  /** 全局并发上限 1：所有上游调用串行执行（不同 key 也不并行）。 */
  private callUpstream(query: HotQuery, apiKey: string): Promise<unknown[]> {
    const run = this.upstreamChain.then(() => this.deps.redfox.request(query.kind, apiKey, this.buildParams(query)))
    this.upstreamChain = run.then(() => undefined, () => undefined)
    return run
  }

  private buildParams(query: HotQuery): Record<string, string> {
    if (query.kind === 'aggregate') return buildAggregateParams(query, this.now())
    return buildPlatformParams(query, this.now())
  }

  private normalize(rows: unknown[], query: HotQuery): RadarTopic[] {
    const fetchedAt = new Date(this.nowMs()).toISOString()
    if (query.kind === 'aggregate') return normalizeAggregate(rows, fetchedAt)
    return normalizePlatform(rows, query.platform, fetchedAt)
  }

  /** 新鲜判定：TTL 内，且缓存实际拉取时刻的边界日与当前请求边界日一致（「今日」跨午夜失效）。 */
  private isFresh(entry: HotCacheEntry, query: HotQuery): boolean {
    const nowMs = this.nowMs()
    if (entry.fetchedAt > nowMs || entry.expiresAt <= nowMs) return false
    return queryDayKey(entry.query, new Date(entry.fetchedAt)) === queryDayKey(query, this.now())
  }

  private toResult(entry: HotCacheEntry, cacheState: HotListResult['cacheState']): HotListResult {
    return {
      items: entry.items,
      cacheState,
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      usage: this.usageOf(),
    }
  }

  private toServiceError(cause: unknown): HotSpotError {
    if (cause instanceof HotSpotError) return cause
    if (cause instanceof RedFoxError) {
      const code = cause.code
      const status = code === 'INSUFFICIENT_BALANCE' ? 402
        : code === 'RATE_LIMIT' ? 429
          : code === 'TIMEOUT' ? 504
            : code === 'BAD_REQUEST' ? 400
              : code === 'AUTH' ? 502
                : 502
      return new HotSpotError(code, REDFOX_ERROR_MESSAGES[code] ?? cause.message, status)
    }
    return new HotSpotError('UPSTREAM', REDFOX_ERROR_MESSAGES.UPSTREAM, 502)
  }

  // ---------- 爆款文章搜索 ----------

  /**
   * 付费搜索入口：每次查询（含小红书翻页）都是一次真实上游调用，受
   * 60s 冷却、日预算、同 key 并发合并与全局串行约束；结果不写缓存
   * （对齐工具页「只保存搜索条件，不缓存结果」）。
   */
  async searchArticles(raw: unknown): Promise<ArticleSearchResult> {
    const query = this.parseArticleQuery(raw)
    const key = this.articleKeyOf(query)
    const existing = this.searchInflight.get(key)
    if (existing) return existing
    const work = Promise.resolve().then(() => this.doArticleSearch(query, key))
    this.searchInflight.set(key, work)
    return work.finally(() => {
      this.searchInflight.delete(key)
    })
  }

  private parseArticleQuery(raw: unknown): ArticleSearchQuery {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const platform = input.platform
    if (platform !== 'gzh' && platform !== 'xhs') {
      throw new HotSpotError('INVALID_QUERY', '平台仅支持 gzh（公众号）或 xhs（小红书）', 400)
    }
    const keyword = typeof input.keyword === 'string' ? input.keyword.trim().slice(0, ARTICLE_KEYWORD_MAX) : ''
    const range = input.range
    if (range !== '1d' && range !== '7d' && range !== '30d' && range !== 'custom') {
      throw new HotSpotError('INVALID_QUERY', '时间范围仅支持 1d / 7d / 30d / custom', 400)
    }
    const customStartDate = typeof input.customStartDate === 'string' ? input.customStartDate.trim() : undefined
    try {
      buildArticleSearchDateRange(range, customStartDate, this.now())
    } catch (cause) {
      throw new HotSpotError('INVALID_QUERY', cause instanceof Error ? cause.message : '日期范围无效', 400)
    }
    const pageNum = Math.min(ARTICLE_PAGE_MAX, Math.max(1, Math.round(Number(input.pageNum) || 1)))
    return { platform, keyword, range, ...(customStartDate ? { customStartDate } : {}), ...(platform === 'xhs' ? { pageNum } : {}) }
  }

  private articleKeyOf(query: ArticleSearchQuery): string {
    const range = buildArticleSearchDateRange(query.range, query.customStartDate, this.now())
    const page = query.platform === 'xhs' ? `:p${query.pageNum}` : ''
    return `article:${query.platform}:${query.keyword}:${range.startDate}:${range.endDate}${page}`
  }

  private async doArticleSearch(query: ArticleSearchQuery, key: string): Promise<ArticleSearchResult> {
    const config = this.assertEnabled()
    const nowMs = this.nowMs()
    const cooldownAt = this.cooldownUntil.get(key) ?? 0
    if (nowMs < cooldownAt) {
      throw new HotSpotError('COOLDOWN', `搜索过于频繁，请 ${Math.ceil((cooldownAt - nowMs) / 1000)} 秒后再试`, 429)
    }
    const generation = this.generation
    const usageDay = shanghaiDayKey(this.now())
    if (!this.deps.repo.reserveAttempt(usageDay, config.dailyLimit)) {
      throw new HotSpotError('DAILY_LIMIT', REDFOX_ERROR_MESSAGES.DAILY_LIMIT, 429)
    }
    this.cooldownUntil.set(key, nowMs + COOLDOWN_MS)
    try {
      const data = await this.callArticleUpstream(query, config.apiKey)
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const normalized = normalizeArticleSearch(data, query.platform)
      return {
        platform: query.platform,
        items: normalized.items,
        total: normalized.total,
        fallbackItems: normalized.fallbackItems,
        relatedSearches: normalized.relatedSearches,
        hasMore: normalized.hasMore,
        usage: this.usageOf(),
      }
    } catch (cause) {
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      throw this.toServiceError(cause)
    }
  }

  /** 与榜单刷新共用全局串行链，保证任何时刻至多一个上游请求在途。 */
  private callArticleUpstream(query: ArticleSearchQuery, apiKey: string): Promise<Record<string, unknown>> {
    const range = buildArticleSearchDateRange(query.range, query.customStartDate, this.now())
    const params: Record<string, unknown> = {
      keyword: query.keyword,
      startDate: range.startDate,
      endDate: range.endDate,
    }
    const kind = query.platform === 'gzh' ? 'gzhSearch' : 'xhsSearch'
    if (kind === 'gzhSearch') {
      // 工具站网关按来源字段区分客户端，固定使用与工具页一致的标识。
      params.source = 'redfox_web'
    } else {
      params.pageNum = query.pageNum ?? 1
      params.pageSize = ARTICLE_PAGE_SIZE
    }
    const run = this.upstreamChain.then(() => this.deps.redfox.postJson(kind, apiKey, params))
    this.upstreamChain = run.then(() => undefined, () => undefined)
    return run
  }

  // ---------- 爆款榜单（一期） ----------

  /** 只读榜单：只查本地缓存，绝不产生第三方请求；未命中时提示需付费刷新。 */
  listRank(raw: unknown): RankResult {
    const query = this.parseRankQuery(raw)
    const meta = RANK_META[query.kind]
    const usage = this.usageOf()
    const base = {
      kind: query.kind,
      label: meta.label,
      category: query.category,
      rankDate: query.rankDate,
      items: [] as RankItem[],
      total: null as number | null,
      usage,
    }
    const entry = this.deps.repo.getRankCache(this.rankKeyOf(query))
    if (!entry) {
      return { ...base, cacheState: 'miss', fetchedAt: null, expiresAt: null, needsFetch: true }
    }
    const fresh = entry.fetchedAt <= this.nowMs() && entry.expiresAt > this.nowMs()
    return {
      ...base,
      items: entry.items,
      cacheState: fresh ? 'fresh' : 'stale',
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      needsFetch: false,
    }
  }

  /** 付费榜单刷新入口（同 key 并发合并；新鲜缓存未强制时直接复用）。 */
  refreshRank(raw: unknown, force = false): Promise<RankResult> {
    const query = this.parseRankQuery(raw)
    const key = this.rankKeyOf(query)
    const existing = this.rankInflight.get(key)
    if (existing) return existing
    const cached = this.deps.repo.getRankCache(key)
    const nowMs = this.nowMs()
    if (!force && cached && cached.fetchedAt <= nowMs && cached.expiresAt > nowMs) {
      return Promise.resolve(this.toRankResult(query, cached, 'fresh'))
    }
    const work = Promise.resolve().then(() => this.doRefreshRank(query, key, cached))
    this.rankInflight.set(key, work)
    return work.finally(() => {
      this.rankInflight.delete(key)
    })
  }

  private async doRefreshRank(query: RankQuery, key: string, cached: RankCacheEntry | null): Promise<RankResult> {
    const config = this.assertEnabled()
    const nowMs = this.nowMs()
    const cooldownAt = this.cooldownUntil.get(key) ?? 0
    if (nowMs < cooldownAt) {
      throw new HotSpotError('COOLDOWN', `刷新过于频繁，请 ${Math.ceil((cooldownAt - nowMs) / 1000)} 秒后再试`, 429)
    }
    const generation = this.generation
    const usageDay = shanghaiDayKey(this.now())
    if (!this.deps.repo.reserveAttempt(usageDay, config.dailyLimit)) {
      throw new HotSpotError('DAILY_LIMIT', REDFOX_ERROR_MESSAGES.DAILY_LIMIT, 429)
    }
    this.cooldownUntil.set(key, nowMs + COOLDOWN_MS)
    try {
      const rows = await this.callRankUpstream(query, config.apiKey)
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const items = this.normalizeRankRows(query.kind, rows)
      const entry: RankCacheEntry = {
        key,
        query,
        items,
        fetchedAt: this.nowMs(),
        expiresAt: this.nowMs() + config.ttlMs,
      }
      this.deps.repo.upsertRankCache(entry)
      return this.toRankResult(query, entry, 'fresh')
    } catch (cause) {
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const failure = this.toServiceError(cause)
      if (cached && cached.fetchedAt >= this.nowMs() - RETENTION_MS) {
        return { ...this.toRankResult(query, cached, 'stale'), error: { code: failure.code, message: failure.message } }
      }
      throw failure
    }
  }

  private callRankUpstream(query: RankQuery, apiKey: string): Promise<unknown[]> {
    const run = this.upstreamChain.then(() => {
      const { endpoint, params } = this.buildRankCall(query)
      return endpoint.method === 'GET'
        ? this.deps.redfox.getRankList(endpoint.kind, apiKey, Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])))
        : this.deps.redfox.postRankList(endpoint.kind, apiKey, params)
    })
    this.upstreamChain = run.then(() => undefined, () => undefined)
    return run
  }

  private normalizeRankRows(kind: RankKind, rows: unknown[]): RankItem[] {
    switch (kind) {
      case 'gzh-tenw':
      case 'gzh-original':
        return normalizeGzhArticles(rows, kind)
      case 'gzh-strength':
        return normalizeGzhStrength(rows)
      case 'gzh-growth':
        return normalizeGzhGrowth(rows)
      case 'gzh-headline':
        return normalizeGzhHeadline(rows)
      case 'xhs-daily':
      case 'xhs-weekly':
      case 'xhs-darkhorse':
        return normalizeXhsNotes(rows, kind)
    }
  }

  private toRankResult(query: RankQuery, entry: RankCacheEntry, cacheState: RankResult['cacheState']): RankResult {
    const meta = RANK_META[query.kind]
    return {
      kind: query.kind,
      label: meta.label,
      category: query.category,
      rankDate: query.rankDate,
      items: entry.items,
      total: entry.items.length,
      cacheState,
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      needsFetch: false,
      usage: this.usageOf(),
    }
  }

  /** 榜单查询解析：补默认分类/日期，非法取值拒绝。 */
  private parseRankQuery(raw: unknown): RankQuery {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const kind = input.kind
    if (typeof kind !== 'string' || !(kind in RANK_META)) {
      throw new HotSpotError('INVALID_QUERY', '榜单类型无效', 400)
    }
    const meta = RANK_META[kind as RankKind]
    let category = meta.defaultCategory
    if (input.category !== undefined && input.category !== null && input.category !== '') {
      if (typeof input.category !== 'string' || !meta.categories.includes(input.category)) {
        throw new HotSpotError('INVALID_QUERY', '榜单分类无效', 400)
      }
      category = input.category
    }
    const today = shanghaiDayKey(this.now())
    const yesterday = shiftShanghaiDay(today, -1)
    const rankKind = kind as RankKind
    const base: RankQuery = { kind: rankKind, category }

    switch (rankKind) {
      case 'gzh-tenw':
      case 'gzh-original': {
        const startDate = this.parseDateKey(input.startDate, yesterday, 30)
        const endDate = this.parseDateKey(input.endDate, yesterday, 30)
        if (startDate > endDate) throw new HotSpotError('INVALID_QUERY', '起始日期不能晚于结束日期', 400)
        const span = daySpan(startDate, endDate)
        if (span > TENW_SPAN_MAX_DAYS) throw new HotSpotError('INVALID_QUERY', `查询区间跨度不能超过 ${TENW_SPAN_MAX_DAYS} 天`, 400)
        return { ...base, startDate, endDate }
      }
      case 'gzh-strength': {
        const rankType = input.rankType === 'week' || input.rankType === 'month' ? input.rankType : 'day'
        const rawDate = this.parseDateKey(input.rankDate, yesterday, 30)
        const rankDate = rankType === 'week' ? toMonday(rawDate) : rankType === 'month' ? toMonthStart(rawDate) : rawDate
        return { ...base, rankType, rankDate }
      }
      case 'gzh-growth': {
        return { ...base, rankDate: this.parseDateKey(input.rankDate, yesterday, 30) }
      }
      case 'gzh-headline': {
        const page = Math.min(HEADLINE_PAGE_MAX, Math.max(1, Math.round(Number(input.page) || 1)))
        // 数据每周一 16:30 更新；8 天前的周一必然已发布。
        const rankDate = toMonday(shiftShanghaiDay(today, -8))
        return { ...base, rankDate, page }
      }
      case 'xhs-daily': {
        return { ...base, rankDate: this.parseDateKey(input.rankDate, yesterday, 30) }
      }
      case 'xhs-weekly': {
        return input.rankDate === undefined || input.rankDate === null || input.rankDate === ''
          ? base
          : { ...base, rankDate: this.parseDateKey(input.rankDate, yesterday, 30) }
      }
      case 'xhs-darkhorse': {
        return { ...base, startDate: this.parseDateKey(input.startDate, yesterday, 30) }
      }
    }
  }

  /** 日期键校验：必须是合法日期键，且不晚于今天、不早于今天 N 天前。 */
  private parseDateKey(value: unknown, fallback: string, maxBackDays: number): string {
    if (value === undefined || value === null || value === '') return fallback
    if (typeof value !== 'string' || !isValidDateKey(value)) {
      throw new HotSpotError('INVALID_QUERY', '日期格式无效，请使用 YYYY-MM-DD', 400)
    }
    const today = shanghaiDayKey(this.now())
    if (value > today) throw new HotSpotError('INVALID_QUERY', '日期不能晚于今天', 400)
    const min = shiftShanghaiDay(today, -Math.max(maxBackDays, RANK_DATE_MAX_BACK_DAYS))
    if (value < min) throw new HotSpotError('INVALID_QUERY', `日期最多回溯 ${Math.max(maxBackDays, RANK_DATE_MAX_BACK_DAYS)} 天`, 400)
    return value
  }

  private rankKeyOf(query: RankQuery): string {
    const parts = [query.kind, query.category ?? '', query.rankType ?? '', query.rankDate ?? '',
      query.startDate ?? '', query.endDate ?? '', String(query.page ?? '')]
    return `rank:${parts.join(':')}`
  }

  private buildRankCall(query: RankQuery): { endpoint: { kind: RankEndpointKind; method: 'GET' | 'POST' }; params: Record<string, unknown> } {
    const meta = RANK_META[query.kind]
    const category = query.category ?? meta.defaultCategory
    switch (query.kind) {
      case 'gzh-tenw':
        return { endpoint: { kind: 'tenWReading', method: 'POST' }, params: { type: category, start_date: query.startDate, end_date: query.endDate } }
      case 'gzh-original':
        return { endpoint: { kind: 'originalRank', method: 'POST' }, params: { type: category, start_date: query.startDate, end_date: query.endDate } }
      case 'gzh-strength':
        return { endpoint: { kind: 'strengthIndex', method: 'GET' }, params: { rank_type: query.rankType ?? 'day', rank_date: query.rankDate ?? '', category } }
      case 'gzh-growth':
        return { endpoint: { kind: 'readingGrowth', method: 'GET' }, params: { rank_date: query.rankDate ?? '' } }
      case 'gzh-headline': {
        const params: Record<string, unknown> = { rank_date: `${query.rankDate ?? ''} 00:00:00`, page: query.page ?? 1 }
        if (category !== '总排名') params.author_type = category
        return { endpoint: { kind: 'headlineGrowth', method: 'POST' }, params }
      }
      case 'xhs-daily':
        return { endpoint: { kind: 'xhsDaily', method: 'GET' }, params: { rank_date: query.rankDate ?? '', category } }
      case 'xhs-weekly': {
        const params: Record<string, unknown> = { category }
        if (query.rankDate) params.rank_date = query.rankDate
        return { endpoint: { kind: 'xhsWeekly', method: 'GET' }, params }
      }
      case 'xhs-darkhorse':
        return { endpoint: { kind: 'xhsDarkHorse', method: 'POST' }, params: { category, start_date: query.startDate ?? '' } }
    }
  }

  // ---------- 账号搜索与作品（一期） ----------

  /** 付费账号搜索：每次查询都是真实上游调用（不写缓存），受冷却/预算/合并约束。 */
  async searchAccounts(raw: unknown): Promise<AccountSearchResult> {
    const query = this.parseAccountSearchQuery(raw)
    const key = `acct:${query.platform}:${query.keyword}:${query.offset}:${query.sortType ?? ''}`
    const existing = this.accountSearchInflight.get(key)
    if (existing) return existing
    const work = Promise.resolve().then(() => this.doAccountSearch(query, key))
    this.accountSearchInflight.set(key, work)
    return work.finally(() => {
      this.accountSearchInflight.delete(key)
    })
  }

  private parseAccountSearchQuery(raw: unknown): AccountSearchQuery {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const platform = input.platform
    if (platform !== 'gzh' && platform !== 'xhs') {
      throw new HotSpotError('INVALID_QUERY', '平台仅支持 gzh（公众号）或 xhs（小红书）', 400)
    }
    const keyword = typeof input.keyword === 'string' ? input.keyword.trim().slice(0, ACCOUNT_KEYWORD_MAX) : ''
    if (!keyword) throw new HotSpotError('INVALID_QUERY', '请输入账号搜索关键词', 400)
    return { platform, keyword, offset: this.parseOffset(input.offset), ...this.parseSortType(input.sortType) }
  }

  private parseOffset(value: unknown): number {
    const offset = Math.round(Number(value) || 0)
    if (offset < 0 || offset > ACCOUNT_OFFSET_MAX || offset % ACCOUNT_PAGE_SIZE !== 0) {
      throw new HotSpotError('INVALID_QUERY', `offset 须为 0-${ACCOUNT_OFFSET_MAX} 之间 ${ACCOUNT_PAGE_SIZE} 的倍数`, 400)
    }
    return offset
  }

  private parseSortType(value: unknown): { sortType?: '_0' | '_2' | '_4' } {
    if (value === '_0' || value === '_2' || value === '_4') return { sortType: value }
    return {}
  }

  private async doAccountSearch(query: AccountSearchQuery, key: string): Promise<AccountSearchResult> {
    const config = this.assertEnabled()
    const nowMs = this.nowMs()
    const cooldownAt = this.cooldownUntil.get(key) ?? 0
    if (nowMs < cooldownAt) {
      throw new HotSpotError('COOLDOWN', `搜索过于频繁，请 ${Math.ceil((cooldownAt - nowMs) / 1000)} 秒后再试`, 429)
    }
    const generation = this.generation
    const usageDay = shanghaiDayKey(this.now())
    if (!this.deps.repo.reserveAttempt(usageDay, config.dailyLimit)) {
      throw new HotSpotError('DAILY_LIMIT', REDFOX_ERROR_MESSAGES.DAILY_LIMIT, 429)
    }
    this.cooldownUntil.set(key, nowMs + COOLDOWN_MS)
    try {
      const data = await this.callAccountUpstream((client, apiKey) => {
        const params: Record<string, unknown> = { keyword: query.keyword, offset: query.offset }
        if (query.sortType) params.sort_type = query.sortType
        return query.platform === 'gzh'
          ? client.postJson('gzhSearchUsers', apiKey, params)
          : client.postJson('xhsSearchUsers', apiKey, params)
      }, config.apiKey)
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const rows = extractRowList(data)
      const items = (query.platform === 'gzh' ? normalizeGzhAccounts(rows) : normalizeXhsAccounts(rows)).slice(0, ACCOUNT_ITEMS_MAX)
      return {
        platform: query.platform,
        keyword: query.keyword,
        items,
        total: toNullableNumber(data.total),
        hasMore: hasMoreOf(data, rows),
        usage: this.usageOf(),
      }
    } catch (cause) {
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      throw this.toServiceError(cause)
    }
  }

  /** 付费作品列表：与账号搜索同保护矩阵（不写缓存）。 */
  async getAccountWorks(raw: unknown): Promise<AccountWorksResult> {
    const query = this.parseAccountWorksQuery(raw)
    const key = `works:${query.platform}:${query.accountId}:${query.offset}:${query.sortType ?? ''}`
    const existing = this.accountWorksInflight.get(key)
    if (existing) return existing
    const work = Promise.resolve().then(() => this.doAccountWorks(query, key))
    this.accountWorksInflight.set(key, work)
    return work.finally(() => {
      this.accountWorksInflight.delete(key)
    })
  }

  private parseAccountWorksQuery(raw: unknown): AccountWorkQuery {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const platform = input.platform
    if (platform !== 'gzh' && platform !== 'xhs') {
      throw new HotSpotError('INVALID_QUERY', '平台仅支持 gzh（公众号）或 xhs（小红书）', 400)
    }
    const accountId = typeof input.accountId === 'string' ? input.accountId.trim().slice(0, 128) : ''
    if (!accountId) throw new HotSpotError('INVALID_QUERY', '缺少账号标识', 400)
    const accountName = typeof input.accountName === 'string' ? input.accountName.trim().slice(0, ACCOUNT_KEYWORD_MAX) : undefined
    return {
      platform,
      accountId,
      ...(accountName ? { accountName } : {}),
      offset: this.parseOffset(input.offset),
      ...this.parseSortType(input.sortType),
    }
  }

  private async doAccountWorks(query: AccountWorkQuery, key: string): Promise<AccountWorksResult> {
    const config = this.assertEnabled()
    const nowMs = this.nowMs()
    const cooldownAt = this.cooldownUntil.get(key) ?? 0
    if (nowMs < cooldownAt) {
      throw new HotSpotError('COOLDOWN', `查询过于频繁，请 ${Math.ceil((cooldownAt - nowMs) / 1000)} 秒后再试`, 429)
    }
    const generation = this.generation
    const usageDay = shanghaiDayKey(this.now())
    if (!this.deps.repo.reserveAttempt(usageDay, config.dailyLimit)) {
      throw new HotSpotError('DAILY_LIMIT', REDFOX_ERROR_MESSAGES.DAILY_LIMIT, 429)
    }
    this.cooldownUntil.set(key, nowMs + COOLDOWN_MS)
    try {
      const data = await this.callAccountUpstream((client, apiKey) => {
        const params: Record<string, unknown> = { offset: query.offset }
        if (query.sortType) params.sort_type = query.sortType
        if (query.platform === 'gzh') {
          params.account = query.accountId
          if (query.accountName) params.account_name = query.accountName
        } else {
          params.userid = query.accountId
        }
        return query.platform === 'gzh'
          ? client.postJson('gzhUserWorks', apiKey, params)
          : client.postJson('xhsUserWorks', apiKey, params)
      }, config.apiKey)
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      const rows = extractRowList(data)
      const items = query.platform === 'gzh' ? normalizeGzhWorks(rows) : normalizeXhsWorks(rows)
      return {
        platform: query.platform,
        account: { id: query.accountId, name: query.accountName ?? query.accountId },
        items,
        hasMore: hasMoreOf(data, rows),
        usage: this.usageOf(),
      }
    } catch (cause) {
      if (generation !== this.generation) {
        throw new HotSpotError('NOT_CONFIGURED', REDFOX_ERROR_MESSAGES.NOT_CONFIGURED, 409)
      }
      throw this.toServiceError(cause)
    }
  }

  /** 账号/作品上游调用走全局串行链，保证任何时刻至多一个请求在途。 */
  private callAccountUpstream<T>(
    invoke: (client: RedFoxApiClient, apiKey: string) => Promise<T>,
    apiKey: string,
  ): Promise<T> {
    const run = this.upstreamChain.then(() => invoke(this.deps.redfox, apiKey))
    this.upstreamChain = run.then(() => undefined, () => undefined)
    return run
  }

  // ---------- 收藏 ----------

  listFavorites(input: { status?: string; q?: string; limit?: number; offset?: number }): HotFavoriteListResult {
    const status = input.status === 'saved' || input.status === 'drafted' || input.status === 'used'
      ? input.status as HotFavoriteStatus
      : undefined
    const limit = Math.min(100, Math.max(1, Math.round(Number(input.limit) || 50)))
    const offset = Math.max(0, Math.round(Number(input.offset) || 0))
    const keyword = String(input.q ?? '').trim().slice(0, QUERY_MAX)
    const { items, total } = this.deps.repo.listFavorites({ status, query: keyword, limit, offset })
    return { items: items.filter((item): item is HotFavorite => item !== null), total }
  }

  /** 由 Host 按缓存生成收藏快照；重复操作幂等。 */
  favorite(topicId: string, query: HotQuery): HotFavorite {
    const id = String(topicId ?? '').trim().slice(0, 64)
    if (!id) throw new HotSpotError('INVALID_INPUT', '缺少 topicId', 400)
    let topic: RadarTopic | null = null
    if (isHotQuery(query)) {
      topic = (this.deps.repo.getCache(cacheKeyOf(query))?.items ?? []).find((item) => item.id === id) ?? null
    }
    topic = topic ?? this.deps.repo.findTopicById(id)
    if (!topic) throw new HotSpotError('NOT_FOUND', '热点已不在本地缓存中，请先刷新热点雷达', 404)
    return this.deps.repo.insertFavoriteIfAbsent(id, topic, this.nowMs())
  }

  updateFavorite(topicId: string, patch: { note?: string; status?: string }): HotFavorite {
    const id = String(topicId ?? '').trim().slice(0, 64)
    if (!id) throw new HotSpotError('INVALID_INPUT', '缺少 topicId', 400)
    const note = patch.note !== undefined ? String(patch.note).slice(0, NOTE_MAX) : undefined
    let status: HotFavoriteStatus | undefined
    if (patch.status !== undefined) {
      if (patch.status !== 'saved' && patch.status !== 'drafted' && patch.status !== 'used') {
        throw new HotSpotError('INVALID_INPUT', '状态仅支持 saved / drafted / used', 400)
      }
      status = patch.status as HotFavoriteStatus
    }
    const updated = this.deps.repo.updateFavorite(id, { note, status }, this.nowMs())
    if (!updated) throw new HotSpotError('NOT_FOUND', '收藏不存在或已删除', 404)
    return updated
  }

  deleteFavorite(topicId: string): boolean {
    return this.deps.repo.deleteFavorite(String(topicId ?? '').trim().slice(0, 64))
  }

  // ---------- 公众号草稿联动 ----------

  /**
   * 一键写公众号：由收藏快照创建公众号项目（幂等：已有关联项目直接返回）。
   * 绝不自动启动生成、自动生图或同步微信草稿。
   */
  async createGzhDraft(
    topicId: string,
    input: { styleId?: string; extraRequirement?: string },
  ): Promise<{ project: GzhProjectRecord; favorite: HotFavorite; reused: boolean }> {
    const id = String(topicId ?? '').trim().slice(0, 64)
    if (!id) throw new HotSpotError('INVALID_INPUT', '缺少 topicId', 400)
    const favorite = this.deps.repo.getFavorite(id)
    if (!favorite) throw new HotSpotError('NOT_FOUND', '请先收藏该热点', 404)

    const lockKey = `draft:${id}`
    const previous = this.favoriteLocks.get(lockKey) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(async () => {
      const current = this.deps.repo.getFavorite(id)
      if (!current) throw new HotSpotError('NOT_FOUND', '收藏不存在或已删除', 404)
      if (current.gzhProjectId) {
        const existing = this.deps.gzh.getDetail(current.gzhProjectId)
        if (existing) return { project: existing, favorite: current, reused: true }
      }
      const styleId = this.resolveStyleId(input.styleId)
      const project = this.deps.gzh.createProject({
        topic: current.topic.title,
        sourceUrls: uniqueSafeUrls(current.topic),
        mode: 'simple',
        styleId,
        generateImages: false,
        imageCount: 0,
        coverMode: 'none',
        autoSyncWechatDraft: false,
        extraRequirement: [
          '以下链接为热点发现线索，不能作为已证实新闻事实。请核验原始资料并标明不确定信息。',
          String(input.extraRequirement ?? '').trim().slice(0, 500),
        ].filter(Boolean).join('\n'),
        reviewMode: 'manual',
      })
      const updated = this.deps.repo.updateFavorite(id, { status: 'drafted', gzhProjectId: project.id }, this.nowMs())
      return { project, favorite: updated ?? current, reused: false }
    })
    this.favoriteLocks.set(lockKey, run)
    try {
      return await run
    } finally {
      if (this.favoriteLocks.get(lockKey) === run) this.favoriteLocks.delete(lockKey)
    }
  }

  private resolveStyleId(raw: string | undefined): GzhStyleId {
    const styleId = String(raw ?? '').trim()
    if (styleId && isKnownStyleId(styleId)) return styleId as GzhStyleId
    return 'paipiange'
  }

  /** 公众号工坊「热点选题」只读适配：仅读今日聚合缓存，绝不触发付费请求。 */
  listCachedAggregate(): RadarTopic[] {
    return this.deps.repo.getCache(cacheKeyOf({ kind: 'aggregate', range: 'today' }))?.items ?? []
  }
}

/** 去重后的 https/http 热搜链接（仅安全链接）。 */
export function uniqueSafeUrls(topic: RadarTopic): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const source of topic.sources) {
    if (!source.url || seen.has(source.url)) continue
    seen.add(source.url)
    out.push(source.url)
  }
  return out
}

/** 平台标签展示（聚合并集）。 */
export function topicPlatformLabel(topic: RadarTopic): string {
  const labels = topic.platforms.map((name) => HOT_PLATFORM_LABELS[name as keyof typeof HOT_PLATFORM_LABELS] ?? name)
  return labels.join(' · ')
}

/** 榜单缓存条目（复用 hotspot_cache 表，items 为 RankItem[]）。 */
export interface RankCacheEntry {
  key: string
  query: RankQuery
  items: RankItem[]
  fetchedAt: number
  expiresAt: number
}

/** 两日期键之间的天数（含首尾）。 */
function daySpan(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number)
  const [ey, em, ed] = endDate.split('-').map(Number)
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / DAY_MS) + 1
}

/** 日期键所在周的周一（周日归属下一周，对齐上游口径）。 */
function toMonday(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return shiftShanghaiDay(dateKey, weekday === 0 ? -6 : 1 - weekday)
}

function toMonthStart(dateKey: string): string {
  const [y, m] = dateKey.split('-').map(Number)
  return `${y}-${String(m).padStart(2, '0')}-01`
}

/** 账号/作品响应对象中提取行数组。 */
function extractRowList(data: Record<string, unknown>): unknown[] {
  for (const key of ['list', 'records', 'articles', 'data']) {
    const value = data[key]
    if (Array.isArray(value)) return value
  }
  return []
}

function hasMoreOf(data: Record<string, unknown>, rows: unknown[]): boolean {
  const flag = data.hasMore
  if (flag === true || flag === 1 || flag === '1') return true
  if (flag === false || flag === 0 || flag === '0') return false
  return rows.length >= ACCOUNT_PAGE_SIZE
}

function toNullableNumber(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export type { AggregateTimeRange, PlatformTimeRange }
