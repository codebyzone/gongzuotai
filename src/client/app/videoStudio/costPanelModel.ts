import type {
  OpenMontageCostCurrencySummary,
  OpenMontageCostOperationProtection,
  OpenMontageCostProtectionIssue,
  OpenMontageCostProviderSummary,
  OpenMontageCostSummary,
  OpenMontagePlannedCostSummary,
  OpenMontageSnapshot,
} from '../hostClient'
import { redactSensitiveText } from './openmontageRedaction'

const COST_STATUS_LABELS: Record<string, string> = {
  reserved: '已预留',
  submitted: '已提交远端',
  succeeded: '已确认',
  failed: '失败',
  unknown: '未知（待对账）',
  released: '已释放',
  reconciled: '已对账',
  cancelled: '已取消',
}

const COST_STATUS_TONES: Record<string, string> = {
  reserved: 'info',
  submitted: 'warning',
  succeeded: 'success',
  failed: 'danger',
  unknown: 'danger',
  released: 'muted',
  reconciled: 'success',
  cancelled: 'muted',
}

const PRICE_STATUS_LABELS: Record<string, string> = {
  free: '免费',
  known: '已知价格',
  unknown: '价格未知',
}

const SEVERITY_LABELS: Record<string, string> = {
  block: '后端阻止',
  approval_required: '需要批准',
  warning: '提示',
}

const SEVERITY_TONES: Record<string, string> = {
  block: 'danger',
  approval_required: 'warning',
  warning: 'info',
}

export interface CostPanelCurrencyCard {
  currency: string
  estimatedText: string
  reservedText: string
  confirmedText: string
  unknownText: string
  committedText: string
  budgetCapText: string | null
  remainingText: string | null
  overBudget: boolean
  overBudgetText: string | null
  entryCount: number
  activeCount: number
  unknownCount: number
  duplicateRetryBlockedCount: number
  statusRows: Array<{ status: string; label: string; count: number; tone: string }>
}

export interface CostPanelProviderRow {
  key: string
  currency: string
  provider: string
  estimatedText: string
  reservedText: string
  confirmedText: string
  unknownText: string
  committedText: string
  entryCount: number
  activeCount: number
  unknownCount: number
  remoteUnreconciledCount: number
  duplicateRetryBlockedCount: number
}

export interface CostPanelOperationRow {
  key: string
  operationId: string
  provider: string
  currency: string
  status: string
  statusLabel: string
  statusTone: string
  estimatedText: string
  reservedText: string
  actualText: string
  remoteJobId: string | null
  remoteUnreconciled: boolean
  active: boolean
  unknown: boolean
  duplicateRetryBlocked: boolean
  retryableAfterFailure: boolean
  flags: string[]
}

export interface CostPanelIssueRow {
  code: string
  severity: string
  severityLabel: string
  tone: string
  title: string
  message: string
}

export interface CostPanelPlannedToolRow {
  key: string
  tool: string
  provider: string
  stage: string
  operation: string
  priceStatus: string
  priceStatusLabel: string
  estimatedText: string
  reason: string
}

export interface CostPanelModel {
  summary: OpenMontageCostSummary
  primaryCurrency: string | null
  budgetCapText: string | null
  budgetInvalid: boolean
  planned: OpenMontagePlannedCostSummary | null
  plannedArtifactLabel: string | null
  plannedApproved: boolean
  plannedEstimatedText: string
  plannedPricedRows: CostPanelPlannedToolRow[]
  plannedUnknownRows: CostPanelPlannedToolRow[]
  paidToolRows: CostPanelPlannedToolRow[]
  approvedPaidToolCount: number
  approvedUnknownPriceCount: number
  currencyCards: CostPanelCurrencyCard[]
  providerRows: CostPanelProviderRow[]
  operationRows: CostPanelOperationRow[]
  issueRows: CostPanelIssueRow[]
  blocked: boolean
  requiresApproval: boolean
  hasAnyCostData: boolean
  copyText: string
}

