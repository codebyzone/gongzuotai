import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageSnapshot, OpenMontageStorybookImportDetail, OpenMontageStorybookMotionState } from '../hostClient'
import { StorybookImportReviewContent, StorybookImportReviewPanel } from './StorybookImportReviewPanel'

function detailFixture(overrides: Partial<OpenMontageStorybookImportDetail> = {}): OpenMontageStorybookImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    paidCalls: false,
    sourceReference: {
      state: 'available',
      sourceType: 'storybook',
      sourceId: 'book-1',
      sourceRevision: 4,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'storybook',
      sourceId: 'book-1',
      sourceRevision: 4,
      snapshotHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      title: '小禾的月光风筝',
      text: { title: '小禾的月光风筝', summary: '虚构故事简介', body: '虚构正文', language: 'zh-CN' },
      assets: [
        {
          ref: 'page-1-image',
          assetId: 'asset-page-1',
          kind: 'image',
          name: '第1页插画.png',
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
        usageNotes: '私有素材默认仅本地使用，发布前需确认授权。',
      },
      sourceStatus: 'available',
      capturedAt: '2026-12-16T01:00:00.000Z',
      createdAt: '2026-12-16T02:00:00.000Z',
    },
    extraction: {
      version: '1.0',
      sourceProjectId: 'book-1',
      sourceTitle: '小禾的月光风筝',
      sourceRevision: 4,
      bookTitle: '小禾的月光风筝',
      bookSummary: '虚构故事：小禾在月光花园里找回走失的纸风筝。',
      protagonistName: '小禾',
      ageBand: '3-6',
      aspectRatio: '4:5',
      pageCount: 2,
      characterCount: 1,
      style: { style: '水彩绘本', palette: '月白、暖金', continuityRules: '主角始终戴暖黄围巾' },
      characters: [
        {
          id: 'hero',
          name: '小禾',
          description: '虚构角色：戴暖黄围巾的小女孩',
          referenceRef: 'character-hero-reference',
          referenceAssetId: 'asset-ref',
          referenceState: 'present',
          private: true,
        },
      ],
      pages: [
        {
          id: 'page-1',
          order: 1,
          pageNo: 1,
          pageType: 'story',
          title: '第1页标题',
          text: '第1页正文：小禾在月光花园里散步。',
          visualBrief: '第1页画面：月光下的花园。',
          scene: '月光花园',
          composition: '中景',
          characterIds: ['hero'],
          characterNames: ['小禾'],
          imageRef: 'page-1-image',
          imageAssetId: 'asset-page-1',
          imageState: 'present',
          imagePrivate: true,
          mimeType: 'image/png',
          imageRevision: 1,
          textRevision: 2,
          translation: { state: 'available', title: 'Page 1 Title', text: 'Page 1 body', translationRevision: 1, sourceTextRevision: 2 },
          audio: {
            zh: { language: 'zh-CN', voiceKey: 'sapi:zh', assetId: 'asset-audio-zh-1', durationMs: 2400, sourceTextRevision: 2, state: 'available' },
            en: null,
          },
          durationSec: 2.4,
          narrationZh: '第1页正文：小禾在月光花园里散步。',
          narrationEn: 'Page 1 body.',
          motion: { zoomFrom: 1.1, zoomTo: 1.03, panFromX: 0.52, panFromY: 0.49, panToX: 0.49, panToY: 0.5 },
        },
        {
          id: 'page-2',
          order: 2,
          pageNo: 2,
          pageType: 'story',
          title: '第2页标题',
          text: '第2页正文：小禾把风筝带回家。',
          visualBrief: '第2页画面：风筝飞过屋顶。',
          scene: '屋顶',
          composition: '远景',
          characterIds: ['hero'],
          characterNames: ['小禾'],
          imageRef: 'page-2-image',
          imageAssetId: 'asset-page-2',
          imageState: 'present',
          imagePrivate: true,
          mimeType: 'image/png',
          imageRevision: 1,
          textRevision: 2,
          translation: { state: 'available', title: 'Page 2 Title', text: 'Page 2 body', sourceTextRevision: 2, translationRevision: 1 },
          audio: { zh: null, en: null },
          durationSec: 3,
          narrationZh: '第2页正文：小禾把风筝带回家。',
          narrationEn: 'Page 2 body.',
          motion: { zoomFrom: 1.03, zoomTo: 1.1, panFromX: 0.48, panFromY: 0.5, panToX: 0.52, panToY: 0.5 },
        },
      ],
      languages: {
        zh: { available: true, pageCount: 2 },
        en: { available: true, pageCount: 2, missingPages: [] },
        bilingual: { available: true, missingPages: [] },
      },
      audioSummary: { existingZhPages: 1, existingEnPages: 0 },
      privateMaterial: { pageImages: 2, referenceImages: 1, audioAssets: 1, policy: 'local_only_by_default' },
      warnings: ['女主角参考图素材仅保留在本地，不会发送到远端服务。'],
      estimatedDurationSec: 5.4,
      paidCalls: false,
    },
    motion: null,
    motionOptions: {
      localMotionAvailable: true,
      localMotionReason: null,
      museAvailable: false,
      museReason: '未检测到已启用视频能力的 Muse2API 后端，无法使用图生视频；可使用本地页图动画方案。',
    },
    ...overrides,
  }
}

