import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageReferenceExtraction,
  OpenMontageReferenceImportDetail,
  OpenMontageReferencePreviewState,
  OpenMontageSnapshot,
} from '../hostClient'
import { ReferenceAnalysisLauncher } from './ReferenceAnalysisLauncher'
import { ReferenceAnalysisReviewContent, ReferenceAnalysisReviewPanel } from './ReferenceAnalysisReviewPanel'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)
const SHA_E = 'e'.repeat(64)

function extractionFixture(overrides: Partial<OpenMontageReferenceExtraction> = {}): OpenMontageReferenceExtraction {
  const base: OpenMontageReferenceExtraction = {
    version: '1.0',
    projectTitle: '参考视频分析测试',
    briefText: '用参考节奏做一条新品预热短片',
    source: {
      mode: 'asset',
      assetId: 'asset-video-1',
      url: null,
      label: '授权参考片',
      fileName: 'reference.mp4',
      mimeType: 'video/mp4',
      sha256: SHA_A,
      sizeBytes: 2048,
      rights: { confirmed: true, note: '已获得作者书面授权用于本地节奏分析', license: 'CC-BY-4.0', attribution: '测试作者' },
      downloaded: false,
      remoteFetchUsed: false,
      remoteCalls: 0,
      networkUsed: false,
    },
    report: {
      schemaVersion: '1.0',
      generatedAt: '2026-12-17T10:00:00.000Z',
      method: 'local_ffprobe_ffmpeg',
      analystSkill: 'video-reference-analyst',
      media: {
        width: 640,
        height: 360,
        aspectRatio: '16:9',
        fps: 30,
        durationSec: 6,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        hasEmbeddedSubtitle: true,
      },
      shots: {
        count: 3,
        averageSec: 2,
        minSec: 2,
        maxSec: 2,
        blitzCutCount: 0,
        cutsPerMinute: 15,
        detectionMethod: 'scene_detect',
        cutTimestamps: [2, 4],
        items: [
          { id: 'shot-01', index: 0, startSec: 0, endSec: 2, durationSec: 2, keyframeId: 'kf-01' },
          { id: 'shot-02', index: 1, startSec: 2, endSec: 4, durationSec: 2, keyframeId: 'kf-02' },
          { id: 'shot-03', index: 2, startSec: 4, endSec: 6, durationSec: 2, keyframeId: null },
        ],
      },
      rhythm: {
        audioAnalyzed: true,
        bpm: 120,
        beatCount: 12,
        downbeatCount: 3,
        dropTimestamps: [4],
        energyCurve: [{ sec: 0, rms: 0.4 }, { sec: 2, rms: 0.8 }],
        recommendedPacingMode: 'dynamic',
        averageShotSec: 2,
        minShotSec: 2,
        maxShotSec: 2,
        blitzCutCount: 0,
        note: '实测节奏说明',
      },
      keyframes: [
        {
          id: 'kf-01',
          fileName: 'kf-01.jpg',
          relativePath: 'reference/frames/kf-01.jpg',
          shotIndex: 0,
          timestampSec: 1,
          timecode: '00:00:01.000',
          width: 640,
          height: 360,
          sizeBytes: 1024,
          sha256: SHA_B,
        },
        {
          id: 'kf-02',
          fileName: 'kf-02.jpg',
          relativePath: 'reference/frames/kf-02.jpg',
          shotIndex: 1,
          timestampSec: 3,
          timecode: '00:00:03.000',
          width: 640,
          height: 360,
          sizeBytes: 2048,
          sha256: SHA_C,
        },
      ],
      contactSheet: {
        fileName: 'contact-sheet.jpg',
        relativePath: 'reference/contact-sheet.jpg',
        width: 1280,
        height: 720,
        sizeBytes: 4096,
        sha256: SHA_D,
      },
      transcript: {
        status: 'extracted',
        origin: 'embedded_subtitle',
        language: 'zh-CN',
        segmentCount: 2,
        segments: [
          { index: 1, startSec: 0.5, endSec: 2, text: '第一段字幕' },
          { index: 2, startSec: 2.5, endSec: 5.5, text: 'Second subtitle line' },
        ],
        text: '第一段字幕\nSecond subtitle line',
        reason: null,
      },
      fiveAspect: {
        method: 'local_telemetry_only',
        subject: '未调用视觉模型，需人工结合关键帧核对',
        subjectMotion: '3 个镜头，平均 2 秒',
        scene: 'N/A',
        spatialFraming: '16:9，6 秒',
        camera: 'N/A',
        manualReviewRequired: true,
        note: '未调用付费视觉模型，语义字段需人工核对',
      },
      practicalNotes: ['测试'],
      noFrameByFramePromise: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    },
    concepts: [
      {
        id: 'concept-structure',
        title: '同结构换主题',
        differentiationPattern: 'same_structure_different_subject',
        inspiredBy: '借鉴参考片的 3 个镜头切分与平均 2.00 秒镜头时长骨架',
        creativeTwist: '将主题替换为新品预热，不复制原片画面',
        visualTreatment: '以真实参考关键帧作为节奏示意',
        storyBeats: ['开场钩子', '结构承接', '核心展开', '收束'],
        durationSec: 12,
        estimatedCost: {
          currency: 'CNY',
          totalMinor: 0,
          paidCalls: false,
          lines: [{ item: '参考分析与关键帧抽帧（本机 FFprobe/FFmpeg）', provider: 'local_ffmpeg', costMinor: 0, note: '本机执行' }],
          note: '零付费估算',
        },
        honestAssessment: '结构可迁移但主题需重新制作素材',
        noFrameByFrameCopy: true,
      },
      {
        id: 'concept-treatment',
        title: '同节奏换视觉',
        differentiationPattern: 'same_rhythm_different_treatment',
        inspiredBy: '沿用平均镜头节奏',
        creativeTwist: '围绕新品预热改用图文卡片+留白',
        visualTreatment: '原创图形与排版',
        storyBeats: ['视觉钩子', '节奏节点', '信息聚焦', '结尾收束'],
        durationSec: 12,
        estimatedCost: { currency: 'CNY', totalMinor: 0, paidCalls: false, lines: [], note: '零付费估算' },
        honestAssessment: '需要额外设计图形资产',
        noFrameByFrameCopy: true,
      },
      {
        id: 'concept-counter',
        title: '同主题反视角',
        differentiationPattern: 'same_subject_counter_angle',
        inspiredBy: '反转叙事视角与开场顺序',
        creativeTwist: '以结论/反常识开场',
        visualTreatment: '真实关键帧按反向叙事重排',
        storyBeats: ['反常识结论', '对照呈现', '拆解依据', '反转收束'],
        durationSec: 12,
        estimatedCost: { currency: 'CNY', totalMinor: 0, paidCalls: false, lines: [], note: '零付费估算' },
        honestAssessment: '创意差异最大但风险也最高',
        noFrameByFrameCopy: true,
      },
    ],
    preview: {
      requestedUpstreamSampleFirst: true,
      durationSec: 12,
      conceptIds: ['concept-structure', 'concept-treatment', 'concept-counter'],
      note: 'sample-first：先渲染概念预览',
      noFrameByFrameCopy: true,
    },
    warnings: ['未调用付费视觉模型：语义字段需人工核对。'],
    notes: null,
    paidCalls: false,
    remoteFetchUsed: false,
    remoteCalls: 0,
    networkUsed: false,
    generatedAt: '2026-12-17T10:00:00.000Z',
  }
  return { ...base, ...overrides }
}

