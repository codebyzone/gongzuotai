/**
 * 北京时间（Asia/Shanghai）日期与查询区间计算。
 *
 * 上游时间字段无时区信息，内部一律按上海时间解释；禁止 `new Date('YYYY-MM-DD
 * HH:mm:ss')`（依赖本机时区），统一用 Intl formatToParts + UTC 日期算术，
 * 在 UTC/东京等时区的机器上结果一致。
 */

import type { ArticleSearchRange, HotPlatform, HotQuery, HotRange } from '../../shared/hotspot/types'
import { HOT_PLATFORM_QUERY_PARAM } from '../../shared/hotspot/types'

export interface ShanghaiParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const SHANGHAI_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

const SHANGHAI_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function partsOf(date: Date): ShanghaiParts {
  const map: Record<string, string> = {}
  for (const part of SHANGHAI_FORMATTER.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 上海日期键：YYYY-MM-DD（用作预算自然日与分平台查询日期）。 */
export function shanghaiDayKey(now: Date): string {
  const parts = partsOf(now)
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

/** 上海时间当前小时内的已完整度过的整点（午夜第一小时回落为当前分钟）。 */
export function shanghaiLastFullHour(now: Date): string {
  const parts = partsOf(now)
  const date = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
  if (parts.hour < 1) {
    // 午夜第一小时没有完整小时数据，使用当前分钟，避免查询未来时间。
    return `${date} ${pad(parts.hour)}:${pad(parts.minute)}:00`
  }
  return `${date} ${pad(parts.hour)}:00:00`
}

/** 上海当日已流逝分钟数（0-1439），用于榜单更新时间点判断。 */
export function shanghaiMinutesOfDay(now: Date): number {
  const parts = partsOf(now)
  return parts.hour * 60 + parts.minute
}

/** 由上海日期键偏移 N 天得到新日期键（UTC 日期算术，不受 DST 影响）。 */
export function shiftShanghaiDay(dateKey: string, offsetDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) throw new Error(`日期键格式无效: ${dateKey}`)
  const base = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const shifted = new Date(base.getTime() + offsetDays * 86_400_000)
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

/** 距上海今天最近 N 天前的日期键（含今天，N=1 即今天）。 */
export function shanghaiDayKeyOffset(now: Date, offsetDays: number): string {
  return shiftShanghaiDay(shanghaiDayKey(now), -offsetDays)
}

/** 从日期键得到其上海当日 00:00 对应的 UTC 毫秒（仅用于缓存过期计算）。 */
export function shanghaiDateKeyStartMs(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return Number.NaN
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - 8 * 3600 * 1000
}

export interface AggregateTimeRange {
  startDate: string
  endDate: string
  /** 起始日期键（用于跨午夜缓存校验）。 */
  startDayKey: string
}

/** 聚合查询时间区间：今日 00:00 → 已完整度过的最新整点；昨日/近 7 日为完整日期。 */
export function buildAggregateTimeRange(range: HotRange, now: Date): AggregateTimeRange {
  const today = shanghaiDayKey(now)
  if (range === 'today') {
    return { startDate: `${today} 00:00:00`, endDate: shanghaiLastFullHour(now), startDayKey: today }
  }
  if (range === 'yesterday') {
    const day = shiftShanghaiDay(today, -1)
    return { startDate: `${day} 00:00:00`, endDate: `${day} 23:59:59`, startDayKey: day }
  }
  const start = shiftShanghaiDay(today, -6)
  return { startDate: `${start} 00:00:00`, endDate: shanghaiLastFullHour(now), startDayKey: start }
}

export interface PlatformTimeRange {
  startDate: string
  endDate: string
}

/** 分平台查询时间区间（仅日期粒度，绝不构造未来日期）。 */
export function buildPlatformTimeRange(range: HotRange, now: Date): PlatformTimeRange {
  const today = shanghaiDayKey(now)
  if (range === 'today') return { startDate: today, endDate: today }
  if (range === 'yesterday') {
    const day = shiftShanghaiDay(today, -1)
    return { startDate: day, endDate: day }
  }
  return { startDate: shiftShanghaiDay(today, -6), endDate: today }
}

/** 聚合请求参数（startDate/endDate 字符串，不发送内部起始日键）。 */
export function buildAggregateParams(query: Extract<HotQuery, { kind: 'aggregate' }>, now: Date): Record<string, string> {
  const { startDayKey: _ignored, ...params } = buildAggregateTimeRange(query.range, now)
  return params
}

/** 分平台请求参数：platform 编号 + 起止日期。 */
export function buildPlatformParams(query: Extract<HotQuery, { kind: 'platform' }>, now: Date): Record<string, string> {
  const range = buildPlatformTimeRange(query.range, now)
  return { platform: HOT_PLATFORM_QUERY_PARAM[query.platform], startDate: range.startDate, endDate: range.endDate }
}

/** 查询所属自然日（聚合用起始日，分平台用结束日），供缓存跨午夜校验。 */
export function queryDayKey(query: HotQuery, now: Date): string {
  if (query.kind === 'aggregate') return buildAggregateTimeRange(query.range, now).startDayKey
  return buildPlatformTimeRange(query.range, now).endDate
}

export interface ArticleSearchDateRange {
  startDate: string
  endDate: string
}

/** 爆款搜索支持的最大回溯天数（对齐 RedFox 工具页「近 30 天」口径）。 */
export const ARTICLE_SEARCH_MAX_BACK_DAYS = 30

/**
 * 爆款搜索日期区间：近 1/7/30 天 = 今天-N → 今天；指定起始日 = 自定义日 → 今天。
 * 自定义起始日须为合法日期键且不早于今天 30 天前、不晚于今天。
 */
export function buildArticleSearchDateRange(
  range: ArticleSearchRange,
  customStartDate: string | undefined,
  now: Date,
): ArticleSearchDateRange {
  const today = shanghaiDayKey(now)
  if (range === 'custom') {
    if (!customStartDate || !isValidDateKey(customStartDate)) {
      throw new Error('自定义起始日期无效，请使用 YYYY-MM-DD 格式')
    }
    if (customStartDate > today) throw new Error('自定义起始日期不能晚于今天')
    const minStart = shiftShanghaiDay(today, -ARTICLE_SEARCH_MAX_BACK_DAYS)
    if (customStartDate < minStart) throw new Error('自定义起始日期最多回溯 30 天')
    return { startDate: customStartDate, endDate: today }
  }
  const backDays = range === '1d' ? 1 : range === '7d' ? 7 : 30
  return { startDate: shiftShanghaiDay(today, -backDays), endDate: today }
}

export const HOUR_MS = 3600 * 1000
export const DAY_MS = 24 * HOUR_MS

const SHANGHAI_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 校验分平台日期键（YYYY-MM-DD）且回读一致。 */
export function isValidDateKey(value: string): boolean {
  if (!SHANGHAI_DATE_RE.test(value)) return false
  const shifted = shiftShanghaiDay(value, 0)
  return shifted === value
}

export function describeRange(range: HotRange): string {
  return range === 'today' ? '今日' : range === 'yesterday' ? '昨日' : '近 7 日'
}

export type { HotPlatform }
