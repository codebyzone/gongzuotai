import { describe, expect, it } from 'vitest'
import { normalizeArticleSearch } from './normalizeArticles'

describe('normalizeArticleSearch 公众号', () => {
  it('字段映射与清理', () => {
    const result = normalizeArticleSearch({
      articles: [{
        id: 'g1',
        title: '  爆款标题  ',
        author: '作者甲',
        url: 'https://mp.weixin.qq.com/s/abc',
        imageUrl: 'https://example.com/cover.jpg',
        summary: ' 摘要 文本 ',
        publicTime: '2026-12-09 08:00:00',
        clicksCount: 12000,
        watchCount: 13000,
        likeCount: 300,
        commentsCount: 42,
        relevanceScore: 90,
        popularityScore: 85,
        recencyScore: 70,
        totalScore: 82,
      }],
      latestHotArticles: [],
      relatedSearches: ['AI 爆款', { keyword: '公众号写作' }],
      total: 1,
    }, 'gzh')
    expect(result.items).toHaveLength(1)
    const item = result.items[0]
    expect(item.id).toBe('g1')
    expect(item.title).toBe('爆款标题')
    expect(item.author).toBe('作者甲')
    expect(item.url).toBe('https://mp.weixin.qq.com/s/abc')
    expect(item.imageUrl).toBe('https://example.com/cover.jpg')
    expect(item.summary).toBe('摘要 文本')
    expect(item.publicTime).toBe('2026-12-09 08:00:00')
    expect(item.views).toBe(12000)
    expect(item.likes).toBe(300)
    expect(item.comments).toBe(42)
    expect(item.totalScore).toBe(82)
    expect(result.relatedSearches).toEqual(['AI 爆款', '公众号写作'])
    expect(result.total).toBe(1)
    expect(result.hasMore).toBe(false)
  })

  it('非法链接被丢弃、缺标题行被跳过、缺失 id 时哈希生成', () => {
    const result = normalizeArticleSearch({
      articles: [
        { id: 'x1', title: '好标题', url: 'javascript:alert(1)', imageUrl: 'ftp://bad/cover.jpg' },
        { title: '没有链接的标题' },
        { author: '没有标题' },
      ],
      total: 3,
    }, 'gzh')
    expect(result.items).toHaveLength(2)
    expect(result.items[0].url).toBeUndefined()
    expect(result.items[0].imageUrl).toBeUndefined()
    expect(result.items[1].id).toMatch(/^[0-9a-f]{24}$/)
  })

  it('articles 显式存在但不是数组视为结构错误', () => {
    expect(() => normalizeArticleSearch({ articles: { oops: true } }, 'gzh')).toThrowError(/结构错误/)
  })

  it('articles 缺失视为空结果，兜底列表照常归一化', () => {
    const result = normalizeArticleSearch({
      latestHotArticles: [{ id: 'f1', title: '兜底爆款', url: 'https://example.com/f' }],
    }, 'gzh')
    expect(result.items).toEqual([])
    expect(result.fallbackItems).toHaveLength(1)
    expect(result.fallbackItems[0].id).toBe('f1')
  })
})

describe('normalizeArticleSearch 小红书', () => {
  it('字段映射：desc 支持文本片段数组，互动字段与评分齐全', () => {
    const result = normalizeArticleSearch({
      articles: [{
        id: 'x1',
        title: '笔记标题',
        desc: [{ type: 'text', content: '第一段' }, ' 第二段 '],
        cover: 'https://example.com/cover.jpg',
        createTime: '2026-12-08 10:00:00',
        likedCount: 5600,
        collectedCount: 1200,
        commentsCount: 88,
        sharedCount: 66,
        authorNickname: '博主乙',
        shareInfoLink: 'https://www.xiaohongshu.com/explore/x1',
        relevanceScore: 88,
        popularityScore: 92,
        recencyScore: 75,
        totalScore: 87,
      }],
      total: 1,
      hasMore: true,
    }, 'xhs')
    const item = result.items[0]
    expect(item.title).toBe('笔记标题')
    expect(item.summary).toBe('第一段 第二段')
    expect(item.imageUrl).toBe('https://example.com/cover.jpg')
    expect(item.publicTime).toBe('2026-12-08 10:00:00')
    expect(item.likes).toBe(5600)
    expect(item.collects).toBe(1200)
    expect(item.comments).toBe(88)
    expect(item.shares).toBe(66)
    expect(item.author).toBe('博主乙')
    expect(item.url).toBe('https://www.xiaohongshu.com/explore/x1')
    expect(result.hasMore).toBe(true)
  })

  it('数值时间戳转 UTC 展示串', () => {
    const result = normalizeArticleSearch({ articles: [{ title: 't', createTime: Date.UTC(2026, 11, 8, 2, 0, 0) }] }, 'xhs')
    expect(result.items[0].publicTime).toBe('2026-12-08 02:00:00')
  })
})
