import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageMediaPipelineExtraction,
  OpenMontageMediaPipelineImportDetail,
  OpenMontageSnapshot,
} from '../hostClient'
import { MediaPipelineLauncher } from './MediaPipelineLauncher'
import { MediaPipelineReviewContent, MediaPipelineReviewPanel } from './MediaPipelineReviewPanel'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

function extractionFixture(overrides: Partial<OpenMontageMediaPipelineExtraction> = {}): OpenMontageMediaPipelineExtraction {
  return {
    version: '1.0',
    pipeline: 'documentary-montage',
    projectTitle: '真实素材纪录片测试',
    brief: '用真实上传素材讲述一段纪录片短片',
    playbook: 'flat-motion-graphics',
    playbookSource: 'recommended',
    aspectRatio: '16:9',
    fps: 24,
    manifest: {
      name: 'documentary-montage',
      version: '1.0',
      manifestHash: SHA_A,
      description: '纪录片蒙太奇测试 manifest',
      category: 'video',
      stability: 'beta',
      requiredSkills: ['pipelines/documentary-montage/director'],
      compatiblePlaybooks: { recommended: [], alsoWorks: [], customAllowed: true },
      stages: [
        { name: 'assets', checkpointRequired: true, requiredTools: [], optionalTools: ['direct_clip_search'], produces: [] },
        { name: 'compose', checkpointRequired: true, requiredTools: ['video_stitch'], optionalTools: ['video_compose', 'audio_mixer'], produces: [] },
      ],
      declaredTools: ['direct_clip_search', 'video_stitch', 'video_compose', 'audio_mixer'],
      composeTools: ['video_stitch', 'video_compose', 'audio_mixer'],
      retrievalTools: ['direct_clip_search'],
      generationTools: [],
      requiredSkillsNote: '本地素材管线',
    },
    materials: [
      {
        id: 'mat-01',
        assetId: 'asset-1',
        name: 'clip.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        sha256: SHA_B,
        role: 'footage',
        sourceKind: 'user-upload',
        license: 'owner-produced',
        licenseUrl: null,
        author: '拍摄者',
        usageNotes: '自拍素材',
        provenance: { provider: 'user_upload_asset', originalName: 'clip.mp4', assetId: 'asset-1' },
        probe: { durationSec: 2, width: 640, height: 360, fps: 24, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasVideo: true },
      },
      {
        id: 'mat-02',
        assetId: 'asset-2',
        name: 'bgm.mp3',
        kind: 'file',
        mimeType: 'audio/mpeg',
        sizeBytes: 1024,
        sha256: SHA_A,
        role: 'music',
        sourceKind: 'user-upload',
        license: 'CC-BY-4.0',
        licenseUrl: 'https://example.com/license',
        author: '作曲者',
        usageNotes: '',
        provenance: { provider: 'user_upload_asset', originalName: 'bgm.mp3', assetId: 'asset-2' },
        probe: { durationSec: 4, width: 0, height: 0, fps: 0, videoCodec: '', audioCodec: 'mp3', hasAudio: true, hasVideo: false },
      },
    ],
    story: {
      beats: [
        { id: 'beat-01', order: 1, title: '英雄开场', narration: '开场旁白', startSec: 0, endSec: 1.5, durationSec: 1.5, materialId: 'mat-01', materialName: 'clip.mp4', shotType: 'hero', transition: 'cut', continuityNote: '开场建立主视觉', hero: true },
        { id: 'beat-02', order: 2, title: '英雄收尾', narration: '', startSec: 1.5, endSec: 3, durationSec: 1.5, materialId: 'mat-01', materialName: 'clip.mp4', shotType: 'hero', transition: 'fade', continuityNote: '延续暖色调', hero: true },
      ],
      totalDurationSec: 3,
      heroBeatCount: 2,
      slotCount: 2,
      continuity: {
        aspectRatio: '16:9',
        width: 1280,
        height: 720,
        fps: 24,
        adjacentShots: [{ from: 'beat-01', to: 'beat-02', transition: 'fade', note: '延续暖色调' }],
      },
    },
    musicPlan: {
      mode: 'uploaded_licensed_audio',
      materialId: 'mat-02',
      assetId: 'asset-2',
      materialName: 'bgm.mp3',
      license: 'CC-BY-4.0',
      attribution: '作曲者',
      note: '使用用户上传且已声明许可的音乐',
      silentOptOutReason: null,
    },
    licenses: [
      { materialId: 'mat-01', assetId: 'asset-1', name: 'clip.mp4', role: 'footage', author: '拍摄者', license: 'owner-produced', licenseUrl: null, usageNotes: '自拍素材', sha256: SHA_B, provenance: '用户上传素材 asset-1', declared: true },
      { materialId: 'mat-02', assetId: 'asset-2', name: 'bgm.mp3', role: 'music', author: '作曲者', license: 'CC-BY-4.0', licenseUrl: 'https://example.com/license', usageNotes: '', sha256: SHA_A, provenance: '用户上传素材 asset-2', declared: true },
    ],
    budget: {
      currency: 'CNY',
      capMinor: 1000,
      estimatedCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      approvalRequired: true,
      lineItems: [{ stage: 'compose', tool: 'video_stitch', provider: 'local-ffmpeg', costMinor: 0, note: '本机 FFmpeg 执行，无付费调用' }],
      note: '本地素材合成预算为 0',
    },
    provider: {
      mode: 'local_ffmpeg_assets',
      label: '本机 FFmpeg 真实素材合成',
      requestedProvider: 'local-ffmpeg-assets',
      activeProvider: 'local-ffmpeg-assets',
      remoteProvidersAvailable: false,
      remoteRequested: ['direct_clip_search'],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [
        { name: 'direct_clip_search', available: false, kind: 'remote', reason: '本地真实素材模式未接入该远端检索/生成工具，默认禁用' },
        { name: 'video_stitch', available: true, kind: 'local', reason: '由本机 FFmpeg 合成/混音/剪辑管线执行' },
        { name: 'video_compose', available: true, kind: 'local', reason: '由本机 FFmpeg 合成/混音/剪辑管线执行' },
      ],
      disabledReasons: [],
      note: 'manifest 声明了 1 个远端/生成工具，本次全部禁用；仅使用用户上传的真实素材与本机 FFmpeg。',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      activeProvider: 'local-ffmpeg-assets',
      twoDOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '仅本机 FFmpeg 对真实上传素材做裁剪、转场、调色与混音合成。',
    },
    warnings: [],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    ...overrides,
  }
}

