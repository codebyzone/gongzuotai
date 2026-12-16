import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  OpenMontageGithubPromoAspectRatio,
  OpenMontageGithubPromoExtraction,
  OpenMontageGithubPromoRenderOptions,
  OpenMontageGithubPromoRenderOutput,
  OpenMontageGithubPromoRenderState,
  OpenMontageGithubPromoScriptScene,
  OpenMontageGithubPromoSubtitleLanguage,
  OpenMontageGithubPromoVisual,
} from '../../shared/openmontage/githubPromo'
import { OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS, OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES } from '../../shared/openmontage/githubPromo'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export type GithubPromoErrorCode =
  | 'GITHUB_PROMO_INVALID'
  | 'GITHUB_PROMO_PLAN_NOT_APPROVED'
  | 'GITHUB_PROMO_VARIANT_UNAVAILABLE'
  | 'GITHUB_PROMO_VISUAL_MISSING'
  | 'GITHUB_PROMO_RENDER_FAILED'
  | 'GITHUB_PROMO_STATE_NOT_FOUND'
  | 'GITHUB_PROMO_SERVICE_UNAVAILABLE'

export class GithubPromoError extends Error {
  constructor(
    readonly code: GithubPromoErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'GithubPromoError'
  }
}

export interface GithubPromoRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderGithubPromoRequest {
  projectId: string
  extraction: OpenMontageGithubPromoExtraction
  aspectRatio: OpenMontageGithubPromoAspectRatio
  subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
  approved: boolean
}

interface ResolvedVisual {
  visual: OpenMontageGithubPromoVisual
  bytes: Buffer
  sha256: string
}

const FPS = 30
const VARIANT_LANGUAGE_LABEL: Record<OpenMontageGithubPromoSubtitleLanguage, string> = {
  'zh-CN': '中文',
  'en-US': '英文',
  bilingual: '双语',
}

function resolutionFor(aspectRatio: OpenMontageGithubPromoAspectRatio): { width: number; height: number } {
  return aspectRatio === '16:9' ? { width: 1280, height: 720 } : { width: 720, height: 1280 }
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function extensionForMime(mimeType: string, role: OpenMontageGithubPromoVisual['role']): string {
  const normalized = mimeType.toLowerCase()
  if (role === 'screen_recording') {
    if (normalized.includes('webm')) return 'webm'
    if (normalized.includes('quicktime')) return 'mov'
    return 'mp4'
  }
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  return 'png'
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const centis = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100))
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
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

function sceneTextForVariant(scene: OpenMontageGithubPromoScriptScene, variant: OpenMontageGithubPromoSubtitleLanguage): {
  title: string
  zh: string | null
  en: string | null
} {
  if (variant === 'zh-CN') {
    return { title: scene.titleZh ?? '', zh: scene.subtitleZh, en: null }
  }
  if (variant === 'en-US') {
    return { title: scene.titleEn ?? '', zh: null, en: scene.subtitleEn }
  }
  const titleParts = [scene.titleZh, scene.titleEn].filter((item): item is string => Boolean(item && item.trim()))
  return {
    title: titleParts.join(' / '),
    zh: scene.subtitleZh,
    en: scene.subtitleEn,
  }
}

