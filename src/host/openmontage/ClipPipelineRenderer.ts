import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  OpenMontageClipCandidate,
  OpenMontageClipCandidateRenderOutput,
  OpenMontageClipPipelineCapabilities,
  OpenMontageClipPipelineExtraction,
  OpenMontageClipPipelineRenderOutput,
  OpenMontageClipPipelineRenderState,
  OpenMontageClipRenderOptions,
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTranscriptOrigin,
} from '../../shared/openmontage/clipPipeline'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import {
  ClipPipelineError,
  buildTranscriptSrt,
  computeClipSourceHash,
  formatClipTimecode,
  type ClipProbeInfo,
  type ClipTranscriptSourceInput,
} from './ClipPipelineImport'
import { redactSensitiveText } from './ScreenDemoImport'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export interface ClipPipelineRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderClipPipelineRequest {
  projectId: string
  extraction: OpenMontageClipPipelineExtraction
  approved: boolean
}

export interface ClipSourceProbeResult {
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
  probe: ClipProbeInfo
}

const OUTPUT_DIR_REL = 'renders/clip-pipeline'
const CANDIDATE_DIR_REL = `${OUTPUT_DIR_REL}/candidates`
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
    throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', 'ffprobe 输出无法解析')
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

export interface ClipAssEvent {
  startSec: number
  endSec: number
  lines: string[]
  segmentId: string
}

export interface ClipCandidateAssResult {
  buffer: Buffer
  events: ClipAssEvent[]
  maxLineChars: number
  lineWithinBounds: true
}

export function wrapSubtitleText(text: string, maxCharsPerLine: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  const max = Math.max(1, Math.floor(maxCharsPerLine))
  if (!normalized) return ['']
  if (!normalized.includes(' ')) {
    const chars = [...normalized]
    const lines: string[] = []
    for (let index = 0; index < chars.length; index += max) {
      lines.push(chars.slice(index, index + max).join(''))
    }
    return lines
  }
  const lines: string[] = []
  let current = ''
  for (const word of normalized.split(' ')) {
    const wordChars = [...word]
    if (wordChars.length > max) {
      if (current) {
        lines.push(current)
        current = ''
      }
      for (let index = 0; index < wordChars.length; index += max) {
        const piece = wordChars.slice(index, index + max).join('')
        if (index + max < wordChars.length) lines.push(piece)
        else current = piece
      }
      continue
    }
    const candidate = current ? `${current} ${word}` : word
    if ([...candidate].length <= max) {
      current = candidate
    } else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.length > 0 ? lines : ['']
}

function speakerDisplayText(line: OpenMontageClipSubtitleLine): string {
  return line.speakerLabeled && line.speaker && line.speaker !== '未标注' ? `${line.speaker}：${line.text}` : line.text
}

export function buildCandidateAssEvents(candidate: OpenMontageClipCandidate, policy: OpenMontageClipSubtitlePolicy): ClipAssEvent[] {
  const events: ClipAssEvent[] = []
  const maxChars = Math.max(4, policy.maxCharsPerLine)
  const maxLines = Math.max(1, policy.maxLines)
  for (const line of candidate.subtitleLines) {
    const localStart = Math.max(0, Math.min(candidate.durationSec, line.startSec))
    const localEnd = Math.max(localStart, Math.min(candidate.durationSec, line.endSec))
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
      if (roundedStart < candidate.durationSec) {
        events.push({
          startSec: roundedStart,
          endSec: Math.min(candidate.durationSec, roundedEnd),
          lines: chunk,
          segmentId: line.segmentId,
        })
      }
      cursor = chunkEnd
    }
  }
  events.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  return events
}

