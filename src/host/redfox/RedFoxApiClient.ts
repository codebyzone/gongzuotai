/**
 * RedFox HTTPS 客户端。
 *
 * - 白名单固定 host/path，不接受前端传入任意 URL；
 * - 聚合 POST JSON，分平台 GET query，均带 REDFOX_API_KEY 头；
 * - 禁用重定向（避免把密钥发给重定向目的地）；15s 超时；响应体读取限 2 MiB；
 * - 禁用自动重试：超时/5xx/429 都可能已被供应商计费，只能由用户手动重试；
 * - HTTP 成功不代表业务成功：业务码 2000 才是成功，data 必须是数组；
 * - 只记录请求种类/耗时/错误分类，绝不记录密钥、请求头或响应原文。
 */

const BASE = 'https://redfox.hk'
const PATHS = {
  aggregate: '/story/api/hotKeyword/list',
  platform: '/story/api/hotSpot/getListByPlatform',
  gzhSearch: '/story/api/gzh/search/hotArticleNew',
  xhsSearch: '/story/api/xhs/search/search',
} as const

export type RFErrorCode = 'AUTH' | 'FORBIDDEN' | 'INSUFFICIENT_BALANCE' | 'RATE_LIMIT'
  | 'BAD_REQUEST' | 'UPSTREAM' | 'TIMEOUT' | 'NETWORK' | 'BAD_RESPONSE'

export class RedFoxError extends Error {
  constructor(public code: RFErrorCode, message: string) {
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

interface RFEnvelope<T> {
  code: number
  msg?: string
  message?: string
  data: T
}

export interface RedFoxRequestLog {
  kind: keyof typeof PATHS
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

export class RedFoxApiClient {
  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly log: RedFoxLogSink = () => {},
    private readonly timeoutMs: number = REDFOX_TIMEOUT_MS,
  ) {}

  async request(kind: keyof typeof PATHS, apiKey: string, params: Record<string, string>): Promise<unknown[]> {
    const started = Date.now()
    const url = new URL(PATHS[kind], BASE)
    if (kind === 'platform') {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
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
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), `RedFox 业务错误 ${raw.code}`)
      if (!Array.isArray(raw.data)) throw new RedFoxError('BAD_RESPONSE', '热点列表结构错误')
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'ok' })
      return raw.data
    } catch (cause) {
      const error = cause instanceof RedFoxError
        ? cause
        : ctrl.signal.aborted
          ? new RedFoxError('TIMEOUT', '请求超时，可能已计费')
          : new RedFoxError('NETWORK', 'RedFox 网络请求失败')
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'error', errorCode: error.code })
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  /** 搜索类 POST 接口：请求体与响应 data 均为对象。 */
  async postJson(kind: 'gzhSearch' | 'xhsSearch', apiKey: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const started = Date.now()
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
    try {
      const res = await this.fetcher(new URL(PATHS[kind], BASE), {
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
      })
      if (!res.ok) {
        throw new RedFoxError(classify(res.status), `RedFox HTTP ${res.status}`)
      }
      const raw = await readJsonLimited(res, REDFOX_MAX_BODY_BYTES).catch((cause) => {
        if (cause instanceof RedFoxError) throw cause
        throw new RedFoxError('BAD_RESPONSE', 'RedFox 返回非 JSON 数据')
      }) as Partial<RFEnvelope<unknown>> | null
      if (!raw || typeof raw.code !== 'number') throw new RedFoxError('BAD_RESPONSE', '响应结构错误')
      if (raw.code !== 2000) throw new RedFoxError(classify(raw.code), `RedFox 业务错误 ${raw.code}`)
      if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) {
        throw new RedFoxError('BAD_RESPONSE', '搜索结果结构错误')
      }
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'ok' })
      return raw.data as Record<string, unknown>
    } catch (cause) {
      const error = cause instanceof RedFoxError
        ? cause
        : ctrl.signal.aborted
          ? new RedFoxError('TIMEOUT', '请求超时，可能已计费')
          : new RedFoxError('NETWORK', 'RedFox 网络请求失败')
      this.log({ kind, elapsedMs: Date.now() - started, outcome: 'error', errorCode: error.code })
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}
