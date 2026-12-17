import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ImportOpenMontageScreenDemoProjectResult,
  OpenMontageScreenDemoImportDetail,
  RenderOpenMontageScreenDemoResult,
} from '../../shared/openmontage/screenDemo'
import { apply } from '../index'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'
import { hasFfmpegTools, hasWindowsSapiTts } from './testEnvironment'

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []
const originalFetch = globalThis.fetch

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(async () => {
  globalThis.fetch = originalFetch
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function makeTempRoot(): string {
  const root = join(tmpdir(), `paipiange-om-screendemo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const SCREEN_DEMO_MANIFEST = `name: screen-demo
version: "2.1"
description: >
  Screen recording pipeline with production modes. Real capture supports
  screen_recorder, cap_recorder, and playwright-recording.
category: screen_recording
production_modes:
  - name: real_capture
    description: "OS screen recording of a real desktop/browser session"
    required_tools: [screen_recorder]
    optional_tools: [cap_recorder]
  - name: synthetic_terminal
    description: "Remotion TerminalScene — synthesized terminal animation"
    required_tools: [video_compose]
    optional_tools: []
required_skills:
  - pipelines/screen-demo/idea-director
  - meta/reviewer
compatible_playbooks:
  recommended:
    - minimalist-diagram
    - clean-professional
  also_works: []
  custom_allowed: true
stages:
  - name: idea
    produces: [brief]
    required_tools: []
    optional_tools: []
    checkpoint_required: true
  - name: script
    produces: [script]
    required_tools: [transcriber]
    optional_tools: [scene_detect]
    checkpoint_required: false
  - name: compose
    produces: [final_video]
    required_tools: [video_compose]
    optional_tools: []
    checkpoint_required: true
`

const DEMO_SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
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
  writeFileSync(join(repoDir, 'pipeline_defs', 'screen-demo.yaml'), SCREEN_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), DEMO_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'demo', 'script-director.md'), '# Demo\n\nSynthetic test skill.\n', 'utf8')
}

// 合成虚构录屏：蓝色底 + 白色方块（用于验证放大）+ 条纹区域（用于验证模糊）+ 白色区域（用于验证实心遮蔽）
function makeDemoRecording(dir: string): Buffer {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, 'demo-recording.mp4')
  const stripeBoxes = [880, 912, 944, 976, 1008, 1040, 1072, 1104]
    .map((x) => `drawbox=x=${x}:y=302:w=16:h=130:color=white:t=fill`)
    .join(',')
  const videoFilter = [
    'drawbox=x=400:y=260:w=40:h=40:color=white:t=fill',
    'drawbox=x=930:y=90:w=240:h=140:color=white:t=fill',
    stripeBoxes,
  ].join(',')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x204080:s=1280x720:r=30:d=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-vf', videoFilter,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-t', '4', '-movflags', '+faststart', target,
  ], { stdio: 'pipe' })
  return readFileSync(target)
}

interface RouteHandler {
  (req: IncomingMessage, res: ServerResponse): void | Promise<void>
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
      prepareCall: async () => ({ stream: async function* () { yield { type: 'finish', reason: 'stop' } } }),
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

function rawFetch(base: string, path: string, init: RequestInit = {}): Promise<Response> {
  return originalFetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', ...init.headers },
  })
}

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await rawFetch(base, path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  return { status: response.status, data: await response.json() as T }
}

const syntheticProbe = {
  async probe() {
    return {
      source: 'provided' as const,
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
  },
}

async function uploadAsset(base: string, bytes: Buffer, fileName: string, mimeType: string): Promise<{ id: string; name: string; mimeType: string; sizeBytes: number }> {
  const response = await rawFetch(base, '.asset.upload', {
    method: 'POST',
    headers: { 'Content-Type': mimeType, 'X-File-Name': fileName },
    body: new Uint8Array(bytes),
  })
  expect(response.status).toBe(201)
  const data = await response.json() as { asset: { id: string; name: string; mimeType: string; sizeBytes: number } }
  return data.asset
}

async function setupHarness() {
  const dataRoot = makeTempRoot()
  writeDemoEngineRepo(dataRoot)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!/^https?:\/\/127\.0\.0\.1[:/]/.test(url)) {
      throw new Error('external fetch blocked during screen demo test setup')
    }
    return originalFetch(input, init)
  }) as typeof fetch
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: syntheticProbe,
  })
  const base = await startHarnessServer(harness.routes)
  globalThis.fetch = originalFetch
  return { dataRoot, base }
}

function interceptExternalFetch(base: string): string[] {
  const externalCalls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!url.startsWith(base)) {
      externalCalls.push(url)
      throw new Error(`unexpected external request during screen demo flow: ${url}`)
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return externalCalls
}

interface ErrorResponse {
  code: string
  message: string
  details?: Record<string, unknown>
}

function decodeFrame(file: string, timeSec: number): Buffer {
  return execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-ss', timeSec.toFixed(3), '-i', file,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: 32 * 1024 * 1024 })
}

function pixelAt(frame: Buffer, x: number, y: number): [number, number, number] {
  const offset = (y * 1280 + x) * 3
  return [frame[offset], frame[offset + 1], frame[offset + 2]]
}

function lumaAt(frame: Buffer, x: number, y: number): number {
  const [r, g, b] = pixelAt(frame, x, y)
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function regionLumaStats(frame: Buffer, fromX: number, toX: number, y: number): { mean: number; stddev: number } {
  const values: number[] = []
  for (let x = fromX; x <= toX; x += 4) values.push(lumaAt(frame, x, y))
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return { mean, stddev: Math.sqrt(variance) }
}

function meanVolumeDb(file: string): number {
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-nostdin', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  const match = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(result.stderr ?? '')
  expect(match, result.stderr ?? '').not.toBeNull()
  return Number(match![1])
}

function expectDark(pixel: [number, number, number], tolerance = 18): void {
  expect(Math.abs(pixel[0] - 11)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(pixel[1] - 9)).toBeLessThanOrEqual(tolerance)
  expect(Math.abs(pixel[2] - 7)).toBeLessThanOrEqual(tolerance)
}

const hasFfmpeg = hasFfmpegTools()
const hasWindowsSapi = hasWindowsSapiTts()

describe('Screen demo product walkthrough API E2E (T46)', () => {
  it.skipIf(!hasWindowsSapi || !hasFfmpeg)('imports a real recording with steps, masks and narration, reviews detail, renders a real MP4 with FFmpeg and Windows SAPI and serves verified media', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const video = makeDemoRecording(join(dataRoot, 'fixtures'))
    const videoSha = sha256(video)
    const asset = await uploadAsset(base, video, 'demo-recording.mp4', 'video/mp4')
    expect(asset.mimeType).toBe('video/mp4')
    expect(asset.sizeBytes).toBe(video.length)

    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const email = 'alice' + '@example.com'
    const importBody = {
      clientRequestId: 'screen-demo-e2e-import-1',
      pipeline: 'screen-demo',
      title: `产品演示 ${secret}`,
      notes: `备注联系 ${email}`,
      assetId: asset.id,
      captureMode: 'manual_upload',
      steps: [
        {
          title: `打开设置 ${secret}`,
          instruction: '点击侧边栏设置入口',
          startSec: 0,
          endSec: 2,
          zoom: null,
          highlight: { x: 0.35, y: 0.40, width: 0.18, height: 0.12 },
          narrationText: '打开设置页面',
        },
        {
          title: '导出结果',
          instruction: '点击导出按钮生成报告',
          startSec: 2,
          endSec: 4,
          zoom: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        },
      ],
      redactions: [
        { startSec: 0, endSec: 4, x: 0.72, y: 0.12, width: 0.2, height: 0.2, style: 'solid', reason: `遮盖账号 ${secret}` },
        { startSec: 0, endSec: 2, x: 0.68, y: 0.42, width: 0.2, height: 0.18, style: 'blur', reason: '模糊聊天内容' },
      ],
      narrationEnabled: true,
      narrationLanguage: 'zh-CN',
    }
    const imported = await api<ImportOpenMontageScreenDemoProjectResult>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.duplicate).toBe(false)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.remoteCalls).toBe(0)
    expect(imported.data.networkUsed).toBe(false)
    expect(imported.data.aiSimulatedUiUsed).toBe(false)
    const projectId = (imported.data.project as { id: string }).id
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    const project = imported.data.project as {
      title: string
      status: string
      sourceType: string
      manifestHash: string
      settings: { language?: string; durationSec?: number; aspectRatio?: string; fps?: number; budget?: { requirePaidApproval?: boolean } }
    }
    expect(project.sourceType).toBe('screen_demo')
    expect(project.title).not.toContain(secret)
    expect(project.title).toBe('产品演示 [密钥已遮蔽]')
    expect(project.status).toBe('draft')
    expect(project.settings.durationSec).toBe(4)
    expect(project.settings.fps).toBe(30)
    expect(project.settings.aspectRatio).toBe('16:9')
    expect(project.settings.language).toBe('zh-CN')
    expect(project.settings.budget).toMatchObject({ requirePaidApproval: true })
    expect(imported.data.import.sourceType).toBe('screen_demo')
    expect(imported.data.import.snapshotRetained).toBe(true)

    const extraction = imported.data.extraction
    expect(extraction.pipeline).toBe('screen-demo')
    expect(extraction.manifest.name).toBe('screen-demo')
    expect(extraction.manifest.version).toBe('2.1')
    expect(extraction.manifest.manifestHash).toMatch(/^[a-f0-9]{64}$/)
    expect(project.manifestHash).toBe(extraction.manifest.manifestHash)
    expect(extraction.manifest.productionMode).toBe('real_capture')
    expect(extraction.manifest.productionModes.map((mode) => mode.name)).toEqual(['real_capture', 'synthetic_terminal'])
    expect(extraction.manifest.captureTools).toEqual(['screen_recorder', 'cap_recorder', 'playwright-recording'])
    expect(extraction.manifest.stages.map((stage) => stage.name)).toEqual(['idea', 'script', 'compose'])
    expect(extraction.manifest.stages[0].checkpointRequired).toBe(true)
    expect(extraction.manifest.requiredSkills).toEqual(['pipelines/screen-demo/idea-director', 'meta/reviewer'])
    expect(extraction.manifest.compatiblePlaybooks).toEqual({ recommended: ['minimalist-diagram', 'clean-professional'], alsoWorks: [] })
    expect(extraction.manifest.syntheticModeAvailable).toBe(false)
    expect(extraction.manifest.syntheticModeNote).toContain('synthetic_terminal')
    expect(extraction.recording).toMatchObject({
      assetId: asset.id,
      name: 'demo-recording.mp4',
      mimeType: 'video/mp4',
      sizeBytes: video.length,
      sha256: videoSha,
      width: 1280,
      height: 720,
      fps: 30,
      hasAudio: true,
      isUserRecording: true,
      aiSimulatedUi: false,
    })
    expect(extraction.recording.durationSec).toBeGreaterThan(3.8)
    expect(extraction.recording.durationSec).toBeLessThan(4.3)
    expect(extraction.capture).toEqual({
      mode: 'manual_upload',
      tool: null,
      permissionGranted: null,
      note: expect.stringContaining('手动上传真实录屏'),
    })
    expect(extraction.steps).toHaveLength(2)
    expect(extraction.steps[0]).toMatchObject({
      id: 'step-01',
      order: 1,
      startSec: 0,
      endSec: 2,
      durationSec: 2,
      narrationText: '打开设置页面',
      zoom: null,
      highlight: { x: 0.35, y: 0.40, width: 0.18, height: 0.12 },
    })
    expect(extraction.steps[0].title).not.toContain(secret)
    expect(extraction.steps[0].textRedactionCount).toBeGreaterThanOrEqual(1)
    expect(extraction.steps[1]).toMatchObject({
      id: 'step-02',
      order: 2,
      title: '导出结果',
      narrationText: '导出结果。点击导出按钮生成报告',
      zoom: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
      highlight: null,
    })
    expect(extraction.redactions).toHaveLength(2)
    expect(extraction.redactions[0]).toMatchObject({ id: 'mask-01', style: 'solid', startSec: 0, endSec: 4 })
    expect(extraction.redactions[0].reason).not.toContain(secret)
    expect(extraction.redactions[1]).toMatchObject({ id: 'mask-02', style: 'blur', startSec: 0, endSec: 2 })
    expect(extraction.privacy).toMatchObject({
      regionRedactionCount: 2,
      solidRedactionCount: 1,
      blurRedactionCount: 1,
      sensitiveValuesStored: false,
    })
    expect(extraction.privacy.textRedactionCount).toBeGreaterThanOrEqual(4)
    expect(extraction.narration).toMatchObject({
      enabled: true,
      language: 'zh-CN',
      provider: 'windows-sapi',
      autoGenerated: true,
      textRedactionCount: extraction.privacy.textRedactionCount,
    })
    expect(extraction.visualPolicy).toBe('real_user_recording_only')
    expect(extraction.aiSimulatedUiUsed).toBe(false)
    expect(extraction.estimatedDurationSec).toBe(4)
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.remoteCalls).toBe(0)
    expect(extraction.networkUsed).toBe(false)
    expect(extraction.notes).not.toContain(email)
    expect(extraction.warnings.some((item) => item.includes('疑似敏感信息'))).toBe(true)
    expect(JSON.stringify(imported.data)).not.toContain(secret)
    expect(JSON.stringify(imported.data)).not.toContain(email)

    // 幂等与冲突
    const replay = await api<ImportOpenMontageScreenDemoProjectResult>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect((replay.data.project as { id: string }).id).toBe(projectId)
    const idemConflict = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, notes: '内容已修改' }),
    })
    expect(idemConflict.status).toBe(409)
    expect(idemConflict.data.code).toBe('IDEMPOTENCY_CONFLICT')
    const duplicateImport = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'screen-demo-e2e-import-dup' }),
    })
    expect(duplicateImport.status).toBe(409)
    expect(duplicateImport.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateImport.data.details?.existingProjectId).toBe(projectId)

    // 捕获权限与校验失败
    const unauthorized = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'screen-demo-e2e-unauthorized',
        captureMode: 'approved_tool',
        captureTool: 'screen_recorder',
        capturePermission: false,
      }),
    })
    expect(unauthorized.status).toBe(403)
    expect(unauthorized.data.code).toBe('SCREEN_DEMO_CAPTURE_PERMISSION_REQUIRED')
    expect(unauthorized.data.details).toEqual({ captureTool: 'screen_recorder', fallbackMode: 'manual_upload' })
    const unknownTool = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'screen-demo-e2e-unknown-tool',
        captureMode: 'approved_tool',
        captureTool: 'evil_capture',
        capturePermission: true,
      }),
    })
    expect(unknownTool.status).toBe(422)
    expect(unknownTool.data.code).toBe('SCREEN_DEMO_INVALID')
    const wrongPipeline = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'screen-demo-e2e-wrong-pipeline', pipeline: 'demo-pipeline' }),
    })
    expect(wrongPipeline.status).toBe(422)
    expect(wrongPipeline.data.code).toBe('SCREEN_DEMO_INVALID')
    const badSteps = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'screen-demo-e2e-bad-steps',
        steps: [{ title: '无效', instruction: '超出录屏时长', startSec: 0, endSec: 9 }],
        redactions: [],
      }),
    })
    expect(badSteps.status).toBe(422)
    expect(badSteps.data.code).toBe('SCREEN_DEMO_INVALID')
    const extraField = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'screen-demo-e2e-extra', unexpectedField: 'x' }),
    })
    expect(extraField.status).toBe(422)
    expect(extraField.data.code).toBe('VALIDATION_ERROR')
    const missingAsset = await api<ErrorResponse>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'screen-demo-e2e-missing-asset', assetId: 'missing-asset' }),
    })
    expect(missingAsset.status).toBe(422)
    expect(missingAsset.data.code).toBe('SCREEN_DEMO_ASSET_INVALID')

    // 详情
    const detail = await api<OpenMontageScreenDemoImportDetail>(base, `.openmontage.screen.demo.import?id=${encodeURIComponent(projectId)}`)
    expect(detail.status, JSON.stringify(detail.data)).toBe(200)
    expect(detail.data.projectId).toBe(projectId)
    expect(detail.data.extraction.recording.sha256).toBe(videoSha)
    expect(detail.data.render).toBeNull()
    expect(detail.data.renderOptions).toMatchObject({
      rendererAvailable: true,
      rendererReason: null,
      narrationAvailable: true,
      narrationProvider: 'windows-sapi',
      narrationLanguages: ['zh-CN', 'en-US'],
    })
    expect(JSON.stringify(detail.data)).not.toContain(secret)
    expect(JSON.stringify(detail.data)).not.toContain(email)
    const missingDetail = await api<ErrorResponse>(base, '.openmontage.screen.demo.import?id=missing-project-id')
    expect(missingDetail.status).toBe(404)

    // 渲染前：媒体不存在，未批准拒绝
    const mediaBefore = await api<ErrorResponse>(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}`)
    expect(mediaBefore.status).toBe(404)
    expect(mediaBefore.data.code).toBe('SCREEN_DEMO_STATE_NOT_FOUND')
    const unapproved = await api<ErrorResponse>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'screen-demo-e2e-render-unapproved', approvePlan: false }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('SCREEN_DEMO_PLAN_NOT_APPROVED')
    const invalidRenderBody = await api<ErrorResponse>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'screen-demo-e2e-render-extra', approvePlan: true, unexpected: 1 }),
    })
    expect(invalidRenderBody.status).toBe(422)
    expect(invalidRenderBody.data.code).toBe('VALIDATION_ERROR')

    // 批准并真实渲染（FFmpeg + Windows SAPI）
    const renderBody = { clientRequestId: 'screen-demo-e2e-render-1', approvePlan: true }
    const rendered = await api<RenderOpenMontageScreenDemoResult>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify(renderBody),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data.projectId).toBe(projectId)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    expect(rendered.data.aiSimulatedUiUsed).toBe(false)
    const renderState = rendered.data.render
    expect(renderState.status).toBe('succeeded')
    expect(renderState.approved).toBe(true)
    expect(renderState.error).toBeNull()
    expect(renderState.planHash).toMatch(/^[a-f0-9]{64}$/)
    expect(renderState.stepCount).toBe(2)
    expect(renderState.redactionCount).toBe(2)
    expect(renderState.paidCalls).toBe(false)
    expect(renderState.remoteCalls).toBe(0)
    expect(renderState.networkUsed).toBe(false)
    const output = renderState.output!
    expect(output).toMatchObject({
      path: 'renders/screen-demo/screen-demo.mp4',
      fileName: `screen-demo-${projectId.slice(0, 8)}.mp4`,
      mimeType: 'video/mp4',
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      stepCount: 2,
      redactionCount: 2,
      solidRedactionCount: 1,
      blurRedactionCount: 1,
      narrationEnabled: true,
      narrationLanguage: 'zh-CN',
      narrationStepCount: 2,
      zoomStepCount: 1,
      highlightStepCount: 1,
      recordingSha256: videoSha,
      realRecordingOnly: true,
      aiSimulatedUiUsed: false,
      regionMasksBurnedIn: true,
      textRedactionsApplied: true,
      sourcesPath: 'renders/screen-demo/screen-demo.sources.json',
    })
    expect(output.textRedactionCount).toBeGreaterThanOrEqual(4)
    expect(output.narrationVoiceId).toBeTruthy()
    expect(output.durationSeconds).toBeGreaterThan(3.7)
    expect(output.durationSeconds).toBeLessThan(4.5)

    const projectDir = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    const outputAbs = join(projectDir, 'renders', 'screen-demo', 'screen-demo.mp4')
    expect(existsSync(outputAbs)).toBe(true)
    const outputBytes = readFileSync(outputAbs)
    expect(output.sizeBytes).toBe(outputBytes.length)
    expect(sha256(outputBytes)).toBe(output.sha256)
    expect(existsSync(join(projectDir, 'renders', 'screen-demo', 'screen-demo.ass'))).toBe(true)
    expect(existsSync(join(projectDir, 'renders', 'screen-demo', 'narration', 'step-01.wav'))).toBe(true)
    expect(existsSync(join(projectDir, 'renders', 'screen-demo', 'narration', 'step-02.wav'))).toBe(true)
    expect(existsSync(join(projectDir, 'renders', 'screen-demo', 'inputs', `recording-${videoSha.slice(0, 16)}.mp4`))).toBe(true)

    const assText = readFileSync(join(projectDir, 'renders', 'screen-demo', 'screen-demo.ass'), 'utf8')
    expect(assText).toContain('Style: Step,Microsoft YaHei,')
    expect(assText).toContain('Dialogue: 0,0:00:00.00,0:00:02.00,Step')
    expect(assText).toContain('Dialogue: 0,0:00:02.00,0:00:04.00,Step')
    expect(assText).toContain('步骤 1/2')
    expect(assText).toContain('步骤 2/2')
    expect(assText).not.toContain(secret)

    const sourcesText = readFileSync(join(projectDir, 'renders', 'screen-demo', 'screen-demo.sources.json'), 'utf8')
    expect(sourcesText).not.toContain(secret)
    expect(sourcesText).not.toContain(email)
    const sources = JSON.parse(sourcesText) as {
      declarations: Record<string, unknown>
      narration: { voiceId: string | null; stepCount: number; overflowStepIds: string[] }
      output: { sha256: string; durationSeconds: number; width: number; height: number }
      redactions: Array<{ style: string }>
      steps: Array<{ zoom: unknown }>
    }
    expect(sources.declarations).toMatchObject({
      visualPolicy: 'real_user_recording_only',
      realRecordingOnly: true,
      aiSimulatedUiUsed: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      regionMasksBurnedIn: true,
      textRedactionsApplied: true,
      originalRecordingAudioMuted: true,
    })
    expect(sources.narration.voiceId).toBe(output.narrationVoiceId)
    expect(sources.narration.stepCount).toBe(2)
    expect(sources.output.sha256).toBe(output.sha256)
    expect(sources.output.width).toBe(1280)
    expect(sources.output.height).toBe(720)
    expect(sources.redactions.map((item) => item.style)).toEqual(['solid', 'blur'])

    // 成片像素级验证：真实录屏 + 高亮 + 放大 + 实心/模糊遮蔽
    const originalFrame = decodeFrame(join(dataRoot, 'fixtures', 'demo-recording.mp4'), 0.5)
    const firstFrame = decodeFrame(outputAbs, 0.5)
    const secondFrame = decodeFrame(outputAbs, 2.5)
    const basePixel = pixelAt(firstFrame, 640, 480)
    expect(Math.abs(basePixel[0] - 32)).toBeLessThanOrEqual(18)
    expect(Math.abs(basePixel[1] - 64)).toBeLessThanOrEqual(18)
    expect(Math.abs(basePixel[2] - 128)).toBeLessThanOrEqual(18)
    // 实心遮蔽覆盖了录屏中的白色区域
    const recordingSolid = pixelAt(originalFrame, 1050, 150)
    expect(recordingSolid[0]).toBeGreaterThan(200)
    expect(recordingSolid[1]).toBeGreaterThan(200)
    expect(recordingSolid[2]).toBeGreaterThan(200)
    expectDark(pixelAt(firstFrame, 1050, 150))
    // 高亮半透明金色叠加
    const recordingHighlight = pixelAt(originalFrame, 563, 331)
    const renderedHighlight = pixelAt(firstFrame, 563, 331)
    expect(renderedHighlight[0] - recordingHighlight[0]).toBeGreaterThan(25)
    // 模糊遮蔽显著降低条纹区域的亮度方差，但未变成实心纯黑
    const originalBlur = regionLumaStats(originalFrame, 880, 1120, 360)
    const renderedBlur = regionLumaStats(firstFrame, 880, 1120, 360)
    expect(originalBlur.stddev).toBeGreaterThan(40)
    expect(renderedBlur.stddev).toBeLessThan(originalBlur.stddev * 0.65)
    expect(renderedBlur.mean).toBeGreaterThan(30)
    // 放大：录制坐标 (400..440, 260..300) 的白色方块在 2x 放大后出现在输出 (160..240, 160..240)
    const zoomPixel = pixelAt(secondFrame, 200, 200)
    expect(zoomPixel[0]).toBeGreaterThan(200)
    expect(zoomPixel[1]).toBeGreaterThan(200)
    expect(zoomPixel[2]).toBeGreaterThan(200)
    expect(pixelAt(firstFrame, 200, 200)[0]).toBeLessThan(100)
    // 放大后实心遮蔽跟随坐标变换仍在右上区域生效
    expectDark(pixelAt(secondFrame, 1240, 50), 24)
    // 旁白音频非静音（与关闭旁白场景对照）
    expect(meanVolumeDb(outputAbs)).toBeGreaterThan(-60)

    // 渲染幂等重放
    const renderReplay = await api<RenderOpenMontageScreenDemoResult & { duplicate?: boolean }>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify(renderBody),
    })
    expect(renderReplay.status).toBe(200)
    expect(renderReplay.data.duplicate).toBe(true)
    expect(renderReplay.data.render.output?.sha256).toBe(output.sha256)

    // 媒体路由
    const media = await rawFetch(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}`)
    expect(media.status).toBe(200)
    expect(media.headers.get('content-type')).toBe('video/mp4')
    expect(media.headers.get('accept-ranges')).toBe('bytes')
    expect(media.headers.get('cache-control')).toBe('no-store')
    expect(media.headers.get('x-content-type-options')).toBe('nosniff')
    expect(media.headers.get('content-length')).toBe(String(outputBytes.length))
    const mediaBytes = Buffer.from(await media.arrayBuffer())
    expect(mediaBytes.length).toBe(outputBytes.length)
    expect(sha256(mediaBytes)).toBe(output.sha256)
    const range = await rawFetch(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: 'bytes=0-99' },
    })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-99/${outputBytes.length}`)
    const rangeBytes = Buffer.from(await range.arrayBuffer())
    expect(rangeBytes.length).toBe(100)
    expect(rangeBytes.equals(outputBytes.subarray(0, 100))).toBe(true)
    const head = await rawFetch(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(outputBytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)
    const badRange = await rawFetch(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: `bytes=${outputBytes.length + 10}-` },
    })
    expect(badRange.status).toBe(416)
    expect(await badRange.json()).toMatchObject({ totalBytes: outputBytes.length })
    const download = await rawFetch(base, `.openmontage.screen.demo.render.media?id=${encodeURIComponent(projectId)}&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain(`attachment; filename="${output.fileName}"`)
    expect(sha256(Buffer.from(await download.arrayBuffer()))).toBe(output.sha256)

    // 渲染后详情更新
    const detailAfter = await api<OpenMontageScreenDemoImportDetail>(base, `.openmontage.screen.demo.import?id=${encodeURIComponent(projectId)}`)
    expect(detailAfter.status).toBe(200)
    expect(detailAfter.data.render?.status).toBe('succeeded')
    expect(detailAfter.data.render?.output?.sha256).toBe(output.sha256)

    // 第二个项目：已授权捕获工具 + 关闭旁白 + 无遮蔽 + 单步
    const silentImport = await api<ImportOpenMontageScreenDemoProjectResult>(base, '.openmontage.screen.demo.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'screen-demo-e2e-import-2',
        pipeline: 'screen-demo',
        title: '静音单步演示',
        assetId: asset.id,
        captureMode: 'approved_tool',
        captureTool: 'playwright-recording',
        capturePermission: true,
        steps: [{ title: '仅演示一步', instruction: '单步验证', startSec: 0, endSec: 2 }],
        redactions: [],
        narrationEnabled: false,
      }),
    })
    expect(silentImport.status, JSON.stringify(silentImport.data)).toBe(201)
    const project2Id = (silentImport.data.project as { id: string }).id
    expect(project2Id).not.toBe(projectId)
    const extraction2 = silentImport.data.extraction
    expect(extraction2.capture).toMatchObject({ mode: 'approved_tool', tool: 'playwright-recording', permissionGranted: true })
    expect(extraction2.capture.note).toContain('不静默启动捕获工具')
    expect(extraction2.narration.enabled).toBe(false)
    expect(extraction2.redactions).toEqual([])
    expect(extraction2.privacy.regionRedactionCount).toBe(0)
    expect(extraction2.warnings.some((item) => item.includes('已关闭自动旁白'))).toBe(true)
    expect(extraction2.warnings.some((item) => item.includes('未配置画面遮蔽'))).toBe(true)
    expect(imported.data.import.sourceId).not.toBe(silentImport.data.import.sourceId)

    const silentRender = await api<RenderOpenMontageScreenDemoResult>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(project2Id)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'screen-demo-e2e-render-silent', approvePlan: true }),
    })
    expect(silentRender.status, JSON.stringify(silentRender.data)).toBe(200)
    const silentOutput = silentRender.data.render.output!
    expect(silentRender.data.render.status).toBe('succeeded')
    expect(silentOutput).toMatchObject({
      narrationEnabled: false,
      narrationVoiceId: null,
      narrationStepCount: 0,
      narrationOverflowStepIds: [],
      stepCount: 1,
      redactionCount: 0,
      zoomStepCount: 0,
      highlightStepCount: 0,
      hasAudio: true,
      audioCodec: 'aac',
    })
    expect(silentOutput.durationSeconds).toBeGreaterThan(1.7)
    expect(silentOutput.durationSeconds).toBeLessThan(2.4)
    const project2Dir = join(dataRoot, 'paipiange', 'openmontage', 'projects', project2Id)
    const silentOutputAbs = join(project2Dir, 'renders', 'screen-demo', 'screen-demo.mp4')
    expect(existsSync(silentOutputAbs)).toBe(true)
    expect(existsSync(join(project2Dir, 'renders', 'screen-demo', 'narration'))).toBe(false)
    expect(meanVolumeDb(silentOutputAbs)).toBeLessThan(-60)

    // 删除/缺失录屏后拒绝渲染
    const removed = await rawFetch(base, `.asset.delete?id=${encodeURIComponent(asset.id)}`, { method: 'POST' })
    expect(removed.status).toBe(200)
    const missingRecording = await api<ErrorResponse>(base, `.openmontage.screen.demo.render?id=${encodeURIComponent(project2Id)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'screen-demo-e2e-render-after-delete', approvePlan: true }),
    })
    expect(missingRecording.status).toBe(404)
    expect(missingRecording.data.code).toBe('SCREEN_DEMO_RECORDING_MISSING')

    expect(externalCalls).toEqual([])
  }, 300_000)
})
