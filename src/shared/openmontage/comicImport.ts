import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export type OpenMontageComicMotionMode = 'static_motion' | 'muse_image_to_video'

export interface OpenMontageComicDialogueLine {
  speakerId: string
  speakerName: string
  text: string
}

export interface OpenMontageComicMotionSpec {
  zoomFrom: number
  zoomTo: number
  panFromX: number
  panFromY: number
  panToX: number
  panToY: number
}

export interface OpenMontageComicShot {
  id: string
  order: number
  panelIndex: number
  scene: string
  caption: string
  dialogues: OpenMontageComicDialogueLine[]
  imageRef: string
  assetId: string | null
  imageState: 'present' | 'missing'
  mimeType: string | null
  characterIds: string[]
  characterNames: string[]
  durationSec: number
  narrationText: string
  motion: OpenMontageComicMotionSpec
}

export interface OpenMontageComicCharacterReference {
  id: string
  name: string
  description: string
  referenceRefs: string[]
  referenceAssetIds: string[]
  referenceState: 'present' | 'missing' | 'none'
}

export interface OpenMontageComicStyleReference {
  id: string
  name: string
  category: string
  description: string
  colors: string
  lines: string
  characterProportion: string
  positivePrompt: string
  negativePrompt: string
}

export interface OpenMontageComicExtraction {
  version: '1.0'
  sourceProjectId: string
  sourceTitle: string
  sourceRevision: number
  comicTitle: string
  comicDescription: string
  aspectRatio: string
  pageCount: number
  characters: OpenMontageComicCharacterReference[]
  style: OpenMontageComicStyleReference
  shots: OpenMontageComicShot[]
  warnings: string[]
  dialogueCount: number
  estimatedDurationSec: number
  paidCalls: false
}

export interface OpenMontageComicMotionAttempt {
  attempt: number
  status: 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string
  error: string | null
  outputPath: string | null
  durationSec: number | null
  provider: string
}

export interface OpenMontageComicMotionShotState {
  shotId: string
  panelIndex: number
  status: 'pending' | 'succeeded' | 'failed'
  attempts: OpenMontageComicMotionAttempt[]
  outputPath: string | null
  durationSec: number | null
  inputHash: string
  provider: string | null
  dialogueLines: number
}

export interface OpenMontageComicMotionOutput {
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
  shotCount: number
  createdAt: string
}

export interface OpenMontageComicMotionState {
  projectId: string
  mode: OpenMontageComicMotionMode
  status: 'pending' | 'rendering' | 'partial' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  maxRetries: number
  allowRemoteAssets: boolean
  shots: OpenMontageComicMotionShotState[]
  succeededShots: number
  failedShots: number
  output: OpenMontageComicMotionOutput | null
  warnings: string[]
  paidCalls: boolean
  networkUsed: boolean
  remoteCalls: number
  createdAt: string
  updatedAt: string
}

export interface OpenMontageComicImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageComicExtraction
  motion: OpenMontageComicMotionState | null
  motionOptions: {
    staticMotionAvailable: boolean
    staticMotionReason: string | null
    museAvailable: boolean
    museReason: string | null
  }
}

export interface ImportOpenMontageComicProjectInput {
  clientRequestId: string
  comicProjectId: string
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

export interface ImportOpenMontageComicProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageComicExtraction
  duplicate?: boolean
  paidCalls?: false
}

export interface RenderOpenMontageComicMotionInput {
  clientRequestId: string
  mode: OpenMontageComicMotionMode
  approvePlan: boolean
  allowRemoteAssets?: boolean
  maxRetries?: number
  retryFailedOnly?: boolean
}

export interface RenderOpenMontageComicMotionResult {
  projectId: string
  motion: OpenMontageComicMotionState
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
}
