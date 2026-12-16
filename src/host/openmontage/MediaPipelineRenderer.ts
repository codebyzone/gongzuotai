import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  OpenMontageMediaBeat,
  OpenMontageMediaPipelineCapabilities,
  OpenMontageMediaPipelineExtraction,
  OpenMontageMediaRenderOptions,
  OpenMontageMediaPipelineRenderOutput,
  OpenMontageMediaPipelineRenderState,
} from '../../shared/openmontage/mediaPipeline'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { MediaPipelineError, computeMediaSourceHash, type MediaMaterialProbe } from './MediaPipelineImport'
import { redactSensitiveText } from './ScreenDemoImport'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export interface MediaPipelineRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderMediaPipelineRequest {
  projectId: string
  extraction: OpenMontageMediaPipelineExtraction
  approved: boolean
}

export interface MediaMaterialProbeResult {
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
  probe: MediaMaterialProbe
}

const OUTPUT_DIR_REL = 'renders/media-pipeline'
const MATERIAL_EXTENSIONS: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
}

interface ProbeInfo {
  durationSec: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  hasVideo: boolean
}

function execText(file: string, args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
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
      if (code === 0) resolve(stdout)
      else reject(new Error(`${file} exited with code ${code}: ${stderr.slice(-1200)}`))
    })
  })
}

function runProcess(file: string, args: string[], cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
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

function parseProbeOutput(stdout: string): ProbeInfo {
  let parsed: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> }
  try {
    parsed = JSON.parse(stdout) as typeof parsed
  } catch {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', 'ffprobe 输出无法解析')
  }
  const streams = Array.isArray(parsed.streams) ? parsed.streams : []
  const video = streams.find((stream) => stream.codec_type === 'video' && stream.disposition && (stream.disposition as Record<string, unknown>).attached_pic !== 1)
    ?? streams.find((stream) => stream.codec_type === 'video')
  const audio = streams.find((stream) => stream.codec_type === 'audio')
  const parseRate = (raw: unknown): number => {
    if (typeof raw !== 'string' || !raw.includes('/')) return 0
    const [num, den] = raw.split('/').map(Number)
    return num > 0 && den > 0 ? num / den : 0
  }
  const duration = Number(parsed.format?.duration ?? video?.duration ?? audio?.duration ?? 0)
  return {
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width: Math.round(Number(video?.width) || 0),
    height: Math.round(Number(video?.height) || 0),
    fps: Math.round((parseRate(video?.avg_frame_rate) || parseRate(video?.r_frame_rate) || 24) * 1000) / 1000,
    videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : '',
    audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : '',
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
  }
}

function formatAssTime(seconds: number): string {
  const clamped = Math.max(0, seconds)
  const totalCentis = Math.round(clamped * 100)
  const cs = totalCentis % 100
  const totalSeconds = Math.floor(totalCentis / 100)
  const s = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  const m = totalMinutes % 60
  const h = Math.floor(totalMinutes / 60)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function escapeAssText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
}

