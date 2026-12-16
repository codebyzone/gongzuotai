import { describe, expect, it } from 'vitest'
import type { ComicPanelRecord, ComicProjectRecord } from '../../../shared/comic/types'
import { getComicVideoImportEligibility } from './comicVideoImportModel'

function panel(panelIndex: number, overrides: Partial<ComicPanelRecord> = {}): ComicPanelRecord {
  return {
    id: `panel-${panelIndex}`,
    projectId: 'comic-1',
    panelIndex,
    scene: '',
    caption: '',
    dialogues: [],
    imagePrompt: '',
    negativePrompt: '',
    characterIds: [],
    rawAssetId: `raw-${panelIndex}`,
    composedAssetId: null,
    textPlacement: 'bottom',
    history: [],
    status: 'completed',
    errorCode: null,
    errorMessage: null,
    attempt: 1,
    seed: null,
    version: 2,
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
    ...overrides,
  }
}

function project(overrides: Partial<ComicProjectRecord> = {}): ComicProjectRecord {
  return {
    id: 'comic-1',
    creationId: null,
    title: '虚构漫画',
    description: '',
    tags: [],
    sourceBlocks: [],
    visionAnalysis: null,
    settings: {
      pageCount: 2,
      resolvedPageCount: 2,
      aspectRatio: '3:4',
      rewriteMode: 'faithful',
      dialogue: true,
      textPlacement: 'bottom',
      generateCopywriting: false,
      generateCover: false,
      characterMode: 'auto',
      platform: 'xiaohongshu',
      engine: 'online',
    },
    styleSnapshot: {
      id: 'style',
      schemaVersion: 1,
      name: '虚构画风',
      description: '',
      category: '',
      isBuiltin: true,
      referenceImages: [],
      prompts: { positive: '', negative: '' },
      defaults: { pageCount: 2, aspectRatio: '3:4', language: 'zh-CN', dialogue: true, characterConsistency: true },
    },
    storyboard: {
      title: '虚构漫画',
      description: '',
      tags: [],
      characters: [],
      pages: [
        { index: 1, scene: '第一页', caption: '', dialogues: [], imagePrompt: '', negativePrompt: '', characterIds: [] },
        { index: 2, scene: '第二页', caption: '', dialogues: [], imagePrompt: '', negativePrompt: '', characterIds: [] },
      ],
    },
    status: 'completed',
    stage: 'completed',
    stageDetail: '',
    errorCode: null,
    errorMessage: null,
    taskId: null,
    version: 2,
    panels: [panel(1), panel(2)],
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

describe('getComicVideoImportEligibility', () => {
  it('allows completed comics whose storyboard pages all have generated images', () => {
    expect(getComicVideoImportEligibility(project())).toEqual({ eligible: true, reason: '' })
    const composed = getComicVideoImportEligibility(project({
      panels: [panel(1, { rawAssetId: null, composedAssetId: 'composed-1' }), panel(2, { rawAssetId: null, composedAssetId: 'composed-2' })],
    }))
    expect(composed.eligible).toBe(true)
  })

  it('explains why missing, deleted, running, failed or incomplete comics are unavailable', () => {
    expect(getComicVideoImportEligibility(null)).toMatchObject({ eligible: false, reason: expect.stringContaining('请先生成') })
    expect(getComicVideoImportEligibility(project({ deletedAt: '2026-12-16T08:00:00.000Z' }))).toMatchObject({ eligible: false, reason: expect.stringContaining('已删除') })
    expect(getComicVideoImportEligibility(project({ status: 'running' }))).toMatchObject({ eligible: false, reason: expect.stringContaining('仍在生成中') })
    expect(getComicVideoImportEligibility(project({ status: 'failed' }))).toMatchObject({ eligible: false, reason: expect.stringContaining('生成失败或已取消') })
    expect(getComicVideoImportEligibility(project({ status: 'paused' }))).toMatchObject({ eligible: false, reason: expect.stringContaining('尚未生成完成') })
    expect(getComicVideoImportEligibility(project({ storyboard: null }))).toMatchObject({ eligible: false, reason: expect.stringContaining('尚未完成分镜') })
    expect(getComicVideoImportEligibility(project({
      storyboard: { ...project().storyboard!, pages: [] },
    }))).toMatchObject({ eligible: false, reason: expect.stringContaining('尚未完成分镜') })
  })

  it('blocks when any storyboard page lacks a generated image', () => {
    const missingOne = getComicVideoImportEligibility(project({
      panels: [panel(1), panel(2, { rawAssetId: null, composedAssetId: null })],
    }))
    expect(missingOne.eligible).toBe(false)
    expect(missingOne.reason).toContain('第 2 页缺少已生成的漫画画面')

    const missingNoPanel = getComicVideoImportEligibility(project({ panels: [panel(1)] }))
    expect(missingNoPanel.eligible).toBe(false)
    expect(missingNoPanel.reason).toContain('第 2 页缺少已生成的漫画画面')
  })
})
