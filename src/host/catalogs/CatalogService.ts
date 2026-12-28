/**
 * Host 侧静态目录服务（提示词库、Muse 视频提示词、工具羊毛）：
 *
 * 目的：把原本打进浏览器 `lib/client.js` 的 7.3MB+ 静态数据集迁到 Host 按需读取与分页过滤，
 * 避免 Harness 启动阶段整体解析超大客户端 bundle。
 *
 * 数据源解析优先级：
 * 1. 构建产物目录 `lib/datasets/*.json`（由 `tsdown.config.ts` 在 build 时导出，插件分发态）；
 * 2. 开发源码目录 `src/client/app/<module>/datasets/*.data.ts` + `manifest.json`（Vitest / `pnpm dev`）。
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildCatalog,
  filterCatalog,
  gptCategories,
  type CatalogEntry,
  type DatasetManifest as PromptDatasetManifest,
  type PromptCollection,
  type RawPromptDataset,
} from '../../client/app/promptLibrary/catalog'
import {
  buildMuseCatalog,
  filterMusePrompts,
  musePromptCategories,
  type MusePromptEntry,
  type MusePromptManifest,
  type RawMusePromptDataset,
} from '../../client/app/museStudio/promptCatalog/catalog'
import {
  categoryOptions,
  filterItems,
  type CategoryOption,
  type DatasetManifest as WelfareDatasetManifest,
  type RawToolWelfareItem,
  type RawWebsiteItem,
  type RawWelfareItem,
  type ToolTab,
} from '../../client/app/toolWelfare/catalog'

export interface PromptCatalogPage {
  items: CatalogEntry[]
  total: number
  offset: number
  limit: number
  counts: Record<PromptCollection, number>
  categories: { label: string; count: number }[]
  manifest: PromptDatasetManifest
}

export interface MuseCatalogPage {
  items: MusePromptEntry[]
  total: number
  offset: number
  limit: number
  categories: { label: string; count: number }[]
  manifest: MusePromptManifest
}

export interface WelfareCatalogPage {
  items: RawToolWelfareItem[]
  total: number
  offset: number
  limit: number
  counts: Record<ToolTab, number>
  categories: CategoryOption[]
  manifest: WelfareDatasetManifest
}

const DEFAULT_LIMIT = 60
const MAX_LIMIT = 500

/**
 * 从 `scripts/sync-*.mjs` 生成的 `*.data.ts` 文件中提取纯 JSON 数据体。
 * 格式统一为 `const data: ... = <JSON>\nexport default data`。
 */
export function extractDataTsJson<T>(source: string): T {
  const assignIdx = source.indexOf('const data')
  if (assignIdx === -1) throw new Error('数据集格式异常：缺少 const data 声明')
  const eqIdx = source.indexOf('=', assignIdx)
  if (eqIdx === -1) throw new Error('数据集格式异常：缺少赋值符号')
  const exportIdx = source.lastIndexOf('export default data')
  const jsonText = (exportIdx === -1 ? source.slice(eqIdx + 1) : source.slice(eqIdx + 1, exportIdx)).trim()
  return JSON.parse(jsonText) as T
}

function clampPagination(offsetRaw: number | undefined, limitRaw: number | undefined, all = false): { offset: number; limit: number } {
  const offset = Number.isFinite(offsetRaw) && (offsetRaw as number) > 0 ? Math.floor(offsetRaw as number) : 0
  if (all) return { offset: 0, limit: Number.MAX_SAFE_INTEGER }
  const parsed = Number.isFinite(limitRaw) && (limitRaw as number) > 0 ? Math.floor(limitRaw as number) : DEFAULT_LIMIT
  return { offset, limit: Math.min(MAX_LIMIT, Math.max(1, parsed)) }
}

interface PromptCache {
  entries: CatalogEntry[]
  counts: Record<PromptCollection, number>
  categories: { label: string; count: number }[]
  manifest: PromptDatasetManifest
}

interface MuseCache {
  entries: MusePromptEntry[]
  categories: { label: string; count: number }[]
  manifest: MusePromptManifest
}

interface WelfareCache {
  datasets: Record<ToolTab, RawToolWelfareItem[]>
  counts: Record<ToolTab, number>
  categoriesByTab: Record<ToolTab, CategoryOption[]>
  manifest: WelfareDatasetManifest
}

export class CatalogService {
  private readonly builtDir: string
  private readonly sourceRoot: string
  private promptCache: PromptCache | null = null
  private museCache: MuseCache | null = null
  private welfareCache: WelfareCache | null = null

  constructor(options?: { builtDir?: string; sourceRoot?: string }) {
    const here = dirname(fileURLToPath(import.meta.url))
    // 打包到 lib/index.js 时 here === <pkg>/lib，所以 join(here, 'datasets') === <pkg>/lib/datasets。
    // 源码运行时 here === <pkg>/src/host/catalogs，向上 3 级回到 <pkg>。
    const repoRoot = resolve(here, '../../..')
    this.builtDir = options?.builtDir ?? (existsSync(join(here, 'datasets')) ? join(here, 'datasets') : join(repoRoot, 'lib/datasets'))
    this.sourceRoot = options?.sourceRoot ?? repoRoot
  }

  private readJsonOrDataTs<T>(builtName: string, devSourceRel: string): T {
    const builtPath = join(this.builtDir, builtName)
    if (existsSync(builtPath)) {
      return JSON.parse(readFileSync(builtPath, 'utf8')) as T
    }
    const devPath = join(this.sourceRoot, devSourceRel)
    if (!existsSync(devPath)) {
      throw new Error(`找不到静态目录数据集：${builtName}（已检查 ${builtPath} 与 ${devPath}）`)
    }
    const raw = readFileSync(devPath, 'utf8')
    return devPath.endsWith('.json') ? (JSON.parse(raw) as T) : extractDataTsJson<T>(raw)
  }

