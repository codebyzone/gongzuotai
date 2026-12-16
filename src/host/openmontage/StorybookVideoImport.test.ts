import { describe, expect, it } from 'vitest'
import type {
  StorybookDetail,
  StorybookPageAudio,
  StorybookPageRecord,
  StorybookPageTranslation,
  StorybookRecord,
  StorybookSettings,
} from '../../shared/storybook/types'
import {
  StorybookVideoImportError,
  assertStorybookProjectReady,
  buildStorybookVideoImport,
  deterministicStorybookMotion,
  type StorybookImportAssetLookup,
} from './StorybookVideoImport'

const NOW = '2026-12-16T08:00:00.000Z'

const settings: StorybookSettings = {
  protagonistName: '小禾',
  description: '虚构故事：小禾在月光花园里找回走失的纸风筝。',
  ageBand: '3-6',
  theme: 'magical-forest',
  customTheme: '',
  style: 'watercolor',
  requestedPages: 2,
  textBackendId: '',
  textModel: '',
  imageBackendId: '',
  imageModel: '',
  consistency: 'reference',
  imageUnitPrice: null,
  pageLayout: 'portrait-4x5',
}

function page(pageNo: number, overrides: Partial<StorybookPageRecord> = {}): StorybookPageRecord {
  return {
    id: `page-id-${pageNo}`,
    bookId: 'book-1',
    pageNo,
    pageType: 'story',
    title: `第${pageNo}页标题`,
    text: `第${pageNo}页正文：小禾在月光花园里散步。`,
    visualBrief: `第${pageNo}页画面：月光下的花园。`,
    characterIds: ['hero'],
    scene: '月光花园',
    composition: '中景',
    prompt: '暖色绘本插画',
    imageAssetId: `asset-page-${pageNo}`,
    imageRevision: 1,
    textRevision: 2,
    desiredImageVersion: 1,
    generatedCharacterVersion: 1,
    imageStatus: 'success',
    lastError: null,
    ...overrides,
  }
}

function translation(pageNo: number, overrides: Partial<StorybookPageTranslation> = {}): StorybookPageTranslation {
  return {
    pageId: `page-id-${pageNo}`,
    language: 'en-US',
    sourceTextRevision: 2,
    title: `Page ${pageNo} Title`,
    text: `Page ${pageNo} body: Xiao He walks in the moonlit garden.`,
    translationRevision: 1,
    status: 'success',
    taskId: null,
    lastError: null,
    updatedAt: NOW,
    ...overrides,
  }
}

function audio(pageNo: number, language: 'zh-CN' | 'en-US', overrides: Partial<StorybookPageAudio> = {}): StorybookPageAudio {
  return {
    pageId: `page-id-${pageNo}`,
    language,
    voiceKey: 'sapi:zh',
    sourceTextRevision: language === 'zh-CN' ? 2 : 1,
    audioAssetId: `asset-audio-${language === 'zh-CN' ? 'zh' : 'en'}-${pageNo}`,
    durationMs: 2400,
    status: 'success',
    taskId: null,
    lastError: null,
    updatedAt: NOW,
    ...overrides,
  }
}

