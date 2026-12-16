import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  OpenMontageAnimationExtraction,
  OpenMontageAnimationQAReport,
  OpenMontageAnimationRenderOptions,
  OpenMontageAnimationRenderOutput,
  OpenMontageAnimationRenderState,
  OpenMontageAnimationScene,
  OpenMontageAnimationShotActionOverride,
  OpenMontageAnimationShotAttempt,
  OpenMontageAnimationShotState,
  OpenMontageAnimationShotTweak,
} from '../../shared/openmontage/animation'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AnimationError, computeAnimationSourceHash } from './AnimationImport'
import { redactSensitiveText } from './ScreenDemoImport'
import {
  runAnimationQA,
  validateAnimationArtifacts,
  writeAnimationQaFile,
} from './AnimationQA'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { detectRemotionBrowserExecutable } from './ComposeTools'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export interface AnimationRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  browserExecutable?: string | null
  now?: () => Date
}

export interface RenderAnimationRequest {
  projectId: string
  extraction: OpenMontageAnimationExtraction
  approved: boolean
}

export interface RedoAnimationShotRequest {
  projectId: string
  extraction: OpenMontageAnimationExtraction
  shotId: string
  reason: string
  characterTweaks?: OpenMontageAnimationShotTweak[]
  actionOverrides?: OpenMontageAnimationShotActionOverride[]
}

export interface ShotOverrides {
  characterTweaks: OpenMontageAnimationShotTweak[]
  actionOverrides: OpenMontageAnimationShotActionOverride[]
}

interface Rgb {
  r: number
  g: number
  b: number
}

interface ViewTransform {
  width: number
  height: number
  scale: number
  originX: number
  originY: number
  zoom: number
  panX: number
  panY: number
}

const DESIGN_WIDTH = 1280
const DESIGN_HEIGHT = 720
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const PLAYBOOK_PALETTES: Record<string, string[]> = {
  'flat-motion-graphics': ['#f6efe4', '#e8a15d', '#2f6f6a', '#1f2933', '#f3c969', '#d65a4a'],
  'anime-ghibli': ['#d9efe0', '#7fb87a', '#4b7f52', '#2f3b2f', '#f2d58a', '#e8a25b'],
  'clean-professional': ['#f2f5f7', '#3b6ea5', '#1f3348', '#e0a458', '#6fb3a8', '#d96c5f'],
  'minimalist-diagram': ['#f7f1e3', '#c97b4a', '#2e4053', '#e8c170', '#5a8f7b', '#b3543f'],
}
const DEFAULT_PLAYBOOK_PALETTE = PLAYBOOK_PALETTES['flat-motion-graphics']

function parseHex(value: string, fallback: string): Rgb {
  const source = HEX_COLOR_PATTERN.test(value) ? value : fallback
  const hex = source.replace('#', '')
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  }
}

function mixColor(a: Rgb, b: Rgb, amount: number): Rgb {
  const t = Math.max(0, Math.min(1, amount))
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  }
}

function paletteFor(extraction: OpenMontageAnimationExtraction): Rgb[] {
  const hex = PLAYBOOK_PALETTES[extraction.playbook] ?? DEFAULT_PLAYBOOK_PALETTE
  return hex.map((color) => parseHex(color, '#888888'))
}

function hashNumber(value: string): number {
  const digest = createHash('sha256').update(value).digest()
  return digest.readUInt32BE(0)
}

function easeInOut(t: number): number {
  const p = Math.max(0, Math.min(1, t))
  return p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2
}

class FrameCanvas {
  readonly data: Buffer
  readonly width: number
  readonly height: number

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.data = Buffer.alloc(width * height * 4)
  }

  clearTop(color: Rgb): void {
    const row = Buffer.from([color.r, color.g, color.b, 255])
    this.data.fill(row)
  }

  fillRows(yStart: number, yEnd: number, color: Rgb, alpha = 1): void {
    const top = Math.max(0, Math.round(yStart))
    const bottom = Math.min(this.height, Math.round(yEnd))
    if (bottom <= top) return
    if (alpha >= 1) {
      const pattern = Buffer.from([color.r, color.g, color.b, 255])
      this.data.subarray(top * this.width * 4, bottom * this.width * 4).fill(pattern)
      return
    }
    this.fillRectPixels(0, top, this.width, bottom, color, alpha)
  }

  private blendPixel(index: number, color: Rgb, alpha: number): void {
    if (index < 0 || index + 3 >= this.data.length) return
    if (alpha >= 0.999) {
      this.data[index] = color.r
      this.data[index + 1] = color.g
      this.data[index + 2] = color.b
      this.data[index + 3] = 255
      return
    }
    const a = Math.max(0, Math.min(1, alpha))
    this.data[index] = Math.round(this.data[index] * (1 - a) + color.r * a)
    this.data[index + 1] = Math.round(this.data[index + 1] * (1 - a) + color.g * a)
    this.data[index + 2] = Math.round(this.data[index + 2] * (1 - a) + color.b * a)
    this.data[index + 3] = 255
  }

  fillRectPixels(x0: number, y0: number, x1: number, y1: number, color: Rgb, alpha = 1): void {
    const left = Math.max(0, Math.round(x0))
    const top = Math.max(0, Math.round(y0))
    const right = Math.min(this.width, Math.round(x1))
    const bottom = Math.min(this.height, Math.round(y1))
    if (right <= left || bottom <= top) return
    if (alpha >= 1) {
      const pattern = Buffer.from([color.r, color.g, color.b, 255])
      for (let y = top; y < bottom; y += 1) {
        const start = (y * this.width + left) * 4
        this.data.fill(pattern, start, start + (right - left) * 4)
      }
      return
    }
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        this.blendPixel((y * this.width + x) * 4, color, alpha)
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, color: Rgb, alpha = 1): void {
    if (rx <= 0 || ry <= 0) return
    const left = Math.max(0, Math.floor(cx - rx))
    const right = Math.min(this.width, Math.ceil(cx + rx))
    const top = Math.max(0, Math.floor(cy - ry))
    const bottom = Math.min(this.height, Math.ceil(cy + ry))
    if (right <= left || bottom <= top) return
    const rx2 = rx * rx
    const ry2 = ry * ry
    for (let y = top; y < bottom; y += 1) {
      const dy = y + 0.5 - cy
      const dy2 = (dy * dy) / ry2
      if (dy2 > 1) continue
      const span = Math.sqrt(Math.max(0, 1 - dy2)) * rx
      const x0 = Math.max(left, Math.ceil(cx - span))
      const x1 = Math.min(right, Math.floor(cx + span) + 1)
      if (alpha >= 1) {
        for (let x = x0; x < x1; x += 1) this.blendPixel((y * this.width + x) * 4, color, 1)
      } else {
        for (let x = x0; x < x1; x += 1) this.blendPixel((y * this.width + x) * 4, color, alpha)
      }
    }
    void rx2
  }

  fillRing(cx: number, cy: number, outer: number, inner: number, color: Rgb, alpha = 1): void {
    if (outer <= inner || outer <= 0) return
    const left = Math.max(0, Math.floor(cx - outer))
    const right = Math.min(this.width, Math.ceil(cx + outer))
    const top = Math.max(0, Math.floor(cy - outer))
    const bottom = Math.min(this.height, Math.ceil(cy + outer))
    const outer2 = outer * outer
    const inner2 = inner * inner
    for (let y = top; y < bottom; y += 1) {
      const dy = y + 0.5 - cy
      for (let x = left; x < right; x += 1) {
        const dx = x + 0.5 - cx
        const d2 = dx * dx + dy * dy
        if (d2 <= outer2 && d2 >= inner2) this.blendPixel((y * this.width + x) * 4, color, alpha)
      }
    }
  }

  strokeLine(x1: number, y1: number, x2: number, y2: number, thickness: number, color: Rgb, alpha = 1): void {
    const dx = x2 - x1
    const dy = y2 - y1
    const length = Math.hypot(dx, dy)
    const radius = Math.max(1, thickness / 2)
    const steps = Math.max(1, Math.ceil(length / Math.max(1, radius * 0.6)))
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps
      this.fillEllipse(x1 + dx * t, y1 + dy * t, radius, radius, color, alpha)
    }
  }
}

