import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageLocalizationDubExtraction,
  OpenMontageLocalizationDubImportDetail,
  OpenMontageLocalizationDubRenderState,
  OpenMontageSnapshot,
} from '../hostClient'
import { LocalizationDubLauncher } from './LocalizationDubLauncher'
import { LocalizationDubReviewContent, LocalizationDubReviewPanel } from './LocalizationDubReviewPanel'

const localizationDubCss = readFileSync(fileURLToPath(new URL('./localizationDub.css', import.meta.url)), 'utf8')

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)
const SHA_E = 'e'.repeat(64)
const SHA_F = 'f'.repeat(64)

function backendFixture() {
  return {
    backendId: 'backend-local',
    backendKind: 'muse2api' as const,
    providerId: 'muse2api:本机回环翻译测试',
    model: 'muse-spark',
    isLocal: true as const,
    loopback: true as const,
    baseUrlHost: 'loopback' as const,
  }
}

function extractionFixture(): OpenMontageLocalizationDubExtraction {
  const backend = backendFixture()
  return {
    version: '1.0',
    pipeline: 'localization-dub',
    projectTitle: '虚构授权产品短片翻译配音测试',
    brief: '中文到英文配音',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    sourceLanguage: 'zh-CN',
    targetLanguage: 'en-US',
    aspectRatio: '16:9',
    width: 640,
    height: 360,
    fps: 30,
    manifest: {
      name: 'localization-dub',
      version: '2.0',
      manifestHash: SHA_A,
      description: '测试 manifest',
      category: 'localization',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional'], alsoWorks: [], customAllowed: true },
      stages: [
        { name: 'script', checkpointRequired: false, requiredTools: ['transcriber', 'subtitle_gen'], optionalTools: [], produces: [] },
        { name: 'compose', checkpointRequired: false, requiredTools: ['tts_selector', 'video_compose', 'audio_mixer'], optionalTools: ['lip_sync'], produces: [] },
      ],
      declaredTools: ['transcriber', 'subtitle_gen', 'tts_selector', 'video_compose', 'audio_mixer', 'lip_sync'],
      composeTools: ['tts_selector', 'video_compose', 'audio_mixer', 'lip_sync'],
      retrievalTools: ['transcriber'],
      generationTools: ['tts_selector', 'lip_sync'],
      requiredSkillsNote: '本地翻译配音',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'localization-source.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: SHA_B,
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '虚构创作者',
      usageNotes: '自有虚构授权测试短片',
      provenance: { provider: 'user_upload_asset', originalName: 'localization-source.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 8, width: 640, height: 360, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: '用户粘贴时间码转录',
      sourceAssetId: null,
      sourceSha256: SHA_C,
      segmentCount: 2,
      segments: [
        {
          id: 'seg-001',
          index: 1,
          startSec: 0,
          endSec: 4,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:04.000',
          speaker: '未标注',
          speakerLabeled: false,
          text: '大家好，这是虚构授权的产品介绍短片。',
        },
        {
          id: 'seg-002',
          index: 2,
          startSec: 4,
          endSec: 8,
          sourceStartTimecode: '00:00:04.000',
          sourceEndTimecode: '00:00:08.000',
          speaker: '未标注',
          speakerLabeled: false,
          text: '请跟随镜头了解完整的使用方法。',
        },
      ],
      speakers: ['未标注'],
      speakerLabelsComplete: false,
      durationSec: 8,
      srtPath: null,
      note: '用户提供带时间码转录',
      noFabricatedSpeech: true,
    },
    translation: {
      mode: 'local_llm_translation',
      backend,
      sourceLanguage: 'zh-CN',
      targetLanguage: 'en-US',
      callCount: 1,
      promptVersion: 'localization-dub-v1',
      segments: [
        {
          id: 'seg-001',
          index: 1,
          startSec: 0,
          endSec: 4,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:04.000',
          speaker: '未标注',
          speakerLabeled: false,
          sourceText: '大家好，这是虚构授权的产品介绍短片。',
          translatedText: 'Hello everyone, this is a fictional authorized product video.',
          targetCharCount: 57,
          targetWordCount: 9,
        },
        {
          id: 'seg-002',
          index: 2,
          startSec: 4,
          endSec: 8,
          sourceStartTimecode: '00:00:04.000',
          sourceEndTimecode: '00:00:08.000',
          speaker: '未标注',
          speakerLabeled: false,
          sourceText: '请跟随镜头了解完整的使用方法。',
          translatedText: 'Please follow the camera to learn how to use it.',
          targetCharCount: 46,
          targetWordCount: 10,
        },
      ],
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: '本机回环翻译 1 次',
    },
    alignmentPlan: {
      mode: 'preserve_source_segment_timing',
      totalDurationSec: 8,
      sourceVideoDurationSec: 8,
      segmentCount: 2,
      segments: [
        {
          id: 'dub-01',
          order: 1,
          transcriptSegmentId: 'seg-001',
          startSec: 0,
          endSec: 4,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:04.000',
          durationSec: 4,
          speaker: '未标注',
          speakerLabeled: false,
          sourceText: '大家好，这是虚构授权的产品介绍短片。',
          translatedText: 'Hello everyone, this is a fictional authorized product video.',
          subtitleLines: [{
            id: 'sub-001',
            segmentId: 'dub-01',
            speaker: '未标注',
            speakerLabeled: false,
            text: 'Hello everyone, this is a fictional authorized product video.',
            sourceStartSec: 0,
            sourceEndSec: 4,
            startSec: 0,
            endSec: 4,
            sourceStartTimecode: '00:00:00.000',
            sourceEndTimecode: '00:00:04.000',
          }],
        },
      ],
      timingToleranceSec: 0,
      subtitleLanguage: 'en-US',
      note: '保留源时间码',
    },
    subtitlePolicy: {
      width: 640,
      height: 360,
      aspectRatio: '16:9',
      fontName: 'Microsoft YaHei',
      fontSize: 28,
      sideMarginPx: 40,
      bottomMarginPx: 32,
      topMarginPx: 24,
      maxLines: 3,
      maxCharsPerLine: 42,
      wrapStyle: 'manual',
      noFabricatedSpeech: true,
      note: '安全区',
    },
    consent: {
      sourceRightsAuthorized: true,
      translationAuthorized: true,
      voiceSynthesisAuthorized: true,
      consentNotes: '虚构授权已确认',
      costConfirmed: true,
      currency: 'CNY',
      capMinor: 1000,
      note: '已确认授权与成本',
    },
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'localization-source.mp4',
      license: 'owner-produced',
      licenseUrl: null,
      author: '虚构创作者',
      usageNotes: '自有虚构授权测试短片',
      sha256: SHA_B,
      provenance: '用户上传的已授权源视频',
      declared: true,
    }],
    budget: {
      currency: 'CNY',
      capMinor: 1000,
      estimatedCostMinor: 0,
      lineItems: [],
      approvalRequired: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: '零付费',
    },
    provider: {
      mode: 'local_ffmpeg_localization_dub',
      label: '本机回环翻译 + 本机 TTS + 本机 FFmpeg 视频翻译配音',
      requestedProvider: 'local-ffmpeg-dub',
      activeProvider: 'local-ffmpeg-dub',
      translationBackend: backend,
      ttsProviderId: 'windows-sapi',
      ttsVoiceId: 'Microsoft Zira Desktop',
      ttsLocal: true,
      lipSync: {
        mode: 'lipsync_disabled_unverified',
        available: false,
        providerLipSyncUsed: false,
        interfaceVerified: false,
        manualReviewRequired: true,
        manualReviewInstructions: '渲染前人工复核',
        note: '不做唇同步',
      },
      remoteProvidersAvailable: false,
      remoteRequested: [],
      voiceCloned: false,
      providerLipSyncUsed: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [],
      disabledReasons: [],
      note: '本地渲染',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      transcriptMode: 'embedded_or_provided_only',
      translationAvailable: true,
      translationProvider: backend,
      translationReason: null,
      ttsAvailable: true,
      ttsReason: null,
      ttsProviders: [{
        value: 'local-windows-sapi',
        label: 'Windows 本地语音',
        providerId: 'windows-sapi',
        isLocal: true,
        languages: ['zh-CN', 'en-US'],
        voices: [{ id: 'Microsoft Zira Desktop', label: 'Microsoft Zira Desktop', language: 'en-US', isLocal: true }],
      }],
      lipSyncAvailable: false,
      activeProvider: 'local-ffmpeg-dub',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '本地能力',
    },
    warnings: ['已跳过禁用工具 lip_sync'],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
}

