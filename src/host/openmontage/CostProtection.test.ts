import { describe, expect, it } from 'vitest'
import type {
  VideoArtifactRecord,
  VideoCostRecord,
  VideoProjectRecord,
} from '../storage/videoProjectRepository'
import {
  CostProtectionError,
  assertBudgetAllowsAdditional,
  addMinorAmounts,
  assertNoUnreconciledCosts,
  buildCostSummary,
  extractApprovedCostAuthorization,
  findUnauthorizedCostTasks,
  parseStrictBudget,
  budgetHashForSettings,
  providerPreferencesHashForSettings,
  requireMinorAmount,
  summarizeCurrencyLedger,
  sumMinorAmounts,
} from './CostProtection'

const NOW = '2026-12-16T00:00:00.000Z'

function project(overrides: Partial<VideoProjectRecord> = {}): VideoProjectRecord {
  return {
    id: 'proj-cost',
    title: '匿名费用测试项目',
    pipeline: 'demo-pipeline',
    engineCommit: 'abc123',
    manifestHash: 'manifest',
    agentKind: 'openmontage',
    revision: 1,
    status: 'draft',
    currentStage: null,
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    ...overrides,
  }
}

function cost(overrides: Partial<VideoCostRecord> & Pick<VideoCostRecord, 'operationId'>): VideoCostRecord {
  return {
    id: `cost-${overrides.operationId}`,
    projectId: 'proj-cost',
    provider: 'openmontage',
    currency: 'USD',
    estimatedMinor: 100,
    reservedMinor: 100,
    actualMinor: null,
    status: 'reserved',
    remoteJobId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function proposalArtifact(metadata: Record<string, unknown>, overrides: Partial<VideoArtifactRecord> = {}): VideoArtifactRecord {
  return {
    id: 'artifact-proposal',
    projectId: 'proj-cost',
    stageKey: 'proposal',
    type: 'proposal_packet',
    artifactRevision: 3,
    relativePath: 'proposal/packet.json',
    sha256: 'sha',
    mime: 'application/json',
    sizeBytes: 10,
    metadata,
    assetId: null,
    createdAt: NOW,
    ...overrides,
  }
}

const costModelMetadata = {
  costModel: {
    currency: 'USD',
    pricedItems: [
      { stage: 'script', tool: 'tts', operation: 'synthesize', provider: 'local-tts', currency: 'USD', estimatedMinor: 250, priceStatus: 'known', quantity: 1, note: '本机 TTS 估价' },
      { stage: 'asset', tool: 'image', operation: 'generate', provider: 'muse', currency: 'USD', estimatedMinor: 120, priceStatus: 'known', quantity: 2, note: null },
    ],
    unknownItems: [
      { stage: 'asset', tool: 'video_gen', operation: 'generate', provider: 'remote-video', priceStatus: 'unknown', reason: '未配置供应商价格' },
    ],
  },
}

describe('CostProtection integer minor helpers and strict budget', () => {
  it('adds safe non-negative integer minor amounts without float drift and rejects invalid values', () => {
    expect(parseStrictBudget({ currency: 'USD', capMinor: 1000, requirePaidApproval: true })).toEqual({
      currency: 'USD',
      capMinor: 1000,
      requirePaidApproval: true,
    })
    expect(parseStrictBudget({ currency: 'usd', capMinor: 1000, requirePaidApproval: true })).toBeNull()
    expect(parseStrictBudget({ currency: 'USD', capMinor: 10.5, requirePaidApproval: true })).toBeNull()
    expect(parseStrictBudget({ currency: 'USD', capMinor: -1, requirePaidApproval: true })).toBeNull()
    expect(parseStrictBudget({ currency: 'USD', capMinor: 1000 })).toBeNull()
    expect(parseStrictBudget({ currency: 'USD', capMinor: 1e20, requirePaidApproval: false })).toBeNull()

    expect(() => parseStrictBudget({ currency: 'USD', capMinor: 0, requirePaidApproval: false })).not.toThrow()
    expect(budgetHashForSettings({ budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true }, other: 1 }))
      .toBe(budgetHashForSettings({ budget: { requirePaidApproval: true, capMinor: 1000, currency: 'USD' } }))
    expect(budgetHashForSettings({ budget: { currency: 'USD', capMinor: 1001, requirePaidApproval: true } }))
      .not.toBe(budgetHashForSettings({ budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true } }))
    expect(providerPreferencesHashForSettings({ providerPreferences: { image: 'muse' } }))
      .not.toBe(providerPreferencesHashForSettings({ providerPreferences: { image: 'local' } }))
    expect(addMinorAmounts(1234, 568)).toBe(1802)
    expect(sumMinorAmounts([1, 2, 3, 999])).toBe(1005)
    expect(requireMinorAmount(0, '零')).toBe(0)
    expect(() => requireMinorAmount(1.5, '小数')).toThrowError(CostProtectionError)
    expect(() => addMinorAmounts(Number.MAX_SAFE_INTEGER, 1)).toThrowError(CostProtectionError)
  })

  it('blocks over-budget additions using exact committed + requested integers', () => {
    const budget = { currency: 'USD', capMinor: 1000, requirePaidApproval: true }
    const costs = [
      cost({ operationId: 'op-reserved', estimatedMinor: 400, reservedMinor: 400, status: 'reserved' }),
      cost({ operationId: 'op-succeeded', estimatedMinor: 300, reservedMinor: 300, actualMinor: 250, status: 'succeeded' }),
      cost({ operationId: 'op-unknown', estimatedMinor: 300, reservedMinor: 250, status: 'unknown' }),
    ]
    expect(summarizeCurrencyLedger(costs, 'USD')).toMatchObject({
      estimatedMinor: 1000,
      reservedMinor: 400,
      confirmedMinor: 250,
      unknownMinor: 250,
      committedMinor: 900,
      entryCount: 3,
      unknownCount: 1,
      activeCount: 1,
    })
    expect(() => assertBudgetAllowsAdditional(costs, budget, { USD: 100 })).not.toThrow()
    try {
      assertBudgetAllowsAdditional(costs, budget, { USD: 101 })
      throw new Error('expected budget exceeded')
    } catch (error) {
      expect(error).toBeInstanceOf(CostProtectionError)
      const detailed = error as CostProtectionError
      expect(detailed.code).toBe('BUDGET_EXCEEDED')
      expect(detailed.details).toMatchObject({
        currency: 'USD',
        committedMinor: 900,
        reservedMinor: 400,
        confirmedMinor: 250,
        unknownMinor: 250,
        requestedMinor: 101,
        totalMinor: 1001,
        capMinor: 1000,
        overByMinor: 1,
      })
    }
  })

  it('treats unknown and submitted costs as unreconciled', () => {
    expect(() => assertNoUnreconciledCosts([
      cost({ operationId: 'op-ok', status: 'succeeded', actualMinor: 100 }),
    ])).not.toThrow()
    for (const status of ['unknown', 'submitted'] as const) {
      try {
        assertNoUnreconciledCosts([
          cost({ operationId: `op-${status}`, status, remoteJobId: status === 'submitted' ? 'job-1' : null }),
        ])
        throw new Error('expected reconciliation error')
      } catch (error) {
        expect(error).toBeInstanceOf(CostProtectionError)
        const detailed = error as CostProtectionError
        expect(detailed.code).toBe('COST_RECONCILIATION_REQUIRED')
        expect(detailed.details?.operationIds).toEqual([`op-${status}`])
        expect(detailed.details?.unknownMinorByCurrency).toEqual({ USD: 100 })
      }
    }
  })
})

