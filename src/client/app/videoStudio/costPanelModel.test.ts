import { describe, expect, it } from 'vitest'
import type {
  OpenMontageCostSummary,
  OpenMontageProjectRecord,
  OpenMontageSnapshot,
} from '../hostClient'
import {
  buildCostPanelModel,
  costStatusLabel,
  costStatusTone,
  deriveFallbackCostSummary,
  formatMinorExact,
  formatMinorPlain,
} from './costPanelModel'

function project(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-cost-ui-1',
    title: '虚构费用面板项目',
    pipeline: 'animated-explainer',
    engineCommit: 'commit-test',
    manifestHash: '',
    agentKind: 'harness-headless',
    revision: 4,
    status: 'awaiting_approval',
    currentStage: 'proposal',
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
    ...overrides,
  }
}

function baseSnapshot(overrides: Partial<OpenMontageSnapshot> = {}): OpenMontageSnapshot {
  return {
    project: project(),
    revision: 4,
    stages: [],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 1,
    ...overrides,
  }
}

const summary: OpenMontageCostSummary = {
  budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
  budgetInvalid: false,
  primaryCurrency: 'USD',
  statusCounts: { reserved: 1, succeeded: 1, unknown: 1 },
  currencies: [
    {
      currency: 'USD',
      estimatedMinor: 1234,
      reservedMinor: 400,
      confirmedMinor: 500,
      unknownMinor: 250,
      committedMinor: 1150,
      budgetCapMinor: 1000,
      remainingMinor: 0,
      overByMinor: 150,
      overBudget: true,
      entryCount: 3,
      activeCount: 1,
      unknownCount: 1,
      remoteUnreconciledCount: 1,
      duplicateRetryBlockedCount: 2,
      statusCounts: { reserved: 1, succeeded: 1, unknown: 1 },
      providers: [
        {
          provider: 'muse',
          currency: 'USD',
          estimatedMinor: 900,
          reservedMinor: 400,
          confirmedMinor: 500,
          unknownMinor: 0,
          committedMinor: 900,
          entryCount: 2,
          activeCount: 1,
          unknownCount: 0,
          remoteUnreconciledCount: 0,
          duplicateRetryBlockedCount: 1,
        },
        {
          provider: 'remote-video',
          currency: 'USD',
          estimatedMinor: 334,
          reservedMinor: 0,
          confirmedMinor: 0,
          unknownMinor: 250,
          committedMinor: 250,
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
      operationId: 'op-succeeded',
      provider: 'muse',
      currency: 'USD',
      status: 'succeeded',
      estimatedMinor: 500,
      reservedMinor: 500,
      actualMinor: 500,
      remoteJobId: null,
      active: false,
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
      estimatedMinor: 334,
      reservedMinor: 0,
      actualMinor: null,
      remoteJobId: 'remote-9',
      active: false,
      unknown: true,
      duplicateRetryBlocked: true,
      retryableAfterFailure: false,
      remoteUnreconciled: true,
    },
  ],
  planned: {
    artifactId: 'artifact-proposal-1',
    artifactRevision: 3,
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
        message: '已占用费用 1150 USD 超过预算上限 1000，联系 sk-secret123456789 处理',
        details: {},
      },
      {
        code: 'COST_APPROVAL_REQUIRED',
        severity: 'approval_required',
        title: '首次使用付费工具需先批准方案',
        message: '方案包含 2 个付费或价格未知工具',
        details: {},
      },
    ],
  },
}

