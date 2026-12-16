import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTranscriptOrigin,
} from '../../shared/openmontage/clipPipeline'
import type {
  OpenMontageSpokespersonCapabilities,
  OpenMontageSpokespersonEditPlan,
  OpenMontageSpokespersonEditSegmentRenderOutput,
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonLipSyncReview,
  OpenMontageSpokespersonRenderOptions,
  OpenMontageSpokespersonRenderOutput,
  OpenMontageSpokespersonRenderState,
} from '../../shared/openmontage/spokespersonPipeline'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { buildTranscriptSrt, formatClipTimecode, type ClipProbeInfo, type ClipTranscriptSourceInput } from './ClipPipelineImport'
import { wrapSubtitleText } from './ClipPipelineRenderer'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'
import { redactSensitiveText } from './ScreenDemoImport'
import {
  SpokespersonError,
  computeSpokespersonSourceHash,
  defaultAvatarProviderProbes,
  type SpokespersonCapabilitiesInput,
} from './SpokespersonPipelineImport'

export interface SpokespersonRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderSpokespersonRequest {
  projectId: string
  extraction: OpenMontageSpokespersonExtraction
  approved: boolean
  lipSyncReviewConfirmed: boolean
}

export interface SpokespersonSourceProbeResult {
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
  probe: ClipProbeInfo
}

const OUTPUT_DIR_REL = 'renders/spokesperson'
const SOURCE_EXTENSIONS: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/ogg': '.ogv',
}
const MAX_TRANSCRIPT_ASSET_BYTES = 2 * 1024 * 1024

