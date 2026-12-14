/**
 * 热点雷达（RedFox）共享 DTO。
 *
 * 上游接口按调用计费；这些类型是 Host 归一化后的稳定契约，客户端只消费
 * 缓存与收藏数据，不接触上游原始结构，也不含任何密钥。
 */

export type HotPlatform = 'kuaishou' | 'douyin' | 'weibo' | 'xiaohongshu'
  | 'baidu' | 'bilibili' | 'zhihu' | 'toutiao'

export type HotRange = 'today' | 'yesterday' | '7d'

export type HotQuery =
  | { kind: 'aggregate'; range: HotRange }
  | { kind: 'platform'; platform: HotPlatform; range: HotRange }

export const HOT_PLATFORM_IDS: HotPlatform[] = [
  'kuaishou', 'douyin', 'weibo', 'xiaohongshu', 'baidu', 'bilibili', 'zhihu', 'toutiao',
]

/** 分平台查询参数（上游编号体系与聚合返回的 plat 编号不同，禁止混用）。 */
export const HOT_PLATFORM_QUERY_PARAM: Record<HotPlatform, string> = {
  kuaishou: '1',
  douyin: '2',
  weibo: '5',
  xiaohongshu: '6',
  baidu: '7',
  bilibili: '8',
  zhihu: '9',
  toutiao: '10',
}

export const HOT_PLATFORM_LABELS: Record<HotPlatform, string> = {
  kuaishou: '快手',
  douyin: '抖音',
  weibo: '微博',
  xiaohongshu: '小红书',
  baidu: '百度',
  bilibili: 'B站',
  zhihu: '知乎',
  toutiao: '今日头条',
}

export interface HotSource {
  id: string
  provider: 'redfox'
  platform: string
  title: string
  url?: string
  firstRankAt?: string
  latestRankAt?: string
  rank?: number
  rankKind: 'best-in-range' | 'reported'
  heat?: string
  heatKind: 'max-in-range' | 'reported'
}

export interface RadarTopic {
  id: string
  kind: 'aggregate' | 'platform'
  title: string
  platforms: string[]
  sources: HotSource[]
  /** 榜单内顺序（从 1 开始），仅表示上游返回顺序，不是全网绝对排名。 */
  order: number
  fetchedAt: string
}

export interface HotListResult {
  items: RadarTopic[]
  cacheState: 'fresh' | 'stale' | 'miss'
  fetchedAt: string | null
  expiresAt: string | null
  error?: { code: string; message: string }
  usage: { attemptedToday: number; dailyLimit: number }
}

export type HotFavoriteStatus = 'saved' | 'drafted' | 'used'

export interface HotFavorite {
  topicId: string
  topic: RadarTopic
  status: HotFavoriteStatus
  note: string
  gzhProjectId: string | null
  createdAt: string
  updatedAt: string
}

export interface HotFavoriteListResult {
  items: HotFavorite[]
  total: number
}

export interface RedFoxSummary {
  enabled: boolean
  hasApiKey: boolean
  cacheTtlMinutes: 30 | 60 | 120
  dailyLimit: number
}

export interface RedFoxConfig {
  enabled: boolean
  apiKey: string
  cacheTtlMinutes: 30 | 60 | 120
  dailyLimit: number
}

/** 爆款文章搜索平台。 */
export type ArticleSearchPlatform = 'gzh' | 'xhs'

export const ARTICLE_PLATFORM_LABELS: Record<ArticleSearchPlatform, string> = {
  gzh: '公众号',
  xhs: '小红书',
}

/** 爆款文章搜索时间范围。 */
export type ArticleSearchRange = '1d' | '7d' | '30d' | 'custom'

export interface ArticleSearchQuery {
  platform: ArticleSearchPlatform
  /** 关键词，可为空（空表示查平台当前爆款）。 */
  keyword: string
  range: ArticleSearchRange
  /** range='custom' 时必填，YYYY-MM-DD（上海时间，不晚于今天）。 */
  customStartDate?: string
  /** 仅小红书分页使用，从 1 开始。 */
  pageNum?: number
}

export interface ArticleSearchItem {
  id: string
  title: string
  author: string
  url?: string
  summary: string
  imageUrl?: string
  publicTime?: string
  /** 浏览/阅读量。 */
  views?: number
  /** 在看/点赞量。 */
  likes?: number
  /** 收藏量（仅小红书）。 */
  collects?: number
  comments?: number
  /** 分享量（仅小红书）。 */
  shares?: number
  relevanceScore?: number
  popularityScore?: number
  recencyScore?: number
  totalScore?: number
}

export interface ArticleSearchResult {
  platform: ArticleSearchPlatform
  items: ArticleSearchItem[]
  total: number
  /** 上游兜底推荐（关键词相关爆款），items 为空或数量不足时展示。 */
  fallbackItems: ArticleSearchItem[]
  relatedSearches: string[]
  /** 小红书分页：是否还有下一页（公众号一次返回全部）。 */
  hasMore: boolean
  usage: { attemptedToday: number; dailyLimit: number }
}

export const REDFOX_ERROR_MESSAGES: Record<string, string> = {
  AUTH: '请检查 RedFox API Key',
  FORBIDDEN: 'RedFox 拒绝了本次访问',
  INSUFFICIENT_BALANCE: 'RedFox 账户余额不足',
  RATE_LIMIT: 'RedFox 请求过于频繁，请稍后再试',
  BAD_REQUEST: '查询参数无效',
  UPSTREAM: 'RedFox 服务暂时不可用',
  TIMEOUT: 'RedFox 请求超时，可能已计费',
  NETWORK: '无法连接到 RedFox 服务',
  BAD_RESPONSE: 'RedFox 返回了无法识别的数据',
  DAILY_LIMIT: '今日调用次数已达上限，次日北京时间 00:00 恢复',
  NOT_CONFIGURED: '请先配置 RedFox API Key',
  DISABLED: '热点数据源未启用',
}
