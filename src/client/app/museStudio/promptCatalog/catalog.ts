/**
 * Muse 视频提示词目录数据层：提供搜索、分类、套用参数解析（画幅/时长/参考图）
 * 与从 Host 按需拉取目录的缓存加载（数据集由 Host 侧 `lib/datasets/muse-prompts.json` 提供，
 * 不再静态打进浏览器单文件 bundle）。
 * 数据集由 scripts/sync-muse-prompts.mjs 同步，见 datasets/manifest.json。
 */
import { fetchMuseCatalogPage } from '../../hostClient/catalogs'

/** Muse 提示词输入上限；数据集最长约 7300 字，放宽到 8000 以完整容纳。 */
export const MUSE_PROMPT_MAX_LENGTH = 8000
export const MUSE_PROMPT_MIN_DURATION = 1
export const MUSE_PROMPT_MAX_DURATION = 120
const FALLBACK_SITE_BASE = 'https://paipiange.com'

export type MuseAspect = '16:9' | '9:16' | '1:1'
const SUPPORTED_ASPECTS: readonly string[] = ['16:9', '9:16', '1:1']

export interface RawMusePromptRecord {
  slug: string
  title: string
  prompt: string
  category?: string
  tags?: string[]
  aspectRatio?: string | null
  durationSec?: number | null
  referenceRequired?: boolean
  mode?: string
  author?: string | null
  originalUrl?: string | null
  sourceUrl?: string | null
  license?: string | null
  siteUrl?: string
  posterUrl?: string | null
  [key: string]: unknown
}

export interface RawMusePromptDataset {
  museVersion?: string
  items: RawMusePromptRecord[]
  [key: string]: unknown
}

export interface MusePromptEntry {
  slug: string
  title: string
  category: string
  tags: string[]
  prompt: string
  aspectRatio: string | null
  durationSec: number | null
  referenceRequired: boolean
  mode: string
  author: string | null
  originalUrl: string | null
  sourceUrl: string | null
  license: string | null
  siteUrl: string
  posterUrl: string | null
}

export interface MusePromptManifest {
  generatedAt: string
  museVersion: string
  siteGeneratedAt: string | null
  source: { kind: 'local' | 'online'; path?: string; url?: string }
  count: number
}

export interface MusePromptCatalog {
  entries: MusePromptEntry[]
  manifest: MusePromptManifest
}

export interface MusePromptFilter {
  query: string
  /** 分类名；空串表示不筛选分类。 */
  category: string
}

export interface MusePromptApply {
  prompt: string
  /** 需要切换到的画幅；null 表示保留当前画幅。 */
  aspect: MuseAspect | null
  /** 需要填入的时长（秒，已四舍五入并限制在 1–120）；null 表示保留当前时长。 */
  durationSec: number | null
  notices: string[]
}

function asTrimmed(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function normalizeRecord(raw: RawMusePromptRecord): MusePromptEntry | null {
  const slug = asTrimmed(raw.slug)
  const title = asTrimmed(raw.title)
  const prompt = asTrimmed(raw.prompt)
  if (!slug || !title || !prompt) return null
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0) : []
  return {
    slug,
    title,
    category: asTrimmed(raw.category) ?? '',
    tags,
    prompt,
    aspectRatio: asTrimmed(raw.aspectRatio),
    durationSec: asNumber(raw.durationSec),
    referenceRequired: Boolean(raw.referenceRequired),
    mode: asTrimmed(raw.mode) ?? 'unknown',
    author: asTrimmed(raw.author),
    originalUrl: asTrimmed(raw.originalUrl),
    sourceUrl: asTrimmed(raw.sourceUrl),
    license: asTrimmed(raw.license),
    siteUrl: asTrimmed(raw.siteUrl) ?? `${FALLBACK_SITE_BASE}/video-prompts/${encodeURIComponent(slug)}/`,
    posterUrl: asTrimmed(raw.posterUrl),
  }
}

/** 把原始数据集归一化为目录；不合法记录跳过。 */
export function buildMuseCatalog(raw: RawMusePromptDataset | undefined): MusePromptEntry[] {
  const entries: MusePromptEntry[] = []
  for (const item of raw?.items ?? []) {
    const entry = normalizeRecord(item)
    if (entry) entries.push(entry)
  }
  return entries
}

/** 分类及其条数（按条数降序，同数量按名称排序）。 */
export function musePromptCategories(entries: MusePromptEntry[]): { label: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    if (!entry.category) continue
    counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
}

function searchBlob(entry: MusePromptEntry): string {
  return [entry.title, entry.category, entry.author ?? '', ...entry.tags, entry.prompt].join(' ').toLowerCase()
}

/** 按关键词（空格分词，全部命中）与分类筛选。 */
export function filterMusePrompts(entries: MusePromptEntry[], filter: MusePromptFilter): MusePromptEntry[] {
  const tokens = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter((entry) => {
    if (filter.category && entry.category !== filter.category) return false
    if (tokens.length === 0) return true
    const blob = searchBlob(entry)
    return tokens.every((token) => blob.includes(token))
  })
}

/** 解析把一条案例套用到创作表单时需要回填的提示词、画幅、时长与提示。 */
export function resolveMusePromptApply(entry: MusePromptEntry): MusePromptApply {
  const notices: string[] = []
  let aspect: MuseAspect | null = null
  if (entry.aspectRatio) {
    if (SUPPORTED_ASPECTS.includes(entry.aspectRatio)) {
      aspect = entry.aspectRatio as MuseAspect
    } else {
      notices.push(`原案例画幅 ${entry.aspectRatio}，当前仅支持 16:9 / 9:16 / 1:1，请按需选择画面比例`)
    }
  }
  let durationSec: number | null = null
  if (entry.durationSec !== null && Number.isFinite(entry.durationSec) && entry.durationSec >= 1) {
    const rounded = Math.round(entry.durationSec)
    const clamped = Math.max(MUSE_PROMPT_MIN_DURATION, Math.min(MUSE_PROMPT_MAX_DURATION, rounded))
    durationSec = clamped
    if (rounded > MUSE_PROMPT_MAX_DURATION) {
      notices.push(`原案例时长 ${Math.round(entry.durationSec * 100) / 100} 秒超出上限 ${MUSE_PROMPT_MAX_DURATION} 秒，已按 ${MUSE_PROMPT_MAX_DURATION} 秒填入`)
    }
  }
  if (entry.prompt.length > MUSE_PROMPT_MAX_LENGTH) {
    notices.push(`提示词共 ${entry.prompt.length} 字，超过当前上限 ${MUSE_PROMPT_MAX_LENGTH} 字，请精简后再提交`)
  }
  return { prompt: entry.prompt, aspect, durationSec, notices }
}

let cachedCatalog: MusePromptCatalog | null = null
let inflightCatalog: Promise<MusePromptCatalog> | null = null

/**
 * 首次调用时从 Host 侧 `/api/paipiange.catalog.muse?all=1` 按需拉取并缓存；
 * 失败后清理 inflight 状态以便用户点击重试。
 */
export function loadMusePromptCatalog(): Promise<MusePromptCatalog> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog)
  if (!inflightCatalog) {
    inflightCatalog = fetchMuseCatalogPage({ all: true })
      .then((response) => {
        const result: MusePromptCatalog = {
          entries: response.items,
          manifest: response.manifest,
        }
        cachedCatalog = result
        return result
      })
      .finally(() => {
        inflightCatalog = null
      })
  }
  return inflightCatalog
}
