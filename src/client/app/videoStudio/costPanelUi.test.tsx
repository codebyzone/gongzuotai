import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HostError, type OpenMontageCostSummary, type OpenMontageSnapshot } from '../hostClient'
import { CostPanelView } from './CostPanel'
import { buildCostPanelModel } from './costPanelModel'
import { describeOpenMontageError } from './projectReviewModel'

const snapshot: OpenMontageSnapshot = {
  project: {
    id: 'proj-cost-ui-2',
    title: '虚构费用保护界面项目',
    pipeline: 'animated-explainer',
    engineCommit: 'commit-test',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 2,
    status: 'needs_reconciliation',
    currentStage: 'assets',
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: {
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
      providerPreferences: { image: 'muse' },
    },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:05:00.000Z',
    archivedAt: null,
  },
  revision: 2,
  stages: [],
  artifacts: [],
  approvals: [],
  costs: [],
  runs: [],
  activeRun: null,
  lastEventSeq: 3,
}

const summary: OpenMontageCostSummary = {
  budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
  budgetInvalid: false,
  primaryCurrency: 'USD',
  statusCounts: { reserved: 1, unknown: 1 },
  currencies: [
    {
      currency: 'USD',
      estimatedMinor: 1100,
      reservedMinor: 400,
      confirmedMinor: 0,
      unknownMinor: 700,
      committedMinor: 1100,
      budgetCapMinor: 1000,
      remainingMinor: 0,
      overByMinor: 100,
      overBudget: true,
      entryCount: 2,
      activeCount: 1,
      unknownCount: 1,
      remoteUnreconciledCount: 1,
      duplicateRetryBlockedCount: 2,
      statusCounts: { reserved: 1, unknown: 1 },
      providers: [
        {
          provider: 'muse',
          currency: 'USD',
          estimatedMinor: 400,
          reservedMinor: 400,
          confirmedMinor: 0,
          unknownMinor: 0,
          committedMinor: 400,
          entryCount: 1,
          activeCount: 1,
          unknownCount: 0,
          remoteUnreconciledCount: 0,
          duplicateRetryBlockedCount: 1,
        },
        {
          provider: 'remote-video',
          currency: 'USD',
          estimatedMinor: 700,
          reservedMinor: 0,
          confirmedMinor: 0,
          unknownMinor: 700,
          committedMinor: 700,
          entryCount: 1,
          activeCount: 0,
          unknownCount: 1,
          remoteUnreconciledCount: 1,
          duplicateRetryBlockedCount: 1,
        },
      ],
    },
  ],
  operations: [
    {
      operationId: 'op-reserved',
      provider: 'muse',
      currency: 'USD',
      status: 'reserved',
      estimatedMinor: 400,
      reservedMinor: 400,
      actualMinor: null,
      remoteJobId: null,
      active: true,
      unknown: false,
      duplicateRetryBlocked: true,
      retryableAfterFailure: false,
      remoteUnreconciled: false,
    },
    {
      operationId: 'op-unknown',
      provider: 'remote-video',
      currency: 'USD',
      status: 'unknown',
      estimatedMinor: 700,
      reservedMinor: 0,
      actualMinor: null,
      remoteJobId: 'remote-77',
      active: false,
      unknown: true,
      duplicateRetryBlocked: true,
      retryableAfterFailure: false,
      remoteUnreconciled: true,
    },
  ],
  planned: {
    artifactId: 'proposal-artifact-9',
    artifactRevision: 2,
    artifactStageKey: 'proposal',
    approved: false,
    approvalId: null,
    costModelPresent: true,
    costModelCurrency: 'USD',
    pricedItems: [
      {
        stage: 'script',
        tool: 'tts',
        operation: 'synthesize',
        provider: 'local-tts',
        currency: 'USD',
        estimatedMinor: 250,
        priceStatus: 'known',
        quantity: 1,
        note: '本机 TTS 估价',
      },
    ],
    unknownItems: [
      {
        stage: 'asset',
        tool: 'video_gen',
        operation: 'generate',
        provider: 'remote-video',
        priceStatus: 'unknown',
        reason: '未配置供应商价格',
      },
    ],
    estimatedByCurrency: [{ currency: 'USD', estimatedMinor: 250, itemCount: 1 }],
    unknownPriceCount: 1,
    paidTools: [
      { tool: 'tts', provider: 'local-tts', priceStatus: 'known', currency: 'USD', estimatedMinor: 250 },
      { tool: 'video_gen', provider: 'remote-video', priceStatus: 'unknown', currency: null, estimatedMinor: 0 },
    ],
    budgetHash: 'budget-hash',
    providerPreferencesHash: 'provider-hash',
    inputHash: 'input-hash',
  },
  protections: {
    blocked: true,
    requiresApproval: true,
    budgetChanged: true,
    providerChanged: true,
    paidToolsPendingApproval: [
      { tool: 'tts', provider: 'local-tts', priceStatus: 'known', currency: 'USD', estimatedMinor: 250 },
      { tool: 'video_gen', provider: 'remote-video', priceStatus: 'unknown', currency: null, estimatedMinor: 0 },
    ],
    approvedPaidToolCount: 0,
    approvedUnknownPriceCount: 0,
    issues: [
      {
        code: 'BUDGET_EXCEEDED',
        severity: 'block',
        title: '已超出预算上限（USD）',
        message: '已占用费用 1100 USD 超过预算上限 1000。',
        details: {},
      },
      {
        code: 'COST_RECONCILIATION_REQUIRED',
        severity: 'block',
        title: '存在未对账的未知或已提交费用（USD）',
        message: '1 项费用尚未对账，未知费用不会按 0 处理。',
        details: {},
      },
      {
        code: 'BUDGET_CHANGED',
        severity: 'approval_required',
        title: '项目预算已变化，需要重新批准方案',
        message: '必须重新生成并批准方案。',
        details: {},
      },
      {
        code: 'PROVIDER_CHANGED',
        severity: 'approval_required',
        title: 'Provider 配置已切换，需要重新批准方案',
        message: '继续执行前必须重新审批方案。',
        details: {},
      },
      {
        code: 'COST_DUPLICATE_RETRY',
        severity: 'warning',
        title: '已结算或进行中的费用操作禁止重复付费（USD）',
        message: '重复执行会被后端幂等键拒绝。',
        details: {},
      },
      {
        code: 'REMOTE_UNRECONCILED',
        severity: 'block',
        title: '远端任务尚未对账',
        message: '项目处于待对账状态。',
        details: {},
      },
    ],
  },
}

