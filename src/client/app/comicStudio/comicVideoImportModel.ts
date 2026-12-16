import type { ComicProjectRecord } from '../../../shared/comic/types'

export interface ComicVideoImportEligibility {
  eligible: boolean
  reason: string
}

export function getComicVideoImportEligibility(project: ComicProjectRecord | null): ComicVideoImportEligibility {
  if (!project) {
    return { eligible: false, reason: '请先生成或打开一个漫画作品' }
  }
  if (project.deletedAt) {
    return { eligible: false, reason: '漫画作品已删除，无法生成动态漫画' }
  }
  if (project.status === 'queued' || project.status === 'running') {
    return { eligible: false, reason: '漫画作品仍在生成中，请等待当前生成完成后再生成动态漫画' }
  }
  if (project.status === 'failed' || project.status === 'cancelled') {
    return { eligible: false, reason: '漫画作品生成失败或已取消，请先修复并完成画面后再生成动态漫画' }
  }
  if (project.status !== 'completed') {
    return { eligible: false, reason: '漫画作品尚未生成完成，请等待全部分镜与画面完成后再生成动态漫画' }
  }
  const pages = project.storyboard?.pages
  if (!Array.isArray(pages) || pages.length === 0) {
    return { eligible: false, reason: '漫画作品尚未完成分镜，请先生成并确认分镜后再生成动态漫画' }
  }
  const missingPages: number[] = []
  for (const page of pages) {
    const panelIndex = Number.isInteger(page.index) ? page.index : 0
    const panel = project.panels.find((item) => item.panelIndex === panelIndex)
    if (!panel || (!panel.composedAssetId && !panel.rawAssetId)) {
      missingPages.push(panelIndex)
    }
  }
  if (missingPages.length > 0) {
    const list = missingPages.slice(0, 6).join('、')
    const suffix = missingPages.length > 6 ? ' 等' : ''
    return {
      eligible: false,
      reason: `第 ${list}${suffix} 页缺少已生成的漫画画面，请先补全后再生成动态漫画`,
    }
  }
  return { eligible: true, reason: '' }
}
