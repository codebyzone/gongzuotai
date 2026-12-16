import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AssetRepository } from '../storage/assetRepository'
import { PaipiangeDatabase } from '../storage/database'
import { SettingsRepository } from '../storage/SettingsRepository'
import { MuseTaskService } from '../muse/MuseTaskService'
import { AssetToolError, type AssetToolRequest } from './AssetTools'
import { MuseVideoAssetToolRunner } from './MuseVideoAssetToolRunner'
import { MUSE_VIDEO_CANCEL_NOTE } from './MuseVideoCapabilityProbe'

const servers: Server[] = []
const temporaryRoots: string[] = []
const openStorages: Array<{ close: () => void }> = []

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

function mp4Bytes(options: { width?: number; height?: number; durationSec?: number } = {}): Buffer {
  const width = options.width ?? 1920
  const height = options.height ?? 1080
  const durationSec = options.durationSec ?? 5
  const box = (type: string, payload: Buffer): Buffer => {
    const size = Buffer.alloc(4)
    size.writeUInt32BE(payload.length + 8)
    return Buffer.concat([size, Buffer.from(type, 'ascii'), payload])
  }
  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'))
  const mvhdPayload = Buffer.alloc(20)
  mvhdPayload.writeUInt32BE(1000, 12)
  mvhdPayload.writeUInt32BE(Math.round(durationSec * 1000), 16)
  const tkhdPayload = Buffer.alloc(84)
  tkhdPayload.writeUInt32BE(width << 16, 76)
  tkhdPayload.writeUInt32BE(height << 16, 80)
  const moov = box('moov', Buffer.concat([box('mvhd', mvhdPayload), box('trak', box('tkhd', tkhdPayload))]))
  return Buffer.concat([ftyp, moov])
}

const VIDEO_BYTES = mp4Bytes({ width: 720, height: 1280, durationSec: 5 })

interface MockMuse {
  baseUrl: string
  requests: Array<{ method?: string; url?: string; body: unknown; headers: Record<string, unknown> }>
  postCount: number
  pollCount: number
  contentCount: number
}

async function startMockMuse(
  handler: (req: { method?: string; url?: string; body: unknown }, res: ServerResponse, mock: MockMuse) => void,
  options: { models?: string[]; failPostStatus?: number } = {},
): Promise<MockMuse> {
  const mock: MockMuse = { baseUrl: '', requests: [], postCount: 0, pollCount: 0, contentCount: 0 }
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
      if (req.method === 'GET' && /\/videos\/[^/]+$/.test(req.url ?? '')) mock.pollCount += 1
      if (req.method === 'GET' && req.url?.endsWith('/content')) mock.contentCount += 1
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: (options.models ?? ['muse-spark', 'muse-image', 'muse-video']).map((id) => ({ id })) }))
        return
      }
      if (req.method === 'POST' && options.failPostStatus) {
        res.writeHead(options.failPostStatus, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'upstream failure with sensitive detail sk-test-secret-key' }))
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

function serveCompletedVideo(remoteId: string) {
  return (req: { method?: string; url?: string }, res: ServerResponse) => {
    if (req.method === 'POST') {
      json(res, 202, { task_id: remoteId })
    } else if (req.url?.endsWith('/content')) {
      res.writeHead(200, { 'content-type': 'video/mp4' })
      res.end(VIDEO_BYTES)
    } else {
      json(res, 200, { id: remoteId, status: 'completed' })
    }
  }
}

