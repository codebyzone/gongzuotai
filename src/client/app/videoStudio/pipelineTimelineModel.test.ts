import { describe, expect, it } from 'vitest'
import type {
  OpenMontageArtifactRecord,
  OpenMontageCostRecord,
  OpenMontagePipelineStage,
  OpenMontageProjectEvent,
  OpenMontageProjectRecord,
  OpenMontageRunRecord,
  OpenMontageSnapshot,
  OpenMontageStageRecord,
} from '../hostClient'
import { HostError } from '../hostClient'
import { describeOpenMontageError } from './projectReviewModel'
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
  resetReasonLabel,
  snapshotFromFrame,
  summarizeTimelineEvent,
  timelineConnectionLabel,
} from './pipelineTimelineModel'
import { redactSensitiveText, redactForDisplay, stringifyRedacted } from './openmontageRedaction'

function project(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-timeline-1',
    title: '虚构时间线项目',
    pipeline: 'animated-explainer',
    engineCommit: 'commit-test',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 5,
    status: 'draft',
    currentStage: 'proposal',
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: {},
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:05:00.000Z',
    archivedAt: null,
    ...overrides,
  }
}

function stage(overrides: Partial<OpenMontageStageRecord> = {}): OpenMontageStageRecord {
  return {
    projectId: 'proj-timeline-1',
    stageKey: 'research',
    stageRevision: 1,
    status: 'succeeded',
    taskId: 'task-1',
    checkpointRef: 'checkpoints/research.json',
    checkpointHash: 'a'.repeat(64),
    attempt: 1,
    errorCode: null,
    updatedAt: '2026-12-16T00:01:00.000Z',
    ...overrides,
  }
}

function artifact(overrides: Partial<OpenMontageArtifactRecord> = {}): OpenMontageArtifactRecord {
  return {
    id: 'artifact-1',
    projectId: 'proj-timeline-1',
    stageKey: 'assets',
    type: 'asset_manifest',
    artifactRevision: 1,
    relativePath: 'artifacts/asset_manifest.r1.json',
    sha256: 'b'.repeat(64),
    mime: 'application/json',
    sizeBytes: 120,
    metadata: {},
    assetId: null,
    createdAt: '2026-12-16T00:02:00.000Z',
    ...overrides,
  }
}

function cost(overrides: Partial<OpenMontageCostRecord> = {}): OpenMontageCostRecord {
  return {
    id: 'cost-1',
    projectId: 'proj-timeline-1',
    operationId: 'op-1',
    provider: 'local-tts',
    currency: 'USD',
    estimatedMinor: 0,
    reservedMinor: 0,
    actualMinor: null,
    status: 'unknown',
    remoteJobId: 'remote-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:03:00.000Z',
    ...overrides,
  }
}

function run(overrides: Partial<OpenMontageRunRecord> = {}): OpenMontageRunRecord {
  return {
    runId: 'run-1',
    projectId: 'proj-timeline-1',
    stageKey: 'assets',
    stageRevision: 2,
    taskId: 'task-9',
    leaseOwner: 'host-1',
    leaseExpiresAt: '2026-12-16T01:00:00.000Z',
    status: 'running',
    remoteRef: 'remote-job-42',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:03:00.000Z',
    ...overrides,
  }
}

function snapshot(overrides: Partial<OpenMontageSnapshot> = {}): OpenMontageSnapshot {
  return {
    project: project(),
    revision: 5,
    stages: [stage()],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 7,
    ...overrides,
  }
}

function event(overrides: Partial<OpenMontageProjectEvent> = {}): OpenMontageProjectEvent {
  return {
    seq: 1,
    projectId: 'proj-timeline-1',
    runId: null,
    eventType: 'project.updated',
    payload: {},
    createdAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  }
}

