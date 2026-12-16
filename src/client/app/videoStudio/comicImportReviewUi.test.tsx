import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageComicImportDetail, OpenMontageSnapshot } from '../hostClient'
import { ComicImportReviewContent, ComicImportReviewPanel } from './ComicImportReviewPanel'

function detailFixture(overrides: Partial<OpenMontageComicImportDetail> = {}): OpenMontageComicImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    paidCalls: false,
    sourceReference: {
      state: 'available',
      sourceType: 'comic',
      sourceId: 'comic-project-1',
      sourceRevision: 2,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'comic',
      sourceId: 'comic-project-1',
      sourceRevision: 2,
      snapshotHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      title: '虚构漫画：雨夜小摊',
      text: { title: '虚构漫画：雨夜小摊', summary: '虚构故事简介', body: '虚构正文', language: 'zh-CN' },
      assets: [
        {
          ref: 'panel-1',
          assetId: 'asset-panel-1',
          kind: 'image',
          name: '第1页成图.png',
          mimeType: 'image/png',
          sha256: 'b'.repeat(64),
          sizeBytes: 1200,
          licenseStatus: 'not_declared',
          license: null,
          attribution: null,
          referenceState: 'present',
        },
      ],
      license: {
        licenseStatus: 'not_declared',
        license: null,
        attribution: null,
        usageNotes: '沿用原作品来源信息，发布前需确认授权。',
      },
      sourceStatus: 'available',
      capturedAt: '2026-12-16T01:00:00.000Z',
      createdAt: '2026-12-16T02:00:00.000Z',
    },
    extraction: {
      version: '1.0',
      sourceProjectId: 'comic-project-1',
      sourceTitle: '虚构漫画：雨夜小摊',
      sourceRevision: 2,
      comicTitle: '虚构漫画：雨夜小摊',
      comicDescription: '虚构故事：雨中的小摊与一碗热汤。',
      aspectRatio: '3:4',
      pageCount: 2,
      characters: [
        {
          id: 'c1',
          name: '阿青',
          description: '虚构角色：穿青色围裙的摊主',
          referenceRefs: ['character-c1-ref-1'],
          referenceAssetIds: ['asset-c1'],
          referenceState: 'present',
        },
        {
          id: 'c2',
          name: '小满',
          description: '虚构角色：撑黄色雨伞的客人',
          referenceRefs: [],
          referenceAssetIds: [],
          referenceState: 'none',
        },
      ],
      style: {
        id: 'warm-window',
        name: '暖窗手绘',
        category: '治愈',
        description: '虚构画风：暖棕线条与柔和窗光。',
        colors: '暖棕、米白',
        lines: '细线描边',
        characterProportion: '三头身',
        positivePrompt: '暖棕色手绘漫画，清晰中文对白',
        negativePrompt: '低清晰度',
      },
      shots: [
        {
          id: 'shot-1',
          order: 1,
          panelIndex: 1,
          scene: '雨夜街角的小摊',
          caption: '雨点落在棚布上。',
          dialogues: [
            { speakerId: 'c1', speakerName: '阿青', text: '今天的热汤刚出锅。' },
            { speakerId: 'c2', speakerName: '小满', text: '正好赶上了。' },
          ],
          imageRef: 'panel-1',
          assetId: 'asset-panel-1',
          imageState: 'present',
          mimeType: 'image/png',
          characterIds: ['c1', 'c2'],
          characterNames: ['阿青', '小满'],
          durationSec: 4.2,
          narrationText: '今天的热汤刚出锅。\n正好赶上了。',
          motion: { zoomFrom: 1.1, zoomTo: 1.03, panFromX: 0.52, panFromY: 0.49, panToX: 0.49, panToY: 0.5 },
        },
        {
          id: 'shot-2',
          order: 2,
          panelIndex: 2,
          scene: '摊前递出热汤',
          caption: '',
          dialogues: [],
          imageRef: 'panel-2',
          assetId: 'asset-panel-2',
          imageState: 'present',
          mimeType: 'image/png',
          characterIds: ['c1'],
          characterNames: ['阿青'],
          durationSec: 3.5,
          narrationText: '热气模糊了雨幕。',
          motion: { zoomFrom: 1.03, zoomTo: 1.1, panFromX: 0.48, panFromY: 0.5, panToX: 0.52, panToY: 0.5 },
        },
      ],
      warnings: ['角色「小满」未配置参考图，动态漫画将沿用漫画页面中已绘制的角色形象。'],
      dialogueCount: 2,
      estimatedDurationSec: 7.7,
      paidCalls: false,
    },
    motion: null,
    motionOptions: {
      staticMotionAvailable: true,
      staticMotionReason: null,
      museAvailable: false,
      museReason: '未检测到已启用视频能力的 Muse2API 后端，无法使用图生视频；可使用本地静图动画方案。',
    },
    ...overrides,
  }
}

