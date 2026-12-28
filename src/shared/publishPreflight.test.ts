import { describe, expect, it } from 'vitest'
import { buildPublishPreflight } from './publishPreflight'

describe('buildPublishPreflight', () => {
  it('checks platform title limits, cover and compliance for xiaohongshu', () => {
    const checks = buildPublishPreflight({
      platform: 'xiaohongshu',
      title: '这是一个超过二十个字的标题用于测试平台长度限制',
      content: '这是全网最低价的商品文案',
      hasCover: false,
      wechatConfigured: false,
    })
    const byKey = new Map(checks.map((check) => [check.key, check]))
    expect(byKey.get('xiaohongshu-title')?.passed).toBe(false)
    expect(byKey.get('cover')?.passed).toBe(true)
    expect(byKey.get('cover')?.label).toContain('自动生成文字封面')
    expect(byKey.get('compliance')?.passed).toBe(false)
    expect(byKey.get('compliance')?.message).toContain('全网最低')
  })

  it('requires wechat credentials and cover only for wechat', () => {
    const wechat = buildPublishPreflight({
      platform: 'wechat', title: '标题', content: '正文', hasCover: false, wechatConfigured: false,
    })
    expect(wechat.find((check) => check.key === 'channel')?.passed).toBe(false)
    expect(wechat.find((check) => check.key === 'cover')?.passed).toBe(false)
    const douyin = buildPublishPreflight({
      platform: 'douyin', title: '短标题', content: '正常体验分享', hasCover: true, wechatConfigured: false,
    })
    expect(douyin.find((check) => check.key === 'channel')).toBeUndefined()
    expect(douyin.every((check) => check.passed)).toBe(true)
  })
})
