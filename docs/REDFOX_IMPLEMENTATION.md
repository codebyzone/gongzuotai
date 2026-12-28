# 拍片哥工作台 · RedFox 热点雷达技术实施文档

> 版本：1.0 | 日期：2026-12-14 | 目标仓库：https://github.com/paipiange2/gongzuotai
> 交付目标：在现有 DeepSeek Harness 插件中实现可用、可测试、可发布的热点雷达，而非独立网站或静态 Demo。
> 本文供 Codex / 编程 Agent 直接实施。本文所示新增类型、路由、目录为实施契约；已存在文件与上游公开 API 已核对，未使用真实付费密钥联调。

## 1. 任务目标及范围

实现「热点雷达」入口，使用用户自己的 RedFox API Key 获取聚合热点和分平台热榜，将热点转为可收藏的创作选题，一键进入现有公众号工坊。保持 AIHOT、TopHub 现有能力不变。所有请求从本地 Harness Host 发出，使用现有 SQLite，不引入额外服务器、Python SDK、Redis 或新原生依赖。

### 1.1 V1 必须完成

- [ ] 设置中心新增热点数据源：RedFox 开关、API Key、测试连接、删除密钥、刷新及日调用限制。
- [ ] 热点雷达：全网聚合 TOP10、分平台榜单、关键词筛选、时间范围、详情、来源跳转、手动刷新。
- [ ] Host 侧统一 HTTP 客户端、响应校验、时间解析、错误分类、缓存、并发合并、计费保护。
- [ ] 本地收藏、已创作标记、公众号草稿联动及最近同类选题提示。
- [ ] 首页热点小组件（只读缓存，不自动产生付费请求）。
- [ ] 原有公众号热点选题增加可选 RedFox 来源，不破坏原有接口及 6–8 条候选约束。
- [ ] SQLite 无损迁移、Host 鉴权、真实插件回归、响应式 UI、文档和第三方声明。

### 1.2 后续版本

V1.1：AI 选题分析、公众号爆文/小红书爆款 API、小红书/漫画/视频草稿联动；V1.2：真实历史趋势、关键词订阅、账号监控。预留扩展接口，但第一版不为后续功能引入多余表、服务或假按钮。关键词筛选 V1 在已加载的榜单本地执行；独立「全网关键词热搜查询」付费端点需取得官方完整请求/响应后再实现，不猜路径，不声称本地筛选等于全网搜索。

## 2. 现有项目核对与开发约束

已读取 main 的 README 和以下文件。实施前须重新拉取当前分支，阅读根目录 `AGENTS.md`、`docs/architecture.md` 及现有测试，确认代码是否又有变化。

| 实际文件 | 当前职责 / 本次处理 |
|---|---|
| `src/host/gzh/HotTopicProvider.ts` | AIHOT/TopHub 适配、去重、时间窗口、评分、近期重复提示；增加可选 RedFox 适配 |
| `src/host/gzh/GzhPipelineService.ts` | `hotTopics()` 调用热点提供器；`createProject()` 校验并创建公众号项目 |
| `src/host/api/routes/gzh.ts` | 现有 `/api/paipiange.gzh.hottopics` 与 `/api/paipiange.gzh.projects` |
| `src/host/textgen/aihot.ts` | 现有 Host 代理模式，可参考但不要修改请求协议 |
| `src/host/storage/SettingsRepository.ts` | `app_settings`、Host 私有配置和脱敏摘要 |
| `src/host/storage/migrations.ts` | 查阅时最新迁移版本为 19；拟新增 20，若已有新版本则使用下一可用版本 |
| `src/host/api/routes.ts`、`routes/shared.ts` | 注册精确路径、ApiDeps、共享响应工具 |
| `src/client/app/PaipiangeRoot.tsx` | PageId / StudioId、导航和目标项目打开 |
| `src/client/app/data.ts`、`chrome.tsx`、`WorkspacePage.tsx` | 页面枚举、侧栏和工作区设置入口 |
| `src/client/app/HomePage.tsx` | 首页组件 |
| `src/client/app/gzhStudio/GzhStudioPage.tsx` | 公众号选题与项目界面 |
| `src/client/app/hostClient.ts`、`hostClient/` | Host HTTP 调用与鉴权契约 |
| `src/shared/gzh/types.ts` | 公众号共享类型及创建校验相关契约 |