function previewFixture(overrides: Partial<OpenMontageReferencePreviewState> = {}): OpenMontageReferencePreviewState {
  return {
    projectId: 'video-project-1',
    conceptId: 'concept-structure',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:01:00.000Z',
    planHash: SHA_D,
    output: {
      path: 'renders/reference-preview/preview-concept-structure.mp4',
      fileName: 'reference-preview-test-concept-structure.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 512000,
      sha256: SHA_E,
      durationSeconds: 12,
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      conceptId: 'concept-structure',
      conceptTitle: '同结构换主题',
      keyframeCount: 2,
      sourceSha256: SHA_A,
      noFrameByFrameCopy: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/reference-preview/preview-concept-structure.sources.json',
      createdAt: '2026-12-17T10:01:00.000Z',
    },
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    noFrameByFrameCopy: true,
    createdAt: '2026-12-17T10:01:00.000Z',
    updatedAt: '2026-12-17T10:01:00.000Z',
    ...overrides,
  }
}

function detailFixture(overrides: Partial<OpenMontageReferenceImportDetail> = {}): OpenMontageReferenceImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'reference',
      sourceId: 'reference:aaaaaaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotHash: SHA_A,
      title: '参考视频分析草稿',
      text: { title: '参考视频分析草稿', summary: 'brief', body: 'body', language: 'zh-CN' },
      assets: [{
        ref: 'reference-video',
        assetId: 'asset-video-1',
        kind: 'video',
        name: 'reference.mp4',
        mimeType: 'video/mp4',
        sha256: SHA_A,
        sizeBytes: 2048,
        licenseStatus: 'declared',
        license: 'CC-BY-4.0',
        attribution: '测试作者',
        referenceState: 'present',
      }],
      license: { licenseStatus: 'declared', license: 'CC-BY-4.0', attribution: '测试作者', usageNotes: '已获得作者书面授权用于本地节奏分析' },
      sourceStatus: 'available',
      capturedAt: '2026-12-17T10:00:00.000Z',
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    sourceReference: {
      state: 'available',
      sourceType: 'reference',
      sourceId: 'reference:aaaaaaaaaaaaaaaa',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    paidCalls: false,
    extraction: extractionFixture(),
    preview: null,
    previewOptions: {
      rendererAvailable: true,
      rendererReason: null,
      conceptIds: ['concept-structure', 'concept-treatment', 'concept-counter'],
      previewDurationSec: 12,
    },
    ...overrides,
  }
}

