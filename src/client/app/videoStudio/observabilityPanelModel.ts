import type { OpenMontageDiagnosticsResponse } from '../hostClient'
import { formatMinorExact } from './costPanelModel'

const STORAGE_ROOT_LABELS: Record<string, string> = {
  projects: '项目工作区',
  exports: '导出文件',
  logs: '日志',
  backups: '备份',
}

const STAGE_STATUS_LABELS: Record<string, string> = {
  completed: '已完成',
  failed: '失败',
  awaiting_approval: '待审批',
  needs_reconciliation: '待对账',
  running: '运行中',
  cancelled: '已取消',
  paused: '已暂停',
  unknown: '未知',
}

const COMMERCIAL_STATE_LABELS: Record<string, string> = {
  available_local: '本地可选',
  reserved: '预留未启用',
}

export interface ObservabilityStatCard {
  key: string
  label: string
  value: string
  hint: string
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
}

export interface ObservabilityPanelModel {
  resourceTone: 'success' | 'warning' | 'danger'
  resourceLabel: string
  resourceHint: string
  stats: ObservabilityStatCard[]
  resourceIssues: Array<{ code: string; message: string; blocking: boolean }>
  resourceBlockRows: Array<{ key: string; operation: string; createdAt: string; issueLabel: string }>
  stageDetail: Array<{ label: string; value: string }>
  recentStageRows: Array<{
    key: string
    stageKey: string
    revision: string
    status: string
    statusLabel: string
    queueWait: string
    duration: string
    tokens: string
  }>
  cacheCards: Array<{ label: string; value: string; hint: string }>
  tokenRows: Array<{
    key: string
    source: string
    calls: string
    input: string
    output: string
    cache: string
    total: string
  }>
  tokenNote: string
  costRows: Array<{
    currency: string
    committed: string
    budget: string
    remaining: string
    unknownCount: number
    entryCount: number
    overBudget: boolean
  }>
  costEmptyText: string
  operationRows: Array<{
    operation: string
    count: number
    okCount: number
    failureCount: number
    blockedCount: number
    cachedCount: number
    avg: string
    max: string
    lastAt: string
  }>
  storageRows: Array<{ key: string; label: string; bytes: string; files: string; truncated: boolean }>
  storageTruncated: boolean
  commercializationRows: Array<{
    key: string
    label: string
    stateLabel: string
    description: string
    active: boolean
  }>
  telemetryLabel: string
  telemetryNote: string
  privacyNote: string
  environmentRows: Array<{ label: string; value: string }>
  limitsNote: string
  copyText: string
}

export function formatObservabilityDuration(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds - minutes * 60)
  return `${minutes}m ${rest}s`
}

export function formatObservabilityBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function formatObservabilityNumber(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatObservabilityTimestamp(value: string | null | undefined): string {
  if (typeof value !== 'string' || !value) return '—'
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(value)
  return match ? `${match[1]} ${match[2]}` : value.slice(0, 32)
}

export function formatObservabilityRate(rate: number | null | undefined): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '—'
  return `${Math.round(rate * 1000) / 10}%`
}

export function stageStatusLabel(status: string): string {
  return STAGE_STATUS_LABELS[status] ?? status
}

