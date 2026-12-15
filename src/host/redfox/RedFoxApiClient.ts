/**
 * RedFox HTTPS 客户端。
 *
 * - 白名单固定 host/path，不接受前端传入任意 URL；
 * - 聚合 POST JSON，分平台 GET query，均带 REDFOX_API_KEY 头；
 * - 禁用重定向（避免把密钥发给重定向目的地）；15s 超时；响应体读取限 2 MiB；
 * - 禁用自动重试：超时/5xx/429 都可能已被供应商计费，只能由用户手动重试；
 * - HTTP 成功不代表业务成功：业务码 2000 才是成功；
 * - 榜单/账号类端点返回结构兼容数组或 { list / records } 包裹；
 * - 只记录请求种类/耗时/错误分类，绝不记录密钥、请求头或响应原文。
 */

const BASE = 'https://redfox.hk'

/** 既有热搜接口（保持原契约：data 必须是数组）。 */
const PATHS = {
  aggregate: '/story/api/hotKeyword/list',
  platform: '/story/api/hotSpot/getListByPlatform',
} as const

/** 榜单类端点：GET 走 query、POST 走 JSON；data 兼容数组或 list 包裹。 */
export const RANK_PATHS = {
  tenWReading: { path: '/story/api/cozeSkill/getTenWReadingRank', method: 'POST' },
  originalRank: { path: '/story/api/cozeSkill/getOriginalRank', method: 'POST' },
  strengthIndex: { path: '/story/api/cozeSkill/getGzhCozeSkillDataIndex', method: 'GET' },
  readingGrowth: { path: '/story/api/cozeSkill/getGzhCozeSkillDataRaise', method: 'GET' },
  headlineGrowth: { path: '/story/api/gzh/heima/rankList', method: 'POST' },
  xhsDaily: { path: '/story/api/cozeSkill/getXhsCozeSkillDataOne', method: 'GET' },
  xhsWeekly: { path: '/story/api/cozeSkill/getXhsCozeSkillDataSeven', method: 'GET' },
  xhsDarkHorse: { path: '/story/api/cozeSkill/getLowPowderExplosiveArticle', method: 'POST' },
} as const

export type RankEndpointKind = keyof typeof RANK_PATHS

/** 搜索/账号/单篇拆解类端点：POST JSON，data 必须是对象。 */
const JSON_PATHS = {
  gzhSearch: '/story/api/gzh/search/hotArticleNew',
  xhsSearch: '/story/api/xhs/search/search',
  gzhSearchUsers: '/story/api/gzhData/searchUser',
  gzhUserWorks: '/story/api/gzhData/queryWorkList',
  xhsSearchUsers: '/story/api/xhsUser/searchUser',
  xhsUserWorks: '/story/api/xhsUser/queryWorkList',
  gzhWorkDetail: '/story/api/gzhData/queryWork',
  gzhArticleContent: '/story/api/gzh/ability/temp/article/content',
  xhsWorkDetail: '/story/api/xhsUser/queryWorkDetail',
  xhsCommentSubmit: '/story/api/xhs/commentSubmit',
  xhsCommentResult: '/story/api/xhs/commentResult',
  xhsTranscriptSubmit: '/story/api/parseWork/audioTextExtract/submit/xhs',
  xhsTranscriptResult: '/story/api/parseWork/audioTextExtract/result/xhs',
} as const

export type JsonEndpointKind = keyof typeof JSON_PATHS

/** 上游只解析表单编码（JSON body 会被丢弃并报 1001 缺参）的端点。 */
const FORM_ENDPOINTS = new Set<JsonEndpointKind>(['xhsCommentResult'])

export type RFErrorCode = 'AUTH' | 'FORBIDDEN' | 'INSUFFICIENT_BALANCE' | 'RATE_LIMIT'
  | 'BAD_REQUEST' | 'UPSTREAM' | 'TIMEOUT' | 'NETWORK' | 'BAD_RESPONSE'

export class RedFoxError extends Error {
  constructor(public code: RFErrorCode, message: string, public businessCode?: number) {
    super(message)
    this.name = 'RedFoxError'
  }
}

