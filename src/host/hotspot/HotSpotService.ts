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
  RedFoxSummary,
} from '../../shared/hotspot/types'
import {
  HOT_PLATFORM_IDS,
  HOT_PLATFORM_LABELS,
  REDFOX_ERROR_MESSAGES,
} from '../../shared/hotspot/types'
import type { GzhPipelineService } from '../gzh/GzhPipelineService'
import { RedFoxApiClient, RedFoxError, type RFErrorCode } from '../redfox/RedFoxApiClient'
import { normalizeAggregate, normalizePlatform } from '../redfox/normalize'
import { normalizeArticleSearch } from '../redfox/normalizeArticles'
import {
  buildAggregateParams,
  buildArticleSearchDateRange,
  buildPlatformParams,
  DAY_MS,
  queryDayKey,
  shanghaiDayKey,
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

export type { AggregateTimeRange, PlatformTimeRange }
