/**
 * RedFox 爆款文章搜索响应 → ArticleSearchItem 归一化。
 *
 * - 公众号与小红书字段体系不同，统一为共享 DTO；
 * - ID 优先取上游 id，缺失时按平台+标题+链接哈希生成；
 * - 链接/封面仅接受 http/https 且不含账号密码；
 * - 小红书 desc 可能是对象数组（分段描述），按文本片段拼接；
 * - 兜底列表（latestHotArticles）与结果列表同构，空结果时用于展示推荐；
 * - `articles` 显式存在但不是数组时抛 BAD_RESPONSE；缺失视为空结果。
 */

import { createHash } from 'node:crypto'
import type { ArticleSearchItem, ArticleSearchPlatform } from '../../shared/hotspot/types'
import { RedFoxError } from './RedFoxApiClient'
import { sanitizeUrl } from './normalize'

const MAX_TITLE = 200
const MAX_AUTHOR = 64
const MAX_SUMMARY = 2000
const MAX_SEARCH = 64

function hashKey(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 24)
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max)
}

function keyText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

function cleanTime(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim().slice(0, 40)
    return trimmed || undefined
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // 数值时间戳按毫秒解释，转成 UTC 展示串（仅展示用途）。
    return new Date(value).toISOString().slice(0, 19).replace('T', ' ')
  }
  return undefined
}

function cleanNumber(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/** 小红书 desc 可能是文本片段数组（{type:'text', content} 或字符串）。 */
function joinXhsDesc(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  const parts: string[] = []
  for (const item of value) {
    if (typeof item === 'string') parts.push(item)
    else if (item && typeof item === 'object' && typeof (item as { content?: unknown }).content === 'string') {
      parts.push((item as { content: string }).content)
    }
  }
  return parts.join(' ').slice(0, MAX_SUMMARY)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** relatedSearches 条目可能是字符串或 {keyword/name/word/query} 对象。 */
function normalizeRelated(raw: unknown): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of asArray(raw)) {
    let text = ''
    if (typeof item === 'string') text = item
    else {
      const record = toRecord(item)
      if (record) {
        for (const field of ['keyword', 'name', 'word', 'query', 'title']) {
          const candidate = cleanText(record[field], MAX_SEARCH)
          if (candidate) { text = candidate; break }
        }
      }
    }
    text = cleanText(text, MAX_SEARCH)
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= 20) break
  }
  return out
}

interface RFGzhArticle {
  id?: unknown
  title?: unknown
  author?: unknown
  url?: unknown
  summary?: unknown
  imageUrl?: unknown
  publicTime?: unknown
  clicksCount?: unknown
  watchCount?: unknown
  likeCount?: unknown
  commentsCount?: unknown
  relevanceScore?: unknown
  popularityScore?: unknown
  recencyScore?: unknown
  totalScore?: unknown
}

interface RFXhsArticle {
  id?: unknown
  title?: unknown
  desc?: unknown
  cover?: unknown
  createTime?: unknown
  likedCount?: unknown
  collectedCount?: unknown
  commentsCount?: unknown
  sharedCount?: unknown
  authorNickname?: unknown
  shareInfoLink?: unknown
  relevanceScore?: unknown
  popularityScore?: unknown
  recencyScore?: unknown
  totalScore?: unknown
}

function scoreOf(item: ArticleSearchItem, raw: Record<string, unknown>): void {
  const relevanceScore = cleanNumber(raw.relevanceScore)
  const popularityScore = cleanNumber(raw.popularityScore)
  const recencyScore = cleanNumber(raw.recencyScore)
  const totalScore = cleanNumber(raw.totalScore)
  if (relevanceScore !== undefined) item.relevanceScore = relevanceScore
  if (popularityScore !== undefined) item.popularityScore = popularityScore
  if (recencyScore !== undefined) item.recencyScore = recencyScore
  if (totalScore !== undefined) item.totalScore = totalScore
}

