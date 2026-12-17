import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply } from '../index'
import { OPENMONTAGE_RENDER_ASPECT_DIMENSIONS } from '../../shared/openmontage/batch'
import { RenderOutputError, RenderOutputService } from './RenderOutputService'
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

const DEMO_MANIFEST = [
  'name: demo-pipeline',
  'version: "1.0"',
  'description: 合成渲染测试流水线',
  'category: demo',
  'stages:',
  '  - name: outline',
  '    produces: [outline]',
].join('\n') + '\n'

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
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-pipeline.yaml'), DEMO_MANIFEST, 'utf8')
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

interface RuntimeStatus {
  id: string
  label: string
  kind: string
  implemented: boolean
  verified: boolean
  selectable: boolean
  reason: string | null
  checkedAt: string
}

interface RuntimeCatalog {
  runtimes: RuntimeStatus[]
  defaultRuntime: string | null
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
}

interface RenderOutputView {
  id: string
  projectId: string
  kind: string
  runtime: string
  aspect: string
  label: string
  width: number
  height: number
  durationSeconds: number
  mimeType: string
  fileName: string
  relativePath: string
  sizeBytes: number
  sha256: string
  sourceSha256: string
  createdAt: string
}

interface RenderSourceView {
  relativePath: string
  width: number
  height: number
  durationSeconds: number
  sizeBytes: number
  sha256: string
}

interface RenderListResponse {
  projectId: string
  runtimes: RuntimeStatus[]
  defaultRuntime: string | null
  outputs: RenderOutputView[]
  source: RenderSourceView | null
  sourceAvailable: boolean
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
}

interface RenderCreateResponse {
  output: RenderOutputView
  reused: boolean
  source: RenderSourceView
  paidCalls: boolean
  remoteCalls: number
  networkUsed: boolean
}

interface ErrorPayload {
  code?: string
  message?: string
}

function requireFfmpeg(): void {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore', timeout: 15000 })
    execFileSync('ffprobe', ['-hide_banner', '-version'], { stdio: 'ignore', timeout: 15000 })
  } catch {
    throw new Error('T53 高级渲染测试需要本机 ffmpeg 与 ffprobe')
  }
}

function probeVideo(filePath: string): { width: number; height: number; duration: number } {
  const raw = execFileSync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration',
    '-of', 'json',
    filePath,
  ], { encoding: 'utf8', timeout: 30000 })
  const parsed = JSON.parse(raw) as { streams?: Array<{ width?: number; height?: number }>; format?: { duration?: string } }
  const stream = parsed.streams?.[0]
  if (!stream?.width || !stream?.height) throw new Error('ffprobe did not return video dimensions')
  return { width: stream.width, height: stream.height, duration: Number(parsed.format?.duration ?? 0) }
}

function writeSyntheticSource(projectDir: string): string {
  const rendersDir = join(projectDir, 'renders')
  mkdirSync(rendersDir, { recursive: true })
  const target = join(rendersDir, 'source-demo.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-f', 'lavfi',
    '-i', 'testsrc=size=320x180:rate=24:duration=1',
    '-f', 'lavfi',
    '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'ultrafast',
    '-c:a', 'aac',
    '-b:a', '64k',
    '-shortest',
    target,
  ], { stdio: 'ignore', timeout: 60000 })
  return target
}

async function setup() {
  requireFfmpeg()
  const dataRoot = join(tmpdir(), `paipiange-render-e2e-${randomUUID()}`)
  roots.push(dataRoot)
  writeDemoEngineRepo(dataRoot)
  const harness = createHostContext()
  cleanups.push(harness.cleanup)
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: capabilityProbe,
  })
  const base = await startHarnessServer(harness.routes)
  const db = new Database(join(dataRoot, 'paipiange', 'paipiange.sqlite'))
  cleanups.push(() => db.close())
  db.pragma('foreign_keys = ON')
  const seedRepo = new VideoProjectRepository(db)
  const workspace = createSyntheticWorkspace(dataRoot).workspace
  return { base, dataRoot, seedRepo, workspace }
}

