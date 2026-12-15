import { HotSpotError } from '../../hotspot/HotSpotService'
import type { HotQuery } from '../../../shared/hotspot/types'
import { HOT_PLATFORM_IDS, type HotRange } from '../../../shared/hotspot/types'
import { error, json, type ApiDeps, type RegisterRoute } from './shared'

/**
 * 热点雷达 HTTP 路由。GET 只读缓存、绝不产生付费请求；POST refresh/test
 * 是付费入口，必须带 confirmPaid；错误文本脱敏，不透传上游原文。
 */
export function registerHotSpotRoutes(deps: ApiDeps, register: RegisterRoute) {
  const { hotspot } = deps

  const bodyOf = async (request: Request): Promise<Record<string, unknown>> => {
    const body = await request.json().catch(() => null)
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  }
  const wrap = async (handler: () => Promise<Response> | Response): Promise<Response> => {
    try {
      return await handler()
    } catch (cause) {
      if (cause instanceof HotSpotError) {
        return json({ error: cause.message, errorCode: `REDFOX_${cause.code}` }, cause.status)
      }
      const message = cause instanceof Error ? cause.message : String(cause)
      return json({ error: message, errorCode: 'REDFOX_INTERNAL' }, 500)
    }
  }
  const parseQuery = (value: unknown): HotQuery | null => {
    if (!value || typeof value !== 'object') return null
    const raw = value as Record<string, unknown>
    const range = raw.range as HotRange | undefined
    if (range !== 'today' && range !== 'yesterday' && range !== '7d') return null
    if (raw.kind === 'aggregate') return { kind: 'aggregate', range }
    if (raw.kind === 'platform') {
      const platform = raw.platform as string | undefined
      if (platform && HOT_PLATFORM_IDS.includes(platform as never)) {
        return { kind: 'platform', platform: platform as never, range }
      }
    }
    return null
  }
  const requirePaidConfirm = (body: Record<string, unknown>): string | null => {
    if (body.confirmPaid !== true) return '本次调用可能产生费用，请先确认'
    return null
  }

  register('/api/paipiange.hotspot.settings', ['GET', 'POST'], async (request) => wrap(async () => {
    if (request.method === 'GET') {
      return json({ settings: hotspot.getSettings() })
    }
    const body = await bodyOf(request)
    const patch: Record<string, unknown> = {}
    if (body.enabled === true || body.enabled === false) patch.enabled = body.enabled
    if (typeof body.apiKey === 'string' && body.apiKey !== '') patch.apiKey = body.apiKey
    if (body.clearApiKey === true) patch.clearApiKey = true
    if (body.cacheTtlMinutes === 30 || body.cacheTtlMinutes === 60 || body.cacheTtlMinutes === 120) patch.cacheTtlMinutes = body.cacheTtlMinutes
    if (body.dailyLimit !== undefined) {
      const dailyLimit = Math.round(Number(body.dailyLimit))
      if (Number.isFinite(dailyLimit)) patch.dailyLimit = dailyLimit
    }
    return json({ settings: hotspot.setSettings(patch) })
  }))

  register('/api/paipiange.hotspot.test', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.testConnection())
  }))

  register('/api/paipiange.hotspot.list', ['GET'], async (request) => wrap(() => {
    const url = new URL(request.url)
    const query = parseQuery({
      kind: url.searchParams.get('kind'),
      platform: url.searchParams.get('platform'),
      range: url.searchParams.get('range'),
    })
    if (!query) return error('查询参数无效', 400)
    return json(hotspot.list(query))
  }))

  register('/api/paipiange.hotspot.refresh', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    const query = parseQuery(body.query)
    if (!query) return error('查询参数无效', 400)
    return json(await hotspot.refresh(query, body.force === true))
  }))

  register('/api/paipiange.hotspot.searchArticles', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.searchArticles({
      platform: body.platform,
      keyword: body.keyword,
      range: body.range,
      customStartDate: body.customStartDate,
      pageNum: body.pageNum,
    }))
  }))

  register('/api/paipiange.hotspot.rank', ['GET'], async (request) => wrap(() => {
    const url = new URL(request.url)
    return json(hotspot.listRank({
      kind: url.searchParams.get('kind'),
      category: url.searchParams.get('category') ?? undefined,
      rankDate: url.searchParams.get('rankDate') ?? undefined,
      rankType: url.searchParams.get('rankType') ?? undefined,
      page: url.searchParams.get('page') ?? undefined,
      startDate: url.searchParams.get('startDate') ?? undefined,
      endDate: url.searchParams.get('endDate') ?? undefined,
    }))
  }))

  register('/api/paipiange.hotspot.rank.refresh', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.refreshRank(body.query, body.force === true))
  }))

  register('/api/paipiange.hotspot.searchAccounts', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.searchAccounts({
      platform: body.platform,
      keyword: body.keyword,
      offset: body.offset,
      sortType: body.sortType,
    }))
  }))

  register('/api/paipiange.hotspot.accountWorks', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.getAccountWorks({
      platform: body.platform,
      accountId: body.accountId,
      accountName: body.accountName,
      offset: body.offset,
      sortType: body.sortType,
    }))
  }))

  register('/api/paipiange.hotspot.workDetail', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.getWorkDetail({
      platform: body.platform,
      workId: body.workId,
      url: body.url,
    }))
  }))

  register('/api/paipiange.hotspot.commentTask.submit', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.submitComments({
      platform: body.platform,
      noteId: body.noteId,
      dataNum: body.dataNum,
    }))
  }))

  register('/api/paipiange.hotspot.commentTask.result', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.getCommentResult({
      platform: body.platform,
      taskId: body.taskId,
    }))
  }))

  register('/api/paipiange.hotspot.transcriptTask.submit', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.submitTranscript({
      platform: body.platform,
      url: body.url,
    }))
  }))

  register('/api/paipiange.hotspot.transcriptTask.result', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const confirmError = requirePaidConfirm(body)
    if (confirmError) return error(confirmError, 400)
    return json(await hotspot.getTranscriptResult({
      platform: body.platform,
      taskId: body.taskId,
    }))
  }))

  register('/api/paipiange.hotspot.createWorkGzhDraft', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    return json(hotspot.createWorkGzhDraft({
      title: body.title,
      content: body.content,
      url: body.url,
    }))
  }))

  register('/api/paipiange.hotspot.favorites', ['GET'], async (request) => wrap(() => {
    const url = new URL(request.url)
    return json(hotspot.listFavorites({
      status: url.searchParams.get('status') ?? undefined,
      q: url.searchParams.get('q') ?? undefined,
      limit: Number(url.searchParams.get('limit')) || undefined,
      offset: Number(url.searchParams.get('offset')) || undefined,
    }))
  }))

  register('/api/paipiange.hotspot.favorite', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const topicId = typeof body.topicId === 'string' ? body.topicId : ''
    if (!topicId) return error('缺少 topicId', 400)
    const query = parseQuery(body.query)
    if (!query) return error('查询参数无效', 400)
    return json({ favorite: hotspot.favorite(topicId, query) })
  }))

  register('/api/paipiange.hotspot.favorite.update', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const topicId = typeof body.topicId === 'string' ? body.topicId : ''
    if (!topicId) return error('缺少 topicId', 400)
    return json({ favorite: hotspot.updateFavorite(topicId, {
      note: typeof body.note === 'string' ? body.note : undefined,
      status: typeof body.status === 'string' ? body.status : undefined,
    }) })
  }))

  register('/api/paipiange.hotspot.favorite.delete', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const topicId = typeof body.topicId === 'string' ? body.topicId : ''
    if (!topicId) return error('缺少 topicId', 400)
    return json({ ok: hotspot.deleteFavorite(topicId) })
  }))

  register('/api/paipiange.hotspot.createGzhDraft', ['POST'], async (request) => wrap(async () => {
    const body = await bodyOf(request)
    const topicId = typeof body.topicId === 'string' ? body.topicId : ''
    if (!topicId) return error('缺少 topicId', 400)
    const result = await hotspot.createGzhDraft(topicId, {
      styleId: typeof body.styleId === 'string' ? body.styleId : undefined,
      extraRequirement: typeof body.extraRequirement === 'string' ? body.extraRequirement : undefined,
    })
    return json(result)
  }))
}
