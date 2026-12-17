import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../index'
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
description: 合成测试流水线，仅用于系列与模板库 Host API 测试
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
      renderers: { ffmpeg: true, remotion: false, hyperframes: true },
      tools: {},
      capabilitySummary: [],
      runtimeWarnings: [],
      issues: [],
    }
    return snapshot
  },
}

interface LibraryAssetVersion {
  assetId: string
  version: number
  name: string
  description: string
  source: string
  license: string
  authorized: boolean
  payload: Record<string, unknown>
  contentHash: string
}

interface LibraryTemplateVersion {
  templateId: string
  version: number
  name: string
  pipeline: string
  description: string
  settings: Record<string, unknown>
  costPolicy: string
  contentHash: string
}

interface LibraryAssetResult {
  asset: LibraryAssetVersion & { currentVersion: number; versions: LibraryAssetVersion[] }
  paidCalls: boolean
}

interface LibraryTemplateResult {
  template: LibraryTemplateVersion & { currentVersion: number; versions: LibraryTemplateVersion[] }
  paidCalls: boolean
}

interface ProjectResponse {
  project: { id: string; title: string; status: string; pipeline: string; settings: Record<string, unknown> }
  snapshot: {
    project: { id: string; status: string; settings: Record<string, unknown> }
    stages: unknown[]
    runs: unknown[]
    artifacts: unknown[]
    library?: {
      hash: string
      immutable: boolean
      binding: {
        series: { id: string; name: string } | null
        template: LibraryTemplateVersion | null
        assets: LibraryAssetVersion[]
      }
    }
  }
}

async function setup() {
  const dataRoot = join(tmpdir(), `paipiange-library-e2e-${randomUUID()}`)
  roots.push(dataRoot)
  writeDemoEngineRepo(dataRoot)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: capabilityProbe,
  })
  const base = await startHarnessServer(harness.routes)
  return { base }
}

