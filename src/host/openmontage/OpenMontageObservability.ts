import { existsSync } from 'node:fs'
import { lstat, open, readdir, statfs } from 'node:fs/promises'
import { arch, cpus, freemem, loadavg, platform, totalmem, uptime } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { VideoEventRecord, VideoProjectRepository } from '../storage/videoProjectRepository'
import { buildCostSummary } from './CostProtection'
import {
  OPENMONTAGE_DEFAULT_RESOURCE_POLICY,
  OPENMONTAGE_OBSERVABILITY_VERSION,
  OPENMONTAGE_RESOURCE_POLICY_ENV,
  type OpenMontageCacheStats,
  type OpenMontageCommercialReservation,
  type OpenMontageCostSummary,
  type OpenMontageDiagnosticsResponse,
  type OpenMontageOperationMetric,
  type OpenMontageResourceBlockRecord,
  type OpenMontageResourceGuardStats,
  type OpenMontageResourceIssue,
  type OpenMontageResourceIssueCode,
  type OpenMontageResourcePolicy,
  type OpenMontageResourceSnapshot,
  type OpenMontageStagePerformance,
  type OpenMontageStageTimingRow,
  type OpenMontageStorageRootStats,
  type OpenMontageStorageStats,
  type OpenMontageTokenTotals,
  type OpenMontageTokenUsageSummary,
} from '../../shared/openmontage/observability'

const MAX_OPERATION_ROWS = 50
const MAX_RECENT_STAGES = 20
const MAX_RECENT_RESOURCE_BLOCKS = 20
const MAX_USAGE_LOG_BYTES = 5 * 1024 * 1024
const MAX_USAGE_LOG_LINES = 5_000
const MAX_EVENT_PAGE = 1_000

export interface OpenMontageStatfsLike {
  bavail: number | bigint
  blocks: number | bigint
  bsize: number | bigint
}

export interface OpenMontageResourceGuardOptions {
  storageRoot: string
  targetDir?: string
  policy?: Partial<OpenMontageResourcePolicy>
  env?: NodeJS.ProcessEnv
  now?: () => Date
  statfs?: (path: string) => Promise<OpenMontageStatfsLike>
  freeMemoryBytes?: () => number
  totalMemoryBytes?: () => number
  cpuCount?: () => number
  loadAverage?: () => number | null
}

export class OpenMontageResourceError extends Error {
  readonly code = 'INSUFFICIENT_RESOURCES' as const
  readonly details: Record<string, unknown>

  constructor(
    operation: string,
    readonly snapshot: OpenMontageResourceSnapshot,
    readonly issues: OpenMontageResourceIssue[],
  ) {
    const safeOperation = sanitizeOperationName(operation)
    const reason = issues.map((issue) => issue.message).join('；')
    super(`系统资源不足，已中止操作（${safeOperation}）：${reason}`)
    this.name = 'OpenMontageResourceError'
    this.details = {
      operation: safeOperation,
      issues: issues.map((issue) => ({ ...issue })),
      resources: {
        freeDiskMb: snapshot.disk.freeMb,
        totalDiskMb: snapshot.disk.totalMb,
        requiredFreeDiskMb: snapshot.disk.requiredFreeMb,
        freeMemoryMb: snapshot.memory.freeMb,
        totalMemoryMb: snapshot.memory.totalMb,
        requiredFreeMemoryMb: snapshot.memory.requiredFreeMb,
      },
      paidCalls: false,
      remoteCalls: 0,
    }
  }
}

export class OpenMontageObservabilityError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OpenMontageObservabilityError'
  }
}

function parseMbEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return fallback
  return Math.floor(value)
}

export function resolveOpenMontageResourcePolicy(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<OpenMontageResourcePolicy> = {},
): OpenMontageResourcePolicy {
  const pick = (key: keyof OpenMontageResourcePolicy, fallback: number) => {
    const override = overrides[key]
    return typeof override === 'number' && Number.isFinite(override) && override >= 0
      ? Math.floor(override)
      : fallback
  }
  return {
    minFreeDiskMb: pick(
      'minFreeDiskMb',
      parseMbEnv(env, OPENMONTAGE_RESOURCE_POLICY_ENV.minFreeDiskMb, OPENMONTAGE_DEFAULT_RESOURCE_POLICY.minFreeDiskMb),
    ),
    minFreeMemoryMb: pick(
      'minFreeMemoryMb',
      parseMbEnv(env, OPENMONTAGE_RESOURCE_POLICY_ENV.minFreeMemoryMb, OPENMONTAGE_DEFAULT_RESOURCE_POLICY.minFreeMemoryMb),
    ),
    maxDiskScanEntries: Math.max(1, pick(
      'maxDiskScanEntries',
      parseMbEnv(
        env,
        OPENMONTAGE_RESOURCE_POLICY_ENV.maxDiskScanEntries,
        OPENMONTAGE_DEFAULT_RESOURCE_POLICY.maxDiskScanEntries,
      ),
    )),
    maxEventsScanned: Math.max(1, pick('maxEventsScanned', OPENMONTAGE_DEFAULT_RESOURCE_POLICY.maxEventsScanned)),
  }
}

