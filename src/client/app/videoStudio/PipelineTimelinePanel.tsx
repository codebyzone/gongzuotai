import {
  ArrowClockwise,
  Check,
  Copy,
  Pause,
  Play,
  Stop,
  WarningCircle,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  cancelOpenMontageProject,
  getOpenMontageProject,
  HostError,
  pauseOpenMontageProject,
  resumeOpenMontageProject,
  retryOpenMontageProject,
  runOpenMontageProject,
  streamOpenMontageProjectEvents,
  type OpenMontagePipelineStage,
  type OpenMontageProjectEvent,
  type OpenMontageSnapshot,
  type OpenMontageSnapshotFrame,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import {
  buildAssetProgress,
  buildRuntimeAlerts,
  buildStageFailureInfo,
  buildTimelineStages,
  extractAssetFailures,
  formatAssetFailureCopyText,
  formatErrorCopyText,
  formatTimelineEventCopy,
  getProjectControlState,
  mergeTimelineEvent,
  prettyRedactedPayload,
  projectStatusLabel,
  resetReasonLabel,
  snapshotFromFrame,
  stageLabel,
  summarizeTimelineEvent,
  timelineConnectionLabel,
  timelineConnectionTone,
  timelineEventLabel,
  timelineEventTone,
  type ControlActionState,
  type RetryTarget,
  type TimelineConnectionStatus,
} from './pipelineTimelineModel'
import {
  IdempotencyKeyCache,
  describeOpenMontageError,
  stableStringify,
  type OpenMontageErrorInfo,
} from './projectReviewModel'
import { redactSensitiveText } from './openmontageRedaction'
import pipelineTimelineStyles from './pipelineTimeline.css?raw'

type ControlAction = 'run' | 'pause' | 'resume' | 'cancel' | 'retry'

interface ConnectionState {
  status: TimelineConnectionStatus
  attempt: number
  detail: string | null
}

export interface PipelineTimelinePanelProps {
  snapshot: OpenMontageSnapshot
  pipelineStages?: OpenMontagePipelineStage[]
  onSnapshotChange: (snapshot: OpenMontageSnapshot) => void
  onRefreshProject: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}

export interface PipelineTimelineViewProps {
  snapshot: OpenMontageSnapshot
  pipelineStages?: OpenMontagePipelineStage[]
  connection: ConnectionState
  events: OpenMontageProjectEvent[]
  resetNote: string | null
  syncNotice: string | null
  controlBusy: ControlAction | null
  controlNotice: string | null
  controlError: OpenMontageErrorInfo | null
  onControl: (action: ControlAction) => void
  onReconnect: () => void
  onRefreshProject: () => void
  onToast: (message: string, tone?: ToastState['tone']) => void
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const safe = redactSensitiveText(text)
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(safe)
      return true
    } catch {
      // fall through to legacy copy
    }
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = safe
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  try {
    textarea.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}

function CopyButton({
  text,
  label = '复制',
  onToast,
  className,
}: {
  text: string
  label?: string
  onToast?: (message: string, tone?: ToastState['tone']) => void
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])
  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text)
    if (!ok) {
      onToast?.('复制失败，请手动选择文本复制。', 'warning')
      return
    }
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1800)
    onToast?.('已复制到剪贴板（敏感信息已脱敏）。', 'success')
  }
  return (
    <button
      type="button"
      className={`pa-timeline__copy ${className ?? ''}`.trim()}
      onClick={() => void handleCopy()}
      aria-label={copied ? '已复制' : label}
    >
      {copied ? <Check aria-hidden="true" size={15} /> : <Copy aria-hidden="true" size={15} />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  )
}

function controlActionLabel(action: ControlAction): string {
  if (action === 'run') return '执行下一阶段'
  if (action === 'pause') return '暂停'
  if (action === 'resume') return '继续'
  if (action === 'cancel') return '取消项目'
  return '重试失败阶段'
}

