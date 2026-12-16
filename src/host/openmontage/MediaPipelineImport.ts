import { createHash } from 'node:crypto'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import {
  OPENMONTAGE_MEDIA_ASPECT_RATIOS,
  OPENMONTAGE_MEDIA_LOCAL_TOOLS,
  OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE,
  OPENMONTAGE_MEDIA_PIPELINES,
  OPENMONTAGE_MEDIA_REMOTE_TOOL_PREFIXES,
  OPENMONTAGE_MEDIA_SHOT_TYPES,
  OPENMONTAGE_MEDIA_TRANSITIONS,
  type OpenMontageMediaAspectRatio,
  type OpenMontageMediaBeat,
  type OpenMontageMediaBeatInput,
  type OpenMontageMediaBudgetPlan,
  type OpenMontageMediaLicenseRecord,
  type OpenMontageMediaManifestInfo,
  type OpenMontageMediaManifestPlaybooks,
  type OpenMontageMediaManifestStage,
  type OpenMontageMediaMaterial,
  type OpenMontageMediaMaterialInput,
  type OpenMontageMediaMaterialRole,
  type OpenMontageMediaMusicPlan,
  type OpenMontageMediaMusicPlanInput,
  type OpenMontageMediaPipeline,
  type OpenMontageMediaPipelineCapabilities,
  type OpenMontageMediaPipelineExtraction,
  type OpenMontageMediaProviderStatus,
  type OpenMontageMediaShotType,
  type OpenMontageMediaStory,
  type OpenMontageMediaTemplateAvailability,
  type OpenMontageMediaTransition,
} from '../../shared/openmontage/mediaPipeline'
import { redactSensitiveText } from './ScreenDemoImport'

export type MediaPipelineErrorCode =
  | 'MEDIA_PIPELINE_INVALID'
  | 'MEDIA_PIPELINE_MANIFEST_INVALID'
  | 'MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE'
  | 'MEDIA_PIPELINE_PROVIDER_UNAVAILABLE'
  | 'MEDIA_PIPELINE_MATERIAL_INVALID'
  | 'MEDIA_PIPELINE_LICENSE_REQUIRED'
  | 'MEDIA_PIPELINE_MUSIC_REQUIRED'
  | 'MEDIA_PIPELINE_PLAN_NOT_APPROVED'
  | 'MEDIA_PIPELINE_IMPORT_NOT_FOUND'
  | 'MEDIA_PIPELINE_STATE_NOT_FOUND'
  | 'MEDIA_PIPELINE_SERVICE_UNAVAILABLE'
  | 'MEDIA_PIPELINE_RENDER_FAILED'

export class MediaPipelineError extends Error {
  constructor(
    readonly code: MediaPipelineErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'MediaPipelineError'
  }
}

export interface MediaMaterialProbe {
  durationSec: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  hasVideo: boolean
}

export interface MediaMaterialAssetLookup {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  readable: boolean
}

export interface MediaPipelineManifestInput {
  name: string
  version: string
  manifestHash: string
  manifest: Record<string, unknown>
}

export interface MediaPipelineCapabilitiesInput {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
}

export interface ResolvedMediaMaterialInput extends OpenMontageMediaMaterialInput {
  probe: MediaMaterialProbe
  resolved: {
    name: string
    kind: string
    mimeType: string
    sizeBytes: number
    sha256: string
  }
}

export interface BuildMediaPipelineImportInput {
  pipeline: string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: string
  fps?: number
  notes?: string
  requestedProvider?: string
  manifest: MediaPipelineManifestInput
  materials: ResolvedMediaMaterialInput[]
  beats: OpenMontageMediaBeatInput[]
  musicPlan?: OpenMontageMediaMusicPlanInput
  budget?: { currency?: string; capMinor?: number }
  capabilities: MediaPipelineCapabilitiesInput
}

export interface MediaPipelineImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageMediaPipelineExtraction
}