function bytesToMb(bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0
  return Math.floor(bytes / 1024 / 1024)
}

function findExistingAncestor(targetPath: string): string {
  let current = resolve(targetPath)
  for (let depth = 0; depth < 64; depth += 1) {
    if (existsSync(current)) return current
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return process.cwd()
}

function sanitizeOperationName(operation: string): string {
  const trimmed = operation.trim().toLowerCase()
  const normalized = trimmed.replace(/[^a-z0-9._-]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 96)
  return normalized || 'operation'
}

export class OpenMontageResourceGuard {
  private readonly targetDir: string
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => Date
  private readonly statfsImpl: (path: string) => Promise<OpenMontageStatfsLike>
  private readonly freeMemoryBytes: () => number
  private readonly totalMemoryBytes: () => number
  private readonly cpuCount: () => number
  private readonly loadAverage: () => number | null
  private readonly policy: OpenMontageResourcePolicy

  constructor(options: OpenMontageResourceGuardOptions) {
    this.env = options.env ?? process.env
    this.targetDir = options.targetDir ?? options.storageRoot
    this.policy = resolveOpenMontageResourcePolicy(this.env, options.policy)
    this.now = options.now ?? (() => new Date())
    this.statfsImpl = options.statfs ?? ((path) => statfs(path) as Promise<OpenMontageStatfsLike>)
    this.freeMemoryBytes = options.freeMemoryBytes ?? freemem
    this.totalMemoryBytes = options.totalMemoryBytes ?? totalmem
    this.cpuCount = options.cpuCount ?? (() => cpus().length)
    this.loadAverage = options.loadAverage ?? (() => {
      const [load] = loadavg()
      return typeof load === 'number' && Number.isFinite(load) ? Math.round(load * 100) / 100 : null
    })
  }

  getPolicy(): OpenMontageResourcePolicy {
    return { ...this.policy }
  }

  async check(targetDir?: string): Promise<OpenMontageResourceSnapshot> {
    const checkedAt = this.now().toISOString()
    const issues: OpenMontageResourceIssue[] = []
    const probePath = findExistingAncestor(targetDir ?? this.targetDir)
    let freeDiskMb: number | null = null
    let totalDiskMb: number | null = null
    try {
      const stats = await this.statfsImpl(probePath)
      const bsize = Number(stats.bsize)
      const bavail = Number(stats.bavail)
      const blocks = Number(stats.blocks)
      if (Number.isFinite(bsize) && Number.isFinite(bavail) && bsize > 0 && bavail >= 0) {
        freeDiskMb = bytesToMb(bavail * bsize)
      }
      if (Number.isFinite(bsize) && Number.isFinite(blocks) && bsize > 0 && blocks >= 0) {
        totalDiskMb = bytesToMb(blocks * bsize)
      }
    } catch {
      issues.push({
        code: 'PROBE_FAILED',
        message: '无法读取 OpenMontage 数据目录所在卷的磁盘空间',
        actualMb: null,
        requiredMb: this.policy.minFreeDiskMb,
        blocking: false,
      })
    }
    if (freeDiskMb !== null && freeDiskMb < this.policy.minFreeDiskMb) {
      issues.push({
        code: 'DISK_LOW',
        message: `可用磁盘空间不足：剩余 ${freeDiskMb} MB，低于要求的 ${this.policy.minFreeDiskMb} MB`,
        actualMb: freeDiskMb,
        requiredMb: this.policy.minFreeDiskMb,
        blocking: true,
      })
    }

    let freeMemoryMb: number | null = null
    let totalMemoryMb: number | null = null
    try {
      freeMemoryMb = bytesToMb(this.freeMemoryBytes())
      totalMemoryMb = bytesToMb(this.totalMemoryBytes())
    } catch {
      issues.push({
        code: 'PROBE_FAILED',
        message: '无法读取系统可用内存',
        actualMb: null,
        requiredMb: this.policy.minFreeMemoryMb,
        blocking: false,
      })
    }
    if (freeMemoryMb !== null && freeMemoryMb < this.policy.minFreeMemoryMb) {
      issues.push({
        code: 'MEMORY_LOW',
        message: `可用内存不足：剩余 ${freeMemoryMb} MB，低于要求的 ${this.policy.minFreeMemoryMb} MB`,
        actualMb: freeMemoryMb,
        requiredMb: this.policy.minFreeMemoryMb,
        blocking: true,
      })
    }

    let cpuCount = 1
    try {
      const measured = this.cpuCount()
      cpuCount = Number.isFinite(measured) && measured > 0 ? Math.floor(measured) : 1
    } catch {
      cpuCount = 1
    }
    let loadAverage1m: number | null = null
    try {
      loadAverage1m = this.loadAverage()
    } catch {
      loadAverage1m = null
    }

    const diskOk = freeDiskMb !== null && freeDiskMb >= this.policy.minFreeDiskMb
    const memoryOk = freeMemoryMb !== null && freeMemoryMb >= this.policy.minFreeMemoryMb
    return {
      checkedAt,
      policy: { ...this.policy },
      disk: {
        ok: diskOk,
        freeMb: freeDiskMb,
        totalMb: totalDiskMb,
        requiredFreeMb: this.policy.minFreeDiskMb,
        volumeRootKey: 'storage',
      },
      memory: {
        ok: memoryOk,
        freeMb: freeMemoryMb,
        totalMb: totalMemoryMb,
        requiredFreeMb: this.policy.minFreeMemoryMb,
        cpuCount,
        loadAverage1m,
      },
      issues,
      sufficient: !issues.some((issue) => issue.blocking),
    }
  }

  async assertAvailable(operation: string, targetDir?: string): Promise<OpenMontageResourceSnapshot> {
    const snapshot = await this.check(targetDir)
    const blocking = snapshot.issues.filter((issue) => issue.blocking)
    if (blocking.length > 0) {
      throw new OpenMontageResourceError(operation, snapshot, blocking)
    }
    return snapshot
  }
}

export interface OpenMontageDiagnosticsServiceOptions {
  repo: VideoProjectRepository
  storageRoot: string
  resourceGuard: OpenMontageResourceGuard
  projectsDir?: string
  exportsDir?: string
  logsDir?: string
  backupsDir?: string
  usageLogPath?: string | null
  now?: () => Date
  maxEventsScanned?: number
  platformName?: string
  archName?: string
  nodeVersion?: string
}

interface OperationAggregate extends OpenMontageOperationMetric {}

interface StageRunState {
  runId: string
  stageKey: string
  stageRevision: number
  status: string
  startedAt: string
  finishedAt: string | null
  queueWaitMs: number | null
  durationMs: number | null
  usage: OpenMontageTokenTotals
  updatedAt: string
}

function emptyTokenTotals(): OpenMontageTokenTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function numberOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.floor(value)
}

