import type {
  OpenMontageArtifactRecord,
  OpenMontagePipelineStage,
  OpenMontageProjectEvent,
  OpenMontageProjectRecord,
  OpenMontageSnapshot,
  OpenMontageSnapshotFrame,
  OpenMontageStageRecord,
} from '../hostClient'
import { redactForDisplay, redactSensitiveText, stringifyRedacted } from './openmontageRedaction'

export type TimelineTone = 'neutral' | 'active' | 'warning' | 'danger' | 'success'

const STAGE_LABELS: Record<string, string> = {
  research: '研究简报',
  proposal: '创意方案',
  script: '剧本',
  scene_plan: '分镜规划',
  assets: '素材生成',
  edit: '剪辑计划',
  compose: '合成渲染',
  publish: '发布交付',
}

const STAGE_STATUS_LABELS: Record<string, string> = {
  pending: '未开始',
  queued: '排队中',
  running: '执行中',
  awaiting_approval: '等待审批',
  approved: '已批准',
  succeeded: '已完成',
  failed: '失败',
  stale: '已失效',
  paused: '已暂停',
  cancelled: '已取消',
}

const EVENT_LABELS: Record<string, string> = {
  'project.created': '项目已创建',
  'project.updated': '项目配置已更新',
  'project.paused': '项目已暂停',
  'project.cancelled': '项目已取消',
  'stage.queued': '阶段排队',
  'stage.started': '阶段开始执行',
  'stage.paused': '阶段已暂停',
  'stage.resumed': '阶段已恢复',
  'stage.requeued': '阶段重新排队',
  'stage.completed': '阶段已完成',
  'stage.awaiting_approval': '阶段等待审批',
  'stage.needs_reconciliation': '阶段需要人工对账',
  'stage.failed': '阶段执行失败',
  'stage.cancelled': '阶段已取消',
  'research.generated': '研究简报已生成',
  'research.updated': '研究简报已更新',
  'proposal.generated': '创意方案已生成',
  'proposal.updated': '创意方案已更新',
  'proposal.approved': '创意方案已批准',
  'script.generated': '剧本已生成',
  'script.updated': '剧本已更新',
  'script.approved': '剧本已批准',
  'script.rejected': '剧本已拒绝',
  'scene_plan.generated': '分镜规划已生成',
  'scene_plan.updated': '分镜规划已更新',
  'scene_plan.approved': '分镜规划已批准',
  'scene_plan.rejected': '分镜规划已拒绝',
  'assets.generated': '素材清单已生成',
  'assets.approved': '素材清单已批准',
  'assets.rejected': '素材清单已拒绝',
  'assets.failed': '素材生成失败',
  'edit.generated': '剪辑计划已生成',
  'edit.approved': '剪辑计划已批准',
  'edit.rejected': '剪辑计划已拒绝',
  'compose.approved': '合成渲染已批准',
  'compose.rejected': '合成渲染已拒绝',
  'compose.render_failed': '合成渲染失败',
  'checkpoint.synced': '检查点已同步',
  'bridge.tool.started': '工具开始执行',
}

const CONTROL_PROJECT_STATUSES_RUN = new Set(['draft', 'failed', 'cancelled'])
const LEGAL_RUN_STAGE_STATUSES = new Set(['pending', 'approved', 'failed', 'paused', 'cancelled'])

export const MAX_TIMELINE_EVENTS = 500

export function stageLabel(stageKey: string): string {
  return STAGE_LABELS[stageKey] ?? stageKey
}

export function stageStatusLabel(status: string): string {
  return STAGE_STATUS_LABELS[status] ?? (status || '未知')
}

export function stageStatusTone(status: string): TimelineTone {
  if (status === 'failed') return 'danger'
  if (status === 'running' || status === 'queued') return 'active'
  if (status === 'awaiting_approval' || status === 'paused' || status === 'stale') return 'warning'
  if (status === 'approved' || status === 'succeeded') return 'success'
  return 'neutral'
}

