import { describe, expect, it, vi } from 'vitest'
import { createOfflineFetchGuard } from './offlineGuard'

describe('offline fetch guard', () => {
  it('blocks external http(s) requests without calling the base fetch', async () => {
    const base = vi.fn<typeof fetch>(async () => new Response('ok'))
    const guarded = createOfflineFetchGuard(base)

    await expect(guarded('https://api.example.com/v1/chat')).rejects.toThrow(/PAIPIANGE_OFFLINE/)
    await expect(guarded(new Request('http://8.8.8.8/test'))).rejects.toThrow(/8\.8\.8\.8/)
    expect(base).not.toHaveBeenCalled()
  })

  it('allows loopback http requests for local mock servers', async () => {
    const base = vi.fn<typeof fetch>(async () => new Response('loopback'))
    const guarded = createOfflineFetchGuard(base)

    const ipv4 = await guarded('http://127.0.0.1:18080/api')
    const localhost = await guarded(new URL('http://localhost:18080/api'))
    const ipv6 = await guarded('http://[::1]:18080/api')
    expect(await ipv4.text()).toBe('loopback')
    expect(await localhost.text()).toBe('loopback')
    expect(await ipv6.text()).toBe('loopback')
    expect(base).toHaveBeenCalledTimes(3)
  })
})
