import { checkTextCompliance } from './compliance'

export type PublishPlatformName = 'wechat' | 'xiaohongshu' | 'douyin' | 'zhihu' | 'toutiao' | 'other'

export const PUBLISH_PLATFORMS: readonly PublishPlatformName[] = [
  'wechat', 'xiaohongshu', 'douyin', 'zhihu', 'toutiao', 'other',
]

export const PUBLISH_PLATFORM_LABELS: Record<PublishPlatformName, string> = {
  wechat: '公众号',
  xiaohongshu: '小红书',
  douyin: '抖音',
  zhihu: '知乎',
  toutiao: '头条号',
  other: '其他',
}

/** Maximum recommended title length per platform; null means no local cap check. */
export const PUBLISH_TITLE_LIMITS: Record<PublishPlatformName, number | null> = {
  wechat: 64,
  xiaohongshu: 20,
  douyin: 30,
  zhihu: null,
  toutiao: null,
  other: null,
}

export interface PublishPreflightInput {
  platform: PublishPlatformName
  title: string
  content: string
  hasCover: boolean
  wechatConfigured: boolean
}

export interface PublishPreflightCheck {
  key: string
  label: string
  passed: boolean
  message: string
}

/** Shared pre-publish checklist used by both host routes and UI helpers. */
export function buildPublishPreflight(input: PublishPreflightInput): PublishPreflightCheck[] {
  const title = input.title.trim()
  const content = input.content.trim()
  const checks: PublishPreflightCheck[] = [
    { key: 'title', label: '标题已填写', passed: Boolean(title), message: title ? '' : '请补充标题' },
    { key: 'content', label: '正文已填写', passed: Boolean(content), message: content ? '' : '请补充正文或主题' },
    { key: 'platform', label: '发布平台已选择', passed: input.platform !== 'other', message: input.platform === 'other' ? '建议选择明确平台' : '' },
  ]

  const limit = PUBLISH_TITLE_LIMITS[input.platform]
  if (limit !== null) {
    const label = PUBLISH_PLATFORM_LABELS[input.platform]
    checks.push({
      key: `${input.platform}-title`,
      label: `${label}标题建议不超过 ${limit} 字`,
      passed: title.length <= limit,
      message: title.length <= limit ? '' : `建议缩短标题（当前 ${title.length} 字）`,
    })
  }

  if (input.platform === 'wechat') {
    checks.push(
      { key: 'cover', label: '公众号封面已设置', passed: input.hasCover, message: input.hasCover ? '' : '请先设置封面' },
      { key: 'channel', label: '公众号凭据已配置', passed: input.wechatConfigured, message: input.wechatConfigured ? '' : '请在设置中心配置公众号' },
    )
  } else if (input.platform === 'xiaohongshu' || input.platform === 'douyin') {
    const label = PUBLISH_PLATFORM_LABELS[input.platform]
    checks.push({
      key: 'cover',
      label: input.hasCover ? `${label}封面已设置` : `${label}可自动生成文字封面`,
      passed: true,
      message: input.hasCover ? '' : '未设置封面素材，发布时会自动生成文字封面；建议补充真实封面图',
    })
  }

  const compliance = checkTextCompliance(`${title}\n${content}`)
  checks.push({
    key: 'compliance',
    label: '文案合规预检（共享词库）',
    passed: compliance.passed,
    message: compliance.passed
      ? ''
      : `命中风险词：${compliance.hits.map((hit) => `${hit.word}（${hit.category}）`).join('、')}，建议修改后再发布`,
  })

  return checks
}
