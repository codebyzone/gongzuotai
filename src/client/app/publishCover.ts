/**
 * 发布封面渲染（纯前端 Canvas）：为小红书 3:4 与抖音 9:16 生成暖棕金国风
 * 标题封面。`buildPublishCoverLayout` 为纯函数便于单测。
 */

import { splitCardLines } from './xiaohongshuCard'

export type PublishCoverPlatform = 'xiaohongshu' | 'douyin'

export interface PublishCoverInput {
  platform: PublishCoverPlatform
  title: string
  body: string
  tags?: string[]
  footer?: string
}

export interface PublishCoverLayout {
  width: number
  height: number
  platformLabel: string
  titleFontSize: number
  bodyFontSize: number
  titleLines: string[]
  bodyLines: string[]
  tagLines: string[]
  footer: string
}

const COVER_SPECS: Record<PublishCoverPlatform, {
  width: number; height: number; label: string
  titleFont: number; titleChars: number; titleLines: number; titleTop: number; titleLineHeight: number
  bodyFont: number; bodyChars: number; bodyLines: number; bodyLineHeight: number
}> = {
  xiaohongshu: {
    width: 900, height: 1200, label: '小红书 · 3:4 图文封面',
    titleFont: 62, titleChars: 12, titleLines: 3, titleTop: 230, titleLineHeight: 88,
    bodyFont: 36, bodyChars: 22, bodyLines: 9, bodyLineHeight: 56,
  },
  douyin: {
    width: 1080, height: 1920, label: '抖音 · 9:16 竖屏封面',
    titleFont: 92, titleChars: 10, titleLines: 4, titleTop: 590, titleLineHeight: 128,
    bodyFont: 46, bodyChars: 21, bodyLines: 9, bodyLineHeight: 68,
  },
}

/** Compute all wrapped copy and dimensions without touching the DOM. */
export function buildPublishCoverLayout(input: PublishCoverInput): PublishCoverLayout {
  const spec = COVER_SPECS[input.platform]
  const title = input.title.trim() || '未命名'
  const body = input.body.replace(/[#*`>\-]/g, ' ').replace(/\s+/g, ' ').trim()
  const tags = [...new Set((input.tags ?? []).map((tag) => tag.trim().replace(/^#/, '')).filter(Boolean))].slice(0, 6)
  const tagText = tags.map((tag) => `#${tag}`).join(' ')
  return {
    width: spec.width,
    height: spec.height,
    platformLabel: spec.label,
    titleFontSize: spec.titleFont,
    bodyFontSize: spec.bodyFont,
    titleLines: splitCardLines(title, spec.titleChars, spec.titleLines),
    bodyLines: body ? splitCardLines(body, spec.bodyChars, spec.bodyLines) : [],
    tagLines: tagText ? splitCardLines(tagText, spec.bodyChars, 2) : [],
    footer: input.footer?.trim() ?? '',
  }
}

/** Render a platform cover PNG in the browser. */
export async function renderPublishCover(input: PublishCoverInput): Promise<Blob> {
  const spec = COVER_SPECS[input.platform]
  const layout = buildPublishCoverLayout(input)
  const { width, height } = layout
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')

  const background = ctx.createLinearGradient(0, 0, 0, height)
  background.addColorStop(0, '#fdf6ec')
  background.addColorStop(0.5, '#f8ecdc')
  background.addColorStop(1, '#f0dfc6')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)

  ctx.fillStyle = '#8c5a2b'
  ctx.fillRect(0, 0, width, 12)

  const margin = input.platform === 'douyin' ? 70 : 60

  // Platform pill.
  const pillText = layout.platformLabel
  ctx.font = `600 ${input.platform === 'douyin' ? 34 : 28}px "PingFang SC", "Microsoft YaHei", sans-serif`
  const pillWidth = ctx.measureText(pillText).width + 56
  const pillHeight = input.platform === 'douyin' ? 62 : 52
  const pillX = (width - pillWidth) / 2
  const pillY = input.platform === 'douyin' ? 280 : 110
  ctx.fillStyle = 'rgba(140, 90, 43, 0.12)'
  ctx.beginPath()
  ctx.roundRect(pillX, pillY, pillWidth, pillHeight, pillHeight / 2)
  ctx.fill()
  ctx.fillStyle = '#8c5a2b'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(pillText, width / 2, pillY + pillHeight / 2 + 1)

  // Title.
  ctx.fillStyle = '#4f2f1c'
  ctx.font = `700 ${layout.titleFontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`
  layout.titleLines.forEach((line, index) => {
    ctx.fillText(line, width / 2, spec.titleTop + index * spec.titleLineHeight, width - margin * 2)
  })

  // Divider.
  const dividerY = spec.titleTop + layout.titleLines.length * spec.titleLineHeight + 28
  ctx.strokeStyle = 'rgba(140, 90, 43, 0.45)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(margin + 40, dividerY)
  ctx.lineTo(width - margin - 40, dividerY)
  ctx.stroke()

  // Body excerpt.
  const bodyStartY = dividerY + spec.bodyLineHeight
  if (layout.bodyLines.length) {
    ctx.fillStyle = '#5f4533'
    ctx.font = `400 ${layout.bodyFontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`
    layout.bodyLines.forEach((line, index) => {
      ctx.fillText(line, width / 2, bodyStartY + index * spec.bodyLineHeight, width - margin * 2)
    })
  }

  // Hashtags.
  if (layout.tagLines.length) {
    ctx.fillStyle = '#a86a3a'
    ctx.font = `500 ${input.platform === 'douyin' ? 38 : 32}px "PingFang SC", "Microsoft YaHei", sans-serif`
    const tagStartY = height - (input.platform === 'douyin' ? 170 : 130)
    layout.tagLines.forEach((line, index) => {
      ctx.fillText(line, width / 2, tagStartY + index * 48, width - margin * 2)
    })
  }

  // Footer.
  if (layout.footer) {
    ctx.fillStyle = 'rgba(140, 90, 43, 0.72)'
    ctx.font = `400 ${input.platform === 'douyin' ? 32 : 28}px "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(`—— ${layout.footer} ——`, width / 2, height - 68, width - margin * 2)
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('封面导出失败'))
    }, 'image/png')
  })
}
