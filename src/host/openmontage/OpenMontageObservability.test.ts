import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import {
  OpenMontageDiagnosticsService,
  OpenMontageObservabilityError,
  OpenMontageResourceError,
  OpenMontageResourceGuard,
  resolveOpenMontageResourcePolicy,
} from './OpenMontageObservability'

const roots: string[] = []
const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) {
    try { dispose() } catch { /* best-effort test teardown */ }
  }
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

function createGuard(options: {
  root: string
  diskFreeMb?: number
  memoryFreeMb?: number
  statfs?: () => Promise<{ bavail: number | bigint; blocks: number | bigint; bsize: number | bigint }>
  freeMemoryBytes?: () => number
  policy?: Partial<{ minFreeDiskMb: number; minFreeMemoryMb: number; maxDiskScanEntries: number; maxEventsScanned: number }>
}) {
  const mb = 1024 * 1024
  return new OpenMontageResourceGuard({
    storageRoot: options.root,
    targetDir: options.root,
    policy: options.policy,
    now: () => new Date('2026-12-17T08:00:00.000Z'),
    statfs: options.statfs ?? (async () => ({
      bsize: mb,
      bavail: options.diskFreeMb ?? 1024,
      blocks: (options.diskFreeMb ?? 1024) * 2,
    })),
    freeMemoryBytes: options.freeMemoryBytes ?? (() => (options.memoryFreeMb ?? 512) * mb),
    totalMemoryBytes: () => 4096 * mb,
    cpuCount: () => 8,
    loadAverage: () => 0.5,
  })
}

async function createService(options: {
  root: string
  guard: OpenMontageResourceGuard
  maxEventsScanned?: number
  usageLogPath?: string | null
}) {
  const storage = await PaipiangeDatabase.open({ dataRoot: options.root, seedBuiltin: false })
  const repo = new VideoProjectRepository(storage.db)
  disposers.push(() => storage.close())
  const service = new OpenMontageDiagnosticsService({
    repo,
    storageRoot: options.root,
    resourceGuard: options.guard,
    projectsDir: join(options.root, 'openmontage', 'projects'),
    exportsDir: join(options.root, 'openmontage', 'exports'),
    logsDir: join(options.root, 'openmontage', 'logs'),
    backupsDir: join(options.root, 'openmontage', 'backups'),
    usageLogPath: options.usageLogPath ?? null,
    now: () => new Date('2026-12-17T08:00:00.000Z'),
    platformName: 'test-os',
    archName: 'x64',
    nodeVersion: 'v24.0.0',
  })
  return { storage, repo, service }
}