export function formatMinorExact(minor: number, currency?: string | null): string {
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor) || minor < 0) return '—'
  const value = BigInt(minor)
  const whole = value / 100n
  const fraction = (value % 100n).toString().padStart(2, '0')
  const amount = `${whole.toString()}.${fraction}`
  return currency ? `${currency} ${amount}` : amount
}

export function formatMinorPlain(minor: number): string {
  return formatMinorExact(minor, null)
}

export function formatCostTimestamp(value: unknown): string {
  return typeof value === 'string' && value ? value : '—'
}

export function costStatusLabel(status: string): string {
  return COST_STATUS_LABELS[status] ?? status
}

export function costStatusTone(status: string): string {
  return COST_STATUS_TONES[status] ?? 'muted'
}

export function buildCostPanelModel(snapshot: OpenMontageSnapshot): CostPanelModel {
  const summary = resolveCostSummary(snapshot)
  const planned = summary.planned
  const currencyCards: CostPanelCurrencyCard[] = summary.currencies.map((currency) => ({
    currency: currency.currency,
    estimatedText: formatMinorExact(currency.estimatedMinor, currency.currency),
    reservedText: formatMinorExact(currency.reservedMinor, currency.currency),
    confirmedText: formatMinorExact(currency.confirmedMinor, currency.currency),
    unknownText: formatMinorExact(currency.unknownMinor, currency.currency),
    committedText: formatMinorExact(currency.committedMinor, currency.currency),
    budgetCapText: currency.budgetCapMinor === null ? null : formatMinorExact(currency.budgetCapMinor, currency.currency),
    remainingText: currency.remainingMinor === null ? null : formatMinorExact(currency.remainingMinor, currency.currency),
    overBudget: currency.overBudget,
    overBudgetText: currency.overBudget ? formatMinorExact(currency.overByMinor, currency.currency) : null,
    entryCount: currency.entryCount,
    activeCount: currency.activeCount,
    unknownCount: currency.unknownCount,
    duplicateRetryBlockedCount: currency.duplicateRetryBlockedCount,
    statusRows: Object.entries(currency.statusCounts)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([status, count]) => ({
        status,
        label: costStatusLabel(status),
        count,
        tone: costStatusTone(status),
      })),
  }))

  const providerRows: CostPanelProviderRow[] = summary.currencies.flatMap((currency) =>
    currency.providers.map((provider) => ({
      key: `${currency.currency}:${provider.provider}`,
      currency: currency.currency,
      provider: provider.provider,
      estimatedText: formatMinorExact(provider.estimatedMinor, currency.currency),
      reservedText: formatMinorExact(provider.reservedMinor, currency.currency),
      confirmedText: formatMinorExact(provider.confirmedMinor, currency.currency),
      unknownText: formatMinorExact(provider.unknownMinor, currency.currency),
      committedText: formatMinorExact(provider.committedMinor, currency.currency),
      entryCount: provider.entryCount,
      activeCount: provider.activeCount,
      unknownCount: provider.unknownCount,
      remoteUnreconciledCount: provider.remoteUnreconciledCount,
      duplicateRetryBlockedCount: provider.duplicateRetryBlockedCount,
    })),
  )

  const operationRows: CostPanelOperationRow[] = summary.operations.map((operation) => ({
    key: operation.operationId,
    operationId: operation.operationId,
    provider: operation.provider,
    currency: operation.currency,
    status: operation.status,
    statusLabel: costStatusLabel(operation.status),
    statusTone: costStatusTone(operation.status),
    estimatedText: formatMinorExact(operation.estimatedMinor, operation.currency),
    reservedText: formatMinorExact(operation.reservedMinor, operation.currency),
    actualText: operation.actualMinor === null ? '尚未确认' : formatMinorExact(operation.actualMinor, operation.currency),
    remoteJobId: operation.remoteJobId,
    remoteUnreconciled: operation.remoteUnreconciled,
    active: operation.active,
    unknown: operation.unknown,
    duplicateRetryBlocked: operation.duplicateRetryBlocked,
    retryableAfterFailure: operation.retryableAfterFailure,
    flags: operationFlags(operation),
  }))

  const issueRows: CostPanelIssueRow[] = summary.protections.issues.map((issue) => ({
    code: issue.code,
    severity: issue.severity,
    severityLabel: SEVERITY_LABELS[issue.severity] ?? issue.severity,
    tone: SEVERITY_TONES[issue.severity] ?? 'muted',
    title: redactSensitiveText(issue.title),
    message: redactSensitiveText(issue.message),
  }))

  const pricedRows: CostPanelPlannedToolRow[] = (planned?.pricedItems ?? []).map((item, index) => ({
    key: `priced:${index}:${item.stage}:${item.tool}:${item.operation}`,
    tool: item.tool,
    provider: item.provider,
    stage: item.stage,
    operation: item.operation,
    priceStatus: item.priceStatus,
    priceStatusLabel: PRICE_STATUS_LABELS[item.priceStatus] ?? item.priceStatus,
    estimatedText: formatMinorExact(item.estimatedMinor, item.currency),
    reason: item.note ?? '',
  }))
  const unknownRows: CostPanelPlannedToolRow[] = (planned?.unknownItems ?? []).map((item, index) => ({
    key: `unknown:${index}:${item.stage}:${item.tool}:${item.operation}`,
    tool: item.tool,
    provider: item.provider,
    stage: item.stage,
    operation: item.operation,
    priceStatus: 'unknown',
    priceStatusLabel: PRICE_STATUS_LABELS.unknown,
    estimatedText: '未知（不按 0 计）',
    reason: item.reason,
  }))
  const paidToolRows: CostPanelPlannedToolRow[] = (planned?.paidTools ?? []).map((item, index) => ({
    key: `paid:${index}:${item.tool}:${item.provider}`,
    tool: item.tool,
    provider: item.provider,
    stage: '',
    operation: '',
    priceStatus: item.priceStatus,
    priceStatusLabel: PRICE_STATUS_LABELS[item.priceStatus] ?? item.priceStatus,
    estimatedText: item.priceStatus === 'unknown' || item.currency === null
      ? '未知（不按 0 计）'
      : formatMinorExact(item.estimatedMinor, item.currency),
    reason: '',
  }))

  const plannedEstimatedText = planned && planned.estimatedByCurrency.length > 0
    ? planned.estimatedByCurrency
        .map((entry) => formatMinorExact(entry.estimatedMinor, entry.currency))
        .join(' + ')
    : '0.00'

  const budgetCapText = summary.budget
    ? `${summary.budget.currency} ${formatMinorPlain(summary.budget.capMinor)}`
    : null

  const hasAnyCostData = summary.operations.length > 0
    || summary.currencies.length > 0
    || Boolean(planned)
    || summary.protections.issues.length > 0

  const model: Omit<CostPanelModel, 'copyText'> = {
    summary,
    primaryCurrency: summary.primaryCurrency,
    budgetCapText,
    budgetInvalid: summary.budgetInvalid,
    planned,
    plannedArtifactLabel: planned && planned.artifactRevision !== null
      ? `r${planned.artifactRevision} · ${planned.artifactId ?? '未知产物'}`
      : null,
    plannedApproved: Boolean(planned?.approved),
    plannedEstimatedText,
    plannedPricedRows: pricedRows,
    plannedUnknownRows: unknownRows,
    paidToolRows,
    approvedPaidToolCount: summary.protections.approvedPaidToolCount,
    approvedUnknownPriceCount: summary.protections.approvedUnknownPriceCount,
    currencyCards,
    providerRows,
    operationRows,
    issueRows,
    blocked: summary.protections.blocked,
    requiresApproval: summary.protections.requiresApproval,
    hasAnyCostData,
  }
  return { ...model, copyText: buildCostSummaryCopyText(snapshot, model) }
}