function normalizeGzhItem(raw: unknown, platform: ArticleSearchPlatform): ArticleSearchItem | null {
  const record = toRecord(raw)
  if (!record) return null
  const title = cleanText(record.title, MAX_TITLE)
  if (!title) return null
  const url = sanitizeUrl(record.url)
  const summary = cleanText(record.summary, MAX_SUMMARY)
  const rawId = cleanText(record.id, 128)
  const item: ArticleSearchItem = {
    id: rawId || hashKey(`redfox:gzh:${keyText(title)}:${url ?? ''}`),
    title,
    author: cleanText(record.author, MAX_AUTHOR),
    summary,
  }
  if (url) item.url = url
  const imageUrl = sanitizeUrl(record.imageUrl)
  if (imageUrl) item.imageUrl = imageUrl
  const publicTime = cleanTime(record.publicTime)
  if (publicTime) item.publicTime = publicTime
  const views = cleanNumber(record.clicksCount) ?? cleanNumber(record.watchCount)
  if (views !== undefined) item.views = views
  const likes = cleanNumber(record.likeCount)
  if (likes !== undefined) item.likes = likes
  const comments = cleanNumber(record.commentsCount)
  if (comments !== undefined) item.comments = comments
  scoreOf(item, record)
  return item
}

function normalizeXhsItem(raw: unknown, platform: ArticleSearchPlatform): ArticleSearchItem | null {
  const record = toRecord(raw)
  if (!record) return null
  const title = cleanText(record.title, MAX_TITLE)
  if (!title) return null
  const url = sanitizeUrl(record.shareInfoLink)
  const summary = cleanText(joinXhsDesc(record.desc), MAX_SUMMARY)
  const rawId = cleanText(record.id, 128)
  const item: ArticleSearchItem = {
    id: rawId || hashKey(`redfox:xhs:${keyText(title)}:${url ?? ''}`),
    title,
    author: cleanText(record.authorNickname, MAX_AUTHOR),
    summary,
  }
  if (url) item.url = url
  const cover = sanitizeUrl(record.cover)
  if (cover) item.imageUrl = cover
  const createTime = cleanTime(record.createTime)
  if (createTime) item.publicTime = createTime
  const likes = cleanNumber(record.likedCount)
  if (likes !== undefined) item.likes = likes
  const collects = cleanNumber(record.collectedCount)
  if (collects !== undefined) item.collects = collects
  const comments = cleanNumber(record.commentsCount)
  if (comments !== undefined) item.comments = comments
  const shares = cleanNumber(record.sharedCount)
  if (shares !== undefined) item.shares = shares
  scoreOf(item, record)
  return item
}

export interface NormalizedArticleData {
  items: ArticleSearchItem[]
  fallbackItems: ArticleSearchItem[]
  relatedSearches: string[]
  total: number
  hasMore: boolean
}

/**
 * 归一化搜索响应。data 为上游 code=2000 的 data 对象；
 * articles 显式存在但不是数组时抛 BAD_RESPONSE（结构错误），缺失视为空结果。
 */
export function normalizeArticleSearch(data: Record<string, unknown>, platform: ArticleSearchPlatform): NormalizedArticleData {
  const articlesRaw = data.articles
  if (articlesRaw !== undefined && !Array.isArray(articlesRaw)) {
    throw new RedFoxError('BAD_RESPONSE', '搜索结果列表结构错误')
  }
  const normalizer = platform === 'gzh' ? normalizeGzhItem : normalizeXhsItem
  const items = asArray(articlesRaw).map((row) => normalizer(row, platform)).filter((item): item is ArticleSearchItem => item !== null)
  const fallbackItems = asArray(data.latestHotArticles).map((row) => normalizer(row, platform)).filter((item): item is ArticleSearchItem => item !== null)
  const relatedSearches = normalizeRelated(data.relatedSearches)
  const total = cleanNumber(data.total) ?? 0
  return { items, fallbackItems, relatedSearches, total, hasMore: data.hasMore === true }
}

export { MAX_TITLE as ARTICLE_MAX_TITLE }
