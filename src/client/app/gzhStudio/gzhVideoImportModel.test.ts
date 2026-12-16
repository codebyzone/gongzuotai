import { describe, expect, it } from 'vitest'
import type { GzhProjectDetail } from '../../../shared/gzh/types'
import { getGzhVideoImportEligibility } from './gzhVideoImportModel'

function detailFixture(overrides: Partial<GzhProjectDetail> = {}): GzhProjectDetail {
  const base = {
    id: 'gzh-project-1',
    title: '虚构文章标题',
    status: 'ready',
    article: { id: 'article-1', revision: 1, projectId: 'gzh-project-1', title: '虚构文章标题', markdown: '# 虚构文章标题\n\n正文', blocks: [], wordCount: 120, createdAt: '2026-12-16T00:00:00.000Z' },
    quality: { ruleVersion: '1.0', passed: true, hardFails: 0, warnings: 0, checks: [], issues: [], checkedAt: '2026-12-16T00:00:00.000Z' },
  } as unknown as GzhProjectDetail
  return { ...base, ...overrides }
}

describe('gzh video import eligibility', () => {
  it('allows approved articles with passed quality', () => {
    expect(getGzhVideoImportEligibility(detailFixture())).toEqual({ eligible: true, reason: '' })
  })

  it('explains each blocking reason before approval', () => {
    expect(getGzhVideoImportEligibility(detailFixture({ article: null }))).toEqual({
      eligible: false,
      reason: '文章尚未定稿，完成审核定稿后才能生成视频',
    })
    expect(getGzhVideoImportEligibility(detailFixture({ status: 'awaiting_review' }))).toEqual({
      eligible: false,
      reason: '文章尚未审核通过，仅在状态为「已就绪」时可生成视频',
    })
    expect(getGzhVideoImportEligibility(detailFixture({ quality: null }))).toEqual({
      eligible: false,
      reason: '缺少质检报告，请先完成审核定稿',
    })
    expect(getGzhVideoImportEligibility(detailFixture({ quality: { ...detailFixture().quality!, passed: false, hardFails: 2 } }))).toEqual({
      eligible: false,
      reason: '质检未通过，请先修复质检问题并重新审核定稿',
    })
  })
})
