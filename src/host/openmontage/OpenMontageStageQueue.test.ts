import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BridgeEvent } from '../../shared/openmontage/protocol'
import { AgentRunnerError, UnavailableAgentRunner, type AgentRunner, type StageOutcome, type StageRunInput } from './AgentRunner'
import { OpenMontageResourceGuard } from './OpenMontageObservability'
import { OpenMontageStageError, OpenMontageStageQueue } from './OpenMontageStageQueue'
import { StageContextError, type StageAgentContext, type StageContextProvider } from './StageContext'
import { GenerationQueue } from '../queue/GenerationQueue'
import { AnalyticsRepository } from '../storage/AnalyticsRepository'
import { PaipiangeDatabase } from '../storage/database'
import { latestSchemaVersion, getSchemaVersion } from '../storage/migrations'
import { TaskRepository } from '../storage/taskRepository'
import { VideoProjectRepository, type VideoProjectStatus } from '../storage/videoProjectRepository'

const temporaryRoots: string[] = []
const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) {
    try { dispose() } catch { /* best-effort test teardown */ }
  }
  for (const root of temporaryRoots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

interface RunnerContext {
  input: StageRunInput
  signal: AbortSignal
  onEvent: (event: BridgeEvent) => void
  call: number
}

type RunnerHandler = (context: RunnerContext) => Promise<StageOutcome> | StageOutcome

function createRunner(handler: RunnerHandler, available = true, reason?: string) {
  const calls: RunnerContext[] = []
  const runner: AgentRunner = {
    async probe() {
      return available ? { available: true } : { available: false, reason: reason ?? '测试 Agent 不可用' }
    },
    async runStage(input, signal, onEvent) {
      const context: RunnerContext = { input, signal, onEvent, call: calls.length + 1 }
      calls.push(context)
      return await handler(context)
    },
  }
  return { runner, calls }
}

interface HarnessOptions {
  root?: string
  concurrency?: number
  runner?: AgentRunner
  leaseDurationMs?: number
  renewIntervalMs?: number
  retryBaseDelayMs?: number
  contextProvider?: StageContextProvider
  resourceGuard?: OpenMontageResourceGuard
  now?: () => Date
}

async function createHarness(options: HarnessOptions = {}) {
  const root = options.root ?? join(tmpdir(), `paipiange-om-stage-test-${randomUUID()}`)
  if (!options.root) temporaryRoots.push(root)
  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  const repo = new VideoProjectRepository(storage.db)
  const tasks = new TaskRepository(storage.db)
  const queue = new GenerationQueue(tasks, {
    concurrency: options.concurrency ?? 2,
    retryBaseDelayMs: options.retryBaseDelayMs ?? 0,
  })
  const runner = options.runner ?? new UnavailableAgentRunner()
  const service = new OpenMontageStageQueue({
    repo,
    tasks,
    runner,
    ...(options.leaseDurationMs ? { leaseDurationMs: options.leaseDurationMs } : {}),
    ...(options.renewIntervalMs ? { renewIntervalMs: options.renewIntervalMs } : {}),
    ...(options.contextProvider ? { contextProvider: options.contextProvider } : {}),
    ...(options.resourceGuard ? { resourceGuard: options.resourceGuard } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  const detach = service.attach(queue)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    try {
      detach()
    } finally {
      try {
        queue.stop()
      } finally {
        storage.close()
      }
    }
  }
  disposers.push(dispose)
  return { root, storage, repo, tasks, queue, runner, service, dispose }
}

type Harness = Awaited<ReturnType<typeof createHarness>>

function createProject(harness: Harness, options: { title?: string; status?: VideoProjectStatus; stages?: string[] } = {}) {
  const project = harness.repo.createProject({
    title: options.title ?? '虚构视频项目',
    pipeline: 'animated-explainer',
    engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
    manifestHash: 'test-manifest-hash',
    status: options.status ?? 'draft',
  })
  const stages = options.stages ?? ['research']
  for (const stageKey of stages) harness.repo.ensureStage(project.id, stageKey, 1)
  return { project, stages }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for OpenMontage stage state')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
}

function stageEvent(input: { projectId: string; runId: string }, seq: number, type: string): BridgeEvent {
  return {
    projectId: input.projectId,
    runId: input.runId,
    seq,
    type,
    ts: new Date().toISOString(),
    payload: {},
  }
}

function captureError(fn: () => unknown): unknown {
  try {
    fn()
  } catch (cause) {
    return cause
  }
  return null
}

describe('OpenMontageStageQueue', () => {
  it('enqueues the independent openmontage-stage kind without replacing the video handler', async () => {
    const runner = createRunner(async ({ input, onEvent }) => {
      onEvent(stageEvent(input, 1, 'agent.progress'))
      return { type: 'completed', checkpointRef: 'checkpoints/research-r1.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 2 })
    let videoCalls = 0
    harness.queue.register('video', async (task) => {
      videoCalls += 1
      return { ok: true, videoTask: task.id }
    })
    const { project } = createProject(harness, { stages: ['research', 'script'] })

    const first = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      clientRequestId: 'stage-request-1',
      maxAttempts: 2,
    })
    expect(first.duplicate).toBe(false)
    expect(first.task.kind).toBe('openmontage-stage')
    expect(first.task.status).toBe('queued')
    expect(first.task.input).toMatchObject({
      projectId: project.id,
      projectTitle: project.title,
      stageKey: 'research',
      stageRevision: 1,
    })
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'queued',
      taskId: first.task.id,
    })
    expect(harness.repo.getProject(project.id)).toMatchObject({
      status: 'queued',
      currentStage: 'research',
    })

    const duplicateByRequest = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      clientRequestId: 'stage-request-1',
    })
    expect(duplicateByRequest.duplicate).toBe(true)
    expect(duplicateByRequest.task.id).toBe(first.task.id)
    const duplicateByStage = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
    })
    expect(duplicateByStage.duplicate).toBe(true)
    expect(duplicateByStage.task.id).toBe(first.task.id)

    const requestConflict = captureError(() => harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'script',
      stageRevision: 1,
      clientRequestId: 'stage-request-1',
    }))
    expect(requestConflict).toBeInstanceOf(OpenMontageStageError)
    expect((requestConflict as OpenMontageStageError).code).toBe('CLIENT_REQUEST_CONFLICT')

    const stageConflict = captureError(() => harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'script',
      stageRevision: 1,
    }))
    expect(stageConflict).toBeInstanceOf(OpenMontageStageError)
    expect((stageConflict as OpenMontageStageError).code).toBe('ACTIVE_STAGE_CONFLICT')

    const videoTask = harness.tasks.enqueue({ kind: 'video', queuePayload: {} })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(first.task.id)?.status === 'success'
      && harness.tasks.getById(videoTask.id)?.status === 'success')

    expect(videoCalls).toBe(1)
    expect(harness.tasks.getById(videoTask.id)?.result).toMatchObject({ ok: true, videoTask: videoTask.id })
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].input).toMatchObject({
      projectId: project.id,
      stage: 'research',
      expectedRevision: 3,
      pipelineHash: 'test-manifest-hash',
    })
    expect(harness.tasks.getById(first.task.id)?.result).toMatchObject({
      outcome: 'completed',
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      checkpointRef: 'checkpoints/research-r1.json',
    })
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'succeeded',
      checkpointRef: 'checkpoints/research-r1.json',
    })
    expect(harness.repo.getProject(project.id)).toMatchObject({ status: 'queued', currentStage: 'research' })
    expect(harness.repo.listRuns(project.id)).toEqual([
      expect.objectContaining({ status: 'succeeded', stageKey: 'research' }),
    ])
    expect(harness.repo.listEvents(project.id).map((event) => event.eventType)).toEqual([
      'stage.queued',
      'stage.started',
      'stage.completed',
    ])

    const overview = new AnalyticsRepository(harness.storage.db).overview()
    expect(overview.generated.byKind['openmontage-stage']).toBe(1)
    expect(overview.generated.byKind.video).toBe(1)
    expect(getSchemaVersion(harness.storage.db)).toBe(latestSchemaVersion)
    expect(harness.tasks.list('openmontage-stage').map((task) => task.id)).toEqual([first.task.id])
  })

  it('renews the active run lease during execution and persists real progress fields', async () => {
    const started = deferred()
    const release = deferred()
    const runner = createRunner(async ({ input, onEvent }) => {
      onEvent(stageEvent(input, 7, 'tool.progress'))
      started.resolve()
      await release.promise
      return { type: 'completed', checkpointRef: 'checkpoints/research-progress.json' }
    })
    const harness = await createHarness({
      runner: runner.runner,
      leaseDurationMs: 160,
      renewIntervalMs: 30,
      concurrency: 1,
    })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await started.promise

    const activeRun = harness.repo.getActiveRun(project.id)
    expect(activeRun).not.toBeNull()
    const initialExpiry = activeRun!.leaseExpiresAt
    await waitFor(() => {
      const progress = harness.tasks.getById(task.id)?.result.openmontage as Record<string, unknown> | undefined
      return progress?.eventCount === 1 && progress?.lastEventType === 'tool.progress' && progress?.lastEventSeq === 7
    })
    const runningTask = harness.tasks.getById(task.id)!
    const progress = runningTask.result.openmontage as Record<string, unknown>
    expect(progress).toMatchObject({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      runId: activeRun!.runId,
      status: 'running',
      eventCount: 1,
      lastEventType: 'tool.progress',
      lastEventSeq: 7,
    })
    expect(progress).not.toHaveProperty('percent')
    expect(Number(runningTask.result.elapsedMs)).toBeGreaterThanOrEqual(0)

    await waitFor(() => {
      const renewed = harness.repo.getRun(activeRun!.runId)
      return renewed?.status === 'active' && renewed.leaseExpiresAt !== initialExpiry
    }, 1500)
    release.resolve()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')

    expect(harness.repo.getRun(activeRun!.runId)?.status).toBe('succeeded')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('succeeded')
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')
  })

  it('releases the worker while awaiting approval and allows the next stage after approval', async () => {
    const runner = createRunner(async ({ input }) => {
      if (input.projectId === 'placeholder') return { type: 'failed', code: 'unused', retryable: false }
      return { type: 'awaiting_approval', checkpointRef: `checkpoints/${input.stage}-approval.json` }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const projectA = createProject(harness, { title: '项目甲', stages: ['research', 'script'] })
    const projectB = createProject(harness, { title: '项目乙', stages: ['research'] })
    const taskA = harness.service.enqueueStage({ projectId: projectA.project.id, stageKey: 'research', stageRevision: 1 }).task
    const taskB = harness.service.enqueueStage({ projectId: projectB.project.id, stageKey: 'research', stageRevision: 1 }).task
    harness.queue.start()

    await waitFor(() => harness.tasks.getById(taskA.id)?.status === 'success'
      && harness.tasks.getById(taskB.id)?.status === 'success')
    expect(harness.tasks.getById(taskA.id)?.result).toMatchObject({
      outcome: 'awaiting_approval',
      checkpointRef: 'checkpoints/research-approval.json',
    })
    expect(harness.tasks.getById(taskB.id)?.result).toMatchObject({
      outcome: 'awaiting_approval',
      checkpointRef: 'checkpoints/research-approval.json',
    })
    expect(harness.repo.getProject(projectA.project.id)).toMatchObject({ status: 'awaiting_approval' })
    expect(harness.repo.getStage(projectA.project.id, 'research', 1)).toMatchObject({
      status: 'awaiting_approval',
      checkpointRef: 'checkpoints/research-approval.json',
    })
    expect(harness.repo.listRuns(projectA.project.id, 'active')).toHaveLength(0)
    expect(harness.repo.getActiveRun(projectB.project.id)).toBeNull()

    const current = harness.repo.getProject(projectA.project.id)!
    harness.repo.recordApproval({
      projectId: projectA.project.id,
      stageKey: 'research',
      stageRevision: 1,
      decision: 'approved',
      actor: 'test-operator',
      artifactHash: 'a'.repeat(64),
      budgetHash: 'b'.repeat(64),
      expectedProjectRevision: current.revision,
    })
    expect(harness.repo.getProject(projectA.project.id)).toMatchObject({ status: 'queued' })
    expect(harness.repo.getStage(projectA.project.id, 'research', 1)).toMatchObject({ status: 'approved' })

    const next = harness.service.enqueueStage({
      projectId: projectA.project.id,
      stageKey: 'script',
      stageRevision: 1,
    })
    expect(next.task.kind).toBe('openmontage-stage')
    await waitFor(() => harness.tasks.getById(next.task.id)?.status === 'success')
    expect(harness.repo.getStage(projectA.project.id, 'script', 1)).toMatchObject({
      status: 'awaiting_approval',
      checkpointRef: 'checkpoints/script-approval.json',
    })
    expect(runner.calls).toHaveLength(3)
  })

  it('allows at most one active write run when two tasks for the same project race', async () => {
    const started = deferred()
    const release = deferred()
    const runner = createRunner(async () => {
      started.resolve()
      await release.promise
      return { type: 'completed', checkpointRef: 'checkpoints/only-run.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 2 })
    const project = harness.repo.createProject({
      title: '并发锁项目',
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      manifestHash: 'manifest-race',
      status: 'queued',
      currentStage: 'research',
    })
    harness.repo.ensureStage(project.id, 'research', 1)
    harness.repo.ensureStage(project.id, 'script', 1)

    const taskA = harness.tasks.enqueue({
      kind: 'openmontage-stage',
      maxAttempts: 1,
      input: { projectId: project.id, stageKey: 'research', stageRevision: 1 },
      queuePayload: { projectId: project.id, stageKey: 'research', stageRevision: 1 },
    })
    harness.repo.transitionStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      status: 'queued',
      fromStatus: 'pending',
      taskId: taskA.id,
      event: { eventType: 'stage.queued', payload: { taskId: taskA.id } },
    })
    const taskB = harness.tasks.enqueue({
      kind: 'openmontage-stage',
      maxAttempts: 1,
      input: { projectId: project.id, stageKey: 'script', stageRevision: 1 },
      queuePayload: { projectId: project.id, stageKey: 'script', stageRevision: 1 },
    })
    harness.repo.transitionStage({
      projectId: project.id,
      stageKey: 'script',
      stageRevision: 1,
      status: 'queued',
      fromStatus: 'pending',
      taskId: taskB.id,
      event: { eventType: 'stage.queued', payload: { taskId: taskB.id } },
    })

    harness.queue.start()
    await started.promise
    await waitFor(() => harness.tasks.getById(taskB.id)?.status === 'failed')
    expect(runner.calls).toHaveLength(1)
    expect(harness.tasks.getById(taskB.id)?.errorCode).toBe('openmontage_active_run_conflict')
    expect(harness.repo.listRuns(project.id, 'active')).toHaveLength(1)
    expect(harness.tasks.getById(taskA.id)?.status).toBe('running')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('running')
    expect(harness.repo.getStage(project.id, 'script', 1)?.status).toBe('queued')

    release.resolve()
    await waitFor(() => harness.tasks.getById(taskA.id)?.status === 'success')
    expect(harness.repo.listRuns(project.id, 'active')).toHaveLength(0)
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('succeeded')
    expect(harness.repo.getProject(project.id)).toMatchObject({ status: 'queued', currentStage: 'research' })
  })

  it('pauses on abort, releases the lease, and resumes with a fresh run', async () => {
    const started = deferred()
    let firstSignal: AbortSignal | null = null
    const runner = createRunner(async ({ signal, call }) => {
      if (call === 1) {
        firstSignal = signal
        started.resolve()
        await waitForAbort(signal)
        throw new Error('aborted by pause')
      }
      return { type: 'completed', checkpointRef: 'checkpoints/resumed.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await started.promise
    const firstRun = harness.repo.getActiveRun(project.id)!

    expect(harness.queue.pause(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('paused')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('paused')
    expect(harness.repo.getProject(project.id)?.status).toBe('paused')
    expect(harness.repo.getRun(firstRun.runId)?.status).toBe('cancelled')
    expect(harness.repo.getActiveRun(project.id)).toBeNull()
    expect(firstSignal!.aborted).toBe(true)
    await waitFor(() => !harness.queue.isExecuting(task.id))

    expect(harness.queue.resume(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('queued')
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({ status: 'queued', taskId: task.id })
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')

    expect(runner.calls).toHaveLength(2)
    const runs = harness.repo.listRuns(project.id)
    expect(runs).toHaveLength(2)
    expect(runs.map((run) => run.status).sort()).toEqual(['cancelled', 'succeeded'])
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('succeeded')
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')
    expect(harness.repo.listEvents(project.id).map((event) => event.eventType)).toEqual(
      expect.arrayContaining(['stage.queued', 'stage.started', 'stage.paused', 'stage.resumed', 'stage.completed']),
    )
  })

  it('cancels running work, aborting the runner and releasing its run lease', async () => {
    const started = deferred()
    let runnerSignal: AbortSignal | null = null
    const runner = createRunner(async ({ signal }) => {
      runnerSignal = signal
      started.resolve()
      await waitForAbort(signal)
      throw new Error('aborted by cancel')
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await started.promise
    const run = harness.repo.getActiveRun(project.id)!

    expect(harness.queue.cancel(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('cancelled')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('cancelled')
    expect(harness.repo.getProject(project.id)?.status).toBe('cancelled')
    expect(harness.repo.getRun(run.runId)?.status).toBe('cancelled')
    expect(harness.repo.getActiveRun(project.id)).toBeNull()
    expect(runnerSignal!.aborted).toBe(true)
    await waitFor(() => !harness.queue.isExecuting(task.id))
    expect(runner.calls).toHaveLength(1)
  })

  it('reconciles cancellation of a queued stage task before it starts', async () => {
    const harness = await createHarness({ concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    expect(harness.queue.cancel(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('cancelled')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('cancelled')
    expect(harness.repo.getProject(project.id)?.status).toBe('cancelled')
    expect(harness.repo.listRuns(project.id)).toEqual([])
    expect(harness.repo.listEvents(project.id).map((event) => event.eventType)).toEqual(['stage.queued', 'stage.cancelled'])
  })

  it('pauses and resumes a queued stage task before execution', async () => {
    const runner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/queued-pause.json' }))
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })

    expect(harness.queue.pause(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('paused')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('paused')
    expect(harness.repo.getProject(project.id)?.status).toBe('paused')

    expect(harness.queue.resume(task.id)).toBe(true)
    expect(harness.tasks.getById(task.id)?.status).toBe('queued')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('queued')
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')

    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')
    expect(runner.calls).toHaveLength(1)
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('succeeded')
  })

  it('requeues on stop and completes after a database reopen', async () => {
    const started = deferred()
    let firstSignal: AbortSignal | null = null
    const firstRunner = createRunner(async ({ signal }) => {
      firstSignal = signal
      started.resolve()
      await waitForAbort(signal)
      throw new Error('aborted by stop')
    })
    const harness = await createHarness({ runner: firstRunner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await started.promise
    const stoppedRun = harness.repo.getActiveRun(project.id)!

    harness.queue.stop()
    expect(harness.tasks.getById(task.id)).toMatchObject({ status: 'queued', errorCode: 'interrupted' })
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('queued')
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')
    expect(harness.repo.getRun(stoppedRun.runId)?.status).toBe('cancelled')
    expect(firstSignal!.aborted).toBe(true)
    await waitFor(() => !harness.queue.isExecuting(task.id))
    harness.dispose()

    const secondRunner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/reopened.json' }))
    const reopened = await createHarness({ root: harness.root, runner: secondRunner.runner, concurrency: 1 })
    reopened.queue.start()
    await waitFor(() => reopened.tasks.getById(task.id)?.status === 'success')
    expect(secondRunner.calls).toHaveLength(1)
    expect(reopened.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'succeeded',
      checkpointRef: 'checkpoints/reopened.json',
      attempt: 2,
    })
    expect(reopened.repo.getProject(project.id)).toMatchObject({ status: 'queued', currentStage: 'research' })
    expect(reopened.repo.listRuns(project.id).map((run) => run.status).sort()).toEqual(['cancelled', 'succeeded'])
  })

  it('recovers a crashed running task by expiring its stale lease and taking over', async () => {
    const harness = await createHarness({ concurrency: 1 })
    const project = harness.repo.createProject({
      title: '崩溃恢复项目',
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      manifestHash: 'manifest-crash',
      status: 'running',
      currentStage: 'research',
    })
    harness.repo.ensureStage(project.id, 'research', 1)
    const queuedTask = harness.tasks.enqueue({
      kind: 'openmontage-stage',
      clientRequestId: 'crash-request-1',
      input: { projectId: project.id, stageKey: 'research', stageRevision: 1 },
      queuePayload: { projectId: project.id, stageKey: 'research', stageRevision: 1 },
    })
    harness.repo.transitionStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      status: 'running',
      fromStatus: 'pending',
      taskId: queuedTask.id,
      incrementAttempt: true,
      event: { eventType: 'stage.started', payload: { taskId: queuedTask.id } },
    })
    const staleRun = harness.repo.acquireRun({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      leaseOwner: 'crashed-process',
      leaseExpiresAt: new Date(Date.now() - 30_000).toISOString(),
      taskId: queuedTask.id,
    }, new Date(Date.now() - 60_000))
    const claimed = harness.tasks.claimNext(new Date())
    expect(claimed?.id).toBe(queuedTask.id)
    expect(claimed?.status).toBe('running')
    harness.dispose()

    const runner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/crash-recovered.json' }))
    const reopened = await createHarness({ root: harness.root, runner: runner.runner, concurrency: 1 })
    reopened.queue.start()
    await waitFor(() => reopened.tasks.getById(queuedTask.id)?.status === 'success')
    expect(runner.calls).toHaveLength(1)
    expect(reopened.repo.getRun(staleRun.runId)?.status).toBe('expired')
    const runs = reopened.repo.listRuns(project.id)
    expect(runs.map((run) => run.status).sort()).toEqual(['expired', 'succeeded'])
    expect(reopened.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'succeeded',
      checkpointRef: 'checkpoints/crash-recovered.json',
      attempt: 2,
    })
    expect(reopened.repo.getProject(project.id)).toMatchObject({ status: 'queued', currentStage: 'research' })
  })

  it('retries a retryable failed outcome and succeeds on the next attempt', async () => {
    const runner = createRunner(async ({ call }) => {
      if (call === 1) return { type: 'failed', code: 'transient_agent_error', retryable: true }
      return { type: 'completed', checkpointRef: 'checkpoints/retry-ok.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1, retryBaseDelayMs: 0 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      maxAttempts: 2,
    })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')

    expect(runner.calls).toHaveLength(2)
    expect(harness.tasks.getById(task.id)).toMatchObject({ attempt: 2, retryCount: 1 })
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'succeeded',
      attempt: 2,
      checkpointRef: 'checkpoints/retry-ok.json',
    })
    expect(harness.repo.getProject(project.id)).toMatchObject({ status: 'queued' })
    expect(harness.repo.listRuns(project.id).map((run) => run.status).sort()).toEqual(['failed', 'succeeded'])
    expect(harness.repo.listEvents(project.id).map((event) => event.eventType)).toEqual(
      expect.arrayContaining(['stage.failed', 'stage.completed']),
    )
  })

  it('fails without retrying when the runner reports a non-retryable outcome', async () => {
    const runner = createRunner(async () => ({ type: 'failed', code: 'quota_blocked', retryable: false }))
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      maxAttempts: 3,
    })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')

    expect(runner.calls).toHaveLength(1)
    expect(harness.tasks.getById(task.id)).toMatchObject({
      status: 'failed',
      errorCode: 'quota_blocked',
      attempt: 1,
      retryCount: 0,
    })
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'failed',
      errorCode: 'quota_blocked',
    })
    expect(harness.repo.getProject(project.id)?.status).toBe('failed')
    expect(harness.repo.listRuns(project.id)).toEqual([
      expect.objectContaining({ status: 'failed' }),
    ])
  })

  it('retries a failed stage task when manually queued again', async () => {
    const runner = createRunner(async ({ call }) => {
      if (call === 1) return { type: 'failed', code: 'manual_retry_needed', retryable: false }
      return { type: 'completed', checkpointRef: 'checkpoints/manual-retry.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      maxAttempts: 3,
    })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')
    expect(runner.calls).toHaveLength(1)

    expect(harness.tasks.retry(task.id)).toBe(true)
    harness.queue.notify()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')
    expect(runner.calls).toHaveLength(2)
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'succeeded',
      attempt: 2,
      checkpointRef: 'checkpoints/manual-retry.json',
    })
    expect(harness.repo.getProject(project.id)?.status).toBe('queued')
  })

  it('marks needs_reconciliation for manual follow-up instead of silently succeeding', async () => {
    const runner = createRunner(async () => ({ type: 'needs_reconciliation', reason: 'checkpoint hash mismatch' }))
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')

    expect(runner.calls).toHaveLength(1)
    expect(harness.tasks.getById(task.id)).toMatchObject({
      status: 'failed',
      errorCode: 'needs_reconciliation',
    })
    expect(harness.tasks.getById(task.id)?.errorMessage).toContain('checkpoint hash mismatch')
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'paused',
      errorCode: 'needs_reconciliation',
    })
    expect(harness.repo.getProject(project.id)?.status).toBe('needs_reconciliation')
    expect(harness.repo.listRuns(project.id)).toEqual([
      expect.objectContaining({ status: 'failed' }),
    ])
  })

  it('fails honestly when the agent runner is unavailable and never emits fake success', async () => {
    const harness = await createHarness({ runner: new UnavailableAgentRunner('测试环境没有可用的 OpenMontage Agent'), concurrency: 1 })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')

    expect(harness.tasks.getById(task.id)).toMatchObject({
      status: 'failed',
      errorCode: 'AGENT_UNAVAILABLE',
    })
    expect(harness.tasks.getById(task.id)?.result).not.toHaveProperty('checkpointRef')
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'failed',
      errorCode: 'AGENT_UNAVAILABLE',
      checkpointRef: null,
    })
    expect(harness.repo.getProject(project.id)?.status).toBe('failed')
    expect(harness.repo.listRuns(project.id)).toEqual([
      expect.objectContaining({ status: 'failed' }),
    ])
  })

  it('aborts on lost lease without overwriting stage or project progress', async () => {
    const started = deferred()
    let runnerSignal: AbortSignal | null = null
    const runner = createRunner(async ({ signal }) => {
      runnerSignal = signal
      started.resolve()
      await waitForAbort(signal)
      return { type: 'completed', checkpointRef: 'checkpoints/late-after-lease-loss.json' }
    })
    const harness = await createHarness({
      runner: runner.runner,
      concurrency: 1,
      leaseDurationMs: 120,
      renewIntervalMs: 20,
    })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await started.promise
    const run = harness.repo.getActiveRun(project.id)!
    harness.repo.completeRun(run.runId, 'failed', { taskId: task.id })

    await waitFor(() => runnerSignal?.aborted === true)
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')
    expect(harness.tasks.getById(task.id)?.errorCode).toBe('run_lease_lost')
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('running')
    expect(harness.repo.getProject(project.id)?.status).toBe('running')
    expect(harness.repo.getRun(run.runId)?.status).toBe('failed')
  })

  it('allows a runner to call enqueueStage without waiting on the same queue', async () => {
    let serviceRef: OpenMontageStageQueue | undefined
    const nestedResults: Array<{ duplicate: boolean; taskId: string; conflictCode: string }> = []
    const runner = createRunner(async ({ input }) => {
      const duplicate = serviceRef!.enqueueStage({
        projectId: input.projectId,
        stageKey: input.stage,
        stageRevision: 1,
      })
      let conflictCode = ''
      try {
        serviceRef!.enqueueStage({
          projectId: input.projectId,
          stageKey: 'script',
          stageRevision: 1,
        })
      } catch (cause) {
        conflictCode = cause instanceof OpenMontageStageError ? cause.code : 'unknown'
      }
      nestedResults.push({
        duplicate: duplicate.duplicate,
        taskId: duplicate.task.id,
        conflictCode,
      })
      return { type: 'completed', checkpointRef: 'checkpoints/nested.json' }
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    serviceRef = harness.service
    const { project } = createProject(harness, { stages: ['research', 'script'] })
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')

    expect(nestedResults).toEqual([{ duplicate: true, taskId: task.id, conflictCode: 'ACTIVE_STAGE_CONFLICT' }])
    expect(harness.repo.getStage(project.id, 'research', 1)?.status).toBe('succeeded')
  })

  it('maps malformed outcomes to failure and redacts secrets from runner errors', async () => {
    const runner = createRunner(async ({ call }) => {
      if (call === 1) return { type: 'completed', checkpointRef: '' }
      throw new AgentRunnerError('runner_error', 'Bearer verysecrettoken api_key=verysecretvalue', false)
    })
    const harness = await createHarness({ runner: runner.runner, concurrency: 1 })
    const first = createProject(harness, { title: '异常结果项目' })
    const second = createProject(harness, { title: '敏感错误项目' })
    const taskOne = harness.service.enqueueStage({
      projectId: first.project.id,
      stageKey: 'research',
      stageRevision: 1,
      maxAttempts: 1,
    }).task
    const taskTwo = harness.service.enqueueStage({
      projectId: second.project.id,
      stageKey: 'research',
      stageRevision: 1,
      maxAttempts: 1,
    }).task
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(taskOne.id)?.status === 'failed'
      && harness.tasks.getById(taskTwo.id)?.status === 'failed')

    expect(harness.tasks.getById(taskOne.id)?.errorCode).toBe('invalid_stage_outcome')
    expect(harness.repo.getStage(first.project.id, 'research', 1)).toMatchObject({
      status: 'failed',
      errorCode: 'invalid_stage_outcome',
    })
    const failedTwo = harness.tasks.getById(taskTwo.id)!
    expect(failedTwo.errorCode).toBe('runner_error')
    expect(failedTwo.errorMessage).toContain('[REDACTED]')
    expect(failedTwo.errorMessage).not.toContain('verysecrettoken')
    expect(failedTwo.errorMessage).not.toContain('verysecretvalue')
    expect(harness.repo.listEvents(second.project.id).some(
      (event) => event.eventType === 'stage.failed' && JSON.stringify(event.payload).includes('verysecretvalue'),
    )).toBe(false)
  })

  it('passes the built stage context to the runner before execution', async () => {
    const runner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/context.json' }))
    const context: StageAgentContext = {
      version: '1.0',
      projectId: 'context-project',
      title: '上下文项目',
      pipeline: 'animated-explainer',
      stage: 'research',
      revision: 2,
      language: 'zh-CN',
      targetDurationSeconds: 30,
      aspectRatio: '9:16',
      fps: 24,
      brief: { title: '上下文项目', topic: '虚构上下文 brief', userBrief: '虚构上下文 brief' },
      sourceAssetIds: ['asset-1'],
      providerPreferences: { image: 'muse-image' },
      budget: { currency: 'CNY', capMinor: 100, requirePaidApproval: true },
      authorizedSources: [],
      securityBoundary: 'SECURITY_BOUNDARY',
      skill: { name: 'pipelines/explainer/research-director', relativePath: 'skills/pipelines/explainer/research-director.md', sha256: 'b'.repeat(64), content: '# skill' },
      prompt: 'guarded prompt',
      contextFile: 'project_context.json',
      generatedAt: new Date().toISOString(),
    }
    let builtFor: { projectId: string; stageKey: string } | null = null
    const contextProvider: StageContextProvider = {
      async buildStageContext(project, stageKey) {
        builtFor = { projectId: project.id, stageKey }
        return { ...context, projectId: project.id, stage: stageKey }
      },
    }
    const harness = await createHarness({ runner: runner.runner, concurrency: 1, contextProvider })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')
    expect(builtFor).toEqual({ projectId: project.id, stageKey: 'research' })
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].input.context).toMatchObject({
      projectId: project.id,
      stage: 'research',
      brief: { userBrief: '虚构上下文 brief' },
      sourceAssetIds: ['asset-1'],
      providerPreferences: { image: 'muse-image' },
    })
  })

  it('maps stage context failures to failed stage outcomes without calling the runner', async () => {
    const runner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/never.json' }))
    const contextProvider: StageContextProvider = {
      async buildStageContext() {
        throw new StageContextError('STAGE_SKILL_MISSING', '缺少阶段 skill 文件：skills/pipelines/demo/missing-director.md')
      },
    }
    const harness = await createHarness({ runner: runner.runner, concurrency: 1, contextProvider })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1, maxAttempts: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')
    expect(runner.calls).toHaveLength(0)
    expect(harness.tasks.getById(task.id)).toMatchObject({
      status: 'failed',
      errorCode: 'STAGE_SKILL_MISSING',
    })
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'failed',
      errorCode: 'STAGE_SKILL_MISSING',
    })
  })

  it('records queue wait, execution duration and agent token usage on stage events and task results', async () => {
    const mb = 1024 * 1024
    const guard = new OpenMontageResourceGuard({
      storageRoot: tmpdir(),
      targetDir: tmpdir(),
      statfs: async () => ({ bsize: mb, bavail: 4096, blocks: 8192 }),
      freeMemoryBytes: () => 1024 * mb,
      totalMemoryBytes: () => 4096 * mb,
      cpuCount: () => 4,
      loadAverage: () => 0.2,
    })
    let nowMs = Date.now() + 3000
    const runner = createRunner(async ({ input, onEvent }) => {
      onEvent({
        projectId: input.projectId,
        runId: input.runId,
        seq: 1,
        type: 'agent.usage',
        ts: new Date().toISOString(),
        payload: { usage: { inputTokens: 10, outputTokens: 5 } },
      })
      onEvent({
        projectId: input.projectId,
        runId: input.runId,
        seq: 2,
        type: 'agent.usage',
        ts: new Date().toISOString(),
        payload: { usage: { inputTokens: 12, outputTokens: 8 } },
      })
      onEvent({
        projectId: input.projectId,
        runId: input.runId,
        seq: 3,
        type: 'agent.final',
        ts: new Date().toISOString(),
        payload: { usage: { inputTokens: 100, outputTokens: 40, cacheReadTokens: 10, cacheWriteTokens: 5 } },
      })
      nowMs += 40
      return { type: 'completed', checkpointRef: 'checkpoints/research-metrics.json' }
    })
    const harness = await createHarness({
      runner: runner.runner,
      concurrency: 1,
      resourceGuard: guard,
      now: () => new Date(nowMs),
    })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'success')

    const usage = { inputTokens: 100, outputTokens: 40, cacheReadTokens: 10, cacheWriteTokens: 5, totalTokens: 140 }
    expect(harness.tasks.getById(task.id)?.result).toMatchObject({
      outcome: 'completed',
      durationMs: 40,
      elapsedMs: 40,
      usage,
      checkpointRef: 'checkpoints/research-metrics.json',
    })
    const result = harness.tasks.getById(task.id)!.result
    expect(Number(result.queueWaitMs)).toBeGreaterThanOrEqual(400)
    const events = harness.repo.listEvents(project.id)
    const started = events.find((event) => event.eventType === 'stage.started')
    expect(started?.payload.queueWaitMs).toBe(result.queueWaitMs)
    const completed = events.find((event) => event.eventType === 'stage.completed')
    expect(completed?.payload).toMatchObject({
      durationMs: 40,
      queueWaitMs: result.queueWaitMs,
      usage,
    })
  })

  it('aborts a stage before acquiring a run when resources are insufficient and records the block', async () => {
    const root = join(tmpdir(), `paipiange-om-stage-resource-${randomUUID()}`)
    temporaryRoots.push(root)
    const mb = 1024 * 1024
    const guard = new OpenMontageResourceGuard({
      storageRoot: root,
      targetDir: root,
      statfs: async () => ({ bsize: mb, bavail: 8, blocks: 64 }),
      freeMemoryBytes: () => 16 * mb,
      totalMemoryBytes: () => 1024 * mb,
      cpuCount: () => 4,
      loadAverage: () => 0.2,
    })
    const runner = createRunner(async () => ({ type: 'completed', checkpointRef: 'checkpoints/never.json' }))
    const harness = await createHarness({ runner: runner.runner, concurrency: 1, resourceGuard: guard })
    const { project } = createProject(harness)
    const { task } = harness.service.enqueueStage({ projectId: project.id, stageKey: 'research', stageRevision: 1, maxAttempts: 3 })
    harness.queue.start()
    await waitFor(() => harness.tasks.getById(task.id)?.status === 'failed')

    expect(runner.calls).toHaveLength(0)
    expect(harness.tasks.getById(task.id)).toMatchObject({
      status: 'failed',
      errorCode: 'INSUFFICIENT_RESOURCES',
      attempt: 1,
    })
    const result = harness.tasks.getById(task.id)!.result
    expect(result).toMatchObject({
      outcome: 'failed',
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      durationMs: 0,
      elapsedMs: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
    })
    expect(Number(result.queueWaitMs)).toBeGreaterThanOrEqual(0)
    expect(Array.isArray(result.issues)).toBe(true)
    expect((result.issues as Array<{ code: string; blocking: boolean }>).map((issue) => [issue.code, issue.blocking])).toEqual([
      ['DISK_LOW', true],
      ['MEMORY_LOW', true],
    ])
    expect(harness.repo.getStage(project.id, 'research', 1)).toMatchObject({
      status: 'failed',
      errorCode: 'INSUFFICIENT_RESOURCES',
      attempt: 0,
    })
    expect(harness.repo.getProject(project.id)?.status).toBe('failed')
    expect(harness.repo.listRuns(project.id)).toEqual([])
    const events = harness.repo.listEvents(project.id)
    expect(events.find((event) => event.eventType === 'stage.failed')?.payload).toMatchObject({
      errorCode: 'INSUFFICIENT_RESOURCES',
      durationMs: 0,
      usage: { totalTokens: 0 },
    })
    const blocked = events.find((event) => event.eventType === 'performance.resource_blocked')
    expect(blocked?.payload).toMatchObject({
      operation: 'stage.run',
      issues: [
        expect.objectContaining({ code: 'DISK_LOW', blocking: true }),
        expect.objectContaining({ code: 'MEMORY_LOW', blocking: true }),
      ],
    })
  })

  it('rejects invalid enqueue requests with explicit codes', async () => {
    const harness = await createHarness()
    const missingProject = captureError(() => harness.service.enqueueStage({
      projectId: 'missing-project',
      stageKey: 'research',
      stageRevision: 1,
    }))
    expect((missingProject as OpenMontageStageError).code).toBe('PROJECT_NOT_FOUND')

    const { project } = createProject(harness, { stages: ['research'] })
    const missingStage = captureError(() => harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'missing-stage',
      stageRevision: 1,
    }))
    expect((missingStage as OpenMontageStageError).code).toBe('STAGE_NOT_FOUND')

    const latest = harness.repo.getProject(project.id)!
    harness.repo.archiveProject(project.id, latest.revision)
    const archived = captureError(() => harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
    }))
    expect((archived as OpenMontageStageError).code).toBe('PROJECT_ARCHIVED')

    const blocked = createProject(harness, { status: 'awaiting_approval' })
    const invalidProject = captureError(() => harness.service.enqueueStage({
      projectId: blocked.project.id,
      stageKey: 'research',
      stageRevision: 1,
    }))
    expect((invalidProject as OpenMontageStageError).code).toBe('INVALID_PROJECT_STATUS')

    const badRevision = captureError(() => harness.service.enqueueStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 0,
    }))
    expect((badRevision as OpenMontageStageError).code).toBe('VALIDATION_ERROR')
  })
})
