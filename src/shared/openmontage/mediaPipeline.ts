import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_MEDIA_PIPELINES = ['cinematic', 'hybrid', 'documentary-montage'] as const
export type OpenMontageMediaPipeline = (typeof OPENMONTAGE_MEDIA_PIPELINES)[number]

export const OPENMONTAGE_MEDIA_PIPELINE_SOURCE_TYPE = 'media_pipeline'

export const OPENMONTAGE_MEDIA_ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const
export type OpenMontageMediaAspectRatio = (typeof OPENMONTAGE_MEDIA_ASPECT_RATIOS)[number]

export const OPENMONTAGE_MEDIA_MATERIAL_ROLES = ['footage', 'still', 'music'] as const
export type OpenMontageMediaMaterialRole = (typeof OPENMONTAGE_MEDIA_MATERIAL_ROLES)[number]

export const OPENMONTAGE_MEDIA_TRANSITIONS = ['cut', 'fade', 'dissolve'] as const
export type OpenMontageMediaTransition = (typeof OPENMONTAGE_MEDIA_TRANSITIONS)[number]

export const OPENMONTAGE_MEDIA_SHOT_TYPES = ['establishing', 'hero', 'detail', 'broll', 'interview', 'text_card'] as const
export type OpenMontageMediaShotType = (typeof OPENMONTAGE_MEDIA_SHOT_TYPES)[number]

export const OPENMONTAGE_MEDIA_LOCAL_TOOLS = [
  'video_compose',
  'audio_mixer',
  'video_stitch',
  'video_trimmer',
  'color_grade',
  'audio_enhance',
  'subtitle_gen',
] as const

export const OPENMONTAGE_MEDIA_REMOTE_TOOL_PREFIXES = [
  'direct_clip_search',
  'corpus_builder',
  'clip_search',
  'web_search',
  'image_selector',
  'video_selector',
  'tts_selector',
  'frame_sampler',
  'scene_detect',
  'transcriber',
  'threejs_world',
  'meshy_3d',
  'fal_3d',
  'atlas_3d',
  'blender_world',
  'pixabay_music',
  'freesound_music',
  'music_gen',
] as const

export interface OpenMontageMediaMaterialInput {
  assetId: string
  role: OpenMontageMediaMaterialRole | string
  sourceKind?: string
  author?: string
  license: string
  licenseUrl?: string
  usageNotes?: string
}

export interface OpenMontageMediaBeatInput {
  id?: string
  title: string
  narration?: string
  durationSec: number
  materialId: string
  shotType?: OpenMontageMediaShotType | string
  transition?: OpenMontageMediaTransition | string
  continuityNote?: string
  hero?: boolean
}

export interface OpenMontageMediaMusicPlanInput {
  mode?: 'uploaded_licensed_audio' | 'silent_opt_out' | string
  assetId?: string
  silentOptOutReason?: string
}

