import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageClipPipelineExtraction,
  OpenMontageClipPipelineImportDetail,
  OpenMontageSnapshot,
} from '../hostClient'
import { ClipPipelineLauncher } from './ClipPipelineLauncher'
import { ClipPipelineReviewContent, ClipPipelineReviewPanel } from './ClipPipelineReviewPanel'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_VIDEO = 'd'.repeat(64)

function extractionFixture(overrides: Partial<OpenMontageClipPipelineExtraction> = {}): OpenMontageClipPipelineExtraction {
  return {
    version: '1.0',
    pipeline: 'clip-factory',
    projectTitle: '真实长视频切片测试',
    brief: '抽取核心片段',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    requestedCandidateCount: 2,
    minClipDurationSec: 3,
    maxClipDurationSec: 20,
    manifest: {
      name: 'clip-factory',
      version: '2.0',
      manifestHash: SHA_A,
      description: '长视频切片测试 manifest',
      category: 'video',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional', 'flat-motion-graphics'], alsoWorks: [], customAllowed: false },
      stages: [
        { name: 'script', checkpointRequired: false, requiredTools: ['transcriber'], optionalTools: ['scene_detect'], produces: [] },
        { name: 'assets', checkpointRequired: false, requiredTools: ['subtitle_gen'], optionalTools: [], produces: [] },
        { name: 'compose', checkpointRequired: false, requiredTools: ['video_compose', 'video_trimmer', 'audio_mixer'], optionalTools: [], produces: [] },
      ],
      declaredTools: ['transcriber', 'scene_detect', 'subtitle_gen', 'video_compose', 'video_trimmer', 'audio_mixer'],
      composeTools: ['video_compose', 'video_trimmer', 'audio_mixer'],
      retrievalTools: ['scene_detect'],
      generationTools: [],
      requiredSkillsNote: '本地切片管线',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'long-video.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: SHA_VIDEO,
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试作者',
      usageNotes: '自有播客录像授权切片',
      provenance: { provider: 'user_upload_asset', originalName: 'long-video.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 20, width: 1280, height: 720, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: 'long-video.srt',
      sourceAssetId: 'asset-srt-1',
      sourceSha256: SHA_B,
      segmentCount: 2,
      segments: [
        {
          id: 'seg-001',
          index: 1,
          startSec: 0,
          endSec: 5,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:05.000',
          speaker: '说话人A',
          speakerLabeled: true,
          text: '大家好，今天聊聊三个关键方法。',
        },
        {
          id: 'seg-002',
          index: 2,
          startSec: 5,
          endSec: 10,
          sourceStartTimecode: '00:00:05.000',
          sourceEndTimecode: '00:00:10.000',
          speaker: '未标注',
          speakerLabeled: false,
          text: '第二段保留原文。',
        },
      ],
      speakers: ['说话人A', '未标注'],
      speakerLabelsComplete: false,
      durationSec: 10,
      srtPath: null,
      note: '来自用户提供的带时间码转录；不新增或改写说话内容。',
      noFabricatedSpeech: true,
    },
    subtitlePolicy: {
      aspectRatio: '9:16',
      width: 720,
      height: 1280,
      fontName: 'Microsoft YaHei',
      fontSize: 26,
      sideMarginPx: 40,
      bottomMarginPx: 70,
      topMarginPx: 58,
      maxLines: 3,
      maxCharsPerLine: 24,
      wrapStyle: 'manual',
      noFabricatedSpeech: true,
      note: '字幕烧录在安全区内，文本逐字来自转录片段。',
    },
    candidates: [
      {
        id: 'candidate-01',
        order: 1,
        title: '候选 1：大家好',
        sourceStartSec: 0,
        sourceEndSec: 5,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:05.000',
        durationSec: 5,
        aspectRatio: '9:16',
        width: 720,
        height: 1280,
        fps: 24,
        segmentIds: ['seg-001'],
        speakers: ['说话人A'],
        text: '大家好，今天聊聊三个关键方法。',
        subtitleLines: [],
        selectionReason: '起止对齐转录片段 seg-001–seg-001；含关键词「关键、方法」',
        score: 23.5,
        sourceTimecodePreserved: true,
        noFabricatedSpeech: true,
      },
      {
        id: 'candidate-02',
        order: 2,
        title: '候选 2：第二段保留原文',
        sourceStartSec: 5,
        sourceEndSec: 10,
        sourceStartTimecode: '00:00:05.000',
        sourceEndTimecode: '00:00:10.000',
        durationSec: 5,
        aspectRatio: '9:16',
        width: 720,
        height: 1280,
        fps: 24,
        segmentIds: ['seg-002'],
        speakers: ['未标注'],
        text: '第二段保留原文。',
        subtitleLines: [],
        selectionReason: '起止对齐转录片段 seg-002–seg-002；完整句段边界',
        score: 1,
        sourceTimecodePreserved: true,
        noFabricatedSpeech: true,
      },
    ],
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'long-video.mp4',
      author: '测试作者',
      license: 'owner-produced',
      licenseUrl: null,
      usageNotes: '自有播客录像授权切片',
      sha256: SHA_VIDEO,
      provenance: '用户上传授权源视频 asset-video-1',
      declared: true,
    }],
    budget: {
      currency: 'CNY',
      capMinor: 1000,
      estimatedCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      approvalRequired: true,
      lineItems: [{ stage: 'compose', tool: 'video_compose', provider: 'local-ffmpeg', costMinor: 0, note: '本机 FFmpeg 执行，无付费调用' }],
      note: '本地切片与字幕烧录预算为 0',
    },
    provider: {
      mode: 'local_ffmpeg_clips',
      label: '本机 FFmpeg 转录切片与竖屏字幕烧录',
      requestedProvider: 'local-ffmpeg-clips',
      activeProvider: 'local-ffmpeg-clips',
      remoteProvidersAvailable: false,
      remoteRequested: ['scene_detect'],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [
        { name: 'transcriber', available: true, kind: 'local', reason: '本机读取内嵌字幕或用户提供的带时间码转录' },
        { name: 'scene_detect', available: false, kind: 'remote', reason: '本地切片模式未接入该远端检索/生成工具，默认禁用' },
        { name: 'video_compose', available: true, kind: 'local', reason: '由本机 FFmpeg 执行' },
      ],
      disabledReasons: [],
      note: 'manifest 声明了 1 个远端/生成工具，本次全部禁用。',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      activeProvider: 'local-ffmpeg-clips',
      transcriptMode: 'embedded_or_provided_only',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '仅本机 FFmpeg 对授权长视频做真实切片、竖屏裁切、字幕烧录与音频保留。',
    },
    warnings: ['有 1 段转录未标注说话人，已保留为「未标注」；未自动推测或编造说话人。'],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    ...overrides,
  }
}

