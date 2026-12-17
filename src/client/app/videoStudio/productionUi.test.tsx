import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageProductionBatchView,
  OpenMontageProjectRecord,
  OpenMontageRenderOutputsResponse,
} from '../hostClient/openmontage'
import { BatchProductionView } from './BatchProductionPanel'
import { AdvancedRenderPanelView } from './AdvancedRenderPanel'
import { EMPTY_BATCH_PRODUCTION_FORM } from './productionModel'
import type { OpenMontageErrorInfo } from './projectReviewModel'

const productionStyles = readFileSync(new URL('./production.css', import.meta.url), 'utf8')

function project(id: string, title: string, status: OpenMontageProjectRecord['status']): OpenMontageProjectRecord {
  return {
    id,
    title,
    pipeline: 'animated-explainer',
    engineCommit: 'test-commit',
    manifestHash: '',
    agentKind: 'harness',
    revision: 2,
    status,
    currentStage: null,
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: { topic: '虚构主题' },
    createdAt: '2026-12-16T01:00:00.000Z',
    updatedAt: '2026-12-16T02:00:00.000Z',
    archivedAt: null,
  }
}

const projects = [
  project('proj-a', '虚构项目甲', 'draft'),
  project('proj-b', '虚构项目乙', 'paused'),
]

const runningBatch: OpenMontageProductionBatchView = {
  id: 'batch-1',
  name: '虚构批次甲',
  status: 'awaiting_approval',
  concurrencyLimit: 2,
  budget: { currency: 'CNY', totalCapMinor: 1000, requirePaidApproval: true },
  allocatedMinor: 1000,
  committedMinor: 250,
  items: [
    {
      batchId: 'batch-1',
      projectId: 'proj-a',
      position: 0,
      status: 'awaiting_approval',
      budgetCurrency: 'CNY',
      budgetCapMinor: 600,
      taskId: 'task-1',
      requestId: 'req-1',
      stageKey: 'outline',
      stageRevision: 1,
      step: 1,
      startedAt: '2026-12-16T03:00:00.000Z',
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
      updatedAt: '2026-12-16T03:05:00.000Z',
      projectTitle: '虚构项目甲',
      projectStatus: 'awaiting_approval',
      projectRevision: 2,
      currentStage: 'outline',
      committedMinor: 250,
      remainingMinor: 350,
      needsApproval: true,
    },
    {
      batchId: 'batch-1',
      projectId: 'proj-b',
      position: 1,
      status: 'succeeded',
      budgetCurrency: 'CNY',
      budgetCapMinor: 400,
      taskId: 'task-2',
      requestId: 'req-2',
      stageKey: 'outline',
      stageRevision: 1,
      step: 1,
      startedAt: '2026-12-16T03:00:00.000Z',
      finishedAt: '2026-12-16T03:02:00.000Z',
      errorCode: null,
      errorMessage: null,
      updatedAt: '2026-12-16T03:02:00.000Z',
      projectTitle: '虚构项目乙',
      projectStatus: 'queued',
      projectRevision: 3,
      currentStage: 'outline',
      committedMinor: 0,
      remainingMinor: 400,
      needsApproval: false,
    },
  ],
  summary: {
    itemCount: 2,
    pending: 0,
    queued: 0,
    running: 0,
    awaitingApproval: 1,
    blocked: 0,
    succeeded: 1,
    failed: 0,
    cancelled: 0,
  },
  createdAt: '2026-12-16T02:30:00.000Z',
  updatedAt: '2026-12-16T03:05:00.000Z',
  paidCalls: false,
}

const completedBatch: OpenMontageProductionBatchView = {
  ...runningBatch,
  id: 'batch-done',
  name: '虚构批次乙',
  status: 'completed',
  items: [
    {
      ...runningBatch.items[0]!,
      batchId: 'batch-done',
      projectId: 'proj-b',
      projectTitle: '虚构项目乙',
      status: 'failed',
      errorCode: 'SYNTHETIC_FAILURE',
      errorMessage: '虚构渲染失败原因',
      needsApproval: false,
    },
  ],
  summary: {
    itemCount: 1,
    pending: 0,
    queued: 0,
    running: 0,
    awaitingApproval: 0,
    blocked: 0,
    succeeded: 0,
    failed: 1,
    cancelled: 0,
  },
}

