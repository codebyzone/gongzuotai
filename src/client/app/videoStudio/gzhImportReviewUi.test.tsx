import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageGzhImportDetail, OpenMontageSnapshot } from '../hostClient'
import { GzhImportReviewContent, GzhImportReviewPanel } from './GzhImportReviewPanel'

function detailFixture(overrides: Partial<OpenMontageGzhImportDetail> = {}): OpenMontageGzhImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    paidCalls: false,
    sourceReference: {
      state: 'missing',
      sourceType: 'gzh',
      sourceId: 'gzh-project-1',
      sourceRevision: 2,
      snapshotRetained: true,
      missingAssetRefs: ['inline-2'],
      warnings: ['素材引用缺失'],
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'gzh',
      sourceId: 'gzh-project-1',
      sourceRevision: 2,
      snapshotHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      title: '虚构文章标题',
      text: { title: '虚构文章标题', summary: '虚构摘要', body: '虚构正文', language: 'zh-CN' },
      assets: [
        {
          ref: 'cover',
          assetId: 'asset-cover',
          kind: 'image',
          name: '虚构封面.png',
          mimeType: 'image/png',
          sha256: 'b'.repeat(64),
          sizeBytes: 8,
          licenseStatus: 'not_declared',
          license: null,
          attribution: null,
          referenceState: 'present',
        },
        {
          ref: 'inline-2',
          assetId: null,
          kind: 'image',
          name: '虚构缺失插图.png',
          mimeType: null,
          sha256: null,
          sizeBytes: null,
          licenseStatus: 'not_declared',
          license: null,
          attribution: null,
          referenceState: 'missing',
        },
      ],
      license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: null },
      sourceStatus: 'available',
      capturedAt: null,
      createdAt: '2026-12-16T02:00:00.000Z',
    },
    extraction: {
      version: '1.0',
      sourceProjectId: 'gzh-project-1',
      sourceTitle: '虚构文章标题',
      sourceRevision: 2,
      articleTitle: '虚构文章标题',
      articleDigest: '虚构摘要',
      articleAuthor: '匿名作者',
      articleWordCount: 126,
      articleUpdatedAt: '2026-12-16T01:00:00.000Z',
      estimatedDurationSec: 32,
      paidCalls: false,
      narration: [
        { id: 'seg-1', order: 1, sectionTitle: '开场', kind: 'p', text: '虚构口播第一段', sourceBlockIds: ['p1'], estimatedDurationSec: 4 },
        { id: 'seg-2', order: 2, sectionTitle: '要点', kind: 'list', text: '要点一；要点二。', sourceBlockIds: ['l1'], estimatedDurationSec: 5 },
      ],
      storyboard: [
        {
          id: 'scene-1',
          order: 1,
          sectionTitle: '开场',
          narration: '虚构口播第一段',
          segmentIds: ['seg-1'],
          imageRefs: ['cover'],
          factIds: ['gzh-project-1:fact-1'],
          estimatedDurationSec: 4,
        },
        {
          id: 'scene-2',
          order: 2,
          sectionTitle: '要点',
          narration: '要点一；要点二。',
          segmentIds: ['seg-2'],
          imageRefs: ['inline-2'],
          factIds: [],
          estimatedDurationSec: 5,
        },
      ],
      images: [
        {
          ref: 'cover',
          role: 'cover',
          blockId: null,
          assetId: 'asset-cover',
          kind: 'image',
          name: '虚构封面.png',
          alt: '虚构封面',
          caption: '虚构封面说明',
          mimeType: 'image/png',
          sha256: 'b'.repeat(64),
          sizeBytes: 8,
          externalUrl: null,
          assetState: 'present',
          licenseStatus: 'not_declared',
          license: null,
          attribution: null,
        },
        {
          ref: 'inline-2',
          role: 'inline',
          blockId: 'i2',
          assetId: null,
          kind: 'image',
          name: '虚构缺失插图.png',
          alt: '虚构插图',
          caption: null,
          mimeType: null,
          sha256: null,
          sizeBytes: null,
          externalUrl: 'https://example.org/images/plan.png',
          assetState: 'missing',
          licenseStatus: 'not_declared',
          license: null,
          attribution: null,
        },
      ],
      facts: [
        {
          factId: 'gzh-project-1:fact-1',
          claim: '虚构事实声明',
          status: 'verified',
          verified: true,
          sourceIds: ['source-1'],
          sourceRefs: ['source-1'],
          usedInSegmentIds: ['seg-1'],
          sceneIds: ['scene-1'],
        },
      ],
      sources: [
        {
          sourceId: 'source-1',
          url: 'https://example.org/guides/a',
          title: '虚构来源标题',
          siteName: '虚构站点',
          status: 'retrieved',
          excerpt: '虚构来源摘要',
          publishedAt: '2026-03-01',
          license: 'CC-BY-4.0',
          error: null,
          retrievedAt: '2026-12-16T00:30:00.000Z',
        },
      ],
      warnings: ['口播仅 2 段，低于 5 段建议数量', '第 2 张配图引用缺失，已保留素材引用记录'],
    },
    ...overrides,
  }
}

describe('GzhImportReviewPanel', () => {
  it('renders extraction summary, storyboard, images, facts, sources and warnings', () => {
    const html = renderToStaticMarkup(<GzhImportReviewContent detail={detailFixture()} />)
    expect(html).toContain('虚构文章标题')
    expect(html).toContain('匿名作者')
    expect(html).toContain('126 字')
    expect(html).toContain('来源修订 r2')
    expect(html).toContain('许可未声明')
    expect(html).toContain('导入提醒（2）')
    expect(html).toContain('口播仅 2 段，低于 5 段建议数量')
    expect(html).toContain('虚构口播第一段')
    expect(html).toContain('列表')
    expect(html).toContain('要点一；要点二。')
    expect(html).toContain('本地真实配图')
    expect(html).toContain('素材缺失')
    expect(html).toContain('虚构封面说明')
    expect(html).toContain('https://example.org/images/plan.png')
    expect(html).toContain('已核实事实')
    expect(html).toContain('虚构事实声明')
    expect(html).toContain('已抓取')
    expect(html).toContain('虚构来源标题')
    expect(html).toContain('CC-BY-4.0')
    expect(html).toContain('本次导入未调用付费 API（paidCalls: false）')
    expect(html).not.toContain('导入记录包含付费调用标记')
  })

  it('renders a paid-call warning when paidCalls is not false', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <GzhImportReviewContent detail={{ ...base, paidCalls: true as unknown as false }} />,
    )
    expect(html).toContain('导入记录包含付费调用标记')
  })

  it('hides itself for projects that are not gzh imports', () => {
    const snapshot = {
      project: { id: 'video-project-2', sourceType: 'comic' },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<GzhImportReviewPanel snapshot={snapshot} />)).toBe('')
  })

  it('shows the loading shell for gzh imports before the record is fetched', () => {
    const snapshot = {
      project: { id: 'video-project-3', sourceType: 'gzh' },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<GzhImportReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="gzh-import-review"')
    expect(html).toContain('公众号文章导入提取记录')
    expect(html).toContain('零付费本地提取')
  })
})
