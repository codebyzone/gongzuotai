import { describe, expect, it } from 'vitest'
import { normalizeAggregate, normalizePlatform, sanitizeUrl } from './normalize'

const FETCHED_AT = '2026-12-10T04:07:30.000Z'

describe('sanitizeUrl', () => {
  it('仅接受 http/https 且不含账号密码，保留查询参数', () => {
    expect(sanitizeUrl('https://example.com/a?x=1&y=2')).toBe('https://example.com/a?x=1&y=2')
    expect(sanitizeUrl('http://example.com/b')).toBe('http://example.com/b')
    expect(sanitizeUrl('ftp://example.com/c')).toBeUndefined()
    expect(sanitizeUrl('javascript:alert(1)')).toBeUndefined()
    expect(sanitizeUrl('https://user:pass@example.com/d')).toBeUndefined()
    expect(sanitizeUrl('')).toBeUndefined()
    expect(sanitizeUrl(null)).toBeUndefined()
    expect(sanitizeUrl('not a url')).toBeUndefined()
  })
})

describe('normalizeAggregate', () => {
  it('非数组结构抛 BAD_RESPONSE', () => {
    expect(() => normalizeAggregate({ keyword: 'x' }, FETCHED_AT)).toThrowError()
    expect(() => normalizeAggregate('x', FETCHED_AT)).toThrowError()
  })

  it('空数组是成功空榜', () => {
    expect(normalizeAggregate([], FETCHED_AT)).toEqual([])
  })

  it('归一化关键词、平台、来源与排序', () => {
    const topics = normalizeAggregate([
      {
        keyword: '  热点　甲 ', // 全角空格折叠
        plats: ['抖音', '微博', '抖音'],
        hotSpotList: [
          { hotId: 's1', title: '报道一', platName: '抖音', url: 'https://example.com/a', maxPosition: 2, maxHotScore: 12345, firstRankTime: '2026-12-10 08:00:00', latestRankDate: '2026-12-10 11:00:00' },
          { hotId: 's1', title: '重复来源', platName: '抖音', url: 'https://example.com/a2' },
          { title: '', url: 'https://example.com/empty' },
          { title: '无平台来源', plat: 7, url: 'https://example.com/c' },
        ],
      },
      { keyword: '热点乙', plats: [], hotSpotList: [] },
      null,
      { plats: ['微博'] },
    ], FETCHED_AT)

    expect(topics).toHaveLength(2)
    const [first, second] = topics
    // 空白折叠为单个空格
    expect(first.title).toBe('热点 甲')
    expect(first.order).toBe(1)
    expect(first.platforms).toEqual(['抖音', '微博'])
    expect(first.kind).toBe('aggregate')
    expect(first.fetchedAt).toBe(FETCHED_AT)
    // id 稳定且长度 24 hex（同一关键词再次归一化得到相同 id）
    expect(first.id).toMatch(/^[0-9a-f]{24}$/)
    expect(first.id).toBe(normalizeAggregate([{ keyword: '  热点　甲 ', plats: ['抖音'], hotSpotList: [] }], FETCHED_AT)[0].id)
    // 来源去重（hotId 相同只保留一条）、空标题丢弃、无平台来源回退 plat 编号
    expect(first.sources).toHaveLength(2)
    expect(first.sources[0]).toMatchObject({
      title: '报道一', platform: '抖音', url: 'https://example.com/a',
      rank: 2, rankKind: 'best-in-range', heat: '12345', heatKind: 'max-in-range',
      firstRankAt: '2026-12-10 08:00:00', latestRankAt: '2026-12-10 11:00:00',
    })
    expect(first.sources[1].platform).toBe('7')
    expect(second.platforms).toEqual([])
    expect(second.sources).toEqual([])
    expect(second.order).toBe(2)
  })

  it('标题做 NFKC 归一化', () => {
    const topics = normalizeAggregate([{ keyword: 'ＡＢＣ ｆｕｌｌ', plats: [], hotSpotList: [] }], FETCHED_AT)
    expect(topics[0].title).toBe('ABC full')
  })
})

describe('normalizePlatform', () => {
  it('非数组结构抛 BAD_RESPONSE', () => {
    expect(() => normalizePlatform({ title: 'x' }, 'douyin', FETCHED_AT)).toThrowError()
  })

  it('归一化榜单行：index 即榜位、hotCount 即热度、gmtCreate 即上榜时间', () => {
    const topics = normalizePlatform([
      { index: 1, title: '平台热一', url: 'https://example.com/p1', hotCount: '88万', gmtCreate: '2026-12-10 09:00:00' },
      { index: '3', title: '平台热三', hotCount: '500' },
      { title: '无排位条目' },
      { index: 2 },
      null,
    ], 'douyin', FETCHED_AT)

    expect(topics).toHaveLength(3)
    expect(topics[0]).toMatchObject({
      title: '平台热一', kind: 'platform', order: 1,
      platforms: ['抖音'],
    })
    expect(topics[0].sources[0]).toMatchObject({
      platform: '抖音', url: 'https://example.com/p1',
      rank: 1, rankKind: 'reported', heat: '88万', heatKind: 'reported',
      firstRankAt: '2026-12-10 09:00:00', latestRankAt: '2026-12-10 09:00:00',
    })
    expect(topics[1].order).toBe(3)
    expect(topics[1].sources[0].heat).toBe('500')
    // 无 index 的按出现顺序兜底
    expect(topics[2].order).toBe(3)
    // id 稳定
    expect(topics[0].id).toMatch(/^[0-9a-f]{24}$/)
    expect(topics[0].id).toBe(normalizePlatform([{ index: 1, title: '平台热一', url: 'https://example.com/p1' }], 'douyin', FETCHED_AT)[0].id)
  })

  it('危险链接被丢弃但条目保留', () => {
    const topics = normalizePlatform([{ index: 1, title: '带坏链接', url: 'javascript:alert(1)' }], 'weibo', FETCHED_AT)
    expect(topics[0].sources[0].url).toBeUndefined()
    expect(topics[0].platforms).toEqual(['微博'])
  })
})