async function createProject(base: string, title: string): Promise<string> {
  const created = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
    method: 'POST',
    body: JSON.stringify({ clientRequestId: `create-${title}`, title, pipeline: 'demo-pipeline' }),
  })
  expect(created.status).toBe(201)
  return created.data.project.id
}

function projectDir(dataRoot: string, projectId: string): string {
  return join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
}

describe('Advanced local render outputs host API (T53)', () => {
  it('reports only verified local ffmpeg runtime and blocks unverified runtimes and missing sources', async () => {
    const { base, dataRoot, seedRepo, workspace } = await setup()
    const projectId = await createProject(base, '虚构渲染目录项目')
    const catalogResponse = await api<RuntimeCatalog>(base, '.openmontage.render.runtimes')
    expect(catalogResponse.status).toBe(200)
    const catalog = catalogResponse.data
    expect(catalog).toMatchObject({ defaultRuntime: 'local-ffmpeg', paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(catalog.runtimes.map((runtime) => runtime.id)).toEqual(['local-ffmpeg', 'hyperframes', '3d'])
    expect(catalog.runtimes[0]).toMatchObject({
      id: 'local-ffmpeg',
      implemented: true,
      verified: true,
      selectable: true,
      reason: null,
    })
    for (const id of ['hyperframes', '3d']) {
      const runtime = catalog.runtimes.find((item) => item.id === id)
      expect(runtime).toMatchObject({ implemented: false, verified: false, selectable: false })
      expect(runtime?.reason).toContain('未开放选择')
    }

    const hyperframesPreview = await api<ErrorPayload>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-hyperframes-1', runtime: 'hyperframes' }),
    })
    expect(hyperframesPreview.status).toBe(422)
    expect(hyperframesPreview.data.code).toBe('RENDER_RUNTIME_UNVERIFIED')

    const threeDAspect = await api<ErrorPayload>(base, `.openmontage.project.render.aspect?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-3d-1', runtime: '3d', aspect: '16:9' }),
    })
    expect(threeDAspect.status).toBe(422)
    expect(threeDAspect.data.code).toBe('RENDER_RUNTIME_UNVERIFIED')

    const unknownRuntime = await api<ErrorPayload>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-runtime-bad-1', runtime: 'cloud-video' }),
    })
    expect(unknownRuntime.status).toBe(422)
    expect(unknownRuntime.data.code).toBe('RENDER_INVALID_INPUT')

    const badAspect = await api<ErrorPayload>(base, `.openmontage.project.render.aspect?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-aspect-bad-1', runtime: 'local-ffmpeg', aspect: '4:3' }),
    })
    expect(badAspect.status).toBe(422)
    expect(badAspect.data.code).toBe('RENDER_INVALID_ASPECT')

    const missingProject = await api<ErrorPayload>(base, '.openmontage.project.render.outputs?projectId=missing-project')
    expect(missingProject.status).toBe(404)
    expect(missingProject.data.code).toBe('PROJECT_NOT_FOUND')

    const outputs = await api<RenderListResponse>(base, `.openmontage.project.render.outputs?projectId=${encodeURIComponent(projectId)}`)
    expect(outputs.status).toBe(200)
    expect(outputs.data).toMatchObject({
      projectId,
      defaultRuntime: 'local-ffmpeg',
      outputs: [],
      source: null,
      sourceAvailable: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })

    const noSource = await api<ErrorPayload>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-no-source-1' }),
    })
    expect(noSource.status).toBe(409)
    expect(noSource.data.code).toBe('RENDER_OUTPUT_NOT_READY')

    const unavailable = new RenderOutputService({
      repo: seedRepo,
      workspace,
      probeFfmpeg: async () => false,
    })
    const unavailableCatalog = await unavailable.getRuntimeCatalog()
    expect(unavailableCatalog.defaultRuntime).toBeNull()
    expect(unavailableCatalog.runtimes.find((runtime) => runtime.id === 'local-ffmpeg')).toMatchObject({ verified: false, selectable: false })
    let caught: unknown = null
    try {
      await unavailable.createPreview(projectId, { runtime: 'local-ffmpeg' })
    } catch (cause) {
      caught = cause
    }
    expect(caught).toBeInstanceOf(RenderOutputError)
    expect((caught as RenderOutputError).code).toBe('RENDER_RUNTIME_UNAVAILABLE')
    expect(existsSync(projectDir(dataRoot, projectId))).toBe(true)
  })

  it('transcodes real preview and multi-aspect outputs with dedupe, range media and download headers', async () => {
    const { base, dataRoot } = await setup()
    const projectId = await createProject(base, '虚构高级渲染项目')
    const dir = projectDir(dataRoot, projectId)
    const sourceFile = writeSyntheticSource(dir)
    expect(existsSync(sourceFile)).toBe(true)

    const initial = await api<RenderListResponse>(base, `.openmontage.project.render.outputs?projectId=${encodeURIComponent(projectId)}`)
    expect(initial.status).toBe(200)
    expect(initial.data.sourceAvailable).toBe(true)
    const source = initial.data.source as RenderSourceView
    expect(source).toMatchObject({ width: 320, height: 180 })
    expect(source.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(source.sizeBytes).toBeGreaterThan(0)
    expect(source.durationSeconds).toBeGreaterThan(0.5)
    expect(initial.data.outputs).toHaveLength(0)

    const previewResponse = await api<RenderCreateResponse & ErrorPayload>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-preview-1', runtime: 'local-ffmpeg' }),
    })
    expect(previewResponse.status).toBe(201)
    expect(previewResponse.data).toMatchObject({ reused: false, paidCalls: false, remoteCalls: 0, networkUsed: false })
    const preview = previewResponse.data.output
    expect(preview).toMatchObject({
      projectId,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      width: 320,
      height: 180,
      mimeType: 'video/mp4',
      sourceSha256: source.sha256,
      relativePath: `renders/advanced/preview-${source.sha256.slice(0, 12)}.mp4`,
    })
    expect(preview.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(preview.sizeBytes).toBeGreaterThan(0)
    expect(preview.durationSeconds).toBeGreaterThan(0.5)
    const previewFile = join(dir, ...preview.relativePath.split('/'))
    expect(existsSync(previewFile)).toBe(true)
    expect(probeVideo(previewFile)).toMatchObject({ width: 320, height: 180 })

    const previewReplay = await api<RenderCreateResponse>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-preview-1', runtime: 'local-ffmpeg' }),
    })
    expect(previewReplay.status).toBe(201)
    expect(previewReplay.data.output.id).toBe(preview.id)

    const previewReuse = await api<RenderCreateResponse>(base, `.openmontage.project.render.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-preview-2', runtime: 'local-ffmpeg' }),
    })
    expect(previewReuse.status).toBe(201)
    expect(previewReuse.data).toMatchObject({ reused: true })
    expect(previewReuse.data.output.id).toBe(preview.id)

    const aspectOutputs: RenderOutputView[] = []
    for (const aspect of ['16:9', '9:16', '1:1'] as const) {
      const expected = OPENMONTAGE_RENDER_ASPECT_DIMENSIONS[aspect]
      const created = await api<RenderCreateResponse & ErrorPayload>(base, `.openmontage.project.render.aspect?id=${encodeURIComponent(projectId)}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `render-aspect-${aspect}`, runtime: 'local-ffmpeg', aspect }),
      })
      expect(created.status).toBe(201)
      expect(created.data).toMatchObject({ reused: false, paidCalls: false, remoteCalls: 0, networkUsed: false })
      const output = created.data.output
      expect(output).toMatchObject({
        projectId,
        kind: 'aspect',
        runtime: 'local-ffmpeg',
        aspect,
        width: expected.width,
        height: expected.height,
        mimeType: 'video/mp4',
        sourceSha256: source.sha256,
      })
      const file = join(dir, ...output.relativePath.split('/'))
      expect(existsSync(file)).toBe(true)
      expect(probeVideo(file)).toMatchObject({ width: expected.width, height: expected.height })
      aspectOutputs.push(output)
    }
    expect(new Set(aspectOutputs.map((output) => output.id)).size).toBe(3)

    const repeatedAspect = await api<RenderCreateResponse>(base, `.openmontage.project.render.aspect?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'render-aspect-9x16-again', runtime: 'local-ffmpeg', aspect: '9:16' }),
    })
    expect(repeatedAspect.status).toBe(201)
    expect(repeatedAspect.data.reused).toBe(true)
    expect(repeatedAspect.data.output.id).toBe(aspectOutputs[1]?.id)

    const listed = await api<RenderListResponse>(base, `.openmontage.project.render.outputs?projectId=${encodeURIComponent(projectId)}`)
    expect(listed.status).toBe(200)
    expect(listed.data.outputs).toHaveLength(4)
    expect(new Set(listed.data.outputs.map((output) => `${output.kind}:${output.aspect}`))).toEqual(new Set([
      'preview:source',
      'aspect:16:9',
      'aspect:9:16',
      'aspect:1:1',
    ]))

    const mediaBase = `${base}/api/paipiange.openmontage.project.render.media?projectId=${encodeURIComponent(projectId)}&outputId=${encodeURIComponent(preview.id)}`
    const full = await fetch(mediaBase, { headers: { 'x-harness-auth': 'ok' } })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    const fullBytes = Buffer.from(await full.arrayBuffer())
    expect(fullBytes.length).toBe(preview.sizeBytes)

    const ranged = await fetch(mediaBase, { headers: { 'x-harness-auth': 'ok', Range: 'bytes=0-99' } })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe(`bytes 0-99/${preview.sizeBytes}`)
    expect((await ranged.arrayBuffer()).byteLength).toBe(100)

    const head = await fetch(mediaBase, { method: 'HEAD', headers: { 'x-harness-auth': 'ok' } })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(preview.sizeBytes))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await fetch(`${mediaBase}&download=1`, { headers: { 'x-harness-auth': 'ok' } })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toBe(`attachment; filename="${preview.fileName}"`)
    expect((await download.arrayBuffer()).byteLength).toBe(preview.sizeBytes)

    const invalidRange = await fetch(mediaBase, { headers: { 'x-harness-auth': 'ok', Range: 'bytes=999999999-' } })
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('content-type')).toContain('application/json')
    const invalidRangeBody = await invalidRange.json() as { totalBytes?: number }
    expect(invalidRangeBody.totalBytes).toBe(preview.sizeBytes)

    const missingOutput = await fetch(
      `${base}/api/paipiange.openmontage.project.render.media?projectId=${encodeURIComponent(projectId)}&outputId=missing-output`,
      { headers: { 'x-harness-auth': 'ok' } },
    )
    expect(missingOutput.status).toBe(404)
    expect((await missingOutput.json() as ErrorPayload).code).toBe('RENDER_OUTPUT_NOT_FOUND')

    const otherProject = await createProject(base, '虚构其他渲染项目')
    const crossProject = await api<ErrorPayload>(
      base,
      `.openmontage.project.render.media?projectId=${encodeURIComponent(otherProject)}&outputId=${encodeURIComponent(preview.id)}`,
    )
    expect(crossProject.status).toBe(404)
    expect(crossProject.data.code).toBe('RENDER_OUTPUT_NOT_FOUND')

    unlinkSync(join(dir, ...aspectOutputs[2]!.relativePath.split('/')))
    const missingFile = await api<ErrorPayload>(
      base,
      `.openmontage.project.render.media?projectId=${encodeURIComponent(projectId)}&outputId=${encodeURIComponent(aspectOutputs[2]!.id)}`,
    )
    expect(missingFile.status).toBe(404)
    expect(missingFile.data.code).toBe('RENDER_OUTPUT_FILE_MISSING')
  })
})
