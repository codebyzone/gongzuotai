import { createHash } from 'node:crypto'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaManifestInfo,
  OpenMontageMediaManifestPlaybooks,
  OpenMontageMediaManifestStage,
} from '../../shared/openmontage/mediaPipeline'
import {
  OPENMONTAGE_CLIP_ASPECT_RATIOS,
  OPENMONTAGE_CLIP_LOCAL_TOOLS,
  OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE,
  OPENMONTAGE_CLIP_PIPELINES,
  type OpenMontageClipAspectRatio,
  type OpenMontageClipCandidate,
  type OpenMontageClipLicenseRecord,
  type OpenMontageClipPipeline,
  type OpenMontageClipPipelineCapabilities,
  type OpenMontageClipPipelineExtraction,
  type OpenMontageClipProviderStatus,
  type OpenMontageClipSourceVideo,
  type OpenMontageClipSubtitleLine,
  type OpenMontageClipSubtitlePolicy,
  type OpenMontageClipTemplateAvailability,
  type OpenMontageClipTranscript,
  type OpenMontageClipTranscriptOrigin,
  type OpenMontageClipTranscriptSegment,
} from '../../shared/openmontage/clipPipeline'
import { OPENMONTAGE_MEDIA_REMOTE_TOOL_PREFIXES } from '../../shared/openmontage/mediaPipeline'
import { redactSensitiveText } from './ScreenDemoImport'

export type ClipPipelineErrorCode =
  | 'CLIP_PIPELINE_INVALID'
  | 'CLIP_PIPELINE_MANIFEST_INVALID'
  | 'CLIP_PIPELINE_TEMPLATE_UNAVAILABLE'
  | 'CLIP_PIPELINE_PROVIDER_UNAVAILABLE'
  | 'CLIP_PIPELINE_SOURCE_INVALID'
  | 'CLIP_PIPELINE_LICENSE_REQUIRED'
  | 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED'
  | 'CLIP_PIPELINE_TRANSCRIPT_INVALID'
  | 'CLIP_PIPELINE_PLAN_NOT_APPROVED'
  | 'CLIP_PIPELINE_IMPORT_NOT_FOUND'
  | 'CLIP_PIPELINE_STATE_NOT_FOUND'
  | 'CLIP_PIPELINE_SERVICE_UNAVAILABLE'
  | 'CLIP_PIPELINE_RENDER_FAILED'

export class ClipPipelineError extends Error {
  constructor(
    readonly code: ClipPipelineErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ClipPipelineError'
  }
}

export interface ClipProbeInfo {
  durationSec: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  hasVideo: boolean
}

export interface ClipSourceAssetLookup {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  readable: boolean
}

export interface ClipPipelineManifestInput {
  name: string
  version: string
  manifestHash: string
  manifest: Record<string, unknown>
}

export interface ClipPipelineCapabilitiesInput {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
}

export interface ResolvedClipSourceInput {
  assetId: string
  sourceKind?: string
  author?: string
  license: string
  licenseUrl?: string
  usageNotes?: string
  probe: ClipProbeInfo
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
}

export interface ClipTranscriptSourceInput {
  originHint: OpenMontageClipTranscriptOrigin
  sourceName: string
  sourceAssetId: string | null
  sourceSha256: string
  text: string
}

export interface BuildClipPipelineImportInput {
  pipeline: string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: string
  fps?: number
  candidateCount?: number
  minClipDurationSec?: number
  maxClipDurationSec?: number
  notes?: string
  requestedProvider?: string
  manifest: ClipPipelineManifestInput
  sourceVideo: ResolvedClipSourceInput
  transcriptSource: ClipTranscriptSourceInput
  budget?: { currency?: string; capMinor?: number }
  capabilities: ClipPipelineCapabilitiesInput
}

export interface ClipPipelineImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageClipPipelineExtraction
}

