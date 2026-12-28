/**
 * 电商带货工坊 Host API 路由：
 * - GET/POST/DELETE /api/paipiange.ecom.products — 商品卖点档案库（落盘 SQLite app_settings）
 * - POST /api/paipiange.ecom.compliance          — 本地高频极限词/医疗词合规预检
 *
 * 生图与文案生成直接复用 Host 已有的多后端接口（.imagegen.enqueue / .textgen.generate），
 * 自动兼容用户在「设置中心 → 后端管理」中配置的所有第三方图片/文字 API、Muse2API 与 ComfyUI。
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ECOM_IMAGE_TOOLS, checkEcomCompliance, type EcomProduct } from '../../../shared/ecom/catalog'
import { error, json, type ApiDeps, type RegisterRoute } from './shared'

const VALID_TOOL_IDS = new Set(ECOM_IMAGE_TOOLS.map((t) => t.id))
const PREVIEW_EXTS: ReadonlyArray<{ ext: string; mime: string }> = [
  { ext: '.webp', mime: 'image/webp' },
  { ext: '.png', mime: 'image/png' },
  { ext: '.jpg', mime: 'image/jpeg' },
  { ext: '.jpeg', mime: 'image/jpeg' },
]

function loadEcomToolPreview(toolId: string): { data: Buffer; mimeType: string } | null {
  if (!VALID_TOOL_IDS.has(toolId)) return null
  const dir = dirname(fileURLToPath(import.meta.url))
  const candidateDirs = [
    join(dir, 'assets', 'ecom-tools'),
    join(dir, '..', 'assets', 'ecom-tools'),
    join(dir, '..', '..', 'assets', 'ecom-tools'),
    join(process.cwd(), 'lib', 'assets', 'ecom-tools'),
    join(process.cwd(), 'src', 'host', 'assets', 'ecom-tools'),
  ]
  for (const baseDir of candidateDirs) {
    let best: { filePath: string; mime: string; mtimeMs: number } | null = null
    for (const { ext, mime } of PREVIEW_EXTS) {
      const candidate = join(baseDir, `${toolId}${ext}`)
      if (!existsSync(candidate)) continue
      try {
        const st = statSync(candidate)
        if (!st.isFile()) continue
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = { filePath: candidate, mime, mtimeMs: st.mtimeMs }
        }
      } catch {
        /* try next */
      }
    }
    if (best) {
      try {
        return { data: readFileSync(best.filePath), mimeType: best.mime }
      } catch {
        /* try next */
      }
    }
  }
  return null
}

function cleanLines(input: unknown, maxItems = 12, maxLen = 140): string[] {
  const raw = typeof input === 'string'
    ? input.split(/\r?\n/)
    : Array.isArray(input)
      ? input
      : []
  const out: string[] = []
  for (const item of raw) {
    const s = String(item ?? '').trim().slice(0, maxLen)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= maxItems) break
  }
  return out
}

export function registerEcomRoutes(deps: ApiDeps, register: RegisterRoute) {
  const { settings } = deps

  register('/api/paipiange.ecom.products', ['GET', 'POST', 'DELETE'], async (request) => {
    if (request.method === 'GET') {
      return json({ products: settings.getEcomProducts() })
    }

    if (request.method === 'DELETE') {
      const id = new URL(request.url).searchParams.get('id')?.trim()
      if (!id) return error('缺少商品 id')
      const current = settings.getEcomProducts()
      const next = current.filter((p) => p.id !== id)
      if (next.length === current.length) return error('商品档案不存在', 404)
      settings.setEcomProducts(next)
      return json({ ok: true, products: next })
    }

    const body = await request.json().catch(() => null) as Partial<EcomProduct> | null
    if (!body || !body.name?.trim()) return error('商品名称不能为空')
    const now = new Date().toISOString()
    const current = settings.getEcomProducts()
    const existing = body.id ? current.find((p) => p.id === body.id) : undefined
    const saved: EcomProduct = {
      id: existing?.id ?? randomUUID(),
      name: body.name.trim().slice(0, 120),
      category: String(body.category ?? '').trim().slice(0, 60),
      price: String(body.price ?? '').trim().slice(0, 60),
      originPrice: String(body.originPrice ?? '').trim().slice(0, 60),
      promo: String(body.promo ?? '').trim().slice(0, 140),
      targetAudience: String(body.targetAudience ?? '').trim().slice(0, 140),
      sellingPoints: cleanLines(body.sellingPoints),
      painPoints: cleanLines(body.painPoints),
      notes: String(body.notes ?? '').trim().slice(0, 1000),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const next = existing
      ? current.map((p) => (p.id === saved.id ? saved : p))
      : [saved, ...current].slice(0, 200)
    settings.setEcomProducts(next)
    return json({ product: saved, products: next })
  })

  register('/api/paipiange.ecom.compliance', ['POST'], async (request) => {
    const body = await request.json().catch(() => null) as { text?: string } | null
    if (!body || typeof body.text !== 'string') return error('缺少待检测文本')
    return json(checkEcomCompliance(body.text))
  })

  register('/api/paipiange.ecom.tool.preview', ['GET'], async (request) => {
    const id = (new URL(request.url).searchParams.get('id') ?? '').trim()
    if (!VALID_TOOL_IDS.has(id)) return error('电商工具预览图不存在', 404)
    const preview = loadEcomToolPreview(id)
    if (!preview) return error('电商工具预览资源尚未生成', 404)
    return new Response(new Uint8Array(preview.data), {
      headers: {
        'Content-Type': preview.mimeType,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