function renderOutputFixture(): NonNullable<OpenMontageLocalizationDubRenderState['output']> {
  const backend = backendFixture()
  return {
    path: 'renders/localization-dub/12345678-dub.mp4',
    fileName: '12345678-dub.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 1024,
    sha256: SHA_E,
    durationSeconds: 8,
    width: 640,
    height: 360,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sourceAssetId: 'asset-video-1',
    originalPath: 'renders/localization-dub/12345678-original.mp4',
    originalFileName: '12345678-original.mp4',
    originalSizeBytes: 900,
    originalSha256: SHA_F,
    originalSubtitleSrtPath: 'renders/localization-dub/original.srt',
    targetSubtitleSrtPath: 'renders/localization-dub/target.srt',
    subtitlePath: 'renders/localization-dub/target.ass',
    subtitleLineCount: 2,
    subtitleEventCount: 2,
    subtitleWithinBounds: true,
    transcriptOrigin: 'provided_srt',
    sourceLanguage: 'zh-CN',
    targetLanguage: 'en-US',
    translationBackend: backend,
    ttsProviderId: 'windows-sapi',
    ttsVoiceId: 'Microsoft Zira Desktop',
    segments: [{
      id: 'dub-01',
      order: 1,
      transcriptSegmentId: 'seg-001',
      startSec: 0,
      endSec: 4,
      durationSec: 4,
      speaker: '未标注',
      sourceText: '大家好，这是虚构授权的产品介绍短片。',
      translatedText: 'Hello everyone, this is a fictional authorized product video.',
      subtitleLineCount: 1,
      ttsProviderId: 'windows-sapi',
      ttsVoiceId: 'Microsoft Zira Desktop',
      ttsLanguage: 'en-US',
      ttsSourceDurationSec: 3.2,
      ttsDurationSec: 3.2,
      alignmentMode: 'padded',
      speedFactor: 1,
      audioStartSec: 0,
      audioEndSec: 4,
      withinSegment: true,
      audioSha256: SHA_D,
      audioSizeBytes: 2048,
    }],
    segmentCount: 1,
    allSegmentsWithinTiming: true,
    timingMaxDriftSec: 0,
    sourceTimingPreserved: true,
    originalAudioReplaced: true,
    originalAudioRetained: false,
    voiceCloned: false,
    providerLipSyncUsed: false,
    translationActual: true,
    translationSourceSegmentsPreserved: true,
    review: {
      required: true,
      confirmed: true,
      confirmedAt: '2026-12-17T10:00:00.000Z',
      method: 'manual',
      outcome: 'accepted',
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
      instructions: '人工复核',
      note: '已确认',
    },
    planPath: 'renders/localization-dub/plan.json',
    licensesPath: 'renders/localization-dub/licenses.json',
    consentPath: 'renders/localization-dub/consent.json',
    budgetPath: 'renders/localization-dub/budget.json',
    sourcesPath: 'renders/localization-dub/localization-dub.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
}

function renderStateFixture(): OpenMontageLocalizationDubRenderState {
  const output = renderOutputFixture()
  return {
    projectId: 'video-project-localization-dub-1',
    pipeline: 'localization-dub',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    translationReviewConfirmed: true,
    timingReviewConfirmed: true,
    pronunciationReviewConfirmed: true,
    review: output.review,
    planHash: SHA_D,
    output,
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:01:00.000Z',
  }
}

function detailFixture(options: {
  rendererAvailable?: boolean
  render?: OpenMontageLocalizationDubRenderState | null
} = {}): OpenMontageLocalizationDubImportDetail {
  return {
    projectId: 'video-project-localization-dub-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    snapshot: {
      id: 'snapshot-localization-1',
      sourceType: 'localization_dub',
      sourceId: 'localization-dub:en-US:aaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotHash: SHA_C,
      title: '虚构授权产品短片翻译配音测试',
      text: { title: '虚构授权产品短片翻译配音测试', summary: 's', body: 'body', language: 'zh-CN' },
      sourceStatus: 'available',
      capturedAt: null,
      assets: [],
      license: { licenseStatus: 'declared', license: 'owner-produced', attribution: '虚构创作者', usageNotes: '自有虚构授权测试短片' },
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    sourceReference: {
      state: 'available',
      sourceType: 'localization_dub',
      sourceId: 'localization-dub:en-US:aaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    paidCalls: false,
    extraction: extractionFixture(),
    render: options.render ?? null,
    renderOptions: {
      rendererAvailable: options.rendererAvailable ?? true,
      rendererReason: options.rendererAvailable === false ? '本机 FFmpeg 不可用' : null,
      ffmpegStageNote: '本机 FFmpeg 渲染目标语配音版与独立原语版本。',
      reviewRequired: true,
      lipSyncAvailable: false,
    },
  }
}

describe('LocalizationDubLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <LocalizationDubLauncher onImported={() => {}} onToast={() => {}} />,
    )
    expect(html).toContain('data-testid="localization-dub-launcher-button"')
    expect(html).toContain('视频翻译与配音')
    expect(html).not.toContain('data-testid="localization-dub-launcher-modal"')
  })
})

