/**
 * 拍片哥工作台 · 电商带货工坊（原生内置）
 *
 * 直接复用工作台已在「设置中心 → 后端管理」配置好的全部第三方图片/文字 API、Muse2API、ComfyUI 与 Harness 模型：
 *  1. 18 大电商视觉出图工坊（含 4 款本机 Canvas 零成本中文秒出 + 云端多模型套图/试穿/场景/白底 + 多图批量队列 + 画廊链式精修）
 *  2. 商品卖点档案库（SQLite 持久保存）+ AI 卖点提炼 + AI 3 版带货口播脚本 + 抖音/小红书发布包 + 一键存草稿
 *  3. 文案合规预检 & 多开头 3 秒钩子矩阵裂变
 */

import {
  ArrowUpRight,
  CheckCircle,
  Copy,
  DownloadSimple,
  FilmSlate,
  FloppyDisk,
  ImageSquare,
  LinkSimple,
  Package,
  Plus,
  RocketLaunch,
  ShieldCheck,
  ShieldWarning,
  Sparkle,
  Storefront,
  TrashSimple,
  UploadSimple,
  MagicWand,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ECOM_ASPECT_PRESETS,
  ECOM_IMAGE_TOOLS,
  buildEcomToolPrompts,
  checkEcomCompliance,
  type EcomComplianceResult,
  type EcomProduct,
  type EcomToolCategory,
} from '../../../shared/ecom/catalog'
import {
  assetUrl,
  checkEcomComplianceRemote,
  createPublishItem,
  deleteEcomProduct,
  enqueueImages,
  generateTextStream,
  listBackends,
  listEcomProducts,
  listTextGenProviders,
  saveEcomProduct,
  setCreationCover,
  uploadAsset,
  waitForTask,
  type Backend,
  type TextGenProviders,
} from '../hostClient'
import { GroupedModelPicker, backendToGroup, decodePick, encodePick, type ModelGroup } from '../GroupedModelPicker'
import { Lightbox } from '../Lightbox'
import { extractImageFilesFromClipboard, readImageAsDataUrl } from '../pasteImages'
import type { ToastState } from '../primitives'
import { taskResultImages } from '../taskResume'
import type { CreationDraft, CreationRecord } from '../workspaceStore'
import { renderLocalEcomImage } from './localCompositor'
import {
  ECOM_GALLERY_LIMIT,
  buildEcomGalleryCreationDraft,
  buildEcomProductExport,
  buildEcomScriptCreationDraft,
  buildEcomScriptVideoDraft,
  inferGalleryPublishPlatform,
  loadEcomGallery,
  loadEcomScripts,
  parseEcomProductImport,
  saveEcomGallery,
  saveEcomScripts,
  type EcomVideoDraft,
  type GeneratedGalleryItem,
} from './ecomStorage'
import { EcomToolPreview } from './EcomToolPreview'

interface EcomScriptVariant {
  angle: string
  hook: string
  script: string
  compliance: EcomComplianceResult
}

interface EcomStudioPageProps {
  onOpenSettings: () => void
  onOpenAssets: () => void
  onOpenPublish?: () => void
  onSendToVideoStudio?: (draft: EcomVideoDraft) => void
  onSaveCreation: (draft: CreationDraft) => Promise<CreationRecord | null>
  onToast: (message: string, tone?: ToastState['tone']) => void
}

const HARNESS_PREFIX = 'harness:'

function parseJsonLoose<T>(raw: string): T | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  try {
    return JSON.parse(cleaned) as T
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T
      } catch {
        return null
      }
    }
    const aStart = cleaned.indexOf('[')
    const aEnd = cleaned.lastIndexOf(']')
    if (aStart >= 0 && aEnd > aStart) {
      try {
        return JSON.parse(cleaned.slice(aStart, aEnd + 1)) as T
      } catch {
        return null
      }
    }
    return null
  }
}

