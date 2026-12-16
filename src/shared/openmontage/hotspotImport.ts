import type { OpenMontageProjectImportDetail } from './import'

export type OpenMontageHotspotLinkState = 'link_available' | 'link_missing'

export type OpenMontageHotspotVerificationState = 'snapshot_record' | 'needs_review' | 'unverified'

export interface OpenMontageHotspotSource {
  sourceId: string
  platform: string
  platformLabel: string
  title: string
  url: string | null
  rank: number | null
  rankKind: string | null
  heat: string | null
  heatKind: string | null
  firstRankAt: string | null
  latestRankAt: string | null
  linkState: OpenMontageHotspotLinkState
  verification: OpenMontageHotspotVerificationState
  notes: string[]
}

export interface OpenMontageHotspotFact {
  factId: string
  statement: string
  status: OpenMontageHotspotVerificationState
  basis: string
  sourceIds: string[]
  note: string
}

export interface OpenMontageHotspotFactSummary {
  total: number
  snapshotRecord: number
  needsReview: number
  unverified: number
}

export interface OpenMontageHotspotNarrationSegment {
  id: string
  order: number
  kind: 'hook' | 'ranking' | 'evidence' | 'confirmation'
  title: string
  text: string
  estimatedDurationSec: number
}

export interface OpenMontageHotspotStoryboardShot {
  id: string
  order: number
  kind: 'hook' | 'ranking' | 'evidence' | 'confirmation'
  title: string
  visualBrief: string
  narrationSegmentIds: string[]
  estimatedDurationSec: number
}

export interface OpenMontageHotspotExtraction {
  version: '1.0'
  topicId: string
  topicTitle: string
  topicKind: 'aggregate' | 'platform'
  order: number
  platforms: string[]
  fetchedAt: string
  snapshotOrigin: 'favorite' | 'cache'
  favoriteStatus: 'saved' | 'drafted' | 'used' | null
  sources: OpenMontageHotspotSource[]
  sourceState: 'sources_available' | 'needs_verification'
  facts: OpenMontageHotspotFact[]
  factSummary: OpenMontageHotspotFactSummary
  narration: {
    title: string
    segments: OpenMontageHotspotNarrationSegment[]
  }
  storyboard: {
    aspectRatio: '9:16'
    shots: OpenMontageHotspotStoryboardShot[]
  }
  warnings: string[]
  estimatedDurationSec: number
  requiresApproval: true
  paidCalls: false
  remoteRefreshUsed: false
}

export interface OpenMontageHotspotImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageHotspotExtraction
  approval: {
    approvedAt: string | null
    approvalNote: string | null
  }
}

export interface ImportOpenMontageHotspotProjectInput {
  clientRequestId: string
  topicId: string
  pipeline: string
  title?: string
  topic?: string
  language?: string
  durationSec?: number
  aspectRatio?: string
  fps?: number
  budget?: Record<string, unknown>
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
}

export interface ImportOpenMontageHotspotProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: Record<string, unknown>
  extraction: OpenMontageHotspotExtraction
  duplicate?: boolean
  paidCalls?: false
  remoteRefreshUsed?: false
}

export interface ApproveOpenMontageHotspotImportInput {
  clientRequestId?: string
  confirm: boolean
  note?: string
}

export interface ApproveOpenMontageHotspotImportResult {
  projectId: string
  approval: OpenMontageHotspotImportDetail['approval']
  alreadyApproved: boolean
  paidCalls?: false
}
