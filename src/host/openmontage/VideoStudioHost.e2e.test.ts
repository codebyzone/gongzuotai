import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../index'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { LlmService } from '../textgen/types'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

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

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于视频工坊 Host API 测试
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

function writeDemoEngineRepo(dataRoot: string): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'demo'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-pipeline.yaml'), DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), DEMO_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'demo', 'script-director.md'), '# Demo Script Director\n\nSynthetic test skill.\n', 'utf8')
}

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

function demoSnapshot(): PipelineCapabilitySnapshot {
  const tools: PipelineCapabilitySnapshot['tools'] = {}
  for (const name of ['tts_selector', 'image_selector', 'video_compose']) {
    tools[name] = { status: 'available', available: true, provider: null, capability: null, runtime: null }
  }
  return {
    source: 'provided',
    generatedAt: '2026-12-16T00:00:00.000Z',
    engineReady: true,
    renderReady: true,
    agent: { available: true, reason: null },
    renderers: { ffmpeg: true, remotion: false, hyperframes: true },
    tools,
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: [],
  }
}

const capabilityProbe: CapabilityProbe = {
  async probe() { return demoSnapshot() },
}

async function seedPausedProject(dataRoot: string): Promise<string> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const repo = new VideoProjectRepository(storage.db)
    return repo.createProject({
      title: '虚构暂停项目',
      pipeline: 'demo-pipeline',
      engineCommit: ENGINE_COMMIT,
      status: 'paused',
      settings: { topic: '虚构暂停主题', language: 'zh-CN', aspectRatio: '16:9', durationSec: 20, fps: 24 },
    }).id
  } finally {
    storage.close()
  }
}

describe('Video studio real Host flows', () => {
  it('supports real list/status-filter/create/reopen across a Host restart with zero paid calls', async () => {
    const dataRoot = join(tmpdir(), `paipiange-vstudio-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    const pausedId = await seedPausedProject(dataRoot)

    const first = createHarness()
    cleanups.push(first.cleanup)
    await apply(first.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: capabilityProbe,
    })
    const base = await startHarnessServer(first.routes)

    const status = await api<{ paidCalls: boolean; engine: { featureFlag?: { enabled: boolean } } | null }>(base, '.openmontage.status')
    expect(status.status).toBe(200)
    expect(status.data.paidCalls).toBe(false)

    const pipelines = await api<{ paidCalls: boolean; available: boolean; pipelines: Array<{ name: string; valid: boolean; available: boolean; description: string }> }>(base, '.openmontage.pipelines')
    expect(pipelines.status).toBe(200)
    expect(pipelines.data.paidCalls).toBe(false)
    expect(pipelines.data.available).toBe(true)
    expect(pipelines.data.pipelines).toEqual([
      expect.objectContaining({ name: 'demo-pipeline', valid: true, available: true, description: '合成测试流水线，仅用于视频工坊 Host API 测试' }),
    ])

    const createBody = {
      clientRequestId: 'vstudio-create-1',
      title: '虚构视频工坊项目',
      topic: '虚构主题：固定时段排练',
      pipeline: 'demo-pipeline',
      language: 'zh-CN',
      durationSec: 36,
      aspectRatio: '9:16',
      fps: 30,
    }
    const created = await api<{
      project: { id: string; title: string; status: string; revision: number; pipeline: string; settings: Record<string, unknown> }
      snapshot: { project: { id: string }; revision: number; stages: unknown[]; artifacts: unknown[]; lastEventSeq: number }
      paidCalls?: boolean
    }>(base, '.openmontage.projects', { method: 'POST', body: JSON.stringify(createBody) })
    expect(created.status).toBe(201)
    expect(created.data.project).toMatchObject({
      title: '虚构视频工坊项目',
      status: 'draft',
      revision: 1,
      pipeline: 'demo-pipeline',
      settings: { topic: '虚构主题：固定时段排练', language: 'zh-CN', durationSec: 36, aspectRatio: '9:16', fps: 30 },
    })
    expect(created.data.snapshot).toMatchObject({ revision: 1, stages: [], artifacts: [], lastEventSeq: 1 })
    const projectId = created.data.project.id

    const drafts = await api<{ projects: Array<{ id: string; status: string; settings: Record<string, unknown> }>; paidCalls: boolean }>(base, '.openmontage.projects?status=draft&limit=200')
    expect(drafts.status).toBe(200)
    expect(drafts.data.paidCalls).toBe(false)
    expect(drafts.data.projects.map((item) => item.id)).toEqual([projectId])
    const paused = await api<{ projects: Array<{ id: string; status: string }> }>(base, '.openmontage.projects?status=paused&limit=200')
    expect(paused.data.projects.map((item) => item.id)).toEqual([pausedId])
    const all = await api<{ projects: Array<{ id: string }> }>(base, '.openmontage.projects?limit=200')
    expect(all.data.projects.map((item) => item.id)).toEqual(expect.arrayContaining([projectId, pausedId]))

    const reopened = await api<{
      paidCalls: boolean
      revision: number
      project: { id: string; title: string; status: string; settings: Record<string, unknown> }
      stages: unknown[]
      artifacts: unknown[]
      approvals: unknown[]
      costs: unknown[]
      runs: unknown[]
      lastEventSeq: number
    }>(base, `.openmontage.project?id=${projectId}`)
    expect(reopened.status).toBe(200)
    expect(reopened.data).toMatchObject({
      paidCalls: false,
      revision: 1,
      project: { id: projectId, title: '虚构视频工坊项目', status: 'draft', settings: { topic: '虚构主题：固定时段排练', durationSec: 36, aspectRatio: '9:16', fps: 30 } },
      stages: [],
      artifacts: [],
      approvals: [],
      costs: [],
      runs: [],
      lastEventSeq: 1,
    })

    first.cleanup()

    const second = createHarness()
    cleanups.push(second.cleanup)
    await apply(second.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: capabilityProbe,
    })
    const restartedBase = await startHarnessServer(second.routes)
    const afterRestart = await api<{
      paidCalls: boolean
      project: { id: string; title: string; status: string; revision: number; settings: Record<string, unknown> }
      stages: unknown[]
      lastEventSeq: number
    }>(restartedBase, `.openmontage.project?id=${projectId}`)
    expect(afterRestart.status).toBe(200)
    expect(afterRestart.data).toMatchObject({
      paidCalls: false,
      revision: 1,
      project: { id: projectId, title: '虚构视频工坊项目', status: 'draft', revision: 1, settings: { topic: '虚构主题：固定时段排练', durationSec: 36, aspectRatio: '9:16', fps: 30 } },
      stages: [],
      lastEventSeq: 1,
    })
    const listAfterRestart = await api<{ projects: Array<{ id: string; title: string }> }>(restartedBase, '.openmontage.projects?limit=200')
    expect(listAfterRestart.data.projects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: projectId, title: '虚构视频工坊项目' }),
    ]))
  }, 60_000)

  it('hides all OpenMontage routes when the feature flag is off while legacy routes stay healthy', async () => {
    const dataRoot = join(tmpdir(), `paipiange-vstudio-off-${randomUUID()}`)
    roots.push(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, { dataRoot, openmontageEnabled: false })
    const base = await startHarnessServer(harness.routes)

    expect((await fetch(`${base}/api/paipiange.openmontage.status`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    expect((await fetch(`${base}/api/paipiange.openmontage.projects`, { headers: { 'x-harness-auth': 'ok' } })).status).toBe(404)
    const creations = await api<{ creations: unknown[] }>(base, '.creations')
    expect(creations.status).toBe(200)
    expect(Array.isArray(creations.data.creations)).toBe(true)
  }, 30_000)
})
