import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageCapabilitiesResponse, OpenMontageProjectRecord, OpenMontageProposalResponse, OpenMontageSnapshot } from '../hostClient'
import { ProjectEditorPanel, ProjectEditorView } from './ProjectEditorPanel'
import { ProposalReviewView } from './ProposalReviewPanel'
import {
  defaultProjectEditForm,
  resolveRuntimeChoices,
  summarizeProposal,
  type OpenMontageErrorInfo,
  type ProposalSummary,
} from './projectReviewModel'

const noop = () => {}

function projectRecord(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-ui-1',
    title: '虚构排练项目',
    pipeline: 'proposal-demo',
    engineCommit: 'test-commit',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 4,
    status: 'awaiting_approval',
    currentStage: 'proposal',
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: {
      topic: '虚构主题：固定时段排练',
      language: 'zh-CN',
      durationSec: 45,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
      researchSources: [{ id: 'source-1', title: '来源一', url: 'https://example.com/a', sourceType: 'report', summary: '原始摘要' }],
    },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    archivedAt: null,
    ...overrides,
  }
}

function snapshotOf(project: OpenMontageProjectRecord = projectRecord()): OpenMontageSnapshot {
  return {
    project,
    revision: project.revision,
    stages: [{ projectId: project.id, stageKey: 'proposal', stageRevision: 1, status: 'awaiting_approval', taskId: null, checkpointRef: null, checkpointHash: null, attempt: 0, errorCode: null, updatedAt: project.updatedAt }],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 0,
  }
}

function proposalFixture(overrides: { stale?: boolean } = {}): OpenMontageProposalResponse {
  return {
    artifactId: 'packet-1',
    decisionArtifactId: 'decision-1',
    artifactHash: 'a'.repeat(64),
    proposalRevision: 2,
    stale: overrides.stale ?? false,
    staleReason: overrides.stale ? '项目设置或研究简报已变化，请重新生成并审批方案' : null,
    artifact: {
      id: 'packet-1',
      projectId: 'proj-ui-1',
      stageKey: 'proposal',
      type: 'proposal_packet',
      artifactRevision: 2,
      relativePath: 'artifacts/proposal_packet.r2.json',
      sha256: 'b'.repeat(64),
      mime: 'application/json',
      sizeBytes: 100,
      metadata: { runtimeRecommended: 'hyperframes', dualRuntime: true, rendererAvailability: { remotion: true, hyperframes: true, ffmpeg: true }, unknownPriceCount: 2 },
      assetId: null,
      createdAt: '2026-12-16T01:00:00.000Z',
    },
    decisionArtifact: {
      id: 'decision-1',
      projectId: 'proj-ui-1',
      stageKey: 'proposal',
      type: 'decision_log',
      artifactRevision: 2,
      relativePath: 'artifacts/decision_log.r2.json',
      sha256: 'c'.repeat(64),
      mime: 'application/json',
      sizeBytes: 100,
      metadata: {},
      assetId: null,
      createdAt: '2026-12-16T01:00:00.000Z',
    },
    packet: {
      approval: { status: 'pending' },
      concept_options: [
        {
          id: 'concept-a',
          title: '数据开场',
          hook: '用一个数字开场',
          narrative_structure: '问题-证据-行动',
          visual_approach: '纸张拼贴',
          grounded_in: ['数据点：到场率 +18%'],
          why_this_works: '有证据支撑',
        },
        {
          id: 'concept-b',
          title: '幕后叙事',
          hook: '从后台视角展开',
          narrative_structure: '故事弧线',
          visual_approach: '纪实镜头',
          grounded_in: ['来源：来源一'],
          why_this_works: '更强情绪连接',
        },
      ],
      selected_concept: { concept_id: 'concept-a', rationale: '证据更直接', modifications: ['压缩开场'] },
      production_plan: {
        pipeline: 'proposal-demo',
        playbook: 'explainer',
        renderer_family: 'hyperframes',
        composition_mode: 'templated',
        art_direction: '暖米色纸感',
        decision_log_ref: 'decision-1',
        delivery_promise: { promise_type: 'data_explainer', motion_required: true, source_required: true, quality_floor: '720p' },
        music_source: { source_type: 'none', mood_direction: '克制' },
        voice_selection: { provider: 'tts_selector', rationale: '本地 TTS', delivery_style: 'calm' },
        stages: [
          {
            stage: 'assets',
            approach: '先本地素材再可选生成',
            tools: [
              { tool_name: 'image_selector', role: '图片', provider: 'unknown', available: true, estimated_cost_usd: 1.25, why_this_provider: '能力预检可用', fallback_if_unavailable: '使用本地图表' },
              { tool_name: 'video_selector', role: '视频', provider: 'unknown', available: false, fallback_if_unavailable: '跳过视频片段' },
            ],
          },
        ],
        quality_tradeoffs: [{ tradeoff: '成本与真实感', recommendation: '优先本地素材', quality_impact: '可控' }],
        alternative_paths: [{ description: '纯本地方案', total_cost_usd: 0, quality_level: 'medium', what_changes: '去除生成镜头' }],
      },
      cost_estimate: {
        total_estimated_usd: 1.25,
        line_items: [{ tool: 'image_selector', operation: '生成图片', quantity: 1, estimated_usd: 1.25, notes: '单价 1.25' }],
        budget_cap_usd: 10,
        budget_verdict: 'within_budget',
        savings_options: ['减少图片数量'],
      },
      metadata: {
        runtimeRecommended: 'hyperframes',
        dualRuntime: true,
        unknownPriceCount: 2,
        cost_model: {
          complete: false,
          note: '未知价格未计入合计',
          budget: { currency: 'USD', capMinor: 1000 },
          unknownItems: [
            { stage: 'assets', tool: 'video_selector', operation: '生成视频', provider: 'unknown', reason: '工具不可用，价格未确认' },
            { stage: 'assets', tool: 'music_gen', operation: '生成音乐', provider: 'unknown', reason: '未配置价格' },
          ],
          pricedItems: [],
        },
      },
    },
    decisionLog: {},
    paidCalls: false,
    networkUsed: false,
  }
}

