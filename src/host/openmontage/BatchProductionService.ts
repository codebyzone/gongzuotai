import type { GenerationQueue } from '../queue/GenerationQueue'
import {
  type OpenMontageBatchStatus,
  type OpenMontageProductionBatchItem,
  type OpenMontageProductionBatchItemView,
  type OpenMontageProductionBatchSummary,
  type OpenMontageProductionBatchView,
  OPENMONTAGE_BATCH_MAX_CONCURRENCY,
  OPENMONTAGE_BATCH_MAX_PROJECTS,
  OPENMONTAGE_BATCH_MIN_CONCURRENCY,
  OPENMONTAGE_BATCH_ATTEMPTABLE_STAGE_STATUSES,
} from '../../shared/openmontage/batch'
import {
  isMalformedBudget,
  parseStrictBudget,
  summarizeCurrencyLedger,
  type StrictCostBudget,
} from './CostProtection'
import type {
  VideoProjectRecord,
  VideoProjectRepository,
  VideoProductionBatchRecord,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

export class BatchProductionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'BatchProductionError'
  }
}

export interface BatchRunnerResult {
  status: number
  response: Record<string, unknown>
}

export interface BatchRunner {
  runProject(projectId: string, body: Record<string, unknown>, clientRequestId: string): Promise<BatchRunnerResult>
}

const BLOCK_DISPATCH_CODES = new Set([
  'APPROVAL_REQUIRED',
  'COST_APPROVAL_REQUIRED',
  'COST_RECONCILIATION_REQUIRED',
])

const TERMINAL_ITEM_STATUSES = new Set(['succeeded', 'failed', 'cancelled'])

export class BatchProductionService {
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(
    private readonly repo: VideoProjectRepository,
    private readonly runner: BatchRunner,
  ) {}

  attach(queue: GenerationQueue): () => void {
    return queue.onTaskChange((taskId) => {
      const item = this.repo.findProductionBatchItemByTaskId(taskId)
      if (!item) return
      const batch = this.repo.getProductionBatch(item.batchId)
      if (!batch) return
      if (batch.status === 'draft' || batch.status === 'cancelled' || batch.status === 'completed') return
      void this.enqueueReconcile(item.batchId).catch(() => undefined)
    })
  }

