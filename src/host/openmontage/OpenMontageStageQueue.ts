import { randomUUID } from 'node:crypto'
import { redactBridgeText } from './BridgeClient'
import type { AgentRunner, StageOutcome, StageRunInput } from './AgentRunner'
import { AgentRunnerError } from './AgentRunner'
import { StageContextError, type StageContextProvider } from './StageContext'
import type { GenerationQueue, QueueExecutionContext } from '../queue/GenerationQueue'
import { QueueTaskError } from '../queue/GenerationQueue'
import {
  VideoProjectRepositoryError,
  type VideoProjectRecord,
  type VideoProjectRepository,
  type VideoProjectStatus,
  type VideoRunRecord,
  type VideoStageRecord,
  type VideoStageStatus,
} from '../storage/videoProjectRepository'
import type { TaskKind, TaskRecord, TaskRepository } from '../storage/taskRepository'
import type { OpenMontageTokenTotals } from '../../shared/openmontage/observability'
import { OpenMontageResourceError, type OpenMontageResourceGuard } from './OpenMontageObservability'

export const OPENMONTAGE_STAGE_TASK_KIND = 'openmontage-stage' as const satisfies TaskKind

const STARTABLE_STAGE_STATUSES: VideoStageStatus[] = ['queued', 'paused', 'failed', 'running']
const STARTABLE_PROJECT_STATUSES: VideoProjectStatus[] = ['queued', 'paused', 'failed', 'running']
const ENQUEUEABLE_STAGE_STATUSES: VideoStageStatus[] = ['pending', 'approved', 'queued', 'failed', 'paused', 'cancelled']
const ENQUEUEABLE_PROJECT_STATUSES: VideoProjectStatus[] = ['draft', 'queued', 'paused', 'failed', 'cancelled']

export class OpenMontageStageError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OpenMontageStageError'
  }
}

export interface OpenMontageStagePayload {
  projectId: string
  stageKey: string
  stageRevision: number
}

export interface EnqueueOpenMontageStageInput {
  projectId: string
  stageKey: string
  stageRevision: number
  clientRequestId?: string
  priority?: number
  maxAttempts?: number
}

export interface EnqueueOpenMontageStageResult {
  task: TaskRecord
  duplicate: boolean
}

export interface OpenMontageStageQueueOptions {
  repo: VideoProjectRepository
  tasks: TaskRepository
  runner: AgentRunner
  leaseDurationMs?: number
  renewIntervalMs?: number
  now?: () => Date
  workerPrefix?: string
  contextProvider?: StageContextProvider
  resourceGuard?: OpenMontageResourceGuard
}

interface ProgressState {
  eventCount: number
  lastEventType: string | null
  lastEventSeq: number | null
}

export class OpenMontageStageQueue {
  private readonly repo: VideoProjectRepository
  private readonly tasks: TaskRepository
  private readonly runner: AgentRunner
  private readonly leaseDurationMs: number
  private readonly renewIntervalMs: number
  private readonly now: () => Date
  private readonly workerPrefix: string
  private readonly contextProvider: StageContextProvider | null
  private readonly resourceGuard: OpenMontageResourceGuard | null
  private attachedQueue: GenerationQueue | null = null

  constructor(options: OpenMontageStageQueueOptions) {
    this.repo = options.repo
    this.tasks = options.tasks
    this.runner = options.runner
    this.now = options.now ?? (() => new Date())
    this.leaseDurationMs = options.leaseDurationMs ?? 30_000
    this.renewIntervalMs = options.renewIntervalMs ?? 10_000
    this.workerPrefix = options.workerPrefix ?? 'openmontage-worker'
    this.contextProvider = options.contextProvider ?? null
    this.resourceGuard = options.resourceGuard ?? null
    if (!Number.isFinite(this.leaseDurationMs) || this.leaseDurationMs <= 0) {
      throw new OpenMontageStageError('VALIDATION_ERROR', 'leaseDurationMs 必须为正数')
    }
    if (!Number.isFinite(this.renewIntervalMs) || this.renewIntervalMs <= 0 || this.renewIntervalMs >= this.leaseDurationMs) {
      throw new OpenMontageStageError('VALIDATION_ERROR', 'renewIntervalMs 必须大于 0 且小于 leaseDurationMs')
    }
  }