function lookup(overrides: Record<string, StorybookImportAssetLookup | null> = {}): (assetId: string) => StorybookImportAssetLookup | null {
  const base: Record<string, StorybookImportAssetLookup> = {
    'asset-page-1': {
      id: 'asset-page-1', name: '第1页插画.png', kind: 'image', mimeType: 'image/png',
      contentSha256: '1'.repeat(64), sizeBytes: 1200, deleted: false,
      privateBookId: 'book-1', privatePurpose: 'illustration', readable: true,
    },
    'asset-page-2': {
      id: 'asset-page-2', name: '第2页插画.png', kind: 'image', mimeType: 'image/png',
      contentSha256: '2'.repeat(64), sizeBytes: 1400, deleted: false,
      privateBookId: 'book-1', privatePurpose: 'illustration', readable: true,
    },
    'asset-ref': {
      id: 'asset-ref', name: '主角参考图.png', kind: 'image', mimeType: 'image/png',
      contentSha256: '3'.repeat(64), sizeBytes: 900, deleted: false,
      privateBookId: 'book-1', privatePurpose: 'reference', readable: true,
    },
    'asset-audio-zh-1': {
      id: 'asset-audio-zh-1', name: '第1页配音.wav', kind: 'file', mimeType: 'audio/wav',
      contentSha256: '4'.repeat(64), sizeBytes: 3200, deleted: false,
      privateBookId: 'book-1', privatePurpose: 'audio', readable: true,
    },
    'asset-audio-en-1': {
      id: 'asset-audio-en-1', name: '第1页英文配音.wav', kind: 'file', mimeType: 'audio/wav',
      contentSha256: '5'.repeat(64), sizeBytes: 3300, deleted: false,
      privateBookId: 'book-1', privatePurpose: 'audio', readable: true,
    },
    ...Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, value])),
  }
  return (assetId) => base[assetId] ?? null
}

function detail(overrides: Partial<StorybookDetail> = {}): StorybookDetail {
  const book: StorybookRecord = {
    id: 'book-1',
    title: '小禾的月光风筝',
    settings,
    consent: null,
    storyBible: {
      style: '水彩绘本',
      palette: ['月白', '暖金'],
      characters: [{ id: 'hero', name: '小禾', appearance: '虚构角色：戴暖黄围巾的小女孩' }],
      continuityRules: ['主角始终戴暖黄围巾'],
    },
    revision: 4,
    planRevision: 2,
    desiredPlanVersion: 0,
    confirmedPlanRevision: 2,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  }
  return {
    book,
    character: {
      id: 'char-1', bookId: 'book-1', description: '虚构角色', sourceAssetId: null,
      referenceAssetId: 'asset-ref', referenceVersion: 1, desiredVersion: 1, lockedAt: NOW,
    },
    pages: [page(1), page(2)],
    tasks: [],
    progress: { total: 2, success: 2, failed: 0, active: 0, stale: 0 },
    imageCapability: { supported: true, verified: true, reason: '' },
    derivedStatus: 'ready',
    translations: [translation(1), translation(2)],
    audio: [audio(1, 'zh-CN'), audio(1, 'en-US')],
    ...overrides,
  }
}

