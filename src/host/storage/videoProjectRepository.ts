import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type {
  OpenMontageImportAssetSnapshot,
  OpenMontageImportLicenseSnapshot,
  OpenMontageImportRetentionPolicy,
  OpenMontageImportSourceStatus,
  OpenMontageImportSourceType,
  OpenMontageImportTextSnapshot,
} from '../../shared/openmontage/import'
import type { OpenMontageGzhExtraction } from '../../shared/openmontage/gzhImport'
import type { OpenMontageComicExtraction, OpenMontageComicMotionState } from '../../shared/openmontage/comicImport'
import type { OpenMontageStorybookExtraction, OpenMontageStorybookMotionState } from '../../shared/openmontage/storybookImport'
import type { OpenMontageHotspotExtraction } from '../../shared/openmontage/hotspotImport'
import type { OpenMontageGithubPromoExtraction, OpenMontageGithubPromoRenderState } from '../../shared/openmontage/githubPromo'
import type { OpenMontageReferenceExtraction, OpenMontageReferencePreviewState } from '../../shared/openmontage/referenceAnalysis'
import type { OpenMontageScreenDemoExtraction, OpenMontageScreenDemoRenderState } from '../../shared/openmontage/screenDemo'
import type {
  OpenMontageAnimationExtraction,
  OpenMontageAnimationPipeline,
  OpenMontageAnimationRenderState,
} from '../../shared/openmontage/animation'
import type {
  OpenMontageMediaPipeline,
  OpenMontageMediaPipelineExtraction,
  OpenMontageMediaPipelineRenderState,
} from '../../shared/openmontage/mediaPipeline'
import type {
  OpenMontageClipPipeline,
  OpenMontageClipPipelineExtraction,
  OpenMontageClipPipelineRenderState,
} from '../../shared/openmontage/clipPipeline'
import type {
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonPipeline,
  OpenMontageSpokespersonRenderState,
} from '../../shared/openmontage/spokespersonPipeline'
import type {
  OpenMontageLocalizationDubExtraction,
  OpenMontageLocalizationDubRenderState,
} from '../../shared/openmontage/localizationDub'
import { OPENMONTAGE_LOCALIZATION_DUB_PIPELINE } from '../../shared/openmontage/localizationDub'
import type {
  OpenMontageBatchItemStatus,
  OpenMontageBatchStatus,
  OpenMontageProductionBatchItem,
  OpenMontageRenderAspect,
  OpenMontageRenderOutput,
  OpenMontageRenderOutputKind,
  OpenMontageRenderRuntimeId,
} from '../../shared/openmontage/batch'
import {
  OPENMONTAGE_BATCH_ITEM_STATUSES,
  OPENMONTAGE_BATCH_STATUSES,
  OPENMONTAGE_RENDER_OUTPUT_ASPECTS,
  OPENMONTAGE_RENDER_OUTPUT_KINDS,
  OPENMONTAGE_RENDER_RUNTIME_IDS,
} from '../../shared/openmontage/batch'
import type {
  OpenMontageLibraryAsset,
  OpenMontageLibraryAssetKind,
  OpenMontageLibraryAssetVersion,
  OpenMontageLibrarySeries,
  OpenMontageLibraryTemplate,
  OpenMontageLibraryTemplateCostPolicy,
  OpenMontageLibraryTemplateSettings,
  OpenMontageLibraryTemplateVersion,
  OpenMontageProjectLibraryBindingSnapshot,
  OpenMontageProjectLibraryBindingView,
} from '../../shared/openmontage/library'

export type VideoProjectStatus =
  | 'draft'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'paused'
  | 'needs_reconciliation'
  | 'failed'
  | 'cancelling'
  | 'cancelled'
  | 'succeeded'

export type VideoStageStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'approved'
  | 'succeeded'
  | 'failed'
  | 'stale'
  | 'paused'
  | 'cancelled'

export type VideoRunStatus = 'active' | 'succeeded' | 'failed' | 'cancelled' | 'expired'
export type VideoApprovalDecision = 'approved' | 'rejected'
export type VideoCostStatus =
  | 'reserved'
  | 'submitted'
  | 'succeeded'
  | 'failed'
  | 'unknown'
  | 'released'
  | 'reconciled'
  | 'cancelled'
export type VideoEngineInstallState = 'missing' | 'staged' | 'installing' | 'installed' | 'incompatible' | 'failed' | 'cancelled'

