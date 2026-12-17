export const OPENMONTAGE_OBSERVABILITY_VERSION = '1.0' as const

export const OPENMONTAGE_RESOURCE_POLICY_ENV = {
  minFreeDiskMb: 'PAIPIANGE_OPENMONTAGE_MIN_FREE_DISK_MB',
  minFreeMemoryMb: 'PAIPIANGE_OPENMONTAGE_MIN_FREE_MEMORY_MB',
  maxDiskScanEntries: 'PAIPIANGE_OPENMONTAGE_MAX_DISK_SCAN_ENTRIES',
} as const

export interface OpenMontageResourcePolicy {
  /** Minimum free space on the volume hosting the OpenMontage data directory. */
  minFreeDiskMb: number
  /** Minimum free system memory before starting a heavy local operation. */
  minFreeMemoryMb: number
  /** Hard cap for diagnostics disk scanning so it never blocks the Host. */
  maxDiskScanEntries: number
  /** Hard cap for project event scanning in diagnostics. */
  maxEventsScanned: number
}

export const OPENMONTAGE_DEFAULT_RESOURCE_POLICY: OpenMontageResourcePolicy = {
  minFreeDiskMb: 256,
  minFreeMemoryMb: 64,
  maxDiskScanEntries: 20_000,
  maxEventsScanned: 5_000,
}

export type OpenMontageResourceIssueCode = 'DISK_LOW' | 'MEMORY_LOW' | 'PROBE_FAILED'

export interface OpenMontageResourceIssue {
  code: OpenMontageResourceIssueCode
  message: string
  actualMb: number | null
  requiredMb: number | null
  blocking: boolean
}

export interface OpenMontageDiskResource {
  ok: boolean
  freeMb: number | null
  totalMb: number | null
  requiredFreeMb: number
  volumeRootKey: 'storage'
}

export interface OpenMontageMemoryResource {
  ok: boolean
  freeMb: number | null
  totalMb: number | null
  requiredFreeMb: number
  cpuCount: number
  loadAverage1m: number | null
}

export interface OpenMontageResourceSnapshot {
  checkedAt: string
  policy: OpenMontageResourcePolicy
  disk: OpenMontageDiskResource
  memory: OpenMontageMemoryResource
  issues: OpenMontageResourceIssue[]
  sufficient: boolean
}

export interface OpenMontageTokenTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  totalTokens: number
}

export interface OpenMontageAgentTokenSummary extends OpenMontageTokenTotals {
  stageRunCount: number
}

export interface OpenMontageTextAdapterTokenSummary extends OpenMontageTokenTotals {
  logAvailable: boolean
  logTruncated: boolean
  requests: number
  attempts: number
  lastUsedAt: string | null
}

export interface OpenMontageTokenUsageSummary {
  agent: OpenMontageAgentTokenSummary
  textAdapter: OpenMontageTextAdapterTokenSummary
  note: string
}

export interface OpenMontageStageTimingRow {
  runId: string
  stageKey: string
  stageRevision: number
  status: string
  queueWaitMs: number | null
  durationMs: number | null
  tokenTotal: number
  updatedAt: string
}

export interface OpenMontageStagePerformance {
  eventsScanned: number
  eventsTotal: number
  eventsTruncated: boolean
  stageRuns: number
  finishedStageRuns: number
  activeStageRuns: number
  totalStageDurationMs: number
  avgStageDurationMs: number | null
  maxStageDurationMs: number | null
  totalQueueWaitMs: number
  avgQueueWaitMs: number | null
  maxQueueWaitMs: number | null
  lastCompletedAt: string | null
  recentStages: OpenMontageStageTimingRow[]
}

export interface OpenMontageCacheStats {
  assetEvents: number
  assetCachedHits: number
  assetGeneratedCount: number
  assetHitRate: number | null
  renderOutputCount: number
  renderOutputBytes: number
  renderCreatedEvents: number
  renderReusedEvents: number
  renderReuseRate: number | null
}

export interface OpenMontageStorageRootStats {
  key: 'projects' | 'exports' | 'logs' | 'backups'
  exists: boolean
  bytes: number
  files: number
  truncated: boolean
}

export interface OpenMontageStorageStats {
  measuredAt: string
  totalBytes: number
  fileCount: number
  entryCount: number
  truncated: boolean
  maxScanEntries: number
  roots: OpenMontageStorageRootStats[]
  renderOutputs: {
    count: number
    totalBytes: number
    byKind: Record<string, number>
  }
}

export interface OpenMontageOperationMetric {
  operation: string
  count: number
  okCount: number
  failureCount: number
  blockedCount: number
  cachedCount: number
  totalDurationMs: number
  avgDurationMs: number | null
  maxDurationMs: number | null
  lastAt: string | null
}

export interface OpenMontageResourceBlockRecord {
  operation: string
  createdAt: string
  issueCodes: OpenMontageResourceIssueCode[]
  blockingIssueCodes: OpenMontageResourceIssueCode[]
}

export interface OpenMontageResourceGuardStats {
  blockedCount: number
  recentBlocks: OpenMontageResourceBlockRecord[]
}

export interface OpenMontageCostSummary {
  primaryCurrency: string | null
  entryCount: number
  statusCounts: Record<string, number>
  currencies: Array<{
    currency: string
    estimatedMinor: number
    reservedMinor: number
    confirmedMinor: number
    unknownMinor: number
    committedMinor: number
    budgetCapMinor: number | null
    remainingMinor: number | null
    overByMinor: number
    overBudget: boolean
    entryCount: number
    unknownCount: number
  }>
}

export interface OpenMontageCommercialReservation {
  batch: {
    key: 'batch'
    label: string
    state: 'available_local'
    enabled: true
    networkUsed: false
    description: string
  }
  quota: {
    key: 'quota'
    label: string
    state: 'reserved'
    enforced: false
    networkUsed: false
    description: string
  }
  remoteWorker: {
    key: 'remoteWorker'
    label: string
    state: 'reserved'
    enabled: false
    forcedCloud: false
    networkUsed: false
    description: string
  }
}

export interface OpenMontageDiagnosticsResponse {
  version: typeof OPENMONTAGE_OBSERVABILITY_VERSION
  generatedAt: string
  scope: { kind: 'project'; projectId: string } | { kind: 'global' }
  environment: {
    platform: string
    arch: string
    nodeVersion: string
    cpuCount: number
    loadAverage1m: number | null
    totalMemoryMb: number
    freeMemoryMb: number
    uptimeSeconds: number
    openmontageEnabled: boolean
  }
  resources: OpenMontageResourceSnapshot
  stagePerformance: OpenMontageStagePerformance
  cache: OpenMontageCacheStats
  storage: OpenMontageStorageStats
  tokens: OpenMontageTokenUsageSummary
  costs: OpenMontageCostSummary
  operations: OpenMontageOperationMetric[]
  resourceGuard: OpenMontageResourceGuardStats
  telemetry: {
    externalTransmission: false
    paidCalls: false
    remoteCalls: 0
    networkUsed: false
    note: string
  }
  commercialization: OpenMontageCommercialReservation
  privacy: {
    redacted: true
    containsAbsolutePaths: false
    sensitiveValuesRedacted: true
    note: string
  }
  limits: {
    maxEventsScanned: number
    maxDiskScanEntries: number
    maxOperationRows: number
    maxRecentStages: number
  }
}