  private ensurePrompts(): PromptCache {
    if (!this.promptCache) {
      const promptsRaw = this.readJsonOrDataTs<RawPromptDataset>(
        'prompts.json',
        'src/client/app/promptLibrary/datasets/prompts.data.ts',
      )
      const gptImage2Raw = this.readJsonOrDataTs<RawPromptDataset>(
        'gpt-image-2.json',
        'src/client/app/promptLibrary/datasets/gpt-image-2.data.ts',
      )
      const manifest = this.readJsonOrDataTs<PromptDatasetManifest>(
        'prompts.manifest.json',
        'src/client/app/promptLibrary/datasets/manifest.json',
      )
      const entries = buildCatalog(promptsRaw, gptImage2Raw)
      const counts: Record<PromptCollection, number> = { prompts: 0, 'gpt-image-2': 0 }
      for (const entry of entries) counts[entry.collection] += 1
      this.promptCache = {
        entries,
        counts,
        categories: gptCategories(entries),
        manifest,
      }
    }
    return this.promptCache
  }

  private ensureMuse(): MuseCache {
    if (!this.museCache) {
      const museRaw = this.readJsonOrDataTs<RawMusePromptDataset>(
        'muse-prompts.json',
        'src/client/app/museStudio/promptCatalog/datasets/muse-prompts.data.ts',
      )
      const manifest = this.readJsonOrDataTs<MusePromptManifest>(
        'muse-prompts.manifest.json',
        'src/client/app/museStudio/promptCatalog/datasets/manifest.json',
      )
      const entries = buildMuseCatalog(museRaw)
      this.museCache = {
        entries,
        categories: musePromptCategories(entries),
        manifest,
      }
    }
    return this.museCache
  }

  private ensureWelfare(): WelfareCache {
    if (!this.welfareCache) {
      const software = this.readJsonOrDataTs<RawToolWelfareItem[]>(
        'software.json',
        'src/client/app/toolWelfare/datasets/software.data.ts',
      )
      const websites = this.readJsonOrDataTs<RawToolWelfareItem[]>(
        'websites.json',
        'src/client/app/toolWelfare/datasets/websites.data.ts',
      )
      const welfare = this.readJsonOrDataTs<RawToolWelfareItem[]>(
        'welfare.json',
        'src/client/app/toolWelfare/datasets/welfare.data.ts',
      )
      const manifest = this.readJsonOrDataTs<WelfareDatasetManifest>(
        'tool-welfare.manifest.json',
        'src/client/app/toolWelfare/datasets/manifest.json',
      )
      const datasets: Record<ToolTab, RawToolWelfareItem[]> = { software, websites, welfare }
      const counts: Record<ToolTab, number> = {
        software: software.length,
        websites: websites.length,
        welfare: welfare.length,
      }
      const categoriesByTab: Record<ToolTab, CategoryOption[]> = {
        software: categoryOptions(software),
        websites: categoryOptions(websites),
        welfare: categoryOptions(welfare),
      }
      this.welfareCache = { datasets, counts, categoriesByTab, manifest }
    }
    return this.welfareCache
  }

  queryPrompts(params: {
    collection?: 'all' | PromptCollection
    category?: string
    q?: string
    offset?: number
    limit?: number
  }): PromptCatalogPage {
    const cache = this.ensurePrompts()
    const collection = params.collection === 'prompts' || params.collection === 'gpt-image-2' ? params.collection : 'all'
    const category = (params.category ?? '').trim()
    const query = (params.q ?? '').trim()
    const filtered = filterCatalog(cache.entries, { query, collection, category })
    const { offset, limit } = clampPagination(params.offset, params.limit)
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
      counts: cache.counts,
      categories: cache.categories,
      manifest: cache.manifest,
    }
  }

  queryMuse(params: {
    category?: string
    q?: string
    offset?: number
    limit?: number
    all?: boolean
  }): MuseCatalogPage {
    const cache = this.ensureMuse()
    const category = (params.category ?? '').trim()
    const query = (params.q ?? '').trim()
    const filtered = filterMusePrompts(cache.entries, { query, category })
    const { offset, limit } = clampPagination(params.offset, params.limit, Boolean(params.all))
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit: params.all ? filtered.length : limit,
      categories: cache.categories,
      manifest: cache.manifest,
    }
  }

  queryWelfare(params: {
    tab?: ToolTab
    category?: string
    q?: string
    offset?: number
    limit?: number
  }): WelfareCatalogPage {
    const cache = this.ensureWelfare()
    const tab: ToolTab = params.tab === 'websites' || params.tab === 'welfare' ? params.tab : 'software'
    const category = (params.category ?? '').trim()
    const query = (params.q ?? '').trim()
    const filtered = filterItems(cache.datasets[tab], query).filter((item) => {
      if (!category) return true
      return (item as RawWebsiteItem | RawWelfareItem).categoryLabel === category
    })
    const { offset, limit } = clampPagination(params.offset, params.limit)
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
      counts: cache.counts,
      categories: cache.categoriesByTab[tab],
      manifest: cache.manifest,
    }
  }
}

let defaultCatalogService: CatalogService | null = null

export function getDefaultCatalogService(): CatalogService {
  if (!defaultCatalogService) defaultCatalogService = new CatalogService()
  return defaultCatalogService
}
