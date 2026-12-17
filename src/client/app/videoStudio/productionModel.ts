import type {
  OpenMontageBatchAllocation,
  OpenMontageBatchBudget,
  OpenMontageBatchItemStatus,
  OpenMontageBatchStatus,
  OpenMontageRenderAspect,
  OpenMontageRenderOutput,
} from '../../../shared/openmontage/batch'
import {
  OPENMONTAGE_BATCH_MAX_CONCURRENCY,
  OPENMONTAGE_BATCH_MAX_PROJECTS,
  OPENMONTAGE_BATCH_MIN_CONCURRENCY,
} from '../../../shared/openmontage/batch'
import { formatMinorAsDecimal, parseBudgetCapMinor } from './projectReviewModel'

export type ProductionTone = 'success' | 'warning' | 'danger' | 'info' | 'muted'

export interface BatchProductionFormState {
  name: string
  concurrencyLimit: string
  currency: string
  totalCap: string
  requirePaidApproval: boolean
  selectedProjectIds: string[]
  allocations: Record<string, string>
}

export const EMPTY_BATCH_PRODUCTION_FORM: BatchProductionFormState = {
  name: '',
  concurrencyLimit: '2',
  currency: 'CNY',
  totalCap: '',
  requirePaidApproval: true,
  selectedProjectIds: [],
  allocations: {},
}

export interface ValidatedBatchPayload {
  name: string
  projectIds: string[]
  concurrencyLimit: number
  budget: OpenMontageBatchBudget
  allocations?: OpenMontageBatchAllocation[]
}

export function validateBatchProductionForm(
  form: BatchProductionFormState,
): { error: string; value: null } | { error: null; value: ValidatedBatchPayload } {
  const name = form.name.trim()
  if (!name) return { error: '请填写批次名称', value: null }
  if (name.length > 200) return { error: '批次名称不能超过 200 个字符', value: null }
  if (form.selectedProjectIds.length === 0) return { error: '请至少选择一个项目加入批次', value: null }
  if (form.selectedProjectIds.length > OPENMONTAGE_BATCH_MAX_PROJECTS) {
    return { error: `单个批次最多包含 ${OPENMONTAGE_BATCH_MAX_PROJECTS} 个项目`, value: null }
  }
  const concurrencyRaw = form.concurrencyLimit.trim()
  if (!/^\d+$/.test(concurrencyRaw)) return { error: `并发数必须是 ${OPENMONTAGE_BATCH_MIN_CONCURRENCY}–${OPENMONTAGE_BATCH_MAX_CONCURRENCY} 的整数`, value: null }
  const concurrencyLimit = Number(concurrencyRaw)
  if (concurrencyLimit < OPENMONTAGE_BATCH_MIN_CONCURRENCY || concurrencyLimit > OPENMONTAGE_BATCH_MAX_CONCURRENCY) {
    return { error: `并发数必须在 ${OPENMONTAGE_BATCH_MIN_CONCURRENCY}–${OPENMONTAGE_BATCH_MAX_CONCURRENCY} 之间`, value: null }
  }
  const currency = form.currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { error: '货币代码必须是 3 位大写字母，例如 CNY 或 USD', value: null }
  const totalParsed = parseBudgetCapMinor(form.totalCap)
  if (!totalParsed.valid || totalParsed.capMinor === null) {
    return { error: '批次总预算上限格式无效（非负数字，最多两位小数）', value: null }
  }
  const totalCapMinor = totalParsed.capMinor
  const projectIds = [...form.selectedProjectIds]
  const filled = projectIds
    .map((projectId) => ({ projectId, raw: (form.allocations[projectId] ?? '').trim() }))
    .filter((entry) => entry.raw !== '')
  let allocations: OpenMontageBatchAllocation[] | undefined
  if (filled.length > 0) {
    if (filled.length < projectIds.length) {
      return { error: '请为所有已选项目填写预算分配，或全部留空由系统自动均分', value: null }
    }
    const parsedAllocations: OpenMontageBatchAllocation[] = []
    let sum = 0
    for (const entry of filled) {
      const parsed = parseBudgetCapMinor(entry.raw)
      if (!parsed.valid || parsed.capMinor === null) {
        return { error: '项目预算分配合计格式无效（非负数字，最多两位小数）', value: null }
      }
      sum += parsed.capMinor
      parsedAllocations.push({ projectId: entry.projectId, capMinor: parsed.capMinor })
    }
    if (sum > totalCapMinor) {
      return {
        error: `各项目预算分配合计 ${formatMinorAsDecimal(sum)} ${currency} 超过批次总预算上限 ${formatMinorAsDecimal(totalCapMinor)} ${currency}`,
        value: null,
      }
    }
    allocations = parsedAllocations
  }
  return {
    error: null,
    value: {
      name,
      projectIds,
      concurrencyLimit,
      budget: {
        currency,
        totalCapMinor,
        requirePaidApproval: form.requirePaidApproval,
      },
      ...(allocations ? { allocations } : {}),
    },
  }
}

export function batchStatusView(status: OpenMontageBatchStatus | string): { label: string; tone: ProductionTone } {
  switch (status) {
    case 'draft':
      return { label: '草稿', tone: 'muted' }
    case 'running':
      return { label: '运行中', tone: 'info' }
    case 'awaiting_approval':
      return { label: '待人工审批', tone: 'warning' }
    case 'completed':
      return { label: '已完成', tone: 'success' }
    case 'cancelled':
      return { label: '已取消', tone: 'muted' }
    default:
      return { label: status || '未知状态', tone: 'muted' }
  }
}

export function batchItemStatusView(status: OpenMontageBatchItemStatus | string): { label: string; tone: ProductionTone } {
  switch (status) {
    case 'pending':
      return { label: '待调度', tone: 'muted' }
    case 'queued':
      return { label: '已排队', tone: 'info' }
    case 'running':
      return { label: '运行中', tone: 'info' }
    case 'awaiting_approval':
      return { label: '待人工审批', tone: 'warning' }
    case 'blocked':
      return { label: '受阻', tone: 'warning' }
    case 'succeeded':
      return { label: '已完成', tone: 'success' }
    case 'failed':
      return { label: '已失败', tone: 'danger' }
    case 'cancelled':
      return { label: '已取消', tone: 'muted' }
    default:
      return { label: status || '未知状态', tone: 'muted' }
  }
}

export function formatBatchMinor(minor: number, currency: string): string {
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor < 0) return `0.00 ${currency}`
  return `${formatMinorAsDecimal(minor)} ${currency}`
}

export function renderKindLabel(output: Pick<OpenMontageRenderOutput, 'kind' | 'aspect'>): string {
  if (output.kind === 'preview') return '预览成片'
  return `多比例成片 ${output.aspect}`
}

export function formatRenderBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '大小未知'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatRenderSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '时长未知'
  return `${seconds.toFixed(2)} 秒`
}

export function renderAspectTestId(aspect: OpenMontageRenderAspect): string {
  return `render-aspect-${aspect.replace(':', 'x')}`
}