const LOCAL_TOOL_SET = new Set<string>(OPENMONTAGE_CLIP_LOCAL_TOOLS)
const ASPECT_RATIO_SET = new Set<string>(OPENMONTAGE_CLIP_ASPECT_RATIOS)
const VIDEO_MIME_PATTERN = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/i
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const ACCEPTED_LOCAL_PROVIDERS = new Set(['', 'auto', 'local', 'local-ffmpeg', 'local-ffmpeg-clips', 'local-ffmpeg-assets'])
const UNKNOWN_SPEAKER = '未标注'
const MAX_SEGMENTS = 400
const MAX_SEGMENT_TEXT = 600
const MAX_TRANSCRIPT_CHARS = 200_000
const KEYWORD_PATTERN = /(为什么|关键|核心|方法|第一|第二|结果|秘诀|技巧|重点|总结|其实|千万|注意|because|secret|key|method|result|first|best|tip|important|here's|how to)/gi

export function isOpenMontageClipPipeline(value: unknown): value is OpenMontageClipPipeline {
  return typeof value === 'string' && (OPENMONTAGE_CLIP_PIPELINES as readonly string[]).includes(value)
}

function cleanString(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHAR_PATTERN, '').replace(/\r\n?/g, '\n').trim()
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)]
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function formatClipTimecode(seconds: number, srt = false): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalMillis = Math.round(clamped * 1000)
  const ms = totalMillis % 1000
  const totalSeconds = Math.floor(totalMillis / 1000)
  const s = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  const m = totalMinutes % 60
  const h = Math.floor(totalMinutes / 60)
  const fraction = String(ms).padStart(3, '0')
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${srt ? ',' : '.'}${fraction}`
}

function parseTimecode(raw: string): number | null {
  const value = raw.trim().replace(',', '.')
  const match = value.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/)
  if (!match) return null
  const [, hh = '0', mm, ss, frac = '0'] = match
  const minutes = Number(mm)
  const seconds = Number(ss)
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || minutes > 59 || seconds > 59) return null
  return Number(hh) * 3600 + minutes * 60 + seconds + Number(frac.padEnd(3, '0')) / 1000
}

function parseTimeRange(line: string): { startSec: number; endSec: number } | null {
  const arrow = line.match(/(\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?)/)
  if (arrow) {
    const startSec = parseTimecode(arrow[1])
    const endSec = parseTimecode(arrow[2])
    if (startSec !== null && endSec !== null) return { startSec, endSec }
  }
  const bracket = line.match(/^\[\s*(\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?)\s*[-–—~]\s*(\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?)\s*\]\s*(.*)$/)
  if (bracket) {
    const startSec = parseTimecode(bracket[1])
    const endSec = parseTimecode(bracket[2])
    if (startSec !== null && endSec !== null) return { startSec, endSec }
  }
  return null
}

function isExplicitSpeakerLabel(label: string, bracketed: boolean): boolean {
  const value = label.trim()
  if (!value) return false
  if (bracketed) return value.length <= 24
  if (/^(?:speaker|spk)[\s_-]*[a-z0-9\u4e00-\u9fff]+$/i.test(value)) return true
  if (/^(?:说话人|发言人|主持人|主播|嘉宾|受访者|讲述人|旁白|讲述|主持)[\s_-]*[a-z0-9\u4e00-\u9fff]*$/i.test(value)) return true
  if (/^[A-Z][A-Z0-9 _-]{1,23}$/.test(value)) return true
  return false
}

function splitSpeakerPrefix(raw: string): { speaker: string; speakerLabeled: boolean; text: string } {
  const text = raw.trim()
  const bracket = text.match(/^[\[【(（]\s*([^\]】)）]{1,24})\s*[\]】)）]\s*[:：]?\s*(.+)$/s)
  if (bracket && isExplicitSpeakerLabel(bracket[1], true) && bracket[2].trim()) {
    return { speaker: bracket[1].trim(), speakerLabeled: true, text: bracket[2].trim() }
  }
  const prefixed = text.match(/^([^:：\n]{1,24})\s*[:：]\s*(.+)$/s)
  if (prefixed && isExplicitSpeakerLabel(prefixed[1], false) && prefixed[2].trim()) {
    return { speaker: prefixed[1].trim(), speakerLabeled: true, text: prefixed[2].trim() }
  }
  return { speaker: UNKNOWN_SPEAKER, speakerLabeled: false, text }
}

function stripCueMarkup(text: string): { text: string; voiceSpeaker: string | null } {
  let voiceSpeaker: string | null = null
  let cleaned = text.replace(/<v(?:\.[^\s>]+)?\s+([^>]+)>/gi, (_match, speaker: string) => {
    if (!voiceSpeaker && speaker.trim()) voiceSpeaker = speaker.trim().slice(0, 24)
    return ''
  })
  cleaned = cleaned.replace(/<\/v>/gi, '').replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').replace(/&nbsp;/g, ' ')
  return { text: cleaned.replace(/[ \t]+/g, ' ').trim(), voiceSpeaker }
}

interface ParsedSegmentDraft {
  startSec: number
  endSec: number
  speaker: string
  speakerLabeled: boolean
  text: string
}

function parseBlocksWithArrow(normalized: string): ParsedSegmentDraft[] {
  const segments: ParsedSegmentDraft[] = []
  const blocks = normalized.split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const timeIndex = lines.findIndex((line) => line.includes('-->'))
    if (timeIndex < 0) continue
    const timeLine = lines[timeIndex]
    const range = parseTimeRange(timeLine)
    if (!range) continue
    const bodyLines = lines.slice(timeIndex + 1)
    if (bodyLines.length === 0) continue
    const stripped = stripCueMarkup(bodyLines.join(' '))
    if (!stripped.text) continue
    const split = stripped.voiceSpeaker
      ? { speaker: stripped.voiceSpeaker, speakerLabeled: true, text: stripped.text }
      : splitSpeakerPrefix(stripped.text)
    if (!split.text) continue
    segments.push({ ...range, speaker: split.speaker, speakerLabeled: split.speakerLabeled, text: split.text })
  }
  return segments
}

function parseBracketLines(normalized: string): ParsedSegmentDraft[] {
  const segments: ParsedSegmentDraft[] = []
  for (const line of normalized.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const range = parseTimeRange(line)
    if (!range) continue
    const rest = line
      .replace(/^\[\s*\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*[-–—~]\s*\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*\]\s*/, '')
      .replace(/^\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*-->\s*\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?\s*/, '')
      .trim()
    if (!rest) continue
    const stripped = stripCueMarkup(rest)
    if (!stripped.text) continue
    const split = stripped.voiceSpeaker
      ? { speaker: stripped.voiceSpeaker, speakerLabeled: true, text: stripped.text }
      : splitSpeakerPrefix(stripped.text)
    if (!split.text) continue
    segments.push({ ...range, speaker: split.speaker, speakerLabeled: split.speakerLabeled, text: split.text })
  }
  return segments
}

export function detectClipTranscriptLanguage(text: string): 'zh-CN' | 'en-US' | 'unknown' {
  const trimmed = text.trim()
  if (!trimmed) return 'unknown'
  const cjk = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (trimmed.match(/[A-Za-z]/g) ?? []).length
  if (cjk === 0 && latin === 0) return 'unknown'
  return cjk >= latin / 2 ? 'zh-CN' : 'en-US'
}

export function parseClipTranscript(input: ClipTranscriptSourceInput & { sourceDurationSec: number }): OpenMontageClipTranscript {
  const rawText = typeof input.text === 'string' ? input.text.replace(/^\uFEFF/, '') : ''
  if (!rawText.trim()) {
    throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_REQUIRED', '缺少转录内容：请上传带时间码的 SRT/VTT 转录，或提供源视频内嵌字幕')
  }
  if (rawText.length > MAX_TRANSCRIPT_CHARS) {
    throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录文本不能超过 ${MAX_TRANSCRIPT_CHARS} 字符`)
  }
  if (!Number.isFinite(input.sourceDurationSec) || input.sourceDurationSec <= 0) {
    throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', '源视频缺少有效时长，无法校验转录时间码')
  }
  const normalized = rawText.replace(/\r\n?/g, '\n').trim()
  const isVtt = /^WEBVTT\b/i.test(normalized) || input.originHint === 'provided_vtt'
  let drafts = parseBlocksWithArrow(normalized)
  if (drafts.length === 0) drafts = parseBracketLines(normalized)
  if (drafts.length === 0) {
    throw new ClipPipelineError(
      'CLIP_PIPELINE_TRANSCRIPT_REQUIRED',
      '转录缺少可用的时间码（需要 SRT/VTT 的“开始 --> 结束”或“[开始 - 结束]”行）；本机不做离线语音识别，不虚构说话内容与时间码',
    )
  }
  if (drafts.length > MAX_SEGMENTS) {
    throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `转录片段数量不能超过 ${MAX_SEGMENTS} 段`)
  }
  const segments: OpenMontageClipTranscriptSegment[] = []
  let previousStart = -1
  let previousEnd = 0
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    const id = `seg-${String(index + 1).padStart(3, '0')}`
    const startSec = round3(draft.startSec)
    const endSec = round3(draft.endSec)
    const text = cleanString(draft.text).slice(0, MAX_SEGMENT_TEXT)
    const speaker = cleanString(draft.speaker).slice(0, 60) || UNKNOWN_SPEAKER
    if (!text) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `${id} 的转录文本为空`)
    }
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec <= startSec) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `${id} 的时间码无效（需满足 0 ≤ 开始 < 结束）`)
    }
    if (startSec + 0.0001 < previousStart) {
      throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `${id} 的开始时间 ${formatClipTimecode(startSec)} 早于上一段，转录时间码必须按顺序排列`)
    }
    if (endSec > input.sourceDurationSec + 0.5) {
      throw new ClipPipelineError(
        'CLIP_PIPELINE_TRANSCRIPT_INVALID',
        `${id} 的结束时间 ${formatClipTimecode(endSec)} 超出源视频时长 ${formatClipTimecode(input.sourceDurationSec)}`,
      )
    }
    if (startSec < previousEnd - 0.001) {
      // Overlapping speaker captions are preserved as-is; only reject exact duplicate spans.
      if (Math.abs(startSec - previousStart) < 0.001 && Math.abs(endSec - previousEnd) < 0.001) {
        throw new ClipPipelineError('CLIP_PIPELINE_TRANSCRIPT_INVALID', `${id} 与上一段时间码完全重复`)
      }
    }
    previousStart = startSec
    previousEnd = endSec
    segments.push({
      id,
      index: index + 1,
      startSec,
      endSec,
      sourceStartTimecode: formatClipTimecode(startSec),
      sourceEndTimecode: formatClipTimecode(endSec),
      speaker,
      speakerLabeled: draft.speakerLabeled === true,
      text,
    })
  }
  const speakers = uniqueStrings(segments.map((segment) => segment.speaker))
  const allText = segments.map((segment) => segment.text).join('\n')
  const origin: OpenMontageClipTranscriptOrigin = input.originHint === 'embedded_subtitle'
    ? 'embedded_subtitle'
    : isVtt || input.originHint === 'provided_vtt'
      ? 'provided_vtt'
      : input.originHint === 'provided_srt'
        ? 'provided_srt'
        : input.originHint === 'provided_timed'
          ? 'provided_timed'
          : 'provided_srt'
  const durationSec = round3(Math.max(...segments.map((segment) => segment.endSec)))
  return {
    origin,
    language: detectClipTranscriptLanguage(allText),
    sourceName: cleanString(input.sourceName).slice(0, 200) || '转录文本',
    sourceAssetId: input.sourceAssetId ? cleanString(input.sourceAssetId).slice(0, 200) : null,
    sourceSha256: /^[a-f0-9]{64}$/i.test(input.sourceSha256) ? input.sourceSha256.toLowerCase() : createHash('sha256').update(rawText).digest('hex'),
    segmentCount: segments.length,
    segments,
    speakers,
    speakerLabelsComplete: segments.every((segment) => segment.speakerLabeled),
    durationSec,
    srtPath: null,
    note: origin === 'embedded_subtitle'
      ? '从源视频内嵌字幕真实提取，保留原时间码与文本；未做离线 ASR，不新增或改写说话内容。'
      : '来自用户提供的带时间码转录；仅做隐私脱敏与行切片，不新增或改写说话内容。',
    noFabricatedSpeech: true,
  }
}