现有 Host 使用 Web Fetch API 的 Request/Response，Harness webServer **仅支持精确路径，不能使用 `/topics/:id`**。ID 通过 query 或 JSON body 传入。使用现有注册器及鉴权机制，禁止新增绕过鉴权的监听端口。现有公众号流水线、任务、发布、备份、模型选择保持原样；不得直接写公众号项目数据库绕过服务层。

## 3. 总体架构

```mermaid
flowchart TD
  UI[React 热点雷达 / 首页 / 公众号选题] --> HC[现有 Host Client]
  HC --> R[Harness 已鉴权精确路由]
  R --> S[HotSpotService]
  S --> C[SQLite 缓存与调用预算]
  S --> P[RedFoxApiClient]
  P --> RF[redfox.hk HTTPS]
  S --> F[收藏与选题记录]
  S --> G[现有 GzhPipelineService]
  GP[现有 HotTopicProvider] --> S
  GP --> A[AIHOT / TopHub 原有逻辑]
```

数据流：Client 读本地缓存 → 用户明确刷新 → Host 校验配置和日限额 → 同 key 并发合并 → RedFox 调用 → 校验/归一化 → 事务写缓存 → Client 渲染。搜索、收藏、打开详情均不应产生第三方费用。用户打开公众号创建页只读取已缓存 RedFox 数据；付费刷新由热点雷达统一管理。

## 4. RedFox 上游 API 契约

参考官方文档（2026-12-14 核对公开索引）：
- 聚合：https://redfox.hk/apis/all/API_1789098515117
- 分平台：https://redfox.hk/apis/all/S28Q6HUD
- API 总入口：https://redfox.hk/apis
- 全网热点 Skill：https://t.redfox.hk/skills/no/KJq7uXHY/
- 密钥：登录 https://redfox.hk/ 后进入控制台 API 密钥管理。

接口为按调用计费，公开标价最低 0.03 元/次起，具体按账号及端点实际价格。HTTP 成功不代表业务成功：响应业务码 `2000` 才是成功，`data` 应为数组。以下示例字段为接口事实，示例记录为虚构测试夹具，不是真实热榜。

### 4.1 聚合 TOP10

`POST https://redfox.hk/story/api/hotKeyword/list`

```bash
curl -X POST 'https://redfox.hk/story/api/hotKeyword/list' \
  -H "REDFOX_API_KEY: $REDFOX_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"startDate":"2026-12-14 00:00:00","endDate":"2026-12-14 12:00:00"}'
```

```ts
interface RFEnvelope<T> {
  code: number
  msg?: string
  message?: string
  data: T
}
interface RFAggregateRow {
  keyword: string
  plats: string[]
  hotSpotList: Array<{
    hotId?: string
    title: string
    plat?: number
    platName?: string
    url?: string
    firstRankTime?: string
    latestRankDate?: string
    maxHotScore?: number
    maxPosition?: number
    topOfTheDayTime?: string
  }>
}
```

聚合记录展示 keyword 为事件主题；hotSpotList 为各条关联热搜；plats 可能包含未在 hotSpotList 返回详情的平台，不要补造链接。按上游顺序展示 TOP10，不把数组顺序称为实时全网绝对排名。聚合的 maxPosition/maxHotScore 为查询期内的最高表现，不是当前排名或当前热度。`plat` 与分平台查询的编号体系不同（文档示例快手 plat=19，查询参数却为 1），禁止直接复用映射，应优先使用 platName。

### 4.2 分平台热点榜

`GET https://redfox.hk/story/api/hotSpot/getListByPlatform?platform=2&startDate=2026-12-14&endDate=2026-12-14`

```bash
curl -G 'https://redfox.hk/story/api/hotSpot/getListByPlatform' \
  -H "REDFOX_API_KEY: $REDFOX_API_KEY" \
  --data-urlencode 'platform=2' \
  --data-urlencode 'startDate=2026-12-14' \
  --data-urlencode 'endDate=2026-12-14'
```

| 平台标识 | 参数 platform | 显示名称 |
|---|---:|---|
| kuaishou | 1 | 快手 |
| douyin | 2 | 抖音 |
| weibo | 5 | 微博 |
| xiaohongshu | 6 | 小红书 |
| baidu | 7 | 百度 |
| bilibili | 8 | B站 |
| zhihu | 9 | 知乎 |
| toutiao | 10 | 今日头条 |