  createBatch(input: unknown): OpenMontageProductionBatchView {
    const body = requireObject(input, 'body')
    const name = requireText(body.name, 'name', 200)
    const projectIds = requireProjectIds(body.projectIds)
    const concurrencyLimit = requireIntegerInRange(body.concurrencyLimit, 'concurrencyLimit', OPENMONTAGE_BATCH_MIN_CONCURRENCY, OPENMONTAGE_BATCH_MAX_CONCURRENCY)
    const budget = parseBatchBudget(body.budget)
    const allocationMap = parseAllocations(body.allocations, projectIds, budget.totalCapMinor)

    const allocatedTotal = projectIds.reduce((sum, projectId) => sum + (allocationMap.get(projectId) ?? 0), 0)
    if (allocatedTotal > budget.totalCapMinor) {
      throw new BatchProductionError(
        'BATCH_BUDGET_INVALID',
        `各项目预算分配合计 ${allocatedTotal} ${budget.currency} 超过批次总预算上限 ${budget.totalCapMinor} ${budget.currency}`,
        { currency: budget.currency, totalCapMinor: budget.totalCapMinor, allocatedMinor: allocatedTotal },
      )
    }

    const plans: Array<{
      project: VideoProjectRecord
      allocationMinor: number
      effective: StrictCostBudget
      changed: boolean
    }> = []
    for (const projectId of projectIds) {
      const project = this.repo.getProject(projectId)
      if (!project) {
        throw new BatchProductionError('BATCH_PROJECT_UNAVAILABLE', `项目 ${projectId} 不存在`, { projectId })
      }
      if (project.archivedAt) {
        throw new BatchProductionError('BATCH_PROJECT_UNAVAILABLE', `项目「${project.title || project.id}」已归档，不能加入批量生产`, { projectId })
      }
      if (['running', 'awaiting_approval', 'needs_reconciliation', 'succeeded'].includes(project.status)) {
        throw new BatchProductionError(
          'BATCH_PROJECT_UNAVAILABLE',
          `项目「${project.title || project.id}」当前状态为 ${project.status}，不能加入批量生产`,
          { projectId, status: project.status },
        )
      }
      const conflicting = this.repo.findActiveProductionBatchForProject(projectId)
      if (conflicting) {
        throw new BatchProductionError(
          'BATCH_PROJECT_CONFLICT',
          `项目「${project.title || project.id}」已在批量生产「${conflicting.batchName}」中`,
          { projectId, batchId: conflicting.batchId },
        )
      }
      const rawBudget = project.settings && typeof project.settings === 'object' ? project.settings.budget : undefined
      if (isMalformedBudget(rawBudget)) {
        throw new BatchProductionError(
          'BATCH_BUDGET_CONFLICT',
          `项目「${project.title || project.id}」已有预算配置格式无效，请先修复项目预算后再加入批次`,
          { projectId },
        )
      }
      const existing = parseStrictBudget(rawBudget)
      if (existing && existing.currency !== budget.currency) {
        throw new BatchProductionError(
          'BATCH_BUDGET_CONFLICT',
          `项目「${project.title || project.id}」已有 ${existing.currency} 预算，与批次币种 ${budget.currency} 不一致`,
          { projectId, existingCurrency: existing.currency, batchCurrency: budget.currency },
        )
      }
      const allocationMinor = allocationMap.get(projectId) ?? 0
      const effective: StrictCostBudget = existing
        ? {
            currency: budget.currency,
            capMinor: Math.min(existing.capMinor, allocationMinor),
            requirePaidApproval: existing.requirePaidApproval || budget.requirePaidApproval,
          }
        : {
            currency: budget.currency,
            capMinor: allocationMinor,
            requirePaidApproval: budget.requirePaidApproval,
          }
      const changed = !existing
        || existing.capMinor !== effective.capMinor
        || existing.requirePaidApproval !== effective.requirePaidApproval
      plans.push({ project, allocationMinor, effective, changed })
    }

    const batch = this.repo.runInTransaction(() => {
      const updatedProjects = new Map<string, VideoProjectRecord>()
      for (const plan of plans) {
        if (!plan.changed) {
          updatedProjects.set(plan.project.id, plan.project)
          continue
        }
        const nextSettings = {
          ...plan.project.settings,
          budget: {
            currency: plan.effective.currency,
            capMinor: plan.effective.capMinor,
            requirePaidApproval: plan.effective.requirePaidApproval,
          },
        }
        const updated = this.repo.updateProject(plan.project.id, plan.project.revision, { settings: nextSettings })
        updatedProjects.set(updated.id, updated)
      }
      const created = this.repo.createProductionBatch({
        name,
        concurrencyLimit,
        currency: budget.currency,
        totalCapMinor: budget.totalCapMinor,
        requirePaidApproval: budget.requirePaidApproval,
        items: plans.map((plan, index) => ({
          projectId: plan.project.id,
          position: index,
          capMinor: plan.effective.capMinor,
        })),
      })
      for (const [index, plan] of plans.entries()) {
        this.repo.appendEvent({
          projectId: plan.project.id,
          eventType: 'batch.budget_allocated',
          payload: {
            batchId: created.id,
            position: index,
            allocationMinor: plan.allocationMinor,
            budgetCurrency: plan.effective.currency,
            budgetCapMinor: plan.effective.capMinor,
            requirePaidApproval: plan.effective.requirePaidApproval,
            batchTotalCapMinor: budget.totalCapMinor,
            revision: updatedProjects.get(plan.project.id)?.revision ?? plan.project.revision,
          },
        })
      }
      return created
    })
    return this.getBatchView(batch.id)
  }

  getBatchView(batchId: string): OpenMontageProductionBatchView {
    const batch = this.repo.getProductionBatch(batchId)
    if (!batch) throw new BatchProductionError('BATCH_NOT_FOUND', '批量生产任务不存在', { batchId })
    const items = this.repo.listProductionBatchItems(batchId)
    const views: OpenMontageProductionBatchItemView[] = items.map((item) => {
      const project = this.repo.getProject(item.projectId)
      let committedMinor = 0
      try {
        committedMinor = summarizeCurrencyLedger(this.repo.listCosts(item.projectId), item.budgetCurrency).committedMinor
      } catch {
        committedMinor = 0
      }
      return {
        ...item,
        projectTitle: project?.title ?? null,
        projectStatus: project?.status ?? null,
        projectRevision: project?.revision ?? null,
        currentStage: project?.currentStage ?? null,
        committedMinor,
        remainingMinor: item.budgetCapMinor - committedMinor,
        needsApproval: item.status === 'awaiting_approval',
      }
    })
    const summary = summarizeItems(items)
    return {
      id: batch.id,
      name: batch.name,
      status: batch.status,
      concurrencyLimit: batch.concurrencyLimit,
      budget: {
        currency: batch.currency,
        totalCapMinor: batch.totalCapMinor,
        requirePaidApproval: batch.requirePaidApproval,
      },
      allocatedMinor: items.reduce((sum, item) => sum + item.budgetCapMinor, 0),
      committedMinor: views.reduce((sum, item) => sum + item.committedMinor, 0),
      items: views,
      summary,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
      paidCalls: false,
    }
  }

