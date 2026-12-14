/**
 * 热点雷达 SQLite 数据访问：缓存、收藏、用量预算。
 *
 * - 缓存 JSON 保留归一化 DTO；无效 JSON / 旧版 DTO 视作缓存 miss；
 * - 收藏是独立快照，缓存清理绝不删除收藏；
 * - 预算按北京时间自然日，调用前事务内条件递增（attempted < limit 才 +1），
 *   进程重启不清零；每日统计只是本机请求上限，不是供应商账单。
 */

import type Database from 'better-sqlite3'
import type { HotFavorite, HotFavoriteStatus, HotQuery, RadarTopic, RankItem, RankQuery } from '../../shared/hotspot/types'

interface CacheRow {
  cache_key: string
  query_json: string
  items_json: string
  fetched_at: number
  expires_at: number
}

export interface HotCacheEntry {
  key: string
  query: HotQuery
  items: RadarTopic[]
  fetchedAt: number
  expiresAt: number
}

export interface RankCacheEntry {
  key: string
  query: RankQuery
  items: RankItem[]
  fetchedAt: number
  expiresAt: number
}

interface FavoriteRow {
  topic_id: string
  topic_json: string
  status: string
  note: string
  gzh_project_id: string | null
  created_at: number
  updated_at: number
}

export class HotTopicRepository {
  constructor(private readonly db: Database.Database) {}

  // ---------- 缓存 ----------

  getCache(cacheKey: string): HotCacheEntry | null {
    const row = this.db.prepare('SELECT * FROM hotspot_cache WHERE cache_key = ?').get(cacheKey) as CacheRow | undefined
    if (!row) return null
    try {
      const query = JSON.parse(row.query_json) as HotQuery
      const items = JSON.parse(row.items_json) as RadarTopic[]
      if (!query || !Array.isArray(items)) return null
      return { key: row.cache_key, query, items, fetchedAt: row.fetched_at, expiresAt: row.expires_at }
    } catch {
      return null
    }
  }

  upsertCache(entry: HotCacheEntry): void {
    this.db.prepare(
      `INSERT INTO hotspot_cache (cache_key, query_json, items_json, fetched_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         query_json = excluded.query_json,
         items_json = excluded.items_json,
         fetched_at = excluded.fetched_at,
         expires_at = excluded.expires_at`,
    ).run(entry.key, JSON.stringify(entry.query), JSON.stringify(entry.items), entry.fetchedAt, entry.expiresAt)
  }

  /** 榜单缓存读取（与热点缓存同表，key 带 rank: 前缀；损坏视作 miss）。 */
  getRankCache(cacheKey: string): RankCacheEntry | null {
    const row = this.db.prepare('SELECT * FROM hotspot_cache WHERE cache_key = ?').get(cacheKey) as CacheRow | undefined
    if (!row) return null
    try {
      const query = JSON.parse(row.query_json) as RankQuery
      const items = JSON.parse(row.items_json) as RankItem[]
      if (!query || !Array.isArray(items)) return null
      return { key: row.cache_key, query, items, fetchedAt: row.fetched_at, expiresAt: row.expires_at }
    } catch {
      return null
    }
  }

  upsertRankCache(entry: RankCacheEntry): void {
    this.db.prepare(
      `INSERT INTO hotspot_cache (cache_key, query_json, items_json, fetched_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         query_json = excluded.query_json,
         items_json = excluded.items_json,
         fetched_at = excluded.fetched_at,
         expires_at = excluded.expires_at`,
    ).run(entry.key, JSON.stringify(entry.query), JSON.stringify(entry.items), entry.fetchedAt, entry.expiresAt)
  }

  /** 在全部缓存中按 topic id 查找（收藏快照用；命中多个时取最新缓存行）。 */  findTopicById(topicId: string): RadarTopic | null {
    const rows = this.db.prepare('SELECT items_json, fetched_at FROM hotspot_cache').all() as Array<{ items_json: string; fetched_at: number }>
    let best: RadarTopic | null = null
    let bestFetchedAt = -Infinity
    for (const row of rows) {
      try {
        const items = JSON.parse(row.items_json) as RadarTopic[]
        const hit = Array.isArray(items) ? items.find((item) => item.id === topicId) : undefined
        if (hit && row.fetched_at > bestFetchedAt) {
          best = hit
          bestFetchedAt = row.fetched_at
        }
      } catch {
        // 损坏缓存行跳过
      }
    }
    return best
  }

  /** 清理过期超过保留期（7 天）的缓存，不删收藏；返回删除行数。 */
  pruneCache(retentionMs: number, now: number): number {
    const info = this.db.prepare('DELETE FROM hotspot_cache WHERE expires_at < ?').run(now - retentionMs)
    return info.changes
  }

