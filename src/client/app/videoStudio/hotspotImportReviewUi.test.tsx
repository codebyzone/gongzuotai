import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageHotspotImportDetail, OpenMontageSnapshot } from '../hostClient'
import { HotspotImportReviewContent, HotspotImportReviewPanel } from './HotspotImportReviewPanel'

function detailFixture(overrides: Partial<OpenMontageHotspotImportDetail> = {}): OpenMontageHotspotImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    paidCalls: false,
    sourceReference: {
      state: 'available',
      sourceType: 'hotspot',
      sourceId: 'topic-1',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'hotspot',
      sourceId: 'topic-1',
      sourceRevision: 1,
      snapshotHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      title: '虚构热点：月光花园风筝节',
      text: { title: '虚构热点：月光花园风筝节', summary: '虚构简介', body: '虚构口播', language: 'zh-CN' },
      assets: [],
      license: {
        licenseStatus: 'not_declared',
        license: null,
        attribution: null,
        usageNotes: '热点来源于 RedFox 缓存快照，原始内容版权归对应平台与作者所有。',
      },
      sourceStatus: 'available',
      capturedAt: '2026-12-16T08:00:00.000Z',
      createdAt: '2026-12-16T09:00:00.000Z',
    },
    extraction: {
      version: '1.0',
      topicId: 'topic-1',
      topicTitle: '虚构热点：月光花园风筝节',
      topicKind: 'aggregate',
      order: 2,
      platforms: ['weibo'],
      fetchedAt: '2026-12-16T08:00:00.000Z',
      snapshotOrigin: 'cache',
      favoriteStatus: null,
      sources: [
        {
          sourceId: 'source-1',
          platform: 'weibo',
          platformLabel: '微博',
          title: '虚构来源一',
          url: 'https://example.com/news/1',
          rank: 3,
          rankKind: 'reported',
          heat: '120000',
          heatKind: 'reported',
          firstRankAt: '2026-12-16T08:00:00.000Z',
          latestRankAt: '2026-12-16T08:00:00.000Z',
          linkState: 'link_available',
          verification: 'needs_review',
          notes: ['原始链接来自本地缓存快照，需人工打开核对内容与表述。'],
        },
        {
          sourceId: 'source-2',
          platform: 'douyin',
          platformLabel: '抖音',
          title: '无链接来源二',
          url: null,
          rank: null,
          rankKind: 'reported',
          heat: null,
          heatKind: 'reported',
          firstRankAt: null,
          latestRankAt: null,
          linkState: 'link_missing',
          verification: 'unverified',
          notes: ['快照中没有可访问的 http/https 原始链接，来源与事实待核实。'],
        },
      ],
      sourceState: 'sources_available',
      facts: [
        {
          factId: 'fact-snapshot-order',
          statement: '截至缓存时间，该热点在聚合榜单中位列第 2 名。',
          status: 'snapshot_record',
          basis: '本地 RedFox 缓存快照，抓取时间 2026-12-16T08:00:00.000Z',
          sourceIds: ['source-1', 'source-2'],
          note: '仅为上游缓存榜单记录，不等同于全网绝对热度或独立事实核实。',
        },
        {
          factId: 'fact-source-links',
          statement: '有 1 条原始来源链接可供人工核对。',
          status: 'needs_review',
          basis: '链接来自本地缓存快照，尚未在此步骤访问或核实。',
          sourceIds: ['source-1'],
          note: '请人工打开原始链接核对事件经过、时间与数字。',
        },
      ],
      factSummary: { total: 2, snapshotRecord: 1, needsReview: 1, unverified: 0 },
      narration: {
        title: '热点解说草稿：虚构热点：月光花园风筝节',
        segments: [
          {
            id: 'segment-1',
            order: 1,
            kind: 'hook',
            title: '开场钩子',
            text: '最近在微博榜单上，「虚构热点」进入大家的视野。',
            estimatedDurationSec: 3,
          },
          {
            id: 'segment-4',
            order: 4,
            kind: 'confirmation',
            title: '生成前确认',
            text: '请先人工核对全部来源链接与事实表述，完成生成前批准后再继续制作。',
            estimatedDurationSec: 3,
          },
        ],
      },
      storyboard: {
        aspectRatio: '9:16',
        shots: [
          {
            id: 'shot-1',
            order: 1,
            kind: 'hook',
            title: '开场钩子',
            visualBrief: '竖屏开场：突出热点标题与榜单名次，暖棕金国风卡片。',
            narrationSegmentIds: ['segment-1'],
            estimatedDurationSec: 3,
          },
        ],
      },
      warnings: [
        '未收藏该热点，已直接读取本地 RedFox 缓存快照创建草稿；不会自动刷新或调用 RedFox。',
        '本导入全程零付费（paidCalls: false），未发起任何 RedFox 请求。',
      ],
      estimatedDurationSec: 12,
      requiresApproval: true,
      paidCalls: false,
      remoteRefreshUsed: false,
    },
    approval: { approvedAt: null, approvalNote: null },
    ...overrides,
  }
}