export interface VideoProjectRecord {
  id: string
  title: string
  pipeline: string
  engineCommit: string
  manifestHash: string
  agentKind: string
  revision: number
  status: VideoProjectStatus
  currentStage: string | null
  sourceType: string | null
  sourceId: string | null
  sourceRevision: number | null
  settings: Record<string, unknown>
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export interface CreateVideoProjectInput {
  id?: string
  title?: string
  pipeline: string
  engineCommit: string
  manifestHash?: string
  agentKind?: string
  status?: VideoProjectStatus
  currentStage?: string | null
  sourceType?: string | null
  sourceId?: string | null
  sourceRevision?: number | null
  settings?: Record<string, unknown>
}

export interface UpdateVideoProjectInput {
  title?: string
  pipeline?: string
  engineCommit?: string
  manifestHash?: string
  agentKind?: string
  status?: VideoProjectStatus
  currentStage?: string | null
  sourceType?: string | null
  sourceId?: string | null
  sourceRevision?: number | null
  settings?: Record<string, unknown>
}

export interface ListVideoProjectsInput {
  status?: VideoProjectStatus
  includeArchived?: boolean
  limit?: number
  offset?: number
}

export interface VideoStageRecord {
  projectId: string
  stageKey: string
  stageRevision: number
  status: VideoStageStatus
  taskId: string | null
  checkpointRef: string | null
  checkpointHash: string | null
  attempt: number
  errorCode: string | null
  updatedAt: string
}

export interface StageTransitionInput {
  projectId: string
  stageKey: string
  stageRevision: number
  status: VideoStageStatus
  fromStatus?: VideoStageStatus | VideoStageStatus[]
  taskId?: string | null
  checkpointRef?: string | null
  checkpointHash?: string | null
  errorCode?: string | null
  incrementAttempt?: boolean
  event?: {
    runId?: string | null
    eventType: string
    payload?: Record<string, unknown>
  }
}

export interface VideoArtifactRecord {
  id: string
  projectId: string
  stageKey: string
  type: string
  artifactRevision: number
  relativePath: string
  sha256: string
  mime: string
  sizeBytes: number
  metadata: Record<string, unknown>
  assetId: string | null
  createdAt: string
}

export interface CreateVideoArtifactInput {
  id?: string
  projectId: string
  stageKey: string
  type: string
  artifactRevision?: number
  relativePath: string
  sha256: string
  mime: string
  sizeBytes?: number
  metadata?: Record<string, unknown>
  assetId?: string | null
}

export interface VideoApprovalRecord {
  id: string
  projectId: string
  stageKey: string
  stageRevision: number
  decision: VideoApprovalDecision
  actor: string
  artifactHash: string
  budgetHash: string
  comment: string
  approvedAt: string
}

export interface RecordVideoApprovalInput {
  id?: string
  projectId: string
  stageKey: string
  stageRevision: number
  decision: VideoApprovalDecision
  actor: string
  artifactHash: string
  budgetHash: string
  comment?: string
  expectedProjectRevision?: number
}

export interface VideoEventRecord {
  projectId: string
  seq: number
  runId: string | null
  eventType: string
  payload: Record<string, unknown>
  createdAt: string
}

export interface VideoEventSeqBounds {
  oldest: number
  latest: number
  count: number
}

export interface VideoProjectOperationRecord {
  scope: string
  clientRequestId: string
  projectId: string | null
  requestHash: string
  statusCode: number
  response: Record<string, unknown>
  createdAt: string
}

export interface RecordVideoProjectOperationInput {
  scope: string
  clientRequestId: string
  projectId?: string | null
  requestHash: string
  statusCode?: number
  response?: Record<string, unknown>
}

export type VideoDeliveryKind = 'video' | 'subtitles' | 'cover' | 'project_zip'

export interface VideoDeliveryRecord {
  id: string
  projectId: string
  composeArtifactId: string
  composeRevision: number
  bundleHash: string
  deliverable: VideoDeliveryKind
  format: string
  fileName: string
  relativePath: string
  mimeType: string
  sizeBytes: number
  sha256: string
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface RecordVideoDeliveryInput {
  id?: string
  projectId: string
  composeArtifactId: string
  composeRevision: number
  bundleHash: string
  deliverable: VideoDeliveryKind
  format: string
  fileName: string
  relativePath: string
  mimeType: string
  sizeBytes: number
  sha256: string
  metadata?: Record<string, unknown>
}

export interface VideoProjectImportSnapshotRecord {
  id: string
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number
  snapshotHash: string
  title: string
  text: OpenMontageImportTextSnapshot
  assets: OpenMontageImportAssetSnapshot[]
  license: OpenMontageImportLicenseSnapshot
  sourceStatus: OpenMontageImportSourceStatus
  capturedAt: string | null
  createdAt: string
}

export interface VideoProjectImportRecord {
  projectId: string
  snapshotId: string
  retentionPolicy: OpenMontageImportRetentionPolicy
  importVersion: number
  createdAt: string
  snapshot: VideoProjectImportSnapshotRecord
}

export interface EnsureVideoProjectImportSnapshotInput {
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number
  snapshotHash: string
  title: string
  text: OpenMontageImportTextSnapshot
  assets: OpenMontageImportAssetSnapshot[]
  license: OpenMontageImportLicenseSnapshot
  sourceStatus: OpenMontageImportSourceStatus
  capturedAt: string | null
}

export interface CreateVideoProjectImportLinkInput {
  projectId: string
  snapshotId: string
  retentionPolicy: OpenMontageImportRetentionPolicy
}

export interface VideoProjectGzhImportRecord {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageGzhExtraction
  researchSources: Record<string, unknown>[]
  createdAt: string
}

export interface VideoProjectComicImportRecord {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageComicExtraction
  createdAt: string
}

export interface SaveVideoProjectComicImportInput {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageComicExtraction
}

export interface VideoProjectComicMotionRecord {
  projectId: string
  state: OpenMontageComicMotionState
  output: OpenMontageComicMotionState['output']
  updatedAt: string
}

export interface VideoProjectStorybookImportRecord {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageStorybookExtraction
  createdAt: string
}

export interface SaveVideoProjectStorybookImportInput {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageStorybookExtraction
}

export interface VideoProjectStorybookMotionRecord {
  projectId: string
  state: OpenMontageStorybookMotionState
  output: OpenMontageStorybookMotionState['output']
  updatedAt: string
}

export interface VideoProjectHotspotImportRecord {
  projectId: string
  sourceTopicId: string
  sourceRevision: number
  sourceOrigin: 'favorite' | 'cache'
  extraction: OpenMontageHotspotExtraction
  researchSources: Record<string, unknown>[]
  approvedAt: string | null
  approvalNote: string | null
  createdAt: string
  updatedAt: string
}

export interface SaveVideoProjectHotspotImportInput {
  projectId: string
  sourceTopicId: string
  sourceRevision: number
  sourceOrigin: 'favorite' | 'cache'
  extraction: OpenMontageHotspotExtraction
  researchSources: Record<string, unknown>[]
}

export interface SaveVideoProjectGzhImportInput {
  projectId: string
  sourceProjectId: string
  sourceRevision: number
  extraction: OpenMontageGzhExtraction
  researchSources: Record<string, unknown>[]
}

export interface VideoProjectGithubPromoImportRecord {
  projectId: string
  sourceRepo: string
  sourceRevision: number
  extraction: OpenMontageGithubPromoExtraction
  createdAt: string
}

export interface SaveVideoProjectGithubPromoImportInput {
  projectId: string
  sourceRepo: string
  sourceRevision: number
  extraction: OpenMontageGithubPromoExtraction
}

export interface VideoProjectGithubPromoRenderRecord {
  projectId: string
  state: OpenMontageGithubPromoRenderState
  output: OpenMontageGithubPromoRenderState['output']
  updatedAt: string
}

export interface VideoProjectScreenDemoImportRecord {
  projectId: string
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageScreenDemoExtraction
  createdAt: string
}

export interface SaveVideoProjectScreenDemoImportInput {
  projectId: string
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageScreenDemoExtraction
}

export interface VideoProjectScreenDemoRenderRecord {
  projectId: string
  state: OpenMontageScreenDemoRenderState
  output: OpenMontageScreenDemoRenderState['output']
  updatedAt: string
}

export interface VideoProjectAnimationImportRecord {
  projectId: string
  pipeline: OpenMontageAnimationPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageAnimationExtraction
  createdAt: string
}

export interface SaveVideoProjectAnimationImportInput {
  projectId: string
  pipeline: OpenMontageAnimationPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageAnimationExtraction
}

export interface VideoProjectAnimationRenderRecord {
  projectId: string
  state: OpenMontageAnimationRenderState
  output: OpenMontageAnimationRenderState['output']
  updatedAt: string
}

export interface VideoProjectMediaPipelineImportRecord {
  projectId: string
  pipeline: OpenMontageMediaPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageMediaPipelineExtraction
  createdAt: string
}

export interface SaveVideoProjectMediaPipelineImportInput {
  projectId: string
  pipeline: OpenMontageMediaPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageMediaPipelineExtraction
}

export interface VideoProjectMediaPipelineRenderRecord {
  projectId: string
  state: OpenMontageMediaPipelineRenderState
  output: OpenMontageMediaPipelineRenderState['output']
  updatedAt: string
}

export interface VideoProjectClipPipelineImportRecord {
  projectId: string
  pipeline: OpenMontageClipPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageClipPipelineExtraction
  createdAt: string
}

export interface SaveVideoProjectClipPipelineImportInput {
  projectId: string
  pipeline: OpenMontageClipPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageClipPipelineExtraction
}

export interface VideoProjectClipPipelineRenderRecord {
  projectId: string
  state: OpenMontageClipPipelineRenderState
  output: OpenMontageClipPipelineRenderState['output']
  updatedAt: string
}

export interface VideoProjectSpokespersonImportRecord {
  projectId: string
  pipeline: OpenMontageSpokespersonPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageSpokespersonExtraction
  createdAt: string
}

export interface SaveVideoProjectSpokespersonImportInput {
  projectId: string
  pipeline: OpenMontageSpokespersonPipeline
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageSpokespersonExtraction
}

export interface VideoProjectSpokespersonRenderRecord {
  projectId: string
  state: OpenMontageSpokespersonRenderState
  output: OpenMontageSpokespersonRenderState['output']
  updatedAt: string
}

export interface VideoProjectLocalizationDubImportRecord {
  projectId: string
  pipeline: typeof OPENMONTAGE_LOCALIZATION_DUB_PIPELINE
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageLocalizationDubExtraction
  createdAt: string
}

export interface SaveVideoProjectLocalizationDubImportInput {
  projectId: string
  pipeline: typeof OPENMONTAGE_LOCALIZATION_DUB_PIPELINE
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageLocalizationDubExtraction
}

export interface VideoProjectLocalizationDubRenderRecord {
  projectId: string
  state: OpenMontageLocalizationDubRenderState
  output: OpenMontageLocalizationDubRenderState['output']
  updatedAt: string
}

export interface VideoProjectReferenceAnalysisRecord {
  projectId: string
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageReferenceExtraction
  createdAt: string
}

export interface SaveVideoProjectReferenceAnalysisInput {
  projectId: string
  sourceKey: string
  sourceHash: string
  extraction: OpenMontageReferenceExtraction
}

export interface VideoProjectReferencePreviewRecord {
  projectId: string
  state: OpenMontageReferencePreviewState
  output: OpenMontageReferencePreviewState['output']
  updatedAt: string
}

export interface CreateVideoLibrarySeriesInput {
  id?: string
  name: string
  description?: string
}

export interface UpdateVideoLibrarySeriesInput {
  name?: string
  description?: string
}

export interface CreateVideoLibraryAssetInput {
  id?: string
  kind: OpenMontageLibraryAssetKind
  name: string
  description?: string
  source: string
  license: string
  licenseUrl?: string | null
  attribution?: string
  payload: Record<string, unknown>
  contentHash: string
}

export interface UpdateVideoLibraryAssetInput {
  kind: OpenMontageLibraryAssetKind
  name: string
  description: string
  source: string
  license: string
  licenseUrl: string | null
  attribution: string
  payload: Record<string, unknown>
  contentHash: string
}

export interface CreateVideoLibraryTemplateInput {
  id?: string
  name: string
  pipeline: string
  description?: string
  settings: OpenMontageLibraryTemplateSettings
  costPolicy: OpenMontageLibraryTemplateCostPolicy
  contentHash: string
}

export interface UpdateVideoLibraryTemplateInput {
  name: string
  pipeline: string
  description: string
  settings: OpenMontageLibraryTemplateSettings
  costPolicy: OpenMontageLibraryTemplateCostPolicy
  contentHash: string
}

export interface VideoProjectLibraryBindingRecord extends OpenMontageProjectLibraryBindingView {
  projectId: string
  seriesId: string | null
  templateId: string | null
  templateVersion: number | null
}

interface LibrarySeriesRow {
  id: string
  name: string
  description: string
  created_at: string
  updated_at: string
}

interface LibraryAssetRow {
  id: string
  current_version: number
  kind: OpenMontageLibraryAssetKind
  name: string
  description: string
  source: string
  license: string
  license_url: string | null
  attribution: string
  authorized: number
  payload_json: string
  content_hash: string
  created_at: string
  updated_at: string
}

interface LibraryAssetVersionRow {
  asset_id: string
  version: number
  kind: OpenMontageLibraryAssetKind
  name: string
  description: string
  source: string
  license: string
  license_url: string | null
  attribution: string
  authorized: number
  payload_json: string
  content_hash: string
  created_at: string
}

interface LibraryTemplateRow {
  id: string
  current_version: number
  name: string
  pipeline: string
  description: string
  settings_json: string
  cost_policy: OpenMontageLibraryTemplateCostPolicy
  content_hash: string
  created_at: string
  updated_at: string
}

interface LibraryTemplateVersionRow {
  template_id: string
  version: number
  name: string
  pipeline: string
  description: string
  settings_json: string
  cost_policy: OpenMontageLibraryTemplateCostPolicy
  content_hash: string
  created_at: string
}

interface LibraryBindingRow {
  project_id: string
  series_id: string | null
  template_id: string | null
  template_version: number | null
  binding_json: string
  binding_hash: string
  created_at: string
  updated_at: string
}

interface ImportSnapshotRow {
  id: string
  source_type: OpenMontageImportSourceType
  source_id: string
  source_revision: number
  snapshot_hash: string
  title: string
  text_json: string
  assets_json: string
  license_json: string
  source_status: OpenMontageImportSourceStatus
  captured_at: string | null
  created_at: string
  updated_at: string
}

interface ImportLinkRow {
  project_id: string
  snapshot_id: string
  retention_policy: OpenMontageImportRetentionPolicy
  import_version: number
  created_at: string
}

interface HotspotImportRow {
  project_id: string
  source_topic_id: string
  source_revision: number
  source_origin: 'favorite' | 'cache'
  extraction_json: string
  research_sources_json: string
  approved_at: string | null
  approval_note: string | null
  created_at: string
  updated_at: string
}

interface GzhImportRow {
  project_id: string
  source_project_id: string
  source_revision: number
  extraction_json: string
  research_sources_json: string
  created_at: string
}

interface ComicImportRow {
  project_id: string
  source_project_id: string
  source_revision: number
  extraction_json: string
  created_at: string
}

interface ComicMotionRow {
  project_id: string
  state_json: string
  output_json: string | null
  updated_at: string
}

interface StorybookImportRow {
  project_id: string
  source_project_id: string
  source_revision: number
  extraction_json: string
  created_at: string
}

interface StorybookMotionRow {
  project_id: string
  state_json: string
  output_json: string | null
  updated_at: string
}

interface GithubPromoImportRow {
  project_id: string
  source_repo: string
  source_revision: number
  extraction_json: string
  created_at: string
}

interface GithubPromoRenderRow {
  project_id: string
  state_json: string
  output_json: string | null
  updated_at: string
}

interface ScreenDemoImportRow {
  project_id: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface AnimationImportRow {
  project_id: string
  pipeline: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface ReferenceAnalysisRow {
  project_id: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface MediaPipelineImportRow {
  project_id: string
  pipeline: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface ClipPipelineImportRow {
  project_id: string
  pipeline: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface SpokespersonImportRow {
  project_id: string
  pipeline: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}

interface LocalizationDubImportRow {
  project_id: string
  pipeline: string
  source_key: string
  source_hash: string
  extraction_json: string
  created_at: string
}


interface ImportJoinedRow extends ImportSnapshotRow {
  link_project_id: string
  link_retention_policy: OpenMontageImportRetentionPolicy
  link_import_version: number
  link_created_at: string
}

interface DeliveryRow {
  id: string
  project_id: string
  compose_artifact_id: string
  compose_revision: number
  bundle_hash: string
  deliverable: VideoDeliveryKind
  format: string
  file_name: string
  relative_path: string
  mime_type: string
  size_bytes: number
  sha256: string
  metadata_json: string
  created_at: string
  updated_at: string
}

export interface AppendVideoEventInput {
  projectId: string
  runId?: string | null
  eventType: string
  payload?: Record<string, unknown>
}

export interface VideoCostRecord {
  id: string
  projectId: string
  operationId: string
  provider: string
  currency: string
  estimatedMinor: number
  reservedMinor: number
  actualMinor: number | null
  status: VideoCostStatus
  remoteJobId: string | null
  createdAt: string
  updatedAt: string
}

export interface ReserveVideoCostInput {
  id?: string
  projectId: string
  operationId: string
  provider: string
  currency: string
  estimatedMinor: number
  reservedMinor?: number
  remoteJobId?: string | null
}

export interface SettleVideoCostInput {
  status: Exclude<VideoCostStatus, 'reserved' | 'submitted'>
  actualMinor?: number | null
  remoteJobId?: string | null
}

export interface VideoEngineConfigRecord {
  engineId: string
  commit: string
  protocolVersion: number
  installState: VideoEngineInstallState
  settings: Record<string, unknown>
  updatedAt: string
}

export interface UpsertVideoEngineConfigInput {
  engineId: string
  commit: string
  protocolVersion: number
  installState: VideoEngineInstallState
  settings?: Record<string, unknown>
}

export interface VideoRunRecord {
  runId: string
  projectId: string
  stageKey: string
  stageRevision: number
  taskId: string | null
  leaseOwner: string | null
  leaseExpiresAt: string | null
  status: VideoRunStatus
  remoteRef: string | null
  createdAt: string
  updatedAt: string
}

export interface AcquireVideoRunInput {
  runId?: string
  projectId: string
  stageKey: string
  stageRevision: number
  leaseOwner: string
  leaseExpiresAt: string
  taskId?: string | null
  remoteRef?: string | null
}

export class VideoProjectRepositoryError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'VideoProjectRepositoryError'
  }
}

export interface VideoProductionBatchRecord {
  id: string
  name: string
  status: OpenMontageBatchStatus
  concurrencyLimit: number
  currency: string
  totalCapMinor: number
  requirePaidApproval: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateProductionBatchItemInput {
  projectId: string
  position: number
  capMinor: number
}

export interface CreateProductionBatchInput {
  id?: string
  name: string
  concurrencyLimit: number
  currency: string
  totalCapMinor: number
  requirePaidApproval: boolean
  createdAt?: string
  items: CreateProductionBatchItemInput[]
}

export interface UpdateProductionBatchItemInput {
  status?: OpenMontageBatchItemStatus
  taskId?: string | null
  requestId?: string | null
  stageKey?: string | null
  stageRevision?: number | null
  step?: number
  startedAt?: string | null
  finishedAt?: string | null
  errorCode?: string | null
  errorMessage?: string | null
  updatedAt?: string
}

export interface ActiveProductionBatchForProject {
  batchId: string
  batchName: string
  status: OpenMontageBatchStatus
}

export interface CreateRenderOutputInput extends Omit<OpenMontageRenderOutput, 'id' | 'createdAt'> {
  id?: string
  createdAt?: string
}

interface ProductionBatchRow {
  id: string
  name: string
  status: OpenMontageBatchStatus
  concurrency_limit: number
  budget_currency: string
  budget_cap_minor: number
  require_paid_approval: number
  created_at: string
  updated_at: string
}

interface ProductionBatchItemRow {
  batch_id: string
  project_id: string
  position: number
  status: OpenMontageBatchItemStatus
  budget_currency: string
  budget_cap_minor: number
  task_id: string | null
  request_id: string | null
  stage_key: string | null
  stage_revision: number | null
  step: number
  started_at: string | null
  finished_at: string | null
  error_code: string | null
  error_message: string | null
  updated_at: string
}

interface RenderOutputRow {
  id: string
  project_id: string
  kind: OpenMontageRenderOutputKind
  runtime: OpenMontageRenderRuntimeId
  aspect: OpenMontageRenderAspect | 'source'
  label: string
  width: number
  height: number
  duration_seconds: number
  mime_type: string
  file_name: string
  relative_path: string
  size_bytes: number
  sha256: string
  source_sha256: string
  created_at: string
}

interface ProjectRow {
  id: string
  title: string
  pipeline: string
  engine_commit: string
  manifest_hash: string
  agent_kind: string
  revision: number
  status: VideoProjectStatus
  current_stage: string | null
  source_type: string | null
  source_id: string | null
  source_revision: number | null
  settings_json: string
  created_at: string
  updated_at: string
  archived_at: string | null
}

interface StageRow {
  project_id: string
  stage_key: string
  stage_revision: number
  status: VideoStageStatus
  task_id: string | null
  checkpoint_ref: string | null
  checkpoint_hash: string | null
  attempt: number
  error_code: string | null
  updated_at: string
}

interface ArtifactRow {
  id: string
  project_id: string
  stage_key: string
  type: string
  artifact_revision: number
  relative_path: string
  sha256: string
  mime: string
  size_bytes: number
  metadata_json: string
  asset_id: string | null
  created_at: string
}

interface ApprovalRow {
  id: string
  project_id: string
  stage_key: string
  stage_revision: number
  decision: VideoApprovalDecision
  actor: string
  artifact_hash: string
  budget_hash: string
  comment: string
  approved_at: string
}

interface EventRow {
  project_id: string
  seq: number
  run_id: string | null
  event_type: string
  payload_json: string
  created_at: string
}

interface CostRow {
  id: string
  project_id: string
  operation_id: string
  provider: string
  currency: string
  estimated_minor: number
  reserved_minor: number
  actual_minor: number | null
  status: VideoCostStatus
  remote_job_id: string | null
  created_at: string
  updated_at: string
}

interface EngineConfigRow {
  engine_id: string
  commit: string
  protocol_version: number
  install_state: VideoEngineInstallState
  settings_json: string
  updated_at: string
}

interface OperationRow {
  scope: string
  client_request_id: string
  project_id: string | null
  request_hash: string
  status_code: number
  response_json: string
  created_at: string
}

interface RunRow {
  run_id: string
  project_id: string
  stage_key: string
  stage_revision: number
  task_id: string | null
  lease_owner: string | null
  lease_expires_at: string | null
  status: VideoRunStatus
  remote_ref: string | null
  created_at: string
  updated_at: string
}

const PROJECT_STATUSES: readonly VideoProjectStatus[] = [
  'draft',
  'queued',
  'running',
  'awaiting_approval',
  'paused',
  'needs_reconciliation',
  'failed',
  'cancelling',
  'cancelled',
  'succeeded',
]
const STAGE_STATUSES: readonly VideoStageStatus[] = [
  'pending',
  'queued',
  'running',
  'awaiting_approval',
  'approved',
  'succeeded',
  'failed',
  'stale',
  'paused',
  'cancelled',
]
const TERMINAL_COST_STATUSES: readonly VideoCostStatus[] = ['succeeded', 'failed', 'released', 'reconciled', 'cancelled']
const ENGINE_INSTALL_STATES: readonly VideoEngineInstallState[] = [
  'missing',
  'staged',
  'installing',
  'installed',
  'incompatible',
  'failed',
  'cancelled',
]
const SECRET_KEY_PATTERN = /(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential)/i

export class VideoProjectRepository {
  constructor(private readonly db: Database.Database) {}

  createProject(input: CreateVideoProjectInput): VideoProjectRecord {
    const now = new Date().toISOString()
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    const engineCommit = assertNonEmptyString(input.engineCommit, 'engineCommit')
    const status = input.status ?? 'draft'
    assertProjectStatus(status)
    const settings = input.settings ?? {}
    assertJsonObject(settings, 'settings')
    assertNoSecretKeys(settings, 'settings')
    if (input.sourceRevision !== undefined && input.sourceRevision !== null) assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    const record: VideoProjectRecord = {
      id: input.id ?? randomUUID(),
      title: input.title?.trim() ?? '',
      pipeline,
      engineCommit,
      manifestHash: input.manifestHash ?? '',
      agentKind: input.agentKind ?? '',
      revision: 1,
      status,
      currentStage: input.currentStage ?? null,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      sourceRevision: input.sourceRevision ?? null,
      settings,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    }
    this.transaction(() => {
      this.db.prepare(`
        INSERT INTO video_projects (
          id, title, pipeline, engine_commit, manifest_hash, agent_kind, revision, status,
          current_stage, source_type, source_id, source_revision, settings_json,
          created_at, updated_at, archived_at
        ) VALUES (
          @id, @title, @pipeline, @engineCommit, @manifestHash, @agentKind, @revision, @status,
          @currentStage, @sourceType, @sourceId, @sourceRevision, @settingsJson,
          @createdAt, @updatedAt, @archivedAt
        )
      `).run({ ...record, settingsJson: JSON.stringify(record.settings) })
    })
    return record
  }

  getProject(id: string): VideoProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM video_projects WHERE id = ?').get(id) as ProjectRow | undefined
    return row ? mapProject(row) : null
  }

  listProjects(input: ListVideoProjectsInput = {}): VideoProjectRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_projects
      WHERE (@includeArchived = 1 OR archived_at IS NULL)
        AND (@status IS NULL OR status = @status)
      ORDER BY updated_at DESC, id ASC
      LIMIT @limit OFFSET @offset
    `).all({
      includeArchived: input.includeArchived ? 1 : 0,
      status: input.status ?? null,
      limit: clampInteger(input.limit, 50, 1, 500),
      offset: clampInteger(input.offset, 0, 0, 100_000),
    }) as ProjectRow[]
    return rows.map(mapProject)
  }

  updateProject(id: string, expectedRevision: number, patch: UpdateVideoProjectInput): VideoProjectRecord {
    assertPositiveInteger(expectedRevision, 'expectedRevision')
    return this.transaction(() => {
      const current = this.getProject(id)
      if (!current) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (current.revision !== expectedRevision) {
        throw new VideoProjectRepositoryError('REVISION_CONFLICT', `Expected revision ${expectedRevision}, current revision is ${current.revision}`)
      }
      if (patch.status !== undefined) assertProjectStatus(patch.status)
      if (patch.sourceRevision !== undefined && patch.sourceRevision !== null) assertNonNegativeInteger(patch.sourceRevision, 'sourceRevision')
      const settings = patch.settings === undefined ? current.settings : patch.settings
      assertJsonObject(settings, 'settings')
      assertNoSecretKeys(settings, 'settings')
      const next: VideoProjectRecord = {
        ...current,
        title: patch.title === undefined ? current.title : patch.title.trim(),
        pipeline: patch.pipeline === undefined ? current.pipeline : assertNonEmptyString(patch.pipeline, 'pipeline'),
        engineCommit: patch.engineCommit === undefined ? current.engineCommit : assertNonEmptyString(patch.engineCommit, 'engineCommit'),
        manifestHash: patch.manifestHash ?? current.manifestHash,
        agentKind: patch.agentKind ?? current.agentKind,
        status: patch.status ?? current.status,
        currentStage: patch.currentStage === undefined ? current.currentStage : patch.currentStage,
        sourceType: patch.sourceType === undefined ? current.sourceType : patch.sourceType,
        sourceId: patch.sourceId === undefined ? current.sourceId : patch.sourceId,
        sourceRevision: patch.sourceRevision === undefined ? current.sourceRevision : patch.sourceRevision,
        settings,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      }
      const result = this.db.prepare(`
        UPDATE video_projects SET
          title = @title,
          pipeline = @pipeline,
          engine_commit = @engineCommit,
          manifest_hash = @manifestHash,
          agent_kind = @agentKind,
          revision = @revision,
          status = @status,
          current_stage = @currentStage,
          source_type = @sourceType,
          source_id = @sourceId,
          source_revision = @sourceRevision,
          settings_json = @settingsJson,
          updated_at = @updatedAt
        WHERE id = @id AND revision = @expectedRevision
      `).run({ ...next, settingsJson: JSON.stringify(next.settings), expectedRevision })
      if (result.changes !== 1) {
        throw new VideoProjectRepositoryError('REVISION_CONFLICT', 'Video project was updated concurrently')
      }
      return next
    })
  }

  archiveProject(id: string, expectedRevision: number): VideoProjectRecord {
    assertPositiveInteger(expectedRevision, 'expectedRevision')
    return this.transaction(() => {
      const current = this.getProject(id)
      if (!current) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (current.revision !== expectedRevision) {
        throw new VideoProjectRepositoryError('REVISION_CONFLICT', `Expected revision ${expectedRevision}, current revision is ${current.revision}`)
      }
      if (current.archivedAt) throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project is already archived')
      const now = new Date().toISOString()
      const result = this.db.prepare(`
        UPDATE video_projects
        SET archived_at = @now, updated_at = @now, revision = revision + 1
        WHERE id = @id AND revision = @expectedRevision AND archived_at IS NULL
      `).run({ id, now, expectedRevision })
      if (result.changes !== 1) throw new VideoProjectRepositoryError('REVISION_CONFLICT', 'Video project was updated concurrently')
      return { ...current, archivedAt: now, updatedAt: now, revision: current.revision + 1 }
    })
  }

  deleteProject(id: string, expectedRevision: number): boolean {
    assertPositiveInteger(expectedRevision, 'expectedRevision')
    return this.transaction(() => {
      const current = this.getProject(id)
      if (!current) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (current.revision !== expectedRevision) {
        throw new VideoProjectRepositoryError('REVISION_CONFLICT', `Expected revision ${expectedRevision}, current revision is ${current.revision}`)
      }
      if (['queued', 'running', 'cancelling'].includes(current.status)) {
        throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project has active work and cannot be deleted')
      }
      const activeRun = this.getActiveRun(id)
      if (activeRun) throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project has an active run and cannot be deleted')
      const result = this.db.prepare('DELETE FROM video_projects WHERE id = ? AND revision = ?').run(id, expectedRevision)
      return result.changes === 1
    })
  }

  ensureStage(projectId: string, stageKey: string, stageRevision: number): VideoStageRecord {
    assertPositiveInteger(stageRevision, 'stageRevision')
    const key = assertNonEmptyString(stageKey, 'stageKey')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      this.db.prepare(`
        INSERT INTO video_project_stages (
          project_id, stage_key, stage_revision, status, task_id, checkpoint_ref, checkpoint_hash, attempt, error_code, updated_at
        ) VALUES (@projectId, @stageKey, @stageRevision, 'pending', NULL, NULL, NULL, 0, NULL, @now)
        ON CONFLICT(project_id, stage_key, stage_revision) DO NOTHING
      `).run({ projectId, stageKey: key, stageRevision, now })
      return this.getStage(projectId, key, stageRevision) as VideoStageRecord
    })
  }

  getStage(projectId: string, stageKey: string, stageRevision: number): VideoStageRecord | null {
    const row = this.db.prepare(`
      SELECT * FROM video_project_stages
      WHERE project_id = ? AND stage_key = ? AND stage_revision = ?
    `).get(projectId, stageKey, stageRevision) as StageRow | undefined
    return row ? mapStage(row) : null
  }

  listStages(projectId: string, stageRevision?: number): VideoStageRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_stages
      WHERE project_id = @projectId
        AND (@stageRevision IS NULL OR stage_revision = @stageRevision)
      ORDER BY stage_key ASC, stage_revision DESC
    `).all({ projectId, stageRevision: stageRevision ?? null }) as StageRow[]
    return rows.map(mapStage)
  }

  transitionStage(input: StageTransitionInput): VideoStageRecord {
    assertPositiveInteger(input.stageRevision, 'stageRevision')
    const stageKey = assertNonEmptyString(input.stageKey, 'stageKey')
    assertStageStatus(input.status)
    const fromStatuses = input.fromStatus === undefined
      ? []
      : Array.isArray(input.fromStatus) ? input.fromStatus : [input.fromStatus]
    for (const status of fromStatuses) assertStageStatus(status)
    if (input.event) {
      assertNonEmptyString(input.event.eventType, 'event.eventType')
      assertJsonObject(input.event.payload ?? {}, 'event.payload')
    }
    return this.transaction(() => {
      if (!this.getProject(input.projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const current = this.getStage(input.projectId, stageKey, input.stageRevision)
      if (!current) throw new VideoProjectRepositoryError('STAGE_NOT_FOUND', 'Video stage not found')
      if (fromStatuses.length > 0 && !fromStatuses.includes(current.status)) {
        throw new VideoProjectRepositoryError('STAGE_TRANSITION_CONFLICT', `Cannot transition stage from ${current.status} to ${input.status}`)
      }
      const now = new Date().toISOString()
      const result = this.db.prepare(`
        UPDATE video_project_stages SET
          status = @status,
          task_id = CASE WHEN @taskIdSet = 1 THEN @taskId ELSE task_id END,
          checkpoint_ref = CASE WHEN @checkpointRefSet = 1 THEN @checkpointRef ELSE checkpoint_ref END,
          checkpoint_hash = CASE WHEN @checkpointHashSet = 1 THEN @checkpointHash ELSE checkpoint_hash END,
          error_code = CASE WHEN @errorCodeSet = 1 THEN @errorCode ELSE error_code END,
          attempt = attempt + @attemptDelta,
          updated_at = @now
        WHERE project_id = @projectId AND stage_key = @stageKey AND stage_revision = @stageRevision
          AND (@fromEmpty = 1 OR status IN (SELECT value FROM json_each(@fromJson)))
      `).run({
        status: input.status,
        taskIdSet: input.taskId === undefined ? 0 : 1,
        taskId: input.taskId ?? null,
        checkpointRefSet: input.checkpointRef === undefined ? 0 : 1,
        checkpointRef: input.checkpointRef ?? null,
        checkpointHashSet: input.checkpointHash === undefined ? 0 : 1,
        checkpointHash: input.checkpointHash ?? null,
        errorCodeSet: input.errorCode === undefined ? 0 : 1,
        errorCode: input.errorCode ?? null,
        attemptDelta: input.incrementAttempt ? 1 : 0,
        now,
        projectId: input.projectId,
        stageKey,
        stageRevision: input.stageRevision,
        fromEmpty: fromStatuses.length === 0 ? 1 : 0,
        fromJson: JSON.stringify(fromStatuses),
      })
      if (result.changes !== 1) {
        throw new VideoProjectRepositoryError('STAGE_TRANSITION_CONFLICT', 'Video stage was updated concurrently')
      }
      if (input.event) {
        this.appendEventTx({
          projectId: input.projectId,
          runId: input.event.runId ?? null,
          eventType: input.event.eventType,
          payload: input.event.payload ?? {},
        })
      }
      return this.getStage(input.projectId, stageKey, input.stageRevision) as VideoStageRecord
    })
  }

  createArtifact(input: CreateVideoArtifactInput): VideoArtifactRecord {
    const stageKey = assertNonEmptyString(input.stageKey, 'stageKey')
    const type = assertNonEmptyString(input.type, 'type')
    const artifactRevision = input.artifactRevision ?? 1
    assertPositiveInteger(artifactRevision, 'artifactRevision')
    const relativePath = normalizeRelativeArtifactPath(input.relativePath)
    const sha256 = assertSha256(input.sha256)
    const mime = assertNonEmptyString(input.mime, 'mime')
    const sizeBytes = input.sizeBytes ?? 0
    assertNonNegativeInteger(sizeBytes, 'sizeBytes')
    const metadata = input.metadata ?? {}
    assertJsonObject(metadata, 'metadata')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    return this.transaction(() => {
      if (!this.getProject(input.projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const duplicate = this.db.prepare(`
        SELECT 1 FROM video_project_artifacts
        WHERE project_id = ? AND type = ? AND artifact_revision = ? AND relative_path = ?
      `).get(input.projectId, type, artifactRevision, relativePath)
      if (duplicate) throw new VideoProjectRepositoryError('ARTIFACT_DUPLICATE', 'Video project artifact already exists')
      const record: VideoArtifactRecord = {
        id: input.id ?? randomUUID(),
        projectId: input.projectId,
        stageKey,
        type,
        artifactRevision,
        relativePath,
        sha256,
        mime,
        sizeBytes,
        metadata,
        assetId: input.assetId ?? null,
        createdAt: new Date().toISOString(),
      }
      this.db.prepare(`
        INSERT INTO video_project_artifacts (
          id, project_id, stage_key, type, artifact_revision, relative_path, sha256, mime,
          size_bytes, metadata_json, asset_id, created_at
        ) VALUES (
          @id, @projectId, @stageKey, @type, @artifactRevision, @relativePath, @sha256, @mime,
          @sizeBytes, @metadataJson, @assetId, @createdAt
        )
      `).run({ ...record, metadataJson: JSON.stringify(record.metadata) })
      return record
    })
  }

  getArtifact(id: string): VideoArtifactRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_artifacts WHERE id = ?').get(id) as ArtifactRow | undefined
    return row ? mapArtifact(row) : null
  }

  listArtifacts(projectId: string, filter: { stageKey?: string; type?: string } = {}): VideoArtifactRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_artifacts
      WHERE project_id = @projectId
        AND (@stageKey IS NULL OR stage_key = @stageKey)
        AND (@type IS NULL OR type = @type)
      ORDER BY stage_key ASC, type ASC, artifact_revision DESC, created_at DESC, id ASC
    `).all({ projectId, stageKey: filter.stageKey ?? null, type: filter.type ?? null }) as ArtifactRow[]
    return rows.map(mapArtifact)
  }

  recordApproval(input: RecordVideoApprovalInput): VideoApprovalRecord {
    const stageKey = assertNonEmptyString(input.stageKey, 'stageKey')
    assertPositiveInteger(input.stageRevision, 'stageRevision')
    if (input.decision !== 'approved' && input.decision !== 'rejected') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid approval decision')
    }
    const actor = assertNonEmptyString(input.actor, 'actor')
    const artifactHash = assertNonEmptyString(input.artifactHash, 'artifactHash')
    const budgetHash = assertNonEmptyString(input.budgetHash, 'budgetHash')
    if (input.expectedProjectRevision !== undefined) assertPositiveInteger(input.expectedProjectRevision, 'expectedProjectRevision')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    return this.transaction(() => {
      const project = this.getProject(input.projectId)
      if (!project) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (input.expectedProjectRevision !== undefined && project.revision !== input.expectedProjectRevision) {
        throw new VideoProjectRepositoryError('REVISION_CONFLICT', `Expected revision ${input.expectedProjectRevision}, current revision is ${project.revision}`)
      }
      if (project.archivedAt) throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project is archived')
      if (project.status !== 'awaiting_approval') {
        throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project is not awaiting approval')
      }
      const stage = this.getStage(input.projectId, stageKey, input.stageRevision)
      if (!stage) throw new VideoProjectRepositoryError('STAGE_NOT_FOUND', 'Video stage not found')
      if (stage.status !== 'awaiting_approval') {
        throw new VideoProjectRepositoryError('INVALID_STATE', 'Video stage is not awaiting approval')
      }
      const now = new Date().toISOString()
      const approval: VideoApprovalRecord = {
        id: input.id ?? randomUUID(),
        projectId: input.projectId,
        stageKey,
        stageRevision: input.stageRevision,
        decision: input.decision,
        actor,
        artifactHash,
        budgetHash,
        comment: input.comment ?? '',
        approvedAt: now,
      }
      this.db.prepare(`
        INSERT INTO video_project_approvals (
          id, project_id, stage_key, stage_revision, decision, actor,
          artifact_hash, budget_hash, comment, approved_at
        ) VALUES (
          @id, @projectId, @stageKey, @stageRevision, @decision, @actor,
          @artifactHash, @budgetHash, @comment, @approvedAt
        )
      `).run(approval)
      const nextStageStatus: VideoStageStatus = input.decision === 'approved' ? 'approved' : 'pending'
      const stageUpdate = this.db.prepare(`
        UPDATE video_project_stages SET status = @status, updated_at = @now
        WHERE project_id = @projectId AND stage_key = @stageKey AND stage_revision = @stageRevision
          AND status = 'awaiting_approval'
      `).run({ status: nextStageStatus, now, projectId: input.projectId, stageKey, stageRevision: input.stageRevision })
      if (stageUpdate.changes !== 1) throw new VideoProjectRepositoryError('STAGE_TRANSITION_CONFLICT', 'Video stage was updated concurrently')
      const nextProjectStatus: VideoProjectStatus = input.decision === 'approved' ? 'queued' : 'draft'
      const projectUpdate = this.db.prepare(`
        UPDATE video_projects
        SET status = @status, revision = revision + 1, updated_at = @now
        WHERE id = @id AND revision = @expectedRevision AND status = 'awaiting_approval'
      `).run({
        status: nextProjectStatus,
        now,
        id: input.projectId,
        expectedRevision: project.revision,
      })
      if (projectUpdate.changes !== 1) throw new VideoProjectRepositoryError('REVISION_CONFLICT', 'Video project was updated concurrently')
      this.appendEventTx({
        projectId: input.projectId,
        runId: null,
        eventType: input.decision === 'approved' ? 'approval.approved' : 'approval.rejected',
        payload: {
          approvalId: approval.id,
          stageKey,
          stageRevision: input.stageRevision,
          decision: input.decision,
          actor,
          artifactHash,
          budgetHash,
        },
      })
      return approval
    })
  }

  listApprovals(projectId: string, filter: { stageKey?: string; stageRevision?: number } = {}): VideoApprovalRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_approvals
      WHERE project_id = @projectId
        AND (@stageKey IS NULL OR stage_key = @stageKey)
        AND (@stageRevision IS NULL OR stage_revision = @stageRevision)
      ORDER BY approved_at DESC, rowid DESC
    `).all({ projectId, stageKey: filter.stageKey ?? null, stageRevision: filter.stageRevision ?? null }) as ApprovalRow[]
    return rows.map(mapApproval)
  }

  appendEvent(input: AppendVideoEventInput): VideoEventRecord {
    assertNonEmptyString(input.eventType, 'eventType')
    assertJsonObject(input.payload ?? {}, 'payload')
    return this.transaction(() => {
      if (!this.getProject(input.projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      return this.appendEventTx(input)
    })
  }

  listEvents(projectId: string, options: { afterSeq?: number; limit?: number } = {}): VideoEventRecord[] {
    const afterSeq = options.afterSeq ?? 0
    assertNonNegativeInteger(afterSeq, 'afterSeq')
    const rows = this.db.prepare(`
      SELECT * FROM video_project_events
      WHERE project_id = @projectId AND seq > @afterSeq
      ORDER BY seq ASC
      LIMIT @limit
    `).all({
      projectId,
      afterSeq,
      limit: clampInteger(options.limit, 200, 1, 1000),
    }) as EventRow[]
    return rows.map(mapEvent)
  }

  eventSeqBounds(projectId: string): VideoEventSeqBounds {
    const row = this.db.prepare(`
      SELECT
        COALESCE(MIN(seq), 0) AS oldest,
        COALESCE(MAX(seq), 0) AS latest,
        COUNT(*) AS count
      FROM video_project_events
      WHERE project_id = ?
    `).get(projectId) as { oldest: number; latest: number; count: number } | undefined
    return {
      oldest: row?.oldest ?? 0,
      latest: row?.latest ?? 0,
      count: row?.count ?? 0,
    }
  }

  getOperation(scope: string, clientRequestId: string): VideoProjectOperationRecord | null {
    const operationScope = assertNonEmptyString(scope, 'scope')
    const key = assertNonEmptyString(clientRequestId, 'clientRequestId')
    const row = this.db.prepare(`
      SELECT * FROM video_project_operations
      WHERE scope = ? AND client_request_id = ?
    `).get(operationScope, key) as OperationRow | undefined
    return row ? mapOperation(row) : null
  }

  recordOperation(input: RecordVideoProjectOperationInput): VideoProjectOperationRecord {
    const scope = assertNonEmptyString(input.scope, 'scope')
    const clientRequestId = assertNonEmptyString(input.clientRequestId, 'clientRequestId')
    const requestHash = assertSha256(input.requestHash)
    const statusCode = input.statusCode ?? 200
    if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode > 599) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'statusCode must be an integer between 200 and 599')
    }
    const response = input.response ?? {}
    assertJsonObject(response, 'response')
    if (input.projectId !== undefined && input.projectId !== null) assertNonEmptyString(input.projectId, 'projectId')
    const record: VideoProjectOperationRecord = {
      scope,
      clientRequestId,
      projectId: input.projectId ?? null,
      requestHash,
      statusCode,
      response,
      createdAt: new Date().toISOString(),
    }
    try {
      this.db.prepare(`
        INSERT INTO video_project_operations (
          scope, client_request_id, project_id, request_hash, status_code, response_json, created_at
        ) VALUES (
          @scope, @clientRequestId, @projectId, @requestHash, @statusCode, @responseJson, @createdAt
        )
      `).run({ ...record, responseJson: JSON.stringify(record.response) })
    } catch (cause) {
      if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
        throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Idempotency operation already exists')
      }
      throw cause
    }
    return record
  }