describe('CostPanelView', () => {
  it('renders cost protection states, exact amounts, per-provider table, planned tools and operations', () => {
    const model = buildCostPanelModel({ ...snapshot, costSummary: summary })
    const html = renderToStaticMarkup(
      <CostPanelView model={model} copied={false} onCopy={() => {}} onRefresh={() => {}} />,
    )
    expect(html).toContain('费用面板与付费保护')
    expect(html).toContain('COST PROTECTION')
    expect(html).toContain('复制脱敏费用摘要')
    expect(html).toContain('刷新费用状态')
    expect(html).toContain('已阻止继续执行')
    expect(html).toContain('USD 10.00')
    expect(html).toContain('USD 11.00')
    expect(html).toContain('USD 1.00')
    expect(html).toContain('USD 4.00')
    expect(html).toContain('USD 7.00')
    expect(html).toContain('BUDGET_EXCEEDED')
    expect(html).toContain('后端阻止')
    expect(html).toContain('COST_RECONCILIATION_REQUIRED')
    expect(html).toContain('BUDGET_CHANGED')
    expect(html).toContain('PROVIDER_CHANGED')
    expect(html).toContain('COST_DUPLICATE_RETRY')
    expect(html).toContain('REMOTE_UNRECONCILED')
    expect(html).toContain('需要批准')
    expect(html).toContain('按 Provider 费用')
    expect(html).toContain('remote-video')
    expect(html).toContain('muse')
    expect(html).toContain('data-label="Provider"')
    expect(html).toContain('方案成本模型与首次付费工具授权')
    expect(html).toContain('未知价格项（不按 0 元处理）')
    expect(html).toContain('未知（不按 0 计）')
    expect(html).toContain('本机 TTS 估价')
    expect(html).toContain('未配置供应商价格')
    expect(html).toContain('op-unknown')
    expect(html).toContain('remote-77')
    expect(html).toContain('未知费用待人工对账')
    expect(html).toContain('远端任务未对账')
    expect(html).toContain('禁止同操作重复付费')
    expect(html).toContain('金额展示示例')
    expect(html).toContain('全程整数运算')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('Infinity')
  })

  it('renders copied state and empty panel state safely', () => {
    const emptySnapshot: OpenMontageSnapshot = {
      ...snapshot,
      project: { ...snapshot.project, status: 'draft', settings: {} },
      costSummary: {
        ...summary,
        budget: null,
        primaryCurrency: null,
        currencies: [],
        operations: [],
        statusCounts: {},
        planned: null,
        protections: {
          blocked: false,
          requiresApproval: false,
          issues: [],
          budgetChanged: false,
          providerChanged: false,
          paidToolsPendingApproval: [],
          approvedPaidToolCount: 0,
          approvedUnknownPriceCount: 0,
        },
      },
    }
    const model = buildCostPanelModel(emptySnapshot)
    const html = renderToStaticMarkup(<CostPanelView model={model} copied onCopy={() => {}} />)
    expect(html).toContain('已复制摘要')
    expect(html).toContain('允许执行')
    expect(html).toContain('未设置预算上限')
    expect(html).toContain('暂无费用记录')
    expect(html).toContain('尚未生成方案成本模型')
    expect(html).toContain('暂无费用流水记录')
    expect(html).toContain('disabled=""')
  })

  it('describes new cost protection errors in Chinese with refresh guidance', () => {
    const error = (code: string) => describeOpenMontageError(new HostError('测试错误', 409, code))
    expect(error('COST_RECONCILIATION_REQUIRED')).toMatchObject({
      title: '存在未对账费用，已阻止继续执行',
      requiresRefresh: true,
    })
    expect(error('ASSET_COST_RECONCILIATION_REQUIRED')).toMatchObject({
      title: '存在未对账费用，已阻止继续执行',
      requiresRefresh: true,
    })
    expect(error('BUDGET_EXCEEDED')).toMatchObject({
      title: '超出预算上限，已阻止执行',
      requiresRefresh: true,
    })
    expect(error('COST_APPROVAL_REQUIRED')).toMatchObject({
      title: '付费工具需要先批准方案',
    })
    expect(error('COST_LEDGER_INVALID')).toMatchObject({
      title: '费用账本数据无效',
      requiresRefresh: true,
    })
  })
})
