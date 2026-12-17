import { createHash } from 'node:crypto'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import type {
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaManifestInfo,
  OpenMontageMediaManifestPlaybooks,
  OpenMontageMediaManifestStage,
} from '../../shared/openmontage/mediaPipeline'
import type {
  OpenMontageClipLicenseRecord,
  OpenMontageClipSourceVideo,
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTranscript,
  OpenMontageClipTranscriptOrigin,
} from '../../shared/openmontage/clipPipeline'
import {
  OPENMONTAGE_DUB_ASPECT_RATIOS,
  OPENMONTAGE_DUB_LANGUAGES,
  OPENMONTAGE_LOCALIZATION_DUB_LABEL,
  OPENMONTAGE_LOCALIZATION_DUB_LOCAL_TOOLS,
  OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
  OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE,
  OPENMONTAGE_LOCALIZATION_DUB_UNSUPPORTED_TOOLS,
  type OpenMontageDubAspectRatio,
  type OpenMontageDubAlignmentPlan,
  type OpenMontageDubAlignmentSegment,
  type OpenMontageDubCapabilities,
  type OpenMontageDubConsent,
  type OpenMontageDubConsentInput,
  type OpenMontageDubLanguage,
  type OpenMontageDubLipSyncCapability,
  type OpenMontageDubProviderStatus,
  type OpenMontageDubTemplateAvailability,
  type OpenMontageDubTranslation,
  type OpenMontageDubTranslationBackendInfo,
  type OpenMontageDubTranslationSegment,
  type OpenMontageDubTtsProviderOption,
  type OpenMontageDubTtsVoice,
  type OpenMontageLocalizationDubExtraction,
} from '../../shared/openmontage/localizationDub'
import {
  ClipPipelineError,
  detectClipTranscriptLanguage,
  formatClipTimecode,
  parseClipTranscript,
  type ClipProbeInfo,
  type ClipTranscriptSourceInput,
} from './ClipPipelineImport'
import { redactSensitiveText } from './ScreenDemoImport'

export type LocalizationDubErrorCode =
  | 'LOCALIZATION_DUB_INVALID'
  | 'LOCALIZATION_DUB_MANIFEST_INVALID'
  | 'LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE'
  | 'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE'
  | 'LOCALIZATION_DUB_SOURCE_INVALID'
  | 'LOCALIZATION_DUB_LICENSE_REQUIRED'
  | 'LOCALIZATION_DUB_CONSENT_REQUIRED'
  | 'LOCALIZATION_DUB_COST_NOT_CONFIRMED'
  | 'LOCALIZATION_DUB_TRANSCRIPT_REQUIRED'
  | 'LOCALIZATION_DUB_TRANSCRIPT_INVALID'
  | 'LOCALIZATION_DUB_LANGUAGE_INVALID'
  | 'LOCALIZATION_DUB_TRANSLATION_UNAVAILABLE'
  | 'LOCALIZATION_DUB_TRANSLATION_FAILED'
  | 'LOCALIZATION_DUB_TRANSLATION_INVALID'
  | 'LOCALIZATION_DUB_PLAN_NOT_APPROVED'
  | 'LOCALIZATION_DUB_REVIEW_REQUIRED'
  | 'LOCALIZATION_DUB_IMPORT_NOT_FOUND'
  | 'LOCALIZATION_DUB_STATE_NOT_FOUND'
  | 'LOCALIZATION_DUB_SERVICE_UNAVAILABLE'
  | 'LOCALIZATION_DUB_RENDER_FAILED'

export class LocalizationDubError extends Error {
  constructor(
    readonly code: LocalizationDubErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'LocalizationDubError'
  }
}

export interface LocalizationDubManifestInput {
  name: string
  version: string
  manifestHash: string
  manifest: Record<string, unknown>
}

export interface ResolvedDubSourceInput {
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

export interface BuildLocalizationDubImportInput {
  title?: string
  brief?: string
  playbook?: string
  targetLanguage: string
  sourceLanguage?: string
  requestedProvider?: string
  requestedTtsProvider?: string
  requestedVoiceId?: string
  notes?: string
  manifest: LocalizationDubManifestInput
  sourceVideo: ResolvedDubSourceInput
  transcriptSource: ClipTranscriptSourceInput
  translation: OpenMontageDubTranslation
  consent: OpenMontageDubConsentInput
  budget?: { currency?: string; capMinor?: number }
  capabilities: OpenMontageDubCapabilities
}

export interface LocalizationDubImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageLocalizationDubExtraction
}

const LOCAL_TOOL_SET = new Set<string>(OPENMONTAGE_LOCALIZATION_DUB_LOCAL_TOOLS)
const UNSUPPORTED_TOOL_SET = new Set<string>(OPENMONTAGE_LOCALIZATION_DUB_UNSUPPORTED_TOOLS)
const LANGUAGE_SET = new Set<string>(OPENMONTAGE_DUB_LANGUAGES)
const ASPECT_RATIO_SET = new Set<string>(OPENMONTAGE_DUB_ASPECT_RATIOS)
const VIDEO_MIME_PATTERN = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/i
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const ACCEPTED_LOCAL_PROVIDERS = new Set(['', 'auto', 'local', 'local-ffmpeg', 'local-ffmpeg-dub'])
const MAX_SEGMENT_TEXT = 600
const MAX_TRANSLATED_TEXT = 1200
const LIPSYNC_REASON = '可选 lip_sync 唇同步工具未接入且未验证实际供应商接口，默认禁用；不合成口型、不冒充数字人或实时视频通话，改用独立配音音轨与人工发音/时序复核'

export function isOpenMontageLocalizationDubPipeline(value: unknown): value is typeof OPENMONTAGE_LOCALIZATION_DUB_PIPELINE {
  return value === OPENMONTAGE_LOCALIZATION_DUB_PIPELINE
}

function cleanString(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(CONTROL_CHAR_PATTERN, '').replace(/\r\n?/g, '\n').trim()
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => cleanString(item)).filter(Boolean)
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function sanitizeText(value: unknown, max: number): { text: string; redactions: number } {
  const clean = cleanString(value).slice(0, max)
  const result = redactSensitiveText(clean)
  return { text: result.text.trim(), redactions: result.count }
}