describe('LocalizationDubReviewContent', () => {
  it('renders extraction review, consent, translation table, checkboxes and blocked render state before confirmation', () => {
    const html = renderToStaticMarkup(
      <LocalizationDubReviewContent detail={detailFixture()} projectId="video-project-localization-dub-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="localization-paid-badge"')
    expect(html).toContain('data-testid="localization-local-badge"')
    expect(html).toContain('data-testid="localization-language-pair"')
    expect(html).toContain('zh-CN → en-US')
    expect(html).toContain('data-testid="localization-translation-backend"')
    expect(html).toContain('muse2api · muse-spark')
    expect(html).toContain('data-testid="localization-manifest-name"')
    expect(html).toContain('localization-dub · v2.0')
    expect(html).toContain('data-testid="localization-consent"')
    expect(html).toContain('sourceRightsAuthorized: true')
    expect(html).toContain('translationAuthorized: true')
    expect(html).toContain('voiceSynthesisAuthorized: true')
    expect(html).toContain('data-testid="localization-transcript-origin"')
    expect(html).toContain('用户提供 SRT')
    expect(html).toContain('data-testid="localization-translation-table"')
    expect(html).toContain('data-testid="localization-translated-text-seg-001"')
    expect(html).toContain('Hello everyone, this is a fictional authorized product video.')
    expect(html).toContain('data-testid="localization-alignment-timecode-dub-01"')
    expect(html).toContain('00:00:00.000')
    expect(html).toContain('data-testid="localization-subtitle-spec"')
    expect(html).toContain('data-testid="localization-budget-cost"')
    expect(html).toContain('CNY 0.00')
    expect(html).toContain('data-testid="localization-lipsync-card"')
    expect(html).toContain('lipsync_disabled_unverified')
    expect(html).toContain('data-testid="localization-warnings"')
    expect(html).toContain('data-testid="localization-approve-checkbox"')
    expect(html).toContain('data-testid="localization-translation-review-checkbox"')
    expect(html).toContain('data-testid="localization-timing-review-checkbox"')
    expect(html).toContain('data-testid="localization-pronunciation-review-checkbox"')
    expect(html).toContain('data-testid="localization-render-button"')
    expect(html).toContain('disabled=""')
    expect(html).toContain('data-testid="localization-render-blocked"')
    expect(html).not.toContain('data-testid="localization-output-dub"')
  })

  it('renders dual-language delivery videos, download links and output facts after render', () => {
    const html = renderToStaticMarkup(
      <LocalizationDubReviewContent
        detail={detailFixture({ render: renderStateFixture() })}
        projectId="video-project-localization-dub-1"
        onRenderChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="localization-output-dub"')
    expect(html).toContain('data-testid="localization-output-original"')
    expect(html).toContain('data-testid="localization-video-dub"')
    expect(html).toContain('data-testid="localization-video-original"')
    expect(html).toContain('/api/paipiange.openmontage.localization.render.media')
    expect(html).toContain('track=dub')
    expect(html).toContain('track=original')
    expect(html).toContain('data-testid="localization-download-dub"')
    expect(html).toContain('data-testid="localization-download-original"')
    expect(html).toContain('download=1')
    expect(html).toContain('data-testid="localization-output-path"')
    expect(html).toContain('renders/localization-dub/12345678-dub.mp4')
    expect(html).toContain('data-testid="localization-output-original-path"')
    expect(html).toContain('renders/localization-dub/12345678-original.mp4')
    expect(html).toContain('data-testid="localization-output-original-srt"')
    expect(html).toContain('data-testid="localization-output-target-srt"')
    expect(html).toContain('renders/localization-dub/original.srt')
    expect(html).toContain('renders/localization-dub/target.srt')
    expect(html).toContain('data-testid="localization-output-review"')
    expect(html).toContain('data-testid="localization-output-segments-table"')
    expect(html).toContain('data-testid="localization-render-status"')
  })

  it('shows disabled render reason when renderer is unavailable', () => {
    const html = renderToStaticMarkup(
      <LocalizationDubReviewContent
        detail={detailFixture({ rendererAvailable: false })}
        projectId="video-project-localization-dub-1"
        onRenderChange={() => {}}
      />,
    )
    expect(html).toContain('本机 FFmpeg 不可用')
    expect(html).toContain('disabled=""')
  })
})

describe('LocalizationDubReviewPanel', () => {
  it('renders for localization_dub snapshots and hides for other source types', () => {
    const snapshot = {
      project: {
        id: 'video-project-localization-dub-1',
        title: '虚构授权产品短片翻译配音测试',
        pipeline: 'localization-dub',
        sourceType: 'localization_dub',
      },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<LocalizationDubReviewPanel snapshot={snapshot} />)
    expect(html).toContain('data-testid="localization-dub-review"')
    expect(html).toContain('视频翻译与配音')
    expect(html).toContain('data-testid="localization-panel-local-badge"')

    const other = {
      project: {
        id: 'video-project-other',
        title: '切片',
        pipeline: 'clip-factory',
        sourceType: 'clip_pipeline',
      },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<LocalizationDubReviewPanel snapshot={other} />)).toBe('')
  })
})

describe('localizationDub.css', () => {
  it('scopes styles under .pa-root and stacks videos on narrow containers with reduced motion support', () => {
    expect(localizationDubCss).toContain('.pa-root .pa-dub')
    expect(localizationDubCss).not.toMatch(/(^|\n)\s*(html|body|:root)\s*\{/)
    expect(localizationDubCss).toContain('@container (max-width: 680px)')
    expect(localizationDubCss).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(localizationDubCss).toContain('prefers-reduced-motion: reduce')
  })
})
