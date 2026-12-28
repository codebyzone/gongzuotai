import { describe, expect, it } from 'vitest'
import type { OpenMontageGithubPromoVisualInput } from '../../shared/openmontage/githubPromo'
import {
  GithubPromoImportError,
  buildGithubPromoImport,
  type GithubPromoAssetInfo,
  type BuildGithubPromoImportInput,
} from './GithubPromoImport'

const SHOT_SHA = 'a'.repeat(64)
const SHOT2_SHA = 'b'.repeat(64)
const RECORDING_SHA = 'c'.repeat(64)

const ASSETS: Record<string, GithubPromoAssetInfo> = {
  'asset-shot-1': {
    id: 'asset-shot-1',
    name: 'home.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    contentSha256: SHOT_SHA,
    sizeBytes: 2048,
    deleted: false,
    readable: true,
    width: null,
    height: null,
  },
  'asset-shot-2': {
    id: 'asset-shot-2',
    name: 'studio.png',
    kind: 'image',
    mimeType: 'image/png',
    contentSha256: SHOT2_SHA,
    sizeBytes: 4096,
    deleted: false,
    readable: true,
    width: null,
    height: null,
  },
  'asset-recording-1': {
    id: 'asset-recording-1',
    name: 'demo.mp4',
    kind: 'file',
    mimeType: 'video/mp4',
    contentSha256: RECORDING_SHA,
    sizeBytes: 8192,
    deleted: false,
    readable: true,
    width: null,
    height: null,
  },
  'asset-gif': {
    id: 'asset-gif',
    name: 'anim.gif',
    kind: 'image',
    mimeType: 'image/gif',
    contentSha256: SHOT_SHA,
    sizeBytes: 1024,
    deleted: false,
    readable: true,
    width: null,
    height: null,
  },
  'asset-deleted': {
    id: 'asset-deleted',
    name: 'old.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    contentSha256: SHOT_SHA,
    sizeBytes: 1024,
    deleted: true,
    readable: false,
    width: null,
    height: null,
  },
  'asset-unreadable': {
    id: 'asset-unreadable',
    name: 'broken.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    contentSha256: SHOT_SHA,
    sizeBytes: 1024,
    deleted: false,
    readable: false,
    width: null,
    height: null,
  },
  'asset-no-hash': {
    id: 'asset-no-hash',
    name: 'nohash.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    contentSha256: null,
    sizeBytes: 1024,
    deleted: false,
    readable: true,
    width: null,
    height: null,
  },
}

const ZH_README = [
  '# 拍片哥工作台',
  '',
  '本地内容创作工作台，支持文章、图片与视频生成。',
  '',
  '![license](https://img.shields.io/badge/license-MIT-blue.svg)',
  '',
  '## 当前已实现',
  '',
  '- 文章工坊：支持多模板文章创作与导出',
  '- 图片工坊：支持文生图与图生图',
  '- 视频工坊：本地渲染宣传片与字幕',
  '',
  '## 许可证',
  '',
  'MIT License',
].join('\n')

const EN_README = [
  '# Paipiange Workbench',
  '',
  'Local content creation workbench for articles, images and videos.',
  '',
  '## Features',
  '',
  '- Article studio: multi-template writing and export',
  '- Image studio: text-to-image and image-to-image',
  '- Video studio: local promo render with subtitles',
].join('\n')

const OPTIONS = { lookupAsset: (id: string) => ASSETS[id] ?? null }

function baseInput(overrides: Partial<BuildGithubPromoImportInput> = {}): BuildGithubPromoImportInput {
  return {
    repoUrl: 'https://github.com/paipiange2/gongzuotai',
    version: '0.5.3',
    readme: ZH_README,
    screenshots: [{ assetId: 'asset-shot-1', source: '工作台首页实拍（v0.5.3）', caption: '首页导航' }],
    ...overrides,
  }
}

function expectImportError(fn: () => unknown, code: string): GithubPromoImportError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(GithubPromoImportError)
    const error = cause as GithubPromoImportError
    expect(error.code).toBe(code)
    return error
  }
  throw new Error(`expected GithubPromoImportError(${code}) but call succeeded`)
}

