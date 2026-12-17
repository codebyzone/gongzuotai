export const OPENMONTAGE_BATCH_STATUSES = ['draft', 'running', 'awaiting_approval', 'completed', 'cancelled'] as const
export type OpenMontageBatchStatus = (typeof OPENMONTAGE_BATCH_STATUSES)[number]

export const OPENMONTAGE_BATCH_ITEM_STATUSES = ['pending', 'queued', 'running', 'awaiting_approval', 'blocked', 'succeeded', 'failed', 'cancelled'] as const
export type OpenMontageBatchItemStatus = (typeof OPENMONTAGE_BATCH_ITEM_STATUSES)[number]

export const OPENMONTAGE_BATCH_MAX_PROJECTS = 50
export const OPENMONTAGE_BATCH_MIN_CONCURRENCY = 1
export const OPENMONTAGE_BATCH_MAX_CONCURRENCY = 8
export const OPENMONTAGE_BATCH_ATTEMPTABLE_STAGE_STATUSES = ['pending', 'approved', 'failed', 'paused', 'cancelled'] as const

export interface OpenMontageBatchBudget {
  currency: string
  totalCapMinor: number
  requirePaidApproval: boolean
}

export interface OpenMontageBatchAllocation {
  projectId: string
  capMinor: number
}

export interface OpenMontageProductionBatchItem {
  batchId: string
  projectId: string
  position: number
  status: OpenMontageBatchItemStatus
  budgetCurrency: string
  budgetCapMinor: number
  taskId: string | null
  requestId: string | null
  stageKey: string | null
  stageRevision: number | null
  step: number
  startedAt: string | null
  finishedAt: string | null
  errorCode: string | null
  errorMessage: string | null
  updatedAt: string
}

export interface OpenMontageProductionBatchItemView extends OpenMontageProductionBatchItem {
  projectTitle: string | null
  projectStatus: string | null
  projectRevision: number | null
  currentStage: string | null
  committedMinor: number
  remainingMinor: number
  needsApproval: boolean
}

export interface OpenMontageProductionBatchSummary {
  itemCount: number
  pending: number
  queued: number
  running: number
  awaitingApproval: number
  blocked: number
  succeeded: number
  failed: number
  cancelled: number
}

export interface OpenMontageProductionBatchView {
  id: string
  name: string
  status: OpenMontageBatchStatus
  concurrencyLimit: number
  budget: OpenMontageBatchBudget
  allocatedMinor: number
  committedMinor: number
  items: OpenMontageProductionBatchItemView[]
  summary: OpenMontageProductionBatchSummary
  createdAt: string
  updatedAt: string
  paidCalls: false
}

export const OPENMONTAGE_RENDER_RUNTIME_IDS = ['local-ffmpeg', 'hyperframes', '3d'] as const
export type OpenMontageRenderRuntimeId = (typeof OPENMONTAGE_RENDER_RUNTIME_IDS)[number]

export interface OpenMontageRenderRuntimeStatus {
  id: OpenMontageRenderRuntimeId
  label: string
  kind: 'video' | '3d'
  implemented: boolean
  verified: boolean
  selectable: boolean
  reason: string | null
  checkedAt: string
}

export interface OpenMontageRenderRuntimeCatalog {
  runtimes: OpenMontageRenderRuntimeStatus[]
  defaultRuntime: OpenMontageRenderRuntimeId | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export const OPENMONTAGE_RENDER_OUTPUT_ASPECTS = ['16:9', '9:16', '1:1'] as const
export type OpenMontageRenderAspect = (typeof OPENMONTAGE_RENDER_OUTPUT_ASPECTS)[number]

export const OPENMONTAGE_RENDER_ASPECT_DIMENSIONS: Record<OpenMontageRenderAspect, { width: number; height: number }> = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 720, height: 720 },
}

export const OPENMONTAGE_RENDER_OUTPUT_KINDS = ['preview', 'aspect'] as const
export type OpenMontageRenderOutputKind = (typeof OPENMONTAGE_RENDER_OUTPUT_KINDS)[number]

export interface OpenMontageRenderOutput {
  id: string
  projectId: string
  kind: OpenMontageRenderOutputKind
  runtime: OpenMontageRenderRuntimeId
  aspect: OpenMontageRenderAspect | 'source'
  label: string
  width: number
  height: number
  durationSeconds: number
  mimeType: string
  fileName: string
  relativePath: string
  sizeBytes: number
  sha256: string
  sourceSha256: string
  createdAt: string
}

export interface OpenMontageRenderSourceSummary {
  relativePath: string
  width: number
  height: number
  durationSeconds: number
  sizeBytes: number
  sha256: string
}
