import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HostError, type OpenMontageDiagnosticsResponse } from '../hostClient'
import { ObservabilityPanelView } from './ObservabilityPanel'
import { buildObservabilityPanelModel } from './observabilityPanelModel'
import { describeOpenMontageError } from './projectReviewModel'

const diagnostics: OpenMontageDiagnosticsResponse = {
  version: '1.0',
  generatedAt: '2026-12-17T08:00:00.000Z',
  scope: { kind: 'project', projectId: 'proj-observability-ui' },
  environment: {
    platform: 'win32',
    arch: 'x64',
    nodeVersion: 'v24.0.0',
    cpuCount: 8,
    loadAverage1m: 0.5,
    totalMemoryMb: 4096,
    freeMemoryMb: 2048,
    uptimeSeconds: 3600,
    openmontageEnabled: true,
  },
  resources: {
    checkedAt: '2026-12-17T08:00:00.000Z',
    policy: { minFreeDiskMb: 256, minFreeMemoryMb: 64, maxDiskScanEntries: 20_000, maxEventsScanned: 5_000 },
    disk: { ok: false, freeMb: 128, totalMb: 1024, requiredFreeMb: 256, volumeRootKey: 'storage' },
    memory: { ok: true, freeMb: 2048, totalMb: 4096, requiredFreeMb: 64, cpuCount: 8, loadAverage1m: 0.5 },
    issues: [
      { code: 'DISK_LOW', message: '可用磁盘空间不足：剩余 128 MB，低于要求的 256 MB', actualMb: 128, requiredMb: 256, blocking: true },
    ],
    sufficient: false,
  },
  stagePerformance: {
    eventsScanned: 4,
    eventsTotal: 4,
    eventsTruncated: false,
    stageRuns: 1,
    finishedStageRuns: 1,
    activeStageRuns: 0,
    totalStageDurationMs: 1200,
    avgStageDurationMs: 1200,
    maxStageDurationMs: 1200,
    totalQueueWaitMs: 500,
    avgQueueWaitMs: 500,
    maxQueueWaitMs: 500,
    lastCompletedAt: '2026-12-17T07:59:00.000Z',
    recentStages: [
      {
        runId: 'run-1',
        stageKey: 'research',
        stageRevision: 1,
        status: 'completed',
        queueWaitMs: 500,
        durationMs: 1200,
        tokenTotal: 150,
        updatedAt: '2026-12-17T07:59:00.000Z',
      },
    ],
  },
  cache: {
    assetEvents: 1,
    assetCachedHits: 2,
    assetGeneratedCount: 3,
    assetHitRate: 0.4,
    renderOutputCount: 1,
    renderOutputBytes: 4096,
    renderCreatedEvents: 1,
    renderReusedEvents: 1,
    renderReuseRate: 0.5,
  },
  storage: {
    measuredAt: '2026-12-17T08:00:00.000Z',
    totalBytes: 4096,
    fileCount: 2,
    entryCount: 3,
    truncated: false,
    maxScanEntries: 20_000,
    roots: [
      { key: 'projects', exists: true, bytes: 1024, files: 1, truncated: false },
      { key: 'exports', exists: true, bytes: 3072, files: 1, truncated: false },
      { key: 'logs', exists: false, bytes: 0, files: 0, truncated: false },
      { key: 'backups', exists: false, bytes: 0, files: 0, truncated: false },
    ],
    renderOutputs: { count: 1, totalBytes: 4096, byKind: { preview: 1 } },
  },
  tokens: {
    agent: {
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      totalTokens: 150,
      stageRunCount: 1,
    },
    textAdapter: {
      inputTokens: 200,
      outputTokens: 50,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      totalTokens: 250,
      requests: 1,
      attempts: 2,
      lastUsedAt: '2026-12-17T07:01:00.000Z',
      logAvailable: true,
      logTruncated: false,
    },
    note: '脱敏说明',
  },
  costs: {
    primaryCurrency: 'USD',
    entryCount: 1,
    statusCounts: { reserved: 1 },
    currencies: [
      {
        currency: 'USD',
        estimatedMinor: 250,
        reservedMinor: 250,
        confirmedMinor: 0,
        unknownMinor: 0,
        committedMinor: 250,
        budgetCapMinor: 1000,
        remainingMinor: 750,
        overByMinor: 0,
        overBudget: false,
        entryCount: 1,
        unknownCount: 0,
      },
    ],
  },
  operations: [
    {
      operation: 'project.render.preview',
      count: 2,
      okCount: 1,
      failureCount: 1,
      blockedCount: 1,
      cachedCount: 1,
      totalDurationMs: 1200,
      avgDurationMs: 600,
      maxDurationMs: 800,
      lastAt: '2026-12-17T07:59:00.000Z',
    },
  ],
  resourceGuard: {
    blockedCount: 1,
    recentBlocks: [
      {
        operation: 'project.render.preview',
        createdAt: '2026-12-17T07:58:00.000Z',
        issueCodes: ['DISK_LOW'],
        blockingIssueCodes: ['DISK_LOW'],
      },
    ],
  },
  telemetry: {
    externalTransmission: false,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    note: '诊断完全在本机读取与聚合。',
  },
  commercialization: {
    batch: {
      key: 'batch',
      label: '本地可选批量生产',
      state: 'available_local',
      enabled: true,
      networkUsed: false,
      description: '本机逐项排队。',
    },
    quota: {
      key: 'quota',
      label: '配额与计费预留',
      state: 'reserved',
      enforced: false,
      networkUsed: false,
      description: '预留接口。',
    },
    remoteWorker: {
      key: 'remoteWorker',
      label: '远程 Worker 预留',
      state: 'reserved',
      enabled: false,
      forcedCloud: false,
      networkUsed: false,
      description: '不强制云化。',
    },
  },
  privacy: {
    redacted: true,
    containsAbsolutePaths: false,
    sensitiveValuesRedacted: true,
    note: '不包含本机绝对路径、用户名、密钥、项目正文或模型提示词。',
  },
  limits: {
    maxEventsScanned: 5_000,
    maxDiskScanEntries: 20_000,
    maxOperationRows: 50,
    maxRecentStages: 20,
  },
}