export function buildMediaPipelineAss(
  extraction: OpenMontageMediaPipelineExtraction,
): Buffer {
  const { width, height } = extraction.story.continuity
  const baseSize = Math.max(20, Math.round(Math.min(width, height) * 0.036))
  const titleSize = Math.max(24, Math.round(baseSize * 1.2))
  const bottomMargin = Math.max(28, Math.round(height * 0.055))
  const topMargin = Math.max(22, Math.round(height * 0.045))
  const sideMargin = Math.max(32, Math.round(width * 0.055))
  const outline = Math.max(2, Math.round(baseSize * 0.08))
  const total = extraction.story.beats.length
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
    `Style: Badge,Microsoft YaHei,${Math.max(16, Math.round(baseSize * 0.7))},&H00E6F2FF,&H000000FF,&H0014100C,&H80000000,0,0,0,0,100,100,0,0,1,1,0,3,${sideMargin},${sideMargin},${topMargin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const fade = '{\\fad(140,120)}'
  for (const beat of extraction.story.beats) {
    const heading = `镜头 ${beat.order}/${total} · ${beat.title}${beat.hero ? ' · HERO' : ''}`
    const caption = beat.narration || beat.continuityNote
    lines.push(`Dialogue: 0,${formatAssTime(beat.startSec)},${formatAssTime(beat.endSec)},Shot,,0,0,0,,${fade}${escapeAssText(heading)}`)
    lines.push(`Dialogue: 0,${formatAssTime(beat.startSec)},${formatAssTime(beat.endSec)},Caption,,0,0,0,,${fade}${escapeAssText(caption)}`)
  }
  const badge = `${extraction.pipeline} v${extraction.manifest.version} · ${extraction.playbook} · 本机真实素材`
  lines.push(`Dialogue: 0,0:00:00.00,${formatAssTime(extraction.story.totalDurationSec)},Badge,,0,0,0,,${escapeAssText(badge)}`)
  return Buffer.from(lines.join('\n') + '\n', 'utf8')
}

function materialExtension(mimeType: string, kind: string): string {
  const known = MATERIAL_EXTENSIONS[mimeType.toLowerCase()]
  if (known) return known
  if (kind === 'video') return '.mp4'
  if (kind === 'image') return '.png'
  if (kind === 'audio') return '.mp3'
  return '.bin'
}

function normalizeForFilter(width: number, height: number, fps: number): string {
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x14100c,setsar=1,fps=${fps},format=yuv420p`
}

