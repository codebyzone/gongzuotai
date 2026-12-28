import { describe, expect, it } from 'vitest'
import { CatalogService, extractDataTsJson } from './CatalogService'
import { registerCatalogRoutes } from '../api/routes/catalogs'
import type { ApiDeps } from '../api/routes/shared'

type TestFetchHandler = (request: Request) => Promise<Response> | Response

describe('extractDataTsJson', () => {
  it('提取 sync 脚本生成的 *.data.ts 中的 JSON 对象与数组', () => {
    const obj = extractDataTsJson<{ items: number[] }>(
      "// generated\nimport type { X } from '../catalog'\nconst data: X = {\"items\":[1,2,3]}\nexport default data\n",
    )
    expect(obj).toEqual({ items: [1, 2, 3] })

    const arr = extractDataTsJson<string[]>(
      "const data: string[] = [\"a\",\"b\"]\nexport default data",
    )
    expect(arr).toEqual(['a', 'b'])
  })

  it('缺少 const data 声明时抛出明确错误', () => {
    expect(() => extractDataTsJson('export default []')).toThrow(/const data/)
  })
})

describe('CatalogService', () => {
  const service = new CatalogService()

  it('按分页、数据集与关键词查询图片提示词库', () => {
    const first = service.queryPrompts({ collection: 'all', offset: 0, limit: 20 })
    expect(first.items).toHaveLength(20)
    expect(first.total).toBe(first.counts.prompts + first.counts['gpt-image-2'])
    expect(first.counts.prompts).toBeGreaterThanOrEqual(1145)
    expect(first.counts['gpt-image-2']).toBeGreaterThanOrEqual(541)
    expect(first.categories.length).toBeGreaterThan(0)
    expect(first.manifest.prompts.count).toBe(first.counts.prompts)

    const second = service.queryPrompts({ collection: 'all', offset: 20, limit: 20 })
    expect(second.items[0].key).not.toBe(first.items[0].key)

    const gptOnly = service.queryPrompts({
      collection: 'gpt-image-2',
      category: first.categories[0].label,
      offset: 0,
      limit: 10,
    })
    expect(gptOnly.total).toBe(first.categories[0].count)
    expect(gptOnly.items.every((item) => item.collection === 'gpt-image-2')).toBe(true)
  })

  it('查询 Muse 视频提示词目录并支持 all=true 全量返回', () => {
    const all = service.queryMuse({ all: true })
    expect(all.total).toBe(all.manifest.count)
    expect(all.items).toHaveLength(all.total)
    expect(all.categories.length).toBeGreaterThan(0)

    const paged = service.queryMuse({ offset: 0, limit: 10 })
    expect(paged.items).toHaveLength(10)
    expect(paged.total).toBe(all.total)
  })

  it('按 tab、分页与分类查询工具羊毛目录', () => {
    const software = service.queryWelfare({ tab: 'software', offset: 0, limit: 15 })
    expect(software.items).toHaveLength(15)
    expect(software.counts.software).toBeGreaterThanOrEqual(600)
    expect(software.counts.websites).toBeGreaterThan(0)
    expect(software.counts.welfare).toBeGreaterThan(0)

    const welfare = service.queryWelfare({ tab: 'welfare', offset: 0, limit: 10 })
    expect(welfare.categories.length).toBeGreaterThan(0)
    expect(welfare.total).toBe(welfare.counts.welfare)
  })
})

describe('registerCatalogRoutes', () => {
  it('注册三条精确 GET 路由并返回合法 JSON', async () => {
    const routes = new Map<string, TestFetchHandler>()
    registerCatalogRoutes({} as ApiDeps, (path, methods, handler) => {
      for (const method of methods) routes.set(`${method} ${path}`, handler)
    })

    expect(routes.has('GET /api/paipiange.catalog.prompts')).toBe(true)
    expect(routes.has('GET /api/paipiange.catalog.muse')).toBe(true)
    expect(routes.has('GET /api/paipiange.catalog.welfare')).toBe(true)

    const promptsRes = await routes.get('GET /api/paipiange.catalog.prompts')!(
      new Request('http://127.0.0.1/api/paipiange.catalog.prompts?collection=prompts&limit=5'),
    )
    expect(promptsRes.status).toBe(200)
    const promptsJson = (await promptsRes.json()) as { items: unknown[]; counts: { prompts: number } }
    expect(promptsJson.items).toHaveLength(5)
    expect(promptsJson.counts.prompts).toBeGreaterThanOrEqual(1145)

    const museRes = await routes.get('GET /api/paipiange.catalog.muse')!(
      new Request('http://127.0.0.1/api/paipiange.catalog.muse?limit=3'),
    )
    expect(museRes.status).toBe(200)
    const museJson = (await museRes.json()) as { items: unknown[]; total: number }
    expect(museJson.items).toHaveLength(3)
    expect(museJson.total).toBeGreaterThanOrEqual(205)

    const welfareRes = await routes.get('GET /api/paipiange.catalog.welfare')!(
      new Request('http://127.0.0.1/api/paipiange.catalog.welfare?tab=websites&limit=5'),
    )
    expect(welfareRes.status).toBe(200)
    const welfareJson = (await welfareRes.json()) as { items: unknown[]; total: number }
    expect(welfareJson.items.length).toBeGreaterThan(0)
    expect(welfareJson.items.length).toBeLessThanOrEqual(5)
  })
})
