import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type {
  OpenMontageReferenceAnalysisReport,
  OpenMontageReferenceConcept,
  OpenMontageReferenceConceptId,
  OpenMontageReferenceContactSheet,
  OpenMontageReferenceExtraction,
  OpenMontageReferenceFiveAspect,
  OpenMontageReferenceKeyframe,
  OpenMontageReferenceMediaInfo,
  OpenMontageReferencePreviewOptions,
  OpenMontageReferencePreviewOutput,
  OpenMontageReferencePreviewState,
  OpenMontageReferenceRhythmInfo,
  OpenMontageReferenceShot,
  OpenMontageReferenceShotsInfo,
  OpenMontageReferenceTranscriptInfo,
  OpenMontageReferenceTranscriptSegment,
} from '../../shared/openmontage/referenceAnalysis'
import { OPENMONTAGE_REFERENCE_CONCEPT_IDS, OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC } from '../../shared/openmontage/referenceAnalysis'
import type { AssetRepository } from '../storage/assetRepository'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import { safeProjectFile, writeAtomic } from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export type ReferenceAnalysisErrorCode =
  | 'REFERENCE_INVALID'
  | 'REFERENCE_SOURCE_INVALID'
  | 'REFERENCE_SOURCE_UNAUTHORIZED'
  | 'REFERENCE_SOURCE_AUTH_FAILED'
  | 'REFERENCE_IMPORT_NOT_FOUND'
  | 'REFERENCE_CONCEPT_NOT_FOUND'
  | 'REFERENCE_PLAN_NOT_APPROVED'
  | 'REFERENCE_KEYFRAME_MISSING'
  | 'REFERENCE_RENDER_FAILED'
  | 'REFERENCE_STATE_NOT_FOUND'
  | 'REFERENCE_SERVICE_UNAVAILABLE'

export class ReferenceAnalysisError extends Error {
  constructor(
    readonly code: ReferenceAnalysisErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ReferenceAnalysisError'
  }
}

export interface ReferenceAnalysisServiceOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  assets: AssetRepository
  ffmpegPath?: string
  ffprobePath?: string
  fetchImpl?: typeof fetch
  lookupHost?: (hostname: string, options: { all: true }) => Promise<Array<{ address: string }>>
  now?: () => Date
  maxDownloadBytes?: number
}

export interface AnalyzeReferenceInput {
  projectTitle: string
  briefText: string
  sourceMode: 'asset' | 'url'
  assetId?: string | null
  sourceUrl?: string | null
  sourceLabel: string
  rightsNote: string
  sourceLicense?: string | null
  sourceAttribution?: string | null
  transcriptText?: string | null
  notes?: string | null
}

export interface AnalyzeReferenceResult {
  extraction: OpenMontageReferenceExtraction
  files: Map<string, Buffer>
}

const FPS = 30
const MAX_KEYFRAMES = 9
const MAX_DOWNLOAD_BYTES_DEFAULT = 200 * 1024 * 1024
const MAX_REDIRECTS = 3
const PREVIEW_WIDTH = 1280
const PREVIEW_HEIGHT = 720
const BEAT_DURATION_SEC = 3

