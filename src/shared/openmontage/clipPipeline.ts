import type {
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaManifestInfo,
} from './mediaPipeline'
import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_CLIP_PIPELINES = ['clip-factory', 'podcast-repurpose'] as const
export type OpenMontageClipPipeline = (typeof OPENMONTAGE_CLIP_PIPELINES)[number]

export const OPENMONTAGE_CLIP_PIPELINE_SOURCE_TYPE = 'clip_pipeline'

export const OPENMONTAGE_CLIP_ASPECT_RATIOS = ['9:16', '1:1', '16:9'] as const
export type OpenMontageClipAspectRatio = (typeof OPENMONTAGE_CLIP_ASPECT_RATIOS)[number]

export const OPENMONTAGE_CLIP_LANGUAGE_VALUES = ['zh-CN', 'en-US', 'unknown'] as const
export type OpenMontageClipLanguage = (typeof OPENMONTAGE_CLIP_LANGUAGE_VALUES)[number]

export const OPENMONTAGE_CLIP_LOCAL_TOOLS = [
  'video_compose',
  'video_trimmer',
  'video_stitch',
  'audio_mixer',
  'audio_enhance',
  'color_grade',
  'subtitle_gen',
  'transcriber',
] as const

export const OPENMONTAGE_CLIP_TRANSCRIPT_ORIGINS = [
  'provided_srt',
  'provided_vtt',
  'provided_timed',
  'provided_plain',
  'embedded_subtitle',
] as const
export type OpenMontageClipTranscriptOrigin = (typeof OPENMONTAGE_CLIP_TRANSCRIPT_ORIGINS)[number]

export interface OpenMontageClipSourceVideoInput {
  assetId: string
  license: string
  licenseUrl?: string
  author?: string
  usageNotes?: string
  sourceKind?: string
}

export interface OpenMontageClipTranscriptInput {
  assetId?: string
  text?: string
}