export function projectStatusLabel(status: OpenMontageProjectRecord['status']): string {
  const labels: Record<OpenMontageProjectRecord['status'], string> = {
    draft: '草稿',
    queued: '排队中',
    running: '执行中',
    awaiting_approval: '待审批',
    paused: '已暂停',
    needs_reconciliation: '待对账',
    failed: '失败',
    cancelling: '取消中',
    cancelled: '已取消',
    succeeded: '已完成',
  }
  return labels[status] ?? status
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function latestStageRecords(stages: OpenMontageStageRecord[]): Map<string, OpenMontageStageRecord> {
  const latest = new Map<string, OpenMontageStageRecord>()
  for (const stage of stages) {
    const existing = latest.get(stage.stageKey)
    if (
      !existing
      || stage.stageRevision > existing.stageRevision
      || (stage.stageRevision === existing.stageRevision && stage.updatedAt > existing.updatedAt)
    ) {
      latest.set(stage.stageKey, stage)
    }
  }
  return latest
}

export interface TimelineStageView {
  key: string
  label: string
  expected: boolean
  latest: OpenMontageStageRecord | null
  status: string
  statusLabel: string
  tone: TimelineTone
  stageRevision: number | null
  attempt: number
  taskId: string | null
  errorCode: string | null
  updatedAt: string | null
  historyCount: number
  isCurrent: boolean
  artifacts: OpenMontageArtifactRecord[]
  latestArtifact: OpenMontageArtifactRecord | null
}

export function buildTimelineStages(
  snapshot: OpenMontageSnapshot,
  pipelineStages: OpenMontagePipelineStage[] = [],
): TimelineStageView[] {
  const latestByKey = latestStageRecords(snapshot.stages)
  const order: string[] = []
  const expectedKeys = new Set<string>()
  for (const manifestStage of pipelineStages ?? []) {
    const key = typeof manifestStage?.name === 'string' ? manifestStage.name.trim() : ''
    if (!key || expectedKeys.has(key)) continue
    expectedKeys.add(key)
    order.push(key)
  }
  for (const stage of snapshot.stages) {
    if (!order.includes(stage.stageKey)) order.push(stage.stageKey)
  }

  const historyCounts = new Map<string, number>()
  for (const stage of snapshot.stages) {
    historyCounts.set(stage.stageKey, (historyCounts.get(stage.stageKey) ?? 0) + 1)
  }
  const artifactsByStage = new Map<string, OpenMontageArtifactRecord[]>()
  for (const artifact of snapshot.artifacts) {
    const list = artifactsByStage.get(artifact.stageKey) ?? []
    list.push(artifact)
    artifactsByStage.set(artifact.stageKey, list)
  }
  for (const list of artifactsByStage.values()) {
    list.sort((a, b) => {
      if (b.artifactRevision !== a.artifactRevision) return b.artifactRevision - a.artifactRevision
      return b.createdAt.localeCompare(a.createdAt)
    })
  }

  return order.map((key) => {
    const latest = latestByKey.get(key) ?? null
    const status = latest?.status ?? 'pending'
    const artifacts = artifactsByStage.get(key) ?? []
    return {
      key,
      label: stageLabel(key),
      expected: expectedKeys.has(key),
      latest,
      status,
      statusLabel: stageStatusLabel(status),
      tone: stageStatusTone(status),
      stageRevision: latest?.stageRevision ?? null,
      attempt: latest?.attempt ?? 0,
      taskId: latest?.taskId ?? null,
      errorCode: latest?.errorCode ?? null,
      updatedAt: latest?.updatedAt ?? null,
      historyCount: historyCounts.get(key) ?? 0,
      isCurrent: snapshot.project.currentStage === key,
      artifacts,
      latestArtifact: artifacts[0] ?? null,
    }
  })
}

export interface AssetProgressItem {
  assetId: string
  sceneId: string
  status: 'generated' | 'cached' | 'unknown'
  statusLabel: string
  sourceTool: string
  resolvedProvider: string
  cached: boolean | null
  costUsd: number | null
  path: string | null
  sha256: string | null
}

export interface DeferredAssetItem {
  sceneId: string
  type: string
  description: string
  tool: string
  provider: string
  source: string
  reason: string
}

export interface AssetProgressSummary {
  artifactId: string
  artifactRevision: number
  createdAt: string
  totalTasks: number | null
  completedCount: number
  generatedCount: number | null
  cachedHits: number | null
  generatedAssetIds: string[]
  cachedAssetIds: string[]
  hasRealCounts: boolean
  items: AssetProgressItem[]
  deferred: DeferredAssetItem[]
}

export function buildAssetProgress(snapshot: OpenMontageSnapshot): AssetProgressSummary | null {
  const manifests = snapshot.artifacts
    .filter((artifact) => artifact.type === 'asset_manifest')
    .sort((a, b) => {
      if (b.artifactRevision !== a.artifactRevision) return b.artifactRevision - a.artifactRevision
      return b.createdAt.localeCompare(a.createdAt)
    })
  const artifact = manifests[0]
  if (!artifact) return null
  const meta = asRecord(artifact.metadata)
  const details = asRecord(meta.assetDetails)
  const hashes = asRecord(meta.assetHashes)
  const generatedAssetIds = asStringArray(meta.generatedAssetIds)
  const cachedAssetIds = asStringArray(meta.cachedAssetIds)
  const assetIds: string[] = []
  for (const id of [...generatedAssetIds, ...cachedAssetIds, ...Object.keys(details), ...Object.keys(hashes)]) {
    if (id && !assetIds.includes(id)) assetIds.push(id)
  }
  const items: AssetProgressItem[] = assetIds.map((assetId) => {
    const detail = asRecord(details[assetId])
    const hash = asRecord(hashes[assetId])
    const cachedValue = typeof detail.cached === 'boolean' ? detail.cached : null
    const status: AssetProgressItem['status'] = generatedAssetIds.includes(assetId)
      ? 'generated'
      : cachedAssetIds.includes(assetId)
        ? 'cached'
        : cachedValue === true
          ? 'cached'
          : cachedValue === false
            ? 'generated'
            : 'unknown'
    return {
      assetId,
      sceneId: asString(detail.sceneId),
      status,
      statusLabel: status === 'generated' ? '新生成' : status === 'cached' ? '缓存复用' : '已记录',
      sourceTool: asString(detail.sourceTool) || asString(detail.requestedTool),
      resolvedProvider: asString(detail.resolvedProvider) || asString(detail.requestedProvider),
      cached: cachedValue,
      costUsd: asNumber(detail.costUsd),
      path: asString(hash.path) || null,
      sha256: asString(hash.sha256) || null,
    }
  })
  const totalTasks = asNumber(meta.totalTasks)
  const generatedItemCount = items.filter((item) => item.status === 'generated').length
  const cachedItemCount = items.filter((item) => item.status === 'cached').length
  const generatedCount = asNumber(meta.generatedCount)
    ?? (generatedAssetIds.length > 0
      ? generatedAssetIds.length
      : generatedItemCount > 0 ? generatedItemCount : null)
  const cachedHits = asNumber(meta.cachedHits)
    ?? (cachedAssetIds.length > 0
      ? cachedAssetIds.length
      : cachedItemCount > 0 ? cachedItemCount : null)
  const deferredRaw = Array.isArray(meta.deferredAssets) ? meta.deferredAssets : []
  const deferred: DeferredAssetItem[] = deferredRaw.filter(isRecord).map((item) => ({
    sceneId: asString(item.scene_id),
    type: asString(item.type),
    description: asString(item.description),
    tool: asString(item.tool),
    provider: asString(item.provider),
    source: asString(item.source),
    reason: asString(item.reason),
  }))
  return {
    artifactId: artifact.id,
    artifactRevision: artifact.artifactRevision,
    createdAt: artifact.createdAt,
    totalTasks,
    completedCount: items.length,
    generatedCount,
    cachedHits,
    generatedAssetIds,
    cachedAssetIds,
    hasRealCounts: totalTasks !== null,
    items,
    deferred,
  }
}

export interface AssetFailureItem {
  assetId: string
  toolName: string
  code: string
  message: string
}

export function extractAssetFailures(events: OpenMontageProjectEvent[]): AssetFailureItem[] {
  const failuresEvent = [...events]
    .filter((event) => event.eventType === 'assets.failed')
    .sort((a, b) => b.seq - a.seq)[0]
  if (!failuresEvent) return []
  const raw = Array.isArray(failuresEvent.payload?.failedAssets) ? failuresEvent.payload.failedAssets : []
  return raw.filter(isRecord).map((item) => ({
    assetId: asString(item.assetId),
    toolName: asString(item.toolName),
    code: asString(item.code),
    message: redactSensitiveText(asString(item.message)),
  }))
}

export interface RetryTarget {
  stageKey: string
  stageRevision: number
  status: string
  label: string
}

export interface ControlActionState {
  enabled: boolean
  reason: string | null
}

export interface ProjectControlState {
  run: ControlActionState
  pause: ControlActionState
  resume: ControlActionState
  cancel: ControlActionState
  retry: ControlActionState & { target: RetryTarget | null }
}

export function findRetryableStage(snapshot: OpenMontageSnapshot): RetryTarget | null {
  const failed = [...latestStageRecords(snapshot.stages).values()]
    .filter((stage) => stage.status === 'failed')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const stage = failed[0]
  if (!stage) return null
  return {
    stageKey: stage.stageKey,
    stageRevision: stage.stageRevision,
    status: stage.status,
    label: stageLabel(stage.stageKey),
  }
}

export function getProjectControlState(snapshot: OpenMontageSnapshot): ProjectControlState {
  const project = snapshot.project
  const status = project.status
  const latestStages = [...latestStageRecords(snapshot.stages).values()]
  const retryTarget = findRetryableStage(snapshot)
  const disabled = (reason: string): ControlActionState => ({ enabled: false, reason })

  const archived = Boolean(project.archivedAt)

  let run: ControlActionState
  if (archived) run = disabled('项目已归档，不能执行阶段')
  else if (status === 'awaiting_approval') run = disabled('当前阶段等待人工审批，批准后才能继续执行')
  else if (status === 'succeeded') run = disabled('项目已完成，不能继续执行')
  else if (status === 'queued' || status === 'running' || status === 'cancelling') {
    run = disabled(`项目状态「${projectStatusLabel(status)}」正在执行或取消中`)
  } else if (status === 'paused') run = disabled('项目已暂停，请使用「继续」恢复执行')
  else if (status === 'needs_reconciliation') run = disabled('远端状态需要人工对账，暂不能直接执行')
  else if (!CONTROL_PROJECT_STATUSES_RUN.has(status)) run = disabled(`项目状态「${projectStatusLabel(status)}」不能执行`)
  else if (snapshot.stages.length === 0) run = disabled('尚无阶段记录，请先生成研究简报或创意方案')
  else if (!latestStages.some((stage) => LEGAL_RUN_STAGE_STATUSES.has(stage.status))) {
    run = disabled('当前没有可执行的合法阶段')
  } else run = { enabled: true, reason: null }

  let pause: ControlActionState
  if (archived) pause = disabled('项目已归档，不能暂停')
  else if (status === 'paused') pause = disabled('项目已暂停')
  else if (status === 'queued' || status === 'running') pause = { enabled: true, reason: null }
  else pause = disabled('仅排队中或执行中的项目可以暂停')

  let resume: ControlActionState
  if (archived) resume = disabled('项目已归档，不能恢复')
  else if (status === 'awaiting_approval') resume = disabled('当前阶段等待人工审批，不能直接恢复执行')
  else if (status === 'queued' || status === 'running') resume = disabled('项目已在执行中')
  else if (status !== 'paused' && status !== 'needs_reconciliation') resume = disabled('仅已暂停或待对账的项目可以恢复')
  else if (snapshot.activeRun) resume = disabled('存在未对账的活跃运行，远端状态未知，暂不能恢复')
  else if (!latestStages.some((stage) => stage.status === 'paused')) resume = disabled('没有可恢复的暂停阶段')
  else resume = { enabled: true, reason: null }

  let cancel: ControlActionState
  if (archived) cancel = disabled('项目已归档，不能取消')
  else if (status === 'succeeded') cancel = disabled('项目已完成，不能取消')
  else if (status === 'cancelled') cancel = disabled('项目已取消')
  else if (status === 'cancelling') cancel = disabled('项目正在取消中，请等待队列与费用对账完成')
  else cancel = { enabled: true, reason: null }

  let retry: ControlActionState & { target: RetryTarget | null }
  if (archived) retry = { enabled: false, reason: '项目已归档，不能重试', target: retryTarget }
  else if (status === 'awaiting_approval') retry = { enabled: false, reason: '等待审批的项目不能直接重试执行', target: retryTarget }
  else if (status === 'succeeded') retry = { enabled: false, reason: '项目已完成，不能重试', target: retryTarget }
  else if (status === 'queued' || status === 'running' || status === 'cancelling') {
    retry = { enabled: false, reason: `项目状态「${projectStatusLabel(status)}」正在执行或取消中`, target: retryTarget }
  } else if (status === 'needs_reconciliation') {
    retry = { enabled: false, reason: '远端状态需要人工对账，暂不能重试', target: retryTarget }
  } else if (snapshot.activeRun) retry = { enabled: false, reason: '存在活跃运行，暂不能重试', target: retryTarget }
  else if (!retryTarget) retry = { enabled: false, reason: '没有可重试的失败阶段', target: null }
  else retry = { enabled: true, reason: null, target: retryTarget }

  return { run, pause, resume, cancel, retry }
}

export interface RuntimeAlertView {
  key: string
  tone: 'info' | 'warning' | 'danger'
  title: string
  lines: string[]
  copyText: string | null
}

function describeActiveRun(snapshot: OpenMontageSnapshot): string | null {
  const run = snapshot.activeRun
  if (!run) return null
  const parts = [
    `活跃运行 ${run.runId}`,
    `阶段 ${stageLabel(run.stageKey)} r${run.stageRevision}`,
    run.remoteRef ? `远端任务 ${run.remoteRef}` : '暂无远端任务号',
  ]
  if (run.leaseExpiresAt) parts.push(`租约到期 ${run.leaseExpiresAt}`)
  return redactSensitiveText(parts.join(' · '))
}

export function buildRuntimeAlerts(snapshot: OpenMontageSnapshot): RuntimeAlertView[] {
  const alerts: RuntimeAlertView[] = []
  const status = snapshot.project.status
  const activeRunLine = describeActiveRun(snapshot)
  const unknownCosts = snapshot.costs.filter((cost) => cost.status === 'unknown')
  const unknownCostLine = unknownCosts.length > 0
    ? `存在 ${unknownCosts.length} 项状态未知的费用记录：${unknownCosts
      .slice(0, 5)
      .map((cost) => `${cost.operationId}（${cost.provider}）`)
      .join('、')}${unknownCosts.length > 5 ? ' 等' : ''}`
    : null

  if (status === 'cancelling') {
    const lines = [
      '取消请求已受理，正在等待队列与远端任务确认；取消完成前不会推进下游阶段，也不会视为已完成对账。',
      ...(activeRunLine ? [activeRunLine] : []),
      ...(unknownCostLine ? [unknownCostLine] : []),
    ]
    alerts.push({
      key: 'cancelling',
      tone: 'warning',
      title: '项目正在取消中',
      lines,
      copyText: [`项目正在取消中`, ...lines].map(redactSensitiveText).join('\n'),
    })
  } else if (status === 'needs_reconciliation') {
    const lines = [
      '项目被标记为远端状态未知，需要人工对账；请核对远端任务、阶段检查点与费用记录，不要重复提交同一远端任务。',
      activeRunLine ?? '当前快照没有活跃运行记录，但项目仍处于待对账状态；恢复前请核对阶段与费用记录。',
      ...(unknownCostLine ? [unknownCostLine] : []),
    ]
    alerts.push({
      key: 'needs_reconciliation',
      tone: 'danger',
      title: '远端任务状态未知，需要人工对账',
      lines,
      copyText: ['远端任务状态未知，需要人工对账', ...lines].map(redactSensitiveText).join('\n'),
    })
  } else if (activeRunLine) {
    alerts.push({
      key: 'active-run',
      tone: 'info',
      title: '存在活跃运行',
      lines: [
        activeRunLine,
        '运行期间项目保持锁定，请等待阶段完成、暂停或取消后再执行下一步操作。',
      ],
      copyText: ['存在活跃运行', activeRunLine].map(redactSensitiveText).join('\n'),
    })
  }

  if (unknownCostLine && status !== 'cancelling' && status !== 'needs_reconciliation') {
    alerts.push({
      key: 'unknown-costs',
      tone: 'warning',
      title: '存在未对账的未知费用',
      lines: [unknownCostLine, '未知费用不会按 $0 计入预算；取消或重试前请先在 Host 核对远端任务与费用状态。'],
      copyText: ['存在未对账的未知费用', unknownCostLine].map(redactSensitiveText).join('\n'),
    })
  }
  return alerts
}

export function timelineEventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? eventType
}