export function buildObservabilityPanelModel(diagnostics: OpenMontageDiagnosticsResponse): ObservabilityPanelModel {
  const { resources, stagePerformance, cache, storage, tokens, costs, operations, resourceGuard } = diagnostics
  const blockingIssues = resources.issues.filter((issue) => issue.blocking)
  const resourceTone = blockingIssues.length > 0 ? 'danger' : resources.issues.length > 0 ? 'warning' : 'success'
  const resourceLabel = blockingIssues.length > 0
    ? '资源不足，重操作已可中止'
    : resources.issues.length > 0
      ? '资源探测部分降级'
      : '资源满足阈值'
  const resourceHint = resources.issues.length > 0
    ? resources.issues.map((issue) => issue.message).join('；')
    : '重任务开始前会异步检查可用磁盘与内存；不足时返回 507 或中止阶段，不会阻塞 Host 健康响应。'

  const assetHitRate = formatObservabilityRate(cache.assetHitRate)
  const renderReuseRate = formatObservabilityRate(cache.renderReuseRate)
  const stats: ObservabilityStatCard[] = [
    {
      key: 'resources',
      label: '本地资源',
      value: diagnostics.resources.sufficient ? '满足执行阈值' : '低于阈值',
      hint: `磁盘剩余 ${formatObservabilityNumber(resources.disk.freeMb)} MB / 内存剩余 ${formatObservabilityNumber(resources.memory.freeMb)} MB`,
      tone: resourceTone,
    },
    {
      key: 'stage-performance',
      label: '阶段平均耗时',
      value: formatObservabilityDuration(stagePerformance.avgStageDurationMs),
      hint: `排队平均 ${formatObservabilityDuration(stagePerformance.avgQueueWaitMs)} · 已完成 ${stagePerformance.finishedStageRuns}/${stagePerformance.stageRuns} 个阶段运行`,
      tone: stagePerformance.stageRuns > 0 ? 'info' : 'neutral',
    },
    {
      key: 'cache',
      label: '缓存命中',
      value: `素材 ${assetHitRate} · 渲染复用 ${renderReuseRate}`,
      hint: `素材命中 ${cache.assetCachedHits} / 生成 ${cache.assetGeneratedCount} · 渲染输出 ${cache.renderOutputCount} 个`,
      tone: cache.assetCachedHits + cache.renderReusedEvents > 0 ? 'success' : 'neutral',
    },
    {
      key: 'storage',
      label: '磁盘占用',
      value: formatObservabilityBytes(storage.totalBytes),
      hint: storage.truncated
        ? `已达到扫描上限 ${formatObservabilityNumber(storage.entryCount)} 项，结果为下限估计`
        : `${formatObservabilityNumber(storage.fileCount)} 个文件 · ${formatObservabilityNumber(storage.entryCount)} 项`,
      tone: storage.truncated ? 'warning' : 'neutral',
    },
  ]

  const tokenRows = [
    {
      key: 'agent',
      source: '阶段 Agent',
      calls: `${tokens.agent.stageRunCount} 个阶段运行`,
      input: formatObservabilityNumber(tokens.agent.inputTokens),
      output: formatObservabilityNumber(tokens.agent.outputTokens),
      cache: `${formatObservabilityNumber(tokens.agent.cacheReadTokens)} / ${formatObservabilityNumber(tokens.agent.cacheWriteTokens)}`,
      total: formatObservabilityNumber(tokens.agent.totalTokens),
    },
    {
      key: 'text-adapter',
      source: '文字适配器（本地日志）',
      calls: tokens.textAdapter.logAvailable
        ? `${tokens.textAdapter.requests} 次请求 / ${tokens.textAdapter.attempts} 次尝试`
        : '暂无调用日志',
      input: formatObservabilityNumber(tokens.textAdapter.inputTokens),
      output: formatObservabilityNumber(tokens.textAdapter.outputTokens),
      cache: `${formatObservabilityNumber(tokens.textAdapter.cacheReadTokens)} / ${formatObservabilityNumber(tokens.textAdapter.cacheWriteTokens)}`,
      total: formatObservabilityNumber(tokens.textAdapter.totalTokens),
    },
  ]

  const costRows = costs.currencies.map((currency) => ({
    currency: currency.currency,
    committed: formatMinorExact(currency.committedMinor, currency.currency),
    budget: currency.budgetCapMinor === null ? '未设置' : formatMinorExact(currency.budgetCapMinor, currency.currency),
    remaining: currency.remainingMinor === null ? '—' : formatMinorExact(currency.remainingMinor, currency.currency),
    unknownCount: currency.unknownCount,
    entryCount: currency.entryCount,
    overBudget: currency.overBudget,
  }))

  const operationRows = operations.map((row) => ({
    operation: row.operation,
    count: row.count,
    okCount: row.okCount,
    failureCount: row.failureCount,
    blockedCount: row.blockedCount,
    cachedCount: row.cachedCount,
    avg: formatObservabilityDuration(row.avgDurationMs),
    max: formatObservabilityDuration(row.maxDurationMs),
    lastAt: formatObservabilityTimestamp(row.lastAt),
  }))

  const commercializationRows = [diagnostics.commercialization.batch, diagnostics.commercialization.quota, diagnostics.commercialization.remoteWorker]
    .map((item) => ({
      key: item.key,
      label: item.label,
      stateLabel: COMMERCIAL_STATE_LABELS[item.state] ?? item.state,
      description: item.description,
      active: item.state === 'available_local',
    }))

  const environmentRows = [
    { label: '平台', value: `${diagnostics.environment.platform} ${diagnostics.environment.arch}` },
    { label: '运行环境', value: `${diagnostics.environment.nodeVersion} · ${diagnostics.environment.cpuCount} CPU` },
    { label: '可用内存', value: `${formatObservabilityNumber(diagnostics.environment.freeMemoryMb)} / ${formatObservabilityNumber(diagnostics.environment.totalMemoryMb)} MB` },
    { label: '1 分钟负载', value: diagnostics.environment.loadAverage1m === null ? '不可用' : String(diagnostics.environment.loadAverage1m) },
    { label: '资源阈值', value: `磁盘 ≥ ${resources.disk.requiredFreeMb} MB · 内存 ≥ ${resources.memory.requiredFreeMb} MB` },
    { label: '诊断范围', value: diagnostics.scope.kind === 'project' ? '当前项目 + 本机存储' : '本机存储（未限定项目）' },
  ]

  const copyText = [
    `拍片哥工作台本地诊断 v${diagnostics.version}`,
    `生成时间 ${formatObservabilityTimestamp(diagnostics.generatedAt)} · 范围 ${diagnostics.scope.kind === 'project' ? diagnostics.scope.projectId : 'global'}`,
    `资源：${resourceLabel}（磁盘剩余 ${formatObservabilityNumber(resources.disk.freeMb)} MB，内存剩余 ${formatObservabilityNumber(resources.memory.freeMb)} MB）`,
    `阶段：${stagePerformance.stageRuns} 次运行，平均耗时 ${formatObservabilityDuration(stagePerformance.avgStageDurationMs)}，平均排队 ${formatObservabilityDuration(stagePerformance.avgQueueWaitMs)}`,
    `缓存：素材命中 ${cache.assetCachedHits}/${cache.assetCachedHits + cache.assetGeneratedCount}，渲染复用 ${cache.renderReusedEvents}/${cache.renderCreatedEvents + cache.renderReusedEvents}`,
    `占用：${formatObservabilityBytes(storage.totalBytes)}，${storage.fileCount} 个文件（扫描条目 ${storage.entryCount}${storage.truncated ? '，已截断' : ''}）`,
    `Token：Agent 输入 ${tokens.agent.inputTokens} / 输出 ${tokens.agent.outputTokens}；文字适配器输入 ${tokens.textAdapter.inputTokens} / 输出 ${tokens.textAdapter.outputTokens}`,
    `费用：${costs.entryCount} 条记录${costs.primaryCurrency ? `，主币种 ${costs.primaryCurrency}` : ''}`,
    `遥测：${diagnostics.telemetry.note}`,
    `商业化预留：批量=本地可选；配额=预留未启用；远程 Worker=预留未启用`,
    diagnostics.privacy.note,
  ].join('\n')

  return {
    resourceTone,
    resourceLabel,
    resourceHint,
    stats,
    resourceIssues: resources.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      blocking: issue.blocking,
    })),
    resourceBlockRows: resourceGuard.recentBlocks.map((block, index) => ({
      key: `${block.createdAt}-${block.operation}-${index}`,
      operation: block.operation,
      createdAt: formatObservabilityTimestamp(block.createdAt),
      issueLabel: block.blockingIssueCodes.length > 0
        ? block.blockingIssueCodes.join(' / ')
        : block.issueCodes.join(' / ') || 'UNKNOWN',
    })),
    stageDetail: [
      { label: '阶段运行', value: `${stagePerformance.stageRuns} 次（完成 ${stagePerformance.finishedStageRuns}，活跃 ${stagePerformance.activeStageRuns}）` },
      { label: '阶段总耗时', value: formatObservabilityDuration(stagePerformance.totalStageDurationMs) },
      { label: '阶段平均 / 最长', value: `${formatObservabilityDuration(stagePerformance.avgStageDurationMs)} / ${formatObservabilityDuration(stagePerformance.maxStageDurationMs)}` },
      { label: '排队平均 / 最长', value: `${formatObservabilityDuration(stagePerformance.avgQueueWaitMs)} / ${formatObservabilityDuration(stagePerformance.maxQueueWaitMs)}` },
      { label: '最近完成', value: formatObservabilityTimestamp(stagePerformance.lastCompletedAt) },
      { label: '事件扫描', value: `${stagePerformance.eventsScanned} / ${stagePerformance.eventsTotal}${stagePerformance.eventsTruncated ? '（已达上限，截断）' : ''}` },
    ],
    recentStageRows: stagePerformance.recentStages.map((stage) => ({
      key: stage.runId,
      stageKey: stage.stageKey,
      revision: `r${stage.stageRevision}`,
      status: stage.status,
      statusLabel: stageStatusLabel(stage.status),
      queueWait: formatObservabilityDuration(stage.queueWaitMs),
      duration: formatObservabilityDuration(stage.durationMs),
      tokens: formatObservabilityNumber(stage.tokenTotal),
    })),
    cacheCards: [
      {
        label: '素材缓存',
        value: `命中 ${cache.assetCachedHits} · 生成 ${cache.assetGeneratedCount}`,
        hint: `命中率 ${assetHitRate} · ${cache.assetEvents} 次素材事件`,
      },
      {
        label: '渲染输出',
        value: `${cache.renderOutputCount} 个 · ${formatObservabilityBytes(cache.renderOutputBytes)}`,
        hint: `新建 ${cache.renderCreatedEvents} 次 · 复用 ${cache.renderReusedEvents} 次 · 复用率 ${renderReuseRate}`,
      },
      {
        label: '预算与费用',
        value: `${costs.entryCount} 条费用记录`,
        hint: costs.primaryCurrency ? `主币种 ${costs.primaryCurrency}，未知费用不会按 0 处理` : '尚无币种记录',
      },
    ],
    tokenRows,
    tokenNote: tokens.note,
    costRows,
    costEmptyText: '当前范围暂无费用记录。费用保护仍会阻止未知价格与超预算付费调用。',
    operationRows,
    storageRows: storage.roots.map((root) => ({
      key: root.key,
      label: STORAGE_ROOT_LABELS[root.key] ?? root.key,
      bytes: root.exists ? formatObservabilityBytes(root.bytes) : '未创建',
      files: root.exists ? `${formatObservabilityNumber(root.files)} 个文件` : '—',
      truncated: root.truncated,
    })),
    storageTruncated: storage.truncated,
    commercializationRows,
    telemetryLabel: '仅本机聚合 · 默认不外发遥测',
    telemetryNote: diagnostics.telemetry.note,
    privacyNote: diagnostics.privacy.note,
    environmentRows,
    limitsNote: `事件扫描上限 ${diagnostics.limits.maxEventsScanned} · 磁盘扫描上限 ${diagnostics.limits.maxDiskScanEntries} 项 · 所有统计均为本地真实读数`,
    copyText,
  }
}
