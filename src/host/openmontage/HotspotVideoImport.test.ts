import { describe, expect, it } from 'vitest'
import type { HotFavorite, RadarTopic } from '../../shared/hotspot/types'
import { buildHotspotVideoImport } from './HotspotVideoImport'

const FETCHED_AT = '2026-12-16T08:00:00.000Z'

function topic(overrides: Partial<RadarTopic> = {}): RadarTopic {
  return {
    id: 'topic-1',
    kind: 'aggregate',
    title: '虚构热点：月光花园风筝节',
    platforms: ['weibo', 'douyin'],
    sources: [
      {
        id: 'source-1',
        provider: 'redfox',
        platform: 'weibo',
        title: '虚构来源一',
        url: 'https://example.com/news/1',
        rank: 3,
        rankKind: 'reported',
        heat: '120000',
        heatKind: 'reported',
        firstRankAt: FETCHED_AT,
        latestRankAt: FETCHED_AT,
      },
      {
        id: 'source-2',
        provider: 'redfox',
        platform: 'douyin',
        title: '虚构来源二',
        url: 'https://example.com/news/2',
        rankKind: 'reported',
        heatKind: 'reported',
      },
    ],
    order: 2,
    fetchedAt: FETCHED_AT,
    ...overrides,
  }
}

function favorite(t: RadarTopic): HotFavorite {
  return {
    topicId: t.id,
    topic: t,
    status: 'saved',
    note: '虚构备注',
    gzhProjectId: null,
    createdAt: FETCHED_AT,
    updatedAt: FETCHED_AT,
  }
}

describe('buildHotspotVideoImport', () => {
  it('builds a zero-paid draft from cached topics with real sources and reviewable facts', () => {
    const t = topic()
    const bundle = buildHotspotVideoImport({ topic: t, origin: 'cache', favorite: null })
    expect(bundle.source).toMatchObject({
      type: 'hotspot',
      id: 'topic-1',
      revision: 1,
      title: '虚构热点：月光花园风筝节',
      status: 'available',
    })
    expect(bundle.source.license?.licenseStatus).toBe('not_declared')
    expect(bundle.extraction).toMatchObject({
      version: '1.0',
      topicId: 'topic-1',
      snapshotOrigin: 'cache',
      favoriteStatus: null,
      sourceState: 'sources_available',
      order: 2,
      paidCalls: false,
      remoteRefreshUsed: false,
      requiresApproval: true,
      platforms: ['weibo', 'douyin'],
    })
    expect(bundle.extraction.sources).toHaveLength(2)
    expect(bundle.extraction.sources[0]).toMatchObject({
      sourceId: 'source-1',
      platformLabel: '微博',
      url: 'https://example.com/news/1',
      linkState: 'link_available',
      verification: 'needs_review',
      rank: 3,
      heat: '120000',
    })
    expect(bundle.extraction.facts.map((fact) => fact.status)).toContain('snapshot_record')
    expect(bundle.extraction.facts.map((fact) => fact.status)).toContain('needs_review')
    expect(bundle.extraction.factSummary.total).toBe(bundle.extraction.facts.length)
    expect(bundle.extraction.factSummary.snapshotRecord).toBeGreaterThanOrEqual(2)
    expect(bundle.extraction.factSummary.needsReview).toBeGreaterThanOrEqual(1)
    expect(bundle.extraction.narration.segments.map((segment) => segment.kind)).toEqual(['hook', 'ranking', 'evidence', 'confirmation'])
    expect(bundle.extraction.storyboard.shots).toHaveLength(4)
    expect(bundle.extraction.warnings.some((line) => line.includes('零付费'))).toBe(true)
    expect(bundle.extraction.warnings.some((line) => line.includes('不等同于已核实事实'))).toBe(true)
    expect(bundle.extraction.warnings.some((line) => line.includes('不足 5 个'))).toBe(true)
    expect(bundle.researchSources).toHaveLength(2)
    expect(bundle.researchSources.every((source) => source.sourceType === 'hotspot_snapshot')).toBe(true)
    expect(bundle.extraction.estimatedDurationSec).toBeGreaterThan(0)
  })

  it('prefers favorite snapshots and records favorite status', () => {
    const t = topic()
    const bundle = buildHotspotVideoImport({ topic: t, origin: 'favorite', favorite: favorite(t) })
    expect(bundle.extraction.snapshotOrigin).toBe('favorite')
    expect(bundle.extraction.favoriteStatus).toBe('saved')
    expect(bundle.extraction.warnings.some((line) => line.includes('已优先使用本地收藏快照'))).toBe(true)
  })

  it('marks sources and facts as unverified when links are missing', () => {
    const t = topic({
      sources: [
        { id: 'source-a', provider: 'redfox', platform: 'weibo', title: '无链接来源 A', rankKind: 'reported', heatKind: 'reported' },
        { id: 'source-b', provider: 'redfox', platform: 'douyin', title: '非法链接来源 B', url: 'javascript:alert(1)', rankKind: 'reported', heatKind: 'reported' },
      ],
    })
    const bundle = buildHotspotVideoImport({ topic: t, origin: 'cache', favorite: null })
    expect(bundle.extraction.sourceState).toBe('needs_verification')
    expect(bundle.extraction.sources.every((source) => source.linkState === 'link_missing' && source.verification === 'unverified')).toBe(true)
    expect(bundle.extraction.sources.every((source) => source.url === null)).toBe(true)
    expect(bundle.extraction.factSummary.unverified).toBeGreaterThanOrEqual(2)
    expect(bundle.extraction.warnings.some((line) => line.includes('所有来源均缺少可访问链接'))).toBe(true)
    const linkFact = bundle.extraction.facts.find((fact) => fact.factId === 'fact-source-links')
    expect(linkFact?.status).toBe('unverified')
    expect(bundle.researchSources).toHaveLength(0)
  })

  it('handles topics without any sources as pending verification', () => {
    const t = topic({ sources: [] })
    const bundle = buildHotspotVideoImport({ topic: t, origin: 'cache', favorite: null })
    expect(bundle.extraction.sources).toHaveLength(0)
    expect(bundle.extraction.sourceState).toBe('needs_verification')
    expect(bundle.extraction.facts.every((fact) => fact.status !== 'needs_review')).toBe(true)
    expect(bundle.extraction.factSummary.unverified).toBeGreaterThanOrEqual(1)
    expect(bundle.extraction.warnings).toContain('该热点快照没有任何来源，来源与事实均标记为“待核实”，请在生成前补充并人工核对。')
  })

  it('rejects topics without a valid id or title', () => {
    expect(() => buildHotspotVideoImport({ topic: topic({ id: '' }), origin: 'cache', favorite: null }))
      .toThrowError(expect.objectContaining({ code: 'HOTSPOT_TOPIC_INVALID' }))
    expect(() => buildHotspotVideoImport({ topic: topic({ title: '  ' }), origin: 'cache', favorite: null }))
      .toThrowError(expect.objectContaining({ code: 'HOTSPOT_TOPIC_INVALID' }))
  })
})
