/**
 * 电商带货工坊本地存储与发布/视频工坊草稿构造：画廊持久化、商品档案导入解析与目标平台推断。
 */

import type { EcomProduct } from '../../../shared/ecom/catalog'
import type { CreationDraft } from '../workspaceStore'

export interface GeneratedGalleryItem {
  id: string
  toolId: string
  toolName: string
  label: string
  createdAt: string
  aspectId?: string
  productName?: string
}

export interface EcomScriptVariantLike {
  angle: string
  hook: string
  script: string
}

export interface EcomVideoDraft {
  title: string
  topic: string
}

export const ECOM_GALLERY_STORAGE_KEY = 'paipiange.ecom.gallery.v1'
export const ECOM_GALLERY_LIMIT = 60
export const ECOM_SCRIPTS_STORAGE_KEY = 'paipiange.ecom.scripts.v1'

export interface StoredEcomScripts {
  productName?: string
  variants: EcomScriptVariantLike[]
  publishPack?: string
}

function parseGalleryItem(value: unknown): GeneratedGalleryItem | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<GeneratedGalleryItem>
  if (typeof item.id !== 'string' || !item.id.trim()) return null
  if (typeof item.toolId !== 'string' || !item.toolId.trim()) return null
  if (typeof item.toolName !== 'string' || !item.toolName.trim()) return null
  return {
    id: item.id.trim(),
    toolId: item.toolId.trim(),
    toolName: item.toolName.trim(),
    label: typeof item.label === 'string' && item.label.trim() ? item.label : item.toolName.trim(),
    createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date().toISOString(),
    ...(typeof item.aspectId === 'string' && item.aspectId ? { aspectId: item.aspectId } : {}),
    ...(typeof item.productName === 'string' && item.productName ? { productName: item.productName } : {}),
  }
}

/** Parse persisted gallery JSON defensively; drops malformed entries and duplicate ids. */
export function parseEcomGallery(raw: string | null): GeneratedGalleryItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const items: GeneratedGalleryItem[] = []
    for (const entry of parsed) {
      const item = parseGalleryItem(entry)
      if (!item || seen.has(item.id)) continue
      seen.add(item.id)
      items.push(item)
      if (items.length >= ECOM_GALLERY_LIMIT) break
    }
    return items
  } catch {
    return []
  }
}

export function loadEcomGallery(): GeneratedGalleryItem[] {
  try {
    return parseEcomGallery(window.localStorage.getItem(ECOM_GALLERY_STORAGE_KEY))
  } catch {
    return []
  }
}