const MAX_MATERIALS = 12
const MAX_BEATS = 8
const MAX_TOTAL_DURATION_SEC = 120
const LOCAL_TOOL_SET = new Set<string>(OPENMONTAGE_MEDIA_LOCAL_TOOLS)
const ASPECT_RATIO_SET = new Set<string>(OPENMONTAGE_MEDIA_ASPECT_RATIOS)
const SHOT_TYPE_SET = new Set<string>(OPENMONTAGE_MEDIA_SHOT_TYPES)
const TRANSITION_SET = new Set<string>(OPENMONTAGE_MEDIA_TRANSITIONS)
const VIDEO_MIME_PATTERN = /^video\/(mp4|webm|quicktime|x-matroska|ogg)$/i
const IMAGE_MIME_PATTERN = /^image\/(png|jpeg|webp|gif)$/i
const AUDIO_MIME_PATTERN = /^audio\/(mpeg|wav|x-wav|wave|ogg|mp4|aac|flac|webm)$/i
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const ACCEPTED_LOCAL_PROVIDERS = new Set(['', 'auto', 'local', 'local-ffmpeg-assets'])

export function isOpenMontageMediaPipeline(value: unknown): value is OpenMontageMediaPipeline {
  return typeof value === 'string' && (OPENMONTAGE_MEDIA_PIPELINES as readonly string[]).includes(value)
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

export function parseMediaManifestStages(raw: unknown): OpenMontageMediaManifestStage[] {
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

export function parseMediaPipelineManifest(input: {
  pipeline: OpenMontageMediaPipeline
  manifest: MediaPipelineManifestInput
}): OpenMontageMediaManifestInfo {
  const { pipeline, manifest } = input
  if (!manifest || manifest.name !== pipeline) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MANIFEST_INVALID', `${pipeline} 必须接入真实同名流水线 manifest`)
  }
  const version = cleanString(manifest.version)
  if (!version) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少版本号`)
  }
  if (!/^[a-f0-9]{64}$/i.test(manifest.manifestHash ?? '')) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少有效 SHA-256 摘要`)
  }
  const raw = manifest.manifest && typeof manifest.manifest === 'object' ? manifest.manifest : {}
  const stages = parseMediaManifestStages(raw.stages)
  if (stages.length === 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少阶段定义`)
  }
  const compose = stages.find((stage) => stage.name === 'compose')
  if (!compose) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MANIFEST_INVALID', `真实 ${pipeline} manifest 缺少 compose 阶段`)
  }
  const declaredTools = uniqueStrings(stages.flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]))
  const composeTools = uniqueStrings([...compose.requiredTools, ...compose.optionalTools])
  const requiredSkills = stringArray(raw.required_skills)
  const compatiblePlaybooks = parsePlaybooks(raw.compatible_playbooks)
  if (pipeline === 'documentary-montage' && !Object.prototype.hasOwnProperty.call(
    (raw.compatible_playbooks && typeof raw.compatible_playbooks === 'object' ? raw.compatible_playbooks : {}) as Record<string, unknown>,
    'recommended',
  )) {
    compatiblePlaybooks.recommended = []
  }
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
    retrievalTools: declaredTools.filter((tool) => ['direct_clip_search', 'corpus_builder', 'clip_search', 'web_search'].includes(tool)),
    generationTools: declaredTools.filter((tool) => ['image_selector', 'video_selector', 'tts_selector', 'music_gen', 'pixabay_music', 'freesound_music', 'threejs_world', 'threejs_asset_catalog', 'atlas_3d', 'fal_3d', 'meshy_3d', 'blender_world'].includes(tool)),
    requiredSkillsNote: requiredSkills.length > 0
      ? `manifest 声明 ${requiredSkills.length} 项技能要求；本地素材管线仅执行本机 FFmpeg 合成，不调用外部工具。`
      : 'manifest 未声明必需技能；本地素材管线仅执行本机 FFmpeg 合成。',
  }
}

export function buildMediaTemplateAvailability(input: {
  pipeline: OpenMontageMediaPipeline
  manifest: MediaPipelineManifestInput | null
  manifestError: string | null
  capabilities: MediaPipelineCapabilitiesInput
}): OpenMontageMediaTemplateAvailability {
  const { pipeline, manifest, manifestError, capabilities } = input
  const disabledReasons: string[] = []
  let info: OpenMontageMediaManifestInfo | null = null
  if (!manifest) {
    disabledReasons.push(manifestError || `未找到真实 ${pipeline} manifest`)
  } else {
    try {
      info = parseMediaPipelineManifest({ pipeline, manifest })
    } catch (cause) {
      disabledReasons.push(cause instanceof Error ? cause.message : `真实 ${pipeline} manifest 无效`)
    }
  }
  const requiredComposeTools = info?.stages.find((stage) => stage.name === 'compose')?.requiredTools ?? []
  const missingCompose = requiredComposeTools.filter((tool) => !LOCAL_TOOL_SET.has(tool))
  if (info && missingCompose.length > 0) {
    disabledReasons.push(`compose 阶段必需工具未接入：${missingCompose.join('、')}（本地仅支持 ${OPENMONTAGE_MEDIA_LOCAL_TOOLS.join('、')}）`)
  }
  if (!capabilities.localRenderAvailable) {
    disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 渲染环境不可用')
  }
  if (info) {
    const declaredRemote = info.declaredTools.filter((tool) => isRemoteTool(tool) && !LOCAL_TOOL_SET.has(tool))
    if (declaredRemote.length > 0 && info.stages.some((stage) => stage.name === 'compose' && stage.requiredTools.some((tool) => declaredRemote.includes(tool)))) {
      disabledReasons.push('必需的远端 provider 工具未接入且付费/远端调用默认禁用')
    }
  }
  return {
    pipeline,
    available: disabledReasons.length === 0 && info !== null,
    disabledReasons,
    manifestName: info?.name ?? null,
    manifestVersion: info?.version ?? null,
    manifestHash: info?.manifestHash ?? null,
    playbooks: info?.compatiblePlaybooks ?? { recommended: [], alsoWorks: [], customAllowed: false },
    requiredComposeTools,
    localTools: info ? info.declaredTools.filter((tool) => LOCAL_TOOL_SET.has(tool)) : [],
    remoteTools: info ? info.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)) : [],
    providerOptions: [
      { value: 'local-ffmpeg-assets', label: '本机 FFmpeg 真实素材合成', available: capabilities.localRenderAvailable && missingCompose.length === 0, reason: capabilities.localRenderReason || (missingCompose.length > 0 ? `缺少工具：${missingCompose.join('、')}` : '零付费、零远端调用') },
      { value: 'remote-retrieval', label: '远端素材检索 provider（未接入）', available: false, reason: '远端检索/生成 provider 未接入，且默认禁止付费与远端调用' },
      { value: 'remote-generation', label: '远端视频生成 provider（未接入）', available: false, reason: '付费/远端视频生成 provider 未接入，工作台仅开放本地素材合成' },
    ],
    rendererAvailable: capabilities.localRenderAvailable && missingCompose.length === 0,
    rendererReason: capabilities.localRenderReason || (missingCompose.length > 0 ? `compose 阶段缺少工具：${missingCompose.join('、')}` : null),
  }
}

function aspectResolution(aspect: OpenMontageMediaAspectRatio): { width: number; height: number } {
  if (aspect === '9:16') return { width: 720, height: 1280 }
  if (aspect === '1:1') return { width: 1080, height: 1080 }
  return { width: 1280, height: 720 }
}

function sanitizeText(value: unknown, max: number): { text: string; redactions: number } {
  const clean = cleanString(value).slice(0, max)
  const result = redactSensitiveText(clean)
  return { text: result.text.trim(), redactions: result.count }
}

function validateMaterialRole(material: ResolvedMediaMaterialInput): OpenMontageMediaMaterialRole {
  const role = cleanString(material.role)
  if (role !== 'footage' && role !== 'still' && role !== 'music') {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${material.assetId} 的角色必须是 footage、still 或 music`)
  }
  const { resolved, probe } = material
  if (role === 'footage') {
    if (resolved.kind !== 'video' && !VIDEO_MIME_PATTERN.test(resolved.mimeType)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 作为 footage 必须是真实视频文件`)
    }
    if (!probe.hasVideo || probe.durationSec <= 0 || probe.width <= 0 || probe.height <= 0) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 无法通过 ffprobe 识别为有效视频`)
    }
    return role
  }
  if (role === 'still') {
    if ((resolved.kind !== 'image' && resolved.kind !== 'file') || !IMAGE_MIME_PATTERN.test(resolved.mimeType)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 作为 still 必须是 PNG/JPEG/WebP/GIF 图片`)
    }
    if (!probe.hasVideo || probe.width <= 0 || probe.height <= 0) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 无法识别为有效图片`)
    }
    return role
  }
  if (resolved.kind !== 'audio' && !AUDIO_MIME_PATTERN.test(resolved.mimeType)) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 作为 music 必须是音频文件`)
  }
  if (!probe.hasAudio || probe.durationSec <= 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${resolved.name} 无法通过 ffprobe 识别为有效音频`)
  }
  return role
}