describe('pipeline timeline model', () => {
  it('orders stages dynamically from manifest and snapshot, picks latest revision and groups artifacts', () => {
    const manifest: OpenMontagePipelineStage[] = [
      { name: 'research' },
      { name: 'proposal' },
      { name: 'script' },
    ]
    const result = buildTimelineStages(snapshot({
      stages: [
        stage({ stageKey: 'proposal', stageRevision: 2, status: 'approved', updatedAt: '2026-12-16T00:04:00.000Z' }),
        stage({ stageKey: 'research', stageRevision: 1, status: 'succeeded' }),
        stage({ stageKey: 'proposal', stageRevision: 1, status: 'stale' }),
        stage({ stageKey: 'publish', stageRevision: 1, status: 'failed', errorCode: 'E_PUBLISH' }),
      ],
      artifacts: [
        artifact({ id: 'old', stageKey: 'proposal', type: 'proposal_packet', artifactRevision: 1 }),
        artifact({ id: 'new', stageKey: 'proposal', type: 'proposal_packet', artifactRevision: 2 }),
      ],
    }), manifest)
    expect(result.map((item) => item.key)).toEqual(['research', 'proposal', 'script', 'publish'])
    expect(result.map((item) => item.expected)).toEqual([true, true, true, false])
    const proposal = result[1]
    expect(proposal.latest?.stageRevision).toBe(2)
    expect(proposal.status).toBe('approved')
    expect(proposal.historyCount).toBe(2)
    expect(proposal.isCurrent).toBe(true)
    expect(proposal.latestArtifact?.id).toBe('new')
    expect(proposal.artifacts.map((item) => item.id)).toEqual(['new', 'old'])
    const script = result[2]
    expect(script.latest).toBeNull()
    expect(script.status).toBe('pending')
    expect(script.statusLabel).toBe('未开始')
    expect(script.stageRevision).toBeNull()
    expect(result[3].status).toBe('failed')
    expect(result[3].errorCode).toBe('E_PUBLISH')
  })

  it('summarizes asset progress only from real manifest metadata without fabricating totals', () => {
    expect(buildAssetProgress(snapshot({ artifacts: [artifact({ type: 'script' })] }))).toBeNull()
    const progress = buildAssetProgress(snapshot({
      artifacts: [
        artifact({ id: 'manifest-old', artifactRevision: 1, metadata: { totalTasks: 99, assetDetails: { 'asset-old': { sceneId: 'scene-old' } } } }),
        artifact({
          id: 'manifest-2',
          artifactRevision: 2,
          createdAt: '2026-12-16T00:06:00.000Z',
          metadata: {
            totalTasks: 3,
            generatedCount: 1,
            cachedHits: 1,
            generatedAssetIds: ['asset-1'],
            cachedAssetIds: ['asset-2'],
            assetDetails: {
              'asset-1': { sceneId: 'scene-1', sourceTool: 'local-tts', resolvedProvider: 'local', cached: false, costUsd: 0.02 },
              'asset-2': { sceneId: 'scene-2', sourceTool: 'image-tool', resolvedProvider: 'local-image', cached: true, costUsd: 0 },
              'asset-3': { sceneId: 'scene-3', cached: false, costUsd: 0.01 },
            },
            assetHashes: {
              'asset-1': { path: 'assets/a1.wav', sha256: 'c'.repeat(64), sizeBytes: 10 },
              'asset-2': { path: 'assets/a2.png', sha256: 'd'.repeat(64), sizeBytes: 20 },
              'asset-3': { path: 'assets/a3.png', sha256: 'e'.repeat(64), sizeBytes: 30 },
            },
            deferredAssets: [
              { scene_id: 'scene-4', type: 'video', description: '虚构延后镜头', tool: 'local-video', provider: 'local', source: 'plan', reason: '需人工确认' },
            ],
          },
        }),
      ],
    }))
    expect(progress).not.toBeNull()
    expect(progress?.artifactId).toBe('manifest-2')
    expect(progress?.totalTasks).toBe(3)
    expect(progress?.completedCount).toBe(3)
    expect(progress?.generatedCount).toBe(1)
    expect(progress?.cachedHits).toBe(1)
    expect(progress?.hasRealCounts).toBe(true)
    expect(progress?.items.map((item) => [item.assetId, item.statusLabel, item.sceneId])).toEqual([
      ['asset-1', '新生成', 'scene-1'],
      ['asset-2', '缓存复用', 'scene-2'],
      ['asset-3', '新生成', 'scene-3'],
    ])
    expect(progress?.items[0].sha256).toBe('c'.repeat(64))
    expect(progress?.items[1].costUsd).toBe(0)
    expect(progress?.deferred[0]).toMatchObject({ sceneId: 'scene-4', type: 'video', reason: '需人工确认' })

    const noTotals = buildAssetProgress(snapshot({
      artifacts: [artifact({
        metadata: {
          assetDetails: { 'asset-1': { cached: true } },
          assetHashes: {},
        },
      })],
    }))
    expect(noTotals?.totalTasks).toBeNull()
    expect(noTotals?.hasRealCounts).toBe(false)
    expect(noTotals?.cachedHits).toBe(1)
  })

  it('derives control availability from project status, active runs and failed stages', () => {
    const draft = getProjectControlState(snapshot({
      project: project({ status: 'draft' }),
      stages: [stage({ stageKey: 'research', status: 'pending' })],
    }))
    expect(draft.run.enabled).toBe(true)
    expect(draft.pause.enabled).toBe(false)
    expect(draft.resume.enabled).toBe(false)
    expect(draft.cancel.enabled).toBe(true)
    expect(draft.retry.enabled).toBe(false)
    expect(draft.retry.reason).toContain('没有可重试')

    const running = getProjectControlState(snapshot({
      project: project({ status: 'running' }),
      stages: [stage({ stageKey: 'assets', status: 'running' })],
      activeRun: run(),
    }))
    expect(running.run.enabled).toBe(false)
    expect(running.pause.enabled).toBe(true)
    expect(running.cancel.enabled).toBe(true)
    expect(running.resume.enabled).toBe(false)
    expect(running.retry.enabled).toBe(false)

    const pausedWithActiveRun = getProjectControlState(snapshot({
      project: project({ status: 'paused' }),
      stages: [stage({ stageKey: 'assets', status: 'paused' })],
      activeRun: run(),
    }))
    expect(pausedWithActiveRun.run.enabled).toBe(false)
    expect(pausedWithActiveRun.resume.enabled).toBe(false)
    expect(pausedWithActiveRun.resume.reason).toContain('远端状态未知')

    const paused = getProjectControlState(snapshot({
      project: project({ status: 'paused' }),
      stages: [stage({ stageKey: 'assets', status: 'paused' })],
    }))
    expect(paused.resume.enabled).toBe(true)

    const reconciling = getProjectControlState(snapshot({
      project: project({ status: 'needs_reconciliation' }),
      stages: [stage({ stageKey: 'assets', status: 'paused' })],
      activeRun: run(),
    }))
    expect(reconciling.run.enabled).toBe(false)
    expect(reconciling.resume.enabled).toBe(false)
    expect(reconciling.resume.reason).toContain('远端状态未知')
    expect(reconciling.retry.enabled).toBe(false)
    expect(reconciling.cancel.enabled).toBe(true)

    const awaiting = getProjectControlState(snapshot({
      project: project({ status: 'awaiting_approval' }),
      stages: [stage({ stageKey: 'proposal', status: 'awaiting_approval' })],
    }))
    expect(awaiting.run.enabled).toBe(false)
    expect(awaiting.resume.enabled).toBe(false)
    expect(awaiting.cancel.enabled).toBe(true)

    const failed = getProjectControlState(snapshot({
      project: project({ status: 'failed' }),
      stages: [stage({ stageKey: 'assets', stageRevision: 2, status: 'failed', errorCode: 'E_TOOL', updatedAt: '2026-12-16T00:08:00.000Z' })],
    }))
    expect(failed.run.enabled).toBe(true)
    expect(failed.retry.enabled).toBe(true)
    expect(failed.retry.target).toMatchObject({ stageKey: 'assets', stageRevision: 2 })
    expect(failed.pause.enabled).toBe(false)

    const succeeded = getProjectControlState(snapshot({
      project: project({ status: 'succeeded' }),
      stages: [stage({ status: 'succeeded' })],
    }))
    expect(succeeded.run.enabled).toBe(false)
    expect(succeeded.cancel.enabled).toBe(false)
    expect(succeeded.retry.enabled).toBe(false)

    const cancelling = getProjectControlState(snapshot({
      project: project({ status: 'cancelling' }),
      stages: [stage({ status: 'running' })],
    }))
    expect(cancelling.cancel.enabled).toBe(false)
    expect(cancelling.cancel.reason).toContain('正在取消中')
    expect(cancelling.run.enabled).toBe(false)

    const archived = getProjectControlState(snapshot({
      project: project({ status: 'draft', archivedAt: '2026-12-16T00:10:00.000Z' }),
      stages: [stage({ status: 'failed' })],
    }))
    expect(archived.run.enabled).toBe(false)
    expect(archived.cancel.enabled).toBe(false)
    expect(archived.retry.enabled).toBe(false)
  })

  it('builds clear runtime alerts for cancelling, reconciliation and unknown costs with redacted copy', () => {
    const cancelling = buildRuntimeAlerts(snapshot({
      project: project({ status: 'cancelling' }),
      activeRun: run({ remoteRef: 'Bearer secret-token-123' }),
      costs: [cost({ operationId: 'op-unknown-1' })],
    }))
    expect(cancelling[0].key).toBe('cancelling')
    expect(cancelling[0].lines.join('\n')).toContain('取消请求已受理')
    expect(cancelling[0].lines.join('\n')).toContain('未知')
    expect(cancelling[0].copyText).not.toContain('secret-token-123')
    expect(cancelling[0].copyText).toContain('[REDACTED]')

    const reconciling = buildRuntimeAlerts(snapshot({
      project: project({ status: 'needs_reconciliation' }),
      activeRun: run({ remoteRef: 'remote-job-99' }),
      costs: [cost({ operationId: 'op-unknown-2', provider: 'tts' })],
    }))
    expect(reconciling[0].key).toBe('needs_reconciliation')
    expect(reconciling[0].tone).toBe('danger')
    expect(reconciling[0].title).toContain('远端任务状态未知')
    expect(reconciling[0].lines.join('\n')).toContain('remote-job-99')
    expect(reconciling[0].copyText).toContain('op-unknown-2')

    const running = buildRuntimeAlerts(snapshot({
      project: project({ status: 'running' }),
      activeRun: run(),
    }))
    expect(running).toHaveLength(1)
    expect(running[0].key).toBe('active-run')
    expect(running[0].lines.join('\n')).toContain('阶段 素材生成')

    const unknownOnly = buildRuntimeAlerts(snapshot({
      project: project({ status: 'paused' }),
      costs: [cost({ operationId: 'op-unknown-3' })],
    }))
    expect(unknownOnly[0].key).toBe('unknown-costs')
    expect(unknownOnly[0].tone).toBe('warning')
  })

  it('merges events idempotently, caps history, summarizes and redacts copies', () => {
    const first = event({ seq: 2, eventType: 'stage.started', payload: { stageKey: 'assets', stageRevision: 2, token: 'sk-verysecret123456' } })
    const second = event({ seq: 1, eventType: 'stage.queued', payload: { stageKey: 'assets', stageRevision: 2 } })
    let merged = mergeTimelineEvent([], first)
    merged = mergeTimelineEvent(merged, first)
    merged = mergeTimelineEvent(merged, second)
    expect(merged.map((item) => item.seq)).toEqual([1, 2])
    for (let seq = 3; seq <= 8; seq += 1) merged = mergeTimelineEvent(merged, event({ seq }), 4)
    expect(merged.map((item) => item.seq)).toEqual([5, 6, 7, 8])

    expect(summarizeTimelineEvent(event({
      eventType: 'assets.failed',
      payload: { stageKey: 'assets', stageRevision: 3, errorCode: 'E_ASSET', message: 'Bearer top-secret ', changedFields: ['title'] },
    }))).toContain('Bearer [REDACTED]')

    const copy = formatTimelineEventCopy(first)
    expect(copy).toContain('#2')
    expect(copy).toContain('阶段开始执行')
    expect(copy).not.toContain('sk-verysecret123456')
    expect(copy).toContain('[REDACTED]')
    expect(prettyRedactedPayload({ apiKey: 'abc', nested: { authorization: 'Bearer x' } })).not.toContain('Bearer x')

    const failures = extractAssetFailures([
      event({ seq: 1, eventType: 'assets.failed', payload: { failedAssets: [{ assetId: 'old', toolName: 't', code: 'OLD', message: '旧错误' }] } }),
      event({ seq: 2, eventType: 'assets.failed', payload: { failedAssets: [
        { assetId: 'asset-1', toolName: 'tts', code: 'E_TTS', message: 'api_key=sk-abcdefgh12345678 调用失败' },
      ] } }),
    ])
    expect(failures).toHaveLength(1)
    expect(failures[0].code).toBe('E_TTS')
    expect(failures[0].message).not.toContain('sk-abcdefgh12345678')
    const failureCopy = formatAssetFailureCopyText(failures[0])
    expect(failureCopy).toContain('asset-1')
    expect(failureCopy).toContain('[REDACTED]')

    expect(formatErrorCopyText({ title: '出错', code: 'E1', message: 'token=secret-value', hint: '重试' }))
      .toBe('[出错] E1\ntoken=[REDACTED]\n重试')
  })

  it('builds copyable stage failure info, strips SSE envelopes and labels connection states', () => {
    const stages = buildTimelineStages(snapshot({
      stages: [stage({ stageKey: 'assets', stageRevision: 2, status: 'failed', errorCode: 'E_TOOL' })],
    }), [{ name: 'assets' }])
    const failure = buildStageFailureInfo(stages[0], [
      event({ seq: 4, eventType: 'stage.failed', payload: { stageKey: 'assets', stageRevision: 2, errorCode: 'E_TOOL', message: 'Authorization: Bearer abc.def' } }),
    ])
    expect(failure?.code).toBe('E_TOOL')
    expect(failure?.message).not.toContain('abc.def')
    expect(failure?.copyText).toContain('阶段 素材生成')
    expect(failure?.copyText).toContain('状态：失败')
    expect(buildStageFailureInfo(buildTimelineStages(snapshot({ stages: [stage({ status: 'succeeded' })] }), [{ name: 'research' }])[0], [])).toBeNull()

    const frameSnapshot = snapshot({ paidCalls: false }) as OpenMontageSnapshot & { cursor?: number; resumedFrom?: number }
    const stripped = snapshotFromFrame({ ...frameSnapshot, cursor: 9, resumedFrom: 2 })
    expect('cursor' in stripped).toBe(false)
    expect('resumedFrom' in stripped).toBe(false)

    expect(resetReasonLabel('cursor_out_of_range')).toContain('事件游标')
    expect(resetReasonLabel('cursor_before_retention')).toContain('保留范围')
    expect(resetReasonLabel('project_deleted')).toContain('项目已被删除')
    expect(timelineConnectionLabel('offline')).toContain('网络已断开')
    expect(timelineConnectionLabel('reconnecting', 3)).toContain('第 3 次')
    expect(timelineConnectionLabel('deleted')).toContain('已被删除')
  })

  it('maps new Host control error codes and redacts sensitive text', () => {
    const unknown = describeOpenMontageError(new HostError('存在未过期或状态未对账的活跃运行 token=sk-secret12345678', 409, 'REMOTE_STATUS_UNKNOWN'))
    expect(unknown.title).toBe('远端任务状态未知')
    expect(unknown.requiresRefresh).toBe(true)
    expect(unknown.message).not.toContain('sk-secret12345678')
    expect(unknown.hint).toContain('对账')
    expect(describeOpenMontageError(new HostError('活跃运行', 409, 'ACTIVE_RUN_CONFLICT')).title).toBe('项目已有活跃运行')
    expect(describeOpenMontageError(new HostError('阶段冲突', 409, 'ACTIVE_STAGE_CONFLICT')).title).toBe('阶段已有进行中的任务')
    expect(describeOpenMontageError(new HostError('无阶段', 409, 'NO_LEGAL_STAGE')).title).toBe('没有可执行的合法阶段')
    expect(describeOpenMontageError(new HostError('已归档', 409, 'PROJECT_ARCHIVED')).title).toBe('项目已归档')
    expect(describeOpenMontageError(new HostError('缺少工具', 409, 'CAPABILITY_UNAVAILABLE')).title).toBe('本机能力不可用')

    expect(redactSensitiveText('访问 https://example.com?api_key=abc123&x=1 Bearer zzz.yyy')).not.toContain('abc123')
    expect(redactSensitiveText('sk-test-token-123456')).toBe('[REDACTED]')
    const display = redactForDisplay({ password: 'p', nested: { note: `authorization=Bearer q`, list: Array.from({ length: 100 }, () => 'x') } }) as {
      password: string
      nested: { note: string; list: string[] }
    }
    expect(display.password).toBe('[REDACTED]')
    expect(display.nested.note).not.toContain('Bearer q')
    expect(display.nested.list).toHaveLength(80)
    expect(stringifyRedacted({ cookie: 'session=1' })).toContain('[REDACTED]')
  })
})