export function timelineEventTone(eventType: string): TimelineTone {
  if (
    eventType.endsWith('.failed')
    || eventType.endsWith('.rejected')
    || eventType === 'stage.needs_reconciliation'
  ) return 'danger'
  if (
    eventType.endsWith('.approved')
    || eventType === 'stage.completed'
    || eventType.endsWith('.generated')
  ) return 'success'
  if (eventType === 'stage.paused' || eventType === 'stage.cancelled' || eventType === 'stage.awaiting_approval') return 'warning'
  if (eventType === 'stage.started' || eventType === 'stage.queued' || eventType === 'stage.resumed' || eventType === 'stage.requeued') return 'active'
  return 'neutral'
}

export function mergeTimelineEvent(
  events: OpenMontageProjectEvent[],
  event: OpenMontageProjectEvent,
  max = MAX_TIMELINE_EVENTS,
): OpenMontageProjectEvent[] {
  if (events.some((item) => item.seq === event.seq)) return events
  const next = [...events, event].sort((a, b) => a.seq - b.seq)
  return next.length > max ? next.slice(next.length - max) : next
}

export function summarizeTimelineEvent(event: OpenMontageProjectEvent): string {
  const payload = asRecord(event.payload)
  const parts: string[] = []
  const stageKey = asString(payload.stageKey)
  if (stageKey) parts.push(`阶段 ${stageLabel(stageKey)}`)
  if (typeof payload.stageRevision === 'number') parts.push(`r${payload.stageRevision}`)
  const message = asString(payload.message)
  const reason = asString(payload.reason)
  const errorCode = asString(payload.errorCode)
  if (message) parts.push(redactSensitiveText(message).slice(0, 140))
  else if (reason) parts.push(redactSensitiveText(reason).slice(0, 140))
  else if (errorCode) parts.push(errorCode)
  if (typeof payload.revision === 'number') parts.push(`项目修订 r${payload.revision}`)
  if (typeof payload.assetCount === 'number') parts.push(`素材 ${payload.assetCount} 项`)
  if (Array.isArray(payload.changedFields) && payload.changedFields.length > 0) {
    parts.push(`字段 ${payload.changedFields.filter((item): item is string => typeof item === 'string').join(', ')}`)
  }
  return parts.join(' · ')
}