  attach(queue: GenerationQueue): () => void {
    queue.register(OPENMONTAGE_STAGE_TASK_KIND, (task, context) => this.handleTask(task, context))
    this.attachedQueue = queue
    const unsubscribe = queue.onTaskChange((taskId) => this.reconcileTask(taskId))
    return () => {
      unsubscribe()
      if (this.attachedQueue === queue) this.attachedQueue = null
    }
  }

  async probeRunner(): Promise<{ available: boolean; reason?: string }> {
    try {
      const probe = await this.runner.probe()
      return probe.available
        ? { available: true }
        : { available: false, reason: redactBridgeText(probe.reason?.trim() || 'OpenMontage Agent 不可用') }
    } catch (cause) {
      return {
        available: false,
        reason: redactBridgeText(cause instanceof Error ? cause.message : String(cause)),
      }
    }
  }

  pauseTask(taskId: string): boolean {
    return this.attachedQueue?.pause(taskId) ?? false
  }

  resumeTask(taskId: string): boolean {
    return this.attachedQueue?.resume(taskId) ?? false
  }

  cancelTask(taskId: string): boolean {
    return this.attachedQueue?.cancel(taskId) ?? false
  }

  enqueueStage(input: EnqueueOpenMontageStageInput): EnqueueOpenMontageStageResult {
    const projectId = requireNonEmpty(input.projectId, 'projectId')
    const stageKey = requireNonEmpty(input.stageKey, 'stageKey')
    if (!Number.isInteger(input.stageRevision) || input.stageRevision < 1) {
      throw new OpenMontageStageError('VALIDATION_ERROR', 'stageRevision 必须为正整数')
    }
    const stageRevision = input.stageRevision
    const clientRequestId = input.clientRequestId?.trim() || undefined

    if (clientRequestId) {
      const existing = this.tasks.getByClientRequestId(clientRequestId)
      if (existing) {
        if (!matchesTask(existing, projectId, stageKey, stageRevision)) {
          throw new OpenMontageStageError('CLIENT_REQUEST_CONFLICT', 'clientRequestId 已用于其他任务')
        }
        return { task: existing, duplicate: true }
      }
    }

    const activeTasks = this.tasks.listActiveByKind(OPENMONTAGE_STAGE_TASK_KIND)
      .filter((task) => parseStagePayload(task.queuePayload)?.projectId === projectId)
    const sameStage = activeTasks.find((task) => {
      const payload = parseStagePayload(task.queuePayload)
      return payload?.stageKey === stageKey && payload.stageRevision === stageRevision
    })
    if (sameStage) return { task: sameStage, duplicate: true }
    if (activeTasks.length > 0) {
      throw new OpenMontageStageError('ACTIVE_STAGE_CONFLICT', '项目已有进行中的 OpenMontage 阶段任务')
    }

    const project = this.repo.getProject(projectId)
    if (!project) throw new OpenMontageStageError('PROJECT_NOT_FOUND', '视频项目不存在')
    if (project.archivedAt) throw new OpenMontageStageError('PROJECT_ARCHIVED', '视频项目已归档')
    if (!ENQUEUEABLE_PROJECT_STATUSES.includes(project.status)) {
      throw new OpenMontageStageError('INVALID_PROJECT_STATUS', `项目状态 ${project.status} 不可入队阶段`)
    }
    const stage = this.repo.getStage(projectId, stageKey, stageRevision)
    if (!stage) throw new OpenMontageStageError('STAGE_NOT_FOUND', '视频阶段不存在')
    if (!ENQUEUEABLE_STAGE_STATUSES.includes(stage.status)) {
      throw new OpenMontageStageError('INVALID_STAGE_STATUS', `阶段状态 ${stage.status} 不可入队`)
    }

    const now = this.now()
    this.repo.expireStaleRuns(now)
    const activeRun = this.repo.getActiveRun(projectId)
    if (activeRun) {
      throw new OpenMontageStageError('ACTIVE_RUN_CONFLICT', '视频项目已有活跃运行')
    }

    let createdTask: TaskRecord
    this.repo.runInTransaction(() => {
      createdTask = this.tasks.enqueue({
        kind: OPENMONTAGE_STAGE_TASK_KIND,
        clientRequestId,
        input: {
          projectId,
          projectTitle: project.title,
          stageKey,
          stageRevision,
        },
        priority: input.priority,
        maxAttempts: input.maxAttempts,
        queuePayload: { projectId, stageKey, stageRevision },
      })
      this.repo.transitionStage({
        projectId,
        stageKey,
        stageRevision,
        status: 'queued',
        fromStatus: ENQUEUEABLE_STAGE_STATUSES,
        taskId: createdTask.id,
        errorCode: null,
        event: {
          eventType: 'stage.queued',
          payload: { stageKey, stageRevision, taskId: createdTask.id },
        },
      })
      const latest = this.repo.getProject(projectId)
      if (latest && (latest.status !== 'queued' || latest.currentStage !== stageKey)) {
        this.repo.updateProject(projectId, latest.revision, { status: 'queued', currentStage: stageKey })
      }
    })
    this.attachedQueue?.notify()
    return { task: createdTask!, duplicate: false }
  }