function buildProviderStatus(input: {
  manifest: OpenMontageMediaManifestInfo
  requestedProvider: string
  capabilities: MediaPipelineCapabilitiesInput
}): OpenMontageMediaProviderStatus {
  const { manifest, capabilities } = input
  const requestedRaw = cleanString(input.requestedProvider) || 'local-ffmpeg-assets'
  const disabledReasons: string[] = []
  if (!ACCEPTED_LOCAL_PROVIDERS.has(requestedRaw.toLowerCase())) {
    throw new MediaPipelineError(
      'MEDIA_PIPELINE_PROVIDER_UNAVAILABLE',
      `视频 provider「${requestedRaw}」不可用：工作台仅开放本机 FFmpeg 真实素材合成，远端检索/生成 provider 未接入且默认禁用`,
      { requestedProvider: requestedRaw, disabledReasons: [`视频 provider「${requestedRaw}」未接入`, '付费/远端 provider 默认禁用'] },
    )
  }
  const missingCompose = manifest.stages
    .find((stage) => stage.name === 'compose')
    ?.requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)) ?? []
  if (missingCompose.length > 0) {
    disabledReasons.push(`compose 必需工具未接入：${missingCompose.join('、')}`)
  }
  if (!capabilities.localRenderAvailable) {
    disabledReasons.push(capabilities.localRenderReason || '本机 FFmpeg/FFprobe 不可用')
  }
  if (disabledReasons.length > 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE', `模板 ${manifest.name} 当前不可用：${disabledReasons.join('；')}`, { disabledReasons })
  }
  const tools: OpenMontageMediaProviderStatus['tools'] = manifest.declaredTools.map((tool) => {
    if (LOCAL_TOOL_SET.has(tool)) {
      return { name: tool, available: true, kind: 'local' as const, reason: '由本机 FFmpeg 合成/混音/剪辑管线执行' }
    }
    return {
      name: tool,
      available: false,
      kind: 'remote' as const,
      reason: '本地真实素材模式未接入该远端检索/生成工具，默认禁用',
    }
  })
  const remoteRequested = manifest.declaredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool) && isRemoteTool(tool))
  return {
    mode: 'local_ffmpeg_assets',
    label: '本机 FFmpeg 真实素材合成',
    requestedProvider: requestedRaw === 'auto' || requestedRaw === '' ? 'auto' : requestedRaw,
    activeProvider: 'local-ffmpeg-assets',
    remoteProvidersAvailable: false,
    remoteRequested,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    tools,
    disabledReasons,
    note: remoteRequested.length > 0
      ? `manifest 声明了 ${remoteRequested.length} 个远端/生成工具，本次全部禁用；仅使用用户上传的真实素材与本机 FFmpeg。`
      : '仅使用用户上传的真实素材与本机 FFmpeg，零付费、零远端调用。',
  }
}