function controlReadyHint(action: ControlAction, snapshot: OpenMontageSnapshot, retryTarget: RetryTarget | null): string {
  if (action === 'run') return '按流水线顺序执行下一个合法阶段'
  if (action === 'pause') return '请求暂停当前排队或执行中的阶段'
  if (action === 'resume') return '从暂停的阶段继续排队执行'
  if (action === 'cancel') return '请求取消项目并核对费用状态'
  return retryTarget ? `重新排队失败阶段「${retryTarget.label}」r${retryTarget.stageRevision}` : '没有可重试的失败阶段'
}

function retryableTargetLabel(target: RetryTarget | null): string {
  return target ? `阶段「${target.label}」r${target.stageRevision}` : '无失败阶段'
}

function actionIcon(action: ControlAction) {
  if (action === 'run') return <Play aria-hidden="true" size={17} />
  if (action === 'pause') return <Pause aria-hidden="true" size={17} />
  if (action === 'resume') return <Play aria-hidden="true" size={17} />
  if (action === 'cancel') return <Stop aria-hidden="true" size={17} />
  return <ArrowClockwise aria-hidden="true" size={17} />
}

export function PipelineTimelineView({
  snapshot,
  pipelineStages = [],
  connection,
  events,
  resetNote,
  syncNotice,
  controlBusy,
  controlNotice,
  controlError,
  onControl,
  onReconnect,
  onRefreshProject,
  onToast,
}: PipelineTimelineViewProps) {
  const timelineStages = useMemo(
    () => buildTimelineStages(snapshot, pipelineStages),
    [snapshot, pipelineStages],
  )
  const assetProgress = useMemo(() => buildAssetProgress(snapshot), [snapshot])
  const assetFailures = useMemo(() => extractAssetFailures(events), [events])
  const alerts = useMemo(() => buildRuntimeAlerts(snapshot), [snapshot])
  const controlState = useMemo(() => getProjectControlState(snapshot), [snapshot])
  const orderedEvents = useMemo(() => [...events].sort((a, b) => b.seq - a.seq), [events])

  const actionOrder: ControlAction[] = ['run', 'pause', 'resume', 'cancel', 'retry']
  const stateOf = (action: ControlAction): ControlActionState => controlState[action]

  return (
    <section className="pa-vstudio__panel pa-timeline" aria-labelledby="pa-timeline-title">
      <style>{pipelineTimelineStyles}</style>
      <header className="pa-timeline__head">
        <div>
          <span className="pa-timeline__eyebrow">PIPELINE TIMELINE · SSE + SNAPSHOT</span>
          <h2 id="pa-timeline-title">流水线时间线与日志</h2>
          <p>阶段顺序来自真实流水线清单与 Host 快照；实时事件通过 SSE 推送，断线后自动按游标重连并回放持久化事件。</p>
        </div>
        <div className="pa-timeline__connection-wrap">
          <span className="pa-timeline__chip" data-tone={timelineConnectionTone(connection.status)}>
            {timelineConnectionLabel(connection.status, connection.attempt)}
          </span>
          {connection.status !== 'deleted' && connection.status !== 'error' && connection.status !== 'live' && (
            <button type="button" className="pa-timeline__btn" onClick={onReconnect}>
              <ArrowClockwise aria-hidden="true" size={16} />立即重连
            </button>
          )}
          {connection.status === 'error' && (
            <button type="button" className="pa-timeline__btn" onClick={onRefreshProject}>
              <ArrowClockwise aria-hidden="true" size={16} />刷新项目
            </button>
          )}
        </div>
      </header>

      {connection.detail && (
        <p className="pa-timeline__connection-detail" role="status">
          <WarningCircle aria-hidden="true" size={16} />{redactSensitiveText(connection.detail)}
        </p>
      )}
      {resetNote && (
        <div className="pa-timeline__banner" role="status" data-tone="warning">{resetNote}</div>
      )}
      {syncNotice && (
        <div className="pa-timeline__banner" role="status" data-tone="warning">{redactSensitiveText(syncNotice)}</div>
      )}

      {alerts.map((alert) => (
        <div
          key={alert.key}
          className="pa-timeline__alert"
          data-tone={alert.tone}
          role={alert.tone === 'danger' ? 'alert' : 'status'}
        >
          <div>
            <strong>{alert.title}</strong>
            <ul>
              {alert.lines.map((line, index) => <li key={index}>{line}</li>)}
            </ul>
          </div>
          {alert.copyText && (
            <CopyButton text={alert.copyText} label="复制状态说明" onToast={onToast} />
          )}
        </div>
      ))}

      <section className="pa-timeline__block" aria-labelledby="pa-timeline-controls-title">
        <div className="pa-timeline__section-head">
          <h3 id="pa-timeline-controls-title">流程控制</h3>
          <span className="pa-timeline__chip" data-tone="neutral">
            项目状态：{projectStatusLabel(snapshot.project.status)}
          </span>
        </div>
        <div className="pa-timeline__control-grid">
          {actionOrder.map((action) => {
            const state = stateOf(action)
            const busy = controlBusy === action
            const disabled = !state.enabled || controlBusy !== null
            const hint = state.enabled
              ? controlReadyHint(action, snapshot, controlState.retry.target)
              : state.reason ?? '当前状态不可用'
            return (
              <div key={action} className="pa-timeline__control" data-action={action}>
                <button
                  type="button"
                  className="pa-timeline__btn pa-timeline__control-btn"
                  data-variant={action === 'cancel' ? 'danger' : action === 'run' || action === 'resume' ? 'primary' : 'default'}
                  disabled={disabled}
                  title={disabled ? hint : undefined}
                  onClick={() => onControl(action)}
                >
                  {actionIcon(action)}
                  <span>{busy ? '请求中…' : controlActionLabel(action)}</span>
                </button>
                <span className="pa-timeline__control-hint">{hint}</span>
                {action === 'retry' && controlState.retry.target && (
                  <span className="pa-timeline__control-hint">目标：{retryableTargetLabel(controlState.retry.target)}</span>
                )}
              </div>
            )
          })}
        </div>
        {controlNotice && (
          <div className="pa-timeline__notice" role="status" data-tone="success">{controlNotice}</div>
        )}
        {controlError && (
          <div className="pa-timeline__alert" role="alert" data-tone="danger">
            <div>
              <strong>{redactSensitiveText(controlError.title)}</strong>
              <p>
                {controlError.code ? `[${controlError.code}] ` : ''}
                {redactSensitiveText(controlError.message)}
              </p>
              {controlError.hint && <p className="pa-timeline__hint">{redactSensitiveText(controlError.hint)}</p>}
            </div>
            <div className="pa-timeline__error-actions">
              <CopyButton
                text={formatErrorCopyText(controlError)}
                label="复制错误"
                onToast={onToast}
              />
              {controlError.requiresRefresh && (
                <button type="button" className="pa-timeline__btn" onClick={onRefreshProject}>
                  <ArrowClockwise aria-hidden="true" size={16} />刷新项目
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="pa-timeline__block" aria-labelledby="pa-timeline-stages-title">
        <div className="pa-timeline__section-head">
          <h3 id="pa-timeline-stages-title">动态阶段顺序</h3>
          <span className="pa-timeline__meta">
            {timelineStages.length} 个阶段 · 最新修订 · 实时游标 #{snapshot.lastEventSeq}
          </span>
        </div>
        {timelineStages.length === 0 ? (
          <p className="pa-timeline__hint">当前流水线清单与 Host 快照都没有阶段信息；生成研究简报或创意方案后会显示阶段时间线。</p>
        ) : (
          <ol className="pa-timeline__stages">
            {timelineStages.map((stage, index) => {
              const failure = buildStageFailureInfo(stage, events)
              return (
                <li
                  key={stage.key}
                  className="pa-timeline__stage"
                  data-tone={stage.tone}
                  data-current={stage.isCurrent ? 'true' : undefined}
                  aria-current={stage.isCurrent ? 'step' : undefined}
                >
                  <div className="pa-timeline__stage-head">
                    <span className="pa-timeline__stage-index" aria-hidden="true">{index + 1}</span>
                    <div className="pa-timeline__stage-title">
                      <strong>{stage.label}</strong>
                      <span className="pa-timeline__mono">{stage.key}</span>
                      {stage.isCurrent && <span className="pa-timeline__tag" data-tone="active">当前阶段</span>}
                      {!stage.expected && <span className="pa-timeline__tag" data-tone="warning">快照追加</span>}
                    </div>
                    <span className="pa-timeline__chip" data-tone={stage.tone}>{stage.statusLabel}</span>
                  </div>
                  <dl className="pa-timeline__facts">
                    <div><dt>最新修订</dt><dd>{stage.stageRevision !== null ? `r${stage.stageRevision}` : '尚无记录'}</dd></div>
                    <div><dt>尝试次数</dt><dd>{stage.attempt}</dd></div>
                    <div><dt>历史记录</dt><dd>{stage.historyCount} 条</dd></div>
                    <div><dt>更新时间</dt><dd>{stage.updatedAt ? formatLocalTime(stage.updatedAt) : '尚无记录'}</dd></div>
                    <div><dt>任务</dt><dd className="pa-timeline__mono">{stage.taskId ?? '—'}</dd></div>
                    <div><dt>最新产物</dt><dd className="pa-timeline__mono">{stage.latestArtifact ? `${stage.latestArtifact.type} r${stage.latestArtifact.artifactRevision}` : '—'}</dd></div>
                  </dl>
                  {stage.latestArtifact && (
                    <p className="pa-timeline__artifact-path">{stage.latestArtifact.relativePath}</p>
                  )}
                  {failure && (
                    <div className="pa-timeline__stage-error">
                      <div>
                        <strong>{failure.code ? `阶段错误 ${failure.code}` : '阶段错误'}</strong>
                        <p>{failure.message || `阶段「${stage.label}」状态为 ${stage.statusLabel}`}</p>
                      </div>
                      <CopyButton text={failure.copyText} label="复制阶段错误" onToast={onToast} />
                    </div>
                  )}
                  {!stage.expected && (
                    <p className="pa-timeline__hint">该阶段来自 Host 快照，但当前流水线清单未列出；仍按真实快照显示。</p>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </section>

      <section className="pa-timeline__block" aria-labelledby="pa-timeline-assets-title">
        <div className="pa-timeline__section-head">
          <h3 id="pa-timeline-assets-title">逐资产进度</h3>
          <span className="pa-timeline__meta">只展示 Host 真实计数，不伪造百分比</span>
        </div>
        {!assetProgress ? (
          <p className="pa-timeline__hint">
            尚未生成真实素材清单（asset_manifest）。当前只显示阶段状态，不显示百分比，也不会估算或伪造资产进度。
          </p>
        ) : (
          <>
            <dl className="pa-timeline__facts">
              <div><dt>资产清单</dt><dd className="pa-timeline__mono">{assetProgress.artifactId} r{assetProgress.artifactRevision}</dd></div>
              <div><dt>任务总数</dt><dd>{assetProgress.totalTasks !== null ? assetProgress.totalTasks : '未提供'}</dd></div>
              <div><dt>已记录资产</dt><dd>{assetProgress.items.length} 项</dd></div>
              <div><dt>新生成</dt><dd>{assetProgress.generatedCount !== null ? assetProgress.generatedCount : '未提供'}</dd></div>
              <div><dt>缓存命中</dt><dd>{assetProgress.cachedHits !== null ? assetProgress.cachedHits : '未提供'}</dd></div>
              <div><dt>生成时间</dt><dd>{formatLocalTime(assetProgress.createdAt)}</dd></div>
            </dl>
            {!assetProgress.hasRealCounts && (
              <p className="pa-timeline__hint">资产清单未提供 totalTasks，仅显示已记录的真实资产项，不推算完成百分比。</p>
            )}
            {assetProgress.items.length > 0 && (
              <ul className="pa-timeline__assets">
                {assetProgress.items.map((item) => (
                  <li key={item.assetId}>
                    <div className="pa-timeline__asset-head">
                      <span className="pa-timeline__mono">{item.assetId}</span>
                      <span className="pa-timeline__tag" data-tone={item.status === 'generated' ? 'success' : item.status === 'cached' ? 'active' : 'neutral'}>
                        {item.statusLabel}
                      </span>
                    </div>
                    <div className="pa-timeline__asset-meta">
                      {item.sceneId && <span>场景 {item.sceneId}</span>}
                      {item.sourceTool && <span>工具 {item.sourceTool}</span>}
                      {item.resolvedProvider && <span>提供方 {item.resolvedProvider}</span>}
                      {item.costUsd !== null && <span>成本 ${item.costUsd.toFixed(4)}</span>}
                    </div>
                    {item.path && <span className="pa-timeline__mono pa-timeline__asset-path">{item.path}</span>}
                    {item.sha256 && <span className="pa-timeline__mono pa-timeline__asset-path">sha256 {item.sha256.slice(0, 20)}…</span>}
                  </li>
                ))}
              </ul>
            )}
            {assetProgress.deferred.length > 0 && (
              <div className="pa-timeline__subblock">
                <h4>延后处理的资产（{assetProgress.deferred.length} 项）</h4>
                <ul className="pa-timeline__deferred">
                  {assetProgress.deferred.map((item, index) => (
                    <li key={`${item.sceneId}:${item.type}:${index}`}>
                      <strong>{item.type || '未分类'}{item.sceneId ? ` · 场景 ${item.sceneId}` : ''}</strong>
                      <span>{item.description || '无描述'}</span>
                      <span>原因：{item.reason || '未说明'}</span>
                      {(item.tool || item.provider) && <span>工具/提供方：{item.tool || '—'} / {item.provider || '—'}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {assetFailures.length > 0 && (
          <div className="pa-timeline__subblock">
            <h4>最近素材失败记录（{assetFailures.length} 项）</h4>
            <ul className="pa-timeline__asset-failures">
              {assetFailures.map((failure, index) => (
                <li key={`${failure.assetId}:${index}`}>
                  <div>
                    <strong className="pa-timeline__mono">{failure.assetId || '未知资产'}</strong>
                    <p>{[failure.toolName, failure.code, failure.message].filter(Boolean).join(' · ') || '未提供失败详情'}</p>
                  </div>
                  <CopyButton text={formatAssetFailureCopyText(failure)} label="复制失败信息" onToast={onToast} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="pa-timeline__block" aria-labelledby="pa-timeline-events-title">
        <div className="pa-timeline__section-head">
          <h3 id="pa-timeline-events-title">实时事件日志</h3>
          <span className="pa-timeline__meta">
            已显示 {orderedEvents.length} 条（最多保留 500 条）· 最新在前 · 载荷与错误已脱敏
          </span>
        </div>
        {orderedEvents.length === 0 ? (
          <p className="pa-timeline__hint">
            {connection.status === 'live'
              ? '事件流已连接，当前项目还没有已持久化事件。'
              : '尚未收到事件；连接成功后会回放 Host 持久化的事件并持续推送新事件。'}
          </p>
        ) : (
          <ul className="pa-timeline__events">
            {orderedEvents.map((event) => {
              const summary = summarizeTimelineEvent(event)
              return (
                <li key={event.seq} className="pa-timeline__event" data-tone={timelineEventTone(event.eventType)}>
                  <div className="pa-timeline__event-head">
                    <span className="pa-timeline__chip" data-tone={timelineEventTone(event.eventType)}>
                      {timelineEventLabel(event.eventType)}
                    </span>
                    <span className="pa-timeline__mono">#{event.seq}</span>
                    <span className="pa-timeline__event-type">{event.eventType}</span>
                    <span className="pa-timeline__event-time">{formatLocalTime(event.createdAt)}</span>
                    <CopyButton
                      text={formatTimelineEventCopy(event)}
                      label="复制事件"
                      onToast={onToast}
                      className="pa-timeline__copy--compact"
                    />
                  </div>
                  {summary && <p className="pa-timeline__event-summary">{summary}</p>}
                  <details className="pa-timeline__payload">
                    <summary>查看脱敏载荷</summary>
                    <pre>{prettyRedactedPayload(event.payload)}</pre>
                  </details>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </section>
  )
}

function isAbortError(cause: unknown): boolean {
  return (cause instanceof DOMException && cause.name === 'AbortError')
    || (cause instanceof Error && cause.name === 'AbortError')
}

export function PipelineTimelinePanel({
  snapshot,
  pipelineStages = [],
  onSnapshotChange,
  onRefreshProject,
  onToast,
}: PipelineTimelinePanelProps) {
  const projectId = snapshot.project.id
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const onSnapshotChangeRef = useRef(onSnapshotChange)
  onSnapshotChangeRef.current = onSnapshotChange
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast
  const onRefreshProjectRef = useRef(onRefreshProject)
  onRefreshProjectRef.current = onRefreshProject
  const reconnectActionRef = useRef<(() => void) | null>(null)

  const [connection, setConnection] = useState<ConnectionState>({ status: 'connecting', attempt: 0, detail: null })
  const [events, setEvents] = useState<OpenMontageProjectEvent[]>([])
  const [resetNote, setResetNote] = useState<string | null>(null)
  const [syncNotice, setSyncNotice] = useState<string | null>(null)
  const [controlBusy, setControlBusy] = useState<ControlAction | null>(null)
  const [controlNotice, setControlNotice] = useState<string | null>(null)
  const [controlError, setControlError] = useState<OpenMontageErrorInfo | null>(null)
  const tracker = useRef(new IdempotencyKeyCache())
  const controlInFlight = useRef(false)

  useEffect(() => {
    tracker.current.clear()
    controlInFlight.current = false
    setControlBusy(null)
    setControlNotice(null)
    setControlError(null)
    setEvents([])
    setResetNote(null)
    setSyncNotice(null)
  }, [projectId])

  useEffect(() => {
    if (!projectId) return
    let disposed = false
    let terminal = false
    let connecting = false
    let cursor = 0
    let attempt = 0
    let controller: AbortController | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let refreshTimer: ReturnType<typeof setTimeout> | null = null

    const applySnapshot = (next: OpenMontageSnapshot) => {
      if (disposed) return
      const current = snapshotRef.current
      if (next.project.id !== current.project.id) return
      if (next.revision < current.revision) return
      if (next.revision === current.revision && next.lastEventSeq < current.lastEventSeq) return
      snapshotRef.current = next
      onSnapshotChangeRef.current(next)
    }

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        void (async () => {
          if (disposed || terminal) return
          try {
            const fresh = await getOpenMontageProject(projectId)
            if (disposed) return
            applySnapshot(fresh)
            setSyncNotice(null)
          } catch (cause) {
            if (disposed) return
            const reason = cause instanceof HostError && cause.message
              ? cause.message
              : cause instanceof Error ? cause.message : '未知错误'
            setSyncNotice(`事件已收到，但快照刷新失败：${redactSensitiveText(reason)}`)
          }
        })()
      }, 120)
    }

    const backoffDelay = (attemptNumber: number) => {
      const steps = [800, 1600, 3200, 6400, 10000]
      return steps[Math.min(Math.max(attemptNumber - 1, 0), steps.length - 1)]
    }

    const scheduleReconnect = (detail: string | null) => {
      if (disposed || terminal) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnection({ status: 'offline', attempt, detail: detail ?? '网络已断开，联网后自动重连。' })
        return
      }
      attempt += 1
      setConnection({ status: 'reconnecting', attempt, detail })
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        void start()
      }, backoffDelay(attempt))
    }

    const handleReset = (reset: { reason: string; cursor: number; snapshot?: OpenMontageSnapshotFrame }) => {
      if (disposed) return
      setResetNote(resetReasonLabel(reset.reason))
      if (reset.reason === 'project_deleted') {
        terminal = true
        cursor = 0
        setEvents([])
        setConnection({ status: 'deleted', attempt: 0, detail: '项目已被删除，实时事件流已关闭。' })
        controller?.abort()
        return
      }
      if (reset.snapshot) applySnapshot(snapshotFromFrame(reset.snapshot))
      if (typeof reset.cursor === 'number') cursor = reset.cursor
      setEvents([])
    }

    const start = async () => {
      if (disposed || terminal || connecting) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnection({ status: 'offline', attempt, detail: '浏览器报告离线，联网后自动重连。' })
        return
      }
      connecting = true
      const ctrl = new AbortController()
      controller = ctrl
      setConnection((prev) => ({
        status: prev.status === 'reconnecting' ? 'reconnecting' : 'connecting',
        attempt,
        detail: prev.status === 'offline' ? null : prev.detail,
      }))
      try {
        await streamOpenMontageProjectEvents(projectId, {
          cursor,
          signal: ctrl.signal,
          onOpen: () => {
            if (disposed || ctrl.signal.aborted) return
            attempt = 0
            setConnection({ status: 'live', attempt: 0, detail: null })
          },
          onSnapshot: (frame) => {
            if (disposed || ctrl.signal.aborted) return
            applySnapshot(snapshotFromFrame(frame))
          },
          onEvent: (event) => {
            if (disposed || ctrl.signal.aborted) return
            cursor = Math.max(cursor, event.seq)
            setEvents((prev) => mergeTimelineEvent(prev, event))
            scheduleRefresh()
          },
          onReset: handleReset,
        })
        if (disposed || terminal || ctrl.signal.aborted) return
        scheduleReconnect('事件流连接已结束，正在重连。')
      } catch (cause) {
        if (disposed || terminal || ctrl.signal.aborted || isAbortError(cause)) return
        if (cause instanceof HostError && (cause.status === 404 || cause.code === 'PROJECT_NOT_FOUND')) {
          terminal = true
          setEvents([])
          setConnection({
            status: 'deleted',
            attempt: 0,
            detail: redactSensitiveText(cause.message || '项目不存在或已被删除。'),
          })
          return
        }
        if (cause instanceof HostError && (cause.status === 401 || cause.status === 403 || cause.status === 422)) {
          terminal = true
          setConnection({
            status: 'error',
            attempt: 0,
            detail: redactSensitiveText(cause.message || '实时事件流鉴权或参数校验失败。'),
          })
          return
        }
        const message = cause instanceof Error && cause.message ? cause.message : '无法连接实时事件流。'
        scheduleReconnect(redactSensitiveText(message))
      } finally {
        connecting = false
        if (controller === ctrl) controller = null
      }
    }

    const triggerReconnect = () => {
      if (disposed || terminal) return
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      attempt = 0
      if (controller) controller.abort()
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        void start()
      }, 60)
    }
    reconnectActionRef.current = triggerReconnect

    const handleOnline = () => {
      if (disposed || terminal) return
      triggerReconnect()
    }
    const handleOffline = () => {
      if (disposed || terminal) return
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      controller?.abort()
      setConnection({ status: 'offline', attempt, detail: '网络已断开，联网后自动重连并回放缺失事件。' })
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    setConnection({ status: 'connecting', attempt: 0, detail: null })
    setEvents([])
    setResetNote(null)
    setSyncNotice(null)
    void start()

    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (refreshTimer) clearTimeout(refreshTimer)
      controller?.abort()
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      if (reconnectActionRef.current === triggerReconnect) reconnectActionRef.current = null
    }
  }, [projectId])

  const executeControl = async (action: ControlAction) => {
    if (controlInFlight.current) return
    const current = snapshotRef.current
    const state = getProjectControlState(current)
    const actionState = state[action]
    if (!actionState.enabled) return
    const target = action === 'retry' ? state.retry.target : null
    if (action === 'retry' && !target) return
    controlInFlight.current = true
    setControlBusy(action)
    setControlError(null)
    setControlNotice(null)
    const fingerprint = stableStringify({
      action,
      projectId: current.project.id,
      expectedRevision: current.revision,
      stageKey: target?.stageKey ?? null,
      stageRevision: target?.stageRevision ?? null,
    })
    const clientRequestId = tracker.current.key(`control:${action}`, fingerprint)
    try {
      let nextSnapshot: OpenMontageSnapshot
      let message: string
      if (action === 'run') {
        const result = await runOpenMontageProject(current.project.id, {
          clientRequestId,
          expectedRevision: current.revision,
        })
        nextSnapshot = result.snapshot
        const duplicate = Boolean(result.duplicate || result.taskDuplicate)
        message = duplicate
          ? 'Host 返回了原执行请求（幂等），没有重复创建阶段任务。'
          : `阶段「${stageLabel(result.stageKey)}」r${result.stageRevision} 已进入执行队列（任务 ${result.taskId}）；项目已排队。`
      } else if (action === 'pause') {
        const result = await pauseOpenMontageProject(current.project.id, {
          clientRequestId,
          expectedRevision: current.revision,
        })
        nextSnapshot = result.snapshot
        const duplicate = result.duplicate ? '，Host 返回原暂停结果（幂等）' : ''
        message = result.requested
          ? `已请求暂停当前阶段${result.taskId ? `（任务 ${result.taskId}）` : ''}${duplicate}；暂停确认以 Host 最新快照为准。`
          : `暂停请求已记录（${result.reason ?? '幂等返回'}）${duplicate}。`
      } else if (action === 'resume') {
        const result = await resumeOpenMontageProject(current.project.id, {
          clientRequestId,
          expectedRevision: current.revision,
        })
        nextSnapshot = result.snapshot
        message = `已恢复执行${result.taskId ? `（任务 ${result.taskId}）` : ''}${result.duplicate ? '，Host 返回原恢复结果（幂等）' : ''}。`
      } else if (action === 'cancel') {
        const result = await cancelOpenMontageProject(current.project.id, {
          clientRequestId,
          expectedRevision: current.revision,
        })
        nextSnapshot = result.snapshot
        const parts = [
          result.cancelled
            ? `项目已取消${result.taskId ? `（任务 ${result.taskId}）` : ''}`
            : '取消请求已记录',
        ]
        const recon = result.costReconciliation
        parts.push(`费用对账：已取消 ${recon.cancelled} 项，未知 ${recon.unknown} 项`)
        if (recon.needsReconciliation) parts.push('仍有未知费用需要人工对账')
        if (result.duplicate) parts.push('Host 返回原取消结果（幂等）')
        message = `${parts.join('；')}。`
      } else {
        const retryTarget = target as RetryTarget
        const result = await retryOpenMontageProject(current.project.id, {
          clientRequestId,
          expectedRevision: current.revision,
          stageKey: retryTarget.stageKey,
          stageRevision: retryTarget.stageRevision,
        })
        nextSnapshot = result.snapshot
        const duplicate = Boolean(result.duplicate || result.taskDuplicate)
        message = duplicate
          ? `Host 返回了原重试请求（幂等），没有重复创建「${retryTarget.label}」任务。`
          : `失败阶段「${stageLabel(result.stageKey)}」r${result.stageRevision} 已重新排队执行（任务 ${result.taskId}）。`
      }
      controlInFlight.current = false
      setControlBusy(null)
      const latest = snapshotRef.current
      if (
        nextSnapshot.project.id === latest.project.id
        && nextSnapshot.revision >= latest.revision
      ) {
        snapshotRef.current = nextSnapshot
        onSnapshotChangeRef.current(nextSnapshot)
      }
      setControlNotice(message)
      onToastRef.current(message, 'success')
    } catch (cause) {
      controlInFlight.current = false
      setControlBusy(null)
      setControlError(describeOpenMontageError(cause, '流程控制请求失败，请刷新项目后重试'))
    }
  }

  return (
    <PipelineTimelineView
      snapshot={snapshot}
      pipelineStages={pipelineStages}
      connection={connection}
      events={events}
      resetNote={resetNote}
      syncNotice={syncNotice}
      controlBusy={controlBusy}
      controlNotice={controlNotice}
      controlError={controlError}
      onControl={(action) => void executeControl(action)}
      onReconnect={() => reconnectActionRef.current?.()}
      onRefreshProject={() => onRefreshProjectRef.current()}
      onToast={onToast}
    />
  )
}