  ensureImportSnapshot(input: EnsureVideoProjectImportSnapshotInput): VideoProjectImportSnapshotRecord {
    const sourceType = assertNonEmptyString(input.sourceType, 'sourceType') as OpenMontageImportSourceType
    const sourceId = assertNonEmptyString(input.sourceId, 'sourceId')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    const snapshotHash = assertSha256(input.snapshotHash)
    const title = assertNonEmptyString(input.title, 'title')
    const sourceStatus = input.sourceStatus === 'deleted' ? 'deleted' : 'available'
    return this.transaction(() => {
      const existing = this.db.prepare(`
        SELECT * FROM video_project_import_snapshots
        WHERE source_type = ? AND source_id = ? AND source_revision = ? AND snapshot_hash = ?
      `).get(sourceType, sourceId, input.sourceRevision, snapshotHash) as ImportSnapshotRow | undefined
      const now = new Date().toISOString()
      if (existing) {
        if (existing.source_status !== sourceStatus) {
          this.db.prepare(`
            UPDATE video_project_import_snapshots
            SET source_status = ?, updated_at = ?
            WHERE id = ?
          `).run(sourceStatus, now, existing.id)
        }
        return mapImportSnapshot({ ...existing, source_status: sourceStatus })
      }
      const row: ImportSnapshotRow = {
        id: randomUUID(),
        source_type: sourceType,
        source_id: sourceId,
        source_revision: input.sourceRevision,
        snapshot_hash: snapshotHash,
        title,
        text_json: JSON.stringify(input.text),
        assets_json: JSON.stringify(input.assets),
        license_json: JSON.stringify(input.license),
        source_status: sourceStatus,
        captured_at: input.capturedAt,
        created_at: now,
        updated_at: now,
      }
      this.db.prepare(`
        INSERT INTO video_project_import_snapshots (
          id, source_type, source_id, source_revision, snapshot_hash, title,
          text_json, assets_json, license_json, source_status, captured_at, created_at, updated_at
        ) VALUES (
          @id, @source_type, @source_id, @source_revision, @snapshot_hash, @title,
          @text_json, @assets_json, @license_json, @source_status, @captured_at, @created_at, @updated_at
        )
      `).run(row)
      return mapImportSnapshot(row)
    })
  }

