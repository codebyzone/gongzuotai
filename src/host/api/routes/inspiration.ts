/**
 * 灵感收藏（存为灵感）HTTP 路由。
 *
 * - add 幂等：同 sourceUrl 重复保存返回原记录并标记 reused；
 * - 所有字段在 Host 侧截断校验，错误文本不泄露存储细节。
 */

import { error, json, type ApiDeps, type RegisterRoute } from './shared'
import type { SaveInspirationInput } from '../../../shared/hotspot/types'

const SOURCE_PLATFORMS = ['gzh', 'xhs', 'hotspot'] as const

export function registerInspirationSaveRoutes(deps: ApiDeps, register: RegisterRoute) {
  const { savedInspirations } = deps

  const bodyOf = async (request: Request): Promise<Record<string, unknown>> => {
    const body = await request.json().catch(() => null)
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  }

  register('/api/paipiange.inspiration.add', ['POST'], async (request) => {
    const body = await bodyOf(request)
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : ''
    if (!title) return error('灵感标题不能为空', 400)
    const sourcePlatform = typeof body.sourcePlatform === 'string' ? body.sourcePlatform : ''
    if (!SOURCE_PLATFORMS.includes(sourcePlatform as never)) return error('灵感来源平台无效', 400)
    const input: SaveInspirationInput = {
      title,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      author: typeof body.author === 'string' ? body.author : undefined,
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
      sourcePlatform: sourcePlatform as SaveInspirationInput['sourcePlatform'],
      sourceLabel: typeof body.sourceLabel === 'string' ? body.sourceLabel : undefined,
      coverUrl: typeof body.coverUrl === 'string' ? body.coverUrl : undefined,
    }
    try {
      const { inspiration, reused } = savedInspirations.add(input)
      return json({ inspiration, reused })
    } catch (cause) {
      return error(cause instanceof Error ? cause.message : '灵感保存失败', 400)
    }
  })

  register('/api/paipiange.inspiration.list', ['GET'], async (request) => {
    const url = new URL(request.url)
    const limit = Number(url.searchParams.get('limit')) || undefined
    const offset = Number(url.searchParams.get('offset')) || undefined
    return json(savedInspirations.list({ limit, offset }))
  })

  register('/api/paipiange.inspiration.delete', ['POST'], async (request) => {
    const body = await bodyOf(request)
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!id) return error('缺少灵感 id', 400)
    return json({ ok: savedInspirations.delete(id) })
  })
}