```ts
interface RFPlatformRow {
  gmtCreate: string
  hotCount: string
  index: number
  title: string
  url?: string
}
```

此端点起止日期格式为 `yyyy-MM-dd`，不同于聚合接口。文档声明按热度降序排列，榜单是查询日期范围内收录的热点，不应包装成分钟级实时榜。`gmtCreate` 为上榜时间，非新闻发生时间。V1 界面默认展示今日和昨日，不发起未来日期或逐小时批量查询。真实接口是否接受同日起止、日期边界及最大回溯范围，必须用少量付费测试确认；若要求下一日截止，应修改日期适配层及缓存键，禁止在失败后静默多次重试扣费。

### 4.3 时间约定

内部时间统一 UTC ISO 8601 或 Unix 毫秒；上游无时区时间暂按 Asia/Shanghai 解释（待实测确认）。禁止直接 `new Date('2026-12-14 12:00:00')` 依赖用户机器时区。使用 `Intl.DateTimeFormat` 的 formatToParts 构造上海时间，输入合法性与日期回读校验。聚合默认今日 00:00 到当前已过去的整点，午夜第一小时使用当前时间或明确显示暂无完整小时数据；时间范围可扩展至近 7 天，需遵守供应商真实限制。分平台仅支持日期粒度。UI 分别显示「上榜时间」「数据获取时间」，事件发生时间未知时不填。

## 5. 文件及模块设计

```text
src/
  shared/hotspot/types.ts                # 公共 DTO 和枚举
  host/
    redfox/
      RedFoxApiClient.ts                # HTTPS 请求、错误映射、解析
      RedFoxApiClient.test.ts
      normalize.ts                     # 聚合/分榜映射
      normalize.test.ts
      timeRange.ts
      timeRange.test.ts
    hotspot/
      HotSpotService.ts                 # 缓存、预算、并发、收藏、创建草稿
      HotSpotService.test.ts
    storage/
      HotTopicRepository.ts             # SQLite 数据访问
      HotTopicRepository.test.ts
    api/routes/
      hotspot.ts                        # 新路由
      hotspot.test.ts
  client/app/
    hotspot/
      HotSpotPage.tsx
      HotSpotDetail.tsx
      HotSpotSettings.tsx
      HomeHotSpotWidget.tsx
      hotspot.css
    hostClient/hotspot.ts               # 使用现有请求基础函数
```

在 Host 装配入口（搜索 `registerApiRoutes` 调用点）构造单例 repository/service，注入 `ApiDeps` 及 GzhPipelineService 所需只读适配器，不能每次请求重新创建缓存与并发锁。修改 `PageId`、导航菜单、页面标题、搜索入口、Root 渲染分支与通用 WorkspacePage 排除条件，避免同一页渲染两份。所有新增 i18n 字符串随现有 locale 体系维护。

## 6. 共享类型与归一化

```ts
export type HotPlatform = 'kuaishou' | 'douyin' | 'weibo' | 'xiaohongshu'
  | 'baidu' | 'bilibili' | 'zhihu' | 'toutiao'
export type HotQuery =
  | { kind: 'aggregate'; range: 'today' | 'yesterday' | '7d' }
  | { kind: 'platform'; platform: HotPlatform; range: 'today' | 'yesterday' | '7d' }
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
```

ID 由 Node 内置 crypto SHA-256 截断生成。聚合 `hash('redfox:aggregate:'+normalizedKeyword)`；分平台 `hash('redfox:platform:'+platform+':'+normalizedTitle)`；来源优先 `hotId`，无则 `hash(platform+title+safeUrl)`。字符串采用 NFKC、去首尾空格、空白折叠及大小写归一，不删除所有 URL 查询参数（微博/抖音搜索常靠 query 区分）。仅允许 http/https 链接，不允许带账号密码或可执行 URL。截断超长字段，空标题过滤，未知可选字段保留 undefined；整个响应结构错误抛 BAD_RESPONSE，真实空数组是成功空榜。聚合 sources 按稳定 ID 去重，plats 合并去重；分榜保留不同标题、不同平台，禁止将跨平台绝对热度数值直接相加。UI 以源数据标注热度单位及排名含义，不做伪流量预测。

## 7. Host HTTP 客户端实现

以下为核心参考代码，实施时按仓库 lint / test 约定补齐运行时校验、类型及日志。没有外部依赖。