function detailFixture(overrides: Partial<OpenMontageClipPipelineImportDetail> = {}): OpenMontageClipPipelineImportDetail {
  const extraction = extractionFixture()
  return {
    import: {
      projectId: 'video-project-clip-1',
      sourceType: 'clip_pipeline',
      sourceId: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      importedAt: '2026-12-17T10:00:00.000Z',
    },
    snapshot: {
      id: 'snapshot-clip-1',
      sourceType: 'clip_pipeline',
      sourceId: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotHash: SHA_C,
      title: '真实长视频切片测试',
      sourceStatus: 'available',
      capturedAt: null,
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    extraction,
    render: null,
    renderOptions: {
      rendererAvailable: true,
      rendererReason: null,
      ffmpegStageNote: '本机 FFmpeg 对每个候选片段裁切、竖屏裁切并烧录 ASS 字幕。',
    },
    ...overrides,
  } as unknown as OpenMontageClipPipelineImportDetail
}

function renderState(output: NonNullable<NonNullable<OpenMontageClipPipelineImportDetail['render']>['output']>) {
  return {
    projectId: 'video-project-clip-1',
    pipeline: 'clip-factory' as const,
    status: 'succeeded' as const,
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    planHash: 'f'.repeat(64),
    output,
    warnings: [],
    error: null,
    paidCalls: false as const,
    remoteCalls: 0 as const,
    networkUsed: false as const,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:01:00.000Z',
  }
}

describe('ClipPipelineReviewContent', () => {
  it('renders manifest, source, transcript segments, candidates, subtitle safety policy, licenses, budget and blocked gate', () => {
    const html = renderToStaticMarkup(
      <ClipPipelineReviewContent detail={detailFixture()} projectId="video-project-clip-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="clip-paid-badge"')
    expect(html).toContain('data-testid="clip-local-badge"')
    expect(html).toContain('clip-factory · v2.0')
    expect(html).toContain('data-testid="clip-pipeline-value"')
    expect(html).toContain('data-testid="clip-output-spec"')
    expect(html).toContain('720×1280 · 24 fps · 9:16 · 2 个候选片段')
    expect(html).toContain('data-testid="clip-provider-status"')
    expect(html).toContain('local-ffmpeg-clips')
    expect(html).toContain('scene_detect')
    expect(html).toContain('data-testid="clip-source-table"')
    expect(html).toContain('long-video.mp4')
    expect(html).toContain('已声明 owner-produced')
    expect(html).toContain('data-testid="clip-transcript-origin"')
    expect(html).toContain('用户提供 SRT（provided_srt）')
    expect(html).toContain('data-testid="clip-transcript-table"')
    expect(html).toContain('说话人A')
    expect(html).toContain('大家好，今天聊聊三个关键方法。')
    expect(html).toContain('未自动推测或编造说话人')
    expect(html).toContain('data-testid="clip-candidates-table"')
    expect(html).toContain('data-testid="clip-candidate-timecode-candidate-01"')
    expect(html).toContain('00:00:00.000')
    expect(html).toContain('00:00:05.000')
    expect(html).toContain('起止对齐转录片段 seg-001–seg-001')
    expect(html).toContain('data-testid="clip-subtitle-spec"')
    expect(html).toContain('720×1280（9:16）· Microsoft YaHei 26px')
    expect(html).toContain('最多 3 行 · 单行最多 24 字符')
    expect(html).toContain('data-testid="clip-budget-cap"')
    expect(html).toContain('capMinor: 1000')
    expect(html).toContain('data-testid="clip-budget-cost"')
    expect(html).toContain('estimatedCostMinor: 0')
    expect(html).toContain('data-testid="clip-licenses-table"')
    expect(html).toContain('data-testid="clip-warnings"')
    expect(html).toContain('data-testid="clip-approve-checkbox"')
    expect(html).toContain('data-testid="clip-render-button"')
    expect(html).toContain('data-testid="clip-render-blocked"')
    expect(html).not.toContain('data-testid="clip-video-candidate-01"')
  })

  it('shows renderer blocked reason and failed/succeeded render states', () => {
    const blocked = renderToStaticMarkup(
      <ClipPipelineReviewContent
        detail={detailFixture({ renderOptions: { rendererAvailable: false, rendererReason: '未检测到 ffmpeg', ffmpegStageNote: '本机' } })}
        projectId="video-project-clip-1"
        onRenderChange={() => {}}
      />,
    )
    expect(blocked).toContain('未检测到 ffmpeg')
    expect(blocked).toContain('disabled="" data-testid="clip-render-button"')

    const failedDetail = detailFixture({
      render: renderState(null as never),
    })
    failedDetail.render = {
      ...failedDetail.render!,
      status: 'failed',
      output: null,
      error: '本机切片渲染失败：源视频文件缺失',
    }
    const failed = renderToStaticMarkup(
      <ClipPipelineReviewContent detail={failedDetail} projectId="video-project-clip-1" onRenderChange={() => {}} />,
    )
    expect(failed).toContain('data-testid="clip-render-error"')
    expect(failed).toContain('本机切片渲染失败：源视频文件缺失')
    expect(failed).toContain('data-testid="clip-render-status"')

    const candidates = [
      {
        candidateId: 'candidate-01',
        order: 1,
        title: '候选 1：大家好',
        path: 'renders/clip-pipeline/candidates/candidate-01.mp4',
        fileName: 'clip-factory-candidate-01-720x1280.mp4',
        mimeType: 'video/mp4' as const,
        sizeBytes: 4096,
        sha256: 'e'.repeat(64),
        durationSeconds: 5,
        width: 720,
        height: 1280,
        fps: 24,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        sourceStartSec: 0,
        sourceEndSec: 5,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:05.000',
        segmentIds: ['seg-001'],
        speakers: ['说话人A'],
        subtitlePath: 'renders/clip-pipeline/candidates/candidate-01.ass',
        subtitleSrtPath: 'renders/clip-pipeline/candidates/candidate-01.srt',
        subtitleLineCount: 1,
        subtitleEventCount: 1,
        subtitleWithinBounds: true as const,
        sourceTimecodePreserved: true as const,
        noFabricatedSpeech: true as const,
        createdAt: '2026-12-17T10:01:00.000Z',
      },
      {
        candidateId: 'candidate-02',
        order: 2,
        title: '候选 2：第二段保留原文',
        path: 'renders/clip-pipeline/candidates/candidate-02.mp4',
        fileName: 'clip-factory-candidate-02-720x1280.mp4',
        mimeType: 'video/mp4' as const,
        sizeBytes: 4096,
        sha256: 'f'.repeat(64),
        durationSeconds: 5,
        width: 720,
        height: 1280,
        fps: 24,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        sourceStartSec: 5,
        sourceEndSec: 10,
        sourceStartTimecode: '00:00:05.000',
        sourceEndTimecode: '00:00:10.000',
        segmentIds: ['seg-002'],
        speakers: ['未标注'],
        subtitlePath: 'renders/clip-pipeline/candidates/candidate-02.ass',
        subtitleSrtPath: 'renders/clip-pipeline/candidates/candidate-02.srt',
        subtitleLineCount: 1,
        subtitleEventCount: 1,
        subtitleWithinBounds: true as const,
        sourceTimecodePreserved: true as const,
        noFabricatedSpeech: true as const,
        createdAt: '2026-12-17T10:01:00.000Z',
      },
    ]
    const succeeded = renderToStaticMarkup(
      <ClipPipelineReviewContent
        detail={detailFixture({
          render: renderState({
            path: candidates[0].path,
            fileName: 'clip-factory-candidates.mp4',
            mimeType: 'video/mp4',
            candidateCount: 2,
            totalDurationSeconds: 10,
            sourceAssetId: 'asset-video-1',
            transcriptOrigin: 'provided_srt',
            licenseCount: 1,
            candidates,
            transcriptPath: 'renders/clip-pipeline/transcript.srt',
            candidatesPath: 'renders/clip-pipeline/candidates.json',
            licensesPath: 'renders/clip-pipeline/licenses.json',
            budgetPath: 'renders/clip-pipeline/budget.json',
            sourcesPath: 'renders/clip-pipeline/clip-pipeline.sources.json',
            createdAt: '2026-12-17T10:01:00.000Z',
          }),
        })}
        projectId="video-project-clip-1"
        onRenderChange={() => {}}
      />,
    )
    expect(succeeded).toContain('data-testid="clip-video-candidate-01"')
    expect(succeeded).toContain('data-testid="clip-video-candidate-02"')
    expect(succeeded).toContain('data-testid="clip-download-candidate-01"')
    expect(succeeded).toContain('data-testid="clip-download-candidate-02"')
    expect(succeeded).toContain('data-testid="clip-output-specs-candidate-01"')
    expect(succeeded).toContain('720×1280 · 24 fps · 5.00s · h264 / aac（hasAudio: true）')
    expect(succeeded).toContain('00:00:05.000')
    expect(succeeded).toContain('安全区内 true')
    expect(succeeded).toContain('不虚构 true')
    expect(succeeded).toContain('clip-pipeline.sources.json')
    expect(succeeded).toContain('/api/paipiange.openmontage.clip.render.media')
  })
})

describe('ClipPipelineReviewPanel', () => {
  it('renders for clip_pipeline snapshots and hides for other source types', () => {
    const snapshot = {
      project: {
        id: 'video-project-clip-1',
        title: '真实长视频切片',
        pipeline: 'clip-factory',
        sourceType: 'clip_pipeline',
      },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<ClipPipelineReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="clip-review"')
    expect(html).toContain('长视频精彩切片 / 播客切片再利用')
    expect(html).toContain('data-testid="clip-panel-local-badge"')
    expect(html).not.toContain('data-testid="clip-manifest-name"')

    const other = {
      project: {
        id: 'video-project-other',
        title: '动画',
        pipeline: 'animation',
        sourceType: 'animation',
      },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<ClipPipelineReviewPanel snapshot={other} />)).toBe('')
  })
})

describe('ClipPipelineLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <ClipPipelineLauncher onImported={() => {}} onToast={() => {}} />,
    )
    expect(html).toContain('data-testid="clip-launcher-button"')
    expect(html).toContain('长视频/播客切片')
    expect(html).not.toContain('data-testid="clip-launcher-modal"')
  })
})