export class MediaPipelineRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: MediaPipelineRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.now = options.now ?? (() => new Date())
  }

  get ffmpegBinary(): string {
    return this.ffmpegPath
  }

  get ffprobeBinary(): string {
    return this.ffprobePath
  }

  async getCapabilities(): Promise<{ localRenderAvailable: boolean; localRenderReason: string | null; ffmpegPath: string; ffprobePath: string }> {
    const issues: string[] = []
    try {
      await execText(this.ffmpegPath, ['-hide_banner', '-version'])
    } catch (cause) {
      issues.push(`本机 FFmpeg 不可用：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 160)}`)
    }
    try {
      await execText(this.ffprobePath, ['-hide_banner', '-version'])
    } catch (cause) {
      issues.push(`本机 FFprobe 不可用：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 160)}`)
    }
    return {
      localRenderAvailable: issues.length === 0,
      localRenderReason: issues.length > 0 ? issues.join('；') : null,
      ffmpegPath: this.ffmpegPath,
      ffprobePath: this.ffprobePath,
    }
  }

  async getRenderOptions(): Promise<OpenMontageMediaRenderOptions> {
    const capabilities = await this.getCapabilities()
    return {
      rendererAvailable: capabilities.localRenderAvailable,
      rendererReason: capabilities.localRenderReason,
      ffmpegStageNote: '本机 FFmpeg 裁剪/转场/调色/混音合成；零付费、零远端调用。',
    }
  }

  computePlanHash(extraction: OpenMontageMediaPipelineExtraction): string {
    return computeMediaSourceHash(extraction)
  }

  async probeMaterial(assetId: string): Promise<MediaMaterialProbeResult> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材「${asset.name}」内容不可读或为空`)
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const tmpDir = join(tmpdir(), `paipiange-media-probe-${randomUUID()}`)
    mkdirSync(tmpDir, { recursive: true })
    const ext = materialExtension(asset.mimeType, asset.kind)
    const file = join(tmpDir, `source${ext}`)
    try {
      writeFileSync(file, bytes)
      const { stdout } = await runProcess(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
      ], tmpDir, 60_000)
      let probe: ProbeInfo
      try {
        probe = parseProbeOutput(stdout)
      } catch (cause) {
        if (cause instanceof MediaPipelineError) throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材「${asset.name}」无法通过 ffprobe 探测`)
        throw cause
      }
      return {
        resolved: {
          name: asset.name,
          kind: asset.kind,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          sha256,
        },
        probe,
      }
    } catch (cause) {
      if (cause instanceof MediaPipelineError) throw cause
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材「${asset.name}」探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)}`)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  async render(request: RenderMediaPipelineRequest): Promise<OpenMontageMediaPipelineRenderState> {
    const { projectId, extraction, approved } = request
    if (!approved) {
      throw new MediaPipelineError('MEDIA_PIPELINE_PLAN_NOT_APPROVED', '需要先核对素材许可、故事结构、provider 与预算并显式确认（approvePlan: true）后才能渲染')
    }
    if (!extraction || extraction.manifest?.name !== extraction.pipeline || !Array.isArray(extraction.story?.beats) || extraction.story.beats.length === 0) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', '素材流水线提取结果缺少 manifest、素材或镜头')
    }
    if (!extraction.capabilities?.localRenderAvailable) {
      throw new MediaPipelineError('MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE', extraction.capabilities?.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const capabilities = await this.getCapabilities()
    if (!capabilities.localRenderAvailable) {
      throw new MediaPipelineError('MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE', capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const timestamp = this.now().toISOString()
    const state: OpenMontageMediaPipelineRenderState = {
      projectId,
      pipeline: extraction.pipeline,
      status: 'rendering',
      approved: true,
      approvedAt: timestamp,
      planHash,
      output: null,
      warnings: [],
      error: null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    this.repo.saveProjectMediaPipelineRender(projectId, state)
    try {
      const output = await this.renderPipeline({ projectId, extraction, projectRoot })
      state.status = 'succeeded'
      state.output = output
      state.warnings = extraction.warnings
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectMediaPipelineRender(projectId, state)
      return state
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '素材短片渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = redactSensitiveText(message).text
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectMediaPipelineRender(projectId, state)
      if (cause instanceof MediaPipelineError) throw cause
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', `素材短片渲染失败：${message}`)
    }
  }

  private async renderPipeline(input: {
    projectId: string
    extraction: OpenMontageMediaPipelineExtraction
    projectRoot: string
  }): Promise<OpenMontageMediaPipelineRenderOutput> {
    const { projectId, extraction, projectRoot } = input
    const { width, height, fps } = extraction.story.continuity
    const totalDuration = extraction.story.totalDurationSec
    const outputDirAbs = safeProjectFile(projectRoot, OUTPUT_DIR_REL)
    const inputsDirRel = `${OUTPUT_DIR_REL}/inputs`
    const beatsDirRel = `${OUTPUT_DIR_REL}/beats`
    mkdirSync(safeProjectFile(projectRoot, inputsDirRel), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, beatsDirRel), { recursive: true })
    mkdirSync(outputDirAbs, { recursive: true })

    const materialPaths = new Map<string, string>()
    for (const material of extraction.materials) {
      const bytes = this.assets.readVerifiedContent(material.assetId)
      if (!bytes || bytes.byteLength === 0) {
        throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `渲染时无法读取素材「${material.name}」，已中止`)
      }
      const actualSha = createHash('sha256').update(bytes).digest('hex')
      if (actualSha !== material.sha256) {
        throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材「${material.name}」内容摘要已变化，拒绝使用过期素材渲染`)
      }
      const ext = materialExtension(material.mimeType, material.kind)
      const rel = `${inputsDirRel}/${material.id}${ext}`
      writeAtomic(safeProjectFile(projectRoot, rel), bytes)
      materialPaths.set(material.id, rel)
    }

    const materialById = new Map(extraction.materials.map((material) => [material.id, material]))
    const beatRelPaths: string[] = []
    for (const beat of extraction.story.beats) {
      const material = materialById.get(beat.materialId)
      const sourceRel = materialPaths.get(beat.materialId)
      if (!material || !sourceRel) {
        throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头「${beat.title}」引用的素材 ${beat.materialId} 缺失`)
      }
      const beatRel = `${beatsDirRel}/${beat.id}.mp4`
      const beatAbs = safeProjectFile(projectRoot, beatRel)
      await this.renderBeat({
        projectRoot,
        sourceRel,
        beat,
        materialRole: material.role,
        width,
        height,
        fps,
        beatAbs,
      })
      beatRelPaths.push(beatRel)
    }

    const assRel = `${OUTPUT_DIR_REL}/media.ass`
    writeAtomic(safeProjectFile(projectRoot, assRel), buildMediaPipelineAss(extraction))
    const concatRel = `${OUTPUT_DIR_REL}/beats.txt`
    const concatLines = beatRelPaths.map((rel) => {
      const abs = safeProjectFile(projectRoot, rel).replace(/\\/g, '/').replace(/'/g, "'\\''")
      return `file '${abs}'`
    })
    writeAtomic(safeProjectFile(projectRoot, concatRel), Buffer.from(`${concatLines.join('\n')}\n`, 'utf8'))

    const outputRel = `${OUTPUT_DIR_REL}/sample.mp4`
    const outputAbs = safeProjectFile(projectRoot, outputRel)
    const tempRel = `${OUTPUT_DIR_REL}/sample-${randomUUID().slice(0, 8)}.tmp.mp4`
    const tempAbs = safeProjectFile(projectRoot, tempRel)
    const musicMaterial = extraction.musicPlan.mode === 'uploaded_licensed_audio'
      ? extraction.materials.find((material) => material.id === extraction.musicPlan.materialId)
      : null
    const musicRel = musicMaterial ? materialPaths.get(musicMaterial.id) : null
    if (extraction.musicPlan.mode === 'uploaded_licensed_audio' && (!musicMaterial || !musicRel)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', '音乐方案指向的音频素材缺失')
    }

    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', concatRel]
    if (musicMaterial && musicRel) {
      args.push('-stream_loop', '-1', '-i', musicRel)
    } else {
      args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
    }
    const totalText = totalDuration.toFixed(3)
    const fadeOutStart = Math.max(0, totalDuration - 0.5).toFixed(3)
    const audioFilter = musicMaterial
      ? `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${totalText},volume=0.85,afade=t=in:st=0:d=0.3,afade=t=out:st=${fadeOutStart}:d=0.5[aout]`
      : `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${totalText}[aout]`
    args.push(
      '-filter_complex', `[0:v]subtitles=${assRel},format=yuv420p[vout];${audioFilter}`,
      '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', totalText,
      '-movflags', '+faststart',
      tempAbs,
    )
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 300_000)
      rmSync(outputAbs, { force: true })
      renameSync(tempAbs, outputAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', `本机 FFmpeg 合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }

    const { stdout } = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', outputAbs,
    ], projectRoot, 60_000)
    const probe = parseProbeOutput(stdout)
    if (!probe.hasVideo || !probe.width || !probe.height || !probe.hasAudio) {
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', '成片探测失败：输出缺少有效视频或音频流')
    }
    if (Math.abs(probe.width - width) > 1 || Math.abs(probe.height - height) > 1) {
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', `成片分辨率 ${probe.width}x${probe.height} 与计划 ${width}x${height} 不一致`)
    }
    if (Math.abs(probe.durationSec - totalDuration) > Math.max(0.5, totalDuration * 0.06)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', `成片时长 ${probe.durationSec.toFixed(2)}s 与计划 ${totalDuration.toFixed(2)}s 偏差过大`)
    }

    const bytes = readFileSync(outputAbs)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const createdAt = this.now().toISOString()
    const fileName = `${extraction.pipeline}-${projectId.slice(0, 8)}.mp4`
    const output: OpenMontageMediaPipelineRenderOutput = {
      path: outputRel,
      fileName,
      mimeType: 'video/mp4',
      sizeBytes: bytes.byteLength,
      sha256,
      durationSeconds: Math.round(probe.durationSec * 1000) / 1000,
      width: probe.width,
      height: probe.height,
      fps: Math.round((probe.fps || fps) * 1000) / 1000,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      hasAudio: probe.hasAudio,
      beatCount: extraction.story.beats.length,
      materialCount: extraction.materials.length,
      licenseCount: extraction.licenses.length,
      musicMode: extraction.musicPlan.mode,
      musicMixed: Boolean(musicMaterial),
      budgetCostMinor: 0,
      sourcesPath: `${OUTPUT_DIR_REL}/media-pipeline.sources.json`,
      manifestPath: `${OUTPUT_DIR_REL}/story.json`,
      licensesPath: `${OUTPUT_DIR_REL}/licenses.json`,
      budgetPath: `${OUTPUT_DIR_REL}/budget.json`,
      createdAt,
    }
    writeAtomic(safeProjectFile(projectRoot, output.manifestPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      playbook: extraction.playbook,
      manifest: extraction.manifest,
      story: extraction.story,
      materials: extraction.materials.map((material) => ({
        id: material.id,
        assetId: material.assetId,
        name: material.name,
        role: material.role,
        sha256: material.sha256,
        license: material.license,
      })),
      musicPlan: extraction.musicPlan,
      provider: extraction.provider,
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.licensesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      licenses: extraction.licenses,
      musicPlan: extraction.musicPlan,
      note: '所有使用素材均声明真实许可；远端检索/生成素材未使用。',
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.budgetPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      budget: extraction.budget,
      actualCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.sourcesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      manifest: extraction.manifest,
      playbook: extraction.playbook,
      materials: extraction.materials,
      story: extraction.story,
      musicPlan: extraction.musicPlan,
      licenses: extraction.licenses,
      budget: extraction.budget,
      provider: extraction.provider,
      capabilities: extraction.capabilities,
      output,
      declarations: {
        renderRuntime: 'local-ffmpeg-assets',
        localOnly: true,
        sourceMaterialsReal: true,
        userUploadedOnly: true,
        remoteProvidersUsed: [],
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        transitionImplementation: 'cut 硬切；fade/dissolve 以短淡入过渡实现',
      },
    }, null, 2), 'utf8'))
    return output
  }

  private async renderBeat(input: {
    projectRoot: string
    sourceRel: string
    beat: OpenMontageMediaBeat
    materialRole: string
    width: number
    height: number
    fps: number
    beatAbs: string
  }): Promise<void> {
    const { projectRoot, sourceRel, beat, materialRole, width, height, fps, beatAbs } = input
    const duration = beat.durationSec
    const baseFilter = normalizeForFilter(width, height, fps)
    const grade = 'eq=contrast=1.05:saturation=1.08:brightness=0.01'
    const fadeIn = beat.transition !== 'cut' ? `,fade=t=in:st=0:d=${Math.min(0.25, duration * 0.4).toFixed(3)}` : ''
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y']
    if (materialRole === 'still') {
      args.push('-loop', '1', '-framerate', String(fps), '-t', duration.toFixed(3), '-i', sourceRel)
      args.push('-an', '-vf', `${baseFilter},${grade}${fadeIn}`, '-t', duration.toFixed(3))
    } else {
      args.push('-stream_loop', '-1', '-i', sourceRel)
      args.push('-an', '-vf', `${baseFilter},${grade}${fadeIn}`, '-t', duration.toFixed(3))
    }
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(fps),
      beatAbs,
    )
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 180_000)
    } catch (cause) {
      throw new MediaPipelineError('MEDIA_PIPELINE_RENDER_FAILED', `镜头「${beat.title}」渲染失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`)
    }
  }

  getMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectMediaPipelineRender(projectId)
    if (!record?.output) {
      throw new MediaPipelineError('MEDIA_PIPELINE_STATE_NOT_FOUND', '素材短片尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new MediaPipelineError('MEDIA_PIPELINE_STATE_NOT_FOUND', '素材短片路径无效')
    }
    if (!existsSync(abs)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_STATE_NOT_FOUND', '素材短片文件不存在')
    }
    const fileName = record.output.fileName || 'media-pipeline.mp4'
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
}
