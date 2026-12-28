import { getDefaultCatalogService, type CatalogService } from '../../catalogs/CatalogService'
import { json, type ApiDeps, type RegisterRoute } from './shared'
import type { PromptCollection } from '../../../client/app/promptLibrary/catalog'
import type { ToolTab } from '../../../client/app/toolWelfare/catalog'

function parseNumberParam(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const num = Number(value)
  return Number.isFinite(num) ? num : undefined
}

/**
 * 静态目录（提示词库、Muse 视频提示词、工具羊毛）按需查询路由。
 * 只读本地随包静态 JSON，零外网调用、零付费。
 */
export function registerCatalogRoutes(deps: ApiDeps, register: RegisterRoute, service?: CatalogService) {
  const catalogs = service ?? deps.catalogs ?? getDefaultCatalogService()

  register('/api/paipiange.catalog.prompts', ['GET'], (req) => {
    try {
      const url = new URL(req.url)
      const collectionRaw = url.searchParams.get('collection')
      const collection: 'all' | PromptCollection =
        collectionRaw === 'prompts' || collectionRaw === 'gpt-image-2' ? collectionRaw : 'all'
      const page = catalogs.queryPrompts({
        collection,
        category: url.searchParams.get('category') ?? '',
        q: url.searchParams.get('q') ?? '',
        offset: parseNumberParam(url.searchParams.get('offset')),
        limit: parseNumberParam(url.searchParams.get('limit')),
      })
      return json(page)
    } catch (cause) {
      return json({ error: cause instanceof Error ? cause.message : '提示词目录加载失败' }, 500)
    }
  })

  register('/api/paipiange.catalog.muse', ['GET'], (req) => {
    try {
      const url = new URL(req.url)
      const all = url.searchParams.get('all') === '1' || url.searchParams.get('all') === 'true'
      const page = catalogs.queryMuse({
        category: url.searchParams.get('category') ?? '',
        q: url.searchParams.get('q') ?? '',
        offset: parseNumberParam(url.searchParams.get('offset')),
        limit: parseNumberParam(url.searchParams.get('limit')),
        all,
      })
      return json(page)
    } catch (cause) {
      return json({ error: cause instanceof Error ? cause.message : 'Muse 提示词目录加载失败' }, 500)
    }
  })

  register('/api/paipiange.catalog.welfare', ['GET'], (req) => {
    try {
      const url = new URL(req.url)
      const tabRaw = url.searchParams.get('tab')
      const tab: ToolTab = tabRaw === 'websites' || tabRaw === 'welfare' ? tabRaw : 'software'
      const page = catalogs.queryWelfare({
        tab,
        category: url.searchParams.get('category') ?? '',
        q: url.searchParams.get('q') ?? '',
        offset: parseNumberParam(url.searchParams.get('offset')),
        limit: parseNumberParam(url.searchParams.get('limit')),
      })
      return json(page)
    } catch (cause) {
      return json({ error: cause instanceof Error ? cause.message : '工具羊毛目录加载失败' }, 500)
    }
  })
}