  listBatches(): OpenMontageProductionBatchView[] {
    return this.repo.listProductionBatches(50).map((batch) => this.getBatchView(batch.id))
  }

  async refreshBatch(batchId: string): Promise<OpenMontageProductionBatchView> {
    const batch = this.repo.getProductionBatch(batchId)
    if (!batch) throw new BatchProductionError('BATCH_NOT_FOUND', '批量生产任务不存在', { batchId })
    if (batch.status === 'running' || batch.status === 'awaiting_approval') {
      await this.enqueueReconcile(batchId)
    }
    return this.getBatchView(batchId)
  }

  async startBatch(batchId: string): Promise<OpenMontageProductionBatchView> {
    const batch = this.repo.getProductionBatch(batchId)
    if (!batch) throw new BatchProductionError('BATCH_NOT_FOUND', '批量生产任务不存在', { batchId })
    if (batch.status === 'cancelled') {
      throw new BatchProductionError('BATCH_INVALID', '批量生产任务已取消，不能启动', { batchId })
    }
    await this.enqueueReconcile(batchId)
    return this.getBatchView(batchId)
  }

  private enqueueReconcile(batchId: string): Promise<VideoProductionBatchRecord> {
    const previous = this.chains.get(batchId) ?? Promise.resolve()
    const run = previous.then(
      () => this.reconcileBatchInternal(batchId),
      () => this.reconcileBatchInternal(batchId),
    )
    this.chains.set(batchId, run.then(() => undefined, () => undefined))
    return run
  }

  private async reconcileBatchInternal(batchId: string): Promise<VideoProductionBatchRecord> {
    let batch = this.repo.getProductionBatch(batchId)
    if (!batch) throw new BatchProductionError('BATCH_NOT_FOUND', '批量生产任务不存在', { batchId })
    if (batch.status === 'cancelled') return batch
    if (batch.status === 'draft') {
      batch = this.repo.updateProductionBatchStatus(batchId, 'running')
    }

    this.projectItems(batch)

    let activeCount = this.countActive(batchId)
    const pending = this.repo.listProductionBatchItems(batchId).filter((item) => item.status === 'pending')
    for (const item of pending) {
      if (activeCount >= batch.concurrencyLimit) break
      const claimed = await this.dispatchItem(batch, item)
      if (claimed) activeCount += 1
    }

    this.projectItems(batch)
    const items = this.repo.listProductionBatchItems(batchId)
    const nextStatus = computeBatchStatus(items)
    if (nextStatus !== batch.status) {
      batch = this.repo.updateProductionBatchStatus(batchId, nextStatus)
    }
    return batch
  }

  private countActive(batchId: string): number {
    return this.repo.listProductionBatchItems(batchId)
      .filter((item) => item.status === 'queued' || item.status === 'running')
      .length
  }

  private projectItems(batch: VideoProductionBatchRecord): void {
    const items = this.repo.listProductionBatchItems(batch.id)
    for (const item of items) {
      if (TERMINAL_ITEM_STATUSES.has(item.status)) continue
      const project = this.repo.getProject(item.projectId)
      if (!project) {
        this.updateItem(batch.id, item, {
          status: 'failed',
          finishedAt: new Date().toISOString(),
          errorCode: 'PROJECT_NOT_FOUND',
          errorMessage: '项目不存在或已被删除',
        })
        continue
      }
      if (item.status === 'pending') {
        this.projectPendingItem(batch.id, item, project)
        continue
      }
      if (item.status === 'blocked') continue
      if (item.status === 'queued' || item.status === 'running') {
        this.projectDispatchedItem(batch.id, item, project)
        continue
      }
      if (item.status === 'awaiting_approval') {
        this.projectApprovalItem(batch.id, item, project)
      }
    }
  }

