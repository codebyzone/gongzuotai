import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  OpenMontageScreenDemoExtraction,
  OpenMontageScreenDemoRegion,
  OpenMontageScreenDemoRenderOptions,
  OpenMontageScreenDemoRenderOutput,
  OpenMontageScreenDemoRenderState,
  OpenMontageScreenDemoStep,
} from '../../shared/openmontage/screenDemo'
import { OPENMONTAGE_SCREEN_DEMO_NARRATION_LANGUAGES } from '../../shared/openmontage/screenDemo'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { StorybookLanguage } from '../../shared/storybook/types'
import { WindowsSapiTtsProvider } from '../storybook/StorybookNarrationService'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'
import {
  ScreenDemoError,
  type ScreenDemoRecordingProbe,
} from './ScreenDemoImport'

const FPS = 30
const OUTPUT_WIDTH = 1280
const OUTPUT_HEIGHT = 720
const VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

export interface ScreenDemoNarrationProvider {
  listVoices(): Promise<Array<{ id: string; language: string; label?: string }>>
  synthesize(input: {
    text: string
    language: StorybookLanguage
    voiceId: string
    rate: number
  }): Promise<{ data: Buffer; mimeType: string; durationMs: number }>
}

export interface ScreenDemoRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  narrationProvider?: ScreenDemoNarrationProvider
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderScreenDemoRequest {
  projectId: string
  extraction: OpenMontageScreenDemoExtraction
  approved: boolean
}

const OPENING_PUNCTUATION = new Set('（「『【《〈“‘([{')
const CLOSING_PUNCTUATION = new Set('，。、；：！？）」』】》〉”’…,.!?;:)]}')

function estimatedCharWidth(char: string, fontSize: number): number {
  const code = char.codePointAt(0) ?? 0
  if (char === ' ' || char === '\t') return fontSize * 0.33
  if (code >= 0x2e80) return fontSize
  if (/[A-Z0-9]/.test(char)) return fontSize * 0.64
  if (/[a-z]/.test(char)) return fontSize * 0.55
  return fontSize * 0.46
}

function tokenizeForWrap(paragraph: string): string[] {
  const tokens: string[] = []
  let word = ''
  for (const char of paragraph) {
    if (/[\x21-\x7e]/.test(char)) {
      word += char
      continue
    }
    if (word) {
      tokens.push(word)
      word = ''
    }
    tokens.push(char)
  }
  if (word) tokens.push(word)
  return tokens
}

function wrapAssText(text: string, maxWidthPx: number, fontSize: number): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const maxWidth = Math.max(fontSize * 2, maxWidthPx)
  const lines: string[] = []
  for (const paragraph of normalized.split('\n')) {
    let current = ''
    let currentWidth = 0
    const flush = () => {
      const trimmed = current.trimEnd()
      if (trimmed) lines.push(trimmed)
      current = ''
      currentWidth = 0
    }
    for (const token of tokenizeForWrap(paragraph)) {
      if (token === ' ') {
        if (current && !current.endsWith(' ')) {
          current += ' '
          currentWidth += estimatedCharWidth(' ', fontSize)
        }
        continue
      }
      let tokenWidth = 0
      for (const char of token) tokenWidth += estimatedCharWidth(char, fontSize)
      const isClosing = token.length === 1 && CLOSING_PUNCTUATION.has(token)
      if (current && currentWidth + tokenWidth > maxWidth && !isClosing) {
        let carry = ''
        while (current && OPENING_PUNCTUATION.has(current.trimEnd().slice(-1))) {
          carry = current.trimEnd().slice(-1) + carry
          current = current.trimEnd().slice(0, -1)
        }
        flush()
        current = carry
        currentWidth = [...carry].reduce((sum, char) => sum + estimatedCharWidth(char, fontSize), 0)
      }
      if (tokenWidth > maxWidth) {
        for (const char of token) {
          const charWidth = estimatedCharWidth(char, fontSize)
          if (current && currentWidth + charWidth > maxWidth) flush()
          current += char
          currentWidth += charWidth
        }
        continue
      }
      current += token
      currentWidth += tokenWidth
    }
    flush()
  }
  return lines
}

