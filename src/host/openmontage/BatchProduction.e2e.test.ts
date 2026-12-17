import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../index'
import type { AgentRunner, StageOutcome, StageRunInput } from './AgentRunner'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'
import { VideoProjectRepository } from '../storage/videoProjectRepository'

type RouteHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

function manifest(name: string, stages: string[]): string {
  return [
    `name: ${name}`,
    'version: "1.0"',
    'description: 合成批量生产测试流水线',
    'category: demo',
    'stages:',
    ...stages.flatMap((stage) => [
      `  - name: ${stage}`,
      `    produces: [${stage}]`,
    ]),
  ].join('\n') + '\n'
}

const DEMO_SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
})

function writeDemoEngineRepo(dataRoot: string): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-pipeline.yaml'), manifest('demo-pipeline', ['script']), 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-two-stage.yaml'), manifest('demo-two-stage', ['outline', 'review']), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), DEMO_SCHEMA, 'utf8')
}

function createHostContext() {
  let pluginCleanup: (() => void) | null = null
  const routes = new Map<string, RouteHandler>()
  const context = {
    webServer: {
      register: ({ path, handler }: { path: string; handler: RouteHandler }) => {
        routes.set(path, handler)
        return () => { routes.delete(path) }
      },
    },
    connection: {
      requestRejection(request: IncomingMessage) {
        return request.headers['x-harness-auth'] === 'ok' ? undefined : { reason: 'untrusted' }
      },
    },
    llm: {
      listProviders: () => [{ provider: 'harness-test' }],
      listModels: async () => [{ id: 'test-model' }],
      prepareCall: async () => ({ stream: async function* () {} }),
    },
    effect(setup: () => (() => void)) {
      pluginCleanup = setup()
    },
  } as unknown as Context
  return {
    context,
    routes,
    cleanup: () => {
      pluginCleanup?.()
      pluginCleanup = null
    },
  }
}

async function startHarnessServer(routes: Map<string, RouteHandler>): Promise<string> {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const handler = routes.get(path)
    if (!handler) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    await handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await fetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', 'Content-Type': 'application/json', ...init.headers },
  })
  return { status: response.status, data: await response.json() as T }
}

const capabilityProbe: CapabilityProbe = {
  async probe() {
    const snapshot: PipelineCapabilitySnapshot = {
      source: 'provided',
      generatedAt: '2026-12-17T00:00:00.000Z',
      engineReady: true,
      renderReady: true,
      agent: { available: true, reason: null },
      renderers: { ffmpeg: true, remotion: false, hyperframes: false },
      tools: {},
      capabilitySummary: [],
      runtimeWarnings: [],
      issues: [],
    }
    return snapshot
  },
}

interface Gate {
  promise: Promise<StageOutcome>
  resolve: (outcome: StageOutcome) => void
}