function motionFixture(overrides: Partial<NonNullable<OpenMontageComicImportDetail['motion']>> = {}) {
  return {
    projectId: 'video-project-1',
    mode: 'static_motion' as const,
    status: 'partial' as const,
    approved: true,
    approvedAt: '2026-12-16T03:00:00.000Z',
    planHash: 'c1d2e3f4c1d2e3f4c1d2e3f4c1d2e3f4',
    maxRetries: 1,
    allowRemoteAssets: false,
    shots: [
      {
        shotId: 'shot-1',
        panelIndex: 1,
        status: 'succeeded' as const,
        attempts: [
          {
            attempt: 1,
            status: 'succeeded' as const,
            startedAt: '2026-12-16T03:00:00.000Z',
            finishedAt: '2026-12-16T03:00:02.000Z',
            error: null,
            outputPath: 'renders/comic-motion/shots/shot-1.mp4',
            durationSec: 4.2,
            provider: 'local-static-motion',
          },
        ],
        outputPath: 'renders/comic-motion/shots/shot-1.mp4',
        durationSec: 4.2,
        inputHash: 'a'.repeat(24),
        provider: 'local-static-motion',
        dialogueLines: 2,
      },
      {
        shotId: 'shot-2',
        panelIndex: 2,
        status: 'failed' as const,
        attempts: [
          {
            attempt: 2,
            status: 'failed' as const,
            startedAt: '2026-12-16T03:00:02.000Z',
            finishedAt: '2026-12-16T03:00:03.000Z',
            error: '本地对白语音未生成音频文件',
            outputPath: null,
            durationSec: null,
            provider: 'local-static-motion',
          },
        ],
        outputPath: null,
        durationSec: null,
        inputHash: 'b'.repeat(24),
        provider: null,
        dialogueLines: 0,
      },
    ],
    succeededShots: 1,
    failedShots: 1,
    output: null,
    warnings: ['共 2 个镜头，成功 1 个，失败 1 个；全部成功后才能合成连续成片。'],
    paidCalls: false,
    networkUsed: false,
    remoteCalls: 0,
    createdAt: '2026-12-16T03:00:00.000Z',
    updatedAt: '2026-12-16T03:00:03.000Z',
    ...overrides,
  }
}

