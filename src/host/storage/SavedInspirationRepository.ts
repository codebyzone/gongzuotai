/**
 * 灵感收藏（存为灵感）SQLite 数据访问。
 *
 * - 与内置模板表 `inspirations` 分离：这里是用户从热点内容收藏的灵感快照；
 * - 以 source_url 去重（无链接时按标题+平台哈希），重复保存幂等返回原记录；
 * - 字段在写入前由路由层截断，仓库只做最小校验。
 */

import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  InspirationSourcePlatform,
  SavedInspiration,
  SaveInspirationInput,
} from '../../shared/hotspot/types'

interface SavedInspirationRow {
  id: string
  source_url: string | null
  title: string
  summary: string
  author: string
  source_platform: string
  source_label: string
  cover_url: string | null
  created_at: number
}

const SOURCE_PLATFORMS: InspirationSourcePlatform[] = ['gzh', 'xhs', 'hotspot']

export class SavedInspirationRepository {
  constructor(private readonly db: Database.Database) {}

  /** 幂等保存：同 sourceUrl 已存在时返回原记录并标记 reused。 */
  add(input: SaveInspirationInput): { inspiration: SavedInspiration; reused: boolean } {
    const title = String(input.title ?? '').trim()
    if (!title) throw new Error('灵感标题不能为空')
    const platform = input.sourcePlatform
    if (!SOURCE_PLATFORMS.includes(platform)) throw new Error('灵感来源平台无效')
    const sourceUrl = String(input.sourceUrl ?? '').trim().slice(0, 2048) || null
    const dedupeKey = sourceUrl
      ?? hashKey(`${platform}:${title}`)
    const now = Date.now()
    const inserted = this.db.prepare(
      `INSERT OR IGNORE INTO inspiration_saves
         (id, source_url, title, summary, author, source_platform, source_label, cover_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      dedupeKey,
      title,
      String(input.summary ?? '').trim().slice(0, 2000),
      String(input.author ?? '').trim().slice(0, 100),
      platform,
      String(input.sourceLabel ?? '').trim().slice(0, 100),
      String(input.coverUrl ?? '').trim().slice(0, 2048) || null,
      now,
    )
    const existing = inserted.changes === 0
      ? this.getBySourceUrl(dedupeKey)
      : null
    if (existing) return { inspiration: existing, reused: true }
    const created = this.getBySourceUrl(dedupeKey)
    if (!created) throw new Error('灵感保存失败')
    return { inspiration: created, reused: false }
  }

  list(input: { limit?: number; offset?: number } = {}): { items: SavedInspiration[]; total: number } {
    const limit = clampInteger(input.limit, 50, 1, 200)
    const offset = clampInteger(input.offset, 0, 0, 100_000)
    const total = (this.db.prepare('SELECT COUNT(*) AS count FROM inspiration_saves').get() as { count: number }).count
    const rows = this.db.prepare(
      'SELECT * FROM inspiration_saves ORDER BY created_at DESC, id ASC LIMIT ? OFFSET ?',
    ).all(limit, offset) as SavedInspirationRow[]
    return { items: rows.map(mapSaved), total }
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM inspiration_saves WHERE id = ?').run(String(id).slice(0, 64)).changes === 1
  }

  private getBySourceUrl(sourceUrl: string): SavedInspiration | null {
    const row = this.db.prepare('SELECT * FROM inspiration_saves WHERE source_url = ?').get(sourceUrl) as SavedInspirationRow | undefined
    return row ? mapSaved(row) : null
  }
}

function mapSaved(row: SavedInspirationRow): SavedInspiration {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    author: row.author,
    sourceUrl: row.source_url,
    sourcePlatform: row.source_platform as InspirationSourcePlatform,
    sourceLabel: row.source_label,
    coverUrl: row.cover_url,
    createdAt: new Date(row.created_at).toISOString(),
  }
}

function hashKey(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 24)
}

function clampInteger(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  if (!Number.isInteger(value)) return fallback
  return Math.min(maximum, Math.max(minimum, value as number))
}