  reconcileTask(taskId: string): void {
    const task = this.tasks.getById(taskId)
    if (!task || task.kind !== OPENMONTAGE_STAGE_TASK_KIND) return
    const payload = parseStagePayload(task.queuePayload)
    if (!payload) return
    const stage = this.repo.getStage(payload.projectId, payload.stageKey, payload.stageRevision)
    if (!stage || stage.taskId !== task.id) return

    if (task.status === 'paused' && stage.status === 'queued') {
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'paused',
          fromStatus: 'queued',
          taskId: task.id,
          event: {
            eventType: 'stage.paused',
            payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
          },
        })
        this.moveProjectStatus(payload.projectId, ['queued'], 'paused', { currentStage: payload.stageKey })
      })
      return
    }

    if (task.status === 'cancelled' && ['queued', 'paused', 'running'].includes(stage.status)) {
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'cancelled',
          fromStatus: ['queued', 'paused', 'running'],
          taskId: task.id,
          event: {
            eventType: 'stage.cancelled',
            payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
          },
        })
        this.moveProjectStatus(payload.projectId, ['queued', 'paused', 'running'], 'cancelled', { currentStage: payload.stageKey })
      })
      return
    }

    if (task.status === 'queued' && stage.status === 'paused') {
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'queued',
          fromStatus: 'paused',
          taskId: task.id,
          event: {
            eventType: 'stage.resumed',
            payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
          },
        })
        this.moveProjectStatus(payload.projectId, ['paused'], 'queued', { currentStage: payload.stageKey })
      })
    }
  }

  async handleTask(task: TaskRecord, context: QueueExecutionContext): Promise<Record<string, unknown>> {
    if (task.kind !== OPENMONTAGE_STAGE_TASK_KIND) {
      throw new QueueTaskError('任务类型不匹配', 'invalid_stage_task', false)
    }
    const payload = parseStagePayload(task.queuePayload)
    if (!payload) throw new QueueTaskError('OpenMontage 阶段任务缺少有效参数', 'invalid_stage_payload', false)
    const project = this.repo.getProject(payload.projectId)
    if (!project) throw new QueueTaskError('视频项目不存在', 'project_not_found', false)
    if (project.archivedAt) throw new QueueTaskError('视频项目已归档', 'project_archived', false)
    const stage = this.repo.getStage(payload.projectId, payload.stageKey, payload.stageRevision)
    if (!stage) throw new QueueTaskError('视频阶段不存在', 'stage_not_found', false)
    if (stage.taskId !== task.id) throw new QueueTaskError('阶段任务已被替换或过期', 'stage_task_mismatch', false)
    if (!STARTABLE_STAGE_STATUSES.includes(stage.status)) {
      throw new QueueTaskError(`阶段状态 ${stage.status} 不可执行`, 'invalid_stage_status', false)
    }
    if (!STARTABLE_PROJECT_STATUSES.includes(project.status)) {
      throw new QueueTaskError(`项目状态 ${project.status} 不可执行`, 'invalid_project_status', false)
    }

    const startedAt = this.now()
    const startedAtMs = startedAt.getTime()
    const queueWaitMs = computeQueueWaitMs(task.createdAt, startedAtMs)
    if (this.resourceGuard) {
      try {
        await this.resourceGuard.assertAvailable('stage.run')
      } catch (cause) {
        if (!(cause instanceof OpenMontageResourceError)) throw cause
        const message = redactBridgeText(cause.message).slice(0, 500)
        const zeroUsage = createZeroTokenTotals()
        const issues = cause.issues.map((issue) => ({ ...issue }))
        try {
          this.repo.runInTransaction(() => {
            this.repo.transitionStage({
              projectId: payload.projectId,
              stageKey: payload.stageKey,
              stageRevision: payload.stageRevision,
              status: 'failed',
              fromStatus: STARTABLE_STAGE_STATUSES,
              taskId: task.id,
              errorCode: 'INSUFFICIENT_RESOURCES',
              event: {
                eventType: 'stage.failed',
                payload: {
                  stageKey: payload.stageKey,
                  stageRevision: payload.stageRevision,
                  taskId: task.id,
                  errorCode: 'INSUFFICIENT_RESOURCES',
                  message,
                  durationMs: 0,
                  queueWaitMs,
                  usage: zeroUsage,
                },
              },
            })
            this.repo.appendEvent({
              projectId: payload.projectId,
              eventType: 'performance.resource_blocked',
              payload: { operation: 'stage.run', issues },
            })
            this.moveProjectStatus(payload.projectId, STARTABLE_PROJECT_STATUSES, 'failed', { currentStage: payload.stageKey })
          })
        } catch {
          // Best-effort stage projection; the resource failure is still reported to the queue.
        }
        throw new QueueTaskError(message, 'INSUFFICIENT_RESOURCES', false, {
          outcome: 'failed',
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          elapsedMs: 0,
          durationMs: 0,
          queueWaitMs,
          usage: zeroUsage,
          issues,
        })
      }
    }
    const workerId = `${this.workerPrefix}:${task.id}:${task.attempt}:${randomUUID()}`
    let run: VideoRunRecord
    try {
      run = this.repo.acquireRun({
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        leaseOwner: workerId,
        leaseExpiresAt: new Date(startedAtMs + this.leaseDurationMs).toISOString(),
        taskId: task.id,
      }, startedAt)
    } catch (cause) {
      if (cause instanceof VideoProjectRepositoryError && cause.code === 'ACTIVE_RUN_CONFLICT') {
        const active = this.repo.getActiveRun(payload.projectId)
        const retryAfterMs = active?.leaseExpiresAt
          ? Math.max(0, Date.parse(active.leaseExpiresAt) - startedAtMs) + 50
          : 0
        throw new QueueTaskError(
          'OpenMontage 项目已有活跃运行，稍后重试',
          'openmontage_active_run_conflict',
          true,
          {
            projectId: payload.projectId,
            stageKey: payload.stageKey,
            stageRevision: payload.stageRevision,
            activeRunId: active?.runId ?? null,
          },
          retryAfterMs,
        )
      }
      throw new QueueTaskError('无法为 OpenMontage 阶段获取运行租约', 'openmontage_acquire_failed', false)
    }

    let runningStage: VideoStageRecord
    try {
      runningStage = this.repo.runInTransaction(() => {
        const nextStage = this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'running',
          fromStatus: STARTABLE_STAGE_STATUSES,
          taskId: task.id,
          errorCode: null,
          incrementAttempt: true,
          event: {
            runId: run.runId,
            eventType: 'stage.started',
            payload: {
              stageKey: payload.stageKey,
              stageRevision: payload.stageRevision,
              taskId: task.id,
              attempt: task.attempt,
              queueWaitMs,
            },
          },
        })
        this.moveProjectStatus(payload.projectId, STARTABLE_PROJECT_STATUSES, 'running', { currentStage: payload.stageKey })
        return nextStage
      })
    } catch {
      try { this.repo.completeRun(run.runId, 'failed', { taskId: task.id }) } catch { /* run already terminal */ }
      throw new QueueTaskError('无法启动 OpenMontage 阶段', 'openmontage_start_failed', false)
    }

    const runningProject = this.repo.getProject(payload.projectId)
    let runnerInput: StageRunInput = {
      projectId: payload.projectId,
      runId: run.runId,
      stage: payload.stageKey,
      expectedRevision: runningProject?.revision ?? project.revision,
      pipelineHash: runningProject?.manifestHash ?? project.manifestHash,
      ...(runningStage.checkpointRef ? { checkpointRef: runningStage.checkpointRef } : {}),
    }

    const controller = new AbortController()
    const agentUsage = createZeroTokenTotals()
    let finished = false
    let leaseLost = false
    let timer: ReturnType<typeof setInterval> | null = null
    const progress: ProgressState = { eventCount: 0, lastEventType: null, lastEventSeq: null }

    const stopHeartbeat = () => {
      if (timer) {
        clearInterval(timer)
        timer = null
      }
    }
    const removeAbortListener = () => {
      context.signal.removeEventListener('abort', onAbort)
    }
    const finishGuards = () => {
      finished = true
      stopHeartbeat()
      removeAbortListener()
    }
    const onAbort = () => interrupt()
    const interrupt = () => {
      if (finished) return
      finishGuards()
      controller.abort()
      if (leaseLost) return
      try {
        this.finalizeInterrupted(task, payload, run, workerId)
      } catch {
        // Best-effort status projection during queue pause/cancel/stop.
      }
    }

    context.signal.addEventListener('abort', onAbort, { once: true })
    if (context.signal.aborted) interrupt()
    if (finished) {
      throw new QueueTaskError('OpenMontage 阶段任务已中断', 'aborted', false, {
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        runId: run.runId,
      })
    }

    const reportProgress = () => {
      context.updateProgress({
        openmontage: {
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          runId: run.runId,
          status: 'running',
          eventCount: progress.eventCount,
          lastEventType: progress.lastEventType,
          lastEventSeq: progress.lastEventSeq,
        },
        elapsedMs: Math.max(0, this.now().getTime() - startedAtMs),
      })
    }
    reportProgress()

    timer = setInterval(() => {
      if (finished || leaseLost) return
      try {
        const now = this.now()
        this.repo.renewRunLease(
          run.runId,
          workerId,
          new Date(now.getTime() + this.leaseDurationMs).toISOString(),
          now,
        )
      } catch {
        leaseLost = true
        controller.abort()
      }
    }, this.renewIntervalMs)
    timer.unref?.()

    let outcomeValue: unknown
    let runnerErrorMessage: string | null = null
    try {
      const probe = await this.runner.probe()
      if (finished || leaseLost || context.signal.aborted) throw new Error('stage aborted before runner')
      if (!probe.available) {
        throw new AgentRunnerError('AGENT_UNAVAILABLE', probe.reason?.trim() || 'OpenMontage Agent 不可用', false)
      }
      if (this.contextProvider) {
        const stageContext = await this.contextProvider.buildStageContext(runningProject ?? project, payload.stageKey)
        if (finished || leaseLost || context.signal.aborted) throw new Error('stage aborted before runner')
        runnerInput = { ...runnerInput, context: stageContext }
      }
      outcomeValue = await this.runner.runStage(runnerInput, controller.signal, (event) => {
        if (finished || leaseLost || controller.signal.aborted) return
        progress.eventCount += 1
        if (typeof event?.seq === 'number' && Number.isFinite(event.seq)) progress.lastEventSeq = event.seq
        progress.lastEventType = typeof event?.type === 'string'
          ? redactBridgeText(event.type).slice(0, 80)
          : null
        absorbAgentUsage(event, agentUsage)
        reportProgress()
      })
    } catch (cause) {
      if (leaseLost) {
        finishGuards()
        throw new QueueTaskError('OpenMontage 阶段运行租约丢失', 'run_lease_lost', false, {
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          runId: run.runId,
        })
      }
      if (finished || context.signal.aborted || controller.signal.aborted) {
        finishGuards()
        throw new QueueTaskError('OpenMontage 阶段任务已中断', 'aborted', false, {
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          runId: run.runId,
        })
      }
      if (cause instanceof AgentRunnerError) {
        outcomeValue = { type: 'failed', code: cause.code, retryable: cause.retryable }
        runnerErrorMessage = redactBridgeText(cause.message)
      } else if (cause instanceof StageContextError) {
        outcomeValue = { type: 'failed', code: cause.code, retryable: cause.retryable }
        runnerErrorMessage = redactBridgeText(cause.message)
      } else if (cause instanceof QueueTaskError) {
        outcomeValue = { type: 'failed', code: cause.code, retryable: cause.retryable }
        runnerErrorMessage = redactBridgeText(cause.message)
      } else {
        outcomeValue = { type: 'failed', code: 'openmontage_stage_error', retryable: true }
        runnerErrorMessage = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
      }
    }

    if (leaseLost) {
      finishGuards()
      throw new QueueTaskError('OpenMontage 阶段运行租约丢失', 'run_lease_lost', false, {
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        runId: run.runId,
      })
    }
    if (finished || context.signal.aborted || controller.signal.aborted) {
      finishGuards()
      throw new QueueTaskError('OpenMontage 阶段任务已中断', 'aborted', false, {
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        runId: run.runId,
      })
    }
    finishGuards()

    try {
      const now = this.now()
      this.repo.renewRunLease(
        run.runId,
        workerId,
        new Date(now.getTime() + this.leaseDurationMs).toISOString(),
        now,
      )
    } catch {
      leaseLost = true
      controller.abort()
      throw new QueueTaskError('OpenMontage 阶段运行租约丢失', 'run_lease_lost', false, {
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        runId: run.runId,
      })
    }

    const normalized = normalizeStageOutcome(outcomeValue)
    const outcome: StageOutcome = normalized.ok
      ? normalized.outcome
      : { type: 'failed', code: 'invalid_stage_outcome', retryable: false }
    if (!normalized.ok) runnerErrorMessage = 'OpenMontage Agent 返回了无效的阶段结果'

    const elapsedMs = Math.max(0, this.now().getTime() - startedAtMs)
    const usage = { ...agentUsage }
    const baseResult = {
      projectId: payload.projectId,
      stageKey: payload.stageKey,
      stageRevision: payload.stageRevision,
      runId: run.runId,
      elapsedMs,
      durationMs: elapsedMs,
      queueWaitMs,
      usage,
    }

    if (outcome.type === 'completed') {
      const checkpointRef = outcome.checkpointRef
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'succeeded',
          fromStatus: 'running',
          taskId: task.id,
          checkpointRef,
          errorCode: null,
          event: {
            runId: run.runId,
            eventType: 'stage.completed',
            payload: {
              stageKey: payload.stageKey,
              stageRevision: payload.stageRevision,
              taskId: task.id,
              checkpointRef,
              durationMs: elapsedMs,
              queueWaitMs,
              usage,
            },
          },
        })
        this.repo.completeRun(run.runId, 'succeeded', { taskId: task.id })
        this.moveProjectStatus(payload.projectId, ['running'], 'queued', { currentStage: payload.stageKey })
      })
      return { outcome: 'completed', ...baseResult, checkpointRef }
    }

    if (outcome.type === 'awaiting_approval') {
      const checkpointRef = outcome.checkpointRef
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'awaiting_approval',
          fromStatus: 'running',
          taskId: task.id,
          checkpointRef,
          errorCode: null,
          event: {
            runId: run.runId,
            eventType: 'stage.awaiting_approval',
            payload: {
              stageKey: payload.stageKey,
              stageRevision: payload.stageRevision,
              taskId: task.id,
              checkpointRef,
              durationMs: elapsedMs,
              queueWaitMs,
              usage,
            },
          },
        })
        this.repo.completeRun(run.runId, 'succeeded', { taskId: task.id })
        this.moveProjectStatus(payload.projectId, ['running'], 'awaiting_approval', { currentStage: payload.stageKey })
      })
      return { outcome: 'awaiting_approval', ...baseResult, checkpointRef }
    }

    if (outcome.type === 'needs_reconciliation') {
      const reason = redactBridgeText(outcome.reason).slice(0, 500)
      this.repo.runInTransaction(() => {
        this.repo.transitionStage({
          projectId: payload.projectId,
          stageKey: payload.stageKey,
          stageRevision: payload.stageRevision,
          status: 'paused',
          fromStatus: 'running',
          taskId: task.id,
          errorCode: 'needs_reconciliation',
          event: {
            runId: run.runId,
            eventType: 'stage.needs_reconciliation',
            payload: {
              stageKey: payload.stageKey,
              stageRevision: payload.stageRevision,
              taskId: task.id,
              reason,
              durationMs: elapsedMs,
              queueWaitMs,
              usage,
            },
          },
        })
        this.repo.completeRun(run.runId, 'failed', { taskId: task.id })
        this.moveProjectStatus(payload.projectId, ['running'], 'needs_reconciliation', { currentStage: payload.stageKey })
      })
      throw new QueueTaskError(
        `OpenMontage 阶段需要人工对账：${reason}`,
        'needs_reconciliation',
        false,
        { outcome: 'needs_reconciliation', ...baseResult, reason },
      )
    }

    const code = normalizeErrorCode(outcome.code)
    const message = (runnerErrorMessage?.trim() || `OpenMontage 阶段失败（${code}）`).slice(0, 500)
    this.repo.runInTransaction(() => {
      this.repo.transitionStage({
        projectId: payload.projectId,
        stageKey: payload.stageKey,
        stageRevision: payload.stageRevision,
        status: 'failed',
        fromStatus: 'running',
        taskId: task.id,
        errorCode: code,
        event: {
          runId: run.runId,
          eventType: 'stage.failed',
          payload: {
            stageKey: payload.stageKey,
            stageRevision: payload.stageRevision,
            taskId: task.id,
            errorCode: code,
            message,
            durationMs: elapsedMs,
            queueWaitMs,
            usage,
          },
        },
      })
      this.repo.completeRun(run.runId, 'failed', { taskId: task.id })
      this.moveProjectStatus(payload.projectId, ['running'], 'failed', { currentStage: payload.stageKey })
    })
    throw new QueueTaskError(message, code, outcome.retryable, {
      outcome: 'failed',
      ...baseResult,
      retryable: outcome.retryable,
    })
  }

  private finalizeInterrupted(
    task: TaskRecord,
    payload: OpenMontageStagePayload,
    run: VideoRunRecord,
    workerId: string,
  ): void {
    const currentRun = this.repo.getRun(run.runId)
    if (!currentRun || currentRun.status !== 'active' || currentRun.leaseOwner !== workerId) return
    const latestTask = this.tasks.getById(task.id)
    const taskStatus = latestTask?.status
    const stage = this.repo.getStage(payload.projectId, payload.stageKey, payload.stageRevision)
    if (!stage || stage.taskId !== task.id) {
      this.repo.completeRun(run.runId, 'cancelled', { taskId: task.id })
      return
    }

    this.repo.runInTransaction(() => {
      if (taskStatus === 'paused') {
        if (stage.status === 'running' || stage.status === 'queued') {
          this.repo.transitionStage({
            projectId: payload.projectId,
            stageKey: payload.stageKey,
            stageRevision: payload.stageRevision,
            status: 'paused',
            fromStatus: ['running', 'queued'],
            taskId: task.id,
            errorCode: null,
            event: {
              runId: run.runId,
              eventType: 'stage.paused',
              payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
            },
          })
        }
        this.moveProjectStatus(payload.projectId, ['running', 'queued'], 'paused', { currentStage: payload.stageKey })
      } else if (taskStatus === 'cancelled') {
        if (['running', 'queued', 'paused'].includes(stage.status)) {
          this.repo.transitionStage({
            projectId: payload.projectId,
            stageKey: payload.stageKey,
            stageRevision: payload.stageRevision,
            status: 'cancelled',
            fromStatus: ['running', 'queued', 'paused'],
            taskId: task.id,
            event: {
              runId: run.runId,
              eventType: 'stage.cancelled',
              payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
            },
          })
        }
        this.moveProjectStatus(payload.projectId, ['running', 'queued', 'paused'], 'cancelled', { currentStage: payload.stageKey })
      } else if (taskStatus === 'queued') {
        if (stage.status === 'running' || stage.status === 'queued') {
          this.repo.transitionStage({
            projectId: payload.projectId,
            stageKey: payload.stageKey,
            stageRevision: payload.stageRevision,
            status: 'queued',
            fromStatus: ['running', 'queued'],
            taskId: task.id,
            errorCode: null,
            event: {
              runId: run.runId,
              eventType: 'stage.requeued',
              payload: { stageKey: payload.stageKey, stageRevision: payload.stageRevision, taskId: task.id },
            },
          })
        }
        this.moveProjectStatus(payload.projectId, ['running', 'queued'], 'queued', { currentStage: payload.stageKey })
      } else {
        const latestRun = this.repo.getRun(run.runId)
        if (latestRun?.status === 'active') this.repo.completeRun(run.runId, 'cancelled', { taskId: task.id })
        return
      }
      const latestRun = this.repo.getRun(run.runId)
      if (latestRun?.status === 'active') this.repo.completeRun(run.runId, 'cancelled', { taskId: task.id })
    })
  }

  private moveProjectStatus(
    projectId: string,
    from: VideoProjectStatus[],
    to: VideoProjectStatus,
    options: { currentStage?: string } = {},
  ): VideoProjectRecord | null {
    const project = this.repo.getProject(projectId)
    if (!project || project.archivedAt || !from.includes(project.status)) return null
    if (project.status === to && (options.currentStage === undefined || project.currentStage === options.currentStage)) {
      return project
    }
    return this.repo.updateProject(projectId, project.revision, {
      status: to,
      ...(options.currentStage !== undefined ? { currentStage: options.currentStage } : {}),
    })
  }
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new OpenMontageStageError('VALIDATION_ERROR', `${field} 必须为非空字符串`)
  }
  return value.trim()
}