function capabilityFixture(): OpenMontageCapabilitiesResponse {
  return {
    capabilities: [],
    engineReady: true,
    renderReady: true,
    agentReady: false,
    issues: [],
    notes: [],
    renderers: { remotion: true, hyperframes: true, ffmpeg: true },
  }
}

function renderReview(overrides: {
  snapshot?: OpenMontageSnapshot
  proposal?: OpenMontageProposalResponse | null
  summary?: ProposalSummary | null
  renderRuntime?: string
  actionBusy?: 'approve' | 'reject' | null
  researchArtifact?: never
} = {}) {
  const snapshot = overrides.snapshot ?? snapshotOf()
  const proposal = overrides.proposal === undefined ? proposalFixture() : overrides.proposal
  const summary = overrides.summary === undefined ? (proposal ? summarizeProposal(proposal) : null) : overrides.summary
  const runtimeChoices = summary
    ? resolveRuntimeChoices(summary, capabilityFixture())
    : { options: [], dualRuntime: false, fixedRuntime: null, requiresSelection: false, error: null }
  return renderToStaticMarkup(
    <ProposalReviewView
      snapshot={snapshot}
      proposal={proposal}
      summary={summary}
      proposalLoading={false}
      proposalError={null}
      capabilities={capabilityFixture()}
      capabilitiesLoading={false}
      capabilitiesError={null}
      researchArtifact={null}
      researchBusy={false}
      proposalBusy={false}
      actionBusy={overrides.actionBusy ?? null}
      actionError={null}
      notice={null}
      comment=""
      renderRuntime={overrides.renderRuntime ?? ''}
      validationError={null}
      runtimeChoices={runtimeChoices}
      onCommentChange={noop}
      onRenderRuntimeChange={noop}
      onGenerateResearch={noop}
      onGenerateProposal={noop}
      onApprove={noop}
      onReject={noop}
      onRefreshProposal={noop}
    />,
  )
}