  private projectPendingItem(batchId: string, item: OpenMontageProductionBatchItem, project: VideoProjectRecord): void {
    if (project.archivedAt) {
      this.updateItem(batchId, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: 'PROJECT_ARCHIVED',
        errorMessage: '项目已归档，无法执行批量生产',
      })
      return
    }
    if (project.status === 'cancelled') {
      this.updateItem(batchId, item, { status: 'cancelled', finishedAt: new Date().toISOString() })
      return
    }
    if (project.status === 'succeeded') {
      this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
      return
    }
    if (project.status === 'failed') {
      this.updateItem(batchId, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: 'PROJECT_FAILED',
        errorMessage: '项目当前处于失败状态；请先在项目中重试或恢复后再新建批量任务',
      })
      return
    }
    if (project.status === 'paused') {
      this.updateItem(batchId, item, { status: 'blocked', errorCode: 'PROJECT_PAUSED', errorMessage: '项目处于暂停状态，需先恢复项目' })
      return
    }
    if (project.status === 'needs_reconciliation') {
      this.updateItem(batchId, item, {
        status: 'blocked',
        errorCode: 'COST_RECONCILIATION_REQUIRED',
        errorMessage: '项目费用账本需要对账后才能继续执行',
      })
      return
    }
    if (project.status === 'awaiting_approval') {
      this.updateItem(batchId, item, {
        status: 'awaiting_approval',
        finishedAt: null,
        errorCode: 'APPROVAL_REQUIRED',
        errorMessage: '项目等待人工审批（批量不会自动批准）',
      })
      return
    }
    if (project.status === 'running') {
      this.updateItem(batchId, item, {
        status: 'blocked',
        errorCode: 'PROJECT_BUSY',
        errorMessage: '项目正在被其他运行任务占用，未重复启动',
      })
    }
  }

  private projectDispatchedItem(batchId: string, item: OpenMontageProductionBatchItem, project: VideoProjectRecord): void {
    const stage = this.readItemStage(item)
    if (stage) {
      if (item.taskId && stage.taskId && stage.taskId !== item.taskId) {
        this.updateItem(batchId, item, {
          status: 'failed',
          finishedAt: new Date().toISOString(),
          errorCode: 'STAGE_REPLACED',
          errorMessage: '阶段已由其他任务重新运行，批量任务停止跟踪以避免重复扣费',
        })
        return
      }
      this.applyStageStatus(batchId, item, stage)
      return
    }
    switch (project.status) {
      case 'running':
        this.updateItem(batchId, item, { status: 'running' })
        return
      case 'queued':
        this.updateItem(batchId, item, { status: 'queued' })
        return
      case 'succeeded':
        this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
        return
      case 'failed':
        this.updateItem(batchId, item, { status: 'failed', finishedAt: new Date().toISOString(), errorCode: 'PROJECT_FAILED', errorMessage: '项目执行失败' })
        return
      case 'cancelled':
        this.updateItem(batchId, item, { status: 'cancelled', finishedAt: new Date().toISOString() })
        return
      case 'awaiting_approval':
        this.updateItem(batchId, item, {
          status: 'awaiting_approval',
          errorCode: 'APPROVAL_REQUIRED',
          errorMessage: '阶段等待人工审批（批量不会自动批准）',
        })
        return
      case 'paused':
        this.updateItem(batchId, item, { status: 'blocked', errorCode: 'PROJECT_PAUSED', errorMessage: '项目已暂停' })
        return
      case 'needs_reconciliation':
        this.updateItem(batchId, item, { status: 'blocked', errorCode: 'COST_RECONCILIATION_REQUIRED', errorMessage: '项目费用账本需要对账' })
        return
      case 'draft':
        this.updateItem(batchId, item, {
          status: 'failed',
          finishedAt: new Date().toISOString(),
          errorCode: 'PROJECT_RETURNED_TO_DRAFT',
          errorMessage: '项目已退回草稿，批量运行未启动或已中止',
        })
        return
      default:
        return
    }
  }

  private projectApprovalItem(batchId: string, item: OpenMontageProductionBatchItem, project: VideoProjectRecord): void {
    const stage = this.readItemStage(item)
    if (project.status === 'awaiting_approval') {
      if (stage?.status === 'failed') {
        this.updateItem(batchId, item, {
          status: 'failed',
          finishedAt: new Date().toISOString(),
          errorCode: stage.errorCode ?? 'STAGE_FAILED',
          errorMessage: `阶段 ${stage.stageKey} 执行失败`,
        })
        return
      }
      if (stage?.status === 'succeeded') {
        this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
      }
      return
    }
    if (project.status === 'queued') {
      if (stage?.status === 'approved') {
        this.prepareApprovalContinuation(batchId, item, project, stage)
        return
      }
      if (stage?.status === 'succeeded') {
        this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
        return
      }
      this.updateItem(batchId, item, {
        status: 'blocked',
        errorCode: 'APPROVAL_STATE_UNEXPECTED',
        errorMessage: '项目已回到队列但未检测到已批准的阶段，请检查项目后重新调度',
      })
      return
    }
    if (project.status === 'succeeded') {
      this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
      return
    }
    if (project.status === 'failed') {
      this.updateItem(batchId, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: stage?.errorCode ?? 'PROJECT_FAILED',
        errorMessage: '项目审批或后续执行失败',
      })
      return
    }
    if (project.status === 'cancelled') {
      this.updateItem(batchId, item, { status: 'cancelled', finishedAt: new Date().toISOString() })
      return
    }
    if (project.status === 'draft') {
      if (stage?.status === 'approved') {
        this.prepareApprovalContinuation(batchId, item, project, stage)
        return
      }
      this.updateItem(batchId, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: 'PROJECT_REJECTED',
        errorMessage: '审批未通过或项目已退回草稿（批量不会自动重试）',
      })
      return
    }
    if (project.status === 'paused') {
      this.updateItem(batchId, item, { status: 'blocked', errorCode: 'PROJECT_PAUSED', errorMessage: '项目已暂停' })
      return
    }
    if (project.status === 'needs_reconciliation') {
      this.updateItem(batchId, item, { status: 'blocked', errorCode: 'COST_RECONCILIATION_REQUIRED', errorMessage: '项目费用账本需要对账' })
    }
  }

  private applyStageStatus(batchId: string, item: OpenMontageProductionBatchItem, stage: VideoStageRecord): void {
    switch (stage.status) {
      case 'succeeded': {
        const project = this.repo.getProject(item.projectId)
        if (project) {
          this.prepareApprovalContinuation(batchId, item, project, stage)
        } else {
          this.updateItem(batchId, item, { status: 'succeeded', finishedAt: new Date().toISOString(), errorCode: null, errorMessage: null })
        }
        return
      }
      case 'awaiting_approval':
        this.updateItem(batchId, item, {
          status: 'awaiting_approval',
          finishedAt: null,
          errorCode: 'APPROVAL_REQUIRED',
          errorMessage: `阶段 ${stage.stageKey} 等待人工审批（批量不会自动批准）`,
        })
        return
      case 'failed':
        this.updateItem(batchId, item, {
          status: 'failed',
          finishedAt: new Date().toISOString(),
          errorCode: stage.errorCode ?? 'STAGE_FAILED',
          errorMessage: `阶段 ${stage.stageKey} 执行失败`,
        })
        return
      case 'paused':
        this.updateItem(batchId, item, {
          status: 'blocked',
          errorCode: stage.errorCode ?? 'STAGE_PAUSED',
          errorMessage: `阶段 ${stage.stageKey} 已暂停`,
        })
        return
      case 'cancelled':
        this.updateItem(batchId, item, { status: 'cancelled', finishedAt: new Date().toISOString() })
        return
      case 'running':
        this.updateItem(batchId, item, { status: 'running' })
        return
      case 'queued':
        this.updateItem(batchId, item, { status: 'queued' })
        return
      case 'approved': {
        const project = this.repo.getProject(item.projectId)
        if (project && (project.status === 'queued' || project.status === 'draft')) {
          this.prepareApprovalContinuation(batchId, item, project, stage)
        } else {
          this.updateItem(batchId, item, { status: 'queued' })
        }
        return
      }
      case 'pending':
        this.updateItem(batchId, item, {
          status: 'blocked',
          errorCode: 'STAGE_PENDING',
          errorMessage: `阶段 ${stage.stageKey} 处于待执行状态但未关联任务，请重新调度`,
        })
        return
      default:
        return
    }
  }

  private prepareApprovalContinuation(
    batchId: string,
    item: OpenMontageProductionBatchItem,
    project: VideoProjectRecord,
    approvedStage: VideoStageRecord,
  ): void {
    const nextStage = this.findNextStage(project.id, approvedStage.stageKey)
    if (!nextStage) {
      this.updateItem(batchId, item, {
        status: 'succeeded',
        finishedAt: new Date().toISOString(),
        errorCode: null,
        errorMessage: null,
      })
      return
    }
    this.updateItem(batchId, item, {
      status: 'pending',
      taskId: null,
      requestId: null,
      stageKey: nextStage.stageKey,
      stageRevision: nextStage.stageRevision,
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
    })
  }

  private async dispatchItem(batch: VideoProductionBatchRecord, item: OpenMontageProductionBatchItem): Promise<boolean> {
    const project = this.repo.getProject(item.projectId)
    if (!project) {
      this.updateItem(batch.id, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: 'PROJECT_NOT_FOUND',
        errorMessage: '项目不存在',
      })
      return false
    }
    const candidate = this.pickDispatchStage(project, item)
    if (!candidate) {
      this.updateItem(batch.id, item, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        errorCode: 'NO_LEGAL_STAGE',
        errorMessage: '项目没有可执行的合法阶段，请先生成方案/脚本等阶段内容或单独运行项目',
      })
      return false
    }
    const now = new Date().toISOString()
    const step = item.step + 1
    const requestId = `batch:${batch.id}:${item.projectId}:step:${step}`
    const claimed = this.repo.updateProductionBatchItem(batch.id, item.projectId, {
      status: 'queued',
      step,
      requestId,
      stageKey: candidate.stageKey,
      stageRevision: candidate.stageRevision,
      taskId: null,
      startedAt: item.startedAt ?? now,
      finishedAt: null,
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    })
    try {
      const result = await this.runner.runProject(
        item.projectId,
        {
          expectedRevision: project.revision,
          stageKey: candidate.stageKey,
          stageRevision: candidate.stageRevision,
        },
        requestId,
      )
      const taskId = typeof result.response.taskId === 'string' ? result.response.taskId : null
      this.repo.updateProductionBatchItem(batch.id, item.projectId, {
        status: 'queued',
        taskId,
        updatedAt: new Date().toISOString(),
      })
      this.repo.appendEvent({
        projectId: item.projectId,
        eventType: 'batch.dispatched',
        payload: {
          batchId: batch.id,
          taskId,
          requestId,
          step,
          stageKey: candidate.stageKey,
          stageRevision: candidate.stageRevision,
          budgetCurrency: claimed.budgetCurrency,
          budgetCapMinor: claimed.budgetCapMinor,
        },
      })
      const settled = this.repo.getStage(item.projectId, candidate.stageKey, candidate.stageRevision)
      if (settled && ['succeeded', 'failed', 'awaiting_approval', 'paused', 'cancelled'].includes(settled.status)) {
        void this.enqueueReconcile(batch.id).catch(() => undefined)
      }
      return true
    } catch (cause) {
      const code = readErrorCode(cause)
      const message = cause instanceof Error ? cause.message : String(cause)
      const blocked = BLOCK_DISPATCH_CODES.has(code)
      this.updateItem(batch.id, claimed, {
        status: blocked ? 'blocked' : 'failed',
        taskId: null,
        finishedAt: blocked ? null : new Date().toISOString(),
        errorCode: code,
        errorMessage: message.slice(0, 500),
      })
      return false
    }
  }

  private pickDispatchStage(project: VideoProjectRecord, item: OpenMontageProductionBatchItem): VideoStageRecord | null {
    const latestByKey = this.latestStages(project.id)
    if (item.stageKey && item.stageRevision) {
      const target = this.repo.getStage(project.id, item.stageKey, item.stageRevision)
      const latest = latestByKey.get(item.stageKey)
      if (
        target
        && latest
        && target.stageRevision === latest.stageRevision
        && isAttemptableStageStatus(target.status)
      ) {
        return target
      }
    }
    const legal = [...latestByKey.values()].filter((stage) => isAttemptableStageStatus(stage.status))
    if (legal.length === 0) return null
    if (project.currentStage) {
      const preferred = legal.find((stage) => stage.stageKey === project.currentStage)
      if (preferred) return preferred
    }
    return legal.find((stage) => stage.status === 'pending') ?? legal[0]
  }

  private findNextStage(projectId: string, completedStageKey: string): VideoStageRecord | null {
    const latest = [...this.latestStages(projectId).values()]
    return latest.find((stage) => (
      stage.stageKey !== completedStageKey
      && stage.status === 'pending'
    )) ?? null
  }

  private latestStages(projectId: string): Map<string, VideoStageRecord> {
    const result = new Map<string, VideoStageRecord>()
    for (const stage of this.repo.listStages(projectId)) {
      const existing = result.get(stage.stageKey)
      if (!existing || stage.stageRevision > existing.stageRevision) result.set(stage.stageKey, stage)
    }
    return result
  }

  private readItemStage(item: OpenMontageProductionBatchItem): VideoStageRecord | null {
    if (!item.stageKey || !item.stageRevision) return null
    return this.repo.getStage(item.projectId, item.stageKey, item.stageRevision)
  }

  private updateItem(
    batchId: string,
    item: OpenMontageProductionBatchItem,
    patch: {
      status?: OpenMontageProductionBatchItem['status']
      taskId?: string | null
      requestId?: string | null
      stageKey?: string | null
      stageRevision?: number | null
      step?: number
      startedAt?: string | null
      finishedAt?: string | null
      errorCode?: string | null
      errorMessage?: string | null
    },
  ): OpenMontageProductionBatchItem {
    const current = this.repo.listProductionBatchItems(batchId).find((candidate) => candidate.projectId === item.projectId) ?? item
    const next = { ...current, ...patch }
    const changed = next.status !== current.status
      || next.taskId !== current.taskId
      || next.requestId !== current.requestId
      || next.stageKey !== current.stageKey
      || next.stageRevision !== current.stageRevision
      || next.step !== current.step
      || next.startedAt !== current.startedAt
      || next.finishedAt !== current.finishedAt
      || next.errorCode !== current.errorCode
      || next.errorMessage !== current.errorMessage
    if (!changed) return current
    const updated = this.repo.updateProductionBatchItem(batchId, item.projectId, patch)
    if (updated.status !== current.status && ['succeeded', 'failed', 'awaiting_approval', 'blocked', 'cancelled'].includes(updated.status)) {
      try {
        this.repo.appendEvent({
          projectId: updated.projectId,
          eventType: updated.status === 'succeeded' ? 'batch.item_succeeded' : 'batch.item_status',
          payload: {
            batchId,
            status: updated.status,
            errorCode: updated.errorCode,
            stageKey: updated.stageKey,
            stageRevision: updated.stageRevision,
            taskId: updated.taskId,
            step: updated.step,
          },
        })
      } catch {
        // Event projection is best-effort; the batch item transition is already durable.
      }
    }
    return updated
  }
}

