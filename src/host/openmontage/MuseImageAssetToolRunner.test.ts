import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { AssetRepository } from '../storage/assetRepository'
import { PaipiangeDatabase } from '../storage/database'
import { SettingsRepository } from '../storage/SettingsRepository'
import { MuseTaskService } from '../muse/MuseTaskService'
import { AssetToolError, type AssetToolRequest } from './AssetTools'
import { createTinyPng, tinyPngDimensions } from './Asset.fixtures'
import { MuseImageAssetToolRunner } from './MuseImageAssetToolRunner'

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
const servers: Server[] = []
const temporaryRoots: string[] = []
const openStorages: Array<{ close: () => void }> = []
const PNG_BYTES = createTinyPng(180, 320)

afterEach(() => {
  for (const storage of openStorages.splice(0)) {
    try { storage.close() } catch { /* already closed */ }
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface MockMuse {
  baseUrl: string
  requests: Array<{ method?: string; url?: string; body: unknown; headers: Record<string, unknown> }>
  postCount: number
  pollCount: number
}

async function startMockMuse(
  handler: (req: { method?: string; url?: string; body: unknown }, res: ServerResponse, mock: MockMuse) => void,
  options: { models?: string[]; failPostStatus?: number } = {},
): Promise<MockMuse> {
  const mock: MockMuse = { baseUrl: '', requests: [], postCount: 0, pollCount: 0 }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      let body: unknown = null
      if (chunks.length > 0) {
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { body = null }
      }
      const record = { method: req.method, url: req.url, body, headers: req.headers as Record<string, unknown> }
      mock.requests.push(record)
      if (req.method === 'POST') mock.postCount += 1
      if (req.method === 'GET' && /\/images\/tasks\/[^/]+$/.test(req.url ?? '')) mock.pollCount += 1
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: (options.models ?? ['muse-spark', 'muse-image']).map((id) => ({ id })) }))
        return
      }
      if (req.method === 'POST' && options.failPostStatus) {
        res.writeHead(options.failPostStatus, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'upstream failure with sensitive detail sk-test-secret' }))
        return
      }
      handler(record, res, mock)
    })
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  mock.baseUrl = `http://127.0.0.1:${port}/v1`
  return mock
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function setup(mock: MockMuse, options: {
  imageModel?: string
  imageCapability?: boolean
} = {}) {
  const root = join(tmpdir(), `paipiange-muse-runner-test-${crypto.randomUUID()}`)
  temporaryRoots.push(root)
  const projectRoot = join(root, 'project')
  mkdirSync(projectRoot, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
  openStorages.push(storage)
  const settings = new SettingsRepository(storage.db)
  const assets = new AssetRepository(storage.db, storage.paths)
  const backend = settings.createBackend({
    name: '测试 Muse 图片',
    kind: 'muse2api',
    muse: {
      baseUrl: mock.baseUrl,
      apiKey: 'sk-test-secret-key',
      imageModel: options.imageModel ?? 'muse-image',
      capabilities: { image: options.imageCapability ?? true, video: false, chat: false },
      concurrency: 1,
      requestTimeoutMs: 5000,
      imageDeadlineMs: 60_000,
      videoDeadlineMs: 60_000,
    },
  })
  const museTasks = new MuseTaskService(storage.db, settings, assets)
  const runner = new MuseImageAssetToolRunner({ settings, museTasks, assets })
  return { root, projectRoot, storage, settings, assets, backend, museTasks, runner }
}

function imageRequest(provider: string, projectRoot: string, overrides: Partial<AssetToolRequest> = {}): AssetToolRequest {
  return {
    projectId: 'project-1',
    projectRevision: 7,
    projectRoot,
    toolName: 'image_selector',
    provider,
    assetType: 'image',
    description: '虚构测试图片：暖色灯笼',
    inputs: { prompt: '虚构测试图片：暖色灯笼', aspect_ratio: '9:16' },
    outputPath: 'assets/scene_1.png',
    assetId: 'asset-1',
    ...overrides,
  }
}

describe('MuseImageAssetToolRunner', () => {
  it('generates via MuseTaskService, maps PNG into the project and records unknown-cost provenance', async () => {
    const mock = await startMockMuse((req, res) => {
      if (req.method === 'POST') {
        json(res, 202, { id: 'remote-img-1' })
      } else {
        json(res, 200, { id: 'remote-img-1', status: 'completed', data: [{ b64_json: PNG_BYTES.toString('base64') }] })
      }
    })
    const { projectRoot, assets, backend, runner, storage } = await setup(mock)
    const result = await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))

    expect(result.provider).toBe(`muse2api:${backend.id}`)
    expect(result.model).toBe('muse-image')
    expect(result.format).toBe('png')
    expect(result.mimeType).toBe('image/png')
    expect(result.sha256).toBe(createHash('sha256').update(PNG_BYTES).digest('hex'))
    expect(result.sizeBytes).toBe(PNG_BYTES.length)
    expect(result.resolution).toBe('180x320')
    expect(result.costUsd).toBe(0)
    expect(result.networkUsed).toBe(true)
    expect(result.license).toContain('Muse2API remote generation')
    expect(result.generationSummary).toContain('remote-img-1')
    expect(result.generationSummary).toContain('费用未知')
    const metadata = result.metadata as Record<string, any>
    expect(metadata).toMatchObject({
      backendId: backend.id,
      model: 'muse-image',
      remoteTaskId: 'remote-img-1',
      reused: false,
      outputMappedTo: 'png',
      sourceResolution: '180x320',
      outputResolution: '180x320',
      costStatus: 'unknown',
      licenseStatus: 'not_declared',
      networkUsed: true,
    })
    expect(metadata.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(metadata.costNote).toContain('不得视为 $0')
    const phases = (metadata.phaseTrace as Array<{ phase: string }>).map((item) => item.phase)
    expect(phases).toEqual(expect.arrayContaining(['submitting', 'submitted', 'polling', 'downloading', 'saved']))
    expect(readFileSync(join(projectRoot, 'assets', 'scene_1.png'))).toEqual(PNG_BYTES)
    expect(mock.postCount).toBe(1)
    const post = mock.requests.find((item) => item.method === 'POST')!
    expect(post.url).toBe('/v1/images/tasks')
    expect(post.body).toMatchObject({ model: 'muse-image', prompt: '虚构测试图片：暖色灯笼', size: '9:16' })
    expect(post.headers['idempotency-key']).toMatch(/^paipiange:openmontage-/)

    const libraryAsset = assets.getById(String(metadata.assetLibraryAssetId))
    expect(libraryAsset).toBeTruthy()
    expect(libraryAsset).toMatchObject({
      kind: 'image',
      mimeType: 'image/png',
      tags: ['openmontage', 'muse2api', 'image_selector'],
      sourceType: 'openmontage',
      sourceProjectId: 'project-1',
      sourceRevision: 7,
      sourceDeliverable: 'asset:asset-1',
    })
    expect(assets.readVerifiedContent(libraryAsset!.id)).toEqual(PNG_BYTES)
    expect(JSON.stringify({ result, libraryAsset })).not.toContain('sk-test-secret-key')

    // Replaying the same request reuses the saved Muse asset with zero HTTP requests.
    const requestCount = mock.requests.length
    const replay = await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))
    expect(mock.requests).toHaveLength(requestCount)
    expect(mock.postCount).toBe(1)
    const replayMeta = replay.metadata as Record<string, any>
    expect(replayMeta.reused).toBe(true)
    expect(replayMeta.remoteTaskId).toBe('remote-img-1')
    expect(replayMeta.assetLibraryAssetId).toBe(libraryAsset!.id)
    expect(replayMeta.phaseTrace).toEqual([])
    expect(readFileSync(join(projectRoot, 'assets', 'scene_1.png'))).toEqual(PNG_BYTES)
    expect(storage.db.prepare('SELECT COUNT(*) AS count FROM muse_remote_jobs').get()).toMatchObject({ count: 1 })
  })

  it('maps revoked credentials to non-retryable authRevoked without retrying or switching providers', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }), { failPostStatus: 401 })
    const { projectRoot, backend, runner } = await setup(mock)
    let caught: unknown
    try {
      await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))
    } catch (cause) {
      caught = cause
    }
    expect(caught).toBeInstanceOf(AssetToolError)
    const error = caught as AssetToolError
    expect(error.code).toBe('ASSET_TOOL_FAILED')
    expect(error.retryable).toBe(false)
    expect(error.authRevoked).toBe(true)
    expect(error.billingUncertain).toBe(false)
    expect(error.message).toContain('禁止自动重试或切换供应商')
    expect(error.message).not.toContain('sk-test-secret')
    expect(mock.postCount).toBe(1)
  })

  it('does not re-POST after an interrupted poll and resumes the original remote image task', async () => {
    const mock = await startMockMuse((req, res) => {
      if (req.method === 'POST') json(res, 202, { id: 'remote-img-resume' })
      else if (mock.pollCount === 1) json(res, 200, { id: 'remote-img-resume', status: 'running' })
      else json(res, 200, { id: 'remote-img-resume', status: 'completed', data: [{ b64_json: PNG_BYTES.toString('base64') }] })
    })
    const { projectRoot, backend, runner } = await setup(mock)
    const controller = new AbortController()
    const firstRun = runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot, { signal: controller.signal }))
    while (mock.pollCount === 0) await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    await expect(firstRun).rejects.toMatchObject({
      name: 'AssetToolError',
      code: 'ASSET_TOOL_FAILED',
      retryable: false,
      billingUncertain: true,
      remoteJobId: 'remote-img-resume',
    })
    expect(mock.postCount).toBe(1)

    const resumed = await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))
    expect(mock.postCount).toBe(1)
    expect((resumed.metadata as Record<string, any>).remoteTaskId).toBe('remote-img-resume')
    expect(readFileSync(join(projectRoot, 'assets', 'scene_1.png'))).toEqual(PNG_BYTES)
  }, 15_000)

  it('discovers the image model via GET /models when the backend has none configured', async () => {
    const mock = await startMockMuse((req, res, self) => {
      if (req.method === 'POST') json(res, 202, { id: 'remote-auto' })
      else if (req.url?.includes('/media/')) {
        res.writeHead(200, { 'content-type': 'image/png' })
        res.end(PNG_BYTES)
      } else json(res, 200, { id: 'remote-auto', status: 'completed', data: [{ url: `${self.baseUrl}/media/out.png` }] })
    }, { models: ['muse-spark', 'muse-video', 'muse-image'] })
    const { projectRoot, backend, runner } = await setup(mock, { imageModel: '' })
    const result = await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))
    expect(result.model).toBe('muse-image')
    expect(mock.requests[0]).toMatchObject({ method: 'GET', url: '/v1/models' })
    expect(mock.postCount).toBe(1)
    expect((mock.requests.find((item) => item.method === 'POST')!.body as Record<string, unknown>).model).toBe('muse-image')
  }, 15_000)

  it('rejects unsupported provider, unconfigured or disabled backends and empty prompts without network calls', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }))
    const { projectRoot, backend, runner } = await setup(mock)

    await expect(runner.execute(imageRequest('selector', projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    await expect(runner.execute(imageRequest('muse2api:missing-backend', projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    await expect(runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { prompt: '   ' },
      description: '   ',
    }))).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    expect(mock.requests).toHaveLength(0)

    const disabled = await setup(mock, { imageCapability: false })
    await expect(disabled.runner.execute(imageRequest(`muse2api:${disabled.backend.id}`, disabled.projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    expect(mock.requests).toHaveLength(0)
  })

  it('maps remote submission failures to a retryable AssetToolError without leaking credentials', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }), { failPostStatus: 500 })
    const { projectRoot, backend, runner } = await setup(mock)
    let caught: unknown
    try {
      await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot))
    } catch (cause) {
      caught = cause
    }
    expect(caught).toBeInstanceOf(AssetToolError)
    const error = caught as AssetToolError
    expect(error.code).toBe('ASSET_TOOL_FAILED')
    expect(error.retryable).toBe(true)
    expect(error.message).toContain('Muse 图片生成失败')
    expect(error.message).not.toContain('sk-test-secret')
  })

  it.skipIf(!hasFfmpeg)('adapts the Muse PNG to the requested project canvas via ffmpeg', async () => {
    const mock = await startMockMuse((req, res) => {
      if (req.method === 'POST') json(res, 202, { id: 'remote-canvas' })
      else json(res, 200, { id: 'remote-canvas', status: 'completed', data: [{ b64_json: PNG_BYTES.toString('base64') }] })
    })
    const { projectRoot, backend, runner } = await setup(mock)
    const result = await runner.execute(imageRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { width: 256, height: 256 },
      targetResolution: { width: 256, height: 256 },
    }))
    const dims = tinyPngDimensions(256, 256)
    expect(dims).toEqual({ width: 256, height: 256 })
    expect(result.resolution).toBe('256x256')
    const metadata = result.metadata as Record<string, any>
    expect(metadata.sourceResolution).toBe('180x320')
    expect(metadata.outputResolution).toBe('256x256')
    expect(metadata.canvasAdaptedFrom).toBe('180x320')
    expect(metadata.canvasTarget).toBe('256x256')
    expect(mock.requests.find((item) => item.method === 'POST')!.body).toMatchObject({ size: '1:1' })
    const output = readFileSync(join(projectRoot, 'assets', 'scene_1.png'))
    expect(output.readUInt32BE(16)).toBe(256)
    expect(output.readUInt32BE(20)).toBe(256)
  }, 20_000)
})
