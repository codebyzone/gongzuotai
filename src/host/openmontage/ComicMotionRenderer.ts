import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, relative } from 'node:path'
import type {
  OpenMontageComicExtraction,
  OpenMontageComicMotionAttempt,
  OpenMontageComicMotionMode,
  OpenMontageComicMotionOutput,
  OpenMontageComicMotionShotState,
  OpenMontageComicMotionState,
  OpenMontageComicShot,
} from '../../shared/openmontage/comicImport'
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

export type ComicMotionErrorCode =
  | 'COMIC_MOTION_INVALID'
  | 'COMIC_MOTION_PLAN_NOT_APPROVED'
  | 'COMIC_REMOTE_ASSET_CONSENT_REQUIRED'
  | 'COMIC_MOTION_IMAGE_MISSING'
  | 'COMIC_MUSE_UNAVAILABLE'
  | 'COMIC_MOTION_RENDER_FAILED'
  | 'COMIC_MOTION_STATE_NOT_FOUND'

export class ComicMotionError extends Error {
  constructor(
    readonly code: ComicMotionErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ComicMotionError'
  }
}

export interface ComicMotionOptions {
  staticMotionAvailable: boolean
  staticMotionReason: string | null
  museAvailable: boolean
  museReason: string | null
}

export interface RenderComicMotionRequest {
  projectId: string
  extraction: OpenMontageComicExtraction
  mode: OpenMontageComicMotionMode
  approved: boolean
  allowRemoteAssets: boolean
  maxRetries: number
  retryFailedOnly: boolean
}

