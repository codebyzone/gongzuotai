import { describe, expect, it } from 'vitest'
import {
  EMPTY_BATCH_PRODUCTION_FORM,
  batchItemStatusView,
  batchStatusView,
  formatBatchMinor,
  formatRenderBytes,
  formatRenderSeconds,
  renderAspectTestId,
  renderKindLabel,
  validateBatchProductionForm,
} from './productionModel'

const baseForm = {
  ...EMPTY_BATCH_PRODUCTION_FORM,
  name: '虚构批量生产',
  concurrencyLimit: '2',
  currency: 'CNY',
  totalCap: '10',
  selectedProjectIds: ['proj-a', 'proj-b'],
}

describe('productionModel', () => {
  it('validates batch form payload and lets empty allocations split later on Host', () => {
    const result = validateBatchProductionForm(baseForm)
    expect(result.error).toBeNull()
    expect(result.value).toEqual({
      name: '虚构批量生产',
      projectIds: ['proj-a', 'proj-b'],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 1000, requirePaidApproval: true },
    })

    const explicit = validateBatchProductionForm({
      ...baseForm,
      allocations: { 'proj-a': '3.5', 'proj-b': '6.5' },
    })
    expect(explicit.value).toEqual({
      name: '虚构批量生产',
      projectIds: ['proj-a', 'proj-b'],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 1000, requirePaidApproval: true },
      allocations: [
        { projectId: 'proj-a', capMinor: 350 },
        { projectId: 'proj-b', capMinor: 650 },
      ],
    })
  })

  it('rejects missing fields, invalid budgets and partial or over-total allocations', () => {
    expect(validateBatchProductionForm({ ...baseForm, name: '  ' }).error).toContain('批次名称')
    expect(validateBatchProductionForm({ ...baseForm, selectedProjectIds: [] }).error).toContain('至少选择一个项目')
    expect(validateBatchProductionForm({ ...baseForm, concurrencyLimit: '0' }).error).toContain('并发数必须在 1–8')
    expect(validateBatchProductionForm({ ...baseForm, concurrencyLimit: '9' }).error).toContain('并发数必须在 1–8')
    expect(validateBatchProductionForm({ ...baseForm, concurrencyLimit: '2.5' }).error).toContain('整数')
    expect(validateBatchProductionForm({ ...baseForm, currency: 'CN' }).error).toContain('3 位大写字母')
    expect(validateBatchProductionForm({ ...baseForm, totalCap: '10.555' }).error).toContain('总预算上限格式无效')
    expect(validateBatchProductionForm({ ...baseForm, totalCap: '-1' }).error).toContain('总预算上限格式无效')
    expect(validateBatchProductionForm({
      ...baseForm,
      allocations: { 'proj-a': '3', 'proj-b': '' },
    }).error).toContain('所有已选项目')
    expect(validateBatchProductionForm({
      ...baseForm,
      allocations: { 'proj-a': '6', 'proj-b': '5' },
    }).error).toContain('超过批次总预算上限')
  })

  it('formats statuses, money, render metadata and test ids', () => {
    expect(batchStatusView('draft')).toEqual({ label: '草稿', tone: 'muted' })
    expect(batchStatusView('awaiting_approval')).toEqual({ label: '待人工审批', tone: 'warning' })
    expect(batchStatusView('completed')).toEqual({ label: '已完成', tone: 'success' })
    expect(batchItemStatusView('queued')).toEqual({ label: '已排队', tone: 'info' })
    expect(batchItemStatusView('failed')).toEqual({ label: '已失败', tone: 'danger' })
    expect(batchItemStatusView('blocked')).toEqual({ label: '受阻', tone: 'warning' })
    expect(batchItemStatusView('mystery')).toEqual({ label: 'mystery', tone: 'muted' })
    expect(formatBatchMinor(1234, 'CNY')).toBe('12.34 CNY')
    expect(formatBatchMinor(-1, 'CNY')).toBe('0.00 CNY')
    expect(renderKindLabel({ kind: 'preview', aspect: 'source' })).toBe('预览成片')
    expect(renderKindLabel({ kind: 'aspect', aspect: '9:16' })).toBe('多比例成片 9:16')
    expect(formatRenderBytes(512)).toBe('512 B')
    expect(formatRenderBytes(2048)).toBe('2.0 KB')
    expect(formatRenderBytes(5 * 1024 * 1024)).toBe('5.00 MB')
    expect(formatRenderSeconds(1.234)).toBe('1.23 秒')
    expect(renderAspectTestId('16:9')).toBe('render-aspect-16x9')
  })
})