export function buildCostSummaryCopyText(snapshot: OpenMontageSnapshot, model: Omit<CostPanelModel, 'copyText'>): string {
  const lines: string[] = [
    `项目费用汇总：${redactSensitiveText(snapshot.project.title || '未命名项目')}`,
    `项目 ID：${snapshot.project.id} · revision r${snapshot.revision} · 状态 ${snapshot.project.status}`,
    `预算上限：${model.budgetCapText ?? (model.budgetInvalid ? '预算配置无效' : '未设置预算上限')}`,
  ]
  if (snapshot.project.settings.budget) {
    lines.push(`需付费批准：${snapshot.project.settings.budget.requirePaidApproval === true ? '是' : '否'}`)
  }
  for (const currency of model.summary.currencies) {
    lines.push(
      `币种 ${currency.currency}：估价 ${formatMinorExact(currency.estimatedMinor, currency.currency)} · `
      + `预留/已提交 ${formatMinorExact(currency.reservedMinor, currency.currency)} · `
      + `已确认 ${formatMinorExact(currency.confirmedMinor, currency.currency)} · `
      + `未知 ${formatMinorExact(currency.unknownMinor, currency.currency)} · `
      + `已占用 ${formatMinorExact(currency.committedMinor, currency.currency)}`
      + (currency.budgetCapMinor === null ? '' : ` · 预算上限 ${formatMinorExact(currency.budgetCapMinor, currency.currency)}`)
      + (currency.overBudget ? ` · 超出 ${formatMinorExact(currency.overByMinor, currency.currency)}` : ''),
    )
  }
  for (const provider of model.providerRows) {
    lines.push(
      `Provider ${provider.provider}（${provider.currency}）：估价 ${provider.estimatedText} · 预留 ${provider.reservedText} · `
      + `已确认 ${provider.confirmedText} · 未知 ${provider.unknownText} · 已占用 ${provider.committedText} · 记录 ${provider.entryCount}`,
    )
  }
  for (const operation of model.operationRows) {
    lines.push(
      `费用操作 ${operation.operationId}：${operation.provider} · ${operation.currency} · 状态 ${operation.statusLabel}`
      + ` · 估价 ${operation.estimatedText} · 预留 ${operation.reservedText} · 实际 ${operation.actualText}`
      + (operation.remoteJobId ? ` · 远端任务 ${operation.remoteJobId}` : '')
      + (operation.flags.length > 0 ? ` · ${operation.flags.join('；')}` : ''),
    )
  }
  if (model.planned) {
    lines.push(
      `方案成本模型：${model.plannedArtifactLabel ?? '未知修订'} · ${model.plannedApproved ? '已批准' : '未批准'}`
      + ` · 已知估价 ${model.plannedEstimatedText} · 未知价格项 ${model.planned.unknownPriceCount}`
      + ` · 付费/未知工具 ${model.paidToolRows.length}`,
    )
    for (const tool of model.paidToolRows) {
      lines.push(`工具授权项：${tool.tool} · ${tool.provider} · ${tool.priceStatusLabel} · ${tool.estimatedText}`)
    }
  }
  for (const issue of model.issueRows) {
    lines.push(`[${issue.severityLabel}] ${issue.code}：${issue.title} — ${issue.message}`)
  }
  return redactSensitiveText(lines.join('\n'))
}

