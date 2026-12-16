import { renderToStaticMarkup } from 'react-dom/server'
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
import { PipelineTimelineView, type PipelineTimelineViewProps } from './PipelineTimelinePanel'

const noop = () => {}

function project(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-timeline-ui-1',
    title: '虚构时间线项目',
    pipeline: 'animated-explainer',
    engineCommit: 'commit-test',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 4,
    status: 'failed',
    currentStage: 'assets',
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
    projectId: 'proj-timeline-ui-1',
    stageKey: 'research',
    stageRevision: 1,
    status: 'succeeded',
    taskId: 'task-1',
    checkpointRef: null,
    checkpointHash: null,
    attempt: 1,
    errorCode: null,
    updatedAt: '2026-12-16T00:02:00.000Z',
    ...overrides,
  }
}

function artifact(overrides: Partial<OpenMontageArtifactRecord> = {}): OpenMontageArtifactRecord {
  return {
    id: 'manifest-1',
    projectId: 'proj-timeline-ui-1',
    stageKey: 'assets',
    type: 'asset_manifest',
    artifactRevision: 1,
    relativePath: 'artifacts/asset_manifest.r1.json',
    sha256: 'a'.repeat(64),
    mime: 'application/json',
    sizeBytes: 100,
    metadata: {},
    assetId: null,
    createdAt: '2026-12-16T00:04:00.000Z',
    ...overrides,
  }
}

function snapshot(overrides: Partial<OpenMontageSnapshot> = {}): OpenMontageSnapshot {
  const current = project()
  return {
    project: current,
    revision: current.revision,
    stages: [
      stage({ stageKey: 'research', status: 'succeeded' }),
      stage({ stageKey: 'assets', stageRevision: 2, status: 'failed', errorCode: 'E_ASSET', attempt: 2 }),
    ],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 12,
    ...overrides,
  }
}

const pipelineStages: OpenMontagePipelineStage[] = [
  { name: 'research' },
  { name: 'proposal' },
  { name: 'assets' },
]

function event(overrides: Partial<OpenMontageProjectEvent> = {}): OpenMontageProjectEvent {
  return {
    seq: 12,
    projectId: 'proj-timeline-ui-1',
    runId: null,
    eventType: 'stage.failed',
    payload: { stageKey: 'assets', stageRevision: 2, errorCode: 'E_ASSET', message: 'Bearer super-secret-token 失败' },
    createdAt: '2026-12-16T00:05:00.000Z',
    ...overrides,
  }
}

function baseProps(overrides: Partial<PipelineTimelineViewProps> = {}): PipelineTimelineViewProps {
  return {
    snapshot: snapshot(),
    pipelineStages,
    connection: { status: 'live', attempt: 0, detail: null },
    events: [event()],
    resetNote: null,
    syncNotice: null,
    controlBusy: null,
    controlNotice: null,
    controlError: null,
    onControl: noop,
    onReconnect: noop,
    onRefreshProject: noop,
    onToast: noop,
    ...overrides,
  }
}

function stripStyles(html: string): string {
  return html.replace(/<style>[\s\S]*?<\/style>/g, '')
}