interface ProbeInfo extends ClipProbeInfo {}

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
    throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', 'ffprobe 输出无法解析')
  }
  const streams = Array.isArray(parsed.streams) ? parsed.streams : []
  const video = streams.find((stream) => stream.codec_type === 'video')
  const audio = streams.find((stream) => stream.codec_type === 'audio')
  const durationRaw = Number(parsed.format?.duration ?? video?.duration ?? audio?.duration ?? 0)
  const frameRateRaw = typeof video?.avg_frame_rate === 'string'
    ? video.avg_frame_rate
    : typeof video?.r_frame_rate === 'string'
      ? video.r_frame_rate
      : '0/1'
  let fps = 0
  if (frameRateRaw.includes('/')) {
    const [num, den] = frameRateRaw.split('/').map((part) => Number(part))
    fps = den ? num / den : 0
  } else {
    fps = Number(frameRateRaw) || 0
  }
  return {
    durationSec: Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0,
    width: Math.round(Number(video?.width ?? 0)) || 0,
    height: Math.round(Number(video?.height ?? 0)) || 0,
    fps: Number.isFinite(fps) ? fps : 0,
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

export interface SpokespersonAssEvent {
  startSec: number
  endSec: number
  lines: string[]
  segmentId: string
}

export interface SpokespersonAssResult {
  buffer: Buffer
  events: SpokespersonAssEvent[]
  maxLineChars: number
  lineWithinBounds: true
}

function speakerDisplayText(line: OpenMontageClipSubtitleLine): string {
  return line.speakerLabeled && line.speaker && line.speaker !== '未标注' ? `${line.speaker}：${line.text}` : line.text
}

export function buildSpokespersonAssEvents(editPlan: OpenMontageSpokespersonEditPlan, policy: OpenMontageClipSubtitlePolicy): SpokespersonAssEvent[] {
  const events: SpokespersonAssEvent[] = []
  const maxChars = Math.max(4, policy.maxCharsPerLine)
  const maxLines = Math.max(1, policy.maxLines)
  const totalDuration = Math.max(0, editPlan.totalDurationSec)
  for (const segment of editPlan.segments) {
    for (const line of segment.subtitleLines) {
      const localStart = Math.max(0, Math.min(totalDuration, line.startSec))
      const localEnd = Math.max(localStart, Math.min(totalDuration, line.endSec))
      if (localEnd <= localStart) continue
      const wrapped = wrapSubtitleText(speakerDisplayText(line), maxChars)
      const chunks: string[][] = []
      for (let index = 0; index < wrapped.length; index += maxLines) {
        chunks.push(wrapped.slice(index, index + maxLines))
      }
      const totalChars = chunks.reduce((sum, chunk) => sum + chunk.join('').length, 0) || 1
      let cursor = localStart
      let consumed = 0
      for (const chunk of chunks) {
        consumed += chunk.join('').length
        const chunkEnd = consumed >= totalChars
          ? localEnd
          : Math.min(localEnd, localStart + (localEnd - localStart) * (consumed / totalChars))
        const roundedStart = Math.round(cursor * 100) / 100
        const roundedEnd = Math.max(roundedStart + 0.01, Math.round(chunkEnd * 100) / 100)
        if (roundedStart < totalDuration) {
          events.push({
            startSec: roundedStart,
            endSec: Math.min(totalDuration, roundedEnd),
            lines: chunk,
            segmentId: line.segmentId,
          })
        }
        cursor = chunkEnd
      }
    }
  }
  events.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  return events
}

export function buildSpokespersonAss(editPlan: OpenMontageSpokespersonEditPlan, policy: OpenMontageClipSubtitlePolicy): SpokespersonAssResult {
  const events = buildSpokespersonAssEvents(editPlan, policy)
  const outline = Math.max(2, Math.round(policy.fontSize * 0.08))
  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${policy.width}`,
    `PlayResY: ${policy.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.601',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Caption,${policy.fontName},${policy.fontSize},&H00FFFFFF,&H000000FF,&H0014100C,&H80000000,0,0,0,0,100,100,0,0,1,${outline},1,2,${policy.sideMarginPx},${policy.sideMarginPx},${policy.bottomMarginPx},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ]
  const fade = '{\\fad(120,80)}'
  let maxLineChars = 0
  for (const event of events) {
    const safeLines = event.lines.map((line) => line.slice(0, policy.maxCharsPerLine))
    for (const line of safeLines) maxLineChars = Math.max(maxLineChars, line.length)
    lines.push(`Dialogue: 0,${formatAssTime(event.startSec)},${formatAssTime(event.endSec)},Caption,,0,0,0,,${fade}${escapeAssText(safeLines.join('\n'))}`)
  }
  return {
    buffer: Buffer.from(lines.join('\n') + '\n', 'utf8'),
    events,
    maxLineChars,
    lineWithinBounds: true,
  }
}

function buildLocalSrt(events: SpokespersonAssEvent[]): string {
  if (events.length === 0) return '\n'
  return events.map((event, index) => (
    `${index + 1}\n${formatClipTimecode(event.startSec, true)} --> ${formatClipTimecode(event.endSec, true)}\n${event.lines.join('\n')}`
  )).join('\n\n') + '\n'
}

function sourceExtension(mimeType: string, name: string): string {
  const known = SOURCE_EXTENSIONS[mimeType.toLowerCase()]
  if (known) return known
  const ext = name.toLowerCase().match(/\.(mp4|webm|mov|mkv|ogv|ogg)$/)
  return ext ? `.${ext[1] === 'ogg' ? 'ogv' : ext[1]}` : '.mp4'
}

function detectTranscriptOrigin(fileName: string, text: string): OpenMontageClipTranscriptOrigin {
  const lower = fileName.toLowerCase()
  if (/^WEBVTT\b/i.test(text.trimStart()) || lower.endsWith('.vtt')) return 'provided_vtt'
  if (/^\[\s*\d/.test(text.trimStart())) return 'provided_timed'
  return 'provided_srt'
}

export class SpokespersonRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: SpokespersonRendererOptions) {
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

  async getCapabilities(): Promise<SpokespersonCapabilitiesInput> {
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
      avatarProviders: defaultAvatarProviderProbes(),
    }
  }

  async getRenderOptions(): Promise<OpenMontageSpokespersonRenderOptions> {
    const capabilities = await this.getCapabilities()
    return {
      rendererAvailable: capabilities.localRenderAvailable,
      rendererReason: capabilities.localRenderReason,
      ffmpegStageNote: '本机 FFmpeg 按转录片段边界裁切授权真人口播素材、按比例居中裁切、拼接并烧录 ASS 字幕，保留源音轨同步；不合成口型、不克隆声音、非实时视频通话；渲染前需人工复核唇同步。',
      lipSyncReviewRequired: true,
      realtimeConversation: false,
    }
  }

  computePlanHash(extraction: OpenMontageSpokespersonExtraction): string {
    return computeSpokespersonSourceHash(extraction)
  }

  async probeSource(assetId: string): Promise<SpokespersonSourceProbeResult> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${asset.name}」内容不可读或为空`)
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const tmpDir = join(tmpdir(), `paipiange-spokesperson-probe-${randomUUID()}`)
    mkdirSync(tmpDir, { recursive: true })
    const file = join(tmpDir, `source${sourceExtension(asset.mimeType, asset.name)}`)
    try {
      writeFileSync(file, bytes)
      const { stdout } = await runProcess(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
      ], tmpDir, 60_000)
      let probe: ProbeInfo
      try {
        probe = parseProbeOutput(stdout)
      } catch (cause) {
        if (cause instanceof SpokespersonError) throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${asset.name}」无法通过 ffprobe 探测`)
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
      if (cause instanceof SpokespersonError) throw cause
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${asset.name}」探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)}`)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  readTranscriptAsset(assetId: string): ClipTranscriptSourceInput {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new SpokespersonError('SPOKESPERSON_TRANSCRIPT_INVALID', `转录素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new SpokespersonError('SPOKESPERSON_TRANSCRIPT_INVALID', `转录素材「${asset.name}」内容不可读或为空`)
    }
    if (bytes.byteLength > MAX_TRANSCRIPT_ASSET_BYTES) {
      throw new SpokespersonError('SPOKESPERSON_TRANSCRIPT_INVALID', `转录素材「${asset.name}」超过 2MB 上限`)
    }
    if (bytes.includes(0)) {
      throw new SpokespersonError('SPOKESPERSON_TRANSCRIPT_INVALID', `转录素材「${asset.name}」不是文本文件（包含二进制内容）`)
    }
    const text = bytes.toString('utf8')
    return {
      originHint: detectTranscriptOrigin(asset.name, text),
      sourceName: asset.name,
      sourceAssetId: assetId,
      sourceSha256: createHash('sha256').update(bytes).digest('hex'),
      text,
    }
  }

  async extractEmbeddedSubtitle(assetId: string): Promise<ClipTranscriptSourceInput | null> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${asset.name}」内容不可读或为空`)
    }
    const tmpDir = join(tmpdir(), `paipiange-spokesperson-subs-${randomUUID()}`)
    mkdirSync(tmpDir, { recursive: true })
    const file = join(tmpDir, `source${sourceExtension(asset.mimeType, asset.name)}`)
    try {
      writeFileSync(file, bytes)
      const result = await runProcess(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file,
        '-map', '0:s:0', '-f', 'srt', '-',
      ], tmpDir, 60_000)
      const text = result.stdout.trim()
      if (!text) return null
      return {
        originHint: 'embedded_subtitle',
        sourceName: `${asset.name} 内嵌字幕`,
        sourceAssetId: null,
        sourceSha256: createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'),
        text: result.stdout,
      }
    } catch {
      return null
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  async render(request: RenderSpokespersonRequest): Promise<OpenMontageSpokespersonRenderState> {
    const { projectId, extraction, approved, lipSyncReviewConfirmed } = request
    if (!approved) {
      throw new SpokespersonError('SPOKESPERSON_PLAN_NOT_APPROVED', '需要先核对授权、转录、剪辑片段、字幕与预算并显式确认（approvePlan: true）后才能渲染')
    }
    if (
      !extraction
      || extraction.manifest?.name !== extraction.pipeline
      || !Array.isArray(extraction.editPlan?.segments)
      || extraction.editPlan.segments.length === 0
      || !extraction.sourceVideo
      || !extraction.transcript?.segments?.length
    ) {
      throw new SpokespersonError('SPOKESPERSON_INVALID', '口播提取结果缺少 manifest、源视频、转录或剪辑片段')
    }
    if (extraction.pipeline !== 'talking-head' || extraction.path !== 'real_footage') {
      throw new SpokespersonError('SPOKESPERSON_PROVIDER_UNAVAILABLE', '数字人供应商接口未接入且未验证授权头像/音色与唇同步能力；本机渲染器只支持已授权真人口播素材剪辑（talking-head）')
    }
    if (!extraction.capabilities?.localRenderAvailable) {
      throw new SpokespersonError('SPOKESPERSON_TEMPLATE_UNAVAILABLE', extraction.capabilities?.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    if (lipSyncReviewConfirmed !== true) {
      throw new SpokespersonError(
        'SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED',
        '需要先人工复核输出计划中的口型与原始语音同步、授权头像与声音范围，并显式确认（lipSyncReviewConfirmed: true）后才能渲染',
      )
    }
    const capabilities = await this.getCapabilities()
    if (!capabilities.localRenderAvailable) {
      throw new SpokespersonError('SPOKESPERSON_TEMPLATE_UNAVAILABLE', capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const timestamp = this.now().toISOString()
    const lipSyncReview: OpenMontageSpokespersonLipSyncReview = {
      required: true,
      confirmed: true,
      confirmedAt: timestamp,
      method: 'manual',
      outcome: 'accepted',
      instructions: extraction.lipSync?.manualReviewInstructions ?? '渲染前人工复核口型与原始语音同步并确认授权范围',
      note: '人工复核确认：使用授权源素材原始音画同步剪辑，不合成口型、不克隆声音、非实时视频通话。',
    }
    const state: OpenMontageSpokespersonRenderState = {
      projectId,
      pipeline: extraction.pipeline,
      status: 'rendering',
      approved: true,
      approvedAt: timestamp,
      lipSyncReviewConfirmed: true,
      lipSyncReview,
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
    this.repo.saveProjectSpokespersonRender(projectId, state)
    try {
      const output = await this.renderEdit({ projectId, extraction, projectRoot, lipSyncReview })
      state.status = 'succeeded'
      state.output = output
      state.warnings = extraction.warnings
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectSpokespersonRender(projectId, state)
      return state
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '口播渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = redactSensitiveText(message).text
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectSpokespersonRender(projectId, state)
      if (cause instanceof SpokespersonError) throw cause
      throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', `口播渲染失败：${message}`)
    }
  }

  private async renderEdit(input: {
    projectId: string
    extraction: OpenMontageSpokespersonExtraction
    projectRoot: string
    lipSyncReview: OpenMontageSpokespersonLipSyncReview
  }): Promise<OpenMontageSpokespersonRenderOutput> {
    const { projectId, extraction, projectRoot, lipSyncReview } = input
    const source = extraction.sourceVideo
    const bytes = this.assets.readVerifiedContent(source.assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `渲染时无法读取口播源视频「${source.name}」，已中止`)
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex')
    if (actualSha !== source.sha256) {
      throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${source.name}」内容摘要已变化，拒绝使用过期源文件渲染`)
    }
    const inputsRel = `${OUTPUT_DIR_REL}/inputs`
    const sourceRel = `${inputsRel}/${source.id}${sourceExtension(source.mimeType, source.name)}`
    mkdirSync(safeProjectFile(projectRoot, inputsRel), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, OUTPUT_DIR_REL), { recursive: true })
    writeAtomic(safeProjectFile(projectRoot, sourceRel), bytes)

    const { width, height, fps, subtitlePolicy, editPlan } = extraction
    const totalDuration = editPlan.totalDurationSec
    const transcriptRel = `${OUTPUT_DIR_REL}/transcript.srt`
    writeAtomic(safeProjectFile(projectRoot, transcriptRel), Buffer.from(buildTranscriptSrt(extraction.transcript), 'utf8'))

    const assResult = buildSpokespersonAss(editPlan, subtitlePolicy)
    if (assResult.events.length === 0) {
      throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', '口播剪辑的字幕事件为空')
    }
    for (const event of assResult.events) {
      if (event.startSec < -0.001 || event.endSec > totalDuration + 0.001 || event.endSec <= event.startSec) {
        throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', `口播字幕时间越界（${event.segmentId}）`)
      }
      if (event.lines.length > subtitlePolicy.maxLines || event.lines.some((line) => line.length > subtitlePolicy.maxCharsPerLine)) {
        throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', `口播字幕行数或行长超出安全区策略（${event.segmentId}）`)
      }
    }
    const assRel = `${OUTPUT_DIR_REL}/edit.ass`
    const srtRel = `${OUTPUT_DIR_REL}/edit.srt`
    const outRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-talking-head.mp4`
    const tempRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-${randomUUID().slice(0, 8)}.tmp.mp4`
    writeAtomic(safeProjectFile(projectRoot, assRel), assResult.buffer)
    writeAtomic(safeProjectFile(projectRoot, srtRel), Buffer.from(buildLocalSrt(assResult.events), 'utf8'))
    const outAbs = safeProjectFile(projectRoot, outRel)
    const tempAbs = safeProjectFile(projectRoot, tempRel)

    const segments = editPlan.segments
    const filters: string[] = []
    segments.forEach((segment, index) => {
      filters.push(`[0:v]trim=start=${segment.sourceStartSec.toFixed(3)}:end=${segment.sourceEndSec.toFixed(3)},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps}[v${index}]`)
      filters.push(`[0:a]atrim=start=${segment.sourceStartSec.toFixed(3)}:end=${segment.sourceEndSec.toFixed(3)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[a${index}]`)
    })
    let videoLabel = 'v0'
    let audioLabel = 'a0'
    if (segments.length > 1) {
      filters.push(`${segments.map((_, index) => `[v${index}]`).join('')}concat=n=${segments.length}:v=1:a=0[vcat]`)
      filters.push(`${segments.map((_, index) => `[a${index}]`).join('')}concat=n=${segments.length}:v=0:a=1[acat]`)
      videoLabel = 'vcat'
      audioLabel = 'acat'
    }
    filters.push(`[${videoLabel}]subtitles=${assRel}[vout]`)

    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', sourceRel,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]', '-map', `[${audioLabel}]`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart',
      tempAbs,
    ]
    try {
      await runProcess(this.ffmpegPath, args, projectRoot, 240_000)
      rmSync(outAbs, { force: true })
      renameSync(tempAbs, outAbs)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new SpokespersonError(
        'SPOKESPERSON_RENDER_FAILED',
        `口播本机 FFmpeg 渲染失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`,
      )
    }
    const { stdout } = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', outAbs,
    ], projectRoot, 60_000)
    const probe = parseProbeOutput(stdout)
    if (!probe.hasVideo || !probe.hasAudio || !probe.width || !probe.height) {
      throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', '口播输出探测失败：缺少有效视频或音频流')
    }
    if (Math.abs(probe.width - width) > 1 || Math.abs(probe.height - height) > 1) {
      throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', `口播输出分辨率 ${probe.width}x${probe.height} 与计划 ${width}x${height} 不一致`)
    }
    if (Math.abs(probe.durationSec - totalDuration) > Math.max(0.5, totalDuration * 0.08)) {
      throw new SpokespersonError('SPOKESPERSON_RENDER_FAILED', `口播输出时长 ${probe.durationSec.toFixed(2)}s 与计划 ${totalDuration.toFixed(2)}s 偏差过大`)
    }
    const outBytes = readFileSync(outAbs)
    const sha256 = createHash('sha256').update(outBytes).digest('hex')
    const createdAt = this.now().toISOString()
    const fileName = `talking-head-${projectId.slice(0, 8)}.mp4`
    const editSegments: OpenMontageSpokespersonEditSegmentRenderOutput[] = segments.map((segment) => ({
      id: segment.id,
      order: segment.order,
      transcriptSegmentId: segment.transcriptSegmentId,
      sourceStartSec: segment.sourceStartSec,
      sourceEndSec: segment.sourceEndSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
      outputStartSec: segment.outputStartSec,
      outputEndSec: segment.outputEndSec,
      durationSec: segment.durationSec,
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      text: segment.text,
      subtitleLineCount: segment.subtitleLines.length,
    }))
    const subtitleLineCount = editSegments.reduce((sum, segment) => sum + segment.subtitleLineCount, 0)
    const output: OpenMontageSpokespersonRenderOutput = {
      path: outRel,
      fileName,
      mimeType: 'video/mp4',
      sizeBytes: outBytes.byteLength,
      sha256,
      durationSeconds: Math.round(probe.durationSec * 1000) / 1000,
      width: probe.width,
      height: probe.height,
      fps: Math.round((probe.fps || fps) * 1000) / 1000,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      hasAudio: probe.hasAudio,
      sourceAssetId: source.assetId,
      transcriptOrigin: extraction.transcript.origin,
      licenseCount: extraction.licenses.length,
      editSegments,
      cutCount: editSegments.length,
      subtitlePath: assRel,
      subtitleSrtPath: srtRel,
      subtitleLineCount,
      subtitleEventCount: assResult.events.length,
      subtitleWithinBounds: true,
      lipSyncReview,
      transcriptPath: transcriptRel,
      editPlanPath: `${OUTPUT_DIR_REL}/edit-plan.json`,
      licensesPath: `${OUTPUT_DIR_REL}/licenses.json`,
      consentPath: `${OUTPUT_DIR_REL}/consent.json`,
      budgetPath: `${OUTPUT_DIR_REL}/budget.json`,
      sourcesPath: `${OUTPUT_DIR_REL}/spokesperson.sources.json`,
      createdAt,
    }
    writeAtomic(safeProjectFile(projectRoot, output.editPlanPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      path: extraction.path,
      manifest: extraction.manifest,
      playbook: extraction.playbook,
      sourceVideo: source,
      editPlan,
      subtitlePolicy,
      lipSync: extraction.lipSync,
      lipSyncReview,
      outputs: output,
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.licensesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      licenses: extraction.licenses,
      consent: extraction.consent,
      note: '源视频为用户上传并声明授权；出镜授权与源声音使用授权均已显式确认；不克隆声音、不合成数字人、不调用远端服务。',
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.consentPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      consent: extraction.consent,
      lipSync: extraction.lipSync,
      lipSyncReview,
      declarations: {
        footageAuthorized: true,
        voiceAuthorized: true,
        avatarSynthesized: false,
        voiceCloned: false,
        realtimeVideoCall: false,
      },
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.budgetPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      budget: extraction.budget,
      costConfirmed: extraction.consent.costConfirmed,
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
      path: extraction.path,
      manifest: extraction.manifest,
      playbook: extraction.playbook,
      sourceVideo: source,
      transcript: extraction.transcript,
      consent: extraction.consent,
      lipSync: extraction.lipSync,
      lipSyncReview,
      editPlan,
      subtitlePolicy,
      licenses: extraction.licenses,
      budget: extraction.budget,
      provider: extraction.provider,
      capabilities: extraction.capabilities,
      output,
      declarations: {
        renderRuntime: 'local-ffmpeg-talking-head',
        path: 'real_footage',
        localOnly: true,
        sourceVideoReal: true,
        userUploadedSource: true,
        transcriptFromEmbeddedOrProvided: true,
        transcriptOrigin: extraction.transcript.origin,
        speechFabricated: false,
        voiceCloned: false,
        avatarSynthesized: false,
        providerLipSyncUsed: false,
        lipSyncOriginalAudioPreserved: true,
        manualLipSyncReviewRequired: true,
        manualLipSyncReviewConfirmed: true,
        subtitleBurnedIn: true,
        subtitleWithinBounds: true,
        realtimeVideoCall: false,
        realtimeConversation: false,
        avatarProvidersAvailable: false,
        remoteProvidersUsed: [],
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        editImplementation: `按转录片段边界裁切并顺序拼接 ${editSegments.length} 段授权真人口播素材，保留源画面与源音轨同步`,
      },
    }, null, 2), 'utf8'))
    return output
  }

  getMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ): DeliveryMediaResult {
    const record = this.repo.getProjectSpokespersonRender(projectId)
    const output = record?.output
    if (!output?.path) {
      throw new SpokespersonError('SPOKESPERSON_STATE_NOT_FOUND', '口播短片尚未渲染完成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, output.path)
    } catch {
      throw new SpokespersonError('SPOKESPERSON_STATE_NOT_FOUND', '口播短片路径无效')
    }
    if (!existsSync(abs)) {
      throw new SpokespersonError('SPOKESPERSON_STATE_NOT_FOUND', '口播短片文件不存在')
    }
    const fileName = output.fileName || 'talking-head.mp4'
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

export function spokespersonCapabilitySummary(capabilities: OpenMontageSpokespersonCapabilities): string {
  return capabilities.localRenderAvailable ? '本机 FFmpeg 可用' : (capabilities.localRenderReason || '本机 FFmpeg 不可用')
}