function makeView(width: number, height: number, zoom: number, panX: number, panY: number): ViewTransform {
  const fitScale = Math.max(width / DESIGN_WIDTH, height / DESIGN_HEIGHT)
  const baseW = DESIGN_WIDTH * fitScale
  const baseH = DESIGN_HEIGHT * fitScale
  return {
    width,
    height,
    scale: fitScale * zoom,
    originX: (width - baseW) / 2,
    originY: (height - baseH) / 2,
    zoom,
    panX,
    panY,
  }
}

function projectPoint(view: ViewTransform, x: number, y: number): { x: number; y: number } {
  const baseX = x * (view.scale / view.zoom) + view.originX
  const baseY = y * (view.scale / view.zoom) + view.originY
  return {
    x: (baseX - view.width / 2) * view.zoom + view.width / 2 + view.panX,
    y: (baseY - view.height / 2) * view.zoom + view.height / 2 + view.panY,
  }
}

function viewScale(view: ViewTransform): number {
  return view.scale
}

function drawDesignRect(canvas: FrameCanvas, view: ViewTransform, x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
  const p1 = projectPoint(view, x, y)
  const p2 = projectPoint(view, x + w, y + h)
  canvas.fillRectPixels(p1.x, p1.y, p2.x, p2.y, color, alpha)
}

function drawDesignEllipse(canvas: FrameCanvas, view: ViewTransform, cx: number, cy: number, rx: number, ry: number, color: Rgb, alpha = 1): void {
  const center = projectPoint(view, cx, cy)
  const scale = viewScale(view)
  canvas.fillEllipse(center.x, center.y, Math.max(0.5, rx * scale), Math.max(0.5, ry * scale), color, alpha)
}

function drawDesignRing(canvas: FrameCanvas, view: ViewTransform, cx: number, cy: number, outer: number, inner: number, color: Rgb, alpha = 1): void {
  const center = projectPoint(view, cx, cy)
  const scale = viewScale(view)
  canvas.fillRing(center.x, center.y, outer * scale, inner * scale, color, alpha)
}

function drawDesignLine(canvas: FrameCanvas, view: ViewTransform, x1: number, y1: number, x2: number, y2: number, thickness: number, color: Rgb, alpha = 1): void {
  const a = projectPoint(view, x1, y1)
  const b = projectPoint(view, x2, y2)
  canvas.strokeLine(a.x, a.y, b.x, b.y, Math.max(1, thickness * viewScale(view)), color, alpha)
}

function cameraView(scene: OpenMontageAnimationScene, localSec: number, width: number, height: number): ViewTransform {
  const p = Math.max(0, Math.min(1, localSec / Math.max(scene.durationSec, 0.001)))
  const amp = scene.camera.intensity
  const eased = easeInOut(p)
  let zoom = 1
  let panX = 0
  let panY = 0
  switch (scene.camera.move) {
    case 'zoom_in':
      zoom = 1 + 0.18 * amp * eased
      break
    case 'zoom_out':
      zoom = 1 + 0.18 * amp * (1 - eased)
      break
    case 'pan_left':
      zoom = 1 + 0.06 * amp
      panX = viewPan(scene, width, height) * 0.5 * (1 - 2 * eased) * amp
      break
    case 'pan_right':
      zoom = 1 + 0.06 * amp
      panX = viewPan(scene, width, height) * 0.5 * (2 * eased - 1) * amp
      break
    case 'tilt_up':
      zoom = 1 + 0.06 * amp
      panY = viewPan(scene, width, height) * 0.5 * (1 - 2 * eased) * amp
      break
    case 'tilt_down':
      zoom = 1 + 0.06 * amp
      panY = viewPan(scene, width, height) * 0.5 * (2 * eased - 1) * amp
      break
    default:
      zoom = 1 + 0.012 * Math.sin(localSec * 1.8)
  }
  return makeView(width, height, zoom, panX, panY)
}

function viewPan(scene: OpenMontageAnimationScene, width: number, height: number): number {
  void scene
  return Math.min(width, height) * 0.22
}

function drawBackground(canvas: FrameCanvas, palette: Rgb[], pipeline: string, sceneOrder: number): void {
  const light = palette[0]
  const accentA = palette[1]
  const accentB = palette[4] ?? palette[2]
  const deep = palette[2]
  const skyTop = mixColor(light, { r: 255, g: 255, b: 255 }, 0.35)
  if (pipeline === 'character-animation') {
    canvas.clearTop(skyTop)
    const skyBand = mixColor(skyTop, accentB, 0.18)
    canvas.fillRows(0, canvas.height * 0.32, mixColor(skyBand, accentA, 0.08))
    const groundTop = Math.round(canvas.height * 0.72)
    canvas.fillRows(groundTop, canvas.height * 0.8, mixColor(accentA, deep, 0.25))
    canvas.fillRows(canvas.height * 0.8, canvas.height, mixColor(accentA, deep, 0.45))
    const sun = mixColor(accentB, { r: 255, g: 255, b: 255 }, 0.45)
    const view = makeView(canvas.width, canvas.height, 1, 0, 0)
    drawDesignEllipse(canvas, view, 1080, 140, 58, 58, sun, 0.9)
    drawDesignEllipse(canvas, view, 940, 610, 170, 36, mixColor(accentA, deep, 0.15), 0.7)
    drawDesignEllipse(canvas, view, 220, 650, 220, 40, mixColor(accentA, deep, 0.22), 0.6)
    return
  }
  canvas.clearTop(skyTop)
  canvas.fillRows(0, canvas.height * 0.25, mixColor(skyTop, accentB, 0.28))
  canvas.fillRows(canvas.height * 0.7, canvas.height * 0.82, mixColor(palette[0], accentA, 0.25))
  canvas.fillRows(canvas.height * 0.82, canvas.height, mixColor(palette[0], deep, 0.16))
  const offset = (sceneOrder * 37) % 120
  const view = makeView(canvas.width, canvas.height, 1, 0, 0)
  drawDesignEllipse(canvas, view, 170 + offset, 620, 260, 70, mixColor(accentA, palette[0], 0.55), 0.75)
  drawDesignEllipse(canvas, view, 1080 - offset * 0.5, 640, 300, 82, mixColor(accentB, palette[0], 0.45), 0.65)
  drawDesignRing(canvas, view, 1030, 150, 70, 52, mixColor(accentB, palette[0], 0.25), 0.6)
}