describe('project editor UI', () => {
  it('renders editable settings, budget and sources with invalidation warning and read-only states', () => {
    const snapshot = snapshotOf()
    const form = defaultProjectEditForm(snapshot)
    const html = renderToStaticMarkup(
      <ProjectEditorView
        form={form}
        disabled={false}
        readOnlyReason={null}
        awaitingApproval
        saving={false}
        dirty={false}
        notice={null}
        error={null}
        onFieldChange={noop}
        onBudgetApprovalChange={noop}
        onTtsRemoteConsentChange={noop}
        onSourceChange={noop}
        onAddSource={noop}
        onRemoveSource={noop}
        onSubmit={noop}
        onReset={noop}
        onRefresh={noop}
      />,
    )
    expect(html).toContain('项目配置与来源')
    expect(html).toContain('当前有方案等待审批')
    expect(html).toContain('画面比例')
    expect(html).toContain('帧率（fps）')
    expect(html).toContain('预算上限')
    expect(html).toContain('付费调用前必须人工批准')
    expect(html).toContain('远程 TTS 外发授权')
    expect(html).toContain('允许将旁白文本发送到已配置的远程 TTS 服务')
    expect(html).toContain('本地 TTS 无需勾选')
    expect(html).toContain('来源一')
    expect(html).toContain('https://example.com/a')
    expect(html).toContain('移除来源 1')
    expect(html).toContain('data-primary="true" disabled=""><svg')

    const readOnly = renderToStaticMarkup(
      <ProjectEditorView
        form={form}
        disabled
        readOnlyReason="项目状态「running」不允许修改设置"
        awaitingApproval={false}
        saving={false}
        dirty
        notice="已保存"
        error={{ code: 'REVISION_CONFLICT', title: '乐观锁冲突', message: 'expectedRevision 已过期', hint: '请刷新', isRevisionConflict: true, isStaleProposal: false, requiresRefresh: true, blockingReasons: [] } as OpenMontageErrorInfo}
        onFieldChange={noop}
        onBudgetApprovalChange={noop}
        onTtsRemoteConsentChange={noop}
        onSourceChange={noop}
        onAddSource={noop}
        onRemoveSource={noop}
        onSubmit={noop}
        onReset={noop}
        onRefresh={noop}
      />,
    )
    expect(readOnly).toContain('项目状态「running」不允许修改设置')
    expect(readOnly).toContain('乐观锁冲突')
    expect(readOnly).toContain('刷新项目')
    expect(readOnly).toContain('已保存')
  })

  it('renders the stateful editor panel with current snapshot values and disabled save when clean', () => {
    const snapshot = snapshotOf()
    const html = renderToStaticMarkup(
      <ProjectEditorPanel snapshot={snapshot} onSnapshotChange={noop} onRefresh={noop} />,
    )
    expect(html).toContain('虚构排练项目')
    expect(html).toContain('虚构主题：固定时段排练')
    expect(html).toContain('10.00')
    expect(html).toContain('撤销未保存修改')
  })
})

