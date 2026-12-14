import { describe, expect, it } from 'vitest'
import {
  buildAggregateParams,
  buildAggregateTimeRange,
  buildArticleSearchDateRange,
  buildPlatformParams,
  buildPlatformTimeRange,
  queryDayKey,
  shanghaiDateKeyStartMs,
  shanghaiDayKey,
  shanghaiLastFullHour,
  shiftShanghaiDay,
  isValidDateKey,
} from './timeRange'

// 上海时间中午与午夜边界（用 UTC 时刻表达，测试与本机时区无关）。
const NOON_SHANGHAI = new Date(Date.UTC(2026, 11, 10, 4, 7, 30)) // 上海 2026-12-10 12:07:30
const MIDNIGHT_SHANGHAI = new Date(Date.UTC(2026, 11, 9, 16, 20, 0)) // 上海 2026-12-10 00:20:00
const EARLY_SHANGHAI = new Date(Date.UTC(2026, 11, 9, 15, 30, 0)) // 上海 2026-12-09 23:30:00

describe('timeRange 上海时间计算', () => {
  it('shanghaiDayKey 按上海自然日划分', () => {
    expect(shanghaiDayKey(NOON_SHANGHAI)).toBe('2026-12-10')
    expect(shanghaiDayKey(MIDNIGHT_SHANGHAI)).toBe('2026-12-10')
    expect(shanghaiDayKey(EARLY_SHANGHAI)).toBe('2026-12-09')
  })

  it('shanghaiLastFullHour 返回已完整度过的整点；午夜第一小时回落为当前分钟', () => {
    expect(shanghaiLastFullHour(NOON_SHANGHAI)).toBe('2026-12-10 12:00:00')
    expect(shanghaiLastFullHour(MIDNIGHT_SHANGHAI)).toBe('2026-12-10 00:20:00')
  })

  it('shiftShanghaiDay 用 UTC 日期算术偏移且校验格式', () => {
    expect(shiftShanghaiDay('2026-12-10', -1)).toBe('2026-12-09')
    expect(shiftShanghaiDay('2026-12-10', 0)).toBe('2026-12-10')
    expect(shiftShanghaiDay('2026-01-01', -1)).toBe('2025-12-31')
    expect(() => shiftShanghaiDay('2026-12-10 00:00:00', -1)).toThrow()
  })

  it('shanghaiDateKeyStartMs 为上海当日 00:00 的 UTC 毫秒', () => {
    expect(shanghaiDateKeyStartMs('2026-12-10')).toBe(Date.UTC(2026, 11, 10) - 8 * 3600 * 1000)
    expect(Number.isNaN(shanghaiDateKeyStartMs('bad'))).toBe(true)
  })

  it('isValidDateKey 校验 YYYY-MM-DD', () => {
    expect(isValidDateKey('2026-12-10')).toBe(true)
    expect(isValidDateKey('2026-13-01')).toBe(false)
    expect(isValidDateKey('2026-12-10 12:00:00')).toBe(false)
    expect(isValidDateKey('')).toBe(false)
  })
})

