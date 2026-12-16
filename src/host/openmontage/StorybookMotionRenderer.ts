import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, relative } from 'node:path'
import type {
  OpenMontageStorybookAudioRef,
  OpenMontageStorybookExtraction,
  OpenMontageStorybookMotionAttempt,
  OpenMontageStorybookMotionMode,
  OpenMontageStorybookMotionOutput,
  OpenMontageStorybookMotionPageState,
  OpenMontageStorybookMotionState,
  OpenMontageStorybookPage,
  OpenMontageStorybookVariant,
} from '../../shared/openmontage/storybookImport'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import {
  AssetToolError,
  LocalSapiAssetToolRunner,
  safeProjectFile,
  writeAtomic,
  type AssetToolRunner,
} from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export type StorybookMotionErrorCode =
  | 'STORYBOOK_MOTION_INVALID'
  | 'STORYBOOK_MOTION_PLAN_NOT_APPROVED'
  | 'STORYBOOK_PRIVATE_ASSET_CONSENT_REQUIRED'
  | 'STORYBOOK_PRIVATE_ASSET_REJECTED'
  | 'STORYBOOK_MOTION_IMAGE_MISSING'
  | 'STORYBOOK_MOTION_VARIANT_UNAVAILABLE'
  | 'STORYBOOK_MUSE_UNAVAILABLE'
  | 'STORYBOOK_MOTION_RENDER_FAILED'
  | 'STORYBOOK_MOTION_STATE_NOT_FOUND'

export class StorybookMotionError extends Error {
  constructor(
    readonly code: StorybookMotionErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'StorybookMotionError'
  }
}

export interface StorybookMotionOptions {
  localMotionAvailable: boolean
  localMotionReason: string | null
  museAvailable: boolean
  museReason: string | null
}

export interface RenderStorybookMotionRequest {
  projectId: string
  extraction: OpenMontageStorybookExtraction
  mode: OpenMontageStorybookMotionMode
  variant: OpenMontageStorybookVariant
  approved: boolean
  allowRemoteAssets: boolean
  maxRetries: number
  retryFailedOnly: boolean
}

export interface StorybookMotionRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  narrationRunner?: AssetToolRunner
  videoRunner?: AssetToolRunner | null
  museProvider?: string | null
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

interface ResolvedPageAsset {
  bytes: Buffer
  mimeType: string
  sha256: string
}

interface NarrationSegment {
  language: 'zh-CN' | 'en-US'
  title: string
  text: string
  label: string
}

interface RenderedLine {
  label: string
  wavRelativePath: string
  durationSec: number
}

interface PreparedNarration {
  lines: RenderedLine[]
  totalDurationSec: number
  gapsSec: number
  leadSec: number
  subtitleLines: number
  origin: 'existing-audio' | 'local-synthesis' | 'mixed'
}

const FPS = 30
const LEAD_SEC = 0.15
const GAP_SEC = 0.25
const MAX_RETRIES_CAP = 3
const MAX_PAGE_DURATION_SEC = 60
const MIN_PAGE_DURATION_SEC = 1.5

const VARIANT_LABEL: Record<OpenMontageStorybookVariant, string> = {
  'zh-CN': '中文',
  'en-US': '英文',
  bilingual: '双语',
}