  createProjectImportLink(input: CreateVideoProjectImportLinkInput): VideoProjectImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const snapshotId = assertNonEmptyString(input.snapshotId, 'snapshotId')
    if (input.retentionPolicy !== 'retain_snapshot' && input.retentionPolicy !== 'require_source') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid import retentionPolicy')
    }
    return this.transaction(() => {
      const snapshotRow = this.db.prepare('SELECT * FROM video_project_import_snapshots WHERE id = ?').get(snapshotId) as ImportSnapshotRow | undefined
      if (!snapshotRow) throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Import snapshot not found')
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const versionRow = this.db.prepare(`
        SELECT COALESCE(MAX(import_version), 0) + 1 AS next_version
        FROM video_project_imports
        WHERE source_type = ? AND source_id = ?
      `).get(snapshotRow.source_type, snapshotRow.source_id) as { next_version: number }
      const now = new Date().toISOString()
      this.db.prepare(`
        INSERT INTO video_project_imports (
          project_id, snapshot_id, source_type, source_id, source_revision,
          retention_policy, import_version, created_at
        ) VALUES (
          @projectId, @snapshotId, @sourceType, @sourceId, @sourceRevision,
          @retentionPolicy, @importVersion, @createdAt
        )
      `).run({
        projectId,
        snapshotId,
        sourceType: snapshotRow.source_type,
        sourceId: snapshotRow.source_id,
        sourceRevision: snapshotRow.source_revision,
        retentionPolicy: input.retentionPolicy,
        importVersion: versionRow.next_version,
        createdAt: now,
      })
      return this.getProjectImport(projectId) as VideoProjectImportRecord
    })
  }

  getProjectImport(projectId: string): VideoProjectImportRecord | null {
    const row = this.db.prepare(`
      SELECT
        s.*,
        i.project_id AS link_project_id,
        i.retention_policy AS link_retention_policy,
        i.import_version AS link_import_version,
        i.created_at AS link_created_at
      FROM video_project_imports i
      INNER JOIN video_project_import_snapshots s ON s.id = i.snapshot_id
      WHERE i.project_id = ?
    `).get(assertNonEmptyString(projectId, 'projectId')) as ImportJoinedRow | undefined
    return row ? mapJoinedImport(row) : null
  }

  findLatestProjectImport(sourceType: string, sourceId: string, sourceRevision: number): VideoProjectImportRecord | null {
    const type = assertNonEmptyString(sourceType, 'sourceType')
    const id = assertNonEmptyString(sourceId, 'sourceId')
    assertNonNegativeInteger(sourceRevision, 'sourceRevision')
    const row = this.db.prepare(`
      SELECT
        s.*,
        i.project_id AS link_project_id,
        i.retention_policy AS link_retention_policy,
        i.import_version AS link_import_version,
        i.created_at AS link_created_at
      FROM video_project_imports i
      INNER JOIN video_project_import_snapshots s ON s.id = i.snapshot_id
      WHERE i.source_type = ? AND i.source_id = ? AND i.source_revision = ?
      ORDER BY i.import_version DESC
      LIMIT 1
    `).get(type, id, sourceRevision) as ImportJoinedRow | undefined
    return row ? mapJoinedImport(row) : null
  }