export function formatTimelineEventCopy(event: OpenMontageProjectEvent): string {
  const summary = summarizeTimelineEvent(event)
  const lines = [
    `#${event.seq} ${event.createdAt} ${event.eventType}（${timelineEventLabel(event.eventType)}）`,
    ...(summary ? [summary] : []),
    stringifyRedacted(event.payload),
  ]
  return redactSensitiveText(lines.join('\n'))
}

export function extractTimelineEventError(event: OpenMontageProjectEvent): string | null {
  const payload = asRecord(event.payload)
  const isFailure = event.eventType.endsWith('.failed') || event.eventType === 'stage.needs_reconciliation'
  if (!isFailure) return null
  const message = asString(payload.message)
  const reason = asString(payload.reason)
  const code = asString(payload.errorCode)
  const parts = [code, message || reason].filter(Boolean)
  if (parts.length === 0) return null
  return redactSensitiveText(parts.join('：'))
}

export interface StageFailureInfo {
  code: string | null
  message: string
  copyText: string
}

export function buildStageFailureInfo(
  stage: TimelineStageView,
  events: OpenMontageProjectEvent[],
): StageFailureInfo | null {
  if (!stage.errorCode && stage.status !== 'failed' && stage.status !== 'stale') return null
  const relevant = [...events]
    .filter((event) => {
      if (event.eventType !== 'stage.failed' && event.eventType !== 'stage.needs_reconciliation') return false
      const payload = asRecord(event.payload)
      if (asString(payload.stageKey) && asString(payload.stageKey) !== stage.key) return false
      if (typeof payload.stageRevision === 'number' && stage.stageRevision !== null && payload.stageRevision !== stage.stageRevision) return false
      return true
    })
    .sort((a, b) => b.seq - a.seq)
  const event = relevant[0]
  const payload = event ? asRecord(event.payload) : {}
  const code: string | null = stage.errorCode ?? (asString(payload.errorCode) || null)
  const message = redactSensitiveText(asString(payload.message) || asString(payload.reason))
  const lines = [
    `阶段 ${stage.label}（${stage.key}）${stage.stageRevision !== null ? ` r${stage.stageRevision}` : ''}`,
    `状态：${stage.statusLabel}`,
    ...(code ? [`错误码：${code}`] : []),
    ...(message ? [`错误信息：${message}`] : []),
  ]
  return { code, message, copyText: redactSensitiveText(lines.join('\n')) }
}