```ts
const BASE = 'https://redfox.hk'
const PATHS = {
  aggregate: '/story/api/hotKeyword/list',
  platform: '/story/api/hotSpot/getListByPlatform',
} as const

type RFErrorCode = 'AUTH' | 'FORBIDDEN' | 'INSUFFICIENT_BALANCE' | 'RATE_LIMIT'
  | 'BAD_REQUEST' | 'UPSTREAM' | 'TIMEOUT' | 'NETWORK' | 'BAD_RESPONSE'
class RedFoxError extends Error {
  constructor(public code: RFErrorCode, message: string) { super(message) }
}
function classify(code: number): RFErrorCode {
  if ([401, 3103, 3105].includes(code)) return 'AUTH'
  if (code === 403) return 'FORBIDDEN'
  if ([3201, 3202].includes(code)) return 'INSUFFICIENT_BALANCE'
  if ([429, 4004].includes(code)) return 'RATE_LIMIT'
  if ([400, 1001, 1002, 1003].includes(code)) return 'BAD_REQUEST'
  return 'UPSTREAM'
}
export class RedFoxApiClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}
  async request(kind: keyof typeof PATHS, apiKey: string,
    params: Record<string, string>): Promise<unknown[]> {
    const url = new URL(PATHS[kind], BASE)
    if (kind === 'platform') Object.entries(params).forEach(([k,v]) => url.searchParams.set(k,v))
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 15000)
    try {
      const res = await this.fetcher(url, {
        method: kind === 'aggregate' ? 'POST' : 'GET',
        headers: { REDFOX_API_KEY: apiKey, Accept: 'application/json',
          ...(kind === 'aggregate' ? { 'Content-Type': 'application/json' } : {}) },
        body: kind === 'aggregate' ? JSON.stringify(params) : undefined,
        signal: ctrl.signal,
        redirect: 'error', // 不把密钥发给重定向目的地
      })
      if (!res.ok) throw new RedFoxError(classify(res.status), `RedFox HTTP ${res.status}`)
      // 实施时改为带上限的流读取，例如 2 MiB，防止异常响应占满内存。
      const raw = await res.json().catch(() => {
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 返回非 JSON 数据')
      }) as Partial<RFEnvelope<unknown>> | null
      if (!raw || typeof raw.code !== 'number') throw new RedFoxError('BAD_RESPONSE', '响应结构错误')
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), `RedFox 业务错误 ${raw.code}`)
      if (!Array.isArray(raw.data)) throw new RedFoxError('BAD_RESPONSE', '热点列表结构错误')
      return raw.data
    } catch (e) {
      if (e instanceof RedFoxError) throw e
      if (ctrl.signal.aborted) throw new RedFoxError('TIMEOUT', '请求超时，可能已计费')
      throw new RedFoxError('NETWORK', 'RedFox 网络请求失败')
    } finally { clearTimeout(timer) }
  }
}
```

生产要求：白名单固定 host/path，不接受前端传任意 URL。调用层区分两种业务参数，禁止把未知 query 直接透传。禁用自动重试，包括超时、5xx、429；用户手动重试前提示可能额外收费。网络失败也可能已被供应商计费，预算统计按尝试保守计数。只记录请求种类、耗时、错误分类，禁止记录密钥、请求头、响应原文或用户完整关键词。支持注入 fetch、clock 方便测试。

## 8. 设置、安全与费用控制

新增 `redfox.config` 到现有 `app_settings`；完整配置仅 Host 访问。

```ts
interface RedFoxConfig {
  enabled: boolean // 默认 false
  apiKey: string
  cacheTtlMinutes: 30 | 60 | 120 // 默认 60
  dailyLimit: number // 默认 20，允许 1..200
}
interface RedFoxSummary {
  enabled: boolean
  hasApiKey: boolean
  cacheTtlMinutes: 30 | 60 | 120
  dailyLimit: number
}
```

保存 API Key 使用单独 PATCH 或 POST；空字符串视作不修改，`clearApiKey: true` 才删除并禁用。请求体禁止回显；Host 端使用项目现有凭证保管策略；优先复用已有安全存储机制，若仅有私有 SQLite，明确告知并限制文件权限，不能声称已加密。所有备份、导出及诊断路径必须排除新密钥或按现有加密备份契约处理并测试。普通设置 GET、前端 store、localStorage、日志、崩溃上报均不含密钥。切换/删除密钥时清除旧账号缓存及未完成请求写回资格（配置 generation），收藏保留为本地已保存选题；如供应商条款不允许保留则相应调整。日预算跨换 Key 仍保留本机计数，不通过切换密钥重置。禁用来源后不再远程调用。

