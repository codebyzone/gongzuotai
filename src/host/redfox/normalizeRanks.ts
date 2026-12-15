/**
 * RedFox 榜单/账号/作品响应 → 共享 DTO 归一化。
 *
 * - 字段按上游实测口径映射，缺字段时使用容错别名；
 * - 字符串 NFKC + 折叠空白；链接仅接受 http/https 且不含账号密码；
 * - 数值统一格式化为展示串（≥1万 显示「x.x万」），原始数字另行透出；
 * - 空数组是成功空榜；结构错误抛 BAD_RESPONSE；无效行跳过。
 */

import { createHash } from 'node:crypto'
import type {
  AccountInfoItem,
  AccountWorkItem,
  RankItem,
  RankMetric,
  RankPlatform,
} from '../../shared/hotspot/types'
import { RedFoxError } from './RedFoxApiClient'
import { sanitizeUrl } from './normalize'

const MAX_TITLE = 200
const MAX_TEXT = 500
const MAX_TIME = 40
const MAX_NAME = 100

function hashKey(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 24)
}

/** 从小红书笔记链接中提取笔记 id（/explore/<24 位十六进制>）。 */
function extractXhsNoteId(url: string): string {
  const match = /\/explore\/([0-9a-f]{16,32})/i.exec(url)
  return match ? match[1] : ''
}

function cleanText(value: unknown, max = MAX_TITLE): string {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max)
}

function cleanTime(value: unknown): string | undefined {
  const trimmed = cleanText(value, MAX_TIME)
  return trimmed || undefined
}

