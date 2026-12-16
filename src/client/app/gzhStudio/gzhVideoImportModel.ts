import type { GzhProjectDetail } from '../../../shared/gzh/types'

export interface GzhVideoImportEligibility {
  eligible: boolean
  reason: string
}

export function getGzhVideoImportEligibility(detail: GzhProjectDetail): GzhVideoImportEligibility {
  if (!detail.article) {
    return { eligible: false, reason: '文章尚未定稿，完成审核定稿后才能生成视频' }
  }
  if (detail.status !== 'ready') {
    return { eligible: false, reason: '文章尚未审核通过，仅在状态为「已就绪」时可生成视频' }
  }
  if (!detail.quality) {
    return { eligible: false, reason: '缺少质检报告，请先完成审核定稿' }
  }
  if (detail.quality.passed !== true) {
    return { eligible: false, reason: '质检未通过，请先修复质检问题并重新审核定稿' }
  }
  return { eligible: true, reason: '' }
}