export interface ComicMotionRendererOptions {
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

interface ResolvedShotAsset {
  bytes: Buffer
  mimeType: string
  sha256: string
}

interface RenderedLine {
  speakerName: string
  text: string
  wavRelativePath: string
  durationSec: number
}

interface PreparedNarration {
  lines: RenderedLine[]
  totalDurationSec: number
  gapsSec: number
  leadSec: number
}

const FPS = 30
const LEAD_SEC = 0.15
const GAP_SEC = 0.25
const MAX_RETRIES_CAP = 3
const MAX_SHOT_DURATION_SEC = 15
const MIN_SHOT_DURATION_SEC = 1.5

export class ComicMotionRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly narrationRunner: AssetToolRunner
  private readonly videoRunner: AssetToolRunner | null
  private readonly museProvider: string | null
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: ComicMotionRendererOptions) {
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

  getMotionOptions(): ComicMotionOptions {
    const museAvailable = Boolean(this.videoRunner && this.museProvider)
    return {
      staticMotionAvailable: true,
      staticMotionReason: null,
      museAvailable,
      museReason: museAvailable
        ? null
        : '未检测到已启用视频能力的 Muse2API 后端，无法使用图生视频；可使用本地静图动画方案。',
    }
  }

  computePlanHash(extraction: OpenMontageComicExtraction, mode: OpenMontageComicMotionMode, maxRetries: number, allowRemoteAssets: boolean): string {
    return hashText(JSON.stringify({
      sourceProjectId: extraction.sourceProjectId,
      sourceRevision: extraction.sourceRevision,
      shots: extraction.shots.map((shot) => ({
        id: shot.id,
        panelIndex: shot.panelIndex,
        assetId: shot.assetId,
        scene: shot.scene,
        caption: shot.caption,
        dialogues: shot.dialogues,
        narrationText: shot.narrationText,
        durationSec: shot.durationSec,
        motion: shot.motion,
        imageState: shot.imageState,
      })),
      mode,
      maxRetries,
      allowRemoteAssets: mode === 'muse_image_to_video' ? allowRemoteAssets : false,
      aspectRatio: extraction.aspectRatio,
    }))
  }

  async render(request: RenderComicMotionRequest): Promise<OpenMontageComicMotionState> {
    const { projectId, extraction, mode, approved, allowRemoteAssets, retryFailedOnly } = request
    if (mode !== 'static_motion' && mode !== 'muse_image_to_video') {
      throw new ComicMotionError('COMIC_MOTION_INVALID', '动态漫画模式必须为 static_motion 或 muse_image_to_video')
    }
    if (!approved) {
      throw new ComicMotionError('COMIC_MOTION_PLAN_NOT_APPROVED', '需要先确认动态漫画方案（approvePlan: true）后才能开始渲染')
    }
    if (!extraction || !Array.isArray(extraction.shots) || extraction.shots.length === 0) {
      throw new ComicMotionError('COMIC_MOTION_INVALID', '漫画提取结果缺少可用镜头，无法渲染动态漫画')
    }
    if (mode === 'muse_image_to_video') {
      if (!allowRemoteAssets) {
        throw new ComicMotionError(
          'COMIC_REMOTE_ASSET_CONSENT_REQUIRED',
          '图生视频会把漫画页面图片发送到远端 Muse2API 服务，需要显式允许远端素材（allowRemoteAssets: true）',
        )
      }
      if (!this.videoRunner || !this.museProvider) {
        const options = this.getMotionOptions()
        throw new ComicMotionError('COMIC_MUSE_UNAVAILABLE', options.museReason ?? 'Muse2API 图生视频不可用')
      }
    }
    const maxRetries = Math.max(0, Math.min(MAX_RETRIES_CAP, Math.trunc(request.maxRetries)))
    const resolution = resolutionForAspect(extraction.aspectRatio)
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })

    const assetsByShot = this.resolveShotAssets(extraction)
    const planHash = this.computePlanHash(extraction, mode, maxRetries, allowRemoteAssets)
    const existing = this.repo.getProjectComicMotion(projectId)?.state ?? null
    const reuseFromExisting = retryFailedOnly && existing?.mode === mode ? existing : null
    const modeProvider = mode === 'static_motion' ? 'local-static-motion' : (this.museProvider ?? 'muse2api')
    const initialShots = extraction.shots.map((shot) => {
      const inputHash = this.computeShotInputHash(shot, assetsByShot.get(shot.id)!, extraction, mode)
      const previous = reuseFromExisting?.shots.find((item) => item.shotId === shot.id)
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
        shotId: shot.id,
        panelIndex: shot.panelIndex,
        status: 'pending' as const,
        attempts: [],
        outputPath: null,
        durationSec: null,
        inputHash,
        provider: null,
        dialogueLines: shot.dialogues.length,
      }
    })
    let maxAttemptSeq = initialShots.reduce((max, item) => Math.max(max, ...item.attempts.map((a) => a.attempt), 0), 0)
    const state: OpenMontageComicMotionState = {
      projectId,
      mode,
      status: 'rendering',
      approved: true,
      approvedAt: this.now().toISOString(),
      planHash,
      maxRetries,
      allowRemoteAssets: mode === 'muse_image_to_video' ? allowRemoteAssets : false,
      shots: initialShots,
      succeededShots: initialShots.filter((item) => item.status === 'succeeded').length,
      failedShots: 0,
      output: null,
      warnings: reuseFromExisting ? ['本次按失败单镜头重试执行，已复用通过的镜头。'] : [],
      paidCalls: mode === 'muse_image_to_video' ? (reuseFromExisting?.paidCalls === true) : false,
      networkUsed: reuseFromExisting?.networkUsed === true,
      remoteCalls: reuseFromExisting?.remoteCalls ?? 0,
      createdAt: reuseFromExisting?.createdAt ?? this.now().toISOString(),
      updatedAt: this.now().toISOString(),
    }
    this.persist(state)

    for (let index = 0; index < extraction.shots.length; index += 1) {
      const shot = extraction.shots[index]
      const shotState = state.shots[index]
      if (shotState.status === 'succeeded' && retryFailedOnly && shotState.outputPath) {
        continue
      }
      const asset = assetsByShot.get(shot.id)!
      shotState.status = 'pending'
      shotState.outputPath = null
      shotState.durationSec = null
      shotState.provider = null
      let succeeded = false
      for (let retry = 0; retry <= maxRetries; retry += 1) {
        maxAttemptSeq += 1
        const attemptNumber = maxAttemptSeq
        const startedAt = this.now().toISOString()
        try {
          const result = mode === 'static_motion'
            ? await this.renderStaticShot({ projectId, extraction, shot, asset, resolution, projectRoot })
            : await this.renderMuseShot({ projectId, extraction, shot, asset, resolution, projectRoot })
          const finishedAt = this.now().toISOString()
          const attempt: OpenMontageComicMotionAttempt = {
            attempt: attemptNumber,
            status: 'succeeded',
            startedAt,
            finishedAt,
            error: null,
            outputPath: result.outputPath,
            durationSec: result.durationSec,
            provider: result.provider,
          }
          shotState.attempts.push(attempt)
          shotState.status = 'succeeded'
          shotState.outputPath = result.outputPath
          shotState.durationSec = result.durationSec
          shotState.provider = result.provider
          if (mode === 'muse_image_to_video') {
            state.remoteCalls += 1
            state.networkUsed = true
            state.paidCalls = true
          }
          succeeded = true
          break
        } catch (cause) {
          const finishedAt = this.now().toISOString()
          if (mode === 'muse_image_to_video') {
            state.remoteCalls += 1
            state.networkUsed = true
            state.paidCalls = true
          }
          const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '镜头渲染失败'
          shotState.attempts.push({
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
            state.warnings.push(`镜头 ${shot.id} 远端调用状态不确定或授权失效，已停止自动重试。`)
            break
          }
        } finally {
          this.persist(state)
        }
      }
      if (!succeeded) {
        shotState.status = 'failed'
      }
      state.succeededShots = state.shots.filter((item) => item.status === 'succeeded').length
      state.failedShots = state.shots.filter((item) => item.status === 'failed').length
      this.persist(state)
    }

    state.succeededShots = state.shots.filter((item) => item.status === 'succeeded').length
    state.failedShots = state.shots.filter((item) => item.status === 'failed').length
    if (state.failedShots === 0 && state.succeededShots === extraction.shots.length) {
      const output = await this.composeFinalOutput(projectId, projectRoot, extraction, state)
      state.output = output
      state.status = 'succeeded'
    } else {
      state.output = null
      state.status = state.succeededShots > 0 ? 'partial' : 'failed'
      state.warnings.push(`共 ${extraction.shots.length} 个镜头，成功 ${state.succeededShots} 个，失败 ${state.failedShots} 个；全部成功后才能合成连续成片。`)
    }
    state.updatedAt = this.now().toISOString()
    this.persist(state)
    return state
  }

  getMotionMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectComicMotion(projectId)
    if (!record?.output) {
      throw new ComicMotionError('COMIC_MOTION_STATE_NOT_FOUND', '动态漫画成片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new ComicMotionError('COMIC_MOTION_STATE_NOT_FOUND', '动态漫画成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new ComicMotionError('COMIC_MOTION_STATE_NOT_FOUND', '动态漫画成片文件不存在')
    }
    return this.buildMediaResponse(readFileSync(abs), record.output.fileName || 'dynamic-comic.mp4', {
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

  private resolveShotAssets(extraction: OpenMontageComicExtraction): Map<string, ResolvedShotAsset> {
    const missing: string[] = []
    const map = new Map<string, ResolvedShotAsset>()
    for (const shot of extraction.shots) {
      if (!shot.assetId) {
        missing.push(shot.id)
        continue
      }
      const assetRecord = this.assets.getById(shot.assetId)
      const bytes = assetRecord && assetRecord.deletedAt === null ? this.assets.readVerifiedContent(shot.assetId) : null
      if (!assetRecord || !bytes) {
        missing.push(shot.id)
        continue
      }
      map.set(shot.id, {
        bytes,
        mimeType: shot.mimeType || assetRecord.mimeType || 'image/png',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
    }
    if (missing.length > 0) {
      throw new ComicMotionError(
        'COMIC_MOTION_IMAGE_MISSING',
        '部分漫画页面缺少可用图片，请先补全画面后再渲染动态漫画',
        { shots: missing },
      )
    }
    return map
  }

  private computeShotInputHash(
    shot: OpenMontageComicShot,
    asset: ResolvedShotAsset,
    extraction: OpenMontageComicExtraction,
    mode: OpenMontageComicMotionMode,
  ): string {
    return hashText(JSON.stringify({
      mode,
      aspectRatio: extraction.aspectRatio,
      panelIndex: shot.panelIndex,
      scene: shot.scene,
      caption: shot.caption,
      dialogues: shot.dialogues,
      narrationText: shot.narrationText,
      durationSec: shot.durationSec,
      motion: shot.motion,
      imageSha256: asset.sha256,
      mimeType: asset.mimeType,
    })).slice(0, 24)
  }

  private persist(state: OpenMontageComicMotionState): void {
    state.updatedAt = this.now().toISOString()
    this.repo.saveProjectComicMotion(state.projectId, state)
  }

  private async renderStaticShot(input: {
    projectId: string
    extraction: OpenMontageComicExtraction
    shot: OpenMontageComicShot
    asset: ResolvedShotAsset
    resolution: { width: number; height: number }
    projectRoot: string
  }): Promise<{ outputPath: string; durationSec: number; provider: string }> {
    const { projectId, extraction, shot, asset, resolution, projectRoot } = input
    const shotKey = safeShotKey(shot)
    const hash = this.computeShotInputHash(shot, asset, extraction, 'static_motion').slice(0, 10)
    const imageRel = `renders/comic-motion/inputs/${shotKey}-${hash}.${extensionForMime(asset.mimeType)}`
    const imageAbs = this.prepareProjectFile(projectRoot, imageRel)
    writeAtomic(imageAbs, asset.bytes)
    const narration = await this.synthesizeNarration({ projectId, shot, projectRoot, shotKey, hash, provider: 'local-static-motion' })
    const duration = computeShotDuration(narration, shot.durationSec)
    const assRel = `renders/comic-motion/shots/${shotKey}-${hash}.ass`
    this.writeAssFile(projectRoot, assRel, {
      width: resolution.width,
      height: resolution.height,
      narration,
      duration,
    })
    const outputRel = `renders/comic-motion/shots/${shotKey}-${hash}.mp4`
    const outputAbs = this.prepareProjectFile(projectRoot, outputRel)
    const tempRel = outputRel.replace(/\.mp4$/, `.tmp-${randomUUID().slice(0, 8)}.mp4`)
    const tempAbs = this.prepareProjectFile(projectRoot, tempRel)
    const frames = Math.max(2, Math.round(duration * FPS))
    const den = Math.max(1, frames - 1)
    const motion = shot.motion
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
      throw new Error(`静图动画镜头 ${shot.id} 渲染失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    return { outputPath: outputRel, durationSec: Math.round((frames / FPS) * 1000) / 1000, provider: 'local-static-motion' }
  }

  private async renderMuseShot(input: {
    projectId: string
    extraction: OpenMontageComicExtraction
    shot: OpenMontageComicShot
    asset: ResolvedShotAsset
    resolution: { width: number; height: number }
    projectRoot: string
  }): Promise<{ outputPath: string; durationSec: number; provider: string }> {
    const { projectId, extraction, shot, asset, resolution, projectRoot } = input
    if (!this.videoRunner || !this.museProvider) {
      throw new ComicMotionError('COMIC_MUSE_UNAVAILABLE', 'Muse2API 视频运行器不可用')
    }
    const shotKey = safeShotKey(shot)
    const hash = this.computeShotInputHash(shot, asset, extraction, 'muse_image_to_video').slice(0, 10)
    const prompt = buildMuseShotPrompt(extraction, shot)
    const dataUrl = `data:${normalizeImageMime(asset.mimeType)};base64,${asset.bytes.toString('base64')}`
    const rawRel = `renders/comic-motion/muse/${shotKey}-${hash}.mp4`
    const rawAbs = this.prepareProjectFile(projectRoot, rawRel)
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
        duration: Math.max(1, Math.min(10, Math.round(shot.durationSec || 5))),
        aspect_ratio: extraction.aspectRatio,
      },
      outputPath: rawRel,
      assetId: `comic-${shotKey}-${hash}`,
      targetResolution: resolution,
    })
    const rawResultRel = typeof result.outputPath === 'string' && result.outputPath.trim() ? result.outputPath.trim() : rawRel
    const rawResultAbs = safeProjectFile(projectRoot, rawResultRel)
    if (!existsSync(rawResultAbs)) {
      throw new Error(`Muse 图生视频未产出镜头视频文件：${rawResultRel}`)
    }
    if (rawResultAbs !== rawAbs && existsSync(rawAbs)) {
      // Runner returned a different file; still keep the actual output.
    }
    const narration = await this.synthesizeNarration({ projectId, shot, projectRoot, shotKey, hash, provider: this.museProvider })
    const duration = computeShotDuration(narration, shot.durationSec)
    const assRel = `renders/comic-motion/shots/${shotKey}-${hash}-muse.ass`
    this.writeAssFile(projectRoot, assRel, { width: resolution.width, height: resolution.height, narration, duration })
    const outputRel = `renders/comic-motion/shots/${shotKey}-${hash}-muse.mp4`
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
      throw new Error(`图生视频镜头 ${shot.id} 合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const finalDuration = await this.probeDurationSec(outputAbs, projectRoot).catch(() => duration)
    return {
      outputPath: outputRel,
      durationSec: Math.round(finalDuration * 1000) / 1000,
      provider: result.provider || this.museProvider,
    }
  }

  private async synthesizeNarration(input: {
    projectId: string
    shot: OpenMontageComicShot
    projectRoot: string
    shotKey: string
    hash: string
    provider: string
  }): Promise<PreparedNarration> {
    const { projectId, shot, projectRoot, shotKey, hash, provider } = input
    const rawLines = shot.dialogues.length > 0
      ? shot.dialogues.map((line) => ({
          speakerId: line.speakerId,
          speakerName: line.speakerName,
          text: line.text.trim(),
        }))
      : [{
          speakerId: 'narrator',
          speakerName: '',
          text: (shot.narrationText || shot.caption || shot.scene || '').trim(),
        }]
    const lines = rawLines.filter((line) => line.text.length > 0)
    if (lines.length === 0) {
      throw new Error(`镜头 ${shot.id} 缺少可朗读的对白或旁白`)
    }
    const rendered: RenderedLine[] = []
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const wavRel = `renders/comic-motion/audio/${shotKey}-${hash}-${i + 1}.wav`
      const pace = paceForSpeaker(line.speakerId, i)
      const result = await this.narrationRunner.execute({
        projectId,
        projectRoot,
        toolName: 'tts_selector',
        provider,
        assetType: 'audio',
        description: `${shot.scene || '漫画镜头'} 对白 ${i + 1}`,
        inputs: { text: line.text, language: 'zh-CN', pace },
        outputPath: wavRel,
        assetId: `comic-${shotKey}-${hash}-line-${i + 1}`,
      })
      const outputRel = typeof result.outputPath === 'string' && result.outputPath.trim() ? result.outputPath.trim() : wavRel
      const abs = safeProjectFile(projectRoot, outputRel)
      if (!existsSync(abs)) throw new Error(`本地对白语音未生成音频文件：${outputRel}`)
      const durationSec = typeof result.durationSeconds === 'number' && Number.isFinite(result.durationSeconds) && result.durationSeconds > 0
        ? result.durationSeconds
        : parseWavDurationSec(readFileSync(abs))
      if (!(durationSec > 0)) throw new Error(`本地对白语音时长无效：${outputRel}`)
      rendered.push({ speakerName: line.speakerName, text: line.text, wavRelativePath: outputRel, durationSec })
    }
    const gapsSec = GAP_SEC
    const totalDurationSec = LEAD_SEC + rendered.reduce((sum, line) => sum + line.durationSec + gapsSec, 0)
    return { lines: rendered, totalDurationSec, gapsSec, leadSec: LEAD_SEC }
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
      const label = line.speakerName ? `${line.speakerName}：${line.text}` : line.text
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(Math.max(end, start + 0.2))},Default,,0,0,0,,${escapeAssText(label)}`)
      cursor = start + line.durationSec + input.narration.gapsSec
    }
    const target = safeProjectFile(projectRoot, relativePath)
    writeAtomic(target, Buffer.from(lines.join('\n') + '\n', 'utf8'))
  }

  private async composeFinalOutput(
    projectId: string,
    projectRoot: string,
    extraction: OpenMontageComicExtraction,
    state: OpenMontageComicMotionState,
  ): Promise<OpenMontageComicMotionOutput> {
    const listRel = `renders/comic-motion/concat-${randomUUID().slice(0, 8)}.txt`
    const listAbs = this.prepareProjectFile(projectRoot, listRel)
    const entries = state.shots.map((shot) => {
      if (!shot.outputPath) throw new Error(`镜头 ${shot.shotId} 缺少输出路径`)
      const shotAbs = safeProjectFile(projectRoot, shot.outputPath)
      const rel = relative(dirname(listAbs), shotAbs).replace(/\\/g, '/')
      return `file '${rel.replace(/'/g, "'\\''")}'`
    })
    writeAtomic(listAbs, Buffer.from(entries.join('\n') + '\n', 'utf8'))
    const finalRel = 'renders/comic-motion/comic-motion.mp4'
    const tempRel = `renders/comic-motion/final-${randomUUID().slice(0, 8)}.tmp.mp4`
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
      throw new ComicMotionError(
        'COMIC_MOTION_RENDER_FAILED',
        `合成连续动态漫画失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    } finally {
      try { rmSync(listAbs, { force: true }) } catch { /* best effort */ }
    }
    const finalAbs = safeProjectFile(projectRoot, finalRel)
    const data = readFileSync(finalAbs)
    const probe = await this.probeMedia(finalAbs, projectRoot)
    if (!probe.width || !probe.height) {
      throw new ComicMotionError('COMIC_MOTION_RENDER_FAILED', '动态漫画成片探测失败：输出不包含有效视频流')
    }
    return {
      path: finalRel,
      fileName: 'dynamic-comic.mp4',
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
      shotCount: extraction.shots.length,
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

function computeShotDuration(narration: PreparedNarration, requestedSec: number): number {
  const audioDuration = narration.totalDurationSec + 0.15
  const base = Math.max(Number.isFinite(requestedSec) && requestedSec > 0 ? requestedSec : 3, audioDuration)
  const clamped = Math.max(MIN_SHOT_DURATION_SEC, Math.min(MAX_SHOT_DURATION_SEC, base))
  const frames = Math.max(2, Math.round(clamped * FPS))
  return frames / FPS
}

function resolutionForAspect(aspectRatio: string): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9': return { width: 1280, height: 720 }
    case '9:16': return { width: 720, height: 1280 }
    case '1:1': return { width: 720, height: 720 }
    case '3:4': return { width: 720, height: 960 }
    case '4:3': return { width: 960, height: 720 }
    default: return { width: 720, height: 960 }
  }
}

function safeShotKey(shot: OpenMontageComicShot): string {
  const raw = shot.id || `shot-${shot.order}`
  return raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || `shot-${shot.order}`
}

function extensionForMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase()
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  return 'png'
}

function normalizeImageMime(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase()
  if (/^image\/(?:png|jpe?g|webp)$/.test(normalized)) return normalized
  return 'image/png'
}

function paceForSpeaker(speakerId: string, index: number): string {
  if (speakerId === 'narrator') return 'measured'
  const paces = ['conversational', 'measured', 'brisk']
  let hash = 0
  for (let i = 0; i < speakerId.length; i += 1) hash = (hash * 31 + speakerId.charCodeAt(i)) >>> 0
  return paces[(hash + index) % paces.length]
}

function buildMuseShotPrompt(extraction: OpenMontageComicExtraction, shot: OpenMontageComicShot): string {
  const styleParts = [
    extraction.style?.name ? `画风：${extraction.style.name}` : '',
    extraction.style?.description ? extraction.style.description.slice(0, 300) : '',
    extraction.style?.positivePrompt ? extraction.style.positivePrompt.slice(0, 400) : '',
  ].filter(Boolean).join('；')
  const characters = shot.characterNames.length > 0 ? `出场角色：${shot.characterNames.join('、')}（保持外观与参考一致）` : ''
  const dialogue = shot.dialogues.length > 0
    ? `对白：${shot.dialogues.map((line) => `${line.speakerName}：${line.text}`).join(' / ').slice(0, 800)}`
    : (shot.caption ? `字幕：${shot.caption.slice(0, 400)}` : '')
  return [
    `将手绘漫画第 ${shot.panelIndex} 页转换为动态漫画镜头，保持原有角色外形、服饰、配色与漫画画风一致，镜头平滑推进并带有轻微摇移，动作自然克制，不新增角色或文字。`,
    shot.scene ? `场景：${shot.scene.slice(0, 500)}` : '',
    characters,
    styleParts,
    dialogue,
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