export class StorybookMotionRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly narrationRunner: AssetToolRunner
  private readonly videoRunner: AssetToolRunner | null
  private readonly museProvider: string | null
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: StorybookMotionRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.narrationRunner = options.narrationRunner ?? new LocalSapiAssetToolRunner()
    this.videoRunner = options.videoRunner ?? null
    this.museProvider = options.museProvider ?? null
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.now = options.now ?? (() => new Date())
  }

  getMotionOptions(): StorybookMotionOptions {
    const museAvailable = Boolean(this.videoRunner && this.museProvider)
    return {
      localMotionAvailable: true,
      localMotionReason: null,
      museAvailable,
      museReason: museAvailable
        ? null
        : '未检测到已启用视频能力的 Muse2API 后端，无法使用图生视频；可使用本地页图动画方案。',
    }
  }

  computePlanHash(
    extraction: OpenMontageStorybookExtraction,
    mode: OpenMontageStorybookMotionMode,
    variant: OpenMontageStorybookVariant,
    maxRetries: number,
    allowRemoteAssets: boolean,
  ): string {
    return hashText(JSON.stringify({
      sourceProjectId: extraction.sourceProjectId,
      sourceRevision: extraction.sourceRevision,
      variant,
      pages: extraction.pages.map((page) => ({
        id: page.id,
        pageNo: page.pageNo,
        imageAssetId: page.imageAssetId,
        imageRevision: page.imageRevision,
        textRevision: page.textRevision,
        title: page.title,
        text: page.text,
        translation: page.translation,
        audio: page.audio,
        narrationZh: page.narrationZh,
        narrationEn: page.narrationEn,
        durationSec: page.durationSec,
        motion: page.motion,
        imageState: page.imageState,
      })),
      style: extraction.style,
      mode,
      maxRetries,
      allowRemoteAssets: mode === 'muse_image_to_video' ? allowRemoteAssets : false,
      aspectRatio: extraction.aspectRatio,
    }))
  }

  async render(request: RenderStorybookMotionRequest): Promise<OpenMontageStorybookMotionState> {
    const { projectId, extraction, mode, variant, approved, allowRemoteAssets, retryFailedOnly } = request
    if (mode !== 'local_page_motion' && mode !== 'muse_image_to_video') {
      throw new StorybookMotionError('STORYBOOK_MOTION_INVALID', '动画故事模式必须为 local_page_motion 或 muse_image_to_video')
    }
    if (variant !== 'zh-CN' && variant !== 'en-US' && variant !== 'bilingual') {
      throw new StorybookMotionError('STORYBOOK_MOTION_INVALID', '动画故事语言版本必须为 zh-CN、en-US 或 bilingual')
    }
    if (!approved) {
      throw new StorybookMotionError('STORYBOOK_MOTION_PLAN_NOT_APPROVED', '需要先确认动画故事方案（approvePlan: true）后才能开始渲染')
    }
    if (!extraction || !Array.isArray(extraction.pages) || extraction.pages.length === 0) {
      throw new StorybookMotionError('STORYBOOK_MOTION_INVALID', '童话书提取结果缺少可用页面，无法渲染动画故事')
    }
    if (variant === 'en-US' || variant === 'bilingual') {
      const missingPages = extraction.pages
        .filter((page) => page.translation.state !== 'available' || !page.narrationEn || !page.narrationEn.trim())
        .map((page) => page.pageNo)
      if (missingPages.length > 0) {
        throw new StorybookMotionError(
          'STORYBOOK_MOTION_VARIANT_UNAVAILABLE',
          `${VARIANT_LABEL[variant]}版本需要全部页面都有有效英文翻译，当前缺少第 ${missingPages.join('、')} 页`,
          { variant, missingPages },
        )
      }
    }
    if (variant === 'zh-CN' || variant === 'bilingual') {
      const emptyZh = extraction.pages.filter((page) => !page.narrationZh || !page.narrationZh.trim()).map((page) => page.pageNo)
      if (emptyZh.length > 0) {
        throw new StorybookMotionError(
          'STORYBOOK_MOTION_VARIANT_UNAVAILABLE',
          `中文内容缺失，无法朗读第 ${emptyZh.join('、')} 页`,
          { variant, missingPages: emptyZh },
        )
      }
    }
    if (mode === 'muse_image_to_video') {
      if (!allowRemoteAssets) {
        throw new StorybookMotionError(
          'STORYBOOK_PRIVATE_ASSET_CONSENT_REQUIRED',
          '童话书页图属于私有素材，图生视频会把页面图片发送到远端 Muse2API 服务，需要显式授权远端素材（allowRemoteAssets: true）；角色参考图不会外发',
        )
      }
      if (!this.videoRunner || !this.museProvider) {
        const options = this.getMotionOptions()
        throw new StorybookMotionError('STORYBOOK_MUSE_UNAVAILABLE', options.museReason ?? 'Muse2API 图生视频不可用')
      }
    }

    const maxRetries = Math.max(0, Math.min(MAX_RETRIES_CAP, Math.trunc(request.maxRetries)))
    const resolution = resolutionForStorybookAspect(extraction.aspectRatio)
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })

    const assetsByPage = this.resolvePageAssets(extraction)
    this.assertExistingAudioOwnership(extraction)
    const planHash = this.computePlanHash(extraction, mode, variant, maxRetries, allowRemoteAssets)
    const existing = this.repo.getProjectStorybookMotion(projectId)?.state ?? null
    const reuseFromExisting = retryFailedOnly && existing?.mode === mode && existing.variant === variant ? existing : null
    const modeProvider = mode === 'local_page_motion' ? 'local-page-motion' : (this.museProvider ?? 'muse2api')
    const initialPages: OpenMontageStorybookMotionPageState[] = extraction.pages.map((page) => {
      const inputHash = this.computePageInputHash(page, assetsByPage.get(page.id)!, extraction, mode, variant)
      const previous = reuseFromExisting?.pages.find((item) => item.pageId === page.id)
      if (previous && previous.inputHash === inputHash && previous.status === 'succeeded' && previous.outputPath) {
        try {
          const abs = safeProjectFile(projectRoot, previous.outputPath)
          if (existsSync(abs)) {
            return { ...previous, inputHash }
          }
        } catch {
          // fall through and rerender
        }
      }
      return {
        pageId: page.id,
        pageNo: page.pageNo,
        status: 'pending' as const,
        attempts: previous && previous.inputHash === inputHash ? previous.attempts.map((attempt) => ({ ...attempt })) : [],
        outputPath: null,
        durationSec: null,
        inputHash,
        provider: null,
        subtitleLines: 0,
        narrationSource: 'none' as const,
      }
    })
    let maxAttemptSeq = initialPages.reduce((max, item) => Math.max(max, ...item.attempts.map((a) => a.attempt), 0), 0)
    const state: OpenMontageStorybookMotionState = {
      projectId,
      mode,
      variant,
      status: 'rendering',
      approved: true,
      approvedAt: this.now().toISOString(),
      planHash,
      maxRetries,
      allowRemoteAssets: mode === 'muse_image_to_video' ? allowRemoteAssets : false,
      pages: initialPages,
      succeededPages: initialPages.filter((item) => item.status === 'succeeded').length,
      failedPages: 0,
      output: null,
      warnings: reuseFromExisting ? ['本次按失败页面重试执行，已复用通过的页面。'] : [],
      paidCalls: mode === 'muse_image_to_video' ? (reuseFromExisting?.paidCalls === true) : false,
      networkUsed: reuseFromExisting?.networkUsed === true,
      remoteCalls: reuseFromExisting?.remoteCalls ?? 0,
      privateAssetsExported: reuseFromExisting?.privateAssetsExported === true,
      createdAt: reuseFromExisting?.createdAt ?? this.now().toISOString(),
      updatedAt: this.now().toISOString(),
    }
    this.persist(state)

    for (let index = 0; index < extraction.pages.length; index += 1) {
      const page = extraction.pages[index]
      const pageState = state.pages[index]
      if (pageState.status === 'succeeded' && retryFailedOnly && pageState.outputPath) {
        continue
      }
      const asset = assetsByPage.get(page.id)!
      pageState.status = 'pending'
      pageState.outputPath = null
      pageState.durationSec = null
      pageState.provider = null
      pageState.subtitleLines = 0
      pageState.narrationSource = 'none'
      let succeeded = false
      for (let retry = 0; retry <= maxRetries; retry += 1) {
        maxAttemptSeq += 1
        const attemptNumber = maxAttemptSeq
        const startedAt = this.now().toISOString()
        try {
          const result = mode === 'local_page_motion'
            ? await this.renderLocalPage({ projectId, extraction, page, asset, variant, resolution, projectRoot })
            : await this.renderMusePage({ projectId, extraction, page, asset, variant, resolution, projectRoot })
          const finishedAt = this.now().toISOString()
          const attempt: OpenMontageStorybookMotionAttempt = {
            attempt: attemptNumber,
            status: 'succeeded',
            startedAt,
            finishedAt,
            error: null,
            outputPath: result.outputPath,
            durationSec: result.durationSec,
            provider: result.provider,
          }
          pageState.attempts.push(attempt)
          pageState.status = 'succeeded'
          pageState.outputPath = result.outputPath
          pageState.durationSec = result.durationSec
          pageState.provider = result.provider
          pageState.subtitleLines = result.subtitleLines
          pageState.narrationSource = result.narrationSource
          if (result.warnings.length > 0) state.warnings.push(...result.warnings)
          if (mode === 'muse_image_to_video') {
            state.remoteCalls += 1
            state.networkUsed = true
            state.paidCalls = true
            state.privateAssetsExported = true
          }
          succeeded = true
          break
        } catch (cause) {
          const finishedAt = this.now().toISOString()
          if (mode === 'muse_image_to_video') {
            state.remoteCalls += 1
            state.networkUsed = true
            state.paidCalls = true
            state.privateAssetsExported = true
          }
          const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '页面渲染失败'
          pageState.attempts.push({
            attempt: attemptNumber,
            status: 'failed',
            startedAt,
            finishedAt,
            error: message,
            outputPath: null,
            durationSec: null,
            provider: modeProvider,
          })
          const fatal = cause instanceof AssetToolError && (cause.billingUncertain || cause.authRevoked)
          if (fatal) {
            state.warnings.push(`第 ${page.pageNo} 页远端调用状态不确定或授权失效，已停止自动重试。`)
            break
          }
        } finally {
          this.persist(state)
        }
      }
      if (!succeeded) {
        pageState.status = 'failed'
      }
      state.succeededPages = state.pages.filter((item) => item.status === 'succeeded').length
      state.failedPages = state.pages.filter((item) => item.status === 'failed').length
      this.persist(state)
    }

    state.succeededPages = state.pages.filter((item) => item.status === 'succeeded').length
    state.failedPages = state.pages.filter((item) => item.status === 'failed').length
    if (state.failedPages === 0 && state.succeededPages === extraction.pages.length) {
      const output = await this.composeFinalOutput(projectId, projectRoot, extraction, state)
      state.output = output
      state.status = 'succeeded'
    } else {
      state.output = null
      state.status = state.succeededPages > 0 ? 'partial' : 'failed'
      state.warnings.push(`共 ${extraction.pages.length} 页，成功 ${state.succeededPages} 页，失败 ${state.failedPages} 页；全部成功后才能合成连续成片。`)
    }
    state.updatedAt = this.now().toISOString()
    this.persist(state)
    return state
  }

  getMotionMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectStorybookMotion(projectId)
    if (!record?.output) {
      throw new StorybookMotionError('STORYBOOK_MOTION_STATE_NOT_FOUND', '动画故事成片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new StorybookMotionError('STORYBOOK_MOTION_STATE_NOT_FOUND', '动画故事成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new StorybookMotionError('STORYBOOK_MOTION_STATE_NOT_FOUND', '动画故事成片文件不存在')
    }
    const fileName = record.output.fileName || `animated-storybook-${record.state.variant || 'zh-CN'}.mp4`
    return this.buildMediaResponse(readFileSync(abs), fileName, {
      rangeHeader: options.rangeHeader,
      attachment: options.download === true,
      head: options.head === true,
    })
  }

  private buildMediaResponse(
    bytes: Buffer,
    fileName: string,
    options: { rangeHeader?: string | null; attachment: boolean; head: boolean },
  ): DeliveryMediaResult {
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (options.attachment && selection.status !== 416) {
      const safeName = fileName.replace(/["\\\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    if (selection.status === 416) {
      const body = options.head ? Buffer.alloc(0) : Buffer.from(JSON.stringify({ error: '请求的字节范围无效', totalBytes: selection.total }), 'utf8')
      headers['Content-Length'] = String(body.length)
      return { status: 416, headers, body }
    }
    return { status: selection.status, headers, body: options.head ? Buffer.alloc(0) : selection.body }
  }

  private resolvePageAssets(extraction: OpenMontageStorybookExtraction): Map<string, ResolvedPageAsset> {
    const missing: number[] = []
    const rejected: number[] = []
    const map = new Map<string, ResolvedPageAsset>()
    for (const page of extraction.pages) {
      if (!page.imageAssetId) {
        missing.push(page.pageNo)
        continue
      }
      const assetRecord = this.assets.getById(page.imageAssetId)
      if (!assetRecord || assetRecord.deletedAt !== null || assetRecord.kind !== 'image') {
        missing.push(page.pageNo)
        continue
      }
      if (assetRecord.privateBookId !== extraction.sourceProjectId || assetRecord.privatePurpose !== 'illustration') {
        rejected.push(page.pageNo)
        continue
      }
      const bytes = this.assets.readVerifiedContent(page.imageAssetId)
      if (!bytes) {
        missing.push(page.pageNo)
        continue
      }
      map.set(page.id, {
        bytes,
        mimeType: page.mimeType || assetRecord.mimeType || 'image/png',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
    }
    if (rejected.length > 0) {
      throw new StorybookMotionError(
        'STORYBOOK_PRIVATE_ASSET_REJECTED',
        `第 ${rejected.join('、')} 页引用的图片不属于该童话书的私有插图素材，已拒绝读取和外发`,
        { pages: rejected },
      )
    }
    if (missing.length > 0) {
      throw new StorybookMotionError(
        'STORYBOOK_MOTION_IMAGE_MISSING',
        `第 ${missing.join('、')} 页缺少可用插图，请先补全页面插图后再渲染动画故事`,
        { pages: missing },
      )
    }
    return map
  }

  private assertExistingAudioOwnership(extraction: OpenMontageStorybookExtraction): void {
    const rejected: string[] = []
    for (const page of extraction.pages) {
      for (const ref of [page.audio.zh, page.audio.en]) {
        if (!ref || ref.state !== 'available' || !ref.assetId) continue
        const assetRecord = this.assets.getById(ref.assetId)
        if (!assetRecord || assetRecord.deletedAt !== null) continue
        if (assetRecord.privateBookId !== extraction.sourceProjectId || assetRecord.privatePurpose !== 'audio' || assetRecord.kind !== 'file') {
          rejected.push(`第 ${page.pageNo} 页 ${ref.language} 配音`)
        }
      }
    }
    if (rejected.length > 0) {
      throw new StorybookMotionError(
        'STORYBOOK_PRIVATE_ASSET_REJECTED',
        `${rejected.join('、')}引用的音频不属于该童话书的私有配音素材，已拒绝读取`,
        { assets: rejected },
      )
    }
  }

  private computePageInputHash(
    page: OpenMontageStorybookPage,
    asset: ResolvedPageAsset,
    extraction: OpenMontageStorybookExtraction,
    mode: OpenMontageStorybookMotionMode,
    variant: OpenMontageStorybookVariant,
  ): string {
    return hashText(JSON.stringify({
      mode,
      variant,
      aspectRatio: extraction.aspectRatio,
      pageNo: page.pageNo,
      title: page.title,
      text: page.text,
      visualBrief: page.visualBrief,
      scene: page.scene,
      composition: page.composition,
      translation: page.translation,
      audio: page.audio,
      narrationZh: page.narrationZh,
      narrationEn: page.narrationEn,
      durationSec: page.durationSec,
      motion: page.motion,
      imageSha256: asset.sha256,
      mimeType: asset.mimeType,
    })).slice(0, 24)
  }

  private persist(state: OpenMontageStorybookMotionState): void {
    state.updatedAt = this.now().toISOString()
    this.repo.saveProjectStorybookMotion(state.projectId, state)
  }

  private segmentsForPage(page: OpenMontageStorybookPage, variant: OpenMontageStorybookVariant): NarrationSegment[] {
    const zhSegment: NarrationSegment = {
      language: 'zh-CN',
      title: page.title,
      text: page.narrationZh,
      label: subtitleLabel(page.title, page.text, page.narrationZh),
    }
    const enTitle = page.translation.title
    const enBody = page.translation.text
    const enSegment: NarrationSegment = {
      language: 'en-US',
      title: enTitle,
      text: page.narrationEn || '',
      label: subtitleLabel(enTitle, enBody, page.narrationEn || ''),
    }
    if (variant === 'zh-CN') return [zhSegment]
    if (variant === 'en-US') return [enSegment]
    return [zhSegment, enSegment]
  }

  private async prepareNarration(input: {
    projectId: string
    extraction: OpenMontageStorybookExtraction
    page: OpenMontageStorybookPage
    variant: OpenMontageStorybookVariant
    projectRoot: string
    pageKey: string
    hash: string
    provider: string
    warnings: string[]
  }): Promise<PreparedNarration> {
    const { projectId, extraction, page, variant, projectRoot, pageKey, hash, provider, warnings } = input
    const segments = this.segmentsForPage(page, variant).filter((segment) => segment.text.trim().length > 0)
    if (segments.length === 0) {
      throw new Error(`第 ${page.pageNo} 页缺少可朗读的故事文本`)
    }
    const rendered: RenderedLine[] = []
    let existingCount = 0
    let synthesizedCount = 0
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i]
      const audioRef: OpenMontageStorybookAudioRef | null = segment.language === 'zh-CN' ? page.audio.zh : page.audio.en
      const line = await this.resolveSegmentAudio({
        projectId,
        page,
        audioRef,
        segment,
        projectRoot,
        pageKey,
        hash,
        index: i,
        provider,
        warnings,
      })
      if (line.origin === 'existing-audio') existingCount += 1
      else synthesizedCount += 1
      rendered.push({ label: segment.label, wavRelativePath: line.wavRelativePath, durationSec: line.durationSec })
    }
    const gapsSec = GAP_SEC
    const totalDurationSec = LEAD_SEC + rendered.reduce((sum, line) => sum + line.durationSec + gapsSec, 0)
    const origin: PreparedNarration['origin'] = existingCount > 0 && synthesizedCount > 0
      ? 'mixed'
      : existingCount > 0
        ? 'existing-audio'
        : 'local-synthesis'
    return { lines: rendered, totalDurationSec, gapsSec, leadSec: LEAD_SEC, subtitleLines: segments.length, origin }
  }

  private async resolveSegmentAudio(input: {
    projectId: string
    page: OpenMontageStorybookPage
    audioRef: OpenMontageStorybookAudioRef | null
    segment: NarrationSegment
    projectRoot: string
    pageKey: string
    hash: string
    index: number
    provider: string
    warnings: string[]
  }): Promise<{ wavRelativePath: string; durationSec: number; origin: 'existing-audio' | 'local-synthesis' }> {
    const { projectId, page, audioRef, segment, projectRoot, pageKey, hash, index, provider, warnings } = input
    const langTag = segment.language === 'zh-CN' ? 'zh' : 'en'
    if (audioRef && audioRef.state === 'available' && audioRef.assetId) {
      const assetRecord = this.assets.getById(audioRef.assetId)
      const bytes = assetRecord && assetRecord.deletedAt === null ? this.assets.readVerifiedContent(audioRef.assetId) : null
      if (assetRecord && bytes) {
        const ext = extensionForAudioMime(assetRecord.mimeType, assetRecord.name)
        const existingRel = `renders/storybook-motion/audio/${pageKey}-${hash}-${langTag}-existing.${ext}`
        const existingAbs = this.prepareProjectFile(projectRoot, existingRel)
        writeAtomic(existingAbs, bytes)
        let durationSec = await this.probeDurationSec(existingAbs, projectRoot).catch(() => 0)
        if (!(durationSec > 0)) durationSec = parseWavDurationSec(bytes)
        if (!(durationSec > 0) && audioRef.durationMs && audioRef.durationMs > 0) durationSec = audioRef.durationMs / 1000
        if (durationSec > 0) {
          return { wavRelativePath: existingRel, durationSec, origin: 'existing-audio' }
        }
      }
      warnings.push(`第 ${page.pageNo} 页已有${segment.language === 'zh-CN' ? '中文' : '英文'}配音素材不可用，已改用本地语音合成。`)
    }
    const wavRel = `renders/storybook-motion/audio/${pageKey}-${hash}-${langTag}-${index + 1}.wav`
    const result = await this.narrationRunner.execute({
      projectId,
      projectRoot,
      toolName: 'tts_selector',
      provider,
      assetType: 'audio',
      description: `童话书第 ${page.pageNo} 页 ${segment.language} 旁白`,
      inputs: { text: segment.text, language: segment.language, pace: 'measured' },
      outputPath: wavRel,
      assetId: `storybook-${pageKey}-${hash}-${langTag}-${index + 1}`,
    })
    const outputRel = typeof result.outputPath === 'string' && result.outputPath.trim() ? result.outputPath.trim() : wavRel
    const abs = safeProjectFile(projectRoot, outputRel)
    if (!existsSync(abs)) throw new Error(`第 ${page.pageNo} 页${segment.language === 'zh-CN' ? '中文' : '英文'}旁白未生成音频文件：${outputRel}`)
    const durationSec = typeof result.durationSeconds === 'number' && Number.isFinite(result.durationSeconds) && result.durationSeconds > 0
      ? result.durationSeconds
      : parseWavDurationSec(readFileSync(abs))
    if (!(durationSec > 0)) throw new Error(`第 ${page.pageNo} 页旁白语音时长无效：${outputRel}`)
    return { wavRelativePath: outputRel, durationSec, origin: 'local-synthesis' }
  }

  private async renderLocalPage(input: {
    projectId: string
    extraction: OpenMontageStorybookExtraction
    page: OpenMontageStorybookPage
    asset: ResolvedPageAsset
    variant: OpenMontageStorybookVariant
    resolution: { width: number; height: number }
    projectRoot: string
  }): Promise<{ outputPath: string; durationSec: number; provider: string; subtitleLines: number; narrationSource: OpenMontageStorybookMotionPageState['narrationSource']; warnings: string[] }> {
    const { projectId, extraction, page, asset, variant, resolution, projectRoot } = input
    const pageKey = safePageKey(page)
    const hash = this.computePageInputHash(page, asset, extraction, 'local_page_motion', variant).slice(0, 10)
    const imageRel = `renders/storybook-motion/inputs/${pageKey}-${variant}-${hash}.${extensionForImageMime(asset.mimeType)}`
    const imageAbs = this.prepareProjectFile(projectRoot, imageRel)
    writeAtomic(imageAbs, asset.bytes)
    const warnings: string[] = []
    const narration = await this.prepareNarration({
      projectId, extraction, page, variant, projectRoot, pageKey, hash, provider: 'local-page-motion', warnings,
    })
    const duration = computePageDuration(narration, page.durationSec)
    const assRel = `renders/storybook-motion/pages/${pageKey}-${variant}-${hash}.ass`
    this.writeAssFile(projectRoot, assRel, { width: resolution.width, height: resolution.height, narration, duration })
    const outputRel = `renders/storybook-motion/pages/${pageKey}-${variant}-${hash}.mp4`
    const outputAbs = this.prepareProjectFile(projectRoot, outputRel)
    const tempRel = outputRel.replace(/\.mp4$/, `.tmp-${randomUUID().slice(0, 8)}.mp4`)
    const tempAbs = this.prepareProjectFile(projectRoot, tempRel)
    const frames = Math.max(2, Math.round(duration * FPS))
    const den = Math.max(1, frames - 1)
    const motion = page.motion
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']
    args.push('-i', imageAbs)
    for (const line of narration.lines) args.push('-i', safeProjectFile(projectRoot, line.wavRelativePath))
    const vf = [
      `scale=${resolution.width * 2}:${resolution.height * 2}:force_original_aspect_ratio=increase`,
      `crop=${resolution.width * 2}:${resolution.height * 2}`,
      `zoompan=z='${clampNumber(motion.zoomFrom, 1, 3)}+(${clampNumber(motion.zoomTo, 1, 3)}-${clampNumber(motion.zoomFrom, 1, 3)})*on/${den}':x='(iw-iw/zoom)*(${clampNumber(motion.panFromX, 0, 1)}+(${clampNumber(motion.panToX, 0, 1)}-${clampNumber(motion.panFromX, 0, 1)})*on/${den})':y='(ih-ih/zoom)*(${clampNumber(motion.panFromY, 0, 1)}+(${clampNumber(motion.panToY, 0, 1)}-${clampNumber(motion.panFromY, 0, 1)})*on/${den})':d=${frames}:s=${resolution.width}x${resolution.height}:fps=${FPS}`,
      `subtitles=${assRel}`,
      'format=yuv420p',
    ].join(',')
    const { filterComplex, audioLabel } = buildAudioFilter(narration, duration, 1)
    const filter = `[0:v]${vf}[vout];${filterComplex}`
    args.push('-filter_complex', filter, '-map', '[vout]', '-map', `[${audioLabel}]`)
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', duration.toFixed(3), '-movflags', '+faststart', '-frames:v', String(frames), tempAbs,
    )
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 240_000)
      rmSync(outputAbs, { force: true })
      renameSync(tempAbs, outputAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new Error(`页图动画第 ${page.pageNo} 页渲染失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    return {
      outputPath: outputRel,
      durationSec: Math.round((frames / FPS) * 1000) / 1000,
      provider: 'local-page-motion',
      subtitleLines: narration.subtitleLines,
      narrationSource: narration.origin,
      warnings,
    }
  }

  private async renderMusePage(input: {
    projectId: string
    extraction: OpenMontageStorybookExtraction
    page: OpenMontageStorybookPage
    asset: ResolvedPageAsset
    variant: OpenMontageStorybookVariant
    resolution: { width: number; height: number }
    projectRoot: string
  }): Promise<{ outputPath: string; durationSec: number; provider: string; subtitleLines: number; narrationSource: OpenMontageStorybookMotionPageState['narrationSource']; warnings: string[] }> {
    const { projectId, extraction, page, asset, variant, resolution, projectRoot } = input
    if (!this.videoRunner || !this.museProvider) {
      throw new StorybookMotionError('STORYBOOK_MUSE_UNAVAILABLE', 'Muse2API 视频运行器不可用')
    }
    const pageKey = safePageKey(page)
    const hash = this.computePageInputHash(page, asset, extraction, 'muse_image_to_video', variant).slice(0, 10)
    const prompt = buildMusePagePrompt(extraction, page)
    // 仅发送已授权的页面插图；角色参考图与私有配音永不随远端请求外发。
    const dataUrl = `data:${normalizeImageMime(asset.mimeType)};base64,${asset.bytes.toString('base64')}`
    const rawRel = `renders/storybook-motion/muse/${pageKey}-${variant}-${hash}.mp4`
    const result = await this.videoRunner.execute({
      projectId,
      projectRoot,
      toolName: 'video_selector',
      provider: this.museProvider,
      assetType: 'video',
      description: prompt,
      inputs: {
        prompt,
        operation: 'image_to_video',
        reference_images: [dataUrl],
        duration: Math.max(1, Math.min(10, Math.round(page.durationSec || 5))),
        aspect_ratio: extraction.aspectRatio === '1:1' ? '1:1' : '9:16',
      },
      outputPath: rawRel,
      assetId: `storybook-${pageKey}-${variant}-${hash}`,
      targetResolution: resolution,
    })
    const rawResultRel = typeof result.outputPath === 'string' && result.outputPath.trim() ? result.outputPath.trim() : rawRel
    const rawResultAbs = safeProjectFile(projectRoot, rawResultRel)
    if (!existsSync(rawResultAbs)) {
      throw new Error(`Muse 图生视频未产出页面视频文件：${rawResultRel}`)
    }
    const warnings: string[] = []
    const narration = await this.prepareNarration({
      projectId, extraction, page, variant, projectRoot, pageKey, hash, provider: this.museProvider, warnings,
    })
    const duration = computePageDuration(narration, page.durationSec)
    const assRel = `renders/storybook-motion/pages/${pageKey}-${variant}-${hash}-muse.ass`
    this.writeAssFile(projectRoot, assRel, { width: resolution.width, height: resolution.height, narration, duration })
    const outputRel = `renders/storybook-motion/pages/${pageKey}-${variant}-${hash}-muse.mp4`
    const outputAbs = this.prepareProjectFile(projectRoot, outputRel)
    const tempRel = outputRel.replace(/\.mp4$/, `.tmp-${randomUUID().slice(0, 8)}.mp4`)
    const tempAbs = this.prepareProjectFile(projectRoot, tempRel)
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']
    args.push('-stream_loop', '-1', '-i', rawResultAbs)
    for (const line of narration.lines) args.push('-i', safeProjectFile(projectRoot, line.wavRelativePath))
    const vf = [
      `scale=${resolution.width}:${resolution.height}:force_original_aspect_ratio=decrease`,
      `pad=${resolution.width}:${resolution.height}:(ow-iw)/2:(oh-ih)/2:color=0x14100c`,
      `fps=${FPS}`,
      `subtitles=${assRel}`,
      'format=yuv420p',
    ].join(',')
    const { filterComplex, audioLabel } = buildAudioFilter(narration, duration, 1)
    const filter = `[0:v]${vf}[vout];${filterComplex}`
    args.push('-filter_complex', filter, '-map', '[vout]', '-map', `[${audioLabel}]`)
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', duration.toFixed(3), '-movflags', '+faststart', tempAbs,
    )
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 300_000)
      rmSync(outputAbs, { force: true })
      renameSync(tempAbs, outputAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new Error(`图生视频第 ${page.pageNo} 页合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const finalDuration = await this.probeDurationSec(outputAbs, projectRoot).catch(() => duration)
    return {
      outputPath: outputRel,
      durationSec: Math.round(finalDuration * 1000) / 1000,
      provider: result.provider || this.museProvider,
      subtitleLines: narration.subtitleLines,
      narrationSource: narration.origin,
      warnings,
    }
  }

  private writeAssFile(
    projectRoot: string,
    relativePath: string,
    input: { width: number; height: number; narration: PreparedNarration; duration: number },
  ): void {
    const fontSize = Math.max(24, Math.round(Math.min(input.width, input.height) * 0.045))
    const marginV = Math.max(28, Math.round(input.height * 0.075))
    const outline = Math.max(2, Math.round(fontSize * 0.08))
    const lines: string[] = [
      '[Script Info]',
      'ScriptType: v4.00+',
      `PlayResX: ${input.width}`,
      `PlayResY: ${input.height}`,
      'WrapStyle: 0',
      'ScaledBorderAndShadow: yes',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      `Style: Default,Microsoft YaHei,${fontSize},&H00FFFFFF,&H000000FF,&H00202020,&H80000000,0,0,0,0,100,100,0,0,1,${outline},0,2,40,40,${marginV},1`,
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ]
    let cursor = input.narration.leadSec
    for (const line of input.narration.lines) {
      const start = cursor
      const end = Math.min(input.duration, start + line.durationSec + Math.min(0.12, input.narration.gapsSec / 2))
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(Math.max(end, start + 0.2))},Default,,0,0,0,,${escapeAssText(line.label)}`)
      cursor = start + line.durationSec + input.narration.gapsSec
    }
    const target = safeProjectFile(projectRoot, relativePath)
    writeAtomic(target, Buffer.from(lines.join('\n') + '\n', 'utf8'))
  }

  private async composeFinalOutput(
    projectId: string,
    projectRoot: string,
    extraction: OpenMontageStorybookExtraction,
    state: OpenMontageStorybookMotionState,
  ): Promise<OpenMontageStorybookMotionOutput> {
    const listRel = `renders/storybook-motion/concat-${randomUUID().slice(0, 8)}.txt`
    const listAbs = this.prepareProjectFile(projectRoot, listRel)
    const entries = state.pages.map((page) => {
      if (!page.outputPath) throw new Error(`第 ${page.pageNo} 页缺少输出路径`)
      const pageAbs = safeProjectFile(projectRoot, page.outputPath)
      const rel = relative(dirname(listAbs), pageAbs).replace(/\\/g, '/')
      return `file '${rel.replace(/'/g, "'\\''")}'`
    })
    writeAtomic(listAbs, Buffer.from(entries.join('\n') + '\n', 'utf8'))
    const finalRel = `renders/storybook-motion/story-${state.variant}.mp4`
    const tempRel = `renders/storybook-motion/final-${randomUUID().slice(0, 8)}.tmp.mp4`
    const tempAbs = this.prepareProjectFile(projectRoot, tempRel)
    try {
      await runProcess(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-f', 'concat', '-safe', '0', '-i', listRel,
        '-c', 'copy', '-movflags', '+faststart', tempAbs,
      ], projectRoot, 180_000)
      const finalAbs = this.prepareProjectFile(projectRoot, finalRel)
      rmSync(finalAbs, { force: true })
      renameSync(tempAbs, finalAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new StorybookMotionError(
        'STORYBOOK_MOTION_RENDER_FAILED',
        `合成连续动画故事失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    } finally {
      try { rmSync(listAbs, { force: true }) } catch { /* best effort */ }
    }
    const finalAbs = safeProjectFile(projectRoot, finalRel)
    const data = readFileSync(finalAbs)
    const probe = await this.probeMedia(finalAbs, projectRoot)
    if (!probe.width || !probe.height) {
      throw new StorybookMotionError('STORYBOOK_MOTION_RENDER_FAILED', '动画故事成片探测失败：输出不包含有效视频流')
    }
    return {
      path: finalRel,
      fileName: `animated-storybook-${state.variant}.mp4`,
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
      pageCount: extraction.pages.length,
      variant: state.variant,
      createdAt: this.now().toISOString(),
    }
  }

  private async probeDurationSec(absPath: string, cwd: string): Promise<number> {
    return (await this.probeMedia(absPath, cwd)).duration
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
      throw new Error(`ffprobe 探测成片失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new Error('ffprobe 输出不是有效 JSON')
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

  private prepareProjectFile(projectRoot: string, relativePath: string): string {
    const abs = safeProjectFile(projectRoot, relativePath)
    mkdirSync(dirname(abs), { recursive: true })
    return abs
  }
}

function subtitleLabel(title: string, body: string, spokenFallback: string): string {
  const cleanTitle = title.trim()
  const cleanBody = body.trim()
  if (cleanTitle && cleanBody && cleanTitle !== cleanBody) return `${cleanTitle}：${cleanBody}`
  return cleanBody || cleanTitle || spokenFallback.trim()
}

function buildAudioFilter(narration: PreparedNarration, duration: number, firstAudioInputIndex: number): { filterComplex: string; audioLabel: string } {
  const parts: string[] = []
  const labels: string[] = []
  narration.lines.forEach((line, index) => {
    const inputIndex = firstAudioInputIndex + index
    const label = `a${index}`
    parts.push(`[${inputIndex}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=pad_dur=${narration.gapsSec.toFixed(3)}[${label}]`)
    labels.push(`[${label}]`)
  })
  if (labels.length === 1) {
    parts.push(`${labels[0]}adelay=${Math.round(narration.leadSec * 1000)}:all=1,apad=whole_dur=${duration.toFixed(3)},atrim=0:${duration.toFixed(3)}[aout]`)
  } else {
    parts.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1,adelay=${Math.round(narration.leadSec * 1000)}:all=1,apad=whole_dur=${duration.toFixed(3)},atrim=0:${duration.toFixed(3)}[aout]`)
  }
  return { filterComplex: parts.join(';'), audioLabel: 'aout' }
}

function computePageDuration(narration: PreparedNarration, requestedSec: number): number {
  const audioDuration = narration.totalDurationSec + 0.15
  const base = Math.max(Number.isFinite(requestedSec) && requestedSec > 0 ? requestedSec : 3, audioDuration)
  const clamped = Math.max(MIN_PAGE_DURATION_SEC, Math.min(MAX_PAGE_DURATION_SEC, base))
  const frames = Math.max(2, Math.round(clamped * FPS))
  return frames / FPS
}

function resolutionForStorybookAspect(aspectRatio: string): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9': return { width: 1280, height: 720 }
    case '9:16': return { width: 720, height: 1280 }
    case '1:1': return { width: 720, height: 720 }
    case '4:5': return { width: 720, height: 900 }
    case '3:4': return { width: 720, height: 960 }
    case '4:3': return { width: 960, height: 720 }
    default: return { width: 720, height: 900 }
  }
}

function safePageKey(page: OpenMontageStorybookPage): string {
  const raw = page.id || `page-${page.pageNo}`
  return raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || `page-${page.pageNo}`
}

function extensionForImageMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase()
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  return 'png'
}

function extensionForAudioMime(mimeType: string, name: string): string {
  const normalized = `${mimeType.toLowerCase()} ${name.toLowerCase()}`
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'mp3'
  if (normalized.includes('ogg')) return 'ogg'
  if (normalized.includes('mp4') || normalized.includes('m4a')) return 'm4a'
  if (normalized.includes('wav')) return 'wav'
  return 'wav'
}

function normalizeImageMime(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase()
  if (/^image\/(?:png|jpe?g|webp)$/.test(normalized)) return normalized
  return 'image/png'
}

function buildMusePagePrompt(extraction: OpenMontageStorybookExtraction, page: OpenMontageStorybookPage): string {
  const styleParts = [
    extraction.style?.style ? `画风：${extraction.style.style}` : '',
    extraction.style?.palette ? `配色：${extraction.style.palette}` : '',
    extraction.style?.continuityRules ? `连贯性要求：${extraction.style.continuityRules.slice(0, 300)}` : '',
  ].filter(Boolean).join('；')
  const characters = page.characterNames.length > 0 ? `出场角色：${page.characterNames.join('、')}（保持页面中已绘制的角色形象与服饰一致）` : ''
  const story = page.text ? `故事文本：${page.text.slice(0, 600)}` : ''
  return [
    `将童话书第 ${page.pageNo} 页插图转换为温和的动画故事画面，保持原有角色外形、配色与绘本画风一致，镜头轻柔推进并带有细微动效，不新增角色或文字，不破坏原有构图。`,
    page.title ? `页面标题：${page.title}` : '',
    page.visualBrief ? `画面描述：${page.visualBrief.slice(0, 500)}` : '',
    page.scene ? `场景：${page.scene.slice(0, 300)}` : '',
    page.composition ? `构图：${page.composition.slice(0, 300)}` : '',
    characters,
    styleParts,
    story,
  ].filter(Boolean).join('\n')
}

function parseWavDurationSec(data: Buffer): number {
  if (data.length < 44 || data.toString('ascii', 0, 4) !== 'RIFF') return 0
  let offset = 12
  let byteRate = 0
  let dataSize = 0
  while (offset + 8 <= data.length) {
    const id = data.toString('ascii', offset, offset + 4)
    const size = data.readUInt32LE(offset + 4)
    if (id === 'fmt ' && offset + 16 <= data.length) {
      byteRate = data.readUInt32LE(offset + 16)
    } else if (id === 'data') {
      dataSize = Math.min(size, data.length - offset - 8)
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (byteRate <= 0 || dataSize <= 0) return 0
  return dataSize / byteRate
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const centis = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100))
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/[{}]/g, (char) => (char === '{' ? '｛' : '｝'))
    .replace(/\r?\n/g, '\\N')
    .slice(0, 500)
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, value))
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex')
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
