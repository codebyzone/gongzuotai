import { describe, expect, it } from 'vitest'
import type { ArticleBlock, GzhArticleVersion, GzhFact, GzhProjectConfig, GzhProjectDetail, GzhSource } from '../../shared/gzh/types'
import { normalizeProjectImportSource } from './ProjectImport'
import { normalizeResearchSources } from './ResearchBrief'
import {
  GzhVideoImportError,
  assertApprovedGzhArticle,
  buildGzhVideoImport,
  type GzhImportAssetLookup,
} from './GzhVideoImport'

const NOW = '2026-12-16T08:00:00.000Z'
const SHA_COVER = 'b'.repeat(64)

const config: GzhProjectConfig = {
  topic: '虚构主题：社区花园的四季养护',
  sourceUrls: [],
  mode: 'simple',
  styleId: 'paipiange',
  generateImages: true,
  imageCount: 2,
  coverMode: 'first-image',
  extraRequirement: '',
  reviewMode: 'auto',
}

const sources = (): GzhSource[] => [
  {
    id: 'src-1', url: 'https://example.org/guides/garden-pruning', title: '虚构来源：花木修剪指南', siteName: '虚构园艺站',
    status: 'retrieved', excerpt: '虚构摘要：春季修剪可减少养分消耗。', publishedAt: '2026-03-01', license: 'CC-BY-4.0',
    error: null, retrievedAt: NOW,
  },
  {
    id: 'src-2', url: 'https://example.org/guides/soil-moisture', title: '虚构来源：土壤湿度记录', siteName: '虚构园艺站',
    status: 'retrieved', excerpt: '虚构摘要：表层土壤干燥后再浇水。', publishedAt: null, license: null,
    error: null, retrievedAt: NOW,
  },
  {
    id: 'src-3', url: 'https://example.org/guides/season-plan', title: '虚构来源：四季养护计划', siteName: '虚构园艺站',
    status: 'retrieved', excerpt: '虚构摘要：按季节轮换养护任务。', publishedAt: null, license: null,
    error: null, retrievedAt: NOW,
  },
  {
    id: 'src-4', url: 'https://example.org/guides/tool-care', title: '虚构来源：园艺工具保养', siteName: '虚构园艺站',
    status: 'retrieved', excerpt: '虚构摘要：使用后清洁并晾干工具。', publishedAt: null, license: null,
    error: null, retrievedAt: NOW,
  },
  {
    id: 'src-5', url: 'https://example.org/guides/compost-basics', title: '虚构来源：堆肥入门', siteName: '虚构园艺站',
    status: 'retrieved', excerpt: '虚构摘要：干湿材料分层堆放。', publishedAt: null, license: null,
    error: null, retrievedAt: NOW,
  },
  {
    id: 'src-6', url: 'https://example.org/guides/failed-source', title: '虚构来源：抓取失败页', siteName: '虚构园艺站',
    status: 'failed', excerpt: '', publishedAt: null, license: null,
    error: '抓取超时', retrievedAt: null,
  },
]

const facts = (): GzhFact[] => [
  { id: 'fact-1', claim: '春季修剪可以减少养分消耗。', sourceIds: ['src-1'], status: 'verified' },
  { id: 'fact-2', claim: '表层土壤干燥后再浇水。', sourceIds: ['来源2'], status: 'verified' },
  { id: 'fact-3', claim: '按季节轮换养护任务。', sourceIds: ['src-3'], status: 'verified' },
  { id: 'fact-4', claim: '未经核实的说法：所有植物每天都要浇水。', sourceIds: ['src-2'], status: 'unverified' },
]

const blocks = (): ArticleBlock[] => [
  { id: 'b1', kind: 'h2', text: '春季修剪' },
  { id: 'b2', kind: 'p', text: '春季修剪可以减少养分消耗。园艺新手应先观察枝条状态，再决定修剪位置。' },
  { id: 'b3', kind: 'img', assetId: 'asset-inline', alt: '虚构封面：春季花园', caption: '春季花园封面' },
  { id: 'b4', kind: 'img', assetId: 'asset-missing', alt: '虚构插图：修剪工具', caption: '修剪工具' },
  { id: 'b5', kind: 'h2', text: '浇水与季节计划' },
  { id: 'b6', kind: 'p', text: '表层土壤干燥后再浇水，按季节轮换养护任务。' },
  { id: 'b7', kind: 'list', items: ['检查土壤湿度', '清洁并晾干工具'] },
  { id: 'b8', kind: 'img', src: 'https://example.org/images/plan.png', alt: '虚构外链图：季节计划' },
  { id: 'b9', kind: 'quote', text: '干湿材料分层堆放。' },
  { id: 'b10', kind: 'code', text: 'const notNarration = true' },
  { id: 'b11', kind: 'h3', text: '常见提醒' },
  { id: 'b12', kind: 'callout', text: '所有植物每天都要浇水是错误说法，应观察土壤再决定。' },
  { id: 'b13', kind: 'img', alt: '虚构缺图：无地址' },
]

