import { describe, expect, it } from 'vitest'
import {
  normalizeGzhAccounts,
  normalizeGzhArticles,
  normalizeGzhGrowth,
  normalizeGzhHeadline,
  normalizeGzhStrength,
  normalizeGzhWorks,
  normalizeXhsAccounts,
  normalizeXhsNotes,
  normalizeXhsWorks,
  rankItemToInspiration,
  workItemToInspiration,
} from './normalizeRanks'

describe('normalizeGzhArticles', () => {
  it('映射文章行并格式化数值指标', () => {
    const items = normalizeGzhArticles([
      {
        photoId: 'p1',
        title: '  标题甲  ',
        summary: '摘要',
        oriUrl: 'https://example.com/a',
        userName: '作者甲',
        userHeadUrl: 'https://example.com/head.png',
        type: '科技',
        publicTime: '2026-12-13 10:00:00',
        clicksCount: 12000,
        likeCount: 800,
        watchCount: 90,
        commentCount: 30,
        shareCount: 12,
      },
      { title: '  标题乙  ', oriUrl: 'javascript:alert(1)' },
    ], 'gzh-tenw')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      id: 'p1',
      rank: 1,
      title: '标题甲',
      author: '作者甲',
      category: '科技',
      publicTime: '2026-12-13 10:00:00',
    })
    expect(items[0].metrics.map((m) => m.label)).toEqual(['阅读', '在看', '点赞', '评论', '分享'])
    expect(items[0].metrics[0].value).toBe('1.2万')
    // 非法链接被过滤
    expect(items[1].url).toBeUndefined()
    expect(items[1].rank).toBe(2)
  })
})

describe('normalizeGzhStrength', () => {
  it('映射账号行与综合分保留一位小数', () => {
    const items = normalizeGzhStrength([
      { rankPosition: 3, accountId: 'acc-1', accountName: '账号甲', accountAvatar: 'https://example.com/a.png', category: '科技', publishCount: 5, totalReadCount: 88888, comprehensiveScore: 92.345 },
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'acc-1', rank: 3, title: '账号甲', accountId: 'acc-1' })
    const score = items[0].metrics.find((m) => m.label === '综合分')
    expect(score?.value).toBe('92.3')
    expect(items[0].metrics.find((m) => m.label === '总阅读')?.value).toBe('8.9万')
  })
})

describe('normalizeGzhGrowth', () => {
  it('映射增长榜账号行并透出代表作品', () => {
    const items = normalizeGzhGrowth([
      {
        rankPosition: 1,
        accountId: 'acc-1',
        userName: '增长号',
        growthRate: 45.6,
        maxWork: { title: '爆文', oriUrl: 'https://example.com/max', coverUrl: 'https://example.com/max.png', clicksCount: 9000, publicTime: '2026-12-12 08:00:00' },
      },
    ])
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('增长号')
    expect(items[0].url).toBe('https://example.com/max')
    expect(items[0].metrics.find((m) => m.label === '阅读增长率')?.value).toBe('45.6%')
    expect(items[0].metrics.find((m) => m.label === '最高阅读作品')?.value).toContain('爆文')
  })
})

describe('normalizeGzhHeadline', () => {
  it('周榜行映射 nickname/account 并格式化增长数据', () => {
    const items = normalizeGzhHeadline([
      { account: 'acc-1', nickname: '头条号', account_id: 'acc-1', author_type: '资讯', cur_read: 12345, prev_read: 10000, growth_val: 2345, growth_pct: 23.45, head_image_url: 'https://example.com/h.png' },
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'acc-1', title: '头条号', category: '资讯', accountId: 'acc-1' })
    expect(items[0].metrics.find((m) => m.label === '增长幅度')?.value).toBe('23.45%')
  })
})