export function buildAssFile(input: {
  width: number
  height: number
  extraction: OpenMontageGithubPromoExtraction
  aspectRatio: OpenMontageGithubPromoAspectRatio
  subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
}): Buffer {
  const { width, height, extraction, subtitleLanguage } = input
  const baseSize = Math.max(22, Math.round(Math.min(width, height) * 0.036))
  const titleSize = Math.max(28, Math.round(baseSize * 1.32))
  const enSize = Math.max(20, Math.round(baseSize * 0.88))
  const bottomMargin = Math.max(36, Math.round(height * (height > width ? 0.065 : 0.085)))
  const topMargin = Math.max(34, Math.round(height * 0.075))
  const outline = Math.max(2, Math.round(baseSize * 0.08))
  const sideMargin = Math.max(32, Math.round(width * 0.06))
  const textWidth = Math.max(baseSize * 4, Math.round((width - sideMargin * 2) * 0.94))
  const wrappedScenes = extraction.script.scenes.map((scene) => {
    const text = sceneTextForVariant(scene, subtitleLanguage)
    const title = text.title ? wrapForAss(text.title, textWidth, titleSize) : ''
    const zh = text.zh ? wrapForAss(text.zh, textWidth, baseSize) : null
    const en = text.en ? wrapForAss(text.en, textWidth, enSize) : null
    return {
      scene,
      title,
      zh,
      en,
      zhLineCount: zh ? zh.split('\n').length : 0,
    }
  })
  const maxZhLines = Math.max(1, ...wrappedScenes.map((item) => item.zhLineCount))
  const lineHeight = Math.round(baseSize * 1.35)
  const bilingualEnMargin = bottomMargin + (subtitleLanguage === 'bilingual'
    ? maxZhLines * lineHeight + Math.round(baseSize * 0.45)
    : Math.round(baseSize * 2.6))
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
    `Style: Title,Microsoft YaHei,${titleSize},&H00FFFFFF,&H000000FF,&H00201A12,&H80000000,-1,0,0,0,100,100,0,0,1,${outline},1,8,${sideMargin},${sideMargin},${topMargin},1`,
    `Style: Default,Microsoft YaHei,${baseSize},&H00FFFFFF,&H000000FF,&H00201A12,&H80000000,0,0,0,0,100,100,0,0,1,${outline},0,2,${sideMargin},${sideMargin},${bottomMargin},1`,
    `Style: En,Microsoft YaHei,${enSize},&H00E8EEFF,&H000000FF,&H00201A12,&H80000000,0,0,0,0,100,100,0,0,1,${outline},0,2,${sideMargin},${sideMargin},${bilingualEnMargin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  let cursor = 0
  for (const item of wrappedScenes) {
    const { scene, title, zh, en } = item
    const start = cursor
    const end = cursor + scene.durationSec
    const fade = '{\\fad(180,140)}'
    if (title) {
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Title,,0,0,0,,${fade}${escapeAssText(title)}`)
    }
    if (subtitleLanguage === 'zh-CN') {
      if (zh) lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,${fade}${escapeAssText(zh)}`)
    } else if (subtitleLanguage === 'en-US') {
      if (en) lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,${fade}${escapeAssText(en)}`)
    } else {
      if (zh) lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,${fade}${escapeAssText(zh)}`)
      if (en) {
        const sceneZhLines = Math.max(1, item.zhLineCount)
        const sceneEnMargin = bottomMargin + sceneZhLines * lineHeight + Math.round(baseSize * 0.45)
        lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},En,,0,0,${sceneEnMargin},,${fade}${escapeAssText(en)}`)
      }
    }
    cursor = end
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8')
}