function parseBatchBudget(value: unknown): { currency: string; totalCapMinor: number; requirePaidApproval: boolean } {
  const budget = requireObject(value, 'budget')
  assertKnownKeys(budget, new Set(['currency', 'totalCapMinor', 'requirePaidApproval']), 'budget')
  const currency = requireText(budget.currency, 'budget.currency', 3)
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new BatchProductionError('BATCH_BUDGET_INVALID', 'budget.currency 必须为 3 位大写货币代码，例如 USD')
  }
  const totalCapMinor = requireNonNegativeInteger(budget.totalCapMinor, 'budget.totalCapMinor')
  if (budget.requirePaidApproval !== undefined && typeof budget.requirePaidApproval !== 'boolean') {
    throw new BatchProductionError('BATCH_INVALID', 'budget.requirePaidApproval 必须为布尔值')
  }
  return {
    currency,
    totalCapMinor,
    requirePaidApproval: budget.requirePaidApproval === undefined ? true : budget.requirePaidApproval,
  }
}

function requireProjectIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BatchProductionError('BATCH_INVALID', 'projectIds 必须是非空数组')
  }
  if (value.length > OPENMONTAGE_BATCH_MAX_PROJECTS) {
    throw new BatchProductionError('BATCH_INVALID', `单个批次最多包含 ${OPENMONTAGE_BATCH_MAX_PROJECTS} 个项目`)
  }
  const ids: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const projectId = requireText(raw, 'projectIds[]', 200)
    if (seen.has(projectId)) {
      throw new BatchProductionError('BATCH_INVALID', `projectIds 中存在重复项目 ${projectId}`)
    }
    seen.add(projectId)
    ids.push(projectId)
  }
  return ids
}