describe('StorybookVideoImport', () => {
  it('extracts pages, private assets, characters, bilingual state and existing audio into an immutable snapshot with zero paid calls', () => {
    const bundle = buildStorybookVideoImport(detail(), { lookupAsset: lookup() })
    expect(bundle.source).toMatchObject({
      type: 'storybook',
      id: 'book-1',
      revision: 4,
      title: '小禾的月光风筝',
      status: 'available',
      text: { title: '小禾的月光风筝', summary: settings.description, language: 'zh-CN' },
      license: { licenseStatus: 'not_declared' },
    })
    expect(bundle.source.license?.usageNotes).toContain('私有素材')
    expect(bundle.source.assets?.map((asset) => asset.ref)).toEqual([
      'page-1-image',
      'page-1-audio-zh',
      'page-1-audio-en',
      'page-2-image',
      'character-hero-reference',
    ])
    expect(bundle.source.assets?.find((asset) => asset.ref === 'page-1-image')).toMatchObject({
      assetId: 'asset-page-1',
      kind: 'image',
      mimeType: 'image/png',
      sha256: '1'.repeat(64),
      sizeBytes: 1200,
      licenseStatus: 'not_declared',
    })
    expect(bundle.source.assets?.find((asset) => asset.ref === 'character-hero-reference')).toMatchObject({
      assetId: 'asset-ref',
      kind: 'image',
      licenseStatus: 'not_declared',
    })
    const extraction = bundle.extraction
    expect(extraction).toMatchObject({
      version: '1.0',
      sourceProjectId: 'book-1',
      sourceTitle: '小禾的月光风筝',
      sourceRevision: 4,
      bookTitle: '小禾的月光风筝',
      protagonistName: '小禾',
      ageBand: '3-6',
      aspectRatio: '4:5',
      pageCount: 2,
      characterCount: 1,
      paidCalls: false,
    })
    expect(extraction.languages).toEqual({
      zh: { available: true, pageCount: 2 },
      en: { available: true, pageCount: 2, missingPages: [] },
      bilingual: { available: true, missingPages: [] },
    })
    expect(extraction.audioSummary).toEqual({ existingZhPages: 1, existingEnPages: 1 })
    expect(extraction.privateMaterial).toEqual({
      pageImages: 2,
      referenceImages: 1,
      audioAssets: 2,
      policy: 'local_only_by_default',
    })
    expect(extraction.characters).toEqual([
      {
        id: 'hero',
        name: '小禾',
        description: '虚构角色：戴暖黄围巾的小女孩',
        referenceRef: 'character-hero-reference',
        referenceAssetId: 'asset-ref',
        referenceState: 'present',
        private: true,
      },
    ])
    expect(extraction.pages[0]).toMatchObject({
      id: 'page-1',
      order: 1,
      pageNo: 1,
      title: '第1页标题',
      imageRef: 'page-1-image',
      imageAssetId: 'asset-page-1',
      imageState: 'present',
      imagePrivate: true,
      mimeType: 'image/png',
      durationSec: 2.4,
      characterNames: ['小禾'],
      translation: { state: 'available', title: 'Page 1 Title' },
      audio: {
        zh: { state: 'available', assetId: 'asset-audio-zh-1', language: 'zh-CN' },
        en: { state: 'available', assetId: 'asset-audio-en-1', language: 'en-US' },
      },
    })
    expect(extraction.pages[1].audio).toEqual({ zh: null, en: null })
    expect(extraction.pages[1].narrationEn).toContain('Page 2 body')
    expect(extraction.pages[0].motion).toEqual(deterministicStorybookMotion(0))
    expect(extraction.warnings).toEqual([])
    expect(bundle.source.text?.body).toContain('[EN] Page 1 Title. Page 1 body')
  })

  it('rejects private assets that belong to another book or have the wrong purpose', () => {
    const bundle = buildStorybookVideoImport(detail({
      pages: [
        page(1, { imageAssetId: 'asset-foreign' }),
        page(2, { imageAssetId: 'asset-wrong-purpose' }),
        page(3, { imageAssetId: 'asset-page-3' }),
      ],
      character: {
        id: 'char-1', bookId: 'book-1', description: '', sourceAssetId: null,
        referenceAssetId: 'asset-ref-wrong-purpose', referenceVersion: 1, desiredVersion: 1, lockedAt: NOW,
      },
    }), {
      lookupAsset: lookup({
        'asset-foreign': {
          id: 'asset-foreign', name: '别的书.png', kind: 'image', mimeType: 'image/png',
          contentSha256: '6'.repeat(64), sizeBytes: 1000, deleted: false,
          privateBookId: 'book-other', privatePurpose: 'illustration', readable: true,
        },
        'asset-wrong-purpose': {
          id: 'asset-wrong-purpose', name: '错用途.png', kind: 'image', mimeType: 'image/png',
          contentSha256: '7'.repeat(64), sizeBytes: 1000, deleted: false,
          privateBookId: 'book-1', privatePurpose: 'reference', readable: true,
        },
        'asset-page-3': {
          id: 'asset-page-3', name: '第3页插画.png', kind: 'image', mimeType: 'image/png',
          contentSha256: 'a'.repeat(64), sizeBytes: 1500, deleted: false,
          privateBookId: 'book-1', privatePurpose: 'illustration', readable: true,
        },
        'asset-ref-wrong-purpose': {
          id: 'asset-ref-wrong-purpose', name: '参考图错用途.png', kind: 'image', mimeType: 'image/png',
          contentSha256: '8'.repeat(64), sizeBytes: 900, deleted: false,
          privateBookId: 'book-1', privatePurpose: 'illustration', readable: true,
        },
        'asset-audio-zh-1': {
          id: 'asset-audio-zh-1', name: '别的书配音.wav', kind: 'file', mimeType: 'audio/wav',
          contentSha256: '9'.repeat(64), sizeBytes: 3000, deleted: false,
          privateBookId: 'book-other', privatePurpose: 'audio', readable: true,
        },
      }),
    })
    expect(bundle.extraction.pages.map((item) => item.imageState)).toEqual(['missing', 'missing', 'present'])
    expect(bundle.extraction.privateMaterial.pageImages).toBe(1)
    expect(bundle.extraction.characters[0].referenceState).toBe('none')
    expect(bundle.extraction.characters[0].referenceRef).toBeNull()
    expect(bundle.extraction.pages[0].audio.zh?.state).toBe('unavailable')
    expect(bundle.source.assets?.map((asset) => asset.ref)).toEqual(['page-1-audio-en', 'page-3-image'])
    expect(bundle.extraction.warnings.join('\n')).toContain('缺少可用插图素材')
    expect(bundle.extraction.warnings.join('\n')).toContain('角色参考图素材缺失或不可用')
  })

  it('marks stale translations and degraded audio as unavailable for variants without faking availability', () => {
    const bundle = buildStorybookVideoImport(detail({
      translations: [translation(1, { sourceTextRevision: 1 })],
      audio: [
        audio(1, 'zh-CN', { sourceTextRevision: 1 }),
        audio(1, 'en-US', { sourceTextRevision: 1 }),
      ],
    }), { lookupAsset: lookup() })
    expect(bundle.extraction.pages[0].translation.state).toBe('stale')
    expect(bundle.extraction.pages[1].translation.state).toBe('missing')
    expect(bundle.extraction.pages[0].narrationEn).toBeNull()
    expect(bundle.extraction.pages[0].audio.zh?.state).toBe('stale')
    expect(bundle.extraction.pages[0].audio.en?.state).toBe('unavailable')
    expect(bundle.extraction.languages.en).toEqual({ available: false, pageCount: 0, missingPages: [1, 2] })
    expect(bundle.extraction.languages.bilingual.available).toBe(false)
    expect(bundle.extraction.audioSummary).toEqual({ existingZhPages: 0, existingEnPages: 0 })
    expect(bundle.extraction.warnings.join('\n')).toContain('英文翻译')
    expect(bundle.extraction.warnings.join('\n')).toContain('本机语音合成')
  })

  it('enforces readiness preconditions', () => {
    expect(() => assertStorybookProjectReady(null)).toThrowError(StorybookVideoImportError)
    expect(() => assertStorybookProjectReady(detail({
      book: { ...detail().book, deletedAt: NOW },
    }))).toThrowError(/不存在或已删除/)
    try {
      assertStorybookProjectReady(detail({ pages: [] }))
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(StorybookVideoImportError)
      expect((error as StorybookVideoImportError).code).toBe('STORYBOOK_PROJECT_NOT_READY')
      expect((error as StorybookVideoImportError).details).toMatchObject({ reason: 'missing_pages' })
    }
    try {
      assertStorybookProjectReady(detail({
        pages: [page(1), page(2, { imageStatus: 'queued' })],
      }))
      throw new Error('expected failure')
    } catch (error) {
      expect((error as StorybookVideoImportError).details).toMatchObject({ reason: 'still_running', runningPages: [2] })
    }
    try {
      buildStorybookVideoImport(detail({
        pages: [page(1, { imageAssetId: null, imageStatus: 'idle' })],
      }), { lookupAsset: lookup() })
      throw new Error('expected failure')
    } catch (error) {
      expect(error).toBeInstanceOf(StorybookVideoImportError)
      expect((error as StorybookVideoImportError).details).toMatchObject({ reason: 'no_page_images', pageCount: 1 })
    }
  })
})