  saveProjectHotspotImport(input: SaveVideoProjectHotspotImportInput): VideoProjectHotspotImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceTopicId = assertNonEmptyString(input.sourceTopicId, 'sourceTopicId')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (input.sourceOrigin !== 'favorite' && input.sourceOrigin !== 'cache') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid hotspot import sourceOrigin')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid hotspot import extraction')
    }
    if (!Array.isArray(input.researchSources)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid hotspot import researchSources')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_hotspot_imports (
            project_id, source_topic_id, source_revision, source_origin, extraction_json, research_sources_json,
            approved_at, approval_note, created_at, updated_at
          ) VALUES (
            @projectId, @sourceTopicId, @sourceRevision, @sourceOrigin, @extractionJson, @researchSourcesJson,
            NULL, NULL, @createdAt, @updatedAt
          )
        `).run({
          projectId,
          sourceTopicId,
          sourceRevision: input.sourceRevision,
          sourceOrigin: input.sourceOrigin,
          extractionJson: JSON.stringify(input.extraction),
          researchSourcesJson: JSON.stringify(input.researchSources),
          createdAt: now,
          updatedAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Hotspot import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectHotspotImport(projectId) as VideoProjectHotspotImportRecord
    })
  }

  getProjectHotspotImport(projectId: string): VideoProjectHotspotImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_hotspot_imports WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as HotspotImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceTopicId: row.source_topic_id,
      sourceRevision: row.source_revision,
      sourceOrigin: row.source_origin,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageHotspotExtraction,
      researchSources: parseJsonValue(row.research_sources_json, []) as Record<string, unknown>[],
      approvedAt: row.approved_at,
      approvalNote: row.approval_note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  approveProjectHotspotImport(projectId: string, note: string | null): VideoProjectHotspotImportRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    return this.transaction(() => {
      const current = this.getProjectHotspotImport(id)
      if (!current) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Hotspot import not found')
      if (current.approvedAt) return current
      const now = new Date().toISOString()
      this.db.prepare(`
        UPDATE video_project_hotspot_imports
        SET approved_at = @approvedAt, approval_note = @approvalNote, updated_at = @updatedAt
        WHERE project_id = @projectId AND approved_at IS NULL
      `).run({
        projectId: id,
        approvedAt: now,
        approvalNote: note,
        updatedAt: now,
      })
      return this.getProjectHotspotImport(id) as VideoProjectHotspotImportRecord
    })
  }

  saveProjectGzhImport(input: SaveVideoProjectGzhImportInput): VideoProjectGzhImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceProjectId = assertNonEmptyString(input.sourceProjectId, 'sourceProjectId')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid gzh import extraction')
    }
    if (!Array.isArray(input.researchSources)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid gzh import researchSources')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_gzh_imports (
            project_id, source_project_id, source_revision, extraction_json, research_sources_json, created_at
          ) VALUES (
            @projectId, @sourceProjectId, @sourceRevision, @extractionJson, @researchSourcesJson, @createdAt
          )
        `).run({
          projectId,
          sourceProjectId,
          sourceRevision: input.sourceRevision,
          extractionJson: JSON.stringify(input.extraction),
          researchSourcesJson: JSON.stringify(input.researchSources),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Gzh import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectGzhImport(projectId) as VideoProjectGzhImportRecord
    })
  }

  getProjectGzhImport(projectId: string): VideoProjectGzhImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_gzh_imports WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GzhImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceProjectId: row.source_project_id,
      sourceRevision: row.source_revision,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageGzhExtraction,
      researchSources: parseJsonValue(row.research_sources_json, []) as Record<string, unknown>[],
      createdAt: row.created_at,
    }
  }

  saveProjectComicImport(input: SaveVideoProjectComicImportInput): VideoProjectComicImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceProjectId = assertNonEmptyString(input.sourceProjectId, 'sourceProjectId')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid comic import extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_comic_imports (
            project_id, source_project_id, source_revision, extraction_json, created_at
          ) VALUES (
            @projectId, @sourceProjectId, @sourceRevision, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          sourceProjectId,
          sourceRevision: input.sourceRevision,
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Comic import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectComicImport(projectId) as VideoProjectComicImportRecord
    })
  }

  getProjectComicImport(projectId: string): VideoProjectComicImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_comic_imports WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as ComicImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceProjectId: row.source_project_id,
      sourceRevision: row.source_revision,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageComicExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectComicMotion(projectId: string, state: OpenMontageComicMotionState): VideoProjectComicMotionRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid comic motion state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_comic_motions (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectComicMotion(id) as VideoProjectComicMotionRecord
  }

  getProjectComicMotion(projectId: string): VideoProjectComicMotionRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_comic_motions WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as ComicMotionRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageComicMotionState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageComicMotionState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectStorybookImport(input: SaveVideoProjectStorybookImportInput): VideoProjectStorybookImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceProjectId = assertNonEmptyString(input.sourceProjectId, 'sourceProjectId')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid storybook import extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_storybook_imports (
            project_id, source_project_id, source_revision, extraction_json, created_at
          ) VALUES (
            @projectId, @sourceProjectId, @sourceRevision, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          sourceProjectId,
          sourceRevision: input.sourceRevision,
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Storybook import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectStorybookImport(projectId) as VideoProjectStorybookImportRecord
    })
  }

  getProjectStorybookImport(projectId: string): VideoProjectStorybookImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_storybook_imports WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as StorybookImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceProjectId: row.source_project_id,
      sourceRevision: row.source_revision,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageStorybookExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectStorybookMotion(projectId: string, state: OpenMontageStorybookMotionState): VideoProjectStorybookMotionRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid storybook motion state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_storybook_motions (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectStorybookMotion(id) as VideoProjectStorybookMotionRecord
  }

  getProjectStorybookMotion(projectId: string): VideoProjectStorybookMotionRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_storybook_motions WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as StorybookMotionRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageStorybookMotionState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageStorybookMotionState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectGithubPromoImport(input: SaveVideoProjectGithubPromoImportInput): VideoProjectGithubPromoImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceRepo = assertNonEmptyString(input.sourceRepo, 'sourceRepo')
    assertNonNegativeInteger(input.sourceRevision, 'sourceRevision')
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid github promo import extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_github_promos (
            project_id, source_repo, source_revision, extraction_json, created_at
          ) VALUES (
            @projectId, @sourceRepo, @sourceRevision, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          sourceRepo,
          sourceRevision: input.sourceRevision,
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Github promo import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectGithubPromoImport(projectId) as VideoProjectGithubPromoImportRecord
    })
  }

  getProjectGithubPromoImport(projectId: string): VideoProjectGithubPromoImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_github_promos WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceRepo: row.source_repo,
      sourceRevision: row.source_revision,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageGithubPromoExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectGithubPromoRender(projectId: string, state: OpenMontageGithubPromoRenderState): VideoProjectGithubPromoRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid github promo render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_github_promo_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectGithubPromoRender(id) as VideoProjectGithubPromoRenderRecord
  }

  getProjectGithubPromoRender(projectId: string): VideoProjectGithubPromoRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_github_promo_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageGithubPromoRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageGithubPromoRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectScreenDemoImport(input: SaveVideoProjectScreenDemoImportInput): VideoProjectScreenDemoImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid screen demo source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid screen demo import extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_screen_demos (
            project_id, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Screen demo import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectScreenDemoImport(projectId) as VideoProjectScreenDemoImportRecord
    })
  }

  getProjectScreenDemoImport(projectId: string): VideoProjectScreenDemoImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_screen_demos WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as ScreenDemoImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageScreenDemoExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectScreenDemoRender(projectId: string, state: OpenMontageScreenDemoRenderState): VideoProjectScreenDemoRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid screen demo render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_screen_demo_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectScreenDemoRender(id) as VideoProjectScreenDemoRenderRecord
  }

  getProjectScreenDemoRender(projectId: string): VideoProjectScreenDemoRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_screen_demo_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageScreenDemoRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageScreenDemoRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectAnimationImport(input: SaveVideoProjectAnimationImportInput): VideoProjectAnimationImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    if (pipeline !== 'animation' && pipeline !== 'character-animation') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid animation pipeline')
    }
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid animation source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid animation import extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_animations (
            project_id, pipeline, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @pipeline, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          pipeline,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Animation import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectAnimationImport(projectId) as VideoProjectAnimationImportRecord
    })
  }

  getProjectAnimationImport(projectId: string): VideoProjectAnimationImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_animations WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as AnimationImportRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      pipeline: row.pipeline === 'character-animation' ? 'character-animation' : 'animation',
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageAnimationExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectAnimationRender(projectId: string, state: OpenMontageAnimationRenderState): VideoProjectAnimationRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid animation render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_animation_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectAnimationRender(id) as VideoProjectAnimationRenderRecord
  }

  getProjectAnimationRender(projectId: string): VideoProjectAnimationRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_animation_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageAnimationRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageAnimationRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectMediaPipelineImport(input: SaveVideoProjectMediaPipelineImportInput): VideoProjectMediaPipelineImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    if (pipeline !== 'cinematic' && pipeline !== 'hybrid' && pipeline !== 'documentary-montage') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid media pipeline')
    }
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid media pipeline source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid media pipeline extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_media_pipelines (
            project_id, pipeline, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @pipeline, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          pipeline,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Media pipeline import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectMediaPipelineImport(projectId) as VideoProjectMediaPipelineImportRecord
    })
  }

  getProjectMediaPipelineImport(projectId: string): VideoProjectMediaPipelineImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_media_pipelines WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as MediaPipelineImportRow | undefined
    if (!row) return null
    const pipeline: OpenMontageMediaPipeline = row.pipeline === 'cinematic' || row.pipeline === 'hybrid' || row.pipeline === 'documentary-montage'
      ? row.pipeline
      : 'cinematic'
    return {
      projectId: row.project_id,
      pipeline,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageMediaPipelineExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectMediaPipelineRender(projectId: string, state: OpenMontageMediaPipelineRenderState): VideoProjectMediaPipelineRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid media pipeline render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_media_pipeline_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectMediaPipelineRender(id) as VideoProjectMediaPipelineRenderRecord
  }

  getProjectMediaPipelineRender(projectId: string): VideoProjectMediaPipelineRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_media_pipeline_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageMediaPipelineRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageMediaPipelineRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectClipPipelineImport(input: SaveVideoProjectClipPipelineImportInput): VideoProjectClipPipelineImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    if (pipeline !== 'clip-factory' && pipeline !== 'podcast-repurpose') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid clip pipeline')
    }
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid clip pipeline source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid clip pipeline extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_clip_pipelines (
            project_id, pipeline, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @pipeline, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          pipeline,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Clip pipeline import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectClipPipelineImport(projectId) as VideoProjectClipPipelineImportRecord
    })
  }

  getProjectClipPipelineImport(projectId: string): VideoProjectClipPipelineImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_clip_pipelines WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as ClipPipelineImportRow | undefined
    if (!row) return null
    const pipeline: OpenMontageClipPipeline = row.pipeline === 'clip-factory' || row.pipeline === 'podcast-repurpose'
      ? row.pipeline
      : 'clip-factory'
    return {
      projectId: row.project_id,
      pipeline,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageClipPipelineExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectClipPipelineRender(projectId: string, state: OpenMontageClipPipelineRenderState): VideoProjectClipPipelineRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid clip pipeline render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_clip_pipeline_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectClipPipelineRender(id) as VideoProjectClipPipelineRenderRecord
  }

  getProjectClipPipelineRender(projectId: string): VideoProjectClipPipelineRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_clip_pipeline_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageClipPipelineRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageClipPipelineRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectSpokespersonImport(input: SaveVideoProjectSpokespersonImportInput): VideoProjectSpokespersonImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    if (pipeline !== 'talking-head' && pipeline !== 'avatar-spokesperson') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid spokesperson pipeline')
    }
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid spokesperson pipeline source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid spokesperson pipeline extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_spokesperson_pipelines (
            project_id, pipeline, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @pipeline, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          pipeline,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Spokesperson pipeline import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectSpokespersonImport(projectId) as VideoProjectSpokespersonImportRecord
    })
  }

  getProjectSpokespersonImport(projectId: string): VideoProjectSpokespersonImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_spokesperson_pipelines WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as SpokespersonImportRow | undefined
    if (!row) return null
    const pipeline: OpenMontageSpokespersonPipeline = row.pipeline === 'avatar-spokesperson'
      ? 'avatar-spokesperson'
      : 'talking-head'
    return {
      projectId: row.project_id,
      pipeline,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageSpokespersonExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectSpokespersonRender(projectId: string, state: OpenMontageSpokespersonRenderState): VideoProjectSpokespersonRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid spokesperson pipeline render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_spokesperson_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectSpokespersonRender(id) as VideoProjectSpokespersonRenderRecord
  }

  getProjectSpokespersonRender(projectId: string): VideoProjectSpokespersonRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_spokesperson_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageSpokespersonRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageSpokespersonRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectLocalizationDubImport(input: SaveVideoProjectLocalizationDubImportInput): VideoProjectLocalizationDubImportRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    if (input.pipeline !== OPENMONTAGE_LOCALIZATION_DUB_PIPELINE) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid localization-dub pipeline')
    }
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!/^[a-f0-9]{64}$/i.test(sourceHash)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid localization-dub pipeline source hash')
    }
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid localization-dub pipeline extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_localization_dubs (
            project_id, pipeline, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @pipeline, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          pipeline: input.pipeline,
          sourceKey,
          sourceHash: sourceHash.toLowerCase(),
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Localization-dub pipeline import extraction already exists for project')
        }
        throw cause
      }
      return this.getProjectLocalizationDubImport(projectId) as VideoProjectLocalizationDubImportRecord
    })
  }

  getProjectLocalizationDubImport(projectId: string): VideoProjectLocalizationDubImportRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_localization_dubs WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as LocalizationDubImportRow | undefined
    if (!row) return null
    if (row.pipeline !== OPENMONTAGE_LOCALIZATION_DUB_PIPELINE) return null
    return {
      projectId: row.project_id,
      pipeline: OPENMONTAGE_LOCALIZATION_DUB_PIPELINE,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageLocalizationDubExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectLocalizationDubRender(projectId: string, state: OpenMontageLocalizationDubRenderState): VideoProjectLocalizationDubRenderRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid localization-dub pipeline render state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_localization_dub_renders (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectLocalizationDubRender(id) as VideoProjectLocalizationDubRenderRecord
  }

  getProjectLocalizationDubRender(projectId: string): VideoProjectLocalizationDubRenderRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_localization_dub_renders WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageLocalizationDubRenderState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageLocalizationDubRenderState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  saveProjectReferenceAnalysis(input: SaveVideoProjectReferenceAnalysisInput): VideoProjectReferenceAnalysisRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const sourceKey = assertNonEmptyString(input.sourceKey, 'sourceKey')
    const sourceHash = assertNonEmptyString(input.sourceHash, 'sourceHash')
    if (!input.extraction || typeof input.extraction !== 'object' || Array.isArray(input.extraction)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid reference analysis extraction')
    }
    assertJsonObject(input.extraction as unknown as Record<string, unknown>, 'extraction')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const now = new Date().toISOString()
      try {
        this.db.prepare(`
          INSERT INTO video_project_reference_analyses (
            project_id, source_key, source_hash, extraction_json, created_at
          ) VALUES (
            @projectId, @sourceKey, @sourceHash, @extractionJson, @createdAt
          )
        `).run({
          projectId,
          sourceKey,
          sourceHash,
          extractionJson: JSON.stringify(input.extraction),
          createdAt: now,
        })
      } catch (cause) {
        if (cause instanceof Error && /UNIQUE constraint failed/i.test(cause.message)) {
          throw new VideoProjectRepositoryError('OPERATION_CONFLICT', 'Reference analysis already exists for project')
        }
        throw cause
      }
      return this.getProjectReferenceAnalysis(projectId) as VideoProjectReferenceAnalysisRecord
    })
  }

  getProjectReferenceAnalysis(projectId: string): VideoProjectReferenceAnalysisRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_reference_analyses WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as ReferenceAnalysisRow | undefined
    if (!row) return null
    return {
      projectId: row.project_id,
      sourceKey: row.source_key,
      sourceHash: row.source_hash,
      extraction: parseJsonValue(row.extraction_json, {}) as OpenMontageReferenceExtraction,
      createdAt: row.created_at,
    }
  }

  saveProjectReferencePreview(projectId: string, state: OpenMontageReferencePreviewState): VideoProjectReferencePreviewRecord {
    const id = assertNonEmptyString(projectId, 'projectId')
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid reference preview state')
    }
    assertJsonObject(state as unknown as Record<string, unknown>, 'state')
    if (!this.getProject(id)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    const now = new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_reference_previews (project_id, state_json, output_json, updated_at)
      VALUES (@projectId, @stateJson, @outputJson, @updatedAt)
      ON CONFLICT(project_id) DO UPDATE SET
        state_json = excluded.state_json,
        output_json = excluded.output_json,
        updated_at = excluded.updated_at
    `).run({
      projectId: id,
      stateJson: JSON.stringify(state),
      outputJson: state.output ? JSON.stringify(state.output) : null,
      updatedAt: now,
    })
    return this.getProjectReferencePreview(id) as VideoProjectReferencePreviewRecord
  }

  getProjectReferencePreview(projectId: string): VideoProjectReferencePreviewRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_reference_previews WHERE project_id = ?')
      .get(assertNonEmptyString(projectId, 'projectId')) as GithubPromoRenderRow | undefined
    if (!row) return null
    const state = parseJsonValue(row.state_json, null) as OpenMontageReferencePreviewState | null
    if (!state) return null
    const output = row.output_json ? parseJsonValue(row.output_json, null) as OpenMontageReferencePreviewState['output'] : null
    return { projectId: row.project_id, state: { ...state, output }, output, updatedAt: row.updated_at }
  }

  setImportSourceStatus(
    sourceType: string,
    sourceId: string,
    sourceRevision: number | null,
    status: OpenMontageImportSourceStatus,
  ): number {
    const type = assertNonEmptyString(sourceType, 'sourceType')
    const id = assertNonEmptyString(sourceId, 'sourceId')
    if (sourceRevision !== null) assertNonNegativeInteger(sourceRevision, 'sourceRevision')
    if (status !== 'available' && status !== 'deleted') {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid import source status')
    }
    const result = this.db.prepare(`
      UPDATE video_project_import_snapshots
      SET source_status = @status, updated_at = @updatedAt
      WHERE source_type = @sourceType
        AND source_id = @sourceId
        AND (@sourceRevision IS NULL OR source_revision = @sourceRevision)
    `).run({
      status,
      updatedAt: new Date().toISOString(),
      sourceType: type,
      sourceId: id,
      sourceRevision,
    })
    return result.changes
  }

  assetReferenceAvailability(assetId: string): 'present' | 'missing' {
    const row = this.db.prepare('SELECT deleted_at FROM assets WHERE id = ?').get(assetId) as { deleted_at: string | null } | undefined
    return row && row.deleted_at === null ? 'present' : 'missing'
  }

  listDeliveries(projectId: string): VideoDeliveryRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_deliveries
      WHERE project_id = ?
      ORDER BY created_at ASC, deliverable ASC, id ASC
    `).all(projectId) as DeliveryRow[]
    return rows.map(mapDelivery)
  }

  getDeliveryById(id: string): VideoDeliveryRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_deliveries WHERE id = ?').get(id) as DeliveryRow | undefined
    return row ? mapDelivery(row) : null
  }

  getDeliveryByKey(input: {
    projectId: string
    composeArtifactId: string
    bundleHash: string
    deliverable: VideoDeliveryKind
  }): VideoDeliveryRecord | null {
    const row = this.db.prepare(`
      SELECT * FROM video_project_deliveries
      WHERE project_id = @projectId AND compose_artifact_id = @composeArtifactId
        AND bundle_hash = @bundleHash AND deliverable = @deliverable
    `).get(input) as DeliveryRow | undefined
    return row ? mapDelivery(row) : null
  }

  recordDelivery(input: RecordVideoDeliveryInput): VideoDeliveryRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const composeArtifactId = assertNonEmptyString(input.composeArtifactId, 'composeArtifactId')
    assertPositiveInteger(input.composeRevision, 'composeRevision')
    const bundleHash = assertSha256(input.bundleHash)
    if (!['video', 'subtitles', 'cover', 'project_zip'].includes(input.deliverable)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid delivery kind')
    }
    const format = assertNonEmptyString(input.format, 'format')
    const fileName = assertNonEmptyString(input.fileName, 'fileName')
    if (fileName.length > 240 || /[\\/\x00-\x1f\x7f]/.test(fileName)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'fileName must be a safe base name')
    }
    const relativePath = normalizeRelativeArtifactPath(input.relativePath)
    const mimeType = assertNonEmptyString(input.mimeType, 'mimeType')
    assertNonNegativeInteger(input.sizeBytes, 'sizeBytes')
    const sha256 = assertSha256(input.sha256)
    const metadata = input.metadata ?? {}
    assertJsonObject(metadata, 'metadata')
    assertNoSecretKeys(metadata, 'metadata')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      const existing = this.getDeliveryByKey({
        projectId,
        composeArtifactId,
        bundleHash,
        deliverable: input.deliverable,
      })
      const now = new Date().toISOString()
      if (existing) {
        this.db.prepare(`
          UPDATE video_project_deliveries SET
            compose_revision = @composeRevision,
            format = @format,
            file_name = @fileName,
            relative_path = @relativePath,
            mime_type = @mimeType,
            size_bytes = @sizeBytes,
            sha256 = @sha256,
            metadata_json = @metadataJson,
            updated_at = @updatedAt
          WHERE id = @id
        `).run({
          id: existing.id,
          composeRevision: input.composeRevision,
          format,
          fileName,
          relativePath,
          mimeType,
          sizeBytes: input.sizeBytes,
          sha256,
          metadataJson: JSON.stringify(metadata),
          updatedAt: now,
        })
        return this.getDeliveryById(existing.id) as VideoDeliveryRecord
      }
      const record: VideoDeliveryRecord = {
        id: input.id ?? randomUUID(),
        projectId,
        composeArtifactId,
        composeRevision: input.composeRevision,
        bundleHash,
        deliverable: input.deliverable,
        format,
        fileName,
        relativePath,
        mimeType,
        sizeBytes: input.sizeBytes,
        sha256,
        metadata,
        createdAt: now,
        updatedAt: now,
      }
      this.db.prepare(`
        INSERT INTO video_project_deliveries (
          id, project_id, compose_artifact_id, compose_revision, bundle_hash, deliverable,
          format, file_name, relative_path, mime_type, size_bytes, sha256, metadata_json,
          created_at, updated_at
        ) VALUES (
          @id, @projectId, @composeArtifactId, @composeRevision, @bundleHash, @deliverable,
          @format, @fileName, @relativePath, @mimeType, @sizeBytes, @sha256, @metadataJson,
          @createdAt, @updatedAt
        )
      `).run({ ...record, metadataJson: JSON.stringify(record.metadata) })
      return record
    })
  }

  hasBridgeEvent(projectId: string, runId: string, bridgeSeq: number): boolean {
    assertNonEmptyString(projectId, 'projectId')
    assertNonEmptyString(runId, 'runId')
    assertPositiveInteger(bridgeSeq, 'bridgeSeq')
    const row = this.db.prepare(`
      SELECT 1 FROM video_project_events
      WHERE project_id = ? AND run_id = ? AND event_type LIKE 'bridge.%'
        AND json_extract(payload_json, '$.source') = 'bridge'
        AND json_extract(payload_json, '$.bridgeSeq') = ?
      LIMIT 1
    `).get(projectId, runId, bridgeSeq)
    return Boolean(row)
  }

  maxBridgeEventSeq(projectId: string, runId: string): number {
    assertNonEmptyString(projectId, 'projectId')
    assertNonEmptyString(runId, 'runId')
    const row = this.db.prepare(`
      SELECT COALESCE(MAX(CAST(json_extract(payload_json, '$.bridgeSeq') AS INTEGER)), 0) AS max_seq
      FROM video_project_events
      WHERE project_id = ? AND run_id = ? AND event_type LIKE 'bridge.%'
        AND json_extract(payload_json, '$.source') = 'bridge'
    `).get(projectId, runId) as { max_seq: number } | undefined
    return row?.max_seq ?? 0
  }

  reserveCost(input: ReserveVideoCostInput): VideoCostRecord {
    const operationId = assertNonEmptyString(input.operationId, 'operationId')
    const provider = assertNonEmptyString(input.provider, 'provider')
    const currency = assertNonEmptyString(input.currency, 'currency')
    assertNonNegativeInteger(input.estimatedMinor, 'estimatedMinor')
    const reservedMinor = input.reservedMinor ?? input.estimatedMinor
    assertNonNegativeInteger(reservedMinor, 'reservedMinor')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    return this.transaction(() => {
      if (!this.getProject(input.projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (this.getCostByOperationId(operationId)) {
        throw new VideoProjectRepositoryError('COST_OPERATION_CONFLICT', 'Cost operation already exists')
      }
      const now = new Date().toISOString()
      const record: VideoCostRecord = {
        id: input.id ?? randomUUID(),
        projectId: input.projectId,
        operationId,
        provider,
        currency,
        estimatedMinor: input.estimatedMinor,
        reservedMinor,
        actualMinor: null,
        status: 'reserved',
        remoteJobId: input.remoteJobId ?? null,
        createdAt: now,
        updatedAt: now,
      }
      this.db.prepare(`
        INSERT INTO video_project_costs (
          id, project_id, operation_id, provider, currency, estimated_minor, reserved_minor,
          actual_minor, status, remote_job_id, created_at, updated_at
        ) VALUES (
          @id, @projectId, @operationId, @provider, @currency, @estimatedMinor, @reservedMinor,
          NULL, @status, @remoteJobId, @createdAt, @updatedAt
        )
      `).run(record)
      this.appendEventTx({
        projectId: input.projectId,
        runId: null,
        eventType: 'cost.reserved',
        payload: {
          costId: record.id,
          operationId,
          provider,
          currency,
          estimatedMinor: record.estimatedMinor,
          reservedMinor: record.reservedMinor,
        },
      })
      return record
    })
  }

  markCostSubmitted(operationId: string, remoteJobId: string): VideoCostRecord {
    assertNonEmptyString(operationId, 'operationId')
    const remoteRef = assertNonEmptyString(remoteJobId, 'remoteJobId')
    return this.transaction(() => {
      const current = this.getCostByOperationId(operationId)
      if (!current) throw new VideoProjectRepositoryError('COST_NOT_FOUND', 'Cost operation not found')
      if (current.status !== 'reserved') {
        throw new VideoProjectRepositoryError('INVALID_STATE', `Cannot submit cost operation in status ${current.status}`)
      }
      const now = new Date().toISOString()
      const result = this.db.prepare(`
        UPDATE video_project_costs
        SET status = 'submitted', remote_job_id = @remoteJobId, updated_at = @now
        WHERE id = @id AND status = 'reserved'
      `).run({ remoteJobId: remoteRef, now, id: current.id })
      if (result.changes !== 1) throw new VideoProjectRepositoryError('INVALID_STATE', 'Cost operation was updated concurrently')
      this.appendEventTx({
        projectId: current.projectId,
        runId: null,
        eventType: 'cost.submitted',
        payload: { costId: current.id, operationId, remoteJobId: remoteRef },
      })
      return this.getCostByOperationId(operationId) as VideoCostRecord
    })
  }

  settleCost(operationId: string, input: SettleVideoCostInput): VideoCostRecord {
    assertNonEmptyString(operationId, 'operationId')
    const allowed: readonly VideoCostStatus[] = ['succeeded', 'failed', 'unknown', 'released', 'reconciled', 'cancelled']
    if (!allowed.includes(input.status)) throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid cost settlement status')
    if (input.status === 'succeeded' && (input.actualMinor === undefined || input.actualMinor === null)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'actualMinor is required for a succeeded cost')
    }
    if (input.actualMinor !== undefined && input.actualMinor !== null) assertNonNegativeInteger(input.actualMinor, 'actualMinor')
    if (input.remoteJobId !== undefined && input.remoteJobId !== null) assertNonEmptyString(input.remoteJobId, 'remoteJobId')
    return this.transaction(() => {
      const current = this.getCostByOperationId(operationId)
      if (!current) throw new VideoProjectRepositoryError('COST_NOT_FOUND', 'Cost operation not found')
      if (TERMINAL_COST_STATUSES.includes(current.status)) {
        throw new VideoProjectRepositoryError('INVALID_STATE', `Cost operation is already finalized as ${current.status}`)
      }
      const now = new Date().toISOString()
      const actualMinor = input.actualMinor === undefined ? current.actualMinor : input.actualMinor
      const remoteJobId = input.remoteJobId === undefined ? current.remoteJobId : input.remoteJobId
      const result = this.db.prepare(`
        UPDATE video_project_costs SET
          status = @status,
          actual_minor = @actualMinor,
          remote_job_id = @remoteJobId,
          updated_at = @now
        WHERE id = @id AND status = @currentStatus
      `).run({
        status: input.status,
        actualMinor,
        remoteJobId,
        now,
        id: current.id,
        currentStatus: current.status,
      })
      if (result.changes !== 1) throw new VideoProjectRepositoryError('INVALID_STATE', 'Cost operation was updated concurrently')
      this.appendEventTx({
        projectId: current.projectId,
        runId: null,
        eventType: `cost.${input.status}`,
        payload: {
          costId: current.id,
          operationId,
          status: input.status,
          actualMinor,
          currency: current.currency,
        },
      })
      return this.getCostByOperationId(operationId) as VideoCostRecord
    })
  }

  getCostByOperationId(operationId: string): VideoCostRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_costs WHERE operation_id = ?').get(operationId) as CostRow | undefined
    return row ? mapCost(row) : null
  }

  listCosts(projectId: string, status?: VideoCostStatus): VideoCostRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_costs
      WHERE project_id = @projectId
        AND (@status IS NULL OR status = @status)
      ORDER BY created_at ASC, id ASC
    `).all({ projectId, status: status ?? null }) as CostRow[]
    return rows.map(mapCost)
  }

  upsertEngineConfig(input: UpsertVideoEngineConfigInput): VideoEngineConfigRecord {
    const engineId = assertNonEmptyString(input.engineId, 'engineId')
    const commit = assertNonEmptyString(input.commit, 'commit')
    assertPositiveInteger(input.protocolVersion, 'protocolVersion')
    if (!ENGINE_INSTALL_STATES.includes(input.installState)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid engine install state')
    }
    const settings = input.settings ?? {}
    assertJsonObject(settings, 'settings')
    assertNoSecretKeys(settings, 'settings')
    const now = new Date().toISOString()
    const record: VideoEngineConfigRecord = {
      engineId,
      commit,
      protocolVersion: input.protocolVersion,
      installState: input.installState,
      settings,
      updatedAt: now,
    }
    this.db.prepare(`
      INSERT INTO video_engine_configs (
        engine_id, "commit", protocol_version, install_state, settings_json, updated_at
      ) VALUES (@engineId, @commit, @protocolVersion, @installState, @settingsJson, @updatedAt)
      ON CONFLICT(engine_id) DO UPDATE SET
        "commit" = excluded."commit",
        protocol_version = excluded.protocol_version,
        install_state = excluded.install_state,
        settings_json = excluded.settings_json,
        updated_at = excluded.updated_at
    `).run({ ...record, settingsJson: JSON.stringify(record.settings) })
    return record
  }

  getEngineConfig(engineId: string): VideoEngineConfigRecord | null {
    const row = this.db.prepare('SELECT * FROM video_engine_configs WHERE engine_id = ?').get(engineId) as EngineConfigRow | undefined
    return row ? mapEngineConfig(row) : null
  }

  listEngineConfigs(): VideoEngineConfigRecord[] {
    const rows = this.db.prepare('SELECT * FROM video_engine_configs ORDER BY engine_id ASC').all() as EngineConfigRow[]
    return rows.map(mapEngineConfig)
  }

  acquireRun(input: AcquireVideoRunInput, now: Date = new Date()): VideoRunRecord {
    const stageKey = assertNonEmptyString(input.stageKey, 'stageKey')
    assertPositiveInteger(input.stageRevision, 'stageRevision')
    const leaseOwner = assertNonEmptyString(input.leaseOwner, 'leaseOwner')
    const leaseExpiresAt = assertTimestamp(input.leaseExpiresAt, 'leaseExpiresAt')
    const nowIso = now.toISOString()
    if (Date.parse(leaseExpiresAt) <= now.getTime()) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'leaseExpiresAt must be in the future')
    }
    if (input.runId !== undefined) assertNonEmptyString(input.runId, 'runId')
    return this.transaction(() => {
      const project = this.getProject(input.projectId)
      if (!project) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (project.archivedAt) throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project is archived')
      const active = this.getActiveRun(input.projectId)
      if (active) {
        const expired = active.leaseExpiresAt !== null && Date.parse(active.leaseExpiresAt) <= now.getTime()
        if (!expired) {
          throw new VideoProjectRepositoryError('ACTIVE_RUN_CONFLICT', `Video project already has an active run ${active.runId}`)
        }
        this.db.prepare(`
          UPDATE video_project_runs SET status = 'expired', updated_at = @now
          WHERE run_id = @runId AND status = 'active'
        `).run({ now: nowIso, runId: active.runId })
      }
      const record: VideoRunRecord = {
        runId: input.runId ?? randomUUID(),
        projectId: input.projectId,
        stageKey,
        stageRevision: input.stageRevision,
        taskId: input.taskId ?? null,
        leaseOwner,
        leaseExpiresAt,
        status: 'active',
        remoteRef: input.remoteRef ?? null,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      this.db.prepare(`
        INSERT INTO video_project_runs (
          run_id, project_id, stage_key, stage_revision, task_id, lease_owner,
          lease_expires_at, status, remote_ref, created_at, updated_at
        ) VALUES (
          @runId, @projectId, @stageKey, @stageRevision, @taskId, @leaseOwner,
          @leaseExpiresAt, @status, @remoteRef, @createdAt, @updatedAt
        )
      `).run(record)
      return record
    })
  }

  getRun(runId: string): VideoRunRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_runs WHERE run_id = ?').get(runId) as RunRow | undefined
    return row ? mapRun(row) : null
  }

  getActiveRun(projectId: string): VideoRunRecord | null {
    const row = this.db.prepare(`
      SELECT * FROM video_project_runs WHERE project_id = ? AND status = 'active' LIMIT 1
    `).get(projectId) as RunRow | undefined
    return row ? mapRun(row) : null
  }

  listActiveProjectIds(): string[] {
    const rows = this.db.prepare(`
      SELECT p.id FROM video_projects p
      WHERE p.status IN ('queued', 'running', 'cancelling')
         OR EXISTS (
           SELECT 1 FROM video_project_runs r
           WHERE r.project_id = p.id AND r.status = 'active'
         )
      ORDER BY p.id ASC
    `).all() as Array<{ id: string }>
    return rows.map((row) => row.id)
  }

  countProjects(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM video_projects').get() as { count: number }
    return row.count
  }

  listRuns(projectId: string, status?: VideoRunStatus): VideoRunRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_runs
      WHERE project_id = @projectId
        AND (@status IS NULL OR status = @status)
      ORDER BY created_at DESC, rowid DESC
    `).all({ projectId, status: status ?? null }) as RunRow[]
    return rows.map(mapRun)
  }

  renewRunLease(runId: string, leaseOwner: string, leaseExpiresAt: string, now: Date = new Date()): VideoRunRecord {
    assertNonEmptyString(leaseOwner, 'leaseOwner')
    const nextExpiry = assertTimestamp(leaseExpiresAt, 'leaseExpiresAt')
    const nowIso = now.toISOString()
    if (Date.parse(nextExpiry) <= now.getTime()) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'leaseExpiresAt must be in the future')
    }
    return this.transaction(() => {
      const current = this.getRun(runId)
      if (!current) throw new VideoProjectRepositoryError('RUN_NOT_FOUND', 'Video run not found')
      if (current.status !== 'active' || current.leaseOwner !== leaseOwner) {
        throw new VideoProjectRepositoryError('RUN_LEASE_LOST', 'Video run lease is no longer held by this owner')
      }
      if (current.leaseExpiresAt !== null && Date.parse(current.leaseExpiresAt) <= now.getTime()) {
        throw new VideoProjectRepositoryError('RUN_LEASE_LOST', 'Video run lease has expired')
      }
      const result = this.db.prepare(`
        UPDATE video_project_runs
        SET lease_expires_at = @leaseExpiresAt, updated_at = @now
        WHERE run_id = @runId AND status = 'active' AND lease_owner = @leaseOwner
      `).run({ leaseExpiresAt: nextExpiry, now: nowIso, runId, leaseOwner })
      if (result.changes !== 1) throw new VideoProjectRepositoryError('RUN_LEASE_LOST', 'Video run lease is no longer held by this owner')
      return this.getRun(runId) as VideoRunRecord
    })
  }

  completeRun(
    runId: string,
    status: Exclude<VideoRunStatus, 'active' | 'expired'>,
    patch: { remoteRef?: string | null; taskId?: string | null } = {},
  ): VideoRunRecord {
    if (!['succeeded', 'failed', 'cancelled'].includes(status)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid terminal run status')
    }
    return this.transaction(() => {
      const current = this.getRun(runId)
      if (!current) throw new VideoProjectRepositoryError('RUN_NOT_FOUND', 'Video run not found')
      if (current.status !== 'active') {
        throw new VideoProjectRepositoryError('INVALID_STATE', `Video run is already ${current.status}`)
      }
      const now = new Date().toISOString()
      const result = this.db.prepare(`
        UPDATE video_project_runs SET
          status = @status,
          remote_ref = CASE WHEN @remoteRefSet = 1 THEN @remoteRef ELSE remote_ref END,
          task_id = CASE WHEN @taskIdSet = 1 THEN @taskId ELSE task_id END,
          updated_at = @now
        WHERE run_id = @runId AND status = 'active'
      `).run({
        status,
        remoteRefSet: patch.remoteRef === undefined ? 0 : 1,
        remoteRef: patch.remoteRef ?? null,
        taskIdSet: patch.taskId === undefined ? 0 : 1,
        taskId: patch.taskId ?? null,
        now,
        runId,
      })
      if (result.changes !== 1) throw new VideoProjectRepositoryError('INVALID_STATE', 'Video run was updated concurrently')
      return this.getRun(runId) as VideoRunRecord
    })
  }

  expireStaleRuns(now: Date = new Date()): number {
    const nowIso = now.toISOString()
    const result = this.db.prepare(`
      UPDATE video_project_runs
      SET status = 'expired', updated_at = @now
      WHERE status = 'active' AND lease_expires_at IS NOT NULL AND lease_expires_at <= @now
    `).run({ now: nowIso })
    return result.changes
  }

  private appendEventTx(input: AppendVideoEventInput): VideoEventRecord {
    const now = new Date().toISOString()
    const row = this.db.prepare(`
      SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq
      FROM video_project_events WHERE project_id = ?
    `).get(input.projectId) as { next_seq: number }
    const record: VideoEventRecord = {
      projectId: input.projectId,
      seq: row.next_seq,
      runId: input.runId ?? null,
      eventType: input.eventType,
      payload: input.payload ?? {},
      createdAt: now,
    }
    this.db.prepare(`
      INSERT INTO video_project_events (project_id, seq, run_id, event_type, payload_json, created_at)
      VALUES (@projectId, @seq, @runId, @eventType, @payloadJson, @createdAt)
    `).run({ ...record, payloadJson: JSON.stringify(record.payload) })
    return record
  }

  listLibrarySeries(): OpenMontageLibrarySeries[] {
    const rows = this.db.prepare('SELECT * FROM video_library_series ORDER BY created_at ASC, id ASC').all() as LibrarySeriesRow[]
    return rows.map(mapLibrarySeries)
  }

  getLibrarySeries(id: string): OpenMontageLibrarySeries | null {
    const row = this.db.prepare('SELECT * FROM video_library_series WHERE id = ?').get(id) as LibrarySeriesRow | undefined
    return row ? mapLibrarySeries(row) : null
  }

  createLibrarySeries(input: CreateVideoLibrarySeriesInput): OpenMontageLibrarySeries {
    const name = assertNonEmptyString(input.name, 'name')
    const description = (input.description ?? '').trim()
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    const now = new Date().toISOString()
    const record: OpenMontageLibrarySeries = {
      id: input.id ?? randomUUID(),
      name,
      description,
      createdAt: now,
      updatedAt: now,
    }
    this.db.prepare(`
      INSERT INTO video_library_series (id, name, description, created_at, updated_at)
      VALUES (@id, @name, @description, @createdAt, @updatedAt)
    `).run(record)
    return record
  }

  updateLibrarySeries(id: string, patch: UpdateVideoLibrarySeriesInput): OpenMontageLibrarySeries {
    return this.transaction(() => {
      const current = this.getLibrarySeries(id)
      if (!current) throw new VideoProjectRepositoryError('LIBRARY_SERIES_NOT_FOUND', 'Library series not found')
      const name = patch.name === undefined ? current.name : assertNonEmptyString(patch.name, 'name')
      const description = patch.description === undefined ? current.description : patch.description.trim()
      const updatedAt = new Date().toISOString()
      const next: OpenMontageLibrarySeries = { ...current, name, description, updatedAt }
      this.db.prepare(`
        UPDATE video_library_series SET name = @name, description = @description, updated_at = @updatedAt WHERE id = @id
      `).run(next)
      return next
    })
  }

  listLibraryAssets(): OpenMontageLibraryAsset[] {
    const rows = this.db.prepare('SELECT * FROM video_library_assets ORDER BY created_at ASC, id ASC').all() as LibraryAssetRow[]
    return rows.map((row) => this.hydrateLibraryAsset(row))
  }

  getLibraryAsset(id: string): OpenMontageLibraryAsset | null {
    const row = this.db.prepare('SELECT * FROM video_library_assets WHERE id = ?').get(id) as LibraryAssetRow | undefined
    return row ? this.hydrateLibraryAsset(row) : null
  }

  getLibraryAssetVersion(id: string, version: number): OpenMontageLibraryAssetVersion | null {
    const asset = this.getLibraryAsset(id)
    if (!asset) return null
    return asset.versions.find((item) => item.version === version) ?? null
  }

  createLibraryAsset(input: CreateVideoLibraryAssetInput): OpenMontageLibraryAsset {
    const kind = assertLibraryAssetKind(input.kind)
    const name = assertNonEmptyString(input.name, 'name')
    const source = assertNonEmptyString(input.source, 'source')
    const license = assertNonEmptyString(input.license, 'license')
    const contentHash = assertContentHash(input.contentHash)
    assertJsonObject(input.payload, 'payload')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    const now = new Date().toISOString()
    const id = input.id ?? randomUUID()
    const record: OpenMontageLibraryAssetVersion = {
      assetId: id,
      version: 1,
      kind,
      name,
      description: (input.description ?? '').trim(),
      source,
      license,
      licenseUrl: normalizeOptionalText(input.licenseUrl),
      attribution: (input.attribution ?? '').trim(),
      authorized: true,
      payload: input.payload,
      contentHash,
      createdAt: now,
    }
    this.transaction(() => {
      this.db.prepare(`
        INSERT INTO video_library_assets (
          id, current_version, kind, name, description, source, license, license_url, attribution,
          authorized, payload_json, content_hash, created_at, updated_at
        ) VALUES (
          @assetId, @version, @kind, @name, @description, @source, @license, @licenseUrl, @attribution,
          1, @payloadJson, @contentHash, @createdAt, @createdAt
        )
      `).run({ ...record, payloadJson: JSON.stringify(record.payload) })
      this.insertLibraryAssetVersion(record)
    })
    return this.getLibraryAsset(id) as OpenMontageLibraryAsset
  }

  updateLibraryAsset(id: string, input: UpdateVideoLibraryAssetInput): OpenMontageLibraryAsset {
    const kind = assertLibraryAssetKind(input.kind)
    const name = assertNonEmptyString(input.name, 'name')
    const source = assertNonEmptyString(input.source, 'source')
    const license = assertNonEmptyString(input.license, 'license')
    const contentHash = assertContentHash(input.contentHash)
    assertJsonObject(input.payload, 'payload')
    return this.transaction(() => {
      const current = this.getLibraryAsset(id)
      if (!current) throw new VideoProjectRepositoryError('LIBRARY_ASSET_NOT_FOUND', 'Library asset not found')
      const now = new Date().toISOString()
      const version: OpenMontageLibraryAssetVersion = {
        assetId: id,
        version: current.currentVersion + 1,
        kind,
        name,
        description: input.description.trim(),
        source,
        license,
        licenseUrl: normalizeOptionalText(input.licenseUrl),
        attribution: input.attribution.trim(),
        authorized: true,
        payload: input.payload,
        contentHash,
        createdAt: now,
      }
      this.insertLibraryAssetVersion(version)
      this.db.prepare(`
        UPDATE video_library_assets SET
          current_version = @version, kind = @kind, name = @name, description = @description,
          source = @source, license = @license, license_url = @licenseUrl, attribution = @attribution,
          payload_json = @payloadJson, content_hash = @contentHash, updated_at = @now
        WHERE id = @id
      `).run({ ...version, payloadJson: JSON.stringify(version.payload), now, id })
      return this.getLibraryAsset(id) as OpenMontageLibraryAsset
    })
  }

  listLibraryTemplates(): OpenMontageLibraryTemplate[] {
    const rows = this.db.prepare('SELECT * FROM video_library_templates ORDER BY created_at ASC, id ASC').all() as LibraryTemplateRow[]
    return rows.map((row) => this.hydrateLibraryTemplate(row))
  }

  getLibraryTemplate(id: string): OpenMontageLibraryTemplate | null {
    const row = this.db.prepare('SELECT * FROM video_library_templates WHERE id = ?').get(id) as LibraryTemplateRow | undefined
    return row ? this.hydrateLibraryTemplate(row) : null
  }

  getLibraryTemplateVersion(id: string, version: number): OpenMontageLibraryTemplateVersion | null {
    const template = this.getLibraryTemplate(id)
    if (!template) return null
    return template.versions.find((item) => item.version === version) ?? null
  }

  createLibraryTemplate(input: CreateVideoLibraryTemplateInput): OpenMontageLibraryTemplate {
    const name = assertNonEmptyString(input.name, 'name')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    const contentHash = assertContentHash(input.contentHash)
    const costPolicy = assertLibraryTemplateCostPolicy(input.costPolicy)
    assertJsonObject(input.settings as unknown as Record<string, unknown>, 'settings')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    const now = new Date().toISOString()
    const id = input.id ?? randomUUID()
    const version: OpenMontageLibraryTemplateVersion = {
      templateId: id,
      version: 1,
      name,
      pipeline,
      description: (input.description ?? '').trim(),
      settings: input.settings,
      costPolicy,
      contentHash,
      createdAt: now,
    }
    this.transaction(() => {
      this.db.prepare(`
        INSERT INTO video_library_templates (
          id, current_version, name, pipeline, description, settings_json, cost_policy,
          content_hash, created_at, updated_at
        ) VALUES (
          @templateId, @version, @name, @pipeline, @description, @settingsJson, @costPolicy,
          @contentHash, @createdAt, @createdAt
        )
      `).run({ ...version, settingsJson: JSON.stringify(version.settings) })
      this.insertLibraryTemplateVersion(version)
    })
    return this.getLibraryTemplate(id) as OpenMontageLibraryTemplate
  }

  updateLibraryTemplate(id: string, input: UpdateVideoLibraryTemplateInput): OpenMontageLibraryTemplate {
    const name = assertNonEmptyString(input.name, 'name')
    const pipeline = assertNonEmptyString(input.pipeline, 'pipeline')
    const contentHash = assertContentHash(input.contentHash)
    const costPolicy = assertLibraryTemplateCostPolicy(input.costPolicy)
    assertJsonObject(input.settings as unknown as Record<string, unknown>, 'settings')
    return this.transaction(() => {
      const current = this.getLibraryTemplate(id)
      if (!current) throw new VideoProjectRepositoryError('LIBRARY_TEMPLATE_NOT_FOUND', 'Library template not found')
      const now = new Date().toISOString()
      const version: OpenMontageLibraryTemplateVersion = {
        templateId: id,
        version: current.currentVersion + 1,
        name,
        pipeline,
        description: input.description.trim(),
        settings: input.settings,
        costPolicy,
        contentHash,
        createdAt: now,
      }
      this.insertLibraryTemplateVersion(version)
      this.db.prepare(`
        UPDATE video_library_templates SET
          current_version = @version, name = @name, pipeline = @pipeline, description = @description,
          settings_json = @settingsJson, cost_policy = @costPolicy, content_hash = @contentHash,
          updated_at = @now
        WHERE id = @id
      `).run({ ...version, settingsJson: JSON.stringify(version.settings), now, id })
      return this.getLibraryTemplate(id) as OpenMontageLibraryTemplate
    })
  }

  getProjectLibraryBinding(projectId: string): VideoProjectLibraryBindingRecord | null {
    const row = this.db.prepare('SELECT * FROM video_project_library_bindings WHERE project_id = ?').get(projectId) as LibraryBindingRow | undefined
    return row ? mapLibraryBinding(row) : null
  }

  createProjectLibraryBinding(input: {
    projectId: string
    binding: OpenMontageProjectLibraryBindingSnapshot
    hash: string
  }): VideoProjectLibraryBindingRecord {
    const projectId = assertNonEmptyString(input.projectId, 'projectId')
    const hash = assertContentHash(input.hash)
    assertJsonObject(input.binding as unknown as Record<string, unknown>, 'binding')
    return this.transaction(() => {
      if (!this.getProject(projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
      if (this.getProjectLibraryBinding(projectId)) {
        throw new VideoProjectRepositoryError('INVALID_STATE', 'Video project already has an immutable library binding')
      }
      const now = new Date().toISOString()
      this.db.prepare(`
        INSERT INTO video_project_library_bindings (
          project_id, series_id, template_id, template_version, binding_json, binding_hash, created_at, updated_at
        ) VALUES (
          @projectId, @seriesId, @templateId, @templateVersion, @bindingJson, @hash, @now, @now
        )
      `).run({
        projectId,
        seriesId: input.binding.series?.id ?? null,
        templateId: input.binding.template?.id ?? null,
        templateVersion: input.binding.template?.version ?? null,
        bindingJson: JSON.stringify(input.binding),
        hash,
        now,
      })
      return this.getProjectLibraryBinding(projectId) as VideoProjectLibraryBindingRecord
    })
  }

  private hydrateLibraryAsset(row: LibraryAssetRow): OpenMontageLibraryAsset {
    const versionRows = this.db.prepare(`
      SELECT * FROM video_library_asset_versions WHERE asset_id = ? ORDER BY version ASC
    `).all(row.id) as LibraryAssetVersionRow[]
    const versions = versionRows.map(mapLibraryAssetVersion)
    const current = versions.find((item) => item.version === row.current_version) ?? {
      assetId: row.id,
      version: row.current_version,
      kind: row.kind,
      name: row.name,
      description: row.description,
      source: row.source,
      license: row.license,
      licenseUrl: row.license_url,
      attribution: row.attribution,
      authorized: true as const,
      payload: parseJsonObject(row.payload_json),
      contentHash: row.content_hash,
      createdAt: row.created_at,
    }
    return {
      ...current,
      currentVersion: row.current_version,
      updatedAt: row.updated_at,
      versions,
    }
  }

  private insertLibraryAssetVersion(version: OpenMontageLibraryAssetVersion): void {
    this.db.prepare(`
      INSERT INTO video_library_asset_versions (
        asset_id, version, kind, name, description, source, license, license_url, attribution,
        authorized, payload_json, content_hash, created_at
      ) VALUES (
        @assetId, @version, @kind, @name, @description, @source, @license, @licenseUrl, @attribution,
        1, @payloadJson, @contentHash, @createdAt
      )
    `).run({ ...version, payloadJson: JSON.stringify(version.payload) })
  }

  private hydrateLibraryTemplate(row: LibraryTemplateRow): OpenMontageLibraryTemplate {
    const versionRows = this.db.prepare(`
      SELECT * FROM video_library_template_versions WHERE template_id = ? ORDER BY version ASC
    `).all(row.id) as LibraryTemplateVersionRow[]
    const versions = versionRows.map(mapLibraryTemplateVersion)
    const current = versions.find((item) => item.version === row.current_version) ?? {
      templateId: row.id,
      version: row.current_version,
      name: row.name,
      pipeline: row.pipeline,
      description: row.description,
      settings: parseJsonObject(row.settings_json) as OpenMontageLibraryTemplateSettings,
      costPolicy: row.cost_policy,
      contentHash: row.content_hash,
      createdAt: row.created_at,
    }
    return {
      ...current,
      currentVersion: row.current_version,
      updatedAt: row.updated_at,
      versions,
    }
  }

  private insertLibraryTemplateVersion(version: OpenMontageLibraryTemplateVersion): void {
    this.db.prepare(`
      INSERT INTO video_library_template_versions (
        template_id, version, name, pipeline, description, settings_json, cost_policy, content_hash, created_at
      ) VALUES (
        @templateId, @version, @name, @pipeline, @description, @settingsJson, @costPolicy, @contentHash, @createdAt
      )
    `).run({ ...version, settingsJson: JSON.stringify(version.settings) })
  }

  runInTransaction<T>(fn: () => T): T {
    return this.transaction(fn)
  }

  createProductionBatch(input: CreateProductionBatchInput): VideoProductionBatchRecord {
    const name = assertNonEmptyString(input.name, 'name')
    assertPositiveInteger(input.concurrencyLimit, 'concurrencyLimit')
    if (input.concurrencyLimit > 8) throw new VideoProjectRepositoryError('INVALID_CONCURRENCY', 'concurrencyLimit must be between 1 and 8')
    if (!/^[A-Z]{3}$/.test(input.currency)) throw new VideoProjectRepositoryError('INVALID_CURRENCY', 'currency must be a 3-letter uppercase code')
    assertNonNegativeInteger(input.totalCapMinor, 'totalCapMinor')
    if (input.items.length === 0) throw new VideoProjectRepositoryError('BATCH_ITEMS_EMPTY', 'batch requires at least one project')
    if (input.id !== undefined) assertNonEmptyString(input.id, 'id')
    const id = input.id ?? randomUUID()
    const now = input.createdAt ?? new Date().toISOString()
    const seen = new Set<string>()
    for (const item of input.items) {
      assertNonEmptyString(item.projectId, 'item.projectId')
      assertNonNegativeInteger(item.position, 'item.position')
      assertNonNegativeInteger(item.capMinor, 'item.capMinor')
      if (seen.has(item.projectId)) throw new VideoProjectRepositoryError('BATCH_ITEM_DUPLICATE', `duplicate project ${item.projectId} in batch`)
      seen.add(item.projectId)
    }
    return this.transaction(() => {
      this.db.prepare(`
        INSERT INTO video_production_batches (
          id, name, status, concurrency_limit, budget_currency, budget_cap_minor, require_paid_approval, created_at, updated_at
        ) VALUES (
          @id, @name, 'draft', @concurrencyLimit, @currency, @totalCapMinor, @requirePaidApproval, @createdAt, @updatedAt
        )
      `).run({
        id,
        name,
        concurrencyLimit: input.concurrencyLimit,
        currency: input.currency,
        totalCapMinor: input.totalCapMinor,
        requirePaidApproval: input.requirePaidApproval ? 1 : 0,
        createdAt: now,
        updatedAt: now,
      })
      const insertItem = this.db.prepare(`
        INSERT INTO video_production_batch_items (
          batch_id, project_id, position, status, budget_currency, budget_cap_minor,
          task_id, request_id, stage_key, stage_revision, step,
          started_at, finished_at, error_code, error_message, updated_at
        ) VALUES (
          @batchId, @projectId, @position, 'pending', @currency, @capMinor,
          NULL, NULL, NULL, NULL, 0,
          NULL, NULL, NULL, NULL, @updatedAt
        )
      `)
      for (const item of input.items) {
        insertItem.run({
          batchId: id,
          projectId: item.projectId,
          position: item.position,
          currency: input.currency,
          capMinor: item.capMinor,
          updatedAt: now,
        })
      }
      const batch = this.getProductionBatch(id)
      if (!batch) throw new VideoProjectRepositoryError('BATCH_NOT_FOUND', 'Production batch was not created')
      return batch
    })
  }

  getProductionBatch(id: string): VideoProductionBatchRecord | null {
    const row = this.db.prepare('SELECT * FROM video_production_batches WHERE id = ?').get(id) as ProductionBatchRow | undefined
    return row ? mapProductionBatch(row) : null
  }

  listProductionBatches(limit = 50): VideoProductionBatchRecord[] {
    const bounded = clampInteger(limit, 50, 1, 200)
    const rows = this.db.prepare(`
      SELECT * FROM video_production_batches
      ORDER BY created_at DESC, id ASC
      LIMIT ?
    `).all(bounded) as ProductionBatchRow[]
    return rows.map(mapProductionBatch)
  }

  updateProductionBatchStatus(id: string, status: OpenMontageBatchStatus): VideoProductionBatchRecord {
    if (!OPENMONTAGE_BATCH_STATUSES.includes(status)) {
      throw new VideoProjectRepositoryError('INVALID_BATCH_STATUS', `Unsupported batch status ${String(status)}`)
    }
    return this.transaction(() => {
      const existing = this.getProductionBatch(id)
      if (!existing) throw new VideoProjectRepositoryError('BATCH_NOT_FOUND', 'Production batch not found')
      const updatedAt = new Date().toISOString()
      this.db.prepare('UPDATE video_production_batches SET status = ?, updated_at = ? WHERE id = ?').run(status, updatedAt, id)
      return { ...existing, status, updatedAt }
    })
  }

  listProductionBatchItems(batchId: string): OpenMontageProductionBatchItem[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_production_batch_items
      WHERE batch_id = ?
      ORDER BY position ASC
    `).all(batchId) as ProductionBatchItemRow[]
    return rows.map(mapProductionBatchItem)
  }

  updateProductionBatchItem(
    batchId: string,
    projectId: string,
    patch: UpdateProductionBatchItemInput,
  ): OpenMontageProductionBatchItem {
    return this.transaction(() => {
      const row = this.db.prepare(`
        SELECT * FROM video_production_batch_items WHERE batch_id = ? AND project_id = ?
      `).get(batchId, projectId) as ProductionBatchItemRow | undefined
      if (!row) throw new VideoProjectRepositoryError('BATCH_ITEM_NOT_FOUND', 'Production batch item not found')
      const current = mapProductionBatchItem(row)
      if (patch.status !== undefined && !OPENMONTAGE_BATCH_ITEM_STATUSES.includes(patch.status)) {
        throw new VideoProjectRepositoryError('INVALID_BATCH_ITEM_STATUS', `Unsupported batch item status ${String(patch.status)}`)
      }
      if (patch.step !== undefined) assertNonNegativeInteger(patch.step, 'step')
      if (patch.stageRevision !== undefined && patch.stageRevision !== null) {
        assertPositiveInteger(patch.stageRevision, 'stageRevision')
      }
      if (patch.requestId === '') throw new VideoProjectRepositoryError('INVALID_REQUEST_ID', 'requestId cannot be empty')
      if (patch.stageKey === '') throw new VideoProjectRepositoryError('INVALID_STAGE_KEY', 'stageKey cannot be empty')
      const next: OpenMontageProductionBatchItem = {
        ...current,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.taskId !== undefined ? { taskId: patch.taskId } : {}),
        ...(patch.requestId !== undefined ? { requestId: patch.requestId } : {}),
        ...(patch.stageKey !== undefined ? { stageKey: patch.stageKey } : {}),
        ...(patch.stageRevision !== undefined ? { stageRevision: patch.stageRevision } : {}),
        ...(patch.step !== undefined ? { step: patch.step } : {}),
        ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
        ...(patch.finishedAt !== undefined ? { finishedAt: patch.finishedAt } : {}),
        ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        updatedAt: patch.updatedAt ?? new Date().toISOString(),
      }
      this.db.prepare(`
        UPDATE video_production_batch_items SET
          status = @status,
          task_id = @taskId,
          request_id = @requestId,
          stage_key = @stageKey,
          stage_revision = @stageRevision,
          step = @step,
          started_at = @startedAt,
          finished_at = @finishedAt,
          error_code = @errorCode,
          error_message = @errorMessage,
          updated_at = @updatedAt
        WHERE batch_id = @batchId AND project_id = @projectId
      `).run({
        batchId,
        projectId,
        status: next.status,
        taskId: next.taskId,
        requestId: next.requestId,
        stageKey: next.stageKey,
        stageRevision: next.stageRevision,
        step: next.step,
        startedAt: next.startedAt,
        finishedAt: next.finishedAt,
        errorCode: next.errorCode,
        errorMessage: next.errorMessage,
        updatedAt: next.updatedAt,
      })
      return next
    })
  }

  findProductionBatchItemByTaskId(taskId: string): OpenMontageProductionBatchItem | null {
    const row = this.db.prepare(`
      SELECT * FROM video_production_batch_items
      WHERE task_id = ?
      ORDER BY updated_at DESC
      LIMIT 1
    `).get(taskId) as ProductionBatchItemRow | undefined
    return row ? mapProductionBatchItem(row) : null
  }

  findActiveProductionBatchForProject(projectId: string, excludeBatchId?: string): ActiveProductionBatchForProject | null {
    const row = this.db.prepare(`
      SELECT b.id AS batch_id, b.name AS batch_name, b.status AS status
      FROM video_production_batch_items i
      JOIN video_production_batches b ON b.id = i.batch_id
      WHERE i.project_id = @projectId
        AND b.status IN ('draft', 'running', 'awaiting_approval')
        AND (@excludeBatchId IS NULL OR b.id <> @excludeBatchId)
      ORDER BY b.created_at DESC
      LIMIT 1
    `).get({ projectId, excludeBatchId: excludeBatchId ?? null }) as { batch_id: string; batch_name: string; status: OpenMontageBatchStatus } | undefined
    return row ? { batchId: row.batch_id, batchName: row.batch_name, status: row.status } : null
  }

  createRenderOutput(input: CreateRenderOutputInput): OpenMontageRenderOutput {
    if (!this.getProject(input.projectId)) throw new VideoProjectRepositoryError('PROJECT_NOT_FOUND', 'Video project not found')
    if (!OPENMONTAGE_RENDER_OUTPUT_KINDS.includes(input.kind)) {
      throw new VideoProjectRepositoryError('INVALID_RENDER_OUTPUT', `Unsupported render output kind ${String(input.kind)}`)
    }
    if (!OPENMONTAGE_RENDER_RUNTIME_IDS.includes(input.runtime)) {
      throw new VideoProjectRepositoryError('INVALID_RENDER_RUNTIME', `Unsupported render runtime ${String(input.runtime)}`)
    }
    if (input.aspect !== 'source' && !OPENMONTAGE_RENDER_OUTPUT_ASPECTS.includes(input.aspect)) {
      throw new VideoProjectRepositoryError('INVALID_RENDER_ASPECT', `Unsupported render aspect ${String(input.aspect)}`)
    }
    if (input.kind === 'aspect' && input.aspect === 'source') {
      throw new VideoProjectRepositoryError('INVALID_RENDER_ASPECT', 'aspect outputs require a concrete aspect ratio')
    }
    const label = assertNonEmptyString(input.label, 'label')
    assertPositiveInteger(input.width, 'width')
    assertPositiveInteger(input.height, 'height')
    if (typeof input.durationSeconds !== 'number' || !Number.isFinite(input.durationSeconds) || input.durationSeconds < 0) {
      throw new VideoProjectRepositoryError('INVALID_RENDER_OUTPUT', 'durationSeconds must be a non-negative finite number')
    }
    const mimeType = assertNonEmptyString(input.mimeType, 'mimeType')
    const fileName = assertNonEmptyString(input.fileName, 'fileName')
    const relativePath = assertNonEmptyString(input.relativePath, 'relativePath')
    assertNonNegativeInteger(input.sizeBytes, 'sizeBytes')
    const sha256 = assertSha256(input.sha256)
    const sourceSha256 = assertSha256(input.sourceSha256)
    const id = input.id ?? randomUUID()
    const createdAt = input.createdAt ?? new Date().toISOString()
    this.db.prepare(`
      INSERT INTO video_project_render_outputs (
        id, project_id, kind, runtime, aspect, label, width, height, duration_seconds,
        mime_type, file_name, relative_path, size_bytes, sha256, source_sha256, created_at
      ) VALUES (
        @id, @projectId, @kind, @runtime, @aspect, @label, @width, @height, @durationSeconds,
        @mimeType, @fileName, @relativePath, @sizeBytes, @sha256, @sourceSha256, @createdAt
      )
    `).run({
      id,
      projectId: input.projectId,
      kind: input.kind,
      runtime: input.runtime,
      aspect: input.aspect,
      label,
      width: input.width,
      height: input.height,
      durationSeconds: input.durationSeconds,
      mimeType,
      fileName,
      relativePath,
      sizeBytes: input.sizeBytes,
      sha256,
      sourceSha256,
      createdAt,
    })
    return {
      id,
      projectId: input.projectId,
      kind: input.kind,
      runtime: input.runtime,
      aspect: input.aspect,
      label,
      width: input.width,
      height: input.height,
      durationSeconds: input.durationSeconds,
      mimeType,
      fileName,
      relativePath,
      sizeBytes: input.sizeBytes,
      sha256,
      sourceSha256,
      createdAt,
    }
  }

  getRenderOutput(id: string): OpenMontageRenderOutput | null {
    const row = this.db.prepare('SELECT * FROM video_project_render_outputs WHERE id = ?').get(id) as RenderOutputRow | undefined
    return row ? mapRenderOutput(row) : null
  }

  findRenderOutput(
    projectId: string,
    kind: OpenMontageRenderOutputKind,
    runtime: OpenMontageRenderRuntimeId,
    aspect: OpenMontageRenderAspect | 'source',
    sourceSha256: string,
  ): OpenMontageRenderOutput | null {
    const row = this.db.prepare(`
      SELECT * FROM video_project_render_outputs
      WHERE project_id = @projectId AND kind = @kind AND runtime = @runtime
        AND aspect = @aspect AND source_sha256 = @sourceSha256
    `).get({ projectId, kind, runtime, aspect, sourceSha256 }) as RenderOutputRow | undefined
    return row ? mapRenderOutput(row) : null
  }

  listRenderOutputs(projectId: string, kind?: OpenMontageRenderOutputKind): OpenMontageRenderOutput[] {
    const rows = this.db.prepare(`
      SELECT * FROM video_project_render_outputs
      WHERE project_id = @projectId AND (@kind IS NULL OR kind = @kind)
      ORDER BY created_at DESC, id ASC
    `).all({ projectId, kind: kind ?? null }) as RenderOutputRow[]
    return rows.map(mapRenderOutput)
  }

  deleteRenderOutput(id: string): boolean {
    return this.db.prepare('DELETE FROM video_project_render_outputs WHERE id = ?').run(id).changes === 1
  }

  private transaction<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate()
  }
}

function mapProductionBatch(row: ProductionBatchRow): VideoProductionBatchRecord {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    concurrencyLimit: row.concurrency_limit,
    currency: row.budget_currency,
    totalCapMinor: row.budget_cap_minor,
    requirePaidApproval: row.require_paid_approval === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapProductionBatchItem(row: ProductionBatchItemRow): OpenMontageProductionBatchItem {
  return {
    batchId: row.batch_id,
    projectId: row.project_id,
    position: row.position,
    status: row.status,
    budgetCurrency: row.budget_currency,
    budgetCapMinor: row.budget_cap_minor,
    taskId: row.task_id,
    requestId: row.request_id,
    stageKey: row.stage_key,
    stageRevision: row.stage_revision,
    step: row.step,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    updatedAt: row.updated_at,
  }
}

function mapRenderOutput(row: RenderOutputRow): OpenMontageRenderOutput {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    runtime: row.runtime,
    aspect: row.aspect,
    label: row.label,
    width: row.width,
    height: row.height,
    durationSeconds: row.duration_seconds,
    mimeType: row.mime_type,
    fileName: row.file_name,
    relativePath: row.relative_path,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    sourceSha256: row.source_sha256,
    createdAt: row.created_at,
  }
}

function mapLibrarySeries(row: LibrarySeriesRow): OpenMontageLibrarySeries {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapLibraryAssetVersion(row: LibraryAssetVersionRow): OpenMontageLibraryAssetVersion {
  return {
    assetId: row.asset_id,
    version: row.version,
    kind: row.kind,
    name: row.name,
    description: row.description,
    source: row.source,
    license: row.license,
    licenseUrl: row.license_url,
    attribution: row.attribution,
    authorized: true,
    payload: parseJsonObject(row.payload_json),
    contentHash: row.content_hash,
    createdAt: row.created_at,
  }
}

function mapLibraryTemplateVersion(row: LibraryTemplateVersionRow): OpenMontageLibraryTemplateVersion {
  return {
    templateId: row.template_id,
    version: row.version,
    name: row.name,
    pipeline: row.pipeline,
    description: row.description,
    settings: parseJsonObject(row.settings_json) as OpenMontageLibraryTemplateSettings,
    costPolicy: row.cost_policy,
    contentHash: row.content_hash,
    createdAt: row.created_at,
  }
}

function mapLibraryBinding(row: LibraryBindingRow): VideoProjectLibraryBindingRecord {
  return {
    projectId: row.project_id,
    seriesId: row.series_id,
    templateId: row.template_id,
    templateVersion: row.template_version,
    hash: row.binding_hash,
    binding: JSON.parse(row.binding_json) as OpenMontageProjectLibraryBindingSnapshot,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    immutable: true,
  }
}

function assertLibraryAssetKind(value: unknown): OpenMontageLibraryAssetKind {
  if (value !== 'character' && value !== 'voice' && value !== 'style') {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid library asset kind')
  }
  return value
}

function assertLibraryTemplateCostPolicy(value: unknown): OpenMontageLibraryTemplateCostPolicy {
  if (value !== 'no_paid_calls' && value !== 'paid_approval_required') {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid library template cost policy')
  }
  return value
}

function assertContentHash(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'contentHash must be a 64-character lowercase hex string')
  }
  return value
}

function normalizeOptionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Expected string or null')
  }
  const trimmed = value.trim()
  return trimmed || null
}

function mapProject(row: ProjectRow): VideoProjectRecord {
  return {
    id: row.id,
    title: row.title,
    pipeline: row.pipeline,
    engineCommit: row.engine_commit,
    manifestHash: row.manifest_hash,
    agentKind: row.agent_kind,
    revision: row.revision,
    status: row.status,
    currentStage: row.current_stage,
    sourceType: row.source_type,
    sourceId: row.source_id,
    sourceRevision: row.source_revision,
    settings: parseJsonObject(row.settings_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  }
}

function mapStage(row: StageRow): VideoStageRecord {
  return {
    projectId: row.project_id,
    stageKey: row.stage_key,
    stageRevision: row.stage_revision,
    status: row.status,
    taskId: row.task_id,
    checkpointRef: row.checkpoint_ref,
    checkpointHash: row.checkpoint_hash,
    attempt: row.attempt,
    errorCode: row.error_code,
    updatedAt: row.updated_at,
  }
}

function mapArtifact(row: ArtifactRow): VideoArtifactRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    stageKey: row.stage_key,
    type: row.type,
    artifactRevision: row.artifact_revision,
    relativePath: row.relative_path,
    sha256: row.sha256,
    mime: row.mime,
    sizeBytes: row.size_bytes,
    metadata: parseJsonObject(row.metadata_json),
    assetId: row.asset_id,
    createdAt: row.created_at,
  }
}

function mapDelivery(row: DeliveryRow): VideoDeliveryRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    composeArtifactId: row.compose_artifact_id,
    composeRevision: row.compose_revision,
    bundleHash: row.bundle_hash,
    deliverable: row.deliverable,
    format: row.format,
    fileName: row.file_name,
    relativePath: row.relative_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    metadata: parseJsonObject(row.metadata_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapApproval(row: ApprovalRow): VideoApprovalRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    stageKey: row.stage_key,
    stageRevision: row.stage_revision,
    decision: row.decision,
    actor: row.actor,
    artifactHash: row.artifact_hash,
    budgetHash: row.budget_hash,
    comment: row.comment,
    approvedAt: row.approved_at,
  }
}

function mapEvent(row: EventRow): VideoEventRecord {
  return {
    projectId: row.project_id,
    seq: row.seq,
    runId: row.run_id,
    eventType: row.event_type,
    payload: parseJsonObject(row.payload_json),
    createdAt: row.created_at,
  }
}

function mapCost(row: CostRow): VideoCostRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    operationId: row.operation_id,
    provider: row.provider,
    currency: row.currency,
    estimatedMinor: row.estimated_minor,
    reservedMinor: row.reserved_minor,
    actualMinor: row.actual_minor,
    status: row.status,
    remoteJobId: row.remote_job_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapEngineConfig(row: EngineConfigRow): VideoEngineConfigRecord {
  return {
    engineId: row.engine_id,
    commit: row.commit,
    protocolVersion: row.protocol_version,
    installState: row.install_state,
    settings: parseJsonObject(row.settings_json),
    updatedAt: row.updated_at,
  }
}

function mapRun(row: RunRow): VideoRunRecord {
  return {
    runId: row.run_id,
    projectId: row.project_id,
    stageKey: row.stage_key,
    stageRevision: row.stage_revision,
    taskId: row.task_id,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    status: row.status,
    remoteRef: row.remote_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapOperation(row: OperationRow): VideoProjectOperationRecord {
  return {
    scope: row.scope,
    clientRequestId: row.client_request_id,
    projectId: row.project_id,
    requestHash: row.request_hash,
    statusCode: row.status_code,
    response: parseJsonObject(row.response_json),
    createdAt: row.created_at,
  }
}

function mapImportSnapshot(row: ImportSnapshotRow): VideoProjectImportSnapshotRecord {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    sourceRevision: row.source_revision,
    snapshotHash: row.snapshot_hash,
    title: row.title,
    text: parseJsonValue(row.text_json, {}) as OpenMontageImportTextSnapshot,
    assets: parseJsonValue(row.assets_json, []) as OpenMontageImportAssetSnapshot[],
    license: parseJsonValue(row.license_json, {}) as OpenMontageImportLicenseSnapshot,
    sourceStatus: row.source_status,
    capturedAt: row.captured_at,
    createdAt: row.created_at,
  }
}

function mapJoinedImport(row: ImportJoinedRow): VideoProjectImportRecord {
  return {
    projectId: row.link_project_id,
    snapshotId: row.id,
    retentionPolicy: row.link_retention_policy,
    importVersion: row.link_import_version,
    createdAt: row.link_created_at,
    snapshot: mapImportSnapshot(row),
  }
}

function parseJsonValue(value: string, fallback: unknown): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch {
    return fallback
  }
}

function parseJsonObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be a non-empty string`)
  }
  return value.trim()
}