export function buildTranscriptSrt(transcript: OpenMontageClipTranscript): string {
  return transcript.segments.map((segment) => {
    const speaker = segment.speakerLabeled ? `${segment.speaker}：` : ''
    return `${segment.index}\n${formatClipTimecode(segment.startSec, true)} --> ${formatClipTimecode(segment.endSec, true)}\n${speaker}${segment.text}`.trim()
  }).join('\n\n') + '\n'
}

function collectSubStageTools(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const tools: string[] = []
  for (const sub of raw) {
    if (!sub || typeof sub !== 'object') continue
    const item = sub as Record<string, unknown>
    tools.push(
      ...stringArray(item.required_tools),
      ...stringArray(item.optional_tools),
      ...stringArray(item.tools_available),
      ...collectSubStageTools(item.sub_stages),
    )
  }
  return tools
}

export function parseClipManifestStages(raw: unknown): OpenMontageMediaManifestStage[] {
  if (!Array.isArray(raw)) return []
  const stages: OpenMontageMediaManifestStage[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const name = cleanString(item.name)
    if (!name) continue
    const requiredTools = uniqueStrings(stringArray(item.required_tools))
    const optionalTools = uniqueStrings([
      ...stringArray(item.optional_tools),
      ...stringArray(item.tools_available),
      ...collectSubStageTools(item.sub_stages),
    ])
    stages.push({
      name,
      checkpointRequired: item.checkpoint_required === true,
      requiredTools,
      optionalTools,
      produces: stringArray(item.produces),
    })
  }
  return stages
}

function parsePlaybooks(raw: unknown): OpenMontageMediaManifestPlaybooks {
  const playbooks = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return {
    recommended: stringArray(playbooks.recommended),
    alsoWorks: stringArray(playbooks.also_works),
    customAllowed: playbooks.custom_allowed === true,
  }
}

function isRemoteTool(tool: string): boolean {
  return OPENMONTAGE_MEDIA_REMOTE_TOOL_PREFIXES.some((prefix) => tool === prefix || tool.startsWith(`${prefix}_`))
}