describe('PipelineTimelineView', () => {
  it('renders dynamic stage order, real status labels and controls without guessed percentages', () => {
    const html = renderToStaticMarkup(<PipelineTimelineView {...baseProps({
      events: [
        event(),
        event({
          seq: 11,
          eventType: 'assets.failed',
          payload: {
            failedAssets: [
              { assetId: 'asset-9', toolName: 'local-tts', code: 'E_TTS', message: 'access_token=token-secret-9 失败' },
            ],
          },
        }),
      ],
    })} />)
    const visible = stripStyles(html)
    const stagesStart = visible.indexOf('pa-timeline__stages')
    const stagesHtml = visible.slice(stagesStart, visible.indexOf('id="pa-timeline-assets-title"'))
    expect(visible).toContain('流水线时间线与日志')
    expect(visible).toContain('实时事件流已连接')
    expect(stagesStart).toBeGreaterThan(-1)
    expect(stagesHtml.indexOf('研究简报')).toBeLessThan(stagesHtml.indexOf('创意方案'))
    expect(stagesHtml.indexOf('创意方案')).toBeLessThan(stagesHtml.indexOf('素材生成'))
    expect(visible).toContain('未开始')
    expect(visible).toContain('失败')
    expect(visible).toContain('当前阶段')
    expect(visible).toContain('r2')
    expect(visible).toContain('执行下一阶段')
    expect(visible).toContain('重试失败阶段')
    expect(visible).toContain('目标：阶段「素材生成」r2')
    expect(visible).toContain('E_ASSET')
    expect(visible).toContain('复制阶段错误')
    expect(visible).toContain('复制事件')
    expect(visible).toContain('最近素材失败记录（1 项）')
    expect(visible).toContain('复制失败信息')
    // 未提供 asset_manifest 时只显示占位说明，不出现伪造百分比
    expect(visible).toContain('不伪造百分比')
    expect(visible).toContain('不显示百分比')
    expect(visible).not.toContain('%')
    // 敏感信息不得出现在渲染结果中
    expect(html).not.toContain('super-secret-token')
    expect(html).not.toContain('token-secret-9')
    expect(html).toContain('Bearer [REDACTED]')
    expect(html).toContain('access_token=[REDACTED]')
  })

  it('renders real asset manifest counts, per-asset rows and deferred items', () => {
    const withAssets = snapshot({
      artifacts: [artifact({
        metadata: {
          totalTasks: 2,
          generatedCount: 1,
          cachedHits: 1,
          generatedAssetIds: ['asset-1'],
          cachedAssetIds: ['asset-2'],
          assetDetails: {
            'asset-1': { sceneId: 'scene-1', sourceTool: 'local-tts', resolvedProvider: 'local', cached: false, costUsd: 0.02 },
            'asset-2': { sceneId: 'scene-2', sourceTool: 'image-tool', resolvedProvider: 'local-image', cached: true, costUsd: 0 },
          },
          assetHashes: {
            'asset-1': { path: 'assets/a1.wav', sha256: 'c'.repeat(64), sizeBytes: 10 },
            'asset-2': { path: 'assets/a2.png', sha256: 'd'.repeat(64), sizeBytes: 20 },
          },
          deferredAssets: [
            { scene_id: 'scene-3', type: 'video', description: '虚构延后镜头', tool: 'local-video', provider: 'local', source: 'plan', reason: '需人工确认' },
          ],
        },
      })],
    })
    const html = renderToStaticMarkup(<PipelineTimelineView {...baseProps({ snapshot: withAssets })} />)
    expect(html).toContain('manifest-1 r1')
    expect(html).toContain('asset-1')
    expect(html).toContain('assets/a1.wav')
    expect(html).toContain('新生成')
    expect(html).toContain('缓存复用')
    expect(html).toContain('延后处理的资产（1 项）')
    expect(html).toContain('需人工确认')
    expect(stripStyles(html)).not.toContain('%')
  })

  it('shows cancelling, reconciliation and unknown remote state clearly', () => {
    const activeRun: OpenMontageRunRecord = {
      runId: 'run-1',
      projectId: 'proj-timeline-ui-1',
      stageKey: 'assets',
      stageRevision: 2,
      taskId: 'task-9',
      leaseOwner: 'host-1',
      leaseExpiresAt: '2026-12-16T01:00:00.000Z',
      status: 'running',
      remoteRef: 'remote-job-42',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:03:00.000Z',
    }
    const unknownCost: OpenMontageCostRecord = {
      id: 'cost-1',
      projectId: 'proj-timeline-ui-1',
      operationId: 'op-unknown-1',
      provider: 'local-tts',
      currency: 'USD',
      estimatedMinor: 0,
      reservedMinor: 0,
      actualMinor: null,
      status: 'unknown',
      remoteJobId: 'remote-1',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:03:00.000Z',
    }
    const cancellingHtml = renderToStaticMarkup(<PipelineTimelineView {...baseProps({
      snapshot: snapshot({
        project: project({ status: 'cancelling' }),
        activeRun,
        costs: [unknownCost],
      }),
    })} />)
    expect(cancellingHtml).toContain('项目正在取消中')
    expect(cancellingHtml).toContain('取消请求已受理')
    expect(cancellingHtml).toContain('费用对账')
    expect(cancellingHtml).toContain('复制状态说明')
    expect(cancellingHtml).toContain('正在取消中')

    const reconcileHtml = renderToStaticMarkup(<PipelineTimelineView {...baseProps({
      snapshot: snapshot({
        project: project({ status: 'needs_reconciliation' }),
        stages: [stage({ stageKey: 'assets', stageRevision: 2, status: 'paused' })],
        activeRun,
        costs: [unknownCost],
      }),
      connection: { status: 'reconnecting', attempt: 2, detail: '连接被断开：api_key=sk-ui-secret-123456' },
    })} />)
    expect(reconcileHtml).toContain('远端任务状态未知，需要人工对账')
    expect(reconcileHtml).toContain('remote-job-42')
    expect(reconcileHtml).toContain('第 2 次重连')
    expect(reconcileHtml).not.toContain('sk-ui-secret-123456')
    expect(reconcileHtml).toContain('api_key=[REDACTED]')
    expect(reconcileHtml).toContain('复制状态说明')
    // 活跃运行期间恢复被禁用并给出原因
    expect(reconcileHtml).toContain('存在未对账的活跃运行，远端状态未知，暂不能恢复')

    const offlineHtml = renderToStaticMarkup(<PipelineTimelineView {...baseProps({
      connection: { status: 'offline', attempt: 3, detail: '网络已断开' },
      resetNote: '项目已被删除，实时事件流已关闭。',
    })} />)
    expect(offlineHtml).toContain('网络已断开，等待恢复')
    expect(offlineHtml).toContain('立即重连')
    expect(offlineHtml).toContain('项目已被删除')
  })

  it('shows control notices, copyable redacted control errors and busy state', () => {
    const html = renderToStaticMarkup(<PipelineTimelineView {...baseProps({
      controlBusy: 'pause',
      controlNotice: '已请求暂停当前阶段（任务 task-9）。',
      controlError: {
        code: 'REVISION_CONFLICT',
        title: '乐观锁冲突：项目已被更新',
        message: 'expectedRevision 已过期 token=sk-conflict-123456',
        hint: '请刷新项目获取最新 revision 后重试；你的修改不会被自动覆盖。',
        isRevisionConflict: true,
        isStaleProposal: false,
        requiresRefresh: true,
        blockingReasons: [],
      },
    })} />)
    expect(html).toContain('请求中…')
    expect(html).toContain('已请求暂停当前阶段')
    expect(html).toContain('乐观锁冲突：项目已被更新')
    expect(html).toContain('复制错误')
    expect(html).toContain('刷新项目')
    expect(html).not.toContain('sk-conflict-123456')
    expect(html).toContain('[REDACTED]')
  })
})