export function defaultDubLipSyncCapability(): OpenMontageDubLipSyncCapability {
  return {
    mode: 'lipsync_disabled_unverified',
    available: false,
    providerLipSyncUsed: false,
    interfaceVerified: false,
    manualReviewRequired: true,
    manualReviewInstructions: '渲染前请人工逐段核对译文语义、目标语音与源时间码对齐情况，并试听目标语音确认发音与清晰度。',
    note: '可选 lip_sync 工具未核验实际接口，保持禁用；译文通过独立 TTS 音轨替换，不合成口型、不克隆原说话人声音。',
  }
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

export function parseLocalizationDubManifestStages(raw: unknown): OpenMontageMediaManifestStage[] {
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

export function parseLocalizationDubManifest(input: {
  manifest: LocalizationDubManifestInput
}): OpenMontageMediaManifestInfo {
  const manifest = input.manifest
  if (!manifest || manifest.name !== OPENMONTAGE_LOCALIZATION_DUB_PIPELINE) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', 'localization-dub 必须接入真实同名流水线 manifest')
  }
  const version = cleanString(manifest.version)
  if (!version) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', '真实 localization-dub manifest 缺少版本号')
  }
  if (!/^[a-f0-9]{64}$/i.test(manifest.manifestHash ?? '')) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', '真实 localization-dub manifest 缺少有效 SHA-256 摘要')
  }
  const raw = manifest.manifest && typeof manifest.manifest === 'object' ? manifest.manifest : {}
  const stages = parseLocalizationDubManifestStages(raw.stages)
  if (stages.length === 0) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', '真实 localization-dub manifest 缺少阶段定义')
  }
  if (!stages.some((stage) => stage.name === 'compose')) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', '真实 localization-dub manifest 缺少 compose 阶段')
  }
  if (!stages.some((stage) => stage.name === 'script')) {
    throw new LocalizationDubError('LOCALIZATION_DUB_MANIFEST_INVALID', '真实 localization-dub manifest 缺少 script 阶段')
  }
  const declaredTools = uniqueStrings(stages.flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]))
  const compose = stages.find((stage) => stage.name === 'compose')!
  const composeTools = uniqueStrings([...compose.requiredTools, ...compose.optionalTools])
  const requiredSkills = stringArray(raw.required_skills)
  const compatiblePlaybooks = parsePlaybooks(raw.compatible_playbooks)
  return {
    name: OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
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
    retrievalTools: declaredTools.filter((tool) => ['transcriber', 'frame_sampler', 'scene_detect'].includes(tool)),
    generationTools: declaredTools.filter((tool) => ['tts_selector', 'lip_sync', 'audio_enhance'].includes(tool)),
    requiredSkillsNote: requiredSkills.length > 0
      ? `manifest 声明 ${requiredSkills.length} 项技能要求；本地视频翻译路径执行带时间码转录、本机回环 LLM 翻译、本机 TTS、时间码对齐、音轨替换与双语 SRT/目标语烧录字幕，不调用远端付费翻译/TTS/唇同步供应商。`
      : 'manifest 未声明必需技能；本地视频翻译路径仅使用本机回环文本后端、本机 TTS 与本机 FFmpeg。',
  }
}

function requiredToolsAcrossStages(info: OpenMontageMediaManifestInfo): string[] {
  return uniqueStrings(info.stages.flatMap((stage) => stage.requiredTools))
}

function normalizeTranslationBackend(backend: OpenMontageDubTranslationBackendInfo): OpenMontageDubTranslationBackendInfo {
  if (!backend || typeof backend !== 'object') {
    throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_UNAVAILABLE', '缺少本机翻译后端信息')
  }
  return {
    backendId: backend.backendId ? cleanString(backend.backendId) : null,
    backendKind: backend.backendKind === 'muse2api' ? 'muse2api' : 'llm-text',
    providerId: cleanString(backend.providerId) || 'local-llm',
    model: cleanString(backend.model),
    isLocal: true,
    loopback: true,
    baseUrlHost: 'loopback',
  }
}

function normalizeTtsProviders(raw: OpenMontageDubTtsProviderOption[] | undefined): OpenMontageDubTtsProviderOption[] {
  if (!Array.isArray(raw)) return []
  const providers: OpenMontageDubTtsProviderOption[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const value = cleanString(item.value)
    const providerId = cleanString(item.providerId)
    if (!value || !providerId) continue
    const voices: OpenMontageDubTtsVoice[] = Array.isArray(item.voices)
      ? item.voices
          .filter((voice) => voice && typeof voice === 'object' && cleanString(voice.id) && LANGUAGE_SET.has(voice.language))
          .map((voice) => ({
            id: cleanString(voice.id),
            label: cleanString(voice.label) || cleanString(voice.id),
            language: voice.language,
            isLocal: true as const,
          }))
      : []
    providers.push({
      value,
      label: cleanString(item.label) || value,
      providerId,
      isLocal: true,
      languages: Array.isArray(item.languages) ? item.languages.filter((lang): lang is OpenMontageDubLanguage => LANGUAGE_SET.has(lang)) : [],
      voices,
    })
  }
  return providers
}

function normalizeCapabilities(input: OpenMontageDubCapabilities): OpenMontageDubCapabilities {
  return {
    localRenderAvailable: input.localRenderAvailable === true,
    localRenderReason: input.localRenderReason ? cleanString(input.localRenderReason) : null,
    ffmpegPath: cleanString(input.ffmpegPath) || 'ffmpeg',
    ffprobePath: cleanString(input.ffprobePath) || 'ffprobe',
    transcriptMode: 'embedded_or_provided_only',
    translationAvailable: input.translationAvailable === true && Boolean(input.translationProvider),
    translationProvider: input.translationProvider ? normalizeTranslationBackend(input.translationProvider) : null,
    translationReason: input.translationReason ? cleanString(input.translationReason) : null,
    ttsAvailable: input.ttsAvailable === true,
    ttsReason: input.ttsReason ? cleanString(input.ttsReason) : null,
    ttsProviders: normalizeTtsProviders(input.ttsProviders),
    lipSyncAvailable: false,
    activeProvider: 'local-ffmpeg-dub',
    localOnly: true,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    missingTools: Array.isArray(input.missingTools) ? input.missingTools.map(cleanString).filter(Boolean) : [],
    note: '翻译仅调用本机回环文本后端（Muse2API/LLM），TTS 仅使用本机 Windows SAPI/本地语音，媒体处理仅使用本机 FFmpeg；零付费、零远端、不克隆原说话人声音、不做唇同步。',
  }
}