describe('OpenMontageResourceGuard', () => {
  it('resolves thresholds from env and explicit overrides while ignoring invalid values', () => {
    const policy = resolveOpenMontageResourcePolicy(
      {
        PAIPIANGE_OPENMONTAGE_MIN_FREE_DISK_MB: '512',
        PAIPIANGE_OPENMONTAGE_MIN_FREE_MEMORY_MB: 'not-a-number',
        PAIPIANGE_OPENMONTAGE_MAX_DISK_SCAN_ENTRIES: '-5',
      },
      { minFreeMemoryMb: 128 },
    )
    expect(policy).toEqual({
      minFreeDiskMb: 512,
      minFreeMemoryMb: 128,
      maxDiskScanEntries: 20_000,
      maxEventsScanned: 5_000,
    })
  })

  it('reports blocking disk and memory issues with sanitized details', async () => {
    const root = join(tmpdir(), `paipiange-om-observability-guard-${randomUUID()}`)
    roots.push(root)
    mkdirSync(root, { recursive: true })
    const guard = createGuard({ root, diskFreeMb: 10, memoryFreeMb: 5 })

    const snapshot = await guard.check()
    expect(snapshot.sufficient).toBe(false)
    expect(snapshot.disk).toMatchObject({ ok: false, freeMb: 10, requiredFreeMb: 256 })
    expect(snapshot.memory).toMatchObject({ ok: false, freeMb: 5, requiredFreeMb: 64, cpuCount: 8, loadAverage1m: 0.5 })
    expect(snapshot.issues.map((issue) => [issue.code, issue.blocking])).toEqual([
      ['DISK_LOW', true],
      ['MEMORY_LOW', true],
    ])

    let thrown: unknown
    try {
      await guard.assertAvailable('project.render.preview')
    } catch (cause) {
      thrown = cause
    }
    expect(thrown).toBeInstanceOf(OpenMontageResourceError)
    const error = thrown as OpenMontageResourceError
    expect(error.code).toBe('INSUFFICIENT_RESOURCES')
    expect(error.message).toContain('project.render.preview')
    expect(error.details).toMatchObject({
      operation: 'project.render.preview',
      paidCalls: false,
      remoteCalls: 0,
      resources: { freeDiskMb: 10, requiredFreeDiskMb: 256, freeMemoryMb: 5, requiredFreeMemoryMb: 64 },
    })
    expect(JSON.stringify(error.details)).not.toContain(root)
    expect(JSON.stringify(error.details)).not.toContain('Users')

    const okGuard = createGuard({ root, diskFreeMb: 2048, memoryFreeMb: 512 })
    const okSnapshot = await okGuard.assertAvailable('project.compose')
    expect(okSnapshot.sufficient).toBe(true)
    expect(okSnapshot.issues).toEqual([])
  })

  it('keeps probe failures non-blocking so the host can still operate', async () => {
    const root = join(tmpdir(), `paipiange-om-observability-probe-${randomUUID()}`)
    roots.push(root)
    mkdirSync(root, { recursive: true })
    const guard = createGuard({
      root,
      statfs: async () => { throw new Error('statfs unavailable') },
      freeMemoryBytes: () => { throw new Error('meminfo unavailable') },
    })
    const snapshot = await guard.assertAvailable('project.backup')
    expect(snapshot.issues.map((issue) => [issue.code, issue.blocking])).toEqual([
      ['PROBE_FAILED', false],
      ['PROBE_FAILED', false],
    ])
    expect(snapshot.disk.ok).toBe(false)
    expect(snapshot.memory.ok).toBe(false)
    expect(snapshot.sufficient).toBe(true)
  })
})