describe('Series, reusable assets and versioned templates (T52)', () => {
  it('versions library entries, binds immutable snapshots, isolates same-series projects and batch-creates drafts only', async () => {
    const { base } = await setup()

    const empty = await api<{ series: unknown[]; assets: unknown[]; templates: unknown[]; paidCalls: boolean }>(base, '.openmontage.library')
    expect(empty.status).toBe(200)
    expect(empty.data).toMatchObject({ series: [], assets: [], templates: [], paidCalls: false })

    const seriesCreated = await api<{ series: { id: string; name: string }; paidCalls: boolean }>(base, '.openmontage.library.series', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'lib-series-1', name: '虚构系列', description: '同系列测试' }),
    })
    expect(seriesCreated.status).toBe(201)
    expect(seriesCreated.data.paidCalls).toBe(false)
    const seriesId = seriesCreated.data.series.id
    const seriesReplay = await api<{ series: { id: string } }>(base, '.openmontage.library.series', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'lib-series-1', name: '虚构系列', description: '同系列测试' }),
    })
    expect(seriesReplay.data.series.id).toBe(seriesId)

    const unauthorized = await api<{ code: string }>(base, '.openmontage.library.asset', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-asset-bad-1',
        kind: 'character',
        name: '未授权角色',
        source: '原创',
        license: 'CC0',
        authorized: false,
        payload: { description: '测试' },
      }),
    })
    expect(unauthorized.status).toBe(422)
    expect(unauthorized.data.code).toBe('LIBRARY_AUTHORIZATION_REQUIRED')

    const noLicense = await api<{ code: string }>(base, '.openmontage.library.asset', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-asset-bad-2',
        kind: 'voice',
        name: '无许可音色',
        source: '原创',
        authorized: true,
        payload: { voiceId: 'demo' },
      }),
    })
    expect(noLicense.status).toBe(422)
    expect(noLicense.data.code).toBe('LIBRARY_LICENSE_REQUIRED')

    const secretPayload = await api<{ code: string }>(base, '.openmontage.library.asset', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-asset-bad-3',
        kind: 'character',
        name: '敏感字段角色',
        source: '原创',
        license: 'CC0',
        authorized: true,
        payload: { apiKey: 'should-not-be-stored' },
      }),
    })
    expect(secretPayload.status).toBe(422)
    expect(secretPayload.data.code).toBe('VALIDATION_ERROR')

    const assetCreated = await api<LibraryAssetResult>(base, '.openmontage.library.asset', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-asset-1',
        kind: 'character',
        name: '虚构角色',
        description: '系列主角',
        source: '原创设定',
        license: 'CC0',
        attribution: '拍片哥工作台测试',
        authorized: true,
        payload: { description: '暖棕色外套', prompt: 'synthetic character' },
      }),
    })
    expect(assetCreated.status).toBe(201)
    expect(assetCreated.data.paidCalls).toBe(false)
    expect(assetCreated.data.asset).toMatchObject({ version: 1, currentVersion: 1, kind: 'character', authorized: true, license: 'CC0' })
    expect(assetCreated.data.asset.contentHash).toMatch(/^[0-9a-f]{64}$/)
    const assetId = assetCreated.data.asset.assetId
    const assetHashV1 = assetCreated.data.asset.contentHash

    const templateSecretSetting = await api<{ code: string }>(base, '.openmontage.library.template', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-template-bad-1',
        name: '坏模板',
        pipeline: 'demo-pipeline',
        settings: { providerPreferences: { accessToken: 'should-not-store' } },
        costPolicy: 'no_paid_calls',
      }),
    })
    expect(templateSecretSetting.status).toBe(422)
    expect(templateSecretSetting.data.code).toBe('VALIDATION_ERROR')

    const badPipeline = await api<{ code: string }>(base, '.openmontage.library.template', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-template-bad-2',
        name: '坏流水线模板',
        pipeline: 'bad pipeline!',
        settings: {},
        costPolicy: 'no_paid_calls',
      }),
    })
    expect(badPipeline.status).toBe(422)
    expect(badPipeline.data.code).toBe('LIBRARY_INVALID')

    const templateCreated = await api<LibraryTemplateResult>(base, '.openmontage.library.template', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-template-1',
        name: '虚构竖屏模板',
        pipeline: 'demo-pipeline',
        description: '系列默认模板',
        settings: { language: 'zh-CN', durationSec: 36, aspectRatio: '9:16', fps: 30 },
        costPolicy: 'no_paid_calls',
      }),
    })
    expect(templateCreated.status).toBe(201)
    expect(templateCreated.data.paidCalls).toBe(false)
    expect(templateCreated.data.template).toMatchObject({ version: 1, currentVersion: 1, pipeline: 'demo-pipeline', costPolicy: 'no_paid_calls' })
    const templateId = templateCreated.data.template.templateId
    expect(templateCreated.data.template.contentHash).toMatch(/^[0-9a-f]{64}$/)

    const sameTemplate = await api<LibraryTemplateResult>(base, '.openmontage.library.template.update', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-template-noop-1',
        id: templateId,
        name: '虚构竖屏模板',
        pipeline: 'demo-pipeline',
        description: '系列默认模板',
        settings: { language: 'zh-CN', durationSec: 36, aspectRatio: '9:16', fps: 30 },
        costPolicy: 'no_paid_calls',
      }),
    })
    expect(sameTemplate.status).toBe(200)
    expect(sameTemplate.data.template.currentVersion).toBe(1)

    const mismatch = await api<{ code: string }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proj-mismatch-1',
        title: '管线不一致项目',
        pipeline: 'another-pipeline',
        templateId,
        templateVersion: 1,
      }),
    })
    expect(mismatch.status).toBe(422)
    expect(mismatch.data.code).toBe('LIBRARY_TEMPLATE_PIPELINE_MISMATCH')

    const projectOneBody = {
      clientRequestId: 'proj-lib-1',
      title: '系列第一个项目',
      topic: '虚构主题一',
      seriesId,
      templateId,
      templateVersion: 1,
      libraryAssets: [{ id: assetId, version: 1 }],
      durationSec: 24,
    }
    const projectOne = await api<ProjectResponse>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify(projectOneBody),
    })
    expect(projectOne.status).toBe(201)
    expect(projectOne.data.project).toMatchObject({
      title: '系列第一个项目',
      status: 'draft',
      pipeline: 'demo-pipeline',
      settings: {
        topic: '虚构主题一',
        language: 'zh-CN',
        durationSec: 24,
        aspectRatio: '9:16',
        fps: 30,
        series: { id: seriesId, name: '虚构系列' },
        template: { id: templateId, name: '虚构竖屏模板', version: 1, pipeline: 'demo-pipeline' },
        libraryAssets: [expect.objectContaining({ id: assetId, version: 1, kind: 'character', name: '虚构角色', source: '原创设定', license: 'CC0' })],
      },
    })
    expect(projectOne.data.snapshot).toMatchObject({
      project: { status: 'draft' },
      stages: [],
      runs: [],
      artifacts: [],
      library: {
        immutable: true,
        binding: {
          series: { id: seriesId, name: '虚构系列' },
          template: { id: templateId, version: 1, pipeline: 'demo-pipeline', settings: expect.objectContaining({ durationSec: 36 }) },
          assets: [expect.objectContaining({ assetId: assetId, version: 1, contentHash: assetHashV1 })],
        },
      },
    })
    const projectOneId = projectOne.data.project.id
    const projectOneHash = projectOne.data.snapshot.library?.hash
    expect(projectOneHash).toMatch(/^[0-9a-f]{64}$/)

    const projectOneReplay = await api<ProjectResponse>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify(projectOneBody),
    })
    expect(projectOneReplay.status).toBe(201)
    expect(projectOneReplay.data.project.id).toBe(projectOneId)

    const projectTwo = await api<ProjectResponse>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proj-lib-2',
        title: '系列第二个项目',
        topic: '虚构主题二',
        seriesId,
        templateId,
        templateVersion: 1,
        libraryAssets: [{ id: assetId, version: 1 }],
      }),
    })
    expect(projectTwo.status).toBe(201)
    expect(projectTwo.data.project.id).not.toBe(projectOneId)

    const assetV2 = await api<LibraryAssetResult>(base, '.openmontage.library.asset.update', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-asset-2',
        id: assetId,
        name: '虚构角色',
        description: '更新后的角色设定',
        source: '原创设定',
        license: 'CC0',
        attribution: '',
        authorized: true,
        payload: { description: '金色外套', prompt: 'synthetic character v2' },
      }),
    })
    expect(assetV2.status).toBe(200)
    expect(assetV2.data.asset.currentVersion).toBe(2)
    expect(assetV2.data.asset.versions.map((item) => item.version)).toEqual([1, 2])
    expect(assetV2.data.asset.versions[0]).toMatchObject({ description: '系列主角', contentHash: assetHashV1 })

    const templateV2 = await api<LibraryTemplateResult>(base, '.openmontage.library.template.update', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'lib-template-2',
        id: templateId,
        name: '虚构竖屏模板',
        pipeline: 'demo-pipeline',
        description: '系列默认模板 v2',
        settings: { language: 'zh-CN', durationSec: 48, aspectRatio: '16:9', fps: 24, budget: { currency: 'CNY', capMinor: 0, requirePaidApproval: true } },
        costPolicy: 'paid_approval_required',
      }),
    })
    expect(templateV2.status).toBe(200)
    expect(templateV2.data.template.currentVersion).toBe(2)
    expect(templateV2.data.template.versions.map((item) => item.version)).toEqual([1, 2])
    expect(templateV2.data.template.versions[0]).toMatchObject({ description: '系列默认模板', costPolicy: 'no_paid_calls' })
    expect(templateV2.data.template.versions[0].settings).toMatchObject({ durationSec: 36, aspectRatio: '9:16' })

    const projectOneAfter = await api<ProjectResponse['snapshot']>(base, `.openmontage.project?id=${projectOneId}`)
    expect(projectOneAfter.status).toBe(200)
    expect(projectOneAfter.data.library?.hash).toBe(projectOneHash)
    expect(projectOneAfter.data.library?.immutable).toBe(true)
    expect(projectOneAfter.data.library?.binding.template).toMatchObject({ id: templateId, version: 1, description: '系列默认模板', costPolicy: 'no_paid_calls' })
    expect(projectOneAfter.data.library?.binding.assets[0]).toMatchObject({ version: 1, description: '系列主角', contentHash: assetHashV1 })
    expect(projectOneAfter.data.project.settings).toMatchObject({ template: { version: 1 }, series: { id: seriesId } })

    const projectTwoAfter = await api<ProjectResponse['snapshot']>(base, `.openmontage.project?id=${projectTwo.data.project.id}`)
    expect(projectTwoAfter.data.library?.binding.series).toMatchObject({ id: seriesId })
    expect(projectTwoAfter.data.library?.binding.template).toMatchObject({ version: 1 })
    expect(projectTwoAfter.data.library?.hash).toBe(projectOneHash)
    expect(projectTwoAfter.data.project.settings).toMatchObject({ topic: '虚构主题二', durationSec: 36, aspectRatio: '9:16', fps: 30 })

    const batchBody = {
      clientRequestId: 'batch-lib-1',
      seriesId,
      templateId,
      templateVersion: 2,
      topic: '批量默认主题',
      libraryAssets: [{ id: assetId, version: 2 }],
      items: [
        { title: '批量草稿一' },
        { title: '批量草稿二', topic: '批量覆盖主题' },
      ],
    }
    const batch = await api<{
      batchId: string
      count: number
      projects: Array<{ id: string; status: string; title: string; settings: Record<string, unknown> }>
      runStarted: boolean
      paidCalls: boolean
      library: { hash: string; seriesId: string; templateId: string; templateVersion: number; assetCount: number }
    }>(base, '.openmontage.projects.batch', { method: 'POST', body: JSON.stringify(batchBody) })
    expect(batch.status).toBe(201)
    expect(batch.data).toMatchObject({
      count: 2,
      runStarted: false,
      paidCalls: false,
      library: { seriesId, templateId, templateVersion: 2, assetCount: 1 },
    })
    expect(batch.data.projects.map((item) => item.status)).toEqual(['draft', 'draft'])
    expect(batch.data.projects[0].settings).toMatchObject({ topic: '批量默认主题', durationSec: 48, aspectRatio: '16:9', fps: 24, template: { version: 2 } })
    expect(batch.data.projects[1].settings).toMatchObject({ topic: '批量覆盖主题', template: { version: 2 } })
    expect(batch.data.library.hash).toMatch(/^[0-9a-f]{64}$/)

    const batchReplay = await api<{ count: number; projects: Array<{ id: string }>; batchId: string }>(base, '.openmontage.projects.batch', {
      method: 'POST',
      body: JSON.stringify(batchBody),
    })
    expect(batchReplay.status).toBe(201)
    expect(batchReplay.data.batchId).toBe(batch.data.batchId)
    expect(batchReplay.data.projects.map((item) => item.id)).toEqual(batch.data.projects.map((item) => item.id))

    const all = await api<{ projects: Array<{ id: string; status: string }>; paidCalls: boolean }>(base, '.openmontage.projects?limit=200')
    expect(all.data.paidCalls).toBe(false)
    expect(all.data.projects).toHaveLength(4)
    expect(all.data.projects.every((item) => item.status === 'draft')).toBe(true)

    for (const project of batch.data.projects) {
      const snapshot = await api<ProjectResponse['snapshot']>(base, `.openmontage.project?id=${project.id}`)
      expect(snapshot.data.stages).toEqual([])
      expect(snapshot.data.runs).toEqual([])
      expect(snapshot.data.library?.binding.template).toMatchObject({ id: templateId, version: 2, description: '系列默认模板 v2', costPolicy: 'paid_approval_required' })
      expect(snapshot.data.library?.binding.assets[0]).toMatchObject({ version: 2, description: '更新后的角色设定' })
      expect(snapshot.data.library?.hash).toBe(batch.data.library.hash)
    }

    const badBatch = await api<{ code: string }>(base, '.openmontage.projects.batch', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'batch-bad-1', templateId, items: [] }),
    })
    expect(badBatch.status).toBe(422)

    const badAssetRef = await api<{ code: string }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'proj-bad-asset-1',
        title: '不存在资产项目',
        seriesId,
        templateId,
        libraryAssets: [{ id: 'missing-asset', version: 1 }],
      }),
    })
    expect(badAssetRef.status).toBe(404)
    expect(badAssetRef.data.code).toBe('LIBRARY_ASSET_NOT_FOUND')

    const catalog = await api<{
      series: Array<{ id: string; name: string }>
      assets: LibraryAssetResult['asset'][]
      templates: LibraryTemplateResult['template'][]
      paidCalls: boolean
    }>(base, '.openmontage.library')
    expect(catalog.data.paidCalls).toBe(false)
    expect(catalog.data.series).toEqual([expect.objectContaining({ id: seriesId, name: '虚构系列' })])
    expect(catalog.data.assets).toEqual([expect.objectContaining({ assetId: assetId, currentVersion: 2 })])
    expect(catalog.data.templates).toEqual([expect.objectContaining({ templateId, currentVersion: 2, costPolicy: 'paid_approval_required' })])
  })
})