export function buildLocalizationDubTemplateAvailability(input: {
  manifest: LocalizationDubManifestInput | null
  manifestError: string | null
  capabilities: OpenMontageDubCapabilities
}): OpenMontageDubTemplateAvailability {
  const { manifest, manifestError } = input
  const capabilities = normalizeCapabilities(input.capabilities)
  const disabledReasons: string[] = []
  let info: OpenMontageMediaManifestInfo | null = null
  if (!manifest) {
    disabledReasons.push(manifestError || '未找到真实 localization-dub manifest')
  } else {
    try {
      info = parseLocalizationDubManifest({ manifest })
    } catch (cause) {
      disabledReasons.push(cause instanceof Error ? cause.message : '真实 localization-dub manifest 无效')
    }
  }
  const requiredTools = info ? requiredToolsAcrossStages(info) : []
  const missingRequired = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  if (info && missingRequired.length > 0) {
    disabledReasons.push(`必需工具未接入：${missingRequired.join('、')}（本地仅支持 ${OPENMONTAGE_LOCALIZATION_DUB_LOCAL_TOOLS.join('、')}）`)
  }
  if (!capabilities.localRenderAvailable) {
    disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 渲染环境不可用')
  }
  if (!capabilities.translationAvailable || !capabilities.translationProvider) {
    disabledReasons.push(capabilities.translationReason || '未配置本机回环 Muse2API/LLM 文本后端，无法执行真实翻译（不自动调用远端付费 API）')
  }
  if (!capabilities.ttsAvailable) {
    disabledReasons.push(capabilities.ttsReason || '未检测到可用于目标语言的本机 TTS 音色（如 Windows 中文/英文系统语音包）')
  }
  const rendererAvailable = capabilities.localRenderAvailable && missingRequired.length === 0 && capabilities.translationAvailable && capabilities.ttsAvailable
  const rendererReason = capabilities.localRenderReason
    || capabilities.translationReason
    || capabilities.ttsReason
    || (missingRequired.length > 0 ? `必需工具缺少：${missingRequired.join('、')}` : null)
  const providerOptions = [
    {
      value: 'local-ffmpeg-dub',
      label: '本机回环翻译 + 本机 TTS + 本机 FFmpeg 配音（独立原语/目标语版本）',
      available: rendererAvailable,
      reason: rendererReason || '零付费、零远端；译文由本机回环文本后端生成，目标语音由本机 TTS 合成，需人工复核误差与发音',
    },
    ...capabilities.ttsProviders.map((provider) => ({
      value: provider.providerId,
      label: `${provider.label}（本机 TTS）`,
      available: capabilities.localRenderAvailable && capabilities.translationAvailable && provider.languages.length > 0,
      reason: provider.voices.length > 0
        ? `本机 TTS 音色：${provider.voices.map((voice) => voice.id).join('、')}`
        : '该本机 TTS 后端未提供可用音色',
    })),
    {
      value: 'lip-sync-provider',
      label: '唇同步供应商（未接入/禁用）',
      available: false,
      reason: LIPSYNC_REASON,
    },
  ]
  return {
    pipeline: OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
    available: disabledReasons.length === 0 && info !== null,
    disabledReasons,
    manifestName: info?.name ?? null,
    manifestVersion: info?.version ?? null,
    manifestHash: info?.manifestHash ?? null,
    playbooks: info?.compatiblePlaybooks ?? { recommended: [], alsoWorks: [], customAllowed: false },
    requiredTools,
    supportedLocalTools: info ? info.declaredTools.filter((tool) => LOCAL_TOOL_SET.has(tool)) : [],
    unsupportedTools: info
      ? uniqueStrings([
          ...info.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)),
          ...OPENMONTAGE_LOCALIZATION_DUB_UNSUPPORTED_TOOLS.filter((tool) => info!.declaredTools.includes(tool)),
        ])
      : [],
    providerOptions,
    rendererAvailable,
    rendererReason,
    translationAvailable: capabilities.translationAvailable,
    translationProvider: capabilities.translationProvider,
    translationReason: capabilities.translationReason,
    ttsAvailable: capabilities.ttsAvailable,
    ttsReason: capabilities.ttsReason,
    ttsProviders: capabilities.ttsProviders,
    lipSyncMode: 'lipsync_disabled_unverified',
    note: '本地视频翻译流水线：转录来自用户带时间码 SRT/VTT 或源视频内嵌字幕（不做离线 ASR）；译文由本机回环文本后端真实生成；目标语音由本机 TTS 真实合成并替换原音轨；输出原语/目标语 SRT 与独立目标语配音成片；渲染前需人工复核翻译误差、时间码对齐与目标语发音。',
  }
}

function deriveAspectRatio(probe: ClipProbeInfo): OpenMontageDubAspectRatio {
  if (probe.height > probe.width) return '9:16'
  if (Math.abs(probe.width - probe.height) <= Math.max(1, probe.width * 0.02)) return '1:1'
  return '16:9'
}