export function classify(code: number): RFErrorCode {
  if ([401, 3103, 3105].includes(code)) return 'AUTH'
  if (code === 403) return 'FORBIDDEN'
  if ([3201, 3202].includes(code)) return 'INSUFFICIENT_BALANCE'
  if ([429, 4004].includes(code)) return 'RATE_LIMIT'
  if ([400, 1001, 1002, 1003].includes(code)) return 'BAD_REQUEST'
  return 'UPSTREAM'
}

export const REDFOX_TIMEOUT_MS = 15_000
export const REDFOX_MAX_BODY_BYTES = 2 * 1024 * 1024

/** 部分端点上游耗时远超默认值（公众号实时全文实测 30-40s），单独放宽。 */
const KIND_TIMEOUT_MS: Partial<Record<RedFoxRequestKind, number>> = {
  gzhArticleContent: 75_000,
}

/** 业务错误带上上游说明（截断），便于界面给出可操作提示。 */
function businessErrorMessage(raw: { code?: number; msg?: string; message?: string }): string {
  const upstream = (raw.msg ?? raw.message ?? '').trim()
  const label = raw.code === undefined ? '未知' : String(raw.code)
  return upstream ? `RedFox 业务错误 ${label}：${upstream.slice(0, 120)}` : `RedFox 业务错误 ${label}`
}

interface RFEnvelope<T> {
  code: number
  msg?: string
  message?: string
  data: T
}

export type RedFoxRequestKind = keyof typeof PATHS | RankEndpointKind | JsonEndpointKind

export interface RedFoxRequestLog {
  kind: RedFoxRequestKind
  elapsedMs: number
  outcome: 'ok' | 'error'
  errorCode?: RFErrorCode
}

export type RedFoxLogSink = (entry: RedFoxRequestLog) => void

/** 带上限的流式读取，防止异常响应占满内存。 */
async function readJsonLimited(res: Response, maxBytes: number): Promise<unknown> {
  const reader = res.body?.getReader()
  if (!reader) throw new RedFoxError('BAD_RESPONSE', 'RedFox 响应体不可读')
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 响应体超出大小限制')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  const text = new TextDecoder().decode(merged)
  return JSON.parse(text)
}

/** 榜单类端点返回兼容提取：数组本身，或 { list / records / articles / accounts / notes } 包裹。 */
export function extractRows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const wrapped = data as Record<string, unknown>
    for (const key of ['list', 'records', 'articles', 'accounts', 'notes', 'data']) {
      const candidate = wrapped[key]
      if (Array.isArray(candidate)) return candidate
    }
  }
  throw new RedFoxError('BAD_RESPONSE', '榜单数据结构错误')
}

