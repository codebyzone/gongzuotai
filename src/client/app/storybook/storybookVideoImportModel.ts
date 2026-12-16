import type { StorybookDetail } from '../../../shared/storybook/types'

export interface StorybookVideoImportEligibility {
  eligible: boolean
  reason: string | null
  pageCount: number
  illustratedPages: number
  missingPageNos: number[]
}

export function getStorybookVideoImportEligibility(detail: StorybookDetail | null): StorybookVideoImportEligibility {
  if (!detail || !detail.book || detail.book.deletedAt) {
    return { eligible: false, reason: '童话书不存在或已删除，无法生成动画故事', pageCount: 0, illustratedPages: 0, missingPageNos: [] }
  }
  const pages = Array.isArray(detail.pages) ? detail.pages : []
  const ordered = [...pages].sort((a, b) => a.pageNo - b.pageNo)
  const illustratedPages = ordered.filter((page) => Boolean(page.imageAssetId) && page.imageStatus !== 'failed').length
  const missingPageNos = ordered.filter((page) => !page.imageAssetId || page.imageStatus === 'failed').map((page) => page.pageNo)
  if (ordered.length === 0) {
    return { eligible: false, reason: '还没有故事页面，请先确认主角并生成故事分镜后再生成动画故事', pageCount: 0, illustratedPages: 0, missingPageNos: [] }
  }
  const active = ordered.filter((page) => page.imageStatus === 'queued' || page.imageStatus === 'running')
  if (detail.progress.active > 0 || active.length > 0) {
    return {
      eligible: false,
      reason: '仍有页面正在生成插图，请等待当前生成完成后再生成动画故事',
      pageCount: ordered.length,
      illustratedPages,
      missingPageNos,
    }
  }
  if (missingPageNos.length > 0) {
    return {
      eligible: false,
      reason: `以下页面缺少可用插图，请先补全后再生成动画故事：${missingPageNos.map((no) => (no === 0 ? '封面' : `第 ${no} 页`)).join('、')}`,
      pageCount: ordered.length,
      illustratedPages,
      missingPageNos,
    }
  }
  return { eligible: true, reason: null, pageCount: ordered.length, illustratedPages, missingPageNos: [] }
}
