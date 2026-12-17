import type {
  OpenMontageClipLicenseRecord,
  OpenMontageClipSourceVideo,
  OpenMontageClipSubtitleLine,
  OpenMontageClipSubtitlePolicy,
  OpenMontageClipTranscript,
} from './clipPipeline'
import type {
  OpenMontageMediaBudgetPlan,
  OpenMontageMediaManifestInfo,
} from './mediaPipeline'
import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_LOCALIZATION_DUB_PIPELINE = 'localization-dub'
export type OpenMontageLocalizationDubPipeline = typeof OPENMONTAGE_LOCALIZATION_DUB_PIPELINE

export const OPENMONTAGE_LOCALIZATION_DUB_SOURCE_TYPE = 'localization_dub'

export const OPENMONTAGE_DUB_LANGUAGES = ['zh-CN', 'en-US'] as const
export type OpenMontageDubLanguage = (typeof OPENMONTAGE_DUB_LANGUAGES)[number]

export const OPENMONTAGE_DUB_ASPECT_RATIOS = ['9:16', '1:1', '16:9'] as const
export type OpenMontageDubAspectRatio = (typeof OPENMONTAGE_DUB_ASPECT_RATIOS)[number]

export const OPENMONTAGE_LOCALIZATION_DUB_LOCAL_TOOLS = [
  'transcriber',
  'subtitle_gen',
  'tts_selector',
  'video_compose',
  'audio_mixer',
] as const

export const OPENMONTAGE_LOCALIZATION_DUB_UNSUPPORTED_TOOLS = [
  'lip_sync',
  'frame_sampler',
  'scene_detect',
  'audio_enhance',
  'video_trimmer',
] as const

export const OPENMONTAGE_DUB_TRANSCRIPT_MODES = ['pasted', 'asset', 'embedded'] as const

export interface OpenMontageDubSourceVideoInput {
  assetId: string
  license: string
  licenseUrl?: string
  author?: string
  usageNotes?: string
  sourceKind?: string
}

export interface OpenMontageDubTranscriptInput {
  assetId?: string
  text?: string
  mode?: string
}

export interface OpenMontageDubConsentInput {
  sourceRightsAuthorized?: boolean
  translationAuthorized?: boolean
  voiceSynthesisAuthorized?: boolean
  consentNotes?: string
  costConfirmed?: boolean
}