describe('HotspotImportReviewPanel', () => {
  it('renders real sources, fact review, narration and locked approval before generation', () => {
    const html = renderToStaticMarkup(
      <HotspotImportReviewContent detail={detailFixture()} projectId="video-project-1" />,
    )
    expect(html).toContain('虚构热点：月光花园风筝节')
    expect(html).toContain('本地缓存快照')
    expect(html).toContain('付费调用：否（paidCalls: false）')
    expect(html).toContain('RedFox 后台刷新：未发生（remoteRefreshUsed: false）')
    expect(html).toContain('导入提醒（2）')
    expect(html).toContain('真实来源与核对（2 个）')
    expect(html).toContain('href="https://example.com/news/1"')
    expect(html).toContain('虚构来源一')
    expect(html).toContain('无链接来源二')
    expect(html).toContain('缺少链接 · 待核实')
    expect(html).toContain('快照记录')
    expect(html).toContain('待人工核对')
    expect(html).toContain('待核实')
    expect(html).toContain('事实审查（2 条 · 快照记录 1 / 待人工核对 1 / 待核实 0）')
    expect(html).toContain('口播草稿（2 段）')
    expect(html).toContain('分镜草稿（1 个 · 9:16）')
    expect(html).toContain('生成已锁定')
    expect(html).toContain('HOTSPOT_APPROVAL_REQUIRED')
    expect(html).toContain('data-testid="hotspot-approval-confirm"')
    const approvalButton = html.match(/<button[^>]*data-testid="hotspot-approval-button"[^>]*>/)?.[0] ?? ''
    expect(approvalButton).toContain('disabled')
    expect(html).toContain('请先勾选“我已核对全部来源链接与事实表述”后启用批准。')
    expect(html).not.toContain('data-testid="hotspot-approval-state"')
    expect(html).toContain('导入零付费：仅只读本地收藏或 RedFox 缓存快照')
  })

  it('shows approved state and unlocks generation messaging', () => {
    const html = renderToStaticMarkup(
      <HotspotImportReviewContent
        detail={detailFixture({
          approval: { approvedAt: '2026-12-16T10:00:00.000Z', approvalNote: '已打开原始链接核对标题与榜单数字' },
        })}
        projectId="video-project-1"
      />,
    )
    expect(html).toContain('已批准生成')
    expect(html).toContain('已打开原始链接核对标题与榜单数字')
    expect(html).toContain('生成门禁已解除；后续生成仍需按各阶段要求人工审批与费用保护。')
    expect(html).toContain('data-testid="hotspot-approval-state"')
    expect(html).not.toContain('data-testid="hotspot-approval-button"')
    expect(html).not.toContain('生成已锁定')
  })

  it('shows pending verification when the cached topic has no sources', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <HotspotImportReviewContent
        detail={{
          ...base,
          extraction: {
            ...base.extraction,
            sources: [],
            sourceState: 'needs_verification',
            facts: [
              {
                factId: 'fact-source-links',
                statement: '快照中缺少可打开核对的原始来源链接。',
                status: 'unverified',
                basis: '缓存快照仅包含标题与榜单字段。',
                sourceIds: [],
                note: '无法直接追溯原文，请补充原始来源后再批准生成。',
              },
            ],
            factSummary: { total: 1, snapshotRecord: 0, needsReview: 0, unverified: 1 },
          },
        }}
        projectId="video-project-1"
      />,
    )
    expect(html).toContain('来源待核实')
    expect(html).toContain('data-testid="hotspot-no-sources"')
    expect(html).toContain('该热点快照没有任何来源，来源与事实均显示为“待核实”。')
    expect(html).toContain('事实审查（1 条 · 快照记录 0 / 待人工核对 0 / 待核实 1）')
    expect(html).toContain('待核实')
  })

  it('hides itself for projects that are not hotspot imports', () => {
    const snapshot = {
      project: { id: 'video-project-2', sourceType: 'storybook' },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<HotspotImportReviewPanel snapshot={snapshot} />)).toBe('')
  })

  it('shows the review shell for hotspot imports before the record is fetched', () => {
    const snapshot = {
      project: { id: 'video-project-3', sourceType: 'hotspot' },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<HotspotImportReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="hotspot-import-review"')
    expect(html).toContain('热点解说视频草稿')
    expect(html).toContain('零付费 · 未刷新 RedFox')
  })
})