function motionFixture(overrides: Partial<OpenMontageStorybookMotionState> = {}): OpenMontageStorybookMotionState {
  return {
    projectId: 'video-project-1',
    mode: 'local_page_motion',
    variant: 'zh-CN',
    status: 'partial',
    approved: true,
    approvedAt: '2026-12-16T03:00:00.000Z',
    planHash: 'c1d2e3f4c1d2e3f4c1d2e3f4c1d2e3f4',
    maxRetries: 1,
    allowRemoteAssets: false,
    pages: [
      {
        pageId: 'page-1',
        pageNo: 1,
        status: 'succeeded',
        attempts: [
          {
            attempt: 1,
            status: 'succeeded',
            startedAt: '2026-12-16T03:00:00.000Z',
            finishedAt: '2026-12-16T03:00:02.000Z',
            error: null,
            outputPath: 'renders/storybook-motion/pages/page-1.mp4',
            durationSec: 2.4,
            provider: 'local-page-motion',
          },
        ],
        outputPath: 'renders/storybook-motion/pages/page-1.mp4',
        durationSec: 2.4,
        inputHash: 'a'.repeat(24),
        provider: 'local-page-motion',
        subtitleLines: 1,
        narrationSource: 'existing-audio',
      },
      {
        pageId: 'page-2',
        pageNo: 2,
        status: 'failed',
        attempts: [
          {
            attempt: 2,
            status: 'failed',
            startedAt: '2026-12-16T03:00:02.000Z',
            finishedAt: '2026-12-16T03:00:03.000Z',
            error: '本机语音合成未生成音频文件',
            outputPath: null,
            durationSec: null,
            provider: 'local-page-motion',
          },
        ],
        outputPath: null,
        durationSec: null,
        inputHash: 'b'.repeat(24),
        provider: null,
        subtitleLines: 0,
        narrationSource: 'none',
      },
    ],
    succeededPages: 1,
    failedPages: 1,
    output: null,
    warnings: ['共 2 页，成功 1 页，失败 1 页；全部成功后才能合成连续成片。'],
    paidCalls: false,
    networkUsed: false,
    remoteCalls: 0,
    privateAssetsExported: false,
    createdAt: '2026-12-16T03:00:00.000Z',
    updatedAt: '2026-12-16T03:00:03.000Z',
    ...overrides,
  }
}