describe('normalizeXhsNotes', () => {
  it('日榜映射笔记行并拼接 desc 文本片段', () => {
    const items = normalizeXhsNotes([
      {
        photoId: 'n1',
        title: '笔记甲',
        desc: [{ content: '第一段' }, '第二段'],
        coverUrl: 'https://example.com/c.png',
        photoJumpUrl: 'https://example.com/jump',
        userName: '博主甲',
        userHeadUrl: 'https://example.com/u.png',
        publicTime: '2026-12-13',
        fans: 23456,
        interactiveCount: 100,
        useLikeCount: 90,
        useCommentCount: 5,
        collectedCount: 4,
        useShareCount: 3,
      },
      { title: '笔记乙', photoJumpUrl: '#' },
    ], 'xhs-daily')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ id: 'n1', title: '笔记甲', author: '博主甲' })
    expect(items[0].summary).toBe('第一段 第二段')
    expect(items[0].metrics.find((m) => m.label === '粉丝')?.value).toBe('2.3万')
    // '#' 跳转链接视为缺失
    expect(items[1].url).toBeUndefined()
  })

  it('黑马榜附加预估阅读指标', () => {
    const items = normalizeXhsNotes([{ title: '黑马笔记', pred_readnum: 66666 }], 'xhs-darkhorse')
    expect(items[0].metrics.find((m) => m.label === '预估阅读')?.value).toBe('6.7万')
  })

  it('优先从笔记链接 /explore/<id> 提取规范 note id（即使上游返回了内部 photoId）', () => {
    const items = normalizeXhsNotes([{ title: '笔记丙', photoId: '7acbed5d483c7299cd6050a3', photoJumpUrl: 'https://www.xiaohongshu.com/explore/6b1d402b0000000014023574?xsec_token=abc' }], 'xhs-daily')
    expect(items[0].id).toBe('6b1d402b0000000014023574')
    const fallback = normalizeXhsNotes([{ title: '笔记丁', photoJumpUrl: 'https://www.xiaohongshu.com/user/profile/abc' }], 'xhs-daily')
    expect(fallback[0].id).toMatch(/^[0-9a-f]{24}$/)
    expect(fallback[0].id).not.toBe('abc')
    const photoOnly = normalizeXhsNotes([{ title: '笔记戊', photoId: 'photo-1' }], 'xhs-daily')
    expect(photoOnly[0].id).toBe('photo-1')
  })
})

describe('账号与作品归一化', () => {
  it('公众号账号：解析 tags JSON 并拼接地区，缺 account 行跳过', () => {
    const items = normalizeGzhAccounts([
      { account: 'acc-1', accountName: '公众号甲', avatarUrl: 'https://example.com/a.png', description: '介绍', accountType: '企业', province: '广东', city: '深圳', tags: JSON.stringify(['科技', 'AI']), verifyInfo: '认证', lastPublishTime: '2026-12-13', redfoxIndex: 12000 },
      { accountName: '无 account 字段' },
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'acc-1', platform: 'gzh', name: '公众号甲', category: '企业', verify: '认证' })
    expect(items[0].extra.region).toBe('广东 深圳')
    expect(items[0].extra.tags).toBe('科技 AI')
  })

  it('小红书账号：无 id 行跳过，粉丝/作品为数字', () => {
    const items = normalizeXhsAccounts([
      { accountId: 'u1', accountName: '博主甲', accountAvatar: 'https://example.com/a.png', accountDesc: '简介', accountFans: '34567', accountTotalWorks: '88', verifyInfo: '金V' },
      { accountName: '无 id' },
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'u1', platform: 'xhs', fans: 34567, works: 88 })
  })

  it('公众号作品：原创标记兼容 1/字符串 true', () => {
    const items = normalizeGzhWorks([
      { workUuid: 'w1', title: '作品甲', workUrl: 'https://example.com/w', summary: '摘要', coverUrl: 'https://example.com/w.png', publishTime: '2026-12-12', readCount: 1000, likeCount: 20, commentCount: 2, shareCount: 1, collectCount: 3, isOriginal: '1' },
    ])
    expect(items[0]).toMatchObject({ id: 'w1', views: 1000, likes: 20, comments: 2, shares: 1, collects: 3, original: true })
  })

  it('小红书作品：desc 缺标题时取首词，字段走别名', () => {
    const items = normalizeXhsWorks([
      { photoId: 'n1', desc: '标题词 正文内容', shareLink: 'https://example.com/s', thumbnail: 'https://example.com/t.png', createTime: '2026-12-11', viewCount: 500, likedCount: 40, commentsCount: 6, shares: 2, collects: 9 },
    ])
    expect(items[0]).toMatchObject({ id: 'n1', title: '标题词', views: 500, likes: 40, comments: 6, shares: 2, collects: 9 })
  })
})

describe('灵感转换', () => {
  it('榜单条目与作品条目可转存为灵感输入', () => {
    const item = normalizeGzhArticles([{ photoId: 'p1', title: '标题', oriUrl: 'https://example.com/a', userName: '作者' }], 'gzh-tenw')[0]
    const input = rankItemToInspiration(item, 'gzh', '公众号 · 10W+阅读')
    expect(input).toMatchObject({ title: '标题', author: '作者', sourceUrl: 'https://example.com/a', sourcePlatform: 'gzh', sourceLabel: '公众号 · 10W+阅读' })

    const work = normalizeGzhWorks([{ workUuid: 'w1', title: '作品' }])[0]
    const workInput = workItemToInspiration(work, 'gzh', '公众号 · 账号作品')
    expect(workInput).toMatchObject({ title: '作品', sourcePlatform: 'gzh', sourceLabel: '公众号 · 账号作品' })
  })
})
