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

// ---------------------------------------------------------------------------
// 爆款榜单（一期）
// ---------------------------------------------------------------------------

export type RankPlatform = 'gzh' | 'xhs'

export const RANK_PLATFORM_LABELS: Record<RankPlatform, string> = {
  gzh: '公众号',
  xhs: '小红书',
}

export type RankKind =
  | 'gzh-tenw' | 'gzh-original' | 'gzh-strength' | 'gzh-growth' | 'gzh-headline'
  | 'xhs-daily' | 'xhs-weekly' | 'xhs-darkhorse'

export const RANK_KIND_ORDER: RankKind[] = [
  'gzh-headline', 'gzh-original', 'gzh-growth', 'gzh-strength', 'gzh-tenw',
  'xhs-daily', 'xhs-weekly', 'xhs-darkhorse',
]

/** 公众号 10W+/原创榜单分类（上游口径，无美食/民生/时事）。 */
export const GZH_CATEGORIES_TENW = [
  '总排名', '人文资讯', '知识百科', '健康养生', '时尚潮流', '乐活生活', '旅游出行',
  '搞笑幽默', '情感心理', '体育娱乐', '美容美体', '文摘精选', '财富理财', '科技数码',
  '创投商业', '汽车交通', '房产楼市', '职场发展', '教育考试', '学术研究', '企业品牌',
] as const

/** 公众号实力/头条增长榜单分类（上游口径全量）。 */
export const GZH_CATEGORIES_FULL = [
  '总排名', '人文资讯', '知识百科', '健康养生', '时尚潮流', '美食餐饮', '乐活生活',
  '旅游出行', '搞笑幽默', '情感心理', '体育娱乐', '美容美体', '文摘精选', '民生资讯',
  '财富理财', '科技数码', '创投商业', '汽车交通', '房产楼市', '职场发展', '教育考试',
  '学术研究', '企业品牌', '时事新闻',
] as const

/** 小红书榜单分类（上游口径全量）。 */
export const XHS_CATEGORIES = [
  '综合全部', '出行代步', '休闲爱好', '影视娱乐', '数码科技', '医疗保健', '综合杂项',
  '星座情感', '时尚穿搭', '婚庆婚礼', '拍摄记录', '学习教育', '化妆美容', '居家装修',
  '旅行度假', '亲子育儿', '个人护理', '美味佳肴', '职业发展', '宠物天地', '潮流鞋包',
  '日常生活', '科学探索', '新闻资讯', '体育锻炼',
] as const

export interface RankMeta {
  kind: RankKind
  platform: RankPlatform
  label: string
  /** 是否支持分类筛选（不支持时 UI 隐藏分类）。 */
  hasCategory: boolean
  defaultCategory: string
  categories: string[]
  /** 数据更新时间口径（展示用）。 */
  hint: string
}

export const RANK_META: Record<RankKind, RankMeta> = {
  'gzh-tenw': {
    kind: 'gzh-tenw', platform: 'gzh', label: '10W+ 阅读', hasCategory: true,
    defaultCategory: '总排名', categories: [...GZH_CATEGORIES_TENW],
    hint: '每日 18:30 更新昨日数据',
  },
  'gzh-original': {
    kind: 'gzh-original', platform: 'gzh', label: '原创爆款', hasCategory: true,
    defaultCategory: '总排名', categories: [...GZH_CATEGORIES_TENW],
    hint: '每日 18:30 更新昨日数据',
  },
  'gzh-strength': {
    kind: 'gzh-strength', platform: 'gzh', label: '综合实力', hasCategory: true,
    defaultCategory: '总排名', categories: [...GZH_CATEGORIES_FULL],
    hint: '每日 14:00 更新昨日数据',
  },
  'gzh-growth': {
    kind: 'gzh-growth', platform: 'gzh', label: '阅读增长', hasCategory: false,
    defaultCategory: '总排名', categories: [],
    hint: '每日更新昨日数据',
  },
  'gzh-headline': {
    kind: 'gzh-headline', platform: 'gzh', label: '头条增长', hasCategory: true,
    defaultCategory: '总排名', categories: [...GZH_CATEGORIES_FULL],
    hint: '每周一下午更新上周数据',
  },
  'xhs-daily': {
    kind: 'xhs-daily', platform: 'xhs', label: '日榜', hasCategory: true,
    defaultCategory: '综合全部', categories: [...XHS_CATEGORIES],
    hint: '每日 18:00 更新昨日榜单',
  },
  'xhs-weekly': {
    kind: 'xhs-weekly', platform: 'xhs', label: '七日榜', hasCategory: true,
    defaultCategory: '综合全部', categories: [...XHS_CATEGORIES],
    hint: '每日 19:00 更新昨日榜单',
  },
  'xhs-darkhorse': {
    kind: 'xhs-darkhorse', platform: 'xhs', label: '黑马榜', hasCategory: true,
    defaultCategory: '综合全部', categories: [...XHS_CATEGORIES],
    hint: '低粉账号爆款，每日 18:00 更新昨日数据',
  },
}