export function deriveFallbackCostSummary(snapshot: OpenMontageSnapshot): OpenMontageCostSummary {
  const budgetRaw = snapshot.project.settings?.budget as Record<string, unknown> | undefined
  let budget: OpenMontageCostSummary['budget'] = null
  let budgetInvalid = false
  if (budgetRaw !== undefined && budgetRaw !== null) {
    const currency = typeof budgetRaw.currency === 'string' ? budgetRaw.currency.trim() : ''
    const capMinor = budgetRaw.capMinor
    if (/^[A-Z]{3}$/.test(currency)
      && typeof capMinor === 'number' && Number.isSafeInteger(capMinor) && capMinor >= 0
      && typeof budgetRaw.requirePaidApproval === 'boolean') {
      budget = { currency, capMinor, requirePaidApproval: budgetRaw.requirePaidApproval }
    } else {
      budgetInvalid = true
    }
  }

  const operations: OpenMontageCostOperationProtection[] = snapshot.costs.map((cost) => {
    const estimatedMinor = safeMinor(cost.estimatedMinor)
    const reservedMinor = safeMinor(cost.reservedMinor)
    const actualMinor = cost.actualMinor === null ? null : safeMinor(cost.actualMinor)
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
  })

  const currencyNames = [...new Set(operations.map((item) => item.currency))].sort()
  const currencies: OpenMontageCostCurrencySummary[] = currencyNames.map((currency) => {
    const ops = operations.filter((item) => item.currency === currency)
    const totals = sumOperations(ops)
    const providerNames = [...new Set(ops.map((item) => item.provider))].sort()
    const providers: OpenMontageCostProviderSummary[] = providerNames.map((provider) => {
      const providerOps = ops.filter((item) => item.provider === provider)
      const providerTotals = sumOperations(providerOps)
      return {
        provider,
        currency,
        estimatedMinor: providerTotals.estimatedMinor,
        reservedMinor: providerTotals.reservedMinor,
        confirmedMinor: providerTotals.confirmedMinor,
        unknownMinor: providerTotals.unknownMinor,
        committedMinor: providerTotals.committedMinor,
        entryCount: providerOps.length,
        activeCount: providerOps.filter((item) => item.active).length,
        unknownCount: providerOps.filter((item) => item.unknown).length,
        remoteUnreconciledCount: providerOps.filter((item) => item.remoteUnreconciled).length,
        duplicateRetryBlockedCount: providerOps.filter((item) => item.duplicateRetryBlocked).length,
      }
    })
    const statusCounts: Record<string, number> = {}
    for (const op of ops) statusCounts[op.status] = (statusCounts[op.status] ?? 0) + 1
    const cap = budget && budget.currency === currency ? budget.capMinor : null
    const overBudget = cap !== null && totals.committedMinor > cap
    return {
      currency,
      ...totals,
      budgetCapMinor: cap,
      remainingMinor: cap === null ? null : Math.max(0, cap - totals.committedMinor),
      overByMinor: overBudget && cap !== null ? totals.committedMinor - cap : 0,
      overBudget,
      entryCount: ops.length,
      activeCount: ops.filter((item) => item.active).length,
      unknownCount: ops.filter((item) => item.unknown).length,
      remoteUnreconciledCount: ops.filter((item) => item.remoteUnreconciled).length,
      duplicateRetryBlockedCount: ops.filter((item) => item.duplicateRetryBlocked).length,
      statusCounts,
      providers,
    }
  })

  const issues: OpenMontageCostProtectionIssue[] = []
  if (budgetInvalid) {
    issues.push({
      code: 'BUDGET_INVALID',
      severity: 'block',
      title: '预算配置无效',
      message: '预算上限必须是非负安全整数最小货币单位，币种为三位大写字母。',
      details: {},
    })
  }
  for (const currency of currencies) {
    if (currency.overBudget) {
      issues.push({
        code: 'BUDGET_EXCEEDED',
        severity: 'block',
        title: `已超出预算上限（${currency.currency}）`,
        message: `已占用费用 ${formatMinorExact(currency.committedMinor, currency.currency)} 超过预算上限 ${formatMinorExact(currency.budgetCapMinor ?? 0, currency.currency)}。`,
        details: {},
      })
    }
    if (currency.unknownCount > 0) {
      issues.push({
        code: 'COST_RECONCILIATION_REQUIRED',
        severity: 'block',
        title: `存在未对账的未知费用（${currency.currency}）`,
        message: `${currency.unknownCount} 项费用状态未知，未知费用不会按 0 处理，必须完成对账后才能继续操作。`,
        details: {},
      })
    }
    if (currency.duplicateRetryBlockedCount > 0) {
      issues.push({
        code: 'COST_DUPLICATE_RETRY',
        severity: 'warning',
        title: `已结算或进行中的费用操作禁止重复付费（${currency.currency}）`,
        message: `${currency.duplicateRetryBlockedCount} 项操作再次执行会被后端幂等键拒绝。`,
        details: {},
      })
    }
  }
  if (snapshot.project.status === 'needs_reconciliation') {
    issues.push({
      code: 'REMOTE_UNRECONCILED',
      severity: 'block',
      title: '远端任务尚未对账',
      message: '项目处于待对账状态，必须先核对远端任务与费用记录。',
      details: {},
    })
  }

  return {
    budget,
    budgetInvalid,
    currencies,
    primaryCurrency: budget?.currency ?? currencies[0]?.currency ?? null,
    operations: operations.sort((a, b) => {
      if (a.currency !== b.currency) return a.currency.localeCompare(b.currency)
      if (a.provider !== b.provider) return a.provider.localeCompare(b.provider)
      return a.operationId.localeCompare(b.operationId)
    }),
    statusCounts: countStatuses(operations),
    planned: null,
    protections: {
      blocked: issues.some((issue) => issue.severity === 'block'),
      requiresApproval: issues.some((issue) => issue.severity === 'approval_required'),
      issues,
      budgetChanged: false,
      providerChanged: false,
      paidToolsPendingApproval: [],
      approvedPaidToolCount: 0,
      approvedUnknownPriceCount: 0,
    },
  }
}

