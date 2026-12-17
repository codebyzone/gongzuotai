export const OPENMONTAGE_IMPORT_SOURCE_TYPES = ['gzh', 'comic', 'storybook', 'hotspot', 'github', 'reference', 'screen_demo', 'animation', 'media_pipeline', 'clip_pipeline', 'spokesperson_pipeline', 'localization_dub'] as const
export type OpenMontageImportSourceType = (typeof OPENMONTAGE_IMPORT_SOURCE_TYPES)[number]

export const OPENMONTAGE_IMPORT_RETENTION_POLICIES = ['retain_snapshot', 'require_source'] as const
export type OpenMontageImportRetentionPolicy = (typeof OPENMONTAGE_IMPORT_RETENTION_POLICIES)[number]

export type OpenMontageImportSourceStatus = 'available' | 'deleted'
export type OpenMontageImportLicenseStatus = 'declared' | 'not_declared'
export type OpenMontageImportAssetKind = 'image' | 'audio' | 'video' | 'document' | 'other'
export type OpenMontageImportAssetReferenceState = 'present' | 'missing' | 'snapshot_only'

export interface OpenMontageImportTextSnapshot {
  title: string
  summary: string
  body: string
  language: string | null
}

export interface OpenMontageImportLicenseSnapshot {
  licenseStatus: OpenMontageImportLicenseStatus
  license: string | null
  attribution: string | null
  usageNotes: string | null
}

export interface OpenMontageImportAssetSnapshot {
  ref: string
  assetId: string | null
  kind: OpenMontageImportAssetKind
  name: string
  mimeType: string | null
  sha256: string | null
  sizeBytes: number | null
  licenseStatus: OpenMontageImportLicenseStatus
  license: string | null
  attribution: string | null
}

export interface OpenMontageImportSourceInput {
  type: OpenMontageImportSourceType
  id: string
  revision: number
  title: string
  status?: OpenMontageImportSourceStatus
  capturedAt?: string
  text: {
    title?: string
    summary?: string
    body: string
    language?: string
  }
  assets?: Array<{
    ref: string
    assetId?: string
    kind?: OpenMontageImportAssetKind
    name: string
    mimeType?: string
    sha256?: string
    sizeBytes?: number
    licenseStatus?: OpenMontageImportLicenseStatus
    license?: string
    attribution?: string
  }>
  license?: {
    licenseStatus?: OpenMontageImportLicenseStatus
    license?: string
    attribution?: string
    usageNotes?: string
  }
}

export interface OpenMontageImportSnapshot {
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

export interface OpenMontageImportAssetReferenceView extends OpenMontageImportAssetSnapshot {
  referenceState: OpenMontageImportAssetReferenceState
}

export interface OpenMontageImportSourceReference {
  state: 'available' | 'missing'
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number
  snapshotRetained: true
  missingAssetRefs: string[]
  warnings: string[]
}

export interface OpenMontageProjectImportSummary {
  projectId: string
  snapshotId: string
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number
  snapshotHash: string
  importVersion: number
  retentionPolicy: OpenMontageImportRetentionPolicy
  sourceStatus: OpenMontageImportSourceStatus
  sourceReferenceState: 'available' | 'missing'
  snapshotRetained: true
  capturedAt: string | null
  license: OpenMontageImportLicenseSnapshot
  assetCount: number
  missingAssetCount: number
  warnings: string[]
  createdAt: string
}

export interface OpenMontageProjectImportDetail {
  projectId: string
  importVersion: number
  retentionPolicy: OpenMontageImportRetentionPolicy
  snapshot: Omit<OpenMontageImportSnapshot, 'assets'> & {
    assets: OpenMontageImportAssetReferenceView[]
  }
  sourceReference: OpenMontageImportSourceReference
  paidCalls: false
}

export interface ImportOpenMontageProjectInput {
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
  retentionPolicy?: OpenMontageImportRetentionPolicy
  source: OpenMontageImportSourceInput
}

export interface ImportOpenMontageProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  duplicate?: boolean
  paidCalls?: false
}

export interface SyncOpenMontageImportSourceStatusInput {
  clientRequestId: string
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision?: number
  status: OpenMontageImportSourceStatus
}

export interface SyncOpenMontageImportSourceStatusResult {
  updated: number
  sourceType: OpenMontageImportSourceType
  sourceId: string
  sourceRevision: number | null
  status: OpenMontageImportSourceStatus
  snapshotsRetained: true
  duplicate?: boolean
  paidCalls?: false
}