function parseAllocations(value: unknown, projectIds: string[], totalCapMinor: number): Map<string, number> {
  if (value === undefined || value === null) {
    const count = projectIds.length
    const base = Math.floor(totalCapMinor / count)
    const remainder = totalCapMinor - base * count
    return new Map(projectIds.map((projectId, index) => [projectId, base + (index < remainder ? 1 : 0)]))
  }
  if (!Array.isArray(value)) {
    throw new BatchProductionError('BATCH_BUDGET_INVALID', 'allocations 必须为数组')
  }
  const allowed = new Set(projectIds)
  const result = new Map<string, number>()
  for (const raw of value) {
    const allocation = requireObject(raw, 'allocations[]')
    assertKnownKeys(allocation, new Set(['projectId', 'capMinor']), 'allocations[]')
    const projectId = requireText(allocation.projectId, 'allocations[].projectId', 200)
    if (!allowed.has(projectId)) {
      throw new BatchProductionError('BATCH_BUDGET_INVALID', `allocations 中的项目 ${projectId} 不在 projectIds 中`)
    }
    if (result.has(projectId)) {
      throw new BatchProductionError('BATCH_BUDGET_INVALID', `allocations 中存在重复项目 ${projectId}`)
    }
    result.set(projectId, requireNonNegativeInteger(allocation.capMinor, `allocations[${projectId}].capMinor`))
  }
  for (const projectId of projectIds) {
    if (!result.has(projectId)) {
      throw new BatchProductionError('BATCH_BUDGET_INVALID', `缺少项目 ${projectId} 的预算分配`)
    }
  }
  return result
}