export function parseClipPipelineManifest(input: {
  pipeline: OpenMontageClipPipeline
  manifest: ClipPipelineManifestInput
}): OpenMontageMediaManifestInfo {
  const { pipeline, manifest } = input
  if (!manifest || manifest.name !== pipeline) {
    throw new ClipPipelineError('CLIP_PIPELINE_MANIFEST_INVALID', `${pipeline} 必须接入真实同名流水线 manifest`)
  }
  const version = cleanString(manifest.version)
  if (!version) {
    throw new ClipPipelineError('CLIP_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少版本号`)
  }
  if (!/^[a-f0-9]{64}$/i.test(manifest.manifestHash ?? '')) {
    throw new ClipPipelineError('CLIP_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少有效 SHA-256 摘要`)
  }
  const raw = manifest.manifest && typeof manifest.manifest === 'object' ? manifest.manifest : {}
  const stages = parseClipManifestStages(raw.stages)
  if (stages.length === 0) {
    throw new ClipPipelineError('CLIP_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少阶段定义`)
  }
  if (!stages.some((stage) => stage.name === 'compose')) {
    throw new ClipPipelineError('CLIP_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少 compose 阶段`)
  }
  const declaredTools = uniqueStrings(stages.flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]))
  const compose = stages.find((stage) => stage.name === 'compose')!
  const composeTools = uniqueStrings([...compose.requiredTools, ...compose.optionalTools])
  const requiredSkills = stringArray(raw.required_skills)
  const compatiblePlaybooks = parsePlaybooks(raw.compatible_playbooks)
  return {
    name: pipeline,
    version,
    manifestHash: manifest.manifestHash.toLowerCase(),
    description: cleanString(raw.description),
    category: cleanString(raw.category),
    stability: cleanString(raw.stability),
    requiredSkills,
    compatiblePlaybooks,
    stages,
    declaredTools,
    composeTools,
    retrievalTools: declaredTools.filter((tool) => ['direct_clip_search', 'corpus_builder', 'clip_search', 'web_search', 'frame_sampler', 'scene_detect'].includes(tool)),
    generationTools: declaredTools.filter((tool) => ['image_selector', 'video_selector', 'tts_selector', 'music_gen', 'pixabay_music', 'freesound_music', 'diagram_gen', 'threejs_world', 'atlas_3d', 'fal_3d', 'meshy_3d', 'blender_world'].includes(tool)),
    requiredSkillsNote: requiredSkills.length > 0
      ? `manifest 声明 ${requiredSkills.length} 项技能要求；本地切片管线仅执行本机转录导入、FFmpeg 裁切与字幕烧录，不调用外部工具。`
      : 'manifest 未声明必需技能；本地切片管线仅执行本机 FFmpeg 裁切与字幕烧录。',
  }
}

function requiredToolsAcrossStages(info: OpenMontageMediaManifestInfo): string[] {
  return uniqueStrings(info.stages.flatMap((stage) => stage.requiredTools))
}

export function buildClipTemplateAvailability(input: {
  pipeline: OpenMontageClipPipeline
  manifest: ClipPipelineManifestInput | null
  manifestError: string | null
  capabilities: ClipPipelineCapabilitiesInput
}): OpenMontageClipTemplateAvailability {
  const { pipeline, manifest, manifestError, capabilities } = input
  const disabledReasons: string[] = []
  let info: OpenMontageMediaManifestInfo | null = null
  if (!manifest) {
    disabledReasons.push(manifestError || `未找到真实 ${pipeline} manifest`)
  } else {
    try {
      info = parseClipPipelineManifest({ pipeline, manifest })
    } catch (cause) {
      disabledReasons.push(cause instanceof Error ? cause.message : `真实 ${pipeline} manifest 无效`)
    }
  }
  const requiredTools = info ? requiredToolsAcrossStages(info) : []
  const missingRequired = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  if (info && missingRequired.length > 0) {
    disabledReasons.push(`必需工具未接入：${missingRequired.join('、')}（本地仅支持 ${OPENMONTAGE_CLIP_LOCAL_TOOLS.join('、')}）`)
  }
  if (!capabilities.localRenderAvailable) {
    disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 渲染环境不可用')
  }
  return {
    pipeline,
    available: disabledReasons.length === 0 && info !== null,
    disabledReasons,
    manifestName: info?.name ?? null,
    manifestVersion: info?.version ?? null,
    manifestHash: info?.manifestHash ?? null,
    playbooks: info?.compatiblePlaybooks ?? { recommended: [], alsoWorks: [], customAllowed: false },
    requiredTools,
    localTools: info ? info.declaredTools.filter((tool) => LOCAL_TOOL_SET.has(tool)) : [],
    remoteTools: info ? info.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)) : [],
    providerOptions: [
      {
        value: 'local-ffmpeg-clips',
        label: '本机 FFmpeg 转录切片/竖屏裁切/字幕烧录',
        available: capabilities.localRenderAvailable && missingRequired.length === 0,
        reason: capabilities.localRenderReason || (missingRequired.length > 0 ? `缺少工具：${missingRequired.join('、')}` : '零付费、零远端调用；不做离线 ASR'),
      },
      { value: 'remote-retrieval', label: '远端转录/素材 provider（未接入）', available: false, reason: '远端转录/检索 provider 未接入，且默认禁止付费与远端调用' },
      { value: 'remote-generation', label: '远端生成 provider（未接入）', available: false, reason: '付费/远端生成 provider 未接入，工作台仅开放本地切片合成' },
    ],
    rendererAvailable: capabilities.localRenderAvailable && missingRequired.length === 0,
    rendererReason: capabilities.localRenderReason || (missingRequired.length > 0 ? `必需工具缺少：${missingRequired.join('、')}` : null),
  }
}

export function clipAspectResolution(aspect: OpenMontageClipAspectRatio): { width: number; height: number } {
  if (aspect === '9:16') return { width: 720, height: 1280 }
  if (aspect === '1:1') return { width: 1080, height: 1080 }
  return { width: 1280, height: 720 }
}

function sanitizeText(value: unknown, max: number): { text: string; redactions: number } {
  const clean = cleanString(value).slice(0, max)
  const result = redactSensitiveText(clean)
  return { text: result.text.trim(), redactions: result.count }
}