function toNumber(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/** 展示数值：空/非法 → undefined；≥1万 → 「x.x万」。 */
function displayNumber(value: unknown): string | undefined {
  const n = toNumber(value)
  if (n === undefined) return undefined
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`
  return String(Math.round(n))
}

function percent(value: unknown): string | undefined {
  const n = toNumber(value)
  return n === undefined ? undefined : `${n}%`
}

function firstOf(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

function pushMetric(metrics: RankMetric[], label: string, value: unknown, format: (v: unknown) => string | undefined): void {
  const text = format(value)
  if (text !== undefined && text !== '') metrics.push({ label, value: text.slice(0, 64) })
}

/** 小红书 desc 可能是字符串、文本片段数组或对象数组。 */
function descText(value: unknown): string {
  if (typeof value === 'string') return cleanText(value, MAX_TEXT)
  if (!Array.isArray(value)) return ''
  const parts: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      const text = cleanText(item, MAX_TEXT)
      if (text) parts.push(text)
    } else if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>
      const text = cleanText(row.content ?? row.text, MAX_TEXT)
      if (text) parts.push(text)
    }
  }
  return parts.join(' ').slice(0, MAX_TEXT)
}

function rowsOf(raw: unknown, label: string): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) throw new RedFoxError('BAD_RESPONSE', `${label}结构错误`)
  return raw as Array<Record<string, unknown>>
}

// ---------------------------------------------------------------------------
// 公众号榜单
// ---------------------------------------------------------------------------

/** 10W+ 阅读 / 原创爆款文章行。 */
export function normalizeGzhArticles(rows: unknown, kind: 'gzh-tenw' | 'gzh-original'): RankItem[] {
  const out: RankItem[] = []
  let index = 0
  for (const raw of rowsOf(rows, '公众号文章榜')) {
    index += 1
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const title = cleanText(row.title) || '无标题'
    const url = sanitizeUrl(row.oriUrl ?? row.url)
    const id = cleanText(row.photoId, 128) || url || hashKey(`gzh:${kind}:${index}`)
    const metrics: RankMetric[] = []
    pushMetric(metrics, '阅读', row.clicksCount, displayNumber)
    pushMetric(metrics, '在看', row.watchCount, displayNumber)
    pushMetric(metrics, '点赞', row.likeCount, displayNumber)
    pushMetric(metrics, '评论', row.commentCount, displayNumber)
    pushMetric(metrics, '分享', row.shareCount, displayNumber)
    out.push({
      id,
      rank: index,
      title,
      author: cleanText(row.userName, MAX_NAME) || '未知公众号',
      url,
      summary: cleanText(row.summary, MAX_TEXT),
      coverUrl: sanitizeUrl(row.coverUrl ?? row.thumbnail),
      authorAvatar: sanitizeUrl(row.userHeadUrl),
      publicTime: cleanTime(row.publicTime),
      category: cleanText(row.type, 40),
      metrics,
      accountId: cleanText(row.accountId, 64) || undefined,
    })
  }
  return out
}

/** 综合实力榜账号行。 */
export function normalizeGzhStrength(rows: unknown): RankItem[] {
  const out: RankItem[] = []
  for (const raw of rowsOf(rows, '公众号实力榜')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const name = cleanText(row.accountName, MAX_NAME) || '未知公众号'
    const accountId = cleanText(row.accountId, 64)
    const metrics: RankMetric[] = []
    pushMetric(metrics, '发文', row.publishCount, displayNumber)
    pushMetric(metrics, '总阅读', row.totalReadCount, displayNumber)
    pushMetric(metrics, '平均阅读', row.averageReadCount, displayNumber)
    pushMetric(metrics, '总点赞', row.totalLikeCount, displayNumber)
    pushMetric(metrics, '总在看', row.totalInSeeCount, displayNumber)
    pushMetric(metrics, '总转发', row.totalForwardCount, displayNumber)
    pushMetric(metrics, '综合分', row.comprehensiveScore, (v) => {
      const n = toNumber(v)
      return n === undefined ? undefined : String(Math.round(n * 10) / 10)
    })
    out.push({
      id: accountId || hashKey(`gzh:strength:${name}`),
      rank: toNumber(row.rankPosition) ?? null,
      title: name,
      author: name,
      coverUrl: sanitizeUrl(row.accountAvatar),
      authorAvatar: sanitizeUrl(row.accountAvatar),
      category: cleanText(row.category, 40),
      metrics,
      accountId: accountId || undefined,
    })
  }
  return out
}

/** 阅读增长榜账号行（含代表作品）。 */
export function normalizeGzhGrowth(rows: unknown): RankItem[] {
  const out: RankItem[] = []
  for (const raw of rowsOf(rows, '公众号阅读增长榜')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const name = cleanText(row.userName, MAX_NAME) || '未知公众号'
    const accountId = cleanText(row.accountId, 64)
    const maxWork = (row.maxWork && typeof row.maxWork === 'object' ? row.maxWork : {}) as Record<string, unknown>
    const minWork = (row.minWork && typeof row.minWork === 'object' ? row.minWork : {}) as Record<string, unknown>
    const metrics: RankMetric[] = []
    pushMetric(metrics, '阅读增长率', row.growthRate, percent)
    const maxTitle = cleanText(maxWork.title, MAX_TITLE)
    if (maxTitle) {
      pushMetric(metrics, '最高阅读作品', `${maxTitle}（${displayNumber(maxWork.clicksCount) ?? '—'}）`, (v) => String(v))
    }
    const minTitle = cleanText(minWork.title, MAX_TITLE)
    if (minTitle) {
      pushMetric(metrics, '最低阅读作品', `${minTitle}（${displayNumber(minWork.clicksCount) ?? '—'}）`, (v) => String(v))
    }
    out.push({
      id: accountId || hashKey(`gzh:growth:${name}`),
      rank: toNumber(row.rankPosition) ?? null,
      title: name,
      author: name,
      url: sanitizeUrl(maxWork.oriUrl),
      coverUrl: sanitizeUrl(maxWork.coverUrl ?? row.userHeadUrl),
      authorAvatar: sanitizeUrl(row.userHeadUrl),
      publicTime: cleanTime(maxWork.publicTime),
      metrics,
      accountId: accountId || undefined,
    })
  }
  return out
}

/** 头条增长榜账号行（周榜）。 */
export function normalizeGzhHeadline(rows: unknown): RankItem[] {
  const out: RankItem[] = []
  let index = 0
  for (const raw of rowsOf(rows, '公众号头条增长榜')) {
    index += 1
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const name = cleanText(row.nickname, MAX_NAME) || cleanText(row.account, MAX_NAME) || '未知公众号'
    const account = cleanText(row.account, 64)
    const metrics: RankMetric[] = []
    pushMetric(metrics, '本周头条阅读', row.cur_read, displayNumber)
    pushMetric(metrics, '上周头条阅读', row.prev_read, displayNumber)
    pushMetric(metrics, '增长值', row.growth_val, displayNumber)
    pushMetric(metrics, '增长幅度', row.growth_pct, percent)
    out.push({
      id: cleanText(row.account_id, 64) || account || hashKey(`gzh:headline:${name}:${index}`),
      rank: index,
      title: name,
      author: name,
      coverUrl: sanitizeUrl(row.head_image_url),
      authorAvatar: sanitizeUrl(row.head_image_url),
      category: cleanText(row.author_type, 40),
      metrics,
      accountId: account || undefined,
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// 小红书榜单
// ---------------------------------------------------------------------------

/** 日榜/七日榜/黑马榜笔记行。 */
export function normalizeXhsNotes(rows: unknown, kind: 'xhs-daily' | 'xhs-weekly' | 'xhs-darkhorse'): RankItem[] {
  const out: RankItem[] = []
  let index = 0
  for (const raw of rowsOf(rows, '小红书笔记榜')) {
    index += 1
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const title = cleanText(row.title) || '无标题'
    const jumpUrl = cleanText(row.photoJumpUrl, 2048)
    // 笔记链接形如 /explore/<noteId>，noteId 是唯一符合下游 opusId 规范的标识
    // （commentSubmit/transcript 要求 24 位零填充格式）；photoId 为上游内部编号，仅作回退。
    const id = extractXhsNoteId(jumpUrl) || cleanText(row.photoId, 128) || cleanText(row.userId, 128) || hashKey(`xhs:${kind}:${title}:${index}`)
    const metrics: RankMetric[] = []
    pushMetric(metrics, '粉丝', row.fans, displayNumber)
    pushMetric(metrics, '互动', row.interactiveCount, displayNumber)
    pushMetric(metrics, '点赞', row.useLikeCount ?? row.likeCount, displayNumber)
    pushMetric(metrics, '评论', row.useCommentCount ?? row.commentCount, displayNumber)
    pushMetric(metrics, '收藏', row.collectedCount ?? row.collectCount, displayNumber)
    pushMetric(metrics, '分享', row.useShareCount ?? row.shareCount, displayNumber)
    if (kind === 'xhs-darkhorse') pushMetric(metrics, '预估阅读', row.pred_readnum, displayNumber)
    out.push({
      id,
      rank: index,
      title,
      author: cleanText(row.userName, MAX_NAME) || '未知用户',
      url: jumpUrl && jumpUrl !== '#' ? sanitizeUrl(jumpUrl) : undefined,
      summary: descText(row.desc),
      coverUrl: sanitizeUrl(row.coverUrl ?? row.thumbnail),
      authorAvatar: sanitizeUrl(row.userHeadUrl),
      publicTime: cleanTime(row.publicTime),
      metrics,
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// 账号搜索与作品
// ---------------------------------------------------------------------------

/** 公众号账号搜索行。 */
export function normalizeGzhAccounts(rows: unknown): AccountInfoItem[] {
  const out: AccountInfoItem[] = []
  for (const raw of rowsOf(rows, '公众号账号列表')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const account = cleanText(row.account, 64)
    if (!account) continue
    const extra: Record<string, string> = {}
    const city = cleanText(row.city, 40)
    const province = cleanText(row.province, 40)
    if (city || province) extra.region = [province, city].filter(Boolean).join(' ')
    const tags = parseTagString(row.tags)
    if (tags) extra.tags = tags
    const lastPublishTime = cleanText(row.lastPublishTime, MAX_TIME)
    if (lastPublishTime) extra.lastPublishTime = lastPublishTime
    const redfoxIndex = displayNumber(row.redfoxIndex)
    if (redfoxIndex) extra.redfoxIndex = redfoxIndex
    out.push({
      id: account,
      platform: 'gzh',
      name: cleanText(row.accountName, MAX_NAME) || account,
      avatar: sanitizeUrl(row.avatarUrl),
      description: cleanText(row.description, MAX_TEXT),
      category: cleanText(row.accountType, 40),
      verify: cleanText(row.verifyInfo, 40),
      extra,
    })
  }
  return out
}

/** 小红书账号搜索行。 */
export function normalizeXhsAccounts(rows: unknown): AccountInfoItem[] {
  const out: AccountInfoItem[] = []
  for (const raw of rowsOf(rows, '小红书账号列表')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const id = cleanText(row.accountId ?? row.userId, 128)
    if (!id) continue
    const extra: Record<string, string> = {}
    const city = cleanText(row.city, 40)
    const province = cleanText(row.province, 40)
    if (city || province) extra.region = [province, city].filter(Boolean).join(' ')
    pushExtra(extra, 'likes', row.accountLikes)
    pushExtra(extra, 'collects', row.accountCollectes)
    out.push({
      id,
      platform: 'xhs',
      name: cleanText(row.accountName, MAX_NAME) || id,
      avatar: sanitizeUrl(row.accountAvatar),
      description: cleanText(row.accountDesc, MAX_TEXT),
      fans: toNumber(row.accountFans),
      works: toNumber(row.accountTotalWorks),
      verify: cleanText(row.verifyInfo, 40),
      extra,
    })
  }
  return out
}

/** 公众号账号作品行。 */
export function normalizeGzhWorks(rows: unknown): AccountWorkItem[] {
  const out: AccountWorkItem[] = []
  for (const raw of rowsOf(rows, '公众号作品列表')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const title = cleanText(row.title) || '无标题'
    const url = sanitizeUrl(row.workUrl ?? row.url)
    const id = cleanText(row.workUuid, 128) || url || hashKey(`gzh:work:${title}`)
    out.push({
      id,
      title,
      url,
      summary: cleanText(row.summary, MAX_TEXT),
      coverUrl: sanitizeUrl(row.coverUrl),
      publicTime: cleanTime(row.publishTime),
      views: toNumber(row.readCount),
      likes: toNumber(row.likeCount),
      comments: toNumber(row.commentCount),
      shares: toNumber(row.shareCount),
      collects: toNumber(row.collectCount),
      original: toNumber(row.isOriginal) === 1 || row.isOriginal === '1' || row.isOriginal === true,
    })
  }
  return out
}

/** 小红书账号作品行（字段容错别名）。 */
export function normalizeXhsWorks(rows: unknown): AccountWorkItem[] {
  const out: AccountWorkItem[] = []
  let index = 0
  for (const raw of rowsOf(rows, '小红书作品列表')) {
    index += 1
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const title = cleanText(row.title) || descText(row.desc).split(' ')[0] || '无标题'
    const url = sanitizeUrl(firstOf(row, ['photoJumpUrl', 'workLink', 'url', 'shareLink']))
    const id = cleanText(firstOf(row, ['photoId', 'workId', 'id', 'noteId']), 128)
      || url || hashKey(`xhs:work:${title}:${index}`)
    out.push({
      id,
      title,
      url,
      summary: descText(row.desc) || cleanText(row.summary ?? row.content, MAX_TEXT),
      coverUrl: sanitizeUrl(firstOf(row, ['coverUrl', 'cover', 'thumbnail'])),
      publicTime: cleanTime(firstOf(row, ['publicTime', 'createTime', 'publishTime'])),
      views: toNumber(firstOf(row, ['readCount', 'viewCount', 'interactiveCount'])),
      likes: toNumber(firstOf(row, ['useLikeCount', 'likeCount', 'likedCount', 'likes'])),
      comments: toNumber(firstOf(row, ['useCommentCount', 'commentCount', 'commentsCount', 'comments'])),
      shares: toNumber(firstOf(row, ['useShareCount', 'shareCount', 'shares'])),
      collects: toNumber(firstOf(row, ['collectedCount', 'collectCount', 'collects'])),
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// 展示辅助
// ---------------------------------------------------------------------------

/** 榜单条目 → 灵感保存输入（供「存为灵感」）。 */
export function rankItemToInspiration(item: RankItem, platform: RankPlatform, sourceLabel: string) {
  return {
    title: item.title,
    summary: item.summary ?? '',
    author: item.author,
    sourceUrl: item.url,
    sourcePlatform: platform as 'gzh' | 'xhs',
    sourceLabel,
    coverUrl: item.coverUrl,
  }
}

/** 作品条目 → 灵感保存输入（供「存为灵感」）。 */
export function workItemToInspiration(item: AccountWorkItem, platform: RankPlatform, sourceLabel: string) {
  return {
    title: item.title,
    summary: item.summary ?? '',
    author: '',
    sourceUrl: item.url,
    sourcePlatform: platform as 'gzh' | 'xhs',
    sourceLabel,
    coverUrl: item.coverUrl,
  }
}

function parseTagString(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).join(' ')
    }
  } catch {
    // 非 JSON：按原文本展示
  }
  return trimmed.slice(0, 200)
}

function pushExtra(extra: Record<string, string>, key: string, value: unknown): void {
  const text = displayNumber(value)
  if (text) extra[key] = text
}
