import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageGithubPromoExtraction,
  OpenMontageGithubPromoImportDetail,
  OpenMontageGithubPromoRenderState,
  OpenMontageSnapshot,
} from '../hostClient'
import { GithubPromoLauncher } from './GithubPromoLauncher'
import { GithubPromoReviewContent, GithubPromoReviewPanel } from './GithubPromoReviewPanel'

function extractionFixture(overrides: Partial<OpenMontageGithubPromoExtraction> = {}): OpenMontageGithubPromoExtraction {
  return {
    version: '1.0',
    repo: {
      repoUrl: 'https://github.com/paipiange2/gongzuotai',
      owner: 'paipiange2',
      name: 'gongzuotai',
      fullName: 'paipiange2/gongzuotai',
    },
    projectTitle: '拍片哥工作台 v0.5.3 宣传片',
    projectTitleEn: 'Paipiange Workbench',
    projectVersion: '0.5.3',
    versionSource: 'user_input',
    license: {
      licenseStatus: 'declared',
      license: 'MIT',
      attribution: '拍片哥工作台项目及截图作者',
      usageNotes: '真实截图与录屏由项目作者提供，仅用于本项目宣传片。',
      detectedFrom: 'readme',
    },
    readme: {
      sourceName: 'README.md',
      title: '拍片哥工作台',
      summaryZh: '本地内容创作与本地渲染出片工作台。',
      summaryEn: 'Local content creation workbench.',
      language: 'zh-CN',
      lineCount: 14,
      featureSection: '当前已实现',
      englishProvided: true,
    },
    visualPolicy: 'real_screenshots_or_user_recording_only',
    visualSummary: {
      screenshotCount: 2,
      recordingCount: 1,
      totalCount: 3,
      allRealAssets: true,
      aiSimulatedUiUsed: false,
    },
    visuals: [
      {
        id: 'screenshot-1',
        role: 'screenshot',
        assetId: 'asset-shot-1',
        name: 'home.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        sha256: 'a'.repeat(64),
        source: '工作台首页实拍（v0.5.3）',
        caption: '首页入口与工具导航',
        isRealScreenshot: true,
        isUserRecording: false,
        aiSimulatedUi: false,
      },
      {
        id: 'screenshot-2',
        role: 'screenshot',
        assetId: 'asset-shot-2',
        name: 'studio.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 2048,
        sha256: 'b'.repeat(64),
        source: '工作台视频工坊实拍（v0.5.3）',
        caption: '视频工坊项目列表',
        isRealScreenshot: true,
        isUserRecording: false,
        aiSimulatedUi: false,
      },
      {
        id: 'recording-1',
        role: 'screen_recording',
        assetId: 'asset-rec-1',
        name: 'studio-demo.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 4096,
        sha256: 'c'.repeat(64),
        source: '用户真实录屏（v0.5.3）',
        caption: '视频工坊操作过程',
        isRealScreenshot: false,
        isUserRecording: true,
        aiSimulatedUi: false,
      },
    ],
    features: [
      {
        id: 'feature-1',
        order: 1,
        textZh: '文章工坊：支持多模板创作',
        textEn: 'Article studio: multi-template writing',
        source: {
          line: 9,
          section: '当前已实现',
          kind: 'bullet',
          quote: '- 文章工坊：支持多模板创作',
          englishLine: 7,
          englishQuote: '- Article studio: multi-template writing',
        },
      },
      {
        id: 'feature-2',
        order: 2,
        textZh: '视频工坊：本地渲染出片',
        textEn: 'Video studio: local rendering pipeline',
        source: {
          line: 10,
          section: '当前已实现',
          kind: 'bullet',
          quote: '- 视频工坊：本地渲染出片',
          englishLine: 8,
          englishQuote: '- Video studio: local rendering pipeline',
        },
      },
    ],
    featureSource: 'readme_features_section',
    script: {
      title: '拍片哥工作台 v0.5.3 宣传片',
      titleEn: 'Paipiange Workbench',
      scenes: [
        {
          id: 'scene-intro',
          order: 1,
          kind: 'intro',
          titleZh: '拍片哥工作台 v0.5.3',
          titleEn: 'Paipiange Workbench',
          subtitleZh: 'paipiange2/gongzuotai · v0.5.3 · 许可证 MIT',
          subtitleEn: 'paipiange2/gongzuotai · v0.5.3 · License MIT',
          sourceFeatureIds: [],
          sourceQuote: null,
          visualId: 'screenshot-1',
          visualRole: 'screenshot',
          durationSec: 3,
          sourceRef: 'README.md · version 0.5.3 · license MIT',
        },
        {
          id: 'scene-feature-1',
          order: 2,
          kind: 'feature',
          titleZh: '核心功能 1',
          titleEn: 'Feature 1',
          subtitleZh: '文章工坊：支持多模板创作',
          subtitleEn: 'Article studio: multi-template writing',
          sourceFeatureIds: ['feature-1'],
          sourceQuote: '- 文章工坊：支持多模板创作',
          visualId: 'screenshot-1',
          visualRole: 'screenshot',
          durationSec: 3.2,
          sourceRef: 'README.md#L9',
        },
        {
          id: 'scene-feature-2',
          order: 3,
          kind: 'feature',
          titleZh: '核心功能 2',
          titleEn: 'Feature 2',
          subtitleZh: '视频工坊：本地渲染出片',
          subtitleEn: 'Video studio: local rendering pipeline',
          sourceFeatureIds: ['feature-2'],
          sourceQuote: '- 视频工坊：本地渲染出片',
          visualId: 'screenshot-2',
          visualRole: 'screenshot',
          durationSec: 3.2,
          sourceRef: 'README.md#L10',
        },
        {
          id: 'scene-recording',
          order: 4,
          kind: 'recording',
          titleZh: '真实界面录屏',
          titleEn: 'Real screen recording',
          subtitleZh: '视频工坊操作过程 · 用户提供真实录屏，非 AI 生成',
          subtitleEn: 'Real screen recording provided by the project author — not AI-generated UI',
          sourceFeatureIds: [],
          sourceQuote: '用户真实录屏（v0.5.3）',
          visualId: 'recording-1',
          visualRole: 'screen_recording',
          durationSec: 3.5,
          sourceRef: 'visual:recording-1 · sha256:cccccccccccc',
        },
        {
          id: 'scene-outro',
          order: 5,
          kind: 'outro',
          titleZh: '版本与许可证',
          titleEn: 'Version and License',
          subtitleZh: '版本 v0.5.3 · 许可证 MIT · https://github.com/paipiange2/gongzuotai · 未使用 AI 模拟界面',
          subtitleEn: 'Version 0.5.3 · License MIT · no AI-simulated UI',
          sourceFeatureIds: [],
          sourceQuote: null,
          visualId: 'screenshot-2',
          visualRole: 'screenshot',
          durationSec: 3.2,
          sourceRef: 'README.md · version 0.5.3 · license MIT',
        },
      ],
      totalDurationSec: 16.1,
    },
    languages: {
      zh: { available: true, missingSceneIds: [] },
      en: { available: true, missingSceneIds: [] },
      bilingual: { available: true, missingSceneIds: [] },
    },
    supportedAspectRatios: ['16:9', '9:16'],
    warnings: [],
    notes: '人工核对：README 与版本一致',
    estimatedDurationSec: 16.1,
    paidCalls: false,
    remoteFetchUsed: false,
    aiSimulatedUiUsed: false,
    ...overrides,
  }
}

