import type {
  OpenMontageClipLicenseRecord,
  OpenMontageClipSourceVideo,
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTranscript,
  OpenMontageClipTranscriptOrigin,
} from './clipPipeline'
import type {
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaManifestInfo,
} from './mediaPipeline'
import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_SPOKESPERSON_PIPELINES = ['talking-head', 'avatar-spokesperson'] as const
export type OpenMontageSpokespersonPipeline = (typeof OPENMONTAGE_SPOKESPERSON_PIPELINES)[number]

export const OPENMONTAGE_SPOKESPERSON_SOURCE_TYPE = 'spokesperson_pipeline'
export const OPENMONTAGE_SPOKESPERSON_ASPECT_RATIOS = ['9:16', '1:1', '16:9'] as const
export type OpenMontageSpokespersonAspectRatio = (typeof OPENMONTAGE_SPOKESPERSON_ASPECT_RATIOS)[number]

export const OPENMONTAGE_SPOKESPERSON_LOCAL_TOOLS = [
  'transcriber',
  'subtitle_gen',
  'video_compose',
  'audio_mixer',
  'video_trimmer',
  'video_stitch',
] as const

export const OPENMONTAGE_SPOKESPERSON_AVATAR_TOOLS = [
  'heygen_avatar',
  'talking_head',
  'lip_sync',
] as const

export type OpenMontageSpokespersonPath = 'real_footage' | 'avatar_provider'

export interface OpenMontageSpokespersonSourceVideoInput {
  assetId: string
  license: string
  licenseUrl?: string
  author?: string
  usageNotes?: string
  sourceKind?: string
  presenterName?: string
}

export interface OpenMontageSpokespersonAuthorizationInput {
  footageAuthorized?: boolean
  voiceAuthorized?: boolean
  avatarAuthorized?: boolean
  authorizedAvatarName?: string
  authorizedVoiceName?: string
  consentNotes?: string
  costConfirmed?: boolean
}

export interface OpenMontageSpokespersonTranscriptInput {
  assetId?: string
  text?: string
}