export interface ImportOpenMontageLocalizationDubProjectInput {
  clientRequestId: string
  pipeline: OpenMontageLocalizationDubPipeline | string
  title?: string
  brief?: string
  playbook?: string
  targetLanguage: OpenMontageDubLanguage | string
  sourceLanguage?: OpenMontageDubLanguage | 'auto' | string
  requestedProvider?: string
  requestedTranslationBackendId?: string
  requestedTtsProvider?: string
  requestedVoiceId?: string
  notes?: string
  sourceVideo: OpenMontageDubSourceVideoInput
  transcript?: OpenMontageDubTranscriptInput
  consent: OpenMontageDubConsentInput
  budget?: {
    currency?: string
    capMinor?: number
  }
  sourceAssetIds?: string[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
}

export interface OpenMontageDubConsent {
  sourceRightsAuthorized: true
  translationAuthorized: true
  voiceSynthesisAuthorized: true
  consentNotes: string
  costConfirmed: true
  currency: string
  capMinor: number
  note: string
}

export interface OpenMontageDubTranslationBackendInfo {
  backendId: string | null
  backendKind: 'muse2api' | 'llm-text'
  providerId: string
  model: string
  isLocal: true
  loopback: true
  baseUrlHost: 'loopback'
}

export interface OpenMontageDubTtsVoice {
  id: string
  label: string
  language: OpenMontageDubLanguage
  isLocal: true
}

export interface OpenMontageDubTtsProviderOption {
  value: string
  label: string
  providerId: string
  isLocal: true
  languages: OpenMontageDubLanguage[]
  voices: OpenMontageDubTtsVoice[]
}

export interface OpenMontageDubTranslationSegment {
  id: string
  index: number
  startSec: number
  endSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  speaker: string
  speakerLabeled: boolean
  sourceText: string
  translatedText: string
  targetCharCount: number
  targetWordCount: number
}

export interface OpenMontageDubTranslation {
  mode: 'local_llm_translation'
  backend: OpenMontageDubTranslationBackendInfo
  sourceLanguage: OpenMontageDubLanguage
  targetLanguage: OpenMontageDubLanguage
  callCount: 1
  promptVersion: 'localization-dub-v1'
  segments: OpenMontageDubTranslationSegment[]
  localOnly: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  note: string
}

export interface OpenMontageDubAlignmentSegment {
  id: string
  order: number
  transcriptSegmentId: string
  startSec: number
  endSec: number
  sourceStartTimecode: string
  sourceEndTimecode: string
  durationSec: number
  speaker: string
  speakerLabeled: boolean
  sourceText: string
  translatedText: string
  subtitleLines: OpenMontageClipSubtitleLine[]
}

export interface OpenMontageDubAlignmentPlan {
  mode: 'preserve_source_segment_timing'
  totalDurationSec: number
  sourceVideoDurationSec: number
  segmentCount: number
  segments: OpenMontageDubAlignmentSegment[]
  timingToleranceSec: 0
  subtitleLanguage: OpenMontageDubLanguage
  note: string
}

export interface OpenMontageDubLipSyncCapability {
  mode: 'lipsync_disabled_unverified'
  available: false
  providerLipSyncUsed: false
  interfaceVerified: false
  manualReviewRequired: true
  manualReviewInstructions: string
  note: string
}

export interface OpenMontageDubCapabilities {
  localRenderAvailable: boolean
  localRenderReason: string | null
  ffmpegPath: string
  ffprobePath: string
  transcriptMode: 'embedded_or_provided_only'
  translationAvailable: boolean
  translationProvider: OpenMontageDubTranslationBackendInfo | null
  translationReason: string | null
  ttsAvailable: boolean
  ttsReason: string | null
  ttsProviders: OpenMontageDubTtsProviderOption[]
  lipSyncAvailable: false
  activeProvider: 'local-ffmpeg-dub'
  localOnly: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  missingTools: string[]
  note: string
}

export interface OpenMontageDubProviderStatus {
  mode: 'local_ffmpeg_localization_dub'
  label: string
  requestedProvider: string
  activeProvider: 'local-ffmpeg-dub'
  translationBackend: OpenMontageDubTranslationBackendInfo
  ttsProviderId: string
  ttsVoiceId: string | null
  ttsLocal: true
  lipSync: OpenMontageDubLipSyncCapability
  remoteProvidersAvailable: false
  remoteRequested: string[]
  voiceCloned: false
  providerLipSyncUsed: false
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  tools: Array<{
    name: string
    available: boolean
    kind: 'local' | 'unsupported_local' | 'provider_disabled'
    reason: string
  }>
  disabledReasons: string[]
  note: string
}

export interface OpenMontageDubTemplateAvailability {
  pipeline: OpenMontageLocalizationDubPipeline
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
  translationAvailable: boolean
  translationProvider: OpenMontageDubTranslationBackendInfo | null
  translationReason: string | null
  ttsAvailable: boolean
  ttsReason: string | null
  ttsProviders: OpenMontageDubTtsProviderOption[]
  lipSyncMode: OpenMontageDubLipSyncCapability['mode']
  note: string
}

export interface OpenMontageLocalizationDubExtraction {
  version: '1.0'
  pipeline: OpenMontageLocalizationDubPipeline
  projectTitle: string
  brief: string
  playbook: string
  playbookSource: 'recommended' | 'also_works' | 'custom'
  sourceLanguage: OpenMontageDubLanguage
  targetLanguage: OpenMontageDubLanguage
  aspectRatio: OpenMontageDubAspectRatio
  width: number
  height: number
  fps: number
  manifest: OpenMontageMediaManifestInfo
  sourceVideo: OpenMontageClipSourceVideo
  transcript: OpenMontageClipTranscript
  translation: OpenMontageDubTranslation
  alignmentPlan: OpenMontageDubAlignmentPlan
  subtitlePolicy: OpenMontageClipSubtitlePolicy
  consent: OpenMontageDubConsent
  licenses: OpenMontageClipLicenseRecord[]
  budget: OpenMontageMediaBudgetPlan
  provider: OpenMontageDubProviderStatus
  capabilities: OpenMontageDubCapabilities
  warnings: string[]
  redactionCount: number
  notes: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageDubSegmentRenderResult {
  id: string
  order: number
  transcriptSegmentId: string
  startSec: number
  endSec: number
  durationSec: number
  speaker: string
  sourceText: string
  translatedText: string
  subtitleLineCount: number
  ttsProviderId: string
  ttsVoiceId: string
  ttsLanguage: OpenMontageDubLanguage
  ttsSourceDurationSec: number
  ttsDurationSec: number
  alignmentMode: 'native' | 'time_compressed' | 'padded'
  speedFactor: number
  audioStartSec: number
  audioEndSec: number
  withinSegment: true
  audioSha256: string
  audioSizeBytes: number
}

export interface OpenMontageDubReview {
  required: true
  confirmed: true
  confirmedAt: string
  method: 'manual'
  outcome: 'accepted'
  translationReviewConfirmed: true
  timingReviewConfirmed: true
  pronunciationReviewConfirmed: true
  instructions: string
  note: string
}

export interface OpenMontageDubRenderOutput {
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
  originalPath: string
  originalFileName: string
  originalSizeBytes: number
  originalSha256: string
  originalSubtitleSrtPath: string
  targetSubtitleSrtPath: string
  subtitlePath: string
  subtitleLineCount: number
  subtitleEventCount: number
  subtitleWithinBounds: true
  transcriptOrigin: OpenMontageClipTranscript['origin']
  sourceLanguage: OpenMontageDubLanguage
  targetLanguage: OpenMontageDubLanguage
  translationBackend: OpenMontageDubTranslationBackendInfo
  ttsProviderId: string
  ttsVoiceId: string
  segments: OpenMontageDubSegmentRenderResult[]
  segmentCount: number
  allSegmentsWithinTiming: true
  timingMaxDriftSec: number
  sourceTimingPreserved: true
  originalAudioReplaced: true
  originalAudioRetained: false
  voiceCloned: false
  providerLipSyncUsed: false
  translationActual: true
  translationSourceSegmentsPreserved: true
  review: OpenMontageDubReview
  planPath: string
  licensesPath: string
  consentPath: string
  budgetPath: string
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageLocalizationDubRenderState {
  projectId: string
  pipeline: OpenMontageLocalizationDubPipeline
  status: 'pending' | 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  translationReviewConfirmed: boolean
  timingReviewConfirmed: boolean
  pronunciationReviewConfirmed: boolean
  review: OpenMontageDubReview | null
  planHash: string
  output: OpenMontageDubRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageLocalizationDubRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  ffmpegStageNote: string
  reviewRequired: true
  lipSyncAvailable: false
}

export interface OpenMontageLocalizationDubImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageLocalizationDubExtraction
  render: OpenMontageLocalizationDubRenderState | null
  renderOptions: OpenMontageLocalizationDubRenderOptions
}

export interface RenderOpenMontageLocalizationDubInput {
  clientRequestId: string
  approvePlan: true
  translationReviewConfirmed: true
  timingReviewConfirmed: true
  pronunciationReviewConfirmed: true
}

export interface RenderOpenMontageLocalizationDubResult {
  projectId: string
  render: OpenMontageLocalizationDubRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageLocalizationDubImportResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageLocalizationDubExtraction
  duplicate?: boolean
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export type ImportOpenMontageLocalizationDubResult = OpenMontageLocalizationDubImportResult

export const OPENMONTAGE_LOCALIZATION_DUB_LABEL = '视频翻译与配音'

export const OPENMONTAGE_DUB_LANGUAGE_LABELS: Record<OpenMontageDubLanguage, string> = {
  'zh-CN': '中文',
  'en-US': 'English',
}
