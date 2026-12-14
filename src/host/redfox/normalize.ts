/**
 * RedFox 上游响应 → RadarTopic 归一化。
 *
 * - ID 由 SHA-256 截断生成，跨请求稳定；
 * - 字符串 NFKC、去首尾空格、空白折叠；大小写归一仅用于哈希键；
 * - 仅接受 http/https 且不含账号密码的链接，保留查询参数；
 * - 聚合的 maxPosition/maxHotScore 是查询期最高表现，不包装成当前排名/热度；
 * - 聚合 plat 编号与分平台查询编号体系不同，展示优先 platName；
 * - 空数组是成功空榜；结构错误抛 BAD_RESPONSE。
 */

import { createHash } from 'node:crypto'
import type { HotSource, RadarTopic } from '../../shared/hotspot/types'
import { HOT_PLATFORM_LABELS, type HotPlatform } from '../../shared/hotspot/types'
import { RedFoxError } from './RedFoxApiClient'

const MAX_TITLE = 200
const MAX_KEYWORD = 200
const MAX_URL = 2048
const MAX_PLATFORM = 64
const MAX_HEAT = 32
const MAX_TIME = 40

export interface RFAggregateRow {
  keyword?: unknown
  plats?: unknown
  hotSpotList?: unknown
}

export interface RFAggregateSpot {
  hotId?: unknown
  title?: unknown
  plat?: unknown
  platName?: unknown
  url?: unknown
  firstRankTime?: unknown
  latestRankDate?: unknown
  maxHotScore?: unknown
  maxPosition?: unknown
  topOfTheDayTime?: unknown
}

export interface RFPlatformRow {
  gmtCreate?: unknown
  hotCount?: unknown
  index?: unknown
  title?: unknown
  url?: unknown
}

function hashKey(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 24)
}

/** 展示用：NFKC + 折叠空白 + 截断；哈希用：再转为小写。 */
function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max)
}

function keyText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

function cleanTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, MAX_TIME)
  return trimmed || undefined
}

function cleanNumber(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/** 仅允许 http/https 且不含账号密码的链接；保留查询参数；截断超长。 */
export function sanitizeUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (url.username || url.password) return undefined
  return url.toString().slice(0, MAX_URL)
}

function sourceOf(raw: RFAggregateSpot, fallbackPlatform: string): HotSource | null {
  const title = cleanText(raw.title, MAX_TITLE)
  if (!title) return null
  const platform = cleanText(raw.platName, MAX_PLATFORM)
    || (typeof raw.plat === 'number' || typeof raw.plat === 'string' ? String(raw.plat).slice(0, MAX_PLATFORM) : '')
    || fallbackPlatform
  const url = sanitizeUrl(raw.url)
  const hotId = cleanText(raw.hotId, MAX_TITLE)
  const id = hotId || hashKey(`redfox:source:${keyText(platform)}:${keyText(title)}:${url ?? ''}`)
  const maxPosition = cleanNumber(raw.maxPosition)
  const maxHotScore = cleanNumber(raw.maxHotScore)
  const firstRankAt = cleanTime(raw.firstRankTime)
  const latestRankAt = cleanTime(raw.latestRankDate) ?? firstRankAt
  const source: HotSource = {
    id,
    provider: 'redfox',
    platform,
    title,
    url,
    rankKind: 'best-in-range',
    heatKind: 'max-in-range',
  }
  if (firstRankAt) source.firstRankAt = firstRankAt
  if (latestRankAt) source.latestRankAt = latestRankAt
  if (maxPosition !== undefined) source.rank = maxPosition
  if (maxHotScore !== undefined) source.heat = String(maxHotScore).slice(0, MAX_HEAT)
  return source
}

function uniqueList(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/** 聚合 TOP10 行 → RadarTopic 列表（保持上游顺序，空数组是成功空榜）。 */
export function normalizeAggregate(rows: unknown, fetchedAt: string): RadarTopic[] {
  if (!Array.isArray(rows)) throw new RedFoxError('BAD_RESPONSE', '聚合热点列表结构错误')
  const topics: RadarTopic[] = []
  let order = 0
  for (const row of rows as RFAggregateRow[]) {
    order += 1
    if (!row || typeof row !== 'object') continue
    const keyword = cleanText(row.keyword, MAX_KEYWORD)
    if (!keyword) continue
    const plats = uniqueList(asArray(row.plats).map((item) => cleanText(item, MAX_PLATFORM)))
    const spots = asArray(row.hotSpotList) as RFAggregateSpot[]
    const sources: HotSource[] = []
    const seen = new Set<string>()
    for (const spot of spots) {
      if (!spot || typeof spot !== 'object') continue
      const source = sourceOf(spot, plats[0] ?? '')
      if (!source || seen.has(source.id)) continue
      seen.add(source.id)
      sources.push(source)
    }
    const platforms = plats.length > 0
      ? plats
      : uniqueList(sources.map((source) => source.platform))
    topics.push({
      id: hashKey(`redfox:aggregate:${keyText(keyword)}`),
      kind: 'aggregate',
      title: keyword,
      platforms,
      sources,
      order,
      fetchedAt,
    })
  }
  return topics
}

/** 分平台榜单行 → RadarTopic 列表（保持上游顺序；index 即榜单位次）。 */
export function normalizePlatform(rows: unknown, platform: HotPlatform, fetchedAt: string): RadarTopic[] {
  if (!Array.isArray(rows)) throw new RedFoxError('BAD_RESPONSE', '平台热点列表结构错误')
  const label = HOT_PLATFORM_LABELS[platform]
  const topics: RadarTopic[] = []
  let fallbackOrder = 0
  for (const row of rows as RFPlatformRow[]) {
    fallbackOrder += 1
    if (!row || typeof row !== 'object') continue
    const title = cleanText(row.title, MAX_TITLE)
    if (!title) continue
    const url = sanitizeUrl(row.url)
    const gmtCreate = cleanTime(row.gmtCreate)
    const hotCount = cleanText(row.hotCount, MAX_HEAT)
    const index = cleanNumber(row.index) ?? fallbackOrder
    const source: HotSource = {
      id: hashKey(`redfox:source:${keyText(label)}:${keyText(title)}:${url ?? ''}`),
      provider: 'redfox',
      platform: label,
      title,
      url,
      rank: index,
      rankKind: 'reported',
      heatKind: 'reported',
    }
    if (gmtCreate) {
      source.firstRankAt = gmtCreate
      source.latestRankAt = gmtCreate
    }
    if (hotCount) source.heat = hotCount
    topics.push({
      id: hashKey(`redfox:platform:${platform}:${keyText(title)}`),
      kind: 'platform',
      title,
      platforms: [label],
      sources: [source],
      order: index,
      fetchedAt,
    })
  }
  return topics
}
