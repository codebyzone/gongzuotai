import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenMontageClipTranscriptOrigin } from '../../shared/openmontage/clipPipeline'
import type {
  OpenMontageDubAlignmentPlan,
  OpenMontageDubCapabilities,
  OpenMontageDubLanguage,
  OpenMontageDubRenderOutput,
  OpenMontageDubReview,
  OpenMontageDubSegmentRenderResult,
  OpenMontageDubTranslation,
  OpenMontageDubTranslationBackendInfo,
  OpenMontageDubTranslationSegment,
  OpenMontageDubTtsProviderOption,
  OpenMontageDubTtsVoice,
  OpenMontageLocalizationDubExtraction,
  OpenMontageLocalizationDubRenderOptions,
  OpenMontageLocalizationDubRenderState,
} from '../../shared/openmontage/localizationDub'
import { OPENMONTAGE_LOCALIZATION_DUB_PIPELINE } from '../../shared/openmontage/localizationDub'
import type { AssetRepository } from '../storage/assetRepository'
import type { SettingsRepository } from '../storage/SettingsRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { WindowsSapiTtsProvider, isLocalHttpUrl, parseWavDurationMs } from '../storybook/StorybookNarrationService'
import { normalizeMuseBaseUrl } from '../muse/types'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { buildTranscriptSrt, parseClipTranscript, type ClipProbeInfo, type ClipTranscriptSourceInput } from './ClipPipelineImport'
import { wrapSubtitleText } from './ClipPipelineRenderer'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import { parseStructuredJson } from './OpenMontageLlmAdapter'
import type { ProjectWorkspaceService } from './ProjectWorkspace'
import { redactSensitiveText } from './ScreenDemoImport'
import {
  LocalizationDubError,
  computeLocalizationDubSourceHash,
  defaultDubLipSyncCapability,
} from './LocalizationDubImport'

export interface LocalizationDubRendererOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  settings?: SettingsRepository
  ttsProvider?: WindowsSapiTtsProvider
  ffmpegPath?: string
  ffprobePath?: string
  now?: () => Date
}

export interface RenderLocalizationDubRequest {
  projectId: string
  extraction: OpenMontageLocalizationDubExtraction
  approved: boolean
  translationReviewConfirmed: boolean
  timingReviewConfirmed: boolean
  pronunciationReviewConfirmed: boolean
}

export interface LocalizationDubSourceProbeResult {
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
  probe: ClipProbeInfo
}

export interface TranslateDubRequest {
  transcript: {
    segments: Array<{ id: string; index: number; startSec: number; endSec: number; speaker: string; speakerLabeled: boolean; text: string }>
    language: string
  }
  sourceLanguage?: string
  targetLanguage: string
  requestedTranslationBackendId?: string
}

interface TranslationTransport {
  info: OpenMontageDubTranslationBackendInfo
  baseUrl: string
  apiKey: string
}

interface ResolvedTranslation {
  transport: TranslationTransport | null
  reason: string | null
}

const OUTPUT_DIR_REL = 'renders/localization-dub'
const SOURCE_EXTENSIONS: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/ogg': '.ogv',
}
const MAX_TRANSCRIPT_ASSET_BYTES = 2 * 1024 * 1024
const MAX_TIME_COMPRESSION = 1.8
const TRANSLATION_TIMEOUT_MS = 90_000
const LANGUAGE_SET = new Set<string>(['zh-CN', 'en-US'])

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