describe('OpenMontageDiagnosticsService', () => {
  it('aggregates real stage timing, cache, tokens, costs, storage and operations without leaking paths', async () => {
    const root = join(tmpdir(), `paipiange-om-observability-diag-${randomUUID()}`)
    roots.push(root)
    const projectsDir = join(root, 'openmontage', 'projects')
    mkdirSync(join(projectsDir, 'demo-project'), { recursive: true })
    writeFileSync(join(projectsDir, 'demo-project', 'artifact.json'), Buffer.alloc(120, 1))
    const usageLogPath = join(root, 'llm-usage.jsonl')
    writeFileSync(usageLogPath, [
      JSON.stringify({ attempt: 1, inputTokens: 120, outputTokens: 30, cacheReadTokens: 10, cacheWriteTokens: 5, ts: '2026-12-17T07:00:00.000Z' }),
      JSON.stringify({ attempt: 2, inputTokens: 80, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, ts: '2026-12-17T07:01:00.000Z' }),
      '{invalid-json',
    ].join('\n'), 'utf8')

    const guard = createGuard({ root, policy: { maxDiskScanEntries: 100 } })
    const { repo, service } = await createService({ root, guard, usageLogPath })
    const project = repo.createProject({
      title: '匿名诊断项目',
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      settings: { budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true } },
    })
    repo.appendEvent({
      projectId: project.id,
      runId: 'run-1',
      eventType: 'stage.started',
      payload: { stageKey: 'research', stageRevision: 1, queueWaitMs: 500 },
    })
    repo.appendEvent({
      projectId: project.id,
      runId: 'run-1',
      eventType: 'agent.usage',
      payload: { totalUsage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20, cacheWriteTokens: 10 } },
    })
    repo.appendEvent({
      projectId: project.id,
      runId: 'run-1',
      eventType: 'stage.completed',
      payload: { stageKey: 'research', stageRevision: 1, durationMs: 1200, queueWaitMs: 500 },
    })
    repo.appendEvent({
      projectId: project.id,
      runId: 'run-2',
      eventType: 'stage.started',
      payload: { stageKey: 'script', stageRevision: 1, queueWaitMs: 300 },
    })
    repo.appendEvent({
      projectId: project.id,
      runId: 'run-2',
      eventType: 'stage.failed',
      payload: { stageKey: 'script', stageRevision: 1, durationMs: 300, queueWaitMs: 300, errorCode: 'SCRIPT_TTS_FAILED' },
    })
    repo.appendEvent({ projectId: project.id, eventType: 'assets.generated', payload: { cachedHits: 2, generatedCount: 3 } })
    repo.appendEvent({ projectId: project.id, eventType: 'render.preview.created', payload: {} })
    repo.appendEvent({
      projectId: project.id,
      eventType: 'performance.operation',
      payload: { operation: 'project.render.preview', durationMs: 800, ok: true, cached: true },
    })
    repo.appendEvent({
      projectId: project.id,
      eventType: 'performance.operation',
      payload: { operation: 'project.compose', durationMs: 400, ok: false, cached: false },
    })
    repo.appendEvent({
      projectId: project.id,
      eventType: 'performance.resource_blocked',
      payload: {
        operation: 'project.render.aspect',
        issues: [
          { code: 'DISK_LOW', message: '磁盘不足', blocking: true },
          { code: 'PROBE_FAILED', message: '探测降级', blocking: false },
        ],
      },
    })
    repo.reserveCost({
      projectId: project.id,
      operationId: 'op-1',
      provider: 'local-tts',
      currency: 'USD',
      estimatedMinor: 250,
    })
    repo.createRenderOutput({
      projectId: project.id,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '匿名预览',
      width: 1280,
      height: 720,
      durationSeconds: 8,
      mimeType: 'video/mp4',
      fileName: 'preview.mp4',
      relativePath: 'renders/preview.mp4',
      sizeBytes: 4096,
      sha256: 'a'.repeat(64),
      sourceSha256: 'b'.repeat(64),
    })

    const result = await service.diagnose(project.id)
    expect(result.version).toBe('1.0')
    expect(result.generatedAt).toBe('2026-12-17T08:00:00.000Z')
    expect(result.scope).toEqual({ kind: 'project', projectId: project.id })
    expect(result.environment).toMatchObject({ platform: 'test-os', arch: 'x64', nodeVersion: 'v24.0.0', cpuCount: 8 })
    expect(result.resources.sufficient).toBe(true)

    expect(result.stagePerformance).toMatchObject({
      eventsTotal: result.stagePerformance.eventsScanned,
      stageRuns: 2,
      finishedStageRuns: 2,
      totalStageDurationMs: 1500,
      avgStageDurationMs: 750,
      maxStageDurationMs: 1200,
      totalQueueWaitMs: 800,
      avgQueueWaitMs: 400,
      maxQueueWaitMs: 500,
    })
    expect(result.stagePerformance.recentStages).toHaveLength(2)
    expect(result.stagePerformance.recentStages.find((row) => row.runId === 'run-1')).toMatchObject({
      stageKey: 'research',
      status: 'completed',
      queueWaitMs: 500,
      durationMs: 1200,
      tokenTotal: 150,
    })

    expect(result.cache).toMatchObject({
      assetEvents: 1,
      assetCachedHits: 2,
      assetGeneratedCount: 3,
      assetHitRate: 0.4,
      renderOutputCount: 1,
      renderOutputBytes: 4096,
      renderCreatedEvents: 1,
      renderReusedEvents: 1,
      renderReuseRate: 0.5,
    })

    expect(result.storage).toMatchObject({
      fileCount: 1,
      entryCount: 2,
      truncated: false,
      renderOutputs: { count: 1, totalBytes: 4096, byKind: { preview: 1 } },
    })
    const projectsRoot = result.storage.roots.find((item) => item.key === 'projects')
    expect(projectsRoot).toMatchObject({ exists: true, files: 1, bytes: 120, truncated: false })
    expect(result.storage.roots.find((item) => item.key === 'exports')).toMatchObject({ exists: false, files: 0 })

    expect(result.tokens.agent).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      totalTokens: 150,
      stageRunCount: 1,
    })
    expect(result.tokens.textAdapter).toMatchObject({
      logAvailable: true,
      logTruncated: false,
      requests: 1,
      attempts: 2,
      inputTokens: 200,
      outputTokens: 50,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      totalTokens: 250,
      lastUsedAt: '2026-12-17T07:01:00.000Z',
    })

    expect(result.costs.primaryCurrency).toBe('USD')
    expect(result.costs.entryCount).toBe(1)
    expect(result.costs.currencies[0]).toMatchObject({
      currency: 'USD',
      reservedMinor: 250,
      committedMinor: 250,
      budgetCapMinor: 1000,
      entryCount: 1,
    })

    expect(result.operations).toEqual([
      expect.objectContaining({
        operation: 'project.compose',
        count: 1,
        okCount: 0,
        failureCount: 1,
        avgDurationMs: 400,
        maxDurationMs: 400,
      }),
      expect.objectContaining({
        operation: 'project.render.preview',
        count: 1,
        okCount: 1,
        failureCount: 0,
        cachedCount: 1,
        avgDurationMs: 800,
      }),
      expect.objectContaining({
        operation: 'project.render.aspect',
        count: 0,
        blockedCount: 1,
      }),
    ])
    expect(result.resourceGuard.blockedCount).toBe(1)
    expect(result.resourceGuard.recentBlocks[0]).toMatchObject({
      operation: 'project.render.aspect',
      issueCodes: ['DISK_LOW', 'PROBE_FAILED'],
      blockingIssueCodes: ['DISK_LOW'],
    })

    expect(result.telemetry).toMatchObject({
      externalTransmission: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(result.commercialization.batch).toMatchObject({ state: 'available_local', enabled: true, networkUsed: false })
    expect(result.commercialization.quota).toMatchObject({ state: 'reserved', enforced: false })
    expect(result.commercialization.remoteWorker).toMatchObject({ state: 'reserved', enabled: false, forcedCloud: false })
    expect(result.privacy).toMatchObject({ redacted: true, containsAbsolutePaths: false, sensitiveValuesRedacted: true })
    expect(result.limits).toMatchObject({ maxEventsScanned: 5_000, maxDiskScanEntries: 100 })

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(root)
    expect(serialized).not.toContain('匿名诊断项目')
    expect(serialized).not.toContain('local-tts')
    expect(serialized).not.toContain('preview.mp4')
  })

  it('bounds event scanning, disk scanning and rejects unknown projects', async () => {
    const root = join(tmpdir(), `paipiange-om-observability-bounds-${randomUUID()}`)
    roots.push(root)
    const projectsDir = join(root, 'openmontage', 'projects')
    mkdirSync(projectsDir, { recursive: true })
    writeFileSync(join(projectsDir, 'a.bin'), Buffer.alloc(10, 1))
    writeFileSync(join(projectsDir, 'b.bin'), Buffer.alloc(20, 2))
    const guard = createGuard({ root, policy: { maxDiskScanEntries: 1, maxEventsScanned: 2 } })
    const { repo, service } = await createService({ root, guard })
    const project = repo.createProject({
      title: '匿名边界项目',
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
    })
    for (let index = 1; index <= 5; index += 1) {
      repo.appendEvent({
        projectId: project.id,
        runId: `run-${index}`,
        eventType: 'stage.started',
        payload: { stageKey: 'research', stageRevision: 1, queueWaitMs: 10 },
      })
    }

    const result = await service.diagnose(project.id)
    expect(result.stagePerformance).toMatchObject({
      eventsScanned: 2,
      eventsTotal: 5,
      eventsTruncated: true,
      stageRuns: 2,
    })
    expect(result.storage).toMatchObject({ truncated: true, maxScanEntries: 1, entryCount: 1, fileCount: 1 })
    expect(result.storage.roots.find((item) => item.key === 'projects')?.truncated).toBe(true)

    const global = await service.diagnose()
    expect(global.scope).toEqual({ kind: 'global' })
    expect(global.stagePerformance.stageRuns).toBe(0)
    expect(global.costs.entryCount).toBe(0)

    let missing: unknown
    try {
      await service.diagnose('missing-project-id')
    } catch (cause) {
      missing = cause
    }
    expect(missing).toBeInstanceOf(OpenMontageObservabilityError)
    expect((missing as OpenMontageObservabilityError).code).toBe('PROJECT_NOT_FOUND')
  })
})