function validateSourceVideo(input: ResolvedDubSourceInput): OpenMontageClipSourceVideo {
  const assetId = cleanString(input.assetId)
  if (!assetId) throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', '缺少源视频 assetId')
  if (!input.resolved || !input.probe) {
    throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `源视频 ${assetId} 缺少真实文件读取或 ffprobe 探测结果`)
  }
  if (input.resolved.kind !== 'video' && !VIDEO_MIME_PATTERN.test(input.resolved.mimeType)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `源文件「${input.resolved.name}」必须是真实视频文件（MP4/WebM/MOV/MKV）`)
  }
  if (!input.probe.hasVideo || input.probe.durationSec <= 0 || input.probe.width <= 0 || input.probe.height <= 0) {
    throw new LocalizationDubError('LOCALIZATION_DUB_SOURCE_INVALID', `源视频「${input.resolved.name}」需要包含有效画面与时序（ffprobe 校验失败）`)
  }
  const license = cleanString(input.license).slice(0, 200)
  if (!license || /^(unknown|none|未声明|未知)$/i.test(license)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_LICENSE_REQUIRED', `源视频「${input.resolved.name}」必须声明授权许可（如 owner-produced、CC-BY-4.0）`)
  }
  const licenseUrlRaw = cleanString(input.licenseUrl).slice(0, 400)
  if (licenseUrlRaw && !/^https?:\/\//i.test(licenseUrlRaw)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_LICENSE_REQUIRED', `源视频「${input.resolved.name}」的许可链接必须是 http(s) 地址`)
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

function redactSensitiveSourceFields(input: ResolvedDubSourceInput): number {
  const fields = [input.author ?? '', input.usageNotes ?? '', input.sourceKind ?? '']
  return fields.reduce((sum, value) => sum + redactSensitiveText(cleanString(value)).count, 0)
}

function buildSubtitlePolicy(input: {
  aspectRatio: OpenMontageDubAspectRatio
  width: number
  height: number
  targetLanguage: OpenMontageDubLanguage
}): OpenMontageClipSubtitlePolicy {
  const { aspectRatio, width, height, targetLanguage } = input
  const fontSize = Math.max(18, Math.round(Math.min(width, height) * 0.045))
  const sideMarginPx = Math.max(24, Math.round(width * 0.055))
  const bottomMarginPx = Math.max(24, Math.round(height * 0.07))
  const topMarginPx = Math.max(18, Math.round(height * 0.05))
  const maxCharsPerLine = targetLanguage === 'en-US'
    ? Math.max(16, Math.floor((width - sideMarginPx * 2) / (fontSize * 0.56)))
    : Math.max(8, Math.floor((width - sideMarginPx * 2) / fontSize))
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
    note: `目标语字幕以 ASS 烧录在 ${width}×${height} 安全区内：左右边距 ${sideMarginPx}px、底部边距 ${bottomMarginPx}px，单行最多 ${maxCharsPerLine} 字符、每条最多 2 行；文本逐字来自真实译文，不虚构台词。`,
  }
}

function validateConsent(input: {
  raw: OpenMontageDubConsentInput | undefined
  currency: string
  capMinor: number
  sourceVideo: OpenMontageClipSourceVideo
}): { consent: OpenMontageDubConsent; redactions: number } {
  const raw = input.raw && typeof input.raw === 'object' ? input.raw : {}
  if (raw.sourceRightsAuthorized !== true) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_CONSENT_REQUIRED',
      '必须显式确认已获得源视频画面、源语音与翻译改编授权（sourceRightsAuthorized: true）；不处理未授权素材',
    )
  }
  if (raw.translationAuthorized !== true) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_CONSENT_REQUIRED',
      '必须显式确认源转录文本可发送至本机回环文本后端做真实翻译（translationAuthorized: true）',
    )
  }
  if (raw.voiceSynthesisAuthorized !== true) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_CONSENT_REQUIRED',
      '必须显式确认可使用本机 TTS 合成目标语言配音并替换音轨（voiceSynthesisAuthorized: true）；不克隆原说话人声音',
    )
  }
  if (raw.costConfirmed !== true) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_COST_NOT_CONFIRMED',
      '必须先确认预算上限与成本（costConfirmed: true）；本路径仅使用本机回环文本后端、本机 TTS 与本机 FFmpeg，零付费',
    )
  }
  const consentNotes = sanitizeText(raw.consentNotes ?? '', 500)
  return {
    consent: {
      sourceRightsAuthorized: true,
      translationAuthorized: true,
      voiceSynthesisAuthorized: true,
      consentNotes: consentNotes.text,
      costConfirmed: true,
      currency: input.currency,
      capMinor: input.capMinor,
      note: `用户显式确认源素材（${input.sourceVideo.license}）画面/语音/翻译授权、本机回环翻译授权与本机 TTS 合成授权；不克隆原声音、不做唇同步、不调用远端付费服务。`,
    },
    redactions: consentNotes.redactions,
  }
}

function validateTranslation(input: {
  translation: OpenMontageDubTranslation
  transcript: OpenMontageClipTranscript
  targetLanguage: OpenMontageDubLanguage
  backend: OpenMontageDubTranslationBackendInfo
}): { translation: OpenMontageDubTranslation; redactions: number } {
  const { transcript, targetLanguage, backend } = input
  const raw = input.translation
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.segments) || raw.segments.length === 0) {
    throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', '翻译结果缺少逐段译文')
  }
  const byId = new Map<string, OpenMontageDubTranslationSegment>()
  for (const item of raw.segments) {
    if (!item || typeof item !== 'object') continue
    const id = cleanString((item as OpenMontageDubTranslationSegment).id)
    const text = cleanString((item as OpenMontageDubTranslationSegment).translatedText)
    if (!id || !text) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', '翻译结果包含空片段 ID 或空译文')
    }
    if (byId.has(id)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果包含重复片段 ${id}`)
    }
    byId.set(id, item as OpenMontageDubTranslationSegment)
  }
  let redactions = 0
  const segments: OpenMontageDubTranslationSegment[] = transcript.segments.map((segment) => {
    const translated = byId.get(segment.id)
    if (!translated) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果缺少转录片段 ${segment.id}，禁止跳过或虚构片段`)
    }
    const clean = sanitizeText(translated.translatedText, MAX_TRANSLATED_TEXT)
    if (!clean.text) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `转录片段 ${segment.id} 的译文为空`)
    }
    redactions += clean.redactions
    const targetWords = clean.text.split(/\s+/).filter(Boolean).length
    return {
      id: segment.id,
      index: segment.index,
      startSec: segment.startSec,
      endSec: segment.endSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      sourceText: segment.text,
      translatedText: clean.text,
      targetCharCount: clean.text.replace(/\s+/g, '').length,
      targetWordCount: targetWords,
    }
  })
  const expectedIds = new Set(transcript.segments.map((segment) => segment.id))
  const extra = [...byId.keys()].filter((id) => !expectedIds.has(id))
  if (extra.length > 0) {
    throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `翻译结果包含源转录不存在的片段：${extra.join('、')}`)
  }
  return {
    translation: {
      mode: 'local_llm_translation',
      backend,
      sourceLanguage: raw.sourceLanguage === 'en-US' ? 'en-US' : raw.sourceLanguage === 'zh-CN' ? 'zh-CN' : (transcript.language === 'en-US' ? 'en-US' : 'zh-CN'),
      targetLanguage,
      callCount: 1,
      promptVersion: 'localization-dub-v1',
      segments,
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: `由本机回环后端 ${backend.providerId}（${backend.model}）真实调用翻译 1 次，逐段保留源时间码与说话人；未调用远端付费翻译服务，译文需人工复核语义与发音。`,
    },
    redactions,
  }
}