export function saveEcomGallery(items: GeneratedGalleryItem[]): void {
  try {
    window.localStorage.setItem(ECOM_GALLERY_STORAGE_KEY, JSON.stringify(items.slice(0, ECOM_GALLERY_LIMIT)))
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

/** Parse persisted script variants defensively. */
export function parseEcomScripts(raw: string | null): StoredEcomScripts {
  if (!raw) return { variants: [] }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { variants: [] }
    const record = parsed as Record<string, unknown>
    const variants: EcomScriptVariantLike[] = []
    if (Array.isArray(record.variants)) {
      for (const entry of record.variants.slice(0, 10)) {
        if (!entry || typeof entry !== 'object') continue
        const row = entry as Record<string, unknown>
        const script = typeof row.script === 'string' ? row.script.trim() : ''
        if (!script) continue
        variants.push({
          angle: typeof row.angle === 'string' && row.angle.trim() ? row.angle.trim() : `版本 ${variants.length + 1}`,
          hook: typeof row.hook === 'string' ? row.hook.trim() : '',
          script,
        })
      }
    }
    return {
      ...(typeof record.productName === 'string' && record.productName.trim() ? { productName: record.productName.trim() } : {}),
      ...(typeof record.publishPack === 'string' && record.publishPack.trim() ? { publishPack: record.publishPack } : {}),
      variants,
    }
  } catch {
    return { variants: [] }
  }
}

export function loadEcomScripts(): StoredEcomScripts {
  try {
    return parseEcomScripts(window.localStorage.getItem(ECOM_SCRIPTS_STORAGE_KEY))
  } catch {
    return { variants: [] }
  }
}

export function saveEcomScripts(data: StoredEcomScripts): void {
  try {
    window.localStorage.setItem(ECOM_SCRIPTS_STORAGE_KEY, JSON.stringify(data))
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

/** Infer the most suitable publish platform for a generated e-commerce image. */
export function inferGalleryPublishPlatform(item: Pick<GeneratedGalleryItem, 'toolId' | 'aspectId'>): 'xiaohongshu' | 'douyin' {
  if (item.toolId === 'video_cover' || item.aspectId === '9:16') return 'douyin'
  return 'xiaohongshu'
}

export function buildEcomGalleryCreationDraft(item: GeneratedGalleryItem, product?: Pick<EcomProduct, 'name' | 'price'> | null): CreationDraft {
  const titleParts = [product?.name?.trim(), item.toolName].filter(Boolean)
  const lines = [
    `## ${item.toolName}`,
    '',
    `- 商品：${product?.name?.trim() || item.productName || '未关联商品档案'}`,
    `- 商品价格：${product?.price?.trim() || '未填写'}`,
    `- 生成方式：${item.label}`,
    `- 画幅：${item.aspectId || '默认画幅'}`,
    `- 素材 ID：${item.id}`,
    `- 生成时间：${item.createdAt}`,
  ]
  return {
    studio: 'image',
    title: titleParts.join(' · ') || '电商成图',
    topic: product?.name?.trim() || item.toolName,
    content: lines.join('\n'),
    style: '电商带货',
    requirement: item.label,
    status: 'draft',
    tags: ['电商带货', item.toolName],
  }
}

export function buildEcomScriptCreationDraft(variant: EcomScriptVariantLike, productName?: string): CreationDraft {
  return {
    studio: 'marketing',
    title: `带货脚本 · ${variant.angle}`,
    topic: variant.hook || variant.angle,
    content: variant.hook ? `3秒钩子：${variant.hook}\n\n${variant.script}` : variant.script,
    style: '电商带货',
    requirement: productName ? `${productName} · ${variant.angle}` : variant.angle,
    status: 'draft',
    tags: ['电商带货', variant.angle],
  }
}

export function buildEcomScriptVideoDraft(variant: EcomScriptVariantLike, productName?: string): EcomVideoDraft {
  return {
    title: `带货短视频 · ${productName?.trim() || variant.angle}`,
    topic: `${variant.hook ? `前3秒钩子：${variant.hook}\n` : ''}口播脚本：\n${variant.script}`,
  }
}

/** Parse imported product-archive JSON (array or { products }) into saveable inputs. */
export function parseEcomProductImport(raw: string): Array<Partial<EcomProduct> & { name: string }> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('无法解析商品档案 JSON，请确认文件格式正确')
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { products?: unknown }).products)
      ? (parsed as { products: unknown[] }).products
      : null
  if (!list) throw new Error('商品档案 JSON 应为商品数组或包含 products 数组的对象')
  const result: Array<Partial<EcomProduct> & { name: string }> = []
  const toStringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean) : []
  for (const entry of list.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!name) continue
    const text = (key: string) => (typeof row[key] === 'string' ? (row[key] as string).trim() : '')
    result.push({
      name,
      category: text('category'),
      price: text('price'),
      originPrice: text('originPrice'),
      promo: text('promo'),
      targetAudience: text('targetAudience'),
      sellingPoints: toStringList(row.sellingPoints),
      painPoints: toStringList(row.painPoints),
      notes: text('notes'),
    })
  }
  if (!result.length) throw new Error('未找到包含商品名称的有效商品档案')
  return result
}

/** Build an exportable JSON payload for all product archives (fictional/anonymous user data only). */
export function buildEcomProductExport(products: EcomProduct[]): string {
  return JSON.stringify({
    schema: 'paipiange.ecom.products.v1',
    exportedAt: new Date().toISOString(),
    products: products.map((product) => ({
      name: product.name,
      category: product.category,
      price: product.price,
      originPrice: product.originPrice,
      promo: product.promo,
      targetAudience: product.targetAudience,
      sellingPoints: product.sellingPoints,
      painPoints: product.painPoints,
      notes: product.notes,
    })),
  }, null, 2)
}