function validateSourceVideo(input: ResolvedClipSourceInput): OpenMontageClipSourceVideo {
  const assetId = cleanString(input.assetId)
  if (!assetId) throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', '缺少源视频 assetId')
  if (!input.resolved || !input.probe) {
    throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频 ${assetId} 缺少真实文件读取或 ffprobe 探测结果`)
  }
  if (input.resolved.kind !== 'video' && !VIDEO_MIME_PATTERN.test(input.resolved.mimeType)) {
    throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源文件「${input.resolved.name}」必须是真实视频文件（MP4/WebM/MOV/MKV）`)
  }
  if (!input.probe.hasVideo || !input.probe.hasAudio || input.probe.durationSec <= 0 || input.probe.width <= 0 || input.probe.height <= 0) {
    throw new ClipPipelineError('CLIP_PIPELINE_SOURCE_INVALID', `源视频「${input.resolved.name}」需要同时包含有效画面与音频流（ffprobe 校验失败）`)
  }
  const license = cleanString(input.license).slice(0, 200)
  if (!license || /^(unknown|none|未声明|未知)$/i.test(license)) {
    throw new ClipPipelineError('CLIP_PIPELINE_LICENSE_REQUIRED', `源视频「${input.resolved.name}」必须声明授权许可（如 owner-produced、CC-BY-4.0）`)
  }
  const licenseUrlRaw = cleanString(input.licenseUrl).slice(0, 400)
  if (licenseUrlRaw && !/^https?:\/\//i.test(licenseUrlRaw)) {
    throw new ClipPipelineError('CLIP_PIPELINE_LICENSE_REQUIRED', `源视频「${input.resolved.name}」的许可链接必须是 http(s) 地址`)
  }
  const author = sanitizeText(input.author ?? '', 120)
  const usageNotes = sanitizeText(input.usageNotes ?? '', 400)
  const sourceKind = sanitizeText(input.sourceKind ?? 'user-upload', 80)
  const name = cleanString(input.resolved.name).slice(0, 200) || assetId
  return {
    id: 'src-01',
    assetId,
    name,
    kind: cleanString(input.resolved.kind),
    mimeType: cleanString(input.resolved.mimeType),
    sizeBytes: input.resolved.sizeBytes,
    sha256: input.resolved.sha256,
    sourceKind: sourceKind.text || 'user-upload',
    license,
    licenseUrl: licenseUrlRaw || null,
    author: author.text,
    usageNotes: usageNotes.text,
    provenance: {
      provider: 'user_upload_asset',
      originalName: name,
      assetId,
    },
    probe: {
      durationSec: round3(Number(input.probe.durationSec) || 0),
      width: Math.max(0, Math.round(Number(input.probe.width) || 0)),
      height: Math.max(0, Math.round(Number(input.probe.height) || 0)),
      fps: Math.max(0, round3(Number(input.probe.fps) || 0)),
      videoCodec: cleanString(input.probe.videoCodec),
      audioCodec: cleanString(input.probe.audioCodec),
      hasAudio: input.probe.hasAudio === true,
      hasVideo: input.probe.hasVideo === true,
    },
  }
}

function buildSubtitlePolicy(aspectRatio: OpenMontageClipAspectRatio, width: number, height: number): OpenMontageClipSubtitlePolicy {
  const fontSize = Math.max(20, Math.round(Math.min(width, height) * 0.036))
  const sideMarginPx = Math.max(32, Math.round(width * 0.055))
  const bottomMarginPx = Math.max(28, Math.round(height * 0.055))
  const topMarginPx = Math.max(22, Math.round(height * 0.045))
  const maxCharsPerLine = Math.max(8, Math.floor((width - sideMarginPx * 2) / fontSize))
  return {
    aspectRatio,
    width,
    height,
    fontName: 'Microsoft YaHei',
    fontSize,
    sideMarginPx,
    bottomMarginPx,
    topMarginPx,
    maxLines: 3,
    maxCharsPerLine,
    wrapStyle: 'manual',
    noFabricatedSpeech: true,
    note: `字幕以 ASS 烧录在 ${width}×${height} 安全区内：左右边距 ${sideMarginPx}px、底部边距 ${bottomMarginPx}px，单行最多 ${maxCharsPerLine} 字符、每条最多 3 行，超出自动拆分为多条连续字幕；文本逐字来自转录片段（仅脱敏）。`,
  }
}

function isWindowOverlapping(selected: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  return selected.some((item) => start < item.end - 0.001 && end > item.start + 0.001)
}