export function EcomStudioPage({ onOpenSettings, onOpenAssets, onOpenPublish, onSendToVideoStudio, onSaveCreation, onToast }: EcomStudioPageProps) {
  const [subTab, setSubTab] = useState<'visual' | 'products' | 'compliance'>('visual')

  // Backends & Providers (reusing ALL configured third-party APIs in 拍片哥工作台)
  const [backends, setBackends] = useState<Backend[]>([])
  const [harnessProviders, setHarnessProviders] = useState<TextGenProviders | null>(null)
  const [imagePick, setImagePick] = useState('')
  const [textPick, setTextPick] = useState('')

  // Visual 18-Tool Studio state
  const [catFilter, setCatFilter] = useState<'全部' | EcomToolCategory>('全部')
  const [activeToolId, setActiveToolId] = useState<string>('product_suite')
  const [engineMode, setEngineMode] = useState<'local' | 'ai'>('ai')
  const [refImages, setRefImages] = useState<Array<{ id: string; name: string; dataUrl: string }>>([])
  const [ref2, setRef2] = useState<{ name: string; dataUrl: string } | null>(null)
  const [aspectId, setAspectId] = useState('3:4')
  const [genCount, setGenCount] = useState(3)
  const [selectedProductId, setSelectedProductId] = useState('')
  const [promptExtra, setPromptExtra] = useState('')

  // Local Canvas compositor parameters
  const [spLabel1, setSpLabel1] = useState('核心卖点细节')
  const [spLabel2, setSpLabel2] = useState('工艺材质特写')
  const [anchor1, setAnchor1] = useState<[number, number]>([0.48, 0.28])
  const [anchor2, setAnchor2] = useState<[number, number]>([0.52, 0.66])
  const [placingAnchor, setPlacingAnchor] = useState<1 | 2>(1)
  const [posterPrice, setPosterPrice] = useState('¥99')
  const [posterOriginPrice, setPosterOriginPrice] = useState('¥199')
  const [posterBadge, setPosterBadge] = useState('限时直降')
  const [coverHeadline, setCoverHeadline] = useState('用了就回不去的宝藏好物')
  const [coverSubline, setCoverSubline] = useState('实测对比 · 闭眼入不踩雷')
  const [detailSpecs, setDetailSpecs] = useState('材质：亲肤高弹面料\n规格：多色可选\n发货：现货 48h 发出\n售后：7天无理由退换')

  const [generating, setGenerating] = useState(false)
  const [genProgress, setGenProgress] = useState('')
  const [gallery, setGallery] = useState<GeneratedGalleryItem[]>(() => loadEcomGallery())
  const [lightboxId, setLightboxId] = useState<string | null>(null)

  // Products & AI 3-Variant Scripts state
  const [products, setProducts] = useState<EcomProduct[]>([])
  const [editing, setEditing] = useState<{
    id?: string
    name: string
    category: string
    price: string
    originPrice: string
    promo: string
    targetAudience: string
    sellingPointsText: string
    painPointsText: string
    notes: string
  }>({
    name: '',
    category: '',
    price: '',
    originPrice: '',
    promo: '',
    targetAudience: '',
    sellingPointsText: '',
    painPointsText: '',
    notes: '',
  })
  const [extractRaw, setExtractRaw] = useState('')
  const [textBusy, setTextBusy] = useState(false)
  const [streamPreview, setStreamPreview] = useState('')
  const [initialScripts] = useState(() => loadEcomScripts())
  const [variants, setVariants] = useState<EcomScriptVariant[]>(() =>
    initialScripts.variants.map((variant) => ({ ...variant, compliance: checkEcomCompliance(variant.script) })),
  )
  const [scriptProductName, setScriptProductName] = useState(initialScripts.productName ?? '')
  const [publishPack, setPublishPack] = useState(initialScripts.publishPack ?? '')

  // Compliance & 3-Hook Fission state
  const [complianceInput, setComplianceInput] = useState('')
  const [complianceRes, setComplianceRes] = useState<EcomComplianceResult | null>(null)
  const [hookProductId, setHookProductId] = useState('')
  const [hookMatrix, setHookMatrix] = useState<Array<{ hook: string; visual: string; compliance: EcomComplianceResult }>>([])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const ref2InputRef = useRef<HTMLInputElement>(null)
  const productImportRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    saveEcomGallery(gallery)
  }, [gallery])

  useEffect(() => {
    saveEcomScripts({
      ...(scriptProductName ? { productName: scriptProductName } : {}),
      ...(publishPack ? { publishPack } : {}),
      variants: variants.map(({ angle, hook, script }) => ({ angle, hook, script })),
    })
  }, [variants, publishPack, scriptProductName])

  // Load configured third-party backends, Harness LLM providers, and saved products
  useEffect(() => {
    let cancelled = false
    Promise.allSettled([listBackends(), listTextGenProviders(), listEcomProducts()]).then(([bRes, pRes, prodRes]) => {
      if (cancelled) return
      if (bRes.status === 'fulfilled') {
        const list = bRes.value
        setBackends(list)
        const imgB = list.filter((b) => b.kind === 'llm-image' || b.kind === 'comfyui' || (b.kind === 'muse2api' && Boolean(b.muse?.capabilities.image)))
        if (imgB.length) {
          const first = backendToGroup(imgB[0], 'image')
          if (first.models[0]) setImagePick((prev) => prev || encodePick(first.id, first.models[0]))
        }
        const txtB = list.filter((b) => b.kind === 'llm-text' || (b.kind === 'muse2api' && Boolean(b.muse?.capabilities.chat)))
        if (txtB.length) {
          const first = backendToGroup(txtB[0], 'text')
          if (first.models[0]) setTextPick((prev) => prev || encodePick(first.id, first.models[0]))
        }
      }
      if (pRes.status === 'fulfilled') {
        setHarnessProviders(pRes.value)
        const firstProvider = pRes.value.providers[0]
        const firstModel = firstProvider ? pRes.value.models[firstProvider]?.[0] : undefined
        if (firstProvider && firstModel) {
          setTextPick((prev) => prev || encodePick(`${HARNESS_PREFIX}${firstProvider}`, firstModel))
        }
      }
      if (prodRes.status === 'fulfilled') {
        setProducts(prodRes.value)
      }
    })
    return () => { cancelled = true }
  }, [])

  const imageBackends = useMemo(
    () => backends.filter((b) => b.kind === 'llm-image' || b.kind === 'comfyui' || (b.kind === 'muse2api' && Boolean(b.muse?.capabilities.image))),
    [backends],
  )
  const imageGroups = useMemo<ModelGroup[]>(() => imageBackends.map((b) => backendToGroup(b, 'image')), [imageBackends])

  const textBackends = useMemo(
    () => backends.filter((b) => b.kind === 'llm-text' || (b.kind === 'muse2api' && Boolean(b.muse?.capabilities.chat))),
    [backends],
  )
  const textGroups = useMemo<ModelGroup[]>(() => {
    const groups: ModelGroup[] = textBackends.map((b) => backendToGroup(b, 'text'))
    for (const providerId of harnessProviders?.providers ?? []) {
      const models = (harnessProviders?.models[providerId] ?? []).filter(Boolean)
      if (models.length) {
        groups.push({ id: `${HARNESS_PREFIX}${providerId}`, label: `${providerId} (Harness)`, models, hint: 'DSH 宿主模型' })
      }
    }
    return groups
  }, [textBackends, harnessProviders])

  const activeTool = useMemo(() => ECOM_IMAGE_TOOLS.find((t) => t.id === activeToolId) ?? ECOM_IMAGE_TOOLS[0], [activeToolId])
  const activeAspect = useMemo(() => ECOM_ASPECT_PRESETS.find((a) => a.id === aspectId) ?? ECOM_ASPECT_PRESETS[1], [aspectId])
  const selectedProduct = useMemo(() => products.find((p) => p.id === selectedProductId) ?? null, [products, selectedProductId])
  const visibleTools = useMemo(
    () => (catFilter === '全部' ? ECOM_IMAGE_TOOLS : ECOM_IMAGE_TOOLS.filter((t) => t.category === catFilter)),
    [catFilter],
  )

  // Sync sensible defaults when switching tool
  useEffect(() => {
    setEngineMode(activeTool.supportsLocal ? 'local' : 'ai')
    setGenCount(activeTool.defaultCount)
    if (activeTool.id === 'video_cover') setAspectId('9:16')
    else if (activeTool.id === 'white_bg') setAspectId('1:1')
  }, [activeTool])

  // Auto-fill price/promo when picking a saved product archive
  useEffect(() => {
    if (!selectedProduct) return
    if (selectedProduct.price) setPosterPrice(selectedProduct.price)
    if (selectedProduct.originPrice) setPosterOriginPrice(selectedProduct.originPrice)
    if (selectedProduct.promo) setPosterBadge(selectedProduct.promo.slice(0, 10))
    if (selectedProduct.sellingPoints[0]) setSpLabel1(selectedProduct.sellingPoints[0].slice(0, 12))
    if (selectedProduct.sellingPoints[1]) setSpLabel2(selectedProduct.sellingPoints[1].slice(0, 12))
  }, [selectedProduct])

  const addRefFiles = useCallback(async (files: File[], isSecond = false) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    if (!imgs.length) return
    try {
      if (isSecond) {
        const dataUrl = await readImageAsDataUrl(imgs[0])
        setRef2({ name: imgs[0].name, dataUrl })
        onToast(`已载入模特参考图：${imgs[0].name}`, 'success')
        return
      }
      const loaded: Array<{ id: string; name: string; dataUrl: string }> = []
      for (const f of imgs.slice(0, 8)) {
        const dataUrl = await readImageAsDataUrl(f)
        loaded.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: f.name, dataUrl })
      }
      setRefImages((prev) => [...prev, ...loaded].slice(0, 8))
      onToast(`已添加 ${loaded.length} 张商品参考图`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '读取图片失败', 'warning')
    }
  }, [onToast])

  async function useGalleryAsRef(item: GeneratedGalleryItem) {
    try {
      const resp = await fetch(assetUrl(item.id))
      if (!resp.ok) throw new Error('读取素材失败')
      const blob = await resp.blob()
      const file = new File([blob], `${item.toolName}.png`, { type: blob.type || 'image/png' })
      const dataUrl = await readImageAsDataUrl(file)
      setRefImages([{ id: item.id, name: `${item.toolName}.png`, dataUrl }])
      onToast('已将该成图设为参考图，可继续链式出图', 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '加载成图失败', 'warning')
    }
  }

  /** Unified LLM caller reusing ANY configured third-party text backend or Harness provider. */
  async function runTextModel(topic: string, requirement: string): Promise<string> {
    const picked = decodePick(textPick)
    if (!picked) {
      throw new Error('请先在顶部选择一个文字模型（或到「设置中心 → 后端管理」添加第三方 API）')
    }
    setStreamPreview('')
    const isHarness = picked.groupId.startsWith(HARNESS_PREFIX)
    const provider = isHarness ? picked.groupId.slice(HARNESS_PREFIX.length) : undefined
    const backendId = isHarness ? undefined : picked.groupId
    let assembled = ''
    let streamError = ''
    await generateTextStream(
      {
        provider,
        backendId,
        model: picked.model,
        studio: 'marketing',
        topic,
        requirement,
        platform: '抖音电商',
        origin: { kind: 'ecom', id: 'ecom-script', label: '电商带货文案' },
      },
      (ev) => {
        if (ev.delta) {
          assembled += ev.delta
          setStreamPreview(assembled)
        }
        if (ev.error) streamError = ev.error
      },
    )
    if (streamError) throw new Error(streamError)
    return assembled
  }

  /** Generate with either Local Canvas (0 cost, instant) or ANY configured third-party Image API. */
  async function handleGenerate(batchMode = false) {
    if (generating) return
    const useLocal = activeTool.supportsLocal && engineMode === 'local'

    if (useLocal) {
      if (!refImages.length) {
        onToast('本机零成本合成需要先拖入至少 1 张商品原图', 'warning')
        return
      }
      setGenerating(true)
      try {
        const targets = batchMode ? refImages : refImages.slice(0, 1)
        const created: GeneratedGalleryItem[] = []
        for (let i = 0; i < targets.length; i++) {
          setGenProgress(`本机极速合成 ${i + 1} / ${targets.length}…`)
          const file = await renderLocalEcomImage({
            toolId: activeTool.id as 'selling_point' | 'promo_poster' | 'video_cover' | 'detail_slice',
            refImageDataUrl: targets[i].dataUrl,
            width: activeAspect.width,
            height: activeAspect.height,
            productName: selectedProduct?.name || '',
            callouts: [
              { x: anchor1[0], y: anchor1[1], label: spLabel1 },
              { x: anchor2[0], y: anchor2[1], label: spLabel2 },
            ],
            price: posterPrice,
            originPrice: posterOriginPrice,
            promoBadge: posterBadge,
            headline: coverHeadline,
            subline: coverSubline,
            specsText: detailSpecs,
          })
          const asset = await uploadAsset(file)
          created.push({
            id: asset.id,
            toolId: activeTool.id,
            toolName: activeTool.name,
            label: `${activeTool.name} · 本机合成`,
            createdAt: new Date().toISOString(),
            aspectId,
            ...(selectedProduct?.name ? { productName: selectedProduct.name } : {}),
          })
        }
        setGallery((prev) => [...created, ...prev])
        onToast(`本机合成完成（${created.length} 张），已自动存入素材库`, 'success')
      } catch (cause) {
        onToast(cause instanceof Error ? cause.message : '本机合成失败', 'warning')
      } finally {
        setGenerating(false)
        setGenProgress('')
      }
      return
    }

    // Cloud / Third-Party / Muse2API / ComfyUI generation via existing Host queue
    const picked = decodePick(imagePick)
    const backend = imageBackends.find((b) => b.id === picked?.groupId)
    if (!picked || !backend) {
      onToast('请先选择图片模型，或到「设置中心 → 后端管理」配置第三方图片 API', 'warning')
      return
    }

    setGenerating(true)
    try {
      const targetRefs = batchMode && refImages.length > 1
        ? refImages.map((r) => [r.dataUrl, ...(ref2 ? [ref2.dataUrl] : [])])
        : [[...(refImages[0] ? [refImages[0].dataUrl] : []), ...(ref2 ? [ref2.dataUrl] : [])]]

      const created: GeneratedGalleryItem[] = []
      for (let idx = 0; idx < targetRefs.length; idx++) {
        const imgs = targetRefs[idx]
        const prompts = buildEcomToolPrompts({
          toolId: activeTool.id,
          productName: selectedProduct?.name,
          sellingPoints: selectedProduct?.sellingPoints,
          promptExtra,
          count: batchMode ? 1 : genCount,
          hasRefImage: imgs.length > 0,
          hasRef2: Boolean(ref2),
        })

        const requests = prompts.map((prompt) => ({
          prompt,
          count: 1,
          width: activeAspect.width,
          height: activeAspect.height,
          model: backend.kind === 'comfyui' ? undefined : picked.model,
          ...(imgs.length > 0 ? { image: imgs[0], images: imgs } : {}),
        }))

        setGenProgress(
          batchMode
            ? `批量任务 ${idx + 1}/${targetRefs.length} · 排队调用 ${backend.name}…`
            : `调用 ${backend.name} (${picked.model}) 生成 ${requests.length} 张…`,
        )

        const task = await enqueueImages({
          backendId: backend.id,
          requests,
          origin: {
            kind: 'ecom',
            id: activeTool.id,
            label: `电商带货 · ${activeTool.name}`,
            state: { toolId: activeTool.id, aspectId, productId: selectedProductId },
          },
          clientRequestId: `ecom:${activeTool.id}:${crypto.randomUUID()}`,
        })

        const finalTask = await waitForTask(task.id, (t) => {
          const completed = Number(t.result?.completed ?? 0)
          const total = Number(t.result?.total ?? requests.length)
          setGenProgress(`${backend.name} 正在生成 (${completed}/${total})…`)
        })

        const imgsOut = taskResultImages(finalTask)
        for (const out of imgsOut) {
          created.push({
            id: out.id,
            toolId: activeTool.id,
            toolName: activeTool.name,
            label: `${activeTool.name} · ${backend.name}`,
            createdAt: new Date().toISOString(),
            aspectId,
            ...(selectedProduct?.name ? { productName: selectedProduct.name } : {}),
          })
        }
      }

      setGallery((prev) => [...created, ...prev])
      onToast(`已通过 ${backend.name} 生成 ${created.length} 张电商图并入库`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '电商生图失败', 'warning')
    } finally {
      setGenerating(false)
      setGenProgress('')
    }
  }

  async function handleSaveProduct() {
    if (!editing.name.trim()) {
      onToast('请填写商品名称', 'warning')
      return
    }
    try {
      const res = await saveEcomProduct({
        id: editing.id,
        name: editing.name.trim(),
        category: editing.category.trim(),
        price: editing.price.trim(),
        originPrice: editing.originPrice.trim(),
        promo: editing.promo.trim(),
        targetAudience: editing.targetAudience.trim(),
        sellingPoints: editing.sellingPointsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        painPoints: editing.painPointsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        notes: editing.notes.trim(),
      })
      setProducts(res.products)
      setEditing({ name: '', category: '', price: '', originPrice: '', promo: '', targetAudience: '', sellingPointsText: '', painPointsText: '', notes: '' })
      onToast(`商品「${res.product.name}」已保存`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '保存商品失败', 'warning')
    }
  }

  async function handleExtractProductAi() {
    if (!extractRaw.trim() || textBusy) return
    setTextBusy(true)
    try {
      const raw = await runTextModel(
        `请从以下商品资料中提炼结构化商品卖点卡：\n${extractRaw.trim()}`,
        '请严格只输出一个 JSON 对象，不要附加解释，格式为：{"name":"商品名","category":"类目","price":"到手价","originPrice":"原价","promo":"促销钩子","targetAudience":"目标人群","sellingPoints":["卖点1","卖点2","卖点3"],"painPoints":["痛点1","痛点2"]}。不要编造原文没有的数字。',
      )
      const parsed = parseJsonLoose<Record<string, unknown>>(raw)
      if (!parsed) throw new Error('模型未返回合法 JSON，请切换模型或手动填写')
      setEditing((prev) => ({
        ...prev,
        name: String(parsed.name ?? prev.name),
        category: String(parsed.category ?? prev.category),
        price: String(parsed.price ?? prev.price),
        originPrice: String(parsed.originPrice ?? prev.originPrice),
        promo: String(parsed.promo ?? prev.promo),
        targetAudience: String(parsed.targetAudience ?? prev.targetAudience),
        sellingPointsText: Array.isArray(parsed.sellingPoints) ? parsed.sellingPoints.map(String).join('\n') : prev.sellingPointsText,
        painPointsText: Array.isArray(parsed.painPoints) ? parsed.painPoints.map(String).join('\n') : prev.painPointsText,
      }))
      onToast('AI 卖点卡已回填，核对后点击保存即可', 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : 'AI 提炼失败', 'warning')
    } finally {
      setTextBusy(false)
      setStreamPreview('')
    }
  }

  async function handleGenerate3Scripts(prod: EcomProduct) {
    if (textBusy) return
    setTextBusy(true)
    setScriptProductName(prod.name)
    setPublishPack('')
    try {
      const raw = await runTextModel(
        `商品：${prod.name}\n类目：${prod.category}\n价格/促销：${prod.price} ${prod.promo}\n目标人群：${prod.targetAudience}\n核心卖点：${prod.sellingPoints.join('；')}\n用户痛点：${prod.painPoints.join('；')}`,
        '请为该商品一次性写出 3 套 25 秒左右的抖音/小红书带货口播脚本（切入角度分别为：1.痛点直击 2.实测对比 3.场景种草），避免使用“全网最低/第一/根治/100%”等违禁极限词。严格输出 JSON：{"variants":[{"angle":"痛点直击","hook":"前3秒钩子","script":"完整口播词"},{"angle":"实测对比","hook":"前3秒钩子","script":"完整口播词"},{"angle":"场景种草","hook":"前3秒钩子","script":"完整口播词"}],"publishPack":"3个爆款标题 + 8个话题标签 + 1条置顶互动评论"}',
      )
      const parsed = parseJsonLoose<{ variants?: Array<{ angle?: string; hook?: string; script?: string }>; publishPack?: string }>(raw)
      if (!parsed?.variants?.length) {
        const comp = checkEcomCompliance(raw)
        setVariants([{ angle: '带货口播稿', hook: '', script: raw.trim(), compliance: comp }])
      } else {
        setVariants(
          parsed.variants.map((v, i) => {
            const script = String(v.script ?? '').trim()
            return {
              angle: String(v.angle ?? `版本 ${i + 1}`),
              hook: String(v.hook ?? '').trim(),
              script,
              compliance: checkEcomCompliance(script),
            }
          }),
        )
        if (parsed.publishPack) setPublishPack(String(parsed.publishPack))
      }
      onToast(`已为「${prod.name}」生成 3 版带货脚本并完成合规预检`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '生成带货脚本失败', 'warning')
    } finally {
      setTextBusy(false)
      setStreamPreview('')
    }
  }

  async function handleGenerateHookMatrix() {
    const prod = products.find((p) => p.id === hookProductId) ?? products[0]
    if (!prod || textBusy) {
      onToast('请先在「商品库 & 3版脚本」中保存至少 1 个商品档案', 'warning')
      return
    }
    setTextBusy(true)
    try {
      const raw = await runTextModel(
        `商品：${prod.name}；卖点：${prod.sellingPoints.join('；')}；痛点：${prod.painPoints.join('；')}；优惠：${prod.price} ${prod.promo}`,
        '请为同一条中后段商品实拍视频设计 5 个截然不同的「前 3 秒爆款开头钩子」用于批量裂变测试，每个钩子配套 1 句画面拍摄建议，避免极限词。严格输出 JSON 数组：[{"hook":"前3秒口播钩子","visual":"3秒画面拍摄/剪辑建议"}]',
      )
      const parsed = parseJsonLoose<Array<{ hook?: string; visual?: string }>>(raw)
      if (!Array.isArray(parsed) || !parsed.length) throw new Error('模型未返回数组结构，请重试')
      setHookMatrix(
        parsed.map((item) => {
          const hook = String(item.hook ?? '').trim()
          return { hook, visual: String(item.visual ?? '').trim(), compliance: checkEcomCompliance(hook) }
        }),
      )
      onToast(`已生成 ${parsed.length} 组 3 秒裂变钩子矩阵`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '钩子矩阵生成失败', 'warning')
    } finally {
      setTextBusy(false)
      setStreamPreview('')
    }
  }

  async function handleRunCompliance() {
    if (!complianceInput.trim()) return
    const res = await checkEcomComplianceRemote(complianceInput)
    setComplianceRes(res)
  }

  function resolveGalleryProduct(item: GeneratedGalleryItem) {
    return products.find((p) => p.name === item.productName) ?? (item.productName ? null : selectedProduct)
  }

  async function handleSaveGalleryCreation(item: GeneratedGalleryItem): Promise<CreationRecord | null> {
    const record = await onSaveCreation(buildEcomGalleryCreationDraft(item, resolveGalleryProduct(item)))
    if (!record) return null
    try {
      await setCreationCover(record.id, item.id)
    } catch {
      // 离线预览或素材被清理时忽略封面绑定失败，不影响创作草稿保存
    }
    return record
  }

  async function handlePublishGallery(item: GeneratedGalleryItem) {
    const record = await handleSaveGalleryCreation(item)
    if (!record) return
    const platform = inferGalleryPublishPlatform(item)
    try {
      await createPublishItem({ creationId: record.id, platform })
      onToast(`已保存创作并加入发布管理（${platform === 'douyin' ? '抖音' : '小红书'}）`, 'success')
      onOpenPublish?.()
    } catch (cause) {
      onToast(`创作已保存，但加入发布管理失败：${cause instanceof Error ? cause.message : '请在 Harness 插件中打开重试'}`, 'warning')
    }
  }

  async function handlePublishScript(variant: EcomScriptVariant) {
    const record = await onSaveCreation(buildEcomScriptCreationDraft(variant, scriptProductName || selectedProduct?.name))
    if (!record) return
    try {
      await createPublishItem({ creationId: record.id, platform: 'douyin' })
      onToast('已保存脚本并加入发布管理（抖音）', 'success')
      onOpenPublish?.()
    } catch (cause) {
      onToast(`脚本已保存，但加入发布管理失败：${cause instanceof Error ? cause.message : '请在 Harness 插件中打开重试'}`, 'warning')
    }
  }

  function handleSendScriptToVideo(variant: EcomScriptVariant) {
    if (!onSendToVideoStudio) {
      onToast('当前环境不支持打开视频工坊，请在 Harness 插件中使用', 'warning')
      return
    }
    onSendToVideoStudio(buildEcomScriptVideoDraft(variant, scriptProductName || selectedProduct?.name))
    onToast('已把口播脚本带入视频工坊，确认需求后即可创建视频项目', 'success')
  }

  function handleExportProducts() {
    if (!products.length) {
      onToast('还没有商品档案可导出', 'info')
      return
    }
    const blob = new Blob([buildEcomProductExport(products)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'paipiange-ecom-products.json'
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    onToast(`已导出 ${products.length} 个商品档案`, 'success')
  }

  async function handleImportProductsFile(file: File) {
    try {
      const inputs = parseEcomProductImport(await file.text())
      let latest = products
      for (const input of inputs) {
        const res = await saveEcomProduct(input)
        latest = res.products
      }
      setProducts(latest)
      onToast(`已导入 ${inputs.length} 个商品档案`, 'success')
    } catch (cause) {
      onToast(cause instanceof Error ? cause.message : '商品档案导入失败', 'warning')
    } finally {
      if (productImportRef.current) productImportRef.current.value = ''
    }
  }

  return (
    <div
      className="pa-ecom"
      onPaste={(e) => {
        if (subTab !== 'visual') return
        const files = extractImageFilesFromClipboard(e.clipboardData)
        if (files.length) void addRefFiles(files)
      }}
    >
      <header className="pa-panel pa-ecom__header">
        <div className="pa-ecom__title-block">
          <div className="pa-ecom__eyebrow">
            <Storefront aria-hidden="true" size={16} weight="duotone" />
            <span>E-COMMERCE STUDIO · 原生接入工作台全部第三方 API</span>
          </div>
          <h1>电商带货工坊</h1>
          <p>
            18 大电商视觉出图工具（含 4 款本机零成本中文精准合成）+ 商品卖点档案 + AI 3 版带货口播脚本与合规预检；成图自动入库并持久保留画廊，脚本可一键送入视频工坊或发布管理。
          </p>
        </div>

        <div className="pa-ecom__pickers">
          <div className="pa-ecom__picker-item">
            <label>图片生成后端 / 模型</label>
            <GroupedModelPicker
              groups={imageGroups}
              value={imagePick}
              onChange={setImagePick}
              placeholder="选择图片模型"
              emptyHint="尚未配置图片后端（仍可使用 4 款本机秒出工具）"
              onAdd={onOpenSettings}
            />
          </div>
          <div className="pa-ecom__picker-item">
            <label>文案 / 提炼文字模型</label>
            <GroupedModelPicker
              groups={textGroups}
              value={textPick}
              onChange={setTextPick}
              placeholder="选择文字模型"
              emptyHint="暂无可用文字模型"
              onAdd={onOpenSettings}
            />
          </div>
        </div>
      </header>

      {/* Sub-tab switch */}
      <div className="pa-ecom__tabs" role="tablist" aria-label="电商带货工坊功能切换">
        <button type="button" role="tab" aria-selected={subTab === 'visual'} className="pa-ecom__tab" onClick={() => setSubTab('visual')}>
          <ImageSquare aria-hidden="true" size={18} weight={subTab === 'visual' ? 'duotone' : 'regular'} />
          <span>18大视觉出图工坊</span>
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'products'} className="pa-ecom__tab" onClick={() => setSubTab('products')}>
          <Package aria-hidden="true" size={18} weight={subTab === 'products' ? 'duotone' : 'regular'} />
          <span>商品档案 &amp; 3版带货脚本 ({products.length})</span>
        </button>
        <button type="button" role="tab" aria-selected={subTab === 'compliance'} className="pa-ecom__tab" onClick={() => setSubTab('compliance')}>
          <RocketLaunch aria-hidden="true" size={18} weight={subTab === 'compliance' ? 'duotone' : 'regular'} />
          <span>合规预检 &amp; 3秒钩子裂变</span>
        </button>
      </div>

      {/* TAB 1: 18-Tool Visual Studio */}
      {subTab === 'visual' && (
        <div className="pa-ecom__stack">
          <div className="pa-ecom__pills">
            {(['全部', '主图与白底', '模特与试穿', '场景与角度', '详情与转化', '营销与运营'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                className="pa-ecom__pill"
                data-active={catFilter === cat}
                onClick={() => setCatFilter(cat)}
              >
                {cat}{cat === '全部' ? ` (${ECOM_IMAGE_TOOLS.length})` : ''}
              </button>
            ))}
          </div>

          <div className="pa-ecom__tool-grid">
            {visibleTools.map((tool) => (
              <button
                key={tool.id}
                type="button"
                className="pa-ecom__tool-card"
                data-active={activeToolId === tool.id}
                onClick={() => setActiveToolId(tool.id)}
              >
                <div className="pa-ecom__tool-preview">
                  <EcomToolPreview toolId={tool.id} />
                  <span className="pa-ecom__badge pa-ecom__badge--overlay" data-local={tool.supportsLocal}>
                    {tool.badge}
                  </span>
                </div>
                <div className="pa-ecom__tool-body">
                  <div className="pa-ecom__tool-head">
                    <strong>{tool.name}</strong>
                    <ArrowUpRight aria-hidden="true" size={16} className="pa-ecom__tool-arrow" />
                  </div>
                  <small>{tool.subtitle}</small>
                </div>
              </button>
            ))}
          </div>

          <div className="pa-ecom__workspace">
            <section className="pa-panel pa-ecom__form-panel">
              <div className="pa-ecom__panel-head">
                <div>
                  <h2>{activeTool.name}</h2>
                  <p>{activeTool.subtitle}</p>
                </div>
                {activeTool.supportsLocal && (
                  <div className="pa-ecom__engine-switch">
                    <button type="button" data-active={engineMode === 'local'} onClick={() => setEngineMode('local')}>
                      本机零成本秒出
                    </button>
                    <button type="button" data-active={engineMode === 'ai'} onClick={() => setEngineMode('ai')}>
                      第三方 AI 模型生成
                    </button>
                  </div>
                )}
              </div>

              {/* Dropzone */}
              <div
                className="pa-ecom__dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void addRefFiles(Array.from(e.dataTransfer.files))
                }}
              >
                <UploadSimple aria-hidden="true" size={22} />
                <div className="pa-ecom__drop-copy">
                  <strong>拖入商品原图、点击上传，或直接 Ctrl+V 粘贴截图</strong>
                  <small>支持多选最多 8 张用于批量出图；已接入你配置的所有图片 API、Muse2API 与 ComfyUI。</small>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) void addRefFiles(Array.from(e.target.files))
                    e.target.value = ''
                  }}
                />
                <button type="button" className="pa-secondary-button" onClick={() => fileInputRef.current?.click()}>
                  选择商品图
                </button>
              </div>

              {refImages.length > 0 && (
                <div className="pa-ecom__ref-strip">
                  {refImages.map((img) => (
                    <div key={img.id} className="pa-ecom__ref-thumb">
                      <img src={img.dataUrl} alt={img.name} />
                      <button
                        type="button"
                        aria-label={`移除 ${img.name}`}
                        onClick={() => setRefImages((prev) => prev.filter((x) => x.id !== img.id))}
                      >
                        <TrashSimple aria-hidden="true" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {activeTool.needsRef2 && (
                <div className="pa-ecom__field">
                  <label>{activeTool.ref2Label}</label>
                  <div className="pa-ecom__row">
                    <input
                      ref={ref2InputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => {
                        if (e.target.files) void addRefFiles(Array.from(e.target.files), true)
                        e.target.value = ''
                      }}
                    />
                    <button type="button" className="pa-secondary-button" onClick={() => ref2InputRef.current?.click()}>
                      上传模特参考图
                    </button>
                    {ref2 && (
                      <>
                        <span className="pa-ecom__muted">{ref2.name}</span>
                        <button type="button" className="pa-secondary-button" onClick={() => setRef2(null)}>清除</button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Interactive Anchor Picker for Selling Point Local Mode */}
              {activeTool.id === 'selling_point' && engineMode === 'local' && refImages[0] && (
                <div className="pa-ecom__anchor-section">
                  <div className="pa-ecom__row">
                    <span className="pa-ecom__muted">点击下方商品图定位局部放大瞄准点：</span>
                    <button type="button" className="pa-ecom__pill" data-active={placingAnchor === 1} onClick={() => setPlacingAnchor(1)}>
                      瞄准点 1 ({Math.round(anchor1[0] * 100)}%, {Math.round(anchor1[1] * 100)}%)
                    </button>
                    <button type="button" className="pa-ecom__pill" data-active={placingAnchor === 2} onClick={() => setPlacingAnchor(2)}>
                      瞄准点 2 ({Math.round(anchor2[0] * 100)}%, {Math.round(anchor2[1] * 100)}%)
                    </button>
                  </div>
                  <div
                    className="pa-ecom__anchor-box"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      const nx = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width))
                      const ny = Math.max(0.08, Math.min(0.92, (e.clientY - rect.top) / rect.height))
                      if (placingAnchor === 1) setAnchor1([Number(nx.toFixed(3)), Number(ny.toFixed(3))])
                      else setAnchor2([Number(nx.toFixed(3)), Number(ny.toFixed(3))])
                    }}
                  >
                    <img src={refImages[0].dataUrl} alt="卖点定位图" />
                    <span className="pa-ecom__dot" style={{ left: `${anchor1[0] * 100}%`, top: `${anchor1[1] * 100}%` }}>1</span>
                    <span className="pa-ecom__dot is-alt" style={{ left: `${anchor2[0] * 100}%`, top: `${anchor2[1] * 100}%` }}>2</span>
                  </div>
                </div>
              )}

              <div className="pa-ecom__grid2">
                <div className="pa-ecom__field">
                  <label htmlFor="pa-ecom-prod-select">关联商品档案（自动带入卖点与价格）</label>
                  <select id="pa-ecom-prod-select" value={selectedProductId} onChange={(e) => setSelectedProductId(e.target.value)}>
                    <option value="">不关联商品档案</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}{p.price ? ` · ${p.price}` : ''}</option>
                    ))}
                  </select>
                </div>

                <div className="pa-ecom__field">
                  <label htmlFor="pa-ecom-aspect">输出画幅 &amp; 张数</label>
                  <div className="pa-ecom__row">
                    <select id="pa-ecom-aspect" value={aspectId} onChange={(e) => setAspectId(e.target.value)}>
                      {ECOM_ASPECT_PRESETS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={4}
                      aria-label="生成张数"
                      className="pa-ecom__num"
                      value={genCount}
                      disabled={activeTool.supportsLocal && engineMode === 'local'}
                      onChange={(e) => setGenCount(Math.max(1, Math.min(4, Number(e.target.value) || 1)))}
                    />
                  </div>
                </div>

                {activeTool.id === 'selling_point' && (
                  <>
                    <div className="pa-ecom__field">
                      <label>卖点标签 1</label>
                      <input value={spLabel1} onChange={(e) => setSpLabel1(e.target.value)} maxLength={16} />
                    </div>
                    <div className="pa-ecom__field">
                      <label>卖点标签 2</label>
                      <input value={spLabel2} onChange={(e) => setSpLabel2(e.target.value)} maxLength={16} />
                    </div>
                  </>
                )}

                {activeTool.id === 'promo_poster' && (
                  <>
                    <div className="pa-ecom__field">
                      <label>到手价 / 原价</label>
                      <div className="pa-ecom__row">
                        <input value={posterPrice} onChange={(e) => setPosterPrice(e.target.value)} placeholder="¥99" />
                        <input value={posterOriginPrice} onChange={(e) => setPosterOriginPrice(e.target.value)} placeholder="¥199" />
                      </div>
                    </div>
                    <div className="pa-ecom__field">
                      <label>促销角标 / 底部行动引导</label>
                      <div className="pa-ecom__row">
                        <input value={posterBadge} onChange={(e) => setPosterBadge(e.target.value)} placeholder="限时直降" />
                        <input value={coverSubline} onChange={(e) => setCoverSubline(e.target.value)} placeholder="立即抢购" />
                      </div>
                    </div>
                  </>
                )}

                {activeTool.id === 'video_cover' && (
                  <>
                    <div className="pa-ecom__field">
                      <label>9:16 封面大字标题</label>
                      <input value={coverHeadline} onChange={(e) => setCoverHeadline(e.target.value)} />
                    </div>
                    <div className="pa-ecom__field">
                      <label>副标题 / 底部引导语</label>
                      <input value={coverSubline} onChange={(e) => setCoverSubline(e.target.value)} />
                    </div>
                  </>
                )}

                {activeTool.id === 'detail_slice' && (
                  <div className="pa-ecom__field pa-ecom__span2">
                    <label>参数规格表（每行：参数名：参数值）</label>
                    <textarea rows={3} value={detailSpecs} onChange={(e) => setDetailSpecs(e.target.value)} />
                  </div>
                )}

                <div className="pa-ecom__field pa-ecom__span2">
                  <label>场景 / 光线 / 卖点补充提示词</label>
                  <textarea
                    rows={2}
                    value={promptExtra}
                    onChange={(e) => setPromptExtra(e.target.value)}
                    placeholder={activeTool.promptPlaceholder}
                  />
                </div>
              </div>

              {genProgress && <div className="pa-ecom__status-bar">{genProgress}</div>}

              <div className="pa-ecom__actions">
                <button
                  type="button"
                  className="pa-primary-button"
                  disabled={generating}
                  onClick={() => void handleGenerate(false)}
                >
                  <MagicWand aria-hidden="true" size={18} weight="duotone" />
                  <span>{generating ? '正在生成…' : activeTool.supportsLocal && engineMode === 'local' ? '本机秒出成图' : `立即生成 (${genCount} 张)`}</span>
                </button>
                {refImages.length > 1 && (
                  <button
                    type="button"
                    className="pa-secondary-button"
                    disabled={generating}
                    onClick={() => void handleGenerate(true)}
                  >
                    <Sparkle aria-hidden="true" size={17} />
                    <span>多图批量生成 ({refImages.length} 张原图)</span>
                  </button>
                )}
              </div>
            </section>

            {/* Right Column: Session Gallery */}
            <aside className="pa-panel pa-ecom__gallery-panel">
              <div className="pa-ecom__panel-head">
                <div>
                  <h2>出图画廊 ({gallery.length})</h2>
                  <p>成图自动归档至素材库，并在本机持久保留最近 {ECOM_GALLERY_LIMIT} 条记录</p>
                </div>
                <button type="button" className="pa-secondary-button" onClick={onOpenAssets}>打开素材库</button>
              </div>

              {gallery.length ? (
                <div className="pa-ecom__gallery-grid">
                  {gallery.map((item) => (
                    <article key={item.id} className="pa-ecom__gallery-card">
                      <button type="button" className="pa-ecom__gallery-imgbtn" onClick={() => setLightboxId(item.id)}>
                        <img src={assetUrl(item.id)} alt={item.label} loading="lazy" />
                      </button>
                      <div className="pa-ecom__gallery-meta">
                        <small title={item.label}>{item.label}</small>
                        <div className="pa-ecom__row">
                          <button type="button" className="pa-ecom__mini-btn" onClick={() => void useGalleryAsRef(item)}>
                            <LinkSimple aria-hidden="true" size={13} />作参考
                          </button>
                          <a className="pa-ecom__mini-btn" href={assetUrl(item.id)} download={`${item.toolName}-${item.id.slice(0, 6)}.png`}>
                            <DownloadSimple aria-hidden="true" size={13} />下载
                          </a>
                        </div>
                        <div className="pa-ecom__row">
                          <button type="button" className="pa-ecom__mini-btn" onClick={() => void handleSaveGalleryCreation(item)}>
                            <FloppyDisk aria-hidden="true" size={13} />存创作
                          </button>
                          <button type="button" className="pa-ecom__mini-btn" onClick={() => void handlePublishGallery(item)}>
                            <RocketLaunch aria-hidden="true" size={13} />加入发布
                          </button>
                          <button
                            type="button"
                            className="pa-ecom__mini-btn"
                            aria-label={`移除画廊记录 ${item.label}`}
                            onClick={() => setGallery((prev) => prev.filter((entry) => entry.id !== item.id))}
                          >
                            <TrashSimple aria-hidden="true" size={13} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="pa-ecom__empty">
                  <ImageSquare aria-hidden="true" size={30} weight="duotone" />
                  <p>左侧选好工具并拖入商品图，即可用本机秒出或任意已配置的第三方图片 API 生成高转化电商图。</p>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {/* TAB 2: Products CRM & AI 3-Variant Scripts */}
      {subTab === 'products' && (
        <div className="pa-ecom__two-col">
          <section className="pa-panel pa-ecom__stack">
            <div className="pa-ecom__panel-head">
              <div>
                <h2>商品卖点档案库</h2>
                <p>持久保存在工作台本地 SQLite，出图与写稿随时复用，支持 JSON 导入导出</p>
              </div>
              <div className="pa-ecom__row">
                <input
                  ref={productImportRef}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleImportProductsFile(file)
                  }}
                />
                <button type="button" className="pa-secondary-button" onClick={() => productImportRef.current?.click()}>
                  <UploadSimple aria-hidden="true" size={15} />导入 JSON
                </button>
                <button type="button" className="pa-secondary-button" disabled={!products.length} onClick={handleExportProducts}>
                  <DownloadSimple aria-hidden="true" size={15} />导出 JSON
                </button>
              </div>
            </div>

            <div className="pa-ecom__field">
              <label>粘贴商品详情页 / 评价 / 口播原文 → AI 自动提炼卖点卡</label>
              <textarea
                rows={3}
                value={extractRaw}
                onChange={(e) => setExtractRaw(e.target.value)}
                placeholder="把商品链接文案、参数或竞品好评粘贴到这里…"
              />
              <div>
                <button type="button" className="pa-secondary-button" disabled={textBusy || !extractRaw.trim()} onClick={() => void handleExtractProductAi()}>
                  <Sparkle aria-hidden="true" size={16} />{textBusy ? 'AI 提炼中…' : 'AI 一键提炼商品卖点卡'}
                </button>
              </div>
            </div>

            <div className="pa-ecom__grid2">
              <div className="pa-ecom__field">
                <label>商品名称 *</label>
                <input value={editing.name} onChange={(e) => setEditing((s) => ({ ...s, name: e.target.value }))} placeholder="如：冰丝凉感防晒衣" />
              </div>
              <div className="pa-ecom__field">
                <label>类目</label>
                <input value={editing.category} onChange={(e) => setEditing((s) => ({ ...s, category: e.target.value }))} placeholder="女装 / 美妆 / 3C / 家居" />
              </div>
              <div className="pa-ecom__field">
                <label>到手价</label>
                <input value={editing.price} onChange={(e) => setEditing((s) => ({ ...s, price: e.target.value }))} placeholder="¥79" />
              </div>
              <div className="pa-ecom__field">
                <label>原价 / 促销机制</label>
                <input value={editing.promo} onChange={(e) => setEditing((s) => ({ ...s, promo: e.target.value }))} placeholder="拍一发二 / 限时立减30" />
              </div>
              <div className="pa-ecom__field pa-ecom__span2">
                <label>核心卖点（每行一条）</label>
                <textarea rows={3} value={editing.sellingPointsText} onChange={(e) => setEditing((s) => ({ ...s, sellingPointsText: e.target.value }))} />
              </div>
              <div className="pa-ecom__field pa-ecom__span2">
                <label>目标人群与痛点（每行一条）</label>
                <textarea rows={2} value={editing.painPointsText} onChange={(e) => setEditing((s) => ({ ...s, painPointsText: e.target.value }))} />
              </div>
            </div>

            <div className="pa-ecom__actions">
              <button type="button" className="pa-primary-button" onClick={() => void handleSaveProduct()}>
                <Plus aria-hidden="true" size={17} />{editing.id ? '更新商品档案' : '保存商品档案'}
              </button>
              {editing.id && (
                <button
                  type="button"
                  className="pa-secondary-button"
                  onClick={() => setEditing({ name: '', category: '', price: '', originPrice: '', promo: '', targetAudience: '', sellingPointsText: '', painPointsText: '', notes: '' })}
                >
                  取消编辑
                </button>
              )}
            </div>

            <div className="pa-ecom__prod-list">
              {products.length ? products.map((p) => (
                <div key={p.id} className="pa-ecom__prod-row">
                  <div className="pa-ecom__prod-info">
                    <strong>{p.name} {p.price ? `· ${p.price}` : ''}</strong>
                    <small>{p.sellingPoints.slice(0, 3).join(' / ') || '暂无卖点'}</small>
                  </div>
                  <div className="pa-ecom__row">
                    <button type="button" className="pa-primary-button" disabled={textBusy} onClick={() => void handleGenerate3Scripts(p)}>
                      <Sparkle aria-hidden="true" size={15} />生成3版脚本
                    </button>
                    <button
                      type="button"
                      className="pa-secondary-button"
                      onClick={() => setEditing({
                        id: p.id,
                        name: p.name,
                        category: p.category,
                        price: p.price,
                        originPrice: p.originPrice,
                        promo: p.promo,
                        targetAudience: p.targetAudience,
                        sellingPointsText: p.sellingPoints.join('\n'),
                        painPointsText: p.painPoints.join('\n'),
                        notes: p.notes,
                      })}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="pa-icon-button"
                      aria-label={`删除 ${p.name}`}
                      onClick={() => void deleteEcomProduct(p.id).then((list) => { setProducts(list); onToast('商品已删除', 'info') })}
                    >
                      <TrashSimple aria-hidden="true" size={16} />
                    </button>
                  </div>
                </div>
              )) : (
                <div className="pa-ecom__empty">
                  <Package aria-hidden="true" size={28} weight="duotone" />
                  <p>还没有商品档案，上方手动填写或粘贴文本用 AI 提炼即可保存。</p>
                </div>
              )}
            </div>
          </section>

          <section className="pa-panel pa-ecom__stack">
            <div className="pa-ecom__panel-head">
              <div>
                <h2>AI 3版带货脚本 &amp; 抖音/小红书发布包{scriptProductName ? ` · ${scriptProductName}` : ''}</h2>
                <p>自动附带高频违禁词预检，本机保留最近一次生成结果；可一键存入草稿、加入发布管理或送入视频工坊</p>
              </div>
            </div>

            {streamPreview && (
              <pre className="pa-ecom__stream">{streamPreview}</pre>
            )}

            {variants.length ? variants.map((v, idx) => (
              <article key={idx} className="pa-ecom__script-card">
                <div className="pa-ecom__tool-head">
                  <strong>版本 {idx + 1} · {v.angle}</strong>
                  <span className="pa-ecom__compliance-pill" data-passed={v.compliance.passed}>
                    {v.compliance.passed ? <ShieldCheck aria-hidden="true" size={14} /> : <ShieldWarning aria-hidden="true" size={14} />}
                    {v.compliance.passed ? '预检通过' : `提醒 ${v.compliance.count} 处风险词`}
                  </span>
                </div>
                {v.hook && <div className="pa-ecom__hook-line">3秒钩子：{v.hook}</div>}
                <p className="pa-ecom__script-body">{v.script}</p>
                {!v.compliance.passed && (
                  <small className="pa-ecom__warn-text">
                    命中：{v.compliance.hits.map((h) => `${h.word}(${h.category})`).join('、')}
                  </small>
                )}
                <div className="pa-ecom__row">
                  <button
                    type="button"
                    className="pa-secondary-button"
                    onClick={() => { void navigator.clipboard?.writeText(v.script); onToast('脚本已复制', 'success') }}
                  >
                    <Copy aria-hidden="true" size={15} />复制口播稿
                  </button>
                  <button
                    type="button"
                    className="pa-secondary-button"
                    onClick={() => void onSaveCreation(buildEcomScriptCreationDraft(v, scriptProductName || selectedProduct?.name))}
                  >
                    <FloppyDisk aria-hidden="true" size={15} />存入工作台草稿
                  </button>
                  <button
                    type="button"
                    className="pa-secondary-button"
                    onClick={() => void handlePublishScript(v)}
                  >
                    <RocketLaunch aria-hidden="true" size={15} />加入发布管理
                  </button>
                  <button
                    type="button"
                    className="pa-secondary-button"
                    disabled={!onSendToVideoStudio}
                    title={onSendToVideoStudio ? '带入标题与前3秒钩子/口播脚本，打开视频工坊新建项目' : '请在 Harness 插件中使用'}
                    onClick={() => handleSendScriptToVideo(v)}
                  >
                    <FilmSlate aria-hidden="true" size={15} />送入视频工坊
                  </button>
                </div>
              </article>
            )) : !streamPreview && (
              <div className="pa-ecom__empty">
                <Sparkle aria-hidden="true" size={28} weight="duotone" />
                <p>点击左侧商品的「生成3版脚本」，自动输出痛点直击、实测对比、场景种草三套带货口播稿。</p>
              </div>
            )}

            {publishPack && (
              <div className="pa-ecom__script-card">
                <div className="pa-ecom__tool-head">
                  <strong>发布素材包（标题 + 话题 + 置顶互动语）</strong>
                  <button
                    type="button"
                    className="pa-secondary-button"
                    onClick={() => { void navigator.clipboard?.writeText(publishPack); onToast('发布包已复制', 'success') }}
                  >
                    <Copy aria-hidden="true" size={15} />复制发布包
                  </button>
                </div>
                <pre className="pa-ecom__stream">{publishPack}</pre>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: Compliance Pre-check & 3-Second Hook Fission Matrix */}
      {subTab === 'compliance' && (
        <div className="pa-ecom__two-col">
          <section className="pa-panel pa-ecom__stack">
            <div className="pa-ecom__panel-head">
              <div>
                <h2>带货文案违禁词 / 极限词本地预检</h2>
                <p>离线毫秒检测常见绝对化用语、医疗疗效宣称与违规承诺词</p>
              </div>
            </div>
            <textarea
              rows={7}
              value={complianceInput}
              onChange={(e) => setComplianceInput(e.target.value)}
              placeholder="粘贴任意抖音口播稿、小红书笔记或商详页文案…"
            />
            <div className="pa-ecom__actions">
              <button type="button" className="pa-primary-button" onClick={() => void handleRunCompliance()}>
                <ShieldCheck aria-hidden="true" size={18} />立即合规预检
              </button>
            </div>
            {complianceRes && (
              <div className="pa-ecom__script-card">
                <div className="pa-ecom__tool-head">
                  <strong>{complianceRes.passed ? '未命中高频违禁词' : `发现 ${complianceRes.count} 处风险词`}</strong>
                  <span className="pa-ecom__compliance-pill" data-passed={complianceRes.passed}>
                    {complianceRes.passed ? <CheckCircle aria-hidden="true" size={15} /> : <ShieldWarning aria-hidden="true" size={15} />}
                    {complianceRes.passed ? '通过' : '建议修改'}
                  </span>
                </div>
                {complianceRes.hits.map((h, i) => (
                  <div key={i} className="pa-ecom__hit-row">
                    <strong>「{h.word}」</strong>
                    <span>{h.category}</span>
                    <small>{h.suggestion}</small>
                  </div>
                ))}
                <small className="pa-ecom__muted">{complianceRes.disclaimer}</small>
              </div>
            )}
          </section>

          <section className="pa-panel pa-ecom__stack">
            <div className="pa-ecom__panel-head">
              <div>
                <h2>3秒爆款开头钩子矩阵裂变</h2>
                <p>一条中后段实拍搭配 5 个高点击开头钩子与镜头建议，快速测出跑量素材</p>
              </div>
            </div>
            <div className="pa-ecom__row">
              <select value={hookProductId || products[0]?.id || ''} onChange={(e) => setHookProductId(e.target.value)}>
                {products.length ? products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>) : <option value="">请先添加商品档案</option>}
              </select>
              <button type="button" className="pa-primary-button" disabled={textBusy || !products.length} onClick={() => void handleGenerateHookMatrix()}>
                <RocketLaunch aria-hidden="true" size={17} />{textBusy ? '裂变生成中…' : 'AI 生成 5 组 3 秒钩子'}
              </button>
            </div>

            {hookMatrix.length ? hookMatrix.map((item, idx) => (
              <article key={idx} className="pa-ecom__script-card">
                <div className="pa-ecom__tool-head">
                  <strong>钩子 #{idx + 1}</strong>
                  <span className="pa-ecom__compliance-pill" data-passed={item.compliance.passed}>
                    {item.compliance.passed ? '合规通过' : `提醒 ${item.compliance.count} 处`}
                  </span>
                </div>
                <p className="pa-ecom__script-body">{item.hook}</p>
                {item.visual && <small className="pa-ecom__muted">画面建议：{item.visual}</small>}
              </article>
            )) : (
              <div className="pa-ecom__empty">
                <RocketLaunch aria-hidden="true" size={28} weight="duotone" />
                <p>选择一个商品档案，用已配置的第三方文字模型一键生成 5 组不同情绪切入的前 3 秒钩子与分镜建议。</p>
              </div>
            )}
          </section>
        </div>
      )}

      {lightboxId && <Lightbox assetId={lightboxId} onClose={() => setLightboxId(null)} />}
    </div>
  )
}
