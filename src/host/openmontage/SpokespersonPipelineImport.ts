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
  OpenMontageClipTranscriptSegment,
} from '../../shared/openmontage/clipPipeline'
import {
  OPENMONTAGE_SPOKESPERSON_ASPECT_RATIOS,
  OPENMONTAGE_SPOKESPERSON_AVATAR_TOOLS,
  OPENMONTAGE_SPOKESPERSON_LOCAL_TOOLS,
  OPENMONTAGE_SPOKESPERSON_PIPELINES,
  OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE,
  type OpenMontageSpokespersonAspectRatio,
  type OpenMontageSpokespersonAuthorization,
  type OpenMontageSpokespersonAuthorizationInput,
  type OpenMontageSpokespersonAvatarProviderProbe,
  type OpenMontageSpokespersonCapabilities,
  type OpenMontageSpokespersonEditPlan,
  type OpenMontageSpokespersonEditSegment,
  type OpenMontageSpokespersonExtraction,
  type OpenMontageSpokespersonLipSyncCapability,
  type OpenMontageSpokespersonPath,
  type OpenMontageSpokespersonPipeline,
  type OpenMontageSpokespersonProviderStatus,
  type OpenMontageSpokespersonTemplateAvailability,
} from '../../shared/openmontage/spokespersonPipeline'
import {
  ClipPipelineError,
  formatClipTimecode,
  parseClipTranscript,
  type ClipProbeInfo,
  type ClipTranscriptSourceInput,
} from './ClipPipelineImport'
import { redactSensitiveText } from './ScreenDemoImport'

export type SpokespersonErrorCode =
  | 'SPOKESPERSON_INVALID'
  | 'SPOKESPERSON_MANIFEST_INVALID'
  | 'SPOKESPERSON_TEMPLATE_UNAVAILABLE'
  | 'SPOKESPERSON_PROVIDER_UNAVAILABLE'
  | 'SPOKESPERSON_SOURCE_INVALID'
  | 'SPOKESPERSON_LICENSE_REQUIRED'
  | 'SPOKESPERSON_AUTHORIZATION_REQUIRED'
  | 'SPOKESPERSON_COST_NOT_CONFIRMED'
  | 'SPOKESPERSON_TRANSCRIPT_REQUIRED'
  | 'SPOKESPERSON_TRANSCRIPT_INVALID'
  | 'SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED'
  | 'SPOKESPERSON_PLAN_NOT_APPROVED'
  | 'SPOKESPERSON_IMPORT_NOT_FOUND'
  | 'SPOKESPERSON_STATE_NOT_FOUND'
  | 'SPOKESPERSON_SERVICE_UNAVAILABLE'
  | 'SPOKESPERSON_RENDER_FAILED'

export class SpokespersonError extends Error {
  constructor(
    readonly code: SpokespersonErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'SpokespersonError'
  }
}

export interface SpokespersonManifestInput {
  name: string
  version: string
  manifestHash: string
  manifest: Record<string, unknown>
}

export interface SpokespersonCapabilitiesInput {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
  avatarProviders?: OpenMontageSpokespersonAvatarProviderProbe[]
}

export interface ResolvedSpokespersonSourceInput {
  assetId: string
  sourceKind?: string
  author?: string
  presenterName?: string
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

export interface BuildSpokespersonImportInput {
  pipeline: string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: string
  fps?: number
  maxDurationSec?: number
  selectedSegmentIds?: string[]
  notes?: string
  requestedProvider?: string
  manifest: SpokespersonManifestInput
  sourceVideo: ResolvedSpokespersonSourceInput
  transcriptSource: ClipTranscriptSourceInput
  consent: OpenMontageSpokespersonAuthorizationInput
  budget?: { currency?: string; capMinor?: number }
  capabilities: SpokespersonCapabilitiesInput
}

export interface SpokespersonImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageSpokespersonExtraction
}

const LOCAL_TOOL_SET = new Set<string>(OPENMONTAGE_SPOKESPERSON_LOCAL_TOOLS)
const ASPECT_RATIO_SET = new Set<string>(OPENMONTAGE_SPOKESPERSON_ASPECT_RATIOS)
const VIDEO_MIME_PATTERN = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/i
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const ACCEPTED_LOCAL_PROVIDERS = new Set(['', 'auto', 'local', 'local-ffmpeg', 'local-ffmpeg-talking-head'])
const AVATAR_PROVIDER_TOKENS = new Set([
  ...OPENMONTAGE_SPOKESPERSON_AVATAR_TOOLS,
  'avatar-provider',
  'avatar',
  'heygen',
  'digital-human',
])
const UNKNOWN_SPEAKER = '未标注'
const MAX_SEGMENT_TEXT = 600
const DIRECT_AVATAR_REASON = '数字人供应商接口（heygen_avatar / talking_head / lip_sync）未接入：未验证实际接口、已授权头像/音色与唇同步能力；禁止伪造数字人视频或冒充实时视频通话'
const AVATAR_DISABLED_REASON = 'avatar-spokesperson 当前保持禁用：无可用且已验证的数字人供应商；如需处理已授权真人口播素材，请选择 talking-head 模板'