export class GithubPromoRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: GithubPromoRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.now = options.now ?? (() => new Date())
  }

  getRenderOptions(): OpenMontageGithubPromoRenderOptions {
    return {
      rendererAvailable: true,
      rendererReason: null,
      aspectRatios: [...OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS],
      subtitleLanguages: [...OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES],
    }
  }

  computePlanHash(
    extraction: OpenMontageGithubPromoExtraction,
    aspectRatio: OpenMontageGithubPromoAspectRatio,
    subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage,
  ): string {
    return hashText(JSON.stringify({
      repo: extraction.repo,
      projectVersion: extraction.projectVersion,
      license: extraction.license,
      features: extraction.features,
      visuals: extraction.visuals.map((visual) => ({
        id: visual.id,
        role: visual.role,
        assetId: visual.assetId,
        sha256: visual.sha256,
        caption: visual.caption,
        aiSimulatedUi: visual.aiSimulatedUi,
      })),
      scenes: extraction.script.scenes.map((scene) => ({
        id: scene.id,
        order: scene.order,
        kind: scene.kind,
        titleZh: scene.titleZh,
        titleEn: scene.titleEn,
        subtitleZh: scene.subtitleZh,
        subtitleEn: scene.subtitleEn,
        visualId: scene.visualId,
        durationSec: scene.durationSec,
        sourceRef: scene.sourceRef,
      })),
      aspectRatio,
      subtitleLanguage,
    }))
  }

  async render(request: RenderGithubPromoRequest): Promise<OpenMontageGithubPromoRenderState> {
    const { projectId, extraction, aspectRatio, subtitleLanguage, approved } = request
    if (!OPENMONTAGE_GITHUB_PROMO_ASPECT_RATIOS.includes(aspectRatio)) {
      throw new GithubPromoError('GITHUB_PROMO_INVALID', '画幅必须为 16:9 或 9:16')
    }
    if (!OPENMONTAGE_GITHUB_PROMO_SUBTITLE_LANGUAGES.includes(subtitleLanguage)) {
      throw new GithubPromoError('GITHUB_PROMO_INVALID', '字幕语言必须为 zh-CN、en-US 或 bilingual')
    }
    if (!approved) {
      throw new GithubPromoError('GITHUB_PROMO_PLAN_NOT_APPROVED', '需要先确认宣传片方案（approvePlan: true）后才能开始渲染')
    }
    if (!extraction || !extraction.script || !Array.isArray(extraction.script.scenes) || extraction.script.scenes.length === 0) {
      throw new GithubPromoError('GITHUB_PROMO_INVALID', 'GitHub 宣传片提取结果缺少脚本场景，无法渲染')
    }
    if (extraction.visualPolicy !== 'real_screenshots_or_user_recording_only') {
      throw new GithubPromoError('GITHUB_PROMO_INVALID', '宣传片仅允许使用真实截图或用户录屏，禁止 AI 模拟界面')
    }
    for (const visual of extraction.visuals) {
      if (visual.aiSimulatedUi !== false) {
        throw new GithubPromoError('GITHUB_PROMO_INVALID', '检测到 AI 模拟界面素材标记，已拒绝渲染')
      }
    }
    const availability = extraction.languages?.[subtitleLanguage === 'zh-CN' ? 'zh' : subtitleLanguage === 'en-US' ? 'en' : 'bilingual']
    if (!availability || !availability.available) {
      throw new GithubPromoError(
        'GITHUB_PROMO_VARIANT_UNAVAILABLE',
        `${VARIANT_LANGUAGE_LABEL[subtitleLanguage]}字幕版本缺少完整文本（场景：${(availability?.missingSceneIds ?? []).join('、') || '未知'}）；请补齐 README 英文/中文功能要点后重新导入`,
        { subtitleLanguage, missingSceneIds: availability?.missingSceneIds ?? [] },
      )
    }
    const resolved = this.resolveVisuals(extraction)
    const resolution = resolutionFor(aspectRatio)
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction, aspectRatio, subtitleLanguage)
    const createdAt = this.now().toISOString()
    const state: OpenMontageGithubPromoRenderState = {
      projectId,
      aspectRatio,
      subtitleLanguage,
      status: 'rendering',
      approved: true,
      approvedAt: createdAt,
      planHash,
      sceneCount: extraction.script.scenes.length,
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
      const output = await this.renderPromo({
        projectId,
        extraction,
        aspectRatio,
        subtitleLanguage,
        resolution,
        projectRoot,
        resolved,
      })
      state.output = output
      state.status = 'succeeded'
      state.error = null
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      return state
    } catch (cause) {
      const message = cause instanceof GithubPromoError
        ? cause.message
        : redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || 'GitHub 宣传片渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = message
      state.updatedAt = this.now().toISOString()
      this.persist(state)
      if (cause instanceof GithubPromoError) throw cause
      throw new GithubPromoError('GITHUB_PROMO_RENDER_FAILED', `GitHub 宣传片渲染失败：${message}`)
    }
  }

  getPromoMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectGithubPromoRender(projectId)
    if (!record?.output) {
      throw new GithubPromoError('GITHUB_PROMO_STATE_NOT_FOUND', 'GitHub 宣传片成片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new GithubPromoError('GITHUB_PROMO_STATE_NOT_FOUND', 'GitHub 宣传片成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new GithubPromoError('GITHUB_PROMO_STATE_NOT_FOUND', 'GitHub 宣传片成片文件不存在')
    }
    const fileName = record.output.fileName || `github-promo-${record.state.aspectRatio.replace(':', 'x')}-${record.state.subtitleLanguage}.mp4`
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

  private persist(state: OpenMontageGithubPromoRenderState): void {
    this.repo.saveProjectGithubPromoRender(state.projectId, state)
  }

  private resolveVisuals(extraction: OpenMontageGithubPromoExtraction): Map<string, ResolvedVisual> {
    const map = new Map<string, ResolvedVisual>()
    const missing: string[] = []
    const changed: string[] = []
    for (const visual of extraction.visuals) {
      const record = this.assets.getById(visual.assetId)
      if (!record || record.deletedAt !== null) {
        missing.push(visual.name || visual.id)
        continue
      }
      const bytes = this.assets.readVerifiedContent(visual.assetId)
      if (!bytes) {
        missing.push(visual.name || visual.id)
        continue
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      if (sha256 !== visual.sha256) {
        changed.push(visual.name || visual.id)
        continue
      }
      map.set(visual.id, { visual, bytes, sha256 })
    }
    if (missing.length > 0 || changed.length > 0) {
      const parts: string[] = []
      if (missing.length > 0) parts.push(`缺失或已删除：${missing.join('、')}`)
      if (changed.length > 0) parts.push(`内容与导入时 SHA-256 不一致：${changed.join('、')}`)
      throw new GithubPromoError(
        'GITHUB_PROMO_VISUAL_MISSING',
        `宣传片真实素材校验失败（${parts.join('；')}）；请重新上传真实截图或真实录屏后导入`,
        { missing, changed },
      )
    }
    return map
  }

  private async renderPromo(input: {
    projectId: string
    extraction: OpenMontageGithubPromoExtraction
    aspectRatio: OpenMontageGithubPromoAspectRatio
    subtitleLanguage: OpenMontageGithubPromoSubtitleLanguage
    resolution: { width: number; height: number }
    projectRoot: string
    resolved: Map<string, ResolvedVisual>
  }): Promise<OpenMontageGithubPromoRenderOutput> {
    const { extraction, aspectRatio, subtitleLanguage, resolution, projectRoot, resolved } = input
    const { width, height } = resolution
    const aspectKey = aspectRatio === '16:9' ? '16x9' : '9x16'
    const outputDirRel = 'renders/github-promo'
    const scenes = extraction.script.scenes
    const totalDuration = Math.round(scenes.reduce((sum, scene) => sum + scene.durationSec, 0) * 1000) / 1000

    const assRel = `${outputDirRel}/promo-${aspectKey}-${subtitleLanguage}.ass`
    const assAbs = safeProjectFile(projectRoot, assRel)
    mkdirSync(dirname(assAbs), { recursive: true })
    writeAtomic(assAbs, buildAssFile({ width, height, extraction, aspectRatio, subtitleLanguage }))

    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']
    const filterParts: string[] = []
    const concatLabels: string[] = []
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index]
      const visual = resolved.get(scene.visualId)
      if (!visual) {
        throw new GithubPromoError('GITHUB_PROMO_VISUAL_MISSING', `场景 ${scene.id} 引用的真实素材 ${scene.visualId} 不存在`)
      }
      if (visual.visual.aiSimulatedUi !== false) {
        throw new GithubPromoError('GITHUB_PROMO_INVALID', `场景 ${scene.id} 引用的素材标记为 AI 模拟 UI，已拒绝渲染`)
      }
      const fileRel = `${outputDirRel}/inputs/${visual.visual.id}-${visual.sha256.slice(0, 16)}.${extensionForMime(visual.visual.mimeType, visual.visual.role)}`
      const fileAbs = safeProjectFile(projectRoot, fileRel)
      if (!existsSync(fileAbs)) {
        mkdirSync(dirname(fileAbs), { recursive: true })
        writeAtomic(fileAbs, visual.bytes)
      }
      if (visual.visual.role === 'screen_recording') {
        args.push('-stream_loop', '-1', '-t', scene.durationSec.toFixed(3), '-i', fileAbs)
      } else {
        args.push('-loop', '1', '-framerate', String(FPS), '-t', scene.durationSec.toFixed(3), '-i', fileAbs)
      }
      const label = `v${index}`
      filterParts.push(
        `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x14100c,setsar=1,fps=${FPS},trim=duration=${scene.durationSec.toFixed(3)},setpts=PTS-STARTPTS[${label}]`,
      )
      concatLabels.push(`[${label}]`)
    }
    const audioInputIndex = scenes.length
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
    const subtitleFilter = `subtitles=${assRel.replace(/\\/g, '/')}`
    filterParts.push(
      `${concatLabels.join('')}concat=n=${scenes.length}:v=1:a=0[vc]`,
      `[vc]${subtitleFilter},format=yuv420p[vout]`,
    )
    const outputRel = `${outputDirRel}/promo-${aspectKey}-${subtitleLanguage}.mp4`
    const outputAbs = safeProjectFile(projectRoot, outputRel)
    mkdirSync(dirname(outputAbs), { recursive: true })
    const tempRel = `${outputDirRel}/promo-${aspectKey}-${subtitleLanguage}-${randomUUID().slice(0, 8)}.tmp.mp4`
    const tempAbs = safeProjectFile(projectRoot, tempRel)
    args.push(
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-map', `${audioInputIndex}:a`,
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
      throw new GithubPromoError(
        'GITHUB_PROMO_RENDER_FAILED',
        `GitHub 宣传片合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    }
    const data = readFileSync(outputAbs)
    const probe = await this.probeMedia(outputAbs, projectRoot)
    if (!probe.width || !probe.height || !probe.hasAudio || !probe.videoCodec) {
      throw new GithubPromoError('GITHUB_PROMO_RENDER_FAILED', 'GitHub 宣传片探测失败：输出缺少有效视频或音频流')
    }
    const sourcesRel = `${outputDirRel}/promo-${aspectKey}-${subtitleLanguage}.sources.json`
    const sourcesAbs = safeProjectFile(projectRoot, sourcesRel)
    const screenshots = extraction.visuals.filter((item) => item.role === 'screenshot')
    const recordings = extraction.visuals.filter((item) => item.role === 'screen_recording')
    const createdAt = this.now().toISOString()
    const scenesWithSources = scenes.map((scene) => {
      const visual = resolved.get(scene.visualId)?.visual ?? extraction.visuals.find((item) => item.id === scene.visualId)
      return {
        id: scene.id,
        order: scene.order,
        kind: scene.kind,
        titleZh: scene.titleZh,
        titleEn: scene.titleEn,
        subtitleZh: scene.subtitleZh,
        subtitleEn: scene.subtitleEn,
        durationSec: scene.durationSec,
        sourceFeatureIds: scene.sourceFeatureIds,
        sourceQuote: scene.sourceQuote,
        sourceRef: scene.sourceRef,
        visual: visual
          ? {
              id: visual.id,
              role: visual.role,
              assetId: visual.assetId,
              name: visual.name,
              mimeType: visual.mimeType,
              sha256: visual.sha256,
              source: visual.source,
              caption: visual.caption,
              isRealScreenshot: visual.isRealScreenshot,
              isUserRecording: visual.isUserRecording,
              aiSimulatedUi: false,
            }
          : null,
      }
    })
    const sourcesDocument = {
      schemaVersion: '1.0',
      generatedAt: createdAt,
      repo: extraction.repo,
      projectTitle: extraction.projectTitle,
      projectTitleEn: extraction.projectTitleEn,
      projectVersion: extraction.projectVersion,
      license: extraction.license,
      readme: extraction.readme,
      featureSource: extraction.featureSource,
      features: extraction.features,
      visuals: extraction.visuals,
      scenes: scenesWithSources,
      output: {
        path: outputRel,
        aspectRatio,
        subtitleLanguage,
        width,
        height,
        fps: probe.fps,
        durationSeconds: Math.round(probe.duration * 1000) / 1000,
      },
      declarations: {
        visualPolicy: extraction.visualPolicy,
        realVisualsOnly: true,
        aiSimulatedUiUsed: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      },
    }
    writeAtomic(sourcesAbs, Buffer.from(JSON.stringify(sourcesDocument, null, 2) + '\n', 'utf8'))
    return {
      path: outputRel,
      fileName: `github-promo-${(extraction.repo.name || 'project').replace(/[^A-Za-z0-9._-]+/g, '-')}-${extraction.projectVersion}-${aspectKey}-${subtitleLanguage}.mp4`,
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
      aspectRatio,
      subtitleLanguage,
      sceneCount: scenes.length,
      featureCount: extraction.features.length,
      projectVersion: extraction.projectVersion,
      license: extraction.license.license,
      visualCount: extraction.visuals.length,
      screenshotCount: screenshots.length,
      recordingCount: recordings.length,
      realVisualsOnly: true,
      aiSimulatedUiUsed: false,
      subtitlesBurnedIn: true,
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
      throw new GithubPromoError('GITHUB_PROMO_RENDER_FAILED', `ffprobe 探测成片失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new GithubPromoError('GITHUB_PROMO_RENDER_FAILED', 'ffprobe 输出不是有效 JSON')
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