describe('proposal review UI', () => {
  it('shows an empty state and requires a research brief before proposal generation', () => {
    const html = renderReview({ proposal: null })
    expect(html).toContain('尚未生成研究简报')
    expect(html).toContain('尚未生成可审核的创意方案')
    expect(html).toContain('请先生成研究简报。')
    expect(html).toContain('disabled="">生成创意方案</button>')
  })

  it('renders concepts, technical path, explicit unknown prices and requires runtime selection before approval', () => {
    const html = renderReview()
    expect(html).toContain('概念 1 · 当前选择')
    expect(html).toContain('数据开场')
    expect(html).toContain('幕后叙事')
    expect(html).toContain('选择理由：证据更直接')
    expect(html).toContain('用户修订：压缩开场')
    expect(html).toContain('image_selector · 可用')
    expect(html).toContain('video_selector · 不可用')
    expect(html).toContain('使用本地图表')
    expect(html).toContain('$1.25')
    expect(html).toContain('存在 2 个未知价格项')
    expect(html).toContain('未知价格不会按 $0 处理')
    expect(html).toContain('music_gen')
    expect(html).toContain('在预算上限内')
    expect(html).toContain('选择渲染运行时（双运行时可用，批准前必须显式选择）')
    expect(html).toContain('HyperFrames（推荐）')
    expect(html).toContain('disabled="">批准方案</button>')
    expect(html).not.toContain('disabled="">拒绝方案</button>')

    const selected = renderReview({ renderRuntime: 'hyperframes' })
    expect(selected).not.toContain('disabled="">批准方案</button>')
    expect(selected).toContain('data-primary="true">批准方案</button>')
  })

  it('disables approval for stale proposals and non-awaiting projects, and renders approval history', () => {
    const staleProposal = proposalFixture({ stale: true })
    const staleHtml = renderReview({ proposal: staleProposal })
    expect(staleHtml).toContain('审批已失效')
    expect(staleHtml).toContain('当前方案审批已失效')
    expect(staleHtml).toContain('项目设置或研究简报已变化，请重新生成并审批方案')
    expect(staleHtml).toContain('disabled="">拒绝方案</button>')
    expect(staleHtml).toContain('disabled="">批准方案</button>')

    const draftSnapshot = snapshotOf(projectRecord({ status: 'draft' }))
    const draftHtml = renderReview({ snapshot: draftSnapshot })
    expect(draftHtml).toContain('不在等待审批状态')
    expect(draftHtml).toContain('disabled="">批准方案</button>')
    expect(draftHtml).toContain('disabled="">拒绝方案</button>')

    const historySnapshot = snapshotOf()
    historySnapshot.approvals = [{
      id: 'approval-1',
      projectId: 'proj-ui-1',
      stageKey: 'proposal',
      stageRevision: 1,
      decision: 'approved',
      actor: 'reviewer',
      artifactHash: 'a'.repeat(64),
      budgetHash: 'd'.repeat(64),
      comment: '批准 hyperframes 路径',
      approvedAt: '2026-12-16T02:00:00.000Z',
    }]
    const historyHtml = renderReview({ snapshot: historySnapshot })
    expect(historyHtml).toContain('审批记录（1）')
    expect(historyHtml).toContain('批准 hyperframes 路径')
    expect(historyHtml).toContain('reviewer')
  })

  it('shows blocking errors with refresh affordance', () => {
    const snapshot = snapshotOf()
    const summary = summarizeProposal(proposalFixture())
    const runtimeChoices = resolveRuntimeChoices(summary, capabilityFixture())
    const html = renderToStaticMarkup(
      <ProposalReviewView
        snapshot={snapshot}
        proposal={proposalFixture()}
        summary={summary}
        proposalLoading={false}
        proposalError={null}
        capabilities={capabilityFixture()}
        capabilitiesLoading={false}
        capabilitiesError={null}
        researchArtifact={null}
        researchBusy={false}
        proposalBusy={false}
        actionBusy={null}
        actionError={{ code: 'REVISION_CONFLICT', title: '乐观锁冲突：项目已被更新', message: 'expectedRevision 已过期', hint: '请刷新项目获取最新 revision 后重试', isRevisionConflict: true, isStaleProposal: false, requiresRefresh: true, blockingReasons: [] }}
        notice={null}
        comment=""
        renderRuntime=""
        validationError={null}
        runtimeChoices={runtimeChoices}
        onCommentChange={noop}
        onRenderRuntimeChange={noop}
        onGenerateResearch={noop}
        onGenerateProposal={noop}
        onApprove={noop}
        onReject={noop}
        onRefreshProposal={noop}
      />,
    )
    expect(html).toContain('乐观锁冲突：项目已被更新')
    expect(html).toContain('expectedRevision 已过期')
    expect(html).toContain('刷新方案')
  })
})
