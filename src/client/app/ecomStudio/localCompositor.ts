/**
 * 电商带货工坊 · 本机零成本中文精准合成引擎（HTML5 Canvas 2D，毫秒级出图）：
 *   1. selling_point : 商品卖点图（局部放大框 + 瞄准点 + 牵引线 + 清晰中文标签）
 *   2. promo_poster  : 大促促销海报（主商品 + 促销角标 + 到手价/原价 + 行动引导条）
 *   3. video_cover   : 9:16 抖音带货封面（安全区大字标题 + 利益点胶囊 + 渐变蒙层）
 *   4. detail_slice  : 商详参数规格卡（左图右表/上图下表结构化参数卡）
 */

const FONT_STACK = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('商品原图加载失败，请重新拖入图片'))
    img.src = src
  })
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const ir = img.naturalWidth / Math.max(1, img.naturalHeight)
  const tr = w / Math.max(1, h)
  let sx = 0
  let sy = 0
  let sw = img.naturalWidth
  let sh = img.naturalHeight
  if (ir > tr) {
    sw = img.naturalHeight * tr
    sx = (img.naturalWidth - sw) / 2
  } else {
    sh = img.naturalWidth / tr
    sy = (img.naturalHeight - sh) / 2
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
}

function drawContain(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.min(w / Math.max(1, img.naturalWidth), h / Math.max(1, img.naturalHeight))
  const dw = img.naturalWidth * scale
  const dh = img.naturalHeight * scale
  const dx = x + (w - dw) / 2
  const dy = y + (h - dh) / 2
  ctx.drawImage(img, dx, dy, dw, dh)
  return { dx, dy, dw, dh }
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 3): string[] {
  const chars = Array.from(text.trim())
  if (!chars.length) return []
  const lines: string[] = []
  let line = ''
  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(line)
      line = ''
      if (lines.length >= maxLines) break
      continue
    }
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = ch
      if (lines.length >= maxLines) break
    } else {
      line = test
    }
  }
  if (line && lines.length < maxLines) lines.push(line)
  return lines
}

function canvasToFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Canvas 导出 PNG 失败'))
        return
      }
      resolve(new File([blob], filename, { type: 'image/png' }))
    }, 'image/png')
  })
}

export interface LocalCompositorInput {
  toolId: 'selling_point' | 'promo_poster' | 'video_cover' | 'detail_slice'
  refImageDataUrl: string
  width: number
  height: number
  productName: string
  callouts: Array<{ x: number; y: number; label: string }>
  price: string
  originPrice: string
  promoBadge: string
  headline: string
  subline: string
  specsText: string
}