describe('StorybookImportReviewPanel', () => {
  it('renders extraction summary, private material policy, characters, bilingual pages and variants', () => {
    const html = renderToStaticMarkup(
      <StorybookImportReviewContent detail={detailFixture()} projectId="video-project-1" onMotionChange={() => {}} />,
    )
    expect(html).toContain('小禾的月光风筝')
    expect(html).toContain('水彩绘本')
    expect(html).toContain('许可未声明')
    expect(html).toContain('私有素材保护')
    expect(html).toContain('页图 2 张、角色参考图 1 张、配音 1 条均为私有素材')
    expect(html).toContain('角色参考图与私有配音永不外发')
    expect(html).toContain('导入提醒（1）')
    expect(html).toContain('小禾')
    expect(html).toContain('参考图可用（私有）')
    expect(html).toContain('character-hero-reference')
    expect(html).toContain('第 1 页')
    expect(html).toContain('英文翻译：英文可用')
    expect(html).toContain('中文配音：已有配音可用')
    expect(html).toContain('Page 1 body')
    expect(html).toContain('本地页图动画（默认，免费）')
    expect(html).toContain('未检测到已启用视频能力的 Muse2API 后端')
    expect(html).toContain('中文版')
    expect(html).toContain('英文版')
    expect(html).toContain('双语版')
    expect(html).toContain('本次导入未调用付费 API（paidCalls: false）')
    expect(html).toContain('data-testid="storybook-motion-render"')
    expect(html).toMatch(/data-testid="storybook-motion-render"[^>]*disabled/)
  })

  it('disables English and bilingual variants when translations are missing', () => {
    const base = detailFixture()
    const detail: OpenMontageStorybookImportDetail = {
      ...base,
      extraction: {
        ...base.extraction,
        languages: {
          zh: { available: true, pageCount: 2 },
          en: { available: false, pageCount: 0, missingPages: [1, 2] },
          bilingual: { available: false, missingPages: [1, 2] },
        },
        pages: base.extraction.pages.map((page) => ({ ...page, translation: { state: 'missing', title: '', text: '', translationRevision: null, sourceTextRevision: null }, narrationEn: null })),
      },
    }
    const html = renderToStaticMarkup(
      <StorybookImportReviewContent detail={detail} projectId="video-project-1" onMotionChange={() => {}} />,
    )
    expect(html).toContain('当前不可用：以下页面缺少可用英文翻译：第 1 页、第 2 页')
    expect(html).toContain('data-disabled="true"')
  })

  it('renders partial motion attempts, retry controls and local zero-paid badge', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <StorybookImportReviewContent
        detail={{ ...base, motion: motionFixture() }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('当前状态：部分成功')
    expect(html).toContain('通过 1 / 2 页')
    expect(html).toContain('失败 1')
    expect(html).toContain('本地渲染完成，未调用付费 API（remoteCalls: 0）')
    expect(html).toContain('本机语音合成未生成音频文件')
    expect(html).toContain('仅重试失败页面（复用已通过页面）：当前 1 页失败')
    expect(html).toContain('data-testid="storybook-motion-state"')
    expect(html).not.toContain('data-testid="storybook-motion-output"')
  })

  it('renders output video metadata and the same-origin media URL', () => {
    const base = detailFixture()
    const motion = motionFixture({
      status: 'succeeded',
      succeededPages: 2,
      failedPages: 0,
      output: {
        path: 'renders/storybook-motion/story-zh-CN.mp4',
        fileName: 'animated-storybook-zh-CN.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 4096,
        sha256: 'd'.repeat(64),
        durationSeconds: 5.4,
        width: 720,
        height: 900,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        pageCount: 2,
        variant: 'zh-CN',
        createdAt: '2026-12-16T03:10:00.000Z',
      },
    })
    const html = renderToStaticMarkup(
      <StorybookImportReviewContent
        detail={{ ...base, motion }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="storybook-motion-output"')
    expect(html).toContain('成片预览 · animated-storybook-zh-CN.mp4')
    expect(html).toContain('720×900')
    expect(html).toContain('h264 / aac')
    expect(html).toContain('src="/api/paipiange.openmontage.storybook.motion.media?id=video-project-1&amp;v=dddddddddddd"')
    expect(html).toContain('href="/api/paipiange.openmontage.storybook.motion.media?id=video-project-1&amp;download=1&amp;v=dddddddddddd"')
    expect(html).toContain('下载 MP4 成片')
  })

  it('shows a network warning badge when motion reports remote calls', () => {
    const base = detailFixture()
    const html = renderToStaticMarkup(
      <StorybookImportReviewContent
        detail={{
          ...base,
          motionOptions: { localMotionAvailable: true, localMotionReason: null, museAvailable: true, museReason: null },
          motion: motionFixture({
            mode: 'muse_image_to_video',
            allowRemoteAssets: true,
            paidCalls: true,
            networkUsed: true,
            remoteCalls: 2,
            privateAssetsExported: true,
          }),
        }}
        projectId="video-project-1"
        onMotionChange={() => {}}
      />,
    )
    expect(html).toContain('远程调用 2 次（paidCalls: true · networkUsed: true · privateAssetsExported: true）')
    expect(html).toContain('Muse 图生视频')
    expect(html).toContain('需明确授权')
  })

  it('hides itself for projects that are not storybook imports', () => {
    const snapshot = {
      project: { id: 'video-project-2', sourceType: 'comic' },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<StorybookImportReviewPanel snapshot={snapshot} />)).toBe('')
  })

  it('shows the review shell for storybook imports before the record is fetched', () => {
    const snapshot = {
      project: { id: 'video-project-3', sourceType: 'storybook' },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<StorybookImportReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="storybook-import-review"')
    expect(html).toContain('动画故事提取与渲染')
    expect(html).toContain('导入零付费')
  })
})