function parseProbeOutput(stdout: string): ClipProbeInfo {
  let parsed: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> }
  try {
    parsed = JSON.parse(stdout) as typeof parsed
  } catch {
    throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', 'ffprobe 输出无法解析')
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

export interface DubAssEvent {
  startSec: number
  endSec: number
  lines: string[]
  segmentId: string
}

export interface DubAssResult {
  buffer: Buffer
  events: DubAssEvent[]
  maxLineChars: number
  lineWithinBounds: true
}

export function buildLocalizationDubAssEvents(alignmentPlan: OpenMontageDubAlignmentPlan, policy: OpenMontageLocalizationDubExtraction['subtitlePolicy']): DubAssEvent[] {
  const events: DubAssEvent[] = []
  const maxChars = Math.max(4, policy.maxCharsPerLine)
  const maxLines = Math.max(1, policy.maxLines)
  const totalDuration = Math.max(0, alignmentPlan.totalDurationSec)
  for (const segment of alignmentPlan.segments) {
    const start = Math.max(0, Math.min(totalDuration, segment.startSec))
    const end = Math.max(start, Math.min(totalDuration, segment.endSec))
    if (end <= start) continue
    const wrapped = wrapSubtitleText(segment.translatedText, maxChars)
    const chunks: string[][] = []
    for (let index = 0; index < wrapped.length; index += maxLines) {
      chunks.push(wrapped.slice(index, index + maxLines))
    }
    const totalChars = chunks.reduce((sum, chunk) => sum + chunk.join('').length, 0) || 1
    let cursor = start
    let consumed = 0
    for (const chunk of chunks) {
      consumed += chunk.join('').length
      const chunkEnd = consumed >= totalChars
        ? end
        : Math.min(end, start + (end - start) * (consumed / totalChars))
      const roundedStart = Math.round(cursor * 100) / 100
      const roundedEnd = Math.max(roundedStart + 0.01, Math.round(chunkEnd * 100) / 100)
      if (roundedStart < totalDuration) {
        events.push({
          startSec: roundedStart,
          endSec: Math.min(totalDuration, roundedEnd),
          lines: chunk,
          segmentId: segment.id,
        })
      }
      cursor = chunkEnd
    }
  }
  events.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  return events
}

export function buildLocalizationDubAss(alignmentPlan: OpenMontageDubAlignmentPlan, policy: OpenMontageLocalizationDubExtraction['subtitlePolicy']): DubAssResult {
  const events = buildLocalizationDubAssEvents(alignmentPlan, policy)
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

function buildDubTargetSrt(events: DubAssEvent[], language: OpenMontageDubLanguage): string {
  if (events.length === 0) return '\n'
  const header = language === 'en-US' ? '' : ''
  return header + events.map((event, index) => (
    `${index + 1}\n${formatSrtTime(event.startSec)} --> ${formatSrtTime(event.endSec)}\n${event.lines.join('\n')}`
  )).join('\n\n') + '\n'
}

function formatSrtTime(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalMillis = Math.round(clamped * 1000)
  const ms = totalMillis % 1000
  const totalSeconds = Math.floor(totalMillis / 1000)
  const s = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  const m = totalMinutes % 60
  const h = Math.floor(totalMinutes / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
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

function extractMessageContent(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as Record<string, unknown>
  const choices = Array.isArray(record.choices) ? record.choices : []
  const first = choices[0] && typeof choices[0] === 'object' ? choices[0] as Record<string, unknown> : null
  if (first) {
    if (typeof first.text === 'string' && first.text.trim()) return first.text
    const message = first.message && typeof first.message === 'object' ? first.message as Record<string, unknown> : null
    if (message) {
      if (typeof message.content === 'string') return message.content
      if (Array.isArray(message.content)) {
        return message.content
          .map((part) => {
            if (typeof part === 'string') return part
            if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
              return String((part as Record<string, unknown>).text)
            }
            return ''
          })
          .join('')
      }
    }
  }
  if (typeof record.output_text === 'string') return record.output_text
  return ''
}

function targetScriptOk(text: string, targetLanguage: OpenMontageDubLanguage): boolean {
  if (targetLanguage === 'zh-CN') return /[\u4e00-\u9fff]/.test(text)
  return /[A-Za-z]/.test(text)
}

function cleanTranslated(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim()
}

export class LocalizationDubRenderer {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly settings?: SettingsRepository
  private readonly ttsProvider: WindowsSapiTtsProvider
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly now: () => Date

  constructor(options: LocalizationDubRendererOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.settings = options.settings
    this.ttsProvider = options.ttsProvider ?? new WindowsSapiTtsProvider()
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

  private resolveTranslation(requestedBackendId?: string): ResolvedTranslation {
    const requested = (requestedBackendId ?? '').trim()
    const backends = this.settings?.listBackendsWithSecrets() ?? []
    if (requested) {
      const matched = backends.find((backend) => backend.id === requested)
      if (!matched) {
        return { transport: null, reason: `指定的翻译后端 ${requested} 不存在` }
      }
      const resolved = this.transportForBackend(matched)
      if (!resolved) {
        return {
          transport: null,
          reason: `指定的翻译后端 ${requested} 不是可用的本机回环文本后端（仅支持回环地址的 Muse2API 或 llm-text；不调用远端付费 API）`,
        }
      }
      return { transport: resolved, reason: null }
    }
    const resolved: TranslationTransport[] = []
    for (const backend of backends) {
      const transport = this.transportForBackend(backend)
      if (transport) resolved.push(transport)
    }
    if (resolved.length === 0) {
      return {
        transport: null,
        reason: '未配置本机回环 Muse2API（启用 chat 能力）或本机回环 llm-text 文本后端；不自动调用远端付费 API，请在「设置 → 后端」配置本机回环文本后端后重试',
      }
    }
    const muse = resolved.find((item) => item.info.backendKind === 'muse2api')
    return { transport: muse ?? resolved[0], reason: null }
  }

  private transportForBackend(backend: ReturnType<SettingsRepository['listBackendsWithSecrets']>[number]): TranslationTransport | null {
    if (backend.kind === 'muse2api' && backend.muse) {
      const muse = backend.muse
      if (muse.capabilities && muse.capabilities.chat === false) return null
      const model = (muse.chatModel ?? '').trim()
      const rawBase = (muse.baseUrl ?? '').trim()
      if (!model || !rawBase || !isLocalHttpUrl(rawBase)) return null
      let baseUrl: string
      try {
        baseUrl = normalizeMuseBaseUrl(rawBase)
      } catch {
        return null
      }
      if (!isLocalHttpUrl(baseUrl)) return null
      return {
        info: {
          backendId: backend.id,
          backendKind: 'muse2api',
          providerId: `muse2api:${backend.name || backend.id}`,
          model,
          isLocal: true,
          loopback: true,
          baseUrlHost: 'loopback',
        },
        baseUrl,
        apiKey: (muse.apiKey ?? '').trim(),
      }
    }
    if (backend.kind === 'llm-text' && backend.text) {
      const text = backend.text
      const rawBase = (text.baseUrl ?? '').trim()
      const model = (text.model ?? '').trim()
      if (!rawBase || !model || !isLocalHttpUrl(rawBase)) return null
      return {
        info: {
          backendId: backend.id,
          backendKind: 'llm-text',
          providerId: `llm-text:${backend.name || backend.id}`,
          model,
          isLocal: true,
          loopback: true,
          baseUrlHost: 'loopback',
        },
        baseUrl: rawBase.replace(/\/+$/, ''),
        apiKey: (text.apiKey ?? '').trim(),
      }
    }
    return null
  }

  async getCapabilities(options: { requestedTranslationBackendId?: string } = {}): Promise<OpenMontageDubCapabilities> {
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
    const translation = this.resolveTranslation(options.requestedTranslationBackendId)
    const ttsProviders: OpenMontageDubTtsProviderOption[] = []
    let ttsReason: string | null = null
    try {
      const voices = await this.ttsProvider.listVoices()
      const mapped: OpenMontageDubTtsVoice[] = voices
        .filter((voice) => voice.language === 'zh-CN' || voice.language === 'en-US')
        .map((voice) => ({
          id: voice.id,
          label: voice.label,
          language: voice.language as OpenMontageDubLanguage,
          isLocal: true as const,
        }))
      if (mapped.length > 0) {
        const languages = [...new Set(mapped.map((voice) => voice.language))]
        ttsProviders.push({
          value: 'local-windows-sapi',
          label: this.ttsProvider.label || 'Windows 本地语音（完全离线）',
          providerId: this.ttsProvider.id,
          isLocal: true,
          languages,
          voices: mapped,
        })
      } else {
        ttsReason = '未检测到本机 Windows 中文/英文系统语音包（Windows SAPI）；请在系统语音设置安装中文与英文语音后重试'
      }
    } catch (cause) {
      ttsReason = `读取本机 Windows 系统语音列表失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 160)}`
    }
    return {
      localRenderAvailable: issues.length === 0,
      localRenderReason: issues.length > 0 ? issues.join('；') : null,
      ffmpegPath: this.ffmpegPath,
      ffprobePath: this.ffprobePath,
      transcriptMode: 'embedded_or_provided_only',
      translationAvailable: translation.transport !== null,
      translationProvider: translation.transport?.info ?? null,
      translationReason: translation.reason,
      ttsAvailable: ttsProviders.length > 0,
      ttsReason,
      ttsProviders,
      lipSyncAvailable: false,
      activeProvider: 'local-ffmpeg-dub',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '翻译仅调用本机回环文本后端（Muse2API/LLM），TTS 仅使用本机 Windows SAPI 本地语音，媒体处理仅使用本机 FFmpeg；零付费、零远端、不克隆原说话人声音、不做唇同步。',
    }
  }

  async getRenderOptions(extraction?: OpenMontageLocalizationDubExtraction): Promise<OpenMontageLocalizationDubRenderOptions> {
    const capabilities = await this.getCapabilities()
    let rendererAvailable = capabilities.localRenderAvailable && capabilities.ttsAvailable
    let rendererReason = capabilities.localRenderReason ?? capabilities.ttsReason
    if (extraction) {
      const provider = capabilities.ttsProviders.find((item) => item.providerId === extraction.provider.ttsProviderId)
      const voice = provider?.voices.find((item) => item.id === extraction.provider.ttsVoiceId && item.language === extraction.targetLanguage)
      if (!voice) {
        rendererAvailable = false
        rendererReason = `当前本机 TTS 缺少目标语言 ${extraction.targetLanguage} 的音色「${extraction.provider.ttsVoiceId}」，无法渲染目标语配音`
      }
    }
    return {
      rendererAvailable,
      rendererReason: rendererAvailable ? null : (rendererReason || '本机视频翻译渲染环境不可用'),
      ffmpegStageNote: '本机 FFmpeg 保留源视频画面与时序，按源时间码逐段对齐本机 TTS 目标语配音、替换原音轨并烧录目标语 ASS 字幕；同时输出带原音轨的独立原语版本与原语/目标语 SRT；不做唇同步、不克隆原声音；渲染前需人工复核语义误差、时序对齐与发音。',
      reviewRequired: true,
      lipSyncAvailable: false,
    }
  }

  computePlanHash(extraction: OpenMontageLocalizationDubExtraction): string {
    return computeLocalizationDubSourceHash(extraction)
  }

  async probeSource(assetId: string): Promise<LocalizationDubSourceProbeResult> {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频「${asset.name}」内容不可读或为空`)
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const tmpDir = join(tmpdir(), `paipiange-dub-probe-${randomUUID()}`)
    mkdirSync(tmpDir, { recursive: true })
    const file = join(tmpDir, `source${sourceExtension(asset.mimeType, asset.name)}`)
    try {
      writeFileSync(file, bytes)
      const { stdout } = await runProcess(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
      ], tmpDir, 60_000)
      let probe: ClipProbeInfo
      try {
        probe = parseProbeOutput(stdout)
      } catch (cause) {
        if (cause instanceof LocalizationDubError) {
          throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频「${asset.name}」无法通过 ffprobe 探测`)
        }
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
      if (cause instanceof LocalizationDubError) throw cause
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_SOURCE_INVALID',
        `翻译源视频「${asset.name}」探测失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)}`,
      )
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  readTranscriptAsset(assetId: string): ClipTranscriptSourceInput {
    const asset = this.assets.getById(assetId)
    if (!asset || asset.deletedAt !== null) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', `转录素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', `转录素材「${asset.name}」内容不可读或为空`)
    }
    if (bytes.byteLength > MAX_TRANSCRIPT_ASSET_BYTES) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', `转录素材「${asset.name}」超过 2MB 上限`)
    }
    if (bytes.includes(0)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSCRIPT_INVALID', `转录素材「${asset.name}」不是文本文件（包含二进制内容）`)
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
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频素材 ${assetId} 不存在或已删除`)
    }
    const bytes = this.assets.readVerifiedContent(assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频「${asset.name}」内容不可读或为空`)
    }
    const tmpDir = join(tmpdir(), `paipiange-dub-subs-${randomUUID()}`)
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

  async translate(request: TranslateDubRequest): Promise<OpenMontageDubTranslation> {
    const target = (request.targetLanguage ?? '').trim()
    if (!LANGUAGE_SET.has(target)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'targetLanguage 仅支持 zh-CN 或 en-US')
    }
    const targetLanguage = target as OpenMontageDubLanguage
    const transcript = parseClipTranscript({
      originHint: 'provided_timed',
      sourceName: 'translation-input',
      sourceAssetId: null,
      sourceSha256: '',
      text: request.transcript.segments
        .map((segment) => `[${formatSrtTime(segment.startSec)} - ${formatSrtTime(segment.endSec)}] ${segment.text}`)
        .join('\n'),
      sourceDurationSec: Math.max(1, ...request.transcript.segments.map((segment) => segment.endSec)) + 1,
    })
    const detected = transcript.language
    const sourceRaw = (request.sourceLanguage ?? '').trim()
    let sourceLanguage: OpenMontageDubLanguage
    if (sourceRaw && sourceRaw !== 'auto') {
      if (!LANGUAGE_SET.has(sourceRaw)) {
        throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'sourceLanguage 仅支持 auto、zh-CN 或 en-US')
      }
      if (detected !== 'unknown' && detected !== sourceRaw) {
        throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', `声明的源语言 ${sourceRaw} 与转录文本检测语言 ${detected} 不一致，请核对转录或源语言设置`)
      }
      sourceLanguage = sourceRaw as OpenMontageDubLanguage
    } else {
      if (detected === 'unknown') {
        throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', '无法从转录文本判断源语言，请显式提供 sourceLanguage')
      }
      sourceLanguage = detected
    }
    if (sourceLanguage === targetLanguage) {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', `源语言与目标语言不能相同（${sourceLanguage}）；请选择另一种目标语言（zh-CN ↔ en-US）`)
    }
    const resolved = this.resolveTranslation(request.requestedTranslationBackendId)
    if (!resolved.transport) {
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_TRANSLATION_UNAVAILABLE',
        resolved.reason || '未配置本机回环文本翻译后端（不调用远端付费 API）',
      )
    }
    const transport = resolved.transport
    const segments = request.transcript.segments.map((segment) => ({ id: segment.id, text: segment.text }))
    const systemPrompt = [
      `You are a professional subtitle and dubbing translator. Translate every source segment from ${sourceLanguage} to ${targetLanguage}.`,
      'Rules:',
      '1. Preserve meaning, names, numbers, tone and intent faithfully. Do not add, omit or invent content.',
      '2. Translate each segment independently; keep the same id and order; do not merge or split segments.',
      '3. Keep each translation concise enough to be spoken within the original segment duration when possible.',
      '4. Return ONLY strict JSON with shape {"translations":[{"id":"seg-001","text":"..."}]} — no markdown, no commentary.',
    ].join('\n')
    const userPrompt = JSON.stringify({ sourceLanguage, targetLanguage, segments })
    const endpoint = `${transport.baseUrl}/chat/completions`
    let response: Response
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TRANSLATION_TIMEOUT_MS)
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(transport.apiKey ? { authorization: `Bearer ${transport.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: transport.info.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          stream: false,
        }),
        signal: controller.signal,
      })
    } catch (cause) {
      clearTimeout(timer)
      const message = controller.signal.aborted
        ? `本机回环翻译请求超时（>${TRANSLATION_TIMEOUT_MS}ms）`
        : `本机回环翻译请求失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_FAILED', message)
    }
    clearTimeout(timer)
    if (!response.ok) {
      let detail = ''
      try {
        detail = (await response.text()).slice(0, 300)
      } catch { /* ignore */ }
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_TRANSLATION_FAILED',
        `本机回环翻译后端返回 HTTP ${response.status}${detail ? `：${redactBridgeText(detail)}` : ''}`,
        { status: response.status, backendKind: transport.info.backendKind },
      )
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_FAILED', '本机回环翻译后端返回了非 JSON 响应')
    }
    const content = extractMessageContent(body)
    if (!content.trim()) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_FAILED', '本机回环翻译响应缺少 choices[0].message.content 文本')
    }
    let parsed: unknown
    try {
      parsed = parseStructuredJson(content)
    } catch (cause) {
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_TRANSLATION_INVALID',
        `翻译结果不是合法 JSON：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 160)}`,
      )
    }
    const rawList = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).translations))
        ? (parsed as Record<string, unknown>).translations as unknown[]
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).segments))
          ? (parsed as Record<string, unknown>).segments as unknown[]
          : null
    if (!rawList) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', '翻译结果 JSON 缺少 translations 数组')
    }
    const byId = new Map<string, string>()
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const id = typeof record.id === 'string' ? record.id.trim() : ''
      const text = cleanTranslated(record.text ?? record.translatedText ?? record.translation)
      if (!id || !text) {
        throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', '翻译结果包含空片段 ID 或空译文')
      }
      if (text.length > 1200) {
        throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `片段 ${id} 译文超过 1200 字符上限`)
      }
      if (!targetScriptOk(text, targetLanguage)) {
        throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `片段 ${id} 译文不是目标语言 ${targetLanguage}（缺少目标语言文字），可能存在模型未翻译`)
      }
      if (byId.has(id)) {
        throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果包含重复片段 ${id}`)
      }
      byId.set(id, text)
    }
    const expectedIds = new Set(request.transcript.segments.map((segment) => segment.id))
    const extra = [...byId.keys()].filter((id) => !expectedIds.has(id))
    if (extra.length > 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果包含源转录不存在的片段：${extra.join('、')}`)
    }
    const translatedSegments: OpenMontageDubTranslationSegment[] = request.transcript.segments.map((segment) => {
      const text = byId.get(segment.id)
      if (!text) {
        throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果缺少转录片段 ${segment.id}，禁止跳过或虚构片段`)
      }
      return {
        id: segment.id,
        index: segment.index,
        startSec: segment.startSec,
        endSec: segment.endSec,
        sourceStartTimecode: '',
        sourceEndTimecode: '',
        speaker: segment.speaker,
        speakerLabeled: segment.speakerLabeled,
        sourceText: segment.text,
        translatedText: text,
        targetCharCount: text.replace(/\s+/g, '').length,
        targetWordCount: text.split(/\s+/).filter(Boolean).length,
      }
    })
    return {
      mode: 'local_llm_translation',
      backend: transport.info,
      sourceLanguage,
      targetLanguage,
      callCount: 1,
      promptVersion: 'localization-dub-v1',
      segments: translatedSegments,
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: `由本机回环后端 ${transport.info.providerId}（${transport.info.model}）真实调用翻译 1 次，逐段保留源时间码与说话人；未调用远端付费翻译服务，译文需人工复核语义与发音。`,
    }
  }

  async render(request: RenderLocalizationDubRequest): Promise<OpenMontageLocalizationDubRenderState> {
    const { projectId, extraction } = request
    if (!request.approved) {
      throw new LocalizationDubError('LOCALIZATION_DUB_PLAN_NOT_APPROVED', '需要先核对译文、授权、时间码、字幕与预算并显式确认（approvePlan: true）后才能渲染')
    }
    if (
      !extraction
      || extraction.pipeline !== OPENMONTAGE_LOCALIZATION_DUB_PIPELINE
      || extraction.manifest?.name !== OPENMONTAGE_LOCALIZATION_DUB_PIPELINE
      || !Array.isArray(extraction.alignmentPlan?.segments)
      || extraction.alignmentPlan.segments.length === 0
      || !Array.isArray(extraction.translation?.segments)
      || extraction.translation.segments.length !== extraction.alignmentPlan.segments.length
      || !extraction.sourceVideo
      || !extraction.transcript?.segments?.length
    ) {
      throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', '视频翻译提取结果缺少 manifest、源视频、转录、译文或对齐计划')
    }
    if (extraction.provider.lipSync.available || extraction.provider.providerLipSyncUsed) {
      throw new LocalizationDubError('LOCALIZATION_DUB_PROVIDER_UNAVAILABLE', '当前路径禁止启用未验证的唇同步供应商')
    }
    if (request.translationReviewConfirmed !== true) {
      throw new LocalizationDubError('LOCALIZATION_DUB_REVIEW_REQUIRED', '需要先人工复核逐段译文语义与误差并勾选确认（translationReviewConfirmed: true）后才能渲染')
    }
    if (request.timingReviewConfirmed !== true) {
      throw new LocalizationDubError('LOCALIZATION_DUB_REVIEW_REQUIRED', '需要先人工复核原视频时序与目标语配音对齐计划并勾选确认（timingReviewConfirmed: true）后才能渲染')
    }
    if (request.pronunciationReviewConfirmed !== true) {
      throw new LocalizationDubError('LOCALIZATION_DUB_REVIEW_REQUIRED', '需要先人工复核目标语发音、音色与听感确认（pronunciationReviewConfirmed: true）后才能渲染')
    }
    const capabilities = await this.getCapabilities()
    if (!capabilities.localRenderAvailable) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE', capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
    }
    const providerOption = capabilities.ttsProviders.find((item) => item.providerId === extraction.provider.ttsProviderId)
    const voice = providerOption?.voices.find((item) => item.id === extraction.provider.ttsVoiceId && item.language === extraction.targetLanguage)
    if (!providerOption || !voice) {
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
        `当前本机 TTS 缺少目标语言 ${extraction.targetLanguage} 的音色「${extraction.provider.ttsVoiceId}」，无法渲染目标语配音`,
      )
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    const planHash = this.computePlanHash(extraction)
    const timestamp = this.now().toISOString()
    const review: OpenMontageDubReview = {
      required: true,
      confirmed: true,
      confirmedAt: timestamp,
      method: 'manual',
      outcome: 'accepted',
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
      instructions: '渲染前人工逐段核对译文语义误差、原视频时序对齐与目标语发音/听感，并确认源素材与翻译/合成授权。',
      note: '人工复核确认：逐段译文由本机回环文本后端真实生成，目标语配音由本机 TTS 合成并替换原音轨；未克隆原声音、未使用供应商唇同步。',
    }
    const state: OpenMontageLocalizationDubRenderState = {
      projectId,
      pipeline: OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
      status: 'rendering',
      approved: true,
      approvedAt: timestamp,
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
      review,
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
    this.repo.saveProjectLocalizationDubRender(projectId, state)
    try {
      const output = await this.renderDub({ projectId, extraction, projectRoot, review })
      state.status = 'succeeded'
      state.output = output
      state.warnings = extraction.warnings
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectLocalizationDubRender(projectId, state)
      return state
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '视频翻译渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = redactSensitiveText(message).text
      state.updatedAt = this.now().toISOString()
      this.repo.saveProjectLocalizationDubRender(projectId, state)
      if (cause instanceof LocalizationDubError) throw cause
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `视频翻译渲染失败：${message}`)
    }
  }

  private async renderDub(input: {
    projectId: string
    extraction: OpenMontageLocalizationDubExtraction
    projectRoot: string
    review: OpenMontageDubReview
  }): Promise<OpenMontageDubRenderOutput> {
    const { projectId, extraction, projectRoot, review } = input
    const source = extraction.sourceVideo
    const bytes = this.assets.readVerifiedContent(source.assetId)
    if (!bytes || bytes.byteLength === 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `渲染时无法读取翻译源视频「${source.name}」，已中止`)
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex')
    if (actualSha !== source.sha256) {
      throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `翻译源视频「${source.name}」内容摘要已变化，拒绝使用过期源文件渲染`)
    }
    const inputsRel = `${OUTPUT_DIR_REL}/inputs`
    const ttsRelDir = `${OUTPUT_DIR_REL}/tts`
    const sourceRel = `${inputsRel}/${source.id}${sourceExtension(source.mimeType, source.name)}`
    mkdirSync(safeProjectFile(projectRoot, inputsRel), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, ttsRelDir), { recursive: true })
    mkdirSync(safeProjectFile(projectRoot, OUTPUT_DIR_REL), { recursive: true })
    writeAtomic(safeProjectFile(projectRoot, sourceRel), bytes)

    const { width, height, fps, subtitlePolicy, alignmentPlan, translation } = extraction
    const totalDuration = alignmentPlan.totalDurationSec
    if (!(totalDuration > 0)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', '对齐计划缺少有效源视频总时长')
    }
    const assResult = buildLocalizationDubAss(alignmentPlan, subtitlePolicy)
    if (assResult.events.length === 0) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', '目标语字幕事件为空')
    }
    for (const event of assResult.events) {
      if (event.startSec < -0.001 || event.endSec > totalDuration + 0.001 || event.endSec <= event.startSec) {
        throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `目标语字幕时间越界（${event.segmentId}）`)
      }
      if (event.lines.length > subtitlePolicy.maxLines || event.lines.some((line) => line.length > subtitlePolicy.maxCharsPerLine)) {
        throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `目标语字幕行数或行长超出安全区策略（${event.segmentId}）`)
      }
    }
    const assRel = `${OUTPUT_DIR_REL}/target.ass`
    const targetSrtRel = `${OUTPUT_DIR_REL}/target.srt`
    const originalSrtRel = `${OUTPUT_DIR_REL}/original.srt`
    const dubOutRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-dub.mp4`
    const dubTempRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-${randomUUID().slice(0, 8)}.tmp.mp4`
    const originalOutRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-original.mp4`
    const originalTempRel = `${OUTPUT_DIR_REL}/${projectId.slice(0, 8)}-${randomUUID().slice(0, 8)}.orig.tmp.mp4`
    writeAtomic(safeProjectFile(projectRoot, assRel), assResult.buffer)
    writeAtomic(safeProjectFile(projectRoot, targetSrtRel), Buffer.from(buildDubTargetSrt(assResult.events, extraction.targetLanguage), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, originalSrtRel), Buffer.from(buildTranscriptSrt(extraction.transcript), 'utf8'))

    const translationById = new Map(translation.segments.map((segment) => [segment.id, segment]))
    const ttsPaths: string[] = []
    const segmentResults: OpenMontageDubSegmentRenderResult[] = []
    const filters: string[] = []
    const audioLabels: string[] = []
    for (let index = 0; index < alignmentPlan.segments.length; index += 1) {
      const segment = alignmentPlan.segments[index]
      const translated = translationById.get(segment.transcriptSegmentId)
      if (!translated) {
        throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `对齐片段 ${segment.id} 缺少译文`)
      }
      const segmentDuration = Math.max(0.05, segment.endSec - segment.startSec)
      let synthesized: { data: Buffer; mimeType: string; durationMs: number }
      try {
        synthesized = await this.ttsProvider.synthesize({
          text: translated.translatedText,
          language: extraction.targetLanguage,
          voiceId: extraction.provider.ttsVoiceId ?? voiceIdFallback(extraction),
          rate: 1,
        })
      } catch (cause) {
        throw new LocalizationDubError(
          'LOCALIZATION_DUB_RENDER_FAILED',
          `本机 TTS 合成第 ${segment.order} 段目标语配音失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)}`,
        )
      }
      if (!synthesized.data || synthesized.data.byteLength === 0) {
        throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `本机 TTS 第 ${segment.order} 段返回空音频`)
      }
      const headerMs = synthesized.mimeType === 'audio/wav' ? parseWavDurationMs(synthesized.data) : 0
      const rawDurationSec = Math.max(0.05, (headerMs > 0 ? headerMs : synthesized.durationMs) / 1000)
      const roundRaw = Math.round(rawDurationSec * 1000) / 1000
      const ttsRel = `${ttsRelDir}/${segment.id}.wav`
      const ttsAbs = safeProjectFile(projectRoot, ttsRel)
      writeAtomic(ttsAbs, synthesized.data)
      ttsPaths.push(ttsRel)
      let speedFactor = 1
      let alignmentMode: OpenMontageDubSegmentRenderResult['alignmentMode']
      if (roundRaw > segmentDuration + 0.03) {
        speedFactor = roundRaw / segmentDuration
        if (speedFactor > MAX_TIME_COMPRESSION) {
          throw new LocalizationDubError(
            'LOCALIZATION_DUB_RENDER_FAILED',
            `第 ${segment.order} 段目标语配音时长 ${roundRaw.toFixed(2)}s 超出源片段 ${segmentDuration.toFixed(2)}s 的 ${MAX_TIME_COMPRESSION.toFixed(1)} 倍加速上限；请人工复核译文长度或调整译文后重试，禁止强行挤压失真`,
          )
        }
        alignmentMode = 'time_compressed'
      } else if (roundRaw < segmentDuration - 0.03) {
        alignmentMode = 'padded'
      } else {
        alignmentMode = 'native'
      }
      const audioStartSec = Math.round(segment.startSec * 1000) / 1000
      const audioEndSec = Math.round(segment.endSec * 1000) / 1000
      const startMs = Math.max(0, Math.round(segment.startSec * 1000))
      const tempoFilter = speedFactor > 1.001 ? `,atempo=${Math.min(2, speedFactor).toFixed(4)}` : ''
      const inputIndex = index + 1
      const label = `pos${index}`
      filters.push(
        `[${inputIndex}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo${tempoFilter},apad=whole_dur=${segmentDuration.toFixed(3)},atrim=0:${segmentDuration.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${startMs}|${startMs}[${label}]`,
      )
      audioLabels.push(label)
      segmentResults.push({
        id: segment.id,
        order: segment.order,
        transcriptSegmentId: segment.transcriptSegmentId,
        startSec: segment.startSec,
        endSec: segment.endSec,
        durationSec: segmentDuration,
        speaker: segment.speaker,
        sourceText: segment.sourceText,
        translatedText: segment.translatedText,
        subtitleLineCount: 1,
        ttsProviderId: providerTtsId(extraction),
        ttsVoiceId: extraction.provider.ttsVoiceId ?? voiceIdFallback(extraction),
        ttsLanguage: extraction.targetLanguage,
        ttsSourceDurationSec: roundRaw,
        ttsDurationSec: Math.round(Math.min(segmentDuration, roundRaw / speedFactor) * 1000) / 1000,
        alignmentMode,
        speedFactor: Math.round(speedFactor * 1000) / 1000,
        audioStartSec,
        audioEndSec,
        withinSegment: true,
        audioSha256: createHash('sha256').update(synthesized.data).digest('hex'),
        audioSizeBytes: synthesized.data.byteLength,
      })
    }

    filters.push('[0:v]subtitles=' + assRel + '[vout]')
    if (audioLabels.length === 1) {
      filters.push(`[${audioLabels[0]}]apad=whole_dur=${totalDuration.toFixed(3)},atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[dubfinal]`)
    } else {
      filters.push(`${audioLabels.map((label) => `[${label}]`).join('')}amix=inputs=${audioLabels.length}:normalize=0:dropout_transition=0:duration=longest,apad=whole_dur=${totalDuration.toFixed(3)},atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[dubfinal]`)
    }

    const dubOutAbs = safeProjectFile(projectRoot, dubOutRel)
    const dubTempAbs = safeProjectFile(projectRoot, dubTempRel)
    const dubArgs = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', sourceRel,
      ...ttsPaths.flatMap((path) => ['-i', path]),
      '-filter_complex', filters.join(';'),
      '-map', '[vout]', '-map', '[dubfinal]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-t', totalDuration.toFixed(3),
      '-movflags', '+faststart',
      dubTempAbs,
    ]
    try {
      await runProcess(this.ffmpegPath, dubArgs, projectRoot, 360_000)
      rmSync(dubOutAbs, { force: true })
      renameSync(dubTempAbs, dubOutAbs)
    } catch (cause) {
      rmSync(dubTempAbs, { force: true })
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_RENDER_FAILED',
        `视频翻译本机 FFmpeg 合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`,
      )
    }

    const originalOutAbs = safeProjectFile(projectRoot, originalOutRel)
    const originalTempAbs = safeProjectFile(projectRoot, originalTempRel)
    const originalArgs = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', sourceRel,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-t', totalDuration.toFixed(3),
      '-movflags', '+faststart',
      originalTempAbs,
    ]
    try {
      await runProcess(this.ffmpegPath, originalArgs, projectRoot, 360_000)
      rmSync(originalOutAbs, { force: true })
      renameSync(originalTempAbs, originalOutAbs)
    } catch (cause) {
      rmSync(originalTempAbs, { force: true })
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_RENDER_FAILED',
        `原语独立版本本机 FFmpeg 输出失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 400)}`,
      )
    }

    const { stdout } = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', dubOutAbs,
    ], projectRoot, 60_000)
    const probe = parseProbeOutput(stdout)
    if (!probe.hasVideo || !probe.hasAudio || !probe.width || !probe.height) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', '目标语配音输出探测失败：缺少有效视频或音频流')
    }
    if (Math.abs(probe.width - width) > 1 || Math.abs(probe.height - height) > 1) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `目标语输出分辨率 ${probe.width}x${probe.height} 与源视频 ${width}x${height} 不一致`)
    }
    if (Math.abs(probe.durationSec - totalDuration) > Math.max(0.5, totalDuration * 0.08)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', `目标语输出时长 ${probe.durationSec.toFixed(2)}s 与源视频 ${totalDuration.toFixed(2)}s 偏差过大`)
    }
    const origProbeResult = await runProcess(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', originalOutAbs,
    ], projectRoot, 60_000)
    const origProbe = parseProbeOutput(origProbeResult.stdout)
    if (!origProbe.hasVideo || !origProbe.width || !origProbe.height) {
      throw new LocalizationDubError('LOCALIZATION_DUB_RENDER_FAILED', '原语独立版本探测失败：缺少有效视频流')
    }
    const outBytes = readFileSync(dubOutAbs)
    const origBytes = readFileSync(originalOutAbs)
    const sha256 = createHash('sha256').update(outBytes).digest('hex')
    const createdAt = this.now().toISOString()
    const fileName = `localization-dub-${projectId.slice(0, 8)}-dub.mp4`
    const originalFileName = `localization-dub-${projectId.slice(0, 8)}-original.mp4`
    const subtitleLineCount = assResult.events.reduce((sum, event) => sum + event.lines.length, 0)
    const maxDrift = segmentResults.reduce((max, segment) => Math.max(
      max,
      Math.abs(segment.audioStartSec - segment.startSec),
      Math.abs(segment.audioEndSec - segment.endSec),
    ), 0)
    const output: OpenMontageDubRenderOutput = {
      path: dubOutRel,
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
      originalPath: originalOutRel,
      originalFileName,
      originalSizeBytes: origBytes.byteLength,
      originalSha256: createHash('sha256').update(origBytes).digest('hex'),
      originalSubtitleSrtPath: originalSrtRel,
      targetSubtitleSrtPath: targetSrtRel,
      subtitlePath: assRel,
      subtitleLineCount,
      subtitleEventCount: assResult.events.length,
      subtitleWithinBounds: true,
      transcriptOrigin: extraction.transcript.origin,
      sourceLanguage: extraction.sourceLanguage,
      targetLanguage: extraction.targetLanguage,
      translationBackend: extraction.translation.backend,
      ttsProviderId: providerTtsId(extraction),
      ttsVoiceId: extraction.provider.ttsVoiceId ?? voiceIdFallback(extraction),
      segments: segmentResults,
      segmentCount: segmentResults.length,
      allSegmentsWithinTiming: true,
      timingMaxDriftSec: Math.round(maxDrift * 1000) / 1000,
      sourceTimingPreserved: true,
      originalAudioReplaced: true,
      originalAudioRetained: false,
      voiceCloned: false,
      providerLipSyncUsed: false,
      translationActual: true,
      translationSourceSegmentsPreserved: true,
      review,
      planPath: `${OUTPUT_DIR_REL}/plan.json`,
      licensesPath: `${OUTPUT_DIR_REL}/licenses.json`,
      consentPath: `${OUTPUT_DIR_REL}/consent.json`,
      budgetPath: `${OUTPUT_DIR_REL}/budget.json`,
      sourcesPath: `${OUTPUT_DIR_REL}/localization-dub.sources.json`,
      createdAt,
    }
    writeAtomic(safeProjectFile(projectRoot, output.planPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      pipeline: extraction.pipeline,
      manifest: extraction.manifest,
      playbook: extraction.playbook,
      sourceVideo: source,
      transcript: extraction.transcript,
      translation,
      alignmentPlan,
      subtitlePolicy,
      review,
      segments: segmentResults,
      outputs: output,
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.licensesPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      licenses: extraction.licenses,
      consent: extraction.consent,
      note: '源视频为用户上传并声明授权；源画面/语音/翻译改编授权、本机回环翻译授权与本机 TTS 合成授权均已显式确认；不克隆原声音、不做唇同步、不调用远端付费服务。',
    }, null, 2), 'utf8'))
    writeAtomic(safeProjectFile(projectRoot, output.consentPath), Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: createdAt,
      projectId,
      consent: extraction.consent,
      lipSync: extraction.provider.lipSync,
      review,
      declarations: {
        sourceRightsAuthorized: true,
        translationAuthorized: true,
        voiceSynthesisAuthorized: true,
        costConfirmed: true,
        sourceAudioReplaced: true,
        voiceCloned: false,
        providerLipSyncUsed: false,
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
      manifest: extraction.manifest,
      playbook: extraction.playbook,
      sourceVideo: source,
      transcript: extraction.transcript,
      translation,
      alignmentPlan,
      subtitlePolicy,
      consent: extraction.consent,
      lipSync: extraction.provider.lipSync,
      review,
      licenses: extraction.licenses,
      budget: extraction.budget,
      provider: extraction.provider,
      capabilities: extraction.capabilities,
      output,
      declarations: {
        renderRuntime: 'local-ffmpeg-localization-dub',
        localOnly: true,
        translationActual: true,
        translationBackendKind: extraction.translation.backend.backendKind,
        translationBackendModel: extraction.translation.backend.model,
        translationBackendLoopback: true,
        translationSourceSegmentsPreserved: true,
        transcriptFromProvidedOrEmbedded: true,
        transcriptOrigin: extraction.transcript.origin,
        speechFabricated: false,
        ttsActual: true,
        ttsProviderId: providerTtsId(extraction),
        ttsVoiceId: extraction.provider.ttsVoiceId ?? voiceIdFallback(extraction),
        ttsLocal: true,
        voiceCloned: false,
        providerLipSyncUsed: false,
        sourceTimingPreserved: true,
        originalAudioReplaced: true,
        originalAudioRetained: false,
        originalLanguageVersionPath: originalOutRel,
        originalLanguageVersionSha256: output.originalSha256,
        dubbedVersionPath: dubOutRel,
        originalSubtitleSrtPath: originalSrtRel,
        targetSubtitleSrtPath: targetSrtRel,
        subtitleBurnedIn: true,
        subtitleWithinBounds: true,
        remoteProvidersUsed: [],
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        renderImplementation: `按源视频时间码对 ${segmentResults.length} 段目标语 TTS 配音对齐并替换原音轨，烧录目标语 ASS 字幕，同时输出含原音轨的独立原语版本与双语 SRT`,
      },
    }, null, 2), 'utf8'))
    return output
  }

  getMedia(
    projectId: string,
    options: { rangeHeader?: string | null; download?: boolean; head?: boolean; track?: string | null } = {},
  ): DeliveryMediaResult {
    const record = this.repo.getProjectLocalizationDubRender(projectId)
    const output = record?.output
    if (!output?.path) {
      throw new LocalizationDubError('LOCALIZATION_DUB_STATE_NOT_FOUND', '视频翻译尚未渲染完成')
    }
    const track = (options.track ?? 'dub').trim().toLowerCase()
    if (track !== 'dub' && track !== 'original') {
      throw new LocalizationDubError('LOCALIZATION_DUB_STATE_NOT_FOUND', `不支持的媒体版本「${options.track}」（仅支持 dub 或 original）`)
    }
    const relativePath = track === 'original' ? output.originalPath : output.path
    const fileName = track === 'original' ? output.originalFileName : output.fileName
    if (!relativePath) {
      throw new LocalizationDubError('LOCALIZATION_DUB_STATE_NOT_FOUND', '原语独立版本尚未渲染完成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, relativePath)
    } catch {
      throw new LocalizationDubError('LOCALIZATION_DUB_STATE_NOT_FOUND', '视频翻译成片路径无效')
    }
    if (!existsSync(abs)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_STATE_NOT_FOUND', '视频翻译成片文件不存在')
    }
    const bytes = readFileSync(abs)
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Localization-Dub-Track': track,
    }
    if (options.download === true && selection.status !== 416) {
      const safeName = (fileName || 'localization-dub.mp4').replace(/["\\\r\n]/g, '_')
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

function providerTtsId(extraction: OpenMontageLocalizationDubExtraction): string {
  return extraction.provider.ttsProviderId || 'windows-sapi'
}

function voiceIdFallback(extraction: OpenMontageLocalizationDubExtraction): string {
  const provider = extraction.capabilities.ttsProviders.find((item) => item.providerId === extraction.provider.ttsProviderId)
  return provider?.voices.find((voice) => voice.language === extraction.targetLanguage)?.id
    ?? provider?.voices[0]?.id
    ?? ''
}

export function localizationDubCapabilitySummary(capabilities: OpenMontageDubCapabilities): string {
  return capabilities.localRenderAvailable ? '本机 FFmpeg 可用' : (capabilities.localRenderReason || '本机 FFmpeg 不可用')
}

export { defaultDubLipSyncCapability }