function parseStagePayload(value: unknown): OpenMontageStagePayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const projectId = typeof record.projectId === 'string' ? record.projectId.trim() : ''
  const stageKey = typeof record.stageKey === 'string' ? record.stageKey.trim() : ''
  const stageRevision = record.stageRevision
  if (!projectId || !stageKey || typeof stageRevision !== 'number' || !Number.isInteger(stageRevision) || stageRevision < 1) {
    return null
  }
  return { projectId, stageKey, stageRevision }
}

function matchesTask(task: TaskRecord, projectId: string, stageKey: string, stageRevision: number): boolean {
  if (task.kind !== OPENMONTAGE_STAGE_TASK_KIND) return false
  const payload = parseStagePayload(task.queuePayload)
  return payload?.projectId === projectId && payload.stageKey === stageKey && payload.stageRevision === stageRevision
}

function normalizeStageOutcome(value: unknown):
  | { ok: true; outcome: StageOutcome }
  | { ok: false } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false }
  const record = value as Record<string, unknown>
  if (record.type === 'completed' || record.type === 'awaiting_approval') {
    const checkpointRef = typeof record.checkpointRef === 'string' ? record.checkpointRef.trim() : ''
    if (!checkpointRef || checkpointRef.length > 2048) return { ok: false }
    return { ok: true, outcome: { type: record.type, checkpointRef } }
  }
  if (record.type === 'needs_reconciliation') {
    const reason = typeof record.reason === 'string' ? record.reason.trim() : ''
    if (!reason) return { ok: false }
    return { ok: true, outcome: { type: 'needs_reconciliation', reason } }
  }
  if (record.type === 'failed') {
    const code = typeof record.code === 'string' ? record.code.trim() : ''
    if (!code || typeof record.retryable !== 'boolean') return { ok: false }
    return { ok: true, outcome: { type: 'failed', code, retryable: record.retryable } }
  }
  return { ok: false }
}