export async function renderLocalEcomImage(input: LocalCompositorInput): Promise<File> {
  const img = await loadImage(input.refImageDataUrl)
  const w = input.toolId === 'video_cover' ? 1080 : Math.max(768, Math.min(1600, input.width))
  const h = input.toolId === 'video_cover' ? 1920 : Math.max(768, Math.min(1920, input.height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D 渲染')

  if (input.toolId === 'selling_point') {
    const grad = ctx.createLinearGradient(0, 0, w, h)
    grad.addColorStop(0, '#f8ece3')
    grad.addColorStop(1, '#f0d4be')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    const padX = Math.round(w * 0.14)
    const padY = Math.round(h * 0.12)
    const box = drawContain(ctx, img, padX, padY, w - padX * 2, h - padY * 2)

    const zoomSize = Math.round(Math.min(w, h) * 0.25)
    const positions = [
      { bx: w - zoomSize - Math.round(w * 0.05), by: Math.round(h * 0.1) },
      { bx: Math.round(w * 0.05), by: h - zoomSize - Math.round(h * 0.14) },
    ]
    input.callouts.slice(0, 2).forEach((c, idx) => {
      const px = box.dx + box.dw * Math.max(0.08, Math.min(0.92, c.x))
      const py = box.dy + box.dh * Math.max(0.08, Math.min(0.92, c.y))
      const { bx, by } = positions[idx]
      const cardH = zoomSize + 52

      // Leader line
      ctx.save()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.lineTo(bx + zoomSize / 2, by + zoomSize / 2)
      ctx.stroke()
      ctx.restore()

      // Target reticle
      ctx.save()
      ctx.fillStyle = idx === 0 ? '#c2410c' : '#9a3412'
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.arc(px, py, 14, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()

      // Inset card with zoomed detail crop
      ctx.save()
      ctx.shadowColor = 'rgba(36, 21, 15, 0.22)'
      ctx.shadowBlur = 22
      ctx.shadowOffsetY = 8
      roundRectPath(ctx, bx, by, zoomSize, cardH, 18)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.restore()

      ctx.save()
      roundRectPath(ctx, bx + 8, by + 8, zoomSize - 16, zoomSize - 16, 12)
      ctx.clip()
      const srcSide = Math.min(img.naturalWidth, img.naturalHeight) * 0.34
      const sx = Math.max(0, Math.min(img.naturalWidth - srcSide, img.naturalWidth * c.x - srcSide / 2))
      const sy = Math.max(0, Math.min(img.naturalHeight - srcSide, img.naturalHeight * c.y - srcSide / 2))
      ctx.drawImage(img, sx, sy, srcSide, srcSide, bx + 8, by + 8, zoomSize - 16, zoomSize - 16)
      ctx.restore()

      ctx.fillStyle = '#291a13'
      ctx.font = `700 ${Math.round(zoomSize * 0.11)}px ${FONT_STACK}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText((c.label || `核心卖点 ${idx + 1}`).slice(0, 12), bx + zoomSize / 2, by + zoomSize + 24)
    })

    if (input.productName.trim()) {
      ctx.fillStyle = '#291a13'
      ctx.font = `700 ${Math.round(w * 0.036)}px ${FONT_STACK}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillText(input.productName.trim().slice(0, 22), w / 2, Math.round(h * 0.035))
    }
    return canvasToFile(canvas, `ecom-selling-point-${Date.now()}.png`)
  }

  if (input.toolId === 'promo_poster') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#3a1d12')
    grad.addColorStop(0.55, '#592c1b')
    grad.addColorStop(1, '#1c100b')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Badge pill
    const badge = input.promoBadge.trim() || '限时直降'
    ctx.font = `700 ${Math.round(w * 0.032)}px ${FONT_STACK}`
    const bw = Math.max(180, ctx.measureText(badge).width + 54)
    roundRectPath(ctx, 48, 46, bw, 56, 28)
    ctx.fillStyle = '#e5b77e'
    ctx.fill()
    ctx.fillStyle = '#24150f'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(badge, 48 + bw / 2, 75)

    // Product stage card
    const stageY = 128
    const stageH = Math.round(h * 0.56)
    ctx.save()
    roundRectPath(ctx, 48, stageY, w - 96, stageH, 24)
    ctx.fillStyle = '#fffaf5'
    ctx.fill()
    ctx.clip()
    drawContain(ctx, img, 72, stageY + 24, w - 144, stageH - 48)
    ctx.restore()

    // Title & price bar
    const infoY = stageY + stageH + 34
    ctx.fillStyle = '#f8eddf'
    ctx.font = `700 ${Math.round(w * 0.045)}px ${FONT_STACK}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText((input.productName.trim() || input.headline.trim() || '热销精选好物').slice(0, 18), 52, infoY)

    const priceY = infoY + Math.round(w * 0.072)
    const priceText = input.price.trim() || '¥99'
    ctx.fillStyle = '#f5d5a7'
    ctx.font = `800 ${Math.round(w * 0.082)}px ${FONT_STACK}`
    ctx.fillText(priceText, 50, priceY)
    const pw = ctx.measureText(priceText).width
    if (input.originPrice.trim()) {
      ctx.fillStyle = '#c9af96'
      ctx.font = `500 ${Math.round(w * 0.034)}px ${FONT_STACK}`
      const ox = 68 + pw
      const oy = priceY + Math.round(w * 0.038)
      ctx.fillText(`原价 ${input.originPrice.trim()}`, ox, oy)
      const ow = ctx.measureText(`原价 ${input.originPrice.trim()}`).width
      ctx.strokeStyle = '#c9af96'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(ox, oy + Math.round(w * 0.02))
      ctx.lineTo(ox + ow, oy + Math.round(w * 0.02))
      ctx.stroke()
    }

    // Bottom CTA bar
    const ctaH = 74
    roundRectPath(ctx, 48, h - ctaH - 42, w - 96, ctaH, 16)
    ctx.fillStyle = '#e5b77e'
    ctx.fill()
    ctx.fillStyle = '#24150f'
    ctx.font = `700 ${Math.round(w * 0.036)}px ${FONT_STACK}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText((input.subline.trim() || '立即抢购 · 正品保障 7天无理由').slice(0, 26), w / 2, h - ctaH / 2 - 42)
    return canvasToFile(canvas, `ecom-promo-poster-${Date.now()}.png`)
  }

  if (input.toolId === 'video_cover') {
    drawCover(ctx, img, 0, 0, w, h)
    // Top & bottom gradient scrims for Douyin safe readability
    const topGrad = ctx.createLinearGradient(0, 0, 0, h * 0.42)
    topGrad.addColorStop(0, 'rgba(16, 10, 7, 0.86)')
    topGrad.addColorStop(1, 'rgba(16, 10, 7, 0)')
    ctx.fillStyle = topGrad
    ctx.fillRect(0, 0, w, h * 0.42)

    const botGrad = ctx.createLinearGradient(0, h * 0.72, 0, h)
    botGrad.addColorStop(0, 'rgba(16, 10, 7, 0)')
    botGrad.addColorStop(1, 'rgba(16, 10, 7, 0.88)')
    ctx.fillStyle = botGrad
    ctx.fillRect(0, h * 0.72, w, h * 0.28)

    // Badge
    const tag = input.promoBadge.trim() || '实测种草'
    ctx.font = `700 40px ${FONT_STACK}`
    const tw = ctx.measureText(tag).width + 64
    roundRectPath(ctx, (w - tw) / 2, 160, tw, 72, 36)
    ctx.fillStyle = '#e5b77e'
    ctx.fill()
    ctx.fillStyle = '#24150f'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(tag, w / 2, 198)

    // Big headline
    ctx.font = `800 94px ${FONT_STACK}`
    const lines = wrapLines(ctx, input.headline.trim() || input.productName.trim() || '用了就回不去的宝藏好物', w - 130, 3)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    lines.forEach((line, idx) => {
      const y = 270 + idx * 116
      ctx.lineWidth = 14
      ctx.strokeStyle = 'rgba(20, 12, 8, 0.85)'
      ctx.strokeText(line, w / 2, y)
      ctx.fillStyle = idx === 0 ? '#f5d5a7' : '#ffffff'
      ctx.fillText(line, w / 2, y)
    })

    // Bottom subline
    const sub = input.subline.trim() || '点击左下角同款直达'
    ctx.font = `700 46px ${FONT_STACK}`
    ctx.fillStyle = '#f8eddf'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(sub.slice(0, 22), w / 2, h - 220)
    return canvasToFile(canvas, `ecom-video-cover-${Date.now()}.png`)
  }

  // detail_slice: structured spec card
  ctx.fillStyle = '#fbf7f2'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#291a13'
  ctx.font = `700 ${Math.round(w * 0.042)}px ${FONT_STACK}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText((input.productName.trim() || '商品核心参数规格').slice(0, 24), 56, 52)
  ctx.fillStyle = '#b97e47'
  ctx.fillRect(56, 52 + Math.round(w * 0.056), 88, 6)

  const imgBoxH = Math.round(h * 0.42)
  ctx.save()
  roundRectPath(ctx, 56, 138, w - 112, imgBoxH, 20)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.strokeStyle = '#e5d4c2'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.clip()
  drawContain(ctx, img, 76, 154, w - 152, imgBoxH - 32)
  ctx.restore()

  const rows = input.specsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((line) => {
      const idx = line.search(/[:：]/)
      return idx > 0
        ? [line.slice(0, idx).trim(), line.slice(idx + 1).trim()]
        : ['亮点', line]
    })

  let rowY = 166 + imgBoxH
  const rowH = Math.min(76, Math.floor((h - rowY - 48) / Math.max(1, rows.length)))
  rows.forEach(([k, v], i) => {
    roundRectPath(ctx, 56, rowY, w - 112, rowH - 10, 12)
    ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f4eae0'
    ctx.fill()
    ctx.fillStyle = '#8b5a34'
    ctx.font = `700 ${Math.round(w * 0.028)}px ${FONT_STACK}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(k.slice(0, 10), 82, rowY + (rowH - 10) / 2)
    ctx.fillStyle = '#291a13'
    ctx.font = `500 ${Math.round(w * 0.028)}px ${FONT_STACK}`
    ctx.fillText(v.slice(0, 30), Math.round(w * 0.3), rowY + (rowH - 10) / 2)
    rowY += rowH
  })

  return canvasToFile(canvas, `ecom-detail-slice-${Date.now()}.png`)
}
