import { describe, expect, it } from 'vitest'
import { buildPublishCoverLayout } from './publishCover'

describe('buildPublishCoverLayout', () => {
  it('uses 3:4 for xiaohongshu and 9:16 for douyin', () => {
    const xhs = buildPublishCoverLayout({ platform: 'xiaohongshu', title: '标题', body: '正文内容' })
    const douyin = buildPublishCoverLayout({ platform: 'douyin', title: '标题', body: '正文内容' })
    expect(xhs.width).toBe(900)
    expect(xhs.height).toBe(1200)
    expect(douyin.width).toBe(1080)
    expect(douyin.height).toBe(1920)
    expect(xhs.platformLabel).toContain('小红书')
    expect(douyin.platformLabel).toContain('抖音')
  })

  it('truncates long titles with an ellipsis and formats hashtags', () => {
    const layout = buildPublishCoverLayout({
      platform: 'xiaohongshu',
      title: '一二三四五六七八九十'.repeat(4),
      body: '# 带井号的正文\n\n第二段',
      tags: ['好物', '#好物', ' 种草 '],
    })
    expect(layout.titleLines.join('')).toContain('…')
    expect(layout.bodyLines.join('')).not.toContain('#')
    expect(layout.tagLines.join('')).toBe('#好物#种草')
  })
})
