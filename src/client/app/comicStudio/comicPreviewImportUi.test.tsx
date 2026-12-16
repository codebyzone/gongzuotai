import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ComicPanelRecord, ComicProjectRecord } from '../../../shared/comic/types'
import { ComicPreview } from './ComicPreview'

function panel(panelIndex: number): ComicPanelRecord {
  return {
    id: `panel-${panelIndex}`,
    projectId: 'comic-1',
    panelIndex,
    scene: '虚构场景',
    caption: '',
    dialogues: [],
    imagePrompt: '',
    negativePrompt: '',
    characterIds: [],
    rawAssetId: `raw-${panelIndex}`,
    composedAssetId: `composed-${panelIndex}`,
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
      pageCount: 1,
      resolvedPageCount: 1,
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
      defaults: { pageCount: 1, aspectRatio: '3:4', language: 'zh-CN', dialogue: true, characterConsistency: true },
    },
    storyboard: {
      title: '虚构漫画',
      description: '',
      tags: [],
      characters: [],
      pages: [{ index: 1, scene: '虚构场景', caption: '', dialogues: [], imagePrompt: '', negativePrompt: '', characterIds: [] }],
    },
    status: 'completed',
    stage: 'completed',
    stageDetail: '',
    errorCode: null,
    errorMessage: null,
    taskId: null,
    version: 2,
    panels: [panel(1)],
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
    deletedAt: null,
    ...overrides,
  }
}

describe('ComicPreview video import entry', () => {
  it('shows an enabled dynamic comic action for completed comics', () => {
    const html = renderToStaticMarkup(
      <ComicPreview
        project={project()}
        onProjectChange={() => {}}
        onEditPanel={() => {}}
        onToast={() => {}}
        onVideoCreated={() => {}}
      />,
    )
    expect(html).toContain('data-testid="comic-video-import-card"')
    expect(html).toContain('生成动态漫画')
    expect(html).toContain('确认方案后才开始渲染，不修改原漫画')
    expect(html).toMatch(/data-testid="comic-video-import-card"[\s\S]*?<button[^>]*class="pa-comic__btn pa-comic__btn--primary"[^>]*>/)
    const card = html.slice(html.indexOf('data-testid="comic-video-import-card"'))
    const button = card.slice(card.indexOf('<button'), card.indexOf('</button>'))
    expect(button).not.toContain('disabled')
  })

  it('disables the action and explains why unfinished comics cannot be imported', () => {
    const html = renderToStaticMarkup(
      <ComicPreview
        project={project({ status: 'running', stage: 'generating' })}
        onProjectChange={() => {}}
        onEditPanel={() => {}}
        onToast={() => {}}
      />,
    )
    expect(html).toContain('暂不可用：漫画作品仍在生成中，请等待当前生成完成后再生成动态漫画。')
    const card = html.slice(html.indexOf('data-testid="comic-video-import-card"'))
    const button = card.slice(card.indexOf('<button'), card.indexOf('</button>'))
    expect(button).toContain('disabled')
  })
})