连接测试只在用户确认「可能扣费一次」后发起聚合请求，复用正常刷新与预算；不提供虚假免费连接检测。测试成功则缓存榜单，不额外请求。V1 不默认后台轮询，不在打开首页、切换 Tab、搜索输入或重启应用时自动扣费。显式刷新按钮首次加载缺失数据时标注可能收费；已新鲜缓存默认复用，强制刷新需确认并受 60 秒最小间隔限制。

## 9. SQLite 迁移

采用当前 migration runner 的下一版本（读取时 v19，拟 v20）。使用事务及现有备份规则。V1 仅需三张表，避免为尚未实现的趋势系统提前拆六张表。缓存 JSON 内保留规范化 DTO，收藏使用独立快照，缓存过期不影响用户选题。

```sql
CREATE TABLE IF NOT EXISTS hotspot_cache (
  cache_key TEXT PRIMARY KEY,
  query_json TEXT NOT NULL,
  items_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hotspot_cache_expiry ON hotspot_cache(expires_at);
CREATE TABLE IF NOT EXISTS hotspot_favorites (
  topic_id TEXT PRIMARY KEY,
  topic_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'saved' CHECK(status IN ('saved','drafted','used')),
  note TEXT NOT NULL DEFAULT '',
  gzh_project_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hotspot_favorites_updated ON hotspot_favorites(updated_at DESC);
CREATE TABLE IF NOT EXISTS hotspot_usage (
  usage_day TEXT PRIMARY KEY,
  attempted INTEGER NOT NULL DEFAULT 0 CHECK(attempted >= 0)
);
```

预算以北京时间自然日计算。调用前 transaction：若无当日行则 INSERT 默认 0，随后条件 UPDATE `attempted=attempted+1 WHERE usage_day=? AND attempted<?`，仅 changes=1 才允许发出请求。不能收到响应才计数；进程重启也不清零。每日统计只是本机请求上限，不是供应商账单。缓存保留 7 天供失败回退（只在对应查询键内），过期数据明确标记；清理旧缓存及 90 天前预算记录时不得删收藏。若供应商协议限制缓存期限，采用更短期限。无效 JSON 或旧版本 DTO 视作缓存 miss，不造成插件崩溃。

## 10. Service、缓存和刷新算法

缓存 key 使用稳定的 `provider + schemaVersion + query.kind + platform + normalizedRange`；normalizedRange 使用实际开始/结束边界。今日聚合按日期和 TTL 刷新，聚合滚动整点参数保存在 query_json，不为每秒创建新 key。昨天/近 7 日与今日区分，跨午夜重新计算；账号更换清空缓存。强制刷新仍受冷却、预算、并发规则。读缓存与刷新分离：GET 绝不发送 RedFox 请求，POST refresh 才发送。

```ts
// 伪代码：所有调用方复用同一个 service 实例
async refresh(query, force = false) {
  validateQuery(query)
  assertRedFoxEnabledAndConfigured()
  const key = makeCacheKey(query, clock.now())
  if (inflight.has(key)) return inflight.get(key)
  const cached = repo.getCache(key)
  if (!force && isFresh(cached)) return toResult(cached)
  // 下面由同一个 promise 管理；同步占位，避免 await 前后竞态
  const work = Promise.resolve().then(async () => {
    enforceCooldown(key, 60_000)
    const generation = currentConfigGeneration()
    repo.reserveAttempt(shanghaiDay(), config.dailyLimit)
    try {
      const rows = await redfox.request(kind, config.apiKey, buildParams(query))
      const items = normalize(rows, query)
      assertGenerationUnchanged(generation)
      repo.upsertCache(key, items, query, ttl)
      return toResult(repo.getCache(key))
    } catch (error) {
      // 禁用/换 Key 时不能把旧账号缓存或结果返给新账号
      assertGenerationUnchanged(generation)
      if (cached && isWithinRetention(cached)) return staleResult(cached, error)
      throw error
    }
  })
  inflight.set(key, work)
  try { return await work } finally { inflight.delete(key) }
}
```