function detailFixture(overrides: Partial<OpenMontageGithubPromoImportDetail> = {}): OpenMontageGithubPromoImportDetail {
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    paidCalls: false,
    sourceReference: {
      state: 'available',
      sourceType: 'github',
      sourceId: 'github:paipiange2/gongzuotai',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'github',
      sourceId: 'github:paipiange2/gongzuotai',
      sourceRevision: 1,
      snapshotHash: 'd'.repeat(64),
      title: 'paipiange2/gongzuotai 0.5.3 宣传片素材',
      text: {
        title: 'paipiange2/gongzuotai v0.5.3',
        summary: '本地内容创作与本地渲染出片工作台。',
        body: '# 拍片哥工作台',
        language: 'zh-CN',
      },
      assets: [],
      license: {
        licenseStatus: 'declared',
        license: 'MIT',
        attribution: '拍片哥工作台项目及截图作者',
        usageNotes: '真实截图与录屏由项目作者提供，仅用于本项目宣传片。',
      },
      sourceStatus: 'available',
      capturedAt: '2026-12-17T08:00:00.000Z',
      createdAt: '2026-12-17T08:00:00.000Z',
    },
    extraction: extractionFixture(),
    render: null,
    renderOptions: {
      rendererAvailable: true,
      rendererReason: null,
      aspectRatios: ['16:9', '9:16'],
      subtitleLanguages: ['zh-CN', 'en-US', 'bilingual'],
    },
    ...overrides,
  }
}

