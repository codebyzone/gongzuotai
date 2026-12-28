/**
 * 静态目录（图片提示词库、Muse 视频提示词、工具羊毛）的 Host 按需查询客户端。
 * 替代旧版把 7.3MB+ 数据集直接静态打进 `lib/client.js` 的方式。
 */

import { apiFetch } from './client'
import type { CatalogEntry, DatasetManifest as PromptDatasetManifest, PromptCollection } from '../promptLibrary/catalog'
import type { MusePromptEntry, MusePromptManifest } from '../museStudio/promptCatalog/catalog'
import type { CategoryOption, DatasetManifest as WelfareDatasetManifest, RawToolWelfareItem, ToolTab } from '../toolWelfare/catalog'

export interface PromptCatalogResponse {
  items: CatalogEntry[]
  total: number
  offset: number
  limit: number
  counts: Record<PromptCollection, number>
  categories: { label: string; count: number }[]
  manifest: PromptDatasetManifest
}

export interface MuseCatalogResponse {
  items: MusePromptEntry[]
  total: number
  offset: number
  limit: number
  categories: { label: string; count: number }[]
  manifest: MusePromptManifest
}

export interface WelfareCatalogResponse {
  items: RawToolWelfareItem[]
  total: number
  offset: number
  limit: number
  counts: Record<ToolTab, number>
  categories: CategoryOption[]
  manifest: WelfareDatasetManifest
}

export function fetchPromptCatalogPage(params: {
  collection?: 'all' | PromptCollection
  category?: string
  q?: string
  offset?: number
  limit?: number
}): Promise<PromptCatalogResponse> {
  const qs = new URLSearchParams()
  if (params.collection && params.collection !== 'all') qs.set('collection', params.collection)
  if (params.category) qs.set('category', params.category)
  if (params.q) qs.set('q', params.q)
  if (params.offset !== undefined && params.offset > 0) qs.set('offset', String(params.offset))
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch<PromptCatalogResponse>(`.catalog.prompts${suffix}`)
}

export function fetchMuseCatalogPage(params: {
  category?: string
  q?: string
  offset?: number
  limit?: number
  all?: boolean
} = {}): Promise<MuseCatalogResponse> {
  const qs = new URLSearchParams()
  if (params.category) qs.set('category', params.category)
  if (params.q) qs.set('q', params.q)
  if (params.offset !== undefined && params.offset > 0) qs.set('offset', String(params.offset))
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.all) qs.set('all', '1')
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch<MuseCatalogResponse>(`.catalog.muse${suffix}`)
}

export function fetchWelfareCatalogPage(params: {
  tab: ToolTab
  category?: string
  q?: string
  offset?: number
  limit?: number
}): Promise<WelfareCatalogResponse> {
  const qs = new URLSearchParams()
  qs.set('tab', params.tab)
  if (params.category) qs.set('category', params.category)
  if (params.q) qs.set('q', params.q)
  if (params.offset !== undefined && params.offset > 0) qs.set('offset', String(params.offset))
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  return apiFetch<WelfareCatalogResponse>(`.catalog.welfare?${qs.toString()}`)
}
