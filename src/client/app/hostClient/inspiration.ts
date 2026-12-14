/**
 * 灵感收藏（存为灵感）Host API 客户端。
 */

import type { SaveInspirationInput, SavedInspiration } from '../../../shared/hotspot/types'
import { apiFetch } from './client'

export type { SavedInspiration, SaveInspirationInput, InspirationSourcePlatform } from '../../../shared/hotspot/types'

export interface SavedInspirationListResult {
  items: SavedInspiration[]
  total: number
}

/** 存为灵感：同 sourceUrl 重复保存返回原记录并标记 reused。 */
export async function addSavedInspiration(input: SaveInspirationInput): Promise<{ inspiration: SavedInspiration; reused: boolean }> {
  return apiFetch<{ inspiration: SavedInspiration; reused: boolean }>('.inspiration.add', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function listSavedInspirations(params?: { limit?: number; offset?: number }): Promise<SavedInspirationListResult> {
  const qs = new URLSearchParams()
  if (params?.limit) qs.set('limit', String(params.limit))
  if (params?.offset) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetch<SavedInspirationListResult>(`.inspiration.list${suffix}`)
}

export async function deleteSavedInspiration(id: string): Promise<boolean> {
  const data = await apiFetch<{ ok: boolean }>('.inspiration.delete', {
    method: 'POST',
    body: JSON.stringify({ id }),
  })
  return data.ok
}
