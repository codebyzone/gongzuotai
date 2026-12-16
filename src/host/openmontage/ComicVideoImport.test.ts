import { describe, expect, it } from 'vitest'
import type {
  ComicPanelRecord,
  ComicProjectRecord,
  ComicProjectSettings,
  ComicStoryboard,
  ComicStyleDefinition,
} from '../../shared/comic/types'
import {
  ComicVideoImportError,
  assertComicProjectReady,
  buildComicVideoImport,
  deterministicComicMotion,
  type ComicImportAssetLookup,
} from './ComicVideoImport'

const NOW = '2026-12-16T08:00:00.000Z'

const settings: ComicProjectSettings = {
  pageCount: 2,
  resolvedPageCount: 2,
  aspectRatio: '3:4',
  rewriteMode: 'faithful',
  dialogue: true,
  textPlacement: 'bottom',
  generateCopywriting: true,
  generateCover: true,
  characterMode: 'auto',
  platform: 'xiaohongshu',
  engine: 'online',
}

const style: ComicStyleDefinition = {
  id: 'warm-window',
  schemaVersion: 1,
  name: '暖窗手绘',
  description: '虚构画风：暖棕线条与柔和窗光。',
  category: '治愈',
  isBuiltin: true,
  colors: '暖棕、米白、墨绿',
  lines: '细线描边',
  characterProportion: '三头身',
  referenceImages: [],
  prompts: {
    positive: '暖棕色手绘漫画，柔和窗光，清晰中文对白',
    negative: '低清晰度，复杂背景',
  },
  defaults: {
    pageCount: 2,
    aspectRatio: '3:4',
    language: 'zh-CN',
    dialogue: true,
    characterConsistency: true,
    textPlacement: 'bottom',
  },
}

const storyboard: ComicStoryboard = {
  title: '虚构漫画：雨夜小摊',
  description: '虚构故事：雨中的小摊与一碗热汤。',
  tags: ['虚构', '治愈'],
  characters: [
    { id: 'c1', name: '阿青', description: '虚构角色：穿青色围裙的摊主', referenceAssetIds: ['asset-c1'] },
    { id: 'c2', name: '小满', description: '虚构角色：撑黄色雨伞的客人', referenceAssetIds: [] },
  ],
  pages: [
    {
      index: 1,
      scene: '雨夜街角的小摊',
      caption: '雨点落在棚布上。',
      dialogues: [
        { speakerId: 'c1', text: '今天的热汤刚出锅。' },
        { speakerId: 'c2', text: '正好赶上了。' },
      ],
      imagePrompt: '雨夜小摊',
      negativePrompt: '',
      characterIds: ['c1', 'c2'],
    },
    {
      index: 2,
      scene: '摊前递出热汤',
      caption: '',
      dialogues: [{ speakerId: 'narrator', text: '热气模糊了雨幕。' }],
      imagePrompt: '递汤',
      negativePrompt: '',
      characterIds: ['c1'],
    },
  ],
}