export interface ImportOpenMontageClipPipelineProjectInput {
  clientRequestId: string
  pipeline: OpenMontageClipPipeline | string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: OpenMontageClipAspectRatio | string
  fps?: number
  candidateCount?: number
  minClipDurationSec?: number
  maxClipDurationSec?: number
  notes?: string
  requestedProvider?: string
  sourceVideo: OpenMontageClipSourceVideoInput
  transcript?: OpenMontageClipTranscriptInput
  budget?: {
    currency?: string
    capMinor?: number
  }
  sourceAssetIds?: string[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
}

export interface OpenMontageClipSourceVideo {
  id: 'src-01'
  assetId: string
  name: string
  kind: string
  mimeType: string
  sizeBytes: number
  sha256: string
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

export interface OpenMontageClipTranscriptSegment {
  id: string
  index: number
  startSec: number
  endSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  speaker: string
  speakerLabeled: boolean
  text: string
}

export interface OpenMontageClipTranscript {
  origin: OpenMontageClipTranscriptOrigin
  language: OpenMontageClipLanguage
  sourceName: string
  sourceAssetId: string | null
  sourceSha256: string
  segmentCount: number
  segments: OpenMontageClipTranscriptSegment[]
  speakers: string[]
  speakerLabelsComplete: boolean
  durationSec: number
  srtPath: string | null
  note: string
  noFabricatedSpeech: true
}

export interface OpenMontageClipSubtitleLine {
  id: string
  segmentId: string
  speaker: string
  speakerLabeled: boolean
  text: string
  sourceStartSec: number
  sourceEndSec: number
  startSec: number
  endSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
}

export interface OpenMontageClipSubtitlePolicy {
  aspectRatio: OpenMontageClipAspectRatio
  width: number
  height: number
  fontName: string
  fontSize: number
  sideMarginPx: number
  bottomMarginPx: number
  topMarginPx: number
  maxLines: 3
  maxCharsPerLine: number
  wrapStyle: 'manual'
  noFabricatedSpeech: true
  note: string
}

export interface OpenMontageClipCandidate {
  id: string
  order: number
  title: string
  sourceStartSec: number
  sourceEndSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  durationSec: number
  aspectRatio: OpenMontageClipAspectRatio
  width: number
  height: number
  fps: number
  segmentIds: string[]
  speakers: string[]
  text: string
  subtitleLines: OpenMontageClipSubtitleLine[]
  selectionReason: string
  score: number
  sourceTimecodePreserved: true
  noFabricatedSpeech: true
}

export interface OpenMontageClipLicenseRecord {
  ref: string
  assetId: string
  kind: 'source_video'
  name: string
  author: string
  license: string
  licenseUrl: string | null
  usageNotes: string
  sha256: string
  provenance: string
  declared: true
}

export interface OpenMontageClipProviderStatus {
  mode: 'local_ffmpeg_clips'
  label: string
  requestedProvider: string
  activeProvider: 'local-ffmpeg-clips'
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

export interface OpenMontageClipPipelineCapabilities {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
  activeProvider: 'local-ffmpeg-clips'
  transcriptMode: 'embedded_or_provided_only'
  localOnly: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  missingTools: string[]
  note: string
}

export interface OpenMontageClipTemplateAvailability {
  pipeline: OpenMontageClipPipeline
  available: boolean
  disabledReasons: string[]
  manifestName: string | null
  manifestVersion: string | null
  manifestHash: string | null
  playbooks: OpenMontageMediaManifestInfo['compatiblePlaybooks']
  requiredTools: string[]
  localTools: string[]
  remoteTools: string[]
  providerOptions: Array<{ value: string; label: string; available: boolean; reason: string }>
  rendererAvailable: boolean
  rendererReason: string | null
}

export interface OpenMontageClipPipelineExtraction {
  version: '1.0'
  pipeline: OpenMontageClipPipeline
  projectTitle: string
  brief: string
  playbook: string
  playbookSource: 'recommended' | 'also_works' | 'custom'
  aspectRatio: OpenMontageClipAspectRatio
  width: number
  height: number
  fps: number
  requestedCandidateCount: number
  minClipDurationSec: number
  maxClipDurationSec: number
  manifest: OpenMontageMediaManifestInfo
  sourceVideo: OpenMontageClipSourceVideo
  transcript: OpenMontageClipTranscript
  subtitlePolicy: OpenMontageClipSubtitlePolicy
  candidates: OpenMontageClipCandidate[]
  licenses: OpenMontageClipLicenseRecord[]
  budget: OpenMontageMediaBudgetPlan
  provider: OpenMontageClipProviderStatus
  capabilities: OpenMontageClipPipelineCapabilities
  warnings: string[]
  redactionCount: number
  notes: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageClipRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  ffmpegStageNote: string
}

export interface OpenMontageClipCandidateRenderOutput {
  candidateId: string
  order: number
  title: string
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
  sourceStartSec: number
  sourceEndSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  segmentIds: string[]
  speakers: string[]
  subtitlePath: string
  subtitleSrtPath: string
  subtitleLineCount: number
  subtitleEventCount: number
  subtitleWithinBounds: true
  sourceTimecodePreserved: true
  noFabricatedSpeech: true
  createdAt: string
}

export interface OpenMontageClipPipelineRenderOutput {
  path: string
  fileName: string
  mimeType: 'video/mp4'
  candidateCount: number
  totalDurationSeconds: number
  sourceAssetId: string
  transcriptOrigin: OpenMontageClipTranscriptOrigin
  licenseCount: number
  candidates: OpenMontageClipCandidateRenderOutput[]
  transcriptPath: string
  candidatesPath: string
  licensesPath: string
  budgetPath: string
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageClipPipelineRenderState {
  projectId: string
  pipeline: OpenMontageClipPipeline
  status: 'pending' | 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  output: OpenMontageClipPipelineRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageClipPipelineImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageClipPipelineExtraction
  render: OpenMontageClipPipelineRenderState | null
  renderOptions: OpenMontageClipRenderOptions
}

export interface RenderOpenMontageClipPipelineInput {
  clientRequestId: string
  approvePlan: true
}

export interface RenderOpenMontageClipPipelineResult {
  projectId: string
  render: OpenMontageClipPipelineRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageClipPipelineImportResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageClipPipelineExtraction
  duplicate?: boolean
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export type ImportOpenMontageClipPipelineResult = OpenMontageClipPipelineImportResult

export const OPENMONTAGE_CLIP_PIPELINE_LABELS: Record<OpenMontageClipPipeline, string> = {
  'clip-factory': '长视频精彩切片',
  'podcast-repurpose': '播客切片再利用',
}