function computeBatchStatus(items: OpenMontageProductionBatchItem[]): OpenMontageBatchStatus {
  if (items.some((item) => item.status === 'running' || item.status === 'queued' || item.status === 'pending')) {
    return 'running'
  }
  if (items.some((item) => item.status === 'awaiting_approval' || item.status === 'blocked')) {
    return 'awaiting_approval'
  }
  return 'completed'
}

function summarizeItems(items: OpenMontageProductionBatchItem[]): OpenMontageProductionBatchSummary {
  const summary: OpenMontageProductionBatchSummary = {
    itemCount: items.length,
    pending: 0,
    queued: 0,
    running: 0,
    awaitingApproval: 0,
    blocked: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
  }
  for (const item of items) {
    switch (item.status) {
      case 'pending':
        summary.pending += 1
        break
      case 'queued':
        summary.queued += 1
        break
      case 'running':
        summary.running += 1
        break
      case 'awaiting_approval':
        summary.awaitingApproval += 1
        break
      case 'blocked':
        summary.blocked += 1
        break
      case 'succeeded':
        summary.succeeded += 1
        break
      case 'failed':
        summary.failed += 1
        break
      case 'cancelled':
        summary.cancelled += 1
        break
    }
  }
  return summary
}

function requireObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BatchProductionError('BATCH_INVALID', `${field} 必须为 JSON 对象`)
  }
  return value as Record<string, unknown>
}

