import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageSnapshot,
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonImportDetail,
  OpenMontageSpokespersonRenderOutput,
} from '../hostClient'
import { SpokespersonLauncher } from './SpokespersonLauncher'
import { SpokespersonReviewContent, SpokespersonReviewPanel } from './SpokespersonReviewPanel'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_VIDEO = 'd'.repeat(64)
const SHA_OUT = 'e'.repeat(64)

function extractionFixture(): OpenMontageSpokespersonExtraction {
  return {
    version: '1.0',
    pipeline: 'talking-head',
    path: 'real_footage',
    projectTitle: '真实口播短片测试',
    brief: '授权口播剪辑',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    maxDurationSec: 20,
    manifest: {
      name: 'talking-head',
      version: '2.0',
      manifestHash: SHA_A,
      description: '口播测试 manifest',
      category: 'talking_head',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional'], alsoWorks: ['flat-motion-graphics'], customAllowed: true },
      stages: [
        { name: 'script', checkpointRequired: false, requiredTools: ['transcriber'], optionalTools: [], produces: [] },
        { name: 'assets', checkpointRequired: false, requiredTools: ['subtitle_gen'], optionalTools: [], produces: [] },
        { name: 'compose', checkpointRequired: false, requiredTools: ['video_compose', 'audio_mixer'], optionalTools: [], produces: [] },
      ],
      declaredTools: ['transcriber', 'subtitle_gen', 'video_compose', 'audio_mixer', 'heygen_avatar', 'lip_sync'],
      composeTools: ['video_compose', 'audio_mixer'],
      retrievalTools: [],
      generationTools: [],
      requiredSkillsNote: '本地口播管线',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'talking.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: SHA_VIDEO,
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试出镜人',
      usageNotes: '自有口播录制授权剪辑',
      provenance: { provider: 'user_upload_asset', originalName: 'talking.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 12, width: 640, height: 360, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: 'talking.srt',
      sourceAssetId: null,
      sourceSha256: SHA_B,
      segmentCount: 2,
      segments: [
        {
          id: 'seg-001',
          index: 1,
          startSec: 0,
          endSec: 3,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:03.000',
          speaker: '说话人A',
          speakerLabeled: true,
          text: '大家好，这是真实口播素材的第一段。',
        },
        {
          id: 'seg-002',
          index: 2,
          startSec: 3,
          endSec: 6,
          sourceStartTimecode: '00:00:03.000',
          sourceEndTimecode: '00:00:06.000',
          speaker: '说话人A',
          speakerLabeled: true,
          text: '第二段继续讲真实口播内容。',
        },
      ],
      speakers: ['说话人A'],
      speakerLabelsComplete: true,
      durationSec: 6,
      srtPath: null,
      note: '来自用户提供的带时间码转录；不新增或改写说话内容。',
      noFabricatedSpeech: true,
    },
    consent: {
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarAuthorized: false,
      authorizedAvatarName: '',
      authorizedVoiceName: '',
      consentNotes: '仅用于本项目剪辑',
      costConfirmed: true,
      currency: 'CNY',
      capMinor: 1000,
      note: '用户显式确认素材出镜与源声音已授权',
    },
    lipSync: {
      mode: 'original_footage_preserved',
      providerSynthesis: false,
      interfaceVerified: true,
      verified: true,
      manualReviewRequired: true,
      manualReviewInstructions: '渲染前请人工逐段复核口型与原始语音同步。',
      note: '保留源素材原始音画同步，不做口型合成。',
    },
    editPlan: {
      mode: 'transcript_segment_cuts',
      maxDurationSec: 20,
      selectedSegmentIds: ['seg-001', 'seg-002'],
      segments: [
        {
          id: 'edit-01',
          order: 1,
          transcriptSegmentId: 'seg-001',
          sourceStartSec: 0,
          sourceEndSec: 3,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:03.000',
          outputStartSec: 0,
          outputEndSec: 3,
          durationSec: 3,
          speaker: '说话人A',
          speakerLabeled: true,
          text: '大家好，这是真实口播素材的第一段。',
          subtitleLines: [{
            id: 'sub-001',
            segmentId: 'seg-001',
            speaker: '说话人A',
            speakerLabeled: true,
            text: '大家好，这是真实口播素材的第一段。',
            sourceStartSec: 0,
            sourceEndSec: 3,
            startSec: 0,
            endSec: 3,
            sourceStartTimecode: '00:00:00.000',
            sourceEndTimecode: '00:00:03.000',
          }],
        },
        {
          id: 'edit-02',
          order: 2,
          transcriptSegmentId: 'seg-002',
          sourceStartSec: 3,
          sourceEndSec: 6,
          sourceStartTimecode: '00:00:03.000',
          sourceEndTimecode: '00:00:06.000',
          outputStartSec: 3,
          outputEndSec: 6,
          durationSec: 3,
          speaker: '说话人A',
          speakerLabeled: true,
          text: '第二段继续讲真实口播内容。',
          subtitleLines: [],
        },
      ],
      cutCount: 2,
      totalDurationSec: 6,
      note: '按转录片段边界裁切 2 段授权口播素材并顺序拼接。',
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
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'talking.mp4',
      author: '测试出镜人',
      license: 'owner-produced',
      licenseUrl: null,
      usageNotes: '自有口播录制授权剪辑',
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
      note: '本地口播剪辑预算为 0',
    },
    provider: {
      path: 'real_footage',
      mode: 'local_ffmpeg_talking_head',
      label: '本机 FFmpeg 已授权真人口播素材剪辑',
      requestedProvider: 'local-ffmpeg-talking-head',
      activeProvider: 'local-ffmpeg-talking-head',
      avatarProvidersAvailable: false,
      avatarProviders: [{
        id: 'heygen',
        label: 'HeyGen 数字人',
        tools: ['heygen_avatar', 'talking_head'],
        available: false,
        interfaceVerified: false,
        authorizedAssetVerified: false,
        lipSyncVerified: false,
        costConfirmedRequired: true,
        reason: '未接入且未验证接口',
      }],
      realtimeConversation: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [
        { name: 'video_compose', available: true, kind: 'local', reason: '由本机 FFmpeg 执行' },
        { name: 'heygen_avatar', available: false, kind: 'avatar_provider', reason: '数字人供应商未接入' },
      ],
      disabledReasons: [],
      note: '仅使用授权源素材与本机 FFmpeg，零付费、零远端、非实时视频通话。',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      activeProvider: 'local-ffmpeg-talking-head',
      path: 'real_footage',
      transcriptMode: 'embedded_or_provided_only',
      realtimeConversation: false,
      avatarProviders: [],
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '仅本机 FFmpeg 对授权口播源视频做真实裁切、拼接、字幕烧录与音频保留。',
    },
    warnings: ['未接入数字人供应商，avatar-spokesperson 保持禁用。'],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
}

function outputFixture(): OpenMontageSpokespersonRenderOutput {
  return {
    path: 'renders/spokesperson/video-project-talking-head.mp4',
    fileName: 'talking-head-video-pr.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 2048,
    sha256: SHA_OUT,
    durationSeconds: 6,
    width: 720,
    height: 1280,
    fps: 24,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sourceAssetId: 'asset-video-1',
    transcriptOrigin: 'provided_srt',
    licenseCount: 1,
    editSegments: [{
      id: 'edit-01',
      order: 1,
      transcriptSegmentId: 'seg-001',
      sourceStartSec: 0,
      sourceEndSec: 3,
      sourceStartTimecode: '00:00:00.000',
      sourceEndTimecode: '00:00:03.000',
      outputStartSec: 0,
      outputEndSec: 3,
      durationSec: 3,
      speaker: '说话人A',
      speakerLabeled: true,
      text: '大家好，这是真实口播素材的第一段。',
      subtitleLineCount: 1,
    }],
    cutCount: 2,
    subtitlePath: 'renders/spokesperson/edit.ass',
    subtitleSrtPath: 'renders/spokesperson/edit.srt',
    subtitleLineCount: 2,
    subtitleEventCount: 2,
    subtitleWithinBounds: true,
    lipSyncReview: {
      required: true,
      confirmed: true,
      confirmedAt: '2026-12-17T10:00:00.000Z',
      method: 'manual',
      outcome: 'accepted',
      instructions: '渲染前请人工逐段复核口型与原始语音同步。',
      note: '用户已人工确认唇同步',
    },
    transcriptPath: 'renders/spokesperson/transcript.srt',
    editPlanPath: 'renders/spokesperson/edit-plan.json',
    licensesPath: 'renders/spokesperson/licenses.json',
    consentPath: 'renders/spokesperson/consent.json',
    budgetPath: 'renders/spokesperson/budget.json',
    sourcesPath: 'renders/spokesperson/spokesperson.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
}

function detailFixture(overrides: Partial<OpenMontageSpokespersonImportDetail> = {}): OpenMontageSpokespersonImportDetail {
  return {
    import: {
      projectId: 'video-project-spokesperson-1',
      sourceType: 'spokesperson_pipeline',
      sourceId: 'spokesperson-pipeline:talking-head:aaaaaaaaaaaa',
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      importedAt: '2026-12-17T10:00:00.000Z',
    },
    snapshot: {
      id: 'snapshot-spokesperson-1',
      sourceType: 'spokesperson_pipeline',
      sourceId: 'spokesperson-pipeline:talking-head:aaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotHash: SHA_B,
      title: '真实口播短片测试',
      sourceStatus: 'available',
      capturedAt: null,
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    extraction: extractionFixture(),
    render: null,
    renderOptions: {
      rendererAvailable: true,
      rendererReason: null,
      ffmpegStageNote: '本机 FFmpeg 按剪辑计划裁切口播源视频并烧录 ASS 字幕。',
      lipSyncReviewRequired: true,
      realtimeConversation: false,
    },
    ...overrides,
  } as unknown as OpenMontageSpokespersonImportDetail
}

describe('SpokespersonReviewContent', () => {
  it('renders manifest, authorization, transcript, edit plan, lip-sync review gate and zero-cost badges', () => {
    const html = renderToStaticMarkup(
      <SpokespersonReviewContent detail={detailFixture()} projectId="video-project-spokesperson-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="spokesperson-paid-badge"')
    expect(html).toContain('data-testid="spokesperson-local-badge"')
    expect(html).toContain('talking-head · v2.0')
    expect(html).toContain('data-testid="spokesperson-pipeline-value"')
    expect(html).toContain('real_footage')
    expect(html).toContain('data-testid="spokesperson-output-spec"')
    expect(html).toContain('720×1280 · 24 fps · 9:16 · 最长 20 秒')
    expect(html).toContain('local-ffmpeg-talking-head')
    expect(html).toContain('data-testid="spokesperson-avatar-providers"')
    expect(html).toContain('接口已验证 false')
    expect(html).toContain('data-testid="spokesperson-source-table"')
    expect(html).toContain('talking.mp4')
    expect(html).toContain('已声明 owner-produced')
    expect(html).toContain('data-testid="spokesperson-authorization"')
    expect(html).toContain('仅用于本项目剪辑')
    expect(html).toContain('data-testid="spokesperson-transcript-table"')
    expect(html).toContain('大家好，这是真实口播素材的第一段。')
    expect(html).toContain('data-testid="spokesperson-edit-table"')
    expect(html).toContain('data-testid="spokesperson-edit-timecode-edit-01"')
    expect(html).toContain('00:00:03.000')
    expect(html).toContain('data-testid="spokesperson-lipsync-card"')
    expect(html).toContain('original_footage_preserved')
    expect(html).toContain('人工复核必需：true')
    expect(html).toContain('data-testid="spokesperson-subtitle-spec"')
    expect(html).toContain('capMinor: 1000')
    expect(html).toContain('estimatedCostMinor: 0')
    expect(html).toContain('data-testid="spokesperson-warnings"')
    expect(html).toContain('data-testid="spokesperson-approve-checkbox"')
    expect(html).toContain('data-testid="spokesperson-lipsync-checkbox"')
    expect(html).toContain('data-testid="spokesperson-render-button"')
    expect(html).toContain('data-testid="spokesperson-render-blocked"')
    expect(html).not.toContain('data-testid="spokesperson-video"')
  })

  it('shows renderer blocked reason, failed state and succeeded output with media urls and declarations', () => {
    const blocked = renderToStaticMarkup(
      <SpokespersonReviewContent
        detail={detailFixture({ renderOptions: { rendererAvailable: false, rendererReason: '未检测到 ffmpeg', ffmpegStageNote: '本机', lipSyncReviewRequired: true, realtimeConversation: false } })}
        projectId="video-project-spokesperson-1"
        onRenderChange={() => {}}
      />,
    )
    expect(blocked).toContain('未检测到 ffmpeg')
    expect(blocked).toContain('disabled="" data-testid="spokesperson-render-button"')

    const failedDetail = detailFixture()
    failedDetail.render = {
      projectId: 'video-project-spokesperson-1',
      pipeline: 'talking-head',
      status: 'failed',
      approved: true,
      approvedAt: '2026-12-17T10:00:00.000Z',
      lipSyncReviewConfirmed: true,
      lipSyncReview: null,
      planHash: 'f'.repeat(64),
      output: null,
      warnings: [],
      error: '本机口播渲染失败：源视频文件缺失',
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      createdAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:01:00.000Z',
    }
    const failed = renderToStaticMarkup(
      <SpokespersonReviewContent detail={failedDetail} projectId="video-project-spokesperson-1" onRenderChange={() => {}} />,
    )
    expect(failed).toContain('data-testid="spokesperson-render-error"')
    expect(failed).toContain('本机口播渲染失败：源视频文件缺失')
    expect(failed).toContain('data-testid="spokesperson-render-status"')

    const succeededDetail = detailFixture({
      render: {
        projectId: 'video-project-spokesperson-1',
        pipeline: 'talking-head',
        status: 'succeeded',
        approved: true,
        approvedAt: '2026-12-17T10:00:00.000Z',
        lipSyncReviewConfirmed: true,
        lipSyncReview: outputFixture().lipSyncReview,
        planHash: 'f'.repeat(64),
        output: outputFixture(),
        warnings: [],
        error: null,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        createdAt: '2026-12-17T10:00:00.000Z',
        updatedAt: '2026-12-17T10:01:00.000Z',
      },
    })
    const succeeded = renderToStaticMarkup(
      <SpokespersonReviewContent detail={succeededDetail} projectId="video-project-spokesperson-1" onRenderChange={() => {}} />,
    )
    expect(succeeded).toContain('data-testid="spokesperson-video"')
    expect(succeeded).toContain('data-testid="spokesperson-download"')
    expect(succeeded).toContain('data-testid="spokesperson-output-specs"')
    expect(succeeded).toContain('720×1280 · 24 fps · 6.00s · h264 / aac（hasAudio: true）')
    expect(succeeded).toContain('data-testid="spokesperson-output-segments-table"')
    expect(succeeded).toContain('spokesperson.sources.json')
    expect(succeeded).toContain('consent.json')
    expect(succeeded).toContain('唇同步人工复核：manual / accepted')
    expect(succeeded).toContain('安全区内 true')
    expect(succeeded).toContain('/api/paipiange.openmontage.spokesperson.render.media')
  })
})

describe('SpokespersonReviewPanel', () => {
  it('renders for spokesperson_pipeline snapshots and hides for other source types', () => {
    const snapshot = {
      project: {
        id: 'video-project-spokesperson-1',
        title: '口播短片',
        pipeline: 'talking-head',
        sourceType: 'spokesperson_pipeline',
      },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<SpokespersonReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="spokesperson-review"')
    expect(html).toContain('口播短片 / 数字人出镜')
    expect(html).toContain('data-testid="spokesperson-panel-local-badge"')
    expect(html).not.toContain('data-testid="spokesperson-manifest-name"')

    const other = {
      project: {
        id: 'video-project-other',
        title: '切片',
        pipeline: 'clip-factory',
        sourceType: 'clip_pipeline',
      },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<SpokespersonReviewPanel snapshot={other} />)).toBe('')
  })
})

describe('SpokespersonLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <SpokespersonLauncher onImported={() => {}} onToast={() => {}} />,
    )
    expect(html).toContain('data-testid="spokesperson-launcher-button"')
    expect(html).toContain('口播/数字人')
    expect(html).not.toContain('data-testid="spokesperson-launcher-modal"')
  })
})