export interface ImportOpenMontageMediaPipelineProjectInput {
  clientRequestId: string
  pipeline: OpenMontageMediaPipeline | string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: OpenMontageMediaAspectRatio | string
  fps?: number
  notes?: string
  requestedProvider?: string
  materials: OpenMontageMediaMaterialInput[]
  beats: OpenMontageMediaBeatInput[]
  musicPlan?: OpenMontageMediaMusicPlanInput
  budget?: {
    currency?: string
    capMinor?: number
  }
  sourceAssetIds?: string[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
}

export interface OpenMontageMediaManifestStage {
  name: string
  checkpointRequired: boolean
  requiredTools: string[]
  optionalTools: string[]
  produces: string[]
}

export interface OpenMontageMediaManifestPlaybooks {
  recommended: string[]
  alsoWorks: string[]
  customAllowed: boolean
}

export interface OpenMontageMediaManifestInfo {
  name: string
  version: string
  manifestHash: string
  description: string
  category: string
  stability: string
  requiredSkills: string[]
  compatiblePlaybooks: OpenMontageMediaManifestPlaybooks
  stages: OpenMontageMediaManifestStage[]
  declaredTools: string[]
  composeTools: string[]
  retrievalTools: string[]
  generationTools: string[]
  requiredSkillsNote: string
}

export interface OpenMontageMediaMaterial {
  id: string
  assetId: string
  name: string
  kind: string
  mimeType: string
  sizeBytes: number
  sha256: string
  role: OpenMontageMediaMaterialRole
  sourceKind: string
  license: string
  licenseUrl: string | null
  author: string
  usageNotes: string
  provenance: {
    provider: 'user_upload_asset'
    originalName: string
    assetId: string
  }
  probe: {
    durationSec: number
    width: number
    height: number
    fps: number
    videoCodec: string
    audioCodec: string
    hasAudio: boolean
    hasVideo: boolean
  }
}

export interface OpenMontageMediaBeat {
  id: string
  order: number
  title: string
  narration: string
  startSec: number
  endSec: number
  durationSec: number
  materialId: string
  materialName: string
  shotType: OpenMontageMediaShotType
  transition: OpenMontageMediaTransition
  continuityNote: string
  hero: boolean
}

export interface OpenMontageMediaStory {
  beats: OpenMontageMediaBeat[]
  totalDurationSec: number
  heroBeatCount: number
  slotCount: number
  continuity: {
    aspectRatio: OpenMontageMediaAspectRatio
    width: number
    height: number
    fps: number
    adjacentShots: Array<{
      from: string
      to: string
      transition: OpenMontageMediaTransition
      note: string
    }>
  }
}

export interface OpenMontageMediaMusicPlan {
  mode: 'uploaded_licensed_audio' | 'silent_opt_out'
  materialId: string | null
  assetId: string | null
  materialName: string | null
  license: string | null
  attribution: string | null
  note: string
  silentOptOutReason: string | null
}

export interface OpenMontageMediaLicenseRecord {
  materialId: string
  assetId: string
  name: string
  role: OpenMontageMediaMaterialRole
  author: string
  license: string
  licenseUrl: string | null
  usageNotes: string
  sha256: string
  provenance: string
  declared: true
}

export interface OpenMontageMediaBudgetLine {
  stage: string
  tool: string
  provider: string
  costMinor: 0
  note: string
}

export interface OpenMontageMediaBudgetPlan {
  currency: string
  capMinor: number
  estimatedCostMinor: 0
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  approvalRequired: true
  lineItems: OpenMontageMediaBudgetLine[]
  note: string
}

export interface OpenMontageMediaProviderStatus {
  mode: 'local_ffmpeg_assets'
  label: string
  requestedProvider: string
  activeProvider: 'local-ffmpeg-assets'
  remoteProvidersAvailable: false
  remoteRequested: string[]
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  tools: Array<{
    name: string
    available: boolean
    kind: 'local' | 'remote'
    reason: string
  }>
  disabledReasons: string[]
  note: string
}

export interface OpenMontageMediaTemplateAvailability {
  pipeline: OpenMontageMediaPipeline
  available: boolean
  disabledReasons: string[]
  manifestName: string | null
  manifestVersion: string | null
  manifestHash: string | null
  playbooks: OpenMontageMediaManifestPlaybooks
  requiredComposeTools: string[]
  localTools: string[]
  remoteTools: string[]
  providerOptions: Array<{ value: string; label: string; available: boolean; reason: string }>
  rendererAvailable: boolean
  rendererReason: string | null
}

export interface OpenMontageMediaPipelineCapabilities {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
  activeProvider: 'local-ffmpeg-assets'
  twoDOnly: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  missingTools: string[]
  note: string
}

export interface OpenMontageMediaPipelineExtraction {
  version: '1.0'
  pipeline: OpenMontageMediaPipeline
  projectTitle: string
  brief: string
  playbook: string
  playbookSource: 'recommended' | 'also_works' | 'custom'
  aspectRatio: OpenMontageMediaAspectRatio
  fps: number
  manifest: OpenMontageMediaManifestInfo
  materials: OpenMontageMediaMaterial[]
  story: OpenMontageMediaStory
  musicPlan: OpenMontageMediaMusicPlan
  licenses: OpenMontageMediaLicenseRecord[]
  budget: OpenMontageMediaBudgetPlan
  provider: OpenMontageMediaProviderStatus
  capabilities: OpenMontageMediaPipelineCapabilities
  warnings: string[]
  redactionCount: number
  notes: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageMediaRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  ffmpegStageNote: string
}

export interface OpenMontageMediaPipelineRenderOutput {
  path: string
  fileName: string
  mimeType: 'video/mp4'
  sizeBytes: number
  sha256: string
  durationSeconds: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  beatCount: number
  materialCount: number
  licenseCount: number
  musicMode: OpenMontageMediaMusicPlan['mode']
  musicMixed: boolean
  budgetCostMinor: 0
  sourcesPath: string
  manifestPath: string
  licensesPath: string
  budgetPath: string
  createdAt: string
}

export interface OpenMontageMediaPipelineRenderState {
  projectId: string
  pipeline: OpenMontageMediaPipeline
  status: 'pending' | 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  output: OpenMontageMediaPipelineRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageMediaPipelineImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageMediaPipelineExtraction
  render: OpenMontageMediaPipelineRenderState | null
  renderOptions: OpenMontageMediaRenderOptions
}

export interface RenderOpenMontageMediaPipelineInput {
  clientRequestId: string
  approvePlan: true
}

export interface RenderOpenMontageMediaPipelineResult {
  projectId: string
  render: OpenMontageMediaPipelineRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageMediaPipelineImportResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageMediaPipelineExtraction
  duplicate?: boolean
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export type ImportOpenMontageMediaPipelineResult = OpenMontageMediaPipelineImportResult

export const OPENMONTAGE_MEDIA_PIPELINE_LABELS: Record<OpenMontageMediaPipeline, string> = {
  cinematic: '电影短片',
  hybrid: '混合素材',
  'documentary-montage': '纪录片蒙太奇',
}