export interface RankQuery {
  kind: RankKind
  /** 分类（未传或非法时由 Host 使用榜单默认分类）。 */
  category?: string
  /** 榜单日期 YYYY-MM-DD；头条增长榜为统计周周一（Host 自动兜底）。 */
  rankDate?: string
  /** 综合实力榜周期。 */
  rankType?: 'day' | 'week' | 'month'
  /** 头条增长榜页码（1-5）。 */
  page?: number
  startDate?: string
  endDate?: string
}

export interface RankMetric {
  label: string
  value: string
}

export interface RankItem {
  id: string
  /** 榜单内顺序（从 1 开始，分页榜单为页内顺序）。 */
  rank: number | null
  title: string
  author: string
  url?: string
  summary?: string
  coverUrl?: string
  authorAvatar?: string
  publicTime?: string
  category?: string
  metrics: RankMetric[]
  /** 账号标识（用于「查看作品」搜索），上游缺失时不展示入口。 */
  accountId?: string
}

export interface RankResult {
  kind: RankKind
  label: string
  category?: string
  rankDate?: string
  items: RankItem[]
  total: number | null
  cacheState: 'fresh' | 'stale' | 'miss'
  fetchedAt: string | null
  expiresAt: string | null
  /** 只读列表未命中缓存时为 true（客户端提示「需要付费刷新」）。 */
  needsFetch: boolean
  usage: { attemptedToday: number; dailyLimit: number }
  error?: { code: string; message: string }
}

// ---------------------------------------------------------------------------
// 账号搜索与作品列表（一期）
// ---------------------------------------------------------------------------

export type AccountSortType = '_0' | '_2' | '_4'

export interface AccountSearchQuery {
  platform: RankPlatform
  keyword: string
  /** 从 0 开始，每页 +20。 */
  offset: number
  sortType?: AccountSortType
}

export interface AccountInfoItem {
  /** gzh=微信号；xhs=userid。 */
  id: string
  platform: RankPlatform
  name: string
  avatar?: string
  description?: string
  fans?: number
  works?: number
  category?: string
  verify?: string
  extra: Record<string, string>
}

export interface AccountSearchResult {
  platform: RankPlatform
  keyword: string
  items: AccountInfoItem[]
  total: number | null
  hasMore: boolean
  usage: { attemptedToday: number; dailyLimit: number }
}

export interface AccountWorkQuery {
  platform: RankPlatform
  accountId: string
  accountName?: string
  offset: number
  sortType?: AccountSortType
}

export interface AccountWorkItem {
  id: string
  title: string
  url?: string
  summary?: string
  coverUrl?: string
  publicTime?: string
  views?: number
  likes?: number
  comments?: number
  shares?: number
  collects?: number
  original?: boolean
}

export interface AccountWorksResult {
  platform: RankPlatform
  account: { id: string; name: string; avatar?: string }
  items: AccountWorkItem[]
  hasMore: boolean
  usage: { attemptedToday: number; dailyLimit: number }
}

// ---------------------------------------------------------------------------
// 灵感收藏（存为灵感）
// ---------------------------------------------------------------------------

export type InspirationSourcePlatform = 'gzh' | 'xhs' | 'hotspot'

export interface SavedInspiration {
  id: string
  title: string
  summary: string
  author: string
  sourceUrl: string | null
  sourcePlatform: InspirationSourcePlatform
  /** 来源描述（如「公众号 · 原创爆款」）。 */
  sourceLabel: string
  coverUrl: string | null
  createdAt: string
}

export interface SaveInspirationInput {
  title: string
  summary?: string
  author?: string
  sourceUrl?: string
  sourcePlatform: InspirationSourcePlatform
  sourceLabel?: string
  coverUrl?: string
}

// ---------------------------------------------------------------------------
// 单篇内容拆解（二期）
// ---------------------------------------------------------------------------

export interface WorkDetailQuery {
  platform: RankPlatform
  /** gzh=作品 uuid；xhs=笔记 id（与 url 至少传一个）。 */
  workId?: string
  /** gzh=文章链接（mp.weixin.qq.com）；xhs=笔记链接。 */
  url?: string
}

export interface WorkDetail {
  platform: RankPlatform
  title: string
  author: string
  url?: string
  /** 正文纯文本（公众号实时全文 / 小红书笔记正文）。 */
  content: string
  coverUrl?: string
  publicTime?: string
  views?: number
  likes?: number
  collects?: number
  comments?: number
  shares?: number
  /** 上游返回但未单独映射的展示字段。 */
  extra: Record<string, string>
  usage: { attemptedToday: number; dailyLimit: number }
}

/** 异步任务提交结果（评论/视频转文字，上游只返回 taskId）。 */
export interface TaskSubmitResult {
  taskId: string
  message: string
  usage: { attemptedToday: number; dailyLimit: number }
}

export interface CommentItem {
  id: string
  author: string
  avatar?: string
  content: string
  time?: string
  likes?: number
  replies: CommentItem[]
}

export interface CommentTaskResult {
  status: 'pending' | 'done'
  taskId: string
  items: CommentItem[]
  /** pending 时的提示（如「评论数据约 24 小时后可见」）。 */
  message?: string
  usage: { attemptedToday: number; dailyLimit: number }
}

export interface TranscriptTaskResult {
  status: 'pending' | 'done'
  taskId: string
  title?: string
  text: string
  message?: string
  usage: { attemptedToday: number; dailyLimit: number }
}