function drawMotionGraphics(
  canvas: FrameCanvas,
  view: ViewTransform,
  scene: OpenMontageAnimationScene,
  sceneLocal: number,
  palette: Rgb[],
  variantSeed: number,
): void {
  const p = Math.max(0, Math.min(1, sceneLocal / Math.max(scene.durationSec, 0.001)))
  const baseSeed = hashNumber(`${scene.id}:${scene.order}`) % 97
  const primary = palette[1]
  const secondary = palette[4] ?? palette[2]
  const deep = palette[2]
  const accent = palette[5] ?? palette[3]
  const dark = palette[3]
  const phase = sceneLocal * (1 + variantSeed * 0.07) + baseSeed * 0.13

  drawDesignRing(canvas, view, 300 + Math.sin(phase) * 26, 250 + Math.cos(phase * 0.8) * 20, 128 + Math.sin(phase * 1.2) * 8, 88, primary, 0.92)
  drawDesignRing(canvas, view, 300 + Math.sin(phase) * 26, 250 + Math.cos(phase * 0.8) * 20, 62, 40, secondary, 0.9)

  const orbitR = 150
  for (let i = 0; i < 4; i += 1) {
    const angle = phase * (0.8 + i * 0.15) + i * (Math.PI / 2)
    const cx = 300 + Math.cos(angle) * orbitR
    const cy = 250 + Math.sin(angle) * orbitR * 0.8
    drawDesignEllipse(canvas, view, cx, cy, 17 + i * 2, 17 + i * 2, i % 2 === 0 ? accent : deep, 0.95)
  }

  const cardX = 660 + easeInOut(p) * 90
  drawDesignRect(canvas, view, cardX, 150 + Math.sin(phase * 0.9) * 8, 340, 200, mixColor(palette[0], { r: 255, g: 255, b: 255 }, 0.6), 0.96)
  drawDesignRect(canvas, view, cardX + 26, 182, 118, 20, deep, 0.9)
  drawDesignRect(canvas, view, cardX + 26, 220, 240, 14, mixColor(deep, palette[0], 0.45), 0.85)
  drawDesignRect(canvas, view, cardX + 26, 246, 190, 14, mixColor(deep, palette[0], 0.55), 0.8)
  const barHeight = 42 + Math.sin(phase * 1.4) * 18
  drawDesignRect(canvas, view, cardX + 26, 300 - barHeight, 42, barHeight, primary, 0.95)
  drawDesignRect(canvas, view, cardX + 82, 300 - barHeight * 0.7, 42, barHeight * 0.7, accent, 0.95)
  drawDesignRect(canvas, view, cardX + 138, 300 - barHeight * 0.85, 42, barHeight * 0.85, secondary, 0.95)

  const barW = 420
  const progressX = 160 + easeInOut(p) * (barW - 90)
  drawDesignRect(canvas, view, 160, 594, barW, 34, mixColor(palette[0], deep, 0.18), 0.35)
  drawDesignRect(canvas, view, 160, 594, progressX - 160 + 68, 34, primary, 0.95)
  drawDesignEllipse(canvas, view, progressX + 68, 611, 22, 22, secondary, 0.98)

  for (let i = 0; i < 7; i += 1) {
    const seed = hashNumber(`${scene.id}:shape:${i}`)
    const x = 120 + (seed % 980)
    const y = 100 + ((seed >> 8) % 420)
    const drift = Math.sin(phase * (0.6 + (i % 3) * 0.2) + i) * 26
    const radius = 10 + (seed % 18)
    drawDesignEllipse(canvas, view, x + drift, y + Math.cos(phase + i) * 16, radius, radius, i % 2 === 0 ? accent : secondary, 0.35)
  }
  void dark
}

interface ResolvedCharacterDraw {
  palette: Rgb[]
  bodyType: string
  actionLabel: string
  poseLabel: string
  emotion: string
}