const article = (overrides: Partial<GzhArticleVersion> = {}): GzhArticleVersion => ({
  revision: 3,
  title: '虚构文章：社区花园四季养护',
  digest: '虚构摘要：从修剪、浇水到工具保养的社区花园养护方法。',
  author: '匿名作者',
  markdown: '# 社区花园四季养护\n\n春季修剪可以减少养分消耗。\n\n表层土壤干燥后再浇水，按季节轮换养护任务。',
  blocks: blocks(),
  themeId: 'paipiange',
  ruleVersion: '1.0',
  humanized: true,
  wordCount: 126,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
})

const detail = (overrides: Partial<GzhProjectDetail> = {}): GzhProjectDetail => ({
  id: 'gzh-001',
  title: '虚构文章：社区花园四季养护',
  mode: 'simple',
  status: 'ready',
  currentRevision: 3,
  config,
  currentStep: 'finalize',
  currentDetail: '',
  errorCode: null,
  errorMessage: null,
  coverAssetId: 'asset-cover',
  wordCount: 126,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  sources: sources(),
  facts: facts(),
  outline: null,
  titleCandidates: [],
  steps: [],
  article: article(),
  quality: {
    ruleVersion: '1.0',
    passed: true,
    hardFails: 0,
    warnings: 0,
    checks: [],
    issues: [],
    checkedAt: NOW,
  },
  wechatSyncs: [],
  renderedHtml: null,
  ...overrides,
})

const assetLookup = (assetId: string): GzhImportAssetLookup | null => {
  if (assetId === 'asset-cover') {
    return {
      id: 'asset-cover',
      name: '虚构封面.png',
      mimeType: 'image/png',
      contentSha256: SHA_COVER,
      sizeBytes: 2048,
      deleted: false,
      private: false,
    }
  }
  if (assetId === 'asset-inline') {
    return {
      id: 'asset-inline',
      name: '虚构插图.png',
      mimeType: 'image/png',
      contentSha256: 'e'.repeat(64),
      sizeBytes: 1024,
      deleted: false,
      private: false,
    }
  }
  if (assetId === 'asset-deleted') {
    return {
      id: 'asset-deleted',
      name: '已删除插图.png',
      mimeType: 'image/png',
      contentSha256: 'c'.repeat(64),
      sizeBytes: 512,
      deleted: true,
      private: false,
    }
  }
  if (assetId === 'asset-private') {
    return {
      id: 'asset-private',
      name: '私有插图.png',
      mimeType: 'image/png',
      contentSha256: 'd'.repeat(64),
      sizeBytes: 256,
      deleted: false,
      private: true,
    }
  }
  return null
}

describe('GzhVideoImport approved article gating', () => {
  it('rejects missing gzh project with not found code', () => {
    try {
      assertApprovedGzhArticle(null)
      throw new Error('expected rejection')
    } catch (cause) {
      expect(cause).toBeInstanceOf(GzhVideoImportError)
      expect((cause as GzhVideoImportError).code).toBe('GZH_PROJECT_NOT_FOUND')
    }
  })

  it('rejects unapproved drafts with explicit Chinese reasons', () => {
    const cases: Array<[Partial<GzhProjectDetail>, string, string]> = [
      [{ article: null }, 'missing_article', '尚未定稿'],
      [{ status: 'awaiting_review' }, 'not_ready', '尚未审核通过'],
      [{ quality: null }, 'missing_quality', '缺少质检报告'],
      [{ quality: { ruleVersion: '1.0', passed: false, hardFails: 2, warnings: 0, checks: [], issues: [], checkedAt: NOW } }, 'quality_not_passed', '质检未通过'],
    ]
    for (const [override, reason, message] of cases) {
      try {
        assertApprovedGzhArticle(detail(override))
        throw new Error('expected rejection')
      } catch (cause) {
        expect(cause).toBeInstanceOf(GzhVideoImportError)
        expect((cause as GzhVideoImportError).code).toBe('GZH_ARTICLE_NOT_APPROVED')
        expect((cause as GzhVideoImportError).message).toContain(message)
        expect((cause as GzhVideoImportError).details?.reason).toBe(reason)
      }
    }
  })

  it('rejects approved article without extractable narration', () => {
    const empty = detail({
      article: article({ markdown: '', blocks: [{ id: 'h1', kind: 'h2', text: '只有标题' }] }),
    })
    try {
      buildGzhVideoImport(empty)
      throw new Error('expected rejection')
    } catch (cause) {
      expect(cause).toBeInstanceOf(GzhVideoImportError)
      expect((cause as GzhVideoImportError).code).toBe('GZH_ARTICLE_INVALID')
      expect((cause as GzhVideoImportError).message).toContain('口播')
    }
  })
})