export function buildStageErrorCopyText(stage: TimelineStageView, events: OpenMontageProjectEvent[]): string | null {
  return buildStageFailureInfo(stage, events)?.copyText ?? null
}

export function formatAssetFailureCopyText(failure: AssetFailureItem): string {
  const lines = [
    `素材失败：${failure.assetId || '未知资产'}${failure.toolName ? ` · 工具 ${failure.toolName}` : ''}`,
    ...(failure.code ? [`错误码：${failure.code}`] : []),
    ...(failure.message ? [`错误信息：${failure.message}`] : []),
  ]
  return redactSensitiveText(lines.join('\n'))
}

export function formatErrorCopyText(info: {
  title: string
  code?: string | null
  message: string
  hint?: string | null
}): string {
  const lines = [
    `[${info.title}]${info.code ? ` ${info.code}` : ''}`,
    info.message,
    ...(info.hint ? [info.hint] : []),
  ]
  return redactSensitiveText(lines.join('\n'))
}

export function snapshotFromFrame(frame: OpenMontageSnapshotFrame): OpenMontageSnapshot {
  const { cursor: _cursor, resumedFrom: _resumedFrom, ...snapshot } = frame
  return snapshot
}

export type TimelineConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'deleted' | 'error'

export function timelineConnectionLabel(status: TimelineConnectionStatus, attempt = 0): string {
  if (status === 'live') return '实时事件流已连接'
  if (status === 'connecting') return '正在连接实时事件流…'
  if (status === 'offline') return '网络已断开，等待恢复'
  if (status === 'deleted') return '项目不存在或已被删除'
  if (status === 'error') return '实时事件流连接失败'
  return attempt > 0 ? `事件流已断开，正在第 ${attempt} 次重连…` : '事件流已断开，正在重连…'
}

export function timelineConnectionTone(status: TimelineConnectionStatus): TimelineTone {
  if (status === 'live') return 'success'
  if (status === 'connecting' || status === 'reconnecting' || status === 'offline') return 'warning'
  return 'danger'
}

export function resetReasonLabel(reason: string): string {
  if (reason === 'cursor_out_of_range') return '事件游标超出 Host 范围，已按最新快照重置事件流。'
  if (reason === 'cursor_before_retention') return '部分历史事件已超过 Host 保留范围，已按最新快照重置事件流。'
  if (reason === 'project_deleted') return '项目已被删除，实时事件流已关闭。'
  return `事件流已重置（${redactSensitiveText(reason)}），已加载最新快照。`
}

export function prettyRedactedPayload(payload: unknown): string {
  return redactSensitiveText(JSON.stringify(redactForDisplay(payload), null, 2))
}