function normalizeUsage(value: unknown): OpenMontageTokenTotals {
  if (!isRecord(value)) return emptyTokenTotals()
  const inputTokens = nonNegativeNumber(value.inputTokens)
  const outputTokens = nonNegativeNumber(value.outputTokens)
  const cacheReadTokens = nonNegativeNumber(value.cacheReadTokens)
  const cacheWriteTokens = nonNegativeNumber(value.cacheWriteTokens)
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens: inputTokens + outputTokens,
  }
}

function hasUsage(value: OpenMontageTokenTotals): boolean {
  return value.inputTokens > 0 || value.outputTokens > 0 || value.cacheReadTokens > 0 || value.cacheWriteTokens > 0
}

function addUsage(target: OpenMontageTokenTotals, delta: OpenMontageTokenTotals): void {
  target.inputTokens += delta.inputTokens
  target.outputTokens += delta.outputTokens
  target.cacheReadTokens += delta.cacheReadTokens
  target.cacheWriteTokens += delta.cacheWriteTokens
  target.totalTokens = target.inputTokens + target.outputTokens
}

function roundRate(hits: number, total: number): number | null {
  if (total <= 0) return null
  return Math.round((hits / total) * 1000) / 1000
}

function emptyStagePerformance(eventsTotal = 0, truncated = false): OpenMontageStagePerformance {
  return {
    eventsScanned: 0,
    eventsTotal,
    eventsTruncated: truncated,
    stageRuns: 0,
    finishedStageRuns: 0,
    activeStageRuns: 0,
    totalStageDurationMs: 0,
    avgStageDurationMs: null,
    maxStageDurationMs: null,
    totalQueueWaitMs: 0,
    avgQueueWaitMs: null,
    maxQueueWaitMs: null,
    lastCompletedAt: null,
    recentStages: [],
  }
}

function emptyCostSummary(): OpenMontageCostSummary {
  return { primaryCurrency: null, entryCount: 0, statusCounts: {}, currencies: [] }
}

function buildCommercialReservation(): OpenMontageCommercialReservation {
  return {
    batch: {
      key: 'batch',
      label: '本地可选批量生产',
      state: 'available_local',
      enabled: true,
      networkUsed: false,
      description: '批量生产默认在本机逐项排队执行，不强制云化；远程供应商仍受费用保护与显式审批约束。',
    },
    quota: {
      key: 'quota',
      label: '配额与计费预留',
      state: 'reserved',
      enforced: false,
      networkUsed: false,
      description: '仅预留接口与数据结构，当前不接入外部计费或配额上报；本地费用保护继续生效。',
    },
    remoteWorker: {
      key: 'remoteWorker',
      label: '远程 Worker 预留',
      state: 'reserved',
      enabled: false,
      forcedCloud: false,
      networkUsed: false,
      description: '预留远程 Worker 扩展位，当前仅使用本机渲染与队列，不强制云化、不外发任务。',
    },
  }
}