export function buildCandidateAss(candidate: OpenMontageClipCandidate, policy: OpenMontageClipSubtitlePolicy): ClipCandidateAssResult {
  const events = buildCandidateAssEvents(candidate, policy)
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

function buildCandidateLocalSrt(candidate: OpenMontageClipCandidate, events: ClipAssEvent[]): string {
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

export class ClipPipelineRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: ClipPipelineRendererOptions) {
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

  async getRenderOptions(): Promise<OpenMontageClipRenderOptions> {
    const capabilities = await this.getCapabilities()
    return {
      rendererAvailable: capabilities.localRenderAvailable,
      rendererReason: capabilities.localRenderReason,
      ffmpegStageNote: '本机 FFmpeg 真实切片、竖屏/方形/横屏裁切、ASS 字幕烧录与音频保留；零付费、零远端、不做离线 ASR。',
    }
  }

  computePlanHash(extraction: OpenMontageClipPipelineExtraction): string {
    return computeClipSourceHash(extraction)
  }

  async probeSource(assetId: string): Promise<ClipSourceProbeResult> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${asset.name}」内容不可读或为空`)
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const tmpDir = join(tmpdir(), `paipiange-clip-probe-${randomUUID()}`)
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
        if (cause instanceof ClipPipelineError) throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${asset.name}」无法通过 ffprobe 探测`)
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
      if (cause instanceof ClipPipelineError) throw cause
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${asset.name}」探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)}`)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  readTranscriptAsset(assetId: string): ClipTranscriptSourceInput {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录素材「${asset.name}」内容不可读或为空`)
    }
    if (bytes.byteLength > MAX_TRANSCRIPT_ASSET_BYTES) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录素材「${asset.name}」超过 2MB 上限`)
    }
    if (bytes.includes(0)) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录素材「${asset.name}」不是文本文件（包含二进制内容）`)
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
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${asset.name}」内容不可读或为空`)
    }
    const tmpDir = join(tmpdir(), `paipiange-clip-subs-${randomUUID()}`)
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

  async render(request: RenderClipPipelineRequest): Promise<OpenMontageClipPipelineRenderState> {
    const { projectId, extraction, approved } = request
    if (!approved) {
      throw new ClipPipelineError('CLIP_PIPELINE_PLAN_NOT_APPROVED', '需要先核对转录、候选片段、时间码、来源许可与预算并显式确认（approvePlan: true）后才能渲染')
    }
    if (
      !extraction
      || extraction.manifest?.name !== extraction.pipeline
      || !Array.isArray(extraction.candidates)
      || extraction.candidates.length < 2
      || !extraction.sourceVideo
      || !extraction.transcript?.segments?.length
    ) {
      throw new ClipPipelineError('CLIP_PIPELINE_INVALID', '切片提取结果缺少 manifest、源视频、转录或候选片段')
    }
    if (!extraction.capabilities?.localRenderAvailable) {
      throw new ClipPipelineError('CLIP_PIPELINE_TEMPLATE_UNAVAILABLE', extraction.capabilities?.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const capabilities = await this.getCapabilities()
    if (!capabilities.localRenderAvailable) {
      throw new ClipPipelineError('CLIP_PIPELINE_TEMPLATE_UNAVAILABLE', capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const timestamp = this.now().toISOString()
    const state: OpenMontageClipPipelineRenderState = {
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
    this.repo.saveProjectClipPipelineRender(projectId, state)
    try {
      const output = await this.renderCandidates({ projectId, extraction, projectRoot })
      state.status = 'succeeded'
      state.output = output
      state.warnings = extraction.warnings
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectClipPipelineRender(projectId, state)
      return state
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '切片渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = redactSensitiveText(message).text
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectClipPipelineRender(projectId, state)
      if (cause instanceof ClipPipelineError) throw cause
      throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `切片渲染失败：${message}`)
    }
  }

  private async renderCandidates(input: {
    projectId: string
    extraction: OpenMontageClipPipelineExtraction
    projectRoot: string
  }): Promise<OpenMontageClipPipelineRenderOutput> {
    const { projectId, extraction, projectRoot } = input
    const source = extraction.sourceVideo
    const bytes = this.assets.readVerifiedContent(source.assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `渲染时无法读取源视频「${source.name}」，已中止`)
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex')
    if (actualSha !== source.sha256) {
      throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${source.name}」内容摘要已变化，拒绝使用过期源文件渲染`)
    }
    const inputsRel = `${OUTPUT_DIR_REL}/inputs`
    const sourceRel = `${inputsRel}/${source.id}${sourceExtension(source.mimeType, source.name)}`
    mkdirSync(safeProjectFile(projectRoot, inputsRel), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, CANDIDATE_DIR_REL), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, OUTPUT_DIR_REL), { recursive: true })
    writeAtomic(safeProjectFile(projectRoot, sourceRel), bytes)

    const transcriptRel = `${OUTPUT_DIR_REL}/transcript.srt`
    writeAtomic(safeProjectFile(projectRoot, transcriptRel), Buffer.from(buildTranscriptSrt(extraction.transcript), 'utf8'))

    const rendered: OpenMontageClipCandidateRenderOutput[] = []
    for (const candidate of extraction.candidates) {
      rendered.push(await this.renderCandidate({
        projectId,
        extraction,
        candidate,
        sourceRel,
        projectRoot,
      }))
    }
    const createdAt = this.now().toISOString()
    const first = rendered[0]
    if (!first) throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', '没有生成任何候选片段')
    const output: OpenMontageClipPipelineRenderOutput = {
      path: first.path,
      fileName: first.fileName,
      mimeType: 'video/mp4',
      candidateCount: rendered.length,
      totalDurationSeconds: Math.round(rendered.reduce((sum, item) => sum + item.durationSeconds, 0) * 1000) / 1000,
      sourceAssetId: source.assetId,
      transcriptOrigin: extraction.transcript.origin,
      licenseCount: extraction.licenses.length,
      candidates: rendered,
      transcriptPath: transcriptRel,
      candidatesPath: `${OUTPUT_DIR_REL}/candidates.json`,
      licensesPath: `${OUTPUT_DIR_REL}/licenses.json`,
      budgetPath: `${OUTPUT_DIR_REL}/budget.json`,
      sourcesPath: `${OUTPUT_DIR_REL}/clip-pipeline.sources.json`,
      createdAt,
    }
    writeAtomic(safeProjectFile(projectRoot, output.candidatesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      playbook: extraction.playbook,
      manifest: extraction.manifest,
      sourceVideo: source,
      transcript: extraction.transcript,
      subtitlePolicy: extraction.subtitlePolicy,
      candidates: extraction.candidates,
      outputs: rendered,
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.licensesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      licenses: extraction.licenses,
      note: '源视频为用户上传并声明授权许可；转录来自内嵌字幕或用户提供时间码文本，未调用远端 ASR 或生成服务。',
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
      sourceVideo: source,
      transcript: extraction.transcript,
      subtitlePolicy: extraction.subtitlePolicy,
      candidates: extraction.candidates,
      outputs: rendered,
      licenses: extraction.licenses,
      budget: extraction.budget,
      provider: extraction.provider,
      capabilities: extraction.capabilities,
      output,
      declarations: {
        renderRuntime: 'local-ffmpeg-clips',
        localOnly: true,
        sourceVideoReal: true,
        userUploadedSource: true,
        transcriptFromEmbeddedOrProvided: true,
        transcriptOrigin: extraction.transcript.origin,
        speechFabricated: false,
        speakerFabricated: false,
        subtitleBurnedIn: true,
        subtitleWithinBounds: true,
        remoteProvidersUsed: [],
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        cropImplementation: `${extraction.aspectRatio} 居中裁切（scale increase + crop）并保留源音频`,
      },
    }, null, 2), 'utf8'))
    return output
  }

  private async renderCandidate(input: {
    projectId: string
    extraction: OpenMontageClipPipelineExtraction
    candidate: OpenMontageClipCandidate
    sourceRel: string
    projectRoot: string
  }): Promise<OpenMontageClipCandidateRenderOutput> {
    const { projectId, extraction, candidate, sourceRel, projectRoot } = input
    const { width, height, fps, subtitlePolicy } = extraction
    const assResult = buildCandidateAss(candidate, subtitlePolicy)
    if (assResult.events.length === 0 && candidate.subtitleLines.length > 0) {
      throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 的字幕事件为空`)
    }
    for (const event of assResult.events) {
      if (event.startSec < -0.001 || event.endSec > candidate.durationSec + 0.001 || event.endSec <= event.startSec) {
        throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 字幕时间越界`)
      }
      if (event.lines.length > subtitlePolicy.maxLines || event.lines.some((line) => line.length > subtitlePolicy.maxCharsPerLine)) {
        throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 字幕行数或行长超出安全区策略`)
      }
    }
    const assRel = `${CANDIDATE_DIR_REL}/${candidate.id}.ass`
    const srtRel = `${CANDIDATE_DIR_REL}/${candidate.id}.srt`
    writeAtomic(safeProjectFile(projectRoot, assRel), assResult.buffer)
    writeAtomic(safeProjectFile(projectRoot, srtRel), Buffer.from(buildCandidateLocalSrt(candidate, assResult.events), 'utf8'))
    const outRel = `${CANDIDATE_DIR_REL}/${candidate.id}.mp4`
    const outAbs = safeProjectFile(projectRoot, outRel)
    const tempRel = `${CANDIDATE_DIR_REL}/${candidate.id}-${randomUUID().slice(0, 8)}.tmp.mp4`
    const tempAbs = safeProjectFile(projectRoot, tempRel)
    const durationText = candidate.durationSec.toFixed(3)
    const videoFilter = [
      `scale=${width}:${height}:force_original_aspect_ratio=increase`,
      `crop=${width}:${height}`,
      'setsar=1',
      `fps=${fps}`,
      `subtitles=${assRel}`,
      'format=yuv420p',
    ].join(',')
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-ss', candidate.sourceStartSec.toFixed(3),
      '-i', sourceRel,
      '-t', durationText,
      '-filter_complex', `[0:v]${videoFilter}[vout]`,
      '-map', '[vout]', '-map', '0:a:0',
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
      throw new ClipPipelineError(
        'CLIP_PIPELINE_RENDER_FAILED',
        `候选 ${candidate.id} 本机 FFmpeg 渲染失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`,
      )
    }
    const { stdout } = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', outAbs,
    ], projectRoot, 60_000)
    const probe = parseProbeOutput(stdout)
    if (!probe.hasVideo || !probe.hasAudio || !probe.width || !probe.height) {
      throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 探测失败：输出缺少有效视频或音频流`)
    }
    if (Math.abs(probe.width - width) > 1 || Math.abs(probe.height - height) > 1) {
      throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 分辨率 ${probe.width}x${probe.height} 与计划 ${width}x${height} 不一致`)
    }
    if (Math.abs(probe.durationSec - candidate.durationSec) > Math.max(0.5, candidate.durationSec * 0.08)) {
      throw new ClipPipelineError('CLIP_PIPELINE_RENDER_FAILED', `候选 ${candidate.id} 时长 ${probe.durationSec.toFixed(2)}s 与计划 ${candidate.durationSec.toFixed(2)}s 偏差过大`)
    }
    const outBytes = readFileSync(outAbs)
    const sha256 = createHash('sha256').update(outBytes).digest('hex')
    const createdAt = this.now().toISOString()
    const fileName = `${extraction.pipeline}-${projectId.slice(0, 8)}-${candidate.id}.mp4`
    return {
      candidateId: candidate.id,
      order: candidate.order,
      title: candidate.title,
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
      sourceStartSec: candidate.sourceStartSec,
      sourceEndSec: candidate.sourceEndSec,
      sourceStartTimecode: candidate.sourceStartTimecode,
      sourceEndTimecode: candidate.sourceEndTimecode,
      segmentIds: candidate.segmentIds,
      speakers: candidate.speakers,
      subtitlePath: assRel,
      subtitleSrtPath: srtRel,
      subtitleLineCount: candidate.subtitleLines.length,
      subtitleEventCount: assResult.events.length,
      subtitleWithinBounds: true,
      sourceTimecodePreserved: true,
      noFabricatedSpeech: true,
      createdAt,
    }
  }

  getMedia(
    projectId: string,
    options: { candidateId?: string | null; rangeHeader?: string | null; download?: boolean; head?: boolean } = {},
  ): DeliveryMediaResult {
    const record = this.repo.getProjectClipPipelineRender(projectId)
    if (!record?.output || !record.output.candidates?.length) {
      throw new ClipPipelineError('CLIP_PIPELINE_STATE_NOT_FOUND', '切片尚未生成候选视频')
    }
    const requested = (options.candidateId ?? '').trim()
    const candidate = requested
      ? record.output.candidates.find((item) => item.candidateId === requested || String(item.order) === requested)
      : record.output.candidates[0]
    if (!candidate) {
      throw new ClipPipelineError('CLIP_PIPELINE_INVALID', `未找到候选片段 ${requested || '(空)'}`)
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, candidate.path)
    } catch {
      throw new ClipPipelineError('CLIP_PIPELINE_STATE_NOT_FOUND', '候选视频路径无效')
    }
    if (!existsSync(abs)) {
      throw new ClipPipelineError('CLIP_PIPELINE_STATE_NOT_FOUND', `候选视频 ${candidate.candidateId} 文件不存在`)
    }
    const fileName = candidate.fileName || 'clip-candidate.mp4'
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

export function videoCapabilitySummary(capabilities: OpenMontageClipPipelineCapabilities): string {
  return capabilities.localRenderAvailable ? '本机 FFmpeg 可用' : (capabilities.localRenderReason || '本机 FFmpeg 不可用')
}
