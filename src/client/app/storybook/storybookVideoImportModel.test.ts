import { describe, expect, it } from 'vitest'
import { defaultStorybookSettings } from '../../../shared/storybook/presets'
import type { StorybookDetail, StorybookPageRecord } from '../../../shared/storybook/types'
import { getStorybookVideoImportEligibility } from './storybookVideoImportModel'

function page(pageNo: number, overrides: Partial<StorybookPageRecord> = {}): StorybookPageRecord {
  return {
    id: `page-${pageNo}`,
    bookId: 'book-1',
    pageNo,
    pageType: pageNo === 0 ? 'cover' : 'story',
    title: `第${pageNo}页`,
    text: '虚构故事正文',
    visualBrief: '虚构画面简述',
    characterIds: [],
    scene: '',
    composition: '',
    prompt: '',
    imageAssetId: `asset-${pageNo}`,
    imageRevision: 1,
    textRevision: 1,
    desiredImageVersion: 1,
    generatedCharacterVersion: 1,
    imageStatus: 'success',
    lastError: null,
    ...overrides,
  }
}

function detail(pages: StorybookPageRecord[], overrides: Partial<StorybookDetail> = {}): StorybookDetail {
  return {
    book: {
      id: 'book-1',
      title: '虚构童话书',
      settings: { ...defaultStorybookSettings },
      consent: null,
      storyBible: null,
      revision: 1,
      planRevision: 1,
      desiredPlanVersion: 1,
      confirmedPlanRevision: 1,
      createdAt: '2026-12-16T08:00:00.000Z',
      updatedAt: '2026-12-16T08:00:00.000Z',
      deletedAt: null,
    },
    character: {
      id: 'char-1',
      bookId: 'book-1',
      description: '',
      sourceAssetId: null,
      referenceAssetId: null,
      referenceVersion: 1,
      desiredVersion: 1,
      lockedAt: '2026-12-16T08:00:00.000Z',
    },
    pages,
    tasks: [],
    progress: { total: pages.length, success: pages.length, failed: 0, active: 0, stale: 0 },
    imageCapability: { supported: true, verified: true, reason: '' },
    derivedStatus: 'ready',
    ...overrides,
  }
}

describe('getStorybookVideoImportEligibility', () => {
  it('disables import when the storybook is missing, deleted or empty', () => {
    expect(getStorybookVideoImportEligibility(null)).toMatchObject({ eligible: false, pageCount: 0 })
    const deleted = detail([page(1)])
    deleted.book.deletedAt = '2026-12-16T09:00:00.000Z'
    expect(getStorybookVideoImportEligibility(deleted)).toMatchObject({ eligible: false, reason: expect.stringContaining('不存在或已删除') })
    expect(getStorybookVideoImportEligibility(detail([]))).toMatchObject({ eligible: false, reason: expect.stringContaining('还没有故事页面') })
  })

  it('disables import while illustrations are still generating', () => {
    const active = detail([page(1), page(2, { imageAssetId: null, imageStatus: 'queued' })], {
      progress: { total: 2, success: 1, failed: 0, active: 1, stale: 0 },
    })
    expect(getStorybookVideoImportEligibility(active)).toMatchObject({
      eligible: false,
      reason: expect.stringContaining('仍有页面正在生成插图'),
      pageCount: 2,
      illustratedPages: 1,
    })
    const running = detail([page(1), page(2, { imageAssetId: null, imageStatus: 'running' })], {
      progress: { total: 2, success: 1, failed: 0, active: 0, stale: 0 },
    })
    expect(getStorybookVideoImportEligibility(running).eligible).toBe(false)
  })

  it('lists pages missing usable illustrations including the cover', () => {
    const result = getStorybookVideoImportEligibility(detail([
      page(0, { pageType: 'cover', imageAssetId: null, imageStatus: 'idle' }),
      page(1),
      page(2, { imageStatus: 'failed' }),
    ]))
    expect(result).toMatchObject({ eligible: false, pageCount: 3, illustratedPages: 1, missingPageNos: [0, 2] })
    expect(result.reason).toContain('封面')
    expect(result.reason).toContain('第 2 页')
  })

  it('allows import once every page has a usable image', () => {
    expect(getStorybookVideoImportEligibility(detail([page(0, { pageType: 'cover' }), page(1), page(2)]))).toEqual({
      eligible: true,
      reason: null,
      pageCount: 3,
      illustratedPages: 3,
      missingPageNos: [],
    })
  })
})