export class OpenMontageDiagnosticsService {
  private readonly repo: VideoProjectRepository
  private readonly resourceGuard: OpenMontageResourceGuard
  private readonly storageRoot: string
  private readonly roots: Array<{ key: OpenMontageStorageRootStats['key']; path: string }>
  private readonly usageLogPath: string | null
  private readonly now: () => Date
  private readonly maxEventsScanned: number
  private readonly maxDiskScanEntries: number
  private readonly platformName: string
  private readonly archName: string
  private readonly nodeVersion: string

  constructor(options: OpenMontageDiagnosticsServiceOptions) {
    this.repo = options.repo
    this.resourceGuard = options.resourceGuard
    this.storageRoot = options.storageRoot
    this.now = options.now ?? (() => new Date())
    this.usageLogPath = options.usageLogPath ?? null
    this.maxEventsScanned = Math.max(1, options.maxEventsScanned ?? this.resourceGuard.getPolicy().maxEventsScanned)
    this.maxDiskScanEntries = this.resourceGuard.getPolicy().maxDiskScanEntries
    this.platformName = options.platformName ?? platform()
    this.archName = options.archName ?? arch()
    this.nodeVersion = options.nodeVersion ?? process.version
    this.roots = [
      { key: 'projects', path: options.projectsDir ?? join(this.storageRoot, 'openmontage', 'projects') },
      { key: 'exports', path: options.exportsDir ?? join(this.storageRoot, 'openmontage', 'exports') },
      { key: 'logs', path: options.logsDir ?? join(this.storageRoot, 'openmontage', 'logs') },
      { key: 'backups', path: options.backupsDir ?? join(this.storageRoot, 'openmontage', 'backups') },
    ]
  }

