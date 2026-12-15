import { describe, expect, it } from 'vitest'
import {
  normalizeGzhArticleContent,
  normalizeGzhWorkDetail,
  normalizeXhsComments,
  normalizeXhsTranscript,
  normalizeXhsWorkDetail,
} from './normalizeWork'

describe('normalizeWork', () => {
  it('公众号实时全文映射 articleTitle/articleContent/picUrl', () => {
    const detail = normalizeGzhArticleContent({
      articleTitle: ' 一篇  爆款 ',
      articleContent: '第一段\n第二段',
      picUrl: 'https://mmbiz.qpic.cn/cover.png',
      publicTime: '2026-12-13 18:00',
      readCount: 12345,
      likeCount: 89,
    })
    expect(detail.platform).toBe('gzh')
    expect(detail.title).toBe('一篇 爆款')
    expect(detail.content).toBe('第一段\n第二段')
    expect(detail.coverUrl).toBe('https://mmbiz.qpic.cn/cover.png')
    expect(detail.views).toBe(12345)
    expect(detail.likes).toBe(89)
  })

  it('公众号优质库详情容错别名与 data 包裹解包', () => {
    const detail = normalizeGzhWorkDetail({
      data: {
        title: '优质库标题',
        author: '某公众号',
        content: '正文内容',
        oriUrl: 'https://mp.weixin.qq.com/s/abc',
        createTime: '2026-12-10',
        clicksCount: 88888,
      },
    })
    expect(detail.platform).toBe('gzh')
    expect(detail.title).toBe('优质库标题')
    expect(detail.author).toBe('某公众号')
    expect(detail.url).toBe('https://mp.weixin.qq.com/s/abc')
    expect(detail.views).toBe(88888)
  })

  it('公众号详情无正文抛 BAD_RESPONSE', () => {
    expect(() => normalizeGzhWorkDetail({ title: '只有标题' })).toThrowError(expect.objectContaining({ name: 'RedFoxError' }))
  })

  it('小红书笔记详情：上游实测字段 workTitle/workDesc/workLikedCount 等映射', () => {
    const detail = normalizeXhsWorkDetail({
      accountNickname: '福气小师妹',
      accountUserid: '60c2ee8500000000010076a0',
      coverUrl: 'https://sns-img/cover.jpg',
      workCollectedCount: '38810',
      workCommentsCount: '3042',
      workDesc: '第一段\n第二段',
      workId: '6b1ce07b000000002901050b',
      workLikedCount: '367869',
      workPublishTime: '2026-12-12 13:49:47',
      workSharedCount: '48670',
      workTitle: '笔记标题',
      workType: 'video',
      workUrl: 'https://www.xiaohongshu.com/explore/6b1ce07b000000002901050b',
    })
    expect(detail.platform).toBe('xhs')
    expect(detail.title).toBe('笔记标题')
    expect(detail.author).toBe('福气小师妹')
    expect(detail.content).toBe('第一段\n第二段')
    expect(detail.url).toBe('https://www.xiaohongshu.com/explore/6b1ce07b000000002901050b')
    expect(detail.coverUrl).toBe('https://sns-img/cover.jpg')
    expect(detail.publicTime).toBe('2026-12-12 13:49:47')
    expect(detail.views).toBeUndefined()
    expect(detail.likes).toBe(367869)
    expect(detail.collects).toBe(38810)
    expect(detail.comments).toBe(3042)
    expect(detail.shares).toBe(48670)
  })

  it('小红书笔记详情兼容别名：desc 数组拼接与计数字段', () => {
    const detail = normalizeXhsWorkDetail({
      noteTitle: '笔记标题',
      userName: '博主',
      desc: ['第一段', { content: '第二段' }],
      workLink: 'https://www.xiaohongshu.com/explore/abc',
      cover: 'https://sns-img/cover.jpg',
      publishTime: '2026-12-12',
      viewCount: 100000,
      useLikeCount: 2000,
      collectedCount: 300,
      commentCount: 40,
      shareCount: 10,
    })
    expect(detail.platform).toBe('xhs')
    expect(detail.title).toBe('笔记标题')
    expect(detail.content).toBe('第一段 第二段')
    expect(detail.url).toBe('https://www.xiaohongshu.com/explore/abc')
    expect(detail.views).toBe(100000)
    expect(detail.likes).toBe(2000)
    expect(detail.collects).toBe(300)
    expect(detail.comments).toBe(40)
    expect(detail.shares).toBe(10)
  })

  it('小红书评论：别名映射、二级回复递归、无内容行跳过', () => {
    const items = normalizeXhsComments([
      {
        commentId: 'c1',
        userName: '用户甲',
        userHeadUrl: 'https://sns-img/a.jpg',
        content: ' 评论内容 ',
        createTime: '2026-12-13 10:00',
        likeNum: 12,
        subComments: [
          { id: 'r1', nickname: '用户乙', text: '回复内容', likeCount: 2, childComments: [{ content: '三级回复应被截断' }] },
          { id: 'r2' },
        ],
      },
      { commentId: 'c2' },
      { commentId: 'c3', name: '用户丙', commentContent: '第二条评论' },
    ])
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ id: 'c1', author: '用户甲', content: '评论内容', likes: 12 })
    expect(items[0].replies).toHaveLength(1)
    expect(items[0].replies[0]).toMatchObject({ author: '用户乙', content: '回复内容' })
    expect(items[0].replies[0].replies).toHaveLength(1)
    expect(items[0].replies[0].replies[0]).toMatchObject({ content: '三级回复应被截断' })
    expect(items[0].replies[0].replies[0].replies).toHaveLength(0)
    expect(items[1]).toMatchObject({ author: '用户丙', content: '第二条评论' })
  })

  it('小红书评论非数组抛 BAD_RESPONSE', () => {
    expect(() => normalizeXhsComments({ list: 'x' })).toThrowError(expect.objectContaining({ name: 'RedFoxError' }))
  })

  it('小红书转写：正文别名与标题提取', () => {
    const result = normalizeXhsTranscript({ title: '视频标题', transcript: '转写正文' })
    expect(result).toEqual({ title: '视频标题', text: '转写正文' })
    const nested = normalizeXhsTranscript({ result: { videoTitle: '嵌套标题', audioText: '嵌套正文' } })
    expect(nested).toEqual({ title: '嵌套标题', text: '嵌套正文' })
  })

  it('小红书转写无正文返回空文本（由服务层映射 pending）', () => {
    expect(normalizeXhsTranscript({ taskId: 't1' })).toEqual({ title: undefined, text: '' })
  })

  it('非法链接被过滤', () => {
    const detail = normalizeGzhArticleContent({
      articleTitle: '标题',
      articleContent: '正文',
      articleUrl: 'javascript:alert(1)',
    })
    expect(detail.url).toBeUndefined()
  })
})