async function setup(mock: MockMuse, options: {
  videoModel?: string
  videoCapability?: boolean
  requestTimeoutMs?: number
} = {}) {
  const root = join(tmpdir(), `paipiange-muse-video-runner-test-${crypto.randomUUID()}`)
  temporaryRoots.push(root)
  const projectRoot = join(root, 'project')
  mkdirSync(projectRoot, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
  openStorages.push(storage)
  const settings = new SettingsRepository(storage.db)
  const assets = new AssetRepository(storage.db, storage.paths)
  const backend = settings.createBackend({
    name: '测试 Muse 视频',
    kind: 'muse2api',
    muse: {
      baseUrl: mock.baseUrl,
      apiKey: 'sk-test-secret-key',
      ...(options.videoModel !== undefined ? { videoModel: options.videoModel } : { videoModel: 'muse-video' }),
      capabilities: { image: false, video: options.videoCapability ?? true, chat: false },
      concurrency: 1,
      requestTimeoutMs: options.requestTimeoutMs ?? 5000,
      imageDeadlineMs: 60_000,
      videoDeadlineMs: 60_000,
    },
  })
  const museTasks = new MuseTaskService(storage.db, settings, assets)
  const runner = new MuseVideoAssetToolRunner({ settings, museTasks, assets })
  return { root, projectRoot, storage, settings, assets, backend, museTasks, runner }
}

function videoRequest(provider: string, projectRoot: string, overrides: Partial<AssetToolRequest> = {}): AssetToolRequest {
  return {
    projectId: 'project-1',
    projectRevision: 9,
    projectRoot,
    toolName: 'video_selector',
    provider,
    assetType: 'video',
    description: '虚构测试视频：暖色灯笼与微风',
    inputs: {
      prompt: '虚构测试视频：暖色灯笼与微风',
      operation: 'text_to_video',
      aspect_ratio: '9:16',
      duration: '5',
    },
    outputPath: 'assets/videos/scene_1.mp4',
    assetId: 'video-asset-1',
    ...overrides,
  }
}

describe('MuseVideoAssetToolRunner', () => {
  it('submits, polls, downloads content, maps MP4 into the project and records unknown-cost and cancel metadata', async () => {
    const completed = await startMockMuse(serveCompletedVideo('remote-video-1'))
    const { projectRoot, assets, backend, runner, storage } = await setup(completed)
    const result = await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))

    expect(result.provider).toBe(`muse2api:${backend.id}`)
    expect(result.model).toBe('muse-video')
    expect(result.format).toBe('mp4')
    expect(result.mimeType).toBe('video/mp4')
    expect(result.sha256).toBe(createHash('sha256').update(VIDEO_BYTES).digest('hex'))
    expect(result.sizeBytes).toBe(VIDEO_BYTES.length)
    expect(result.resolution).toBe('720x1280')
    expect(result.durationSeconds).toBe(5)
    expect(result.costUsd).toBe(0)
    expect(result.networkUsed).toBe(true)
    expect(result.license).toContain('Muse2API remote generation')
    expect(result.generationSummary).toContain('remote-video-1')
    expect(result.generationSummary).toContain('费用未知')
    expect(result.generationSummary).toContain('协议不支持远端取消')
    const metadata = result.metadata as Record<string, any>
    expect(metadata).toMatchObject({
      backendId: backend.id,
      model: 'muse-video',
      remoteTaskId: 'remote-video-1',
      operation: 'text_to_video',
      reused: false,
      resumedExistingTask: false,
      outputFormat: 'mp4',
      outputMappedTo: 'mp4',
      sourceResolution: '720x1280',
      outputResolution: '720x1280',
      requestedDurationSec: 5,
      requestedAspectRatio: '9:16',
      referenceImageCount: 0,
      cancelSupported: false,
      cancelNote: MUSE_VIDEO_CANCEL_NOTE,
      costStatus: 'unknown',
      licenseStatus: 'not_declared',
      networkUsed: true,
    })
    expect(metadata.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(metadata.costNote).toContain('不得视为 $0')
    const phases = (metadata.phaseTrace as Array<{ phase: string }>).map((item) => item.phase)
    expect(phases).toEqual(expect.arrayContaining(['submitting', 'submitted', 'polling', 'downloading', 'saved']))
    expect(readFileSync(join(projectRoot, 'assets', 'videos', 'scene_1.mp4'))).toEqual(VIDEO_BYTES)
    expect(completed.postCount).toBe(1)
    const post = completed.requests.find((item) => item.method === 'POST')!
    expect(post.url).toBe('/v1/videos')
    expect(post.body).toMatchObject({ model: 'muse-video', prompt: '虚构测试视频：暖色灯笼与微风', duration: 5, size: '9:16' })
    expect(post.headers['idempotency-key']).toBeUndefined()

    const libraryAsset = assets.getById(String(metadata.assetLibraryAssetId))
    expect(libraryAsset).toBeTruthy()
    expect(libraryAsset).toMatchObject({
      kind: 'file',
      mimeType: 'video/mp4',
      tags: ['openmontage', 'muse2api', 'video_selector'],
      sourceType: 'openmontage',
      sourceProjectId: 'project-1',
      sourceRevision: 9,
      sourceDeliverable: 'asset:video-asset-1',
    })
    expect(assets.readVerifiedContent(libraryAsset!.id)).toEqual(VIDEO_BYTES)
    expect(JSON.stringify({ result, libraryAsset })).not.toContain('sk-test-secret-key')

    // Replaying the same request reuses the saved Muse asset with zero HTTP requests.
    const requestCount = completed.requests.length
    const replay = await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))
    expect(completed.requests).toHaveLength(requestCount)
    expect(completed.postCount).toBe(1)
    expect(completed.contentCount).toBe(1)
    const replayMeta = replay.metadata as Record<string, any>
    expect(replayMeta.reused).toBe(true)
    expect(replayMeta.remoteTaskId).toBe('remote-video-1')
    expect(replayMeta.assetLibraryAssetId).toBe(libraryAsset!.id)
    expect(replayMeta.phaseTrace).toEqual([])
    expect(replayMeta.costStatus).toBe('unknown')
    expect(readFileSync(join(projectRoot, 'assets', 'videos', 'scene_1.mp4'))).toEqual(VIDEO_BYTES)
    expect(storage.db.prepare('SELECT COUNT(*) AS count FROM muse_remote_jobs').get()).toMatchObject({ count: 1 })
  })

  it('resumes an interrupted video job by polling the original remote task id without re-POSTing', async () => {
    const mock = await startMockMuse((req, res, self) => {
      if (req.method === 'POST') {
        json(res, 202, { task_id: 'remote-video-resume' })
      } else if (req.url?.endsWith('/content')) {
        res.writeHead(200, { 'content-type': 'video/mp4' })
        res.end(VIDEO_BYTES)
      } else if (self.pollCount === 1) {
        json(res, 200, { id: 'remote-video-resume', status: 'running' })
      } else {
        json(res, 200, { id: 'remote-video-resume', status: 'completed' })
      }
    })
    const { projectRoot, backend, runner, storage } = await setup(mock)
    const controller = new AbortController()
    const firstRun = runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, { signal: controller.signal }))
    while (mock.pollCount === 0) await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    await expect(firstRun).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    const job = storage.db.prepare('SELECT local_task_id, phase, remote_task_id FROM muse_remote_jobs').get() as { phase: string; remote_task_id: string }
    expect(job.phase).toBe('polling')
    expect(job.remote_task_id).toBe('remote-video-resume')
    expect(mock.postCount).toBe(1)

    const resumed = await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))
    expect(mock.postCount).toBe(1)
    expect(resumed.metadata).toMatchObject({
      remoteTaskId: 'remote-video-resume',
      reused: false,
      resumedExistingTask: true,
      cancelSupported: false,
    })
    const phases = ((resumed.metadata as Record<string, any>).phaseTrace as Array<{ phase: string }>).map((item) => item.phase)
    expect(phases).not.toContain('submitting')
    expect(phases).toEqual(expect.arrayContaining(['polling', 'downloading', 'saved']))
    expect(readFileSync(join(projectRoot, 'assets', 'videos', 'scene_1.mp4'))).toEqual(VIDEO_BYTES)
  }, 15_000)

  it('maps revoked credentials to non-retryable authRevoked without retrying or switching providers', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }), { failPostStatus: 401 })
    const { projectRoot, backend, runner } = await setup(mock)
    let caught: unknown
    try {
      await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))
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

  it('treats an interrupted video submission as billing-uncertain and never re-POSTs', async () => {
    const mock = await startMockMuse((req, res) => {
      if (req.method === 'POST') return
      json(res, 202, { id: 'never' })
    })
    const { projectRoot, backend, runner } = await setup(mock, { requestTimeoutMs: 80 })
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))).rejects.toMatchObject({
      name: 'AssetToolError',
      code: 'ASSET_TOOL_FAILED',
      retryable: false,
      billingUncertain: true,
    })
    expect(mock.postCount).toBe(1)
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))).rejects.toMatchObject({
      name: 'AssetToolError',
      code: 'ASSET_TOOL_FAILED',
      retryable: false,
      billingUncertain: true,
    })
    expect(mock.postCount).toBe(1)
  }, 15_000)

  it('discovers the video model via GET /models when the backend has none configured', async () => {
    const mock = await startMockMuse((req, res) => serveCompletedVideo('remote-auto')(req, res), {
      models: ['muse-spark', 'muse-image', 'muse-video'],
    })
    const { projectRoot, backend, runner } = await setup(mock, { videoModel: '' })
    const result = await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))
    expect(result.model).toBe('muse-video')
    expect(mock.requests[0]).toMatchObject({ method: 'GET', url: '/v1/models' })
    expect(mock.postCount).toBe(1)
    expect((mock.requests.find((item) => item.method === 'POST')!.body as Record<string, unknown>).model).toBe('muse-video')
  }, 15_000)

  it('supports image_to_video reference data URLs and rejects missing or local-path references without network calls', async () => {
    const mock = await startMockMuse((req, res) => serveCompletedVideo('remote-i2v')(req, res))
    const { projectRoot, backend, runner } = await setup(mock)
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const result = await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: {
        prompt: '虚构图生视频测试',
        operation: 'image_to_video',
        aspect_ratio: '16:9',
        duration: 4,
        reference_images: [dataUrl],
      },
    }))
    const body = mock.requests.find((item) => item.method === 'POST')!.body as { images?: unknown; duration?: number; size?: string }
    expect(body.images).toEqual([{ url: dataUrl }])
    expect(body.duration).toBe(4)
    expect(body.size).toBe('16:9')
    expect((result.metadata as Record<string, any>).operation).toBe('image_to_video')
    expect((result.metadata as Record<string, any>).referenceImageCount).toBe(1)

    const before = mock.requests.length
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { prompt: '缺图', operation: 'image_to_video', aspect_ratio: '16:9', duration: '4' },
    }))).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { prompt: '本机路径', operation: 'image_to_video', reference_images: ['C:/tmp/ref.png'] },
    }))).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { prompt: '不支持', operation: 'video_to_video' },
    }))).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    expect(mock.requests).toHaveLength(before)
  })

  it('rejects unsupported provider, missing or disabled backends and empty prompts without network calls', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }))
    const { projectRoot, backend, runner } = await setup(mock)

    await expect(runner.execute(videoRequest('selector', projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    await expect(runner.execute(videoRequest('muse2api:missing-backend', projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    await expect(runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot, {
      inputs: { prompt: '   ' },
      description: '   ',
    }))).rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_FAILED' })
    expect(mock.requests).toHaveLength(0)

    const disabled = await setup(mock, { videoCapability: false })
    await expect(disabled.runner.execute(videoRequest(`muse2api:${disabled.backend.id}`, disabled.projectRoot)))
      .rejects.toMatchObject({ name: 'AssetToolError', code: 'ASSET_TOOL_UNAVAILABLE' })
    expect(mock.requests).toHaveLength(0)
  })

  it('maps remote submission failures to a retryable AssetToolError without leaking credentials', async () => {
    const mock = await startMockMuse((_req, res) => json(res, 202, { id: 'never' }), { failPostStatus: 500 })
    const { projectRoot, backend, runner } = await setup(mock)
    let caught: unknown
    try {
      await runner.execute(videoRequest(`muse2api:${backend.id}`, projectRoot))
    } catch (cause) {
      caught = cause
    }
    expect(caught).toBeInstanceOf(AssetToolError)
    const error = caught as AssetToolError
    expect(error.code).toBe('ASSET_TOOL_FAILED')
    expect(error.retryable).toBe(true)
    expect(error.message).toContain('Muse 视频生成失败')
    expect(error.message).toContain(MUSE_VIDEO_CANCEL_NOTE)
    expect(error.message).not.toContain('sk-test-secret-key')
    expect(error.message).not.toContain('sensitive detail')
  })
})
