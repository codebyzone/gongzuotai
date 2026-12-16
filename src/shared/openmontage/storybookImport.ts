import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export type OpenMontageStorybookMotionMode = 'local_page_motion' | 'muse_image_to_video'
export type OpenMontageStorybookVariant = 'zh-CN' | 'en-US' | 'bilingual'

export interface OpenMontageStorybookTranslationRef {
  state: 'available' | 'missing' | 'stale'
  title: string
  text: string
  translationRevision: number | null
  sourceTextRevision: number | null
}

export interface OpenMontageStorybookAudioRef {
  language: 'zh-CN' | 'en-US'
  voiceKey: string
  assetId: string | null
  durationMs: number | null
  sourceTextRevision: number | null
  state: 'available' | 'missing' | 'stale' | 'unavailable'
}

export interface OpenMontageStorybookMotionSpec {
  zoomFrom: number
  zoomTo: number
  panFromX: number
  panFromY: number
  panToX: number
  panToY: number
}

export interface OpenMontageStorybookPage {
  id: string
  order: number
  pageNo: number
  pageType: string
  title: string
  text: string
  visualBrief: string
  scene: string
  composition: string
  characterIds: string[]
  characterNames: string[]
  imageRef: string
  imageAssetId: string | null
  imageState: 'present' | 'missing'
  imagePrivate: true
  mimeType: string | null
  imageRevision: number
  textRevision: number
  translation: OpenMontageStorybookTranslationRef
  audio: {
    zh: OpenMontageStorybookAudioRef | null
    en: OpenMontageStorybookAudioRef | null
  }
  durationSec: number
  narrationZh: string
  narrationEn: string | null
  motion: OpenMontageStorybookMotionSpec
}

export interface OpenMontageStorybookCharacter {
  id: string
  name: string
  description: string
  referenceRef: string | null
  referenceAssetId: string | null
  referenceState: 'present' | 'missing' | 'none'
  private: true
}

export interface OpenMontageStorybookStyle {
  style: string
  palette: string
  continuityRules: string
}

export interface OpenMontageStorybookLanguages {
  zh: { available: boolean; pageCount: number }
  en: { available: boolean; pageCount: number; missingPages: number[] }
  bilingual: { available: boolean; missingPages: number[] }
}

export interface OpenMontageStorybookAudioSummary {
  existingZhPages: number
  existingEnPages: number
}

export interface OpenMontageStorybookPrivateMaterial {
  pageImages: number
  referenceImages: number
  audioAssets: number
  policy: 'local_only_by_default'
}

export interface OpenMontageStorybookExtraction {
  version: '1.0'
  sourceProjectId: string
  sourceTitle: string
  sourceRevision: number
  bookTitle: string
  bookSummary: string
  protagonistName: string
  ageBand: string
  aspectRatio: string
  pageCount: number
  characterCount: number
  style: OpenMontageStorybookStyle
  characters: OpenMontageStorybookCharacter[]
  pages: OpenMontageStorybookPage[]
  languages: OpenMontageStorybookLanguages
  audioSummary: OpenMontageStorybookAudioSummary
  privateMaterial: OpenMontageStorybookPrivateMaterial
  warnings: string[]
  estimatedDurationSec: number
  paidCalls: false
}

export interface OpenMontageStorybookMotionAttempt {
  attempt: number
  status: 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string
  error: string | null
  outputPath: string | null
  durationSec: number | null
  provider: string
}

export interface OpenMontageStorybookMotionPageState {
  pageId: string
  pageNo: number
  status: 'pending' | 'succeeded' | 'failed'
  attempts: OpenMontageStorybookMotionAttempt[]
  outputPath: string | null
  durationSec: number | null
  inputHash: string
  provider: string | null
  subtitleLines: number
  narrationSource: 'existing-audio' | 'local-synthesis' | 'mixed' | 'none'
}

export interface OpenMontageStorybookMotionOutput {
  path: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256: string
  durationSeconds: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  pageCount: number
  variant: OpenMontageStorybookVariant
  createdAt: string
}

export interface OpenMontageStorybookMotionState {
  projectId: string
  mode: OpenMontageStorybookMotionMode
  variant: OpenMontageStorybookVariant
  status: 'pending' | 'rendering' | 'partial' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  maxRetries: number
  allowRemoteAssets: boolean
  pages: OpenMontageStorybookMotionPageState[]
  succeededPages: number
  failedPages: number
  output: OpenMontageStorybookMotionOutput | null
  warnings: string[]
  paidCalls: boolean
  networkUsed: boolean
  remoteCalls: number
  privateAssetsExported: boolean
  createdAt: string
  updatedAt: string
}

export interface OpenMontageStorybookImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageStorybookExtraction
  motion: OpenMontageStorybookMotionState | null
  motionOptions: {
    localMotionAvailable: boolean
    localMotionReason: string | null
    museAvailable: boolean
    museReason: string | null
  }
}

export interface ImportOpenMontageStorybookProjectInput {
  clientRequestId: string
  storybookProjectId: string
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
}

export interface ImportOpenMontageStorybookProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageStorybookExtraction
  duplicate?: boolean
  paidCalls?: false
}

export interface RenderOpenMontageStorybookMotionInput {
  clientRequestId: string
  mode: OpenMontageStorybookMotionMode
  variant: OpenMontageStorybookVariant
  approvePlan: boolean
  allowRemoteAssets?: boolean
  maxRetries?: number
  retryFailedOnly?: boolean
}

export interface RenderOpenMontageStorybookMotionResult {
  projectId: string
  motion: OpenMontageStorybookMotionState
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
  privateAssetsExported: boolean
}
