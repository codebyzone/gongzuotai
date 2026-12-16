import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ComfyWorkflowMapping } from '../../shared/comic/types'
import { PaipiangeDatabase } from '../storage/database'
import { SettingsRepository } from '../storage/SettingsRepository'
import { ComicRepository } from '../storage/comicRepository'
import { AssetToolError, CompositeAssetToolRunner, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { createTinyPng } from './Asset.fixtures'
import { probeMp4 } from '../muse/MuseMediaService'
import { ComfyUiAssetToolRunner, ComfyUiResourceScheduler } from './ComfyUiAssetToolRunner'
import { comfyUiProviderId } from './ComfyUiWorkflowSupport'

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
const PNG_BYTES = createTinyPng(180, 320)
const servers: Server[] = []
const temporaryRoots: string[] = []
const openStorages: Array<{ close: () => void }> = []
let MP4_BYTES: Buffer | null = null

beforeAll(() => {
  if (!hasFfmpeg) return
  const dir = mkdtempSync(join(tmpdir(), 'paipiange-comfy-mp4-fixture-'))
  temporaryRoots.push(dir)
  const out = join(dir, 'fixture.mp4')
  const run = spawnSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x336699:s=64x48:d=0.5:r=8',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-movflags', '+faststart',
    out,
  ], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`ffmpeg fixture generation failed: ${run.stderr}`)
  MP4_BYTES = readFileSync(out)
})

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

const IMAGE_WORKFLOW = {
  '1': { class_type: 'UNETLoader', inputs: { unet_name: 'mock-unet.safetensors', weight_dtype: 'default' } },
  '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
  '3': { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
  '4': {
    class_type: 'KSampler',
    inputs: {
      seed: 1,
      steps: 4,
      cfg: 1.5,
      model: ['1', 0],
      positive: ['2', 0],
      latent_image: ['3', 0],
    },
  },
  '5': { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'mock' } },
}

function catalog(options: { unetModels?: string[]; omitNode?: string } = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    UNETLoader: { input: { required: { unet_name: [options.unetModels ?? ['mock-unet.safetensors'], {}], weight_dtype: [['default'], {}] } } },
    CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } },
    EmptyLatentImage: { input: { required: { width: ['INT', {}], height: ['INT', {}], batch_size: ['INT', {}] } } },
    KSampler: { input: { required: { seed: ['INT', {}], steps: ['INT', {}], cfg: ['FLOAT', {}] } } },
    SaveImage: { input: { required: { images: ['IMAGE', {}], filename_prefix: ['STRING', {}] } } },
  }
  if (options.omitNode) delete base[options.omitNode]
  return base
}

interface MockOutputFile {
  nodeId: string
  filename: string
  subfolder?: string
  type?: string
  data: Buffer
}

interface MockJob {
  id: string
  createdAt: number
  outputs: MockOutputFile[]
  settled: boolean
  pollsRemaining: number
}

interface MockComfyOptions {
  gpu?: boolean
  catalog?: Record<string, unknown>
  outputFiles?: MockOutputFile[]
  pending?: boolean
  historyError?: string
  jobDelayMs?: number
  pollsBeforeComplete?: number
  submitError?: { status: number; json: unknown }
}

interface MockComfy {
  baseUrl: string
  state: {
    requests: Array<{ method: string; url: string; body?: unknown }>
    submissions: Array<Record<string, any>>
    uploadCount: number
    activeJobs: number
    maxActiveJobs: number
  }
}