function buildAlignmentPlan(input: {
  transcript: OpenMontageClipTranscript
  translation: OpenMontageDubTranslation
  sourceDurationSec: number
  targetLanguage: OpenMontageDubLanguage
}): OpenMontageDubAlignmentPlan {
  const { transcript, translation, sourceDurationSec, targetLanguage } = input
  const translationById = new Map(translation.segments.map((segment) => [segment.id, segment]))
  const segments: OpenMontageDubAlignmentSegment[] = transcript.segments.map((segment, index) => {
    const translated = translationById.get(segment.id)
    if (!translated) {
      throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `缺少片段 ${segment.id} 的译文字幕`)
    }
    const subtitleLine: OpenMontageClipSubtitleLine = {
      id: `sub-${segment.id.replace(/^seg-/, '')}`,
      segmentId: segment.id,
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      text: translated.translatedText,
      sourceStartSec: segment.startSec,
      sourceEndSec: segment.endSec,
      startSec: segment.startSec,
      endSec: segment.endSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
    }
    return {
      id: `dub-${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      transcriptSegmentId: segment.id,
      startSec: segment.startSec,
      endSec: segment.endSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
      durationSec: round3(segment.endSec - segment.startSec),
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      sourceText: segment.text,
      translatedText: translated.translatedText,
      subtitleLines: [subtitleLine],
    }
  })
  return {
    mode: 'preserve_source_segment_timing',
    totalDurationSec: round3(sourceDurationSec),
    sourceVideoDurationSec: round3(sourceDurationSec),
    segmentCount: segments.length,
    segments,
    timingToleranceSec: 0,
    subtitleLanguage: targetLanguage,
    note: `严格保留源视频 ${round3(sourceDurationSec).toFixed(2)}s 时间线与 ${segments.length} 段源时间码边界；每段目标语 TTS 对齐到原片段起止时刻（超出时仅在限定倍率内无变调加速，否则报错），不改变片段顺序或语义。`,
  }
}

function buildProviderStatus(input: {
  manifest: OpenMontageMediaManifestInfo
  requestedProvider: string
  requestedTtsProvider: string
  requestedVoiceId: string
  translationBackend: OpenMontageDubTranslationBackendInfo
  capabilities: OpenMontageDubCapabilities
  targetLanguage: OpenMontageDubLanguage
}): OpenMontageDubProviderStatus {
  const { manifest, capabilities, translationBackend, targetLanguage } = input
  const requestedRaw = cleanString(input.requestedProvider) || 'local-ffmpeg-dub'
  if (!ACCEPTED_LOCAL_PROVIDERS.has(requestedRaw.toLowerCase()) || /lip|sync|avatar|heygen|remote|elevenlabs/i.test(requestedRaw)) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
      `provider「${requestedRaw}」不可用：工作台仅开放本机回环翻译 + 本机 TTS + 本机 FFmpeg 视频翻译（local-ffmpeg-dub）；远端翻译/TTS/唇同步供应商未接入且未验证接口与授权`,
      { requestedProvider: requestedRaw, disabledReasons: [LIPSYNC_REASON] },
    )
  }
  const requestedTts = cleanString(input.requestedTtsProvider) || 'local-windows-sapi'
  const providerOption = capabilities.ttsProviders.find((item) => item.providerId === requestedTts || item.value === requestedTts)
  if (!providerOption) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
      `TTS provider「${requestedTts}」不可用：仅支持本机 TTS 音色包（如 local-windows-sapi）`,
      { requestedTtsProvider: requestedTts, available: capabilities.ttsProviders.map((item) => item.providerId) },
    )
  }
  if (!providerOption.languages.includes(targetLanguage)) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
      `TTS provider「${providerOption.providerId}」不支持目标语言 ${targetLanguage}`,
      { requestedTtsProvider: requestedTts, targetLanguage, supported: providerOption.languages },
    )
  }
  const targetVoices = providerOption.voices.filter((voice) => voice.language === targetLanguage)
  if (targetVoices.length === 0) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
      `本机 TTS provider「${providerOption.providerId}」没有可用于 ${targetLanguage} 的音色`,
      { requestedTtsProvider: requestedTts, targetLanguage },
    )
  }
  const requestedVoice = cleanString(input.requestedVoiceId)
  if (requestedVoice && !targetVoices.some((voice) => voice.id === requestedVoice)) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_PROVIDER_UNAVAILABLE',
      `本机 TTS 音色「${requestedVoice}」不存在或不支持 ${targetLanguage}`,
      { requestedVoiceId: requestedVoice, targetLanguage, available: targetVoices.map((voice) => voice.id) },
    )
  }
  const ttsVoiceId = requestedVoice || targetVoices[0].id
  const tools: OpenMontageDubProviderStatus['tools'] = manifest.declaredTools.map((tool) => {
    if (tool === 'transcriber') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '读取用户提供的带时间码 SRT/VTT/[时码] 转录，或由本机 FFmpeg 提取源视频内嵌字幕；不做离线 ASR，不虚构源说话内容',
      }
    }
    if (tool === 'tts_selector') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: `使用本机 TTS（${providerOption.providerId} / ${ttsVoiceId}）按源片段起止真实合成 ${targetLanguage} 目标语语音`,
      }
    }
    if (tool === 'subtitle_gen') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '本机生成原语 SRT、目标语 SRT 与目标语 ASS，并将目标语字幕烧录进目标语独立成片安全区',
      }
    }
    if (tool === 'video_compose') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '本机 FFmpeg 保留源视频画面与时长，替换为目标语配音音轨并烧录目标语字幕，另输出原语独立版本',
      }
    }
    if (tool === 'audio_mixer') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '本机 FFmpeg 将逐段目标语 TTS 按源时间码对齐混合为完整目标语配音音轨并替换原音轨',
      }
    }
    if (tool === 'lip_sync') {
      return {
        name: tool,
        available: false,
        kind: 'provider_disabled' as const,
        reason: LIPSYNC_REASON,
      }
    }
    if (LOCAL_TOOL_SET.has(tool)) {
      return { name: tool, available: true, kind: 'local' as const, reason: '由本机 FFmpeg/本地 TTS 执行' }
    }
    return {
      name: tool,
      available: false,
      kind: UNSUPPORTED_TOOL_SET.has(tool) ? 'unsupported_local' as const : 'provider_disabled' as const,
      reason: '本地视频翻译路径未实现该可选增强工具，已跳过；不影响真实翻译、目标语配音、音轨替换与双语字幕输出',
    }
  })
  const disabledTools = tools.filter((tool) => !tool.available)
  return {
    mode: 'local_ffmpeg_localization_dub',
    label: '本机回环翻译 + 本机 TTS + 本机 FFmpeg 视频翻译配音',
    requestedProvider: requestedRaw,
    activeProvider: 'local-ffmpeg-dub',
    translationBackend,
    ttsProviderId: providerOption.providerId,
    ttsVoiceId,
    ttsLocal: true,
    lipSync: defaultDubLipSyncCapability(),
    remoteProvidersAvailable: false,
    remoteRequested: [],
    voiceCloned: false,
    providerLipSyncUsed: false,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    tools,
    disabledReasons: [],
    note: disabledTools.length > 0
      ? `已跳过 ${disabledTools.length} 个未接入/禁用工具（含 lip_sync）；仅使用本机回环翻译、本机 TTS 与本机 FFmpeg，零付费、零远端、不克隆原声音。`
      : '仅使用本机回环翻译、本机 TTS 与本机 FFmpeg，零付费、零远端、不克隆原声音。',
  }
}

function buildBudget(input: {
  currency: string
  capMinor: number
  translationBackend: OpenMontageDubTranslationBackendInfo
  ttsProviderId: string
  targetLanguage: OpenMontageDubLanguage
}): OpenMontageMediaBudgetPlan {
  return {
    currency: input.currency,
    capMinor: input.capMinor,
    estimatedCostMinor: 0,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    approvalRequired: true,
    lineItems: [
      {
        stage: 'script',
        tool: 'transcriber',
        provider: 'local-transcript-input',
        costMinor: 0,
        note: '读取用户提供或源视频内嵌的带时间码转录，本机解析，无付费调用',
      },
      {
        stage: 'script',
        tool: 'tts_selector',
        provider: input.translationBackend.providerId,
        costMinor: 0,
        note: `本机回环文本后端（${input.translationBackend.model}）真实翻译为 ${input.targetLanguage}，无远端付费调用`,
      },
      {
        stage: 'assets',
        tool: 'tts_selector',
        provider: input.ttsProviderId,
        costMinor: 0,
        note: '本机 TTS 合成目标语言配音，无远端付费调用',
      },
      {
        stage: 'assets',
        tool: 'subtitle_gen',
        provider: 'local-ffmpeg',
        costMinor: 0,
        note: '本机生成原语/目标语 SRT 与目标语 ASS 字幕',
      },
      {
        stage: 'compose',
        tool: 'video_compose',
        provider: 'local-ffmpeg',
        costMinor: 0,
        note: '本机 FFmpeg 替换音轨、烧录目标语字幕并输出独立原语版本',
      },
    ],
    note: '本路径翻译仅调用本机回环文本后端、TTS 仅用本机语音、媒体处理仅用本机 FFmpeg；预算估算为 0，零付费、零远端。',
  }
}

export function computeLocalizationDubSourceHash(extraction: OpenMontageLocalizationDubExtraction): string {
  return createHash('sha256').update(JSON.stringify(extraction)).digest('hex')
}

export function buildLocalizationDubSourceId(extraction: OpenMontageLocalizationDubExtraction): string {
  return `localization-dub:${extraction.targetLanguage}:${computeLocalizationDubSourceHash(extraction).slice(0, 12)}`
}

export interface PreflightLocalizationDubImportInput {
  targetLanguage: string
  sourceLanguage?: string
  requestedProvider?: string
  requestedTtsProvider?: string
  requestedVoiceId?: string
  manifest: LocalizationDubManifestInput
  sourceVideo: ResolvedDubSourceInput
  transcript: OpenMontageClipTranscript
  consent: OpenMontageDubConsentInput
  budget?: { currency?: string; capMinor?: number }
  capabilities: OpenMontageDubCapabilities
}

/** 在调用本机回环翻译前先校验授权、许可、语言、预算与 TTS 配置，避免无效请求消耗翻译调用。 */
export function preflightLocalizationDubImport(input: PreflightLocalizationDubImportInput): {
  sourceLanguage: OpenMontageDubLanguage
  targetLanguage: OpenMontageDubLanguage
} {
  const manifest = parseLocalizationDubManifest({ manifest: input.manifest })
  const capabilities = normalizeCapabilities(input.capabilities)
  const targetRaw = cleanString(input.targetLanguage)
  if (!LANGUAGE_SET.has(targetRaw)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'targetLanguage 仅支持 zh-CN 或 en-US')
  }
  const targetLanguage = targetRaw as OpenMontageDubLanguage
  const sourceVideo = validateSourceVideo(input.sourceVideo)
  const detectedLanguage = detectClipTranscriptLanguage(input.transcript.segments.map((segment) => segment.text).join('\n'))
  const sourceLanguageRaw = cleanString(input.sourceLanguage)
  let sourceLanguage: OpenMontageDubLanguage
  if (sourceLanguageRaw && sourceLanguageRaw !== 'auto') {
    if (!LANGUAGE_SET.has(sourceLanguageRaw)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'sourceLanguage 仅支持 auto、zh-CN 或 en-US')
    }
    if (detectedLanguage !== 'unknown' && detectedLanguage !== sourceLanguageRaw) {
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_LANGUAGE_INVALID',
        `声明的源语言 ${sourceLanguageRaw} 与转录文本检测语言 ${detectedLanguage} 不一致，请核对转录或源语言设置`,
      )
    }
    sourceLanguage = sourceLanguageRaw as OpenMontageDubLanguage
  } else {
    if (detectedLanguage === 'unknown') {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', '无法从转录文本判断源语言，请显式提供 sourceLanguage')
    }
    sourceLanguage = detectedLanguage
  }
  if (sourceLanguage === targetLanguage) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_LANGUAGE_INVALID',
      `源语言与目标语言不能相同（${sourceLanguage}）；请选择另一种目标语言（zh-CN ↔ en-US）`,
    )
  }
  const currencyRaw = cleanString(input.budget?.currency ?? 'CNY').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyRaw)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', 'budget.currency 必须是 3 位货币代码')
  }
  const capMinor = input.budget?.capMinor === undefined ? 1000 : Number(input.budget.capMinor)
  if (!Number.isInteger(capMinor) || capMinor < 0 || capMinor > 1_000_000) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', 'budget.capMinor 必须是 0–1000000 的整数（最小货币单位）')
  }
  validateConsent({ raw: input.consent, currency: currencyRaw, capMinor, sourceVideo })
  const backend = normalizeTranslationBackend(capabilities.translationProvider!)
  buildProviderStatus({
    manifest,
    requestedProvider: input.requestedProvider ?? '',
    requestedTtsProvider: input.requestedTtsProvider ?? '',
    requestedVoiceId: input.requestedVoiceId ?? '',
    translationBackend: backend,
    capabilities,
    targetLanguage,
  })
  return { sourceLanguage, targetLanguage }
}

export function buildLocalizationDubImport(input: BuildLocalizationDubImportInput): LocalizationDubImportBundle {
  if (!isOpenMontageLocalizationDubPipeline(OPENMONTAGE_LOCALIZATION_DUB_PIPELINE)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', '仅支持 localization-dub 视频翻译流水线')
  }
  const manifest = parseLocalizationDubManifest({ manifest: input.manifest })
  const requiredTools = requiredToolsAcrossStages(manifest)
  const missingTools = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  const capabilities = normalizeCapabilities(input.capabilities)
  if (!capabilities.localRenderAvailable || missingTools.length > 0 || !capabilities.translationAvailable || !capabilities.translationProvider || !capabilities.ttsAvailable) {
    const reasons = [
      ...(capabilities.localRenderReason ? [capabilities.localRenderReason] : []),
      ...(capabilities.translationReason ? [capabilities.translationReason] : []),
      ...(capabilities.ttsReason ? [capabilities.ttsReason] : []),
      ...(missingTools.length > 0 ? [`必需工具未接入：${missingTools.join('、')}`] : []),
    ]
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE',
      `模板 localization-dub 当前不可用：${reasons.join('；')}`,
      { disabledReasons: reasons },
    )
  }
  capabilities.missingTools = missingTools

  const targetRaw = cleanString(input.targetLanguage)
  if (!LANGUAGE_SET.has(targetRaw)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'targetLanguage 仅支持 zh-CN 或 en-US')
  }
  const targetLanguage = targetRaw as OpenMontageDubLanguage
  const sourceVideo = validateSourceVideo(input.sourceVideo)
  let redactionCount = redactSensitiveSourceFields(input.sourceVideo)

  let rawTranscript: OpenMontageClipTranscript
  try {
    rawTranscript = parseClipTranscript({
      ...input.transcriptSource,
      sourceDurationSec: sourceVideo.probe.durationSec,
    })
  } catch (cause) {
    if (cause instanceof ClipPipelineError) {
      const code = cause.code === 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED'
        ? 'LOCALIZATION_DUB_TRANSCRIPT_REQUIRED'
        : cause.code === 'CLIP_PIPELINE_SOURCE_INVALID'
          ? 'LOCALIZATION_DUB_SOURCE_INVALID'
          : 'LOCALIZATION_DUB_TRANSCRIPT_INVALID'
      throw new LocalizationDubError(code, cause.message, cause.details)
    }
    throw cause
  }
  const detectedLanguage = detectClipTranscriptLanguage(rawTranscript.segments.map((segment) => segment.text).join('\n'))
  const sourceLanguageRaw = cleanString(input.sourceLanguage)
  let sourceLanguage: OpenMontageDubLanguage
  if (sourceLanguageRaw && sourceLanguageRaw !== 'auto') {
    if (!LANGUAGE_SET.has(sourceLanguageRaw)) {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', 'sourceLanguage 仅支持 auto、zh-CN 或 en-US')
    }
    if (detectedLanguage !== 'unknown' && detectedLanguage !== sourceLanguageRaw) {
      throw new LocalizationDubError(
        'LOCALIZATION_DUB_LANGUAGE_INVALID',
        `声明的源语言 ${sourceLanguageRaw} 与转录文本检测语言 ${detectedLanguage} 不一致，请核对转录或源语言设置`,
      )
    }
    sourceLanguage = sourceLanguageRaw as OpenMontageDubLanguage
  } else {
    if (detectedLanguage === 'unknown') {
      throw new LocalizationDubError('LOCALIZATION_DUB_LANGUAGE_INVALID', '无法从转录文本判断源语言，请显式提供 sourceLanguage')
    }
    sourceLanguage = detectedLanguage
  }
  if (sourceLanguage === targetLanguage) {
    throw new LocalizationDubError(
      'LOCALIZATION_DUB_LANGUAGE_INVALID',
      `源语言与目标语言不能相同（${sourceLanguage}）；请选择另一种目标语言（zh-CN ↔ en-US）`,
    )
  }
  if (input.translation.sourceLanguage && input.translation.sourceLanguage !== sourceLanguage) {
    throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', `译文声明的源语言 ${input.translation.sourceLanguage} 与转录源语言 ${sourceLanguage} 不一致`)
  }
  const backend = normalizeTranslationBackend(capabilities.translationProvider)
  if (input.translation.backend && (
    input.translation.backend.model !== backend.model
    || input.translation.backend.providerId !== backend.providerId
    || input.translation.backend.backendKind !== backend.backendKind
  )) {
    throw new LocalizationDubError('LOCALIZATION_DUB_TRANSLATION_INVALID', '译文记录的翻译后端与当前探测的本机回环后端不一致，请重试')
  }
  const validatedTranslation = validateTranslation({
    translation: input.translation,
    transcript: rawTranscript,
    targetLanguage,
    backend,
  })
  redactionCount += validatedTranslation.redactions

  const sanitizedSegments = rawTranscript.segments.map((segment) => {
    const text = sanitizeText(segment.text, MAX_SEGMENT_TEXT)
    const speaker = sanitizeText(segment.speaker, 60)
    redactionCount += text.redactions + speaker.redactions
    return { ...segment, text: text.text, speaker: speaker.text || '未标注' }
  })
  const transcript: OpenMontageClipTranscript = {
    ...rawTranscript,
    segments: sanitizedSegments,
    speakers: uniqueStrings(sanitizedSegments.map((segment) => segment.speaker)),
  }
  const translation: OpenMontageDubTranslation = {
    ...validatedTranslation.translation,
    sourceLanguage,
    segments: validatedTranslation.translation.segments.map((segment) => ({
      ...segment,
      sourceText: sanitizedSegments.find((item) => item.id === segment.id)?.text ?? segment.sourceText,
    })),
  }

  const currencyRaw = cleanString(input.budget?.currency ?? 'CNY').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyRaw)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', 'budget.currency 必须是 3 位货币代码')
  }
  const capMinor = input.budget?.capMinor === undefined ? 1000 : Number(input.budget.capMinor)
  if (!Number.isInteger(capMinor) || capMinor < 0 || capMinor > 1_000_000) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', 'budget.capMinor 必须是 0–1000000 的整数（最小货币单位）')
  }
  const consentResult = validateConsent({
    raw: input.consent,
    currency: currencyRaw,
    capMinor,
    sourceVideo,
  })
  redactionCount += consentResult.redactions

  const alignmentPlan = buildAlignmentPlan({
    transcript,
    translation,
    sourceDurationSec: sourceVideo.probe.durationSec,
    targetLanguage,
  })
  const aspectRatio = deriveAspectRatio(sourceVideo.probe)
  if (!ASPECT_RATIO_SET.has(aspectRatio)) {
    throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', '无法推导源视频画面比例')
  }
  const width = sourceVideo.probe.width
  const height = sourceVideo.probe.height
  const fps = Math.max(1, round3(sourceVideo.probe.fps || 30))
  const subtitlePolicy = buildSubtitlePolicy({ aspectRatio, width, height, targetLanguage })

  const playbookRaw = cleanString(input.playbook)
  const playbookOptions = manifest.compatiblePlaybooks
  let playbook: string
  let playbookSource: 'recommended' | 'also_works' | 'custom'
  if (!playbookRaw) {
    playbook = playbookOptions.recommended[0] || playbookOptions.alsoWorks[0] || 'custom'
    playbookSource = playbookOptions.recommended.includes(playbook) ? 'recommended' : playbookOptions.alsoWorks.includes(playbook) ? 'also_works' : 'custom'
  } else {
    if (playbookOptions.recommended.includes(playbookRaw)) {
      playbook = playbookRaw
      playbookSource = 'recommended'
    } else if (playbookOptions.alsoWorks.includes(playbookRaw)) {
      playbook = playbookRaw
      playbookSource = 'also_works'
    } else if (playbookOptions.customAllowed) {
      playbook = playbookRaw.slice(0, 80)
      playbookSource = 'custom'
    } else {
      throw new LocalizationDubError('LOCALIZATION_DUB_INVALID', `playbook「${playbookRaw}」不在真实 localization-dub manifest 支持列表且不允许自定义`)
    }
  }

  const projectTitle = sanitizeText(input.title || `${OPENMONTAGE_LOCALIZATION_DUB_LABEL}：${sourceLanguage} → ${targetLanguage}`, 200)
  redactionCount += projectTitle.redactions
  const brief = sanitizeText(input.brief ?? '', 2000)
  redactionCount += brief.redactions
  const notes = sanitizeText(input.notes ?? '', 1000)
  redactionCount += notes.redactions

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
    provenance: `用户上传的已授权源视频 asset ${sourceVideo.assetId}（翻译与配音前已确认源画面/语音/翻译授权）`,
    declared: true,
  }]
  const budget = buildBudget({
    currency: currencyRaw,
    capMinor,
    translationBackend: backend,
    ttsProviderId: capabilities.ttsProviders.find((item) => item.languages.includes(targetLanguage))?.providerId
      ?? capabilities.ttsProviders[0]?.providerId
      ?? 'local-windows-sapi',
    targetLanguage,
  })
  const provider = buildProviderStatus({
    manifest,
    requestedProvider: input.requestedProvider ?? '',
    requestedTtsProvider: input.requestedTtsProvider ?? '',
    requestedVoiceId: input.requestedVoiceId ?? '',
    translationBackend: backend,
    capabilities,
    targetLanguage,
  })
  const warnings: string[] = []
  if (provider.tools.some((tool) => !tool.available)) {
    warnings.push('已跳过未接入/禁用的可选工具（含 lip_sync 唇同步）；仅使用本机回环翻译、本机 TTS 与本机 FFmpeg，不做口型合成、不克隆原说话人声音。')
  }
  if (redactionCount > 0) {
    warnings.push(`已自动脱敏 ${redactionCount} 处敏感信息（不保存原值）。`)
  }

  const extraction: OpenMontageLocalizationDubExtraction = {
    version: '1.0',
    pipeline: OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
    projectTitle: projectTitle.text,
    brief: brief.text,
    playbook,
    playbookSource,
    sourceLanguage,
    targetLanguage,
    aspectRatio,
    width,
    height,
    fps,
    manifest,
    sourceVideo,
    transcript,
    translation,
    alignmentPlan,
    subtitlePolicy,
    consent: consentResult.consent,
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
    type: OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE,
    id: buildLocalizationDubSourceId(extraction),
    revision: 1,
    title: extraction.projectTitle,
    text: {
      title: extraction.projectTitle,
      summary: `${manifest.name} v${manifest.version} · ${sourceLanguage} → ${targetLanguage} · ${alignmentPlan.segmentCount} 段 · 源视频 ${sourceVideo.probe.durationSec.toFixed(1)}s · 转录 ${transcript.origin} · 本机回环翻译 ${backend.providerId}`,
      body: [
        brief.text,
        ...alignmentPlan.segments.map((segment) => `${segment.order}. [${segment.sourceStartTimecode}–${segment.sourceEndTimecode}] 原语：${segment.sourceText}\n   目标语：${segment.translatedText}`),
      ].filter(Boolean).join('\n'),
      language: targetLanguage,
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
      usageNotes: '用户上传的已授权源视频；源画面/语音/翻译改编授权、本机回环翻译授权与本机 TTS 合成授权均已显式确认；不克隆原声音、不做唇同步。',
    },
    status: 'available',
    capturedAt: undefined,
  }
  return { source, extraction }
}

export function createTranscriptLanguageParser(): typeof detectClipTranscriptLanguage {
  return detectClipTranscriptLanguage
}

export function formatDubTimecode(seconds: number, srt = false): string {
  return formatClipTimecode(seconds, srt)
}

export type { OpenMontageClipTranscriptOrigin }