function normalizeErrorCode(code: string): string {
  const cleaned = code.trim().replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80)
  return cleaned || 'openmontage_failed'
}

function createZeroTokenTotals(): OpenMontageTokenTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 }
}

function queueNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function tokenTotalsFrom(value: unknown): OpenMontageTokenTotals | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const inputTokens = queueNonNegativeInt(record.inputTokens)
  const outputTokens = queueNonNegativeInt(record.outputTokens)
  const cacheReadTokens = queueNonNegativeInt(record.cacheReadTokens)
  const cacheWriteTokens = queueNonNegativeInt(record.cacheWriteTokens)
  if (!inputTokens && !outputTokens && !cacheReadTokens && !cacheWriteTokens) return null
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens: inputTokens + outputTokens }
}

function absorbAgentUsage(event: unknown, target: OpenMontageTokenTotals): void {
  if (!event || typeof event !== 'object') return
  const typed = event as { type?: unknown; payload?: unknown }
  const eventType = typeof typed.type === 'string' ? typed.type : ''
  if (eventType !== 'agent.usage' && eventType !== 'agent.completed' && eventType !== 'agent.final') return
  if (!typed.payload || typeof typed.payload !== 'object' || Array.isArray(typed.payload)) return
  const payload = typed.payload as Record<string, unknown>
  if (eventType === 'agent.usage') {
    const total = tokenTotalsFrom(payload.totalUsage)
    if (total) {
      Object.assign(target, total)
      return
    }
    const step = tokenTotalsFrom(payload.usage)
    if (step) {
      target.inputTokens += step.inputTokens
      target.outputTokens += step.outputTokens
      target.cacheReadTokens += step.cacheReadTokens
      target.cacheWriteTokens += step.cacheWriteTokens
      target.totalTokens = target.inputTokens + target.outputTokens
    }
    return
  }
  const usage = tokenTotalsFrom(payload.usage)
  if (usage) Object.assign(target, usage)
}

function computeQueueWaitMs(taskCreatedAt: string, startedAtMs: number): number {
  const createdMs = Date.parse(taskCreatedAt)
  if (!Number.isFinite(createdMs)) return 0
  return Math.max(0, startedAtMs - createdMs)
}