function resolveCharacterDraw(
  extraction: OpenMontageAnimationExtraction,
  scene: OpenMontageAnimationScene,
  characterId: string,
  sceneLocal: number,
  overrides: ShotOverrides,
): ResolvedCharacterDraw {
  const character = extraction.characters.find((item) => item.id === characterId)
  const tweak = overrides.characterTweaks.find((item) => item.characterId === characterId)
  const override = overrides.actionOverrides.find((item) => item.characterId === characterId)
  const sceneActions = scene.actions.filter((item) => item.characterId === characterId)
  const active = sceneActions.find((item) => sceneLocal >= item.atSec && sceneLocal < item.atSec + item.durationSec)
    ?? sceneActions[sceneActions.length - 1]
  const paletteHex = tweak?.palette && tweak.palette.length > 0
    ? tweak.palette
    : character?.palette ?? ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26']
  const palette = paletteHex.map((color, index) => parseHex(color, ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26'][index] ?? '#888888'))
  while (palette.length < 4) palette.push(parseHex('#2f2a26', '#2f2a26'))
  return {
    palette,
    bodyType: tweak?.bodyType ?? character?.bodyType ?? 'cartoon character',
    actionLabel: (override?.action ?? active?.action ?? 'idle').toLowerCase(),
    poseLabel: (override?.pose ?? tweak?.pose ?? active?.pose ?? 'idle').toLowerCase(),
    emotion: (override?.emotion ?? active?.emotion ?? 'neutral').toLowerCase(),
  }
}

function drawCharacter(
  canvas: FrameCanvas,
  view: ViewTransform,
  x: number,
  groundY: number,
  index: number,
  sceneLocal: number,
  draw: ResolvedCharacterDraw,
  variantSeed: number,
): void {
  const [body, shade, light, ink] = draw.palette
  const labels = `${draw.actionLabel} ${draw.poseLabel} ${draw.emotion}`
  const isSurprised = /surpris|shock|惊|呆|oops/.test(labels)
  const isWave = /wave|gesture|greet|招呼|挥/.test(labels)
  const isJump = /jump|leap|hop|react|跳|跃/.test(labels)
  const isWalk = /walk|run|走|跑/.test(labels)
  const isNod = /nod|点头/.test(labels)
  const isLookLeft = /left|左/.test(labels)
  const isLookRight = /right|右/.test(labels)
  const isTail = /tail|swish|尾/.test(labels) || /mouse|cat|fox|dog|tail|鼠|猫|狐|狗|尾/i.test(draw.bodyType)
  const isBird = /bird|wing|鸟|翼/i.test(draw.bodyType)
  const phase = sceneLocal * (1 + variantSeed * 0.05) + index * 0.6 + variantSeed * 0.35
  const breathe = Math.sin(phase * 2.1) * 3
  const jumpOffset = isJump ? -Math.abs(Math.sin(Math.min(1, sceneLocal / 0.55) * Math.PI)) * 54 : 0
  const walkSwing = isWalk ? Math.sin(phase * 9) * 16 : 0
  const bodyY = groundY - 120 + breathe + jumpOffset
  const headY = bodyY - 128 + (isNod ? Math.sin(phase * 6) * 6 : 0)
  const variantShift = variantSeed === 0 ? 0 : ((variantSeed % 2 === 0 ? 1 : -1) * Math.min(18, variantSeed * 6))
  const cx = x + variantShift + Math.sin(phase * 0.7) * 4
  const armAngle = isWave ? Math.sin(phase * 7) * 0.7 - 0.9 : Math.sin(phase * 2.2) * 0.15
  const armLeftAngle = isWalk ? walkSwing * 0.012 : Math.sin(phase * 1.9 + 1) * 0.12
  const lookOffset = isLookLeft ? -6 : isLookRight ? 6 : Math.sin(phase * 0.8) * 2
  const blink = /blink|眨/.test(labels)
    ? (Math.sin(phase * 6) > 0.82 ? 0.12 : 1)
    : (Math.sin(phase * 1.3) > 0.985 ? 0.15 : 1)
  const scale = 1 + Math.sin(phase * 1.7) * 0.015

  drawDesignEllipse(canvas, view, cx, groundY + 8, 92, 18, ink, 0.28)

  if (isBird) {
    const flap = Math.sin(phase * 9) * 0.5
    drawDesignEllipse(canvas, view, cx - 76, bodyY - 10, 38, 74 * (0.7 + Math.abs(flap)), shade, 0.92)
    drawDesignEllipse(canvas, view, cx + 76, bodyY - 10, 38, 74 * (0.7 + Math.abs(flap)), shade, 0.92)
  } else if (isTail) {
    const swish = /tail|swish|尾/.test(labels) ? Math.sin(phase * 8) * 18 : Math.sin(phase * 2.4) * 6
    drawDesignLine(canvas, view, cx - 44, bodyY + 44, cx - 116, bodyY + 24 + swish, 22, shade)
    drawDesignEllipse(canvas, view, cx - 132, bodyY + 20 + swish, 30, 24, body, 0.98)
  }

  drawDesignLine(canvas, view, cx - 30, bodyY + 68, cx - 38 - walkSwing, groundY - 2, 24, shade)
  drawDesignLine(canvas, view, cx + 30, bodyY + 68, cx + 38 + walkSwing, groundY - 2, 24, shade)
  drawDesignEllipse(canvas, view, cx - 40 - walkSwing, groundY + 4, 32, 15, ink, 0.95)
  drawDesignEllipse(canvas, view, cx + 40 + walkSwing, groundY + 4, 32, 15, ink, 0.95)

  drawDesignEllipse(canvas, view, cx, bodyY + 16, 66 * scale, 86 * scale, body)
  drawDesignEllipse(canvas, view, cx, bodyY + 34, 40 * scale, 52 * scale, light, 0.95)

  const shoulderY = bodyY - 22
  const gripX = cx - 62
  const gripY = shoulderY + 76
  const leftArmX = gripX - 58 * Math.cos(armLeftAngle)
  const leftArmY = gripY + 58 * Math.sin(armLeftAngle + 0.5)
  drawDesignLine(canvas, view, gripX, shoulderY + 18, leftArmX, leftArmY, 22, body)
  drawDesignEllipse(canvas, view, leftArmX, leftArmY, 16, 16, light, 0.95)

  const rightGripX = cx + 62
  const rightGripY = shoulderY + 18
  const rightHandX = rightGripX + Math.cos(armAngle - Math.PI / 2) * 74
  const rightHandY = rightGripY + Math.sin(armAngle - Math.PI / 2) * 74
  drawDesignLine(canvas, view, rightGripX, rightGripY, rightHandX, rightHandY, 22, body)
  drawDesignEllipse(canvas, view, rightHandX, rightHandY, 16, 16, light, 0.95)

  if (!isBird) {
    const earY = headY - 52
    drawDesignEllipse(canvas, view, cx - 44, earY, 24, 24, shade)
    drawDesignEllipse(canvas, view, cx + 44, earY, 24, 24, shade)
    drawDesignEllipse(canvas, view, cx - 44, earY, 11, 11, light, 0.75)
    drawDesignEllipse(canvas, view, cx + 44, earY, 11, 11, light, 0.75)
  } else {
    drawDesignEllipse(canvas, view, cx + 68, headY + 4, 20, 12, parseHex('#e8a25b', '#e8a25b'))
  }

  drawDesignEllipse(canvas, view, cx, headY, 70 * scale, 62 * scale, body)
  drawDesignEllipse(canvas, view, cx, headY + 8, 48 * scale, 42 * scale, light, 0.92)
  drawDesignRing(canvas, view, cx, headY, 72 * scale, 66 * scale, ink, 0.35)

  const eyeY = headY - 6
  const eyeRx = isSurprised ? 15 : 13
  const eyeRy = (isSurprised ? 17 : 15) * blink
  drawDesignEllipse(canvas, view, cx - 25, eyeY, eyeRx, Math.max(2, eyeRy), { r: 255, g: 255, b: 255 })
  drawDesignEllipse(canvas, view, cx + 25, eyeY, eyeRx, Math.max(2, eyeRy), { r: 255, g: 255, b: 255 })
  if (blink > 0.3) {
    const pupilY = eyeY + (isLookLeft || isLookRight ? -2 : 0)
    drawDesignEllipse(canvas, view, cx - 25 + lookOffset, pupilY, isSurprised ? 6 : 7, isSurprised ? 8 : 8, ink)
    drawDesignEllipse(canvas, view, cx + 25 + lookOffset, pupilY, isSurprised ? 6 : 7, isSurprised ? 8 : 8, ink)
    drawDesignEllipse(canvas, view, cx - 28 + lookOffset, pupilY - 3, 2.5, 2.5, { r: 255, g: 255, b: 255 }, 0.9)
    drawDesignEllipse(canvas, view, cx + 22 + lookOffset, pupilY - 3, 2.5, 2.5, { r: 255, g: 255, b: 255 }, 0.9)
  }
  if (isSurprised) {
    drawDesignLine(canvas, view, cx - 36, eyeY - 28, cx - 16, eyeY - 32, 5, ink)
    drawDesignLine(canvas, view, cx + 36, eyeY - 28, cx + 16, eyeY - 32, 5, ink)
    drawDesignEllipse(canvas, view, cx, headY + 30, 11, 14, ink)
  } else if (/happy|smile|joy|笑|开心/.test(labels)) {
    drawDesignLine(canvas, view, cx - 16, headY + 26, cx, headY + 36, 6, ink)
    drawDesignLine(canvas, view, cx, headY + 36, cx + 16, headY + 26, 6, ink)
  } else {
    drawDesignLine(canvas, view, cx - 13, headY + 30, cx + 13, headY + 30, 6, ink)
  }
  if (isBird) {
    drawDesignEllipse(canvas, view, cx, headY - 26, 20, 10, shade, 0.85)
  }
  void shade
}

function renderSceneFrame(input: {
  extraction: OpenMontageAnimationExtraction
  scene: OpenMontageAnimationScene
  sceneLocal: number
  width: number
  height: number
  variantSeed: number
  overrides: ShotOverrides
}): FrameCanvas {
  const { extraction, scene, sceneLocal, width, height, variantSeed, overrides } = input
  const canvas = new FrameCanvas(width, height)
  const palette = paletteFor(extraction)
  const view = cameraView(scene, sceneLocal, width, height)
  drawBackground(canvas, palette, extraction.pipeline, scene.order)
  if (extraction.pipeline === 'animation') {
    drawMotionGraphics(canvas, view, scene, sceneLocal, palette, variantSeed)
    drawDesignRect(canvas, view, 54, 44, 168, 10, mixColor(palette[2], palette[0], 0.4), 0.6)
    return canvas
  }
  const characters = extraction.characters
  if (characters.length === 0) return canvas
  const centers: Record<number, number> = { 1: 640, 2: 360, 3: 260, 4: 210 }
  const spacing: Record<number, number> = { 1: 0, 2: 560, 3: 380, 4: 300 }
  const total = characters.length
  const startX = centers[total] ?? 210
  const gap = spacing[total] ?? 300
  characters.forEach((character, index) => {
    const x = total === 1 ? startX : startX + index * gap
    const draw = resolveCharacterDraw(extraction, scene, character.id, sceneLocal, overrides)
    drawCharacter(canvas, view, x, 572, index, sceneLocal, draw, variantSeed)
  })
  return canvas
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildAnimationPreviewHtml(extraction: OpenMontageAnimationExtraction): string {
  const palette = extraction.playbook in PLAYBOOK_PALETTES
    ? PLAYBOOK_PALETTES[extraction.playbook]
    : DEFAULT_PLAYBOOK_PALETTE
  const firstScene = extraction.scenes[0]
  const charactersSvg = extraction.characters.map((character, index) => {
    const cx = 220 + (extraction.characters.length === 1 ? 200 : index * 190)
    const [body, shade, light, ink] = character.palette
    return `
    <g class="char" style="animation-delay:${(index * 0.18).toFixed(2)}s">
      <ellipse cx="${cx}" cy="470" rx="64" ry="10" fill="${ink}" opacity="0.22"/>
      <line x1="${cx - 24}" y1="424" x2="${cx - 30}" y2="462" stroke="${shade}" stroke-width="18" stroke-linecap="round"/>
      <line x1="${cx + 24}" y1="424" x2="${cx + 30}" y2="462" stroke="${shade}" stroke-width="18" stroke-linecap="round"/>
      <ellipse cx="${cx}" cy="378" rx="54" ry="68" fill="${body}"/>
      <ellipse cx="${cx}" cy="388" rx="32" ry="40" fill="${light}" opacity="0.94"/>
      <line x1="${cx - 48}" y1="340" x2="${cx - 78}" y2="388" stroke="${body}" stroke-width="18" stroke-linecap="round"/>
      <line x1="${cx + 48}" y1="340" x2="${cx + 80}" y2="300" stroke="${body}" stroke-width="18" stroke-linecap="round"/>
      <circle cx="${cx}" cy="250" r="58" fill="${body}"/>
      <ellipse cx="${cx}" cy="258" rx="40" ry="34" fill="${light}" opacity="0.94"/>
      <circle cx="${cx - 22}" cy="244" r="11" fill="#ffffff"/>
      <circle cx="${cx + 22}" cy="244" r="11" fill="#ffffff"/>
      <circle cx="${cx - 20}" cy="246" r="6" fill="${ink}"/>
      <circle cx="${cx + 24}" cy="246" r="6" fill="${ink}"/>
      <path d="M ${cx - 12} 276 Q ${cx} 288 ${cx + 12} 276" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>
      <text x="${cx}" y="500" text-anchor="middle" font-size="18" fill="${ink}">${escapeHtml(character.displayName)}</text>
    </g>`
  }).join('')
  const shapesSvg = extraction.pipeline === 'animation'
    ? `<g class="shapes">
        <circle cx="420" cy="250" r="96" fill="none" stroke="${palette[1]}" stroke-width="34"/>
        <circle cx="420" cy="250" r="48" fill="${palette[4]}"/>
        <rect class="card" x="640" y="150" width="320" height="190" rx="18" fill="#ffffff" opacity="0.96"/>
        <rect x="666" y="182" width="110" height="18" rx="6" fill="${palette[2]}"/>
        <rect x="666" y="218" width="230" height="12" rx="6" fill="${palette[2]}" opacity="0.55"/>
        <rect x="666" y="244" width="180" height="12" rx="6" fill="${palette[2]}" opacity="0.45"/>
        <rect x="666" y="286" width="44" height="40" rx="8" fill="${palette[1]}"/>
        <rect x="722" y="296" width="44" height="30" rx="8" fill="${palette[5] ?? palette[3]}"/>
        <rect x="778" y="280" width="44" height="46" rx="8" fill="${palette[4]}"/>
        <circle class="dot" cx="520" cy="420" r="18" fill="${palette[5] ?? palette[3]}"/>
      </g>`
    : charactersSvg
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(extraction.projectTitle)} · 动画预览</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; }
  body { background: linear-gradient(180deg, ${palette[0]} 0%, ${palette[0]} 62%, ${palette[1]} 100%); }
  .stage { position: relative; width: 100vw; height: 100vh; overflow: hidden;
    background: linear-gradient(180deg, color-mix(in srgb, ${palette[0]} 82%, white) 0 66%, color-mix(in srgb, ${palette[1]} 62%, #355c47) 66% 100%); }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .char { animation: bob 1.1s ease-in-out infinite alternate; transform-origin: center bottom; }
  .card { animation: float 2s ease-in-out infinite alternate; }
  .dot { animation: orbit 2.2s linear infinite; transform-origin: 420px 250px; }
  .label { position: absolute; left: 28px; top: 24px; color: ${palette[3]}; }
  .label h1 { margin: 0 0 6px; font-size: 26px; }
  .label p { margin: 0; font-size: 15px; opacity: 0.8; }
  .foot { position: absolute; left: 28px; bottom: 20px; font-size: 14px; color: ${palette[3]}; opacity: 0.82; }
  @keyframes bob { from { transform: translateY(0) } to { transform: translateY(-8px) } }
  @keyframes float { from { transform: translateY(-6px) } to { transform: translateY(8px) } }
  @keyframes orbit { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
</style>
</head>
<body>
<div class="stage" data-pipeline="${escapeHtml(extraction.pipeline)}" data-playbook="${escapeHtml(extraction.playbook)}">
  <svg viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice" role="img" aria-label="本地 2D 矢量动画预览">
    ${shapesSvg}
  </svg>
  <div class="label">
    <h1>${escapeHtml(extraction.projectTitle)}</h1>
    <p>${escapeHtml(extraction.manifest.name)} v${escapeHtml(extraction.manifest.version)} · ${escapeHtml(extraction.playbook)} · ${firstScene ? `${extraction.scenes.length} 个镜头` : '无镜头'}</p>
  </div>
  <div class="foot">本地 2D 矢量动画预览 · 零网络 · 零付费（3D 未接入）</div>
</div>
</body>
</html>
`
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/[{}]/g, (char) => (char === '{' ? '｛' : '｝'))
    .replace(/\r?\n/g, '\\N')
    .slice(0, 900)
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const centis = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100))
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
}

export function buildAnimationAss(
  extraction: OpenMontageAnimationExtraction,
  width: number,
  height: number,
): Buffer {
  const baseSize = Math.max(20, Math.round(Math.min(width, height) * 0.036))
  const titleSize = Math.max(24, Math.round(baseSize * 1.2))
  const bottomMargin = Math.max(28, Math.round(height * 0.055))
  const topMargin = Math.max(22, Math.round(height * 0.045))
  const sideMargin = Math.max(32, Math.round(width * 0.055))
  const outline = Math.max(2, Math.round(baseSize * 0.08))
  const total = extraction.scenes.length
  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.601',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Shot,Microsoft YaHei,${titleSize},&H00FFFFFF,&H000000FF,&H8014100C,&H80000000,-1,0,0,0,100,100,0,0,3,${Math.max(6, Math.round(titleSize * 0.3))},0,8,${sideMargin},${sideMargin},${topMargin},1`,
    `Style: Caption,Microsoft YaHei,${baseSize},&H00FFFFFF,&H000000FF,&H0014100C,&H80000000,0,0,0,0,100,100,0,0,1,${outline},1,2,${sideMargin},${sideMargin},${bottomMargin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const fade = '{\\fad(140,120)}'
  for (const scene of extraction.scenes) {
    const heading = `镜头 ${scene.order}/${total} · ${scene.title}`
    const caption = scene.narrationText ? `${scene.description}｜${scene.narrationText}` : scene.description
    lines.push(`Dialogue: 0,${formatAssTime(scene.startSec)},${formatAssTime(scene.endSec)},Shot,,0,0,0,,${fade}${escapeAssText(heading)}`)
    lines.push(`Dialogue: 0,${formatAssTime(scene.startSec)},${formatAssTime(scene.endSec)},Caption,,0,0,0,,${fade}${escapeAssText(caption)}`)
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8')
}

async function runProcess(file: string, args: string[], cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      reject(new Error(`process timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', (cause) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(cause)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error(`${file} exited with code ${code}: ${stderr.slice(-1200)}`))
    })
  })
}

async function renderShotToMp4(input: {
  ffmpegPath: string
  outputAbs: string
  width: number
  height: number
  fps: number
  durationSec: number
  extraction: OpenMontageAnimationExtraction
  scene: OpenMontageAnimationScene
  variantSeed: number
  overrides: ShotOverrides
  cwd: string
}): Promise<void> {
  const frameCount = Math.max(1, Math.round(input.durationSec * input.fps))
  mkdirSync(dirname(input.outputAbs), { recursive: true })
  const tempAbs = `${input.outputAbs}.${randomUUID().slice(0, 8)}.tmp.mp4`
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', `${input.width}x${input.height}`,
    '-r', String(input.fps),
    '-i', '-',
    '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
    '-pix_fmt', 'yuv420p',
    '-r', String(input.fps),
    '-movflags', '+faststart',
    tempAbs,
  ]
  await new Promise<void>((resolve, reject) => {
    const child = spawn(input.ffmpegPath, args, { cwd: input.cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    let settled = false
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.stdin?.on('error', () => { /* child closed early; close handler reports error */ })
    child.on('error', (cause) => {
      if (settled) return
      settled = true
      reject(cause)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-1000)}`))
    })
    const writeFrame = (frame: number): void => {
      if (settled) return
      if (frame >= frameCount) {
        child.stdin?.end()
        return
      }
      const sceneLocal = frame / input.fps
      const canvas = renderSceneFrame({
        extraction: input.extraction,
        scene: input.scene,
        sceneLocal,
        width: input.width,
        height: input.height,
        variantSeed: input.variantSeed,
        overrides: input.overrides,
      })
      const canContinue = child.stdin?.write(canvas.data)
      if (canContinue) {
        setImmediate(() => writeFrame(frame + 1))
      } else {
        child.stdin?.once('drain', () => writeFrame(frame + 1))
      }
    }
    writeFrame(0)
  }).catch((cause) => {
    rmSync(tempAbs, { force: true })
    throw cause
  })
  rmSync(input.outputAbs, { force: true })
  renameSync(tempAbs, input.outputAbs)
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function normalizeTweaks(
  extraction: OpenMontageAnimationExtraction,
  raw: OpenMontageAnimationShotTweak[] | undefined,
): OpenMontageAnimationShotTweak[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new AnimationError('ANIMATION_INVALID', 'characterTweaks 必须是数组')
  if (raw.length > 4) throw new AnimationError('ANIMATION_INVALID', 'characterTweaks 最多 4 项')
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}] 必须是对象`)
    }
    const characterId = typeof item.characterId === 'string' ? item.characterId.trim().toLowerCase() : ''
    if (!extraction.characters.some((character) => character.id === characterId)) {
      throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}].characterId 引用了未定义角色`)
    }
    const tweak: OpenMontageAnimationShotTweak = { characterId }
    if (item.palette !== undefined) {
      if (!Array.isArray(item.palette) || item.palette.length === 0 || item.palette.length > 6) {
        throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}].palette 需要 1–6 个 #RRGGBB 颜色`)
      }
      tweak.palette = item.palette.map((color) => {
        if (typeof color !== 'string' || !HEX_COLOR_PATTERN.test(color.trim())) {
          throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}].palette 颜色必须是 #RRGGBB`)
        }
        return color.trim().toLowerCase()
      })
    }
    if (item.bodyType !== undefined) {
      if (typeof item.bodyType !== 'string' || !item.bodyType.trim() || item.bodyType.length > 200) {
        throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}].bodyType 无效`)
      }
      tweak.bodyType = redactSensitiveText(item.bodyType.trim()).text.trim()
    }
    if (item.pose !== undefined) {
      if (typeof item.pose !== 'string' || !item.pose.trim() || item.pose.length > 80) {
        throw new AnimationError('ANIMATION_INVALID', `characterTweaks[${index}].pose 无效`)
      }
      tweak.pose = redactSensitiveText(item.pose.trim()).text.trim().toLowerCase()
    }
    return tweak
  })
}

function normalizeActionOverrides(
  extraction: OpenMontageAnimationExtraction,
  raw: OpenMontageAnimationShotActionOverride[] | undefined,
): OpenMontageAnimationShotActionOverride[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new AnimationError('ANIMATION_INVALID', 'actionOverrides 必须是数组')
  if (raw.length > 4) throw new AnimationError('ANIMATION_INVALID', 'actionOverrides 最多 4 项')
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AnimationError('ANIMATION_INVALID', `actionOverrides[${index}] 必须是对象`)
    }
    const characterId = typeof item.characterId === 'string' ? item.characterId.trim().toLowerCase() : ''
    if (!extraction.characters.some((character) => character.id === characterId)) {
      throw new AnimationError('ANIMATION_INVALID', `actionOverrides[${index}].characterId 引用了未定义角色`)
    }
    const result: OpenMontageAnimationShotActionOverride = { characterId }
    for (const key of ['action', 'pose', 'emotion'] as const) {
      const value = item[key]
      if (value !== undefined) {
        if (typeof value !== 'string' || !value.trim() || value.length > 80) {
          throw new AnimationError('ANIMATION_INVALID', `actionOverrides[${index}].${key} 无效`)
        }
        result[key] = redactSensitiveText(value.trim()).text.trim()
      }
    }
    return result
  })
}

function extensionForMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase()
  if (normalized.includes('webm')) return 'webm'
  if (normalized.includes('quicktime')) return 'mov'
  return 'mp4'
}

export class AnimationRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly browserExecutable: string | null
  private readonly now: () => Date

  constructor(options: AnimationRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.browserExecutable = options.browserExecutable !== undefined
      ? options.browserExecutable
      : detectRemotionBrowserExecutable()
    this.now = options.now ?? (() => new Date())
  }

  async getRenderOptions(): Promise<OpenMontageAnimationRenderOptions> {
    let rendererAvailable = true
    let rendererReason: string | null = null
    try {
      await execFileText(this.ffmpegPath, ['-hide_banner', '-version'])
    } catch (cause) {
      rendererAvailable = false
      rendererReason = `本机 FFmpeg 不可用：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`
    }
    const browserAvailable = Boolean(this.browserExecutable)
    return {
      rendererAvailable,
      rendererReason,
      twoDAvailable: rendererAvailable,
      threeDAvailable: false,
      threeDReason: '工作台本地仅实现 2D 矢量角色/动态图形渲染；manifest 中的 3D 工具尚未接入，3D 镜头会被明确拒绝。',
      browserPreviewAvailable: browserAvailable,
      browserPreviewNote: browserAvailable
        ? '渲染质检时会调用本机无头浏览器打开预览页并截图。'
        : '未检测到本机无头浏览器，质检的 browser_preview_checked 将无法通过；请安装 Chrome/Chromium/Edge 或配置 OPENMONTAGE_REMOTION_BROWSER_EXECUTABLE。',
    }
  }

  computePlanHash(extraction: OpenMontageAnimationExtraction): string {
    return computeAnimationSourceHash(extraction)
  }

  private validateExtraction(extraction: OpenMontageAnimationExtraction): void {
    if (!extraction || !extraction.manifest || !Array.isArray(extraction.scenes) || extraction.scenes.length === 0) {
      throw new AnimationError('ANIMATION_INVALID', '动画提取结果缺少 manifest 或镜头')
    }
    if (extraction.manifest.name !== extraction.pipeline) {
      throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画 manifest 与流水线不一致，无法渲染')
    }
    const issues = validateAnimationArtifacts(extraction)
    if (issues.length > 0) {
      throw new AnimationError('ANIMATION_INVALID', `动画上游契约校验失败：${issues.slice(0, 4).join('；')}`, { issues })
    }
    if (extraction.capabilities?.threeD?.supported !== false) {
      throw new AnimationError('ANIMATION_INVALID', '动画能力声明必须明确区分 2D 与 3D（本地仅开放 2D，3D 不受支持）')
    }
    if (extraction.scenes.some((scene) => scene.dimension !== '2d')) {
      throw new AnimationError('ANIMATION_3D_UNSUPPORTED', '检测到 3D 镜头，但本机仅支持 2D 矢量动画，拒绝伪造成 3D 成片')
    }
  }

  async render(request: RenderAnimationRequest): Promise<OpenMontageAnimationRenderState> {
    const { projectId, extraction, approved } = request
    if (!approved) {
      throw new AnimationError('ANIMATION_PLAN_NOT_APPROVED', '需要先核对流水线 manifest、风格 playbook、角色/镜头动作与 2D/3D 能力并显式确认（approvePlan: true）后才能渲染')
    }
    this.validateExtraction(extraction)
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const createdAt = this.now().toISOString()
    const shots: OpenMontageAnimationShotState[] = extraction.scenes.map((scene) => ({
      sceneId: scene.id,
      order: scene.order,
      title: scene.title,
      status: 'pending',
      redoCount: 0,
      lastRedoReason: null,
      lastRedoAt: null,
      inputHash: hashText(JSON.stringify(scene)),
      outputPath: null,
      sha256: null,
      durationSec: scene.durationSec,
      attempts: [],
      appliedTweaks: [],
      appliedActionOverrides: [],
    }))
    const state: OpenMontageAnimationRenderState = {
      projectId,
      pipeline: extraction.pipeline,
      status: 'rendering',
      approved: true,
      approvedAt: createdAt,
      planHash,
      shots,
      qa: null,
      output: null,
      warnings: [...extraction.warnings],
      error: null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      createdAt,
      updatedAt: createdAt,
    }
    this.persist(state)
    try {
      const output = await this.renderPipeline({ projectId, extraction, projectRoot, state, planHash })
      state.output = output.output
      state.qa = output.qa
      state.status = 'succeeded'
      state.error = null
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      return state
    } catch (cause) {
      const message = cause instanceof AnimationError
        ? cause.message
        : redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '动画渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = message
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      if (cause instanceof AnimationError) throw cause
      throw new AnimationError('ANIMATION_RENDER_FAILED', `动画渲染失败：${message}`)
    }
  }

  async redoShot(request: RedoAnimationShotRequest): Promise<OpenMontageAnimationRenderState> {
    const { projectId, extraction, shotId } = request
    this.validateExtraction(extraction)
    const reason = typeof request.reason === 'string' ? request.reason.replace(/[\u0000-\u001f\u007f]/g, '').trim() : ''
    if (!reason) throw new AnimationError('ANIMATION_INVALID', '单镜头重做必须填写原因 reason')
    if (reason.length > 500) throw new AnimationError('ANIMATION_INVALID', '单镜头重做原因最多 500 字')
    const record = this.repo.getProjectAnimationRender(projectId)
    const current = record?.state
    if (!current || !Array.isArray(current.shots) || current.shots.length === 0) {
      throw new AnimationError('ANIMATION_STATE_NOT_FOUND', '动画成片尚未渲染，无法单镜头重做')
    }
    const scene = extraction.scenes.find((item) => item.id === shotId)
    if (!scene) {
      throw new AnimationError('ANIMATION_SHOT_NOT_FOUND', `镜头 ${shotId} 不存在`)
    }
    const shot = current.shots.find((item) => item.sceneId === shotId)
    if (!shot) {
      throw new AnimationError('ANIMATION_SHOT_NOT_FOUND', `渲染状态中不存在镜头 ${shotId}`)
    }
    if (extraction.pipeline === 'animation' && ((request.characterTweaks?.length ?? 0) > 0 || (request.actionOverrides?.length ?? 0) > 0)) {
      throw new AnimationError('ANIMATION_INVALID', 'animation 流水线没有角色或角色动作，不能提交角色重做参数')
    }
    const characterTweaks = normalizeTweaks(extraction, request.characterTweaks)
    const actionOverrides = normalizeActionOverrides(extraction, request.actionOverrides)
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const { width, height, fps } = extraction.capabilities.output
    const shotsDirRel = 'renders/animation/shots'
    const outputAbs = safeProjectFile(projectRoot, `${shotsDirRel}/${scene.id}.mp4`)
    const startedAt = this.now().toISOString()
    const variantSeed = shot.redoCount + 1
    const overrideHash = hashText(JSON.stringify({ scene, characterTweaks, actionOverrides, variantSeed })).slice(0, 16)
    const nextShot: OpenMontageAnimationShotState = {
      ...shot,
      status: 'failed',
      inputHash: overrideHash,
      attempts: [...shot.attempts],
      appliedTweaks: characterTweaks,
      appliedActionOverrides: actionOverrides,
    }
    const attemptBase: Omit<OpenMontageAnimationShotAttempt, 'status' | 'finishedAt' | 'error' | 'sha256'> = {
      attempt: shot.attempts.length + 1,
      startedAt,
      redoReason: reason,
      variant: `redo-${variantSeed}`,
    }
    const nextState: OpenMontageAnimationRenderState = {
      ...current,
      pipeline: extraction.pipeline,
      status: 'rendering',
      error: null,
      qa: current.qa,
      output: current.output,
      shots: current.shots.map((item) => (item.sceneId === shotId ? nextShot : item)),
      updatedAt: startedAt,
    }
    this.persist(nextState)
    try {
      await renderShotToMp4({
        ffmpegPath: this.ffmpegPath,
        outputAbs,
        width,
        height,
        fps,
        durationSec: scene.durationSec,
        extraction,
        scene,
        variantSeed,
        overrides: { characterTweaks, actionOverrides },
        cwd: projectRoot,
      })
      const bytes = readFileSync(outputAbs)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      if (shot.sha256 && sha256 === shot.sha256 && (characterTweaks.length > 0 || actionOverrides.length > 0 || variantSeed > 0)) {
        throw new AnimationError('ANIMATION_RENDER_FAILED', `镜头 ${shotId} 重做后内容未变化，请调整角色修正参数后重试`)
      }
      const finishedAt = this.now().toISOString()
      nextShot.status = 'succeeded'
      nextShot.outputPath = `${shotsDirRel}/${scene.id}.mp4`
      nextShot.sha256 = sha256
      nextShot.redoCount = shot.redoCount + 1
      nextShot.lastRedoReason = reason
      nextShot.lastRedoAt = finishedAt
      nextShot.attempts = [
        ...shot.attempts,
        { ...attemptBase, status: 'succeeded', finishedAt, error: null, sha256 },
      ]
      nextState.shots = current.shots.map((item) => (item.sceneId === shotId ? nextShot : item))
      const shotsAbs = nextState.shots
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((item) => {
          if (!item.outputPath) throw new AnimationError('ANIMATION_STATE_NOT_FOUND', `镜头 ${item.sceneId} 缺少渲染文件，无法重新合成`)
          return safeProjectFile(projectRoot, item.outputPath)
        })
      const output = await this.composeAndQa({ projectId, extraction, projectRoot, state: nextState, shotAbsPaths: shotsAbs })
      nextState.qa = output.qa
      nextState.output = output.output
      nextState.status = 'succeeded'
      nextState.error = null
      nextState.updatedAt = this.now().toISOString()
      this.persist(nextState)
      return nextState
    } catch (cause) {
      const message = cause instanceof AnimationError
        ? cause.message
        : redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '单镜头重做失败'
      const failedShot = nextState.shots.find((item) => item.sceneId === shotId)
      if (failedShot && failedShot.attempts.length === shot.attempts.length) {
        const finishedAt = this.now().toISOString()
        failedShot.status = 'failed'
        failedShot.attempts = [...shot.attempts, { ...attemptBase, status: 'failed', finishedAt, error: message, sha256: null }]
      }
      nextState.status = 'failed'
      nextState.error = message
      nextState.updatedAt = this.now().toISOString()
      this.persist(nextState)
      if (cause instanceof AnimationError) throw cause
      throw new AnimationError('ANIMATION_RENDER_FAILED', `单镜头重做失败：${message}`)
    }
  }

  getAnimationMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectAnimationRender(projectId)
    if (!record?.output) {
      throw new AnimationError('ANIMATION_STATE_NOT_FOUND', '动画成片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new AnimationError('ANIMATION_STATE_NOT_FOUND', '动画成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new AnimationError('ANIMATION_STATE_NOT_FOUND', '动画成片文件不存在')
    }
    const fileName = record.output.fileName || 'animation.mp4'
    const bytes = readFileSync(abs)
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (options.download === true && selection.status !== 416) {
      const safeName = fileName.replace(/["\\\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    if (selection.status === 416) {
      const body = options.head === true
        ? Buffer.alloc(0)
        : Buffer.from(JSON.stringify({ error: '请求的字节范围无效', totalBytes: selection.total }), 'utf8')
      headers['Content-Length'] = String(body.length)
      return { status: 416, headers, body }
    }
    return { status: selection.status, headers, body: options.head === true ? Buffer.alloc(0) : selection.body }
  }

  private persist(state: OpenMontageAnimationRenderState): void {
    this.repo.saveProjectAnimationRender(state.projectId, state)
  }

  private async renderPipeline(input: {
    projectId: string
    extraction: OpenMontageAnimationExtraction
    projectRoot: string
    state: OpenMontageAnimationRenderState
    planHash: string
  }): Promise<{ output: OpenMontageAnimationRenderOutput; qa: OpenMontageAnimationQAReport }> {
    const { projectId, extraction, projectRoot, state } = input
    const { width, height, fps } = extraction.capabilities.output
    const outputDirRel = 'renders/animation'
    const shotsDirRel = `${outputDirRel}/shots`
    mkdirSync(safeProjectFile(projectRoot, shotsDirRel), { recursive: true })
    const previewHtmlAbs = safeProjectFile(projectRoot, `${outputDirRel}/preview.html`)
    writeAtomic(previewHtmlAbs, Buffer.from(buildAnimationPreviewHtml(extraction), 'utf8'))
    const artifactsAbs = safeProjectFile(projectRoot, `${outputDirRel}/artifacts.json`)
    writeAtomic(artifactsAbs, Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      pipeline: extraction.pipeline,
      playbook: extraction.playbook,
      manifest: extraction.manifest,
      capabilities: extraction.capabilities,
      characters: extraction.characters,
      scenes: extraction.scenes,
      artifacts: extraction.artifacts,
    }, null, 2), 'utf8'))

    const shotAbsPaths: string[] = []
    for (const scene of extraction.scenes) {
      const shotState = state.shots.find((item) => item.sceneId === scene.id)
      if (!shotState) continue
      const startedAt = this.now().toISOString()
      const attemptBase = {
        attempt: shotState.attempts.length + 1,
        startedAt,
        redoReason: null,
        variant: 'base',
      }
      const outputAbs = safeProjectFile(projectRoot, `${shotsDirRel}/${scene.id}.mp4`)
      try {
        await renderShotToMp4({
          ffmpegPath: this.ffmpegPath,
          outputAbs,
          width,
          height,
          fps,
          durationSec: scene.durationSec,
          extraction,
          scene,
          variantSeed: 0,
          overrides: { characterTweaks: [], actionOverrides: [] },
          cwd: projectRoot,
        })
        const bytes = readFileSync(outputAbs)
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const finishedAt = this.now().toISOString()
        shotState.status = 'succeeded'
        shotState.outputPath = `${shotsDirRel}/${scene.id}.mp4`
        shotState.sha256 = sha256
        shotState.attempts = [...shotState.attempts, { ...attemptBase, status: 'succeeded', finishedAt, error: null, sha256 }]
        shotAbsPaths.push(outputAbs)
        state.status = 'rendering'
        state.updatedAt = finishedAt
        this.persist(state)
      } catch (cause) {
        const finishedAt = this.now().toISOString()
        const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '镜头渲染失败'
        shotState.status = 'failed'
        shotState.attempts = [...shotState.attempts, { ...attemptBase, status: 'failed', finishedAt, error: message, sha256: null }]
        state.updatedAt = finishedAt
        throw new AnimationError('ANIMATION_RENDER_FAILED', `镜头「${scene.title}」渲染失败：${message}`, { sceneId: scene.id })
      }
    }
    return this.composeAndQa({ projectId, extraction, projectRoot, state, shotAbsPaths })
  }

  private async composeAndQa(input: {
    projectId: string
    extraction: OpenMontageAnimationExtraction
    projectRoot: string
    state: OpenMontageAnimationRenderState
    shotAbsPaths: string[]
  }): Promise<{ output: OpenMontageAnimationRenderOutput; qa: OpenMontageAnimationQAReport }> {
    const { projectId, extraction, projectRoot, state, shotAbsPaths } = input
    const { width, height, fps } = extraction.capabilities.output
    const outputDirRel = 'renders/animation'
    const totalDuration = extraction.estimatedDurationSec
    const assAbs = safeProjectFile(projectRoot, `${outputDirRel}/animation.ass`)
    writeAtomic(assAbs, buildAnimationAss(extraction, width, height))
    const concatAbs = safeProjectFile(projectRoot, `${outputDirRel}/shots.txt`)
    const concatLines = shotAbsPaths.map((abs) => `file '${abs.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    writeAtomic(concatAbs, Buffer.from(`${concatLines.join('\n')}\n`, 'utf8'))
    const outputRel = `${outputDirRel}/animation.mp4`
    const outputAbs = safeProjectFile(projectRoot, outputRel)
    const tempAbs = safeProjectFile(projectRoot, `${outputDirRel}/animation-${randomUUID().slice(0, 8)}.tmp.mp4`)
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-f', 'concat', '-safe', '0', '-i', concatAbs,
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-filter_complex', `[0:v]subtitles=${outputDirRel}/animation.ass,format=yuv420p[vout];[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${totalDuration.toFixed(3)}[aout]`,
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', totalDuration.toFixed(3),
      '-movflags', '+faststart',
      tempAbs,
    ]
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 300_000)
      rmSync(outputAbs, { force: true })
      renameSync(tempAbs, outputAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new AnimationError('ANIMATION_RENDER_FAILED', `动画 FFmpeg 合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const probe = await this.probeVideo(outputAbs, projectRoot)
    if (!probe.width || !probe.height || !probe.videoCodec || !probe.hasAudio) {
      throw new AnimationError('ANIMATION_RENDER_FAILED', '动画成片探测失败：输出缺少有效视频或音频流')
    }
    const previewHtmlAbs = safeProjectFile(projectRoot, `${outputDirRel}/preview.html`)
    const previewPngAbs = safeProjectFile(projectRoot, `${outputDirRel}/preview.png`)
    const qaFrameDirAbs = safeProjectFile(projectRoot, `${outputDirRel}/qa`)
    const qa = await runAnimationQA({
      extraction,
      outputAbs,
      shotAbsPaths,
      previewHtmlAbs,
      previewPngAbs,
      qaFrameDirAbs,
      actualDurationSec: probe.duration,
      actualWidth: probe.width,
      actualHeight: probe.height,
      actualFps: probe.fps || fps,
      browserExecutable: this.browserExecutable,
      ffmpegPath: this.ffmpegPath,
      relativePath: (abs) => abs.slice(projectRoot.length + 1).replace(/\\/g, '/'),
    })
    state.qa = qa
    const qaReportAbs = safeProjectFile(projectRoot, `${outputDirRel}/qa-report.json`)
    writeAnimationQaFile(qaReportAbs, qa)
    if (qa.status !== 'pass') {
      throw new AnimationError(
        'ANIMATION_QA_FAILED',
        `动画上游契约质检未通过（${qa.recommended_action}）：${qa.issues.slice(0, 4).join('；') || '存在未通过检查项'}`,
        { qa },
      )
    }
    const bytes = readFileSync(outputAbs)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const fileName = `${extraction.pipeline}-${projectId.slice(0, 8)}.mp4`
    const createdAt = this.now().toISOString()
    const sourcesAbs = safeProjectFile(projectRoot, `${outputDirRel}/animation.sources.json`)
    const output: OpenMontageAnimationRenderOutput = {
      path: outputRel,
      fileName,
      mimeType: 'video/mp4',
      sizeBytes: bytes.byteLength,
      sha256,
      durationSeconds: Math.round(probe.duration * 1000) / 1000,
      width: probe.width,
      height: probe.height,
      fps: probe.fps || fps,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      hasAudio: probe.hasAudio,
      sceneCount: extraction.scenes.length,
      characterCount: extraction.characters.length,
      qaStatus: qa.status,
      previewPath: `${outputDirRel}/preview.html`,
      artifactsPath: `${outputDirRel}/artifacts.json`,
      qaReportPath: `${outputDirRel}/qa-report.json`,
      sourcesPath: `${outputDirRel}/animation.sources.json`,
      createdAt,
    }
    writeAtomic(sourcesAbs, Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      playbook: extraction.playbook,
      manifest: extraction.manifest,
      capabilities: extraction.capabilities,
      characters: extraction.characters,
      scenes: extraction.scenes,
      artifacts: extraction.artifacts,
      shots: state.shots,
      qualityAssurance: qa,
      output,
      declarations: {
        renderRuntime: 'local-2d-vector',
        twoDOnly: true,
        threeDUsed: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        originalRecordingAudioMuted: true,
      },
    }, null, 2), 'utf8'))
    return { output, qa }
  }

  private async probeVideo(absPath: string, cwd: string): Promise<{
    width: number
    height: number
    fps: number
    duration: number
    videoCodec: string
    audioCodec: string
    hasAudio: boolean
  }> {
    const { stdout } = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absPath,
    ], cwd, 60_000)
    let parsed: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> }
    try {
      parsed = JSON.parse(stdout) as typeof parsed
    } catch {
      throw new AnimationError('ANIMATION_RENDER_FAILED', 'ffprobe 输出无法解析')
    }
    const streams = Array.isArray(parsed.streams) ? parsed.streams : []
    const video = streams.find((stream) => stream.codec_type === 'video')
    const audio = streams.find((stream) => stream.codec_type === 'audio')
    const parseRate = (raw: unknown): number => {
      if (typeof raw !== 'string' || !raw.includes('/')) return 0
      const [num, den] = raw.split('/').map(Number)
      return num > 0 && den > 0 ? num / den : 0
    }
    const duration = Number(parsed.format?.duration ?? video?.duration ?? 0)
    return {
      width: Number(video?.width ?? 0),
      height: Number(video?.height ?? 0),
      fps: Math.round((parseRate(video?.avg_frame_rate) || parseRate(video?.r_frame_rate) || 0) * 100) / 100,
      duration: Number.isFinite(duration) ? duration : 0,
      videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : '',
      audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : '',
      hasAudio: Boolean(audio),
    }
  }
}

async function execFileText(file: string, args: string[]): Promise<string> {
  const { stdout } = await runProcess(file, args, process.cwd(), 30_000)
  return stdout
}

export function animationReferenceExtension(mimeType: string): string {
  const normalized = mimeType.toLowerCase()
  if (normalized.includes('png')) return 'png'
  if (normalized.includes('webp')) return 'webp'
  if (normalized.includes('gif')) return 'gif'
  return extensionForMime(normalized)
}
