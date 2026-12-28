/**
 * 电商带货工坊客户端桥接：对接 Host 的商品档案与合规预检路由，离线预览时回退 localStorage + 本地规则引擎。
 */

import { checkEcomCompliance, type EcomComplianceResult, type EcomProduct } from '../../../shared/ecom/catalog'
import { BASE, apiFetch } from './client'

export function ecomToolPreviewUrl(toolId: string): string {
  return `${BASE}.ecom.tool.preview?id=${encodeURIComponent(toolId)}`
}

const LOCAL_PRODUCTS_KEY = 'paipiange.ecom.products.v1'

function readLocalProducts(): EcomProduct[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_PRODUCTS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as EcomProduct[]) : []
  } catch {
    return []
  }
}

function writeLocalProducts(items: EcomProduct[]) {
  try {
    window.localStorage.setItem(LOCAL_PRODUCTS_KEY, JSON.stringify(items))
  } catch {
    // ignore storage quota errors
  }
}

export async function listEcomProducts(): Promise<EcomProduct[]> {
  try {
    const data = await apiFetch<{ products: EcomProduct[] }>('.ecom.products')
    writeLocalProducts(data.products)
    return data.products
  } catch {
    return readLocalProducts()
  }
}

export async function saveEcomProduct(input: Partial<EcomProduct> & { name: string }): Promise<{ product: EcomProduct; products: EcomProduct[] }> {
  try {
    const data = await apiFetch<{ product: EcomProduct; products: EcomProduct[] }>('.ecom.products', {
      method: 'POST',
      body: JSON.stringify(input),
    })
    writeLocalProducts(data.products)
    return data
  } catch {
    const now = new Date().toISOString()
    const current = readLocalProducts()
    const existing = input.id ? current.find((p) => p.id === input.id) : undefined
    const product: EcomProduct = {
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      category: input.category ?? '',
      price: input.price ?? '',
      originPrice: input.originPrice ?? '',
      promo: input.promo ?? '',
      targetAudience: input.targetAudience ?? '',
      sellingPoints: input.sellingPoints ?? [],
      painPoints: input.painPoints ?? [],
      notes: input.notes ?? '',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const products = existing ? current.map((p) => (p.id === product.id ? product : p)) : [product, ...current]
    writeLocalProducts(products)
    return { product, products }
  }
}

export async function deleteEcomProduct(id: string): Promise<EcomProduct[]> {
  try {
    const data = await apiFetch<{ products: EcomProduct[] }>(`.ecom.products?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    writeLocalProducts(data.products)
    return data.products
  } catch {
    const products = readLocalProducts().filter((p) => p.id !== id)
    writeLocalProducts(products)
    return products
  }
}

export async function checkEcomComplianceRemote(text: string): Promise<EcomComplianceResult> {
  try {
    return await apiFetch<EcomComplianceResult>('.ecom.compliance', {
      method: 'POST',
      body: JSON.stringify({ text }),
    })
  } catch {
    return checkEcomCompliance(text)
  }
}
