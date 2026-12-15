/**
 * RedFox 单篇拆解响应 → 共享 DTO 归一化（二期）。
 *
 * - 上游字段口径以实测为准，缺字段时使用容错别名；
 * - 字符串 NFKC + 折叠空白；链接仅接受 http/https 且不含账号密码；
 * - 详情/评论/转写均为「内容原文」，不生成、不推断，缺什么返回什么；
 * - 结构错误抛 BAD_RESPONSE；空正文由服务层映射为 pending（任务未完成）。
 */

import type { CommentItem, WorkDetail } from '../../shared/hotspot/types'
import { RedFoxError } from './RedFoxApiClient'
import { sanitizeUrl } from './normalize'

const MAX_TITLE = 200
const MAX_TEXT = 500
const MAX_CONTENT = 200_000
const MAX_TIME = 40
const MAX_NAME = 100
const MAX_COMMENT_DEPTH = 2

function cleanText(value: unknown, max = MAX_TITLE): string {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, max)
}

function cleanContent(value: unknown): string {
  if (typeof value !== 'string') return ''
  // 正文保留换行结构，仅做 NFKC 与行内空白折叠。
  return value.normalize('NFKC').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim().slice(0, MAX_CONTENT)
}

function cleanTime(value: unknown): string | undefined {
  const trimmed = cleanText(value, MAX_TIME)
  return trimmed || undefined
}

function toNumber(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function firstOf(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

/** 小红书 desc 可能是字符串、文本片段数组或对象数组。 */
function descText(value: unknown): string {
  if (typeof value === 'string') return cleanText(value, MAX_CONTENT)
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
  return parts.join(' ').slice(0, MAX_CONTENT)
}

/** 单对象响应可能被 { data: {...} } 包裹，递归解一层。 */
function unwrapObject(data: Record<string, unknown>): Record<string, unknown> {
  const nested = data.data
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const inner = nested as Record<string, unknown>
    if (Object.keys(inner).length > 0) return { ...data, ...inner }
  }
  return data
}

function rowsOf(raw: unknown, label: string): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) throw new RedFoxError('BAD_RESPONSE', `${label}结构错误`)
  return raw as Array<Record<string, unknown>>
}

function pushExtra(extra: Record<string, string>, key: string, value: unknown): void {
  const text = cleanText(value, 200)
  if (text) extra[key] = text
}

function detailOf(platform: 'gzh' | 'xhs', row: Record<string, unknown>): WorkDetail {
  const title = cleanText(firstOf(row, ['articleTitle', 'title', 'noteTitle', 'workTitle', 'name'])) || '无标题'
  const content = cleanContent(firstOf(row, ['articleContent', 'content', 'fullText', 'text', 'workDesc']))
    || descText(firstOf(row, ['desc', 'noteDesc']))
  const author = cleanText(firstOf(row, ['author', 'accountName', 'accountNickname', 'userName', 'nickname', 'account']), MAX_NAME) || '未知作者'
  if (!content) throw new RedFoxError('BAD_RESPONSE', '未取到正文内容')
  const extra: Record<string, string> = {}
  pushExtra(extra, 'digest', firstOf(row, ['digest', 'summary', 'abstract']))
  pushExtra(extra, 'source', firstOf(row, ['source', 'sourceName']))
  return {
    platform,
    title,
    author,
    url: sanitizeUrl(firstOf(row, ['articleUrl', 'oriUrl', 'url', 'workUrl', 'workLink', 'photoJumpUrl', 'shareLink'])),
    content,
    coverUrl: sanitizeUrl(firstOf(row, ['picUrl', 'coverUrl', 'cover', 'thumbnail', 'imageUrl'])),
    publicTime: cleanTime(firstOf(row, ['publicTime', 'publishTime', 'createTime', 'updateTime', 'workPublishTime'])),
    views: toNumber(firstOf(row, ['readCount', 'clicksCount', 'viewCount', 'interactiveCount'])),
    likes: toNumber(firstOf(row, ['likeCount', 'useLikeCount', 'likedCount', 'likes', 'workLikedCount'])),
    collects: toNumber(firstOf(row, ['collectCount', 'collectedCount', 'collects', 'workCollectedCount'])),
    comments: toNumber(firstOf(row, ['commentCount', 'useCommentCount', 'comments', 'workCommentsCount'])),
    shares: toNumber(firstOf(row, ['shareCount', 'useShareCount', 'shares', 'workSharedCount'])),
    extra,
    usage: { attemptedToday: 0, dailyLimit: 0 },
  }
}