export function isOpenMontageSpokespersonPipeline(value: unknown): value is OpenMontageSpokespersonPipeline {
  return typeof value === 'string' && (OPENMONTAGE_SPOKESPERSON_PIPELINES as readonly string[]).includes(value)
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

export function defaultAvatarProviderProbes(): OpenMontageSpokespersonAvatarProviderProbe[] {
  return [
    {
      id: 'heygen_avatar',
      label: 'HeyGen 数字人头像',
      tools: ['heygen_avatar'],
      available: false,
      interfaceVerified: false,
      authorizedAssetVerified: false,
      lipSyncVerified: false,
      costConfirmedRequired: true,
      reason: '未配置 HeyGen 凭据与真实接口调用，未验证已授权头像与唇同步能力，且成本需先确认；禁止假装生成数字人视频',
    },
    {
      id: 'talking_head',
      label: '数字人口型驱动（talking_head）',
      tools: ['talking_head'],
      available: false,
      interfaceVerified: false,
      authorizedAssetVerified: false,
      lipSyncVerified: false,
      costConfirmedRequired: true,
      reason: '未接入 talking_head 数字人驱动接口，未验证形象/声音授权与唇同步质量，成本需先确认',
    },
    {
      id: 'lip_sync',
      label: '唇同步驱动（lip_sync）',
      tools: ['lip_sync'],
      available: false,
      interfaceVerified: false,
      authorizedAssetVerified: false,
      lipSyncVerified: false,
      costConfirmedRequired: true,
      reason: '未接入 lip_sync 唇同步服务，无法验证实际接口、授权头像/音色和唇同步效果；不冒充实时视频通话',
    },
  ]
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

export function parseSpokespersonManifestStages(raw: unknown): OpenMontageMediaManifestStage[] {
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

export function parseSpokespersonManifest(input: {
  pipeline: OpenMontageSpokespersonPipeline
  manifest: SpokespersonManifestInput
}): OpenMontageMediaManifestInfo {
  const { pipeline, manifest } = input
  if (!manifest || manifest.name !== pipeline) {
    throw new SpokespersonError('SPOKESPERSON_MANIFEST_INVALID', `${pipeline} 必须接入真实同名流水线 manifest`)
  }
  const version = cleanString(manifest.version)
  if (!version) {
    throw new SpokespersonError('SPOKESPERSON_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少版本号`)
  }
  if (!/^[a-f0-9]{64}$/i.test(manifest.manifestHash ?? '')) {
    throw new SpokespersonError('SPOKESPERSON_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少有效 SHA-256 摘要`)
  }
  const raw = manifest.manifest && typeof manifest.manifest === 'object' ? manifest.manifest : {}
  const stages = parseSpokespersonManifestStages(raw.stages)
  if (stages.length === 0) {
    throw new SpokespersonError('SPOKESPERSON_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少阶段定义`)
  }
  if (!stages.some((stage) => stage.name === 'compose')) {
    throw new SpokespersonError('SPOKESPERSON_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少 compose 阶段`)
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
    retrievalTools: declaredTools.filter((tool) => ['transcriber', 'frame_sampler', 'face_tracker', 'silence_cutter'].includes(tool)),
    generationTools: declaredTools.filter((tool) => ['heygen_avatar', 'talking_head', 'lip_sync', 'tts_selector', 'image_selector', 'video_selector'].includes(tool)),
    requiredSkillsNote: requiredSkills.length > 0
      ? `manifest 声明 ${requiredSkills.length} 项技能要求；本地口播路径仅执行本机转录导入、段落裁切拼接与字幕烧录，不调用外部数字人/语音工具。`
      : 'manifest 未声明必需技能；本地口播路径仅执行本机 FFmpeg 剪辑与字幕烧录。',
  }
}

function requiredToolsAcrossStages(info: OpenMontageMediaManifestInfo): string[] {
  return uniqueStrings(info.stages.flatMap((stage) => stage.requiredTools))
}

function normalizeCapabilities(input: SpokespersonCapabilitiesInput, path: OpenMontageSpokespersonPath): OpenMontageSpokespersonCapabilities {
  return {
    localRenderAvailable: input.localRenderAvailable,
    localRenderReason: input.localRenderReason,
    ffmpegPath: input.ffmpegPath,
    ffprobePath: input.ffprobePath,
    activeProvider: input.localRenderAvailable && path === 'real_footage' ? 'local-ffmpeg-talking-head' : null,
    path,
    transcriptMode: 'embedded_or_provided_only',
    realtimeConversation: false,
    avatarProviders: input.avatarProviders ?? defaultAvatarProviderProbes(),
    localOnly: true,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    missingTools: [],
    note: path === 'real_footage'
      ? '仅本机 FFmpeg 对用户上传的已授权真人口播素材做段落边界裁切、按比例裁切、字幕烧录并保留源声画同步；不做离线 ASR、不克隆声音、不合成口型、非实时视频通话。'
      : '数字人路径需要已接入并验证的数字人供应商、已授权头像/音色与唇同步能力；本机未接入任何供应商，数字人模板保持禁用。',
  }
}

export function buildSpokespersonTemplateAvailability(input: {
  pipeline: OpenMontageSpokespersonPipeline
  manifest: SpokespersonManifestInput | null
  manifestError: string | null
  capabilities: SpokespersonCapabilitiesInput
}): OpenMontageSpokespersonTemplateAvailability {
  const { pipeline, manifest, manifestError, capabilities } = input
  const path: OpenMontageSpokespersonPath = pipeline === 'avatar-spokesperson' ? 'avatar_provider' : 'real_footage'
  const disabledReasons: string[] = []
  let info: OpenMontageMediaManifestInfo | null = null
  if (!manifest) {
    disabledReasons.push(manifestError || `未找到真实 ${pipeline} manifest`)
  } else {
    try {
      info = parseSpokespersonManifest({ pipeline, manifest })
    } catch (cause) {
      disabledReasons.push(cause instanceof Error ? cause.message : `真实 ${pipeline} manifest 无效`)
    }
  }
  const requiredTools = info ? requiredToolsAcrossStages(info) : []
  const missingRequired = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  if (info && missingRequired.length > 0) {
    disabledReasons.push(`必需工具未接入：${missingRequired.join('、')}（本地仅支持 ${OPENMONTAGE_SPOKESPERSON_LOCAL_TOOLS.join('、')}）`)
  }
  if (!capabilities.localRenderAvailable) {
    disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 渲染环境不可用')
  }
  if (pipeline === 'avatar-spokesperson') {
    disabledReasons.push(DIRECT_AVATAR_REASON)
    disabledReasons.push(AVATAR_DISABLED_REASON)
  }
  const rendererAvailable = pipeline === 'talking-head' && capabilities.localRenderAvailable && missingRequired.length === 0
  const rendererReason = pipeline === 'avatar-spokesperson'
    ? DIRECT_AVATAR_REASON
    : capabilities.localRenderReason || (missingRequired.length > 0 ? `必需工具缺少：${missingRequired.join('、')}` : null)
  const avatarOptions = (capabilities.avatarProviders ?? defaultAvatarProviderProbes()).map((provider) => ({
    value: provider.id,
    label: `${provider.label}（未接入/禁用）`,
    available: false,
    reason: provider.reason,
  }))
  const providerOptions = pipeline === 'talking-head'
    ? [
        {
          value: 'local-ffmpeg-talking-head',
          label: '本机 FFmpeg 真人口播剪辑（保留源声画与口型同步）',
          available: rendererAvailable,
          reason: rendererReason || '零付费、零远端；不克隆声音、不合成口型、不冒充实时视频通话',
        },
        {
          value: 'avatar-provider',
          label: '数字人供应商（未接入）',
          available: false,
          reason: DIRECT_AVATAR_REASON,
        },
        ...avatarOptions,
      ]
    : [
        {
          value: 'avatar-provider',
          label: '数字人供应商（未接入）',
          available: false,
          reason: DIRECT_AVATAR_REASON,
        },
        ...avatarOptions,
        {
          value: 'local-ffmpeg-talking-head',
          label: '本机 FFmpeg 真人口播剪辑（不适用于数字人模板）',
          available: false,
          reason: '数字人模板不能冒充真人口播；如需剪辑已授权真人素材，请选择 talking-head 模板',
        },
      ]
  return {
    pipeline,
    path,
    available: disabledReasons.length === 0 && info !== null,
    disabledReasons,
    manifestName: info?.name ?? null,
    manifestVersion: info?.version ?? null,
    manifestHash: info?.manifestHash ?? null,
    playbooks: info?.compatiblePlaybooks ?? { recommended: [], alsoWorks: [], customAllowed: false },
    requiredTools,
    supportedLocalTools: info ? info.declaredTools.filter((tool) => LOCAL_TOOL_SET.has(tool)) : [],
    unsupportedTools: info ? info.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)) : [],
    providerOptions,
    rendererAvailable,
    rendererReason,
    lipSyncMode: pipeline === 'talking-head' ? 'original_footage_preserved' : 'provider_lipsync_unverified',
    note: pipeline === 'talking-head'
      ? '真人口播路径仅剪辑用户提供并声明授权的真实素材：保留源画面与源音轨同步，不克隆声音、不合成口型；渲染前需人工复核唇同步。'
      : '数字人模板需要真实、已验证且已授权头像/音色与授权成本的供应商接口；本机未接入，禁止伪造数字人视频或冒充实时视频通话。',
  }
}

export function spokespersonAspectResolution(aspect: OpenMontageSpokespersonAspectRatio): { width: number; height: number } {
  if (aspect === '9:16') return { width: 720, height: 1280 }
  if (aspect === '1:1') return { width: 1080, height: 1080 }
  return { width: 1280, height: 720 }
}

function validateSourceVideo(input: ResolvedSpokespersonSourceInput): OpenMontageClipSourceVideo {
  const assetId = cleanString(input.assetId)
  if (!assetId) throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', '缺少口播源视频 assetId')
  if (!input.resolved || !input.probe) {
    throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频 ${assetId} 缺少真实文件读取或 ffprobe 探测结果`)
  }
  if (input.resolved.kind !== 'video' && !VIDEO_MIME_PATTERN.test(input.resolved.mimeType)) {
    throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `源文件「${input.resolved.name}」必须是真实视频文件（MP4/WebM/MOV/MKV）`)
  }
  if (!input.probe.hasVideo || !input.probe.hasAudio || input.probe.durationSec <= 0 || input.probe.width <= 0 || input.probe.height <= 0) {
    throw new SpokespersonError('SPOKESPERSON_SOURCE_INVALID', `口播源视频「${input.resolved.name}」需要同时包含有效画面与音频流（ffprobe 校验失败）`)
  }
  const license = cleanString(input.license).slice(0, 200)
  if (!license || /^(unknown|none|未声明|未知)$/i.test(license)) {
    throw new SpokespersonError('SPOKESPERSON_LICENSE_REQUIRED', `口播源视频「${input.resolved.name}」必须声明授权许可（如 owner-produced、CC-BY-4.0）`)
  }
  const licenseUrlRaw = cleanString(input.licenseUrl).slice(0, 400)
  if (licenseUrlRaw && !/^https?:\/\//i.test(licenseUrlRaw)) {
    throw new SpokespersonError('SPOKESPERSON_LICENSE_REQUIRED', `口播源视频「${input.resolved.name}」的许可链接必须是 http(s) 地址`)
  }
  const author = sanitizeText(input.author ?? '', 120)
  const presenterName = sanitizeText(input.presenterName ?? '', 80)
  const usageNotes = sanitizeText(input.usageNotes ?? '', 400)
  const sourceKind = sanitizeText(input.sourceKind ?? 'user-upload', 80)
  const name = cleanString(input.resolved.name).slice(0, 200) || assetId
  const noteParts = [usageNotes.text, presenterName.text ? `出镜人：${presenterName.text}` : ''].filter(Boolean)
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
    usageNotes: noteParts.join('；'),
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

function buildSubtitlePolicy(aspectRatio: OpenMontageSpokespersonAspectRatio, width: number, height: number): OpenMontageClipSubtitlePolicy {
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
    note: `字幕以 ASS 烧录在 ${width}×${height} 安全区内：左右边距 ${sideMarginPx}px、底部边距 ${bottomMarginPx}px，单行最多 ${maxCharsPerLine} 字符、每条最多 3 行，超出自动拆分为多条连续字幕；文本逐字来自转录片段（仅脱敏），不虚构台词。`,
  }
}

function buildProviderStatus(input: {
  pipeline: OpenMontageSpokespersonPipeline
  manifest: OpenMontageMediaManifestInfo
  requestedProvider: string
  capabilities: OpenMontageSpokespersonCapabilities
}): OpenMontageSpokespersonProviderStatus {
  const { pipeline, manifest, capabilities } = input
  const requestedRaw = cleanString(input.requestedProvider) || 'local-ffmpeg-talking-head'
  const avatarProbes = capabilities.avatarProviders
  if (pipeline === 'avatar-spokesperson') {
    const disabledReasons = [
      DIRECT_AVATAR_REASON,
      ...avatarProbes.map((provider) => `${provider.id}：${provider.reason}`),
    ]
    throw new SpokespersonError(
      'SPOKESPERSON_PROVIDER_UNAVAILABLE',
      `数字人模板 avatar-spokesperson 当前不可用：${disabledReasons.join('；')}`,
      { requestedProvider: requestedRaw, disabledReasons },
    )
  }
  if (AVATAR_PROVIDER_TOKENS.has(requestedRaw.toLowerCase()) || !ACCEPTED_LOCAL_PROVIDERS.has(requestedRaw.toLowerCase())) {
    throw new SpokespersonError(
      'SPOKESPERSON_PROVIDER_UNAVAILABLE',
      `provider「${requestedRaw}」不可用：工作台仅开放本机 FFmpeg 已授权真人口播剪辑（local-ffmpeg-talking-head）；数字人供应商接口未接入，未验证授权头像/音色与唇同步能力，且禁止伪造数字人视频或冒充实时视频通话`,
      {
        requestedProvider: requestedRaw,
        disabledReasons: [DIRECT_AVATAR_REASON, '如需处理真人口播素材，请改用 local-ffmpeg-talking-head'],
      },
    )
  }
  const tools: OpenMontageSpokespersonProviderStatus['tools'] = manifest.declaredTools.map((tool) => {
    if (tool === 'transcriber') {
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: '本机提取源视频内嵌字幕或读取用户提供的带时间码转录；不调用远端 ASR，不虚构说话内容',
      }
    }
    if (LOCAL_TOOL_SET.has(tool)) {
      const reasons: Record<string, string> = {
        subtitle_gen: '本机生成 ASS/SRT 并烧录在安全区内',
        video_compose: '本机 FFmpeg 按真实源素材合成成片',
        audio_mixer: '保留源音轨与画面同步裁切，不混入外部音源、不克隆声音',
        video_trimmer: '按转录片段边界裁切授权源视频',
        video_stitch: '拼接多个裁切片段并保留源时间码追溯',
      }
      return {
        name: tool,
        available: true,
        kind: 'local' as const,
        reason: reasons[tool] ?? '由本机 FFmpeg 执行',
      }
    }
    if ((OPENMONTAGE_SPOKESPERSON_AVATAR_TOOLS as readonly string[]).includes(tool)) {
      return {
        name: tool,
        available: false,
        kind: 'avatar_provider' as const,
        reason: '数字人供应商工具未接入且未验证接口/授权头像与唇同步能力，默认禁用；不生成数字人口型或声音',
      }
    }
    return {
      name: tool,
      available: false,
      kind: 'unsupported_local' as const,
      reason: '本地口播路径未实现该可选增强工具，已跳过；不影响真实素材与源音轨合成',
    }
  })
  const disabledTools = tools.filter((tool) => !tool.available)
  return {
    path: 'real_footage',
    mode: 'local_ffmpeg_talking_head',
    label: '本机 FFmpeg 已授权真人口播素材剪辑',
    requestedProvider: requestedRaw === 'auto' || requestedRaw === '' ? 'auto' : requestedRaw,
    activeProvider: 'local-ffmpeg-talking-head',
    avatarProvidersAvailable: false,
    avatarProviders: avatarProbes,
    realtimeConversation: false,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    tools,
    disabledReasons: [],
    note: disabledTools.length > 0
      ? `已跳过 ${disabledTools.length} 个未接入的可选/数字人工具；仅使用授权源素材、用户提供/内嵌时间码转录与本机 FFmpeg，零付费、零远端、非实时视频通话。`
      : '仅使用授权源素材、用户提供/内嵌时间码转录与本机 FFmpeg，零付费、零远端、非实时视频通话。',
  }
}

function buildEditPlan(input: {
  transcript: OpenMontageClipTranscript
  selectedSegmentIds: string[]
  maxDurationSec: number
}): OpenMontageSpokespersonEditPlan {
  const { transcript, selectedSegmentIds, maxDurationSec } = input
  const allSegments = transcript.segments
  let selected: OpenMontageClipTranscriptSegment[]
  if (selectedSegmentIds.length > 0) {
    const byId = new Map(allSegments.map((segment) => [segment.id, segment]))
    const unknown = selectedSegmentIds.filter((id) => !byId.has(id))
    if (unknown.length > 0) {
      throw new SpokespersonError('SPOKESPERSON_INVALID', `selectedSegmentIds 包含未知转录片段：${unknown.join('、')}`)
    }
    const chosen = new Set(selectedSegmentIds)
    selected = allSegments.filter((segment) => chosen.has(segment.id))
  } else {
    selected = []
    let total = 0
    for (const segment of allSegments) {
      const duration = segment.endSec - segment.startSec
      if (duration <= 0) continue
      if (total + duration > maxDurationSec + 0.001) break
      selected.push(segment)
      total += duration
    }
    if (selected.length === 0) {
      throw new SpokespersonError(
        'SPOKESPERSON_INVALID',
        `第一段转录时长超过 maxDurationSec=${maxDurationSec}s，请提高 maxDurationSec 或提供更紧凑的转录片段`,
      )
    }
  }
  const totalRaw = selected.reduce((sum, segment) => sum + (segment.endSec - segment.startSec), 0)
  if (totalRaw <= 0) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', '选中的转录片段没有有效时长')
  }
  if (totalRaw > maxDurationSec + 0.001) {
    throw new SpokespersonError(
      'SPOKESPERSON_INVALID',
      `选中的转录片段总时长 ${totalRaw.toFixed(2)}s 超过 maxDurationSec=${maxDurationSec}s，请减少片段或提高上限`,
    )
  }
  let cursor = 0
  const segments: OpenMontageSpokespersonEditSegment[] = selected.map((segment, index) => {
    const durationSec = round3(segment.endSec - segment.startSec)
    const outputStartSec = round3(cursor)
    const outputEndSec = round3(cursor + durationSec)
    cursor = outputEndSec
    const subtitleLine: OpenMontageClipSubtitleLine = {
      id: `sub-${segment.id.replace(/^seg-/, '')}`,
      segmentId: segment.id,
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      text: segment.text,
      sourceStartSec: segment.startSec,
      sourceEndSec: segment.endSec,
      startSec: outputStartSec,
      endSec: outputEndSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
    }
    return {
      id: `edit-${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      transcriptSegmentId: segment.id,
      sourceStartSec: segment.startSec,
      sourceEndSec: segment.endSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      sourceEndTimecode: segment.sourceEndTimecode,
      outputStartSec,
      outputEndSec,
      durationSec,
      speaker: segment.speaker,
      speakerLabeled: segment.speakerLabeled,
      text: segment.text,
      subtitleLines: [subtitleLine],
    }
  })
  const totalDurationSec = round3(cursor)
  return {
    mode: segments.length > 1 ? 'transcript_segment_cuts' : 'single_take',
    maxDurationSec,
    selectedSegmentIds: segments.map((segment) => segment.transcriptSegmentId),
    segments,
    cutCount: segments.length,
    totalDurationSec,
    note: `按转录片段边界裁切 ${segments.length} 段授权口播素材并顺序拼接，保留源时间码、源画面与源音轨同步；不改变语序、不合成口型、不克隆声音。`,
  }
}

function buildAuthorization(input: {
  raw: OpenMontageSpokespersonAuthorizationInput | undefined
  currency: string
  capMinor: number
  sourceVideo: OpenMontageClipSourceVideo
}): { authorization: OpenMontageSpokespersonAuthorization; redactions: number } {
  const raw = input.raw && typeof input.raw === 'object' ? input.raw : {}
  if (raw.footageAuthorized !== true || raw.voiceAuthorized !== true) {
    throw new SpokespersonError(
      'SPOKESPERSON_AUTHORIZATION_REQUIRED',
      '必须显式确认已获得源视频出镜授权（footageAuthorized: true）与源声音使用授权（voiceAuthorized: true）；不处理未授权头像或声音',
    )
  }
  if (raw.costConfirmed !== true) {
    throw new SpokespersonError(
      'SPOKESPERSON_COST_NOT_CONFIRMED',
      '必须先确认预算上限与成本（costConfirmed: true）；本机真人口播剪辑为零付费，数字人供应商需先核验报价后再确认',
    )
  }
  const avatarName = sanitizeText(raw.authorizedAvatarName ?? '', 120)
  const voiceName = sanitizeText(raw.authorizedVoiceName ?? '', 120)
  const consentNotes = sanitizeText(raw.consentNotes ?? '', 500)
  return {
    authorization: {
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarAuthorized: raw.avatarAuthorized === true,
      authorizedAvatarName: avatarName.text,
      authorizedVoiceName: voiceName.text,
      consentNotes: consentNotes.text,
      costConfirmed: true,
      currency: input.currency,
      capMinor: input.capMinor,
      note: `用户显式确认素材出镜与源声音已授权（${input.sourceVideo.license}）；仅使用源素材原始音画，不克隆声音、不生成数字人形象。`,
    },
    redactions: avatarName.redactions + voiceName.redactions + consentNotes.redactions,
  }
}

export function buildSpokespersonImport(input: BuildSpokespersonImportInput): SpokespersonImportBundle {
  if (!isOpenMontageSpokespersonPipeline(input.pipeline)) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', '仅支持 talking-head、avatar-spokesperson 两种口播/数字人流水线')
  }
  const pipeline = input.pipeline
  const path: OpenMontageSpokespersonPath = pipeline === 'avatar-spokesperson' ? 'avatar_provider' : 'real_footage'
  const manifest = parseSpokespersonManifest({ pipeline, manifest: input.manifest })
  const requiredTools = requiredToolsAcrossStages(manifest)
  const missingTools = requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  if (!input.capabilities.localRenderAvailable || missingTools.length > 0) {
    const reasons = [
      ...(input.capabilities.localRenderReason ? [input.capabilities.localRenderReason] : []),
      ...(missingTools.length > 0 ? [`必需工具未接入：${missingTools.join('、')}`] : []),
    ]
    throw new SpokespersonError('SPOKESPERSON_TEMPLATE_UNAVAILABLE', `模板 ${pipeline} 当前不可用：${reasons.join('；')}`, { disabledReasons: reasons })
  }
  const capabilities = normalizeCapabilities(input.capabilities, path)
  capabilities.missingTools = missingTools
  const provider = buildProviderStatus({
    pipeline,
    manifest,
    requestedProvider: input.requestedProvider ?? '',
    capabilities,
  })

  const sourceVideo = validateSourceVideo(input.sourceVideo)
  let redactionCount = redactSensitiveSourceFields(input.sourceVideo)

  const aspectRaw = cleanString(input.aspectRatio) || '9:16'
  if (!ASPECT_RATIO_SET.has(aspectRaw)) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'aspectRatio 仅支持 9:16、1:1 或 16:9')
  }
  const aspectRatio = aspectRaw as OpenMontageSpokespersonAspectRatio
  const { width, height } = spokespersonAspectResolution(aspectRatio)
  const fps = input.fps === undefined ? 24 : Number(input.fps)
  if (!Number.isInteger(fps) || fps < 12 || fps > 30) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'fps 必须是 12–30 的整数')
  }
  const maxDurationSec = input.maxDurationSec === undefined ? 20 : Number(input.maxDurationSec)
  if (!Number.isFinite(maxDurationSec) || maxDurationSec < 3 || maxDurationSec > 60) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'maxDurationSec 必须在 3–60 秒之间')
  }
  const rawSelectedIds = Array.isArray(input.selectedSegmentIds) ? input.selectedSegmentIds : []
  if (rawSelectedIds.length > 60 || rawSelectedIds.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'selectedSegmentIds 必须是非空字符串数组（最多 60 项）')
  }
  const selectedSegmentIds = uniqueStrings((rawSelectedIds as string[]).map((item) => item.trim()))

  const currencyRaw = cleanString(input.budget?.currency ?? 'CNY').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyRaw)) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'budget.currency 必须是 3 位货币代码')
  }
  const capMinor = input.budget?.capMinor === undefined ? 1000 : Number(input.budget.capMinor)
  if (!Number.isInteger(capMinor) || capMinor < 0 || capMinor > 1_000_000) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'budget.capMinor 必须是 0–1000000 的整数（最小货币单位）')
  }
  const authResult = buildAuthorization({
    raw: input.consent,
    currency: currencyRaw,
    capMinor,
    sourceVideo,
  })
  redactionCount += authResult.redactions

  let rawTranscript: OpenMontageClipTranscript
  try {
    rawTranscript = parseClipTranscript({
      ...input.transcriptSource,
      sourceDurationSec: sourceVideo.probe.durationSec,
    })
  } catch (cause) {
    if (cause instanceof ClipPipelineError) {
      const code = cause.code === 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED'
        ? 'SPOKESPERSON_TRANSCRIPT_REQUIRED'
        : 'SPOKESPERSON_TRANSCRIPT_INVALID'
      throw new SpokespersonError(code, cause.message, cause.details)
    }
    throw cause
  }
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
  const transcript: OpenMontageClipTranscript = {
    ...rawTranscript,
    segments,
    speakers: uniqueStrings(segments.map((segment) => segment.speaker)),
    speakerLabelsComplete: segments.every((segment) => segment.speakerLabeled),
    durationSec: round3(Math.max(...segments.map((segment) => segment.endSec))),
  }
  const editPlan = buildEditPlan({ transcript, selectedSegmentIds, maxDurationSec })
  const subtitlePolicy = buildSubtitlePolicy(aspectRatio, width, height)

  const lipSync: OpenMontageSpokespersonLipSyncCapability = {
    mode: 'original_footage_preserved',
    providerSynthesis: false,
    interfaceVerified: true,
    verified: true,
    manualReviewRequired: true,
    manualReviewInstructions: '渲染前请人工逐段复核计划输出中的人物口型与原始语音是否同步、授权头像与声音是否仅用于本项目；确认后方可渲染。',
    note: '使用用户上传的已授权真人口播素材，原画面与源音轨同步裁切拼接，不合成口型、不克隆声音；默认非实时视频通话，唇同步需人工复核确认。',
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
        ? '本机读取内嵌字幕或用户提供时间码转录，不调用远端 ASR'
        : '本机 FFmpeg 执行，无付费调用',
    }))
  })
  if (lineItems.length === 0) {
    lineItems.push({ stage: 'compose', tool: 'video_compose', provider: 'local-ffmpeg', costMinor: 0, note: '本机 FFmpeg 执行，无付费调用' })
  }
  const budget: OpenMontageMediaBudgetPlan = {
    currency: currencyRaw,
    capMinor,
    estimatedCostMinor: 0,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    approvalRequired: true,
    lineItems,
    note: '本地真人口播剪辑与字幕烧录预算为 0；数字人供应商均未接入且禁用，成本上限已由用户显式确认。',
  }

  const projectTitle = sanitizeText(input.title || `${pipeline} 真实口播短片`, 200)
  redactionCount += projectTitle.redactions
  const brief = sanitizeText(input.brief ?? '', 2000)
  redactionCount += brief.redactions
  const notes = sanitizeText(input.notes ?? '', 1000)
  redactionCount += notes.redactions

  const playbooks = manifest.compatiblePlaybooks
  const requestedPlaybook = cleanString(input.playbook)
  const allowedPlaybooks = new Set([...playbooks.recommended, ...playbooks.alsoWorks])
  let playbook = requestedPlaybook
  let playbookSource: OpenMontageSpokespersonExtraction['playbookSource'] = 'custom'
  if (!playbook) {
    playbook = playbooks.recommended[0] ?? playbooks.alsoWorks[0] ?? 'clean-professional'
    playbookSource = playbooks.recommended.includes(playbook) ? 'recommended' : playbooks.alsoWorks.includes(playbook) ? 'also_works' : 'custom'
  } else if (playbooks.recommended.includes(playbook)) {
    playbookSource = 'recommended'
  } else if (playbooks.alsoWorks.includes(playbook)) {
    playbookSource = 'also_works'
  } else if (!playbooks.customAllowed) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', `${pipeline} 不允许自定义 playbook，可选：${[...allowedPlaybooks].join('、') || '(无)'}`)
  }
  if (playbooks.customAllowed && !allowedPlaybooks.has(playbook) && !/^[a-z0-9][a-z0-9-]{1,60}$/.test(playbook)) {
    throw new SpokespersonError('SPOKESPERSON_INVALID', 'playbook 必须是 kebab-case 标识（2–61 字符）')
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
    provenance: `用户上传授权口播源视频 ${sourceVideo.assetId}（出镜与源声音已授权）`,
    declared: true,
  }]

  const warnings: string[] = []
  if (!transcript.speakerLabelsComplete) {
    const unlabeled = segments.filter((segment) => !segment.speakerLabeled).length
    warnings.push(`有 ${unlabeled} 段转录未标注说话人，已保留为「${UNKNOWN_SPEAKER}」；未自动推测或编造说话人。`)
  }
  const skipped = provider.tools.filter((tool) => !tool.available).map((tool) => tool.name)
  if (skipped.length > 0) {
    warnings.push(`已跳过未接入工具：${skipped.join('、')}；仅使用授权源素材与本机 FFmpeg，不调用数字人/付费/远端接口。`)
  }
  if (redactionCount > 0) {
    warnings.push(`已自动脱敏 ${redactionCount} 处敏感信息（不保存原值）。`)
  }

  const extraction: OpenMontageSpokespersonExtraction = {
    version: '1.0',
    pipeline,
    path,
    projectTitle: projectTitle.text,
    brief: brief.text,
    playbook,
    playbookSource,
    aspectRatio,
    width,
    height,
    fps,
    maxDurationSec,
    manifest,
    sourceVideo,
    transcript,
    consent: authResult.authorization,
    lipSync,
    editPlan,
    subtitlePolicy,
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
    type: OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE,
    id: buildSpokespersonSourceId(extraction),
    revision: 1,
    title: extraction.projectTitle,
    text: {
      title: extraction.projectTitle,
      summary: `${manifest.name} v${manifest.version} · ${extraction.path === 'real_footage' ? '真实授权口播素材剪辑' : '数字人供应商'} · ${editPlan.segments.length} 段剪辑 · 源视频 ${sourceVideo.probe.durationSec.toFixed(1)}s · 转录 ${transcript.origin}`,
      body: [
        brief.text,
        ...editPlan.segments.map((segment) => `${segment.order}. [${segment.sourceStartTimecode}–${segment.sourceEndTimecode} → 输出 ${segment.outputStartSec.toFixed(2)}–${segment.outputEndSec.toFixed(2)}s] ${segment.speakerLabeled ? `${segment.speaker}：` : ''}${segment.text}`),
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
      usageNotes: '用户上传的已授权真人口播源视频；出镜授权与源声音使用授权均已显式确认；不克隆声音、不合成口型、不调用数字人供应商。',
    },
    status: 'available',
    capturedAt: undefined,
  }
  return { source, extraction }
}

function redactSensitiveSourceFields(input: ResolvedSpokespersonSourceInput): number {
  const fields = [input.author ?? '', input.usageNotes ?? '', input.sourceKind ?? '', input.presenterName ?? '']
  return fields.reduce((sum, value) => sum + redactSensitiveText(cleanString(value)).count, 0)
}

export function computeSpokespersonSourceHash(extraction: OpenMontageSpokespersonExtraction): string {
  return createHash('sha256').update(JSON.stringify(extraction)).digest('hex')
}

export function buildSpokespersonSourceId(extraction: OpenMontageSpokespersonExtraction): string {
  return `spokesperson-pipeline:${extraction.pipeline}:${computeSpokespersonSourceHash(extraction).slice(0, 12)}`
}