function wrapForAss(text: string, maxWidthPx: number, fontSize: number): string {
  return wrapAssText(text, maxWidthPx, fontSize).join('\n')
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

export function buildScreenDemoAss(
  extraction: OpenMontageScreenDemoExtraction,
  width = OUTPUT_WIDTH,
  height = OUTPUT_HEIGHT,
): Buffer {
  const baseSize = Math.max(22, Math.round(Math.min(width, height) * 0.038))
  const titleSize = Math.max(26, Math.round(baseSize * 1.2))
  const bottomMargin = Math.max(30, Math.round(height * 0.06))
  const topMargin = Math.max(24, Math.round(height * 0.045))
  const sideMargin = Math.max(36, Math.round(width * 0.055))
  const outline = Math.max(2, Math.round(baseSize * 0.08))
  const captionWidth = Math.max(baseSize * 4, Math.round((width - sideMargin * 2) * 0.94))
  const titleWidth = Math.max(titleSize * 4, Math.round((width - sideMargin * 2) * 0.9))
  const totalSteps = extraction.steps.length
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
    `Style: Step,Microsoft YaHei,${titleSize},&H00FFFFFF,&H000000FF,&H8014100C,&H80000000,-1,0,0,0,100,100,0,0,3,${Math.max(6, Math.round(titleSize * 0.32))},0,8,${sideMargin},${sideMargin},${topMargin},1`,
    `Style: Caption,Microsoft YaHei,${baseSize},&H00FFFFFF,&H000000FF,&H0014100C,&H80000000,0,0,0,0,100,100,0,0,1,${outline},1,2,${sideMargin},${sideMargin},${bottomMargin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const fade = '{\\fad(150,120)}'
  for (const step of extraction.steps) {
    const heading = wrapForAss(`步骤 ${step.order}/${totalSteps} · ${step.title}`, titleWidth, titleSize)
    const caption = wrapForAss(step.instruction, captionWidth, baseSize)
    if (heading) {
      lines.push(`Dialogue: 0,${formatAssTime(step.startSec)},${formatAssTime(step.endSec)},Step,,0,0,0,,${fade}${escapeAssText(heading)}`)
    }
    if (caption) {
      lines.push(`Dialogue: 0,${formatAssTime(step.startSec)},${formatAssTime(step.endSec)},Caption,,0,0,0,,${fade}${escapeAssText(caption)}`)
    }
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8')
}

function extensionForMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase()
  if (normalized.includes('webm')) return 'webm'
  if (normalized.includes('quicktime')) return 'mov'
  return 'mp4'
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

interface SegmentPlan {
  startSec: number
  endSec: number
  zoom: OpenMontageScreenDemoRegion | null
  zoomPx: { x: number; y: number; w: number; h: number } | null
}

interface OverlaySpec {
  kind: 'highlight' | 'solid' | 'blur'
  startSec: number
  endSec: number
  box: { x: number; y: number; w: number; h: number }
}

function zoomPixels(zoom: OpenMontageScreenDemoRegion | null): { x: number; y: number; w: number; h: number } | null {
  if (!zoom) return null
  const x = Math.min(Math.max(0, Math.floor((zoom.x * OUTPUT_WIDTH) / 2) * 2), OUTPUT_WIDTH - 2)
  const y = Math.min(Math.max(0, Math.floor((zoom.y * OUTPUT_HEIGHT) / 2) * 2), OUTPUT_HEIGHT - 2)
  const w = Math.min(Math.max(2, Math.floor((zoom.width * OUTPUT_WIDTH) / 2) * 2), OUTPUT_WIDTH - x)
  const h = Math.min(Math.max(2, Math.floor((zoom.height * OUTPUT_HEIGHT) / 2) * 2), OUTPUT_HEIGHT - y)
  return { x, y, w, h }
}

function transformRegion(
  region: OpenMontageScreenDemoRegion,
  zoomPx: { x: number; y: number; w: number; h: number } | null,
): { x: number; y: number; w: number; h: number } | null {
  let left = region.x
  let top = region.y
  let right = region.x + region.width
  let bottom = region.y + region.height
  if (zoomPx) {
    const zx = zoomPx.x / OUTPUT_WIDTH
    const zy = zoomPx.y / OUTPUT_HEIGHT
    const zw = zoomPx.w / OUTPUT_WIDTH
    const zh = zoomPx.h / OUTPUT_HEIGHT
    left = (left - zx) / zw
    right = (right - zx) / zw
    top = (top - zy) / zh
    bottom = (bottom - zy) / zh
  }
  left = Math.max(0, Math.min(1, left))
  right = Math.max(0, Math.min(1, right))
  top = Math.max(0, Math.min(1, top))
  bottom = Math.max(0, Math.min(1, bottom))
  if (right - left < 0.002 || bottom - top < 0.002) return null
  const x = Math.min(OUTPUT_WIDTH - 2, Math.max(0, Math.floor((left * OUTPUT_WIDTH) / 2) * 2))
  const y = Math.min(OUTPUT_HEIGHT - 2, Math.max(0, Math.floor((top * OUTPUT_HEIGHT) / 2) * 2))
  const w = Math.min(OUTPUT_WIDTH - x, Math.max(2, Math.ceil((right * OUTPUT_WIDTH) / 2) * 2 - x))
  const h = Math.min(OUTPUT_HEIGHT - y, Math.max(2, Math.ceil((bottom * OUTPUT_HEIGHT) / 2) * 2 - y))
  return { x, y, w, h }
}

function buildSegmentPlans(steps: OpenMontageScreenDemoStep[]): SegmentPlan[] {
  const plans: SegmentPlan[] = []
  let cursor = 0
  for (const step of steps) {
    if (step.startSec > cursor + 0.001) {
      plans.push({ startSec: cursor, endSec: step.startSec, zoom: null, zoomPx: null })
    }
    plans.push({
      startSec: step.startSec,
      endSec: step.endSec,
      zoom: step.zoom,
      zoomPx: zoomPixels(step.zoom),
    })
    cursor = step.endSec
  }
  return plans
}

function buildOverlaySpecs(
  extraction: OpenMontageScreenDemoExtraction,
  segments: SegmentPlan[],
  totalDuration: number,
): OverlaySpec[] {
  const specs: OverlaySpec[] = []
  for (const step of extraction.steps) {
    if (!step.highlight) continue
    const segment = segments.find((item) => step.startSec >= item.startSec - 0.001 && step.endSec <= item.endSec + 0.001)
    const box = transformRegion(step.highlight, segment?.zoomPx ?? null)
    if (!box) continue
    specs.push({ kind: 'highlight', startSec: step.startSec, endSec: step.endSec, box })
  }
  for (const mask of extraction.redactions) {
    const startSec = Math.max(0, mask.startSec)
    const endSec = Math.min(totalDuration, mask.endSec)
    if (endSec <= startSec) continue
    const region: OpenMontageScreenDemoRegion = { x: mask.x, y: mask.y, width: mask.width, height: mask.height }
    for (const segment of segments) {
      const segStart = Math.max(startSec, segment.startSec)
      const segEnd = Math.min(endSec, segment.endSec)
      if (segEnd - segStart < 0.001) continue
      const box = transformRegion(region, segment.zoomPx)
      if (!box) continue
      specs.push({ kind: mask.style, startSec: segStart, endSec: segEnd, box })
    }
  }
  return [
    ...specs.filter((spec) => spec.kind === 'highlight'),
    ...specs.filter((spec) => spec.kind === 'solid'),
    ...specs.filter((spec) => spec.kind === 'blur'),
  ]
}

function betweenExpr(startSec: number, endSec: number): string {
  return `between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})`
}

export class ScreenDemoRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly narrationProvider: ScreenDemoNarrationProvider
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: ScreenDemoRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.narrationProvider = options.narrationProvider ?? new WindowsSapiTtsProvider()
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.now = options.now ?? (() => new Date())
  }

  async getRenderOptions(): Promise<OpenMontageScreenDemoRenderOptions> {
    let voices: Array<{ id: string; language: string }> = []
    try {
      voices = await this.narrationProvider.listVoices()
    } catch {
      voices = []
    }
    const available = voices.some((voice) => voice.language === 'zh-CN' || voice.language === 'en-US')
    return {
      rendererAvailable: true,
      rendererReason: null,
      narrationAvailable: available,
      narrationReason: available
        ? null
        : '未检测到可用的本机 Windows 中文/英文语音包；请安装系统语音包，或在导入时关闭自动旁白。',
      narrationProvider: 'windows-sapi',
      narrationLanguages: [...OPENMONTAGE_SCREEN_DEMO_NARRATION_LANGUAGES],
    }
  }

  async probeRecording(assetId: string): Promise<ScreenDemoRecordingProbe> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材不存在或已删除，请先上传真实软件录屏')
    }
    if (asset.kind !== 'file' || !VIDEO_MIME_TYPES.has(asset.mimeType.toLowerCase())) {
      throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材必须是 MP4、WebM 或 MOV 视频文件')
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材内容为空或无法读取')
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (asset.contentSha256 && asset.contentSha256.toLowerCase() !== sha256) {
      throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏素材内容与 SHA-256 记录不一致，请重新上传')
    }
    const workDir = mkdtempSync(join(tmpdir(), 'paipiange-sdemo-'))
    const probePath = join(workDir, `recording.${extensionForMime(asset.mimeType)}`)
    try {
      writeFileSync(probePath, bytes)
      const probe = await this.probeMedia(probePath, workDir)
      if (!probe.duration || !probe.width || !probe.height || !probe.videoCodec) {
        throw new ScreenDemoError('SCREEN_DEMO_ASSET_INVALID', '录屏视频缺少有效视频流，无法用于产品演示')
      }
      return {
        assetId: asset.id,
        name: asset.name,
        mimeType: asset.mimeType.toLowerCase(),
        sizeBytes: bytes.byteLength,
        sha256,
        durationSec: Math.round(probe.duration * 1000) / 1000,
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        hasAudio: probe.hasAudio,
        isUserRecording: true,
        aiSimulatedUi: false,
        probeSource: 'ffprobe',
      }
    } catch (cause) {
      if (cause instanceof ScreenDemoError) throw cause
      throw new ScreenDemoError(
        'SCREEN_DEMO_ASSET_INVALID',
        `录屏视频探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    } finally {
      try { rmSync(workDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  computePlanHash(extraction: OpenMontageScreenDemoExtraction): string {
    return hashText(JSON.stringify({
      manifestHash: extraction.manifest.manifestHash,
      recordingSha256: extraction.recording.sha256,
      capture: extraction.capture,
      steps: extraction.steps,
      redactions: extraction.redactions,
      narration: {
        enabled: extraction.narration.enabled,
        language: extraction.narration.language,
      },
    }))
  }

  async render(request: RenderScreenDemoRequest): Promise<OpenMontageScreenDemoRenderState> {
    const { projectId, extraction, approved } = request
    if (!approved) {
      throw new ScreenDemoError('SCREEN_DEMO_PLAN_NOT_APPROVED', '需要先核对真实录屏、步骤说明、遮蔽区域与旁白方案（approvePlan: true）后才能渲染')
    }
    if (!extraction || !Array.isArray(extraction.steps) || extraction.steps.length === 0) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', 'screen-demo 提取结果缺少操作步骤，无法渲染')
    }
    if (extraction.visualPolicy !== 'real_user_recording_only' || extraction.aiSimulatedUiUsed !== false) {
      throw new ScreenDemoError('SCREEN_DEMO_INVALID', '产品演示仅允许使用真实用户录屏，禁止 AI 模拟界面')
    }
    if (!extraction.manifest || extraction.manifest.name !== 'screen-demo' || !extraction.manifest.manifestHash) {
      throw new ScreenDemoError('SCREEN_DEMO_MANIFEST_INVALID', '缺少真实 screen-demo manifest 记录，无法渲染')
    }
    const recordingBytes = this.resolveRecording(extraction)
    const resolution = { width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT }
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const createdAt = this.now().toISOString()
    const state: OpenMontageScreenDemoRenderState = {
      projectId,
      status: 'rendering',
      approved: true,
      approvedAt: createdAt,
      planHash,
      stepCount: extraction.steps.length,
      redactionCount: extraction.redactions.length,
      output: null,
      warnings: [...extraction.warnings],
      error: null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      aiSimulatedUiUsed: false,
      createdAt,
      updatedAt: createdAt,
    }
    this.persist(state)
    try {
      const output = await this.renderDemo({
        projectId,
        extraction,
        resolution,
        projectRoot,
        recordingBytes,
      })
      state.output = output
      state.status = 'succeeded'
      state.error = null
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      return state
    } catch (cause) {
      const message = cause instanceof ScreenDemoError
        ? cause.message
        : redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '产品演示渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = message
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      if (cause instanceof ScreenDemoError) throw cause
      throw new ScreenDemoError('SCREEN_DEMO_RENDER_FAILED', `产品演示渲染失败：${message}`)
    }
  }

  getDemoMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectScreenDemoRender(projectId)
    if (!record?.output) {
      throw new ScreenDemoError('SCREEN_DEMO_STATE_NOT_FOUND', '产品演示成片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new ScreenDemoError('SCREEN_DEMO_STATE_NOT_FOUND', '产品演示成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new ScreenDemoError('SCREEN_DEMO_STATE_NOT_FOUND', '产品演示成片文件不存在')
    }
    const fileName = record.output.fileName || 'screen-demo.mp4'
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

  private persist(state: OpenMontageScreenDemoRenderState): void {
    this.repo.saveProjectScreenDemoRender(state.projectId, state)
  }

  private resolveRecording(extraction: OpenMontageScreenDemoExtraction): Buffer {
    const recording = extraction.recording
    const record = this.assets.getById(recording.assetId)
    if (!record || record.deletedAt !== null) {
      throw new ScreenDemoError(
        'SCREEN_DEMO_RECORDING_MISSING',
        `生产演示所需的真实录屏素材「${recording.name}」缺失或已删除；请重新上传录屏后导入`,
        { assetId: recording.assetId },
      )
    }
    const bytes = this.assets.readVerifiedContent(recording.assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ScreenDemoError(
        'SCREEN_DEMO_RECORDING_MISSING',
        `生产演示所需的真实录屏素材「${recording.name}」内容缺失；请重新上传录屏后导入`,
        { assetId: recording.assetId },
      )
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (sha256 !== recording.sha256) {
      throw new ScreenDemoError(
        'SCREEN_DEMO_RECORDING_MISSING',
        `真实录屏素材「${recording.name}」内容与导入时 SHA-256 不一致，已拒绝渲染；请重新上传原始录屏`,
        { assetId: recording.assetId, expectedSha256: recording.sha256, actualSha256: sha256 },
      )
    }
    return bytes
  }

  private async renderDemo(input: {
    projectId: string
    extraction: OpenMontageScreenDemoExtraction
    resolution: { width: number; height: number }
    projectRoot: string
    recordingBytes: Buffer
  }): Promise<OpenMontageScreenDemoRenderOutput> {
    const { projectId, extraction, resolution, projectRoot, recordingBytes } = input
    const { width, height } = resolution
    const outputDirRel = 'renders/screen-demo'
    const totalDuration = Math.round((extraction.steps[extraction.steps.length - 1]?.endSec ?? 0) * 1000) / 1000
    if (totalDuration <= 0) throw new ScreenDemoError('SCREEN_DEMO_INVALID', '演示片段总时长必须大于 0')
    const recordingRel = `${outputDirRel}/inputs/recording-${extraction.recording.sha256.slice(0, 16)}.${extensionForMime(extraction.recording.mimeType)}`
    const recordingAbs = safeProjectFile(projectRoot, recordingRel)
    mkdirSync(dirname(recordingAbs), { recursive: true })
    if (!existsSync(recordingAbs) || createHash('sha256').update(readFileSync(recordingAbs)).digest('hex') !== extraction.recording.sha256) {
      writeAtomic(recordingAbs, recordingBytes)
    }

    const segments = buildSegmentPlans(extraction.steps)
    const specs = buildOverlaySpecs(extraction, segments, totalDuration)
    const assRel = `${outputDirRel}/screen-demo.ass`
    const assAbs = safeProjectFile(projectRoot, assRel)
    mkdirSync(dirname(assAbs), { recursive: true })
    writeAtomic(assAbs, buildScreenDemoAss(extraction, width, height))

    const narrationFiles: Array<{ step: OpenMontageScreenDemoStep; abs: string; durationMs: number }> = []
    let narrationVoiceId: string | null = null
    const narrationOverflowStepIds: string[] = []
    if (extraction.narration.enabled) {
      let voices: Array<{ id: string; language: string }> = []
      try {
        voices = await this.narrationProvider.listVoices()
      } catch (cause) {
        throw new ScreenDemoError(
          'SCREEN_DEMO_NARRATION_UNAVAILABLE',
          `无法读取本机 Windows 语音列表：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}；请在导入时关闭自动旁白或修复系统语音包后重试`,
        )
      }
      const voice = voices.find((item) => item.language === extraction.narration.language)
      if (!voice) {
        throw new ScreenDemoError(
          'SCREEN_DEMO_NARRATION_UNAVAILABLE',
          `未检测到可朗读 ${extraction.narration.language} 的本机 Windows 语音包；请安装系统语音包，或在导入时关闭自动旁白后重试`,
          { language: extraction.narration.language },
        )
      }
      narrationVoiceId = voice.id
      const narrationDirRel = `${outputDirRel}/narration`
      const narrationDirAbs = safeProjectFile(projectRoot, narrationDirRel)
      mkdirSync(narrationDirAbs, { recursive: true })
      for (const step of extraction.steps) {
        let synthesized: { data: Buffer; mimeType: string; durationMs: number }
        try {
          synthesized = await this.narrationProvider.synthesize({
            text: step.narrationText,
            language: extraction.narration.language,
            voiceId: voice.id,
            rate: 1,
          })
        } catch (cause) {
          throw new ScreenDemoError(
            'SCREEN_DEMO_NARRATION_UNAVAILABLE',
            `步骤「${step.title}」自动旁白合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
            { stepId: step.id },
          )
        }
        if (!synthesized.data || synthesized.data.byteLength < 64 || synthesized.durationMs <= 0) {
          throw new ScreenDemoError('SCREEN_DEMO_NARRATION_UNAVAILABLE', `步骤「${step.title}」自动旁白音频为空或格式异常`, { stepId: step.id })
        }
        const fileRel = `${narrationDirRel}/${step.id}.wav`
        const fileAbs = safeProjectFile(projectRoot, fileRel)
        writeAtomic(fileAbs, synthesized.data)
        if (synthesized.durationMs / 1000 > step.durationSec + 0.05) {
          narrationOverflowStepIds.push(step.id)
        }
        narrationFiles.push({ step, abs: fileAbs, durationMs: synthesized.durationMs })
      }
    }

    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', recordingAbs]
    if (extraction.narration.enabled) {
      for (const file of narrationFiles) args.push('-i', file.abs)
    } else {
      args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
    }

    const filterParts: string[] = []
    if (segments.length === 1) {
      filterParts.push('[0:v]null[vsrc0]')
    } else {
      filterParts.push(`[0:v]split=${segments.length}${segments.map((_, index) => `[vsrc${index}]`).join('')}`)
    }
    segments.forEach((segment, index) => {
      const base = `[vsrc${index}]trim=start=${segment.startSec.toFixed(3)}:end=${segment.endSec.toFixed(3)},setpts=PTS-STARTPTS,fps=${FPS},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x14100c,setsar=1`
      const zoomed = segment.zoomPx
        ? `${base},crop=${segment.zoomPx.w}:${segment.zoomPx.h}:${segment.zoomPx.x}:${segment.zoomPx.y},scale=${width}:${height}`
        : base
      filterParts.push(`${zoomed}[seg${index}]`)
    })
    filterParts.push(`${segments.map((_, index) => `[seg${index}]`).join('')}concat=n=${segments.length}:v=1:a=0[vcat]`)

    let current = 'vcat'
    const drawboxes: string[] = []
    for (const spec of specs.filter((item) => item.kind === 'highlight')) {
      const enable = betweenExpr(spec.startSec, spec.endSec)
      drawboxes.push(`drawbox=x=${spec.box.x}:y=${spec.box.y}:w=${spec.box.w}:h=${spec.box.h}:color=0xFFD166@0.30:t=fill:enable='${enable}'`)
      drawboxes.push(`drawbox=x=${spec.box.x}:y=${spec.box.y}:w=${spec.box.w}:h=${spec.box.h}:color=0xFFD166@0.95:t=3:enable='${enable}'`)
    }
    for (const spec of specs.filter((item) => item.kind === 'solid')) {
      const enable = betweenExpr(spec.startSec, spec.endSec)
      drawboxes.push(`drawbox=x=${spec.box.x}:y=${spec.box.y}:w=${spec.box.w}:h=${spec.box.h}:color=0x0B0907:t=fill:enable='${enable}'`)
    }
    if (drawboxes.length > 0) {
      filterParts.push(`[${current}]${drawboxes.join(',')}[vbox]`)
      current = 'vbox'
    }
    let blurIndex = 0
    for (const spec of specs.filter((item) => item.kind === 'blur')) {
      const suffix = `${blurIndex}`
      filterParts.push(`[${current}]split=2[bin${suffix}][bsrc${suffix}]`)
      filterParts.push(`[bsrc${suffix}]crop=${spec.box.w}:${spec.box.h}:${spec.box.x}:${spec.box.y},boxblur=luma_radius=12:luma_power=2[bblur${suffix}]`)
      filterParts.push(`[bin${suffix}][bblur${suffix}]overlay=${spec.box.x}:${spec.box.y}:enable='${betweenExpr(spec.startSec, spec.endSec)}'[bout${suffix}]`)
      current = `bout${suffix}`
      blurIndex += 1
    }
    const subtitleFilter = `subtitles=${assRel.replace(/\\/g, '/')}`
    filterParts.push(`[${current}]${subtitleFilter},format=yuv420p[vout]`)

    if (extraction.narration.enabled) {
      narrationFiles.forEach((file, index) => {
        const inputIndex = index + 1
        const delayMs = Math.round(file.step.startSec * 1000)
        filterParts.push(`[${inputIndex}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs}[a${index}]`)
      })
      if (narrationFiles.length === 1) {
        filterParts.push(`[a0]apad=whole_dur=${totalDuration.toFixed(3)},atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[aout]`)
      } else {
        filterParts.push(
          `${narrationFiles.map((_, index) => `[a${index}]`).join('')}amix=inputs=${narrationFiles.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${totalDuration.toFixed(3)},atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[aout]`,
        )
      }
    } else {
      filterParts.push(`[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${totalDuration.toFixed(3)}[aout]`)
    }

    const outputRel = `${outputDirRel}/screen-demo.mp4`
    const outputAbs = safeProjectFile(projectRoot, outputRel)
    mkdirSync(dirname(outputAbs), { recursive: true })
    const tempRel = `${outputDirRel}/screen-demo-${randomUUID().slice(0, 8)}.tmp.mp4`
    const tempAbs = safeProjectFile(projectRoot, tempRel)
    args.push(
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', totalDuration.toFixed(3),
      '-movflags', '+faststart',
      tempAbs,
    )
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 300_000)
      rmSync(outputAbs, { force: true })
      renameSync(tempAbs, outputAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new ScreenDemoError(
        'SCREEN_DEMO_RENDER_FAILED',
        `产品演示 FFmpeg 合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    }
    const data = readFileSync(outputAbs)
    const probe = await this.probeMedia(outputAbs, projectRoot)
    if (!probe.width || !probe.height || !probe.hasAudio || !probe.videoCodec) {
      throw new ScreenDemoError('SCREEN_DEMO_RENDER_FAILED', '产品演示成片探测失败：输出缺少有效视频或音频流')
    }
    const sourcesRel = `${outputDirRel}/screen-demo.sources.json`
    const sourcesAbs = safeProjectFile(projectRoot, sourcesRel)
    const createdAt = this.now().toISOString()
    const sourcesDocument = {
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      manifest: extraction.manifest,
      projectTitle: extraction.projectTitle,
      recording: extraction.recording,
      capture: extraction.capture,
      steps: extraction.steps,
      redactions: extraction.redactions,
      narration: {
        ...extraction.narration,
        voiceId: narrationVoiceId,
        stepCount: narrationFiles.length,
        overflowStepIds: narrationOverflowStepIds,
      },
      privacy: extraction.privacy,
      output: {
        path: outputRel,
        width,
        height,
        fps: probe.fps,
        durationSeconds: Math.round(probe.duration * 1000) / 1000,
        sizeBytes: data.byteLength,
        sha256: createHash('sha256').update(data).digest('hex'),
      },
      declarations: {
        visualPolicy: extraction.visualPolicy,
        realRecordingOnly: true,
        aiSimulatedUiUsed: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        regionMasksBurnedIn: true,
        textRedactionsApplied: true,
        originalRecordingAudioMuted: true,
      },
    }
    writeAtomic(sourcesAbs, Buffer.from(JSON.stringify(sourcesDocument, null, 2) + '\n', 'utf8'))
    return {
      path: outputRel,
      fileName: `screen-demo-${projectId.slice(0, 8)}.mp4`,
      mimeType: 'video/mp4',
      sizeBytes: data.byteLength,
      sha256: createHash('sha256').update(data).digest('hex'),
      durationSeconds: Math.round(probe.duration * 1000) / 1000,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      hasAudio: probe.hasAudio,
      stepCount: extraction.steps.length,
      redactionCount: extraction.redactions.length,
      solidRedactionCount: extraction.privacy.solidRedactionCount,
      blurRedactionCount: extraction.privacy.blurRedactionCount,
      textRedactionCount: extraction.privacy.textRedactionCount,
      narrationEnabled: extraction.narration.enabled,
      narrationLanguage: extraction.narration.language,
      narrationVoiceId,
      narrationStepCount: narrationFiles.length,
      narrationOverflowStepIds,
      zoomStepCount: extraction.steps.filter((step) => Boolean(step.zoom)).length,
      highlightStepCount: extraction.steps.filter((step) => Boolean(step.highlight)).length,
      recordingSha256: extraction.recording.sha256,
      realRecordingOnly: true,
      aiSimulatedUiUsed: false,
      regionMasksBurnedIn: true,
      textRedactionsApplied: true,
      sourcesPath: sourcesRel,
      createdAt,
    }
  }

  private async probeMedia(absPath: string, cwd: string): Promise<{
    duration: number
    width: number
    height: number
    fps: number
    videoCodec: string
    audioCodec: string
    hasAudio: boolean
  }> {
    let stdout: string
    try {
      const result = await runProcess(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absPath,
      ], cwd, 60_000)
      stdout = result.stdout
    } catch (cause) {
      throw new ScreenDemoError(
        'SCREEN_DEMO_RENDER_FAILED',
        `ffprobe 探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new ScreenDemoError('SCREEN_DEMO_RENDER_FAILED', 'ffprobe 输出不是有效 JSON')
    }
    const root = parsed as { format?: { duration?: string | number }; streams?: Array<Record<string, unknown>> }
    const streams = Array.isArray(root.streams) ? root.streams : []
    const video = streams.find((stream) => stream.codec_type === 'video')
    const audio = streams.find((stream) => stream.codec_type === 'audio')
    const durationRaw = Number(root.format?.duration ?? video?.duration ?? 0)
    const width = Number(video?.width ?? 0)
    const height = Number(video?.height ?? 0)
    const fpsRaw = String(video?.avg_frame_rate ?? video?.r_frame_rate ?? '0/1')
    const [num, den] = fpsRaw.split('/').map((value) => Number(value))
    const fps = den && Number.isFinite(num) && Number.isFinite(den) && den > 0 ? Math.round((num / den) * 100) / 100 : 0
    return {
      duration: Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0,
      width: Number.isFinite(width) && width > 0 ? Math.trunc(width) : 0,
      height: Number.isFinite(height) && height > 0 ? Math.trunc(height) : 0,
      fps,
      videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : '',
      audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : '',
      hasAudio: Boolean(audio),
    }
  }
}

function runProcess(file: string, args: string[], cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error) {
        const tail = String(stderr || '').trim().slice(-1200)
        reject(new Error(tail || error.message))
        return
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}