describe('buildGithubPromoImport', () => {
  it('parses README features with source lines, bilingual pairing, license and real screenshot source', () => {
    const { source, extraction } = buildGithubPromoImport(
      baseInput({ readmeEn: EN_README, licenseAttribution: 'Copyright (c) 2026 拍片哥' }),
      OPTIONS,
    )

    expect(extraction).toMatchObject({
      version: '1.0',
      repo: {
        repoUrl: 'https://github.com/paipiange2/gongzuotai',
        owner: 'paipiange2',
        name: 'gongzuotai',
        fullName: 'paipiange2/gongzuotai',
      },
      projectTitle: '拍片哥工作台',
      projectTitleEn: 'Paipiange Workbench',
      projectVersion: '0.5.3',
      versionSource: 'user_input',
      featureSource: 'readme_features_section',
      visualPolicy: 'real_screenshots_or_user_recording_only',
      paidCalls: false,
      remoteFetchUsed: false,
      aiSimulatedUiUsed: false,
    })
    expect(extraction.license).toMatchObject({
      licenseStatus: 'declared',
      license: 'MIT',
      attribution: 'Copyright (c) 2026 拍片哥',
      detectedFrom: 'readme',
    })
    expect(extraction.readme).toMatchObject({
      sourceName: 'README.md',
      title: '拍片哥工作台',
      language: 'zh-CN',
      featureSection: '当前已实现',
      englishProvided: true,
      lineCount: 15,
    })
    expect(extraction.readme.summaryZh).toContain('本地内容创作工作台')
    expect(extraction.features).toHaveLength(3)
    expect(extraction.features[0]).toMatchObject({
      id: 'feature-1',
      order: 1,
      textZh: '文章工坊：支持多模板文章创作与导出',
      textEn: 'Article studio: multi-template writing and export',
      source: {
        line: 9,
        section: '当前已实现',
        kind: 'bullet',
        quote: '文章工坊：支持多模板文章创作与导出',
        englishLine: 7,
        englishQuote: 'Article studio: multi-template writing and export',
      },
    })
    expect(extraction.features[2].source).toMatchObject({
      line: 11,
      englishLine: 9,
    })

    expect(extraction.visualSummary).toEqual({
      screenshotCount: 1,
      recordingCount: 0,
      totalCount: 1,
      allRealAssets: true,
      aiSimulatedUiUsed: false,
    })
    expect(extraction.visuals[0]).toMatchObject({
      id: 'screenshot-1',
      role: 'screenshot',
      assetId: 'asset-shot-1',
      name: 'home.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 2048,
      sha256: SHOT_SHA,
      source: '工作台首页实拍（v0.5.3）',
      caption: '首页导航',
      isRealScreenshot: true,
      isUserRecording: false,
      aiSimulatedUi: false,
    })

    expect(extraction.script.scenes.map((scene) => scene.kind)).toEqual(['intro', 'feature', 'feature', 'feature', 'outro'])
    expect(extraction.script.scenes[0]).toMatchObject({
      id: 'scene-intro',
      kind: 'intro',
      visualId: 'screenshot-1',
      visualRole: 'screenshot',
      durationSec: 3,
      sourceFeatureIds: [],
    })
    expect(extraction.script.scenes[1]).toMatchObject({
      id: 'scene-feature-1',
      kind: 'feature',
      subtitleZh: '文章工坊：支持多模板文章创作与导出',
      subtitleEn: 'Article studio: multi-template writing and export',
      sourceFeatureIds: ['feature-1'],
      sourceQuote: '文章工坊：支持多模板文章创作与导出',
      sourceRef: 'README.md#L9',
      visualId: 'screenshot-1',
    })
    expect(extraction.script.scenes[4]).toMatchObject({
      id: 'scene-outro',
      kind: 'outro',
      visualId: 'screenshot-1',
    })
    expect(extraction.script.totalDurationSec).toBe(15.8)
    expect(extraction.estimatedDurationSec).toBe(15.8)
    expect(extraction.languages).toEqual({
      zh: { available: true, missingSceneIds: [] },
      en: { available: true, missingSceneIds: [] },
      bilingual: { available: true, missingSceneIds: [] },
    })
    expect(extraction.supportedAspectRatios).toEqual(['16:9', '9:16'])
    expect(extraction.warnings.join('\n')).toContain('未上传真实录屏')

    expect(source).toMatchObject({
      type: 'github',
      id: 'github:paipiange2/gongzuotai',
      revision: 1,
      status: 'available',
      license: {
        licenseStatus: 'declared',
        license: 'MIT',
        attribution: 'Copyright (c) 2026 拍片哥',
      },
    })
    expect(source.capturedAt).toBeUndefined()
    expect(source.text?.language).toBe('zh-CN')
    expect(source.text?.body).toContain('## 当前已实现')
    expect(source.assets).toHaveLength(1)
    expect(source.assets?.[0]).toMatchObject({
      ref: 'screenshot-1',
      assetId: 'asset-shot-1',
      kind: 'image',
      mimeType: 'image/jpeg',
      sha256: SHOT_SHA,
      sizeBytes: 2048,
      licenseStatus: 'declared',
      license: 'MIT',
      attribution: 'Copyright (c) 2026 拍片哥',
    })
  })

  it('marks English and bilingual subtitles unavailable when English feature points are missing', () => {
    const { extraction, source } = buildGithubPromoImport(baseInput(), OPTIONS)

    expect(extraction.languages.zh.available).toBe(true)
    expect(extraction.languages.en).toEqual({
      available: false,
      missingSceneIds: ['scene-feature-1', 'scene-feature-2', 'scene-feature-3'],
    })
    expect(extraction.languages.bilingual).toEqual({
      available: false,
      missingSceneIds: ['scene-feature-1', 'scene-feature-2', 'scene-feature-3'],
    })
    expect(extraction.features.every((feature) => feature.textZh !== null && feature.textEn === null)).toBe(true)
    expect(extraction.projectTitleEn).toBe('paipiange2/gongzuotai')
    expect(extraction.warnings.join('\n')).toContain('英文与双语字幕版本不可用')
    expect(source.text?.language).toBe('zh-CN')
  })

  it('marks Chinese and bilingual subtitles unavailable for an English-only README', () => {
    const { extraction } = buildGithubPromoImport(
      baseInput({
        readme: EN_README,
        screenshots: [{ assetId: 'asset-shot-1' }],
      }),
      OPTIONS,
    )

    expect(extraction.readme.language).toBe('en-US')
    expect(extraction.features).toHaveLength(3)
    expect(extraction.features.every((feature) => feature.textEn !== null && feature.textZh === null)).toBe(true)
    expect(extraction.languages.en.available).toBe(true)
    expect(extraction.languages.zh).toEqual({
      available: false,
      missingSceneIds: ['scene-feature-1', 'scene-feature-2', 'scene-feature-3'],
    })
    expect(extraction.languages.bilingual.available).toBe(false)
    expect(extraction.warnings.join('\n')).toContain('仅英文版本可渲染')
    expect(extraction.projectTitle).toBe('gongzuotai v0.5.3 宣传片（paipiange2/gongzuotai）')
  })

  it('rejects malformed repo URLs and versions', () => {
    for (const repoUrl of ['', 'https://gitlab.com/a/b', 'http://github.com/a/b', 'https://github.com/a', 'https://github.com/a/b/tree/main', 'https://github.com/../b']) {
      const error = expectImportError(() => buildGithubPromoImport(baseInput({ repoUrl }), OPTIONS), 'GITHUB_PROMO_INVALID')
      expect(error.message).toContain('repoUrl')
    }
    for (const version of ['', 'v 1', '1.0 beta', '-1.0', 'a'.repeat(65)]) {
      const error = expectImportError(() => buildGithubPromoImport(baseInput({ version }), OPTIONS), 'GITHUB_PROMO_INVALID')
      expect(error.message).toContain('version')
    }
    const normalized = buildGithubPromoImport(
      baseInput({ repoUrl: 'https://github.com/Owner/Repo.git/', version: '0.5.3+build.1' }),
      OPTIONS,
    )
    expect(normalized.extraction.repo).toMatchObject({
      repoUrl: 'https://github.com/Owner/Repo',
      owner: 'Owner',
      name: 'Repo',
      fullName: 'Owner/Repo',
    })
    expect(normalized.extraction.projectVersion).toBe('0.5.3+build.1')
  })

  it('detects explicit license, README license declarations and undeclared licenses', () => {
    const explicit = buildGithubPromoImport(
      baseInput({ license: 'Apache-2.0', licenseAttribution: 'Example Org' }),
      OPTIONS,
    ).extraction.license
    expect(explicit).toMatchObject({
      licenseStatus: 'declared',
      license: 'Apache-2.0',
      attribution: 'Example Org',
      detectedFrom: 'input',
    })

    const direct = buildGithubPromoImport(
      baseInput({
        readme: ['# Tool', '', '本地测试工具合集，用于验证许可证识别。', '', '## 功能', '', '- 功能一：本地测试条目', '', 'License: Apache-2.0'].join('\n'),
      }),
      OPTIONS,
    ).extraction.license
    expect(direct).toMatchObject({
      licenseStatus: 'declared',
      license: 'Apache-2.0',
      detectedFrom: 'readme',
    })

    const undeclared = buildGithubPromoImport(
      baseInput({
        readme: ['# Tool', '', '本地测试工具合集，用于验证未声明许可证。', '', '## 功能', '', '- 功能一：本地测试条目'].join('\n'),
      }),
      OPTIONS,
    )
    expect(undeclared.extraction.license).toMatchObject({
      licenseStatus: 'not_declared',
      license: null,
      detectedFrom: 'not_found',
    })
    expect(undeclared.extraction.warnings.join('\n')).toContain('未识别到许可证')
    expect(undeclared.source.license).toMatchObject({
      licenseStatus: 'not_declared',
      attribution: 'https://github.com/paipiange2/gongzuotai',
    })
    expect(undeclared.source.license?.license).toBeUndefined()
  })

  it('falls back to README list items, caps features at four and refuses to invent features', () => {
    const fallbackReadme = [
      '# 本地工具',
      '',
      '一个用于测试回退提取的本地工具。',
      '',
      '## 安装',
      '',
      '- 功能一：用于测试回退提取',
      '- 功能二：用于测试回退提取',
      '- 功能三：用于测试回退提取',
      '- 功能四：用于测试回退提取',
      '- 功能五：不应入片',
      '- 功能六：不应入片',
    ].join('\n')
    const { extraction } = buildGithubPromoImport(baseInput({ readme: fallbackReadme }), OPTIONS)
    expect(extraction.featureSource).toBe('readme_list_fallback')
    expect(extraction.readme.featureSection).toBeNull()
    expect(extraction.features).toHaveLength(4)
    expect(extraction.features[0].source).toMatchObject({ line: 7, section: '安装', kind: 'bullet' })
    expect(extraction.features[3].source.line).toBe(10)
    expect(extraction.warnings.join('\n')).toContain('未找到明确的功能小节')
    expect(extraction.warnings.join('\n')).toContain('仅提取前 4 条')

    const noFeatures = [
      '# Demo Project',
      '',
      'This README has only a paragraph and a code fence.',
      '',
      '```md',
      '- 代码块里的列表不应该被当作功能',
      '```',
    ].join('\n')
    expectImportError(() => buildGithubPromoImport(baseInput({ readme: noFeatures }), OPTIONS), 'GITHUB_PROMO_INVALID')

    expectImportError(() => buildGithubPromoImport(baseInput({ readme: '   ' }), OPTIONS), 'GITHUB_PROMO_INVALID')
    expectImportError(
      () => buildGithubPromoImport(baseInput({ readme: 'x'.repeat(200_001) }), OPTIONS),
      'GITHUB_PROMO_INVALID',
    )
  })

  it('requires at least one real visual and supports recording-only imports', () => {
    const noVisual = expectImportError(
      () => buildGithubPromoImport(baseInput({ screenshots: [] }), OPTIONS),
      'GITHUB_PROMO_VISUAL_REQUIRED',
    )
    expect(noVisual.message).toContain('真实截图')
    expect(noVisual.message).toContain('真实录屏')

    const { extraction, source } = buildGithubPromoImport(
      baseInput({
        screenshots: [],
        recording: { assetId: 'asset-recording-1', source: '本机实机操作录屏', caption: '从首页进入视频工坊' },
      }),
      OPTIONS,
    )
    expect(extraction.visualSummary).toEqual({
      screenshotCount: 0,
      recordingCount: 1,
      totalCount: 1,
      allRealAssets: true,
      aiSimulatedUiUsed: false,
    })
    expect(extraction.visuals[0]).toMatchObject({
      id: 'recording-1',
      role: 'screen_recording',
      assetId: 'asset-recording-1',
      mimeType: 'video/mp4',
      isRealScreenshot: false,
      isUserRecording: true,
      aiSimulatedUi: false,
    })
    expect(extraction.script.scenes.map((scene) => scene.kind)).toEqual(['intro', 'feature', 'feature', 'feature', 'recording', 'outro'])
    const recordingScene = extraction.script.scenes.find((scene) => scene.kind === 'recording')
    expect(recordingScene).toMatchObject({
      id: 'scene-recording',
      visualId: 'recording-1',
      visualRole: 'screen_recording',
      durationSec: 3.5,
      sourceRef: `visual:recording-1 · sha256:${RECORDING_SHA.slice(0, 12)}`,
    })
    expect(recordingScene?.subtitleZh).toContain('非 AI 生成')
    expect(extraction.warnings.join('\n')).toContain('未上传真实截图')
    expect(source.assets?.[0]).toMatchObject({ ref: 'recording-1', kind: 'video', assetId: 'asset-recording-1' })
  })

  it('validates real asset ownership, MIME types, duplicates and visual input shape', () => {
    const cases: Array<[BuildGithubPromoImportInput, string]> = [
      [baseInput({ screenshots: [{ assetId: 'missing-asset' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [{ assetId: 'asset-deleted' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [{ assetId: 'asset-unreadable' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [{ assetId: 'asset-no-hash' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [{ assetId: 'asset-gif' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [{ assetId: 'asset-recording-1' }] }), 'GITHUB_PROMO_ASSET_INVALID'],
      [baseInput({ screenshots: [], recording: { assetId: 'asset-shot-1' } }), 'GITHUB_PROMO_ASSET_INVALID'],
      [
        baseInput({ screenshots: [{ assetId: 'asset-shot-1' }, { assetId: 'asset-shot-1' }] }),
        'GITHUB_PROMO_ASSET_INVALID',
      ],
      [
        baseInput({
          screenshots: [{ assetId: 'asset-shot-1' }],
          recording: { assetId: 'asset-shot-1' },
        }),
        'GITHUB_PROMO_ASSET_INVALID',
      ],
      [
        baseInput({
          screenshots: Array.from({ length: 9 }, (_, index) => ({ assetId: `asset-${index}` })),
        }),
        'GITHUB_PROMO_INVALID',
      ],
      [
        baseInput({
          screenshots: [{ assetId: 'asset-shot-1', extra: true } as unknown as OpenMontageGithubPromoVisualInput],
        }),
        'GITHUB_PROMO_INVALID',
      ],
      [
        baseInput({
          screenshots: [{ assetId: '' }],
        }),
        'GITHUB_PROMO_ASSET_INVALID',
      ],
    ]
    for (const [input, code] of cases) {
      expectImportError(() => buildGithubPromoImport(input, OPTIONS), code)
    }

    const captured = buildGithubPromoImport(
      baseInput({
        readmeSourceName: 'docs/README.zh-CN.md',
        title: '自定义宣传片标题',
        notes: '版本与 README v0.5.3 对齐',
        capturedAt: '2026-12-17T08:00:00.000Z',
        screenshots: [{ assetId: 'asset-shot-1' }, { assetId: 'asset-shot-2' }],
      }),
      OPTIONS,
    )
    expect(captured.extraction.projectTitle).toBe('自定义宣传片标题')
    expect(captured.extraction.readme.sourceName).toBe('docs/README.zh-CN.md')
    expect(captured.extraction.features[0].source.quote).toBe('文章工坊：支持多模板文章创作与导出')
    expect(captured.extraction.notes).toBe('版本与 README v0.5.3 对齐')
    expect(captured.extraction.script.scenes[1].sourceRef).toBe('docs/README.zh-CN.md#L9')
    expect(captured.extraction.script.scenes[2].visualId).toBe('screenshot-2')
    expect(captured.source.capturedAt).toBe('2026-12-17T08:00:00.000Z')
    // Same input without capturedAt stays deterministic for snapshot hashing.
    const a = buildGithubPromoImport(baseInput(), OPTIONS)
    const b = buildGithubPromoImport(baseInput(), OPTIONS)
    expect(a.extraction).toEqual(b.extraction)
    expect(a.source).toEqual(b.source)
  })
})