function buttonTag(html: string, marker: string): string {
  const index = html.indexOf(marker)
  if (index < 0) return ''
  const start = html.lastIndexOf('<button', index)
  const end = html.indexOf('</button>', index)
  return html.slice(start, end + '</button>'.length)
}

function videoTag(html: string, marker: string): string {
  const index = html.indexOf(marker)
  if (index < 0) return ''
  const start = html.lastIndexOf('<video', index)
  const end = html.indexOf('>', start)
  return html.slice(start, end + 1)
}

function anchorTag(html: string, marker: string): string {
  const index = html.indexOf(marker)
  if (index < 0) return ''
  const start = html.lastIndexOf('<a', index)
  const end = html.indexOf('>', start)
  return html.slice(start, end + 1)
}

function renderBatch(overrides: Partial<Parameters<typeof BatchProductionView>[0]> = {}): string {
  return renderToStaticMarkup(
    <BatchProductionView
      batches={[runningBatch, completedBatch]}
      projects={projects}
      loading={false}
      error={null}
      form={{
        ...EMPTY_BATCH_PRODUCTION_FORM,
        name: '虚构新批次',
        totalCap: '10',
        selectedProjectIds: ['proj-a', 'proj-b'],
        allocations: { 'proj-a': '3.5', 'proj-b': '' },
      }}
      formError={null}
      actionError={null}
      notice={null}
      creating={false}
      startingBatchId={null}
      onClose={() => {}}
      onRefresh={() => {}}
      onFormChange={() => {}}
      onToggleProject={() => {}}
      onAllocationChange={() => {}}
      onCreate={() => {}}
      onStart={() => {}}
      onOpenProject={() => {}}
      {...overrides}
    />,
  )
}