实现时需让预算、冷却、配置版本判断覆盖错误分支；冷却按请求发出时刻记录，进程重启至少保留日预算。全局 RedFox 并发上限 1–2；V1 只查询当前选择的平台，不批量 fan-out 八个平台。切换页签只读已有缓存。处理多个调用者取消时，不因某个 Client 断开而取消其他调用者共享的请求；Host 关闭时主动释放资源。失败有缓存时返回 stale+error，没缓存时返回明确错误，不能以 mock 兜底。

## 11. 工作台内部 API

沿用现有 `json/error` helper、鉴权、错误响应格式及 GET/POST 约定。以下为新增路由契约，统一前缀 `/api/paipiange.hotspot.`。不要建立动态路径。

| 方法 | 路径后缀 | 输入 | 输出/行为 |
|---|---|---|---|
| GET | settings | 无 | `{settings: RedFoxSummary}` |
| POST | settings | `{enabled?,apiKey?,clearApiKey?,cacheTtlMinutes?,dailyLimit?}` | 脱敏 summary |
| POST | test | `{confirmPaid:true}` | 同 refresh 的聚合结果；最多一次调用 |
| GET | list | `kind,platform?,range` | HotListResult，只读缓存 |
| POST | refresh | `{query,force?:boolean,confirmPaid:true}` | HotListResult，唯一主要付费入口 |
| GET | favorites | `status?,q?,limit?,offset?` | `{items,total}`，分页查询 |
| POST | favorite | `{topicId,query}` | 由 Host 查缓存生成收藏快照；重复操作幂等 |
| POST | favorite.update | `{topicId,note?,status?}` | 更新后的记录 |
| POST | favorite.delete | `{topicId}` | `{ok:true}` |

公众号创建使用现有 `POST /api/paipiange.gzh.projects`，不新建重复的流水线路由。若需要 Host 端原子创建+关联收藏，增加 `POST /api/paipiange.hotspot.createGzhDraft`（见下一节），必须复用 `gzh.createProject()`，确认其事务契约，不能直接 SQL 插入项目。

示例 GET 返回（纯示意）：

```json
{"items":[],"cacheState":"miss","fetchedAt":null,"expiresAt":null,"usage":{"attemptedToday":0,"dailyLimit":20}}
```

错误响应 `{error:"请检查 RedFox API Key",errorCode:"REDFOX_AUTH"}`。本地参数非法 400；未配置 409；供应商认证/权限 502（不要与 Harness 自身 401 混淆）；余额不足 402；上游限频/日预算 429；上游不可用 502/503；超时 504。错误文本脱敏，不透传上游 msg 原文。限额耗尽提示次日北京时间 00:00 恢复；不保证 RedFox 余额充足。收藏 note 限 2000 字符，关键词限 100 字符，分页最多 100 条。

## 12. 与原公众号工坊联动（关键）

### 12.1 原有热点选择器兼容

当前 `HotTopicProvider.fetchHotTopics` 默认把 limit 钳制在 6–8；AIHOT 与 TopHub 根据 category 选择，并非默认每次同时调用。保留逻辑，新增可选 `source: 'redfox'` 路由参数，并由 `GzhPipelineService.hotTopics` 注入只读 RedFox 缓存适配器；默认不选择 RedFox，不发起付费 API。将 RadarTopic 映射为已有 `HotTopicItem`：`source:'redfox'`、title、代表性安全链接、platform、rank（若语义一致）、heat、explanation。score 使用榜内顺序归一，仅供排序，不是热度或预测。不要将上榜时间伪造为 publishedAt/eventAt；按实际查询区间标注 window，分榜不支持 2h 时提示不支持。保留近期标题相似度提示。`sourcesUsed` 仅包含实际有结果的来源；空缓存显示去热点雷达刷新，不伪称已核验。现有无 source 请求返回结构及行为保持一致。

### 12.2 一键写公众号

详情或收藏卡点击「写公众号」打开确认对话框，预填 topic、sourceUrls（去重后的 HTTPS/HTTP 热搜链接）、创作风格（用户当前偏好）、补充要求。用户可修改、补充真正的新闻原文 URL，明确提示热搜搜索链接不是事实核验来源。

使用现有表单及 GzhCreateInput 校验。示例（确认实际分支的枚举及必填参数）：