  /** 清除全部热点缓存（换 Key / 停用数据源时调用），不删收藏。 */
  clearCache(): number {
    return this.db.prepare('DELETE FROM hotspot_cache').run().changes
  }

  /** 清理 90 天前的预算记录（不影响当日预算语义），不删收藏。 */
  pruneUsage(retentionMs: number, now: number): number {
    const cutoff = now - retentionMs
    const info = this.db.prepare("DELETE FROM hotspot_usage WHERE usage_day < strftime('%Y-%m-%d', ? / 1000, 'unixepoch', '-480 minutes')").run(cutoff)
    return info.changes
  }

  // ---------- 预算 ----------

  getAttempted(usageDay: string): number {
    const row = this.db.prepare('SELECT attempted FROM hotspot_usage WHERE usage_day = ?').get(usageDay) as { attempted: number } | undefined
    return row?.attempted ?? 0
  }

  /**
   * 原子预留一次调用：当日无记录先插入 0，再条件 UPDATE；返回是否预留成功。
   * 调用前计数（网络失败也可能已被供应商计费，按尝试保守计数）。
   */
  reserveAttempt(usageDay: string, dailyLimit: number): boolean {
    return this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO hotspot_usage (usage_day, attempted) VALUES (?, 0)').run(usageDay)
      const info = this.db.prepare('UPDATE hotspot_usage SET attempted = attempted + 1 WHERE usage_day = ? AND attempted < ?').run(usageDay, dailyLimit)
      return info.changes === 1
    })()
  }

  // ---------- 收藏 ----------

  getFavorite(topicId: string): HotFavorite | null {
    const row = this.db.prepare('SELECT * FROM hotspot_favorites WHERE topic_id = ?').get(topicId) as FavoriteRow | undefined
    return row ? this.toFavorite(row) : null
  }

  /** 幂等写入：已存在则保留原记录（含备注/状态），仅未存在时创建。 */
  insertFavoriteIfAbsent(topicId: string, topic: RadarTopic, now: number): HotFavorite {
    const existing = this.getFavorite(topicId)
    if (existing) return existing
    this.db.prepare(
      `INSERT INTO hotspot_favorites (topic_id, topic_json, status, note, gzh_project_id, created_at, updated_at)
       VALUES (?, ?, 'saved', '', NULL, ?, ?)`,
    ).run(topicId, JSON.stringify(topic), now, now)
    return this.getFavorite(topicId)!
  }

  updateFavorite(topicId: string, patch: { note?: string; status?: HotFavoriteStatus; gzhProjectId?: string | null }, now: number): HotFavorite | null {
    const current = this.getFavorite(topicId)
    if (!current) return null
    this.db.prepare(
      `UPDATE hotspot_favorites SET
         note = ?, status = ?, gzh_project_id = ?, updated_at = ?
       WHERE topic_id = ?`,
    ).run(
      patch.note ?? current.note,
      patch.status ?? current.status,
      patch.gzhProjectId === undefined ? current.gzhProjectId : patch.gzhProjectId,
      now,
      topicId,
    )
    return this.getFavorite(topicId)
  }

  deleteFavorite(topicId: string): boolean {
    return this.db.prepare('DELETE FROM hotspot_favorites WHERE topic_id = ?').run(topicId).changes === 1
  }

  listFavorites(input: { status?: HotFavoriteStatus; query?: string; limit: number; offset: number }): { items: HotFavorite[]; total: number } {
    const clauses: string[] = []
    const params: Array<string | number> = []
    if (input.status) {
      clauses.push('status = ?')
      params.push(input.status)
    }
    const keyword = input.query?.trim().toLowerCase()
    if (keyword) {
      clauses.push("(lower(topic_json) LIKE ? OR lower(note) LIKE ?)")
      const like = `%${keyword}%`
      params.push(like, like)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const total = (this.db.prepare(`SELECT COUNT(*) AS count FROM hotspot_favorites ${where}`).get(...params) as { count: number }).count
    const rows = this.db.prepare(`SELECT * FROM hotspot_favorites ${where} ORDER BY updated_at DESC LIMIT ? OFFSET ?`).all(...params, input.limit, input.offset) as FavoriteRow[]
    return { items: rows.map((row) => this.toFavorite(row)).filter((item): item is HotFavorite => item !== null), total }
  }

  private toFavorite(row: FavoriteRow): HotFavorite | null {
    try {
      const topic = JSON.parse(row.topic_json) as RadarTopic
      if (!topic || typeof topic !== 'object' || typeof topic.id !== 'string') return null
      return {
        topicId: row.topic_id,
        topic,
        status: row.status as HotFavoriteStatus,
        note: row.note,
        gzhProjectId: row.gzh_project_id,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      }
    } catch {
      return null
    }
  }
}