describe('ComicImportReviewPanel', () => {
  it('renders extraction summary, characters, style, shots, dialogue and license warnings', () => {
    const html = renderToStaticMarkup(
      <ComicImportReviewContent detail={detailFixture()} projectId="video-project-1" onMotionChange={() => {}} />,
    )
    expect(html).toContain('虚构漫画：雨夜小摊')
    expect(html).toContain('虚构故事：雨中的小摊与一碗热汤。')
    expect(html).toContain('暖窗手绘')
    expect(html).toContain('许可未声明')
    expect(html).toContain('沿用原作品来源信息')
    expect(html).toContain('导入提醒（1）')
    expect(html).toContain('角色「小满」未配置参考图')
    expect(html).toContain('阿青')
    expect(html).toContain('参考图可用')
    expect(html).toContain('未配置参考图')
    expect(html).toContain('暖棕色手绘漫画，清晰中文对白')
    expect(html).toContain('雨夜街角的小摊')
    expect(html).toContain('阿青：')
    expect(html).toContain('今天的热汤刚出锅。')
    expect(html).toContain('无对白，将朗读旁白：热气模糊了雨幕。')
    expect(html).toContain('本地静图动画（默认，免费）')
    expect(html).toContain('未检测到已启用视频能力的 Muse2API 后端')
    expect(html).toContain('我已确认以上角色参考、画风快照、分镜与对白方案')
    expect(html).toContain('本次导入未调用付费 API（paidCalls: false）')
    expect(html).toContain('data-testid="comic-motion-render"')
    expect(html).toMatch(/data-testid="comic-motion-render"[^>]*disabled/)
  })

  it('renders motion attempts, retry controls and local zero-paid badge', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <ComicImportReviewContent
        detail={{ ...base, motion: motionFixture() }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('当前状态：部分成功')
    expect(html).toContain('通过 1 / 2 镜头')
    expect(html).toContain('失败 1')
    expect(html).toContain('本地渲染完成，未调用付费 API')
    expect(html).toContain('本地对白语音未生成音频文件')
    expect(html).toContain('仅重试失败镜头（复用已通过镜头）：当前 1 个失败镜头')
    expect(html).toContain('data-testid="comic-motion-state"')
    expect(html).not.toContain('data-testid="comic-motion-output"')
  })

  it('renders output video metadata and the same-origin media URL', () => {
    const base = detailFixture()
    const motion = motionFixture({
      status: 'succeeded',
      succeededShots: 2,
      failedShots: 0,
      output: {
        path: 'renders/comic-motion/comic-motion.mp4',
        fileName: 'dynamic-comic.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        sha256: 'd'.repeat(64),
        durationSeconds: 7.7,
        width: 720,
        height: 960,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        shotCount: 2,
        createdAt: '2026-12-16T03:10:00.000Z',
      },
    })
    const html = renderToStaticMarkup(
      <ComicImportReviewContent
        detail={{ ...base, motion }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="comic-motion-output"')
    expect(html).toContain('成片预览 · dynamic-comic.mp4')
    expect(html).toContain('720×960')
    expect(html).toContain('h264 / aac')
    expect(html).toContain('src="/api/paipiange.openmontage.comic.motion.media?id=video-project-1"')
    expect(html).toContain('href="/api/paipiange.openmontage.comic.motion.media?id=video-project-1&amp;download=1"')
    expect(html).toContain('下载 MP4 成片')
  })

  it('shows a network warning badge when motion reports remote calls', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <ComicImportReviewContent
        detail={{
          ...base,
          motionOptions: { staticMotionAvailable: true, staticMotionReason: null, museAvailable: true, museReason: null },
          motion: motionFixture({ mode: 'muse_image_to_video', paidCalls: true, networkUsed: true, remoteCalls: 2 }),
        }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('远程调用 2 次（paidCalls: true · networkUsed: true）')
    expect(html).toContain('Muse 图生视频')
    expect(html).toContain('需逐次明确同意')
  })

  it('hides itself for projects that are not comic imports', () => {
    const snapshot = {
      project: { id: 'video-project-2', sourceType: 'gzh' },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<ComicImportReviewPanel snapshot={snapshot} />)).toBe('')
  })

  it('shows the review shell for comic imports before the record is fetched', () => {
    const snapshot = {
      project: { id: 'video-project-3', sourceType: 'comic' },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<ComicImportReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="comic-import-review"')
    expect(html).toContain('漫画动态化提取与渲染')
    expect(html).toContain('导入零付费')
  })
})