describe('CostProtection summary and issues', () => {
  it('reports exact per-provider/per-currency totals and protection issues', () => {
    const costs = [
      cost({ operationId: 'op-muse-done', provider: 'muse', estimatedMinor: 500, reservedMinor: 500, actualMinor: 480, status: 'succeeded' }),
      cost({ operationId: 'op-muse-reserved', provider: 'muse', estimatedMinor: 400, reservedMinor: 400, status: 'reserved' }),
      cost({ operationId: 'op-remote-unknown', provider: 'remote-video', estimatedMinor: 300, reservedMinor: 250, status: 'unknown' }),
      cost({ operationId: 'op-tts-failed', provider: 'local-tts', estimatedMinor: 200, reservedMinor: 200, actualMinor: 0, status: 'failed' }),
      cost({ operationId: 'op-tts-retry', provider: 'local-tts', estimatedMinor: 200, reservedMinor: 200, status: 'reserved' }),
    ]
    const summary = buildCostSummary({
      project: project({ settings: { budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true } } }),
      costs,
      artifacts: [],
    })
    expect(summary.budget).toEqual({ currency: 'USD', capMinor: 1000, requirePaidApproval: true })
    expect(summary.budgetInvalid).toBe(false)
    expect(summary.currencies).toHaveLength(1)
    const usd = summary.currencies[0]
    expect(usd).toMatchObject({
      currency: 'USD',
      estimatedMinor: 1400,
      reservedMinor: 600,
      confirmedMinor: 480,
      unknownMinor: 250,
      committedMinor: 1330,
      budgetCapMinor: 1000,
      remainingMinor: 0,
      overByMinor: 330,
      overBudget: true,
      entryCount: 5,
      activeCount: 2,
      unknownCount: 1,
      remoteUnreconciledCount: 1,
    })
    expect(usd.providers.map((item) => [item.provider, item.estimatedMinor, item.reservedMinor, item.confirmedMinor, item.unknownMinor, item.committedMinor])).toEqual([
      ['local-tts', 200, 200, 0, 0, 200],
      ['muse', 900, 400, 480, 0, 880],
      ['remote-video', 300, 0, 0, 250, 250],
    ])
    const operation = summary.operations.find((item) => item.operationId === 'op-tts-failed')
    expect(operation).toMatchObject({ duplicateRetryBlocked: false, retryableAfterFailure: true })
    const unknown = summary.operations.find((item) => item.operationId === 'op-remote-unknown')
    expect(unknown).toMatchObject({ unknown: true, remoteUnreconciled: true, duplicateRetryBlocked: true })
    const codes = summary.protections.issues.map((issue) => `${issue.code}:${issue.severity}`)
    expect(codes).toContain('BUDGET_EXCEEDED:block')
    expect(codes).toContain('COST_RECONCILIATION_REQUIRED:block')
    expect(codes).toContain('COST_DUPLICATE_RETRY:warning')
    expect(codes).toContain('REMOTE_UNRECONCILED:block')
    expect(summary.protections.blocked).toBe(true)
    expect(summary.protections.requiresApproval).toBe(false)
    expect(summary.statusCounts).toEqual({ succeeded: 1, reserved: 2, unknown: 1, failed: 1 })
  })

  it('flags malformed budget, needs_reconciliation status, and submitted remote costs as blocked', () => {
    const invalid = buildCostSummary({
      project: project({ settings: { budget: { currency: 'USD', capMinor: 12.5, requirePaidApproval: true } } }),
      costs: [],
      artifacts: [],
    })
    expect(invalid.budget).toBeNull()
    expect(invalid.budgetInvalid).toBe(true)
    expect(invalid.protections.issues.find((issue) => issue.code === 'BUDGET_INVALID')).toMatchObject({ severity: 'block' })
    expect(invalid.protections.blocked).toBe(true)

    const submitted = buildCostSummary({
      project: project({ status: 'needs_reconciliation' }),
      costs: [cost({ operationId: 'op-submitted', status: 'submitted', remoteJobId: 'remote-1' })],
      artifacts: [],
    })
    expect(submitted.operations[0].remoteUnreconciled).toBe(true)
    expect(submitted.protections.issues.map((issue) => issue.code)).toContain('REMOTE_UNRECONCILED')
    expect(submitted.protections.issues.find((issue) => issue.code === 'COST_RECONCILIATION_REQUIRED')?.details.operationIds).toEqual(['op-submitted'])
    expect(submitted.protections.blocked).toBe(true)
  })

  it('lists planned priced/unknown tools, approval issues, and detects budget/provider changes', () => {
    const settings = {
      budget: { currency: 'USD', capMinor: 5000, requirePaidApproval: true },
      providerPreferences: { image: 'muse' },
    }
    const budgetHash = budgetHashForSettings(settings)
    const providerPreferencesHash = providerPreferencesHashForSettings(settings)
    const pending = buildCostSummary({
      project: project({ settings }),
      costs: [],
      artifacts: [proposalArtifact({ ...costModelMetadata, budgetHash, providerPreferencesHash })],
    })
    expect(pending.planned).toMatchObject({
      artifactId: 'artifact-proposal',
      artifactRevision: 3,
      approved: false,
      unknownPriceCount: 1,
      budgetHash,
      providerPreferencesHash,
    })
    expect(pending.planned?.estimatedByCurrency).toEqual([{ currency: 'USD', estimatedMinor: 370, itemCount: 2 }])
    expect(pending.planned?.paidTools).toEqual([
      { tool: 'image', provider: 'muse', priceStatus: 'known', currency: 'USD', estimatedMinor: 120 },
      { tool: 'tts', provider: 'local-tts', priceStatus: 'known', currency: 'USD', estimatedMinor: 250 },
      { tool: 'video_gen', provider: 'remote-video', priceStatus: 'unknown', currency: null, estimatedMinor: 0 },
    ])
    expect(pending.protections.requiresApproval).toBe(true)
    expect(pending.protections.paidToolsPendingApproval).toHaveLength(3)
    expect(pending.protections.issues.map((issue) => `${issue.code}:${issue.severity}`)).toEqual(expect.arrayContaining([
      'UNKNOWN_PRICE:approval_required',
      'COST_APPROVAL_REQUIRED:approval_required',
    ]))
    expect(pending.protections.blocked).toBe(false)

    const approvedMeta = {
      ...costModelMetadata,
      generationMode: 'approved-proposal',
      approvalId: 'approval-1',
      budgetHash,
      providerPreferencesHash,
    }
    const approved = buildCostSummary({
      project: project({ settings }),
      costs: [],
      artifacts: [proposalArtifact(approvedMeta)],
    })
    expect(approved.planned?.approved).toBe(true)
    expect(approved.protections.paidToolsPendingApproval).toEqual([])
    expect(approved.protections.approvedPaidToolCount).toBe(3)
    expect(approved.protections.approvedUnknownPriceCount).toBe(1)
    expect(approved.protections.requiresApproval).toBe(false)

    const changedBudget = buildCostSummary({
      project: project({ settings: { ...settings, budget: { currency: 'USD', capMinor: 6000, requirePaidApproval: true } } }),
      costs: [],
      artifacts: [proposalArtifact(approvedMeta)],
    })
    expect(changedBudget.protections.budgetChanged).toBe(true)
    expect(changedBudget.protections.providerChanged).toBe(false)
    expect(changedBudget.protections.issues.map((issue) => issue.code)).toContain('BUDGET_CHANGED')
    expect(changedBudget.protections.requiresApproval).toBe(true)

    const changedProvider = buildCostSummary({
      project: project({ settings: { ...settings, providerPreferences: { image: 'local' } } }),
      costs: [],
      artifacts: [proposalArtifact(approvedMeta)],
    })
    expect(changedProvider.protections.providerChanged).toBe(true)
    expect(changedProvider.protections.issues.map((issue) => issue.code)).toContain('PROVIDER_CHANGED')
  })
})