```ts
const input = {
  topic: topic.title,
  sourceUrls: uniqueSafeUrls(topic.sources),
  mode: 'simple',
  styleId: selectedExistingStyleId,
  reviewMode: 'manual',
  autoSyncWechatDraft: false,
  generateImages: false,
  imageCount: 0, // 若现有校验不允许 0，采用现有禁用生图的合法默认值
  coverMode: 'none',
  extraRequirement: '以下链接为热点发现线索，不能作为已证实新闻事实。请核验原始资料并标明不确定信息。',
}
// 使用现有 hostClient 中公众号创建方法，而非新 fetch 跨域请求。
```

创建成功后使用 Root 现有 `gzhTargetProjectId` / 打开项目回调进入工坊；不得自动启动九节点生成、自动生图或同步微信草稿。用户主动点击现有生成按钮后才消费模型额度。通过收藏状态 `drafted` 保存 projectId，点击二次优先打开已有项目；用户可明确选择新建版本。项目成功创建但收藏写入失败时展示实际项目 ID，允许修复关联，不能盲目重建。实现端到端 double-click / 重试幂等：可使用 Host 的 requestId + 唯一约束（如采用新表须新增相应迁移），或在单例服务用每 topic 锁、已关联项目检查并在同一可用事务内落库；不得声称仅靠禁用按钮保证重启后幂等。手动标记 used 与创建草稿区分，不能把草稿等同已发布。

### 12.3 AI 分析（V1.1 设计）

通过现有 textBackend 统一后端，显式选择模型并点击分析才调用。输入只包含热点标题、来源、时间、用户领域，全部视为不可信数据，不执行其中指令。输出 JSON：`audience, angles[{title,reason,format}], evidenceNeeded[], riskNotes[]`；做长度、数组、枚举校验，显示为建议，未核验信息不得当事实输出。缓存键包含 topic 数据摘要、后端/模型、领域及 prompt 版本。不要承诺爆款概率。小红书、漫画、Muse 联动只预填选题或脚本提示词，复用真实工坊，不把文章强塞到 Muse 生视频接口。

## 13. UI / 交互规范

使用现有暖棕金主题、CSS token、图标库及基础组件。不要重画工作台或使用 iframe。侧栏「运营与发现」新增热点雷达入口；首页展示缓存前 5 条及「查看全部」；设置中心新增热点数据源区块。

```text
热点雷达                                  [数据源设置] [刷新（可能收费）]
[全网热点] [分平台热榜] [我的选题]
[今日 ▼] [当前列表关键词搜索...]              更新于 12:00 / RedFox
01 事件关键词                        [收藏] [写公众号]
   微博 · 抖音 · B站  |  展开关联热搜
02 ...
```

- 聚合：显示跨平台标签、关联热搜展开、来源链接、最高排名/热度标签，保持上游排序。
- 分榜：平台切换、日期范围、榜单、上榜时间；切平台不自动扣费；缓存缺失显示「加载此平台（可能收费）」按钮。
- 搜索：对已加载当前榜单标题、平台、关联标题做本地过滤，输入不产生 API；没有结果提示「当前榜单无匹配」，不是全网没有热点。
- 收藏：列表、搜索、备注、已创建草稿及已创作筛选、恢复打开项目、取消收藏二次确认（有备注或项目关联时）。
- 状态：未配置、未加载、加载中、成功空列表、缓存新鲜、过期、部分来源不可用、余额不足、认证失败、超时、日预算到达、Host 不可用。不要在生产显示 demo 热点。
- 首页/公众号内的自动展示只读 cache；设置测试及付费刷新明确显示剩余本机调用次数。
- 桌面 1280×774、移动 390×844（至少 375px）、键盘操作、减少动画；列表长标题换行、可见焦点、空态 aria-live、详情抽屉可关闭；来源链接通过现有安全外链打开方式。
- 浏览器 `pnpm dev` 不应直接访问付费 API，不存真实密钥；仅测试 fixture 或 Host 不可用提示，生产不回退模拟数据。

## 14. 测试计划与验收

使用仓库现有测试 runner 与 Mock fetch，不在 CI 请求真实付费 API。所有 fixture 明确标注为测试数据。

