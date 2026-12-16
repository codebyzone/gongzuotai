import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_REFERENCE_SOURCE_MODES = ['asset', 'url'] as const
export type OpenMontageReferenceSourceMode = (typeof OPENMONTAGE_REFERENCE_SOURCE_MODES)[number]

export const OPENMONTAGE_REFERENCE_CONCEPT_IDS = ['concept-structure', 'concept-treatment', 'concept-counter'] as const
export type OpenMontageReferenceConceptId = (typeof OPENMONTAGE_REFERENCE_CONCEPT_IDS)[number]

export const OPENMONTAGE_REFERENCE_PREVIEW_DURATION_SEC = 12

export interface ImportOpenMontageReferenceProjectInput {
  clientRequestId: string
  pipeline: string
  title?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: Record<string, unknown>
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
  sourceMode: OpenMontageReferenceSourceMode
  assetId?: string
  sourceUrl?: string
  sourceLabel?: string
  sourceRightsConfirmed: boolean
  rightsNote: string
  sourceLicense?: string
  sourceAttribution?: string
  brief: string
  transcriptText?: string
  notes?: string
}

export interface ImportOpenMontageReferenceProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageReferenceExtraction
  duplicate?: boolean
  paidCalls?: false
}

export interface OpenMontageReferenceSourceInfo {
  mode: OpenMontageReferenceSourceMode
  assetId: string | null
  url: string | null
  label: string
  fileName: string
  mimeType: string
  sha256: string
  sizeBytes: number
  rights: {
    confirmed: true
    note: string
    license: string | null
    attribution: string | null
  }
  downloaded: boolean
  remoteFetchUsed: boolean
  remoteCalls: number
  networkUsed: boolean
}

export interface OpenMontageReferenceMediaInfo {
  width: number
  height: number
  aspectRatio: string
  fps: number
  durationSec: number
  videoCodec: string
  audioCodec: string | null
  hasAudio: boolean
  hasEmbeddedSubtitle: boolean
}

export interface OpenMontageReferenceKeyframe {
  id: string
  fileName: string
  relativePath: string
  shotIndex: number
  timestampSec: number
  timecode: string
  width: number
  height: number
  sizeBytes: number
  sha256: string
}

export interface OpenMontageReferenceContactSheet {
  fileName: string
  relativePath: string
  width: number
  height: number
  sizeBytes: number
  sha256: string
}

export interface OpenMontageReferenceShot {
  id: string
  index: number
  startSec: number
  endSec: number
  durationSec: number
  keyframeId: string | null
}

export interface OpenMontageReferenceShotsInfo {
  count: number
  averageSec: number
  minSec: number
  maxSec: number
  blitzCutCount: number
  cutsPerMinute: number
  detectionMethod: 'scene_detect' | 'uniform_fallback'
  cutTimestamps: number[]
  items: OpenMontageReferenceShot[]
}

export interface OpenMontageReferenceRhythmInfo {
  audioAnalyzed: boolean
  bpm: number | null
  beatCount: number
  downbeatCount: number
  dropTimestamps: number[]
  energyCurve: Array<{ sec: number; rms: number }>
  recommendedPacingMode: 'dynamic' | 'balanced' | 'calm'
  averageShotSec: number
  minShotSec: number
  maxShotSec: number
  blitzCutCount: number
  note: string
}

export interface OpenMontageReferenceTranscriptSegment {
  index: number
  startSec: number | null
  endSec: number | null
  text: string
}

export interface OpenMontageReferenceTranscriptInfo {
  status: 'extracted' | 'not_available'
  origin: 'embedded_subtitle' | 'provided_transcript' | 'none'
  language: 'zh-CN' | 'en-US' | 'unknown'
  segmentCount: number
  segments: OpenMontageReferenceTranscriptSegment[]
  text: string
  reason: string | null
}

export interface OpenMontageReferenceFiveAspect {
  method: 'local_telemetry_only'
  subject: string
  subjectMotion: string
  scene: string
  spatialFraming: string
  camera: string
  manualReviewRequired: true
  note: string
}

export interface OpenMontageReferenceConceptCostLine {
  item: string
  provider: string
  costMinor: 0
  note: string
}

export interface OpenMontageReferenceConcept {
  id: OpenMontageReferenceConceptId
  title: string
  differentiationPattern:
    | 'same_structure_different_subject'
    | 'same_rhythm_different_treatment'
    | 'same_subject_counter_angle'
  inspiredBy: string
  creativeTwist: string
  visualTreatment: string
  storyBeats: string[]
  durationSec: number
  estimatedCost: {
    currency: 'CNY'
    totalMinor: 0
    paidCalls: false
    lines: OpenMontageReferenceConceptCostLine[]
    note: string
  }
  honestAssessment: string
  noFrameByFrameCopy: true
}

export interface OpenMontageReferenceAnalysisReport {
  schemaVersion: '1.0'
  generatedAt: string
  method: 'local_ffprobe_ffmpeg'
  analystSkill: 'video-reference-analyst'
  media: OpenMontageReferenceMediaInfo
  shots: OpenMontageReferenceShotsInfo
  rhythm: OpenMontageReferenceRhythmInfo
  keyframes: OpenMontageReferenceKeyframe[]
  contactSheet: OpenMontageReferenceContactSheet | null
  transcript: OpenMontageReferenceTranscriptInfo
  fiveAspect: OpenMontageReferenceFiveAspect
  practicalNotes: string[]
  noFrameByFramePromise: true
  paidCalls: false
  remoteCalls: number
  networkUsed: boolean
}

export interface OpenMontageReferenceExtraction {
  version: '1.0'
  projectTitle: string
  briefText: string
  source: OpenMontageReferenceSourceInfo
  report: OpenMontageReferenceAnalysisReport
  concepts: OpenMontageReferenceConcept[]
  preview: {
    requestedUpstreamSampleFirst: true
    durationSec: number
    conceptIds: OpenMontageReferenceConceptId[]
    note: string
    noFrameByFrameCopy: true
  }
  warnings: string[]
  notes: string | null
  paidCalls: false
  remoteFetchUsed: boolean
  remoteCalls: number
  networkUsed: boolean
  generatedAt: string
}

export interface OpenMontageReferencePreviewOutput {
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
  conceptId: OpenMontageReferenceConceptId
  conceptTitle: string
  keyframeCount: number
  sourceSha256: string
  noFrameByFrameCopy: true
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  subtitlesBurnedIn: true
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageReferencePreviewState {
  projectId: string
  conceptId: OpenMontageReferenceConceptId
  status: 'rendering' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  output: OpenMontageReferencePreviewOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  noFrameByFrameCopy: true
  createdAt: string
  updatedAt: string
}

export interface OpenMontageReferencePreviewOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  conceptIds: OpenMontageReferenceConceptId[]
  previewDurationSec: number
}

export interface OpenMontageReferenceImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageReferenceExtraction
  preview: OpenMontageReferencePreviewState | null
  previewOptions: OpenMontageReferencePreviewOptions
}

export interface RenderOpenMontageReferencePreviewInput {
  clientRequestId: string
  conceptId: OpenMontageReferenceConceptId
  approvePlan: true
}

export interface RenderOpenMontageReferencePreviewResult {
  projectId: string
  preview: OpenMontageReferencePreviewState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  noFrameByFrameCopy: true
}