  async diagnose(projectId?: string): Promise<OpenMontageDiagnosticsResponse> {
    const project = projectId ? this.repo.getProject(projectId) : null
    if (projectId && !project) {
      throw new OpenMontageObservabilityError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const generatedAt = this.now().toISOString()
    const resources = await this.resourceGuard.check()
    const usageSummary = await this.readTextAdapterTokens()
    let events: VideoEventRecord[] = []
    let eventsTotal = 0
    let eventsTruncated = false
    let costs = emptyCostSummary()
    let renderOutputs = { count: 0, totalBytes: 0, byKind: {} as Record<string, number> }
    if (project) {
      const bounds = this.repo.eventSeqBounds(project.id)
      eventsTotal = bounds.count
      eventsTruncated = bounds.count > this.maxEventsScanned
      events = this.readEventsBounded(project.id)
      const summary = buildCostSummary({
        project,
        costs: this.repo.listCosts(project.id),
        artifacts: this.repo.listArtifacts(project.id),
        activeRun: this.repo.getActiveRun(project.id),
      })
      costs = {
        primaryCurrency: summary.primaryCurrency,
        entryCount: summary.operations.length,
        statusCounts: { ...summary.statusCounts },
        currencies: summary.currencies.map((item) => ({
          currency: item.currency,
          estimatedMinor: item.estimatedMinor,
          reservedMinor: item.reservedMinor,
          confirmedMinor: item.confirmedMinor,
          unknownMinor: item.unknownMinor,
          committedMinor: item.committedMinor,
          budgetCapMinor: item.budgetCapMinor,
          remainingMinor: item.remainingMinor,
          overByMinor: item.overByMinor,
          overBudget: item.overBudget,
          entryCount: item.entryCount,
          unknownCount: item.unknownCount,
        })),
      }
      for (const output of this.repo.listRenderOutputs(project.id)) {
        renderOutputs.count += 1
        renderOutputs.totalBytes += Math.max(0, Math.floor(output.sizeBytes || 0))
        renderOutputs.byKind[output.kind] = (renderOutputs.byKind[output.kind] ?? 0) + 1
      }
    }

    const analysis = this.analyzeEvents(events, eventsTotal, eventsTruncated)
    const storage = await this.measureStorage(renderOutputs)
    const tokens: OpenMontageTokenUsageSummary = {
      agent: {
        ...analysis.agentUsage,
        stageRunCount: analysis.agentUsageRunCount,
      },
      textAdapter: usageSummary,
      note: 'Agent token 来自阶段事件 usage/totalUsage 最终值；文字适配器 token 来自本机脱敏 llm-usage.jsonl 的逐次尝试记录，二者不重复相加。',
    }
    const cache: OpenMontageCacheStats = {
      assetEvents: analysis.assetEvents,
      assetCachedHits: analysis.assetCachedHits,
      assetGeneratedCount: analysis.assetGeneratedCount,
      assetHitRate: roundRate(analysis.assetCachedHits, analysis.assetCachedHits + analysis.assetGeneratedCount),
      renderOutputCount: renderOutputs.count,
      renderOutputBytes: renderOutputs.totalBytes,
      renderCreatedEvents: analysis.renderCreatedEvents,
      renderReusedEvents: analysis.renderReusedEvents,
      renderReuseRate: roundRate(analysis.renderReusedEvents, analysis.renderCreatedEvents + analysis.renderReusedEvents),
    }
    const operations = [...analysis.operations.values()]
      .sort((a, b) => b.count - a.count || a.operation.localeCompare(b.operation))
      .slice(0, MAX_OPERATION_ROWS)
      .map((item) => ({
        operation: item.operation,
        count: item.count,
        okCount: item.okCount,
        failureCount: item.failureCount,
        blockedCount: item.blockedCount,
        cachedCount: item.cachedCount,
        totalDurationMs: item.totalDurationMs,
        avgDurationMs: item.avgDurationMs,
        maxDurationMs: item.maxDurationMs,
        lastAt: item.lastAt,
      }))

    return {
      version: OPENMONTAGE_OBSERVABILITY_VERSION,
      generatedAt,
      scope: project ? { kind: 'project', projectId: project.id } : { kind: 'global' },
      environment: {
        platform: this.platformName,
        arch: this.archName,
        nodeVersion: this.nodeVersion,
        cpuCount: resources.memory.cpuCount,
        loadAverage1m: resources.memory.loadAverage1m,
        totalMemoryMb: resources.memory.totalMb ?? 0,
        freeMemoryMb: resources.memory.freeMb ?? 0,
        uptimeSeconds: Math.floor(uptime()),
        openmontageEnabled: true,
      },
      resources,
      stagePerformance: analysis.stagePerformance,
      cache,
      storage,
      tokens,
      costs,
      operations,
      resourceGuard: analysis.resourceGuard,
      telemetry: {
        externalTransmission: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        note: '诊断完全在本机读取与聚合；默认不发送遥测、不上传项目、任务参数或日志，不发起付费或远程调用。',
      },
      commercialization: buildCommercialReservation(),
      privacy: {
        redacted: true,
        containsAbsolutePaths: false,
        sensitiveValuesRedacted: true,
        note: '仅返回计数、耗时、布尔值、资源阈值与脱敏后的操作/阶段标识；不包含本机绝对路径、用户名、密钥、项目正文或模型提示词。',
      },
      limits: {
        maxEventsScanned: this.maxEventsScanned,
        maxDiskScanEntries: this.maxDiskScanEntries,
        maxOperationRows: MAX_OPERATION_ROWS,
        maxRecentStages: MAX_RECENT_STAGES,
      },
    }
  }

  private readEventsBounded(projectId: string): VideoEventRecord[] {
    const events: VideoEventRecord[] = []
    let afterSeq = 0
    while (events.length < this.maxEventsScanned) {
      const limit = Math.min(MAX_EVENT_PAGE, this.maxEventsScanned - events.length)
      const page = this.repo.listEvents(projectId, { afterSeq, limit })
      if (page.length === 0) break
      events.push(...page)
      afterSeq = page[page.length - 1].seq
      if (page.length < limit) break
    }
    return events
  }

  private analyzeEvents(events: VideoEventRecord[], eventsTotal: number, eventsTruncated: boolean) {
    const runs = new Map<string, StageRunState>()
    const operations = new Map<string, OperationAggregate>()
    const recentBlocks: OpenMontageResourceBlockRecord[] = []
    let blockedCount = 0
    let assetEvents = 0
    let assetCachedHits = 0
    let assetGeneratedCount = 0
    let renderCreatedEvents = 0
    let renderReusedFromEvents = 0
    let renderReusedFromOps = 0
    const agentUsage = emptyTokenTotals()
    let agentUsageRunCount = 0

    const ensureRun = (runId: string, event: VideoEventRecord): StageRunState => {
      const existing = runs.get(runId)
      if (existing) return existing
      const created: StageRunState = {
        runId,
        stageKey: typeof event.payload.stageKey === 'string' ? event.payload.stageKey.slice(0, 120) : 'unknown',
        stageRevision: numberOrNull(event.payload.stageRevision) ?? 0,
        status: 'unknown',
        startedAt: event.createdAt,
        finishedAt: null,
        queueWaitMs: null,
        durationMs: null,
        usage: emptyTokenTotals(),
        updatedAt: event.createdAt,
      }
      runs.set(runId, created)
      return created
    }

    for (const event of events) {
      const payload = isRecord(event.payload) ? event.payload : {}
      const runId = event.runId ?? (typeof payload.runId === 'string' ? payload.runId : null)
      if (event.eventType === 'stage.started' && runId) {
        const run = ensureRun(runId, event)
        run.stageKey = typeof payload.stageKey === 'string' ? payload.stageKey.slice(0, 120) : run.stageKey
        run.stageRevision = numberOrNull(payload.stageRevision) ?? run.stageRevision
        run.status = 'running'
        run.startedAt = event.createdAt
        run.updatedAt = event.createdAt
        run.queueWaitMs = numberOrNull(payload.queueWaitMs)
        continue
      }
      if (runId && (event.eventType === 'agent.usage' || event.eventType === 'agent.completed' || event.eventType === 'agent.final')) {
        const run = ensureRun(runId, event)
        const total = normalizeUsage(payload.totalUsage)
        const step = normalizeUsage(payload.usage)
        if (event.eventType === 'agent.usage') {
          if (hasUsage(total)) run.usage = total
          else if (hasUsage(step)) addUsage(run.usage, step)
        } else if (hasUsage(step)) {
          run.usage = step
        }
        run.updatedAt = event.createdAt
        continue
      }
      if (runId && event.eventType.startsWith('stage.')) {
        const run = ensureRun(runId, event)
        run.updatedAt = event.createdAt
        if (event.eventType === 'stage.completed' || event.eventType === 'stage.awaiting_approval') {
          run.status = event.eventType === 'stage.completed' ? 'completed' : 'awaiting_approval'
          run.finishedAt = event.createdAt
          run.durationMs = numberOrNull(payload.durationMs) ?? numberOrNull(payload.elapsedMs)
          run.queueWaitMs = numberOrNull(payload.queueWaitMs) ?? run.queueWaitMs
          if (isRecord(payload.usage)) run.usage = normalizeUsage(payload.usage)
        } else if (event.eventType === 'stage.failed') {
          run.status = 'failed'
          run.finishedAt = event.createdAt
          run.durationMs = numberOrNull(payload.durationMs) ?? numberOrNull(payload.elapsedMs)
          run.queueWaitMs = numberOrNull(payload.queueWaitMs) ?? run.queueWaitMs
          if (isRecord(payload.usage)) run.usage = normalizeUsage(payload.usage)
        } else if (event.eventType === 'stage.needs_reconciliation') {
          run.status = 'needs_reconciliation'
          run.finishedAt = event.createdAt
          run.durationMs = numberOrNull(payload.durationMs) ?? numberOrNull(payload.elapsedMs)
          run.queueWaitMs = numberOrNull(payload.queueWaitMs) ?? run.queueWaitMs
        } else if (event.eventType === 'stage.cancelled') {
          run.status = 'cancelled'
          run.finishedAt = event.createdAt
          run.durationMs = numberOrNull(payload.durationMs) ?? numberOrNull(payload.elapsedMs)
          run.queueWaitMs = numberOrNull(payload.queueWaitMs) ?? run.queueWaitMs
        } else if (event.eventType === 'stage.paused') {
          run.status = 'paused'
        }
      }
      if (event.eventType === 'assets.generated' || event.eventType === 'assets.regenerated') {
        const cachedHits = nonNegativeNumber(payload.cachedHits)
        const generatedCount = nonNegativeNumber(payload.generatedCount)
        if (typeof payload.cachedHits === 'number' || typeof payload.generatedCount === 'number') {
          assetEvents += 1
          assetCachedHits += cachedHits
          assetGeneratedCount += generatedCount
        }
      } else if (event.eventType === 'render.preview.created' || event.eventType === 'render.aspect.created') {
        renderCreatedEvents += 1
      } else if (event.eventType === 'render.preview.reused' || event.eventType === 'render.aspect.reused') {
        renderReusedFromEvents += 1
      } else if (event.eventType === 'performance.resource_blocked') {
        const operation = sanitizeOperationName(typeof payload.operation === 'string' ? payload.operation : 'operation')
        const rawIssues = Array.isArray(payload.issues) ? payload.issues : []
        const issueCodes: OpenMontageResourceIssueCode[] = []
        const blockingIssueCodes: OpenMontageResourceIssueCode[] = []
        for (const item of rawIssues.slice(0, 12)) {
          if (!isRecord(item) || typeof item.code !== 'string') continue
          const code = item.code as OpenMontageResourceIssueCode
          if (code !== 'DISK_LOW' && code !== 'MEMORY_LOW' && code !== 'PROBE_FAILED') continue
          issueCodes.push(code)
          if (item.blocking === true) blockingIssueCodes.push(code)
        }
        blockedCount += 1
        const metric = this.ensureOperation(operations, operation)
        metric.blockedCount += 1
        recentBlocks.push({ operation, createdAt: event.createdAt, issueCodes, blockingIssueCodes })
        if (recentBlocks.length > MAX_RECENT_RESOURCE_BLOCKS) recentBlocks.shift()
      } else if (event.eventType === 'performance.operation') {
        const operation = sanitizeOperationName(typeof payload.operation === 'string' ? payload.operation : 'operation')
        const metric = this.ensureOperation(operations, operation)
        const durationMs = numberOrNull(payload.durationMs) ?? 0
        const ok = payload.ok === true
        const cached = payload.cached === true
        metric.count += 1
        if (ok) metric.okCount += 1
        else metric.failureCount += 1
        if (cached) {
          metric.cachedCount += 1
          if (operation.startsWith('project.render.')) renderReusedFromOps += 1
        }
        metric.totalDurationMs += durationMs
        metric.maxDurationMs = Math.max(metric.maxDurationMs ?? 0, durationMs)
        metric.avgDurationMs = Math.round(metric.totalDurationMs / metric.count)
        if (!metric.lastAt || event.createdAt > metric.lastAt) metric.lastAt = event.createdAt
      }
    }

    const stageRows = [...runs.values()]
    const finished = stageRows.filter((run) => run.durationMs !== null)
    const totalDuration = finished.reduce((sum, run) => sum + (run.durationMs ?? 0), 0)
    const durations = finished.map((run) => run.durationMs ?? 0)
    const queueWaitRows = stageRows.filter((run) => run.queueWaitMs !== null)
    const totalQueueWait = queueWaitRows.reduce((sum, run) => sum + (run.queueWaitMs ?? 0), 0)
    const queueWaits = queueWaitRows.map((run) => run.queueWaitMs ?? 0)
    const completed = finished
      .map((run) => run.finishedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
    const recentStages: OpenMontageStageTimingRow[] = [...stageRows]
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .slice(0, MAX_RECENT_STAGES)
      .map((run) => ({
        runId: run.runId,
        stageKey: run.stageKey,
        stageRevision: run.stageRevision,
        status: run.status,
        queueWaitMs: run.queueWaitMs,
        durationMs: run.durationMs,
        tokenTotal: run.usage.totalTokens,
        updatedAt: run.updatedAt,
      }))

    for (const run of stageRows) {
      if (!hasUsage(run.usage)) continue
      agentUsageRunCount += 1
      addUsage(agentUsage, run.usage)
    }

    const stagePerformance: OpenMontageStagePerformance = {
      eventsScanned: events.length,
      eventsTotal,
      eventsTruncated,
      stageRuns: stageRows.length,
      finishedStageRuns: finished.length,
      activeStageRuns: stageRows.filter((run) => run.status === 'running' || run.status === 'unknown').length,
      totalStageDurationMs: totalDuration,
      avgStageDurationMs: finished.length > 0 ? Math.round(totalDuration / finished.length) : null,
      maxStageDurationMs: durations.length > 0 ? Math.max(...durations) : null,
      totalQueueWaitMs: totalQueueWait,
      avgQueueWaitMs: queueWaitRows.length > 0 ? Math.round(totalQueueWait / queueWaitRows.length) : null,
      maxQueueWaitMs: queueWaits.length > 0 ? Math.max(...queueWaits) : null,
      lastCompletedAt: completed.length > 0 ? completed[completed.length - 1] : null,
      recentStages,
    }

    return {
      stagePerformance,
      operations,
      resourceGuard: {
        blockedCount,
        recentBlocks: recentBlocks.slice().reverse(),
      } satisfies OpenMontageResourceGuardStats,
      assetEvents,
      assetCachedHits,
      assetGeneratedCount,
      renderCreatedEvents,
      renderReusedEvents: renderReusedFromEvents + renderReusedFromOps,
      agentUsage,
      agentUsageRunCount,
    }
  }

  private ensureOperation(
    operations: Map<string, OperationAggregate>,
    operation: string,
  ): OperationAggregate {
    const existing = operations.get(operation)
    if (existing) return existing
    const created: OperationAggregate = {
      operation,
      count: 0,
      okCount: 0,
      failureCount: 0,
      blockedCount: 0,
      cachedCount: 0,
      totalDurationMs: 0,
      avgDurationMs: null,
      maxDurationMs: null,
      lastAt: null,
    }
    operations.set(operation, created)
    return created
  }

  private async readTextAdapterTokens(): Promise<{
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    totalTokens: number
    requests: number
    attempts: number
    lastUsedAt: string | null
    logAvailable: boolean
    logTruncated: boolean
  }> {
    const empty = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0,
      requests: 0,
      attempts: 0,
      lastUsedAt: null as string | null,
      logAvailable: false,
      logTruncated: false,
    }
    if (!this.usageLogPath || !existsSync(this.usageLogPath)) return empty
    let raw = ''
    let truncated = false
    try {
      const fileStats = await lstat(this.usageLogPath)
      if (!fileStats.isFile() || fileStats.size <= 0) return empty
      if (fileStats.size > MAX_USAGE_LOG_BYTES) truncated = true
      const length = Math.min(fileStats.size, MAX_USAGE_LOG_BYTES)
      const start = fileStats.size - length
      const handle = await open(this.usageLogPath, 'r')
      try {
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await handle.read(buffer, 0, length, start)
        raw = buffer.subarray(0, bytesRead).toString('utf8')
      } finally {
        await handle.close()
      }
    } catch {
      return empty
    }
    const lines = raw.split(/\r?\n/).filter((line) => line.trim())
    if (lines.length > MAX_USAGE_LOG_LINES) truncated = true
    const accepted = lines.slice(-MAX_USAGE_LOG_LINES)
    const result = { ...empty, logAvailable: true, logTruncated: truncated }
    for (const line of accepted) {
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      if (!isRecord(parsed)) continue
      const inputTokens = nonNegativeNumber(parsed.inputTokens)
      const outputTokens = nonNegativeNumber(parsed.outputTokens)
      const cacheReadTokens = nonNegativeNumber(parsed.cacheReadTokens)
      const cacheWriteTokens = nonNegativeNumber(parsed.cacheWriteTokens)
      if (![inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens].some((value) => value > 0)) continue
      result.attempts += 1
      if (parsed.attempt === 1) result.requests += 1
      result.inputTokens += inputTokens
      result.outputTokens += outputTokens
      result.cacheReadTokens += cacheReadTokens
      result.cacheWriteTokens += cacheWriteTokens
      if (typeof parsed.ts === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(parsed.ts)) {
        if (!result.lastUsedAt || parsed.ts > result.lastUsedAt) result.lastUsedAt = parsed.ts
      }
    }
    result.totalTokens = result.inputTokens + result.outputTokens
    return result
  }

  private async measureStorage(renderOutputs: {
    count: number
    totalBytes: number
    byKind: Record<string, number>
  }): Promise<OpenMontageStorageStats> {
    const maxEntries = this.maxDiskScanEntries
    let remaining = maxEntries
    let totalBytes = 0
    let fileCount = 0
    let entryCount = 0
    let globallyTruncated = false
    const roots: OpenMontageStorageRootStats[] = []
    for (const root of this.roots) {
      const stats: OpenMontageStorageRootStats = {
        key: root.key,
        exists: existsSync(root.path),
        bytes: 0,
        files: 0,
        truncated: false,
      }
      if (!stats.exists) {
        roots.push(stats)
        continue
      }
      const walk = await this.walkDirectory(root.path, remaining)
      remaining = walk.remaining
      stats.bytes = walk.bytes
      stats.files = walk.files
      stats.truncated = walk.truncated
      if (walk.truncated) globallyTruncated = true
      entryCount += walk.entries
      totalBytes += walk.bytes
      fileCount += walk.files
      if (remaining <= 0) globallyTruncated = true
      roots.push(stats)
    }
    return {
      measuredAt: this.now().toISOString(),
      totalBytes,
      fileCount,
      entryCount,
      truncated: globallyTruncated,
      maxScanEntries: maxEntries,
      roots,
      renderOutputs,
    }
  }

  private async walkDirectory(rootPath: string, budget: number): Promise<{
    bytes: number
    files: number
    entries: number
    truncated: boolean
    remaining: number
  }> {
    let remaining = budget
    let bytes = 0
    let files = 0
    let entries = 0
    let truncated = false
    const rootStat = await lstat(rootPath).catch(() => null)
    if (!rootStat) return { bytes, files, entries, truncated, remaining }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      return { bytes, files, entries, truncated, remaining }
    }
    const stack: string[] = [rootPath]
    while (stack.length > 0) {
      const current = stack.pop()!
      let items: Array<{ name: string; isDirectory: () => boolean; isSymbolicLink: () => boolean; isFile: () => boolean }>
      try {
        items = await readdir(current, { withFileTypes: true }) as typeof items
      } catch {
        continue
      }
      for (const item of items) {
        if (remaining <= 0) {
          truncated = true
          break
        }
        remaining -= 1
        entries += 1
        if (item.isSymbolicLink()) continue
        const childPath = join(current, item.name)
        if (item.isDirectory()) {
          const childStat = await lstat(childPath).catch(() => null)
          if (!childStat || childStat.isSymbolicLink() || !childStat.isDirectory()) continue
          stack.push(childPath)
          continue
        }
        if (!item.isFile()) continue
        const childStat = await lstat(childPath).catch(() => null)
        if (!childStat || !childStat.isFile()) continue
        files += 1
        bytes += Math.max(0, childStat.size)
      }
      if (truncated) break
    }
    return { bytes, files, entries, truncated, remaining }
  }
}