function panel(panelIndex: number, overrides: Partial<ComicPanelRecord> = {}): ComicPanelRecord {
  return {
    id: `panel-${panelIndex}`,
    projectId: 'comic-1',
    panelIndex,
    scene: storyboard.pages[panelIndex - 1]?.scene ?? '',
    caption: storyboard.pages[panelIndex - 1]?.caption ?? '',
    dialogues: storyboard.pages[panelIndex - 1]?.dialogues ?? [],
    imagePrompt: '',
    negativePrompt: '',
    characterIds: storyboard.pages[panelIndex - 1]?.characterIds ?? [],
    rawAssetId: `asset-panel-${panelIndex}`,
    composedAssetId: `asset-composed-${panelIndex}`,
    textPlacement: 'bottom',
    history: [],
    status: 'completed',
    errorCode: null,
    errorMessage: null,
    attempt: 1,
    seed: null,
    version: 2,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function comic(overrides: Partial<ComicProjectRecord> = {}): ComicProjectRecord {
  return {
    id: 'comic-1',
    creationId: null,
    title: '虚构漫画：雨夜小摊',
    description: '虚构故事简介',
    tags: ['虚构'],
    sourceBlocks: [{ id: 'b1', type: 'text', order: 1, text: '虚构故事原文' }],
    visionAnalysis: null,
    settings,
    styleSnapshot: style,
    storyboard,
    status: 'completed',
    stage: 'completed',
    stageDetail: '',
    errorCode: null,
    errorMessage: null,
    taskId: null,
    version: 3,
    panels: [panel(1), panel(2)],
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  }
}

function lookupMap(entries: Record<string, ComicImportAssetLookup | null>): (assetId: string) => ComicImportAssetLookup | null {
  return (assetId) => entries[assetId] ?? null
}

describe('ComicVideoImport', () => {
  it('extracts storyboard, characters, style and dialogue into an immutable snapshot with zero paid calls', () => {
    const bundle = buildComicVideoImport(comic(), {
      lookupAsset: lookupMap({
        'asset-c1': {
          id: 'asset-c1', name: '阿青参考图.png', mimeType: 'image/png', contentSha256: 'a'.repeat(64),
          sizeBytes: 1200, deleted: false, private: false,
        },
        'asset-composed-1': {
          id: 'asset-composed-1', name: '第1页成图.png', mimeType: 'image/png', contentSha256: 'b'.repeat(64),
          sizeBytes: 2400, deleted: false, private: false,
        },
        'asset-composed-2': {
          id: 'asset-composed-2', name: '第2页成图.png', mimeType: 'image/png', contentSha256: 'c'.repeat(64),
          sizeBytes: 2600, deleted: false, private: false,
        },
      }),
    })

    expect(bundle.source).toMatchObject({
      type: 'comic',
      id: 'comic-1',
      revision: 3,
      title: '虚构漫画：雨夜小摊',
      status: 'available',
      text: { title: '虚构漫画：雨夜小摊', summary: '虚构故事：雨中的小摊与一碗热汤。', language: 'zh-CN' },
      license: { licenseStatus: 'not_declared' },
    })
    expect(bundle.source.text?.body).toContain('## 第 1 页 · 雨夜街角的小摊')
    expect(bundle.source.text?.body).toContain('阿青：今天的热汤刚出锅。')
    expect(bundle.source.text?.body).toContain('旁白：热气模糊了雨幕。')
    expect(bundle.source.assets?.map((asset) => asset.ref)).toEqual([
      'character-c1-ref-1',
      'panel-1',
      'panel-2',
    ])
    expect(bundle.source.assets?.find((asset) => asset.ref === 'panel-1')).toMatchObject({
      assetId: 'asset-composed-1',
      mimeType: 'image/png',
      sha256: 'b'.repeat(64),
      sizeBytes: 2400,
      licenseStatus: 'not_declared',
    })

    const extraction = bundle.extraction
    expect(extraction).toMatchObject({
      version: '1.0',
      sourceProjectId: 'comic-1',
      sourceTitle: '虚构漫画：雨夜小摊',
      sourceRevision: 3,
      comicTitle: '虚构漫画：雨夜小摊',
      aspectRatio: '3:4',
      pageCount: 2,
      dialogueCount: 3,
      paidCalls: false,
    })
    expect(extraction.estimatedDurationSec).toBeGreaterThan(0)
    expect(extraction.characters).toEqual([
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
    ])
    expect(extraction.style).toMatchObject({
      id: 'warm-window',
      name: '暖窗手绘',
      category: '治愈',
      positivePrompt: '暖棕色手绘漫画，柔和窗光，清晰中文对白',
    })
    expect(extraction.shots).toHaveLength(2)
    expect(extraction.shots[0]).toMatchObject({
      id: 'shot-1',
      order: 1,
      panelIndex: 1,
      scene: '雨夜街角的小摊',
      caption: '雨点落在棚布上。',
      imageRef: 'panel-1',
      assetId: 'asset-composed-1',
      imageState: 'present',
      mimeType: 'image/png',
      characterIds: ['c1', 'c2'],
      characterNames: ['阿青', '小满'],
    })
    expect(extraction.shots[0].dialogues).toEqual([
      { speakerId: 'c1', speakerName: '阿青', text: '今天的热汤刚出锅。' },
      { speakerId: 'c2', speakerName: '小满', text: '正好赶上了。' },
    ])
    expect(extraction.shots[0].narrationText).toBe('今天的热汤刚出锅。\n正好赶上了。')
    expect(extraction.shots[1].dialogues).toEqual([
      { speakerId: 'narrator', speakerName: '旁白', text: '热气模糊了雨幕。' },
    ])
    expect(extraction.shots[1].motion).toEqual(deterministicComicMotion(1))
    expect(extraction.warnings).toContain('角色「小满」未配置参考图，动态漫画将沿用漫画页面中已绘制的角色形象。')
  })

  it('warns on missing, deleted and private references without marking them present', () => {
    const bundle = buildComicVideoImport(
      comic({
        storyboard: {
          ...storyboard,
          characters: [
            { id: 'c1', name: '阿青', description: '', referenceAssetIds: ['asset-private'] },
            { id: 'c2', name: '小满', description: '', referenceAssetIds: ['asset-deleted'] },
          ],
        },
        panels: [
          panel(1, { composedAssetId: 'asset-deleted', rawAssetId: 'asset-raw' }),
          panel(2, { composedAssetId: null, rawAssetId: 'asset-panel-2' }),
        ],
      }),
      {
        lookupAsset: lookupMap({
          'asset-private': {
            id: 'asset-private', name: '私有.png', mimeType: 'image/png', contentSha256: 'd'.repeat(64),
            sizeBytes: 10, deleted: false, private: true,
          },
          'asset-deleted': {
            id: 'asset-deleted', name: '已删.png', mimeType: 'image/png', contentSha256: 'e'.repeat(64),
            sizeBytes: 10, deleted: true, private: false,
          },
          'asset-raw': null,
          'asset-panel-2': {
            id: 'asset-panel-2', name: '第2页原图.png', mimeType: 'image/png', contentSha256: 'f'.repeat(64),
            sizeBytes: 10, deleted: false, private: false,
          },
        }),
      },
    )

    expect(bundle.extraction.characters[0].referenceState).toBe('missing')
    expect(bundle.extraction.characters[1].referenceState).toBe('missing')
    expect(bundle.extraction.shots[0].imageState).toBe('missing')
    expect(bundle.extraction.shots[1].imageState).toBe('present')
    expect(bundle.extraction.warnings.join('\n')).toContain('引用了私有素材')
    expect(bundle.extraction.warnings.join('\n')).toContain('第 1 页漫画画面素材不可用')
    expect(bundle.extraction.warnings.join('\n')).toContain('共 2 页分镜，其中 1 页缺少可用画面')
    const panel1Asset = bundle.source.assets?.find((asset) => asset.ref === 'panel-1')
    expect(panel1Asset).toBeDefined()
  })

  it('rejects unready, missing, active, failed and image-less comic projects', () => {
    expect(() => buildComicVideoImport(null)).toThrowError(ComicVideoImportError)
    expect(() => assertComicProjectReady(comic({ deletedAt: NOW }))).toThrowError(/不存在或已删除/)
    expect(() => assertComicProjectReady(comic({ storyboard: null }))).toThrowError(/尚未完成分镜/)
    expect(() => assertComicProjectReady(comic({ status: 'running' }))).toThrowError(/仍在生成中/)
    expect(() => assertComicProjectReady(comic({ status: 'failed' }))).toThrowError(/生成失败或已取消/)
    expect(() => buildComicVideoImport(comic({
      panels: [panel(1, { composedAssetId: null, rawAssetId: null }), panel(2, { composedAssetId: null, rawAssetId: null })],
    }))).toThrowError(/尚未生成任何可用漫画画面/)
    expect(() => buildComicVideoImport(comic({
      title: '   ',
      storyboard: { ...storyboard, title: '' },
    }))).toThrowError(/缺少可用标题/)
  })

  it('rejects snapshot bodies above the import limit', () => {
    const huge = '虚'.repeat(210_000)
    expect(() => buildComicVideoImport(comic({
      description: huge,
      storyboard: {
        ...storyboard,
        description: huge,
        pages: storyboard.pages.map((page) => ({ ...page, caption: huge, dialogues: [] })),
      },
    }), {
      lookupAsset: lookupMap({
        'asset-composed-1': {
          id: 'asset-composed-1', name: '第1页成图.png', mimeType: 'image/png', contentSha256: 'b'.repeat(64),
          sizeBytes: 2400, deleted: false, private: false,
        },
      }),
    })).toThrowError(/导入快照上限/)
  })
})