export function buildMediaPipelineImport(input: BuildMediaPipelineImportInput): MediaPipelineImportBundle {
  if (!isOpenMontageMediaPipeline(input.pipeline)) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', '仅支持 cinematic、hybrid、documentary-montage 三种素材流水线')
  }
  const pipeline = input.pipeline
  const manifest = parseMediaPipelineManifest({ pipeline, manifest: input.manifest })
  const capabilities: OpenMontageMediaPipelineCapabilities = {
    localRenderAvailable: input.capabilities.localRenderAvailable,
    localRenderReason: input.capabilities.localRenderReason,
    ffmpegPath: input.capabilities.ffmpegPath,
    ffprobePath: input.capabilities.ffprobePath,
    activeProvider: 'local-ffmpeg-assets',
    twoDOnly: true,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    missingTools: manifest.stages
      .find((stage) => stage.name === 'compose')
      ?.requiredTools.filter((tool) => !LOCAL_TOOL_SET.has(tool)) ?? [],
    note: '仅本机 FFmpeg 对真实上传素材做裁剪、转场、调色与混音合成；不调用付费/远端生成，不伪造素材。',
  }
  if (!capabilities.localRenderAvailable || capabilities.missingTools.length > 0) {
    const reasons = [
      ...(capabilities.localRenderReason ? [capabilities.localRenderReason] : []),
      ...(capabilities.missingTools.length > 0 ? [`compose 必需工具未接入：${capabilities.missingTools.join('、')}`] : []),
    ]
    throw new MediaPipelineError('MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE', `模板 ${pipeline} 当前不可用：${reasons.join('；')}`, { disabledReasons: reasons })
  }
  const provider = buildProviderStatus({ manifest, requestedProvider: input.requestedProvider ?? '', capabilities })

  const aspectRaw = cleanString(input.aspectRatio) || '16:9'
  if (!ASPECT_RATIO_SET.has(aspectRaw)) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'aspectRatio 仅支持 16:9、9:16 或 1:1')
  }
  const aspectRatio = aspectRaw as OpenMontageMediaAspectRatio
  const { width, height } = aspectResolution(aspectRatio)
  const fps = input.fps === undefined ? 24 : Number(input.fps)
  if (!Number.isInteger(fps) || fps < 12 || fps > 30) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'fps 必须是 12–30 的整数')
  }

  if (!Array.isArray(input.materials) || input.materials.length === 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', '至少需要上传 1 个真实素材（footage/still/music）')
  }
  if (input.materials.length > MAX_MATERIALS) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材数量不能超过 ${MAX_MATERIALS} 个`)
  }
  const seenAssetIds = new Set<string>()
  const materials: OpenMontageMediaMaterial[] = []
  const licenses: OpenMontageMediaLicenseRecord[] = []
  let redactionCount = 0
  for (const item of input.materials) {
    const assetId = cleanString(item.assetId)
    if (!assetId) throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', '素材缺少 assetId')
    if (seenAssetIds.has(assetId)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${assetId} 被重复引用`)
    }
    seenAssetIds.add(assetId)
    if (!item.resolved || !item.probe) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', `素材 ${assetId} 缺少真实文件读取或 ffprobe 探测结果`)
    }
    const role = validateMaterialRole(item)
    const license = cleanString(item.license).slice(0, 200)
    if (!license || /^(unknown|none|未声明|未知)$/i.test(license)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_LICENSE_REQUIRED', `素材「${item.resolved.name}」必须声明真实许可（如 CC0-1.0、CC-BY-4.0、owner-produced）`)
    }
    const licenseUrlRaw = cleanString(item.licenseUrl).slice(0, 400)
    if (licenseUrlRaw && !/^https?:\/\//i.test(licenseUrlRaw)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_LICENSE_REQUIRED', `素材「${item.resolved.name}」的许可链接必须是 http(s) 地址`)
    }
    const author = sanitizeText(item.author ?? '', 120)
    const usageNotes = sanitizeText(item.usageNotes ?? '', 400)
    redactionCount += author.redactions + usageNotes.redactions
    const id = `mat-${String(materials.length + 1).padStart(2, '0')}`
    const name = cleanString(item.resolved.name).slice(0, 200) || assetId
    const sourceKind = sanitizeText(item.sourceKind ?? 'user-upload', 80)
    redactionCount += sourceKind.redactions
    const material: OpenMontageMediaMaterial = {
      id,
      assetId,
      name,
      kind: cleanString(item.resolved.kind),
      mimeType: cleanString(item.resolved.mimeType),
      sizeBytes: item.resolved.sizeBytes,
      sha256: item.resolved.sha256,
      role,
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
        durationSec: Math.max(0, Math.round((Number(item.probe.durationSec) || 0) * 1000) / 1000),
        width: Math.max(0, Math.round(Number(item.probe.width) || 0)),
        height: Math.max(0, Math.round(Number(item.probe.height) || 0)),
        fps: Math.max(0, Math.round((Number(item.probe.fps) || 0) * 1000) / 1000),
        videoCodec: cleanString(item.probe.videoCodec),
        audioCodec: cleanString(item.probe.audioCodec),
        hasAudio: item.probe.hasAudio === true,
        hasVideo: item.probe.hasVideo === true,
      },
    }
    materials.push(material)
    licenses.push({
      materialId: id,
      assetId,
      name,
      role,
      author: author.text,
      license,
      licenseUrl: licenseUrlRaw || null,
      usageNotes: usageNotes.text,
      sha256: material.sha256,
      provenance: `用户上传素材 ${assetId}`,
      declared: true,
    })
  }

  const visualMaterials = materials.filter((material) => material.role !== 'music')
  const musicMaterials = materials.filter((material) => material.role === 'music')
  if (visualMaterials.length === 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_MATERIAL_INVALID', '至少需要 1 个 footage 或 still 画面素材')
  }

  if (!Array.isArray(input.beats) || input.beats.length === 0) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', '故事结构至少需要 1 个镜头')
  }
  if (input.beats.length > MAX_BEATS) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头数量不能超过 ${MAX_BEATS} 个`)
  }
  const materialById = new Map<string, OpenMontageMediaMaterial>()
  for (const material of materials) {
    materialById.set(material.id, material)
    materialById.set(material.assetId, material)
  }
  let cursor = 0
  const beats: OpenMontageMediaBeat[] = []
  const warnings: string[] = []
  for (let index = 0; index < input.beats.length; index += 1) {
    const raw = input.beats[index]
    const title = sanitizeText(raw?.title, 120)
    const narration = sanitizeText(raw?.narration ?? '', 600)
    const continuity = sanitizeText(raw?.continuityNote ?? '', 300)
    redactionCount += title.redactions + narration.redactions + continuity.redactions
    if (!title.text) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `第 ${index + 1} 个镜头缺少标题`)
    }
    const duration = Number(raw?.durationSec)
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 30) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头「${title.text}」时长必须在 0.5–30 秒之间`)
    }
    const materialId = cleanString(raw?.materialId)
    const material = materialById.get(materialId)
    if (!material || material.role === 'music') {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头「${title.text}」引用了不存在或非画面的素材 ${materialId || '(空)'}`)
    }
    if (material.role === 'footage' && material.probe.durationSec + 0.001 < duration) {
      warnings.push(`镜头「${title.text}」时长 ${duration}s 超过素材「${material.name}」可用时长 ${material.probe.durationSec}s，将循环素材末段。`)
    }
    const shotTypeRaw = cleanString(raw?.shotType)
    if (shotTypeRaw && !SHOT_TYPE_SET.has(shotTypeRaw)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头「${title.text}」shotType 必须是 ${OPENMONTAGE_MEDIA_SHOT_TYPES.join('/')}`)
    }
    const transitionRaw = index === 0 ? 'cut' : (cleanString(raw?.transition) || 'cut')
    if (!TRANSITION_SET.has(transitionRaw)) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `镜头「${title.text}」transition 必须是 ${OPENMONTAGE_MEDIA_TRANSITIONS.join('/')}`)
    }
    if (index === 0 && cleanString(raw?.transition) && cleanString(raw?.transition) !== 'cut') {
      warnings.push('首个镜头固定为 cut 转场。')
    }
    const roundedDuration = Math.round(duration * 1000) / 1000
    const startSec = Math.round(cursor * 1000) / 1000
    cursor += roundedDuration
    const endSec = Math.round(cursor * 1000) / 1000
    if (cursor > MAX_TOTAL_DURATION_SEC + 0.0001) {
      throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `故事总时长不能超过 ${MAX_TOTAL_DURATION_SEC} 秒`)
    }
    const hero = raw?.hero === true || shotTypeRaw === 'hero'
    beats.push({
      id: `beat-${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      title: title.text,
      narration: narration.text,
      startSec,
      endSec,
      durationSec: roundedDuration,
      materialId: material.id,
      materialName: material.name,
      shotType: (shotTypeRaw || (hero ? 'hero' : 'broll')) as OpenMontageMediaShotType,
      transition: transitionRaw as OpenMontageMediaTransition,
      continuityNote: continuity.text || (index === 0 ? '开场建立主视觉与色调' : `承接上一镜头「${beats[index - 1].title}」的色调、节奏与主体朝向`),
      hero,
    })
  }
  const totalDurationSec = Math.round(cursor * 1000) / 1000
  const heroBeatCount = beats.filter((beat) => beat.hero).length
  if (pipeline === 'documentary-montage' && heroBeatCount < 2) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'documentary-montage 要求至少 2 个 hero 镜头（上游评审重点：hero slots ≥ 2）')
  }

  let musicPlan: OpenMontageMediaMusicPlan
  const requestedMusic = input.musicPlan ?? {}
  const requestedMode = cleanString(requestedMusic.mode)
  if (requestedMode === 'silent_opt_out') {
    const reason = sanitizeText(requestedMusic.silentOptOutReason ?? '', 300)
    redactionCount += reason.redactions
    if (!reason.text) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MUSIC_REQUIRED', '选择无音乐静音方案时必须填写明确的 opt-out 理由')
    }
    musicPlan = {
      mode: 'silent_opt_out',
      materialId: null,
      assetId: null,
      materialName: null,
      license: null,
      attribution: null,
      note: reason.text,
      silentOptOutReason: reason.text,
    }
  } else {
    const requestedAssetId = cleanString(requestedMusic.assetId)
    const chosen = requestedAssetId
      ? musicMaterials.find((material) => material.assetId === requestedAssetId || material.id === requestedAssetId)
      : musicMaterials[0]
    if (!chosen) {
      throw new MediaPipelineError('MEDIA_PIPELINE_MUSIC_REQUIRED', '必须上传已声明许可的背景音乐素材，或显式选择无音乐 opt-out 并填写理由')
    }
    musicPlan = {
      mode: 'uploaded_licensed_audio',
      materialId: chosen.id,
      assetId: chosen.assetId,
      materialName: chosen.name,
      license: chosen.license,
      attribution: chosen.author || chosen.name,
      note: `使用用户上传且已声明许可「${chosen.license}」的音频素材 ${chosen.name}`,
      silentOptOutReason: null,
    }
  }

  if (!/^[A-Z]{3}$/.test(cleanString(input.budget?.currency ?? 'CNY').toUpperCase())) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'budget.currency 必须是 3 位货币代码')
  }
  const currency = cleanString(input.budget?.currency ?? 'CNY').toUpperCase() || 'CNY'
  const capMinor = input.budget?.capMinor === undefined ? 1000 : Number(input.budget.capMinor)
  if (!Number.isInteger(capMinor) || capMinor < 0 || capMinor > 1_000_000) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'budget.capMinor 必须是 0–1000000 的整数（最小货币单位）')
  }
  const lineItems: OpenMontageMediaBudgetPlan['lineItems'] = manifest.stages
    .filter((stage) => stage.name === 'compose')
    .flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]
      .filter((tool, index, self) => self.indexOf(tool) === index && LOCAL_TOOL_SET.has(tool))
      .map((tool) => ({
        stage: stage.name,
        tool,
        provider: 'local-ffmpeg',
        costMinor: 0 as const,
        note: '本机 FFmpeg 执行，无付费调用',
      })))
  if (lineItems.length === 0) {
    lineItems.push({ stage: 'compose', tool: 'video_compose', provider: 'local-ffmpeg', costMinor: 0, note: '本机 FFmpeg 执行，无付费调用' })
  }
  const budget: OpenMontageMediaBudgetPlan = {
    currency,
    capMinor,
    estimatedCostMinor: 0,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    approvalRequired: true,
    lineItems,
    note: '本地素材合成预算为 0；所有远端/付费 provider 均已禁用，渲染前需人工确认。',
  }

  const projectTitle = sanitizeText(input.title || `${pipeline} 真实素材短片`, 200)
  redactionCount += projectTitle.redactions
  const brief = sanitizeText(input.brief ?? '', 2000)
  redactionCount += brief.redactions
  const notes = sanitizeText(input.notes ?? '', 1000)
  redactionCount += notes.redactions

  const playbooks = manifest.compatiblePlaybooks
  const requestedPlaybook = cleanString(input.playbook)
  const allowedPlaybooks = new Set([...playbooks.recommended, ...playbooks.alsoWorks])
  let playbook = requestedPlaybook
  let playbookSource: OpenMontageMediaPipelineExtraction['playbookSource'] = 'custom'
  if (!playbook) {
    playbook = playbooks.recommended[0] ?? playbooks.alsoWorks[0] ?? 'clean-professional'
    playbookSource = playbooks.recommended.includes(playbook) ? 'recommended' : playbooks.alsoWorks.includes(playbook) ? 'also_works' : 'custom'
  } else if (playbooks.recommended.includes(playbook)) {
    playbookSource = 'recommended'
  } else if (playbooks.alsoWorks.includes(playbook)) {
    playbookSource = 'also_works'
  } else if (!playbooks.customAllowed) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', `${pipeline} 不允许自定义 playbook，可选：${[...allowedPlaybooks].join('、') || '(无)'}`)
  }
  if (playbooks.customAllowed && !allowedPlaybooks.has(playbook) && !/^[a-z0-9][a-z0-9-]{1,60}$/.test(playbook)) {
    throw new MediaPipelineError('MEDIA_PIPELINE_INVALID', 'playbook 必须是 kebab-case 标识（2–61 字符）')
  }

  const story: OpenMontageMediaStory = {
    beats,
    totalDurationSec,
    heroBeatCount,
    slotCount: beats.length,
    continuity: {
      aspectRatio,
      width,
      height,
      fps,
      adjacentShots: beats.slice(1).map((beat, index) => ({
        from: beats[index].id,
        to: beat.id,
        transition: beat.transition,
        note: beat.continuityNote,
      })),
    },
  }

  if (redactionCount > 0) {
    warnings.push(`已自动脱敏 ${redactionCount} 处敏感信息（不保存原值）。`)
  }

  const extraction: OpenMontageMediaPipelineExtraction = {
    version: '1.0',
    pipeline,
    projectTitle: projectTitle.text,
    brief: brief.text,
    playbook,
    playbookSource,
    aspectRatio,
    fps,
    manifest,
    materials,
    story,
    musicPlan,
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
    type: OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE,
    id: buildMediaSourceId(extraction),
    revision: 1,
    title: extraction.projectTitle,
    text: {
      title: extraction.projectTitle,
      summary: `${manifest.name} v${manifest.version} · ${story.beats.length} 镜头 · ${totalDurationSec}s · 本地真实素材合成`,
      body: [
        brief.text,
        ...beats.map((beat) => `${beat.order}. ${beat.title}${beat.narration ? `：${beat.narration}` : ''} (${beat.durationSec}s)`),
      ].filter(Boolean).join('\n'),
      language: 'zh-CN',
    },
    assets: materials.map((material) => ({
      ref: material.id,
      assetId: material.assetId,
      kind: material.role === 'still' ? 'image' : material.role === 'music' ? 'audio' : 'video',
      name: material.name,
      mimeType: material.mimeType,
      sha256: material.sha256,
      sizeBytes: material.sizeBytes,
      licenseStatus: 'declared' as const,
      license: material.license,
      ...(material.author ? { attribution: material.author } : {}),
    })),
    license: {
      licenseStatus: 'declared',
      license: [...new Set(materials.map((material) => material.license))].join(', ').slice(0, 200),
      ...(() => {
        const attribution = materials
          .filter((material) => material.author)
          .map((material) => `${material.name}: ${material.author}`)
          .join('; ')
          .slice(0, 400)
        return attribution ? { attribution } : {}
      })(),
      usageNotes: '用户上传真实素材；每个素材均已声明许可，远端检索/生成 provider 未调用。',
    },
    status: 'available',
    capturedAt: undefined,
  }
  return { source, extraction }
}

export function computeMediaSourceHash(extraction: OpenMontageMediaPipelineExtraction): string {
  return createHash('sha256').update(JSON.stringify(extraction)).digest('hex')
}

export function buildMediaSourceId(extraction: OpenMontageMediaPipelineExtraction): string {
  return `media-pipeline:${extraction.pipeline}:${computeMediaSourceHash(extraction).slice(0, 12)}`
}