function buildCandidates(input: {
  transcript: OpenMontageClipTranscript
  candidateCount: number
  minClipDurationSec: number
  maxClipDurationSec: number
  aspectRatio: OpenMontageClipAspectRatio
  width: number
  height: number
  fps: number
}): { candidates: OpenMontageClipCandidate[]; warnings: string[] } {
  const { transcript, candidateCount, minClipDurationSec, maxClipDurationSec, aspectRatio, width, height, fps } = input
  const segments = transcript.segments
  const warnings: string[] = []
  interface WindowDraft {
    startIndex: number
    endIndex: number
    startSec: number
    endSec: number
    durationSec: number
    score: number
    keywords: string[]
  }
  const drafts: WindowDraft[] = []
  for (let startIndex = 0; startIndex < segments.length; startIndex += 1) {
    for (let endIndex = startIndex; endIndex < segments.length; endIndex += 1) {
      const startSec = segments[startIndex].startSec
      const endSec = segments[endIndex].endSec
      const durationSec = round3(endSec - startSec)
      if (durationSec > maxClipDurationSec + 0.001) break
      if (durationSec < minClipDurationSec - 0.001) continue
      const text = segments.slice(startIndex, endIndex + 1).map((segment) => segment.text).join(' ')
      const keywords = uniqueStrings((text.match(KEYWORD_PATTERN) ?? []).map((item) => item.toLowerCase()))
      const target = Math.min(maxClipDurationSec, Math.max(minClipDurationSec, Math.min(8, maxClipDurationSec)))
      const turns = new Set(segments.slice(startIndex, endIndex + 1).map((segment) => segment.speaker)).size
      const endsComplete = /[。！？.!?]$/.test(segments[endIndex].text.trim())
      const score = keywords.length * 10 + (endsComplete ? 3 : 0) - Math.abs(durationSec - target) * 0.3 + Math.min(turns - 1, 2) * 0.5
      drafts.push({ startIndex, endIndex, startSec, endSec, durationSec, score: Math.round(score * 1000) / 1000, keywords })
    }
  }
  if (drafts.length === 0) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', `转录片段无法组成 ${minClipDurationSec}–${maxClipDurationSec} 秒的候选片段，请提供更完整的带时间码转录或调整时长范围`)
  }
  drafts.sort((a, b) => b.score - a.score || a.startSec - b.startSec || a.durationSec - b.durationSec)
  const selected: WindowDraft[] = []
  const usedWindows = new Set<string>()
  const pick = (allowOverlap: boolean) => {
    for (const draft of drafts) {
      if (selected.length >= candidateCount) return
      const key = `${draft.startIndex}-${draft.endIndex}`
      if (usedWindows.has(key)) continue
      if (!allowOverlap && isWindowOverlapping(selected.map((item) => ({ start: item.startSec, end: item.endSec })), draft.startSec, draft.endSec)) continue
      if (allowOverlap && selected.some((item) => item.startIndex === draft.startIndex && item.endIndex === draft.endIndex)) continue
      usedWindows.add(key)
      selected.push(draft)
    }
  }
  pick(false)
  if (selected.length < candidateCount) pick(true)
  if (selected.length < 2) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', `当前转录只能生成 ${selected.length} 个 ${minClipDurationSec}–${maxClipDurationSec} 秒候选片段，至少需要 2 个供审核；请提供更长的带时间码转录`)
  }
  if (selected.length < candidateCount) {
    warnings.push(`请求 ${candidateCount} 个候选片段，但按完整句段边界仅能生成 ${selected.length} 个。`)
  }
  selected.sort((a, b) => a.startSec - b.startSec)
  return {
    candidates: selected.map((draft, index) => {
      const windowSegments = segments.slice(draft.startIndex, draft.endIndex + 1)
      const sourceStartSec = round3(segments[draft.startIndex].startSec)
      const sourceEndSec = round3(segments[draft.endIndex].endSec)
      const durationSec = round3(sourceEndSec - sourceStartSec)
      const subtitleLines: OpenMontageClipSubtitleLine[] = windowSegments.flatMap((segment) => {
        const localStart = round3(Math.max(0, segment.startSec - sourceStartSec))
        const localEnd = round3(Math.min(durationSec, segment.endSec - sourceStartSec))
        if (localEnd <= localStart) return []
        return [{
          id: `sub-${segment.id.replace(/^seg-/, '')}`,
          segmentId: segment.id,
          speaker: segment.speaker,
          speakerLabeled: segment.speakerLabeled,
          text: segment.text,
          sourceStartSec: segment.startSec,
          sourceEndSec: segment.endSec,
          startSec: localStart,
          endSec: localEnd,
          sourceStartTimecode: segment.sourceStartTimecode,
          sourceEndTimecode: segment.sourceEndTimecode,
        } satisfies OpenMontageClipSubtitleLine]
      })
      const speakers = uniqueStrings(windowSegments.map((segment) => segment.speaker))
      const firstText = windowSegments[0]?.text.trim() ?? ''
      const title = `候选 ${index + 1}：${firstText.slice(0, 22)}${firstText.length > 22 ? '…' : ''}`
      const reasonParts = [
        `起止对齐转录片段 ${windowSegments[0].id}–${windowSegments[windowSegments.length - 1].id}`,
        draft.keywords.length > 0 ? `含关键词「${draft.keywords.slice(0, 3).join('、')}」` : '完整句段边界',
        `时长 ${durationSec.toFixed(2)}s（${minClipDurationSec}–${maxClipDurationSec}s 范围内）`,
      ]
      return {
        id: `candidate-${String(index + 1).padStart(2, '0')}`,
        order: index + 1,
        title,
        sourceStartSec,
        sourceEndSec,
        sourceStartTimecode: formatClipTimecode(sourceStartSec),
        sourceEndTimecode: formatClipTimecode(sourceEndSec),
        durationSec,
        aspectRatio,
        width,
        height,
        fps,
        segmentIds: windowSegments.map((segment) => segment.id),
        speakers,
        text: windowSegments.map((segment) => segment.text).join(' '),
        subtitleLines,
        selectionReason: reasonParts.join('；'),
        score: draft.score,
        sourceTimecodePreserved: true,
        noFabricatedSpeech: true,
      }
    }),
    warnings,
  }
}

function buildProviderStatus(input: {
  manifest: OpenMontageMediaManifestInfo
  requestedProvider: string
  capabilities: ClipPipelineCapabilitiesInput
}): OpenMontageClipProviderStatus {
  const { manifest, capabilities } = input
  const requestedRaw = cleanString(input.requestedProvider) || 'local-ffmpeg-clips'
  if (!ACCEPTED_LOCAL_PROVIDERS.has(requestedRaw.toLowerCase())) {
    throw new ClipPipelineError(
      'CLIP_PIPELINE_PROVIDER_UNAVAILABLE',
      `视频 provider「${requestedRaw}」不可用：工作台仅开放本机 FFmpeg 切片/裁切/字幕烧录，远端转录与生成 provider 未接入且默认禁用`,
      { requestedProvider: requestedRaw, disabledReasons: [`视频 provider「${requestedRaw}」未接入`, '付费/远端 provider 默认禁用'] },
    )
  }
  const missingRequired = requiredToolsAcrossStages(manifest).filter((tool) => !LOCAL_TOOL_SET.has(tool))
  const disabledReasons: string[] = []
  if (missingRequired.length > 0) disabledReasons.push(`必需工具未接入：${missingRequired.join('、')}`)
  if (!capabilities.localRenderAvailable) disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
  if (disabledReasons.length > 0) {
    throw new ClipPipelineError('CLIP_PIPELINE_TEMPLATE_UNAVAILABLE', `模板 ${manifest.name} 当前不可用：${disabledReasons.join('；')}`, { disabledReasons })
  }
  const tools: OpenMontageClipProviderStatus['tools'] = manifest.declaredTools.map((tool) => {
    if (tool === 'transcriber') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '本机提取源视频内嵌字幕或读取用户提供的带时间码转录；不调用远端 ASR，不虚构说话内容',
      }
    }
    if (LOCAL_TOOL_SET.has(tool)) {
      return { name: tool, available: true, kind: 'local' as const, reason: '由本机 FFmpeg 切片/裁切/字幕烧录/混音管线执行' }
    }
    return {
      name: tool,
      available: false,
      kind: 'remote' as const,
      reason: '本地切片模式未接入该远端检索/生成工具，默认禁用',
    }
  })
  const remoteRequested = manifest.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool) && isRemoteTool(tool))
  return {
    mode: 'local_ffmpeg_clips',
    label: '本机 FFmpeg 转录切片与竖屏字幕烧录',
    requestedProvider: requestedRaw === 'auto' || requestedRaw === '' ? 'auto' : requestedRaw,
    activeProvider: 'local-ffmpeg-clips',
    remoteProvidersAvailable: false,
    remoteRequested,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    tools,
    disabledReasons,
    note: remoteRequested.length > 0
      ? `manifest 声明了 ${remoteRequested.length} 个远端/生成工具，本次全部禁用；仅使用源视频、用户提供/内嵌转录与本机 FFmpeg。`
      : '仅使用源视频、用户提供/内嵌转录与本机 FFmpeg，零付费、零远端调用。',
  }
}

