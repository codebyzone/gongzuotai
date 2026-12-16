import type {
  OpenMontageImportAssetKind,
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export type OpenMontageGzhArticleBlockKind = 'p' | 'list' | 'quote' | 'callout' | 'table'

export interface OpenMontageGzhNarrationSegment {
  id: string
  order: number
  sectionTitle: string | null
  kind: OpenMontageGzhArticleBlockKind
  text: string
  sourceBlockIds: string[]
  estimatedDurationSec: number
}

export interface OpenMontageGzhImageReference {
  ref: string
  role: 'cover' | 'inline'
  blockId: string | null
  assetId: string | null
  kind: OpenMontageImportAssetKind
  name: string
  alt: string
  caption: string | null
  mimeType: string | null
  sha256: string | null
  sizeBytes: number | null
  externalUrl: string | null
  assetState: 'present' | 'missing' | 'snapshot_only'
  licenseStatus: 'declared' | 'not_declared'
  license: string | null
  attribution: string | null
}

export interface OpenMontageGzhStoryboardScene {
  id: string
  order: number
  sectionTitle: string
  narration: string
  segmentIds: string[]
  imageRefs: string[]
  factIds: string[]
  estimatedDurationSec: number
}

export interface OpenMontageGzhFactReference {
  factId: string
  claim: string
  status: 'unverified' | 'verified' | 'needs_review' | 'rejected'
  verified: boolean
  sourceIds: string[]
  sourceRefs: string[]
  usedInSegmentIds: string[]
  sceneIds: string[]
}

export interface OpenMontageGzhSourceReference {
  sourceId: string
  url: string
  title: string
  siteName: string
  status: 'pending' | 'retrieved' | 'failed' | 'unavailable'
  excerpt: string
  publishedAt: string | null
  license: string | null
  error: string | null
  retrievedAt: string | null
}

export interface OpenMontageGzhExtraction {
  version: '1.0'
  sourceProjectId: string
  sourceTitle: string
  sourceRevision: number
  articleTitle: string
  articleDigest: string
  articleAuthor: string
  articleWordCount: number
  articleUpdatedAt: string
  narration: OpenMontageGzhNarrationSegment[]
  storyboard: OpenMontageGzhStoryboardScene[]
  images: OpenMontageGzhImageReference[]
  facts: OpenMontageGzhFactReference[]
  sources: OpenMontageGzhSourceReference[]
  warnings: string[]
  estimatedDurationSec: number
  paidCalls: false
}

export interface OpenMontageGzhImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageGzhExtraction
}

export interface ImportOpenMontageGzhProjectInput {
  clientRequestId: string
  gzhProjectId: string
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

export interface ImportOpenMontageGzhProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageGzhExtraction
  duplicate?: boolean
  paidCalls?: false
}