function resolveCostSummary(snapshot: OpenMontageSnapshot): OpenMontageCostSummary {
  if (snapshot.costSummary) return snapshot.costSummary
  return deriveFallbackCostSummary(snapshot)
}

function operationFlags(operation: OpenMontageCostOperationProtection): string[] {
  const flags: string[] = []
  if (operation.active) flags.push('进行中（预留/已提交）')
  if (operation.unknown) flags.push('未知费用待人工对账')
  if (operation.remoteJobId && operation.remoteUnreconciled) flags.push('远端任务未对账')
  if (operation.duplicateRetryBlocked) flags.push('禁止同操作重复付费')
  if (operation.retryableAfterFailure) flags.push('失败且零实际费用，可重试')
  return flags
}

function sumOperations(operations: OpenMontageCostOperationProtection[]): {
  estimatedMinor: number
  reservedMinor: number
  confirmedMinor: number
  unknownMinor: number
  committedMinor: number
} {
  let estimatedMinor = 0
  let reservedMinor = 0
  let confirmedMinor = 0
  let unknownMinor = 0
  for (const operation of operations) {
    if (operation.status === 'reserved' || operation.status === 'submitted' || operation.status === 'unknown'
      || operation.status === 'succeeded' || operation.status === 'reconciled') {
      estimatedMinor = safeAdd(estimatedMinor, operation.estimatedMinor)
    }
    if (operation.active) reservedMinor = safeAdd(reservedMinor, operation.reservedMinor)
    if (operation.status === 'succeeded' || operation.status === 'reconciled') {
      confirmedMinor = safeAdd(confirmedMinor, operation.actualMinor ?? 0)
    }
    if (operation.unknown) {
      unknownMinor = safeAdd(unknownMinor, operation.reservedMinor > 0 ? operation.reservedMinor : operation.estimatedMinor)
    }
  }
  return {
    estimatedMinor,
    reservedMinor,
    confirmedMinor,
    unknownMinor,
    committedMinor: safeAdd(safeAdd(reservedMinor, confirmedMinor), unknownMinor),
  }
}

function countStatuses(operations: OpenMontageCostOperationProtection[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const operation of operations) counts[operation.status] = (counts[operation.status] ?? 0) + 1
  return counts
}

function safeMinor(value: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function safeAdd(left: number, right: number): number {
  const sum = left + right
  return Number.isSafeInteger(sum) ? sum : Number.MAX_SAFE_INTEGER
}

export function costModelMinorTotals(items: Array<{ currency: string; estimatedMinor: number }>): Array<{ currency: string; estimatedMinor: number }> {
  const map = new Map<string, number>()
  for (const item of items) {
    if (!Number.isSafeInteger(item.estimatedMinor) || item.estimatedMinor < 0) continue
    map.set(item.currency, safeAdd(map.get(item.currency) ?? 0, item.estimatedMinor))
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([currency, estimatedMinor]) => ({ currency, estimatedMinor }))
}