export function buildClipPipelineImport(input: BuildClipPipelineImportInput): ClipPipelineImportBundle {
  if (!isOpenMontageClipPipeline(input.pipeline)) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', '仅支持 clip-factory、podcast-repurpose 两种切片流水线')
  }
  const pipeline = input.pipeline
  const manifest = parseClipPipelineManifest({ pipeline, manifest: input.manifest })
  const requiredTools = requiredToolsAcrossStages(manifest)
  const missingTools = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  const capabilities: OpenMontageClipPipelineCapabilities = {
    localRenderAvailable: input.capabilities.localRenderAvailable,
    localRenderReason: input.capabilities.localRenderReason,
    ffmpegPath: input.capabilities.ffmpegPath,
    ffprobePath: input.capabilities.ffprobePath,
    activeProvider: 'local-ffmpeg-clips',
    transcriptMode: 'embedded_or_provided_only',
    localOnly: true,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    missingTools,
    note: '仅本机 FFmpeg 对授权长视频做真实切片、竖屏裁切、字幕烧录与音频保留；转录来自源视频内嵌字幕或用户提供的时间码文本，不做离线 ASR，不虚构说话内容。',
  }
  if (!capabilities.localRenderAvailable || missingTools.length > 0) {
    const reasons = [
      ...(capabilities.localRenderReason ? [capabilities.localRenderReason] : []),
      ...(missingTools.length > 0 ? [`必需工具未接入：${missingTools.join('、')}`] : []),
    ]
    throw new ClipPipelineError('CLIP_PIPELINE_TEMPLATE_UNAVAILABLE', `模板 ${pipeline} 当前不可用：${reasons.join('；')}`, { disabledReasons: reasons })
  }
  const provider = buildProviderStatus({ manifest, requestedProvider: input.requestedProvider ?? '', capabilities })

  const sourceVideo = validateSourceVideo(input.sourceVideo)
  let redactionCount = redactionCountOfSource(input.sourceVideo)

  const aspectRaw = cleanString(input.aspectRatio) || '9:16'
  if (!ASPECT_RATIO_SET.has(aspectRaw)) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'aspectRatio 仅支持 9:16、1:1 或 16:9')
  }
  const aspectRatio = aspectRaw as OpenMontageClipAspectRatio
  const { width, height } = clipAspectResolution(aspectRatio)
  const fps = input.fps === undefined ? 24 : Number(input.fps)
  if (!Number.isInteger(fps) || fps < 12 || fps > 30) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'fps 必须是 12–30 的整数')
  }
  const candidateCount = input.candidateCount === undefined ? 2 : Number(input.candidateCount)
  if (!Number.isInteger(candidateCount) || candidateCount < 2 || candidateCount > 4) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'candidateCount 必须是 2–4 的整数')
  }
  const minClipDurationSec = input.minClipDurationSec === undefined ? 3 : Number(input.minClipDurationSec)
  const maxClipDurationSec = input.maxClipDurationSec === undefined ? 20 : Number(input.maxClipDurationSec)
  if (!Number.isFinite(minClipDurationSec) || !Number.isFinite(maxClipDurationSec) || minClipDurationSec < 2 || maxClipDurationSec > 30 || minClipDurationSec > maxClipDurationSec) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', '切片时长范围需满足 2 ≤ minClipDurationSec ≤ maxClipDurationSec ≤ 30')
  }

  const rawTranscript = parseClipTranscript({
    ...input.transcriptSource,
    sourceDurationSec: sourceVideo.probe.durationSec,
  })
  const segments: OpenMontageClipTranscriptSegment[] = rawTranscript.segments.map((segment) => {
    const text = sanitizeText(segment.text, MAX_SEGMENT_TEXT)
    const speaker = sanitizeText(segment.speaker, 60)
    redactionCount += text.redactions + speaker.redactions
    return {
      ...segment,
      text: text.text || segment.text,
      speaker: speaker.text || segment.speaker,
    }
  })
  if (pipeline === 'podcast-repurpose' && !segments.every((segment) => segment.speakerLabeled)) {
    throw new ClipPipelineError(
      'CLIP_PIPELINE_TRANSCRIPT_INVALID',
      'podcast-repurpose 需要每段都带明确说话人标注（SRT 前缀「说话人：」/ VTT <v 说话人>）；不自动猜测或编造说话人',
    )
  }
  const transcript: OpenMontageClipTranscript = {
    ...rawTranscript,
    segments,
    speakers: uniqueStrings(segments.map((segment) => segment.speaker)),
    speakerLabelsComplete: segments.every((segment) => segment.speakerLabeled),
    durationSec: round3(Math.max(...segments.map((segment) => segment.endSec))),
  }
  const subtitlePolicy = buildSubtitlePolicy(aspectRatio, width, height)
  const candidateResult = buildCandidates({
    transcript,
    candidateCount,
    minClipDurationSec,
    maxClipDurationSec,
    aspectRatio,
    width,
    height,
    fps,
  })
  const warnings = [...candidateResult.warnings]
  if (!transcript.speakerLabelsComplete) {
    const unlabeled = segments.filter((segment) => !segment.speakerLabeled).length
    warnings.push(`有 ${unlabeled} 段转录未标注说话人，已保留为「${UNKNOWN_SPEAKER}」；未自动推测或编造说话人。`)
  }

  const currencyRaw = cleanString(input.budget?.currency ?? 'CNY').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyRaw)) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'budget.currency 必须是 3 位货币代码')
  }
  const capMinor = input.budget?.capMinor === undefined ? 1000 : Number(input.budget.capMinor)
  if (!Number.isInteger(capMinor) || capMinor < 0 || capMinor > 1_000_000) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'budget.capMinor 必须是 0–1000000 的整数（最小货币单位）')
  }
  const lineItems: OpenMontageMediaBudgetPlan['lineItems'] = manifest.stages.flatMap((stage) => {
    const localTools = [...stage.requiredTools, ...stage.optionalTools]
      .filter((tool, index, self) => self.indexOf(tool) === index && LOCAL_TOOL_SET.has(tool))
    return localTools.map((tool) => ({
      stage: stage.name,
      tool,
      provider: tool === 'transcriber' ? 'local-transcript-import' : 'local-ffmpeg',
      costMinor: 0 as const,
      note: tool === 'transcriber'
        ? '本机读取内嵌字幕或用户提供的时间码转录，不调用远端 ASR'
        : '本机 FFmpeg 执行，无付费调用',
    }))
  })
  if (lineItems.length === 0) {
    lineItems.push({ stage: 'compose', tool: 'video_compose', provider: 'local-ffmpeg', costMinor: 0, note: '本机 FFmpeg 执行，无付费调用' })
  }
  const budget: OpenMontageMediaBudgetPlan = {
    currency: currencyRaw || 'CNY',
    capMinor,
    estimatedCostMinor: 0,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    approvalRequired: true,
    lineItems,
    note: '本地切片与字幕烧录预算为 0；所有远端/付费 provider 均已禁用，渲染前需人工确认候选片段。',
  }

  const projectTitle = sanitizeText(input.title || `${pipeline} 真实长视频切片`, 200)
  redactionCount += projectTitle.redactions
  const brief = sanitizeText(input.brief ?? '', 2000)
  redactionCount += brief.redactions
  const notes = sanitizeText(input.notes ?? '', 1000)
  redactionCount += notes.redactions

  const playbooks = manifest.compatiblePlaybooks
  const requestedPlaybook = cleanString(input.playbook)
  const allowedPlaybooks = new Set([...playbooks.recommended, ...playbooks.alsoWorks])
  let playbook = requestedPlaybook
  let playbookSource: OpenMontageClipPipelineExtraction['playbookSource'] = 'custom'
  if (!playbook) {
    playbook = playbooks.recommended[0] ?? playbooks.alsoWorks[0] ?? 'clean-professional'
    playbookSource = playbooks.recommended.includes(playbook) ? 'recommended' : playbooks.alsoWorks.includes(playbook) ? 'also_works' : 'custom'
  } else if (playbooks.recommended.includes(playbook)) {
    playbookSource = 'recommended'
  } else if (playbooks.alsoWorks.includes(playbook)) {
    playbookSource = 'also_works'
  } else if (!playbooks.customAllowed) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', `${pipeline} 不允许自定义 playbook，可选：${[...allowedPlaybooks].join('、') || '(无)'}`)
  }
  if (playbooks.customAllowed && !allowedPlaybooks.has(playbook) && !/^[a-z0-9][a-z0-9-]{1,60}$/.test(playbook)) {
    throw new ClipPipelineError('CLIP_PIPELINE_INVALID', 'playbook 必须是 kebab-case 标识（2–61 字符）')
  }

  const licenses: OpenMontageClipLicenseRecord[] = [{
    ref: sourceVideo.id,
    assetId: sourceVideo.assetId,
    kind: 'source_video',
    name: sourceVideo.name,
    author: sourceVideo.author,
    license: sourceVideo.license,
    licenseUrl: sourceVideo.licenseUrl,
    usageNotes: sourceVideo.usageNotes,
    sha256: sourceVideo.sha256,
    provenance: `用户上传授权源视频 ${sourceVideo.assetId}`,
    declared: true,
  }]

  if (redactionCount > 0) {
    warnings.push(`已自动脱敏 ${redactionCount} 处敏感信息（不保存原值）。`)
  }

  const extraction: OpenMontageClipPipelineExtraction = {
    version: '1.0',
    pipeline,
    projectTitle: projectTitle.text,
    brief: brief.text,
    playbook,
    playbookSource,
    aspectRatio,
    width,
    height,
    fps,
    requestedCandidateCount: candidateCount,
    minClipDurationSec,
    maxClipDurationSec,
    manifest,
    sourceVideo,
    transcript,
    subtitlePolicy,
    candidates: candidateResult.candidates,
    licenses,
    budget,
    provider,
    capabilities,
    warnings,
    redactionCount,
    notes: notes.text || null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }

  const source: OpenMontageImportSourceInput = {
    type: OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE,
    id: buildClipSourceId(extraction),
    revision: 1,
    title: extraction.projectTitle,
    text: {
      title: extraction.projectTitle,
      summary: `${manifest.name} v${manifest.version} · ${extraction.candidates.length} 候选片段 · 源视频 ${sourceVideo.probe.durationSec.toFixed(1)}s · 转录 ${transcript.origin}`,
      body: [
        brief.text,
        ...extraction.candidates.map((candidate) => `${candidate.order}. ${candidate.title} [${candidate.sourceStartTimecode}–${candidate.sourceEndTimecode}] ${candidate.text}`),
      ].filter(Boolean).join('\n'),
      language: transcript.language === 'unknown' ? 'zh-CN' : transcript.language,
    },
    assets: [{
      ref: sourceVideo.id,
      assetId: sourceVideo.assetId,
      kind: 'video',
      name: sourceVideo.name,
      mimeType: sourceVideo.mimeType,
      sha256: sourceVideo.sha256,
      sizeBytes: sourceVideo.sizeBytes,
      licenseStatus: 'declared' as const,
      license: sourceVideo.license,
      ...(sourceVideo.author ? { attribution: sourceVideo.author } : {}),
    }],
    license: {
      licenseStatus: 'declared',
      license: sourceVideo.license,
      ...(sourceVideo.author ? { attribution: sourceVideo.author } : {}),
      usageNotes: '用户上传授权源视频；转录来自源视频内嵌字幕或用户提供时间码文本，未调用远端 ASR/生成服务。',
    },
    status: 'available',
    capturedAt: undefined,
  }
  return { source, extraction }
}

function redactionCountOfSource(input: ResolvedClipSourceInput): number {
  const fields = [input.author ?? '', input.usageNotes ?? '', input.sourceKind ?? '']
  return fields.reduce((sum, value) => sum + redactSensitiveText(cleanString(value)).count, 0)
}

export function computeClipSourceHash(extraction: OpenMontageClipPipelineExtraction): string {
  return createHash('sha256').update(JSON.stringify(extraction)).digest('hex')
}

export function buildClipSourceId(extraction: OpenMontageClipPipelineExtraction): string {
  return `clip-pipeline:${extraction.pipeline}:${computeClipSourceHash(extraction).slice(0, 12)}`
}
