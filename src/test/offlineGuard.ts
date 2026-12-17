const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1'])

function inputUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

export function createOfflineFetchGuard(baseFetch: typeof fetch = globalThis.fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    let parsed: URL
    try {
      parsed = new URL(inputUrl(input))
    } catch {
      return baseFetch(input, init)
    }
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !LOOPBACK_HOSTS.has(parsed.hostname)) {
      throw new TypeError(`PAIPIANGE_OFFLINE 已阻止外部网络请求：${parsed.hostname}`)
    }
    return baseFetch(input, init)
  }) as typeof fetch
}

if (process.env.PAIPIANGE_OFFLINE === '1') {
  globalThis.fetch = createOfflineFetchGuard(globalThis.fetch)
}
