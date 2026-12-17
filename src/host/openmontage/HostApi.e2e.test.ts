import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../index'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { LlmService } from '../textgen/types'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'
import { AssetRepository } from '../storage/assetRepository'
import { GzhRepository } from '../storage/gzhRepository'
import type { ArticleBlock, GzhFact, GzhProjectConfig, GzhQualityReport } from '../../shared/gzh/types'
import { AGENT_SECURITY_BOUNDARY } from './OpenMontageSecurity'
import { OpenMontageResourceGuard } from './OpenMontageObservability'
import type { OpenMontageDiagnosticsResponse } from '../../shared/openmontage/observability'
import {
  RESEARCH_BRIEF_SYNTHETIC_SCHEMA,
  RESEARCH_DEMO_MANIFEST,
  RESEARCH_MANIFEST_SCHEMA,
  syntheticResearchSources,
} from './ResearchBrief.fixtures'
import {
  DECISION_LOG_SYNTHETIC_SCHEMA,
  PROPOSAL_DEMO_MANIFEST,
  PROPOSAL_MANIFEST_SCHEMA,
  PROPOSAL_PACKET_SYNTHETIC_SCHEMA,
} from './Proposal.fixtures'
import {
  SCRIPT_DEMO_MANIFEST,
  SCRIPT_MANIFEST_SCHEMA,
  SCRIPT_SYNTHETIC_SCHEMA,
  createSyntheticTtsMeasurer,
} from './Script.fixtures'
import {
  SCENE_PLAN_DEMO_MANIFEST,
  SCENE_PLAN_SYNTHETIC_SCHEMA,
} from './ScenePlan.fixtures'
import {
  ASSET_MANIFEST_SYNTHETIC_SCHEMA,
  createSyntheticAssetToolRunner,
} from './Asset.fixtures'
import {
  EDIT_APPROVAL_DEMO_MANIFEST,
  EDIT_DECISIONS_SYNTHETIC_SCHEMA,
  EDIT_DEMO_MANIFEST,
} from './Edit.fixtures'
import {
  COMPOSE_APPROVAL_DEMO_MANIFEST,
  COMPOSE_DEMO_MANIFEST,
  FINAL_REVIEW_SYNTHETIC_SCHEMA,
  RENDER_REPORT_SYNTHETIC_SCHEMA,
  createSyntheticComposeToolRunner,
} from './Compose.fixtures'
import { execFileSync } from 'node:child_process'
import { extractZipSafely, readZipEntries } from './Delivery'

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

function createHarness() {
  let pluginCleanup: (() => void) | null = null
  const routes = new Map<string, RouteHandler>()
  const llm: LlmService = {
    listProviders: () => [{ provider: 'harness-test' }],
    listModels: async () => [{ id: 'test-model' }],
    prepareCall: async () => ({
      stream: async function* () {
        yield { type: 'finish', reason: 'stop' }
      },
    }),
  }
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
    llm,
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

async function seedData(dataRoot: string, seed: (repo: VideoProjectRepository) => void): Promise<void> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    seed(new VideoProjectRepository(storage.db))
  } finally {
    storage.close()
  }
}

async function seedGzhData(dataRoot: string, seed: (repo: GzhRepository) => void): Promise<void> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    seed(new GzhRepository(storage.db))
  } finally {
    storage.close()
  }
}

async function seedAsset(dataRoot: string, name: string): Promise<string> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const assets = new AssetRepository(storage.db, storage.paths)
    return assets.save({
      kind: 'image',
      name,
      mimeType: 'image/png',
      data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      tags: ['synthetic'],
    }).id
  } finally {
    storage.close()
  }
}

async function softDeleteAsset(dataRoot: string, assetId: string): Promise<void> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const assets = new AssetRepository(storage.db, storage.paths)
    expect(assets.softDelete(assetId)).toBe(true)
  } finally {
    storage.close()
  }
}

interface SseFrame {
  event: string
  data: string
}

function parseSseBlock(block: string): SseFrame | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
  }
  if (!event && data.length === 0) return null
  return { event, data: data.join('\n') }
}

class SseSession {
  readonly frames: SseFrame[] = []
  private readonly decoder = new TextDecoder()
  private buffer = ''
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>

  constructor(response: Response) {
    if (!response.body) throw new Error('SSE response has no body')
    this.reader = response.body.getReader()
  }

  async waitFor(predicate: (frame: SseFrame) => boolean, timeoutMs = 4_000): Promise<SseFrame[]> {
    const deadline = Date.now() + timeoutMs
    while (true) {
      const found = this.frames.filter(predicate)
      if (found.length > 0) return found
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`SSE timeout; frames=${JSON.stringify(this.frames)}`)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), remaining)
      })
      const outcome = await Promise.race([this.reader.read(), timeout])
      if (timer) clearTimeout(timer)
      if (outcome === 'timeout') throw new Error(`SSE timeout; frames=${JSON.stringify(this.frames)}`)
      if (outcome.done) throw new Error(`SSE stream ended; frames=${JSON.stringify(this.frames)}`)
      this.buffer += this.decoder.decode(outcome.value, { stream: true })
      let index = this.buffer.indexOf('\n\n')
      while (index !== -1) {
        const block = this.buffer.slice(0, index)
        this.buffer = this.buffer.slice(index + 2)
        const frame = parseSseBlock(block)
        if (frame) this.frames.push(frame)
        index = this.buffer.indexOf('\n\n')
      }
    }
  }

  async close(controller: AbortController): Promise<void> {
    controller.abort()
    try { await this.reader.cancel() } catch { /* stream already closed */ }
  }
}

async function openSse(
  base: string,
  projectId: string,
  options: { query?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<{ response: Response; controller: AbortController; session?: SseSession }> {
  const controller = new AbortController()
  const url = new URL(`${base}/api/paipiange.openmontage.project.events`)
  url.searchParams.set('id', projectId)
  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, value)
  const response = await fetch(url, {
    headers: { 'x-harness-auth': 'ok', Accept: 'text/event-stream', ...options.headers },
    signal: controller.signal,
  })
  if (response.status !== 200) return { response, controller }
  return { response, controller, session: new SseSession(response) }
}

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于 Host API fixture
category: demo
stages:
  - name: script
    skill: pipelines/demo/script-director
    produces: [script]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_compose]
`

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

function writeDemoEngineRepo(dataRoot: string): string {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'demo'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-pipeline.yaml'), DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), DEMO_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'demo', 'script-director.md'), '# Demo Script Director\n\nSynthetic test skill.\n', 'utf8')
  return repoDir
}

function writeProposalEngineRepo(dataRoot: string): string {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'proposal'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), PROPOSAL_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  for (const name of ['research-director', 'proposal-director', 'asset-director', 'compose-director']) {
    writeFileSync(join(repoDir, 'skills', 'pipelines', 'proposal', `${name}.md`), `# ${name}\n\nSynthetic proposal fixture skill.\n`, 'utf8')
  }
  return repoDir
}

function writeScriptApiEngineRepo(dataRoot: string): string {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'script-demo.yaml'), SCRIPT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  return repoDir
}

function writeScenePlanApiEngineRepo(dataRoot: string): string {  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'scene-plan-demo.yaml'), SCENE_PLAN_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'scene_plan.schema.json'), JSON.stringify(SCENE_PLAN_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'asset_manifest.schema.json'), JSON.stringify(ASSET_MANIFEST_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  return repoDir
}

function writeEditApiEngineRepo(dataRoot: string): string {
  const repoDir = writeScenePlanApiEngineRepo(dataRoot)
  writeFileSync(join(repoDir, 'pipeline_defs', 'edit-demo.yaml'), EDIT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'edit-approval-demo.yaml'), EDIT_APPROVAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'edit_decisions.schema.json'), JSON.stringify(EDIT_DECISIONS_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  return repoDir
}

function writeComposeApiEngineRepo(dataRoot: string): string {
  const repoDir = writeEditApiEngineRepo(dataRoot)
  writeFileSync(join(repoDir, 'pipeline_defs', 'compose-demo.yaml'), COMPOSE_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'compose-approval-demo.yaml'), COMPOSE_APPROVAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'render_report.schema.json'), JSON.stringify(RENDER_REPORT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'final_review.schema.json'), JSON.stringify(FINAL_REVIEW_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  return repoDir
}

function proposalSnapshot(options: { dualRuntime?: boolean; tools?: Record<string, string> } = {}): PipelineCapabilitySnapshot {
  const tools = options.tools ?? {
    tts_selector: 'available',
    image_selector: 'available',
    video_selector: 'available',
    music_gen: 'available',
    diagram_gen: 'available',
    video_compose: 'available',
    audio_mixer: 'available',
    video_stitch: 'available',
  }
  const snapshot = demoSnapshot({ tools })
  snapshot.renderers = { ffmpeg: true, remotion: options.dualRuntime === true, hyperframes: true }
  return snapshot
}

function writeResearchEngineRepo(dataRoot: string): string {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'research'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'research-demo.yaml'), RESEARCH_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), RESEARCH_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(
    join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'),
    JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2),
    'utf8',
  )
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'research', 'research-director.md'), '# Research Director\n\nSynthetic test skill.\n', 'utf8')
  return repoDir
}

function demoSnapshot(options: {
  agentAvailable?: boolean
  tools?: Record<string, string>
} = {}): PipelineCapabilitySnapshot {
  const rawTools = options.tools ?? {
    tts_selector: 'available',
    image_selector: 'available',
    video_compose: 'available',
  }
  const tools: PipelineCapabilitySnapshot['tools'] = {}
  for (const [name, status] of Object.entries(rawTools)) {
    tools[name] = {
      status,
      available: status === 'available' || status === 'degraded',
      provider: null,
      capability: null,
      runtime: null,
    }
  }
  const agentAvailable = options.agentAvailable ?? true
  return {
    source: 'provided',
    generatedAt: '2026-12-15T00:00:00.000Z',
    engineReady: true,
    renderReady: true,
    agent: { available: agentAvailable, reason: agentAvailable ? null : 'Agent 不可用（测试 fixture）' },
    renderers: { ffmpeg: true, remotion: false, hyperframes: true },
    tools,
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: [],
  }
}

function mutableDemoProbe(initial: PipelineCapabilitySnapshot) {
  let snapshot = initial
  let calls = 0
  const capabilityProbe: CapabilityProbe = {
    async probe() {
      calls += 1
      return snapshot
    },
  }
  return {
    capabilityProbe,
    get calls() { return calls },
    set next(value: PipelineCapabilitySnapshot) { snapshot = value },
  }
}

function baseProject(overrides: {
  title?: string
  status?: 'draft' | 'queued' | 'running' | 'awaiting_approval' | 'paused' | 'needs_reconciliation' | 'failed' | 'cancelling' | 'cancelled' | 'succeeded'
  settings?: Record<string, unknown>
} = {}) {
  return {
    title: overrides.title ?? '匿名测试项目',
    pipeline: 'demo-pipeline',
    engineCommit: ENGINE_COMMIT,
    status: overrides.status ?? 'draft',
    settings: overrides.settings ?? {},
  }
}