async function startMockComfy(options: MockComfyOptions = {}): Promise<MockComfy> {
  const state: MockComfy['state'] = {
    requests: [],
    submissions: [],
    uploadCount: 0,
    activeJobs: 0,
    maxActiveJobs: 0,
  }
  const files = new Map<string, Buffer>()
  for (const file of options.outputFiles ?? []) files.set(file.filename, file.data)
  const jobs = new Map<string, MockJob>()
  let counter = 0

  const server = createServer((req, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const method = req.method ?? 'GET'
      const url = req.url ?? '/'
      let body: unknown = null
      if (chunks.length > 0) {
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { body = null }
      }
      state.requests.push({ method, url, ...(body !== null ? { body } : {}) })

      if (method === 'GET' && url === '/system_stats') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          system: {
            devices: options.gpu === false
              ? [{ name: 'Mock CPU', type: 'cpu' }]
              : [{ name: 'Mock RTX GPU', type: 'cuda', vram_total: 16_000_000_000 }],
          },
        }))
        return
      }
      if (method === 'GET' && url === '/object_info') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(options.catalog ?? catalog()))
        return
      }
      if (method === 'POST' && url === '/upload/image') {
        state.uploadCount += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ name: 'unexpected-upload.png' }))
        return
      }
      if (method === 'POST' && url === '/prompt') {
        const prompt = (body as { prompt?: Record<string, any> } | null)?.prompt ?? {}
        state.submissions.push(prompt)
        if (options.submitError) {
          res.writeHead(options.submitError.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify(options.submitError.json))
          return
        }
        counter += 1
        const id = `prompt-${counter}`
        jobs.set(id, {
          id,
          createdAt: Date.now(),
          outputs: (options.outputFiles ?? []).map((file) => ({ ...file })),
          settled: false,
          pollsRemaining: options.pollsBeforeComplete ?? 0,
        })
        state.activeJobs += 1
        if (state.activeJobs > state.maxActiveJobs) state.maxActiveJobs = state.activeJobs
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ prompt_id: id }))
        return
      }
      if (method === 'GET' && url.startsWith('/history/')) {
        const id = decodeURIComponent(url.slice('/history/'.length))
        const job = jobs.get(id)
        if (!job) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('{}')
          return
        }
        if (options.pending) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('{}')
          return
        }
        if (job.pollsRemaining > 0) {
          job.pollsRemaining -= 1
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('{}')
          return
        }
        if (options.jobDelayMs && Date.now() - job.createdAt < options.jobDelayMs) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('{}')
          return
        }
        if (!job.settled) {
          job.settled = true
          state.activeJobs = Math.max(0, state.activeJobs - 1)
        }
        if (options.historyError) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            [id]: {
              status: {
                completed: false,
                status_str: 'error',
                messages: [['execution_error', { exception_type: 'MockError', exception_message: options.historyError }]],
              },
              outputs: {},
            },
          }))
          return
        }
        const outputs: Record<string, { images: Array<{ filename: string; subfolder: string; type: string }> }> = {}
        for (const file of job.outputs) {
          const node = outputs[file.nodeId] ?? { images: [] }
          node.images.push({ filename: file.filename, subfolder: file.subfolder ?? '', type: file.type ?? 'output' })
          outputs[file.nodeId] = node
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          [id]: {
            status: { completed: true, status_str: 'success' },
            outputs,
          },
        }))
        return
      }
      if (method === 'GET' && url.startsWith('/view?')) {
        const query = new URL(url, 'http://127.0.0.1').searchParams
        const filename = query.get('filename') ?? ''
        const data = files.get(filename)
        if (!data) {
          res.writeHead(404)
          res.end('not found')
          return
        }
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        res.end(data)
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not found' }))
    })
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${port}`, state }
}

async function setup(mock: MockComfy, options: {
  runner?: Partial<ConstructorParameters<typeof ComfyUiAssetToolRunner>[0]>
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-comfy-runner-test-'))
  temporaryRoots.push(root)
  const projectRoot = join(root, 'project')
  mkdirSync(projectRoot, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
  openStorages.push(storage)
  const settings = new SettingsRepository(storage.db)
  const comicRepo = new ComicRepository(storage.db)
  const backend = settings.createBackend({
    name: '测试 ComfyUI',
    kind: 'comfyui',
    comfyui: { server: mock.baseUrl },
  })
  const runner = new ComfyUiAssetToolRunner({
    settings,
    workflows: comicRepo,
    pollIntervalMs: 5,
    inspectTimeoutMs: 3000,
    timeoutMs: 10_000,
    ...options.runner,
  })
  return { root, projectRoot, storage, settings, comicRepo, backend, runner }
}

function saveWorkflow(repo: ComicRepository, backendId: string, options: {
  name?: string
  outputKind?: 'image' | 'video'
  enabled?: boolean
  verified?: boolean
  fps?: number
} = {}) {
  const mapping: ComfyWorkflowMapping = {
    schemaVersion: 1,
    capabilities: ['textToImage'],
    inputs: {
      positivePrompt: { nodeId: '2', input: 'text' },
      negativePrompt: { nodeId: '2', input: 'negative' },
      width: { nodeId: '3', input: 'width' },
      height: { nodeId: '3', input: 'height' },
      seed: { nodeId: '4', input: 'seed' },
      steps: { nodeId: '4', input: 'steps' },
      cfg: { nodeId: '4', input: 'cfg' },
      ...(options.outputKind === 'video' ? { frameCount: { nodeId: '3', input: 'batch_size' } } : {}),
    },
    ...(options.outputKind ? { outputKind: options.outputKind } : {}),
    ...(options.fps ? { fps: options.fps } : {}),
    outputNodeIds: ['5'],
  }
  return repo.saveWorkflow({
    name: options.name ?? '测试 ComfyUI 工作流',
    purpose: 'textToImage',
    backendId,
    workflow: IMAGE_WORKFLOW,
    mapping,
    capabilities: ['textToImage'],
    enabled: options.enabled ?? true,
    verified: options.verified ?? true,
  })
}

function requestFor(
  provider: string,
  projectRoot: string,
  toolName: 'image_selector' | 'video_selector',
  overrides: Partial<AssetToolRequest> = {},
): AssetToolRequest {
  return {
    projectId: 'project-1',
    projectRevision: 3,
    projectRoot,
    toolName,
    provider,
    assetType: toolName === 'image_selector' ? 'image' : 'video',
    description: '虚构测试素材：暖色灯笼',
    inputs: toolName === 'image_selector'
      ? { prompt: '虚构测试图像：暖色灯笼', width: 256, height: 320, steps: 7, seed: 42, cfg: 2.5 }
      : { prompt: '虚构测试视频：暖色灯笼', duration: '0.5' },
    outputPath: toolName === 'image_selector' ? 'assets/scene_1.png' : 'assets/scene_1.mp4',
    assetId: toolName === 'image_selector' ? 'asset-image-1' : 'asset-video-1',
    ...overrides,
  }
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('Timed out waiting for condition')
}

describe('ComfyUiAssetToolRunner', () => {
  it('executes a configured image workflow, maps nodes and writes a verified PNG with local provenance', async () => {
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'out.png', subfolder: 'mock', type: 'output', data: PNG_BYTES }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const workflow = saveWorkflow(comicRepo, backend.id)
    const result = await runner.execute(requestFor(comfyUiProviderId(backend.id, workflow.id), projectRoot, 'image_selector'))

    expect(result).toMatchObject({
      outputPath: 'assets/scene_1.png',
      format: 'png',
      mimeType: 'image/png',
      sha256: createHash('sha256').update(PNG_BYTES).digest('hex'),
      sizeBytes: PNG_BYTES.length,
      resolution: '180x320',
      costUsd: 0,
      networkUsed: false,
      seed: 42,
      provider: `comfyui:${backend.id}:${workflow.id}`,
      model: 'mock-unet.safetensors',
    })
    expect(result.license).toContain('Local user-configured ComfyUI workflow')
    expect(result.generationSummary).toContain('prompt-1')
    expect(result.metadata).toMatchObject({
      backendId: backend.id,
      workflowId: workflow.id,
      workflowName: workflow.name,
      promptId: 'prompt-1',
      seed: 42,
      models: ['mock-unet.safetensors'],
      outputKind: 'image',
      sourceFormat: 'png',
      outputFormat: 'png',
      outputMappedTo: 'png',
      outputResolution: '180x320',
      isLocal: true,
      networkUsed: false,
      costStatus: 'local-zero',
      licenseStatus: 'not_declared',
      cancelSupported: false,
    })
    expect(readFileSync(join(projectRoot, 'assets', 'scene_1.png'))).toEqual(PNG_BYTES)
    expect(mock.state.submissions).toHaveLength(1)
    const submitted = mock.state.submissions[0]
    expect(submitted['2'].inputs.text).toBe('虚构测试图像：暖色灯笼')
    expect(submitted['3'].inputs.width).toBe(256)
    expect(submitted['3'].inputs.height).toBe(320)
    expect(submitted['4'].inputs).toMatchObject({ seed: 42, steps: 7, cfg: 2.5 })
    expect(mock.state.uploadCount).toBe(0)
    expect(mock.state.requests.map((item) => `${item.method} ${item.url}`)).toEqual(expect.arrayContaining([
      'GET /system_stats',
      'GET /object_info',
      'POST /prompt',
      `GET /history/prompt-1`,
    ]))
    expect(mock.state.requests.some((item) => item.url.startsWith('/view?'))).toBe(true)
  })

  it('rejects unknown, disabled, unverified, wrong-backend and wrong-kind workflows without any HTTP call', async () => {
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const enabled = saveWorkflow(comicRepo, backend.id, { name: '已启用工作流' })
    const disabled = saveWorkflow(comicRepo, backend.id, { name: '禁用工作流', enabled: false })
    const unverified = saveWorkflow(comicRepo, backend.id, { name: '未验证工作流', verified: false })
    const otherBackend = saveWorkflow(comicRepo, 'other-backend', { name: '其他后端工作流' })

    await expect(runner.execute(requestFor('comfyui:' + encodeURIComponent(backend.id) + ':missing-wf', projectRoot, 'image_selector')))
      .rejects.toThrow(/未找到已配置的 ComfyUI 工作流/)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, disabled.id), projectRoot, 'image_selector')))
      .rejects.toThrow(/尚未启用/)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, unverified.id), projectRoot, 'image_selector')))
      .rejects.toThrow(/尚未通过节点核验/)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, otherBackend.id), projectRoot, 'image_selector')))
      .rejects.toThrow(/绑定了其他后端/)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, enabled.id), projectRoot, 'video_selector')))
      .rejects.toThrow(/输出类型 image 与工具 video 不匹配/)
    await expect(runner.execute(requestFor('muse2api:something', projectRoot, 'image_selector')))
      .rejects.toThrow(/仅支持 comfyui:<backendId>:<workflowId>/)
    expect(mock.state.requests).toEqual([])
    expect(runner.supports('image_selector', 'comfyui:a:b')).toBe(true)
    expect(runner.supports('image_selector', 'muse2api:x')).toBe(false)
    expect(runner.supports('video_selector', 'comfyui:a:b')).toBe(true)
    expect(runner.supports('tts_selector', 'comfyui:a:b')).toBe(false)
  })

  it('rejects unauthorized private reference inputs before any HTTP request or upload', async () => {
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const workflow = saveWorkflow(comicRepo, backend.id)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, workflow.id), projectRoot, 'image_selector', {
      inputs: {
        prompt: '虚构测试图像：暖色灯笼',
        reference_image: 'data:image/png;base64,AAAA',
      },
    }))).rejects.toThrow(/不会上传未经授权或私有参考素材/)
    expect(mock.state.requests).toEqual([])
    expect(mock.state.uploadCount).toBe(0)
  })

  it('blocks missing GPU, missing models and missing nodes before submitting any workflow', async () => {
    const gpuMock = await startMockComfy({
      gpu: false,
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const gpuSetup = await setup(gpuMock)
    const gpuWorkflow = saveWorkflow(gpuSetup.comicRepo, gpuSetup.backend.id)
    await expect(gpuSetup.runner.execute(requestFor(comfyUiProviderId(gpuSetup.backend.id, gpuWorkflow.id), gpuSetup.projectRoot, 'image_selector')))
      .rejects.toThrow(/未检测到可用 GPU/)
    expect(gpuMock.state.submissions).toHaveLength(0)
    expect(gpuMock.state.uploadCount).toBe(0)

    const modelMock = await startMockComfy({
      catalog: catalog({ unetModels: ['another-model.safetensors'] }),
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const modelSetup = await setup(modelMock)
    const modelWorkflow = saveWorkflow(modelSetup.comicRepo, modelSetup.backend.id)
    await expect(modelSetup.runner.execute(requestFor(comfyUiProviderId(modelSetup.backend.id, modelWorkflow.id), modelSetup.projectRoot, 'image_selector')))
      .rejects.toThrow(/缺少模型.*mock-unet\.safetensors/)
    expect(modelMock.state.submissions).toHaveLength(0)
    expect(modelMock.state.uploadCount).toBe(0)

    const nodeMock = await startMockComfy({
      catalog: catalog({ omitNode: 'KSampler' }),
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const nodeSetup = await setup(nodeMock)
    const nodeWorkflow = saveWorkflow(nodeSetup.comicRepo, nodeSetup.backend.id)
    await expect(nodeSetup.runner.execute(requestFor(comfyUiProviderId(nodeSetup.backend.id, nodeWorkflow.id), nodeSetup.projectRoot, 'image_selector')))
      .rejects.toThrow(/缺少节点.*KSampler/)
    expect(nodeMock.state.submissions).toHaveLength(0)
  })

  it('rejects invalid image output format instead of treating it as a valid image', async () => {
    const fakeMp4 = Buffer.alloc(16)
    fakeMp4.writeUInt32BE(16, 0)
    fakeMp4.write('ftyp', 4, 'ascii')
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'out.mp4', data: fakeMp4 }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const workflow = saveWorkflow(comicRepo, backend.id)
    await expect(runner.execute(requestFor(comfyUiProviderId(backend.id, workflow.id), projectRoot, 'image_selector')))
      .rejects.toThrow(/输出格式无效/)
    expect(mock.state.submissions).toHaveLength(1)
  })

  it.skipIf(!hasFfmpeg)('encodes a configured video workflow frame sequence into a real MP4', async () => {
    const frames = [
      createTinyPng(64, 48),
      createTinyPng(64, 48),
      createTinyPng(64, 48),
      createTinyPng(64, 48),
    ]
    const mock = await startMockComfy({
      outputFiles: frames.map((data, index) => ({
        nodeId: '5',
        filename: `frame_${index}.png`,
        subfolder: 'mock',
        data,
      })),
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const workflow = saveWorkflow(comicRepo, backend.id, { outputKind: 'video', fps: 8 })
    const result = await runner.execute(requestFor(
      comfyUiProviderId(backend.id, workflow.id),
      projectRoot,
      'video_selector',
      { targetResolution: { width: 64, height: 48 } },
    ))

    expect(result).toMatchObject({
      outputPath: 'assets/scene_1.mp4',
      format: 'mp4',
      resolution: '64x48',
      costUsd: 0,
      networkUsed: false,
      seed: expect.any(Number),
    })
    expect(result.durationSeconds).toBeGreaterThan(0.35)
    expect(result.durationSeconds).toBeLessThan(0.7)
    expect(result.metadata).toMatchObject({
      outputKind: 'video',
      outputSource: 'frames',
      frameCount: 4,
      fps: 8,
      requestedFps: 8,
      requestedFrameCount: 4,
      outputFormat: 'mp4',
      outputMappedTo: 'mp4',
      isLocal: true,
      costStatus: 'local-zero',
    })
    const bytes = readFileSync(join(projectRoot, 'assets', 'scene_1.mp4'))
    expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
    const probe = probeMp4(bytes)
    expect(probe.width).toBe(64)
    expect(probe.height).toBe(48)
    expect(probe.durationSec).toBeGreaterThan(0.35)
    expect(mock.state.submissions[0]['3'].inputs.batch_size).toBe(4)
    expect(mock.state.uploadCount).toBe(0)
  })

  it.skipIf(!hasFfmpeg)('accepts a directly produced MP4 from a configured video workflow', async () => {
    const video = MP4_BYTES!
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'result.mp4', subfolder: 'mock', data: video }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock)
    const workflow = saveWorkflow(comicRepo, backend.id, { outputKind: 'video', fps: 8 })
    const result = await runner.execute(requestFor(comfyUiProviderId(backend.id, workflow.id), projectRoot, 'video_selector'))

    expect(result.format).toBe('mp4')
    expect(result.mimeType).toBe('video/mp4')
    expect(result.sha256).toBe(createHash('sha256').update(video).digest('hex'))
    expect(result.sizeBytes).toBe(video.length)
    expect(result.resolution).toBe('64x48')
    expect(result.durationSeconds).toBeGreaterThan(0.35)
    expect(result.metadata).toMatchObject({ outputKind: 'video', outputSource: 'mp4', outputMappedTo: 'mp4' })
    expect(readFileSync(join(projectRoot, 'assets', 'scene_1.mp4'))).toEqual(video)
  })

  it('serializes concurrent ComfyUI jobs on the same server through the resource scheduler', async () => {
    const mock = await startMockComfy({
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
      jobDelayMs: 40,
      pollsBeforeComplete: 1,
    })
    const scheduler = new ComfyUiResourceScheduler()
    const { projectRoot, backend, comicRepo, runner } = await setup(mock, { runner: { scheduler } })
    const workflow = saveWorkflow(comicRepo, backend.id)
    const provider = comfyUiProviderId(backend.id, workflow.id)
    const [first, second] = await Promise.all([
      runner.execute(requestFor(provider, projectRoot, 'image_selector', {
        assetId: 'asset-1', outputPath: 'assets/scene_1.png',
      })),
      runner.execute(requestFor(provider, projectRoot, 'image_selector', {
        assetId: 'asset-2', outputPath: 'assets/scene_2.png',
      })),
    ])
    expect(first.outputPath).toBe('assets/scene_1.png')
    expect(second.outputPath).toBe('assets/scene_2.png')
    expect(mock.state.submissions).toHaveLength(2)
    expect(mock.state.maxActiveJobs).toBe(1)
    expect(scheduler.isBusy(mock.baseUrl)).toBe(false)
    expect(scheduler.waitingCount(mock.baseUrl)).toBe(0)
  })

  it('times out a hung job without resubmitting the workflow twice', async () => {
    const mock = await startMockComfy({
      pending: true,
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const { projectRoot, backend, comicRepo, runner } = await setup(mock, {
      runner: { timeoutMs: 120, pollIntervalMs: 5 },
    })
    const workflow = saveWorkflow(comicRepo, backend.id)
    let failure: unknown
    try {
      await runner.execute(requestFor(comfyUiProviderId(backend.id, workflow.id), projectRoot, 'image_selector'))
    } catch (cause) {
      failure = cause
    }
    expect(failure).toBeInstanceOf(AssetToolError)
    expect((failure as AssetToolError).message).toContain('超时')
    expect((failure as AssetToolError).retryable).toBe(true)
    expect(mock.state.submissions).toHaveLength(1)
    expect(mock.state.uploadCount).toBe(0)
  })

  it('cancels a waiting job with an explicit non-destructive cancel note and redacts upstream errors', async () => {
    const pendingMock = await startMockComfy({
      pending: true,
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const pendingSetup = await setup(pendingMock)
    const pendingWf = saveWorkflow(pendingSetup.comicRepo, pendingSetup.backend.id)
    const controller = new AbortController()
    const running = pendingSetup.runner.execute(requestFor(
      comfyUiProviderId(pendingSetup.backend.id, pendingWf.id),
      pendingSetup.projectRoot,
      'image_selector',
      { signal: controller.signal },
    ))
    await waitFor(() => pendingMock.state.submissions.length === 1)
    controller.abort()
    await expect(running).rejects.toThrow(/已取消/)
    await expect(running).rejects.toMatchObject({ retryable: false })
    expect(pendingMock.state.submissions).toHaveLength(1)
    expect(pendingMock.state.uploadCount).toBe(0)

    const errorMock = await startMockComfy({
      submitError: {
        status: 400,
        json: { error: { type: 'prompt_outputs_failed_validation', message: 'invalid model sk-test-secret-key at C:\\Users\\Alice\\comfy' } },
      },
      outputFiles: [{ nodeId: '5', filename: 'out.png', data: PNG_BYTES }],
    })
    const errorSetup = await setup(errorMock)
    const errorWf = saveWorkflow(errorSetup.comicRepo, errorSetup.backend.id)
    let error: unknown
    try {
      await errorSetup.runner.execute(requestFor(comfyUiProviderId(errorSetup.backend.id, errorWf.id), errorSetup.projectRoot, 'image_selector'))
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(AssetToolError)
    expect((error as Error).message).not.toContain('sk-test-secret-key')
    expect((error as Error).message).not.toContain('Alice')
    expect((error as Error).message).toContain('sk-[REDACTED]')
  })

  it('routes composite runners by provider so ComfyUI and Muse2API do not steal each other calls', async () => {
    const calls: string[] = []
    const museRunner: AssetToolRunner = {
      id: 'muse',
      supports: (toolName, provider) => toolName === 'image_selector' && Boolean(provider?.startsWith('muse2api:')),
      execute: async () => {
        calls.push('muse')
        throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', 'unexpected muse route')
      },
    }
    const comfyRunner: AssetToolRunner = {
      id: 'comfy',
      supports: (toolName, provider) => toolName === 'image_selector' && Boolean(provider?.startsWith('comfyui:')),
      execute: async (request) => {
        calls.push('comfy')
        const result: AssetToolResult = {
          outputPath: request.outputPath,
          costUsd: 0,
          format: 'png',
          provider: request.provider,
        }
        return result
      },
    }
    const composite = new CompositeAssetToolRunner([museRunner, comfyRunner])
    expect(composite.supports('image_selector', 'comfyui:a:b')).toBe(true)
    expect(composite.supports('image_selector', 'muse2api:a')).toBe(true)
    expect(composite.supports('image_selector', 'other')).toBe(false)
    const request = requestFor('comfyui:a:b', tmpdir(), 'image_selector')
    const result = await composite.execute(request)
    expect(result.provider).toBe('comfyui:a:b')
    expect(calls).toEqual(['comfy'])
  })
})