export interface ImportOpenMontageSpokespersonProjectInput {
  clientRequestId: string
  pipeline: OpenMontageSpokespersonPipeline | string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: OpenMontageSpokespersonAspectRatio | string
  fps?: number
  maxDurationSec?: number
  selectedSegmentIds?: string[]
  notes?: string
  requestedProvider?: string
  sourceVideo: OpenMontageSpokespersonSourceVideoInput
  consent: OpenMontageSpokespersonAuthorizationInput
  transcript?: OpenMontageSpokespersonTranscriptInput
  budget?: {
    currency?: string
    capMinor?: number
  }
  sourceAssetIds?: string[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
}

export interface OpenMontageSpokespersonAuthorization {
  footageAuthorized: true
  voiceAuthorized: true
  avatarAuthorized: boolean
  authorizedAvatarName: string
  authorizedVoiceName: string
  consentNotes: string
  costConfirmed: true
  currency: string
  capMinor: number
  note: string
}

export interface OpenMontageSpokespersonLipSyncCapability {
  mode: 'original_footage_preserved' | 'provider_lipsync_unverified'
  providerSynthesis: boolean
  interfaceVerified: boolean
  verified: boolean
  manualReviewRequired: true
  manualReviewInstructions: string
  note: string
}

export interface OpenMontageSpokespersonEditSegment {
  id: string
  order: number
  transcriptSegmentId: string
  sourceStartSec: number
  sourceEndSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  outputStartSec: number
  outputEndSec: number
  durationSec: number
  speaker: string
  speakerLabeled: boolean
  text: string
  subtitleLines: OpenMontageClipSubtitleLine[]
}

export interface OpenMontageSpokespersonEditPlan {
  mode: 'transcript_segment_cuts' | 'single_take'
  maxDurationSec: number
  selectedSegmentIds: string[]
  segments: OpenMontageSpokespersonEditSegment[]
  cutCount: number
  totalDurationSec: number
  note: string
}

export interface OpenMontageSpokespersonAvatarProviderProbe {
  id: string
  label: string
  tools: string[]
  available: false
  interfaceVerified: false
  authorizedAssetVerified: false
  lipSyncVerified: false
  costConfirmedRequired: true
  reason: string
}

export interface OpenMontageSpokespersonProviderStatus {
  path: OpenMontageSpokespersonPath
  mode: 'local_ffmpeg_talking_head' | 'avatar_provider'
  label: string
  requestedProvider: string
  activeProvider: 'local-ffmpeg-talking-head' | null
  avatarProvidersAvailable: false
  avatarProviders: OpenMontageSpokespersonAvatarProviderProbe[]
  realtimeConversation: false
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  tools: Array<{
    name: string
    available: boolean
    kind: 'local' | 'avatar_provider' | 'unsupported_local'
    reason: string
  }>
  disabledReasons: string[]
  note: string
}

export interface OpenMontageSpokespersonCapabilities {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
  activeProvider: 'local-ffmpeg-talking-head' | null
  path: OpenMontageSpokespersonPath
  transcriptMode: 'embedded_or_provided_only'
  realtimeConversation: false
  avatarProviders: OpenMontageSpokespersonAvatarProviderProbe[]
  localOnly: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  missingTools: string[]
  note: string
}

export interface OpenMontageSpokespersonTemplateAvailability {
  pipeline: OpenMontageSpokespersonPipeline
  path: OpenMontageSpokespersonPath
  available: boolean
  disabledReasons: string[]
  manifestName: string | null
  manifestVersion: string | null
  manifestHash: string | null
  playbooks: OpenMontageMediaManifestInfo['compatiblePlaybooks']
  requiredTools: string[]
  supportedLocalTools: string[]
  unsupportedTools: string[]
  providerOptions: Array<{ value: string; label: string; available: boolean; reason: string }>
  rendererAvailable: boolean
  rendererReason: string | null
  lipSyncMode: OpenMontageSpokespersonLipSyncCapability['mode']
  note: string
}

export interface OpenMontageSpokespersonExtraction {
  version: '1.0'
  pipeline: OpenMontageSpokespersonPipeline
  path: OpenMontageSpokespersonPath
  projectTitle: string
  brief: string
  playbook: string
  playbookSource: 'recommended' | 'also_works' | 'custom'
  aspectRatio: OpenMontageSpokespersonAspectRatio
  width: number
  height: number
  fps: number
  maxDurationSec: number
  manifest: OpenMontageMediaManifestInfo
  sourceVideo: OpenMontageClipSourceVideo
  transcript: OpenMontageClipTranscript
  consent: OpenMontageSpokespersonAuthorization
  lipSync: OpenMontageSpokespersonLipSyncCapability
  editPlan: OpenMontageSpokespersonEditPlan
  subtitlePolicy: OpenMontageClipSubtitlePolicy
  licenses: OpenMontageClipLicenseRecord[]
  budget: OpenMontageMediaBudgetPlan
  provider: OpenMontageSpokespersonProviderStatus
  capabilities: OpenMontageSpokespersonCapabilities
  warnings: string[]
  redactionCount: number
  notes: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageSpokespersonEditSegmentRenderOutput {
  id: string
  order: number
  transcriptSegmentId: string
  sourceStartSec: number
  sourceEndSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  outputStartSec: number
  outputEndSec: number
  durationSec: number
  speaker: string
  speakerLabeled: boolean
  text: string
  subtitleLineCount: number
}

export interface OpenMontageSpokespersonLipSyncReview {
  required: true
  confirmed: true
  confirmedAt: string
  method: 'manual'
  outcome: 'accepted'
  instructions: string
  note: string
}

export interface OpenMontageSpokespersonRenderOutput {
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
  sourceAssetId: string
  transcriptOrigin: OpenMontageClipTranscriptOrigin
  licenseCount: number
  editSegments: OpenMontageSpokespersonEditSegmentRenderOutput[]
  cutCount: number
  subtitlePath: string
  subtitleSrtPath: string
  subtitleLineCount: number
  subtitleEventCount: number
  subtitleWithinBounds: true
  lipSyncReview: OpenMontageSpokespersonLipSyncReview
  transcriptPath: string
  editPlanPath: string
  licensesPath: string
  consentPath: string
  budgetPath: string
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageSpokespersonRenderState {
  projectId: string
  pipeline: OpenMontageSpokespersonPipeline
  status: 'pending' | 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  lipSyncReviewConfirmed: boolean
  lipSyncReview: OpenMontageSpokespersonLipSyncReview | null
  planHash: string
  output: OpenMontageSpokespersonRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageSpokespersonRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  ffmpegStageNote: string
  lipSyncReviewRequired: true
  realtimeConversation: false
}

export interface OpenMontageSpokespersonImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageSpokespersonExtraction
  render: OpenMontageSpokespersonRenderState | null
  renderOptions: OpenMontageSpokespersonRenderOptions
}

export interface RenderOpenMontageSpokespersonInput {
  clientRequestId: string
  approvePlan: true
  lipSyncReviewConfirmed: true
}

export interface RenderOpenMontageSpokespersonResult {
  projectId: string
  render: OpenMontageSpokespersonRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageSpokespersonImportResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageSpokespersonExtraction
  duplicate?: boolean
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export type ImportOpenMontageSpokespersonResult = OpenMontageSpokespersonImportResult

export const OPENMONTAGE_SPOKESPERSON_PIPELINE_LABELS: Record<OpenMontageSpokespersonPipeline, string> = {
  'talking-head': '真人口播素材剪辑',
  'avatar-spokesperson': '数字人出镜口播',
}