export class RedFoxApiClient {
  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly log: RedFoxLogSink = () => {},
    private readonly timeoutMs: number = REDFOX_TIMEOUT_MS,
  ) {}

  private timeoutFor(kind: RedFoxRequestKind): number {
    return KIND_TIMEOUT_MS[kind] ?? this.timeoutMs
  }

  async request(kind: keyof typeof PATHS, apiKey: string, params: Record<string, string>): Promise<unknown[]> {
    const started = Date.now()
    const url = new URL(PATHS[kind], BASE)
    if (kind === 'platform') {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutFor(kind))
    try {
      const res = await this.fetcher(url, {
        method: kind === 'aggregate' ? 'POST' : 'GET',
        headers: {
          REDFOX_API_KEY: apiKey,
          Accept: 'application/json',
          ...(kind === 'aggregate' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: kind === 'aggregate' ? JSON.stringify(params) : undefined,
        signal: ctrl.signal,
        redirect: 'error',
      })
      if (!res.ok) {
        throw new RedFoxError(classify(res.status), `RedFox HTTP ${res.status}`)
      }
      const raw = await readJsonLimited(res, REDFOX_MAX_BODY_BYTES).catch((cause) => {
        if (cause instanceof RedFoxError) throw cause
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 返回非 JSON 数据')
      }) as Partial<RFEnvelope<unknown>> | null
      if (!raw || typeof raw.code !== 'number') throw new RedFoxError('BAD_RESPONSE', '响应结构错误')
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), businessErrorMessage(raw), raw.code)
      if (!Array.isArray(raw.data)) throw new RedFoxError('BAD_RESPONSE', '热点列表结构错误')
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'ok' })
      return raw.data
    } catch (cause) {
      throw this.classifyFailure(kind, cause, ctrl, started)
    } finally {
      clearTimeout(timer)
    }
  }

  /** 榜单类 GET 端点：query 参数，返回兼容提取的数组。 */
  async getRankList(kind: RankEndpointKind, apiKey: string, params: Record<string, string>): Promise<unknown[]> {
    return this.transact(kind, apiKey, (url, ctrl) => {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
      return this.fetcher(url, {
        method: 'GET',
        headers: {
          REDFOX_API_KEY: apiKey,
          Accept: 'application/json',
        },
        signal: ctrl.signal,
        redirect: 'error',
      })
    })
  }

  /** 榜单类 POST 端点：JSON 请求体，返回兼容提取的数组。 */
  async postRankList(kind: RankEndpointKind, apiKey: string, params: Record<string, unknown>): Promise<unknown[]> {
    return this.transact(kind, apiKey, (url, ctrl) =>
      this.fetcher(url, {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
          REDFOX_API_KEY: apiKey,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(params),
        signal: ctrl.signal,
        redirect: 'error',
      }))
  }

  /** 搜索/账号/任务类 POST 接口：请求体与响应 data 均为对象；少数端点走表单编码。 */
  async postJson(kind: JsonEndpointKind, apiKey: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const started = Date.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutFor(kind))
    const isForm = FORM_ENDPOINTS.has(kind)
    try {
      const res = await this.fetcher(new URL(JSON_PATHS[kind], BASE), {
        method: 'POST',
        headers: {
          'X-API-Key': apiKey,
          REDFOX_API_KEY: apiKey,
          Accept: 'application/json',
          'Content-Type': isForm ? 'application/x-www-form-urlencoded' : 'application/json',
        },
        body: isForm
          ? new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()
          : JSON.stringify(params),
        signal: ctrl.signal,
        redirect: 'error',
      })
      if (!res.ok) {
        throw new RedFoxError(classify(res.status), `RedFox HTTP ${res.status}`)
      }
      const raw = await readJsonLimited(res, REDFOX_MAX_BODY_BYTES).catch((cause) => {
        if (cause instanceof RedFoxError) throw cause
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 返回非 JSON 数据')
      }) as Partial<RFEnvelope<unknown>> | null
      if (!raw || typeof raw.code !== 'number') throw new RedFoxError('BAD_RESPONSE', '响应结构错误')
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), businessErrorMessage(raw), raw.code)
      if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) {
        throw new RedFoxError('BAD_RESPONSE', '搜索结果结构错误')
      }
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'ok' })
      return raw.data as Record<string, unknown>
    } catch (cause) {
      throw this.classifyFailure(kind, cause, ctrl, started)
    } finally {
      clearTimeout(timer)
    }
  }

  /** 榜单类端点的公共事务：信封校验 + 兼容提取 + 日志。 */
  private async transact(
    kind: RankEndpointKind,
    apiKey: string,
    invoke: (url: URL, ctrl: AbortController) => Promise<Response>,
  ): Promise<unknown[]> {
    const started = Date.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutFor(kind))
    try {
      const res = await invoke(new URL(RANK_PATHS[kind].path, BASE), ctrl)
      if (!res.ok) {
        throw new RedFoxError(classify(res.status), `RedFox HTTP ${res.status}`)
      }
      const raw = await readJsonLimited(res, REDFOX_MAX_BODY_BYTES).catch((cause) => {
        if (cause instanceof RedFoxError) throw cause
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 返回非 JSON 数据')
      }) as Partial<RFEnvelope<unknown>> | null
      if (!raw || typeof raw.code !== 'number') throw new RedFoxError('BAD_RESPONSE', '响应结构错误')
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), businessErrorMessage(raw), raw.code)
      const rows = extractRows(raw.data)
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'ok' })
      return rows
    } catch (cause) {
      throw this.classifyFailure(kind, cause, ctrl, started)
    } finally {
      clearTimeout(timer)
    }
  }

  private classifyFailure(kind: RedFoxRequestKind, cause: unknown, ctrl: AbortController, started: number): RedFoxError {
    const error = cause instanceof RedFoxError
      ? cause
      : ctrl.signal.aborted
        ? new RedFoxError('TIMEOUT', '请求超时，可能已计费')
        : new RedFoxError('NETWORK', 'RedFox 网络请求失败')
    this.log({ kind, elapsedMs: Date.now() - started, outcome: 'error', errorCode: error.code })
    return error
  }
}
