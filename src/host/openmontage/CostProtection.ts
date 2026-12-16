import { createHash } from 'node:crypto'
import type {
  VideoArtifactRecord,
  VideoCostRecord,
  VideoCostStatus,
  VideoProjectRecord,
  VideoRunRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>

export type CostProtectionErrorCode =
  | 'BUDGET_EXCEEDED'
  | 'COST_RECONCILIATION_REQUIRED'
  | 'COST_APPROVAL_REQUIRED'
  | 'COST_LEDGER_INVALID'

export class CostProtectionError extends Error {
  constructor(
    readonly code: CostProtectionErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'CostProtectionError'
  }
}

export interface StrictCostBudget {
  currency: string
  capMinor: number
  requirePaidApproval: boolean
}

export interface CostOperationProtection {
  operationId: string
  provider: string
  currency: string
  status: VideoCostStatus
  estimatedMinor: number
  reservedMinor: number
  actualMinor: number | null
  remoteJobId: string | null
  active: boolean
  unknown: boolean
  duplicateRetryBlocked: boolean
  retryableAfterFailure: boolean
  remoteUnreconciled: boolean
}

export interface CostProviderSummary {
  provider: string
  currency: string
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
  entryCount: number
  activeCount: number
  unknownCount: number
  remoteUnreconciledCount: number
  duplicateRetryBlockedCount: number
}

export interface CostCurrencySummary {
  currency: string
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
  budgetCapMinor: number | null
  remainingMinor: number | null
  overByMinor: number
  overBudget: boolean
  entryCount: number
  activeCount: number
  unknownCount: number
  remoteUnreconciledCount: number
  duplicateRetryBlockedCount: number
  statusCounts: Record<string, number>
  providers: CostProviderSummary[]
}

export interface PlannedPricedCostItem {
  stage: string
  tool: string
  operation: string
  provider: string
  currency: string
  estimatedMinor: number
  priceStatus: 'free' | 'known'
  quantity: number | null
  note: string | null
}

export interface PlannedUnknownCostItem {
  stage: string
  tool: string
  operation: string
  provider: string
  priceStatus: 'unknown'
  reason: string
}

export interface PlannedPaidTool {
  tool: string
  provider: string
  priceStatus: 'known' | 'unknown'
  currency: string | null
  estimatedMinor: number
}

export interface PlannedCurrencyEstimate {
  currency: string
  estimatedMinor: number
  itemCount: number
}

export interface PlannedCostSummary {
  artifactId: string | null
  artifactRevision: number | null
  artifactStageKey: string | null
  approved: boolean
  approvalId: string | null
  costModelPresent: boolean
  costModelCurrency: string | null
  pricedItems: PlannedPricedCostItem[]
  unknownItems: PlannedUnknownCostItem[]
  estimatedByCurrency: PlannedCurrencyEstimate[]
  unknownPriceCount: number
  paidTools: PlannedPaidTool[]
  budgetHash: string | null
  providerPreferencesHash: string | null
  inputHash: string | null
}

export type CostProtectionIssueCode =
  | 'BUDGET_EXCEEDED'
  | 'COST_RECONCILIATION_REQUIRED'
  | 'REMOTE_UNRECONCILED'
  | 'COST_DUPLICATE_RETRY'
  | 'UNKNOWN_PRICE'
  | 'COST_APPROVAL_REQUIRED'
  | 'BUDGET_CHANGED'
  | 'PROVIDER_CHANGED'
  | 'BUDGET_INVALID'

export interface CostProtectionIssue {
  code: CostProtectionIssueCode
  severity: 'block' | 'approval_required' | 'warning'
  title: string
  message: string
  details: Record<string, unknown>
}

export interface CostProtectionState {
  blocked: boolean
  requiresApproval: boolean
  issues: CostProtectionIssue[]
  budgetChanged: boolean
  providerChanged: boolean
  paidToolsPendingApproval: PlannedPaidTool[]
  approvedPaidToolCount: number
  approvedUnknownPriceCount: number
}

export interface CostSummary {
  budget: StrictCostBudget | null
  budgetInvalid: boolean
  currencies: CostCurrencySummary[]
  primaryCurrency: string | null
  operations: CostOperationProtection[]
  statusCounts: Record<string, number>
  planned: PlannedCostSummary | null
  protections: CostProtectionState
}

export interface CurrencyLedgerTotals {
  currency: string
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
  entryCount: number
  unknownCount: number
  activeCount: number
}

export interface ApprovedCostAuthorization {
  approvalId: string | null
  approved: boolean
  budgetHash: string | null
  providerPreferencesHash: string | null
  unknownPriceCount: number
  unknownPricesAcknowledged: boolean
  authorizedTools: Array<{
    tool: string
    provider: string
    priceStatus: 'free' | 'known' | 'unknown'
    currency: string | null
    estimatedMinor: number
  }>
}

export function isMinorAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function requireMinorAmount(value: unknown, label: string): number {
  if (!isMinorAmount(value)) {
    throw new CostProtectionError('COST_LEDGER_INVALID', `${label} 必须是非负安全整数最小货币单位`)
  }
  return value
}

export function addMinorAmounts(a: number, b: number, label = '金额合计'): number {
  const left = requireMinorAmount(a, label)
  const right = requireMinorAmount(b, label)
  const sum = left + right
  if (!Number.isSafeInteger(sum)) {
    throw new CostProtectionError('COST_LEDGER_INVALID', `${label} 超出安全整数范围`)
  }
  return sum
}

export function sumMinorAmounts(values: Iterable<number>, label = '金额合计'): number {
  let total = 0
  for (const value of values) total = addMinorAmounts(total, value, label)
  return total
}

export function parseStrictBudget(value: unknown): StrictCostBudget | null {
  if (!isPlainObject(value)) return null
  const currency = typeof value.currency === 'string' ? value.currency.trim() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return null
  if (!isMinorAmount(value.capMinor)) return null
  if (typeof value.requirePaidApproval !== 'boolean') return null
  return {
    currency,
    capMinor: value.capMinor,
    requirePaidApproval: value.requirePaidApproval,
  }
}

export function isMalformedBudget(value: unknown): boolean {
  return value !== undefined && value !== null && parseStrictBudget(value) === null
}

export function canonicalJsonForCost(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonForCost(item)).join(',')}]`
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJsonForCost(value[key])}`).join(',')}}`
  }
  return 'null'
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

export function budgetHashForSettings(settings: unknown): string {
  const value = isPlainObject(settings) ? settings.budget ?? null : null
  return sha256Hex(canonicalJsonForCost(value))
}

export function providerPreferencesHashForSettings(settings: unknown): string {
  const value = isPlainObject(settings) ? settings.providerPreferences ?? null : null
  return sha256Hex(canonicalJsonForCost(value))
}

export function summarizeCurrencyLedger(costs: VideoCostRecord[], currency: string): CurrencyLedgerTotals {
  let estimatedMinor = 0
  let reservedMinor = 0
  let confirmedMinor = 0
  let unknownMinor = 0
  let entryCount = 0
  let unknownCount = 0
  let activeCount = 0
  for (const cost of costs) {
    if (cost.currency !== currency) continue
    entryCount += 1
    const estimated = requireMinorAmount(cost.estimatedMinor, `费用 ${cost.operationId} 的 estimatedMinor`)
    const reserved = requireMinorAmount(cost.reservedMinor, `费用 ${cost.operationId} 的 reservedMinor`)
    const actual = cost.actualMinor === null ? null : requireMinorAmount(cost.actualMinor, `费用 ${cost.operationId} 的 actualMinor`)
    if (isLiveCostStatus(cost.status)) estimatedMinor = addMinorAmounts(estimatedMinor, estimated)
    if (cost.status === 'reserved' || cost.status === 'submitted') {
      reservedMinor = addMinorAmounts(reservedMinor, reserved)
      activeCount += 1
    }
    if (cost.status === 'succeeded' || cost.status === 'reconciled') {
      confirmedMinor = addMinorAmounts(confirmedMinor, actual ?? 0)
    }
    if (cost.status === 'unknown') {
      unknownMinor = addMinorAmounts(unknownMinor, unknownExposure(cost, estimated, reserved))
      unknownCount += 1
    }
  }
  const committedMinor = addMinorAmounts(
    addMinorAmounts(reservedMinor, confirmedMinor),
    unknownMinor,
  )
  return {
    currency,
    estimatedMinor,
    reservedMinor,
    confirmedMinor,
    unknownMinor,
    committedMinor,
    entryCount,
    unknownCount,
    activeCount,
  }
}

export function assertNoUnreconciledCosts(costs: VideoCostRecord[]): void {
  const unknown = costs.filter((cost) => cost.status === 'unknown' || cost.status === 'submitted')
  if (unknown.length === 0) return
  const byCurrency = new Map<string, number[]>()
  for (const cost of unknown) {
    const reserved = requireMinorAmount(cost.reservedMinor, `费用 ${cost.operationId} 的 reservedMinor`)
    const estimated = requireMinorAmount(cost.estimatedMinor, `费用 ${cost.operationId} 的 estimatedMinor`)
    const exposure = cost.status === 'unknown' ? unknownExposure(cost, estimated, reserved) : reserved
    const list = byCurrency.get(cost.currency) ?? []
    list.push(exposure)
    byCurrency.set(cost.currency, list)
  }
  const unknownTotals: Record<string, number> = {}
  for (const [currency, values] of byCurrency.entries()) unknownTotals[currency] = sumMinorAmounts(values)
  throw new CostProtectionError(
    'COST_RECONCILIATION_REQUIRED',
    `存在 ${unknown.length} 项未对账的未知或已提交费用，禁止继续执行或审批；请先人工核对远端任务与费用记录`,
    {
      operationIds: unknown.map((cost) => cost.operationId),
      unknownMinorByCurrency: unknownTotals,
      statuses: unknown.map((cost) => ({ operationId: cost.operationId, status: cost.status })),
    },
  )
}

export function assertBudgetAllowsAdditional(
  costs: VideoCostRecord[],
  budget: StrictCostBudget | null,
  additionalByCurrency: Record<string, number> = {},
): void {
  if (!budget) return
  const summary = summarizeCurrencyLedger(costs, budget.currency)
  const requested = requireMinorAmount(additionalByCurrency[budget.currency] ?? 0, '追加预算金额')
  const total = addMinorAmounts(summary.committedMinor, requested)
  if (total > budget.capMinor) {
    throw new CostProtectionError(
      'BUDGET_EXCEEDED',
      `已占用费用 ${total} ${budget.currency}（预留/已预留 ${summary.reservedMinor}，已确认 ${summary.confirmedMinor}，未知 ${summary.unknownMinor}）超过预算上限 ${budget.capMinor}`,
      {
        currency: budget.currency,
        committedMinor: summary.committedMinor,
        reservedMinor: summary.reservedMinor,
        confirmedMinor: summary.confirmedMinor,
        unknownMinor: summary.unknownMinor,
        requestedMinor: requested,
        totalMinor: total,
        capMinor: budget.capMinor,
        overByMinor: total - budget.capMinor,
      },
    )
  }
}

export function buildCostSummary(input: {
  project: VideoProjectRecord
  costs: VideoCostRecord[]
  artifacts: VideoArtifactRecord[]
  activeRun?: VideoRunRecord | null
}): CostSummary {
  const { project, costs, artifacts, activeRun = null } = input
  const budgetRaw = isPlainObject(project.settings) ? project.settings.budget : undefined
  const budget = parseStrictBudget(budgetRaw)
  const budgetInvalid = isMalformedBudget(budgetRaw)

  const operations: CostOperationProtection[] = costs.map((cost) => {
    const estimatedMinor = requireMinorAmount(cost.estimatedMinor, `费用 ${cost.operationId} 的 estimatedMinor`)
    const reservedMinor = requireMinorAmount(cost.reservedMinor, `费用 ${cost.operationId} 的 reservedMinor`)
    const actualMinor = cost.actualMinor === null
      ? null
      : requireMinorAmount(cost.actualMinor, `费用 ${cost.operationId} 的 actualMinor`)
    const active = cost.status === 'reserved' || cost.status === 'submitted'
    const unknown = cost.status === 'unknown'
    const canRetry = (cost.status === 'failed' || cost.status === 'cancelled' || cost.status === 'released')
      && (actualMinor ?? 0) === 0
    return {
      operationId: cost.operationId,
      provider: cost.provider || 'openmontage',
      currency: cost.currency,
      status: cost.status,
      estimatedMinor,
      reservedMinor,
      actualMinor,
      remoteJobId: cost.remoteJobId ?? null,
      active,
      unknown,
      duplicateRetryBlocked: !canRetry,
      retryableAfterFailure: canRetry,
      remoteUnreconciled: unknown || (cost.status === 'submitted' && Boolean(cost.remoteJobId)),
    }
  }).sort((a, b) => {
    if (a.currency !== b.currency) return a.currency.localeCompare(b.currency)
    if (a.provider !== b.provider) return a.provider.localeCompare(b.provider)
    return a.operationId.localeCompare(b.operationId)
  })

  const statusCounts: Record<string, number> = {}
  const currencyNames = new Set<string>(operations.map((item) => item.currency))
  for (const operation of operations) {
    statusCounts[operation.status] = (statusCounts[operation.status] ?? 0) + 1
  }

  const currencies: CostCurrencySummary[] = [...currencyNames].sort().map((currency) => {
    const entries = costs.filter((cost) => cost.currency === currency)
    const totals = summarizeCurrencyLedger(entries, currency)
    const operationsForCurrency = operations.filter((item) => item.currency === currency)
    const providersMap = new Map<string, CostProviderSummary>()
    for (const operation of operationsForCurrency) {
      const providerKey = operation.provider || 'openmontage'
      const existing = providersMap.get(providerKey) ?? {
        provider: providerKey,
        currency,
        estimatedMinor: 0,
        reservedMinor: 0,
        confirmedMinor: 0,
        unknownMinor: 0,
        committedMinor: 0,
        entryCount: 0,
        activeCount: 0,
        unknownCount: 0,
        remoteUnreconciledCount: 0,
        duplicateRetryBlockedCount: 0,
      }
      existing.entryCount += 1
      if (isLiveCostStatus(operation.status)) {
        existing.estimatedMinor = addMinorAmounts(existing.estimatedMinor, operation.estimatedMinor)
      }
      if (operation.active) {
        existing.reservedMinor = addMinorAmounts(existing.reservedMinor, operation.reservedMinor)
        existing.activeCount += 1
      }
      if (operation.status === 'succeeded' || operation.status === 'reconciled') {
        existing.confirmedMinor = addMinorAmounts(existing.confirmedMinor, operation.actualMinor ?? 0)
      }
      if (operation.unknown) {
        existing.unknownMinor = addMinorAmounts(
          existing.unknownMinor,
          unknownExposureFromOperation(operation),
        )
        existing.unknownCount += 1
      }
      if (operation.remoteUnreconciled) existing.remoteUnreconciledCount += 1
      if (operation.duplicateRetryBlocked) existing.duplicateRetryBlockedCount += 1
      existing.committedMinor = addMinorAmounts(
        addMinorAmounts(existing.reservedMinor, existing.confirmedMinor),
        existing.unknownMinor,
      )
      providersMap.set(providerKey, existing)
    }
    const unknownCount = operationsForCurrency.filter((item) => item.unknown).length
    const activeCount = operationsForCurrency.filter((item) => item.active).length
    const remoteUnreconciledCount = operationsForCurrency.filter((item) => item.remoteUnreconciled).length
    const duplicateRetryBlockedCount = operationsForCurrency.filter((item) => item.duplicateRetryBlocked).length
    const cap = budget && budget.currency === currency ? budget.capMinor : null
    const overBudget = cap !== null && totals.committedMinor > cap
    return {
      currency,
      estimatedMinor: totals.estimatedMinor,
      reservedMinor: totals.reservedMinor,
      confirmedMinor: totals.confirmedMinor,
      unknownMinor: totals.unknownMinor,
      committedMinor: totals.committedMinor,
      budgetCapMinor: cap,
      remainingMinor: cap === null ? null : cap > totals.committedMinor ? cap - totals.committedMinor : 0,
      overByMinor: overBudget && cap !== null ? totals.committedMinor - cap : 0,
      overBudget,
      entryCount: totals.entryCount,
      activeCount,
      unknownCount,
      remoteUnreconciledCount,
      duplicateRetryBlockedCount,
      statusCounts: statusCountsFor(entries),
      providers: [...providersMap.values()].sort((a, b) => a.provider.localeCompare(b.provider)),
    }
  })

  const planned = buildPlannedCostSummary(artifacts)
  const currentBudgetHash = budgetHashForSettings(project.settings)
  const currentProviderHash = providerPreferencesHashForSettings(project.settings)
  const budgetChanged = Boolean(
    planned
    && planned.approved
    && planned.budgetHash
    && planned.budgetHash !== currentBudgetHash,
  )
  const providerChanged = Boolean(
    planned
    && planned.approved
    && planned.providerPreferencesHash
    && planned.providerPreferencesHash !== currentProviderHash,
  )

  const issues: CostProtectionIssue[] = []
  if (budgetInvalid) {
    issues.push({
      code: 'BUDGET_INVALID',
      severity: 'block',
      title: '预算配置无效',
      message: '预算上限必须是非负安全整数最小货币单位，币种为三位大写字母；请修正项目预算后重试。',
      details: { budget: budgetRaw ?? null },
    })
  }
  if (planned) {
    if (budgetChanged) {
      issues.push({
        code: 'BUDGET_CHANGED',
        severity: 'approval_required',
        title: '项目预算已变化，需要重新批准方案',
        message: '已批准方案的预算哈希与当前项目预算不一致，继续执行前必须重新生成并批准方案。',
        details: { artifactId: planned.artifactId, artifactRevision: planned.artifactRevision },
      })
    }
    if (providerChanged) {
      issues.push({
        code: 'PROVIDER_CHANGED',
        severity: 'approval_required',
        title: 'Provider 配置已切换，需要重新批准方案',
        message: '已批准方案的 provider 偏好与当前配置不一致，继续执行前必须重新审批方案。',
        details: { artifactId: planned.artifactId, artifactRevision: planned.artifactRevision },
      })
    }
    if (planned.unknownPriceCount > 0) {
      const pendingApproval = !planned.approved && budget?.requirePaidApproval === true
      issues.push({
        code: 'UNKNOWN_PRICE',
        severity: pendingApproval ? 'approval_required' : 'warning',
        title: planned.approved ? '存在已批准的未知价格项' : '存在未知价格项，执行前需明确批准',
        message: planned.approved
          ? `${planned.unknownPriceCount} 个未知价格工具已在方案审批中确认，不会按 0 计费；执行时仍逐项登记实际费用并接受预算保护。`
          : `${planned.unknownPriceCount} 个未知价格工具未被计入总额，也不会按 0 处理；批准方案前请核对报价。`,
        details: {
          unknownPriceCount: planned.unknownPriceCount,
          tools: planned.unknownItems.map((item) => ({ tool: item.tool, provider: item.provider, reason: item.reason })),
        },
      })
    }
  }

  const paidToolsPendingApproval = budget?.requirePaidApproval === true
    && planned
    && !planned.approved
    && planned.paidTools.length > 0
    ? planned.paidTools
    : []
  if (paidToolsPendingApproval.length > 0) {
    issues.push({
      code: 'COST_APPROVAL_REQUIRED',
      severity: 'approval_required',
      title: '首次使用付费工具需先批准方案',
      message: `方案包含 ${paidToolsPendingApproval.length} 个付费或价格未知工具，必须先完成人工方案审批才能执行付费调用。`,
      details: {
        tools: paidToolsPendingApproval.map((item) => ({
          tool: item.tool,
          provider: item.provider,
          priceStatus: item.priceStatus,
        })),
      },
    })
  }

  for (const currency of currencies) {
    if (currency.overBudget) {
      issues.push({
        code: 'BUDGET_EXCEEDED',
        severity: 'block',
        title: `已超出预算上限（${currency.currency}）`,
        message: `已占用费用 ${currency.committedMinor} ${currency.currency}（预留 ${currency.reservedMinor}，已确认 ${currency.confirmedMinor}，未知 ${currency.unknownMinor}）超过预算上限 ${currency.budgetCapMinor ?? 0}，后端会阻止继续执行或审批。`,
        details: {
          currency: currency.currency,
          committedMinor: currency.committedMinor,
          reservedMinor: currency.reservedMinor,
          confirmedMinor: currency.confirmedMinor,
          unknownMinor: currency.unknownMinor,
          budgetCapMinor: currency.budgetCapMinor,
          overByMinor: currency.overByMinor,
        },
      })
    }
    if (currency.unknownCount > 0 || currency.remoteUnreconciledCount > 0) {
      const unreconciledOps = operations
        .filter((item) => item.currency === currency.currency && item.remoteUnreconciled)
        .map((item) => item.operationId)
      const submittedRemoteCount = operations
        .filter((item) => item.currency === currency.currency && item.status === 'submitted')
        .length
      issues.push({
        code: 'COST_RECONCILIATION_REQUIRED',
        severity: 'block',
        title: `存在未对账的未知或已提交费用（${currency.currency}）`,
        message: `${unreconciledOps.length} 项费用尚未对账（未知 ${currency.unknownCount} 项，已提交远端 ${submittedRemoteCount} 项），未知费用不会按 0 处理；必须完成远端对账后才能继续执行、恢复、重试或审批。`,
        details: {
          currency: currency.currency,
          unknownMinor: currency.unknownMinor,
          unknownCount: currency.unknownCount,
          submittedRemoteCount,
          operationIds: unreconciledOps,
        },
      })
    }
    if (currency.duplicateRetryBlockedCount > 0) {
      const blockedOps = operations
        .filter((item) => item.currency === currency.currency && item.duplicateRetryBlocked)
        .map((item) => item.operationId)
      issues.push({
        code: 'COST_DUPLICATE_RETRY',
        severity: 'warning',
        title: `已结算或进行中的费用操作禁止重复付费（${currency.currency}）`,
        message: `${currency.duplicateRetryBlockedCount} 项操作已存在预留、提交、成功或未知记录，相同操作再次执行会被后端幂等键拒绝，只能人工对账或恢复缓存。`,
        details: {
          currency: currency.currency,
          count: currency.duplicateRetryBlockedCount,
          operationIds: blockedOps,
        },
      })
    }
  }

  const needsRemoteReconciliation = project.status === 'needs_reconciliation'
  const activeRemoteRun = Boolean(activeRun && activeRun.status === 'active' && activeRun.remoteRef)
  const hasRemotePending = operations.some((item) => item.remoteUnreconciled)
  if (needsRemoteReconciliation || activeRemoteRun || hasRemotePending) {
    issues.push({
      code: 'REMOTE_UNRECONCILED',
      severity: 'block',
      title: '远端任务尚未对账',
      message: needsRemoteReconciliation
        ? '项目处于待对账状态，必须先核对远端任务与费用记录，后端会阻止恢复、重试或审批。'
        : activeRemoteRun
          ? '存在已提交到远端且仍在活跃运行的任务，请等待完成、取消或人工对账后再操作。'
          : '存在已提交到远端或状态未知的费用记录，必须完成对账后才能继续操作。',
      details: {
        projectStatus: project.status,
        activeRunId: activeRun?.runId ?? null,
        activeRunStatus: activeRun?.status ?? null,
        remoteRef: activeRun?.remoteRef ?? null,
        operationIds: operations.filter((item) => item.remoteUnreconciled).map((item) => item.operationId),
      },
    })
  }

  const primaryCurrency = budget?.currency
    ?? currencies[0]?.currency
    ?? planned?.estimatedByCurrency[0]?.currency
    ?? planned?.costModelCurrency
    ?? null

  return {
    budget,
    budgetInvalid,
    currencies,
    primaryCurrency,
    operations,
    statusCounts,
    planned,
    protections: {
      blocked: issues.some((issue) => issue.severity === 'block'),
      requiresApproval: issues.some((issue) => issue.severity === 'approval_required'),
      issues,
      budgetChanged,
      providerChanged,
      paidToolsPendingApproval,
      approvedPaidToolCount: planned?.approved ? planned.paidTools.length : 0,
      approvedUnknownPriceCount: planned?.approved ? planned.unknownPriceCount : 0,
    },
  }
}

export function readProposalCostSummary(artifacts: VideoArtifactRecord[]): PlannedCostSummary | null {
  return buildPlannedCostSummary(artifacts)
}

export function extractApprovedCostAuthorization(metadata: unknown): ApprovedCostAuthorization | null {
  if (!isPlainObject(metadata)) return null
  const auth = isPlainObject(metadata.costAuthorization) ? metadata.costAuthorization : null
  const parsed = readCostModelFromMetadata(metadata)
  const approved = metadata.generationMode === 'approved-proposal'
    || (typeof metadata.approvalId === 'string' && metadata.approvalId.length > 0)
  if (!approved) return null
  const rawAuthTools = auth && Array.isArray(auth.authorizedTools) ? auth.authorizedTools.filter(isPlainObject) : []
  const authorizedTools = rawAuthTools.length > 0
    ? rawAuthTools.map((item) => ({
        tool: typeof item.tool === 'string' ? item.tool : '',
        provider: typeof item.provider === 'string' ? item.provider : '',
        priceStatus: item.priceStatus === 'unknown' ? 'unknown' as const : item.priceStatus === 'free' ? 'free' as const : 'known' as const,
        currency: typeof item.currency === 'string' ? item.currency : null,
        estimatedMinor: item.estimatedMinor === undefined ? 0 : requireMinorAmount(item.estimatedMinor, '授权费用 estimatedMinor'),
      })).filter((item) => item.tool)
    : [
        ...parsed.pricedItems.map((item) => ({
          tool: item.tool,
          provider: item.provider,
          priceStatus: item.priceStatus,
          currency: item.currency,
          estimatedMinor: item.estimatedMinor,
        })),
        ...parsed.unknownItems.map((item) => ({
          tool: item.tool,
          provider: item.provider,
          priceStatus: 'unknown' as const,
          currency: null,
          estimatedMinor: 0,
        })),
      ].filter((item) => item.tool)
  const unknownPriceCount = parsed.costModelPresent
    ? parsed.unknownItems.length
    : typeof metadata.unknownPriceCount === 'number' && Number.isInteger(metadata.unknownPriceCount)
      ? metadata.unknownPriceCount
      : 0
  return {
    approvalId: typeof metadata.approvalId === 'string' ? metadata.approvalId : null,
    approved: true,
    budgetHash: typeof metadata.budgetHash === 'string' ? metadata.budgetHash : null,
    providerPreferencesHash: typeof metadata.providerPreferencesHash === 'string' ? metadata.providerPreferencesHash : null,
    unknownPriceCount,
    unknownPricesAcknowledged: auth?.unknownPricesAcknowledged === true || parsed.costModelPresent,
    authorizedTools,
  }
}

export function findUnauthorizedCostTasks(
  auth: ApprovedCostAuthorization | null,
  tasks: Array<{ toolName: string; provider: string }>,
): {
  missingApproval: boolean
  unauthorizedTools: Array<{ toolName: string; provider: string }>
  providerMismatches: Array<{ toolName: string; expectedProvider: string; actualProvider: string }>
} {
  if (!auth || !auth.approved) {
    const unique = dedupeTools(tasks)
    return {
      missingApproval: true,
      unauthorizedTools: unique,
      providerMismatches: [],
    }
  }
  const byTool = new Map<string, Set<string>>()
  for (const item of auth.authorizedTools) {
    const providers = byTool.get(item.tool) ?? new Set<string>()
    providers.add(item.provider)
    byTool.set(item.tool, providers)
  }
  const unauthorizedTools: Array<{ toolName: string; provider: string }> = []
  const providerMismatches: Array<{ toolName: string; expectedProvider: string; actualProvider: string }> = []
  for (const task of dedupeTools(tasks)) {
    const providers = byTool.get(task.toolName)
    if (!providers || providers.size === 0) {
      unauthorizedTools.push(task)
      continue
    }
    if (!providers.has(task.provider)) {
      providerMismatches.push({
        toolName: task.toolName,
        expectedProvider: [...providers].sort().join(', '),
        actualProvider: task.provider,
      })
    }
  }
  return {
    missingApproval: false,
    unauthorizedTools,
    providerMismatches,
  }
}

function dedupeTools(tasks: Array<{ toolName: string; provider: string }>): Array<{ toolName: string; provider: string }> {
  const seen = new Set<string>()
  const out: Array<{ toolName: string; provider: string }> = []
  for (const task of tasks) {
    const key = `${task.toolName}\u0000${task.provider}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ toolName: task.toolName, provider: task.provider })
  }
  return out.sort((a, b) => a.toolName.localeCompare(b.toolName) || a.provider.localeCompare(b.provider))
}