describe('ReferenceAnalysisReviewPanel', () => {
  it('renders full analysis report, real keyframe provenance, 3 concepts and gated render controls', () => {
    const html = renderToStaticMarkup(
      <ReferenceAnalysisReviewContent detail={detailFixture()} projectId="video-project-1" onPreviewChange={() => {}} />,
    )
    expect(html).toContain('data-testid="reference-paid-badge"')
    expect(html).toContain('零付费（paidCalls: false）')
    expect(html).toContain('data-testid="reference-network-badge"')
    expect(html).toContain('零网络（本地素材）')
    expect(html).toContain('data-testid="reference-no-copy-badge"')
    expect(html).toContain('仅启发借鉴 · 不承诺逐帧复制')
    expect(html).toContain('参考视频分析测试')
    expect(html).toContain('创意 brief：用参考节奏做一条新品预热短片')
    expect(html).toContain('本地视频资产')
    expect(html).toContain('授权参考片')
    expect(html).toContain('reference.mp4')
    expect(html).toContain('video/mp4')
    expect(html).toContain('2.0 KB')
    expect(html).toContain('data-testid="reference-authorization-state"')
    expect(html).toContain('已确认授权')
    expect(html).toContain('已获得作者书面授权用于本地节奏分析')
    expect(html).toContain('CC-BY-4.0')
    expect(html).toContain('测试作者')
    expect(html).toContain('否（直接读取本地资产）')
    expect(html).toContain('分析提醒（1）')
    expect(html).toContain('未调用付费视觉模型：语义字段需人工核对。')
    expect(html).toContain('640×360（16:9）')
    expect(html).toContain('6s · 30 fps')
    expect(html).toContain('视频 h264 · 音频 aac')
    expect(html).toContain('有音轨 · 有内嵌字幕')
    expect(html).toContain('data-testid="reference-shot-count"')
    expect(html).toContain('3 个（场景检测）')
    expect(html).toContain('快节奏 dynamic')
    expect(html).toContain('120 BPM')
    expect(html).toContain('实测节奏说明')
    expect(html).toContain('video-reference-analyst · local_ffprobe_ffmpeg')
    expect(html).toContain('视频内嵌字幕（FFmpeg 提取真实时间码）')
    expect(html).toContain('0.50s → 2.00s')
    expect(html).toContain('第一段字幕')
    expect(html).toContain('Second subtitle line')
    expect(html).toContain('shot-03')
    expect(html).toContain('未抽取')
    expect(html).toContain('data-testid="reference-five-aspect-note"')
    expect(html).toContain('未调用付费视觉模型，语义字段需人工核对')
    expect(html).toContain('真实关键帧与来源（2 张）')
    expect(html).toContain('src="/api/paipiange.openmontage.reference.asset?id=video-project-1&amp;name=kf-01.jpg"')
    expect(html).toContain('src="/api/paipiange.openmontage.reference.asset?id=video-project-1&amp;name=kf-02.jpg"')
    expect(html).toContain('data-testid="reference-keyframe-kf-01.jpg"')
    expect(html).toContain('时间码 00:00:01.000（1s）· 镜头 shot-01')
    expect(html).toContain('相对路径 reference/frames/kf-01.jpg')
    expect(html).toContain('data-testid="reference-contact-sheet"')
    expect(html).toContain('src="/api/paipiange.openmontage.reference.asset?id=video-project-1&amp;name=contact-sheet.jpg"')
    expect(html).toContain('联系表 contact-sheet.jpg')
    expect(html).toContain('差异化创意概念（3 个')
    expect(html).toContain('data-testid="reference-concept-concept-structure"')
    expect(html).toContain('data-testid="reference-concept-concept-treatment"')
    expect(html).toContain('data-testid="reference-concept-concept-counter"')
    expect(html).toContain('同结构换主题')
    expect(html).toContain('同节奏换视觉')
    expect(html).toContain('同主题换视角')
    expect(html).toContain('当前预览概念')
    expect(html).toContain('成本明细：CNY 0.00（paidCalls: false）')
    expect(html).toContain('声明：不承诺逐帧复制原片（noFrameByFrameCopy: true）')
    expect(html).toContain('诚实评估：</span>结构可迁移但主题需重新制作素材')
    expect(html).toContain('10–15 秒概念预览（sample-first · 12 秒）')
    expect(html).toContain('data-testid="reference-preview-approve"')
    expect(html).toContain('data-testid="reference-preview-blocked"')
    expect(html).toContain('请先核对分析报告、关键帧来源与概念，并勾选确认后再渲染')
    expect(html).toMatch(/disabled="" data-testid="reference-preview-render"/)
    expect(html).not.toContain('data-testid="reference-preview-output"')
  })

  it('explains unavailable transcript and disabled renderer with failed state error', () => {
    const extraction = extractionFixture()
    const detail: OpenMontageReferenceImportDetail = {
      ...detailFixture(),
      extraction: {
        ...extraction,
        report: {
          ...extraction.report,
          transcript: {
            status: 'not_available',
            origin: 'none',
            language: 'unknown',
            segmentCount: 0,
            segments: [],
            text: '',
            reason: '参考视频未包含可提取的内嵌字幕，也未提供转录文本；本机未配置离线 ASR，且未调用付费识别服务。',
          },
        },
      },
      previewOptions: {
        rendererAvailable: false,
        rendererReason: '本机未检测到 FFmpeg 可执行文件',
        conceptIds: ['concept-structure', 'concept-treatment', 'concept-counter'],
        previewDurationSec: 12,
      },
      preview: previewFixture({ status: 'failed', output: null, error: 'FFmpeg 渲染退出码 1' }),
    }
    const html = renderToStaticMarkup(
      <ReferenceAnalysisReviewContent detail={detail} projectId="video-project-1" onPreviewChange={() => {}} />,
    )
    expect(html).toContain('转录（不可用）')
    expect(html).toContain('data-testid="reference-transcript-unavailable"')
    expect(html).toContain('本机未配置离线 ASR，且未调用付费识别服务')
    expect(html).toContain('预览渲染不可用')
    expect(html).toContain('本机未检测到 FFmpeg 可执行文件')
    expect(html).toContain('data-testid="reference-preview-state-error"')
    expect(html).toContain('最近一次渲染失败')
    expect(html).toContain('FFmpeg 渲染退出码 1')
    expect(html).toContain('data-testid="reference-preview-status"')
    expect(html).toContain('预览状态：失败 · 概念 concept-structure')
    expect(html).not.toContain('data-testid="reference-preview-output"')
  })

  it('renders succeeded preview metadata, same-origin media/download URLs and provenance', () => {
    const html = renderToStaticMarkup(
      <ReferenceAnalysisReviewContent
        detail={{ ...detailFixture(), preview: previewFixture() }}
        projectId="video-project-1"
        onPreviewChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="reference-preview-status"')
    expect(html).toContain('预览状态：已完成 · 概念 concept-structure')
    expect(html).toContain('重新渲染概念预览')
    expect(html).toContain('data-testid="reference-preview-output"')
    expect(html).toContain('reference-preview-test-concept-structure.mp4')
    expect(html).toContain('1280×720 · 12s · 30 fps · h264/aac · 500.0 KB')
    expect(html).toContain('src="/api/paipiange.openmontage.reference.preview.media?id=video-project-1&amp;v=eeeeeeeeeeee"')
    expect(html).toContain('href="/api/paipiange.openmontage.reference.preview.media?id=video-project-1&amp;download=1&amp;v=eeeeeeeeeeee"')
    expect(html).toContain('下载 MP4')
    expect(html).toContain('renders/reference-preview/preview-concept-structure.sources.json')
    expect(html).toContain('使用真实关键帧 2 张')
    expect(html).toContain('noFrameByFrameCopy: true')
    expect(html).not.toContain('data-testid="reference-preview-error"')
  })

  it('shows network download badge state for url sources', () => {
    const extraction = extractionFixture()
    const detail = detailFixture({
      extraction: {
        ...extraction,
        source: {
          ...extraction.source,
          mode: 'url',
          url: 'https://media.example.com/authorized.mp4',
          downloaded: true,
          remoteFetchUsed: true,
          remoteCalls: 2,
          networkUsed: true,
        },
      },
    })
    const html = renderToStaticMarkup(
      <ReferenceAnalysisReviewContent detail={detail} projectId="video-project-1" onPreviewChange={() => {}} />,
    )
    expect(html).toContain('已按授权下载（2 次网络请求）')
    expect(html).toContain('授权 https 链接')
    expect(html).toContain('是（临时目录分析后清理）')
  })

  it('hides itself for non-reference projects and shows its shell for reference imports', () => {
    const nonReference = { project: { id: 'video-project-2', sourceType: 'hotspot' } } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<ReferenceAnalysisReviewPanel snapshot={nonReference} />)).toBe('')

    const reference = { project: { id: 'video-project-3', sourceType: 'reference' } } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<ReferenceAnalysisReviewPanel snapshot={reference} />)
    expect(html).toContain('data-testid="reference-analysis-review"')
    expect(html).toContain('参考视频分析')
    expect(html).toContain('data-testid="reference-analysis-local-badge"')
    expect(html).toContain('本机分析 · 零付费')
  })
})

describe('ReferenceAnalysisLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <ReferenceAnalysisLauncher
        pipelines={[{ name: 'demo-pipeline', version: '1.0.0' } as never]}
        pipelinesLoading={false}
        onImported={() => {}}
        onToast={() => {}}
      />,
    )
    expect(html).toContain('data-testid="reference-analysis-launcher-button"')
    expect(html).toContain('参考视频分析')
    expect(html).not.toContain('data-testid="reference-analysis-launcher-modal"')
  })
})
