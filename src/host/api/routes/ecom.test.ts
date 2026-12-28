import { describe, expect, it } from 'vitest'
import type { EcomProduct } from '../../../shared/ecom/catalog'
import { registerEcomRoutes } from './ecom'
import type { ApiDeps, RegisterRoute } from './shared'

function setup() {
  let saved: EcomProduct[] = []
  const settings = {
    getEcomProducts: () => saved,
    setEcomProducts: (next: EcomProduct[]) => { saved = next },
  }
  const routes = new Map<string, Parameters<RegisterRoute>[2]>()
  const register: RegisterRoute = (path, _methods, handler) => { routes.set(path, handler) }
  registerEcomRoutes({ settings } as unknown as ApiDeps, register)

  const invoke = async (path: string, method: string, body?: unknown, query?: string) => {
    const handler = routes.get(path)
    if (!handler) throw new Error(`Route not registered: ${path}`)
    const url = `http://127.0.0.1${path}${query ? `?${query}` : ''}`
    const req = new Request(url, {
      method,
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    const res = await handler(req)
    return { status: res.status, data: await res.json() }
  }

  return { invoke }
}

describe('ecom host routes', () => {
  it('supports product CRUD lifecycle and validation', async () => {
    const { invoke } = setup()
    const empty = await invoke('/api/paipiange.ecom.products', 'GET')
    expect(empty.status).toBe(200)
    expect(empty.data.products).toEqual([])

    const bad = await invoke('/api/paipiange.ecom.products', 'POST', { name: '   ' })
    expect(bad.status).toBe(400)

    const created = await invoke('/api/paipiange.ecom.products', 'POST', {
      name: '便携运动水杯',
      price: '¥59',
      sellingPoints: ['食品级Tritan材质', '一键弹盖不漏水'],
    })
    expect(created.status).toBe(200)
    expect(created.data.product.name).toBe('便携运动水杯')
    expect(created.data.products).toHaveLength(1)

    const id = created.data.product.id
    const updated = await invoke('/api/paipiange.ecom.products', 'POST', { id, name: '便携运动水杯Pro', price: '¥69' })
    expect(updated.status).toBe(200)
    expect(updated.data.products).toHaveLength(1)
    expect(updated.data.product.name).toBe('便携运动水杯Pro')

    const removed = await invoke('/api/paipiange.ecom.products', 'DELETE', undefined, `id=${encodeURIComponent(id)}`)
    expect(removed.status).toBe(200)
    expect(removed.data.products).toHaveLength(0)
  })

  it('checks compliance risk words over HTTP route', async () => {
    const { invoke } = setup()
    const res = await invoke('/api/paipiange.ecom.compliance', 'POST', { text: '全网第一，立竿见影！' })
    expect(res.status).toBe(200)
    expect(res.data.passed).toBe(false)
    expect(res.data.count).toBe(2)
  })

  it('serves generated AI preview webp for valid tool id and 404 for unknown id', async () => {
    const routes = new Map<string, Parameters<RegisterRoute>[2]>()
    registerEcomRoutes({ settings: { getEcomProducts: () => [], setEcomProducts: () => {} } } as unknown as ApiDeps, (p, _m, h) => { routes.set(p, h) })
    const handler = routes.get('/api/paipiange.ecom.tool.preview')!
    const okRes = await handler(new Request('http://127.0.0.1/api/paipiange.ecom.tool.preview?id=product_suite'))
    expect(okRes.status).toBe(200)
    expect(okRes.headers.get('content-type')).toBe('image/webp')
    const buf = await okRes.arrayBuffer()
    expect(buf.byteLength).toBeGreaterThan(5000)

    const badRes = await handler(new Request('http://127.0.0.1/api/paipiange.ecom.tool.preview?id=../secret'))
    expect(badRes.status).toBe(404)
  })
})
