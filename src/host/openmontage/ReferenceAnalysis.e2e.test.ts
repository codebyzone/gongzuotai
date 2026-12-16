import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageReferenceImportDetail,
  RenderOpenMontageReferencePreviewResult,
} from '../../shared/openmontage/referenceAnalysis'
import { apply } from '../index'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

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
  const root = join(tmpdir(), `paipiange-om-reference-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于参考视频分析测试 fixture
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

function makeRichVideo(dir: string): Buffer {
  mkdirSync(dir, { recursive: true })
  const srt = join(dir, 'subs.srt')
  writeFileSync(srt, [
    '1',
    '00:00:00,500 --> 00:00:02,000',
    '第一段字幕',
    '',
    '2',
    '00:00:02,500 --> 00:00:05,500',
    'Second subtitle line',
    '',
  ].join('\n'), 'utf8')
  const target = join(dir, 'reference-fixture.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=white:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-i', srt,
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
    '-map', '[v]', '-map', '3:a', '-map', '4:s',
    '-c:v', 'libx264', '-preset', 'veryfast', '-r', '30',
    '-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=chi',
    '-t', '6', target,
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
    headers: {
      'Content-Type': mimeType,
      'X-File-Name': fileName,
    },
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
      throw new Error('external fetch blocked during reference analysis test setup')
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
      throw new Error(`unexpected external request during reference analysis flow: ${url}`)
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return externalCalls
}

interface ImportResponse {
  duplicate: boolean
  paidCalls: boolean
  remoteFetchUsed: boolean
  remoteCalls: number
  networkUsed: boolean
  project: {
    id: string
    title: string
    status: string
    sourceType: string
    sourceId: string
    sourceRevision: number
    settings: {
      topic?: string
      language?: string
      durationSec?: number
      aspectRatio?: string
      fps?: number
      budget?: { currency?: string; capMinor?: number; requirePaidApproval?: boolean }
    }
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
  }
  extraction: OpenMontageReferenceImportDetail['extraction']
}

interface ErrorResponse {
  code: string
  message: string
  details?: Record<string, unknown>
}

describe('Reference video analysis API E2E (T45)', () => {
  it('imports an authorized local video through the real HTTP route, reviews detail, renders two 12s previews and serves verified media', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const video = makeRichVideo(join(dataRoot, 'fixtures'))
    const asset = await uploadAsset(base, video, 'reference.mp4', 'video/mp4')
    expect(asset.mimeType).toBe('video/mp4')
    expect(asset.sizeBytes).toBe(video.length)

    const importBody = {
      clientRequestId: 'reference-e2e-import-1',
      pipeline: 'demo-pipeline',
      title: '参考分析 E2E',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '授权参考片',
      sourceRightsConfirmed: true,
      rightsNote: '测试授权说明：仅用于本地节奏分析',
      sourceLicense: 'CC-BY-4.0',
      sourceAttribution: '测试作者',
      brief: '用参考节奏做一条新品预热短片',
      notes: 'E2E 备注',
    }
    const imported = await api<ImportResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.duplicate).toBe(false)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.remoteFetchUsed).toBe(false)
    expect(imported.data.remoteCalls).toBe(0)
    expect(imported.data.networkUsed).toBe(false)
    const projectId = imported.data.project.id
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(imported.data.project.sourceType).toBe('reference')
    expect(imported.data.project.title).toBe('参考分析 E2E')
    expect(imported.data.project.status).toBe('draft')
    expect(imported.data.project.settings.durationSec).toBe(12)
    expect(imported.data.project.settings.fps).toBe(30)
    expect(imported.data.project.settings.budget).toMatchObject({ currency: 'CNY', requirePaidApproval: true })
    expect(imported.data.import.sourceType).toBe('reference')
    expect(imported.data.import.snapshotRetained).toBe(true)
    expect(imported.data.import.retentionPolicy).toBe('retain_snapshot')

    const extraction = imported.data.extraction
    expect(extraction.source.mode).toBe('asset')
    expect(extraction.source.sha256).toBe(sha256(video))
    expect(extraction.source.rights).toEqual({
      confirmed: true,
      note: '测试授权说明：仅用于本地节奏分析',
      license: 'CC-BY-4.0',
      attribution: '测试作者',
    })
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.remoteCalls).toBe(0)
    expect(extraction.networkUsed).toBe(false)
    expect(extraction.report.shots.detectionMethod).toBe('scene_detect')
    expect(extraction.report.shots.count).toBeGreaterThanOrEqual(3)
    expect(extraction.report.keyframes.length).toBeGreaterThanOrEqual(2)
    expect(extraction.report.contactSheet).not.toBeNull()
    expect(extraction.report.transcript.status).toBe('extracted')
    expect(extraction.report.transcript.origin).toBe('embedded_subtitle')
    expect(extraction.report.transcript.segments.map((item) => item.text)).toEqual(['第一段字幕', 'Second subtitle line'])
    expect(extraction.report.rhythm.audioAnalyzed).toBe(true)
    expect(extraction.concepts.map((item) => item.id)).toEqual(['concept-structure', 'concept-treatment', 'concept-counter'])
    expect(extraction.preview).toMatchObject({ requestedUpstreamSampleFirst: true, durationSec: 12, noFrameByFrameCopy: true })

    // 工作区真实产物落盘
    const projectDir = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    expect(existsSync(join(projectDir, 'project.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'reference', 'reference-analysis.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'reference', 'analysis-extraction.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'reference', 'contact-sheet.jpg'))).toBe(true)
    for (const keyframe of extraction.report.keyframes) {
      expect(existsSync(join(projectDir, ...keyframe.relativePath.split('/')))).toBe(true)
    }

    // 幂等重放
    const replay = await api<ImportResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(projectId)
    expect(replay.data.extraction.source.sha256).toBe(sha256(video))

    // 相同 clientRequestId 不同内容必须冲突
    const idemConflict = await api<ErrorResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, notes: '内容已修改' }),
    })
    expect(idemConflict.status).toBe(409)
    expect(idemConflict.data.code).toBe('IDEMPOTENCY_CONFLICT')

    // 同源视频再次导入默认冲突
    const duplicateImport = await api<ErrorResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'reference-e2e-import-2' }),
    })
    expect(duplicateImport.status).toBe(409)
    expect(duplicateImport.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateImport.data.details?.existingProjectId).toBe(projectId)

    // 未授权拒绝
    const unauthorized = await api<ErrorResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'reference-e2e-import-3', sourceRightsConfirmed: false }),
    })
    expect(unauthorized.status).toBe(403)
    expect(unauthorized.data.code).toBe('REFERENCE_SOURCE_UNAUTHORIZED')

    // 非法来源模式 / 未知字段
    const badMode = await api<ErrorResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'reference-e2e-import-4', sourceMode: 'ftp' }),
    })
    expect(badMode.status).toBe(422)
    expect(badMode.data.code).toBe('REFERENCE_SOURCE_INVALID')
    const extraField = await api<ErrorResponse>(base, '.openmontage.reference.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'reference-e2e-import-5', unexpectedField: 'x' }),
    })
    expect(extraField.status).toBe(422)
    expect(extraField.data.code).toBe('VALIDATION_ERROR')

    // 读取参考导入详情
    const detail = await api<OpenMontageReferenceImportDetail>(base, `.openmontage.reference.import?id=${encodeURIComponent(projectId)}`)
    expect(detail.status).toBe(200)
    expect(detail.data.projectId).toBe(projectId)
    expect(detail.data.extraction.source.sha256).toBe(sha256(video))
    expect(detail.data.preview).toBeNull()
    expect(detail.data.previewOptions).toMatchObject({
      rendererAvailable: true,
      rendererReason: null,
      conceptIds: ['concept-structure', 'concept-treatment', 'concept-counter'],
      previewDurationSec: 12,
    })
    const missingDetail = await api<ErrorResponse>(base, '.openmontage.reference.import?id=missing-project-id')
    expect(missingDetail.status).toBe(404)

    // 关键帧 / 联系表路由
    const firstFrame = extraction.report.keyframes[0]
    const frameResponse = await rawFetch(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=${encodeURIComponent(firstFrame.fileName)}`)
    expect(frameResponse.status).toBe(200)
    expect(frameResponse.headers.get('content-type')).toBe('image/jpeg')
    expect(frameResponse.headers.get('x-content-type-options')).toBe('nosniff')
    expect(frameResponse.headers.get('cache-control')).toBe('no-store')
    const frameBytes = Buffer.from(await frameResponse.arrayBuffer())
    expect(sha256(frameBytes)).toBe(firstFrame.sha256)
    const frameHead = await rawFetch(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=${encodeURIComponent(firstFrame.fileName)}`, { method: 'HEAD' })
    expect(frameHead.status).toBe(200)
    expect(frameHead.headers.get('content-length')).toBe(String(firstFrame.sizeBytes))
    expect((await frameHead.arrayBuffer()).byteLength).toBe(0)
    const sheetResponse = await rawFetch(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=contact-sheet.jpg`)
    expect(sheetResponse.status).toBe(200)
    expect(sha256(Buffer.from(await sheetResponse.arrayBuffer()))).toBe(extraction.report.contactSheet!.sha256)
    const unknownAsset = await api<ErrorResponse>(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=unknown.jpg`)
    expect(unknownAsset.status).toBe(404)
    expect(unknownAsset.data.code).toBe('REFERENCE_KEYFRAME_MISSING')
    const traversal = await api<ErrorResponse>(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=${encodeURIComponent('../evil.jpg')}`)
    expect(traversal.status).toBe(422)
    expect(traversal.data.code).toBe('REFERENCE_INVALID')

    // 预览渲染必须显式 approvePlan
    const unapproved = await api<ErrorResponse>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reference-e2e-preview-unapproved', conceptId: 'concept-structure', approvePlan: false }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('REFERENCE_PLAN_NOT_APPROVED')
    const invalidConcept = await api<ErrorResponse>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reference-e2e-preview-bad-concept', conceptId: 'concept-unknown', approvePlan: true }),
    })
    expect(invalidConcept.status).toBe(422)
    expect(invalidConcept.data.code).toBe('REFERENCE_INVALID')

    const previewBody = { clientRequestId: 'reference-e2e-preview-1', conceptId: 'concept-structure', approvePlan: true }
    const rendered = await api<RenderOpenMontageReferencePreviewResult>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify(previewBody),
    })
    expect(rendered.status).toBe(200)
    expect(rendered.data.projectId).toBe(projectId)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    expect(rendered.data.noFrameByFrameCopy).toBe(true)
    const preview = rendered.data.preview
    expect(preview.status).toBe('succeeded')
    expect(preview.approved).toBe(true)
    expect(preview.error).toBeNull()
    expect(preview.noFrameByFrameCopy).toBe(true)
    expect(preview.paidCalls).toBe(false)
    expect(preview.remoteCalls).toBe(0)
    expect(preview.networkUsed).toBe(false)
    expect(preview.conceptId).toBe('concept-structure')
    const output = preview.output!
    expect(output).toMatchObject({
      path: 'renders/reference-preview/preview-concept-structure.mp4',
      fileName: 'reference-preview-e2e-concept-structure.mp4',
      mimeType: 'video/mp4',
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      conceptId: 'concept-structure',
      noFrameByFrameCopy: true,
      paidCalls: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/reference-preview/preview-concept-structure.sources.json',
    })
    expect(output.durationSeconds).toBeGreaterThan(11.7)
    expect(output.durationSeconds).toBeLessThan(12.4)
    const outputAbs = join(projectDir, 'renders', 'reference-preview', 'preview-concept-structure.mp4')
    const outputBytes = readFileSync(outputAbs)
    expect(sha256(outputBytes)).toBe(output.sha256)
    expect(output.sizeBytes).toBe(outputBytes.length)
    const sources = JSON.parse(readFileSync(join(projectDir, 'renders', 'reference-preview', 'preview-concept-structure.sources.json'), 'utf8')) as {
      declarations: Record<string, unknown>
      selectedKeyframes: Array<{ sha256: string }>
    }
    expect(sources.declarations).toMatchObject({
      visualPolicy: 'real_reference_keyframes_only',
      noFrameByFrameCopy: true,
      frameByFrameCopy: false,
      inspirationOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(sources.selectedKeyframes.map((item) => item.sha256)).toEqual(extraction.report.keyframes.map((item) => item.sha256))

    // 渲染幂等重放
    const previewReplay = await api<RenderOpenMontageReferencePreviewResult & { duplicate?: boolean }>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify(previewBody),
    })
    expect(previewReplay.status).toBe(200)
    expect(previewReplay.data.duplicate).toBe(true)
    expect(previewReplay.data.preview.output?.sha256).toBe(output.sha256)

    // 第二个差异化概念独立渲染
    const second = await api<RenderOpenMontageReferencePreviewResult>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reference-e2e-preview-2', conceptId: 'concept-counter', approvePlan: true }),
    })
    expect(second.status).toBe(200)
    expect(second.data.preview.status).toBe('succeeded')
    expect(second.data.preview.conceptId).toBe('concept-counter')
    expect(second.data.preview.output?.path).toBe('renders/reference-preview/preview-concept-counter.mp4')
    expect(second.data.preview.output?.sha256).not.toBe(output.sha256)
    expect(existsSync(join(projectDir, 'renders', 'reference-preview', 'preview-concept-counter.mp4'))).toBe(true)

    // 媒体路由字节校验：默认指向最新预览（concept-counter）
    const secondOutput = second.data.preview.output!
    const secondBytes = readFileSync(join(projectDir, 'renders', 'reference-preview', 'preview-concept-counter.mp4'))
    expect(secondOutput.sizeBytes).toBe(secondBytes.length)
    expect(sha256(secondBytes)).toBe(secondOutput.sha256)
    const media = await rawFetch(base, `.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}`)
    expect(media.status).toBe(200)
    expect(media.headers.get('content-type')).toBe('video/mp4')
    expect(media.headers.get('accept-ranges')).toBe('bytes')
    expect(media.headers.get('cache-control')).toBe('no-store')
    const mediaBytes = Buffer.from(await media.arrayBuffer())
    expect(mediaBytes.length).toBe(secondBytes.length)
    expect(sha256(mediaBytes)).toBe(secondOutput.sha256)

    const range = await rawFetch(base, `.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: 'bytes=0-99' },
    })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-99/${secondBytes.length}`)
    const rangeBytes = Buffer.from(await range.arrayBuffer())
    expect(rangeBytes.length).toBe(100)
    expect(rangeBytes.equals(secondBytes.subarray(0, 100))).toBe(true)

    const head = await rawFetch(base, `.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(secondBytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const badRange = await rawFetch(base, `.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: `bytes=${secondBytes.length + 10}-` },
    })
    expect(badRange.status).toBe(416)
    expect(await badRange.json()).toMatchObject({ totalBytes: secondBytes.length })

    const download = await rawFetch(base, `.openmontage.reference.preview.media?id=${encodeURIComponent(projectId)}&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment; filename="reference-preview-e2e-concept-counter.mp4"')
    expect(sha256(Buffer.from(await download.arrayBuffer()))).toBe(secondOutput.sha256)

    // 再次读取详情能看到最新预览状态
    const detailAfter = await api<OpenMontageReferenceImportDetail>(base, `.openmontage.reference.import?id=${encodeURIComponent(projectId)}`)
    expect(detailAfter.status).toBe(200)
    expect(detailAfter.data.preview?.status).toBe('succeeded')
    expect(detailAfter.data.preview?.conceptId).toBe('concept-counter')
    expect(detailAfter.data.preview?.output?.path).toBe('renders/reference-preview/preview-concept-counter.mp4')

    // 篡改关键帧后来源路由与渲染都拒绝
    const frameAbs = join(projectDir, ...firstFrame.relativePath.split('/'))
    writeFileSync(frameAbs, Buffer.from([0xff, 0xd8, 0xff, 0x00]))
    const tamperedAsset = await api<ErrorResponse>(base, `.openmontage.reference.asset?id=${encodeURIComponent(projectId)}&name=${encodeURIComponent(firstFrame.fileName)}`)
    expect(tamperedAsset.status).toBe(404)
    expect(tamperedAsset.data.code).toBe('REFERENCE_KEYFRAME_MISSING')
    const tamperedRender = await api<ErrorResponse>(base, `.openmontage.reference.preview?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'reference-e2e-preview-3', conceptId: 'concept-treatment', approvePlan: true }),
    })
    expect(tamperedRender.status).toBe(404)
    expect(tamperedRender.data.code).toBe('REFERENCE_KEYFRAME_MISSING')

    expect(externalCalls).toEqual([])
  }, 180_000)
})