describe('OpenMontage batch production and advanced render UI', () => {
  it('renders batch budgets, per-project approval notices, failures and scheduling actions', () => {
    const html = renderBatch()
    expect(html).toContain('批量生产与预算调度')
    expect(html).toContain('虚构批次甲')
    expect(html).toContain('虚构批次乙')
    expect(html).toContain('待人工审批')
    expect(html).toContain('独立等待人工审批')
    expect(html).toContain('请在项目内批准或拒绝后')
    expect(html).toContain('6.00 CNY')
    expect(html).toContain('2.50 CNY')
    expect(html).toContain('3.50 CNY')
    expect(html).toContain('SYNTHETIC_FAILURE：虚构渲染失败原因')
    expect(html).toContain('data-testid="batch-item-proj-a"')
    expect(html).toContain('data-testid="batch-open-project-proj-a"')
    expect(html).toContain('data-testid="batch-project-proj-a"')
    expect(html).toContain('data-testid="batch-allocation-proj-a"')
    expect(html).toContain('data-testid="batch-require-approval-input"')
    expect(html).toContain('项目预算分配')
    expect(buttonTag(html, 'data-testid="batch-start-batch-1"')).not.toContain('disabled')
    expect(buttonTag(html, 'data-testid="batch-start-batch-1"')).toContain('继续调度')
    expect(buttonTag(html, 'data-testid="batch-start-batch-done"')).toContain('disabled')
    expect(buttonTag(html, 'data-testid="batch-start-batch-done"')).toContain('已完成')
    expect(html).not.toMatch(/[A-Za-z]:\\|\/(?:Users|home|tmp)\//)
    expect(html).not.toMatch(/authorization|bearer|api[_-]?key/i)
  })

  it('shows validation and action errors in the batch dialog', () => {
    const actionError: OpenMontageErrorInfo = {
      code: 'BATCH_BUDGET_INVALID',
      title: '操作未完成',
      message: '各项目预算分配合计超过批次总预算上限',
      hint: '请调整每项目预算。',
      isRevisionConflict: false,
      isStaleProposal: false,
      requiresRefresh: false,
      blockingReasons: [],
    }
    const html = renderBatch({
      formError: '请至少选择一个项目加入批次',
      actionError,
      creating: true,
    })
    expect(html).toContain('无法创建批次')
    expect(html).toContain('请至少选择一个项目加入批次')
    expect(html).toContain('各项目预算分配合计超过批次总预算上限')
    expect(html).toContain('请调整每项目预算。')
    expect(buttonTag(html, 'data-testid="batch-create-submit"')).toContain('disabled')
  })

  const renderData: OpenMontageRenderOutputsResponse = {
    projectId: 'proj-render',
    runtimes: [
      {
        id: 'local-ffmpeg',
        label: '本地 FFmpeg 转码',
        kind: 'video',
        implemented: true,
        verified: true,
        selectable: true,
        reason: null,
        checkedAt: '2026-12-16T04:00:00.000Z',
      },
      {
        id: 'hyperframes',
        label: 'HyperFrames 渲染',
        kind: 'video',
        implemented: false,
        verified: false,
        selectable: false,
        reason: 'HyperFrames runtime 尚未完成端到端验证，未开放选择',
        checkedAt: '2026-12-16T04:00:00.000Z',
      },
      {
        id: '3d',
        label: '3D 渲染',
        kind: '3d',
        implemented: false,
        verified: false,
        selectable: false,
        reason: '3D 渲染 runtime 尚未完成端到端验证，未开放选择',
        checkedAt: '2026-12-16T04:00:00.000Z',
      },
    ],
    defaultRuntime: 'local-ffmpeg',
    outputs: [
      {
        id: 'out-preview',
        projectId: 'proj-render',
        kind: 'preview',
        runtime: 'local-ffmpeg',
        aspect: 'source',
        label: '预览成片',
        width: 320,
        height: 180,
        durationSeconds: 1.25,
        mimeType: 'video/mp4',
        fileName: 'preview-aaaaaaaaaaaa.mp4',
        relativePath: 'renders/advanced/preview-aaaaaaaaaaaa.mp4',
        sizeBytes: 1234,
        sha256: 'a'.repeat(64),
        sourceSha256: 'c'.repeat(64),
        createdAt: '2026-12-16T04:10:00.000Z',
      },
      {
        id: 'out-916',
        projectId: 'proj-render',
        kind: 'aspect',
        runtime: 'local-ffmpeg',
        aspect: '9:16',
        label: '9:16 成片',
        width: 720,
        height: 1280,
        durationSeconds: 1.25,
        mimeType: 'video/mp4',
        fileName: 'aspect-9x16-cccccccccccc.mp4',
        relativePath: 'renders/advanced/aspect-9x16-cccccccccccc.mp4',
        sizeBytes: 2 * 1024 * 1024,
        sha256: 'b'.repeat(64),
        sourceSha256: 'c'.repeat(64),
        createdAt: '2026-12-16T04:11:00.000Z',
      },
    ],
    source: {
      relativePath: 'renders/source-demo.mp4',
      width: 320,
      height: 180,
      durationSeconds: 1.25,
      sizeBytes: 2048,
      sha256: 'c'.repeat(64),
    },
    sourceAvailable: true,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }

  function renderAdvanced(overrides: Partial<Parameters<typeof AdvancedRenderPanelView>[0]> = {}): string {
    return renderToStaticMarkup(
      <AdvancedRenderPanelView
        projectId="proj-render"
        data={renderData}
        loading={false}
        error={null}
        notice={null}
        actionError={null}
        busyAction={null}
        onRefresh={() => {}}
        onPreview={() => {}}
        onAspect={() => {}}
        {...overrides}
      />,
    )
  }

  it('renders verified local runtime, disables unverified runtimes and exposes preview/aspect outputs', () => {
    const html = renderAdvanced()
    expect(html).toContain('高级本地渲染与多比例输出')
    expect(html).toContain('本地 FFmpeg 转码')
    expect(html).toContain('已验证可选')
    expect(html).toContain('data-testid="render-runtime-local-ffmpeg" data-selectable="true"')
    expect(html).toContain('data-testid="render-runtime-hyperframes" data-selectable="false"')
    expect(html).toContain('data-testid="render-runtime-3d" data-selectable="false"')
    expect(buttonTag(html, 'data-testid="render-runtime-use-hyperframes"')).toContain('disabled')
    expect(buttonTag(html, 'data-testid="render-runtime-use-3d"')).toContain('disabled')
    expect(html).toContain('HyperFrames runtime 尚未完成端到端验证，未开放选择')
    expect(html).toContain('3D 渲染 runtime 尚未完成端到端验证，未开放选择')
    expect(html).toContain('源成片已就绪')
    expect(html).toContain('renders/source-demo.mp4')
    expect(buttonTag(html, 'data-testid="render-preview-button"')).not.toContain('disabled')
    expect(html).toContain('输出 16:9（1280×720）')
    expect(html).toContain('输出 9:16（720×1280）')
    expect(html).toContain('输出 1:1（720×720）')
    expect(buttonTag(html, 'data-testid="render-aspect-16x9"')).not.toContain('disabled')
    expect(html).toContain('data-testid="render-output-out-preview"')
    expect(html).toContain('预览成片')
    expect(html).toContain('多比例成片 9:16')
    expect(html).toContain('320×180')
    expect(html).toContain('720×1280')
    expect(html).toContain('1.25 秒')
    expect(html).toContain('1.2 KB')
    expect(html).toContain('2.00 MB')

    const previewVideo = videoTag(html, 'data-testid="render-video-out-preview"')
    expect(previewVideo).toContain('controls')
    expect(previewVideo).toContain('preload="metadata"')
    expect(previewVideo).toContain('projectId=proj-render')
    expect(previewVideo).toContain('outputId=out-preview')
    expect(previewVideo).not.toContain('download=1')

    const download = anchorTag(html, 'data-testid="render-download-out-preview"')
    expect(download).toContain('download=1')
    expect(download).toContain('download="preview-aaaaaaaaaaaa.mp4"')
    expect(html).not.toMatch(/[A-Za-z]:\\|\/(?:Users|home|tmp)\//)
    expect(html).not.toMatch(/authorization|bearer|api[_-]?key/i)
  })

  it('disables render actions without a source video and during busy actions', () => {
    const noSource = renderAdvanced({
      data: {
        ...renderData,
        outputs: [],
        source: null,
        sourceAvailable: false,
      },
    })
    expect(noSource).toContain('data-testid="render-source-missing"')
    expect(noSource).toContain('尚未检测到项目成片源视频')
    expect(buttonTag(noSource, 'data-testid="render-preview-button"')).toContain('disabled')
    expect(buttonTag(noSource, 'data-testid="render-aspect-16x9"')).toContain('disabled')
    expect(noSource).toContain('id="pa-render-block-reason"')

    const busy = renderAdvanced({ busyAction: 'preview' })
    expect(buttonTag(busy, 'data-testid="render-preview-button"')).toContain('disabled')
    expect(buttonTag(busy, 'data-testid="render-preview-button"')).toContain('正在生成预览…')
    expect(buttonTag(busy, 'data-testid="render-aspect-16x9"')).toContain('disabled')
  })

  it('keeps production CSS scoped, responsive, accessible and reduced-motion aware', () => {
    expect(productionStyles).toContain('min-height: 44px')
    expect(productionStyles).toContain('@container')
    expect(productionStyles).toContain('@media (max-width: 720px)')
    expect(productionStyles).toContain('prefers-reduced-motion')
    expect(productionStyles).toContain('--pa-border-soft')
    expect(productionStyles).toContain('--pa-surface-panel-2')
    expect(productionStyles).toContain('--pa-gold-light')
    expect(productionStyles).not.toMatch(/^\s*\.pa-(?!root)/m)
    expect(productionStyles).toContain('.pa-root .pa-prod-manager')
    expect(productionStyles).toContain('.pa-root .pa-render')
  })
})