function assertKnownKeys(value: Record<string, unknown>, allowed: Set<string>, field: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key) && value[key] !== undefined) {
      throw new BatchProductionError('BATCH_INVALID', `${field} 包含不支持的字段 ${key}`)
    }
  }
}

function requireText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string') throw new BatchProductionError('BATCH_INVALID', `${field} 必须为字符串`)
  const trimmed = value.trim()
  if (!trimmed) throw new BatchProductionError('BATCH_INVALID', `${field} 不能为空`)
  if (trimmed.length > maxLength) throw new BatchProductionError('BATCH_INVALID', `${field} 长度不能超过 ${maxLength}`)
  return trimmed
}

function requireIntegerInRange(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BatchProductionError('BATCH_INVALID', `${field} 必须是 ${min} 到 ${max} 之间的整数`)
  }
  return value
}

function requireNonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new BatchProductionError('BATCH_BUDGET_INVALID', `${field} 必须是非负安全整数（最小货币单位）`)
  }
  return value
}

function isAttemptableStageStatus(status: string): boolean {
  return (OPENMONTAGE_BATCH_ATTEMPTABLE_STAGE_STATUSES as readonly string[]).includes(status)
}

function readErrorCode(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code?: unknown }).code
    if (typeof code === 'string' && code.trim()) return code.trim()
  }
  return 'BATCH_DISPATCH_FAILED'
}