/** 公众号实时全文（/gzh/ability/temp/article/content）。 */
export function normalizeGzhArticleContent(data: Record<string, unknown>): WorkDetail {
  return detailOf('gzh', unwrapObject(data))
}

/** 公众号作品元数据（/gzhData/queryWork 优质库）。 */
export function normalizeGzhWorkDetail(data: Record<string, unknown>): WorkDetail {
  return detailOf('gzh', unwrapObject(data))
}

/** 小红书笔记详情（/xhsUser/queryWorkDetail）。 */
export function normalizeXhsWorkDetail(data: Record<string, unknown>): WorkDetail {
  return detailOf('xhs', unwrapObject(data))
}

/** 小红书评论行（一级评论 + 递归二级回复）。 */
export function normalizeXhsComments(rows: unknown): CommentItem[] {
  const out: CommentItem[] = []
  for (const raw of rowsOf(rows, '小红书评论列表')) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const content = cleanText(firstOf(row, ['content', 'commentContent', 'text', 'comment']), MAX_CONTENT)
    if (!content) continue
    const author = cleanText(firstOf(row, ['userName', 'nickname', 'name', 'author']), MAX_NAME)
    out.push({
      id: cleanText(firstOf(row, ['id', 'commentId', 'comment_id']), 128) || `comment-${out.length}`,
      author: author || '匿名用户',
      avatar: sanitizeUrl(firstOf(row, ['userHeadUrl', 'avatarUrl', 'avatar', 'headUrl'])),
      content,
      time: cleanTime(firstOf(row, ['createTime', 'commentTime', 'time', 'publishTime'])),
      likes: toNumber(firstOf(row, ['likeCount', 'likeNum', 'likes', 'useLikeCount'])),
      replies: normalizeReplies(firstOf(row, ['subComments', 'childComments', 'replies', 'replyList']), 1),
    })
  }
  return out
}

function normalizeReplies(value: unknown, depth: number): CommentItem[] {
  if (!Array.isArray(value) || depth > MAX_COMMENT_DEPTH) return []
  const out: CommentItem[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const content = cleanText(firstOf(row, ['content', 'commentContent', 'text', 'comment']), MAX_CONTENT)
    if (!content) continue
    const author = cleanText(firstOf(row, ['userName', 'nickname', 'name', 'author']), MAX_NAME)
    out.push({
      id: cleanText(firstOf(row, ['id', 'commentId', 'comment_id']), 128) || `reply-${out.length}`,
      author: author || '匿名用户',
      avatar: sanitizeUrl(firstOf(row, ['userHeadUrl', 'avatarUrl', 'avatar'])),
      content,
      time: cleanTime(firstOf(row, ['createTime', 'commentTime', 'time'])),
      likes: toNumber(firstOf(row, ['likeCount', 'likeNum', 'likes'])),
      replies: normalizeReplies(firstOf(row, ['subComments', 'childComments', 'replies', 'replyList']), depth + 1),
    })
  }
  return out
}

/** 小红书视频转文字结果：正文（可能含标题）。 */
export function normalizeXhsTranscript(data: Record<string, unknown>): { title?: string; text: string } {
  const row = unwrapObject(data)
  const nested = row.result
  const resultRow = nested && typeof nested === 'object' && !Array.isArray(nested)
    ? { ...row, ...(nested as Record<string, unknown>) }
    : row
  const text = cleanContent(firstOf(resultRow, ['text', 'transcript', 'audioText', 'content', 'resultText']))
  const title = cleanText(firstOf(resultRow, ['title', 'videoTitle', 'noteTitle']))
  return { title: title || undefined, text }
}