describe('OpenMontage Host API and SSE', () => {
  it('enforces Harness auth and feature flag, and keeps read routes zero-cost', async () => {
    const disabledRoot = join(tmpdir(), `paipiange-om-api-disabled-${randomUUID()}`)
    roots.push(disabledRoot)
    const disabled = createHarness()
    cleanups.push(disabled.cleanup)
    await apply(disabled.context, { dataRoot: disabledRoot, openmontageEnabled: false })
    const disabledBase = await startHarnessServer(disabled.routes)
    expect((await fetch(`${disabledBase}/api/paipiange.openmontage.status`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    expect((await fetch(`${disabledBase}/api/paipiange.openmontage.projects`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    expect((await fetch(`${disabledBase}/api/paipiange.openmontage.project.events?id=missing`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    disabled.cleanup()

    const dataRoot = join(tmpdir(), `paipiange-om-api-auth-${randomUUID()}`)
    roots.push(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot })
    const base = await startHarnessServer(harness.routes)

    expect((await fetch(`${base}/api/paipiange.openmontage.status`)).status).toBe(401)
    expect((await fetch(`${base}/api/paipiange.openmontage.capabilities`)).status).toBe(401)
    expect((await fetch(`${base}/api/paipiange.openmontage.pipelines`)).status).toBe(401)
    expect((await fetch(`${base}/api/paipiange.openmontage.projects`)).status).toBe(401)
    expect((await fetch(`${base}/api/paipiange.openmontage.project.events?id=missing`)).status).toBe(401)

    const status = await api<{ paidCalls: boolean; agentRunner: { available: boolean }; engine: unknown; install: unknown }>(base, '.openmontage.status')
    expect(status.status).toBe(200)
    expect(status.data.paidCalls).toBe(false)
    expect(status.data.agentRunner.available).toBe(false)
    expect(status.data.engine).toBeTruthy()

    const capabilities = await api<{ paidCalls: boolean; agentReady: boolean; capabilities: Array<{ name: string; available: boolean }> }>(base, '.openmontage.capabilities')
    expect(capabilities.status).toBe(200)
    expect(capabilities.data.paidCalls).toBe(false)
    expect(capabilities.data.agentReady).toBe(false)
    expect(capabilities.data.capabilities.find((item) => item.name === 'paid_generation')?.available).toBe(false)

    const pipelines = await api<{ paidCalls: boolean; available: boolean; pipelines: unknown[] }>(base, '.openmontage.pipelines')
    expect(pipelines.status).toBe(200)
    expect(pipelines.data).toMatchObject({ paidCalls: false, available: false, pipelines: [] })
  }, 30_000)

  it('supports project CRUD, validation, optimistic locking, deletion confirmation and durable idempotency', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-crud-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    let lockedId = ''
    await seedData(dataRoot, (repo) => {
      const locked = repo.createProject({
        title: '运行中项目',
        pipeline: 'demo-pipeline',
        engineCommit: ENGINE_COMMIT,
        status: 'queued',
      })
      lockedId = locked.id
      repo.ensureStage(locked.id, 'script', 1)
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const crudWorkspace = createSyntheticWorkspace(dataRoot)
    await apply(harness.context, { dataRoot, openmontageWorkspace: crudWorkspace.workspace, openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe })
    const base = await startHarnessServer(harness.routes)

    const createBody = {
      clientRequestId: 'create-alpha',
      title: '匿名测试项目',
      pipeline: 'demo-pipeline',
      topic: '虚构主题',
      language: 'zh-CN',
      durationSec: 12,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'CNY', capMinor: 1000, requirePaidApproval: true },
    }
    const created = await api<{
      duplicate: boolean
      project: { id: string; revision: number; status: string; title: string; manifestHash: string }
      snapshot: { revision: number; lastEventSeq: number; stages: unknown[] }
    }>(base, '.openmontage.projects', { method: 'POST', body: JSON.stringify(createBody) })
    expect(created.status).toBe(201)
    expect(created.data.duplicate).toBe(false)
    expect(created.data.project).toMatchObject({ revision: 1, status: 'draft', title: '匿名测试项目' })
    expect(created.data.project.manifestHash)
      .toBe(createHash('sha256').update(DEMO_MANIFEST, 'utf8').digest('hex'))
    expect(created.data.snapshot).toMatchObject({ revision: 1, lastEventSeq: 1, stages: [] })
    const projectId = created.data.project.id

    const duplicate = await api<{ duplicate: boolean; project: { id: string } }>(base, '.openmontage.projects', { method: 'POST', body: JSON.stringify(createBody) })
    expect(duplicate.status).toBe(201)
    expect(duplicate.data.duplicate).toBe(true)
    expect(duplicate.data.project.id).toBe(projectId)

    const conflicting = await api<{ code: string }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ ...createBody, title: '不同标题' }),
    })
    expect(conflicting.status).toBe(409)
    expect(conflicting.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const headerCreate = await api<{ duplicate: boolean; project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'header-create-key' },
      body: JSON.stringify({ title: 'Header 幂等项目', pipeline: 'demo-pipeline' }),
    })
    expect(headerCreate.status).toBe(201)
    expect(headerCreate.data.duplicate).toBe(false)
    const headerDuplicate = await api<{ duplicate: boolean; project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'header-create-key' },
      body: JSON.stringify({ title: 'Header 幂等项目', pipeline: 'demo-pipeline' }),
    })
    expect(headerDuplicate.status).toBe(201)
    expect(headerDuplicate.data.duplicate).toBe(true)
    expect(headerDuplicate.data.project.id).toBe(headerCreate.data.project.id)

    const noKey = await api<{ code: string }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ title: '缺 key', pipeline: 'demo-pipeline' }),
    })
    expect(noKey.status).toBe(422)
    expect(noKey.data.code).toBe('VALIDATION_ERROR')

    const malformed = await api<{ code: string }>(base, '.openmontage.projects', { method: 'POST', body: '{bad-json' })
    expect(malformed.status).toBe(422)
    expect(malformed.data.code).toBe('INVALID_BODY')

    for (const badBody of [
      { clientRequestId: 'bad-unknown', title: 'x', pipeline: 'demo-pipeline', unexpected: true },
      { clientRequestId: 'bad-secret', title: 'x', pipeline: 'demo-pipeline', apiKey: 'fake-key-value' },
      { clientRequestId: 'bad-pipeline', title: 'x', pipeline: '../escape' },
      { clientRequestId: 'bad-title', pipeline: 'demo-pipeline' },
      { clientRequestId: 'bad-fps', title: 'x', pipeline: 'demo-pipeline', fps: 500 },
      { clientRequestId: 'bad-ratio', title: 'x', pipeline: 'demo-pipeline', aspectRatio: 'wide' },
      { clientRequestId: 'bad-currency', title: 'x', pipeline: 'demo-pipeline', budget: { currency: 'cny', capMinor: 1 } },
      { clientRequestId: 'bad-asset', title: 'x', pipeline: 'demo-pipeline', sourceAssetIds: ['missing-asset-id'] },
    ]) {
      const bad = await api<{ code: string }>(base, '.openmontage.projects', { method: 'POST', body: JSON.stringify(badBody) })
      expect(bad.status, JSON.stringify(badBody)).toBe(422)
      expect(bad.data.code).toBe('VALIDATION_ERROR')
    }

    const listPage = await api<{
      projects: Array<{ id: string }>
      pagination: { count: number; hasMore: boolean; nextOffset: number | null }
      paidCalls: boolean
    }>(base, '.openmontage.projects?limit=1&offset=0&status=draft')
    expect(listPage.status).toBe(200)
    expect(listPage.data.paidCalls).toBe(false)
    expect(listPage.data.projects).toHaveLength(1)
    expect(listPage.data.pagination).toMatchObject({ count: 1, hasMore: true, nextOffset: 1 })
    expect((await api(base, '.openmontage.projects?status=bogus')).status).toBe(422)
    expect((await api(base, '.openmontage.projects?limit=0')).status).toBe(422)

    const detail = await api<{
      paidCalls: boolean
      revision: number
      project: { id: string }
      stages: unknown[]
      artifacts: unknown[]
      approvals: unknown[]
      costs: unknown[]
      runs: unknown[]
      lastEventSeq: number
    }>(base, `.openmontage.project?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.paidCalls).toBe(false)
    expect(detail.data.project.id).toBe(projectId)
    expect(detail.data).toMatchObject({ revision: 1, lastEventSeq: 1, stages: [], artifacts: [], approvals: [], costs: [], runs: [] })
    expect((await api(base, '.openmontage.project')).status).toBe(422)
    expect((await api(base, '.openmontage.project?id=missing-project')).status).toBe(404)

    const patchBody = {
      clientRequestId: 'update-alpha',
      expectedRevision: 1,
      title: '更新后的标题',
      fps: 30,
      ttsVoiceId: '  虚构音色-01  ',
      ttsRemoteConsent: false,
    }
    const patched = await api<{ duplicate: boolean; project: { revision: number; title: string; settings: { fps?: number; ttsVoiceId?: string; ttsRemoteConsent?: boolean } }; snapshot: { lastEventSeq: number } }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(patchBody),
    })
    expect(patched.status).toBe(200)
    expect(patched.data.duplicate).toBe(false)
    expect(patched.data.project.title).toBe('更新后的标题')
    expect(patched.data.project.settings.fps).toBe(30)
    expect(patched.data.project.settings.ttsVoiceId).toBe('虚构音色-01')
    expect(patched.data.project.settings.ttsRemoteConsent).toBe(false)
    const badTts = await api<{ code: string }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify({ clientRequestId: 'update-tts-invalid', expectedRevision: 2, ttsRemoteConsent: 'yes' }),
    })
    expect(badTts.status).toBe(422)
    expect(badTts.data.code).toBe('VALIDATION_ERROR')
    expect(patched.data.project.revision).toBe(2)
    expect(patched.data.snapshot.lastEventSeq).toBe(2)

    const patchDuplicate = await api<{ duplicate: boolean; project: { revision: number; title: string } }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(patchBody),
    })
    expect(patchDuplicate.status).toBe(200)
    expect(patchDuplicate.data.duplicate).toBe(true)
    expect(patchDuplicate.data.project).toMatchObject({ revision: 2, title: '更新后的标题' })

    const stalePatch = await api<{ code: string }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify({ clientRequestId: 'update-stale', expectedRevision: 1, title: '过期修改' }),
    })
    expect(stalePatch.status).toBe(409)
    expect(stalePatch.data.code).toBe('REVISION_CONFLICT')

    const lockedPatch = await api<{ code: string }>(base, `.openmontage.project?id=${lockedId}`, {
      method: 'PATCH',
      body: JSON.stringify({ clientRequestId: 'update-locked', expectedRevision: 1, title: '不应成功' }),
    })
    expect(lockedPatch.status).toBe(409)
    expect(lockedPatch.data.code).toBe('PROJECT_LOCKED')
    const lockedDelete = await api<{ code: string }>(base, `.openmontage.project?id=${lockedId}`, {
      method: 'DELETE',
      body: JSON.stringify({ clientRequestId: 'delete-locked', expectedRevision: 1, confirm: true }),
    })
    expect(lockedDelete.status).toBe(409)
    expect(lockedDelete.data.code).toBe('INVALID_STATE')

    const unconfirmed = await api<{ code: string }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'DELETE',
      body: JSON.stringify({ clientRequestId: 'archive-unconfirmed', expectedRevision: 2, confirm: false }),
    })
    expect(unconfirmed.status).toBe(422)
    expect(unconfirmed.data.code).toBe('VALIDATION_ERROR')

    const archiveBody = { clientRequestId: 'archive-alpha', expectedRevision: 2, confirm: true }
    const archived = await api<{ duplicate: boolean; mode: string; project: { archivedAt: string | null; revision: number } }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'DELETE',
      body: JSON.stringify(archiveBody),
    })
    expect(archived.status).toBe(200)
    expect(archived.data.mode).toBe('archive')
    expect(archived.data.project.archivedAt).toBeTruthy()
    expect(archived.data.project.revision).toBe(3)

    const archivedDuplicate = await api<{ duplicate: boolean; mode: string }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'DELETE',
      body: JSON.stringify(archiveBody),
    })
    expect(archivedDuplicate.status).toBe(200)
    expect(archivedDuplicate.data.duplicate).toBe(true)
    expect(archivedDuplicate.data.mode).toBe('archive')

    const visibleList = await api<{ projects: Array<{ id: string }> }>(base, '.openmontage.projects')
    expect(visibleList.data.projects.some((item) => item.id === projectId)).toBe(false)
    const allList = await api<{ projects: Array<{ id: string }> }>(base, '.openmontage.projects?includeArchived=true')
    expect(allList.data.projects.some((item) => item.id === projectId)).toBe(true)

    const projectWorkspaceDir = join(crudWorkspace.projectsRoot, projectId)
    expect(existsSync(projectWorkspaceDir)).toBe(true)
    const deleteBody = { clientRequestId: 'delete-alpha', expectedRevision: 3, confirm: true, mode: 'delete' }
    const deleted = await api<{ duplicate: boolean; deleted: boolean; mode: string; projectId: string; workspaceRemoved: boolean }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'DELETE',
      body: JSON.stringify(deleteBody),
    })
    expect(deleted.status).toBe(200)
    expect(deleted.data).toMatchObject({ duplicate: false, deleted: true, mode: 'delete', projectId, workspaceRemoved: true })
    expect(existsSync(projectWorkspaceDir)).toBe(false)
    expect((await api(base, `.openmontage.project?id=${projectId}`)).status).toBe(404)
    const deleteDuplicate = await api<{ duplicate: boolean; deleted: boolean; projectId: string; workspaceRemoved: boolean }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'DELETE',
      body: JSON.stringify(deleteBody),
    })
    expect(deleteDuplicate.status).toBe(200)
    expect(deleteDuplicate.data).toMatchObject({ duplicate: true, deleted: true, projectId, workspaceRemoved: true })
  }, 30_000)

  it('imports sources with immutable snapshots, explicit versions, retention policies and no paid calls', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-import-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const coverAssetId = await seedAsset(dataRoot, '虚构封面.png')
    const missingAssetId = await seedAsset(dataRoot, '虚构缺失素材.png')
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const makeSource = (overrides: Record<string, unknown> = {}) => ({
      type: 'gzh',
      id: 'article-e2e-001',
      revision: 1,
      title: '虚构来源作品',
      capturedAt: '2026-12-16T08:00:00.000Z',
      text: {
        title: '虚构来源作品标题',
        summary: '匿名摘要',
        body: '这是完全虚构的来源正文，用于导入契约端到端验收。',
        language: 'zh-CN',
      },
      assets: [
        {
          ref: 'cover',
          assetId: coverAssetId,
          kind: 'image',
          name: '虚构封面.png',
          mimeType: 'image/png',
          licenseStatus: 'declared',
          license: 'CC-BY-4.0',
          attribution: '匿名作者',
        },
      ],
      license: {
        licenseStatus: 'declared',
        license: 'CC-BY-4.0',
        attribution: '匿名作者',
        usageNotes: '仅用于虚构测试',
      },
      ...overrides,
    })

    interface ImportSummary {
      projectId: string
      snapshotId: string
      sourceType: string
      sourceId: string
      sourceRevision: number
      snapshotHash: string
      importVersion: number
      retentionPolicy: string
      sourceStatus: string
      sourceReferenceState: string
      snapshotRetained: boolean
      assetCount: number
      missingAssetCount: number
      warnings: string[]
    }
    interface ImportResponse {
      duplicate: boolean
      paidCalls: boolean
      project: {
        id: string
        title: string
        status: string
        revision: number
        sourceType?: string
        sourceId?: string
        sourceRevision?: number
        settings: Record<string, unknown>
      }
      snapshot: {
        stages: unknown[]
        artifacts: unknown[]
        costs: unknown[]
        runs: unknown[]
        approvals: unknown[]
        activeRun: unknown
        import?: ImportSummary
      }
      import: ImportSummary
    }
    interface ImportDetailResponse {
      projectId: string
      importVersion: number
      retentionPolicy: string
      paidCalls: boolean
      snapshot: {
        title: string
        text: { title: string; summary: string; body: string; language: string | null }
        license: { licenseStatus: string; license: string | null; attribution: string | null; usageNotes: string | null }
        assets: Array<{ ref: string; referenceState: string; assetId: string | null }>
      }
      sourceReference: {
        state: string
        snapshotRetained: boolean
        missingAssetRefs: string[]
        warnings: string[]
      }
    }

    const importBody = {
      clientRequestId: 'import-e2e-first',
      title: '导入草稿项目',
      pipeline: 'demo-pipeline',
      retentionPolicy: 'retain_snapshot',
      source: makeSource(),
    }
    const first = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(first.status).toBe(201)
    expect(first.data.duplicate).toBe(false)
    expect(first.data.paidCalls).toBe(false)
    expect(first.data.project).toMatchObject({
      title: '导入草稿项目',
      status: 'draft',
      revision: 1,
      sourceType: 'gzh',
      sourceId: 'article-e2e-001',
      sourceRevision: 1,
    })
    expect(first.data.snapshot.stages).toEqual([])
    expect(first.data.snapshot.artifacts).toEqual([])
    expect(first.data.snapshot.costs).toEqual([])
    expect(first.data.snapshot.runs).toEqual([])
    expect(first.data.snapshot.approvals).toEqual([])
    expect(first.data.snapshot.activeRun).toBeNull()
    expect(first.data.import).toMatchObject({
      sourceType: 'gzh',
      sourceId: 'article-e2e-001',
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      sourceStatus: 'available',
      sourceReferenceState: 'available',
      snapshotRetained: true,
      assetCount: 1,
      missingAssetCount: 0,
      warnings: [],
    })
    expect(first.data.snapshot.import).toEqual(first.data.import)
    const firstProjectId = first.data.project.id
    const firstSnapshotId = first.data.import.snapshotId
    const firstSnapshotHash = first.data.import.snapshotHash
    expect(firstSnapshotHash).toMatch(/^[a-f0-9]{64}$/)

    const replay = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(firstProjectId)
    expect(replay.data.import.importVersion).toBe(1)

    const conflictingKey = await api<{ code: string }>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '同 key 不同载荷' }),
    })
    expect(conflictingKey.status).toBe(409)
    expect(conflictingKey.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const duplicateVersion = await api<{ code: string; details?: { existingProjectId?: string; existingImportVersion?: number } }>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'import-e2e-second-request' }),
    })
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateVersion.data.details).toMatchObject({
      existingProjectId: firstProjectId,
      existingImportVersion: 1,
    })

    const explicitVersion = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'import-e2e-new-version', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.duplicate).toBe(false)
    expect(explicitVersion.data.project.id).not.toBe(firstProjectId)
    expect(explicitVersion.data.import.importVersion).toBe(2)
    expect(explicitVersion.data.import.snapshotHash).toBe(firstSnapshotHash)

    const unchangedFirst = await api<{ project: { title: string; revision: number }; stages: unknown[]; import?: ImportSummary }>(base, `.openmontage.project?id=${firstProjectId}`)
    expect(unchangedFirst.status).toBe(200)
    expect(unchangedFirst.data.project).toMatchObject({ title: '导入草稿项目', revision: 1 })
    expect(unchangedFirst.data.stages).toEqual([])
    expect(unchangedFirst.data.import).toMatchObject({ importVersion: 1, snapshotHash: firstSnapshotHash })

    const nextRevisionSource = makeSource({
      revision: 2,
      title: '虚构来源作品第二版',
      text: {
        title: '虚构来源作品第二版标题',
        summary: '第二版摘要',
        body: '来源作品更新后的虚构正文，不应覆盖既有视频项目。',
        language: 'zh-CN',
      },
      license: {
        licenseStatus: 'declared',
        license: 'CC-BY-4.0',
        attribution: '匿名作者',
        usageNotes: '第二版使用说明',
      },
    })
    const revised = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'import-e2e-revision-2',
        title: '第二版导入草稿',
        source: nextRevisionSource,
      }),
    })
    expect(revised.status).toBe(201)
    expect(revised.data.duplicate).toBe(false)
    expect(revised.data.project.id).not.toBe(firstProjectId)
    expect(revised.data.import).toMatchObject({
      sourceRevision: 2,
      importVersion: 3,
      sourceStatus: 'available',
      sourceReferenceState: 'available',
      assetCount: 1,
      missingAssetCount: 0,
    })
    expect(revised.data.import.snapshotId).not.toBe(firstSnapshotId)
    expect(revised.data.import.snapshotHash).not.toBe(firstSnapshotHash)

    const originalDetail = await api<ImportDetailResponse>(base, `.openmontage.project.import?id=${firstProjectId}`)
    expect(originalDetail.status).toBe(200)
    expect(originalDetail.data).toMatchObject({ projectId: firstProjectId, importVersion: 1, paidCalls: false })
    expect(originalDetail.data.snapshot.title).toBe('虚构来源作品')
    expect(originalDetail.data.snapshot.text.body).toBe('这是完全虚构的来源正文，用于导入契约端到端验收。')
    expect(originalDetail.data.snapshot.license).toEqual({
      licenseStatus: 'declared',
      license: 'CC-BY-4.0',
      attribution: '匿名作者',
      usageNotes: '仅用于虚构测试',
    })
    expect(originalDetail.data.snapshot.assets[0]).toMatchObject({ ref: 'cover', referenceState: 'present' })
    expect(originalDetail.data.sourceReference).toMatchObject({ state: 'available', missingAssetRefs: [], warnings: [] })

    for (const [badSource, reason] of [
      [{ ...makeSource(), type: 'manual' }, 'source.type'],
      [{ ...makeSource(), revision: -1 }, 'source.revision'],
      [{ ...makeSource(), text: { ...makeSource().text, body: '   ' } }, 'source.text.body'],
      [{ ...makeSource(), unknownField: true }, '不支持的字段'],
    ] as Array<[Record<string, unknown>, string]>) {
      const rejected = await api<{ code: string; error: string }>(base, '.openmontage.project.import', {
        method: 'POST',
        body: JSON.stringify({
          ...importBody,
          clientRequestId: `import-e2e-invalid-${reason}`,
          source: badSource,
        }),
      })
      expect(rejected.status, reason).toBe(422)
      expect(rejected.data.code, reason).toBe('VALIDATION_ERROR')
      expect(rejected.data.error, reason).toContain(reason)
    }
    const secretRejected = await api<{ code: string }>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'import-e2e-secret', apiKey: 'should-not-pass' }),
    })
    expect(secretRejected.status).toBe(422)
    expect(secretRejected.data.code).toBe('VALIDATION_ERROR')

    const regular = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regular-project-for-import-check', title: '普通草稿', pipeline: 'demo-pipeline' }),
    })
    expect(regular.status).toBe(201)
    const nonImportDetail = await api<{ code: string }>(base, `.openmontage.project.import?id=${regular.data.project.id}`)
    expect(nonImportDetail.status).toBe(404)
    expect(nonImportDetail.data.code).toBe('PROJECT_IMPORT_NOT_FOUND')

    const statusBody = {
      clientRequestId: 'import-e2e-source-deleted',
      sourceType: 'gzh',
      sourceId: 'article-e2e-001',
      status: 'deleted',
    }
    const statusSynced = await api<{ updated: number; snapshotsRetained: boolean; paidCalls: boolean }>(base, '.openmontage.import.source-status', {
      method: 'POST',
      body: JSON.stringify(statusBody),
    })
    expect(statusSynced.status).toBe(200)
    expect(statusSynced.data.updated).toBeGreaterThanOrEqual(1)
    expect(statusSynced.data.snapshotsRetained).toBe(true)
    expect(statusSynced.data.paidCalls).toBe(false)
    const statusReplay = await api<{ duplicate: boolean; updated: number }>(base, '.openmontage.import.source-status', {
      method: 'POST',
      body: JSON.stringify(statusBody),
    })
    expect(statusReplay.status).toBe(200)
    expect(statusReplay.data.duplicate).toBe(true)
    expect(statusReplay.data.updated).toBe(statusSynced.data.updated)

    const firstAfterDelete = await api<{ project: { revision: number; title: string }; stages: unknown[]; import?: ImportSummary }>(base, `.openmontage.project?id=${firstProjectId}`)
    expect(firstAfterDelete.status).toBe(200)
    expect(firstAfterDelete.data.project).toMatchObject({ revision: 1, title: '导入草稿项目' })
    expect(firstAfterDelete.data.stages).toEqual([])
    expect(firstAfterDelete.data.import).toMatchObject({
      sourceStatus: 'deleted',
      sourceReferenceState: 'missing',
      snapshotRetained: true,
    })
    expect(firstAfterDelete.data.import?.warnings.join('\n')).toContain('已删除，保留导入时的合法快照')
    const deletedDetail = await api<ImportDetailResponse>(base, `.openmontage.project.import?id=${firstProjectId}`)
    expect(deletedDetail.status).toBe(200)
    expect(deletedDetail.data.snapshot.text.body).toBe('这是完全虚构的来源正文，用于导入契约端到端验收。')
    expect(deletedDetail.data.snapshot.license.licenseStatus).toBe('declared')
    expect(deletedDetail.data.sourceReference).toMatchObject({ state: 'missing', snapshotRetained: true })
    expect(deletedDetail.data.sourceReference.warnings.join('\n')).toContain('已删除，保留导入时的合法快照')

    const deletedRequireSource = await api<{ code: string }>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'import-e2e-deleted-require-source',
        retentionPolicy: 'require_source',
        source: makeSource({ id: 'article-require-source-001', status: 'deleted' }),
      }),
    })
    expect(deletedRequireSource.status).toBe(409)
    expect(deletedRequireSource.data.code).toBe('SOURCE_REFERENCE_MISSING')

    const deletedRetained = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'import-e2e-deleted-retain',
        retentionPolicy: 'retain_snapshot',
        source: makeSource({ id: 'article-deleted-retain-001', status: 'deleted' }),
      }),
    })
    expect(deletedRetained.status).toBe(201)
    expect(deletedRetained.data.paidCalls).toBe(false)
    expect(deletedRetained.data.import).toMatchObject({
      sourceStatus: 'deleted',
      sourceReferenceState: 'missing',
      snapshotRetained: true,
    })
    expect(deletedRetained.data.import.warnings.join('\n')).toContain('已删除，保留导入时的合法快照')
    const deletedRetainedDetail = await api<ImportDetailResponse>(base, `.openmontage.project.import?id=${deletedRetained.data.project.id}`)
    expect(deletedRetainedDetail.status).toBe(200)
    expect(deletedRetainedDetail.data.snapshot.text.body).toBe('这是完全虚构的来源正文，用于导入契约端到端验收。')
    expect(deletedRetainedDetail.data.sourceReference).toMatchObject({ state: 'missing', snapshotRetained: true })

    const missingAssetSource = makeSource({
      id: 'article-missing-asset-001',
      assets: [
        {
          ref: 'cover',
          assetId: missingAssetId,
          kind: 'image',
          name: '虚构缺失素材.png',
          mimeType: 'image/png',
          licenseStatus: 'declared',
          license: 'CC-BY-4.0',
          attribution: '匿名作者',
        },
        {
          ref: 'inline-no-local',
          kind: 'image',
          name: '仅快照保存的插图.png',
          licenseStatus: 'not_declared',
        },
      ],
    })
    const assetImport = await api<ImportResponse>(base, '.openmontage.project.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'import-e2e-missing-asset',
        source: missingAssetSource,
      }),
    })
    expect(assetImport.status).toBe(201)
    expect(assetImport.data.import).toMatchObject({
      sourceReferenceState: 'available',
      assetCount: 2,
      missingAssetCount: 0,
      warnings: [],
    })
    await softDeleteAsset(dataRoot, missingAssetId)
    const assetMissingProject = await api<{ project: { revision: number; title: string }; import?: ImportSummary }>(base, `.openmontage.project?id=${assetImport.data.project.id}`)
    expect(assetMissingProject.status).toBe(200)
    expect(assetMissingProject.data.project).toMatchObject({ revision: 1, title: '导入草稿项目' })
    expect(assetMissingProject.data.import).toMatchObject({
      sourceReferenceState: 'missing',
      snapshotRetained: true,
      assetCount: 2,
      missingAssetCount: 1,
    })
    expect(assetMissingProject.data.import?.warnings.join('\n')).toContain('素材引用缺失：cover')
    const assetMissingDetail = await api<ImportDetailResponse>(base, `.openmontage.project.import?id=${assetImport.data.project.id}`)
    expect(assetMissingDetail.status).toBe(200)
    expect(assetMissingDetail.data.paidCalls).toBe(false)
    expect(assetMissingDetail.data.snapshot.text.body).toBe('这是完全虚构的来源正文，用于导入契约端到端验收。')
    expect(assetMissingDetail.data.snapshot.license.license).toBe('CC-BY-4.0')
    expect(assetMissingDetail.data.snapshot.assets.map((asset) => asset.referenceState)).toEqual(['missing', 'snapshot_only'])
    expect(assetMissingDetail.data.sourceReference).toMatchObject({
      state: 'missing',
      snapshotRetained: true,
      missingAssetRefs: ['cover'],
    })
  }, 30_000)

  it('imports approved gzh articles into draft-only video projects with extraction, snapshots and no source mutation', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-gzh-import-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const coverAssetId = await seedAsset(dataRoot, '虚构封面.png')
    const inlineAssetId = await seedAsset(dataRoot, '虚构插图.png')
    const deletedAssetId = await seedAsset(dataRoot, '虚构已删除插图.png')
    await softDeleteAsset(dataRoot, deletedAssetId)
    const missingAssetId = randomUUID()
    const NOW = '2026-12-16T08:00:00.000Z'
    const sourceUrls = [
      'https://example.org/guides/garden-pruning',
      'https://example.org/guides/soil-moisture',
      'https://example.org/guides/season-plan',
      'https://example.org/guides/tool-care',
      'https://example.org/guides/compost-basics',
    ]
    const baseConfig: GzhProjectConfig = {
      topic: '虚构主题：社区花园的四季养护',
      sourceUrls: [],
      mode: 'simple',
      styleId: 'paipiange',
      generateImages: true,
      imageCount: 2,
      coverMode: 'first-image',
      extraRequirement: '',
      reviewMode: 'auto',
    }
    const passedQuality: GzhQualityReport = {
      ruleVersion: '1.0', passed: true, hardFails: 0, warnings: 0, checks: [], issues: [], checkedAt: NOW,
    }
    const approvedBlocks: ArticleBlock[] = [
      { id: 'h1', kind: 'h2', text: '春季修剪' },
      { id: 'p1', kind: 'p', text: '春季修剪可以减少养分消耗。园艺新手应先观察枝条状态，再决定修剪位置。' },
      { id: 'i1', kind: 'img', assetId: inlineAssetId, alt: '虚构插图：修剪工具', caption: '修剪工具' },
      { id: 'i2', kind: 'img', assetId: deletedAssetId, alt: '虚构已删除插图' },
      { id: 'i3', kind: 'img', assetId: missingAssetId, alt: '虚构缺失插图' },
      { id: 'h2', kind: 'h2', text: '浇水与季节计划' },
      { id: 'p2', kind: 'p', text: '表层土壤干燥后再浇水，按季节轮换养护任务。' },
      { id: 'i4', kind: 'img', src: 'https://example.org/images/plan.png', alt: '虚构外链图：季节计划' },
      { id: 'l1', kind: 'list', items: ['检查土壤湿度', '清洁并晾干工具'] },
      { id: 'q1', kind: 'quote', text: '干湿材料分层堆放。' },
      { id: 'c1', kind: 'code', text: 'const notNarration = true' },
      { id: 'h3', kind: 'h3', text: '常见提醒' },
      { id: 'p3', kind: 'callout', text: '所有植物每天都要浇水是错误说法，应观察土壤再决定。' },
      { id: 'i5', kind: 'img', alt: '虚构缺图：无地址' },
    ]
    const approvedMarkdown = '# 社区花园四季养护\n\n春季修剪可以减少养分消耗。\n\n表层土壤干燥后再浇水，按季节轮换养护任务。'
    const articlePayload = {
      title: '虚构文章：社区花园四季养护',
      digest: '虚构摘要：从修剪、浇水到工具保养的社区花园养护方法。',
      author: '匿名作者',
      markdown: approvedMarkdown,
      blocks: approvedBlocks,
      themeId: 'paipiange',
      ruleVersion: '1.0',
      humanized: true,
      wordCount: 126,
    }
    const ids: Record<string, string> = {}
    await seedGzhData(dataRoot, (gzh) => {
      const approved = gzh.createProject({
        title: '虚构文章：社区花园四季养护',
        mode: 'simple',
        config: { ...baseConfig, sourceUrls },
      })
      ids.approved = approved.id
      gzh.addSourceUrls(approved.id, sourceUrls)
      const storedSources = gzh.listSources(approved.id)
      expect(storedSources).toHaveLength(5)
      const sourceTitles = ['花木修剪指南', '土壤湿度记录', '四季养护计划', '园艺工具保养', '堆肥入门']
      const sourceExcerpts = ['春季修剪可减少养分消耗。', '表层土壤干燥后再浇水。', '按季节轮换养护任务。', '使用后清洁并晾干工具。', '干湿材料分层堆放。']
      storedSources.forEach((source, index) => {
        expect(gzh.updateSource(source.id, {
          title: `虚构来源：${sourceTitles[index]}`,
          siteName: '虚构园艺站',
          status: 'retrieved',
          excerpt: `虚构摘要：${sourceExcerpts[index]}`,
          publishedAt: index === 0 ? '2026-03-01' : null,
          license: index === 0 ? 'CC-BY-4.0' : null,
          error: null,
          retrievedAt: NOW,
        })).toBe(true)
      })
      const facts: GzhFact[] = [
        { id: 'fact-1', claim: '春季修剪可以减少养分消耗。', sourceIds: [storedSources[0].id], status: 'verified' },
        { id: 'fact-2', claim: '表层土壤干燥后再浇水。', sourceIds: [storedSources[1].id], status: 'verified' },
        { id: 'fact-3', claim: '按季节轮换养护任务。', sourceIds: [storedSources[2].id], status: 'verified' },
        { id: 'fact-4', claim: '未经核实的说法：所有植物每天都要浇水。', sourceIds: [storedSources[1].id], status: 'unverified' },
      ]
      gzh.replaceFacts(approved.id, facts)
      gzh.upsertRevision(approved.id, 1, articlePayload)
      gzh.saveQualityReport(approved.id, 1, passedQuality)
      gzh.updateProject(approved.id, {
        status: 'ready', currentStep: 'finalize', currentDetail: '', coverAssetId, wordCount: 126,
        errorCode: null, errorMessage: null,
      })

      const draft = gzh.createProject({ title: '未定稿草稿', mode: 'simple', config: baseConfig })
      ids.draft = draft.id

      const awaiting = gzh.createProject({ title: '待审核稿', mode: 'simple', config: baseConfig })
      ids.awaiting = awaiting.id
      gzh.upsertRevision(awaiting.id, 1, articlePayload)
      gzh.saveQualityReport(awaiting.id, 1, passedQuality)
      gzh.updateProject(awaiting.id, { status: 'awaiting_review', currentStep: 'finalize', coverAssetId, wordCount: 126 })

      const failed = gzh.createProject({ title: '质检未通过稿', mode: 'simple', config: baseConfig })
      ids.failed = failed.id
      gzh.upsertRevision(failed.id, 1, articlePayload)
      gzh.saveQualityReport(failed.id, 1, { ...passedQuality, passed: false, hardFails: 2 })
      gzh.updateProject(failed.id, { status: 'ready', currentStep: 'finalize', coverAssetId, wordCount: 126 })

      const noQuality = gzh.createProject({ title: '缺少质检稿', mode: 'simple', config: baseConfig })
      ids.noQuality = noQuality.id
      gzh.upsertRevision(noQuality.id, 1, articlePayload)
      gzh.updateProject(noQuality.id, { status: 'ready', currentStep: 'finalize', coverAssetId, wordCount: 126 })
    })

    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    interface GzhImportExtraction {
      version: string
      sourceProjectId: string
      sourceRevision: number
      articleTitle: string
      narration: Array<{ id: string; kind: string; text: string; estimatedDurationSec: number }>
      storyboard: Array<{ id: string; imageRefs: string[]; segmentIds: string[]; factIds: string[] }>
      images: Array<{ ref: string; assetState: string; assetId: string | null; externalUrl: string | null; mimeType: string | null; sha256: string | null; sizeBytes: number | null }>
      facts: Array<{ factId: string; verified: boolean; usedInSegmentIds: string[] }>
      sources: Array<{ sourceId: string; status: string }>
      warnings: string[]
      estimatedDurationSec: number
      paidCalls: boolean
    }
    interface GzhImportResponse {
      duplicate: boolean
      paidCalls: boolean
      project: {
        id: string
        title: string
        status: string
        revision: number
        sourceType?: string
        sourceId?: string
        sourceRevision?: number
        settings: {
          topic?: string
          language?: string
          durationSec?: number
          aspectRatio?: string
          fps?: number
          budget?: { currency?: string; capMinor?: number; requirePaidApproval?: boolean }
          researchSources?: unknown[]
        }
      }
      snapshot: {
        stages: unknown[]
        artifacts: unknown[]
        costs: unknown[]
        runs: unknown[]
        approvals: unknown[]
        activeRun: unknown
      }
      import: {
        projectId: string
        snapshotId: string
        sourceType: string
        sourceId: string
        sourceRevision: number
        snapshotHash: string
        importVersion: number
        retentionPolicy: string
        sourceStatus: string
        sourceReferenceState: string
        snapshotRetained: boolean
        assetCount: number
        missingAssetCount: number
        warnings: string[]
      }
      extraction: GzhImportExtraction
    }
    interface GzhImportDetailResponse {
      projectId: string
      importVersion: number
      retentionPolicy: string
      paidCalls: boolean
      snapshot: {
        title: string
        text: { title: string; summary: string; body: string; language: string | null }
        license: { licenseStatus: string; license: string | null; attribution: string | null; usageNotes: string | null }
        assets: Array<{ ref: string; assetId: string | null; referenceState: string; mimeType: string | null; sha256: string | null; sizeBytes: number | null }>
      }
      sourceReference: { state: string; snapshotRetained: boolean; missingAssetRefs: string[]; warnings: string[] }
      extraction: GzhImportExtraction
    }

    const importBody = {
      clientRequestId: 'gzh-import-e2e-first',
      gzhProjectId: ids.approved,
      pipeline: 'demo-pipeline',
      retentionPolicy: 'retain_snapshot',
    }
    const first = await api<GzhImportResponse>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(first.status).toBe(201)
    expect(first.data.duplicate).toBe(false)
    expect(first.data.paidCalls).toBe(false)
    expect(first.data.project).toMatchObject({
      title: '虚构文章：社区花园四季养护',
      status: 'draft',
      revision: 1,
      sourceType: 'gzh',
      sourceId: ids.approved,
      sourceRevision: 1,
      settings: {
        topic: '虚构文章：社区花园四季养护',
        language: 'zh-CN',
        durationSec: 36,
        aspectRatio: '9:16',
        fps: 30,
        budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      },
    })
    expect(first.data.project.settings.researchSources).toHaveLength(5)
    expect(first.data.snapshot.stages).toEqual([])
    expect(first.data.snapshot.artifacts).toEqual([])
    expect(first.data.snapshot.costs).toEqual([])
    expect(first.data.snapshot.runs).toEqual([])
    expect(first.data.snapshot.approvals).toEqual([])
    expect(first.data.snapshot.activeRun).toBeNull()
    expect(first.data.import).toMatchObject({
      sourceType: 'gzh',
      sourceId: ids.approved,
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      sourceStatus: 'available',
      sourceReferenceState: 'missing',
      snapshotRetained: true,
      assetCount: 5,
      missingAssetCount: 2,
    })
    expect(first.data.import.snapshotHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.data.import.warnings.join('\n')).toContain('来源许可未声明')
    expect(first.data.import.warnings.join('\n')).toContain('素材引用缺失')

    const extraction = first.data.extraction
    expect(extraction).toMatchObject({
      version: '1.0',
      sourceProjectId: ids.approved,
      sourceRevision: 1,
      articleTitle: '虚构文章：社区花园四季养护',
      paidCalls: false,
    })
    expect(extraction.narration.map((item) => item.kind)).toEqual(['p', 'p', 'list', 'quote', 'callout'])
    expect(extraction.narration.map((item) => item.text)).toEqual([
      '春季修剪可以减少养分消耗。园艺新手应先观察枝条状态，再决定修剪位置。',
      '表层土壤干燥后再浇水，按季节轮换养护任务。',
      '检查土壤湿度；清洁并晾干工具。',
      '干湿材料分层堆放。',
      '所有植物每天都要浇水是错误说法，应观察土壤再决定。',
    ])
    expect(extraction.storyboard.map((scene) => scene.id)).toEqual(['scene-1', 'scene-2', 'scene-3'])
    expect(extraction.storyboard[1].imageRefs).toEqual(['inline-4'])
    expect(extraction.storyboard[1].factIds).toEqual(expect.arrayContaining([
      `${ids.approved}:fact-2`,
      `${ids.approved}:fact-3`,
    ]))
    expect(extraction.images.map((image) => [image.ref, image.assetState])).toEqual([
      ['cover', 'present'],
      ['inline-1', 'present'],
      ['inline-2', 'missing'],
      ['inline-3', 'missing'],
      ['inline-4', 'snapshot_only'],
      ['inline-5', 'missing'],
    ])
    expect(extraction.images[0]).toMatchObject({ assetId: coverAssetId, mimeType: 'image/png', sizeBytes: 8 })
    expect(extraction.images[0].sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(extraction.images[1]).toMatchObject({ assetId: inlineAssetId, mimeType: 'image/png', sizeBytes: 8 })
    expect(extraction.images[3]).toMatchObject({ assetId: missingAssetId, mimeType: null, sizeBytes: null })
    expect(extraction.images[4]).toMatchObject({ assetId: null, externalUrl: 'https://example.org/images/plan.png' })
    expect(extraction.facts.map((fact) => [fact.factId, fact.verified])).toEqual([
      [`${ids.approved}:fact-1`, true],
      [`${ids.approved}:fact-2`, true],
      [`${ids.approved}:fact-3`, true],
      [`${ids.approved}:fact-4`, false],
    ])
    expect(extraction.sources).toHaveLength(5)
    expect(extraction.sources.every((source) => source.status === 'retrieved')).toBe(true)
    const extractionWarnings = extraction.warnings.join('\n')
    expect(extractionWarnings).toContain('配图素材引用缺失')
    expect(extractionWarnings).toContain('软删除')
    expect(extractionWarnings).toContain('第 5 张配图缺少本地素材与外链地址')
    expect(extractionWarnings).toContain('状态为 unverified')
    expect(extractionWarnings).toContain('并非真实用户调研结论')
    expect(extraction.estimatedDurationSec).toBeGreaterThan(0)
    const firstProjectId = first.data.project.id
    const firstSnapshotHash = first.data.import.snapshotHash

    const detail = await api<GzhImportDetailResponse>(base, `.openmontage.gzh.import?id=${firstProjectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data).toMatchObject({
      projectId: firstProjectId,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      paidCalls: false,
    })
    expect(detail.data.snapshot.title).toBe('虚构文章：社区花园四季养护')
    expect(detail.data.snapshot.text.language).toBe('zh-CN')
    expect(detail.data.snapshot.text.body).toContain('春季修剪可以减少养分消耗')
    expect(detail.data.snapshot.license.licenseStatus).toBe('not_declared')
    expect(detail.data.snapshot.assets.map((asset) => [asset.ref, asset.assetId, asset.referenceState])).toEqual([
      ['cover', coverAssetId, 'present'],
      ['inline-1', inlineAssetId, 'present'],
      ['inline-2', deletedAssetId, 'missing'],
      ['inline-3', missingAssetId, 'missing'],
      ['inline-4', null, 'snapshot_only'],
    ])
    expect(detail.data.snapshot.assets[0]).toMatchObject({ mimeType: 'image/png', sizeBytes: 8 })
    expect(detail.data.sourceReference).toMatchObject({
      state: 'missing',
      snapshotRetained: true,
      missingAssetRefs: ['inline-2', 'inline-3'],
    })
    expect(detail.data.extraction.articleTitle).toBe('虚构文章：社区花园四季养护')
    expect(detail.data.extraction.storyboard).toHaveLength(3)
    expect(detail.data.extraction.facts).toHaveLength(4)

    await seedGzhData(dataRoot, (gzh) => {
      const current = gzh.getProject(ids.approved)
      expect(current).toMatchObject({
        title: '虚构文章：社区花园四季养护',
        status: 'ready',
        currentRevision: 1,
        coverAssetId,
        wordCount: 126,
      })
      const revision = gzh.getRevision(ids.approved, 1)
      expect(revision?.title).toBe(articlePayload.title)
      expect(revision?.markdown).toBe(approvedMarkdown)
      expect(revision?.blocks).toEqual(approvedBlocks)
      expect(gzh.listSources(ids.approved)).toHaveLength(5)
      expect(gzh.listFacts(ids.approved)).toHaveLength(4)
      expect(gzh.listWechatSyncs(ids.approved)).toEqual([])
      expect(gzh.listRevisions(ids.approved)).toHaveLength(1)
    })

    const replay = await api<GzhImportResponse>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(firstProjectId)
    expect(replay.data.import.importVersion).toBe(1)

    const conflictingKey = await api<{ code: string }>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '同 key 不同载荷' }),
    })
    expect(conflictingKey.status).toBe(409)
    expect(conflictingKey.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const duplicateVersion = await api<{ code: string; details?: { existingProjectId?: string; existingImportVersion?: number } }>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'gzh-import-e2e-second-request' }),
    })
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateVersion.data.details).toMatchObject({
      existingProjectId: firstProjectId,
      existingImportVersion: 1,
    })

    const explicitVersion = await api<GzhImportResponse>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'gzh-import-e2e-new-version', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.duplicate).toBe(false)
    expect(explicitVersion.data.project.id).not.toBe(firstProjectId)
    expect(explicitVersion.data.import).toMatchObject({
      sourceRevision: 1,
      importVersion: 2,
      snapshotHash: firstSnapshotHash,
    })

    const missing = await api<{ code: string; error: string }>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'gzh-import-e2e-missing', gzhProjectId: randomUUID() }),
    })
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('GZH_PROJECT_NOT_FOUND')
    expect(missing.data.error).toContain('不存在')

    const unapprovedCases: Array<[string, string, string]> = [
      [ids.draft, 'missing_article', '尚未定稿'],
      [ids.awaiting, 'not_ready', '尚未审核通过'],
      [ids.noQuality, 'missing_quality', '缺少质检报告'],
      [ids.failed, 'quality_not_passed', '质检未通过'],
    ]
    for (const [gzhProjectId, reason, message] of unapprovedCases) {
      const rejected = await api<{ code: string; error: string; details?: { reason?: string } }>(base, '.openmontage.gzh.import', {
        method: 'POST',
        body: JSON.stringify({
          ...importBody,
          clientRequestId: `gzh-import-e2e-unapproved-${reason}`,
          gzhProjectId,
        }),
      })
      expect(rejected.status, reason).toBe(409)
      expect(rejected.data.code, reason).toBe('GZH_ARTICLE_NOT_APPROVED')
      expect(rejected.data.error, reason).toContain(message)
      expect(rejected.data.details?.reason, reason).toBe(reason)
    }

    const invalidCases: Array<[Record<string, unknown>, string]> = [
      [{ ...importBody, clientRequestId: 'gzh-import-e2e-no-id', gzhProjectId: undefined }, 'gzhProjectId'],
      [{ ...importBody, clientRequestId: 'gzh-import-e2e-secret', apiKey: 'should-not-pass' }, ''],
      [{ ...importBody, clientRequestId: 'gzh-import-e2e-pipeline', pipeline: 'missing-pipeline' }, '流水线'],
      [{ ...importBody, clientRequestId: 'gzh-import-e2e-new-version-type', newVersion: 'yes' }, 'newVersion'],
      [{ ...importBody, clientRequestId: 'gzh-import-e2e-unknown', extraField: true }, ''],
    ]
    for (const [body, message] of invalidCases) {
      const rejected = await api<{ code: string; error: string }>(base, '.openmontage.gzh.import', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      expect(rejected.status, JSON.stringify(body)).toBe(422)
      expect(rejected.data.code, JSON.stringify(body)).toBe('VALIDATION_ERROR')
      if (message) expect(rejected.data.error, JSON.stringify(body)).toContain(message)
    }

    await seedGzhData(dataRoot, (gzh) => {
      expect(gzh.bumpRevision(ids.approved)).toBe(2)
      gzh.upsertRevision(ids.approved, 2, {
        ...articlePayload,
        title: '虚构文章：社区花园四季养护（修订版）',
        markdown: `${approvedMarkdown}\n\n修订版补充：夏季遮阴可降低蒸腾。`,
        blocks: [
          ...approvedBlocks,
          { id: 'p4', kind: 'p', text: '修订版补充：夏季遮阴可降低蒸腾。' },
        ],
        wordCount: 140,
      })
      gzh.saveQualityReport(ids.approved, 2, passedQuality)
    })
    const nextRevision = await api<GzhImportResponse>(base, '.openmontage.gzh.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'gzh-import-e2e-revision-2' }),
    })
    expect(nextRevision.status).toBe(201)
    expect(nextRevision.data.project.id).not.toBe(firstProjectId)
    expect(nextRevision.data.project.sourceRevision).toBe(2)
    expect(nextRevision.data.import).toMatchObject({
      sourceRevision: 2,
      importVersion: 3,
      sourceStatus: 'available',
    })
    expect(nextRevision.data.import.snapshotHash).not.toBe(firstSnapshotHash)
    expect(nextRevision.data.extraction.narration.map((item) => item.text)).toContain('修订版补充：夏季遮阴可降低蒸腾。')

    const preservedDetail = await api<GzhImportDetailResponse>(base, `.openmontage.gzh.import?id=${firstProjectId}`)
    expect(preservedDetail.status).toBe(200)
    expect(preservedDetail.data.importVersion).toBe(1)
    expect(preservedDetail.data.extraction.articleTitle).toBe('虚构文章：社区花园四季养护')
    expect(preservedDetail.data.extraction.sourceRevision).toBe(1)
    expect(preservedDetail.data.snapshot.text.body).not.toContain('夏季遮阴')

    await seedGzhData(dataRoot, (gzh) => {
      expect(gzh.listWechatSyncs(ids.approved)).toEqual([])
      expect(gzh.getProject(ids.approved)?.status).toBe('ready')
    })

    const regular = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regular-project-for-gzh-import-check', title: '普通草稿', pipeline: 'demo-pipeline' }),
    })
    expect(regular.status).toBe(201)
    const nonImportDetail = await api<{ code: string }>(base, `.openmontage.gzh.import?id=${regular.data.project.id}`)
    expect(nonImportDetail.status).toBe(404)
    expect(nonImportDetail.data.code).toBe('PROJECT_IMPORT_NOT_FOUND')
  }, 30_000)

  it('executes run, approve, reject, pause, resume, cancel, retry and cost reconciliation through authenticated routes', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-actions-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const ids = {} as Record<string, string>
    await seedData(dataRoot, (repo) => {
      const runnable = repo.createProject(baseProject({ title: '可执行项目' }))
      repo.ensureStage(runnable.id, 'script', 1)
      ids.runnable = runnable.id

      const approvable = repo.createProject(baseProject({
        title: '待审批项目',
        status: 'awaiting_approval',
        settings: { budget: { currency: 'CNY', capMinor: 1000, requirePaidApproval: true } },
      }))
      repo.ensureStage(approvable.id, 'script', 1)
      repo.transitionStage({
        projectId: approvable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'pending',
        checkpointRef: 'checkpoints/script.json',
        checkpointHash: 'a'.repeat(64),
        event: { eventType: 'stage.awaiting_approval', payload: { stageKey: 'script' } },
      })
      ids.approvable = approvable.id

      const rejectable = repo.createProject(baseProject({ title: '待驳回项目', status: 'awaiting_approval' }))
      repo.ensureStage(rejectable.id, 'script', 1)
      repo.transitionStage({
        projectId: rejectable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'pending',
        checkpointHash: 'b'.repeat(64),
      })
      ids.rejectable = rejectable.id

      const budgetExceeded = repo.createProject(baseProject({
        title: '超预算项目',
        status: 'awaiting_approval',
        settings: { budget: { currency: 'CNY', capMinor: 50, requirePaidApproval: true } },
      }))
      repo.ensureStage(budgetExceeded.id, 'script', 1)
      repo.transitionStage({
        projectId: budgetExceeded.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'pending',
        checkpointHash: 'c'.repeat(64),
      })
      repo.reserveCost({
        projectId: budgetExceeded.id,
        operationId: 'budget-op-1',
        provider: 'fake-provider',
        currency: 'CNY',
        estimatedMinor: 100,
        reservedMinor: 100,
      })
      ids.budgetExceeded = budgetExceeded.id

      const pausable = repo.createProject(baseProject({ title: '可暂停项目', status: 'queued' }))
      repo.ensureStage(pausable.id, 'script', 1)
      ids.pausable = pausable.id

      const resumable = repo.createProject(baseProject({ title: '可恢复项目', status: 'paused' }))
      repo.ensureStage(resumable.id, 'script', 1)
      repo.transitionStage({
        projectId: resumable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'paused',
        fromStatus: 'pending',
      })
      ids.resumable = resumable.id

      const cancellable = repo.createProject(baseProject({ title: '可取消项目', status: 'paused' }))
      repo.ensureStage(cancellable.id, 'script', 1)
      repo.reserveCost({
        projectId: cancellable.id,
        operationId: 'cancel-op-reserved',
        provider: 'fake-provider',
        currency: 'CNY',
        estimatedMinor: 120,
        reservedMinor: 120,
      })
      repo.reserveCost({
        projectId: cancellable.id,
        operationId: 'cancel-op-submitted',
        provider: 'fake-provider',
        currency: 'CNY',
        estimatedMinor: 80,
        reservedMinor: 80,
      })
      repo.markCostSubmitted('cancel-op-submitted', 'remote-job-1')
      ids.cancellable = cancellable.id

      const retryable = repo.createProject(baseProject({ title: '可重试项目', status: 'failed' }))
      repo.ensureStage(retryable.id, 'script', 1)
      repo.transitionStage({
        projectId: retryable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'failed',
        fromStatus: 'pending',
        errorCode: 'AGENT_UNAVAILABLE',
      })
      ids.retryable = retryable.id

      const succeeded = repo.createProject(baseProject({ title: '已完成项目', status: 'succeeded' }))
      ids.succeeded = succeeded.id
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot, openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace, openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe })
    const base = await startHarnessServer(harness.routes)

    const runBody = { clientRequestId: 'run-1', expectedRevision: 1 }
    const run = await api<{ duplicate: boolean; taskId: string; stageKey: string; snapshot: { project: { status: string; revision: number } } }>(base, `.openmontage.project.run?id=${ids.runnable}`, {
      method: 'POST',
      body: JSON.stringify(runBody),
    })
    expect(run.status).toBe(202)
    expect(run.data.duplicate).toBe(false)
    expect(run.data.taskId).toBeTruthy()
    expect(run.data.stageKey).toBe('script')
    expect(run.data.snapshot.project).toMatchObject({ status: 'queued', revision: 2 })
    const runDuplicate = await api<{ duplicate: boolean; taskId: string }>(base, `.openmontage.project.run?id=${ids.runnable}`, {
      method: 'POST',
      body: JSON.stringify(runBody),
    })
    expect(runDuplicate.status).toBe(202)
    expect(runDuplicate.data.duplicate).toBe(true)
    expect(runDuplicate.data.taskId).toBe(run.data.taskId)
    const runStale = await api<{ code: string }>(base, `.openmontage.project.run?id=${ids.runnable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'run-stale', expectedRevision: 1 }),
    })
    expect(runStale.status).toBe(409)
    expect(runStale.data.code).toBe('REVISION_CONFLICT')

    const approveBody = { clientRequestId: 'approve-1', expectedRevision: 1, stageKey: 'script', stageRevision: 1, comment: '批准执行' }
    const approved = await api<{
      duplicate: boolean
      approval: { decision: string; artifactHash: string; budgetHash: string }
      snapshot: { project: { status: string; revision: number }; stages: Array<{ status: string }> }
    }>(base, `.openmontage.project.approve?id=${ids.approvable}`, {
      method: 'POST',
      body: JSON.stringify(approveBody),
    })
    expect(approved.status).toBe(200)
    expect(approved.data.duplicate).toBe(false)
    expect(approved.data.approval.decision).toBe('approved')
    expect(approved.data.approval.artifactHash).toBe('a'.repeat(64))
    expect(approved.data.approval.budgetHash).toHaveLength(64)
    expect(approved.data.snapshot.project).toMatchObject({ status: 'queued', revision: 2 })
    expect(approved.data.snapshot.stages[0].status).toBe('approved')
    const approveDuplicate = await api<{ duplicate: boolean; approval: { decision: string } }>(base, `.openmontage.project.approve?id=${ids.approvable}`, {
      method: 'POST',
      body: JSON.stringify(approveBody),
    })
    expect(approveDuplicate.status).toBe(200)
    expect(approveDuplicate.data.duplicate).toBe(true)
    expect(approveDuplicate.data.approval.decision).toBe('approved')
    const approveAgain = await api<{ code: string }>(base, `.openmontage.project.approve?id=${ids.approvable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'approve-2', expectedRevision: 2, stageKey: 'script', stageRevision: 1 }),
    })
    expect(approveAgain.status).toBe(409)
    expect(approveAgain.data.code).toBe('INVALID_STATE')

    const rejectMissingComment = await api<{ code: string }>(base, `.openmontage.project.reject?id=${ids.rejectable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reject-invalid', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
    })
    expect(rejectMissingComment.status).toBe(422)
    expect(rejectMissingComment.data.code).toBe('VALIDATION_ERROR')
    const rejected = await api<{
      approval: { decision: string; comment: string }
      snapshot: { project: { status: string; revision: number }; stages: Array<{ status: string }> }
    }>(base, `.openmontage.project.reject?id=${ids.rejectable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reject-1', expectedRevision: 1, stageKey: 'script', stageRevision: 1, comment: '需要修改脚本', actor: 'reviewer' }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval).toMatchObject({ decision: 'rejected', comment: '需要修改脚本' })
    expect(rejected.data.snapshot.project).toMatchObject({ status: 'draft', revision: 2 })
    expect(rejected.data.snapshot.stages[0].status).toBe('pending')

    const budgetExceeded = await api<{ code: string }>(base, `.openmontage.project.approve?id=${ids.budgetExceeded}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'approve-budget', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
    })
    expect(budgetExceeded.status).toBe(409)
    expect(budgetExceeded.data.code).toBe('BUDGET_EXCEEDED')

    const paused = await api<{ duplicate: boolean; requested: boolean; taskId: string | null; snapshot: { project: { status: string; revision: number } } }>(base, `.openmontage.project.pause?id=${ids.pausable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'pause-1', expectedRevision: 1, reason: '稍后继续' }),
    })
    expect(paused.status).toBe(200)
    expect(paused.data).toMatchObject({ duplicate: false, requested: true, taskId: null })
    expect(paused.data.snapshot.project).toMatchObject({ status: 'paused', revision: 2 })
    const pauseDuplicate = await api<{ duplicate: boolean; requested: boolean }>(base, `.openmontage.project.pause?id=${ids.pausable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'pause-1', expectedRevision: 1, reason: '稍后继续' }),
    })
    expect(pauseDuplicate.status).toBe(200)
    expect(pauseDuplicate.data).toMatchObject({ duplicate: true, requested: true })

    const resumed = await api<{ duplicate: boolean; resumed: boolean; taskId: string }>(base, `.openmontage.project.resume?id=${ids.resumable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'resume-1', expectedRevision: 1 }),
    })
    expect(resumed.status).toBe(202)
    expect(resumed.data).toMatchObject({ duplicate: false, resumed: true })
    expect(resumed.data.taskId).toBeTruthy()
    const resumeDuplicate = await api<{ duplicate: boolean; resumed: boolean; taskId: string }>(base, `.openmontage.project.resume?id=${ids.resumable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'resume-1', expectedRevision: 1 }),
    })
    expect(resumeDuplicate.status).toBe(202)
    expect(resumeDuplicate.data).toMatchObject({ duplicate: true, resumed: true, taskId: resumed.data.taskId })

    const cancelled = await api<{
      duplicate: boolean
      cancelled: boolean
      costReconciliation: { cancelled: number; unknown: number; needsReconciliation: boolean }
      snapshot: { project: { status: string; revision: number }; costs: Array<{ operationId: string; status: string }> }
    }>(base, `.openmontage.project.cancel?id=${ids.cancellable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cancel-1', expectedRevision: 1, reason: '取消测试' }),
    })
    expect(cancelled.status).toBe(200)
    expect(cancelled.data.duplicate).toBe(false)
    expect(cancelled.data.cancelled).toBe(true)
    expect(cancelled.data.costReconciliation).toEqual({ cancelled: 1, unknown: 1, needsReconciliation: true })
    expect(cancelled.data.snapshot.project).toMatchObject({ status: 'cancelled', revision: 2 })
    const costStatuses = Object.fromEntries(cancelled.data.snapshot.costs.map((cost) => [cost.operationId, cost.status]))
    expect(costStatuses).toEqual({ 'cancel-op-reserved': 'cancelled', 'cancel-op-submitted': 'unknown' })
    const cancelDuplicate = await api<{ duplicate: boolean; cancelled: boolean }>(base, `.openmontage.project.cancel?id=${ids.cancellable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cancel-1', expectedRevision: 1, reason: '取消测试' }),
    })
    expect(cancelDuplicate.status).toBe(200)
    expect(cancelDuplicate.data).toMatchObject({ duplicate: true, cancelled: true })
    const cancelSucceeded = await api<{ code: string }>(base, `.openmontage.project.cancel?id=${ids.succeeded}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cancel-succeeded', expectedRevision: 1 }),
    })
    expect(cancelSucceeded.status).toBe(409)
    expect(cancelSucceeded.data.code).toBe('INVALID_STATE')

    const retryMissingTarget = await api<{ code: string }>(base, `.openmontage.project.retry?id=${ids.retryable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'retry-missing', expectedRevision: 1 }),
    })
    expect(retryMissingTarget.status).toBe(422)
    expect(retryMissingTarget.data.code).toBe('VALIDATION_ERROR')
    const retryMissingArtifact = await api<{ code: string }>(base, `.openmontage.project.retry?id=${ids.retryable}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'retry-artifact', expectedRevision: 1, artifactId: 'missing-artifact' }),
    })
    expect(retryMissingArtifact.status).toBe(404)
    expect(retryMissingArtifact.data.code).toBe('ARTIFACT_NOT_FOUND')
    const retryAwaiting = await api<{ code: string }>(base, `.openmontage.project.retry?id=${ids.budgetExceeded}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'retry-awaiting', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
    })
    expect(retryAwaiting.status).toBe(409)
    expect(retryAwaiting.data.code).toBe('APPROVAL_REQUIRED')

    const retryBody = { clientRequestId: 'retry-1', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }
    const retried = await api<{ duplicate: boolean; taskId: string; stageKey: string; artifactId: string | null }>(base, `.openmontage.project.retry?id=${ids.retryable}`, {
      method: 'POST',
      body: JSON.stringify(retryBody),
    })
    expect(retried.status).toBe(202)
    expect(retried.data).toMatchObject({ duplicate: false, stageKey: 'script', artifactId: null })
    expect(retried.data.taskId).toBeTruthy()
    const retryDuplicate = await api<{ duplicate: boolean; taskId: string }>(base, `.openmontage.project.retry?id=${ids.retryable}`, {
      method: 'POST',
      body: JSON.stringify(retryBody),
    })
    expect(retryDuplicate.status).toBe(202)
    expect(retryDuplicate.status).toBe(202)
    expect(retryDuplicate.data).toMatchObject({ duplicate: true, taskId: retried.data.taskId })
  }, 30_000)

  it('exposes exact integer cost summary and blocks over-budget, unknown, submitted remote and unreconciled projects through authenticated routes', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-cost-protection-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const ids = {} as Record<string, string>
    await seedData(dataRoot, (repo) => {
      const summary = repo.createProject(baseProject({
        title: '费用汇总项目',
        settings: { budget: { currency: 'USD', capMinor: 900, requirePaidApproval: true } },
      }))
      repo.reserveCost({ projectId: summary.id, operationId: 'summary-success', provider: 'muse', currency: 'USD', estimatedMinor: 600, reservedMinor: 600 })
      repo.settleCost('summary-success', { status: 'succeeded', actualMinor: 550 })
      repo.reserveCost({ projectId: summary.id, operationId: 'summary-reserved', provider: 'local-tts', currency: 'USD', estimatedMinor: 150, reservedMinor: 150 })
      repo.reserveCost({ projectId: summary.id, operationId: 'summary-unknown', provider: 'remote-video', currency: 'USD', estimatedMinor: 300, reservedMinor: 300 })
      repo.settleCost('summary-unknown', { status: 'unknown' })
      repo.reserveCost({ projectId: summary.id, operationId: 'summary-failed', provider: 'local-tts', currency: 'USD', estimatedMinor: 100, reservedMinor: 100 })
      repo.settleCost('summary-failed', { status: 'failed', actualMinor: 0 })
      ids.summary = summary.id

      const makeBlocked = (name: string, status: 'draft' | 'awaiting_approval' | 'paused' | 'failed') => {
        const blocked = repo.createProject(baseProject({
          title: `费用保护-${name}`,
          status,
          settings: { budget: { currency: 'USD', capMinor: 500, requirePaidApproval: true } },
        }))
        repo.ensureStage(blocked.id, 'script', 1)
        if (status === 'awaiting_approval' || status === 'paused' || status === 'failed') {
          repo.transitionStage({
            projectId: blocked.id,
            stageKey: 'script',
            stageRevision: 1,
            status,
            fromStatus: 'pending',
            checkpointHash: 'd'.repeat(64),
            errorCode: status === 'failed' ? 'AGENT_UNAVAILABLE' : null,
          })
        }
        repo.reserveCost({ projectId: blocked.id, operationId: `${name}-done`, provider: 'muse', currency: 'USD', estimatedMinor: 450, reservedMinor: 450 })
        repo.settleCost(`${name}-done`, { status: 'succeeded', actualMinor: 450 })
        repo.reserveCost({ projectId: blocked.id, operationId: `${name}-active`, provider: 'muse', currency: 'USD', estimatedMinor: 100, reservedMinor: 100 })
        ids[name] = blocked.id
      }
      makeBlocked('overDraft', 'draft')
      makeBlocked('overApprove', 'awaiting_approval')
      makeBlocked('overResume', 'paused')
      makeBlocked('overRetry', 'failed')

      const unknown = repo.createProject(baseProject({ title: '未知费用项目' }))
      repo.ensureStage(unknown.id, 'script', 1)
      repo.reserveCost({ projectId: unknown.id, operationId: 'unknown-op', provider: 'remote-video', currency: 'USD', estimatedMinor: 120, reservedMinor: 120 })
      repo.settleCost('unknown-op', { status: 'unknown' })
      ids.unknown = unknown.id

      const submitted = repo.createProject(baseProject({ title: '已提交远端未对账项目' }))
      repo.ensureStage(submitted.id, 'script', 1)
      repo.reserveCost({ projectId: submitted.id, operationId: 'submitted-op', provider: 'remote-video', currency: 'USD', estimatedMinor: 80, reservedMinor: 80 })
      repo.markCostSubmitted('submitted-op', 'remote-job-42')
      ids.submitted = submitted.id

      const needsReconciliation = repo.createProject(baseProject({ title: '待对账状态项目', status: 'needs_reconciliation' }))
      repo.ensureStage(needsReconciliation.id, 'script', 1)
      ids.needsReconciliation = needsReconciliation.id

      const pausedWithDuplicate = repo.createProject(baseProject({ title: '重复付费保护项目', status: 'paused' }))
      repo.ensureStage(pausedWithDuplicate.id, 'script', 1)
      repo.transitionStage({
        projectId: pausedWithDuplicate.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'paused',
        fromStatus: 'pending',
      })
      repo.reserveCost({ projectId: pausedWithDuplicate.id, operationId: 'dup-op', provider: 'muse', currency: 'USD', estimatedMinor: 200, reservedMinor: 200 })
      repo.settleCost('dup-op', { status: 'succeeded', actualMinor: 180 })
      expect(() => repo.reserveCost({
        projectId: pausedWithDuplicate.id,
        operationId: 'dup-op',
        provider: 'muse',
        currency: 'USD',
        estimatedMinor: 200,
        reservedMinor: 200,
      })).toThrowError()
      ids.duplicate = pausedWithDuplicate.id
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot, openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace, openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe })
    const base = await startHarnessServer(harness.routes)

    const detail = await api<{
      costSummary: {
        budget: { currency: string; capMinor: number; requirePaidApproval: boolean } | null
        currencies: Array<{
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
          unknownCount: number
          duplicateRetryBlockedCount: number
          providers: Array<{ provider: string; committedMinor: number; estimatedMinor: number }>
        }>
        operations: Array<{ operationId: string; status: string; remoteUnreconciled: boolean; duplicateRetryBlocked: boolean; retryableAfterFailure: boolean }>
        protections: { blocked: boolean; issues: Array<{ code: string; severity: string }> }
      }
    }>(base, `.openmontage.project?id=${ids.summary}`)
    expect(detail.status).toBe(200)
    expect(detail.data.costSummary.budget).toEqual({ currency: 'USD', capMinor: 900, requirePaidApproval: true })
    expect(detail.data.costSummary.currencies[0]).toMatchObject({
      currency: 'USD',
      estimatedMinor: 1050,
      reservedMinor: 150,
      confirmedMinor: 550,
      unknownMinor: 300,
      committedMinor: 1000,
      budgetCapMinor: 900,
      remainingMinor: 0,
      overByMinor: 100,
      overBudget: true,
      unknownCount: 1,
    })
    expect(detail.data.costSummary.currencies[0].providers.map((item) => `${item.provider}:${item.committedMinor}`))
      .toEqual(['local-tts:150', 'muse:550', 'remote-video:300'])
    const failedOp = detail.data.costSummary.operations.find((item) => item.operationId === 'summary-failed')
    expect(failedOp).toMatchObject({ status: 'failed', duplicateRetryBlocked: false, retryableAfterFailure: true })
    const codes = detail.data.costSummary.protections.issues.map((issue) => `${issue.code}:${issue.severity}`)
    expect(codes).toEqual(expect.arrayContaining([
      'BUDGET_EXCEEDED:block',
      'COST_RECONCILIATION_REQUIRED:block',
      'REMOTE_UNRECONCILED:block',
      'COST_DUPLICATE_RETRY:warning',
    ]))
    expect(detail.data.costSummary.protections.blocked).toBe(true)

    const overDraft = await api<{ code: string; details: { committedMinor: number; requestedMinor: number; capMinor: number; overByMinor: number; currency: string } }>(base, `.openmontage.project.run?id=${ids.overDraft}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-over-draft', expectedRevision: 1 }),
    })
    expect(overDraft.status).toBe(409)
    expect(overDraft.data.code).toBe('BUDGET_EXCEEDED')
    expect(overDraft.data.details).toMatchObject({
      currency: 'USD',
      committedMinor: 550,
      requestedMinor: 0,
      capMinor: 500,
      overByMinor: 50,
    })

    const overApprove = await api<{ code: string; details: { committedMinor: number; capMinor: number } }>(base, `.openmontage.project.approve?id=${ids.overApprove}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-over-approve', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
    })
    expect(overApprove.status).toBe(409)
    expect(overApprove.data.code).toBe('BUDGET_EXCEEDED')
    expect(overApprove.data.details).toMatchObject({ committedMinor: 550, capMinor: 500 })

    const overResume = await api<{ code: string }>(base, `.openmontage.project.resume?id=${ids.overResume}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-over-resume', expectedRevision: 1 }),
    })
    expect(overResume.status).toBe(409)
    expect(overResume.data.code).toBe('BUDGET_EXCEEDED')

    const overRetry = await api<{ code: string }>(base, `.openmontage.project.retry?id=${ids.overRetry}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-over-retry', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
    })
    expect(overRetry.status).toBe(409)
    expect(overRetry.data.code).toBe('BUDGET_EXCEEDED')

    const unknownRun = await api<{ code: string; details: { operationIds: string[]; unknownMinorByCurrency: Record<string, number> } }>(base, `.openmontage.project.run?id=${ids.unknown}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-unknown-run', expectedRevision: 1 }),
    })
    expect(unknownRun.status).toBe(409)
    expect(unknownRun.data.code).toBe('COST_RECONCILIATION_REQUIRED')
    expect(unknownRun.data.details).toMatchObject({
      operationIds: ['unknown-op'],
      unknownMinorByCurrency: { USD: 120 },
    })

    const submittedRun = await api<{ code: string; details: { operationIds: string[]; statuses: Array<{ operationId: string; status: string }> } }>(base, `.openmontage.project.run?id=${ids.submitted}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-submitted-run', expectedRevision: 1 }),
    })
    expect(submittedRun.status).toBe(409)
    expect(submittedRun.data.code).toBe('COST_RECONCILIATION_REQUIRED')
    expect(submittedRun.data.details).toMatchObject({
      operationIds: ['submitted-op'],
      statuses: [{ operationId: 'submitted-op', status: 'submitted' }],
    })

    const submittedDetail = await api<{
      costSummary: {
        operations: Array<{ operationId: string; remoteUnreconciled: boolean; active: boolean }>
        protections: { blocked: boolean; issues: Array<{ code: string }> }
      }
    }>(base, `.openmontage.project?id=${ids.submitted}`)
    expect(submittedDetail.data.costSummary.operations[0]).toMatchObject({ operationId: 'submitted-op', remoteUnreconciled: true, active: true })
    expect(submittedDetail.data.costSummary.protections.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      'COST_RECONCILIATION_REQUIRED',
      'REMOTE_UNRECONCILED',
    ]))
    expect(submittedDetail.data.costSummary.protections.blocked).toBe(true)

    const needsReconciliationRun = await api<{ code: string; details: { projectStatus: string } }>(base, `.openmontage.project.run?id=${ids.needsReconciliation}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'cost-needs-recon', expectedRevision: 1 }),
    })
    expect(needsReconciliationRun.status).toBe(409)
    expect(needsReconciliationRun.data.code).toBe('COST_RECONCILIATION_REQUIRED')
    expect(needsReconciliationRun.data.details.projectStatus).toBe('needs_reconciliation')

    const duplicateDetail = await api<{
      costSummary: {
        operations: Array<{ operationId: string; duplicateRetryBlocked: boolean }>
        protections: { issues: Array<{ code: string }> }
      }
    }>(base, `.openmontage.project?id=${ids.duplicate}`)
    expect(duplicateDetail.data.costSummary.operations[0]).toMatchObject({ operationId: 'dup-op', duplicateRetryBlocked: true })
    expect(duplicateDetail.data.costSummary.protections.issues.map((issue) => issue.code)).toContain('COST_DUPLICATE_RETRY')
  }, 30_000)

  it('reconciles unknown and submitted costs through the authenticated route idempotently and restores project state', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-reconcile-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    let unknownId = ''
    let submittedId = ''
    await seedData(dataRoot, (repo) => {
      const unknown = repo.createProject(baseProject({ title: '待对账未知费用项目', status: 'needs_reconciliation' }))
      repo.ensureStage(unknown.id, 'script', 1)
      repo.reserveCost({ projectId: unknown.id, operationId: 'op-unknown', provider: 'remote-video', currency: 'USD', estimatedMinor: 100, reservedMinor: 100 })
      repo.settleCost('op-unknown', { status: 'unknown', remoteJobId: 'remote-job-unknown' })
      unknownId = unknown.id

      const submitted = repo.createProject(baseProject({ title: '待对账已提交项目', status: 'needs_reconciliation' }))
      repo.ensureStage(submitted.id, 'script', 1)
      repo.reserveCost({ projectId: submitted.id, operationId: 'op-submitted', provider: 'remote-image', currency: 'USD', estimatedMinor: 60, reservedMinor: 60 })
      repo.markCostSubmitted('op-submitted', 'remote-job-submitted')
      submittedId = submitted.id
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const invalid = await api<{ code: string }>(base, `.openmontage.project.cost.reconcile?id=${unknownId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'rec-invalid', expectedRevision: 1, operationId: 'op-unknown', actualMinor: -1 }),
    })
    expect(invalid.status).toBe(422)
    expect(invalid.data.code).toBe('VALIDATION_ERROR')

    const missing = await api<{ code: string }>(base, `.openmontage.project.cost.reconcile?id=${unknownId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'rec-missing', expectedRevision: 1, operationId: 'missing-op', actualMinor: 10 }),
    })
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('COST_NOT_FOUND')

    const foreign = await api<{ code: string }>(base, `.openmontage.project.cost.reconcile?id=${submittedId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'rec-foreign', expectedRevision: 1, operationId: 'op-unknown', actualMinor: 10 }),
    })
    expect(foreign.status).toBe(404)
    expect(foreign.data.code).toBe('COST_NOT_FOUND')

    const reconcileBody = {
      clientRequestId: 'rec-unknown-1',
      expectedRevision: 1,
      operationId: 'op-unknown',
      actualMinor: 70,
      remoteJobId: 'remote-job-reconciled',
      note: '人工核对账单',
    }
    const reconciled = await api<{
      reconciled: boolean
      duplicate: boolean
      operationId: string
      remainingUnreconciled: number
      projectStatus: string
      cost: { status: string; actualMinor: number; remoteJobId: string | null }
      snapshot: { project: { status: string; revision: number }; costs: Array<{ operationId: string; status: string; actualMinor: number }> }
    }>(base, `.openmontage.project.cost.reconcile?id=${unknownId}`, {
      method: 'POST',
      body: JSON.stringify(reconcileBody),
    })
    expect(reconciled.status).toBe(200)
    expect(reconciled.data).toMatchObject({
      reconciled: true,
      duplicate: false,
      operationId: 'op-unknown',
      remainingUnreconciled: 0,
      projectStatus: 'paused',
      cost: { status: 'reconciled', actualMinor: 70, remoteJobId: 'remote-job-reconciled' },
    })
    expect(reconciled.data.snapshot.project.status).toBe('paused')
    expect(reconciled.data.snapshot.project.revision).toBeGreaterThan(1)
    expect(reconciled.data.snapshot.costs.find((cost) => cost.operationId === 'op-unknown')).toMatchObject({
      status: 'reconciled',
      actualMinor: 70,
    })
    const reconciledRevision = reconciled.data.snapshot.project.revision

    const duplicate = await api<typeof reconciled.data>(base, `.openmontage.project.cost.reconcile?id=${unknownId}`, {
      method: 'POST',
      body: JSON.stringify(reconcileBody),
    })
    expect(duplicate.status).toBe(200)
    expect(duplicate.data).toMatchObject({ duplicate: true, reconciled: true, remainingUnreconciled: 0, projectStatus: 'paused' })
    expect(duplicate.data.snapshot.project.revision).toBe(reconciledRevision)

    const terminal = await api<{ code: string; details: { status: string } }>(base, `.openmontage.project.cost.reconcile?id=${unknownId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'rec-terminal-2', expectedRevision: reconciledRevision, operationId: 'op-unknown', actualMinor: 90 }),
    })
    expect(terminal.status).toBe(409)
    expect(terminal.data.code).toBe('INVALID_STATE')
    expect(terminal.data.details.status).toBe('reconciled')

    const detailAfter = await api<{
      costSummary: {
        operations: Array<{ operationId: string; status: string; remoteUnreconciled: boolean }>
        protections: { blocked: boolean }
      }
    }>(base, `.openmontage.project?id=${unknownId}`)
    expect(detailAfter.status).toBe(200)
    expect(detailAfter.data.costSummary.operations.find((item) => item.operationId === 'op-unknown')).toMatchObject({
      status: 'reconciled',
      remoteUnreconciled: false,
    })
    expect(detailAfter.data.costSummary.protections.blocked).toBe(false)

    const submitted = await api<{
      reconciled: boolean
      remainingUnreconciled: number
      projectStatus: string
      cost: { status: string; actualMinor: number; remoteJobId: string | null }
    }>(base, `.openmontage.project.cost.reconcile?id=${submittedId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'rec-submitted-1',
        expectedRevision: 1,
        operationId: 'op-submitted',
        actualMinor: 55,
      }),
    })
    expect(submitted.status).toBe(200)
    expect(submitted.data).toMatchObject({
      reconciled: true,
      remainingUnreconciled: 0,
      projectStatus: 'paused',
      cost: { status: 'reconciled', actualMinor: 55, remoteJobId: 'remote-job-submitted' },
    })
  }, 30_000)

  it('lists real manifests with preflight diagnostics and blocks run until required capabilities refresh', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-preflight-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    let projectId = ''
    let resumableId = ''
    let retryableId = ''
    await seedData(dataRoot, (repo) => {
      const project = repo.createProject(baseProject({ title: '预检阻断项目' }))
      repo.ensureStage(project.id, 'script', 1)
      projectId = project.id

      const resumable = repo.createProject(baseProject({ title: '预检阻断恢复项目', status: 'paused' }))
      repo.ensureStage(resumable.id, 'script', 1)
      repo.transitionStage({
        projectId: resumable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'paused',
        fromStatus: 'pending',
      })
      resumableId = resumable.id

      const retryable = repo.createProject(baseProject({ title: '预检阻断重试项目', status: 'failed' }))
      repo.ensureStage(retryable.id, 'script', 1)
      repo.transitionStage({
        projectId: retryable.id,
        stageKey: 'script',
        stageRevision: 1,
        status: 'failed',
        fromStatus: 'pending',
        errorCode: 'AGENT_UNAVAILABLE',
      })
      retryableId = retryable.id
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(demoSnapshot({
      agentAvailable: false,
      tools: { tts_selector: 'unavailable', image_selector: 'unavailable', video_compose: 'available' },
    }))
    await apply(harness.context, { dataRoot, openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace, openmontageCapabilityProbe: probe.capabilityProbe })
    const base = await startHarnessServer(harness.routes)

    const listed = await api<{
      paidCalls: boolean
      available: boolean
      capabilitySource: string
      capabilityCached: boolean
      pipelines: Array<{
        name: string
        valid: boolean
        available: boolean
        capabilityGaps: Array<{ tool: string; stages: string[]; status: string | null }>
        disabledReasons: string[]
        stages: Array<{ name: string; missingRequiredTools: string[] }>
        renderers: { available: string[] }
        manifestHash: string
      }>
    }>(base, '.openmontage.pipelines')
    expect(listed.status).toBe(200)
    expect(listed.data.paidCalls).toBe(false)
    expect(listed.data.capabilitySource).toBe('provided')
    expect(listed.data.capabilityCached).toBe(false)
    expect(probe.calls).toBe(1)
    const pipeline = listed.data.pipelines.find((entry) => entry.name === 'demo-pipeline')
    expect(pipeline).toBeTruthy()
    expect(pipeline).toMatchObject({ valid: true, available: false })
    expect(pipeline?.manifestHash).toMatch(/^[0-9a-f]{64}$/)
    expect(pipeline?.capabilityGaps.map((gap) => ({ tool: gap.tool, stages: gap.stages }))).toEqual([
      { tool: 'image_selector', stages: ['script'] },
      { tool: 'tts_selector', stages: ['script'] },
    ])
    expect(pipeline?.stages[0].missingRequiredTools).toEqual(['tts_selector', 'image_selector'])
    expect(pipeline?.disabledReasons.join('；')).toContain('Agent 不可用（测试 fixture）')
    expect(pipeline?.disabledReasons.join('；')).toContain('缺少必需工具 tts_selector')
    expect(pipeline?.renderers.available).toEqual(['ffmpeg', 'hyperframes'])

    const capabilityResponse = await api<{
      capabilitySource: string
      capabilityCached: boolean
      agentReady: boolean
      capabilities: Array<{ name: string; available: boolean; reason: string | null }>
      renderers: { ffmpeg: boolean; hyperframes: boolean }
      tools: Record<string, { status: string }>
    }>(base, '.openmontage.capabilities')
    expect(capabilityResponse.status).toBe(200)
    expect(capabilityResponse.data.capabilitySource).toBe('provided')
    expect(capabilityResponse.data.capabilityCached).toBe(true)
    expect(capabilityResponse.data.agentReady).toBe(false)
    expect(capabilityResponse.data.capabilities.find((item) => item.name === 'agent')).toMatchObject({
      available: false,
      reason: 'Agent 不可用（测试 fixture）',
    })
    expect(capabilityResponse.data.renderers).toMatchObject({ ffmpeg: true, hyperframes: true })
    expect(capabilityResponse.data.tools.tts_selector.status).toBe('unavailable')
    expect(probe.calls).toBe(1)

    const detail = await api<{ pipeline: { name: string; valid: boolean; available: boolean; paidCalls: boolean } }>(
      base,
      '.openmontage.pipeline?name=demo-pipeline',
    )
    expect(detail.status).toBe(200)
    expect(detail.data.pipeline).toMatchObject({ name: 'demo-pipeline', valid: true, available: false, paidCalls: false })
    expect((await api(base, '.openmontage.pipeline')).status).toBe(422)
    expect((await api(base, '.openmontage.pipeline?name=missing-pipeline')).status).toBe(404)
    expect((await api(base, '.openmontage.pipeline?name=..%2Fescape')).status).toBe(404)

    const blocked = await api<{
      code: string
      error: string
      details: {
        pipeline: string
        stageKey: string
        disabledReasons: string[]
        capabilityGaps: Array<{ tool: string; stages: string[]; reason: string }>
        agent: { available: boolean; reason: string | null }
        renderers: { available: string[] }
        engine: { engineReady: boolean; renderReady: boolean }
      }
    }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'blocked-run', expectedRevision: 1 }),
    })
    expect(blocked.status).toBe(503)
    expect(blocked.data.code).toBe('CAPABILITY_UNAVAILABLE')
    expect(blocked.data.error).toContain('当前不可执行')
    expect(blocked.data.details.pipeline).toBe('demo-pipeline')
    expect(blocked.data.details.stageKey).toBe('script')
    expect(blocked.data.details.disabledReasons.join('；')).toContain('Agent 不可用（测试 fixture）')
    expect(blocked.data.details.capabilityGaps.map((gap) => gap.tool)).toEqual(['image_selector', 'tts_selector'])
    expect(blocked.data.details.agent).toEqual({ available: false, reason: 'Agent 不可用（测试 fixture）' })
    expect(blocked.data.details.renderers.available).toEqual(['ffmpeg', 'hyperframes'])
    expect(blocked.data.details.engine).toMatchObject({ engineReady: true, renderReady: true })
    expect(probe.calls).toBe(2)
    const afterBlocked = await api<{ project: { status: string; revision: number }; stages: Array<{ status: string }> }>(
      base,
      `.openmontage.project?id=${projectId}`,
    )
    expect(afterBlocked.data.project).toMatchObject({ status: 'draft', revision: 1 })
    expect(afterBlocked.data.stages[0].status).toBe('pending')

    const blockedResume = await api<{ code: string; details: { stageKey: string; capabilityGaps: Array<{ tool: string }> } }>(
      base,
      `.openmontage.project.resume?id=${resumableId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'blocked-resume', expectedRevision: 1 }),
      },
    )
    expect(blockedResume.status).toBe(503)
    expect(blockedResume.data.code).toBe('CAPABILITY_UNAVAILABLE')
    expect(blockedResume.data.details.stageKey).toBe('script')
    expect(blockedResume.data.details.capabilityGaps.map((gap) => gap.tool)).toEqual(['image_selector', 'tts_selector'])
    expect(probe.calls).toBe(3)
    const afterResume = await api<{ project: { status: string; revision: number }; stages: Array<{ status: string }> }>(
      base,
      `.openmontage.project?id=${resumableId}`,
    )
    expect(afterResume.data.project).toMatchObject({ status: 'paused', revision: 1 })
    expect(afterResume.data.stages[0].status).toBe('paused')

    const blockedRetry = await api<{ code: string; details: { stageKey: string; disabledReasons: string[] } }>(
      base,
      `.openmontage.project.retry?id=${retryableId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'blocked-retry', expectedRevision: 1, stageKey: 'script', stageRevision: 1 }),
      },
    )
    expect(blockedRetry.status).toBe(503)
    expect(blockedRetry.data.code).toBe('CAPABILITY_UNAVAILABLE')
    expect(blockedRetry.data.details.stageKey).toBe('script')
    expect(blockedRetry.data.details.disabledReasons.join('；')).toContain('缺少必需工具 tts_selector')
    expect(probe.calls).toBe(4)
    const afterRetry = await api<{ project: { status: string; revision: number }; stages: Array<{ status: string }> }>(
      base,
      `.openmontage.project?id=${retryableId}`,
    )
    expect(afterRetry.data.project).toMatchObject({ status: 'failed', revision: 1 })
    expect(afterRetry.data.stages[0].status).toBe('failed')

    probe.next = demoSnapshot()
    const stillCached = await api<{
      capabilityCached: boolean
      pipelines: Array<{ available: boolean }>
    }>(base, '.openmontage.pipelines')
    expect(stillCached.data.capabilityCached).toBe(true)
    expect(stillCached.data.pipelines[0].available).toBe(false)
    expect(probe.calls).toBe(4)

    const run = await api<{ taskId: string; stageKey: string; snapshot: { project: { status: string; revision: number } } }>(
      base,
      `.openmontage.project.run?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'allowed-run', expectedRevision: 1 }),
      },
    )
    expect(run.status).toBe(202)
    expect(run.data.stageKey).toBe('script')
    expect(run.data.taskId).toBeTruthy()
    expect(run.data.snapshot.project).toMatchObject({ status: 'queued', revision: 2 })
    expect(probe.calls).toBe(5)

    const refreshed = await api<{
      capabilityCached: boolean
      pipelines: Array<{ available: boolean; disabledReasons: string[]; capabilityGaps: unknown[] }>
    }>(base, '.openmontage.pipelines?refresh=1')
    expect(refreshed.data.capabilityCached).toBe(false)
    expect(refreshed.data.pipelines[0]).toMatchObject({ available: true, disabledReasons: [], capabilityGaps: [] })
    expect(probe.calls).toBe(6)

    const unknownCreate = await api<{ code: string; error: string; details?: { reason?: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'unknown-pipeline', title: '未知流水线', pipeline: 'unknown-pipeline' }),
    })
    expect(unknownCreate.status).toBe(422)
    expect(unknownCreate.data.code).toBe('VALIDATION_ERROR')
    expect(unknownCreate.data.details?.reason).toBe('PIPELINE_NOT_FOUND')
  }, 30_000)

  it('streams sanitized events over SSE with cursor replay and reset semantics', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-sse-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    let secretProjectId = ''
    await seedData(dataRoot, (repo) => {
      const project = repo.createProject(baseProject({ title: 'SSE 脱敏项目' }))
      secretProjectId = project.id
      repo.appendEvent({
        projectId: project.id,
        eventType: 'seed.secret',
        payload: {
          apiKey: 'fake-secret-token-value',
          nested: { accessToken: 'fake-nested-token-value' },
          safe: 'visible-value',
        },
      })
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot, openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace, openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe })
    const base = await startHarnessServer(harness.routes)

    expect((await fetch(`${base}/api/paipiange.openmontage.project.events?id=${secretProjectId}`)).status).toBe(401)
    expect((await fetch(`${base}/api/paipiange.openmontage.project.events?id=missing`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    expect((await fetch(`${base}/api/paipiange.openmontage.project.events?id=${secretProjectId}&cursor=abc`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(422)

    const openedSecret = await openSse(base, secretProjectId, { query: { cursor: '0' } })
    expect(openedSecret.response.status).toBe(200)
    expect(openedSecret.response.headers.get('content-type')).toContain('text/event-stream')
    const secretSession = openedSecret.session!
    try {
      const [secretFrame] = await secretSession.waitFor((frame) => frame.event === 'project-event' && JSON.parse(frame.data).eventType === 'seed.secret')
      expect(secretFrame.data).not.toContain('fake-secret-token-value')
      expect(secretFrame.data).not.toContain('fake-nested-token-value')
      const parsed = JSON.parse(secretFrame.data) as { payload: { apiKey: string; nested: { accessToken: string }; safe: string } }
      expect(parsed.payload.apiKey).toBe('[REDACTED]')
      expect(parsed.payload.nested.accessToken).toBe('[REDACTED]')
      expect(parsed.payload.safe).toBe('visible-value')
    } finally {
      await secretSession.close(openedSecret.controller)
    }

    const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'sse-create', title: 'SSE 实时项目', pipeline: 'demo-pipeline' }),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id

    const live = await openSse(base, projectId)
    expect(live.response.status).toBe(200)
    const liveSession = live.session!
    try {
      const [snapshot] = await liveSession.waitFor((frame) => frame.event === 'snapshot')
      const snapshotData = JSON.parse(snapshot.data) as { project: { id: string }; cursor: number; lastEventSeq: number }
      expect(snapshotData.project.id).toBe(projectId)
      expect(snapshotData.cursor).toBe(1)
      expect(snapshotData.lastEventSeq).toBe(1)
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(liveSession.frames.filter((frame) => frame.event === 'project-event')).toHaveLength(0)

      const patched = await api(base, `.openmontage.project?id=${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ clientRequestId: 'sse-update', expectedRevision: 1, title: 'SSE 更新标题' }),
      })
      expect(patched.status).toBe(200)
      const [liveEvent] = await liveSession.waitFor((frame) => {
        if (frame.event !== 'project-event') return false
        return (JSON.parse(frame.data) as { seq: number }).seq === 2
      })
      const liveEventData = JSON.parse(liveEvent.data) as { eventType: string; seq: number }
      expect(liveEventData).toMatchObject({ eventType: 'project.updated', seq: 2 })
    } finally {
      await liveSession.close(live.controller)
    }

    const reconnect = await openSse(base, projectId, { headers: { 'Last-Event-ID': '1' } })
    expect(reconnect.response.status).toBe(200)
    const reconnectSession = reconnect.session!
    try {
      const [snapshot] = await reconnectSession.waitFor((frame) => frame.event === 'snapshot')
      expect((JSON.parse(snapshot.data) as { project: { revision: number } }).project.revision).toBe(2)
      const [replayed] = await reconnectSession.waitFor((frame) => frame.event === 'project-event' && (JSON.parse(frame.data) as { seq: number }).seq === 2)
      expect((JSON.parse(replayed.data) as { eventType: string }).eventType).toBe('project.updated')
      expect(reconnectSession.frames.filter((frame) => frame.event === 'project-event').map((frame) => (JSON.parse(frame.data) as { seq: number }).seq)).toEqual([2])
    } finally {
      await reconnectSession.close(reconnect.controller)
    }

    const outOfRange = await openSse(base, projectId, { query: { cursor: '999' } })
    const outOfRangeSession = outOfRange.session!
    try {
      const [reset] = await outOfRangeSession.waitFor((frame) => frame.event === 'reset')
      const resetData = JSON.parse(reset.data) as { reason: string; cursor: number; snapshot: { revision: number } }
      expect(resetData.reason).toBe('cursor_out_of_range')
      expect(resetData.cursor).toBe(2)
      expect(resetData.snapshot.revision).toBe(2)
    } finally {
      await outOfRangeSession.close(outOfRange.controller)
    }

    const health = await api<{ database: string }>(base, '.health')
    const db = new Database(health.data.database)
    try {
      db.prepare('DELETE FROM video_project_events WHERE project_id = ? AND seq <= 1').run(projectId)
    } finally {
      db.close()
    }
    const retention = await openSse(base, projectId, { query: { cursor: '0' } })
    const retentionSession = retention.session!
    try {
      const [reset] = await retentionSession.waitFor((frame) => frame.event === 'reset')
      const resetData = JSON.parse(reset.data) as { reason: string; cursor: number }
      expect(resetData.reason).toBe('cursor_before_retention')
      expect(resetData.cursor).toBe(2)
    } finally {
      await retentionSession.close(retention.controller)
    }

    const second = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'sse-delete-create', title: 'SSE 删除项目', pipeline: 'demo-pipeline' }),
    })
    const secondId = second.data.project.id
    const deleting = await openSse(base, secondId)
    const deleteSession = deleting.session!
    try {
      await deleteSession.waitFor((frame) => frame.event === 'snapshot')
      const deleted = await api(base, `.openmontage.project?id=${secondId}`, {
        method: 'DELETE',
        body: JSON.stringify({ clientRequestId: 'sse-delete', expectedRevision: 1, confirm: true, mode: 'delete' }),
      })
      expect(deleted.status).toBe(200)
      const [reset] = await deleteSession.waitFor((frame) => frame.event === 'reset')
      expect((JSON.parse(reset.data) as { reason: string }).reason).toBe('project_deleted')
    } finally {
      await deleteSession.close(deleting.controller)
    }
  }, 30_000)

  it('creates real workspace markers and context with brief, assets, provider preferences, isolation and rebuild', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-workspace-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const assetId = await seedAsset(dataRoot, '虚构许可素材')
    const { workspace, initializer, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const createBody = {
      clientRequestId: 'workspace-create-a',
      title: '真实工作区中文项目',
      pipeline: 'demo-pipeline',
      topic: '虚构主题 brief：本地渲染说明',
      language: 'zh-CN',
      durationSec: 45,
      aspectRatio: '9:16',
      fps: 30,
      sourceAssetIds: [assetId],
      providerPreferences: { llm: 'muse-text', image: 'muse-image', tts: 'local-tts' },
      budget: { currency: 'CNY', capMinor: 500, requirePaidApproval: true },
    }
    const createdA = await api<{ project: { id: string; manifestHash: string; revision: number } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify(createBody),
    })
    expect(createdA.status).toBe(201)
    const projectA = createdA.data.project.id
    expect(initializer.calls).toHaveLength(1)
    expect(initializer.calls[0].projectId).toBe(projectA)
    const detailA = await api<{ paidCalls: boolean; stages: unknown[]; costs: unknown[]; runs: unknown[] }>(
      base,
      `.openmontage.project?id=${projectA}`,
    )
    expect(detailA.data).toMatchObject({ paidCalls: false, stages: [], costs: [], runs: [] })

    const markerPathA = join(projectsRoot, projectA, 'project.json')
    const contextPathA = join(projectsRoot, projectA, 'project_context.json')
    const markerA = JSON.parse(readFileSync(markerPathA, 'utf8')) as Record<string, unknown>
    expect(markerA).toMatchObject({
      version: '1.0',
      project_id: projectA,
      title: '真实工作区中文项目',
      pipeline_type: 'demo-pipeline',
      engine_commit: ENGINE_COMMIT,
      manifest_hash: createHash('sha256').update(DEMO_MANIFEST, 'utf8').digest('hex'),
      manifest_version: '1.0',
      project_revision: 1,
      language: 'zh-CN',
      target_duration_seconds: 45,
      aspect_ratio: '9:16',
      fps: 30,
    })
    expect(typeof markerA.created_at).toBe('string')
    const createdAtA = markerA.created_at
    for (const segment of ['artifacts', 'assets/images', 'assets/video', 'assets/audio', 'assets/music', 'renders']) {
      expect(existsSync(join(projectsRoot, projectA, ...segment.split('/')))).toBe(true)
    }
    const contextA = JSON.parse(readFileSync(contextPathA, 'utf8')) as Record<string, unknown>
    expect(contextA).toMatchObject({
      project_id: projectA,
      pipeline: 'demo-pipeline',
      engine_commit: ENGINE_COMMIT,
      manifest_hash: markerA.manifest_hash,
      project_revision: 1,
      language: 'zh-CN',
      target_duration_seconds: 45,
      aspect_ratio: '9:16',
      fps: 30,
      brief: {
        title: '真实工作区中文项目',
        topic: '虚构主题 brief：本地渲染说明',
        user_brief: '虚构主题 brief：本地渲染说明',
      },
      source_asset_ids: [assetId],
      provider_preferences: { llm: 'muse-text', image: 'muse-image', tts: 'local-tts' },
      budget: { currency: 'CNY', capMinor: 500, requirePaidApproval: true },
      security_boundary: AGENT_SECURITY_BOUNDARY,
    })

    const createdSameTitle = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ ...createBody, clientRequestId: 'workspace-create-same-title' }),
    })
    expect(createdSameTitle.status).toBe(201)
    const projectB = createdSameTitle.data.project.id
    expect(projectB).not.toBe(projectA)
    const createdEnglish = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'workspace-create-english',
        title: 'English Workspace Project',
        pipeline: 'demo-pipeline',
        topic: 'English brief for synthetic workspace',
        language: 'en-US',
        durationSec: 20,
        aspectRatio: '16:9',
        fps: 24,
      }),
    })
    expect(createdEnglish.status).toBe(201)
    const projectC = createdEnglish.data.project.id
    expect(initializer.calls).toHaveLength(3)
    expect(JSON.parse(readFileSync(join(projectsRoot, projectB, 'project.json'), 'utf8'))).toMatchObject({
      project_id: projectB,
      title: '真实工作区中文项目',
    })
    expect(JSON.parse(readFileSync(join(projectsRoot, projectC, 'project.json'), 'utf8'))).toMatchObject({
      project_id: projectC,
      title: 'English Workspace Project',
      language: 'en-US',
      target_duration_seconds: 20,
      aspect_ratio: '16:9',
      fps: 24,
    })
    expect(JSON.parse(readFileSync(join(projectsRoot, projectC, 'project_context.json'), 'utf8'))).toMatchObject({
      brief: { title: 'English Workspace Project', user_brief: 'English brief for synthetic workspace' },
    })

    const patched = await api<{ project: { revision: number; title: string; settings: Record<string, unknown> } }>(
      base,
      `.openmontage.project?id=${projectA}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'workspace-update-a',
          expectedRevision: 1,
          title: '更新后的真实工作区项目',
          topic: '更新后的虚构 brief',
          language: 'en-US',
          durationSec: 30,
          aspectRatio: '16:9',
          fps: 24,
          providerPreferences: { llm: 'muse-text', image: 'muse-image-v2', tts: 'local-tts' },
        }),
      },
    )
    expect(patched.status).toBe(200)
    expect(patched.data.project).toMatchObject({ revision: 2, title: '更新后的真实工作区项目' })
    expect(initializer.calls).toHaveLength(3)
    const markerA2 = JSON.parse(readFileSync(markerPathA, 'utf8')) as Record<string, unknown>
    expect(markerA2).toMatchObject({
      project_id: projectA,
      title: '更新后的真实工作区项目',
      project_revision: 2,
      language: 'en-US',
      target_duration_seconds: 30,
      aspect_ratio: '16:9',
      fps: 24,
      created_at: createdAtA,
    })
    const contextA2 = JSON.parse(readFileSync(contextPathA, 'utf8')) as Record<string, unknown>
    expect(contextA2).toMatchObject({
      project_id: projectA,
      project_revision: 2,
      title: '更新后的真实工作区项目',
      brief: {
        title: '更新后的真实工作区项目',
        topic: '更新后的虚构 brief',
        user_brief: '更新后的虚构 brief',
      },
      source_asset_ids: [assetId],
      provider_preferences: { llm: 'muse-text', image: 'muse-image-v2', tts: 'local-tts' },
      security_boundary: AGENT_SECURITY_BOUNDARY,
    })

    writeFileSync(markerPathA, '{corrupt', 'utf8')
    const recovered = await api<{ project: { revision: number; title: string } }>(
      base,
      `.openmontage.project?id=${projectA}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'workspace-update-recover',
          expectedRevision: 2,
          title: '损坏恢复后的标题',
        }),
      },
    )
    expect(recovered.status).toBe(200)
    expect(recovered.data.project).toMatchObject({ revision: 3, title: '损坏恢复后的标题' })
    expect(initializer.calls).toHaveLength(4)
    const backups = readdirSync(join(projectsRoot, projectA)).filter((name) => name.startsWith('project.json.corrupt-'))
    expect(backups).toHaveLength(1)
    expect(readFileSync(join(projectsRoot, projectA, backups[0]), 'utf8')).toBe('{corrupt')
    expect(JSON.parse(readFileSync(markerPathA, 'utf8'))).toMatchObject({
      project_id: projectA,
      title: '损坏恢复后的标题',
      project_revision: 3,
    })
    expect(JSON.parse(readFileSync(contextPathA, 'utf8'))).toMatchObject({
      project_id: projectA,
      project_revision: 3,
      brief: { title: '损坏恢复后的标题' },
    })

    const dirsBeforeFailure = readdirSync(projectsRoot).sort()
    initializer.failWith = new Error('synthetic workspace init failure')
    const failedCreate = await api<{ code: string; error: string; details?: { reason?: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'workspace-create-fail',
        title: '初始化失败项目',
        pipeline: 'demo-pipeline',
      }),
    })
    expect(failedCreate.status).toBe(503)
    expect(failedCreate.data.code).toBe('CAPABILITY_UNAVAILABLE')
    expect(failedCreate.data.details?.reason).toBe('WORKSPACE_INIT_FAILED')
    expect(failedCreate.data.error).not.toContain(projectsRoot)
    expect(readdirSync(projectsRoot).sort()).toEqual(dirsBeforeFailure)
    const listed = await api<{ projects: Array<{ title: string }> }>(base, '.openmontage.projects?includeArchived=true')
    expect(listed.data.projects.some((item) => item.title === '初始化失败项目')).toBe(false)
  }, 30_000)

  it('generates, reads and edits grounded research briefs through Host API with blocking, citation and zero-paid guarantees', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-research-${randomUUID()}`)
    roots.push(dataRoot)
    writeResearchEngineRepo(dataRoot)
    const { workspace, projectsRoot, initializer } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: mutableDemoProbe(demoSnapshot()).capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.research?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'research-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    const invalidSource = await api<{ code: string; error: string }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'research-invalid-source',
        title: '非法来源项目',
        pipeline: 'research-demo',
        researchSources: [{ title: '内部地址', url: 'http://127.0.0.1/internal' }],
      }),
    })
    expect(invalidSource.status).toBe(422)
    expect(invalidSource.data.code).toBe('RESEARCH_SOURCES_INVALID')
    expect(invalidSource.data.error).not.toContain('127.0.0.1')

    const sources = syntheticResearchSources(true)
    const created = await api<{ project: { id: string; settings: Record<string, unknown> } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'research-create',
        title: '虚构研究项目 API',
        pipeline: 'research-demo',
        topic: '虚构主题：固定时段排练如何提升到场率',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '9:16',
        fps: 24,
        researchSources: syntheticResearchSources(true),
      }),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id
    expect(created.data.project.settings.researchSources).toHaveLength(6)
    expect(initializer.calls).toHaveLength(1)

    const generated = await api<{
      artifactId: string
      artifact: { id: string; artifactRevision: number; relativePath: string; sha256: string }
      brief: Record<string, any>
      networkUsed: boolean
      paidCalls: boolean
      duplicate: boolean
      snapshot: { artifacts: unknown[]; stages: unknown[]; costs: unknown[]; runs: unknown[] }
    }>(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'research-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({ networkUsed: false, paidCalls: false, duplicate: false })
    expect(generated.data.artifact).toMatchObject({
      artifactRevision: 1,
      relativePath: 'artifacts/research_brief.r1.json',
    })
    expect(generated.data.brief.sources.length).toBeGreaterThanOrEqual(5)
    expect(generated.data.brief.data_points.length).toBeGreaterThanOrEqual(3)
    expect(generated.data.brief.angles_discovered.length).toBeGreaterThanOrEqual(3)
    expect(generated.data.brief.metadata).toMatchObject({ generationMode: 'offline-grounded-sources', networkUsed: false })
    expect(generated.data.snapshot.costs).toEqual([])
    expect(generated.data.snapshot.runs).toEqual([])
    expect(generated.data.snapshot.stages).toEqual([])
    expect(generated.data.snapshot.artifacts).toHaveLength(1)
    const artifactId = generated.data.artifactId
    const filePath = join(projectsRoot, projectId, 'artifacts', 'research_brief.r1.json')
    expect(existsSync(filePath)).toBe(true)
    expect(createHash('sha256').update(readFileSync(filePath)).digest('hex')).toBe(generated.data.artifact.sha256)

    const duplicate = await api<{
      artifactId: string
      duplicate: boolean
      snapshot: { artifacts: unknown[] }
    }>(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'research-gen-1' }),
    })
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({ duplicate: true, artifactId })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(1)

    const detail = await api<{ paidCalls: boolean; artifacts: Array<{ type: string; id: string }>; costs: unknown[]; runs: unknown[] }>(
      base,
      `.openmontage.project?id=${projectId}`,
    )
    expect(detail.data).toMatchObject({ paidCalls: false, costs: [], runs: [] })
    expect(detail.data.artifacts).toHaveLength(1)
    expect(detail.data.artifacts[0]).toMatchObject({ type: 'research_brief', id: artifactId })

    const readLatest = await api<{
      artifactId: string
      brief: Record<string, any>
      paidCalls: boolean
    }>(base, `.openmontage.project.artifact?id=${projectId}`)
    expect(readLatest.status).toBe(200)
    expect(readLatest.data).toMatchObject({ artifactId, paidCalls: false })
    expect(readLatest.data.brief.research_summary).toBe(generated.data.brief.research_summary)
    const readExplicit = await api<{ artifactId: string; brief: Record<string, any> }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${artifactId}`,
    )
    expect(readExplicit.status).toBe(200)
    expect(readExplicit.data.artifactId).toBe(artifactId)

    const editedBrief = JSON.parse(JSON.stringify(generated.data.brief)) as Record<string, any>
    editedBrief.research_summary = `${editedBrief.research_summary} 人工修订：核对虚构社区 A 的排练次数。`
    editedBrief.angles_discovered[0].name = '人工编辑后的角度名称'
    const edited = await api<{
      artifactId: string
      previousArtifactId: string
      artifact: { artifactRevision: number; relativePath: string; metadata: Record<string, unknown> }
      brief: Record<string, any>
      paidCalls: boolean
      snapshot: { artifacts: unknown[]; costs: unknown[] }
    }>(base, `.openmontage.project.artifact?id=${projectId}&artifactId=${artifactId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 'research-edit-1',
        expectedArtifactRevision: 1,
        brief: editedBrief,
      }),
    })
    expect(edited.status).toBe(200)
    expect(edited.data).toMatchObject({ previousArtifactId: artifactId, paidCalls: false })
    expect(edited.data.artifact).toMatchObject({
      artifactRevision: 2,
      relativePath: 'artifacts/research_brief.r2.json',
    })
    expect(edited.data.artifact.metadata).toMatchObject({
      generationMode: 'user-edited',
      networkUsed: false,
      previousArtifactId: artifactId,
    })
    expect(edited.data.snapshot.costs).toEqual([])
    expect(edited.data.snapshot.artifacts).toHaveLength(2)
    expect(existsSync(filePath)).toBe(true)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'research_brief.r2.json'))).toBe(true)

    const readEdited = await api<{ artifactId: string; brief: Record<string, any> }>(base, `.openmontage.project.artifact?id=${projectId}`)
    expect(readEdited.data.artifactId).toBe(edited.data.artifactId)
    expect(readEdited.data.brief.research_summary).toContain('人工修订')
    const readOld = await api<{ artifactId: string; brief: Record<string, any> }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${artifactId}`,
    )
    expect(readOld.data.artifactId).toBe(artifactId)
    expect(readOld.data.brief.research_summary).not.toContain('人工修订')

    const fakeSourceBrief = JSON.parse(JSON.stringify(generated.data.brief)) as Record<string, any>
    fakeSourceBrief.sources[0].url = 'https://untrusted.example.net/fabricated'
    const fakeResponse = await api<{ code: string; error: string }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${edited.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ clientRequestId: 'research-edit-fake', brief: fakeSourceBrief }),
      },
    )
    expect(fakeResponse.status).toBe(422)
    expect(fakeResponse.data.code).toBe('RESEARCH_SOURCE_UNAUTHORIZED')
    expect(fakeResponse.data.error).not.toContain(projectsRoot)

    const missingCitationBrief = JSON.parse(JSON.stringify(generated.data.brief)) as Record<string, any>
    const extraUrl = sources[5].url as string
    missingCitationBrief.sources = missingCitationBrief.sources.filter((source: { url: string }) => source.url !== extraUrl)
    missingCitationBrief.data_points[0].source_url = extraUrl
    const citationResponse = await api<{ code: string }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${edited.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ clientRequestId: 'research-edit-citation', brief: missingCitationBrief }),
      },
    )
    expect(citationResponse.status).toBe(422)
    expect(citationResponse.data.code).toBe('RESEARCH_CITATION_MISSING')

    const fabricatedBrief = JSON.parse(JSON.stringify(generated.data.brief)) as Record<string, any>
    fabricatedBrief.angles_discovered[0].grounded_in = ['数据点：完全虚构且授权资料中不存在的断言 987654321']
    const fabricatedResponse = await api<{ code: string }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${edited.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ clientRequestId: 'research-edit-fabricated', brief: fabricatedBrief }),
      },
    )
    expect(fabricatedResponse.status).toBe(422)
    expect(fabricatedResponse.data.code).toBe('RESEARCH_CITATION_MISSING')

    const staleEdit = await api<{ code: string }>(
      base,
      `.openmontage.project.artifact?id=${projectId}&artifactId=${edited.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'research-edit-stale',
          expectedArtifactRevision: 1,
          brief: editedBrief,
        }),
      },
    )
    expect(staleEdit.status).toBe(409)
    expect(staleEdit.data.code).toBe('REVISION_CONFLICT')
    const afterRejected = await api<{ artifacts: Array<{ artifactRevision: number }> }>(base, `.openmontage.project?id=${projectId}`)
    expect(afterRejected.data.artifacts).toHaveLength(2)

    const blockedProject = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'research-create-blocked',
        title: '缺少授权来源项目',
        pipeline: 'research-demo',
        topic: '虚构主题：缺少授权资料',
        researchSources: [],
      }),
    })
    expect(blockedProject.status).toBe(201)
    const blockedId = blockedProject.data.project.id
    const blocked = await api<{ code: string; details: { blockingReasons: string[] } }>(
      base,
      `.openmontage.project.research?id=${blockedId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'research-gen-blocked' }),
      },
    )
    expect(blocked.status).toBe(409)
    expect(blocked.data.code).toBe('RESEARCH_BLOCKED')
    expect(blocked.data.details.blockingReasons.join(' ')).toContain('5 个授权来源')
    expect(existsSync(join(projectsRoot, blockedId, 'artifacts', 'research_brief.r1.json'))).toBe(false)
    const blockedDetail = await api<{ artifacts: unknown[]; costs: unknown[]; runs: unknown[]; paidCalls: boolean }>(
      base,
      `.openmontage.project?id=${blockedId}`,
    )
    expect(blockedDetail.data).toMatchObject({ artifacts: [], costs: [], runs: [], paidCalls: false })
    const missingArtifact = await api<{ code: string }>(base, `.openmontage.project.artifact?id=${blockedId}`)
    expect(missingArtifact.status).toBe(404)
    expect(missingArtifact.data.code).toBe('RESEARCH_ARTIFACT_NOT_FOUND')
  }, 30_000)

  it('generates, revises and approves dual-runtime proposals through Host API with hash, budget and approval guards', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-proposal-${randomUUID()}`)
    roots.push(dataRoot)
    writeProposalEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({ dualRuntime: true }))
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.proposal?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'proposal-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    const created = await api<{ project: { id: string; revision: number } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-create',
        title: '虚构方案 API 项目',
        pipeline: 'proposal-demo',
        topic: '虚构主题：固定时段排练如何提升到场率',
        language: 'zh-CN',
        durationSec: 45,
        aspectRatio: '9:16',
        fps: 24,
        budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(true),
      }),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id

    const blocked = await api<{ code: string }>(base, `.openmontage.project.proposal?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'proposal-gen-blocked' }),
    })
    expect(blocked.status).toBe(409)
    expect(blocked.data.code).toBe('PROPOSAL_BLOCKED')

    const research = await api<{ artifactId: string }>(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'proposal-research-gen' }),
    })
    expect(research.status).toBe(201)

    const generated = await api<{
      artifactId: string
      decisionArtifactId: string
      artifactHash: string
      proposalRevision: number
      packet: Record<string, any>
      decisionLog: Record<string, any>
      approvalRequired: boolean
      networkUsed: boolean
      paidCalls: boolean
      duplicate: boolean
      snapshot: { artifacts: unknown[]; stages: unknown[]; costs: unknown[]; runs: unknown[]; project: { status: string; revision: number } }
    }>(base, `.openmontage.project.proposal?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'proposal-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      networkUsed: false,
      paidCalls: false,
      approvalRequired: true,
      duplicate: false,
      proposalRevision: 1,
    })
    expect(generated.data.artifactHash).toHaveLength(64)
    expect(generated.data.packet.approval).toEqual({ status: 'pending' })
    expect(generated.data.packet.metadata.dualRuntime).toBe(true)
    expect(generated.data.packet.production_plan.render_runtime).toBeUndefined()
    expect(generated.data.packet.concept_options.length).toBeGreaterThanOrEqual(3)
    expect(generated.data.packet.metadata.cost_model.unknownItems.map((item: { tool: string }) => item.tool))
      .toEqual(expect.arrayContaining(['tts_selector', 'image_selector', 'video_selector', 'music_gen']))
    expect(generated.data.packet.cost_estimate.line_items.map((item: { tool: string }) => item.tool))
      .not.toContain('tts_selector')
    const runtimeDecision = generated.data.decisionLog.decisions
      .find((decision: { category: string }) => decision.category === 'render_runtime_selection')
    expect(runtimeDecision.options_considered.map((option: { option_id: string }) => option.option_id))
      .toEqual(expect.arrayContaining(['remotion', 'hyperframes', 'ffmpeg']))
    expect(generated.data.snapshot.project.status).toBe('awaiting_approval')
    expect(generated.data.snapshot.artifacts).toHaveLength(3)
    expect(generated.data.snapshot.costs).toEqual([])
    expect(generated.data.snapshot.runs).toEqual([])
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'proposal_packet.r1.json'))).toBe(true)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'decision_log.r1.json'))).toBe(true)
    const artifactId = generated.data.artifactId

    const duplicate = await api<{ duplicate: boolean; artifactId: string; snapshot: { artifacts: unknown[] } }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'proposal-gen-1' }),
      },
    )
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({ duplicate: true, artifactId })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(3)

    const readLatest = await api<{ packet: Record<string, any>; paidCalls: boolean; networkUsed: boolean }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
    )
    expect(readLatest.status).toBe(200)
    expect(readLatest.data).toMatchObject({ paidCalls: false, networkUsed: false })
    expect(readLatest.data.packet).toEqual(generated.data.packet)
    const readByDecision = await api<{ packet: Record<string, any> }>(
      base,
      `.openmontage.project.proposal?id=${projectId}&artifactId=${generated.data.decisionArtifactId}`,
    )
    expect(readByDecision.status).toBe(200)
    expect(readByDecision.data.packet).toEqual(generated.data.packet)

    const editedPacket = JSON.parse(JSON.stringify(generated.data.packet)) as Record<string, any>
    editedPacket.production_plan.art_direction = '修订后美术方向：暖米色纸张与朱砂强调色，保持证据驱动。'
    const revised = await api<{
      artifactId: string
      previousArtifactId: string
      proposalRevision: number
      artifactHash: string
      packet: Record<string, any>
      snapshot: { project: { revision: number; status: string }; artifacts: unknown[] }
    }>(base, `.openmontage.project.proposal?id=${projectId}&artifactId=${artifactId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 'proposal-patch-1',
        expectedArtifactRevision: 1,
        packet: editedPacket,
      }),
    })
    expect(revised.status).toBe(200)
    expect(revised.data).toMatchObject({ proposalRevision: 2, previousArtifactId: artifactId })
    expect(revised.data.packet.production_plan.art_direction).toBe(editedPacket.production_plan.art_direction)
    expect(revised.data.packet.approval.status).toBe('pending')
    expect(revised.data.snapshot.project.status).toBe('awaiting_approval')
    expect(revised.data.snapshot.artifacts).toHaveLength(5)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'proposal_packet.r2.json'))).toBe(true)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'proposal_packet.r1.json'))).toBe(true)

    const stalePatch = await api<{ code: string }>(
      base,
      `.openmontage.project.proposal?id=${projectId}&artifactId=${revised.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'proposal-patch-stale',
          expectedArtifactRevision: 1,
          packet: editedPacket,
        }),
      },
    )
    expect(stalePatch.status).toBe(409)
    expect(stalePatch.data.code).toBe('REVISION_CONFLICT')

    const latestProject = revised.data.snapshot.project
    const missingRuntime = await api<{ code: string }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-approve-no-runtime',
        expectedRevision: latestProject.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '缺少运行时',
      }),
    })
    expect(missingRuntime.status).toBe(422)
    expect(missingRuntime.data.code).toBe('APPROVAL_RUNTIME_REQUIRED')

    const badHash = await api<{ code: string; details?: { field?: string } }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-approve-bad-hash',
        expectedRevision: latestProject.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '哈希不一致',
        renderRuntime: 'hyperframes',
        artifactHash: '0'.repeat(64),
      }),
    })
    expect(badHash.status).toBe(409)
    expect(badHash.data.code).toBe('APPROVAL_HASH_MISMATCH')
    expect(badHash.data.details?.field).toBe('artifactHash')

    const approved = await api<{
      approval: { id: string; decision: string; artifactHash: string; budgetHash: string }
      artifact: { id: string; artifactRevision: number; type: string }
      decisionArtifact: { id: string; artifactRevision: number; type: string }
      proposalRevision: number
      reviewedArtifactHash: string
      approvedBundleHash: string
      renderRuntime: string
      reservedCosts: unknown[]
      unknownPriceCount: number
      networkUsed: boolean
      paidCalls: boolean
      duplicate: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string }>
        artifacts: unknown[]
        approvals: unknown[]
        costs: unknown[]
      }
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-approve-1',
        expectedRevision: latestProject.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '批准 hyperframes 路径',
        actor: 'reviewer',
        renderRuntime: 'hyperframes',
        artifactHash: revised.data.artifactHash,
      }),
    })
    expect(approved.status).toBe(200)
    expect(approved.data).toMatchObject({
      networkUsed: false,
      paidCalls: false,
      duplicate: false,
      renderRuntime: 'hyperframes',
      proposalRevision: 3,
      reviewedArtifactHash: revised.data.artifactHash,
    })
    expect(approved.data.approval).toMatchObject({ decision: 'approved', artifactHash: revised.data.artifactHash })
    expect(approved.data.approvedBundleHash).toHaveLength(64)
    expect(approved.data.reservedCosts).toEqual([])
    expect(approved.data.unknownPriceCount).toBeGreaterThanOrEqual(4)
    expect(approved.data.snapshot.project).toMatchObject({ status: 'queued', currentStage: 'proposal' })
    expect(approved.data.snapshot.stages.find((stage) => stage.stageKey === 'proposal')).toMatchObject({ status: 'approved' })
    expect(approved.data.snapshot.artifacts).toHaveLength(7)
    expect(approved.data.snapshot.approvals).toHaveLength(1)
    expect(approved.data.snapshot.costs).toEqual([])
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'proposal_packet.r3.json'))).toBe(true)

    const approvedRead = await api<{ packet: Record<string, any>; decisionLog: Record<string, any>; artifact: { artifactRevision: number } }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
    )
    expect(approvedRead.status).toBe(200)
    expect(approvedRead.data.artifact.artifactRevision).toBe(3)
    expect(approvedRead.data.packet.approval.status).toBe('approved')
    expect(approvedRead.data.packet.production_plan.render_runtime).toBe('hyperframes')
    expect(approvedRead.data.decisionLog.decisions.every((decision: { user_approved?: boolean }) => decision.user_approved === true)).toBe(true)

    const duplicateApprove = await api<{ duplicate: boolean; approval: { id: string } }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-approve-1',
        expectedRevision: latestProject.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '批准 hyperframes 路径',
        actor: 'reviewer',
        renderRuntime: 'hyperframes',
        artifactHash: revised.data.artifactHash,
      }),
    })
    expect(duplicateApprove.status).toBe(200)
    expect(duplicateApprove.data.duplicate).toBe(true)
    expect(duplicateApprove.data.approval.id).toBe(approved.data.approval.id)

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.updateProject(projectId, current.revision, { status: 'draft' })
      repo.ensureStage(projectId, 'assets', 1)
    })
    const runAfterApproval = await api<{ taskId?: string; code?: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-run-assets-after-approval',
        expectedRevision: approved.data.snapshot.project.revision + 1,
        stageKey: 'assets',
        stageRevision: 1,
      }),
    })
    expect(runAfterApproval.status).toBe(202)
    expect(runAfterApproval.data.taskId).toBeTruthy()

    const secondCreated = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-create-reject',
        title: '虚构驳回项目',
        pipeline: 'proposal-demo',
        topic: '虚构主题：驳回后不得进入资产阶段',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '9:16',
        fps: 24,
        budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(true),
      }),
    })
    const secondId = secondCreated.data.project.id
    const secondResearch = await api(base, `.openmontage.project.research?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'proposal-reject-research' }),
    })
    expect(secondResearch.status).toBe(201)
    const secondProposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.proposal?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'proposal-reject-gen' }),
      },
    )
    expect(secondProposal.status).toBe(201)
    const rejected = await api<{ approval: { decision: string }; snapshot: { project: { status: string; revision: number } } }>(
      base,
      `.openmontage.project.reject?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'proposal-reject-1',
          expectedRevision: secondProposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '需要重新评估',
        }),
      },
    )
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    await seedData(dataRoot, (repo) => {
      repo.ensureStage(secondId, 'assets', 1)
    })
    const runAfterReject = await api<{ code: string }>(base, `.openmontage.project.run?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proposal-run-assets-blocked',
        expectedRevision: rejected.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
      }),
    })
    expect(runAfterReject.status).toBe(409)
    expect(runAfterReject.data.code).toBe('APPROVAL_REQUIRED')
  }, 30_000)

  it('invalidates pending proposal approval on settings edit and prevents duplicate approval tasks', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-proposal-edit-${randomUUID()}`)
    roots.push(dataRoot)
    writeProposalEngineRepo(dataRoot)
    const { workspace } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({ dualRuntime: true }))
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 't27-create',
        title: '虚构审批失效项目',
        pipeline: 'proposal-demo',
        topic: '虚构主题：修改设置后旧方案审批失效',
        language: 'zh-CN',
        durationSec: 45,
        aspectRatio: '9:16',
        fps: 24,
        budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(true),
      }),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id

    const research = await api(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 't27-research' }),
    })
    expect(research.status).toBe(201)

    const generated = await api<{
      proposalRevision: number
      snapshot: { project: { revision: number; status: string }; stages: Array<{ stageKey: string; status: string }>; approvals: unknown[] }
    }>(base, `.openmontage.project.proposal?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 't27-proposal-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data.proposalRevision).toBe(1)
    expect(generated.data.snapshot.project.status).toBe('awaiting_approval')
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'proposal')?.status).toBe('awaiting_approval')

    const freshRead = await api<{ stale: boolean; staleReason: string | null }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
    )
    expect(freshRead.status).toBe(200)
    expect(freshRead.data).toMatchObject({ stale: false, staleReason: null })

    const edited = await api<{
      duplicate: boolean
      project: { title: string; revision: number; settings: { durationSec: number; budget: { capMinor: number } } }
      snapshot: { project: { status: string; revision: number }; stages: Array<{ stageKey: string; status: string }> }
    }>(base, `.openmontage.project?id=${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 't27-edit-1',
        expectedRevision: generated.data.snapshot.project.revision,
        title: '虚构审批失效项目（已修改设置）',
        durationSec: 50,
        budget: { currency: 'USD', capMinor: 2000, requirePaidApproval: true },
      }),
    })
    expect(edited.status).toBe(200)
    expect(edited.data.duplicate).toBe(false)
    expect(edited.data.project.title).toBe('虚构审批失效项目（已修改设置）')
    expect(edited.data.project.settings).toMatchObject({ durationSec: 50, budget: { capMinor: 2000 } })
    expect(edited.data.snapshot.project.status).toBe('draft')
    expect(edited.data.snapshot.project.revision).toBe(generated.data.snapshot.project.revision + 1)
    expect(edited.data.snapshot.stages.find((stage) => stage.stageKey === 'proposal')?.status).toBe('stale')

    const staleRead = await api<{ stale: boolean; staleReason: string | null }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
    )
    expect(staleRead.status).toBe(200)
    expect(staleRead.data.stale).toBe(true)
    expect(staleRead.data.staleReason).toContain('项目设置')

    const staleApprove = await api<{ code: string }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 't27-approve-stale',
        expectedRevision: edited.data.snapshot.project.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '尝试批准失效方案',
        renderRuntime: 'hyperframes',
      }),
    })
    expect(staleApprove.status).toBe(409)
    expect(staleApprove.data.code).toBe('PROPOSAL_STALE')

    const regenerated = await api<{
      proposalRevision: number
      snapshot: { project: { revision: number; status: string }; approvals: unknown[] }
    }>(base, `.openmontage.project.proposal?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 't27-proposal-2' }),
    })
    expect(regenerated.status).toBe(201)
    expect(regenerated.data.proposalRevision).toBe(2)
    expect(regenerated.data.snapshot.project.status).toBe('awaiting_approval')
    expect(regenerated.data.snapshot.approvals).toEqual([])

    const approveBody = JSON.stringify({
      clientRequestId: 't27-approve-1',
      expectedRevision: regenerated.data.snapshot.project.revision,
      stageKey: 'proposal',
      stageRevision: 1,
      comment: '批准重新生成的方案',
      renderRuntime: 'hyperframes',
    })
    const approveResponses = await Promise.all([
      api<{
        duplicate: boolean
        approval: { id: string; decision: string }
        snapshot: { project: { status: string }; stages: Array<{ stageKey: string; status: string }>; approvals: unknown[]; runs: unknown[] }
      }>(base, `.openmontage.project.approve?id=${projectId}`, {
        method: 'POST',
        body: approveBody,
      }),
      api<{
        duplicate: boolean
        approval: { id: string; decision: string }
        snapshot: { project: { status: string }; stages: Array<{ stageKey: string; status: string }>; approvals: unknown[]; runs: unknown[] }
      }>(base, `.openmontage.project.approve?id=${projectId}`, {
        method: 'POST',
        body: approveBody,
      }),
    ])
    expect(approveResponses.map((response) => response.status)).toEqual([200, 200])
    expect(approveResponses.filter((response) => response.data.duplicate)).toHaveLength(1)
    expect(approveResponses.filter((response) => !response.data.duplicate)).toHaveLength(1)
    const approved = approveResponses.find((response) => !response.data.duplicate)!
    const concurrentDuplicate = approveResponses.find((response) => response.data.duplicate)!
    expect(approved.data.approval.decision).toBe('approved')
    expect(approved.data.snapshot.project.status).toBe('queued')
    expect(approved.data.snapshot.stages.find((stage) => stage.stageKey === 'proposal')?.status).toBe('approved')
    expect(approved.data.snapshot.approvals).toHaveLength(1)
    expect(concurrentDuplicate.data.approval.id).toBe(approved.data.approval.id)
    expect(concurrentDuplicate.data.snapshot.approvals).toHaveLength(1)
    expect(concurrentDuplicate.data.snapshot.runs).toEqual([])

    const duplicateApprove = await api<{
      duplicate: boolean
      approval: { id: string }
      snapshot: { approvals: unknown[]; runs: unknown[] }
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: approveBody,
    })
    expect(duplicateApprove.status).toBe(200)
    expect(duplicateApprove.data.duplicate).toBe(true)
    expect(duplicateApprove.data.approval.id).toBe(approved.data.approval.id)
    expect(duplicateApprove.data.snapshot.approvals).toHaveLength(1)
    expect(duplicateApprove.data.snapshot.runs).toEqual([])
  }, 30_000)

  it('generates, edits and approves TTS-measured scripts through Host API and guards downstream stages', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-script-${randomUUID()}`)
    roots.push(dataRoot)
    writeScriptApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({ dualRuntime: true }))
    const measurer = createSyntheticTtsMeasurer()
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: measurer,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.script?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'script-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    const created = await api<{ project: { id: string; revision: number } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-create',
        title: '虚构剧本 API 项目',
        pipeline: 'script-demo',
        topic: '虚构主题：固定时段排练如何提升到场率',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '9:16',
        fps: 24,
        budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(true),
      }),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id

    const blocked = await api<{ code: string }>(base, `.openmontage.project.script?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'script-gen-blocked' }),
    })
    expect(blocked.status).toBe(409)
    expect(blocked.data.code).toBe('SCRIPT_APPROVAL_REQUIRED')

    const missing = await api<{ code: string }>(base, `.openmontage.project.script?id=${projectId}`)
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('SCRIPT_ARTIFACT_NOT_FOUND')

    const research = await api<{ artifactId: string }>(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'script-research-gen' }),
    })
    expect(research.status).toBe(201)
    const proposal = await api<{ artifactId: string; artifactHash: string; snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'script-proposal-gen' }) },
    )
    expect(proposal.status).toBe(201)
    const approvedProposal = await api<{ snapshot: { project: { revision: number }; stages: Array<{ stageKey: string; status: string }> } }>(
      base,
      `.openmontage.project.approve?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'script-proposal-approve',
          expectedRevision: proposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案后生成剧本',
          actor: 'reviewer',
          renderRuntime: 'hyperframes',
          artifactHash: proposal.data.artifactHash,
        }),
      },
    )
    expect(approvedProposal.status).toBe(200)
    expect(approvedProposal.data.snapshot.project).toMatchObject({ status: 'queued' })

    const generated = await api<{
      artifactId: string
      artifactHash: string
      scriptRevision: number
      artifact: { artifactRevision: number; relativePath: string }
      script: Record<string, any>
      targetDurationSeconds: number
      approvalStatus: string
      approvalRequired: boolean
      networkUsed: boolean
      paidCalls: boolean
      duplicate: boolean
      ttsMeasurement: Record<string, any>
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string }>
        artifacts: Array<{ id: string; type: string; artifactRevision: number }>
        costs: unknown[]
        runs: unknown[]
      }
    }>(base, `.openmontage.project.script?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'script-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      scriptRevision: 1,
      approvalStatus: 'pending',
      approvalRequired: true,
      networkUsed: false,
      paidCalls: false,
      duplicate: false,
    })
    expect(generated.data.artifact).toMatchObject({ artifactRevision: 1, relativePath: 'artifacts/script.r1.json' })
    expect(generated.data.artifactHash).toHaveLength(64)
    expect(generated.data.script.version).toBe('1.0')
    expect(generated.data.script.sections.length).toBeGreaterThanOrEqual(5)
    expect(generated.data.script.sections[0]).toMatchObject({ id: 'hook-1', label: '钩子' })
    expect(generated.data.script.sections[generated.data.script.sections.length - 1]).toMatchObject({ id: 'landing-5', label: '收尾' })
    expect(generated.data.ttsMeasurement).toMatchObject({
      providerId: 'synthetic-measurer',
      language: 'zh-CN',
      isLocal: true,
      timingSource: 'tts-measured',
      corrected: true,
      targetDurationSeconds: generated.data.targetDurationSeconds,
    })
    expect(Math.abs(generated.data.script.total_duration_seconds - generated.data.targetDurationSeconds)
      / generated.data.targetDurationSeconds).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(generated.data.snapshot.project).toMatchObject({ status: 'awaiting_approval', currentStage: 'script' })
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'script')).toMatchObject({ status: 'awaiting_approval' })
    expect(generated.data.snapshot.costs).toEqual([])
    expect(generated.data.snapshot.runs).toEqual([])
    const artifactsAfterGenerate = generated.data.snapshot.artifacts.length
    expect(artifactsAfterGenerate).toBeGreaterThanOrEqual(6)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'script.r1.json'))).toBe(true)
    expect(measurer.calls.length).toBeGreaterThan(0)

    const duplicate = await api<{ duplicate: boolean; artifactId: string; snapshot: { artifacts: unknown[] } }>(
      base,
      `.openmontage.project.script?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'script-gen-1' }) },
    )
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({ duplicate: true, artifactId: generated.data.artifactId })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(artifactsAfterGenerate)

    const readLatest = await api<{ script: Record<string, any>; artifactHash: string; approvalStatus: string; scriptRevision: number }>(
      base,
      `.openmontage.project.script?id=${projectId}`,
    )
    expect(readLatest.status).toBe(200)
    expect(readLatest.data.script).toEqual(generated.data.script)
    expect(readLatest.data).toMatchObject({
      artifactHash: generated.data.artifactHash,
      approvalStatus: 'pending',
      scriptRevision: 1,
    })
    const readById = await api<{ script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${generated.data.artifactId}`,
    )
    expect(readById.status).toBe(200)
    expect(readById.data.script).toEqual(generated.data.script)

    const editedScript = JSON.parse(JSON.stringify(generated.data.script)) as Record<string, any>
    const lastSection = editedScript.sections[editedScript.sections.length - 1]
    lastSection.text = `${lastSection.text}再看一眼来源。`
    if (lastSection.delivery_cues?.provider_text) lastSection.delivery_cues.provider_text = lastSection.text
    lastSection.speaker_directions = `${lastSection.speaker_directions}（修订）`
    const revised = await api<{
      artifactId: string
      previousArtifactId: string
      previousArtifactRevision: number
      scriptRevision: number
      artifactHash: string
      approvalStatus: string
      script: Record<string, any>
      snapshot: { project: { status: string; revision: number }; artifacts: unknown[] }
    }>(base, `.openmontage.project.script?id=${projectId}&artifactId=${generated.data.artifactId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 'script-patch-1',
        expectedArtifactRevision: 1,
        script: editedScript,
      }),
    })
    expect(revised.status).toBe(200)
    expect(revised.data).toMatchObject({
      previousArtifactId: generated.data.artifactId,
      previousArtifactRevision: 1,
      scriptRevision: 2,
      approvalStatus: 'pending',
    })
    expect(revised.data.script.sections[revised.data.script.sections.length - 1].speaker_directions).toContain('（修订）')
    expect(revised.data.snapshot.project.status).toBe('awaiting_approval')
    expect(revised.data.snapshot.artifacts).toHaveLength(artifactsAfterGenerate + 1)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'script.r1.json'))).toBe(true)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'script.r2.json'))).toBe(true)

    const oldScriptRevisionRead = await api<{ scriptRevision: number; script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${generated.data.artifactId}`,
    )
    expect(oldScriptRevisionRead.status).toBe(200)
    expect(oldScriptRevisionRead.data.scriptRevision).toBe(1)
    expect(oldScriptRevisionRead.data.script.sections[oldScriptRevisionRead.data.script.sections.length - 1].speaker_directions).not.toContain('（修订）')
    const newScriptRevisionRead = await api<{ scriptRevision: number; script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${revised.data.artifactId}`,
    )
    expect(newScriptRevisionRead.status).toBe(200)
    expect(newScriptRevisionRead.data.scriptRevision).toBe(2)
    expect(newScriptRevisionRead.data.script.sections[newScriptRevisionRead.data.script.sections.length - 1].speaker_directions).toContain('（修订）')

    const stalePatch = await api<{ code: string }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${revised.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'script-patch-stale',
          expectedArtifactRevision: 1,
          script: editedScript,
        }),
      },
    )
    expect(stalePatch.status).toBe(409)
    expect(stalePatch.data.code).toBe('REVISION_CONFLICT')

    const badCitationScript = JSON.parse(JSON.stringify(editedScript)) as Record<string, any>
    badCitationScript.sections[0].source_ref = 'https://example.org/unauthorized'
    const badCitation = await api<{ code: string }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${revised.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'script-patch-bad-citation',
          expectedArtifactRevision: 2,
          script: badCitationScript,
        }),
      },
    )
    expect(badCitation.status).toBe(422)
    expect(badCitation.data.code).toBe('SCRIPT_CITATION_MISSING')

    const latestProject = revised.data.snapshot.project
    const badHash = await api<{ code: string; details?: { field?: string } }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-approve-bad-hash',
        expectedRevision: latestProject.revision,
        stageKey: 'script',
        stageRevision: 1,
        comment: '哈希不一致',
        artifactHash: '0'.repeat(64),
      }),
    })
    expect(badHash.status).toBe(409)
    expect(badHash.data.code).toBe('APPROVAL_HASH_MISMATCH')
    expect(badHash.data.details?.field).toBe('artifactHash')

    const approvedScript = await api<{
      approval: { id: string; decision: string; artifactHash: string }
      artifact: { id: string; artifactRevision: number }
      scriptRevision: number
      reviewedArtifactHash: string
      approvedArtifactHash: string
      networkUsed: boolean
      paidCalls: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string; checkpointHash?: string | null }>
        approvals: unknown[]
        artifacts: unknown[]
        costs: unknown[]
      }
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-approve-1',
        expectedRevision: latestProject.revision,
        stageKey: 'script',
        stageRevision: 1,
        comment: '批准剧本',
        actor: 'reviewer',
        artifactHash: revised.data.artifactHash,
      }),
    })
    expect(approvedScript.status).toBe(200)
    expect(approvedScript.data).toMatchObject({
      scriptRevision: 3,
      reviewedArtifactHash: revised.data.artifactHash,
      networkUsed: false,
      paidCalls: false,
    })
    expect(approvedScript.data.artifact.artifactRevision).toBe(3)
    expect(approvedScript.data.approvedArtifactHash).toHaveLength(64)
    expect(approvedScript.data.approval).toMatchObject({ decision: 'approved', artifactHash: revised.data.artifactHash })
    expect(approvedScript.data.snapshot.project).toMatchObject({ status: 'queued', currentStage: 'script' })
    expect(approvedScript.data.snapshot.stages.find((stage) => stage.stageKey === 'script')).toMatchObject({
      status: 'approved',
      checkpointHash: approvedScript.data.approvedArtifactHash,
    })
    expect(approvedScript.data.snapshot.approvals).toHaveLength(2)
    expect(approvedScript.data.snapshot.costs).toEqual([])
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'script.r3.json'))).toBe(true)

    const approvedRead = await api<{ approvalStatus: string; scriptRevision: number; script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}`,
    )
    expect(approvedRead.status).toBe(200)
    expect(approvedRead.data).toMatchObject({ approvalStatus: 'approved', scriptRevision: 3 })
    expect(approvedRead.data.script.metadata).toMatchObject({
      generationMode: 'approved-script',
      approvalStatus: 'approved',
      reviewedArtifactHash: revised.data.artifactHash,
    })

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.updateProject(projectId, current.revision, { status: 'draft' })
      repo.ensureStage(projectId, 'scene_plan', 1)
    })
    const runAfterApproval = await api<{ taskId?: string; code?: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-run-scene-after-approval',
        expectedRevision: approvedScript.data.snapshot.project.revision + 1,
        stageKey: 'scene_plan',
        stageRevision: 1,
      }),
    })
    expect(runAfterApproval.status).toBe(202)
    expect(runAfterApproval.data.taskId).toBeTruthy()

    const second = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-create-reject',
        title: '虚构剧本驳回 API 项目',
        pipeline: 'script-demo',
        topic: '虚构主题：驳回后不得进入分镜阶段',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '9:16',
        fps: 24,
        budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(true),
      }),
    })
    const secondId = second.data.project.id
    expect((await api(base, `.openmontage.project.research?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'script-reject-research' }),
    })).status).toBe(201)
    const secondProposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.proposal?id=${secondId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'script-reject-proposal-gen' }) },
    )
    expect(secondProposal.status).toBe(201)
    const secondProposalApproved = await api<{ snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.approve?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'script-reject-proposal-approve',
          expectedRevision: secondProposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案',
          renderRuntime: 'hyperframes',
          artifactHash: secondProposal.data.artifactHash,
        }),
      },
    )
    expect(secondProposalApproved.status).toBe(200)
    const secondScript = await api<{
      artifactId: string
      artifactHash: string
      snapshot: { project: { revision: number } }
    }>(base, `.openmontage.project.script?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'script-reject-gen' }),
    })
    expect(secondScript.status).toBe(201)

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(secondId)
      if (!current) throw new Error('missing project')
      repo.updateProject(secondId, current.revision, { status: 'draft' })
      repo.ensureStage(secondId, 'scene_plan', 1)
    })
    const runBeforeApproval = await api<{ code: string }>(base, `.openmontage.project.run?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-run-scene-before-approval',
        expectedRevision: secondScript.data.snapshot.project.revision + 1,
        stageKey: 'scene_plan',
        stageRevision: 1,
      }),
    })
    expect(runBeforeApproval.status).toBe(409)
    expect(runBeforeApproval.data.code).toBe('SCRIPT_APPROVAL_REQUIRED')

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(secondId)
      if (!current) throw new Error('missing project')
      repo.updateProject(secondId, current.revision, { status: 'awaiting_approval' })
    })
    const rejected = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number } }
    }>(base, `.openmontage.project.reject?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-reject-1',
        expectedRevision: secondScript.data.snapshot.project.revision + 2,
        stageKey: 'script',
        stageRevision: 1,
        comment: '需要重新打磨文案',
        actor: 'reviewer',
        artifactHash: secondScript.data.artifactHash,
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    const rejectedRead = await api<{ approvalStatus: string; scriptRevision: number }>(
      base,
      `.openmontage.project.script?id=${secondId}`,
    )
    expect(rejectedRead.status).toBe(200)
    expect(rejectedRead.data).toMatchObject({ approvalStatus: 'rejected', scriptRevision: 1 })
    const runAfterReject = await api<{ code: string }>(base, `.openmontage.project.run?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'script-run-scene-after-reject',
        expectedRevision: rejected.data.snapshot.project.revision,
        stageKey: 'scene_plan',
        stageRevision: 1,
      }),
    })
    expect(runAfterReject.status).toBe(409)
    expect(runAfterReject.data.code).toBe('SCRIPT_APPROVAL_REQUIRED')
  }, 30_000)

  it('generates, reads, edits and approves scene plans through Host API and guards downstream assets', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-scene-plan-${randomUUID()}`)
    roots.push(dataRoot)
    writeScenePlanApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({ dualRuntime: true }))
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: createSyntheticTtsMeasurer(),
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.scene-plan?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'scene-plan-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    const createPayload = (clientRequestId: string, title: string, topic: string) => JSON.stringify({
      clientRequestId,
      title,
      pipeline: 'scene-plan-demo',
      topic,
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(true),
    })
    const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: createPayload('scene-plan-create', '虚构分镜 API 项目', '虚构主题：固定时段排练如何提升到场率'),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id

    const missing = await api<{ code: string }>(base, `.openmontage.project.scene-plan?id=${projectId}`)
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('SCENE_PLAN_ARTIFACT_NOT_FOUND')
    const blocked = await api<{ code: string }>(base, `.openmontage.project.scene-plan?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-plan-gen-blocked' }),
    })
    expect(blocked.status).toBe(409)
    expect(blocked.data.code).toBe('SCENE_PLAN_BLOCKED')

    expect((await api(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-plan-research' }),
    })).status).toBe(201)
    const proposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.proposal?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'scene-plan-proposal' }) },
    )
    expect(proposal.status).toBe(201)
    const approvedProposal = await api<{ snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.approve?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'scene-plan-proposal-approve',
          expectedRevision: proposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案后生成分镜',
          actor: 'reviewer',
          renderRuntime: 'hyperframes',
          artifactHash: proposal.data.artifactHash,
        }),
      },
    )
    expect(approvedProposal.status).toBe(200)
    const script = await api<{
      artifactHash: string
      snapshot: { project: { revision: number } }
    }>(base, `.openmontage.project.script?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-plan-script' }),
    })
    expect(script.status).toBe(201)
    const approvedScript = await api<{ snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.approve?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'scene-plan-script-approve',
          expectedRevision: script.data.snapshot.project.revision,
          stageKey: 'script',
          stageRevision: 1,
          comment: '批准剧本后生成分镜',
          actor: 'reviewer',
          artifactHash: script.data.artifactHash,
        }),
      },
    )
    expect(approvedScript.status).toBe(200)

    const generated = await api<{
      artifactId: string
      artifactHash: string
      scenePlanRevision: number
      artifact: { artifactRevision: number; relativePath: string }
      scenePlan: Record<string, any>
      targetDurationSeconds: number
      approvalStatus: string
      approvalRequired: boolean
      networkUsed: boolean
      paidCalls: boolean
      duplicate: boolean
      variation: Record<string, any>
      cueCoverage: Record<string, any>
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string }>
        artifacts: Array<{ id: string; type: string; artifactRevision: number }>
        costs: unknown[]
      }
    }>(base, `.openmontage.project.scene-plan?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-plan-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      scenePlanRevision: 1,
      approvalStatus: 'pending',
      approvalRequired: true,
      networkUsed: false,
      paidCalls: false,
      duplicate: false,
    })
    expect(generated.data.artifact).toMatchObject({ artifactRevision: 1, relativePath: 'artifacts/scene_plan.r1.json' })
    expect(generated.data.artifactHash).toHaveLength(64)
    expect(generated.data.scenePlan.version).toBe('1.0')
    expect(generated.data.scenePlan.scenes.length).toBeGreaterThanOrEqual(5)
    expect(generated.data.variation).toMatchObject({ verdict: 'strong', score: 0, violations: [] })
    expect(Math.abs(
      generated.data.scenePlan.scenes[generated.data.scenePlan.scenes.length - 1].end_seconds
      - generated.data.scenePlan.scenes[0].start_seconds,
    )).toBeGreaterThan(0)
    expect(generated.data.snapshot.project).toMatchObject({ status: 'awaiting_approval', currentStage: 'scene_plan' })
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'scene_plan')).toMatchObject({ status: 'awaiting_approval' })
    expect(generated.data.snapshot.costs).toEqual([])
    const artifactsAfterGenerate = generated.data.snapshot.artifacts.length
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'scene_plan.r1.json'))).toBe(true)

    const duplicate = await api<{ duplicate: boolean; artifactId: string; snapshot: { artifacts: unknown[] } }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'scene-plan-gen-1' }) },
    )
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({ duplicate: true, artifactId: generated.data.artifactId })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(artifactsAfterGenerate)

    const readLatest = await api<{ scenePlan: Record<string, any>; artifactHash: string; approvalStatus: string; scenePlanRevision: number }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}`,
    )
    expect(readLatest.status).toBe(200)
    expect(readLatest.data.scenePlan).toEqual(generated.data.scenePlan)
    expect(readLatest.data).toMatchObject({
      artifactHash: generated.data.artifactHash,
      approvalStatus: 'pending',
      scenePlanRevision: 1,
    })
    const readById = await api<{ scenePlan: Record<string, any> }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${generated.data.artifactId}`,
    )
    expect(readById.status).toBe(200)
    expect(readById.data.scenePlan).toEqual(generated.data.scenePlan)
    const readScene = await api<{
      sceneId: string
      scene: Record<string, any>
      sceneIndex: number
      sceneCount: number
    }>(base, `.openmontage.project.scene-plan?id=${projectId}&sceneId=scene-2`)
    expect(readScene.status).toBe(200)
    expect(readScene.data).toMatchObject({ sceneId: 'scene-2', sceneIndex: 1 })
    expect(readScene.data.scene).toEqual(generated.data.scenePlan.scenes[1])
    expect(readScene.data.sceneCount).toBe(generated.data.scenePlan.scenes.length)
    const unknownScene = await api<{ code: string }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&sceneId=scene-999`,
    )
    expect(unknownScene.status).toBe(422)
    expect(unknownScene.data.code).toBe('SCENE_PLAN_UNKNOWN_REFERENCE')

    const edited = JSON.parse(JSON.stringify(generated.data.scenePlan)) as Record<string, any>
    edited.scenes[0].description = `${edited.scenes[0].description}（API 审核修订）`
    const revised = await api<{
      artifactId: string
      previousArtifactId: string
      previousArtifactRevision: number
      scenePlanRevision: number
      artifactHash: string
      approvalStatus: string
      scenePlan: Record<string, any>
      snapshot: { project: { status: string; revision: number }; artifacts: unknown[] }
    }>(base, `.openmontage.project.scene-plan?id=${projectId}&artifactId=${generated.data.artifactId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 'scene-plan-patch-1',
        expectedArtifactRevision: 1,
        scenePlan: edited,
      }),
    })
    expect(revised.status).toBe(200)
    expect(revised.data).toMatchObject({
      previousArtifactId: generated.data.artifactId,
      previousArtifactRevision: 1,
      scenePlanRevision: 2,
      approvalStatus: 'pending',
    })
    expect(revised.data.scenePlan.scenes[0].description).toContain('（API 审核修订）')
    expect(revised.data.snapshot.project.status).toBe('awaiting_approval')
    expect(revised.data.snapshot.artifacts).toHaveLength(artifactsAfterGenerate + 1)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'scene_plan.r1.json'))).toBe(true)
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'scene_plan.r2.json'))).toBe(true)

    const oldSceneRevisionRead = await api<{ scenePlanRevision: number; scenePlan: Record<string, any> }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${generated.data.artifactId}`,
    )
    expect(oldSceneRevisionRead.status).toBe(200)
    expect(oldSceneRevisionRead.data.scenePlanRevision).toBe(1)
    expect(oldSceneRevisionRead.data.scenePlan.scenes[0].description).not.toContain('（API 审核修订）')
    const newSceneRevisionRead = await api<{ scenePlanRevision: number; scenePlan: Record<string, any> }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${revised.data.artifactId}`,
    )
    expect(newSceneRevisionRead.status).toBe(200)
    expect(newSceneRevisionRead.data.scenePlanRevision).toBe(2)
    expect(newSceneRevisionRead.data.scenePlan.scenes[0].description).toContain('（API 审核修订）')

    const stalePatch = await api<{ code: string }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${revised.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'scene-plan-patch-stale',
          expectedArtifactRevision: 1,
          scenePlan: edited,
        }),
      },
    )
    expect(stalePatch.status).toBe(409)
    expect(stalePatch.data.code).toBe('REVISION_CONFLICT')

    const badProviderPlan = JSON.parse(JSON.stringify(edited)) as Record<string, any>
    badProviderPlan.scenes[0].required_assets[0].provider = 'wrong-provider'
    const badProvider = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${revised.data.artifactId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          clientRequestId: 'scene-plan-patch-bad-provider',
          expectedArtifactRevision: 2,
          scenePlan: badProviderPlan,
        }),
      },
    )
    expect(badProvider.status).toBe(422)
    expect(badProvider.data.code).toBe('SCENE_PLAN_PROVIDER_UNAVAILABLE')
    expect(badProvider.data.details?.reason).toBe('provider_mismatch')

    const latestProject = revised.data.snapshot.project
    const badHash = await api<{ code: string; details?: { field?: string } }>(
      base,
      `.openmontage.project.approve?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'scene-plan-approve-bad-hash',
          expectedRevision: latestProject.revision,
          stageKey: 'scene_plan',
          stageRevision: 1,
          comment: '哈希不一致',
          artifactHash: '0'.repeat(64),
        }),
      },
    )
    expect(badHash.status).toBe(409)
    expect(badHash.data.code).toBe('APPROVAL_HASH_MISMATCH')
    expect(badHash.data.details?.field).toBe('artifactHash')

    const approvedPlan = await api<{
      approval: { id: string; decision: string; artifactHash: string }
      artifact: { id: string; artifactRevision: number }
      scenePlanRevision: number
      reviewedArtifactHash: string
      approvedArtifactHash: string
      networkUsed: boolean
      paidCalls: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string; checkpointHash?: string | null }>
        costs: unknown[]
      }
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-plan-approve-1',
        expectedRevision: latestProject.revision,
        stageKey: 'scene_plan',
        stageRevision: 1,
        comment: '批准分镜计划',
        actor: 'reviewer',
        artifactHash: revised.data.artifactHash,
      }),
    })
    expect(approvedPlan.status).toBe(200)
    expect(approvedPlan.data).toMatchObject({
      scenePlanRevision: 3,
      reviewedArtifactHash: revised.data.artifactHash,
      networkUsed: false,
      paidCalls: false,
    })
    expect(approvedPlan.data.artifact.artifactRevision).toBe(3)
    expect(approvedPlan.data.approvedArtifactHash).toHaveLength(64)
    expect(approvedPlan.data.approval).toMatchObject({ decision: 'approved', artifactHash: revised.data.artifactHash })
    expect(approvedPlan.data.snapshot.project).toMatchObject({ status: 'queued', currentStage: 'scene_plan' })
    expect(approvedPlan.data.snapshot.stages.find((stage) => stage.stageKey === 'scene_plan')).toMatchObject({
      status: 'approved',
      checkpointHash: approvedPlan.data.approvedArtifactHash,
    })
    expect(approvedPlan.data.snapshot.costs).toEqual([])
    expect(existsSync(join(projectsRoot, projectId, 'artifacts', 'scene_plan.r3.json'))).toBe(true)
    const approvedRead = await api<{ approvalStatus: string; scenePlanRevision: number; scenePlan: Record<string, any> }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}`,
    )
    expect(approvedRead.status).toBe(200)
    expect(approvedRead.data).toMatchObject({ approvalStatus: 'approved', scenePlanRevision: 3 })
    expect(approvedRead.data.scenePlan.metadata).toMatchObject({
      generationMode: 'approved-scene-plan',
      approvalStatus: 'approved',
      reviewedArtifactHash: revised.data.artifactHash,
    })

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.updateProject(projectId, current.revision, { status: 'draft' })
      repo.ensureStage(projectId, 'assets', 1)
    })
    const runAfterApproval = await api<{ taskId?: string; code?: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-plan-run-assets-after-approval',
        expectedRevision: approvedPlan.data.snapshot.project.revision + 1,
        stageKey: 'assets',
        stageRevision: 1,
      }),
    })
    expect(runAfterApproval.status).toBe(202)
    expect(runAfterApproval.data.taskId).toBeTruthy()

    const second = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: createPayload('scene-plan-create-reject', '虚构分镜驳回 API 项目', '虚构主题：驳回分镜后不得进入素材阶段'),
    })
    const secondId = second.data.project.id
    expect((await api(base, `.openmontage.project.research?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-reject-research' }),
    })).status).toBe(201)
    const secondProposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.proposal?id=${secondId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'scene-reject-proposal' }) },
    )
    expect(secondProposal.status).toBe(201)
    expect((await api(base, `.openmontage.project.approve?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-reject-proposal-approve',
        expectedRevision: secondProposal.data.snapshot.project.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '批准方案',
        renderRuntime: 'hyperframes',
        artifactHash: secondProposal.data.artifactHash,
      }),
    })).status).toBe(200)
    const secondScript = await api<{
      artifactHash: string
      snapshot: { project: { revision: number } }
    }>(base, `.openmontage.project.script?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-reject-script' }),
    })
    expect(secondScript.status).toBe(201)
    const approvedSecondScript = await api<{ snapshot: { project: { revision: number } } }>(
      base,
      `.openmontage.project.approve?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'scene-reject-script-approve',
          expectedRevision: secondScript.data.snapshot.project.revision,
          stageKey: 'script',
          stageRevision: 1,
          comment: '批准剧本',
          actor: 'reviewer',
          artifactHash: secondScript.data.artifactHash,
        }),
      },
    )
    expect(approvedSecondScript.status).toBe(200)

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(secondId)
      if (!current) throw new Error('missing project')
      repo.updateProject(secondId, current.revision, { status: 'draft' })
      repo.ensureStage(secondId, 'assets', 1)
    })
    const runMissingPlan = await api<{ code: string; details?: { reason?: string } }>(base, `.openmontage.project.run?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-reject-run-missing-plan',
        expectedRevision: approvedSecondScript.data.snapshot.project.revision + 1,
        stageKey: 'assets',
        stageRevision: 1,
      }),
    })
    expect(runMissingPlan.status).toBe(409)
    expect(runMissingPlan.data.code).toBe('SCENE_PLAN_APPROVAL_REQUIRED')
    expect(runMissingPlan.data.details?.reason).toBe('scene_plan_missing')

    const secondPlan = await api<{
      artifactId: string
      artifactHash: string
      snapshot: { project: { revision: number } }
    }>(base, `.openmontage.project.scene-plan?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'scene-reject-gen' }),
    })
    expect(secondPlan.status).toBe(201)
    const rejected = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number } }
    }>(base, `.openmontage.project.reject?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-reject-1',
        expectedRevision: secondPlan.data.snapshot.project.revision,
        stageKey: 'scene_plan',
        stageRevision: 1,
        comment: '需要重新规划镜头',
        actor: 'reviewer',
        artifactHash: secondPlan.data.artifactHash,
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    const rejectedRead = await api<{ approvalStatus: string; scenePlanRevision: number }>(
      base,
      `.openmontage.project.scene-plan?id=${secondId}`,
    )
    expect(rejectedRead.status).toBe(200)
    expect(rejectedRead.data).toMatchObject({ approvalStatus: 'rejected', scenePlanRevision: 1 })
    const runAfterReject = await api<{ code: string; details?: { reason?: string } }>(base, `.openmontage.project.run?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'scene-reject-run-after-reject',
        expectedRevision: rejected.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
      }),
    })
    expect(runAfterReject.status).toBe(409)
    expect(runAfterReject.data.code).toBe('SCENE_PLAN_APPROVAL_REQUIRED')
    expect(runAfterReject.data.details?.reason).toBe('not_approved')
  }, 60_000)

  it('generates, caches, validates and approves asset manifests through Host API and guards downstream compose', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-assets-${randomUUID()}`)
    roots.push(dataRoot)
    writeScenePlanApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({
      dualRuntime: true,
      tools: {
        tts_selector: 'available',
        image_selector: 'available',
        video_selector: 'available',
        music_gen: 'available',
        diagram_gen: 'available',
        code_snippet: 'available',
        math_animate: 'available',
        video_compose: 'available',
        audio_mixer: 'available',
        video_stitch: 'available',
      },
    }))
    const runner = createSyntheticAssetToolRunner({
      costUsdByTool: {
        image_selector: 0.12,
        diagram_gen: 0.08,
        code_snippet: 0.05,
        video_selector: 0.3,
        music_gen: 0.2,
      },
    })
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: createSyntheticTtsMeasurer(),
      openmontageAssetToolRunner: runner,
      openmontageNarrationRunner: runner,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.assets?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'assets-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    const createPayload = (clientRequestId: string, title: string, topic: string) => JSON.stringify({
      clientRequestId,
      title,
      pipeline: 'scene-plan-demo',
      topic,
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(true),
    })
    const createApprovedProject = async (prefix: string, title: string, topic: string): Promise<{ projectId: string; revision: number }> => {
      const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
        method: 'POST',
        body: createPayload(`${prefix}-create`, title, topic),
      })
      expect(created.status).toBe(201)
      const id = created.data.project.id
      expect((await api(base, `.openmontage.project.research?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-research` }),
      })).status).toBe(201)
      const proposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base, `.openmontage.project.proposal?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-proposal` }) },
      )
      expect(proposal.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-proposal-approve`,
          expectedRevision: proposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案',
          renderRuntime: 'hyperframes',
          artifactHash: proposal.data.artifactHash,
        }),
      })).status).toBe(200)
      const script = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base, `.openmontage.project.script?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-script` }) },
      )
      expect(script.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-script-approve`,
          expectedRevision: script.data.snapshot.project.revision,
          stageKey: 'script',
          stageRevision: 1,
          comment: '批准剧本',
          actor: 'reviewer',
          artifactHash: script.data.artifactHash,
        }),
      })).status).toBe(200)
      const scenePlan = await api<{
        artifactHash: string
        snapshot: { project: { revision: number } }
      }>(base, `.openmontage.project.scene-plan?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-scene-plan` }),
      })
      expect(scenePlan.status).toBe(201)
      const sceneApproved = await api<{ snapshot: { project: { revision: number } } }>(
        base, `.openmontage.project.approve?id=${id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientRequestId: `${prefix}-scene-plan-approve`,
            expectedRevision: scenePlan.data.snapshot.project.revision,
            stageKey: 'scene_plan',
            stageRevision: 1,
            comment: '批准分镜',
            actor: 'reviewer',
            artifactHash: scenePlan.data.artifactHash,
          }),
        },
      )
      expect(sceneApproved.status).toBe(200)
      return { projectId: id, revision: sceneApproved.data.snapshot.project.revision }
    }

    type AssetsResponse = {
      artifact: { id: string; artifactRevision: number; relativePath: string }
      artifactId: string
      artifactHash: string
      assetManifest: Record<string, any>
      assetManifestRevision: number
      approvalStatus: string
      approvalRequired?: boolean
      assetCount?: number
      totalCostUsd?: number
      cachedHits?: number
      generatedCount?: number
      deferredCount?: number
      samples?: Record<string, any>
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string; checkpointHash?: string | null }>
        artifacts: Array<{ id: string; type: string; artifactRevision: number }>
        costs: Array<{ operationId?: string; status?: string; actualMinor?: number }>
      }
    }

    const { projectId } = await createApprovedProject(
      'assets-p1',
      '虚构素材 API 项目',
      '虚构主题：固定时段排练如何提升到场率',
    )
    const missingRead = await api<{ code: string }>(base, `.openmontage.project.assets?id=${projectId}`)
    expect(missingRead.status).toBe(404)
    expect(missingRead.data.code).toBe('ASSET_ARTIFACT_NOT_FOUND')

    const generated = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'assets-p1-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      assetManifestRevision: 1,
      approvalStatus: 'pending',
      approvalRequired: true,
      networkUsed: false,
      paidCalls: true,
      duplicate: false,
    })
    const assets = generated.data.assetManifest.assets as Array<Record<string, any>>
    const metadata = generated.data.assetManifest.metadata as Record<string, any>
    expect(assets.length).toBeGreaterThan(0)
    expect(generated.data.assetCount).toBe(assets.length)
    expect(generated.data.generatedCount).toBe(assets.length)
    expect(generated.data.cachedHits).toBe(0)
    expect(runner.calls).toHaveLength(assets.length)
    expect(generated.data.artifact).toMatchObject({ artifactRevision: 1, relativePath: 'artifacts/asset_manifest.r1.json' })
    expect(generated.data.artifactHash).toHaveLength(64)
    expect(generated.data.assetManifest).toMatchObject({ version: '1.0' })
    expect(generated.data.assetManifest.total_cost_usd).toBeCloseTo(generated.data.totalCostUsd ?? -1, 4)
    const projectDir = join(projectsRoot, projectId)
    expect(existsSync(join(projectDir, 'artifacts', 'asset_manifest.r1.json'))).toBe(true)
    for (const asset of assets) {
      expect(asset.license).toBeTruthy()
      expect(asset.provider).toBeTruthy()
      expect(asset.generation_summary).toBeTruthy()
      expect(asset.cost_usd).toBeGreaterThanOrEqual(0)
      const fullPath = join(projectDir, String(asset.path))
      expect(existsSync(fullPath)).toBe(true)
      const raw = readFileSync(fullPath)
      expect(metadata.assetHashes[asset.id]).toMatchObject({
        path: asset.path,
        sha256: createHash('sha256').update(raw).digest('hex'),
        sizeBytes: raw.length,
      })
    }
    expect(metadata.musicStatus).toBe('not_requested')
    expect(metadata.deferredAssets.length).toBe(generated.data.deferredCount)
    expect(metadata.samples.narration.status).toBe('pending')
    expect(existsSync(join(projectDir, metadata.samples.narration.path))).toBe(true)
    expect(metadata.samples.visual).toBeTruthy()
    expect(existsSync(join(projectDir, metadata.samples.visual.path))).toBe(true)
    expect(generated.data.snapshot.project).toMatchObject({ status: 'awaiting_approval', currentStage: 'assets' })
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'assets')).toMatchObject({ status: 'awaiting_approval' })
    const costCountAfterFirst = generated.data.snapshot.costs.length
    expect(costCountAfterFirst).toBe(assets.length)
    expect(generated.data.snapshot.costs.every((cost) => cost.status === 'succeeded')).toBe(true)
    const artifactsAfterFirst = generated.data.snapshot.artifacts.length

    const callsAfterFirst = runner.calls.length
    const duplicate = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'assets-p1-gen-1' }),
    })
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({
      duplicate: true,
      artifactId: generated.data.artifactId,
      assetManifestRevision: 1,
    })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(artifactsAfterFirst)
    expect(duplicate.data.snapshot.costs).toHaveLength(costCountAfterFirst)
    expect(runner.calls).toHaveLength(callsAfterFirst)

    runner.resetCalls()
    const cached = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'assets-p1-gen-2' }),
    })
    expect(cached.status).toBe(201)
    expect(cached.data).toMatchObject({
      assetManifestRevision: 2,
      approvalStatus: 'pending',
      cachedHits: assets.length,
      generatedCount: 0,
      deferredCount: generated.data.deferredCount,
      networkUsed: false,
      paidCalls: false,
    })
    expect(cached.data.totalCostUsd).toBeCloseTo(generated.data.totalCostUsd ?? -1, 4)
    expect(runner.calls).toHaveLength(0)
    expect(cached.data.snapshot.costs).toHaveLength(costCountAfterFirst)
    expect(cached.data.snapshot.artifacts).toHaveLength(artifactsAfterFirst + 1)
    expect(existsSync(join(projectDir, 'artifacts', 'asset_manifest.r2.json'))).toBe(true)
    expect(cached.data.assetManifest.metadata).toMatchObject({ cachedHits: assets.length, generatedCount: 0 })
    expect(cached.data.snapshot.project).toMatchObject({ status: 'awaiting_approval', currentStage: 'assets' })

    const readLatest = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${projectId}`)
    expect(readLatest.status).toBe(200)
    expect(readLatest.data).toMatchObject({
      assetManifestRevision: 2,
      approvalStatus: 'pending',
      artifactHash: cached.data.artifactHash,
    })
    expect(readLatest.data.assetManifest).toEqual(cached.data.assetManifest)
    const targetAsset = assets[0]
    const readAsset = await api<{
      assetId: string
      asset: Record<string, any>
      assetIndex: number
      assetCount: number
    }>(base, `.openmontage.project.assets?id=${projectId}&assetId=${encodeURIComponent(String(targetAsset.id))}`)
    expect(readAsset.status).toBe(200)
    expect(readAsset.data).toMatchObject({ assetId: targetAsset.id, assetIndex: 0, assetCount: assets.length })
    expect(readAsset.data.asset).toEqual(targetAsset)
    const unknownAsset = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.assets?id=${projectId}&assetId=asset-missing`,
    )
    expect(unknownAsset.status).toBe(422)
    expect(unknownAsset.data.code).toBe('ASSET_UNKNOWN_REFERENCE')
    expect(unknownAsset.data.details?.reason).toBe('unknown_asset_id')

    const targetPath = join(projectDir, String(targetAsset.path))
    const originalBytes = readFileSync(targetPath)
    const tampered = Buffer.from(originalBytes)
    tampered[tampered.length - 1] ^= 0xff
    writeFileSync(targetPath, tampered)
    const tamperedRead = await api<{ code: string }>(base, `.openmontage.project.assets?id=${projectId}`)
    expect(tamperedRead.status).toBe(409)
    expect(tamperedRead.data.code).toBe('ASSET_ARTIFACT_INVALID')
    unlinkSync(targetPath)
    const missingFileRead = await api<{ code: string }>(base, `.openmontage.project.assets?id=${projectId}`)
    expect(missingFileRead.status).toBe(409)
    expect(missingFileRead.data.code).toBe('ASSET_ARTIFACT_INVALID')
    writeFileSync(targetPath, originalBytes)

    const revisionBeforeApprove = cached.data.snapshot.project.revision
    const badApprove = await api<{ code: string; details?: { field?: string } }>(
      base,
      `.openmontage.project.approve?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'assets-p1-approve-bad-hash',
          expectedRevision: revisionBeforeApprove,
          stageKey: 'assets',
          stageRevision: 1,
          comment: '哈希不一致',
          artifactHash: '0'.repeat(64),
        }),
      },
    )
    expect(badApprove.status).toBe(409)
    expect(badApprove.data.code).toBe('APPROVAL_HASH_MISMATCH')
    expect(badApprove.data.details?.field).toBe('artifactHash')

    const approved = await api<AssetsResponse & {
      approval: { decision: string; artifactHash: string }
      reviewedArtifactHash: string
      approvedArtifactHash: string
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'assets-p1-approve',
        expectedRevision: revisionBeforeApprove,
        stageKey: 'assets',
        stageRevision: 1,
        comment: '批准素材清单',
        actor: 'reviewer',
        artifactHash: cached.data.artifactHash,
      }),
    })
    expect(approved.status).toBe(200)
    expect(approved.data).toMatchObject({
      assetManifestRevision: 3,
      reviewedArtifactHash: cached.data.artifactHash,
      networkUsed: false,
      paidCalls: false,
      approval: { decision: 'approved', artifactHash: cached.data.artifactHash },
    })
    expect(approved.data.approvedArtifactHash).toHaveLength(64)
    expect(approved.data.artifact.artifactRevision).toBe(3)
    const approvedMeta = approved.data.assetManifest.metadata as Record<string, any>
    expect(approvedMeta).toMatchObject({
      generationMode: 'approved-asset-manifest',
      approvalStatus: 'approved',
      reviewedArtifactHash: cached.data.artifactHash,
      assetManifestRevision: 3,
    })
    expect(approvedMeta.samples.narration.status).toBe('approved')
    expect(approvedMeta.samples.visual.status).toBe('approved')
    const approvedAssets = approved.data.assetManifest.assets as Array<Record<string, any>>
    for (const narrationAsset of approvedAssets.filter((asset) => asset.source_tool === 'tts_selector')) {
      expect(narrationAsset.voice_performance).toMatchObject({
        sample_approved: true,
        review_notes: 'approved_in_asset_manifest',
      })
    }
    expect(approved.data.snapshot.stages.find((stage) => stage.stageKey === 'assets')).toMatchObject({
      status: 'approved',
      checkpointHash: approved.data.approvedArtifactHash,
    })
    expect(approved.data.snapshot.costs).toHaveLength(costCountAfterFirst)
    expect(existsSync(join(projectDir, 'artifacts', 'asset_manifest.r3.json'))).toBe(true)
    const readApproved = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${projectId}`)
    expect(readApproved.status).toBe(200)
    expect(readApproved.data).toMatchObject({
      approvalStatus: 'approved',
      assetManifestRevision: 3,
      artifactHash: approved.data.approvedArtifactHash,
    })

    const repeatApprove = await api<{ code: string }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'assets-p1-approve-repeat',
        expectedRevision: approved.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
        comment: '重复审批',
        artifactHash: approved.data.approvedArtifactHash,
      }),
    })
    expect(repeatApprove.status).toBe(422)
    expect(repeatApprove.data.code).toBe('ASSET_APPROVAL_INVALID')

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(projectId, 'compose', 1)
      repo.updateProject(projectId, current.revision, { status: 'draft' })
    })
    const composeRun = await api<{ taskId?: string; code?: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'assets-p1-run-compose',
        expectedRevision: approved.data.snapshot.project.revision + 1,
        stageKey: 'compose',
        stageRevision: 1,
      }),
    })
    expect(composeRun.status).toBe(202)
    expect(composeRun.data.taskId).toBeTruthy()

    const second = await createApprovedProject(
      'assets-p2',
      '虚构素材驳回 API 项目',
      '虚构主题：驳回素材清单后不得进入合成阶段',
    )
    const secondId = second.projectId
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(secondId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(secondId, 'compose', 1)
      repo.updateProject(secondId, current.revision, { status: 'draft' })
    })
    const missingManifestRun = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.run?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'assets-p2-run-compose-missing',
          expectedRevision: second.revision + 1,
          stageKey: 'compose',
          stageRevision: 1,
        }),
      },
    )
    expect(missingManifestRun.status).toBe(409)
    expect(missingManifestRun.data.code).toBe('ASSET_APPROVAL_REQUIRED')
    expect(missingManifestRun.data.details?.reason).toBe('asset_manifest_missing')

    const secondGenerated = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'assets-p2-gen-1' }),
    })
    expect(secondGenerated.status).toBe(201)
    expect(secondGenerated.data.assetManifestRevision).toBe(1)
    const rejected = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number } }
    }>(base, `.openmontage.project.reject?id=${secondId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'assets-p2-reject',
        expectedRevision: secondGenerated.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
        comment: '素材样本需重做',
        actor: 'reviewer',
        artifactHash: secondGenerated.data.artifactHash,
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    const rejectedRead = await api<AssetsResponse>(base, `.openmontage.project.assets?id=${secondId}`)
    expect(rejectedRead.status).toBe(200)
    expect(rejectedRead.data).toMatchObject({ approvalStatus: 'rejected', assetManifestRevision: 1 })
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(secondId)
      if (!current) throw new Error('missing project')
      repo.updateProject(secondId, current.revision, { status: 'draft' })
    })
    const blockedAfterReject = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.run?id=${secondId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'assets-p2-run-compose-rejected',
          expectedRevision: rejected.data.snapshot.project.revision + 1,
          stageKey: 'compose',
          stageRevision: 1,
        }),
      },
    )
    expect(blockedAfterReject.status).toBe(409)
    expect(blockedAfterReject.data.code).toBe('ASSET_APPROVAL_REQUIRED')
    expect(blockedAfterReject.data.details?.reason).toBe('not_approved')
  }, 90_000)

  it('regenerates a single scene through Host API preserving unrelated assets, supports re-approval and blocks stale downstream edits', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-regen-${randomUUID()}`)
    roots.push(dataRoot)
    writeScenePlanApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({
      dualRuntime: true,
      tools: {
        tts_selector: 'available',
        image_selector: 'available',
        video_selector: 'available',
        music_gen: 'available',
        diagram_gen: 'available',
        code_snippet: 'available',
        math_animate: 'available',
        video_compose: 'available',
        audio_mixer: 'available',
        video_stitch: 'available',
      },
    }))
    const runner = createSyntheticAssetToolRunner({
      costUsdByTool: {
        image_selector: 0.12,
        diagram_gen: 0.08,
        code_snippet: 0.05,
        video_selector: 0.3,
        music_gen: 0.2,
      },
    })
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: createSyntheticTtsMeasurer(),
      openmontageAssetToolRunner: runner,
      openmontageNarrationRunner: runner,
    })
    const base = await startHarnessServer(harness.routes)

    type ProjectSnapshot = {
      project: { status: string; revision: number }
      stages: Array<{ stageKey: string; status: string; checkpointHash?: string | null }>
      artifacts: unknown[]
      costs?: unknown[]
    }
    type AssetsFull = {
      artifact: { id: string; artifactRevision: number; relativePath: string }
      artifactId: string
      artifactHash: string
      assetManifest: Record<string, any>
      assetManifestRevision: number
      approvalStatus: string
      approvalRequired?: boolean
      assetCount?: number
      totalCostUsd?: number
      cachedHits?: number
      generatedCount?: number
      deferredCount?: number
      samples?: Record<string, any>
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
      previousArtifactId?: string
      previousArtifactRevision?: number
      sceneId?: string
      regeneratedAssetIds?: string[]
      preservedAssetIds?: string[]
      snapshot: ProjectSnapshot
    }
    const createPayload = (clientRequestId: string, title: string, topic: string) => JSON.stringify({
      clientRequestId,
      title,
      pipeline: 'scene-plan-demo',
      topic,
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(true),
    })

    const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: createPayload('regen-create', '虚构单镜头重生成 API 项目', '虚构主题：单镜头重做保留无关资产'),
    })
    expect(created.status).toBe(201)
    const projectId = created.data.project.id
    expect((await api(base, `.openmontage.project.research?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-research' }),
    })).status).toBe(201)
    const proposal = await api<{ artifactHash: string; snapshot: ProjectSnapshot }>(
      base, `.openmontage.project.proposal?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'regen-proposal' }) },
    )
    expect(proposal.status).toBe(201)
    expect((await api(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'regen-proposal-approve',
        expectedRevision: proposal.data.snapshot.project.revision,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '批准方案',
        renderRuntime: 'hyperframes',
        artifactHash: proposal.data.artifactHash,
      }),
    })).status).toBe(200)
    const script = await api<{ artifactId: string; artifactHash: string; snapshot: ProjectSnapshot }>(
      base, `.openmontage.project.script?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'regen-script' }) },
    )
    expect(script.status).toBe(201)
    const scriptApproved = await api<{
      artifact: { id: string; artifactRevision: number }
      snapshot: ProjectSnapshot
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'regen-script-approve',
        expectedRevision: script.data.snapshot.project.revision,
        stageKey: 'script',
        stageRevision: 1,
        comment: '批准剧本',
        actor: 'reviewer',
        artifactHash: script.data.artifactHash,
      }),
    })
    expect(scriptApproved.status).toBe(200)
    expect(scriptApproved.data.artifact.artifactRevision).toBe(2)
    const scenePlan = await api<{ artifactId: string; artifactHash: string; snapshot: ProjectSnapshot }>(
      base, `.openmontage.project.scene-plan?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'regen-scene-plan' }) },
    )
    expect(scenePlan.status).toBe(201)
    const sceneApproved = await api<{ snapshot: ProjectSnapshot }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'regen-scene-plan-approve',
        expectedRevision: scenePlan.data.snapshot.project.revision,
        stageKey: 'scene_plan',
        stageRevision: 1,
        comment: '批准分镜',
        actor: 'reviewer',
        artifactHash: scenePlan.data.artifactHash,
      }),
    })
    expect(sceneApproved.status).toBe(200)
    const generated = await api<AssetsFull>(base, `.openmontage.project.assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-assets-gen' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data.assetManifestRevision).toBe(1)
    const assets = generated.data.assetManifest.assets as Array<Record<string, any>>
    const targetVisual = assets.find((asset) => asset.source_tool !== 'tts_selector')
    expect(targetVisual).toBeTruthy()
    const sceneId = String(targetVisual!.scene_id)
    const targetIds = assets
      .filter((asset) => asset.source_tool !== 'tts_selector' && String(asset.scene_id) === sceneId)
      .map((asset) => String(asset.id))
    expect(targetIds.length).toBeGreaterThan(0)
    const preservedIds = assets.filter((asset) => !targetIds.includes(String(asset.id))).map((asset) => String(asset.id))
    expect(preservedIds.length).toBeGreaterThan(0)
    const projectDir = join(projectsRoot, projectId)
    const originalBytes = new Map<string, Buffer>()
    for (const asset of assets) {
      originalBytes.set(String(asset.id), readFileSync(join(projectDir, String(asset.path))))
    }
    const oldCostById = new Map(assets.map((asset) => [String(asset.id), Number(asset.cost_usd)]))
    const preservedCost = preservedIds.reduce((sum, id) => sum + (oldCostById.get(id) ?? 0), 0)

    expect((await api(base, `.openmontage.project.assets?id=${projectId}&artifactId=${encodeURIComponent(generated.data.artifactId)}`)).status).toBe(200)
    const scriptVersionR1 = await api<{ scriptRevision: number }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${encodeURIComponent(script.data.artifactId)}`,
    )
    expect(scriptVersionR1.status).toBe(200)
    expect(scriptVersionR1.data.scriptRevision).toBe(1)
    const sceneVersionR1 = await api<{ scenePlanRevision: number }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}&artifactId=${encodeURIComponent(scenePlan.data.artifactId)}`,
    )
    expect(sceneVersionR1.status).toBe(200)
    expect(sceneVersionR1.data.scenePlanRevision).toBe(1)

    const secretPath = join(dataRoot, 'outside-secret.txt')
    const secretMarker = `OUTSIDE_SECRET_${randomUUID()}`
    writeFileSync(secretPath, secretMarker, 'utf8')
    const traversalRead = await api<{ code?: string; error?: string }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${encodeURIComponent('../../../../outside-secret.txt')}`,
    )
    expect(traversalRead.status).toBe(404)
    expect(JSON.stringify(traversalRead.data)).not.toContain(secretMarker)
    const assetTraversal = await api<{ code?: string; error?: string }>(
      base,
      `.openmontage.project.assets?id=${projectId}&assetId=${encodeURIComponent('../../outside-secret.txt')}`,
    )
    expect(assetTraversal.status).toBe(422)
    expect(JSON.stringify(assetTraversal.data)).not.toContain(secretMarker)
    const other = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: createPayload('regen-other-create', '虚构隔离项目', '虚构主题：跨项目产物访问隔离'),
    })
    expect(other.status).toBe(201)
    const crossProjectRead = await api<{ code?: string; error?: string }>(
      base,
      `.openmontage.project.script?id=${other.data.project.id}&artifactId=${encodeURIComponent(script.data.artifactId)}`,
    )
    expect(crossProjectRead.status).toBe(404)
    expect(JSON.stringify(crossProjectRead.data)).not.toContain(secretMarker)

    const firstApproval = await api<AssetsFull & {
      approval: { decision: string; artifactHash: string }
      approvedArtifactHash: string
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'regen-assets-approve-1',
        expectedRevision: generated.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
        comment: '批准素材清单（首轮）',
        actor: 'reviewer',
        artifactHash: generated.data.artifactHash,
      }),
    })
    expect(firstApproval.status).toBe(200)
    expect(firstApproval.data).toMatchObject({
      assetManifestRevision: 2,
      approval: { decision: 'approved', artifactHash: generated.data.artifactHash },
    })
    expect(firstApproval.data.assetManifest.metadata).toMatchObject({ approvalStatus: 'approved' })
    expect(firstApproval.data.approvedArtifactHash).toHaveLength(64)
    const approvedArtifactId = firstApproval.data.artifact.id
    expect(approvedArtifactId).toBeTruthy()

    runner.resetCalls()
    const staleRegen = await api<{ code: string }>(base, `.openmontage.project.assets.regenerate?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-stale', sceneId, expectedArtifactRevision: 1 }),
    })
    expect(staleRegen.status).toBe(409)
    expect(staleRegen.data.code).toBe('REVISION_CONFLICT')
    const unknownScene = await api<{ code: string }>(base, `.openmontage.project.assets.regenerate?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-unknown-scene', sceneId: 'ghost-scene', expectedArtifactRevision: 2 }),
    })
    expect(unknownScene.status).toBe(422)
    expect(unknownScene.data.code).toBe('ASSET_UNKNOWN_REFERENCE')
    expect(runner.calls).toHaveLength(0)

    const regenerated = await api<AssetsFull & {
      previousArtifactId: string
      previousArtifactRevision: number
      sceneId: string
      regeneratedAssetIds: string[]
      preservedAssetIds: string[]
    }>(base, `.openmontage.project.assets.regenerate?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-1', sceneId, expectedArtifactRevision: 2 }),
    })
    expect(regenerated.status).toBe(201)
    expect(regenerated.data).toMatchObject({
      sceneId,
      assetManifestRevision: 3,
      approvalStatus: 'pending',
      approvalRequired: true,
      previousArtifactId: approvedArtifactId,
      previousArtifactRevision: 2,
      generatedCount: targetIds.length,
      cachedHits: 0,
      paidCalls: true,
      networkUsed: false,
      duplicate: false,
    })
    expect([...regenerated.data.preservedAssetIds].sort()).toEqual([...preservedIds].sort())
    expect(regenerated.data.regeneratedAssetIds).toHaveLength(targetIds.length)
    expect(regenerated.data.regeneratedAssetIds!.every((id) => !targetIds.includes(id))).toBe(true)
    expect(regenerated.data.snapshot.project).toMatchObject({ status: 'awaiting_approval' })
    expect(regenerated.data.snapshot.stages.find((stage) => stage.stageKey === 'assets')).toMatchObject({ status: 'awaiting_approval' })
    expect(runner.calls).toHaveLength(targetIds.length)
    expect(runner.calls.every((call) => call.toolName !== 'tts_selector')).toBe(true)
    expect(runner.calls.every((call) => regenerated.data.regeneratedAssetIds!.includes(String(call.assetId)))).toBe(true)

    const nextManifest = regenerated.data.assetManifest as Record<string, any>
    const nextAssets = nextManifest.assets as Array<Record<string, any>>
    const nextMetadata = nextManifest.metadata as Record<string, any>
    expect(nextMetadata.approvalStatus).toBe('pending')
    expect(nextMetadata.regeneration).toMatchObject({
      sceneId,
      previousArtifactId: approvedArtifactId,
      previousArtifactRevision: 2,
      regeneratedAssetIds: regenerated.data.regeneratedAssetIds,
      preservedAssetIds: regenerated.data.preservedAssetIds,
    })
    for (const targetId of targetIds) {
      expect(nextAssets.some((asset) => asset.id === targetId)).toBe(false)
    }
    for (const preservedId of preservedIds) {
      const oldAsset = assets.find((asset) => asset.id === preservedId)!
      const keptAsset = nextAssets.find((asset) => asset.id === preservedId)
      expect(keptAsset).toBeTruthy()
      expect(keptAsset!.path).toBe(oldAsset.path)
      expect(keptAsset!.cost_usd).toBe(oldAsset.cost_usd)
      expect(readFileSync(join(projectDir, String(oldAsset.path))).equals(originalBytes.get(preservedId)!)).toBe(true)
    }
    for (const regeneratedId of regenerated.data.regeneratedAssetIds!) {
      const entry = nextAssets.find((asset) => asset.id === regeneratedId)
      expect(entry).toBeTruthy()
      expect(String(entry!.path)).toMatch(/-r3\./)
      expect(existsSync(join(projectDir, String(entry!.path)))).toBe(true)
    }
    for (const oldAsset of assets) {
      expect(existsSync(join(projectDir, String(oldAsset.path)))).toBe(true)
    }
    const newCostSum = regenerated.data.regeneratedAssetIds!.reduce((sum, id) => {
      const asset = nextAssets.find((item) => item.id === id)!
      return sum + Number(asset.cost_usd)
    }, 0)
    expect(regenerated.data.totalCostUsd).toBeCloseTo(preservedCost + newCostSum, 4)
    expect(nextManifest.total_cost_usd).toBeCloseTo(preservedCost + newCostSum, 4)
    expect(nextMetadata.samples.narration.status).toBe('pending')

    const callsAfterRegen = runner.calls.length
    const costsAfterRegen = regenerated.data.snapshot.costs?.length
    const duplicateRegen = await api<AssetsFull & {
      regeneratedAssetIds: string[]
      preservedAssetIds: string[]
    }>(base, `.openmontage.project.assets.regenerate?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regen-1', sceneId, expectedArtifactRevision: 2 }),
    })
    expect(duplicateRegen.status).toBe(201)
    expect(duplicateRegen.data.duplicate).toBe(true)
    expect(duplicateRegen.data.assetManifestRevision).toBe(3)
    expect(duplicateRegen.data.regeneratedAssetIds).toEqual(regenerated.data.regeneratedAssetIds)
    expect(duplicateRegen.data.preservedAssetIds).toEqual(regenerated.data.preservedAssetIds)
    expect(duplicateRegen.data.snapshot.artifacts).toHaveLength(regenerated.data.snapshot.artifacts.length)
    expect(duplicateRegen.data.snapshot.costs?.length).toBe(costsAfterRegen)
    expect(runner.calls).toHaveLength(callsAfterRegen)

    const oldAssetVersionRead = await api<AssetsFull>(
      base,
      `.openmontage.project.assets?id=${projectId}&artifactId=${encodeURIComponent(generated.data.artifactId)}`,
    )
    expect(oldAssetVersionRead.status).toBe(200)
    expect(oldAssetVersionRead.data.assetManifestRevision).toBe(1)
    expect(oldAssetVersionRead.data.assetManifest).toEqual(generated.data.assetManifest)
    const approvedAssetVersionRead = await api<AssetsFull>(
      base,
      `.openmontage.project.assets?id=${projectId}&artifactId=${encodeURIComponent(approvedArtifactId)}`,
    )
    expect(approvedAssetVersionRead.status).toBe(200)
    expect(approvedAssetVersionRead.data.assetManifestRevision).toBe(2)
    expect(approvedAssetVersionRead.data.assetManifest).toEqual(firstApproval.data.assetManifest)
    const regeneratedVersionRead = await api<AssetsFull>(
      base,
      `.openmontage.project.assets?id=${projectId}&artifactId=${encodeURIComponent(regenerated.data.artifactId)}`,
    )
    expect(regeneratedVersionRead.status).toBe(200)
    expect(regeneratedVersionRead.data.assetManifestRevision).toBe(3)
    expect(regeneratedVersionRead.data.assetManifest).toEqual(regenerated.data.assetManifest)

    const reapproved = await api<AssetsFull & {
      approval: { decision: string; artifactHash: string }
      approvedArtifactHash: string
    }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'regen-assets-approve-2',
        expectedRevision: regenerated.data.snapshot.project.revision,
        stageKey: 'assets',
        stageRevision: 1,
        comment: '重新批准单镜头重生成素材清单',
        actor: 'reviewer',
        artifactHash: regenerated.data.artifactHash,
      }),
    })
    expect(reapproved.status).toBe(200)
    expect(reapproved.data).toMatchObject({
      assetManifestRevision: 4,
      approval: { decision: 'approved', artifactHash: regenerated.data.artifactHash },
    })
    expect(reapproved.data.approvedArtifactHash).toHaveLength(64)
    expect(reapproved.data.assetManifest.metadata).toMatchObject({ approvalStatus: 'approved' })
    expect(reapproved.data.assetManifest.metadata.samples.narration.status).toBe('approved')
    expect(reapproved.data.snapshot.stages.find((stage) => stage.stageKey === 'assets')).toMatchObject({
      status: 'approved',
      checkpointHash: reapproved.data.approvedArtifactHash,
    })

    const latestScriptBeforeEdit = await api<{ artifactId: string; scriptRevision: number; script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}`,
    )
    expect(latestScriptBeforeEdit.status).toBe(200)
    expect(latestScriptBeforeEdit.data.artifactId).toBe(scriptApproved.data.artifact.id)
    expect(latestScriptBeforeEdit.data.scriptRevision).toBe(2)
    const editedScript = JSON.parse(JSON.stringify(latestScriptBeforeEdit.data.script)) as Record<string, any>
    editedScript.sections[0].text = `${editedScript.sections[0].text}（已批准后修改）`
    if (editedScript.sections[0].delivery_cues?.provider_text) {
      editedScript.sections[0].delivery_cues.provider_text = editedScript.sections[0].text
    }
    const revisedAfterApproval = await api<{
      artifactId: string
      scriptRevision: number
      approvalStatus: string
      script: Record<string, any>
      snapshot: ProjectSnapshot
    }>(base, `.openmontage.project.script?id=${projectId}&artifactId=${encodeURIComponent(latestScriptBeforeEdit.data.artifactId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        clientRequestId: 'regen-script-edit-after-approval',
        expectedArtifactRevision: 2,
        script: editedScript,
      }),
    })
    expect(revisedAfterApproval.status).toBe(200)
    expect(revisedAfterApproval.data.scriptRevision).toBe(3)
    expect(revisedAfterApproval.data.approvalStatus).toBe('pending')
    expect(revisedAfterApproval.data.snapshot.project.status).toBe('awaiting_approval')
    const oldApprovedScriptRead = await api<{ scriptRevision: number; approvalStatus: string }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${encodeURIComponent(scriptApproved.data.artifact.id)}`,
    )
    expect(oldApprovedScriptRead.status).toBe(200)
    expect(oldApprovedScriptRead.data).toMatchObject({ scriptRevision: 2, approvalStatus: 'approved' })
    const revisedScriptRead = await api<{ scriptRevision: number; approvalStatus: string; script: Record<string, any> }>(
      base,
      `.openmontage.project.script?id=${projectId}&artifactId=${encodeURIComponent(revisedAfterApproval.data.artifactId)}`,
    )
    expect(revisedScriptRead.status).toBe(200)
    expect(revisedScriptRead.data).toMatchObject({ scriptRevision: 3, approvalStatus: 'pending' })
    expect(revisedScriptRead.data.script.sections[0].text).toContain('（已批准后修改）')

    const callsBeforeStaleDownstream = runner.calls.length
    const staleScenePlan = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.scene-plan?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'regen-scene-plan-after-script-edit' }) },
    )
    expect(staleScenePlan.status).toBe(409)
    expect(staleScenePlan.data.code).toBe('SCENE_PLAN_BLOCKED')
    expect(staleScenePlan.data.details?.reason).toBe('script_not_approved')
    const staleAssets = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.assets.regenerate?id=${projectId}`,
      {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: 'regen-assets-after-script-edit', sceneId, expectedArtifactRevision: 4 }),
      },
    )
    expect(staleAssets.status).toBe(409)
    expect(staleAssets.data.code).toBe('ASSET_BLOCKED')
    expect(staleAssets.data.details?.reason).toBe('scene_plan_not_approved')
    expect(runner.calls).toHaveLength(callsBeforeStaleDownstream)
  }, 120_000)

  it('generates, reads, validates and approves edit decisions through Host API', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-edit-${randomUUID()}`)
    roots.push(dataRoot)
    writeEditApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({
      dualRuntime: true,
      tools: {
        tts_selector: 'available',
        image_selector: 'available',
        video_selector: 'available',
        music_gen: 'available',
        diagram_gen: 'available',
        code_snippet: 'available',
        math_animate: 'available',
        video_compose: 'available',
        audio_mixer: 'available',
        video_stitch: 'available',
      },
    }))
    const runner = createSyntheticAssetToolRunner({
      costUsdByTool: {
        image_selector: 0.12,
        diagram_gen: 0.08,
        code_snippet: 0.05,
        video_selector: 0.3,
        music_gen: 0.2,
      },
      visualDimensionsByTool: {
        diagram_gen: { width: 720, height: 1280 },
        code_snippet: { width: 720, height: 1280 },
        image_selector: { width: 720, height: 1280 },
      },
    })
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: createSyntheticTtsMeasurer(),
      openmontageAssetToolRunner: runner,
      openmontageNarrationRunner: runner,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.edit?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'edit-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    type EditResponse = {
      artifact: { id: string; type?: string; artifactRevision: number; relativePath: string }
      artifactId: string
      editDecisions: Record<string, any>
      editDecisionsRevision: number
      artifactHash: string
      approvalStatus: string
      approvalRequired?: boolean
      timeline: Record<string, any>
      subtitles: Record<string, any>
      audioMix: Record<string, any>
      runtimeCards: Array<Record<string, any>>
      cutCount: number
      narrationSegmentCount: number
      musicUsed: boolean
      renderRuntime: string
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string; checkpointHash?: string | null }>
        artifacts: Array<{ id: string; type: string; artifactRevision: number }>
      }
    }

    const createEditReadyProject = async (
      prefix: string,
      pipeline: string,
      title: string,
      topic: string,
    ): Promise<{ projectId: string; revision: number }> => {
      const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-create`,
          title,
          pipeline,
          topic,
          language: 'zh-CN',
          durationSec: 30,
          aspectRatio: '9:16',
          fps: 24,
          budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
          researchSources: syntheticResearchSources(true),
        }),
      })
      expect(created.status).toBe(201)
      const id = created.data.project.id
      expect((await api(base, `.openmontage.project.research?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-research` }),
      })).status).toBe(201)
      const proposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.proposal?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-proposal` }) },
      )
      expect(proposal.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-proposal-approve`,
          expectedRevision: proposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案',
          renderRuntime: 'hyperframes',
          artifactHash: proposal.data.artifactHash,
        }),
      })).status).toBe(200)
      const script = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.script?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-script` }) },
      )
      expect(script.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-script-approve`,
          expectedRevision: script.data.snapshot.project.revision,
          stageKey: 'script',
          stageRevision: 1,
          comment: '批准剧本',
          actor: 'reviewer',
          artifactHash: script.data.artifactHash,
        }),
      })).status).toBe(200)
      const scenePlan = await api<{
        artifactId: string
        artifactHash: string
        scenePlan: Record<string, any>
        scenePlanRevision: number
        snapshot: { project: { revision: number } }
      }>(base, `.openmontage.project.scene-plan?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-scene-plan` }),
      })
      expect(scenePlan.status).toBe(201)
      const plan = JSON.parse(JSON.stringify(scenePlan.data.scenePlan)) as Record<string, any>
      const providers = plan.metadata.availableAssetProviders as Record<string, string>
      for (const scene of plan.scenes as Array<Record<string, any>>) {
        const required = Array.isArray(scene.required_assets) ? scene.required_assets : []
        scene.required_assets = required
        if (!required.some((asset: Record<string, any>) => asset.tool === 'diagram_gen') && providers.diagram_gen) {
          required.push({
            type: 'diagram',
            description: '验证用本地流程图素材',
            source: 'generate',
            tool: 'diagram_gen',
            provider: providers.diagram_gen,
          })
        }
      }
      const firstScene = plan.scenes[0] as Record<string, any>
      const firstRequired = Array.isArray(firstScene.required_assets) ? firstScene.required_assets : []
      firstScene.required_assets = firstRequired
      if (!firstRequired.some((asset: Record<string, any>) => asset.tool === 'music_gen') && providers.music_gen) {
        firstRequired.push({
          type: 'music',
          description: '验证用本地背景配乐',
          source: 'generate',
          tool: 'music_gen',
          provider: providers.music_gen,
        })
      }
      const revisedPlan = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.scene-plan?id=${id}&artifactId=${encodeURIComponent(scenePlan.data.artifactId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            clientRequestId: `${prefix}-scene-plan-revise`,
            expectedArtifactRevision: scenePlan.data.scenePlanRevision,
            scenePlan: plan,
          }),
        },
      )
      expect(revisedPlan.status).toBe(200)
      const sceneApproved = await api<{ snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.approve?id=${id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientRequestId: `${prefix}-scene-plan-approve`,
            expectedRevision: revisedPlan.data.snapshot.project.revision,
            stageKey: 'scene_plan',
            stageRevision: 1,
            comment: '批准分镜',
            actor: 'reviewer',
            artifactHash: revisedPlan.data.artifactHash,
          }),
        },
      )
      expect(sceneApproved.status).toBe(200)
      const assets = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.assets?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-assets` }) },
      )
      expect(assets.status).toBe(201)
      const assetsApproved = await api<{ snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.approve?id=${id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientRequestId: `${prefix}-assets-approve`,
            expectedRevision: assets.data.snapshot.project.revision,
            stageKey: 'assets',
            stageRevision: 1,
            comment: '批准素材清单',
            actor: 'reviewer',
            artifactHash: assets.data.artifactHash,
          }),
        },
      )
      expect(assetsApproved.status).toBe(200)
      return { projectId: id, revision: assetsApproved.data.snapshot.project.revision }
    }

    const first = await createEditReadyProject(
      'edit-p1',
      'edit-demo',
      '虚构剪辑 API 项目',
      '虚构主题：固定时段排练如何提升到场率',
    )
    const projectId = first.projectId
    const projectDir = join(projectsRoot, projectId)

    const missingRead = await api<{ code: string }>(base, `.openmontage.project.edit?id=${projectId}`)
    expect(missingRead.status).toBe(404)
    expect(missingRead.data.code).toBe('EDIT_ARTIFACT_NOT_FOUND')

    const badBody = await api<{ code: string }>(base, `.openmontage.project.edit?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'edit-p1-bad-field', unexpected: true }),
    })
    expect(badBody.status).toBe(422)
    expect(badBody.data.code).toBe('VALIDATION_ERROR')

    const generated = await api<EditResponse>(base, `.openmontage.project.edit?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'edit-p1-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      editDecisionsRevision: 1,
      approvalStatus: 'not_required',
      approvalRequired: false,
      renderRuntime: 'hyperframes',
      musicUsed: true,
      networkUsed: false,
      paidCalls: false,
      duplicate: false,
    })
    expect(generated.data.artifact).toMatchObject({
      artifactRevision: 1,
      relativePath: 'artifacts/edit_decisions.r1.json',
    })
    expect(generated.data.artifactHash).toHaveLength(64)
    const doc = generated.data.editDecisions
    const meta = doc.metadata as Record<string, any>
    expect(doc.version).toBe('1.0')
    expect(doc.render_runtime).toBe('hyperframes')
    expect(meta.timingSource).toBe('ffprobe_measured')
    expect(meta.musicStatus).toBe('mixed')
    expect(generated.data.cutCount).toBeGreaterThan(0)
    expect(generated.data.narrationSegmentCount).toBeGreaterThan(0)
    expect(doc.cuts).toHaveLength(generated.data.cutCount)
    expect(generated.data.timeline.totalDurationMs).toBeGreaterThan(0)
    expect(existsSync(join(projectDir, 'artifacts', 'edit_decisions.r1.json'))).toBe(true)
    expect(generated.data.subtitles).toMatchObject({
      enabled: true,
      format: 'srt',
      path: 'assets/subtitles/edit.r1.srt',
    })
    const srtPath = join(projectDir, String(generated.data.subtitles.path))
    expect(existsSync(srtPath)).toBe(true)
    expect(readFileSync(srtPath, 'utf8')).toContain('-->')
    expect(generated.data.audioMix).toMatchObject({
      hasAudio: true,
      musicIncluded: true,
      path: 'assets/audio/edit.mix.r1.wav',
    })
    const mixPath = join(projectDir, String(generated.data.audioMix.path))
    expect(readFileSync(mixPath).subarray(0, 4).toString('ascii')).toBe('RIFF')
    const mixProbe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mixPath,
    ], { encoding: 'utf8', timeout: 15_000 })) as Record<string, any>
    const audioStream = (mixProbe.streams as Array<Record<string, any>>).find((stream) => stream.codec_type === 'audio')
    expect(audioStream).toMatchObject({ sample_rate: '48000', channels: 2 })
    expect(Number(mixProbe.format.duration)).toBeCloseTo(Number(generated.data.timeline.totalDurationSeconds), 1)
    expect(generated.data.snapshot.project).toMatchObject({ status: 'draft', currentStage: 'edit' })
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'edit')).toMatchObject({ status: 'succeeded' })
    expect(generated.data.snapshot.artifacts.some((artifact) => artifact.type === 'edit_decisions')).toBe(true)

    const artifactsAfterFirst = generated.data.snapshot.artifacts.length
    const duplicate = await api<EditResponse>(base, `.openmontage.project.edit?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'edit-p1-gen-1' }),
    })
    expect(duplicate.status).toBe(201)
    expect(duplicate.data).toMatchObject({
      duplicate: true,
      artifactId: generated.data.artifactId,
      editDecisionsRevision: 1,
    })
    expect(duplicate.data.snapshot.artifacts).toHaveLength(artifactsAfterFirst)

    const readLatest = await api<EditResponse>(base, `.openmontage.project.edit?id=${projectId}`)
    expect(readLatest.status).toBe(200)
    expect(readLatest.data).toMatchObject({
      artifactId: generated.data.artifactId,
      editDecisionsRevision: 1,
      artifactHash: generated.data.artifactHash,
      approvalStatus: 'not_required',
    })
    expect(readLatest.data.editDecisions).toEqual(doc)
    const readSpecific = await api<EditResponse>(
      base,
      `.openmontage.project.edit?id=${projectId}&artifactId=${encodeURIComponent(generated.data.artifactId)}`,
    )
    expect(readSpecific.status).toBe(200)
    expect(readSpecific.data.artifactId).toBe(generated.data.artifactId)
    const unknownArtifact = await api<{ code: string }>(
      base,
      `.openmontage.project.edit?id=${projectId}&artifactId=artifact-missing`,
    )
    expect(unknownArtifact.status).toBe(404)
    expect(unknownArtifact.data.code).toBe('EDIT_ARTIFACT_NOT_FOUND')

    const originalSrt = readFileSync(srtPath, 'utf8')
    writeFileSync(
      srtPath,
      originalSrt.replace(/(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})/, '00:00:00,000 --> 99:59:59,000'),
      'utf8',
    )
    const outOfBounds = await api<{ code: string; details?: { reason?: string } }>(base, `.openmontage.project.edit?id=${projectId}`)
    expect(outOfBounds.status).toBe(422)
    expect(outOfBounds.data.code).toBe('EDIT_SUBTITLE_OUT_OF_BOUNDS')
    expect(outOfBounds.data.details?.reason).toBe('subtitle_out_of_bounds')
    writeFileSync(srtPath, originalSrt, 'utf8')

    const editArtifactPath = join(projectDir, 'artifacts', 'edit_decisions.r1.json')
    const originalArtifact = readFileSync(editArtifactPath, 'utf8')
    const tampered = JSON.parse(originalArtifact) as Record<string, any>
    tampered.render_runtime = 'remotion'
    writeFileSync(editArtifactPath, JSON.stringify(tampered, null, 2), 'utf8')
    const tamperedRead = await api<{ code: string }>(base, `.openmontage.project.edit?id=${projectId}`)
    expect(tamperedRead.status).toBe(409)
    expect(tamperedRead.data.code).toBe('EDIT_ARTIFACT_INVALID')
    writeFileSync(editArtifactPath, originalArtifact, 'utf8')

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(projectId, 'compose', 1)
      repo.updateProject(projectId, current.revision, { status: 'draft' })
    })
    const composeAllowed = await api<{ taskId?: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p1-run-compose',
        expectedRevision: generated.data.snapshot.project.revision + 1,
        stageKey: 'compose',
        stageRevision: 1,
      }),
    })
    expect(composeAllowed.status).toBe(202)
    expect(composeAllowed.data.taskId).toBeTruthy()

    const approvalProject = await createEditReadyProject(
      'edit-p2',
      'edit-approval-demo',
      '虚构剪辑审批 API 项目',
      '虚构主题：剪辑决策审批后才可合成',
    )
    const approvalId = approvalProject.projectId
    const approvalDir = join(projectsRoot, approvalId)
    const assetRead = await api<{ assetManifest: Record<string, any> }>(base, `.openmontage.project.assets?id=${approvalId}`)
    expect(assetRead.status).toBe(200)
    const narrationAsset = (assetRead.data.assetManifest.assets as Array<Record<string, any>>)
      .find((asset) => asset.source_tool === 'tts_selector')!
    const narrationPath = join(approvalDir, String(narrationAsset.path))
    const narrationBytes = readFileSync(narrationPath)
    rmSync(narrationPath)
    const missingAudio = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.edit?id=${approvalId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'edit-p2-missing-audio' }) },
    )
    expect(missingAudio.status).toBe(422)
    expect(missingAudio.data.code).toBe('EDIT_AUDIO_MISSING')
    expect(missingAudio.data.details?.reason).toBe('asset_audio_file_missing')
    const failedEditRead = await api<{ code: string }>(base, `.openmontage.project.edit?id=${approvalId}`)
    expect(failedEditRead.status).toBe(404)
    expect(failedEditRead.data.code).toBe('EDIT_ARTIFACT_NOT_FOUND')
    writeFileSync(narrationPath, narrationBytes)

    const pendingEdit = await api<EditResponse>(base, `.openmontage.project.edit?id=${approvalId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'edit-p2-gen-1' }),
    })
    expect(pendingEdit.status).toBe(201)
    expect(pendingEdit.data).toMatchObject({
      approvalStatus: 'pending',
      approvalRequired: true,
      editDecisionsRevision: 1,
      paidCalls: false,
    })
    expect(pendingEdit.data.snapshot.project).toMatchObject({ status: 'awaiting_approval', currentStage: 'edit' })

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(approvalId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(approvalId, 'compose', 1)
    })
    const blockedPending = await api<{ code: string }>(base, `.openmontage.project.run?id=${approvalId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p2-run-compose-pending',
        expectedRevision: pendingEdit.data.snapshot.project.revision,
        stageKey: 'compose',
        stageRevision: 1,
      }),
    })
    expect(blockedPending.status).toBe(409)
    expect(blockedPending.data.code).toBe('APPROVAL_REQUIRED')

    const badApprove = await api<{ code: string; details?: { field?: string } }>(
      base,
      `.openmontage.project.approve?id=${approvalId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'edit-p2-approve-bad-hash',
          expectedRevision: pendingEdit.data.snapshot.project.revision,
          stageKey: 'edit',
          stageRevision: 1,
          comment: '哈希不一致',
          artifactHash: '0'.repeat(64),
        }),
      },
    )
    expect(badApprove.status).toBe(409)
    expect(badApprove.data.code).toBe('APPROVAL_HASH_MISMATCH')
    expect(badApprove.data.details?.field).toBe('artifactHash')

    const approved = await api<EditResponse & {
      approval: { decision: string; artifactHash: string }
      reviewedArtifactHash: string
      approvedArtifactHash: string
    }>(base, `.openmontage.project.approve?id=${approvalId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p2-approve',
        expectedRevision: pendingEdit.data.snapshot.project.revision,
        stageKey: 'edit',
        stageRevision: 1,
        comment: '批准剪辑决策',
        actor: 'reviewer',
        artifactHash: pendingEdit.data.artifactHash,
      }),
    })
    expect(approved.status).toBe(200)
    expect(approved.data).toMatchObject({
      approval: { decision: 'approved', artifactHash: pendingEdit.data.artifactHash },
      reviewedArtifactHash: pendingEdit.data.artifactHash,
      editDecisionsRevision: 2,
      networkUsed: false,
      paidCalls: false,
    })
    expect(approved.data.approvedArtifactHash).toHaveLength(64)
    expect(approved.data.approvedArtifactHash).not.toBe(pendingEdit.data.artifactHash)
    expect(approved.data.artifact).toMatchObject({
      artifactRevision: 2,
      relativePath: 'artifacts/edit_decisions.r2.json',
    })
    expect((approved.data.editDecisions.metadata as Record<string, any>).approvalStatus).toBe('approved')
    expect(approved.data.snapshot.stages.find((stage) => stage.stageKey === 'edit')).toMatchObject({
      status: 'approved',
      checkpointHash: approved.data.approvedArtifactHash,
    })
    expect(existsSync(join(approvalDir, 'artifacts', 'edit_decisions.r2.json'))).toBe(true)
    const readApproved = await api<EditResponse>(base, `.openmontage.project.edit?id=${approvalId}`)
    expect(readApproved.status).toBe(200)
    expect(readApproved.data).toMatchObject({
      approvalStatus: 'approved',
      editDecisionsRevision: 2,
      artifactHash: approved.data.approvedArtifactHash,
    })
    const readPendingById = await api<EditResponse>(
      base,
      `.openmontage.project.edit?id=${approvalId}&artifactId=${encodeURIComponent(pendingEdit.data.artifactId)}`,
    )
    expect(readPendingById.status).toBe(200)
    expect(readPendingById.data).toMatchObject({ artifactId: pendingEdit.data.artifactId, editDecisionsRevision: 1 })
    expect(readPendingById.data.editDecisions).toEqual(pendingEdit.data.editDecisions)

    const repeatApprove = await api<{ code: string }>(base, `.openmontage.project.approve?id=${approvalId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p2-approve-repeat',
        expectedRevision: approved.data.snapshot.project.revision,
        stageKey: 'edit',
        stageRevision: 1,
        comment: '重复审批',
        artifactHash: approved.data.approvedArtifactHash,
      }),
    })
    expect(repeatApprove.status).toBe(422)
    expect(repeatApprove.data.code).toBe('EDIT_APPROVAL_INVALID')

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(approvalId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(approvalId, 'compose', 1)
      repo.updateProject(approvalId, current.revision, { status: 'draft' })
    })
    const composeAfterApproval = await api<{ taskId?: string }>(base, `.openmontage.project.run?id=${approvalId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p2-run-compose-approved',
        expectedRevision: approved.data.snapshot.project.revision + 1,
        stageKey: 'compose',
        stageRevision: 1,
      }),
    })
    expect(composeAfterApproval.status).toBe(202)
    expect(composeAfterApproval.data.taskId).toBeTruthy()

    const rejectProject = await createEditReadyProject(
      'edit-p3',
      'edit-approval-demo',
      '虚构剪辑驳回 API 项目',
      '虚构主题：驳回剪辑决策后不得进入合成阶段',
    )
    const rejectId = rejectProject.projectId
    const rejectGenerated = await api<EditResponse>(base, `.openmontage.project.edit?id=${rejectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'edit-p3-gen-1' }),
    })
    expect(rejectGenerated.status).toBe(201)
    expect(rejectGenerated.data.approvalStatus).toBe('pending')
    const rejected = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number } }
    }>(base, `.openmontage.project.reject?id=${rejectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'edit-p3-reject',
        expectedRevision: rejectGenerated.data.snapshot.project.revision,
        stageKey: 'edit',
        stageRevision: 1,
        comment: '剪辑节奏需重做',
        actor: 'reviewer',
        artifactHash: rejectGenerated.data.artifactHash,
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    const rejectedRead = await api<EditResponse>(base, `.openmontage.project.edit?id=${rejectId}`)
    expect(rejectedRead.status).toBe(200)
    expect(rejectedRead.data).toMatchObject({ approvalStatus: 'rejected', editDecisionsRevision: 1 })
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(rejectId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(rejectId, 'compose', 1)
      repo.updateProject(rejectId, current.revision, { status: 'draft' })
    })
    const blockedAfterReject = await api<{ code: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.run?id=${rejectId}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: 'edit-p3-run-compose-rejected',
          expectedRevision: rejected.data.snapshot.project.revision + 1,
          stageKey: 'compose',
          stageRevision: 1,
        }),
      },
    )
    expect(blockedAfterReject.status).toBe(409)
    expect(blockedAfterReject.data.code).toBe('EDIT_APPROVAL_REQUIRED')
    expect(blockedAfterReject.data.details?.reason).toBe('not_approved')
  }, 240_000)

  it('renders, quality-checks, approves and gates compose reports through Host API', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-compose-${randomUUID()}`)
    roots.push(dataRoot)
    writeComposeApiEngineRepo(dataRoot)
    const { workspace, projectsRoot } = createSyntheticWorkspace(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    const probe = mutableDemoProbe(proposalSnapshot({
      dualRuntime: true,
      tools: {
        tts_selector: 'available',
        image_selector: 'available',
        video_selector: 'available',
        music_gen: 'available',
        diagram_gen: 'available',
        code_snippet: 'available',
        math_animate: 'available',
        video_compose: 'available',
        audio_mixer: 'available',
        video_stitch: 'available',
      },
    }))
    const runner = createSyntheticAssetToolRunner({
      costUsdByTool: {
        image_selector: 0.12,
        diagram_gen: 0.08,
        code_snippet: 0.05,
        video_selector: 0.3,
        music_gen: 0.2,
      },
      visualDimensionsByTool: {
        diagram_gen: { width: 720, height: 1280 },
        code_snippet: { width: 720, height: 1280 },
        image_selector: { width: 720, height: 1280 },
      },
    })
    const composeRunner = createSyntheticComposeToolRunner({ mode: 'ok' })
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageCapabilityProbe: probe.capabilityProbe,
      openmontageTtsMeasurer: createSyntheticTtsMeasurer(),
      openmontageAssetToolRunner: runner,
      openmontageNarrationRunner: runner,
      openmontageComposeToolRunner: composeRunner,
    })
    const base = await startHarnessServer(harness.routes)

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.project.compose?id=missing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'compose-unauth' }),
    })
    expect(unauthorized.status).toBe(401)

    type ComposeResponse = {
      artifact: { id: string; type?: string; artifactRevision: number; relativePath: string }
      artifactId: string
      renderReportArtifactId: string
      finalReviewArtifactId: string | null
      finalReviewArtifact: { id: string; relativePath: string } | null
      renderReport: Record<string, any>
      finalReview: Record<string, any>
      composeRevision: number
      bundleHash: string
      approvalStatus: string
      approvalRequired?: boolean
      qcPassed: boolean
      qc: { passed: boolean; issues: string[]; checks: Record<string, any> }
      output: Record<string, any> | null
      renderRuntime: string
      rendererFamily: string
      attempt: number
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
      snapshot: {
        project: { status: string; revision: number; currentStage: string | null }
        stages: Array<{ stageKey: string; status: string; stageRevision?: number }>
        artifacts: Array<{ id: string; type: string }>
      }
    }

    const createComposeReadyProject = async (
      prefix: string,
      pipeline: string,
      title: string,
      topic: string,
    ): Promise<{ projectId: string; revision: number }> => {
      const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-create`,
          title,
          pipeline,
          topic,
          language: 'zh-CN',
          durationSec: 30,
          aspectRatio: '9:16',
          fps: 30,
          budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
          researchSources: syntheticResearchSources(true),
        }),
      })
      expect(created.status).toBe(201)
      const id = created.data.project.id
      expect((await api(base, `.openmontage.project.research?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-research` }),
      })).status).toBe(201)
      const proposal = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.proposal?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-proposal` }) },
      )
      expect(proposal.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-proposal-approve`,
          expectedRevision: proposal.data.snapshot.project.revision,
          stageKey: 'proposal',
          stageRevision: 1,
          comment: '批准方案',
          renderRuntime: 'remotion',
          artifactHash: proposal.data.artifactHash,
        }),
      })).status).toBe(200)
      const script = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.script?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-script` }) },
      )
      expect(script.status).toBe(201)
      expect((await api(base, `.openmontage.project.approve?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: `${prefix}-script-approve`,
          expectedRevision: script.data.snapshot.project.revision,
          stageKey: 'script',
          stageRevision: 1,
          comment: '批准剧本',
          actor: 'reviewer',
          artifactHash: script.data.artifactHash,
        }),
      })).status).toBe(200)
      const scenePlan = await api<{
        artifactId: string
        artifactHash: string
        scenePlan: Record<string, any>
        scenePlanRevision: number
        snapshot: { project: { revision: number } }
      }>(base, `.openmontage.project.scene-plan?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-scene-plan` }),
      })
      expect(scenePlan.status).toBe(201)
      const plan = JSON.parse(JSON.stringify(scenePlan.data.scenePlan)) as Record<string, any>
      const providers = plan.metadata.availableAssetProviders as Record<string, string>
      for (const scene of plan.scenes as Array<Record<string, any>>) {
        const required = Array.isArray(scene.required_assets) ? scene.required_assets : []
        scene.required_assets = required
        if (!required.some((asset: Record<string, any>) => asset.tool === 'diagram_gen') && providers.diagram_gen) {
          required.push({
            type: 'diagram',
            description: '验证用本地流程图素材',
            source: 'generate',
            tool: 'diagram_gen',
            provider: providers.diagram_gen,
          })
        }
      }
      const firstScene = plan.scenes[0] as Record<string, any>
      const firstRequired = Array.isArray(firstScene.required_assets) ? firstScene.required_assets : []
      firstScene.required_assets = firstRequired
      if (!firstRequired.some((asset: Record<string, any>) => asset.tool === 'music_gen') && providers.music_gen) {
        firstRequired.push({
          type: 'music',
          description: '验证用本地背景配乐',
          source: 'generate',
          tool: 'music_gen',
          provider: providers.music_gen,
        })
      }
      const revisedPlan = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.scene-plan?id=${id}&artifactId=${encodeURIComponent(scenePlan.data.artifactId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            clientRequestId: `${prefix}-scene-plan-revise`,
            expectedArtifactRevision: scenePlan.data.scenePlanRevision,
            scenePlan: plan,
          }),
        },
      )
      expect(revisedPlan.status).toBe(200)
      const sceneApproved = await api<{ snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.approve?id=${id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientRequestId: `${prefix}-scene-plan-approve`,
            expectedRevision: revisedPlan.data.snapshot.project.revision,
            stageKey: 'scene_plan',
            stageRevision: 1,
            comment: '批准分镜',
            actor: 'reviewer',
            artifactHash: revisedPlan.data.artifactHash,
          }),
        },
      )
      expect(sceneApproved.status).toBe(200)
      const assets = await api<{ artifactHash: string; snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.assets?id=${id}`,
        { method: 'POST', body: JSON.stringify({ clientRequestId: `${prefix}-assets` }) },
      )
      expect(assets.status).toBe(201)
      const assetsApproved = await api<{ snapshot: { project: { revision: number } } }>(
        base,
        `.openmontage.project.approve?id=${id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            clientRequestId: `${prefix}-assets-approve`,
            expectedRevision: assets.data.snapshot.project.revision,
            stageKey: 'assets',
            stageRevision: 1,
            comment: '批准素材清单',
            actor: 'reviewer',
            artifactHash: assets.data.artifactHash,
          }),
        },
      )
      expect(assetsApproved.status).toBe(200)
      const editGenerated = await api(base, `.openmontage.project.edit?id=${id}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `${prefix}-edit` }),
      })
      expect(editGenerated.status).toBe(201)
      return { projectId: id, revision: assetsApproved.data.snapshot.project.revision }
    }

    const runPublish = async (
      id: string,
      expectedRevision: number,
      requestId: string,
    ) => api<{ code?: string; taskId?: string; details?: { reason?: string } }>(
      base,
      `.openmontage.project.run?id=${id}`,
      {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId: requestId,
          expectedRevision,
          stageKey: 'publish',
          stageRevision: 1,
        }),
      },
    )

    const main = await createComposeReadyProject(
      'compose-p1',
      'compose-demo',
      '虚构成片 API 项目',
      '虚构主题：固定时段排练如何提升到场率',
    )
    const projectId = main.projectId
    const projectDir = join(projectsRoot, projectId)

    const missingRead = await api<{ code: string }>(base, `.openmontage.project.compose?id=${projectId}`)
    expect(missingRead.status).toBe(404)
    expect(missingRead.data.code).toBe('COMPOSE_ARTIFACT_NOT_FOUND')

    const badBody = await api<{ code: string }>(base, `.openmontage.project.compose?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p1-bad-field', unexpected: true }),
    })
    expect(badBody.status).toBe(422)
    expect(badBody.data.code).toBe('VALIDATION_ERROR')

    const generated = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p1-gen-1' }),
    })
    expect(generated.status).toBe(201)
    expect(generated.data).toMatchObject({
      composeRevision: 1,
      approvalStatus: 'not_required',
      approvalRequired: false,
      qcPassed: true,
      renderRuntime: 'remotion',
      rendererFamily: 'explainer-data',
      attempt: 1,
      networkUsed: false,
      paidCalls: false,
    })
    expect(generated.data.qc.issues).toEqual([])
    expect(generated.data.output).toMatchObject({
      path: 'renders/render.r1.mp4',
      width: 1080,
      height: 1920,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
    })
    expect(Math.abs(Number(generated.data.output!.fps) - 30)).toBeLessThanOrEqual(1)
    expect(generated.data.output!.durationSeconds).toBeGreaterThan(20)
    expect(generated.data.finalReview.status).toBe('pass')
    expect(generated.data.artifact).toMatchObject({
      artifactRevision: 1,
      relativePath: 'artifacts/render_report.r1.json',
    })
    expect(generated.data.bundleHash).toHaveLength(64)
    expect(generated.data.renderReport.outputs[0].resolution).toBe('1080x1920')
    expect(generated.data.renderReport.metadata.qc.checks.visual_spotcheck.frames_sampled).toBe(4)
    expect(generated.data.renderReport.metadata.qc.commands.some((cmd: any) => cmd.tool === 'video_compose')).toBe(true)
    expect(existsSync(join(projectDir, 'renders', 'render.r1.mp4'))).toBe(true)
    expect(existsSync(join(projectDir, 'artifacts', 'render_report.r1.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'artifacts', 'final_review.r1.json'))).toBe(true)
    expect(generated.data.snapshot.project).toMatchObject({ status: 'draft', currentStage: 'compose' })
    expect(generated.data.snapshot.stages.find((stage) => stage.stageKey === 'compose')).toMatchObject({ status: 'succeeded' })
    expect(generated.data.snapshot.artifacts.some((artifact) => artifact.type === 'render_report')).toBe(true)
    expect(generated.data.snapshot.artifacts.some((artifact) => artifact.type === 'final_review')).toBe(true)

    const artifactsAfterFirst = generated.data.snapshot.artifacts.length
    const duplicate = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p1-gen-1' }),
    })
    expect(duplicate.status).toBe(201)
    expect(duplicate.data.artifactId).toBe(generated.data.artifactId)
    expect(duplicate.data.composeRevision).toBe(1)
    expect(duplicate.data.snapshot.artifacts).toHaveLength(artifactsAfterFirst)

    const readLatest = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${projectId}`)
    expect(readLatest.status).toBe(200)
    expect(readLatest.data).toMatchObject({
      artifactId: generated.data.artifactId,
      composeRevision: 1,
      qcPassed: true,
      approvalStatus: 'not_required',
      renderRuntime: 'remotion',
    })
    const readSpecific = await api<ComposeResponse>(
      base,
      `.openmontage.project.compose?id=${projectId}&artifactId=${encodeURIComponent(generated.data.artifactId)}`,
    )
    expect(readSpecific.status).toBe(200)
    expect(readSpecific.data.artifactId).toBe(generated.data.artifactId)
    const unknownArtifact = await api<{ code: string }>(
      base,
      `.openmontage.project.compose?id=${projectId}&artifactId=artifact-missing`,
    )
    expect(unknownArtifact.status).toBe(404)
    expect(unknownArtifact.data.code).toBe('COMPOSE_ARTIFACT_NOT_FOUND')

    type DeliveryResponse = {
      projectId: string
      status: string
      ready: boolean
      previewable: boolean
      exportable: boolean
      approvalStatus: string
      issues: Array<{ code: string; message: string; blocking: boolean; details?: Record<string, any> }>
      compose: { artifactId: string; composeRevision: number; bundleHash: string; checkpointHashMatched: boolean; inputHashFresh: boolean } | null
      video: { sizeBytes: number; sha256: string; width: number; height: number; durationSeconds: number; hasAudio: boolean } | null
      audio: { sizeBytes: number; sha256: string; format: string } | null
      subtitles: { sizeBytes: number; sha256: string; cueCount: number; cues: Array<{ index: number; startMs: number; endMs: number; text: string }> } | null
      cover: { sizeBytes: number; sha256: string; width: number; height: number } | null
      exports: Array<{ id: string; deliverable: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; downloadAvailable: boolean; duplicate?: boolean }>
      libraryImports: Array<{ id: string; kind: string; name: string; mimeType: string; sizeBytes: number; contentSha256: string; sourceType: string; sourceProjectId: string; sourceRevision: number; sourceArtifactId: string; sourceDeliverable: string; tags: string[] }>
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
    }
    type DeliveryExportResponse = {
      projectId: string
      compose: { artifactId: string; composeRevision: number; bundleHash: string }
      exports: DeliveryResponse['exports']
      snapshot: { artifacts: Array<{ id: string }> }
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
    }
    type DeliveryImportResponse = {
      projectId: string
      imports: Array<{
        deliverable: string
        assetId: string
        kind: string
        name: string
        mimeType: string
        sizeBytes: number
        sha256: string
        duplicate: boolean
        reused: boolean
        sourceType: string
        sourceProjectId: string
        sourceRevision: number
        sourceArtifactId: string
        sourceDeliverable: string
      }>
      libraryImports: DeliveryResponse['libraryImports']
      networkUsed: boolean
      paidCalls: boolean
      duplicate?: boolean
    }

    const mediaFetch = (path: string, init: RequestInit = {}) => fetch(`${base}/api/paipiange${path}`, {
      ...init,
      headers: { 'x-harness-auth': 'ok', ...init.headers },
    })
    const expectNoSecretOrPrivatePaths = (value: unknown) => {
      const text = JSON.stringify(value, (key, item) => (key === 'snapshot' ? undefined : item))
      expect(text).not.toContain(dataRoot)
      expect(text).not.toContain(projectsRoot)
      expect(text).not.toMatch(/relativePath|api[_-]?key|access[_-]?token|authorization|cookie|password/i)
    }

    const unauthMedia = await fetch(`${base}/api/paipiange.openmontage.project.delivery.media?id=${projectId}&kind=video`)
    expect(unauthMedia.status).toBe(401)
    const unauthDownload = await fetch(`${base}/api/paipiange.openmontage.project.delivery.download?id=${projectId}&exportId=missing`)
    expect(unauthDownload.status).toBe(401)

    const deliveryReady = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${projectId}`)
    expect(deliveryReady.status).toBe(200)
    expect(deliveryReady.data).toMatchObject({
      projectId,
      status: 'ready',
      ready: true,
      previewable: true,
      exportable: true,
      approvalStatus: 'not_required',
      networkUsed: false,
      paidCalls: false,
    })
    expect(deliveryReady.data.compose).toMatchObject({
      artifactId: generated.data.artifactId,
      composeRevision: 1,
      bundleHash: generated.data.bundleHash,
      checkpointHashMatched: true,
      inputHashFresh: true,
    })
    expect(deliveryReady.data.issues).toEqual([])
    expect(deliveryReady.data.video).toMatchObject({
      sizeBytes: generated.data.output!.sizeBytes,
      sha256: generated.data.output!.sha256,
      width: 1080,
      height: 1920,
      hasAudio: true,
    })
    expect(deliveryReady.data.audio).toMatchObject({ format: 'wav', mimeType: 'audio/wav' })
    expect(deliveryReady.data.subtitles?.cueCount).toBeGreaterThan(0)
    expect(deliveryReady.data.subtitles?.cues.length).toBeGreaterThan(0)
    expectNoSecretOrPrivatePaths(deliveryReady.data)

    const videoFile = readFileSync(join(projectDir, 'renders', 'render.r1.mp4'))
    expect(createHash('sha256').update(videoFile).digest('hex')).toBe(generated.data.output!.sha256)
    const fullVideo = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video`)
    expect(fullVideo.status).toBe(200)
    expect(fullVideo.headers.get('content-type')).toBe('video/mp4')
    expect(fullVideo.headers.get('accept-ranges')).toBe('bytes')
    expect(fullVideo.headers.get('cache-control')).toBe('no-store')
    expect(fullVideo.headers.get('x-content-type-options')).toBe('nosniff')
    expect(fullVideo.headers.get('content-length')).toBe(String(videoFile.length))
    const fullVideoBytes = Buffer.from(await fullVideo.arrayBuffer())
    expect(fullVideoBytes.equals(videoFile)).toBe(true)

    const rangeVideo = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video`, {
      headers: { Range: 'bytes=0-31' },
    })
    expect(rangeVideo.status).toBe(206)
    expect(rangeVideo.headers.get('content-range')).toBe(`bytes 0-31/${videoFile.length}`)
    expect(rangeVideo.headers.get('content-length')).toBe('32')
    expect(rangeVideo.headers.get('content-type')).toBe('video/mp4')
    expect(Buffer.from(await rangeVideo.arrayBuffer()).equals(videoFile.subarray(0, 32))).toBe(true)

    const suffixVideo = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video`, {
      headers: { Range: 'bytes=-16' },
    })
    expect(suffixVideo.status).toBe(206)
    expect(suffixVideo.headers.get('content-range')).toBe(`bytes ${videoFile.length - 16}-${videoFile.length - 1}/${videoFile.length}`)
    expect(Buffer.from(await suffixVideo.arrayBuffer()).equals(videoFile.subarray(videoFile.length - 16))).toBe(true)

    const invalidRange = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video`, {
      headers: { Range: `bytes=${videoFile.length}-` },
    })
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('content-range')).toBe(`bytes */${videoFile.length}`)
    expect(await invalidRange.json()).toEqual({ error: '请求的字节范围无效', totalBytes: videoFile.length })

    const headVideo = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video`, { method: 'HEAD' })
    expect(headVideo.status).toBe(200)
    expect(headVideo.headers.get('content-type')).toBe('video/mp4')
    expect(headVideo.headers.get('content-length')).toBe(String(videoFile.length))
    expect(headVideo.headers.get('accept-ranges')).toBe('bytes')
    expect((await headVideo.arrayBuffer()).byteLength).toBe(0)

    const downloadVideo = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=video&download=1`)
    expect(downloadVideo.status).toBe(200)
    expect(downloadVideo.headers.get('content-disposition')).toContain('attachment')
    expect(Buffer.from(await downloadVideo.arrayBuffer()).equals(videoFile)).toBe(true)

    const audioFile = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=audio`)
    expect(audioFile.status).toBe(200)
    expect(audioFile.headers.get('content-type')).toBe('audio/wav')
    const audioBytes = Buffer.from(await audioFile.arrayBuffer())
    expect(audioBytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(audioBytes.length).toBe(deliveryReady.data.audio!.sizeBytes)
    expect(createHash('sha256').update(audioBytes).digest('hex')).toBe(deliveryReady.data.audio!.sha256)

    const subtitleFile = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=subtitles`)
    expect(subtitleFile.status).toBe(200)
    expect(subtitleFile.headers.get('content-type')).toBe('application/x-subrip')
    const subtitleBytes = Buffer.from(await subtitleFile.arrayBuffer())
    expect(subtitleBytes.toString('utf8')).toContain('-->')
    expect(subtitleBytes.length).toBe(deliveryReady.data.subtitles!.sizeBytes)

    const coverFile = await mediaFetch(`.openmontage.project.delivery.media?id=${projectId}&kind=cover`)
    expect(coverFile.status).toBe(200)
    expect(coverFile.headers.get('content-type')).toBe('image/png')
    const coverBytes = Buffer.from(await coverFile.arrayBuffer())
    expect(coverBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
    expect(coverBytes.length).toBeGreaterThan(100)

    const deliveryAfterCover = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${projectId}`)
    expect(deliveryAfterCover.data.cover).toMatchObject({
      sizeBytes: coverBytes.length,
      sha256: createHash('sha256').update(coverBytes).digest('hex'),
    })
    expect(deliveryAfterCover.data.cover!.width).toBe(720)

    const exported = await api<DeliveryExportResponse>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-1' }),
    })
    expect(exported.status).toBe(201)
    expect(exported.data).toMatchObject({ projectId, networkUsed: false, paidCalls: false })
    expect(exported.data.compose).toMatchObject({ artifactId: generated.data.artifactId, composeRevision: 1, bundleHash: generated.data.bundleHash })
    expect(exported.data.exports.map((item) => item.deliverable)).toEqual(['video', 'subtitles', 'cover', 'project_zip'])
    for (const item of exported.data.exports) {
      expect(item.downloadAvailable).toBe(true)
      expect(item.sizeBytes).toBeGreaterThan(0)
      expect(item.sha256).toHaveLength(64)
      expect(item.duplicate).toBe(false)
    }
    const videoExport = exported.data.exports.find((item) => item.deliverable === 'video')!
    const subtitlesExport = exported.data.exports.find((item) => item.deliverable === 'subtitles')!
    const coverExport = exported.data.exports.find((item) => item.deliverable === 'cover')!
    const zipExport = exported.data.exports.find((item) => item.deliverable === 'project_zip')!
    expect(videoExport.fileName).toBe(`paipiange-${projectId}-r1.mp4`)
    expect(videoExport.sha256).toBe(generated.data.output!.sha256)
    expect(subtitlesExport.fileName).toBe(`paipiange-${projectId}-r1.srt`)
    expect(coverExport.fileName).toBe(`paipiange-${projectId}-r1-cover.png`)
    expect(zipExport.fileName).toBe(`paipiange-${projectId}-r1.zip`)
    expectNoSecretOrPrivatePaths(exported.data)

    const exportedVideoRes = await mediaFetch(`.openmontage.project.delivery.download?id=${projectId}&exportId=${videoExport.id}`)
    expect(exportedVideoRes.status).toBe(200)
    expect(exportedVideoRes.headers.get('content-type')).toBe('video/mp4')
    expect(exportedVideoRes.headers.get('content-disposition')).toContain('attachment')
    expect(exportedVideoRes.headers.get('content-disposition')).toContain(videoExport.fileName)
    const exportedVideoBytes = Buffer.from(await exportedVideoRes.arrayBuffer())
    expect(exportedVideoBytes.equals(videoFile)).toBe(true)
    expect(createHash('sha256').update(exportedVideoBytes).digest('hex')).toBe(videoExport.sha256)

    const exportedRange = await mediaFetch(`.openmontage.project.delivery.download?id=${projectId}&exportId=${videoExport.id}`, {
      headers: { Range: 'bytes=4-11' },
    })
    expect(exportedRange.status).toBe(206)
    expect(exportedRange.headers.get('content-range')).toBe(`bytes 4-11/${exportedVideoBytes.length}`)
    expect(Buffer.from(await exportedRange.arrayBuffer()).equals(exportedVideoBytes.subarray(4, 12))).toBe(true)
    const exportedHead = await mediaFetch(`.openmontage.project.delivery.download?id=${projectId}&exportId=${videoExport.id}`, { method: 'HEAD' })
    expect(exportedHead.status).toBe(200)
    expect(exportedHead.headers.get('content-length')).toBe(String(exportedVideoBytes.length))
    expect((await exportedHead.arrayBuffer()).byteLength).toBe(0)
    const crossProjectDownload = await api<{ code: string }>(base, `.openmontage.project.delivery.download?id=missing-project&exportId=${videoExport.id}`)
    expect(crossProjectDownload.status).toBe(404)
    expect(crossProjectDownload.data.code).toBe('DELIVERY_EXPORT_NOT_FOUND')
    const missingDownload = await api<{ code: string }>(base, `.openmontage.project.delivery.download?id=${projectId}&exportId=missing-export`)
    expect(missingDownload.status).toBe(404)
    expect(missingDownload.data.code).toBe('DELIVERY_EXPORT_NOT_FOUND')

    const zipRes = await mediaFetch(`.openmontage.project.delivery.download?id=${projectId}&exportId=${zipExport.id}`)
    expect(zipRes.status).toBe(200)
    expect(zipRes.headers.get('content-type')).toBe('application/zip')
    const zipBytes = Buffer.from(await zipRes.arrayBuffer())
    expect(zipBytes.length).toBe(zipExport.sizeBytes)
    expect(createHash('sha256').update(zipBytes).digest('hex')).toBe(zipExport.sha256)
    const zipEntries = readZipEntries(zipBytes)
    expect(zipEntries.map((entry) => entry.name).sort()).toEqual([
      'manifest.json',
      `paipiange-${projectId}-r1-cover.png`,
      `paipiange-${projectId}-r1.mp4`,
      `paipiange-${projectId}-r1.srt`,
    ].sort())
    const manifest = JSON.parse(zipEntries.find((entry) => entry.name === 'manifest.json')!.data.toString('utf8')) as Record<string, any>
    expect(manifest).toMatchObject({
      schemaVersion: 1,
      generator: 'paipiange-openmontage-delivery',
      project: { id: projectId },
      compose: { artifactId: generated.data.artifactId, composeRevision: 1, bundleHash: generated.data.bundleHash, qcPassed: true, approvalStatus: 'not_required' },
      video: { file: videoExport.fileName, sha256: generated.data.output!.sha256 },
      subtitles: { file: subtitlesExport.fileName },
      cover: { file: coverExport.fileName },
      manifestFile: 'manifest.json',
    })
    expectNoSecretOrPrivatePaths(manifest)
    expect(zipEntries.find((entry) => entry.name === videoExport.fileName)!.data.equals(videoFile)).toBe(true)
    expect(zipEntries.find((entry) => entry.name === subtitlesExport.fileName)!.data.equals(subtitleBytes)).toBe(true)
    expect(zipEntries.find((entry) => entry.name === coverExport.fileName)!.data.equals(coverBytes)).toBe(true)
    const extractedDir = join(dataRoot, 'delivery-unzip-check')
    const extracted = extractZipSafely(zipBytes, extractedDir)
    expect(extracted.entries).toHaveLength(4)
    expect(readFileSync(join(extractedDir, videoExport.fileName)).equals(videoFile)).toBe(true)
    expect(readFileSync(join(extractedDir, subtitlesExport.fileName)).equals(subtitleBytes)).toBe(true)
    expect(readFileSync(join(extractedDir, coverExport.fileName)).equals(coverBytes)).toBe(true)

    const duplicateExport = await api<DeliveryExportResponse>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-1' }),
    })
    expect(duplicateExport.status).toBe(201)
    expect(duplicateExport.data.duplicate).toBe(true)
    expect(duplicateExport.data.exports.map((item) => item.id)).toEqual(exported.data.exports.map((item) => item.id))
    const reExport = await api<DeliveryExportResponse>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-2' }),
    })
    expect(reExport.status).toBe(201)
    expect(reExport.data.duplicate).toBe(false)
    expect(reExport.data.exports.map((item) => item.id)).toEqual(exported.data.exports.map((item) => item.id))
    expect(reExport.data.exports.every((item) => item.duplicate === true)).toBe(true)
    expect(exported.data.snapshot.artifacts.length).toBe(artifactsAfterFirst)
    const conflictExport = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-1', deliverables: ['video'] }),
    })
    expect(conflictExport.status).toBe(409)
    expect(conflictExport.data.code).toBe('IDEMPOTENCY_CONFLICT')
    const badDeliverable = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-bad', deliverables: ['../evil'] }),
    })
    expect(badDeliverable.status).toBe(422)
    expect(badDeliverable.data.code).toBe('DELIVERY_INVALID_INPUT')

    const deliveryAfterExport = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${projectId}`)
    expect(deliveryAfterExport.data.exports).toHaveLength(4)
    expect(deliveryAfterExport.data.exports.every((item) => item.downloadAvailable)).toBe(true)

    const imported = await api<DeliveryImportResponse>(base, `.openmontage.project.delivery.import-assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-import-1' }),
    })
    expect(imported.status).toBe(201)
    expect(imported.data).toMatchObject({ projectId, networkUsed: false, paidCalls: false, duplicate: false })
    expect(imported.data.imports.map((item) => item.deliverable)).toEqual(['video', 'subtitles', 'cover', 'project_zip'])
    expect(imported.data.libraryImports).toHaveLength(4)
    for (const entry of imported.data.imports) {
      const exportItem = exported.data.exports.find((item) => item.deliverable === entry.deliverable)!
      expect(entry).toMatchObject({
        duplicate: false,
        reused: false,
        sha256: exportItem.sha256,
        sizeBytes: exportItem.sizeBytes,
        sourceType: 'openmontage',
        sourceProjectId: projectId,
        sourceRevision: 1,
        sourceArtifactId: generated.data.artifactId,
        sourceDeliverable: entry.deliverable,
        kind: entry.deliverable === 'cover' ? 'image' : 'file',
      })
      expect(entry.assetId).toBeTruthy()
    }
    expectNoSecretOrPrivatePaths(imported.data)
    const libraryStorage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const libraryAssets = new AssetRepository(libraryStorage.db, libraryStorage.paths)
      for (const entry of imported.data.imports) {
        const assetRecord = libraryAssets.getById(entry.assetId)
        expect(assetRecord).toBeTruthy()
        expect(assetRecord).toMatchObject({
          contentSha256: entry.sha256,
          sourceType: 'openmontage',
          sourceProjectId: projectId,
          sourceRevision: 1,
          sourceArtifactId: generated.data.artifactId,
          sourceDeliverable: entry.deliverable,
        })
        expect(assetRecord!.relativePath).not.toContain(dataRoot)
        expect(assetRecord!.relativePath).not.toContain(':')
        expect(assetRecord!.relativePath.startsWith('/')).toBe(false)
        expect(assetRecord!.tags).toEqual(['openmontage', 'delivery', entry.deliverable])
        const verifiedCopy = libraryAssets.readVerifiedContent(entry.assetId)
        expect(verifiedCopy).toBeTruthy()
        expect(createHash('sha256').update(verifiedCopy!).digest('hex')).toBe(entry.sha256)
        if (entry.deliverable === 'video') expect(verifiedCopy!.equals(videoFile)).toBe(true)
        if (entry.deliverable === 'subtitles') expect(verifiedCopy!.equals(subtitleBytes)).toBe(true)
        if (entry.deliverable === 'cover') expect(verifiedCopy!.equals(coverBytes)).toBe(true)
        if (entry.deliverable === 'project_zip') expect(verifiedCopy!.equals(zipBytes)).toBe(true)
      }
      const coverImport = imported.data.imports.find((item) => item.deliverable === 'cover')!
      expect(libraryAssets.softDelete(coverImport.assetId)).toBe(true)
    } finally {
      libraryStorage.close()
    }
    const restoredImport = await api<DeliveryImportResponse>(base, `.openmontage.project.delivery.import-assets?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-import-restore' }),
    })
    expect(restoredImport.status).toBe(201)
    expect(restoredImport.data.imports).toHaveLength(4)
    expect(restoredImport.data.imports.every((item) => item.duplicate === true && item.reused === true)).toBe(true)
    expect(restoredImport.data.imports.map((item) => item.assetId)).toEqual(imported.data.imports.map((item) => item.assetId))
    expect(restoredImport.data.libraryImports).toHaveLength(4)
    expect(restoredImport.data.libraryImports.some((item) => item.name === coverExport.fileName)).toBe(true)
    expect(readFileSync(join(projectDir, 'renders', 'render.r1.mp4')).equals(videoFile)).toBe(true)

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(projectId, 'publish', 1)
      repo.updateProject(projectId, current.revision, { status: 'draft' })
    })
    const publishAllowed = await runPublish(projectId, generated.data.snapshot.project.revision + 1, 'compose-p1-publish')
    expect(publishAllowed.status).toBe(202)
    expect(publishAllowed.data.taskId).toBeTruthy()

    composeRunner.setMode('no_audio')
    const failedProject = await createComposeReadyProject(
      'compose-p2',
      'compose-demo',
      '虚构成片质检失败 API 项目',
      '虚构主题：质检失败不得标记成功',
    )
    const failedId = failedProject.projectId
    const failed = await api<{ code: string; details?: { reason?: string; qcPassed?: boolean; issues?: string[] } }>(
      base,
      `.openmontage.project.compose?id=${failedId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'compose-p2-gen-1' }) },
    )
    expect(failed.status).toBe(422)
    expect(failed.data.code).toBe('COMPOSE_QC_FAILED')
    expect(failed.data.details).toMatchObject({ reason: 'qc_failed', qcPassed: false })
    expect(Array.isArray(failed.data.details?.issues)).toBe(true)
    expect((failed.data.details?.issues ?? []).length).toBeGreaterThan(0)
    const failedRead = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${failedId}`)
    expect(failedRead.status).toBe(200)
    expect(failedRead.data.qcPassed).toBe(false)
    expect(failedRead.data.finalReview.status).toBe('fail')
    const failedDetail = await api<{
      project: { status: string }
      stages: Array<{ stageKey: string; status: string }>
    }>(base, `.openmontage.project?id=${failedId}`)
    expect(failedDetail.status).toBe(200)
    expect(failedDetail.data.project.status).toBe('draft')
    expect(failedDetail.data.stages.find((stage) => stage.stageKey === 'compose')?.status).toBe('failed')
    const failedDelivery = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${failedId}`)
    expect(failedDelivery.status).toBe(200)
    expect(failedDelivery.data).toMatchObject({
      status: 'qc_failed',
      ready: false,
      previewable: false,
      exportable: false,
      networkUsed: false,
      paidCalls: false,
    })
    expect(failedDelivery.data.issues.some((issue) => issue.code === 'DELIVERY_QC_FAILED' && issue.blocking)).toBe(true)
    expect(failedDelivery.data.exports).toEqual([])
    expect(failedDelivery.data.libraryImports).toEqual([])
    const failedMedia = await api<{ code: string }>(base, `.openmontage.project.delivery.media?id=${failedId}&kind=video`)
    expect(failedMedia.status).toBe(409)
    expect(failedMedia.data.code).toBe('DELIVERY_QC_FAILED')
    const failedExport = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${failedId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p2-export' }),
    })
    expect(failedExport.status).toBe(409)
    expect(failedExport.data.code).toBe('DELIVERY_QC_FAILED')
    const failedImport = await api<{ code: string }>(base, `.openmontage.project.delivery.import-assets?id=${failedId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p2-import' }),
    })
    expect(failedImport.status).toBe(409)
    expect(failedImport.data.code).toBe('DELIVERY_QC_FAILED')
    const failedAfterOps = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${failedId}`)
    expect(failedAfterOps.data.exports).toEqual([])
    expect(failedAfterOps.data.libraryImports).toEqual([])
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(failedId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(failedId, 'publish', 1)
      repo.updateProject(failedId, current.revision, { status: 'draft' })
    })
    const failedAfterSeed = await api<{ revision: number }>(base, `.openmontage.project?id=${failedId}`)
    const blockedPublish = await runPublish(failedId, failedAfterSeed.data.revision, 'compose-p2-publish')
    expect(blockedPublish.status).toBe(409)
    expect(blockedPublish.data.code).toBe('COMPOSE_APPROVAL_REQUIRED')
    expect(blockedPublish.data.details?.reason).toBe('qc_failed')

    composeRunner.setMode('ok')
    const pendingProject = await createComposeReadyProject(
      'compose-p3',
      'compose-approval-demo',
      '虚构成片审批 API 项目',
      '虚构主题：成片人工审批通过后才能发布',
    )
    const pendingId = pendingProject.projectId
    const pendingGenerated = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p3-gen-1' }),
    })
    expect(pendingGenerated.status).toBe(201)
    expect(pendingGenerated.data).toMatchObject({
      approvalStatus: 'pending',
      approvalRequired: true,
      qcPassed: true,
    })
    expect(pendingGenerated.data.snapshot.project.status).toBe('awaiting_approval')
    expect(pendingGenerated.data.snapshot.stages.find((stage) => stage.stageKey === 'compose')?.status).toBe('awaiting_approval')
    const pendingDelivery = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${pendingId}`)
    expect(pendingDelivery.status).toBe(200)
    expect(pendingDelivery.data).toMatchObject({
      status: 'pending_approval',
      ready: false,
      previewable: true,
      exportable: false,
      approvalStatus: 'pending',
      networkUsed: false,
      paidCalls: false,
    })
    expect(pendingDelivery.data.issues.some((issue) => issue.code === 'DELIVERY_APPROVAL_REQUIRED' && issue.blocking)).toBe(true)
    const pendingPreview = await mediaFetch(`.openmontage.project.delivery.media?id=${pendingId}&kind=video`, {
      headers: { Range: 'bytes=0-15' },
    })
    expect(pendingPreview.status).toBe(206)
    expect((await pendingPreview.arrayBuffer()).byteLength).toBe(16)
    const pendingExport = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p3-export-pending' }),
    })
    expect(pendingExport.status).toBe(409)
    expect(pendingExport.data.code).toBe('DELIVERY_APPROVAL_REQUIRED')
    const pendingImport = await api<{ code: string }>(base, `.openmontage.project.delivery.import-assets?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p3-import-pending' }),
    })
    expect(pendingImport.status).toBe(409)
    expect(pendingImport.data.code).toBe('DELIVERY_APPROVAL_REQUIRED')
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(pendingId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(pendingId, 'publish', 1)
      repo.updateProject(pendingId, current.revision, { status: 'draft' })
    })
    const pendingBlocked = await runPublish(pendingId, pendingGenerated.data.snapshot.project.revision + 1, 'compose-p3-publish-blocked')
    expect(pendingBlocked.status).toBe(409)
    expect(pendingBlocked.data.code).toBe('COMPOSE_APPROVAL_REQUIRED')
    expect(pendingBlocked.data.details?.reason).toBe('not_approved')
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(pendingId)
      if (!current) throw new Error('missing project')
      repo.updateProject(pendingId, current.revision, { status: 'awaiting_approval' })
    })
    const pendingReady = await api<{ revision: number }>(base, `.openmontage.project?id=${pendingId}`)
    const badApprove = await api<{ code: string }>(base, `.openmontage.project.approve?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'compose-p3-approve-bad-hash',
        expectedRevision: pendingReady.data.revision,
        stageKey: 'compose',
        stageRevision: 1,
        comment: '错误哈希',
        artifactHash: 'deadbeef',
      }),
    })
    expect(badApprove.status).toBe(409)
    expect(badApprove.data.code).toBe('APPROVAL_HASH_MISMATCH')
    const approved = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number }; stages: Array<{ stageKey: string; status: string }> }
    }>(base, `.openmontage.project.approve?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'compose-p3-approve',
        expectedRevision: pendingReady.data.revision,
        stageKey: 'compose',
        stageRevision: 1,
        comment: '批准成片',
        actor: 'reviewer',
        artifactHash: pendingGenerated.data.bundleHash,
      }),
    })
    expect(approved.status).toBe(200)
    expect(approved.data.approval.decision).toBe('approved')
    expect(approved.data.snapshot.stages.find((stage) => stage.stageKey === 'compose')?.status).toBe('approved')
    const readApproved = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${pendingId}`)
    expect(readApproved.data.approvalStatus).toBe('approved')
    const approvedDelivery = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${pendingId}`)
    expect(approvedDelivery.status).toBe(200)
    expect(approvedDelivery.data).toMatchObject({
      status: 'ready',
      ready: true,
      previewable: true,
      exportable: true,
      approvalStatus: 'approved',
    })
    const approvedExport = await api<DeliveryExportResponse>(base, `.openmontage.project.delivery.export?id=${pendingId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p3-export-approved', deliverables: ['video'] }),
    })
    expect(approvedExport.status).toBe(201)
    expect(approvedExport.data.exports).toHaveLength(1)
    expect(approvedExport.data.exports[0]).toMatchObject({
      deliverable: 'video',
      fileName: `paipiange-${pendingId}-r1.mp4`,
      downloadAvailable: true,
    })
    const publishAfterApprove = await runPublish(pendingId, approved.data.snapshot.project.revision, 'compose-p3-publish-approved')
    expect(publishAfterApprove.status).toBe(202)
    expect(publishAfterApprove.data.taskId).toBeTruthy()

    const rejectProject = await createComposeReadyProject(
      'compose-p4',
      'compose-approval-demo',
      '虚构成片驳回 API 项目',
      '虚构主题：成片驳回后不得发布',
    )
    const rejectId = rejectProject.projectId
    const rejectGenerated = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${rejectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p4-gen-1' }),
    })
    expect(rejectGenerated.status).toBe(201)
    expect(rejectGenerated.data.approvalStatus).toBe('pending')
    const rejected = await api<{
      approval: { decision: string }
      snapshot: { project: { status: string; revision: number } }
    }>(base, `.openmontage.project.reject?id=${rejectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'compose-p4-reject',
        expectedRevision: rejectGenerated.data.snapshot.project.revision,
        stageKey: 'compose',
        stageRevision: 1,
        comment: '成片需重做',
        actor: 'reviewer',
        artifactHash: rejectGenerated.data.bundleHash,
      }),
    })
    expect(rejected.status).toBe(200)
    expect(rejected.data.approval.decision).toBe('rejected')
    expect(rejected.data.snapshot.project.status).toBe('draft')
    const rejectedRead = await api<ComposeResponse>(base, `.openmontage.project.compose?id=${rejectId}`)
    expect(rejectedRead.status).toBe(200)
    expect(rejectedRead.data.approvalStatus).toBe('rejected')
    const rejectedDelivery = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${rejectId}`)
    expect(rejectedDelivery.status).toBe(200)
    expect(rejectedDelivery.data).toMatchObject({
      status: 'rejected',
      ready: false,
      previewable: false,
      exportable: false,
      approvalStatus: 'rejected',
    })
    expect(rejectedDelivery.data.issues.some((issue) => issue.code === 'DELIVERY_REJECTED' && issue.blocking)).toBe(true)
    const rejectedMedia = await api<{ code: string }>(base, `.openmontage.project.delivery.media?id=${rejectId}&kind=video`)
    expect(rejectedMedia.status).toBe(409)
    expect(rejectedMedia.data.code).toBe('DELIVERY_REJECTED')
    const rejectedExport = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${rejectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p4-export' }),
    })
    expect(rejectedExport.status).toBe(409)
    expect(rejectedExport.data.code).toBe('DELIVERY_REJECTED')
    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(rejectId)
      if (!current) throw new Error('missing project')
      repo.ensureStage(rejectId, 'publish', 1)
      repo.updateProject(rejectId, current.revision, { status: 'draft' })
    })
    const blockedAfterReject = await runPublish(rejectId, rejected.data.snapshot.project.revision + 1, 'compose-p4-publish-rejected')
    expect(blockedAfterReject.status).toBe(409)
    expect(blockedAfterReject.data.code).toBe('COMPOSE_APPROVAL_REQUIRED')
    expect(blockedAfterReject.data.details?.reason).toBe('stage_not_succeeded')

    await seedData(dataRoot, (repo) => {
      const current = repo.getProject(projectId)
      if (!current) throw new Error('missing project')
      repo.updateProject(projectId, current.revision, { title: `${current.title}（已修改）` })
    })
    const staleDelivery = await api<DeliveryResponse>(base, `.openmontage.project.delivery?id=${projectId}`)
    expect(staleDelivery.status).toBe(200)
    expect(staleDelivery.data).toMatchObject({
      status: 'stale',
      ready: false,
      previewable: false,
      exportable: false,
    })
    expect(staleDelivery.data.issues.some((issue) => issue.code === 'DELIVERY_STALE' && issue.details?.reason === 'input_changed')).toBe(true)
    const staleMedia = await api<{ code: string }>(base, `.openmontage.project.delivery.media?id=${projectId}&kind=video`)
    expect(staleMedia.status).toBe(409)
    expect(staleMedia.data.code).toBe('DELIVERY_STALE')
    const staleExport = await api<{ code: string }>(base, `.openmontage.project.delivery.export?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'delivery-p1-export-stale' }),
    })
    expect(staleExport.status).toBe(409)
    expect(staleExport.data.code).toBe('DELIVERY_STALE')

    const missingJob = await api<{ code: string }>(base, `.openmontage.project.compose.job?id=${projectId}`)
    expect(missingJob.status).toBe(404)
    expect(missingJob.data.code).toBe('COMPOSE_JOB_NOT_FOUND')

    const backgroundProject = await createComposeReadyProject(
      'compose-p5',
      'compose-demo',
      '虚构成片后台任务 API 项目',
      '虚构主题：长耗时渲染应支持后台任务与状态轮询',
    )
    const backgroundId = backgroundProject.projectId
    const backgroundStarted = await api<{
      accepted: boolean
      job: { clientRequestId: string; state: string }
    }>(base, `.openmontage.project.compose?id=${backgroundId}&background=1`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'compose-p5-bg-1' }),
    })
    expect(backgroundStarted.status).toBe(202)
    expect(backgroundStarted.data.accepted).toBe(true)
    expect(backgroundStarted.data.job).toMatchObject({ clientRequestId: 'compose-p5-bg-1', state: 'running' })

    type ComposeJobView = {
      projectId: string
      clientRequestId: string
      state: 'running' | 'succeeded' | 'failed'
      status?: number
      response?: ComposeResponse
      error?: { code: string; error: string }
    }
    let backgroundJob: ComposeJobView | null = null
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const poll = await api<{ job: ComposeJobView }>(
        base,
        `.openmontage.project.compose.job?id=${backgroundId}`,
      )
      expect(poll.status).toBe(200)
      backgroundJob = poll.data.job
      if (backgroundJob.state !== 'running') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(backgroundJob?.state).toBe('succeeded')
    expect(backgroundJob?.status).toBe(201)
    expect(backgroundJob?.response).toMatchObject({
      composeRevision: 1,
      qcPassed: true,
      renderRuntime: 'remotion',
      qc: { passed: true, issues: [] },
    })
    expect(backgroundJob?.response?.snapshot.stages.find((stage) => stage.stageKey === 'compose')).toMatchObject({ status: 'succeeded' })
  }, 240_000)

  it('exposes sanitized local diagnostics, returns 507 for blocked heavy work and keeps health responsive', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-api-observability-${randomUUID()}`)
    roots.push(dataRoot)
    let projectId = ''
    await seedData(dataRoot, (repo) => {
      const project = repo.createProject({
        title: '匿名可观测性 API 项目',
        pipeline: 'animated-explainer',
        engineCommit: ENGINE_COMMIT,
        status: 'draft',
      })
      projectId = project.id
      repo.ensureStage(project.id, 'research', 1)
    })
    const mb = 1024 * 1024
    let signalProbeStarted!: () => void
    const probeStarted = new Promise<void>((resolve) => { signalProbeStarted = resolve })
    let resolveProbe!: (value: { bsize: number; bavail: number; blocks: number }) => void
    const probe = new Promise<{ bsize: number; bavail: number; blocks: number }>((resolve) => { resolveProbe = resolve })
    const guard = new OpenMontageResourceGuard({
      storageRoot: dataRoot,
      targetDir: dataRoot,
      policy: { minFreeDiskMb: 512, minFreeMemoryMb: 64, maxDiskScanEntries: 100 },
      now: () => new Date('2026-12-17T08:00:00.000Z'),
      statfs: () => {
        signalProbeStarted()
        return probe
      },
      freeMemoryBytes: () => 512 * mb,
      totalMemoryBytes: () => 2048 * mb,
      cpuCount: () => 8,
      loadAverage: () => 0.1,
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot, openmontageResourceGuard: guard })
    const base = await startHarnessServer(harness.routes)

    const postPromise = api<{
      code: string
      error: string
      details?: { operation?: string; paidCalls?: boolean; remoteCalls?: number; issues?: Array<{ code: string }> }
    }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'observability-run-1' }),
    })
    await probeStarted

    const health = await api<{ ok: boolean; schema: string }>(base, '.health')
    expect(health.status).toBe(200)
    expect(health.data).toMatchObject({ ok: true, schema: 'v1' })

    resolveProbe({ bsize: mb, bavail: 16, blocks: 2048 })
    const blocked = await postPromise
    expect(blocked.status).toBe(507)
    expect(blocked.data.code).toBe('INSUFFICIENT_RESOURCES')
    expect(blocked.data.details).toMatchObject({
      operation: 'project.run',
      paidCalls: false,
      remoteCalls: 0,
    })
    expect(blocked.data.details?.issues?.some((issue) => issue.code === 'DISK_LOW')).toBe(true)
    expect(JSON.stringify(blocked.data)).not.toContain(dataRoot)
    expect(JSON.stringify(blocked.data)).not.toMatch(/Users|AppData/)

    const diagnostics = await api<OpenMontageDiagnosticsResponse>(base, `.openmontage.diagnostics?id=${projectId}`)
    expect(diagnostics.status).toBe(200)
    expect(diagnostics.data).toMatchObject({
      version: '1.0',
      scope: { kind: 'project', projectId },
      telemetry: { externalTransmission: false, paidCalls: false, remoteCalls: 0, networkUsed: false },
      privacy: { redacted: true, containsAbsolutePaths: false, sensitiveValuesRedacted: true },
    })
    expect(diagnostics.data.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(diagnostics.data.resources.sufficient).toBe(false)
    expect(diagnostics.data.resources.issues).toEqual([
      expect.objectContaining({ code: 'DISK_LOW', blocking: true, actualMb: 16, requiredMb: 512 }),
    ])
    expect(diagnostics.data.resourceGuard.blockedCount).toBe(1)
    expect(diagnostics.data.resourceGuard.recentBlocks[0]).toMatchObject({
      operation: 'project.run',
      issueCodes: ['DISK_LOW'],
      blockingIssueCodes: ['DISK_LOW'],
    })
    expect(diagnostics.data.operations.find((item) => item.operation === 'project.run')).toMatchObject({
      count: 0,
      blockedCount: 1,
    })
    expect(diagnostics.data.commercialization.remoteWorker).toMatchObject({
      state: 'reserved',
      enabled: false,
      forcedCloud: false,
      networkUsed: false,
    })
    expect(diagnostics.data.limits.maxEventsScanned).toBe(5_000)
    expect(JSON.stringify(diagnostics.data)).not.toContain(dataRoot)
    expect(JSON.stringify(diagnostics.data)).not.toContain('匿名可观测性 API 项目')

    const global = await api<OpenMontageDiagnosticsResponse>(base, '.openmontage.diagnostics')
    expect(global.status).toBe(200)
    expect(global.data.scope).toEqual({ kind: 'global' })
    expect(global.data.resourceGuard.blockedCount).toBe(0)

    const missing = await api<{ code: string }>(base, '.openmontage.diagnostics?id=missing-project')
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('PROJECT_NOT_FOUND')

    const unauthorized = await fetch(`${base}/api/paipiange.openmontage.diagnostics?id=${projectId}`)
    expect(unauthorized.status).toBe(401)
  })
})