describe('GzhVideoImport extraction and snapshot contract', () => {
  it('extracts narration, storyboard, real images, facts and grounded research sources', () => {
    const bundle = buildGzhVideoImport(detail(), { lookupAsset: assetLookup })
    const normalized = normalizeProjectImportSource(bundle.source)
    expect(normalized.type).toBe('gzh')
    expect(normalized.id).toBe('gzh-001')
    expect(normalized.revision).toBe(3)
    expect(normalized.status).toBe('available')
    expect(normalized.text.title).toBe('虚构文章：社区花园四季养护')
    expect(normalized.text.language).toBe('zh-CN')
    expect(normalized.text.summary).toContain('从修剪、浇水到工具保养')
    expect(normalized.text.body).toContain('春季修剪可以减少养分消耗')
    expect(normalized.license.licenseStatus).toBe('not_declared')
    expect(normalized.assets.map((asset) => asset.ref)).toEqual(['cover', 'inline-1', 'inline-2', 'inline-3'])
    expect(normalized.assets[0]).toMatchObject({
      ref: 'cover',
      assetId: 'asset-cover',
      kind: 'image',
      name: '虚构封面.png',
      mimeType: 'image/png',
      sha256: SHA_COVER,
      sizeBytes: 2048,
      licenseStatus: 'not_declared',
    })
    expect(normalized.assets[1]).toMatchObject({
      ref: 'inline-1',
      assetId: 'asset-inline',
      name: '虚构插图.png',
      mimeType: 'image/png',
      sha256: 'e'.repeat(64),
      sizeBytes: 1024,
    })
    expect(normalized.assets[2]).toMatchObject({
      ref: 'inline-2',
      assetId: 'asset-missing',
      name: '虚构插图：修剪工具',
      mimeType: null,
      sha256: null,
      sizeBytes: null,
    })
    expect(normalized.assets[3]).toMatchObject({ ref: 'inline-3', assetId: null, name: '虚构外链图：季节计划' })

    const extraction = bundle.extraction
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.articleTitle).toBe('虚构文章：社区花园四季养护')
    expect(extraction.sourceRevision).toBe(3)
    expect(extraction.narration.map((item) => item.id)).toEqual(['seg-1', 'seg-2', 'seg-3', 'seg-4', 'seg-5'])
    expect(extraction.narration.map((item) => item.kind)).toEqual(['p', 'p', 'list', 'quote', 'callout'])
    expect(extraction.narration.map((item) => item.sectionTitle)).toEqual(['春季修剪', '浇水与季节计划', '浇水与季节计划', '浇水与季节计划', '常见提醒'])
    expect(extraction.narration[2].text).toBe('检查土壤湿度；清洁并晾干工具。')
    expect(extraction.narration.every((item) => item.estimatedDurationSec >= 2)).toBe(true)
    const total = Math.round(extraction.narration.reduce((sum, item) => sum + item.estimatedDurationSec, 0) * 10) / 10
    expect(extraction.estimatedDurationSec).toBe(total)

    expect(extraction.storyboard.map((scene) => scene.id)).toEqual(['scene-1', 'scene-2', 'scene-3'])
    expect(extraction.storyboard[0]).toMatchObject({
      sectionTitle: '春季修剪',
      segmentIds: ['seg-1'],
      imageRefs: ['cover', 'inline-1', 'inline-2'],
      factIds: ['fact-1'],
    })
    expect(extraction.storyboard[0].narration).toContain('园艺新手应先观察枝条状态')
    expect(extraction.storyboard[1]).toMatchObject({
      sectionTitle: '浇水与季节计划',
      segmentIds: ['seg-2', 'seg-3', 'seg-4'],
      imageRefs: ['inline-3'],
    })
    expect(extraction.storyboard[1].factIds).toEqual(expect.arrayContaining(['fact-2', 'fact-3']))
    expect(extraction.storyboard[2]).toMatchObject({
      sectionTitle: '常见提醒',
      segmentIds: ['seg-5'],
      imageRefs: ['inline-4'],
    })

    expect(extraction.images.map((image) => [image.ref, image.assetState, image.externalUrl])).toEqual([
      ['cover', 'present', null],
      ['inline-1', 'present', null],
      ['inline-2', 'missing', null],
      ['inline-3', 'snapshot_only', 'https://example.org/images/plan.png'],
      ['inline-4', 'missing', null],
    ])
    expect(extraction.images[2].assetId).toBe('asset-missing')
    expect(extraction.facts.map((fact) => [fact.factId, fact.verified, fact.usedInSegmentIds])).toEqual([
      ['fact-1', true, ['seg-1']],
      ['fact-2', true, ['seg-2']],
      ['fact-3', true, ['seg-2']],
      ['fact-4', false, ['seg-5']],
    ])
    expect(extraction.facts[1].sourceRefs).toEqual(['src-2'])
    expect(extraction.facts[0].sceneIds).toEqual(['scene-1'])
    expect(extraction.sources).toHaveLength(6)
    expect(extraction.sources[5]).toMatchObject({ sourceId: 'src-6', status: 'failed', error: '抓取超时' })

    const joinedWarnings = extraction.warnings.join('\n')
    expect(joinedWarnings).toContain('未纳入素材快照')
    expect(joinedWarnings).toContain('第 4 张配图缺少本地素材与外链地址')
    expect(joinedWarnings).toContain('素材引用缺失：asset-missing')
    expect(joinedWarnings).toContain('状态为 failed')
    expect(joinedWarnings).toContain('状态为 unverified')
    expect(joinedWarnings).toContain('并非真实用户调研结论')

    expect(bundle.researchSources).toHaveLength(5)
    const research = normalizeResearchSources(bundle.researchSources)
    expect(research.map((item) => item.id)).toEqual(['gzh-src-1', 'gzh-src-2', 'gzh-src-3', 'gzh-src-4', 'gzh-src-5'])
    expect(research.flatMap((item) => item.facts.map((fact) => fact.claim))).toEqual([
      '春季修剪可以减少养分消耗。',
      '表层土壤干燥后再浇水。',
      '按季节轮换养护任务。',
    ])
    expect(research.flatMap((item) => item.questions).length).toBeGreaterThanOrEqual(3)
    expect(joinedWarnings).not.toContain('不足')
  })

  it('is deterministic and produces a stable snapshot hash for the same article revision', () => {
    const first = buildGzhVideoImport(detail(), { lookupAsset: assetLookup })
    const second = buildGzhVideoImport(detail(), { lookupAsset: assetLookup })
    expect(second.extraction).toEqual(first.extraction)
    expect(second.researchSources).toEqual(first.researchSources)
    expect(normalizeProjectImportSource(second.source).snapshotHash).toBe(normalizeProjectImportSource(first.source).snapshotHash)

    const newer = buildGzhVideoImport(detail({
      currentRevision: 4,
      article: article({
        revision: 4,
        blocks: blocks().map((block) => block.id === 'b2' ? { ...block, text: `${block.text ?? ''}内容已更新。` } : block),
      }),
    }), { lookupAsset: assetLookup })
    expect(normalizeProjectImportSource(newer.source).snapshotHash).not.toBe(normalizeProjectImportSource(first.source).snapshotHash)
  })

  it('skips private assets, marks soft-deleted assets missing and warns on insufficient research sources', () => {
    const privateDetail = detail({
      coverAssetId: 'asset-private',
      sources: sources().slice(0, 2),
      facts: facts().slice(0, 1),
      article: article({
        blocks: [
          { id: 'h', kind: 'h2', text: '私有素材与删除素材' },
          { id: 'p', kind: 'p', text: '这段虚构正文用于检查私有素材不会进入导入快照。' },
          { id: 'i1', kind: 'img', assetId: 'asset-private', alt: '私有图' },
          { id: 'i2', kind: 'img', assetId: 'asset-deleted', alt: '已删除图' },
        ],
      }),
    })
    const bundle = buildGzhVideoImport(privateDetail, { lookupAsset: assetLookup })
    expect(bundle.extraction.images.map((image) => image.assetState)).toEqual(['missing', 'missing', 'missing'])
    expect(bundle.extraction.images[0].assetId).toBeNull()
    expect(bundle.extraction.images[1].assetId).toBeNull()
    expect(bundle.extraction.images[2].assetId).toBe('asset-deleted')
    expect(bundle.source.assets?.some((asset) => asset.assetId === 'asset-private')).toBe(false)
    expect(bundle.source.assets?.some((asset) => asset.assetId === 'asset-deleted')).toBe(true)
    const warnings = bundle.extraction.warnings.join('\n')
    expect(warnings).toContain('私有素材')
    expect(warnings).toContain('软删除')
    expect(warnings).toContain('公开来源不足 5 个（当前 2 个）')
    expect(warnings).toContain('已核实且能关联公开来源的事实不足 3 条（当前 1 条）')
    expect(bundle.researchSources).toHaveLength(2)
    expect(normalizeResearchSources(bundle.researchSources)).toHaveLength(2)
  })
})