function hashBuffer(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const millis = Math.round((safe - Math.floor(safe)) * 1000)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(Math.min(999, millis)).padStart(3, '0')}`
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds)
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const centis = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100))
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
}

function aspectLabel(width: number, height: number): string {
  if (!width || !height) return 'unknown'
  const ratio = width / height
  if (Math.abs(ratio - 16 / 9) < 0.05) return '16:9'
  if (Math.abs(ratio - 9 / 16) < 0.05) return '9:16'
  if (Math.abs(ratio - 1) < 0.05) return '1:1'
  if (Math.abs(ratio - 4 / 3) < 0.05) return '4:3'
  return round(ratio, 3).toString() + ':1'
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b] = parts
  if (a === 10 || a === 127 || a === 0) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isPrivateIp(ip: string): boolean {
  const version = isIP(ip)
  if (version === 4) return isPrivateIpv4(ip)
  if (version === 6) {
    const normalized = ip.toLowerCase()
    if (normalized === '::1' || normalized === '::') return true
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateIpv4(mapped[1])
    return false
  }
  return true
}

function assertScriptSafe(value: string): string {
  return value.replace(/[{}\\]/g, ' ').replace(/\r?\n/g, ' ').trim()
}

function wrapText(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\r?\n/g, ' ').trim()
  if (!normalized) return []
  const lines: string[] = []
  let current = ''
  let width = 0
  for (const char of normalized) {
    const charWidth = /[\u2e80-\uffff]/.test(char) ? 1 : 0.55
    if (width + charWidth > maxChars && current) {
      lines.push(current)
      current = char
      width = charWidth
      continue
    }
    current += char
    width += charWidth
  }
  if (current) lines.push(current)
  return lines.slice(0, 3)
}

function runProcessBuffer(file: string, args: string[], cwd: string, timeoutMs: number, maxBuffer = 32 * 1024 * 1024): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer,
      windowsHide: true,
      encoding: 'buffer',
    }, (error, stdout, stderr) => {
      if (error) {
        const tail = String(stderr || '').trim().slice(-1200)
        reject(new Error(tail || error.message))
        return
      }
      resolve({ stdout: stdout as Buffer, stderr: String(stderr || '') })
    })
  })
}

function runProcessText(file: string, args: string[], cwd: string, timeoutMs: number, maxBuffer = 32 * 1024 * 1024): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer,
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

function parseSrtTime(value: string): number | null {
  const normalized = value.trim().replace(',', '.')
  const match = normalized.match(/^(\d+):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/)
  if (!match) return null
  const [, hh, mm, ss, frac = '0'] = match
  return Number(hh) * 3600 + Number(mm) * 60 + Number(ss) + Number(frac.padEnd(3, '0')) / 1000
}

function parseTimestampedTranscript(text: string): OpenMontageReferenceTranscriptSegment[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const segments: OpenMontageReferenceTranscriptSegment[] = []
  const blocks = normalized.split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
    const timeIndex = lines.findIndex((line) => line.includes('-->'))
    if (timeIndex < 0) continue
    const [startRaw, endRaw] = lines[timeIndex].split('-->').map((part) => part.trim().split(/\s+/)[0] ?? '')
    const startSec = parseSrtTime(startRaw)
    const endSec = parseSrtTime(endRaw)
    const body = lines.slice(timeIndex + 1).join(' ').replace(/<[^>]+>/g, '').trim()
    if (!body) continue
    segments.push({ index: segments.length + 1, startSec, endSec, text: body })
  }
  return segments
}

function parseProvidedTranscript(text: string): OpenMontageReferenceTranscriptSegment[] {
  const timed = parseTimestampedTranscript(text)
  if (timed.length > 0) return timed
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
  return lines.slice(0, 200).map((line, index) => ({
    index: index + 1,
    startSec: null,
    endSec: null,
    text: line.slice(0, 400),
  }))
}

function detectTranscriptLanguage(text: string): 'zh-CN' | 'en-US' | 'unknown' {
  const trimmed = text.trim()
  if (!trimmed) return 'unknown'
  const cjk = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (trimmed.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0 && latin === 0) return 'unknown'
  return cjk >= latin / 2 ? 'zh-CN' : 'en-US'
}

export class ReferenceAnalysisService {
  private readonly repo: VideoProjectRepository
  private readonly workspace: ProjectWorkspaceService
  private readonly assets: AssetRepository
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly fetchImpl: typeof fetch
  private readonly lookupHost: (hostname: string, options: { all: true }) => Promise<Array<{ address: string }>>
  private readonly now: () => Date
  private readonly maxDownloadBytes: number

  constructor(options: ReferenceAnalysisServiceOptions) {
    this.repo = options.repo
    this.workspace = options.workspace
    this.assets = options.assets
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.fetchImpl = options.fetchImpl ?? fetch
    this.lookupHost = options.lookupHost ?? ((hostname, opts) => lookup(hostname, opts))
    this.now = options.now ?? (() => new Date())
    this.maxDownloadBytes = options.maxDownloadBytes ?? MAX_DOWNLOAD_BYTES_DEFAULT
  }

  getPreviewOptions(): OpenMontageReferencePreviewOptions {
    return {
      rendererAvailable: true,
      rendererReason: null,
      conceptIds: [...OPENMONTAGE_REFERENCE_CONCEPT_IDS],
      previewDurationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
    }
  }

  private async validateRemoteUrl(raw: string): Promise<URL> {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接不是有效 URL')
    }
    if (url.protocol !== 'https:') {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '仅支持 https:// 参考视频链接')
    }
    if (url.username || url.password) {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接不能包含账号或密码')
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接不能指向本机或内网主机')
    }
    if (isIP(host)) {
      if (isPrivateIp(host)) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接不能指向内网或回环地址')
      return url
    }
    let records: Array<{ address: string }>
    try {
      records = await this.lookupHost(host, { all: true })
    } catch {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '无法解析参考视频链接的主机地址')
    }
    if (records.length === 0) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接主机无可用地址')
    if (records.some((record) => isPrivateIp(record.address))) {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接解析到内网或回环地址，已拒绝访问')
    }
    return url
  }

  private async downloadAuthorizedVideo(rawUrl: string): Promise<{ bytes: Buffer; finalUrl: string; remoteCalls: number }> {
    let currentUrl = await this.validateRemoteUrl(rawUrl)
    let remoteCalls = 0
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let response: Response
      remoteCalls += 1
      try {
        response = await this.fetchImpl(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'video/*,*/*;q=0.8' },
          signal: AbortSignal.timeout(60_000),
        })
      } catch (cause) {
        throw new ReferenceAnalysisError(
          'REFERENCE_SOURCE_AUTH_FAILED',
          `参考视频下载失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '网络错误'}`,
        )
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location) throw new ReferenceAnalysisError('REFERENCE_SOURCE_AUTH_FAILED', '参考视频下载重定向缺少目标地址')
        if (hop === MAX_REDIRECTS) throw new ReferenceAnalysisError('REFERENCE_SOURCE_AUTH_FAILED', '参考视频下载重定向次数过多')
        currentUrl = await this.validateRemoteUrl(new URL(location, currentUrl).toString())
        continue
      }
      if (response.status === 401 || response.status === 403) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_UNAUTHORIZED', `参考视频链接未授权访问（HTTP ${response.status}），未下载任何内容`)
      }
      if (!response.ok) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_AUTH_FAILED', `参考视频链接访问失败（HTTP ${response.status}），未完成下载`)
      }
      const declared = Number(response.headers.get('content-length') ?? '0')
      if (Number.isFinite(declared) && declared > this.maxDownloadBytes) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', `参考视频超过大小上限（${Math.round(this.maxDownloadBytes / 1024 / 1024)} MB），未下载`)
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length > this.maxDownloadBytes) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', `参考视频超过大小上限（${Math.round(this.maxDownloadBytes / 1024 / 1024)} MB），已取消`)
      }
      if (bytes.length === 0) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频链接返回空内容')
      return { bytes, finalUrl: currentUrl.toString(), remoteCalls }
    }
    throw new ReferenceAnalysisError('REFERENCE_SOURCE_AUTH_FAILED', '参考视频下载失败')
  }

  async analyze(input: AnalyzeReferenceInput): Promise<AnalyzeReferenceResult> {
    if (!input.briefText || !input.briefText.trim()) {
      throw new ReferenceAnalysisError('REFERENCE_INVALID', '请填写参考分析用途与创意 brief')
    }
    if (!input.rightsNote || !input.rightsNote.trim()) {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_UNAUTHORIZED', '需要填写授权说明后才能分析参考视频')
    }
    if (input.sourceMode !== 'asset' && input.sourceMode !== 'url') {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频来源必须为本地资产或授权链接')
    }
    let videoBytes: Buffer
    let fileName: string
    let mimeType: string
    let assetId: string | null = null
    let url: string | null = null
    let remoteCalls = 0
    let downloaded = false
    if (input.sourceMode === 'asset') {
      const id = String(input.assetId ?? '').trim()
      if (!id) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '请选择本地视频素材')
      const record = this.assets.getById(id)
      if (!record || record.deletedAt) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频素材不存在或已删除')
      if (!String(record.mimeType ?? '').toLowerCase().startsWith('video/')) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考来源必须是视频素材（video/*）')
      }
      const content = this.assets.readVerifiedContent(id)
      if (!content) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频素材校验失败或内容缺失')
      videoBytes = content
      fileName = record.name
      mimeType = record.mimeType
      assetId = record.id
    } else {
      const raw = String(input.sourceUrl ?? '').trim()
      if (!raw) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '请填写授权参考视频链接')
      const result = await this.downloadAuthorizedVideo(raw)
      videoBytes = result.bytes
      url = result.finalUrl
      remoteCalls = result.remoteCalls
      downloaded = true
      let pathname = ''
      try {
        pathname = new URL(result.finalUrl).pathname
      } catch {
        pathname = ''
      }
      fileName = basename(pathname) || 'reference-video.mp4'
      const lower = fileName.toLowerCase()
      mimeType = lower.endsWith('.webm') ? 'video/webm'
        : lower.endsWith('.mov') ? 'video/quicktime'
          : lower.endsWith('.mkv') ? 'video/x-matroska'
            : 'video/mp4'
    }
    if (videoBytes.length === 0) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频为空文件')
    const sha256 = hashBuffer(videoBytes)
    const workDir = mkdtempSync(join(tmpdir(), 'pa-reference-'))
    const ext = mimeType.includes('webm') ? 'webm' : mimeType.includes('quicktime') ? 'mov' : mimeType.includes('matroska') ? 'mkv' : 'mp4'
    const videoPath = join(workDir, `source.${ext}`)
    try {
      writeFileSync(videoPath, videoBytes)
      const media = await this.probeMedia(videoPath, workDir)
      if (!media.width || !media.height || !media.durationSec) {
        throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '无法识别参考视频的画面尺寸或时长')
      }
      const shots = await this.detectShots(videoPath, media.durationSec, workDir)
      const files = new Map<string, Buffer>()
      const keyframes = await this.extractKeyframes(videoPath, shots, media, workDir, files)
      const contactSheet = keyframes.length > 0
        ? await this.buildContactSheet(keyframes, workDir, files)
        : null
      const rhythm = await this.analyzeRhythm(videoPath, media, workDir)
      rhythm.averageShotSec = shots.averageSec
      rhythm.minShotSec = shots.minSec
      rhythm.maxShotSec = shots.maxSec
      rhythm.blitzCutCount = shots.blitzCutCount
      rhythm.recommendedPacingMode = shots.averageSec <= 3.6 || shots.blitzCutCount >= 4
        ? 'dynamic'
        : shots.averageSec >= 5.8
          ? 'calm'
          : 'balanced'
      if (!rhythm.audioAnalyzed) {
        rhythm.note = '参考视频无音轨或音轨无法分析；节奏模式仅由镜头切换密度推断。'
      }
      const transcript = await this.extractTranscript(videoPath, media, input.transcriptText ?? null, workDir, files)
      const fiveAspect = this.buildFiveAspect(media, shots, rhythm, transcript)
      const warnings: string[] = []
      if (transcript.status === 'not_available') warnings.push('未提取到内嵌字幕或用户提供的转录文本；本机未配置离线 ASR，未调用付费语音识别。')
      if (!rhythm.audioAnalyzed) warnings.push('参考视频没有音轨，节奏仅依据镜头切换与时长分析。')
      if (downloaded) warnings.push(`已按授权下载远程参考视频（${remoteCalls} 次网络请求）；仅用于本地分析，未上传到任何第三方。`)
      warnings.push('未调用付费视觉模型：Subject/Scene/Camera 等语义字段仅基于本地技术遥测，需人工结合关键帧核对。')
      const report = {
        schemaVersion: '1.0' as const,
        generatedAt: this.now().toISOString(),
        method: 'local_ffprobe_ffmpeg' as const,
        analystSkill: 'video-reference-analyst' as const,
        media,
        shots,
        rhythm,
        keyframes,
        contactSheet,
        transcript,
        fiveAspect,
        practicalNotes: [
          `参考视频共 ${shots.count} 个镜头，平均镜头 ${shots.averageSec.toFixed(2)} 秒，推荐节奏模式 ${rhythm.recommendedPacingMode}。`,
          `已抽取 ${keyframes.length} 张真实关键帧与${contactSheet ? ' 1 张联系表' : ' 0 张联系表'}，每张均记录来源时间码与 SHA-256。`,
          transcript.status === 'extracted'
            ? `转录来源：${transcript.origin === 'embedded_subtitle' ? '视频内嵌字幕' : '用户提供的转录文本'}，共 ${transcript.segmentCount} 段。`
            : '未获得转录：可补充内嵌字幕视频或直接粘贴授权转录文本后重新导入。',
          '本分析报告仅提供可复核的节奏、镜头与素材来源数据，不承诺也不提供逐帧复制原片。',
        ],
        noFrameByFramePromise: true as const,
        paidCalls: false as const,
        remoteCalls,
        networkUsed: downloaded,
      }
      const reportBuffer = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8')
      files.set('reference/reference-analysis.json', reportBuffer)
      const concepts = this.buildConcepts(input.briefText.trim(), report)
      const extraction: OpenMontageReferenceExtraction = {
        version: '1.0',
        projectTitle: input.projectTitle.trim() || fileName,
        briefText: input.briefText.trim(),
        source: {
          mode: input.sourceMode,
          assetId,
          url,
          label: input.sourceLabel.trim() || fileName,
          fileName,
          mimeType,
          sha256,
          sizeBytes: videoBytes.length,
          rights: {
            confirmed: true,
            note: input.rightsNote.trim(),
            license: input.sourceLicense?.trim() || null,
            attribution: input.sourceAttribution?.trim() || null,
          },
          downloaded,
          remoteFetchUsed: downloaded,
          remoteCalls,
          networkUsed: downloaded,
        },
        report,
        concepts,
        preview: {
          requestedUpstreamSampleFirst: true,
          durationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
          conceptIds: concepts.map((concept) => concept.id),
          note: 'sample-first：先渲染 10–15 秒概念预览，经人工确认后才进入完整制作；预览仅以真实关键帧示意概念。',
          noFrameByFrameCopy: true,
        },
        warnings,
        notes: input.notes?.trim() || null,
        paidCalls: false,
        remoteFetchUsed: downloaded,
        remoteCalls,
        networkUsed: downloaded,
        generatedAt: report.generatedAt,
      }
      return { extraction, files }
    } finally {
      try {
        rmSync(workDir, { recursive: true, force: true })
      } catch {
        // temp cleanup is best effort
      }
    }
  }

  materialize(projectId: string, extraction: OpenMontageReferenceExtraction, files: Map<string, Buffer>): void {
    const projectRoot = this.workspace.getProjectDir(projectId)
    mkdirSync(projectRoot, { recursive: true })
    for (const [relativePath, bytes] of files) {
      const abs = safeProjectFile(projectRoot, relativePath)
      mkdirSync(join(abs, '..'), { recursive: true })
      writeAtomic(abs, bytes)
    }
    const extractionAbs = safeProjectFile(projectRoot, 'reference/analysis-extraction.json')
    writeAtomic(extractionAbs, Buffer.from(JSON.stringify(extraction, null, 2) + '\n', 'utf8'))
  }

  computePlanHash(extraction: OpenMontageReferenceExtraction, conceptId: OpenMontageReferenceConceptId): string {
    const concept = extraction.concepts.find((item) => item.id === conceptId)
    return hashBuffer(Buffer.from(JSON.stringify({
      sourceSha256: extraction.source.sha256,
      conceptId,
      concept: concept ?? null,
      keyframes: extraction.report.keyframes.map((frame) => ({
        id: frame.id,
        sha256: frame.sha256,
        timestampSec: frame.timestampSec,
      })),
      durationSec: extraction.preview.durationSec,
    })))
  }

  async renderPreview(input: {
    projectId: string
    extraction: OpenMontageReferenceExtraction
    conceptId: OpenMontageReferenceConceptId
    approved: boolean
  }): Promise<OpenMontageReferencePreviewState> {
    const { projectId, extraction, conceptId, approved } = input
    if (!OPENMONTAGE_REFERENCE_CONCEPT_IDS.includes(conceptId)) {
      throw new ReferenceAnalysisError('REFERENCE_CONCEPT_NOT_FOUND', '指定的创意概念不存在')
    }
    const concept = extraction.concepts.find((item) => item.id === conceptId)
    if (!concept) throw new ReferenceAnalysisError('REFERENCE_CONCEPT_NOT_FOUND', '指定的创意概念不存在')
    if (!approved) {
      throw new ReferenceAnalysisError('REFERENCE_PLAN_NOT_APPROVED', '需要先确认预览方案（approvePlan: true）后才能开始渲染')
    }
    if (extraction.report.keyframes.length === 0) {
      throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', '参考分析缺少真实关键帧，无法渲染预览')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    const resolvedFrames = this.resolveKeyframes(projectRoot, extraction)
    const planHash = this.computePlanHash(extraction, conceptId)
    const createdAt = this.now().toISOString()
    const state: OpenMontageReferencePreviewState = {
      projectId,
      conceptId,
      status: 'rendering',
      approved: true,
      approvedAt: createdAt,
      planHash,
      output: null,
      warnings: [...extraction.warnings],
      error: null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      noFrameByFrameCopy: true,
      createdAt,
      updatedAt: createdAt,
    }
    this.persistPreview(state)
    try {
      const output = await this.renderPreviewVideo({ projectId, extraction, concept, planHash, projectRoot, resolvedFrames })
      state.output = output
      state.status = 'succeeded'
      state.error = null
      state.updatedAt = this.now().toISOString()
      this.persistPreview(state)
      return state
    } catch (cause) {
      const message = cause instanceof ReferenceAnalysisError
        ? cause.message
        : redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '参考视频预览渲染失败'
      state.status = 'failed'
      state.output = null
      state.error = message
      state.updatedAt = this.now().toISOString()
      this.persistPreview(state)
      if (cause instanceof ReferenceAnalysisError) throw cause
      throw new ReferenceAnalysisError('REFERENCE_RENDER_FAILED', `参考视频预览渲染失败：${message}`)
    }
  }

  private persistPreview(state: OpenMontageReferencePreviewState): void {
    this.repo.saveProjectReferencePreview(state.projectId, state)
  }

  private resolveKeyframes(projectRoot: string, extraction: OpenMontageReferenceExtraction): Array<{ keyframe: OpenMontageReferenceKeyframe; absPath: string; bytes: Buffer }> {
    const resolved: Array<{ keyframe: OpenMontageReferenceKeyframe; absPath: string; bytes: Buffer }> = []
    for (const keyframe of extraction.report.keyframes) {
      let absPath: string
      try {
        absPath = safeProjectFile(projectRoot, keyframe.relativePath)
      } catch {
        throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', `关键帧路径无效：${keyframe.fileName}`, { keyframeId: keyframe.id })
      }
      if (!existsSync(absPath)) {
        throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', `关键帧文件缺失：${keyframe.fileName}`, { keyframeId: keyframe.id })
      }
      const bytes = readFileSync(absPath)
      if (hashBuffer(bytes) !== keyframe.sha256) {
        throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', `关键帧内容与来源校验不一致（疑似被修改）：${keyframe.fileName}`, { keyframeId: keyframe.id })
      }
      resolved.push({ keyframe, absPath, bytes })
    }
    return resolved
  }

  private async renderPreviewVideo(input: {
    projectId: string
    extraction: OpenMontageReferenceExtraction
    concept: OpenMontageReferenceConcept
    planHash: string
    projectRoot: string
    resolvedFrames: Array<{ keyframe: OpenMontageReferenceKeyframe; absPath: string }>
  }): Promise<OpenMontageReferencePreviewOutput> {
    const { projectId, extraction, concept, planHash, projectRoot, resolvedFrames } = input
    const duration = OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC
    const beatCount = Math.max(1, Math.round(duration / BEAT_DURATION_SEC))
    const beatSec = duration / beatCount
    const createdAt = this.now().toISOString()
    const renderDir = safeProjectFile(projectRoot, 'renders/reference-preview')
    mkdirSync(renderDir, { recursive: true })
    const assRel = `renders/reference-preview/preview-${concept.id}.ass`
    const assAbs = safeProjectFile(projectRoot, assRel)
    writeAtomic(assAbs, this.buildPreviewAss(extraction, concept, duration, beatSec, beatCount))
    const outputRel = `renders/reference-preview/preview-${concept.id}.mp4`
    const outputAbs = safeProjectFile(projectRoot, outputRel)
    const tempRel = `renders/reference-preview/.preview-${concept.id}-${randomSuffix()}.mp4`
    const tempAbs = safeProjectFile(projectRoot, tempRel)
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y']
    for (let beat = 0; beat < beatCount; beat += 1) {
      const frame = resolvedFrames[beat % resolvedFrames.length]
      args.push('-loop', '1', '-framerate', String(FPS), '-t', beatSec.toFixed(3), '-i', frame.absPath)
    }
    args.push('-f', 'lavfi', '-t', String(duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000')
    const filterParts: string[] = []
    for (let beat = 0; beat < beatCount; beat += 1) {
      filterParts.push(
        `[${beat}:v]scale=${PREVIEW_WIDTH}:${PREVIEW_HEIGHT}:force_original_aspect_ratio=decrease,pad=${PREVIEW_WIDTH}:${PREVIEW_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x14100c,setsar=1,fps=${FPS},trim=duration=${beatSec.toFixed(3)},setpts=PTS-STARTPTS[v${beat}]`,
      )
    }
    const concatInputs = Array.from({ length: beatCount }, (_, beat) => `[v${beat}]`).join('')
    const escapedAss = assRel.replace(/\\/g, '/')
    filterParts.push(`${concatInputs}concat=n=${beatCount}:v=1:a=0[vc]`)
    filterParts.push(`[vc]subtitles=${escapedAss}[vout]`)
    args.push(
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-map', `${beatCount}:a`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-t', String(duration),
      '-movflags', '+faststart',
      tempAbs,
    )
    let probe: OpenMontageReferenceMediaInfo
    try {
      await runProcessText(this.ffmpegPath, args, projectRoot, 300_000)
      try {
        writeAtomic(outputAbs, readFileSync(tempAbs))
      } finally {
        rmSync(tempAbs, { force: true })
      }
      probe = await this.probeMedia(outputAbs, projectRoot)
    } catch (cause) {
      rmSync(tempAbs, { force: true })
      throw new ReferenceAnalysisError(
        'REFERENCE_RENDER_FAILED',
        `FFmpeg 渲染参考预览失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)) || '未知错误'}`,
      )
    }
    if (!probe.hasAudio || !probe.durationSec) {
      throw new ReferenceAnalysisError('REFERENCE_RENDER_FAILED', '参考预览成片缺少音轨或时长无效')
    }
    const bytes = readFileSync(outputAbs)
    const sourcesRel = `renders/reference-preview/preview-${concept.id}.sources.json`
    const sourcesAbs = safeProjectFile(projectRoot, sourcesRel)
    const fileName = `reference-preview-${safeSlug(extraction.projectTitle)}-${concept.id}.mp4`
    writeAtomic(sourcesAbs, Buffer.from(JSON.stringify({
      schemaVersion: '1.0',
      projectId,
      concept,
      planHash,
      previewDurationSec: duration,
      selectedKeyframes: resolvedFrames.map((entry, index) => ({
        beat: (index % beatCount) + 1,
        keyframeId: entry.keyframe.id,
        fileName: entry.keyframe.fileName,
        relativePath: entry.keyframe.relativePath,
        timestampSec: entry.keyframe.timestampSec,
        timecode: entry.keyframe.timecode,
        sha256: entry.keyframe.sha256,
        shotIndex: entry.keyframe.shotIndex,
      })),
      source: {
        label: extraction.source.label,
        sha256: extraction.source.sha256,
        rightsNote: extraction.source.rights.note,
        license: extraction.source.rights.license,
        attribution: extraction.source.rights.attribution,
      },
      output: {
        fileName,
        path: outputRel,
        width: probe.width,
        height: probe.height,
        durationSeconds: round(probe.durationSec, 3),
        fps: probe.fps,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec ?? '',
        sha256: hashBuffer(bytes),
      },
      declarations: {
        visualPolicy: 'real_reference_keyframes_only',
        noFrameByFrameCopy: true,
        frameByFrameCopy: false,
        inspirationOnly: true,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      },
    }, null, 2) + '\n', 'utf8'))
    return {
      path: outputRel,
      fileName,
      mimeType: 'video/mp4',
      sizeBytes: bytes.length,
      sha256: hashBuffer(bytes),
      durationSeconds: round(probe.durationSec, 3),
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec ?? '',
      hasAudio: probe.hasAudio,
      conceptId: concept.id,
      conceptTitle: concept.title,
      keyframeCount: new Set(resolvedFrames.map((entry) => entry.keyframe.id)).size,
      sourceSha256: extraction.source.sha256,
      noFrameByFrameCopy: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: sourcesRel,
      createdAt,
    }
  }

  private buildPreviewAss(
    extraction: OpenMontageReferenceExtraction,
    concept: OpenMontageReferenceConcept,
    duration: number,
    beatSec: number,
    beatCount: number,
  ): Buffer {
    const events: string[] = []
    const titleLines = wrapText(`${concept.title}`, 22)
    titleLines.forEach((line, index) => {
      events.push(`Dialogue: 0,${formatAssTime(0)},${formatAssTime(Math.min(duration, 3.2))},Title,,0,0,0,,${assertScriptSafe(line)}`)
      void index
    })
    events.push(`Dialogue: 0,${formatAssTime(3.4)},${formatAssTime(duration)},Default,,0,0,0,,${assertScriptSafe(wrapText(`差异化：${concept.creativeTwist}`, 26)[0] ?? concept.creativeTwist).slice(0, 60)}`)
    const sourceLine = wrapText(`来源：${extraction.source.label} · ${extraction.report.media.width}×${extraction.report.media.height} · ${extraction.report.shots.count} 镜头`, 30)[0]
      ?? extraction.source.label
    events.push(`Dialogue: 0,${formatAssTime(duration - 3)},${formatAssTime(duration)},Default,,0,0,0,,${assertScriptSafe(sourceLine)}`)
    events.push(`Dialogue: 0,${formatAssTime(duration - 1.2)},${formatAssTime(duration)},Default,,0,0,0,,参考分析预览 · 概念示意 · 非逐帧复制`)
    for (let beat = 0; beat < beatCount; beat += 1) {
      const frameLabel = wrapText(concept.storyBeats[beat] ?? concept.storyBeats[concept.storyBeats.length - 1] ?? '概念示意', 28)[0]
      if (!frameLabel) continue
      events.push(`Dialogue: 0,${formatAssTime(beat * beatSec)},${formatAssTime((beat + 1) * beatSec)},Default,,0,0,0,,${assertScriptSafe(frameLabel)}`)
    }
    const content = `[Script Info]