describe('timeRange 查询区间构造', () => {
  it('聚合今日：00:00 → 已完整度过的最新整点', () => {
    const range = buildAggregateTimeRange('today', NOON_SHANGHAI)
    expect(range).toEqual({ startDate: '2026-12-10 00:00:00', endDate: '2026-12-10 12:00:00', startDayKey: '2026-12-10' })
  })

  it('聚合昨日：完整日期', () => {
    const range = buildAggregateTimeRange('yesterday', NOON_SHANGHAI)
    expect(range).toEqual({ startDate: '2026-12-09 00:00:00', endDate: '2026-12-09 23:59:59', startDayKey: '2026-12-09' })
  })

  it('聚合近 7 日：今天 - 6 天起', () => {
    const range = buildAggregateTimeRange('7d', NOON_SHANGHAI)
    expect(range.startDate).toBe('2026-12-04 00:00:00')
    expect(range.endDate).toBe('2026-12-10 12:00:00')
    expect(range.startDayKey).toBe('2026-12-04')
  })

  it('聚合请求参数不发送内部起始日键', () => {
    const params = buildAggregateParams({ kind: 'aggregate', range: 'today' }, NOON_SHANGHAI)
    expect(params).toEqual({ startDate: '2026-12-10 00:00:00', endDate: '2026-12-10 12:00:00' })
    expect(params.startDayKey).toBeUndefined()
  })

  it('分平台区间仅日期粒度，不构造未来日期', () => {
    expect(buildPlatformTimeRange('today', NOON_SHANGHAI)).toEqual({ startDate: '2026-12-10', endDate: '2026-12-10' })
    expect(buildPlatformTimeRange('yesterday', NOON_SHANGHAI)).toEqual({ startDate: '2026-12-09', endDate: '2026-12-09' })
    expect(buildPlatformTimeRange('7d', NOON_SHANGHAI)).toEqual({ startDate: '2026-12-04', endDate: '2026-12-10' })
  })

  it('分平台请求参数使用平台编号', () => {
    expect(buildPlatformParams({ kind: 'platform', platform: 'douyin', range: 'today' }, NOON_SHANGHAI)).toEqual({
      platform: '2', startDate: '2026-12-10', endDate: '2026-12-10',
    })
    expect(buildPlatformParams({ kind: 'platform', platform: 'weibo', range: '7d' }, NOON_SHANGHAI).platform).toBe('5')
  })

  it('queryDayKey：聚合用起始日，分平台用结束日', () => {
    expect(queryDayKey({ kind: 'aggregate', range: 'today' }, NOON_SHANGHAI)).toBe('2026-12-10')
    expect(queryDayKey({ kind: 'aggregate', range: '7d' }, NOON_SHANGHAI)).toBe('2026-12-04')
    expect(queryDayKey({ kind: 'platform', platform: 'douyin', range: 'yesterday' }, NOON_SHANGHAI)).toBe('2026-12-09')
  })

  it('跨午夜后 queryDayKey 变化（「今日」缓存失效依据）', () => {
    expect(queryDayKey({ kind: 'aggregate', range: 'today' }, EARLY_SHANGHAI)).toBe('2026-12-09')
    expect(queryDayKey({ kind: 'aggregate', range: 'today' }, MIDNIGHT_SHANGHAI)).toBe('2026-12-10')
  })
})

describe('timeRange 爆款搜索日期区间', () => {
  it('近 1/7/30 天：今天-N 起，今天止', () => {
    expect(buildArticleSearchDateRange('1d', undefined, NOON_SHANGHAI)).toEqual({ startDate: '2026-12-09', endDate: '2026-12-10' })
    expect(buildArticleSearchDateRange('7d', undefined, NOON_SHANGHAI)).toEqual({ startDate: '2026-12-03', endDate: '2026-12-10' })
    expect(buildArticleSearchDateRange('30d', undefined, NOON_SHANGHAI)).toEqual({ startDate: '2026-11-10', endDate: '2026-12-10' })
  })

  it('指定起始日：自定义日起，今天止', () => {
    expect(buildArticleSearchDateRange('custom', '2026-12-01', NOON_SHANGHAI)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-10' })
    expect(buildArticleSearchDateRange('custom', '2026-12-10', NOON_SHANGHAI)).toEqual({ startDate: '2026-12-10', endDate: '2026-12-10' })
  })

  it('指定起始日非法时抛错', () => {
    expect(() => buildArticleSearchDateRange('custom', undefined, NOON_SHANGHAI)).toThrow()
    expect(() => buildArticleSearchDateRange('custom', '', NOON_SHANGHAI)).toThrow()
    expect(() => buildArticleSearchDateRange('custom', '2026-13-40', NOON_SHANGHAI)).toThrow()
    expect(() => buildArticleSearchDateRange('custom', '2026-12-11', NOON_SHANGHAI)).toThrow(/晚于今天/)
    expect(() => buildArticleSearchDateRange('custom', '2026-11-01', NOON_SHANGHAI)).toThrow(/30 天/)
  })
})