function buildPlannedCostSummary(artifacts: VideoArtifactRecord[]): PlannedCostSummary | null {
  const proposalArtifacts = artifacts
    .filter((artifact) => artifact.type === 'proposal_packet' || artifact.type === 'proposal')
    .filter((artifact) => isPlainObject(artifact.metadata))
  if (proposalArtifacts.length === 0) return null
  const latest = proposalArtifacts.reduce((best, item) => {
    if (item.artifactRevision !== best.artifactRevision) return item.artifactRevision > best.artifactRevision ? item : best
    return item.createdAt > best.createdAt ? item : best
  })
  const metadata = isPlainObject(latest.metadata) ? latest.metadata : {}
  const parsed = readCostModelFromMetadata(metadata)
  const approved = metadata.generationMode === 'approved-proposal'
    || (typeof metadata.approvalId === 'string' && metadata.approvalId.length > 0)
  const estimatedMap = new Map<string, { estimatedMinor: number; itemCount: number }>()
  for (const item of parsed.pricedItems) {
    const entry = estimatedMap.get(item.currency) ?? { estimatedMinor: 0, itemCount: 0 }
    entry.estimatedMinor = addMinorAmounts(entry.estimatedMinor, item.estimatedMinor)
    entry.itemCount += 1
    estimatedMap.set(item.currency, entry)
  }
  const paidMap = new Map<string, PlannedPaidTool>()
  for (const item of parsed.pricedItems) {
    if (item.priceStatus !== 'known' || item.estimatedMinor <= 0) continue
    const key = `${item.tool}\u0000${item.provider}`
    const existing = paidMap.get(key)
    if (!existing) {
      paidMap.set(key, {
        tool: item.tool,
        provider: item.provider,
        priceStatus: 'known',
        currency: item.currency,
        estimatedMinor: item.estimatedMinor,
      })
    } else if (existing.currency === item.currency) {
      existing.estimatedMinor = addMinorAmounts(existing.estimatedMinor, item.estimatedMinor)
    } else {
      existing.currency = null
      existing.estimatedMinor = 0
      existing.priceStatus = 'unknown'
    }
  }
  for (const item of parsed.unknownItems) {
    const key = `${item.tool}\u0000${item.provider}`
    const existing = paidMap.get(key)
    if (existing) {
      existing.priceStatus = 'unknown'
    } else {
      paidMap.set(key, {
        tool: item.tool,
        provider: item.provider,
        priceStatus: 'unknown',
        currency: null,
        estimatedMinor: 0,
      })
    }
  }
  return {
    artifactId: latest.id,
    artifactRevision: latest.artifactRevision,
    artifactStageKey: latest.stageKey,
    approved,
    approvalId: typeof metadata.approvalId === 'string' ? metadata.approvalId : null,
    costModelPresent: parsed.costModelPresent,
    costModelCurrency: parsed.currency,
    pricedItems: parsed.pricedItems,
    unknownItems: parsed.unknownItems,
    estimatedByCurrency: [...estimatedMap.entries()]
      .map(([currency, entry]) => ({ currency, estimatedMinor: entry.estimatedMinor, itemCount: entry.itemCount }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    unknownPriceCount: parsed.unknownItems.length,
    paidTools: [...paidMap.values()].sort((a, b) => a.tool.localeCompare(b.tool) || a.provider.localeCompare(b.provider)),
    budgetHash: typeof metadata.budgetHash === 'string' ? metadata.budgetHash : null,
    providerPreferencesHash: typeof metadata.providerPreferencesHash === 'string' ? metadata.providerPreferencesHash : null,
    inputHash: typeof metadata.inputHash === 'string' ? metadata.inputHash : null,
  }
}

function readCostModelFromMetadata(metadata: JsonObject): {
  costModelPresent: boolean
  currency: string | null
  pricedItems: PlannedPricedCostItem[]
  unknownItems: PlannedUnknownCostItem[]
} {
  const raw = isPlainObject(metadata.costModel) ? metadata.costModel : null
  if (!raw) {
    return { costModelPresent: false, currency: null, pricedItems: [], unknownItems: [] }
  }
  const pricedItems = (Array.isArray(raw.pricedItems) ? raw.pricedItems : [])
    .filter(isPlainObject)
    .map((item) => ({
      stage: typeof item.stage === 'string' ? item.stage : '',
      tool: typeof item.tool === 'string' ? item.tool : '',
      operation: typeof item.operation === 'string' ? item.operation : '',
      provider: typeof item.provider === 'string' && item.provider.trim() ? item.provider.trim() : 'openmontage',
      currency: typeof item.currency === 'string' && item.currency.trim() ? item.currency.trim() : 'USD',
      estimatedMinor: requireMinorAmount(item.estimatedMinor, `成本项 ${String(item.tool ?? '')} 的 estimatedMinor`),
      priceStatus: item.priceStatus === 'free' ? 'free' as const : 'known' as const,
      quantity: typeof item.quantity === 'number' && Number.isFinite(item.quantity) ? item.quantity : null,
      note: typeof item.note === 'string' ? item.note : null,
    }))
  const unknownItems = (Array.isArray(raw.unknownItems) ? raw.unknownItems : [])
    .filter(isPlainObject)
    .map((item) => ({
      stage: typeof item.stage === 'string' ? item.stage : '',
      tool: typeof item.tool === 'string' ? item.tool : '',
      operation: typeof item.operation === 'string' ? item.operation : '',
      provider: typeof item.provider === 'string' && item.provider.trim() ? item.provider.trim() : 'openmontage',
      priceStatus: 'unknown' as const,
      reason: typeof item.reason === 'string' ? item.reason : '',
    }))
  return {
    costModelPresent: true,
    currency: typeof raw.currency === 'string' ? raw.currency : null,
    pricedItems,
    unknownItems,
  }
}

function isLiveCostStatus(status: VideoCostStatus): boolean {
  return status === 'reserved'
    || status === 'submitted'
    || status === 'unknown'
    || status === 'succeeded'
    || status === 'reconciled'
}

function unknownExposure(cost: Pick<VideoCostRecord, 'status' | 'reservedMinor' | 'estimatedMinor'>, estimated: number, reserved: number): number {
  if (cost.status !== 'unknown') return 0
  return reserved > 0 ? reserved : estimated
}

function unknownExposureFromOperation(operation: CostOperationProtection): number {
  if (!operation.unknown) return 0
  return operation.reservedMinor > 0 ? operation.reservedMinor : operation.estimatedMinor
}

function statusCountsFor(costs: VideoCostRecord[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const cost of costs) counts[cost.status] = (counts[cost.status] ?? 0) + 1
  return counts
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