ScriptType: v4.00+
PlayResX: ${PREVIEW_WIDTH}
PlayResY: ${PREVIEW_HEIGHT}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Microsoft YaHei,44,&H00F5E6C8,&H000000FF,&H00140C06,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,60,60,48,1
Style: Default,Microsoft YaHei,28,&H00FFFFFF,&H000000FF,&H00140C06,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,70,70,56,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`
    return Buffer.from(content, 'utf8')
  }

  getPreviewMedia(projectId: string, options: { rangeHeader?: string | null; download?: boolean; head?: boolean } = {}): DeliveryMediaResult {
    const record = this.repo.getProjectReferencePreview(projectId)
    if (!record?.output) {
      throw new ReferenceAnalysisError('REFERENCE_STATE_NOT_FOUND', '参考视频预览尚未生成')
    }
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, record.output.path)
    } catch {
      throw new ReferenceAnalysisError('REFERENCE_STATE_NOT_FOUND', '参考视频预览路径无效')
    }
    if (!existsSync(abs)) throw new ReferenceAnalysisError('REFERENCE_STATE_NOT_FOUND', '参考视频预览文件不存在')
    const bytes = readFileSync(abs)
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (options.download === true && selection.status !== 416) {
      const safeName = record.output.fileName.replace(/["\\\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    if (selection.status === 416) {
      const body = options.head === true
        ? Buffer.alloc(0)
        : Buffer.from(JSON.stringify({ error: '请求的字节范围无效', totalBytes: bytes.length }), 'utf8')
      headers['Content-Length'] = String(body.length)
      return { status: 416, headers, body }
    }
    if (options.head === true) {
      headers['Content-Length'] = String(selection.body.length)
      return { status: 200, headers, body: Buffer.alloc(0) }
    }
    return { status: selection.status, headers, body: selection.body }
  }

  getReferenceAsset(projectId: string, fileName: string, options: { head?: boolean } = {}): { status: number; headers: Record<string, string>; body: Buffer } {
    const record = this.repo.getProjectReferenceAnalysis(projectId)
    if (!record) throw new ReferenceAnalysisError('REFERENCE_IMPORT_NOT_FOUND', '参考视频分析记录不存在')
    const cleanName = basename(String(fileName ?? '').trim())
    if (!cleanName || cleanName !== fileName || cleanName.includes('..')) {
      throw new ReferenceAnalysisError('REFERENCE_INVALID', '关键帧文件名无效')
    }
    const keyframe = record.extraction.report.keyframes.find((item) => item.fileName === cleanName)
    const isSheet = record.extraction.report.contactSheet?.fileName === cleanName
    if (!keyframe && !isSheet) {
      throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', '请求的关键帧不属于该参考分析')
    }
    const relativePath = keyframe?.relativePath ?? record.extraction.report.contactSheet!.relativePath
    const expectedSha = keyframe?.sha256 ?? record.extraction.report.contactSheet!.sha256
    const projectRoot = this.workspace.getProjectDir(projectId)
    let abs: string
    try {
      abs = safeProjectFile(projectRoot, relativePath)
    } catch {
      throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', '关键帧路径无效')
    }
    if (!existsSync(abs)) throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', `关键帧文件缺失：${cleanName}`)
    const bytes = readFileSync(abs)
    if (hashBuffer(bytes) !== expectedSha) {
      throw new ReferenceAnalysisError('REFERENCE_KEYFRAME_MISSING', `关键帧内容与来源校验不一致（疑似被修改）：${cleanName}`)
    }
    const headers: Record<string, string> = {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    return { status: 200, headers, body: options.head === true ? Buffer.alloc(0) : bytes }
  }

  private async probeMedia(absPath: string, cwd: string): Promise<OpenMontageReferenceMediaInfo> {
    let stdout: string
    try {
      const result = await runProcessText(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absPath,
      ], cwd, 60_000)
      stdout = result.stdout
    } catch (cause) {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', `无法探测参考视频：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', 'ffprobe 输出不是有效 JSON')
    }
    const root = parsed as { format?: { duration?: string | number }; streams?: Array<Record<string, unknown>> }
    const streams = Array.isArray(root.streams) ? root.streams : []
    const video = streams.find((stream) => stream.codec_type === 'video')
    if (!video) throw new ReferenceAnalysisError('REFERENCE_SOURCE_INVALID', '参考视频缺少视频流')
    const audio = streams.find((stream) => stream.codec_type === 'audio')
    const subtitle = streams.find((stream) => stream.codec_type === 'subtitle')
    const durationRaw = Number(root.format?.duration ?? video?.duration ?? 0)
    const width = Number(video?.width ?? 0)
    const height = Number(video?.height ?? 0)
    const fpsRaw = String(video?.avg_frame_rate ?? video?.r_frame_rate ?? '0/1')
    const [num, den] = fpsRaw.split('/').map((value) => Number(value))
    const fps = den && Number.isFinite(num) && Number.isFinite(den) && den > 0 ? round(num / den, 2) : 0
    const safeDuration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0
    const safeWidth = Number.isFinite(width) && width > 0 ? Math.trunc(width) : 0
    const safeHeight = Number.isFinite(height) && height > 0 ? Math.trunc(height) : 0
    return {
      width: safeWidth,
      height: safeHeight,
      aspectRatio: aspectLabel(safeWidth, safeHeight),
      fps,
      durationSec: round(safeDuration, 3),
      videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : '',
      audioCodec: audio && typeof audio.codec_name === 'string' ? audio.codec_name : null,
      hasAudio: Boolean(audio),
      hasEmbeddedSubtitle: Boolean(subtitle),
    }
  }

  private async detectSceneCuts(videoPath: string, duration: number, workDir: string, threshold: number): Promise<number[]> {
    const result = await runProcessText(this.ffmpegPath, [
      '-hide_banner', '-i', videoPath,
      '-filter:v', `select='gt(scene,${threshold})',showinfo`,
      '-an', '-fps_mode', 'vfr', '-f', 'null', '-',
    ], workDir, 120_000)
    const text = result.stderr
    const cuts: number[] = []
    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(text)) !== null) {
      const time = Number(match[1])
      if (!Number.isFinite(time)) continue
      if (time <= 0.25 || time >= duration - 0.25) continue
      cuts.push(round(time, 3))
    }
    cuts.sort((a, b) => a - b)
    const filtered: number[] = []
    for (const cut of cuts) {
      if (filtered.length === 0 || cut - filtered[filtered.length - 1] >= 0.28) filtered.push(cut)
    }
    return filtered
  }

  private async detectShots(videoPath: string, duration: number, workDir: string): Promise<OpenMontageReferenceShotsInfo> {
    let method: 'scene_detect' | 'uniform_fallback' = 'scene_detect'
    let cuts: number[] = []
    try {
      cuts = await this.detectSceneCuts(videoPath, duration, workDir, 0.28)
      if (cuts.length === 0) cuts = await this.detectSceneCuts(videoPath, duration, workDir, 0.18)
      if (cuts.length > 40) {
        const stricter = await this.detectSceneCuts(videoPath, duration, workDir, 0.38)
        if (stricter.length > 0) cuts = stricter
      }
    } catch {
      cuts = []
    }
    if (cuts.length === 0) {
      method = 'uniform_fallback'
      const approxShots = Math.min(12, Math.max(2, Math.round(duration / 3)))
      const boundaries: number[] = []
      for (let index = 1; index < approxShots; index += 1) {
        boundaries.push(round((duration * index) / approxShots, 3))
      }
      cuts = boundaries
    }
    const boundaries = [0, ...cuts.filter((cut) => cut > 0 && cut < duration), round(duration, 3)]
    const items: OpenMontageReferenceShot[] = []
    for (let index = 0; index < boundaries.length - 1; index += 1) {
      const start = boundaries[index]
      const end = boundaries[index + 1]
      if (end - start <= 0.05) continue
      items.push({
        id: `shot-${String(items.length + 1).padStart(2, '0')}`,
        index: items.length,
        startSec: round(start, 3),
        endSec: round(end, 3),
        durationSec: round(end - start, 3),
        keyframeId: null,
      })
    }
    const durations = items.map((item) => item.durationSec)
    const count = items.length
    const total = durations.reduce((sum, value) => sum + value, 0) || duration || 1
    const averageSec = round(total / Math.max(1, count), 3)
    const minSec = durations.length > 0 ? Math.min(...durations) : 0
    const maxSec = durations.length > 0 ? Math.max(...durations) : 0
    const blitzCutCount = items.filter((item) => item.durationSec <= 1.25).length
    return {
      count,
      averageSec,
      minSec: round(minSec, 3),
      maxSec: round(maxSec, 3),
      blitzCutCount,
      cutsPerMinute: round((Math.max(0, count - 1) / Math.max(0.1, duration)) * 60, 2),
      detectionMethod: method,
      cutTimestamps: items.slice(1).map((item) => item.startSec),
      items,
    }
  }

  private async extractKeyframes(
    videoPath: string,
    shots: OpenMontageReferenceShotsInfo,
    media: OpenMontageReferenceMediaInfo,
    workDir: string,
    files: Map<string, Buffer>,
  ): Promise<OpenMontageReferenceKeyframe[]> {
    const items = shots.items
    if (items.length === 0) return []
    const selected: OpenMontageReferenceShot[] = []
    if (items.length <= MAX_KEYFRAMES) {
      selected.push(...items)
    } else {
      for (let slot = 0; slot < MAX_KEYFRAMES; slot += 1) {
        const index = Math.round((slot * (items.length - 1)) / (MAX_KEYFRAMES - 1))
        const shot = items[Math.min(items.length - 1, Math.max(0, index))]
        if (!selected.some((existing) => existing.id === shot.id)) selected.push(shot)
      }
    }
    const keyframes: OpenMontageReferenceKeyframe[] = []
    for (let index = 0; index < selected.length; index += 1) {
      const shot = selected[index]
      const timestamp = round(shot.startSec + shot.durationSec / 2, 3)
      const fileName = `kf-${String(index + 1).padStart(2, '0')}.jpg`
      const relativePath = `reference/frames/${fileName}`
      const outAbs = join(workDir, fileName)
      try {
        await runProcessText(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-ss', timestamp.toFixed(3), '-i', videoPath,
          '-frames:v', '1',
          '-vf', 'scale=640:-2',
          '-q:v', '4',
          outAbs,
        ], workDir, 60_000)
      } catch {
        continue
      }
      if (!existsSync(outAbs)) continue
      const bytes = readFileSync(outAbs)
      if (bytes.length === 0) continue
      let width = 0
      let height = 0
      try {
        const probed = await this.probeMediaSimple(outAbs, workDir)
        width = probed.width
        height = probed.height
      } catch {
        width = 640
        height = 0
      }
      files.set(relativePath, bytes)
      shot.keyframeId = `kf-${String(index + 1).padStart(2, '0')}`
      keyframes.push({
        id: shot.keyframeId,
        fileName,
        relativePath,
        shotIndex: shot.index,
        timestampSec: timestamp,
        timecode: formatTimecode(timestamp),
        width,
        height,
        sizeBytes: bytes.length,
        sha256: hashBuffer(bytes),
      })
    }
    void media
    return keyframes
  }

  private async probeMediaSimple(absPath: string, cwd: string): Promise<{ width: number; height: number }> {
    const result = await runProcessText(this.ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_streams', absPath,
    ], cwd, 30_000)
    const parsed = JSON.parse(result.stdout) as { streams?: Array<Record<string, unknown>> }
    const video = (parsed.streams ?? []).find((stream) => stream.codec_type === 'video')
    return { width: Number(video?.width ?? 0) || 0, height: Number(video?.height ?? 0) || 0 }
  }

  private async buildContactSheet(
    keyframes: OpenMontageReferenceKeyframe[],
    workDir: string,
    files: Map<string, Buffer>,
  ): Promise<OpenMontageReferenceContactSheet | null> {
    const tileWidth = 640
    const tileHeight = 360
    const count = Math.min(keyframes.length, MAX_KEYFRAMES)
    const cols = Math.min(3, count)
    const rows = Math.ceil(count / cols)
    const inputs: string[] = []
    for (let index = 0; index < count; index += 1) {
      const fileAbs = join(workDir, keyframes[index].fileName)
      if (!existsSync(fileAbs)) return null
      inputs.push(fileAbs)
    }
    const outAbs = join(workDir, 'contact-sheet.jpg')
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y']
    for (const input of inputs) args.push('-i', input)
    const filters: string[] = []
    for (let index = 0; index < count; index += 1) {
      filters.push(`[${index}:v]scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=decrease,pad=${tileWidth}:${tileHeight}:(ow-iw)/2:(oh-ih)/2:color=0x14100c,setsar=1[t${index}]`)
    }
    if (count === 1) {
      filters.push('[t0]copy[out]')
    } else {
      const layout = Array.from({ length: count }, (_, index) => {
        const col = index % cols
        const row = Math.floor(index / cols)
        return `${col * tileWidth}_${row * tileHeight}`
      }).join('|')
      const stackInputs = Array.from({ length: count }, (_, index) => `[t${index}]`).join('')
      filters.push(`${stackInputs}xstack=inputs=${count}:layout=${layout}:fill=black[out]`)
    }
    args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-q:v', '4', outAbs)
    try {
      await runProcessText(this.ffmpegPath, args, workDir, 60_000)
    } catch {
      return null
    }
    if (!existsSync(outAbs)) return null
    const bytes = readFileSync(outAbs)
    if (bytes.length === 0) return null
    files.set('reference/contact-sheet.jpg', bytes)
    return {
      fileName: 'contact-sheet.jpg',
      relativePath: 'reference/contact-sheet.jpg',
      width: cols * tileWidth,
      height: rows * tileHeight,
      sizeBytes: bytes.length,
      sha256: hashBuffer(bytes),
    }
  }

  private async analyzeRhythm(
    videoPath: string,
    media: OpenMontageReferenceMediaInfo,
    workDir: string,
  ): Promise<OpenMontageReferenceRhythmInfo> {
    if (!media.hasAudio) {
      return {
        audioAnalyzed: false,
        bpm: null,
        beatCount: 0,
        downbeatCount: 0,
        dropTimestamps: [],
        energyCurve: [],
        recommendedPacingMode: 'balanced',
        averageShotSec: 0,
        minShotSec: 0,
        maxShotSec: 0,
        blitzCutCount: 0,
        note: '参考视频无音轨，未进行节拍/BPM 分析。',
      }
    }
    let pcm: Buffer
    try {
      const result = await runProcessBuffer(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-i', videoPath,
        '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-',
      ], workDir, 120_000, 128 * 1024 * 1024)
      pcm = result.stdout
    } catch {
      return {
        audioAnalyzed: false,
        bpm: null,
        beatCount: 0,
        downbeatCount: 0,
        dropTimestamps: [],
        energyCurve: [],
        recommendedPacingMode: 'balanced',
        averageShotSec: 0,
        minShotSec: 0,
        maxShotSec: 0,
        blitzCutCount: 0,
        note: '音轨解码失败，未进行节拍/BPM 分析。',
      }
    }
    const sampleRate = 8000
    const hop = 160
    const totalSamples = Math.floor(pcm.length / 4)
    const frameCount = Math.floor(totalSamples / hop)
    const rms: number[] = []
    for (let frame = 0; frame < frameCount; frame += 1) {
      let sum = 0
      const start = frame * hop
      for (let index = 0; index < hop; index += 1) {
        const value = pcm.readFloatLE((start + index) * 4)
        sum += value * value
      }
      rms.push(Math.sqrt(sum / hop))
    }
    if (rms.length < 20) {
      return {
        audioAnalyzed: false,
        bpm: null,
        beatCount: 0,
        downbeatCount: 0,
        dropTimestamps: [],
        energyCurve: [],
        recommendedPacingMode: 'balanced',
        averageShotSec: 0,
        minShotSec: 0,
        maxShotSec: 0,
        blitzCutCount: 0,
        note: '音轨过短，无法进行节拍/BPM 分析。',
      }
    }
    const flux = rms.map((value, index) => {
      const previous = index > 0 ? rms[index - 1] : value
      return Math.max(0, value - previous)
    })
    const maxFlux = Math.max(...flux, 1e-9)
    const normalizedFlux = flux.map((value) => value / maxFlux)
    const minLag = Math.floor((60 / 156) * 50)
    const maxLag = Math.ceil((60 / 76) * 50)
    let bestLag = 0
    let bestScore = -Infinity
    for (let lag = minLag; lag <= maxLag && lag < normalizedFlux.length; lag += 1) {
      let score = 0
      for (let index = lag; index < normalizedFlux.length; index += 1) {
        score += normalizedFlux[index] * normalizedFlux[index - lag]
      }
      score /= normalizedFlux.length - lag
      if (score > bestScore) {
        bestScore = score
        bestLag = lag
      }
    }
    let bpm: number | null = null
    let beatCount = 0
    if (bestLag > 0 && bestScore > 0.01) {
      bpm = round((60 * 50) / bestLag, 1)
      const duration = rms.length / 50
      beatCount = Math.max(0, Math.floor((duration * bpm) / 60))
    }
    let downbeatCount = 0
    if (bpm) {
      const framesPerBeat = Math.round((60 * 50) / bpm)
      let bestPhase = 0
      let bestPhaseEnergy = -Infinity
      for (let phase = 0; phase < framesPerBeat; phase += 1) {
        let energy = 0
        for (let frame = phase; frame < rms.length; frame += framesPerBeat) energy += rms[frame]
        if (energy > bestPhaseEnergy) {
          bestPhaseEnergy = energy
          bestPhase = phase
        }
      }
      let accentEnergy = -Infinity
      let accentPhase = 0
      for (let mult = 0; mult < 4; mult += 1) {
        const phase = bestPhase + mult * framesPerBeat
        let energy = 0
        for (let frame = phase; frame < rms.length; frame += framesPerBeat * 4) energy += rms[frame] ?? 0
        if (energy > accentEnergy) {
          accentEnergy = energy
          accentPhase = phase
        }
      }
      downbeatCount = Math.max(0, Math.floor((rms.length - accentPhase) / (framesPerBeat * 4)) + 1)
    }
    const energyCurve: Array<{ sec: number; rms: number }> = []
    let maxRms = 1e-9
    for (let second = 0; second * 50 < rms.length; second += 2) {
      const start = second * 50
      const slice = rms.slice(start, Math.min(rms.length, start + 100))
      if (slice.length === 0) break
      const value = slice.reduce((sum, sample) => sum + sample, 0) / slice.length
      maxRms = Math.max(maxRms, value)
      energyCurve.push({ sec: second, rms: round(value, 4) })
    }
    const normalizedCurve = energyCurve.map((point) => ({ ...point, rms: round(point.rms / maxRms, 3) }))
    const dropTimestamps: number[] = []
    for (let index = 1; index < normalizedCurve.length; index += 1) {
      const current = normalizedCurve[index].rms
      const previous = normalizedCurve[index - 1].rms
      if (current >= 0.6 && current - previous >= 0.3) dropTimestamps.push(normalizedCurve[index].sec)
    }
    return {
      audioAnalyzed: true,
      bpm,
      beatCount,
      downbeatCount,
      dropTimestamps,
      energyCurve: normalizedCurve,
      recommendedPacingMode: 'balanced',
      averageShotSec: 0,
      minShotSec: 0,
      maxShotSec: 0,
      blitzCutCount: 0,
      note: bpm ? 'BPM 由本机 FFmpeg 提取 8kHz 单声道 PCM 后按 20ms 能量通量自相关估算。' : '音频能量不足以估算稳定 BPM。',
    }
  }

  private async extractTranscript(
    videoPath: string,
    media: OpenMontageReferenceMediaInfo,
    providedText: string | null,
    workDir: string,
    files: Map<string, Buffer>,
  ): Promise<OpenMontageReferenceTranscriptInfo> {
    if (media.hasEmbeddedSubtitle) {
      try {
        const result = await runProcessText(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-i', videoPath,
          '-map', '0:s:0', '-f', 'srt', '-',
        ], workDir, 60_000)
        const segments = parseSrtTimeSegments(result.stdout)
        if (segments.length > 0) {
          const text = segments.map((segment) => segment.text).join('\n')
          const buffer = Buffer.from(result.stdout, 'utf8')
          files.set('reference/transcript.srt', buffer)
          return {
            status: 'extracted',
            origin: 'embedded_subtitle',
            language: detectTranscriptLanguage(text),
            segmentCount: segments.length,
            segments,
            text: text.slice(0, 20_000),
            reason: null,
          }
        }
      } catch {
        // fall through to provided transcript
      }
    }
    if (providedText && providedText.trim()) {
      const segments = parseProvidedTranscript(providedText)
      if (segments.length > 0) {
        const text = segments.map((segment) => segment.text).join('\n')
        files.set('reference/transcript-provided.txt', Buffer.from(providedText, 'utf8'))
        return {
          status: 'extracted',
          origin: 'provided_transcript',
          language: detectTranscriptLanguage(text),
          segmentCount: segments.length,
          segments,
          text: text.slice(0, 20_000),
          reason: null,
        }
      }
    }
    return {
      status: 'not_available',
      origin: 'none',
      language: 'unknown',
      segmentCount: 0,
      segments: [],
      text: '',
      reason: '参考视频未包含可提取的内嵌字幕，也未提供转录文本；本机未配置离线 ASR，且未调用付费识别服务。',
    }
  }

  private buildFiveAspect(
    media: OpenMontageReferenceMediaInfo,
    shots: OpenMontageReferenceShotsInfo,
    rhythm: OpenMontageReferenceRhythmInfo,
    transcript: OpenMontageReferenceTranscriptInfo,
  ): OpenMontageReferenceFiveAspect {
    const cutText = shots.cutTimestamps.length > 0
      ? shots.cutTimestamps.slice(0, 12).map((time) => `${time.toFixed(2)}s`).join('、')
      : '无检测到硬切'
    return {
      method: 'local_telemetry_only',
      subject: transcript.status === 'extracted'
        ? `未调用视觉模型；转录文本（${transcript.segmentCount} 段）可用于人工识别主体，仍需结合关键帧确认。`
        : '未调用视觉模型且无转录文本；请人工查看关键帧与联系表后补充主体描述（N/A：自动语义识别不可用）。',
      subjectMotion: `基于 ${shots.count} 个镜头切点（${cutText}）与节奏分析：平均镜头 ${shots.averageSec.toFixed(2)} 秒，短镜头（≤1.25s）${shots.blitzCutCount} 个，节拍${rhythm.bpm ? `约 ${rhythm.bpm} BPM` : '未稳定检出'}；具体主体动作需人工核对关键帧。`,
      scene: '未调用视觉模型；场景信息仅来自关键帧与联系表（真实抽帧），需人工标注场景/背景环境（N/A：自动场景语义不可用）。',
      spatialFraming: `实测画幅 ${media.width}×${media.height}（${media.aspectRatio}），帧率 ${media.fps} fps，时长 ${media.durationSec} 秒；构图/景别需人工结合真实关键帧核对。`,
      camera: '未调用视觉模型；运镜方式需人工对照关键帧序列确认（N/A：自动运镜语义不可用）。',
      manualReviewRequired: true,
      note: '本报告遵循 video-reference-analyst 的 5 方面结构，但全程零付费、未调用视觉/LLM 模型：仅填实测遥测数据，语义字段明确标注 N/A 或需人工核对，不臆测内容。',
    }
  }

  private buildConcepts(brief: string, report: OpenMontageReferenceAnalysisReport): OpenMontageReferenceConcept[] {
    const shotCount = report.shots.count
    const avgShot = report.shots.averageSec.toFixed(2)
    const bpmText = report.rhythm.bpm ? `约 ${report.rhythm.bpm} BPM 的节拍` : '无音轨/未稳定检出的节拍'
    const pacingMode = report.rhythm.recommendedPacingMode
    const cost = (conceptNo: number): OpenMontageReferenceConcept['estimatedCost'] => ({
      currency: 'CNY',
      totalMinor: 0,
      paidCalls: false,
      lines: [
        { item: '参考分析与关键帧抽帧（本机 FFprobe/FFmpeg）', provider: 'local_ffmpeg', costMinor: 0, note: '本机执行，无网络与付费调用' },
        { item: `概念 ${conceptNo} 预览字幕排版（本地 ASS 字幕）`, provider: 'local_ass', costMinor: 0, note: '本地生成并烧录' },
        { item: '预览合成（FFmpeg libx264/AAC）', provider: 'local_ffmpeg', costMinor: 0, note: '仅使用真实参考关键帧示意，不调用付费生成' },
      ],
      note: '零付费估算：本方案全部使用本机能力与已授权素材；上游若继续完整制作，应按 pipeline 预算另行人工确认。',
    })
    void pacingMode
    const beatsFor = (prefix: string[]): string[] => {
      const duration = OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC
      const beatCount = Math.max(1, Math.round(duration / BEAT_DURATION_SEC))
      const base = [...prefix]
      while (base.length < beatCount) base.push(`${prefix[prefix.length - 1] ?? '延续概念'}`)
      return base.slice(0, beatCount)
    }
    return [
      {
        id: 'concept-structure',
        title: '同结构换主题',
        differentiationPattern: 'same_structure_different_subject',
        inspiredBy: `借鉴参考片的 ${shotCount} 个镜头切分与平均 ${avgShot} 秒镜头时长骨架，仅提取结构节奏。`,
        creativeTwist: `保留切点密度与 ${bpmText}，将主题替换为：${brief.slice(0, 80)}；不复制原片画面、台词或镜头内容。`,
        visualTreatment: '以真实参考关键帧作为节奏示意，配合新的主题字幕卡与色板；正式版本需使用全新拍摄/原创素材。',
        storyBeats: beatsFor(['开场钩子：新主题一句话抛出', '结构承接：按参考节奏切分的新场景', '核心展开：新主题关键信息', '收束：新的行动号召']),
        durationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
        estimatedCost: cost(1),
        honestAssessment: '结构可迁移但主题需重新制作素材；预览仅示意节奏，不代表可直接发布成片。',
        noFrameByFrameCopy: true,
      },
      {
        id: 'concept-treatment',
        title: '同节奏换视觉',
        differentiationPattern: 'same_rhythm_different_treatment',
        inspiredBy: `沿用参考片 ${avgShot} 秒的平均镜头节奏与 ${report.rhythm.audioAnalyzed ? '实测音频能量曲线' : '镜头时长分布'}，替换整套视觉呈现方式。`,
        creativeTwist: `不沿用原片构图：围绕「${brief.slice(0, 80)}」改用图文卡片+留白+统一本地字体排版，形成全新视觉气质。`,
        visualTreatment: '真实关键帧仅作参考标注与对照示意；正式版本改用原创图形、排版和信息图，避免与原片画面相似。',
        storyBeats: beatsFor(['视觉钩子：新视觉风格开场', '节奏节点：按参考切点切换新版式', '信息聚焦：新视觉讲清核心卖点', '结尾收束：统一版式落版']),
        durationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
        estimatedCost: cost(2),
        honestAssessment: '视觉差异化明显，但需要额外设计图形/排版资产；预览不承诺逐帧复制原片节奏细节。',
        noFrameByFrameCopy: true,
      },
      {
        id: 'concept-counter',
        title: '同主题反视角',
        differentiationPattern: 'same_subject_counter_angle',
        inspiredBy: `参考片先呈现主题，本概念保留主题方向「${brief.slice(0, 80)}」但反转叙事视角与开场顺序。`,
        creativeTwist: `以结论/反常识开场，再回放参考片实测的 ${shotCount} 个镜头结构作为对照段落，形成对立式表达。`,
        visualTreatment: '同一批真实关键帧按反向叙事重排并标注时间码；正式版本使用原创对照镜头，不复制原片任何逐帧画面。',
        storyBeats: beatsFor(['反常识结论先行', '对照呈现：参考节奏的另一种解读', '拆解依据：关键信息与证据', '反转收束：回到主张并引导行动']),
        durationSec: OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC,
        estimatedCost: cost(3),
        honestAssessment: '创意差异最大但脚本风险也最高，需要人工确认论点与事实依据；不提供原片逐帧复刻。',
        noFrameByFrameCopy: true,
      },
    ]
  }
}

function parseSrtTimeSegments(text: string): OpenMontageReferenceTranscriptSegment[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const segments: OpenMontageReferenceTranscriptSegment[] = []
  for (const block of normalized.split(/\n{2,}/)) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
    const timeIndex = lines.findIndex((line) => line.includes('-->'))
    if (timeIndex < 0) continue
    const [startRaw, endRaw] = lines[timeIndex].split('-->').map((part) => part.trim().split(/\s+/)[0] ?? '')
    const startSec = parseSrtTime(startRaw)
    const endSec = parseSrtTime(endRaw)
    const body = lines.slice(timeIndex + 1).join(' ').replace(/<[^>]+>/g, '').trim()
    if (!body) continue
    segments.push({ index: segments.length + 1, startSec, endSec, text: body.slice(0, 400) })
  }
  return segments
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10)
}

function safeSlug(value: string): string {
  const ascii = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (ascii) return ascii.slice(0, 32)
  return createHash('sha256').update(value).digest('hex').slice(0, 8)
}