function deferred(): Gate & { reject: (cause: unknown) => void } {
  let resolve!: (outcome: StageOutcome) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<StageOutcome>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

class ControlledRunner implements AgentRunner {
  readonly calls: Array<{ projectId: string; stage: string; runId: string }> = []
  active = 0
  maxActive = 0
  readonly manual = new Set<string>()
  private readonly gates = new Map<string, Gate & { reject: (cause: unknown) => void }>()
  private readonly failures = new Set<string>()

  failOn(projectId: string, stage: string): void {
    this.failures.add(`${projectId}:${stage}`)
  }

  manualStage(projectId: string, stage: string): void {
    this.manual.add(`${projectId}:${stage}`)
  }

  resolve(projectId: string, stage: string, outcome: StageOutcome): void {
    const key = `${projectId}:${stage}`
    let gate = this.gates.get(key)
    if (!gate) {
      gate = deferred()
      this.gates.set(key, gate)
    }
    gate.resolve(outcome)
  }

  async probe(): Promise<{ available: boolean; reason?: string }> {
    return { available: true }
  }

  async runStage(input: StageRunInput, signal: AbortSignal): Promise<StageOutcome> {
    const key = `${input.projectId}:${input.stage}`
    this.calls.push({ projectId: input.projectId, stage: input.stage, runId: input.runId })
    this.active += 1
    this.maxActive = Math.max(this.maxActive, this.active)
    try {
      if (signal.aborted) throw new Error('aborted')
      if (this.failures.has(key)) {
        return { type: 'failed', code: 'SYNTHETIC_STAGE_FAILURE', retryable: false }
      }
      if (this.manual.has(key)) {
        let gate = this.gates.get(key)
        if (!gate) {
          gate = deferred()
          this.gates.set(key, gate)
        }
        return await gate.promise
      }
      return { type: 'completed', checkpointRef: `checkpoints/${input.stage}.json` }
    } finally {
      this.active -= 1
    }
  }
}

async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for batch production state')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

interface BatchItemView {
  projectId: string
  projectTitle: string | null
  status: string
  taskId: string | null
  requestId: string | null
  stageKey: string | null
  stageRevision: number | null
  step: number
  startedAt: string | null
  finishedAt: string | null
  errorCode: string | null
  errorMessage: string | null
  budgetCurrency: string
  budgetCapMinor: number
  committedMinor: number
  remainingMinor: number
  needsApproval: boolean
  projectStatus: string | null
  currentStage: string | null
  projectRevision: number | null
}

interface BatchView {
  id: string
  name: string
  status: string
  concurrencyLimit: number
  budget: { currency: string; totalCapMinor: number; requirePaidApproval: boolean }
  allocatedMinor: number
  committedMinor: number
  items: BatchItemView[]
  summary: Record<string, number>
  paidCalls: boolean
}

interface ErrorPayload {
  code?: string
  message?: string
}

async function setup() {
  const dataRoot = join(tmpdir(), `paipiange-batch-e2e-${randomUUID()}`)
  roots.push(dataRoot)
  writeDemoEngineRepo(dataRoot)
  const runner = new ControlledRunner()
  const harness = createHostContext()
  cleanups.push(harness.cleanup)
  await apply(harness.context, {
    dataRoot,
    queueConcurrency: 2,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: capabilityProbe,
    openmontageAgentRunner: runner,
  })
  const base = await startHarnessServer(harness.routes)
  const db = new Database(join(dataRoot, 'paipiange', 'paipiange.sqlite'))
  cleanups.push(() => db.close())
  db.pragma('foreign_keys = ON')
  const seedRepo = new VideoProjectRepository(db)
  return { base, runner, dataRoot, seedRepo }
}

async function createProject(
  base: string,
  seedRepo: VideoProjectRepository,
  title: string,
  pipeline = 'demo-pipeline',
  stages: string[] = ['script'],
): Promise<string> {
  const created = await api<{ project: { id: string; title: string; status: string } }>(base, '.openmontage.projects', {
    method: 'POST',
    body: JSON.stringify({
      clientRequestId: `create-${title}`,
      title,
      pipeline,
    }),
  })
  expect(created.status).toBe(201)
  const projectId = created.data.project.id
  for (const stage of stages) seedRepo.ensureStage(projectId, stage, 1)
  return projectId
}

async function createBatch(base: string, body: Record<string, unknown>, key = `batch-${randomUUID()}`): Promise<{ status: number; data: { batch?: BatchView; paidCalls?: boolean } & ErrorPayload }> {
  return api<{ batch?: BatchView; paidCalls?: boolean } & ErrorPayload>(base, '.openmontage.batch', {
    method: 'POST',
    body: JSON.stringify({ clientRequestId: key, ...body }),
  })
}

async function startBatch(base: string, batchId: string): Promise<{ status: number; data: { batch?: BatchView } & ErrorPayload }> {
  return api<{ batch?: BatchView } & ErrorPayload>(base, `.openmontage.batch.start?id=${encodeURIComponent(batchId)}`, {
    method: 'POST',
    body: JSON.stringify({ clientRequestId: `start-${batchId}-${randomUUID()}` }),
  })
}

async function getBatch(base: string, batchId: string): Promise<BatchView> {
  const response = await api<{ batch: BatchView }>(base, `.openmontage.batch?id=${encodeURIComponent(batchId)}`)
  expect(response.status).toBe(200)
  return response.data.batch
}

async function waitForBatch(
  base: string,
  batchId: string,
  predicate: (batch: BatchView) => boolean,
  timeoutMs = 5000,
): Promise<BatchView> {
  const deadline = Date.now() + timeoutMs
  let view = await getBatch(base, batchId)
  while (!predicate(view)) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for batch ${batchId} (status=${view.status})`)
    await new Promise((resolve) => setTimeout(resolve, 10))
    view = await getBatch(base, batchId)
  }
  return view
}

function itemOf(batch: BatchView, projectId: string): BatchItemView {
  const item = batch.items.find((candidate) => candidate.projectId === projectId)
  if (!item) throw new Error(`batch item missing for ${projectId}`)
  return item
}

describe('Batch production and advanced render host API (T53)', () => {
  it('creates idempotent batches with isolated per-project budgets and rejects invalid input', async () => {
    const { base, seedRepo } = await setup()
    const projectA = await createProject(base, seedRepo, '虚构批次项目甲')
    const projectB = await createProject(base, seedRepo, '虚构批次项目乙')
    const body = {
      name: '合成批量生产一',
      projectIds: [projectA, projectB],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 500, requirePaidApproval: true },
      allocations: [
        { projectId: projectA, capMinor: 300 },
        { projectId: projectB, capMinor: 200 },
      ],
    }
    const created = await createBatch(base, body, 'batch-create-1')
    expect(created.status).toBe(201)
    expect(created.data.paidCalls).toBe(false)
    const batch = created.data.batch as BatchView
    expect(batch).toMatchObject({
      name: '合成批量生产一',
      status: 'draft',
      concurrencyLimit: 2,
      allocatedMinor: 500,
      committedMinor: 0,
      budget: { currency: 'CNY', totalCapMinor: 500, requirePaidApproval: true },
      paidCalls: false,
    })
    expect(itemOf(batch, projectA)).toMatchObject({ budgetCurrency: 'CNY', budgetCapMinor: 300, remainingMinor: 300, status: 'pending' })
    expect(itemOf(batch, projectB)).toMatchObject({ budgetCurrency: 'CNY', budgetCapMinor: 200, remainingMinor: 200, status: 'pending' })

    const projectAResponse = await api<{ project: { revision: number; settings: { budget: Record<string, unknown> } } }>(base, `.openmontage.project?id=${encodeURIComponent(projectA)}`)
    expect(projectAResponse.data.project.settings.budget).toEqual({ currency: 'CNY', capMinor: 300, requirePaidApproval: true })
    const projectBResponse = await api<{ project: { settings: { budget: Record<string, unknown> } } }>(base, `.openmontage.project?id=${encodeURIComponent(projectB)}`)
    expect(projectBResponse.data.project.settings.budget).toEqual({ currency: 'CNY', capMinor: 200, requirePaidApproval: true })

    const replay = await createBatch(base, body, 'batch-create-1')
    expect(replay.status).toBe(201)
    expect((replay.data.batch as BatchView).id).toBe(batch.id)

    const conflict = await createBatch(base, {
      ...body,
      name: '重复项目批次',
    })
    expect(conflict.status).toBe(409)
    expect(conflict.data.code).toBe('BATCH_PROJECT_CONFLICT')

    const overTotal = await createBatch(base, {
      ...body,
      projectIds: [projectA],
      allocations: [{ projectId: projectA, capMinor: 600 }],
    })
    expect(overTotal.status).toBe(422)
    expect(overTotal.data.code).toBe('BATCH_BUDGET_INVALID')

    const badConcurrency = await createBatch(base, {
      ...body,
      concurrencyLimit: 9,
      projectIds: [projectA],
      allocations: [{ projectId: projectA, capMinor: 300 }],
    })
    expect(badConcurrency.status).toBe(422)
    expect(badConcurrency.data.code).toBe('BATCH_INVALID')

    const missingProject = await createBatch(base, {
      name: '不存在项目批次',
      projectIds: ['missing-project'],
      concurrencyLimit: 1,
      budget: { currency: 'CNY', totalCapMinor: 100, requirePaidApproval: false },
      allocations: [{ projectId: 'missing-project', capMinor: 100 }],
    })
    expect(missingProject.status).toBe(409)
    expect(missingProject.data.code).toBe('BATCH_PROJECT_UNAVAILABLE')

    const listed = await api<{ batches: BatchView[]; paidCalls: boolean }>(base, '.openmontage.batches')
    expect(listed.status).toBe(200)
    expect(listed.data.paidCalls).toBe(false)
    expect(listed.data.batches.map((entry) => entry.id)).toContain(batch.id)

    const notFound = await api<ErrorPayload>(base, '.openmontage.batch?id=missing-batch')
    expect(notFound.status).toBe(404)
    expect(notFound.data.code).toBe('BATCH_NOT_FOUND')
  })

  it('runs two projects in parallel within the concurrency limit without cross-project stage mixing or duplicate dispatch', async () => {
    const { base, runner, seedRepo } = await setup()
    const projectA = await createProject(base, seedRepo, '并行项目甲')
    const projectB = await createProject(base, seedRepo, '并行项目乙')
    runner.manualStage(projectA, 'script')
    runner.manualStage(projectB, 'script')
    const created = await createBatch(base, {
      name: '并行生产批次',
      projectIds: [projectA, projectB],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 400, requirePaidApproval: true },
      allocations: [
        { projectId: projectA, capMinor: 250 },
        { projectId: projectB, capMinor: 150 },
      ],
    })
    const batchId = (created.data.batch as BatchView).id
    const started = await startBatch(base, batchId)
    expect(started.status).toBe(200)
    await waitFor(() => runner.calls.length === 2)
    expect(new Set(runner.calls.map((call) => call.projectId))).toEqual(new Set([projectA, projectB]))
    expect(runner.calls.every((call) => call.stage === 'script')).toBe(true)

    await waitFor(() => runner.maxActive === 2)
    const repeatedStart = await startBatch(base, batchId)
    expect(repeatedStart.status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(runner.calls).toHaveLength(2)
    const runningBatch = await getBatch(base, batchId)
    expect(runningBatch.status).toBe('running')
    expect(['queued', 'running']).toContain(itemOf(runningBatch, projectA).status)
    expect(['queued', 'running']).toContain(itemOf(runningBatch, projectB).status)
    expect(itemOf(runningBatch, projectA).taskId).toBeTruthy()
    expect(itemOf(runningBatch, projectB).taskId).toBeTruthy()
    expect(itemOf(runningBatch, projectA).taskId).not.toBe(itemOf(runningBatch, projectB).taskId)
    expect(itemOf(runningBatch, projectA).requestId).not.toBe(itemOf(runningBatch, projectB).requestId)

    runner.resolve(projectA, 'script', { type: 'completed', checkpointRef: 'checkpoints/script-a.json' })
    const afterA = await waitForBatch(base, batchId, (batch) => itemOf(batch, projectA).status === 'succeeded')
    expect(itemOf(afterA, projectA).status).toBe('succeeded')
    expect(itemOf(afterA, projectA).finishedAt).toBeTruthy()
    expect(itemOf(afterA, projectB).status === 'running' || itemOf(afterA, projectB).status === 'queued').toBe(true)
    expect(runner.calls).toHaveLength(2)

    runner.resolve(projectB, 'script', { type: 'completed', checkpointRef: 'checkpoints/script-b.json' })
    const completed = await waitForBatch(base, batchId, (batch) => batch.status === 'completed')
    expect(completed.status).toBe('completed')
    expect(completed.paidCalls).toBe(false)
    expect(itemOf(completed, projectA)).toMatchObject({
      status: 'succeeded',
      stageKey: 'script',
      stageRevision: 1,
      step: 1,
      budgetCapMinor: 250,
      remainingMinor: 250,
    })
    expect(itemOf(completed, projectB)).toMatchObject({
      status: 'succeeded',
      stageKey: 'script',
      stageRevision: 1,
      step: 1,
      budgetCapMinor: 150,
      remainingMinor: 150,
    })
    expect(completed.summary.succeeded).toBe(2)
    expect(runner.calls).toHaveLength(2)

    const replay = await startBatch(base, batchId)
    expect(replay.status).toBe(200)
    expect((replay.data.batch as BatchView).status).toBe('completed')
    expect(runner.calls).toHaveLength(2)
  })

  it('serializes projects when concurrency is limited to one', async () => {
    const { base, runner, seedRepo } = await setup()
    const projectA = await createProject(base, seedRepo, '串行项目甲')
    const projectB = await createProject(base, seedRepo, '串行项目乙')
    runner.manualStage(projectA, 'script')
    runner.manualStage(projectB, 'script')
    const created = await createBatch(base, {
      name: '串行生产批次',
      projectIds: [projectA, projectB],
      concurrencyLimit: 1,
      budget: { currency: 'CNY', totalCapMinor: 200, requirePaidApproval: false },
      allocations: [
        { projectId: projectA, capMinor: 100 },
        { projectId: projectB, capMinor: 100 },
      ],
    })
    const batchId = (created.data.batch as BatchView).id
    await startBatch(base, batchId)
    await waitFor(() => runner.calls.length === 1)
    expect(runner.calls[0]?.projectId).toBe(projectA)
    expect(runner.maxActive).toBe(1)
    let view = await getBatch(base, batchId)
    expect(itemOf(view, projectA).status === 'running' || itemOf(view, projectA).status === 'queued').toBe(true)
    expect(itemOf(view, projectB).status).toBe('pending')
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(runner.calls).toHaveLength(1)

    runner.resolve(projectA, 'script', { type: 'completed', checkpointRef: 'checkpoints/serial-a.json' })
    await waitFor(() => runner.calls.length === 2)
    expect(runner.calls[1]?.projectId).toBe(projectB)
    expect(runner.maxActive).toBe(1)
    view = await getBatch(base, batchId)
    expect(itemOf(view, projectA).status).toBe('succeeded')
    expect(itemOf(view, projectB).status === 'running' || itemOf(view, projectB).status === 'queued').toBe(true)

    runner.resolve(projectB, 'script', { type: 'completed', checkpointRef: 'checkpoints/serial-b.json' })
    view = await waitForBatch(base, batchId, (batch) => batch.status === 'completed')
    expect(view.status).toBe('completed')
    expect(view.summary.succeeded).toBe(2)
    expect(runner.calls.map((call) => call.projectId)).toEqual([projectA, projectB])
  })

  it('isolates a failed project and stage-less project from siblings', async () => {
    const { base, runner, seedRepo } = await setup()
    const projectFail = await createProject(base, seedRepo, '失败隔离项目')
    const projectOk = await createProject(base, seedRepo, '成功隔离项目')
    const projectNoStage = await createProject(base, seedRepo, '无阶段隔离项目', 'demo-pipeline', [])
    runner.failOn(projectFail, 'script')
    const created = await createBatch(base, {
      name: '失败隔离批次',
      projectIds: [projectFail, projectOk, projectNoStage],
      concurrencyLimit: 3,
      budget: { currency: 'CNY', totalCapMinor: 300, requirePaidApproval: true },
      allocations: [
        { projectId: projectFail, capMinor: 100 },
        { projectId: projectOk, capMinor: 150 },
        { projectId: projectNoStage, capMinor: 50 },
      ],
    })
    const batchId = (created.data.batch as BatchView).id
    await startBatch(base, batchId)
    const view = await waitForBatch(base, batchId, (batch) => batch.status === 'completed', 5000)
    expect(view.status).toBe('completed')
    expect(itemOf(view, projectFail)).toMatchObject({ status: 'failed', errorCode: 'SYNTHETIC_STAGE_FAILURE' })
    expect(itemOf(view, projectFail).finishedAt).toBeTruthy()
    expect(itemOf(view, projectOk)).toMatchObject({ status: 'succeeded', stageKey: 'script' })
    expect(itemOf(view, projectNoStage)).toMatchObject({ status: 'failed', errorCode: 'NO_LEGAL_STAGE' })
    expect(view.summary).toMatchObject({ succeeded: 1, failed: 2 })
    expect(view.paidCalls).toBe(false)
    expect(runner.calls.map((call) => call.projectId).sort()).toEqual([projectFail, projectOk].sort())
  })

  it('keeps approvals manual per project and advances the approved project through remaining stages', async () => {
    const { base, runner, seedRepo } = await setup()
    const projectApproval = await createProject(base, seedRepo, '审批项目甲', 'demo-two-stage', ['outline', 'review'])
    const projectSimple = await createProject(base, seedRepo, '普通项目乙', 'demo-pipeline', ['script'])
    runner.manualStage(projectApproval, 'outline')
    runner.manualStage(projectSimple, 'script')
    runner.manualStage(projectApproval, 'review')
    const created = await createBatch(base, {
      name: '独立审批批次',
      projectIds: [projectApproval, projectSimple],
      concurrencyLimit: 1,
      budget: { currency: 'CNY', totalCapMinor: 400, requirePaidApproval: true },
      allocations: [
        { projectId: projectApproval, capMinor: 300 },
        { projectId: projectSimple, capMinor: 100 },
      ],
    })
    const batchId = (created.data.batch as BatchView).id
    await startBatch(base, batchId)
    await waitFor(() => runner.calls.length === 1)
    expect(runner.calls[0]).toMatchObject({ projectId: projectApproval, stage: 'outline' })

    runner.resolve(projectApproval, 'outline', { type: 'awaiting_approval', checkpointRef: 'checkpoints/approval-a.json' })
    await waitFor(() => runner.calls.length === 2)
    expect(runner.calls[1]).toMatchObject({ projectId: projectSimple, stage: 'script' })
    let view = await getBatch(base, batchId)
    expect(itemOf(view, projectApproval).status).toBe('awaiting_approval')
    expect(itemOf(view, projectApproval).needsApproval).toBe(true)
    expect(itemOf(view, projectApproval).errorCode).toBe('APPROVAL_REQUIRED')
    expect(itemOf(view, projectSimple).status === 'queued' || itemOf(view, projectSimple).status === 'running').toBe(true)

    runner.resolve(projectSimple, 'script', { type: 'completed', checkpointRef: 'checkpoints/simple-b.json' })
    view = await waitForBatch(base, batchId, (batch) => batch.status === 'awaiting_approval')
    expect(view.status).toBe('awaiting_approval')
    expect(itemOf(view, projectSimple).status).toBe('succeeded')
    expect(itemOf(view, projectApproval).status).toBe('awaiting_approval')
    expect(runner.calls).toHaveLength(2)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(runner.calls).toHaveLength(2)

    const approvalProject = await api<{ project: { revision: number; status: string } }>(base, `.openmontage.project?id=${encodeURIComponent(projectApproval)}`)
    expect(approvalProject.data.project.status).toBe('awaiting_approval')
    const approved = await api<{ approval: { decision: string }; paidCalls: boolean }>(base, `.openmontage.project.approve?id=${encodeURIComponent(projectApproval)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'approve-batch-a',
        expectedRevision: approvalProject.data.project.revision,
        stageKey: 'outline',
        stageRevision: 1,
        comment: '合成审批通过',
      }),
    })
    expect(approved.status).toBe(200)
    expect(approved.data.approval.decision).toBe('approved')
    expect(approved.data.paidCalls).toBe(false)

    const resumed = await startBatch(base, batchId)
    expect(resumed.status).toBe(200)
    await waitFor(() => runner.calls.length === 3)
    expect(runner.calls[2]).toMatchObject({ projectId: projectApproval, stage: 'review' })
    view = await getBatch(base, batchId)
    expect(itemOf(view, projectApproval).status === 'queued' || itemOf(view, projectApproval).status === 'running').toBe(true)

    runner.resolve(projectApproval, 'review', { type: 'completed', checkpointRef: 'checkpoints/review-a.json' })
    view = await waitForBatch(base, batchId, (batch) => batch.status === 'completed')
    expect(view.status).toBe('completed')
    expect(itemOf(view, projectApproval)).toMatchObject({ status: 'succeeded', stageKey: 'review', step: 2 })
    expect(itemOf(view, projectSimple)).toMatchObject({ status: 'succeeded', step: 1 })
    expect(runner.calls.map((call) => `${call.projectId}:${call.stage}`)).toEqual([
      `${projectApproval}:outline`,
      `${projectSimple}:script`,
      `${projectApproval}:review`,
    ])
  })

  it('rejects one project without auto-approval and leaves completed siblings intact', async () => {
    const { base, runner, seedRepo } = await setup()
    const projectReject = await createProject(base, seedRepo, '拒绝项目甲')
    const projectDone = await createProject(base, seedRepo, '完成项目乙')
    runner.manualStage(projectReject, 'script')
    runner.manualStage(projectDone, 'script')
    const created = await createBatch(base, {
      name: '拒绝隔离批次',
      projectIds: [projectReject, projectDone],
      concurrencyLimit: 2,
      budget: { currency: 'CNY', totalCapMinor: 200, requirePaidApproval: true },
      allocations: [
        { projectId: projectReject, capMinor: 100 },
        { projectId: projectDone, capMinor: 100 },
      ],
    })
    const batchId = (created.data.batch as BatchView).id
    await startBatch(base, batchId)
    await waitFor(() => runner.calls.length === 2)
    runner.resolve(projectReject, 'script', { type: 'awaiting_approval', checkpointRef: 'checkpoints/reject-a.json' })
    runner.resolve(projectDone, 'script', { type: 'completed', checkpointRef: 'checkpoints/done-b.json' })
    let view = await waitForBatch(base, batchId, (batch) => batch.status === 'awaiting_approval')
    expect(view.status).toBe('awaiting_approval')
    expect(itemOf(view, projectDone).status).toBe('succeeded')

    const rejectProject = await api<{ project: { revision: number } }>(base, `.openmontage.project?id=${encodeURIComponent(projectReject)}`)
    const rejected = await api<{ approval: { decision: string } }>(base, `.openmontage.project.reject?id=${encodeURIComponent(projectReject)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'reject-batch-a',
        expectedRevision: rejectProject.data.project.revision,
        stageKey: 'script',
        stageRevision: 1,
        comment: '合成审批拒绝',
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')

    await startBatch(base, batchId)
    view = await waitForBatch(base, batchId, (batch) => batch.status === 'completed')
    expect(view.status).toBe('completed')
    expect(itemOf(view, projectReject)).toMatchObject({ status: 'failed', errorCode: 'PROJECT_REJECTED' })
    expect(itemOf(view, projectDone)).toMatchObject({ status: 'succeeded' })
    expect(runner.calls).toHaveLength(2)
  })
})