| 测试层 | 必须覆盖 |
|---|---|
| HTTP | GET/POST 精确 URL、header、参数格式、2000、HTTP 200+3201、3103、3105、4004、429、5xx、超时、非 JSON、错误 data、拒绝重定向、响应大小限制 |
| 归一化 | 两个榜单正常/空/坏条目；平台编号区别；URL 含 query；重复 ID、未知时间、不把 max 当 current；无时区时间解析 |
| 时间 | 北京时间跨午夜、月底、UTC/东京机器、近 7 天、禁止未来查询 |
| SQLite | v19→下一版本迁移、已有文章/素材/队列不丢、旧库自动升级、备份/恢复、损坏缓存、TTL 清理不删收藏 |
| 费用 | GET/list、首页、搜索、详情零调用；并发同 key 只发一次；新鲜缓存复用；force 冷却；余额不足不重试；失败计尝试；重启预算保留；不同 key 总预算原子限制 |
| 安全 | 未鉴权拒绝；脱敏配置；备份/导出无明文新密钥；清除/换 key 后旧 in-flight 不写回；恶意 URL、标题 XSS、任意 baseURL 不可用 |
| 兼容 | AIHOT/TopHub 旧接口与默认分类不变；未配置 RedFox 原有功能正常；候选 limit 仍 6–8 上限逻辑；真实 Host/Client 鉴权通路 |
| 创作 | 收藏幂等、重启仍存在、选择风格、创建 draft、打开真实项目、来源保留、重复点击不多建项目、不自动消费模型额度或推送微信 |
| UI | 1280×774、390×844、375px、空态/错误/加载、深浅主题、键盘、减少动画 |

本地执行（具体脚本以当前 package.json 为准）：

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm dev
# 部署到实机 Harness 时按仓库约定，避免手工覆盖 native ABI
bash scripts/deploy.sh
```

真实 RedFox 联调需用户自行配置 Key，并事先确认允许产生少量费用：一次聚合、一次分平台，检查业务码、响应实际结构、时区、同日边界、可用历史范围、实际扣费；验证缓存命中无额外调用；必要时再做一次预算内明确授权请求。不得把真实 key、真实账单、付费响应全文提交 Git。无 Key 时可完成 mock 测试和真实 Harness 本地回归，但发布说明标记「RedFox 真实接口尚未验证」，不能称已联调成功。

## 15. 开发顺序和交付清单

1. 拉取仓库、读 AGENTS、确认现有实现及迁移版本，运行基线 typecheck/test，记录已有失败；创建 feature 分支，不覆盖无关改动。
2. 共享 DTO、日期转换、RedFoxApiClient、归一化和 unit tests。
3. SettingsRepository、迁移、Repository、缓存、费用保护、Host 单例、精确路由与鉴权测试。
4. Host Client、设置界面、热点雷达、详情、收藏、首页只读组件、移动适配。
5. 公众号现有选题适配、创建项目联动和幂等、回归测试。
6. README、CHANGELOG、第三方声明（外部数据源不是 MIT 授权的数据集）、用户配置说明及费用提示。核实 RedFox 条款是否允许本地缓存、展示与导出，不转售上游数据，不打包真实榜单。
7. 完成 typecheck/test/build、实机 Harness 验收、真实 API 验证（有 Key 且获授权时）。

最终交付：完整源代码及测试；新增/修改文件清单；迁移及备份兼容说明；实际测试命令及结果；真实 UI 截图（不得使用 AI 模拟作为已完成证明）；真实 API 联调状态、未解决问题；更新安装及使用文档。未经明确要求不要自动发布 npm 或推送远端主分支。

## 16. 给 Codex 的执行指令（可直接复制）

> 阅读当前仓库 AGENTS.md 及本文件 REDFOX_IMPLEMENTATION.md。以当前实际源码为准，按第 15 节顺序完整实现 V1 热点雷达。不要只输出代码片段或方案，直接修改项目、运行测试、修复本次引入的问题。严格复用 Harness Host/Client、SQLite、现有公众号工坊及鉴权。禁止增加独立服务、硬编码 API Key、模拟生产热榜、自动消耗第三方额度。API 字段以官方文档为准，未验证接口不猜测、不伪造结果。保留 AIHOT/TopHub 功能，所有 V1 验收项均须有测试或真实截图证明。无 Key 时使用 Mock 完成开发，并在交付报告中明确真实付费接口仍需联调。不要自动发布或推送主分支。

---

**已核实 / 未核实**：已读取仓库 main 中的 README、实际热点提供器、公众号创建路由、流水线方法、SettingsRepository、Root、迁移版本及路由注册器；已查 RedFox 官方两个接口公开文档。当前未执行仓库代码、未修改仓库、无真实 RedFox Key，未确认付费响应实际稳定性、日期/时区边界及数据授权条款；这些都是实施及发布前的明确验证门槛。