function renderFixture(overrides: Partial<OpenMontageGithubPromoRenderState> = {}): OpenMontageGithubPromoRenderState {
  return {
    projectId: 'video-project-1',
    aspectRatio: '16:9',
    subtitleLanguage: 'zh-CN',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T09:00:00.000Z',
    planHash: 'e'.repeat(64),
    sceneCount: 5,
    output: {
      path: 'renders/github-promo/promo-16x9-zh-CN.mp4',
      fileName: 'github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2048,
      sha256: 'f'.repeat(64),
      durationSeconds: 16.1,
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      aspectRatio: '16:9',
      subtitleLanguage: 'zh-CN',
      sceneCount: 5,
      featureCount: 2,
      projectVersion: '0.5.3',
      license: 'MIT',
      visualCount: 3,
      screenshotCount: 2,
      recordingCount: 1,
      realVisualsOnly: true,
      aiSimulatedUiUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/github-promo/promo-16x9-zh-CN.sources.json',
      createdAt: '2026-12-17T09:05:00.000Z',
    },
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    aiSimulatedUiUsed: false,
    createdAt: '2026-12-17T09:00:00.000Z',
    updatedAt: '2026-12-17T09:05:00.000Z',
    ...overrides,
  }
}

describe('GithubPromoReviewPanel', () => {
  it('renders README feature citations, real visual sources, script scenes and gated render controls', () => {
    const html = renderToStaticMarkup(
      <GithubPromoReviewContent detail={detailFixture()} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('拍片哥工作台 v0.5.3 宣传片')
    expect(html).toContain('Paipiange Workbench')
    expect(html).toContain('paipiange2/gongzuotai')
    expect(html).toContain('版本 v0.5.3')
    expect(html).toContain('5 个场景')
    expect(html).toContain('预计 16.1 秒')
    expect(html).toContain('真实素材 3 项（截图 2 · 录屏 1）')
    expect(html).toContain('paidCalls: false · 零网络（remoteFetchUsed: false）')
    expect(html).toContain('aiSimulatedUiUsed: false（未使用 AI 模拟 UI）')
    expect(html).toContain('https://github.com/paipiange2/gongzuotai')
    expect(html).toContain('MIT · 从 README 识别')
    expect(html).toContain('拍片哥工作台项目及截图作者')
    expect(html).toContain('README.md · 14 行 · 中文为主')
    expect(html).toContain('README 功能小节 · 2 条')
    expect(html).toContain('v1（r1）')
    expect(html).toContain('16:9 · 9:16')
    expect(html).toContain('仅真实截图或用户录屏')
    expect(html).toContain('中文 可用 · 英文 可用 · 双语 可用')
    expect(html).toContain('真实素材与授权声明')
    expect(html).toContain('真实截图与录屏由项目作者提供，仅用于本项目宣传片。')
    expect(html).toContain('备注：人工核对：README 与版本一致')
    expect(html).toContain('功能要点与 README 原文对照（2 条）')
    expect(html).toContain('#1 文章工坊：支持多模板创作')
    expect(html).toContain('README 第 9 行')
    expect(html).toContain('小节：当前已实现')
    expect(html).toContain('英文要点：Article studio: multi-template writing')
    expect(html).toContain('中文原文（L9）：- 文章工坊：支持多模板创作')
    expect(html).toContain('L7：- Article studio: multi-template writing')
    expect(html).toContain('真实素材来源（3 项）')
    expect(html).toContain('home.jpg')
    expect(html).toContain('真实截图')
    expect(html).toContain('studio-demo.mp4')
    expect(html).toContain('真实录屏')
    expect(html).toContain('工作台首页实拍（v0.5.3）')
    expect(html).toContain('首页入口与工具导航')
    expect(html).toContain('isRealScreenshot=true · isUserRecording=false · aiSimulatedUi=false')
    expect(html).toContain('isRealScreenshot=false · isUserRecording=true · aiSimulatedUi=false')
    expect(html).toContain('宣传片脚本分镜（5 个场景 · 16.1 秒）')
    expect(html).toContain('场景 #1 · 开场')
    expect(html).toContain('场景 #2 · 功能亮点')
    expect(html).toContain('场景 #4 · 实机录屏')
    expect(html).toContain('场景 #5 · 结尾')
    expect(html).toContain('README.md#L9')
    expect(html).toContain('关联功能：feature-1')
    expect(html).toContain('用户提供真实录屏，非 AI 生成')
    expect(html).toContain('版本 v0.5.3 · 许可证 MIT')
    expect(html).toContain('未使用 AI 模拟界面')
    expect(html).toContain('宣传片渲染（本机 FFmpeg · 零付费 · 零网络）')
    expect(html).toContain('data-testid="github-promo-approve"')
    expect(html).toContain('需先勾选核对确认，渲染按钮才会启用。')
    expect(html).toContain('disabled="" data-testid="github-promo-render-button"')
    expect(html).not.toContain('data-testid="github-promo-renderer-unavailable"')
    expect(html).not.toContain('data-testid="github-promo-output"')
    expect(html).toContain('本次导入未调用付费 API（paidCalls: false）、未访问远程仓库（remoteFetchUsed: false），也未使用 AI 模拟 UI')
  })

  it('disables unavailable subtitle variants and explains missing scenes', () => {
    const base = detailFixture()
    const extraction = extractionFixture()
    const detail: OpenMontageGithubPromoImportDetail = {
      ...base,
      extraction: {
        ...extraction,
        languages: {
          zh: { available: true, missingSceneIds: [] },
          en: { available: false, missingSceneIds: ['scene-feature-1', 'scene-feature-2'] },
          bilingual: { available: false, missingSceneIds: ['scene-feature-1', 'scene-feature-2'] },
        },
        warnings: ['部分功能要点缺少英文对应项，英文与双语字幕不可用。'],
      },
    }
    const html = renderToStaticMarkup(
      <GithubPromoReviewContent detail={detail} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('导入提醒（1）')
    expect(html).toContain('部分功能要点缺少英文对应项，英文与双语字幕不可用。')
    expect(html).toContain('当前不可用：以下场景缺少对应语言文本：scene-feature-1、scene-feature-2')
    expect(html).toContain('中文 可用 · 英文 缺 2 个场景 · 双语 缺 2 个场景')
    expect(html).toMatch(/data-disabled="true"/)
  })

  it('shows renderer unavailable warning and failed render details', () => {
    const base = detailFixture()
    const detail: OpenMontageGithubPromoImportDetail = {
      ...base,
      renderOptions: {
        rendererAvailable: false,
        rendererReason: '本机未检测到 FFmpeg 可执行文件',
        aspectRatios: ['16:9', '9:16'],
        subtitleLanguages: ['zh-CN', 'en-US', 'bilingual'],
      },
      render: renderFixture({
        status: 'failed',
        output: null,
        error: 'FFmpeg 渲染退出码 1',
        warnings: ['渲染失败后可修正素材后重试。'],
      }),
    }
    const html = renderToStaticMarkup(
      <GithubPromoReviewContent detail={detail} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="github-promo-renderer-unavailable"')
    expect(html).toContain('渲染服务当前不可用')
    expect(html).toContain('本机未检测到 FFmpeg 可执行文件')
    expect(html).toContain('当前状态：失败')
    expect(html).toContain('FFmpeg 渲染退出码 1')
    expect(html).toContain('渲染失败后可修正素材后重试。')
    expect(html).toContain('paidCalls: false · remoteCalls: 0 · networkUsed: false')
    expect(html).not.toContain('data-testid="github-promo-output"')
  })

  it('renders succeeded output metadata, same-origin media URLs and provenance comparison', () => {
    const html = renderToStaticMarkup(
      <GithubPromoReviewContent
        detail={{ ...detailFixture(), render: renderFixture() }}
        projectId="video-project-1"
        onRenderChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="github-promo-render-state"')
    expect(html).toContain('当前状态：已完成')
    expect(html).toContain('16:9 横屏（1280×720）')
    expect(html).toContain('中文字幕')
    expect(html).toContain('批准：是')
    expect(html).toContain('data-testid="github-promo-output"')
    expect(html).toContain('成片预览 · github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4')
    expect(html).toContain('1280×720 · 16.1 秒 · 30 fps')
    expect(html).toContain('h264 / aac')
    expect(html).toContain('5 个场景 · 2 条功能')
    expect(html).toContain('src="/api/paipiange.openmontage.github.promo.render.media?id=video-project-1&amp;v=ffffffffffff"')
    expect(html).toContain('href="/api/paipiange.openmontage.github.promo.render.media?id=video-project-1&amp;download=1&amp;v=ffffffffffff"')
    expect(html).toContain('下载 MP4 成片')
    expect(html).toContain('v0.5.3（源版本 v0.5.3）')
    expect(html).toContain('License')
    expect(html).toContain('中文字幕 · subtitlesBurnedIn: true')
    expect(html).toContain('3 项（截图 2 · 录屏 1）')
    expect(html).toContain('realVisualsOnly: true · aiSimulatedUiUsed: false')
    expect(html).toContain('renders/github-promo/promo-16x9-zh-CN.sources.json')
    expect(html).toContain('renders/github-promo/promo-16x9-zh-CN.mp4')
  })

  it('hides itself for projects that are not GitHub imports and shows the shell before the record loads', () => {
    const nonGithub = {
      project: { id: 'video-project-2', sourceType: 'hotspot' },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<GithubPromoReviewPanel snapshot={nonGithub} />)).toBe('')

    const githubSnapshot = {
      project: { id: 'video-project-3', sourceType: 'github' },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<GithubPromoReviewPanel snapshot={githubSnapshot} />)
    expect(html).toContain('data-testid="github-promo-import-review"')
    expect(html).toContain('GITHUB PROMO IMPORT')
    expect(html).toContain('GitHub 项目宣传片')
    expect(html).toContain('data-testid="github-promo-import-paid"')
    expect(html).toContain('导入零付费 · 零网络')
  })
})

describe('GithubPromoLauncher', () => {
  it('renders the launcher trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <GithubPromoLauncher
        pipelines={[{ name: 'demo-pipeline', version: '1.0.0' } as never]}
        pipelinesLoading={false}
        onImported={() => {}}
        onToast={() => {}}
      />,
    )
    expect(html).toContain('data-testid="github-promo-launcher-button"')
    expect(html).toContain('GitHub 宣传片')
    expect(html).not.toContain('data-testid="github-promo-launcher-modal"')
  })
})