function assertPositiveInteger(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be a positive integer`)
  }
}

function assertNonNegativeInteger(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be a non-negative integer`)
  }
}

function assertTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be a valid timestamp`)
  }
  return value
}

function assertProjectStatus(status: unknown): asserts status is VideoProjectStatus {
  if (typeof status !== 'string' || !PROJECT_STATUSES.includes(status as VideoProjectStatus)) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid video project status')
  }
}

function assertStageStatus(status: unknown): asserts status is VideoStageStatus {
  if (typeof status !== 'string' || !STAGE_STATUSES.includes(status as VideoStageStatus)) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'Invalid video stage status')
  }
}

function assertJsonObject(value: unknown, field: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be a JSON object`)
  }
  try {
    JSON.stringify(value)
  } catch {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must be JSON serializable`)
  }
}

function assertNoSecretKeys(value: unknown, field: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretKeys(item, `${field}[${index}]`))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      throw new VideoProjectRepositoryError('VALIDATION_ERROR', `${field} must not contain secret-like key ${key}`)
    }
    assertNoSecretKeys(child, `${field}.${key}`)
  }
}

function normalizeRelativeArtifactPath(value: unknown): string {
  const raw = assertNonEmptyString(value, 'relativePath')
  const normalized = raw.replace(/\\/g, '/')
  if (
    normalized.startsWith('/')
    || /^[A-Za-z]:/.test(normalized)
    || normalized.startsWith('//')
    || normalized.includes('\0')
  ) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'relativePath must be project-relative')
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'relativePath must not contain empty or traversal segments')
  }
  return segments.join('/')
}

function assertSha256(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new VideoProjectRepositoryError('VALIDATION_ERROR', 'sha256 must be a 64-character hex digest')
  }
  return value.toLowerCase()
}

function clampInteger(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  if (!Number.isInteger(value)) return fallback
  return Math.min(maximum, Math.max(minimum, value as number))
}