describe('ObservabilityPanelView', () => {
  it('renders local diagnostics, resource issues, timings, cache, tokens, storage and commercialization reservations', () => {
    const model = buildObservabilityPanelModel(diagnostics)
    const html = renderToStaticMarkup(
      <ObservabilityPanelView model={model} diagnostics={diagnostics} />,
    )
    expect(html).toContain('aria-label="本地可观测性状态"')
    expect(html).toContain('资源不足，重操作已可中止')
    expect(html).toContain('DISK_LOW')
    expect(html).toContain('阻止重操作')
    expect(html).toContain('128 MB')
    expect(html).toContain('阶段生成耗时与排队')
    expect(html).toContain('research · r1')
    expect(html).toContain('1.2 s')
    expect(html).toContain('500 ms')
    expect(html).toContain('素材缓存')
    expect(html).toContain('命中 2 · 生成 3')
    expect(html).toContain('40%')
    expect(html).toContain('USD 2.50')
    expect(html).toContain('USD 10.00')
    expect(html).toContain('阶段 Agent')
    expect(html).toContain('文字适配器（本地日志）')
    expect(html).toContain('1 次请求 / 2 次尝试')
    expect(html).toContain('project.render.preview')
    expect(html).toContain('中止 1')
    expect(html).toContain('项目工作区')
    expect(html).toContain('4.0 KB')
    expect(html).toContain('本地可选批量生产')
    expect(html).toContain('预留未启用')
    expect(html).toContain('不强制云化')
    expect(html).toContain('真实运行环境与隐私')
    expect(html).toContain('不依赖外部遥测')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('Infinity')
    expect(model.copyText).toContain('拍片哥工作台本地诊断 v1.0')
    expect(model.copyText).toContain('遥测：诊断完全在本机读取与聚合。')
    expect(model.copyText).toContain('不包含本机绝对路径')
  })

  it('renders empty stage/operation states and accessible disabled refresh when loading', () => {
    const empty: OpenMontageDiagnosticsResponse = {
      ...diagnostics,
      scope: { kind: 'global' },
      resources: {
        ...diagnostics.resources,
        disk: { ok: true, freeMb: 2048, totalMb: 4096, requiredFreeMb: 256, volumeRootKey: 'storage' },
        issues: [],
        sufficient: true,
      },
      stagePerformance: {
        ...diagnostics.stagePerformance,
        eventsScanned: 0,
        eventsTotal: 0,
        stageRuns: 0,
        finishedStageRuns: 0,
        totalStageDurationMs: 0,
        avgStageDurationMs: null,
        maxStageDurationMs: null,
        totalQueueWaitMs: 0,
        avgQueueWaitMs: null,
        maxQueueWaitMs: null,
        lastCompletedAt: null,
        recentStages: [],
      },
      costs: { primaryCurrency: null, entryCount: 0, statusCounts: {}, currencies: [] },
      operations: [],
      resourceGuard: { blockedCount: 0, recentBlocks: [] },
      tokens: {
        ...diagnostics.tokens,
        textAdapter: {
          ...diagnostics.tokens.textAdapter,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 0,
          requests: 0,
          attempts: 0,
          lastUsedAt: null,
          logAvailable: false,
        },
      },
    }
    const model = buildObservabilityPanelModel(empty)
    const html = renderToStaticMarkup(
      <ObservabilityPanelView model={model} diagnostics={empty} refreshing />,
    )
    expect(html).toContain('资源满足阈值')
    expect(html).toContain('当前范围尚无阶段运行记录')
    expect(html).toContain('当前范围暂无费用记录')
    expect(html).toContain('尚无重操作性能记录')
    expect(html).toContain('尚未发现本地文字适配器用量日志')
    expect(html).toContain('诊断生成于')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('Infinity')
  })

  it('describes resource and observability errors in Chinese', () => {
    expect(describeOpenMontageError(new HostError('资源不足', 507, 'INSUFFICIENT_RESOURCES'))).toMatchObject({
      title: '本机资源不足，已中止重操作',
    })
    expect(describeOpenMontageError(new HostError('诊断不可用', 503, 'OBSERVABILITY_UNAVAILABLE'))).toMatchObject({
      title: '本地诊断服务不可用',
    })
    expect(describeOpenMontageError(new HostError('项目不存在', 404, 'PROJECT_NOT_FOUND'))).toMatchObject({
      title: '视频项目不存在',
      requiresRefresh: true,
    })
  })
})