describe('CostProtection approved authorization checks', () => {
  it('extracts explicit authorized tools and finds missing approval, unauthorized tools and provider mismatches', () => {
    const metadata = {
      ...costModelMetadata,
      generationMode: 'approved-proposal',
      approvalId: 'approval-1',
      budgetHash: 'bhash',
      providerPreferencesHash: 'phash',
      costAuthorization: {
        approvalId: 'approval-1',
        approvedAt: NOW,
        actor: 'reviewer',
        budgetHash: 'bhash',
        providerPreferencesHash: 'phash',
        unknownPriceCount: 1,
        unknownPricesAcknowledged: true,
        authorizedTools: [
          { tool: 'tts', provider: 'local-tts', priceStatus: 'known', currency: 'USD', estimatedMinor: 250 },
          { tool: 'video_gen', provider: 'remote-video', priceStatus: 'unknown', currency: null, estimatedMinor: 0 },
        ],
      },
    }
    const auth = extractApprovedCostAuthorization(metadata)
    expect(auth).toMatchObject({
      approvalId: 'approval-1',
      approved: true,
      budgetHash: 'bhash',
      providerPreferencesHash: 'phash',
      unknownPriceCount: 1,
      unknownPricesAcknowledged: true,
    })
    expect(auth?.authorizedTools.map((item) => item.tool)).toEqual(['tts', 'video_gen'])

    expect(findUnauthorizedCostTasks(null, [{ toolName: 'tts', provider: 'local-tts' }, { toolName: 'tts', provider: 'local-tts' }])).toEqual({
      missingApproval: true,
      unauthorizedTools: [{ toolName: 'tts', provider: 'local-tts' }],
      providerMismatches: [],
    })
    expect(findUnauthorizedCostTasks(auth, [
      { toolName: 'tts', provider: 'local-tts' },
      { toolName: 'video_gen', provider: 'remote-video' },
      { toolName: 'image', provider: 'muse' },
      { toolName: 'tts', provider: 'other-tts' },
    ])).toEqual({
      missingApproval: false,
      unauthorizedTools: [{ toolName: 'image', provider: 'muse' }],
      providerMismatches: [{ toolName: 'tts', expectedProvider: 'local-tts', actualProvider: 'other-tts' }],
    })
    expect(extractApprovedCostAuthorization({ ...costModelMetadata, generationMode: 'proposal' })).toBeNull()
    expect(extractApprovedCostAuthorization({ ...costModelMetadata, approvalId: 'approval-without-explicit-auth' })?.authorizedTools.map((item) => item.tool))
      .toEqual(['tts', 'image', 'video_gen'])
  })
})