function detailFixture(overrides: Partial<OpenMontageMediaPipelineImportDetail> = {}): OpenMontageMediaPipelineImportDetail {
  const extraction = extractionFixture()
  return {
    import: {
      projectId: 'video-project-1',
      sourceType: 'media_pipeline',
      sourceId: 'media-pipeline:documentary-montage:aaaaaaaaaaaa',
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      importedAt: '2026-12-17T10:00:00.000Z',
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'media_pipeline',
      sourceId: 'media-pipeline:documentary-montage:aaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotHash: 'c'.repeat(64),
      title: '真实素材纪录片测试',
      sourceStatus: 'available',
      capturedAt: null,
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    extraction,
    render: null,
    renderOptions: {
      rendererAvailable: true,
      rendererReason: null,
      ffmpegStageNote: '本机 FFmpeg 渲染阶段说明',
    },
    ...overrides,
  } as unknown as OpenMontageMediaPipelineImportDetail
}

describe('MediaPipelineReviewContent', () => {
  it('renders manifest, provider, materials, story continuity, licenses, budget and blocked render gate', () => {
    const html = renderToStaticMarkup(
      <MediaPipelineReviewContent detail={detailFixture()} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="media-paid-badge"')
    expect(html).toContain('documentary-montage · v1.0')
    expect(html).toContain('data-testid="media-pipeline-value"')
    expect(html).toContain('data-testid="media-provider-status"')
    expect(html).toContain('local-ffmpeg-assets')
    expect(html).toContain('data-testid="media-materials-table"')
    expect(html).toContain('clip.mp4')
    expect(html).toContain('bgm.mp3')
    expect(html).toContain('data-testid="media-beats-table"')
    expect(html).toContain('英雄开场')
    expect(html).toContain('data-testid="media-continuity-list"')
    expect(html).toContain('延续暖色调')
    expect(html).toContain('data-testid="media-licenses-table"')
    expect(html).toContain('owner-produced')
    expect(html).toContain('CC-BY-4.0')
    expect(html).toContain('data-testid="media-budget-table"')
    expect(html).toContain('capMinor: 1000')
    expect(html).toContain('data-testid="media-approve-checkbox"')
    expect(html).toContain('data-testid="media-render-button"')
    expect(html).toContain('data-testid="media-render-blocked"')
    expect(html).not.toContain('data-testid="media-video"')
  })

  it('shows renderer blocked reason and existing failed render error/output states', () => {
    const blocked = renderToStaticMarkup(
      <MediaPipelineReviewContent
        detail={detailFixture({ renderOptions: { rendererAvailable: false, rendererReason: '未检测到 ffmpeg', ffmpegStageNote: '本机' } })}
        projectId="video-project-1"
        onRenderChange={() => {}}
      />,
    )
    expect(blocked).toContain('未检测到 ffmpeg')
    expect(blocked).toContain('data-testid="media-render-blocked"')

    const failed = renderToStaticMarkup(
      <MediaPipelineReviewContent
        detail={detailFixture({
          render: {
            projectId: 'video-project-1',
            pipeline: 'documentary-montage',
            status: 'failed',
            approved: true,
            approvedAt: '2026-12-17T10:00:00.000Z',
            planHash: 'd'.repeat(64),
            output: null,
            warnings: [],
            error: '本机合成失败：素材文件缺失',
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            createdAt: '2026-12-17T10:00:00.000Z',
            updatedAt: '2026-12-17T10:01:00.000Z',
          },
        })}
        projectId="video-project-1"
        onRenderChange={() => {}}
      />,
    )
    expect(failed).toContain('data-testid="media-render-error"')
    expect(failed).toContain('本机合成失败：素材文件缺失')
    expect(failed).toContain('data-testid="media-render-status"')

    const succeeded = renderToStaticMarkup(
      <MediaPipelineReviewContent
        detail={detailFixture({
          render: {
            projectId: 'video-project-1',
            pipeline: 'documentary-montage',
            status: 'succeeded',
            approved: true,
            approvedAt: '2026-12-17T10:00:00.000Z',
            planHash: 'd'.repeat(64),
            output: {
              path: 'renders/media-pipeline/sample.mp4',
              fileName: 'documentary-montage-test.mp4',
              mimeType: 'video/mp4',
              sizeBytes: 4096,
              sha256: 'e'.repeat(64),
              durationSeconds: 3,
              width: 1280,
              height: 720,
              fps: 24,
              videoCodec: 'h264',
              audioCodec: 'aac',
              hasAudio: true,
              beatCount: 2,
              materialCount: 2,
              licenseCount: 2,
              musicMode: 'uploaded_licensed_audio',
              musicMixed: true,
              budgetCostMinor: 0,
              sourcesPath: 'renders/media-pipeline/media-pipeline.sources.json',
              manifestPath: 'renders/media-pipeline/media-pipeline.manifest.json',
              licensesPath: 'renders/media-pipeline/media-pipeline.licenses.json',
              budgetPath: 'renders/media-pipeline/media-pipeline.budget.json',
              createdAt: '2026-12-17T10:01:00.000Z',
            },
            warnings: [],
            error: null,
            paidCalls: false,
            remoteCalls: 0,
            networkUsed: false,
            createdAt: '2026-12-17T10:00:00.000Z',
            updatedAt: '2026-12-17T10:01:00.000Z',
          },
        })}
        projectId="video-project-1"
        onRenderChange={() => {}}
      />,
    )
    expect(succeeded).toContain('data-testid="media-video"')
    expect(succeeded).toContain('data-testid="media-download-link"')
    expect(succeeded).toContain('1280×720 · 24 fps · 3.00s')
    expect(succeeded).toContain('data-testid="media-output-cost"')
    expect(succeeded).toContain('budgetCostMinor: 0')
    expect(succeeded).toContain('media-pipeline.sources.json')
  })
})

describe('MediaPipelineReviewPanel', () => {
  it('renders for media_pipeline snapshots and hides for other source types', () => {
    const snapshot = {
      project: {
        id: 'video-project-1',
        title: '真实素材纪录片',
        pipeline: 'documentary-montage',
        sourceType: 'media_pipeline',
      },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<MediaPipelineReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="media-review"')
    expect(html).toContain('电影短片 / 混合素材 / 纪录片蒙太奇')
    expect(html).toContain('data-testid="media-panel-local-badge"')
    expect(html).not.toContain('data-testid="media-manifest-name"')

    const other = {
      project: {
        id: 'video-project-2',
        title: '动画',
        pipeline: 'animation',
        sourceType: 'animation',
      },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<MediaPipelineReviewPanel snapshot={other} />)).toBe('')
  })
})

describe('MediaPipelineLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <MediaPipelineLauncher onImported={() => {}} onToast={() => {}} />,
    )
    expect(html).toContain('data-testid="media-launcher-button"')
    expect(html).toContain('电影短片/混合/纪录片')
    expect(html).not.toContain('data-testid="media-launcher-modal"')
  })
})