describe('costPanelModel formatting and fallback', () => {
  it('formats integer minor units exactly without Number float arithmetic', () => {
    expect(formatMinorExact(1234, 'USD')).toBe('USD 12.34')
    expect(formatMinorExact(5)).toBe('0.05')
    expect(formatMinorExact(0, 'CNY')).toBe('CNY 0.00')
    expect(formatMinorExact(9007199254740991, 'USD')).toBe('USD 90071992547409.91')
    expect(formatMinorPlain(100)).toBe('1.00')
    expect(formatMinorExact(-1, 'USD')).toBe('—')
    expect(formatMinorExact(12.5, 'USD')).toBe('—')
    expect(costStatusLabel('unknown')).toBe('未知（待对账）')
    expect(costStatusLabel('custom')).toBe('custom')
    expect(costStatusTone('unknown')).toBe('danger')
    expect(costStatusTone('custom')).toBe('muted')
  })

  it('uses host costSummary when present and builds exact card, provider, operation, issue and planned rows', () => {
    const model = buildCostPanelModel(baseSnapshot({ costSummary: summary }))
    expect(model.blocked).toBe(true)
    expect(model.requiresApproval).toBe(true)
    expect(model.budgetCapText).toBe('USD 10.00')
    expect(model.currencyCards[0]).toMatchObject({
      currency: 'USD',
      estimatedText: 'USD 12.34',
      reservedText: 'USD 4.00',
      confirmedText: 'USD 5.00',
      unknownText: 'USD 2.50',
      committedText: 'USD 11.50',
      budgetCapText: 'USD 10.00',
      remainingText: 'USD 0.00',
      overBudget: true,
      overBudgetText: 'USD 1.50',
    })
    expect(model.providerRows.map((row) => `${row.key}:${row.estimatedText}:${row.committedText}:${row.remoteUnreconciledCount}`)).toEqual([
      'USD:muse:USD 9.00:USD 9.00:0',
      'USD:remote-video:USD 3.34:USD 2.50:1',
    ])
    expect(model.operationRows.find((row) => row.operationId === 'op-unknown')).toMatchObject({
      statusLabel: '未知（待对账）',
      statusTone: 'danger',
      remoteJobId: 'remote-9',
      remoteUnreconciled: true,
      actualText: '尚未确认',
    })
    expect(model.operationRows.find((row) => row.operationId === 'op-unknown')?.flags).toEqual(expect.arrayContaining([
      '未知费用待人工对账',
      '远端任务未对账',
      '禁止同操作重复付费',
    ]))
    expect(model.issueRows[0]).toMatchObject({ code: 'BUDGET_EXCEEDED', severityLabel: '后端阻止', tone: 'danger' })
    expect(model.issueRows[0].message).not.toContain('sk-secret123456789')
    expect(model.issueRows[1].severityLabel).toBe('需要批准')
    expect(model.plannedEstimatedText).toBe('USD 2.50')
    expect(model.plannedPricedRows).toHaveLength(1)
    expect(model.plannedPricedRows[0]).toMatchObject({ tool: 'tts', priceStatusLabel: '已知价格', estimatedText: 'USD 2.50' })
    expect(model.plannedUnknownRows[0]).toMatchObject({ tool: 'video_gen', estimatedText: '未知（不按 0 计）' })
    expect(model.paidToolRows.map((row) => row.estimatedText)).toEqual(['USD 2.50', '未知（不按 0 计）'])
    expect(model.copyText).toContain('预算上限：USD 10.00')
    expect(model.copyText).toContain('预算上限 USD 10.00 · 超出 USD 1.50')
    expect(model.copyText).toContain('USD 11.50')
    expect(model.copyText).toContain('超出 USD 1.50')
    expect(model.copyText).toContain('[后端阻止] BUDGET_EXCEEDED')
    expect(model.copyText).not.toContain('sk-secret123456789')
  })

  it('derives an integer-safe fallback summary when host snapshot omits costSummary', () => {
    const snapshot = baseSnapshot({
      costs: [
        {
          id: 'c1',
          projectId: 'proj-cost-ui-1',
          operationId: 'op-reserved',
          provider: 'muse',
          currency: 'USD',
          estimatedMinor: 400,
          reservedMinor: 400,
          actualMinor: null,
          status: 'reserved',
          remoteJobId: null,
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
        {
          id: 'c2',
          projectId: 'proj-cost-ui-1',
          operationId: 'op-unknown',
          provider: 'remote-video',
          currency: 'USD',
          estimatedMinor: 700,
          reservedMinor: 0,
          actualMinor: null,
          status: 'unknown',
          remoteJobId: 'remote-1',
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
        {
          id: 'c3',
          projectId: 'proj-cost-ui-1',
          operationId: 'op-failed-free',
          provider: 'local-tts',
          currency: 'USD',
          estimatedMinor: 200,
          reservedMinor: 200,
          actualMinor: 0,
          status: 'failed',
          remoteJobId: null,
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    })
    const fallback = deriveFallbackCostSummary(snapshot)
    expect(fallback.currencies[0]).toMatchObject({
      currency: 'USD',
      estimatedMinor: 1100,
      reservedMinor: 400,
      confirmedMinor: 0,
      unknownMinor: 700,
      committedMinor: 1100,
      budgetCapMinor: 1000,
      overBudget: true,
      overByMinor: 100,
    })
    expect(fallback.operations.find((item) => item.operationId === 'op-failed-free')).toMatchObject({
      retryableAfterFailure: true,
      duplicateRetryBlocked: false,
    })
    expect(fallback.protections.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      'BUDGET_EXCEEDED',
      'COST_RECONCILIATION_REQUIRED',
      'COST_DUPLICATE_RETRY',
    ]))
    expect(fallback.protections.blocked).toBe(true)

    const model = buildCostPanelModel(snapshot)
    expect(model.blocked).toBe(true)
    expect(model.currencyCards[0].committedText).toBe('USD 11.00')
    expect(model.currencyCards[0].overBudgetText).toBe('USD 1.00')
    expect(model.operationRows.map((row) => row.operationId)).toEqual(['op-failed-free', 'op-reserved', 'op-unknown'])
  })

  it('treats malformed budget as invalid and empty snapshot as no cost data', () => {
    const invalid = baseSnapshot({
      project: project({ settings: { budget: { currency: 'usd', capMinor: 12.5, requirePaidApproval: true } } }),
    })
    const fallback = deriveFallbackCostSummary(invalid)
    expect(fallback.budget).toBeNull()
    expect(fallback.budgetInvalid).toBe(true)
    expect(fallback.protections.issues.find((issue) => issue.code === 'BUDGET_INVALID')?.severity).toBe('block')

    const empty = buildCostPanelModel(baseSnapshot())
    expect(empty.hasAnyCostData).toBe(false)
    expect(empty.blocked).toBe(false)
    expect(empty.requiresApproval).toBe(false)
    expect(empty.currencyCards).toEqual([])
    expect(empty.providerRows).toEqual([])
    expect(empty.operationRows).toEqual([])
    expect(empty.issueRows).toEqual([])
    expect(empty.copyText).toContain('预算上限：USD 10.00')
  })
})
