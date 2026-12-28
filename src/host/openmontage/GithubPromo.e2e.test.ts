import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageGithubPromoExtraction,
  OpenMontageGithubPromoImportDetail,
  RenderOpenMontageGithubPromoResult,
} from '../../shared/openmontage/githubPromo'
import { apply } from '../index'
import { PaipiangeDatabase } from '../storage/database'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []
const originalFetch = globalThis.fetch

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
const realPlatform = process.platform === 'win32' && hasFfmpeg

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
  const root = join(tmpdir(), `paipiange-om-github-promo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于 GitHub 宣传片测试 fixture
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

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const byte of buf) {
    c ^= byte
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function makePng(width: number, height: number, base: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const rows: Buffer[] = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x += 1) {
      row[1 + x * 3] = Math.min(255, base[0] + Math.round((y / height) * 40))
      row[2 + x * 3] = Math.min(255, base[1] + Math.round((x / width) * 30))
      row[3 + x * 3] = Math.min(255, base[2] + Math.round(((x + y) / (width + height)) * 30))
    }
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function makeRecordingFixture(dir: string): Buffer {
  if (!hasFfmpeg) return Buffer.from('synthetic-placeholder-video-fixture')
  const target = join(dir, 'screen-recording-fixture.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30',
    '-t', '1',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast',
    '-movflags', '+faststart',
    target,
  ], { stdio: 'pipe' })
  return readFileSync(target)
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

const ZH_README = [
  '# 拍片哥工作台',
  '',
  '本地内容创作与本地渲染出片工作台。',
  '',
  '![License](https://img.shields.io/badge/license-MIT-blue.svg)',
  '',
  '## 当前已实现',
  '',
  '- 文章工坊：支持多模板创作',
  '- 视频工坊：本地渲染出片',
  '',
  '## 许可证',
  '',
  'MIT License',
].join('\n')

const EN_README = [
  '# Paipiange Workbench',
  '',
  'Local content creation workbench.',
  '',
  '## Features',
  '',
  '- Article studio: multi-template writing',
  '- Video studio: local rendering',
].join('\n')

const ZH_README_SINGLE = [
  '# 拍片哥工作台',
  '',
  '本地内容创作与本地渲染出片工作台。',
  '',
  '## 当前已实现',
  '',
  '- 文章工坊：支持多模板创作',
].join('\n')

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

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await originalFetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', 'Content-Type': 'application/json', ...init.headers },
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

interface UploadedAsset {
  id: string
  kind: string
  name: string
  mimeType: string
  sizeBytes: number
}

async function uploadAsset(base: string, bytes: Buffer, fileName: string, mimeType: string): Promise<UploadedAsset> {
  const response = await originalFetch(`${base}/api/paipiange.asset.upload`, {
    method: 'POST',
    headers: {
      'x-harness-auth': 'ok',
      'Content-Type': mimeType,
      'X-File-Name': fileName,
    },
    body: new Uint8Array(bytes),
  })
  expect(response.status).toBe(201)
  const data = await response.json() as { asset: UploadedAsset }
  return data.asset
}

async function setupHarness() {
  const dataRoot = makeTempRoot()
  writeDemoEngineRepo(dataRoot)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  // 插件启动时会后台补齐内置素材缓存；测试中直接阻断启动期外网请求，避免干扰后续零网络断言。
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!/^https?:\/\/127\.0\.0\.1[:/]/.test(url)) {
      throw new Error('external fetch blocked during GitHub promo test setup')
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
      throw new Error(`unexpected external request during GitHub promo flow: ${url}`)
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return externalCalls
}

interface ImportResponse {
  duplicate: boolean
  paidCalls: boolean
  remoteFetchUsed: boolean
  aiSimulatedUiUsed: boolean
  project: {
    id: string
    title: string
    status: string
    revision: number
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
  extraction: OpenMontageGithubPromoExtraction
}

interface ErrorResponse {
  code: string
  error: string
  details?: Record<string, unknown>
}

async function importFixtureProject(base: string, options: {
  screenshots: UploadedAsset[]
  recording: UploadedAsset | null
  readme: string
  readmeEn?: string
  clientRequestId: string
  title?: string
  newVersion?: boolean
}): Promise<ImportResponse> {
  const body = {
    clientRequestId: options.clientRequestId,
    pipeline: 'demo-pipeline',
    ...(options.newVersion ? { newVersion: true } : {}),
    title: options.title ?? '拍片哥工作台 v0.5.3 宣传片',
    repoUrl: 'https://github.com/paipiange2/gongzuotai.git',
    version: '0.5.3',
    licenseAttribution: '拍片哥工作台项目及截图作者',
    readme: options.readme,
    readmeSourceName: 'README.md',
    ...(options.readmeEn ? { readmeEn: options.readmeEn } : {}),
    screenshots: options.screenshots.map((asset, index) => ({
      assetId: asset.id,
      source: index === 0 ? '工作台首页真实截图（v0.5.3）' : '视频工坊真实截图（v0.5.3）',
      caption: index === 0 ? '首页导航' : '流水线列表',
    })),
    recording: options.recording
      ? {
          assetId: options.recording.id,
          source: '用户真实录屏（v0.5.3）',
          caption: '视频工坊操作过程',
        }
      : null,
    notes: '仅使用真实截图、用户真实录屏与 README 功能来源',
  }
  const imported = await api<ImportResponse>(base, '.openmontage.github.promo.import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  expect(imported.status).toBe(201)
  return imported.data
}

describe('OpenMontage GitHub promo import (T44)', () => {
  it('imports README/version/license/real visuals as a draft with zero paid calls or network fetch, replays idempotently and persists audit records', async () => {
    const { base, dataRoot } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)

    const shot1Bytes = makePng(320, 180, [104, 72, 42])
    const shot2Bytes = makePng(320, 180, [150, 108, 62])
    const recordingBytes = makeRecordingFixture(dataRoot)
    const shot1 = await uploadAsset(base, shot1Bytes, 'home.jpg', 'image/png')
    const shot2 = await uploadAsset(base, shot2Bytes, 'video-studio.png', 'image/png')
    const recording = await uploadAsset(base, recordingBytes, 'screen-recording.mp4', 'video/mp4')
    expect(shot1).toMatchObject({ kind: 'image', mimeType: 'image/png' })
    expect(recording).toMatchObject({ kind: 'file', mimeType: 'video/mp4' })

    const importBody = {
      clientRequestId: 'github-promo-e2e-import-1',
      pipeline: 'demo-pipeline',
      title: '拍片哥工作台 v0.5.3 宣传片',
      repoUrl: 'https://github.com/paipiange2/gongzuotai.git',
      version: '0.5.3',
      licenseAttribution: '拍片哥工作台项目及截图作者',
      readme: ZH_README,
      readmeSourceName: 'README.md',
      readmeEn: EN_README,
      screenshots: [
        { assetId: shot1.id, source: '工作台首页真实截图（v0.5.3）', caption: '首页导航' },
        { assetId: shot2.id, source: '视频工坊真实截图（v0.5.3）', caption: '流水线列表' },
      ],
      recording: { assetId: recording.id, source: '用户真实录屏（v0.5.3）', caption: '视频工坊操作过程' },
      notes: '仅使用真实截图、用户真实录屏与 README 功能来源',
    }

    const first = await api<ImportResponse>(base, '.openmontage.github.promo.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(first.status).toBe(201)
    expect(first.data).toMatchObject({
      duplicate: false,
      paidCalls: false,
      remoteFetchUsed: false,
      aiSimulatedUiUsed: false,
      project: {
        title: '拍片哥工作台 v0.5.3 宣传片',
        status: 'draft',
        revision: 1,
        sourceType: 'github',
        sourceId: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        settings: {
          topic: 'paipiange2/gongzuotai v0.5.3 GitHub 项目宣传片',
          language: 'zh-CN',
          durationSec: 17,
          aspectRatio: '16:9',
          fps: 30,
          budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
        },
      },
      snapshot: {
        stages: [],
        artifacts: [],
        costs: [],
        runs: [],
        approvals: [],
        activeRun: null,
      },
      import: {
        sourceType: 'github',
        sourceId: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        importVersion: 1,
        retentionPolicy: 'retain_snapshot',
        sourceStatus: 'available',
        sourceReferenceState: 'available',
        snapshotRetained: true,
        assetCount: 3,
        missingAssetCount: 0,
        warnings: [],
      },
    })
    expect(first.data.import.snapshotHash).toMatch(/^[a-f0-9]{64}$/)

    const extraction = first.data.extraction
    expect(extraction).toMatchObject({
      version: '1.0',
      repo: {
        repoUrl: 'https://github.com/paipiange2/gongzuotai',
        owner: 'paipiange2',
        name: 'gongzuotai',
        fullName: 'paipiange2/gongzuotai',
      },
      projectTitle: '拍片哥工作台 v0.5.3 宣传片',
      projectTitleEn: 'Paipiange Workbench',
      projectVersion: '0.5.3',
      versionSource: 'user_input',
      license: {
        licenseStatus: 'declared',
        license: 'MIT',
        attribution: '拍片哥工作台项目及截图作者',
        detectedFrom: 'readme',
      },
      readme: {
        sourceName: 'README.md',
        language: 'zh-CN',
        lineCount: 14,
        featureSection: '当前已实现',
        englishProvided: true,
        summaryZh: '本地内容创作与本地渲染出片工作台。',
        summaryEn: 'Local content creation workbench.',
      },
      visualPolicy: 'real_screenshots_or_user_recording_only',
      visualSummary: {
        screenshotCount: 2,
        recordingCount: 1,
        totalCount: 3,
        allRealAssets: true,
        aiSimulatedUiUsed: false,
      },
      featureSource: 'readme_features_section',
      supportedAspectRatios: ['16:9', '9:16'],
      warnings: [],
      notes: '仅使用真实截图、用户真实录屏与 README 功能来源',
      estimatedDurationSec: 16.1,
      paidCalls: false,
      remoteFetchUsed: false,
      aiSimulatedUiUsed: false,
    })
    expect(extraction.license.usageNotes.length).toBeGreaterThan(0)
    expect(extraction.visuals).toHaveLength(3)
    expect(extraction.visuals.map((visual) => ({ id: visual.id, role: visual.role, name: visual.name }))).toEqual([
      { id: 'screenshot-1', role: 'screenshot', name: 'home.jpg' },
      { id: 'screenshot-2', role: 'screenshot', name: 'video-studio.png' },
      { id: 'recording-1', role: 'screen_recording', name: 'screen-recording.mp4' },
    ])
    expect(extraction.visuals[0]).toMatchObject({
      assetId: shot1.id,
      mimeType: 'image/png',
      sizeBytes: shot1Bytes.byteLength,
      sha256: sha256(shot1Bytes),
      source: '工作台首页真实截图（v0.5.3）',
      caption: '首页导航',
      isRealScreenshot: true,
      isUserRecording: false,
      aiSimulatedUi: false,
    })
    expect(extraction.visuals[2]).toMatchObject({
      assetId: recording.id,
      mimeType: 'video/mp4',
      sha256: sha256(recordingBytes),
      isRealScreenshot: false,
      isUserRecording: true,
      aiSimulatedUi: false,
    })

    expect(extraction.features).toHaveLength(2)
    expect(extraction.features[0]).toMatchObject({
      id: 'feature-1',
      order: 1,
      textZh: '文章工坊：支持多模板创作',
      textEn: 'Article studio: multi-template writing',
      source: {
        line: 9,
        section: '当前已实现',
        kind: 'bullet',
        englishLine: 7,
      },
    })
    expect(extraction.features[0].source.quote).toContain('文章工坊')
    expect(extraction.features[0].source.englishQuote).toContain('Article studio')
    expect(extraction.features[1]).toMatchObject({
      id: 'feature-2',
      textZh: '视频工坊：本地渲染出片',
      textEn: 'Video studio: local rendering',
      source: { line: 10, englishLine: 8 },
    })

    expect(extraction.script.title).toBe('拍片哥工作台 v0.5.3 宣传片')
    expect(extraction.script.titleEn).toBe('Paipiange Workbench')
    expect(extraction.script.scenes.map((scene) => scene.kind)).toEqual(['intro', 'feature', 'feature', 'recording', 'outro'])
    expect(extraction.script.scenes.map((scene) => scene.id)).toEqual([
      'scene-intro',
      'scene-feature-1',
      'scene-feature-2',
      'scene-recording',
      'scene-outro',
    ])
    expect(extraction.script.scenes.map((scene) => scene.visualId)).toEqual([
      'screenshot-1',
      'screenshot-1',
      'screenshot-2',
      'recording-1',
      'screenshot-2',
    ])
    expect(extraction.script.scenes.map((scene) => scene.durationSec)).toEqual([3, 3.2, 3.2, 3.5, 3.2])
    expect(extraction.script.totalDurationSec).toBe(16.1)
    const intro = extraction.script.scenes[0]
    expect(intro.subtitleZh).toContain('paipiange2/gongzuotai · v0.5.3 · 许可证 MIT')
    expect(intro.subtitleZh).toContain('本地内容创作与本地渲染出片工作台。')
    expect(intro.subtitleEn).toContain('paipiange2/gongzuotai · v0.5.3 · License MIT')
    expect(intro.subtitleEn).toContain('Local content creation workbench.')
    expect(intro.sourceRef).toBe('README.md · version 0.5.3 · license MIT')
    const feature1 = extraction.script.scenes[1]
    expect(feature1).toMatchObject({
      titleZh: '核心功能 1',
      titleEn: 'Feature 1',
      subtitleZh: '文章工坊：支持多模板创作',
      subtitleEn: 'Article studio: multi-template writing',
      sourceFeatureIds: ['feature-1'],
      sourceRef: 'README.md#L9',
    })
    expect(feature1.sourceQuote).toContain('文章工坊')
    const recordingScene = extraction.script.scenes[3]
    expect(recordingScene).toMatchObject({
      titleZh: '真实界面录屏',
      titleEn: 'Real screen recording',
      subtitleZh: '视频工坊操作过程 · 用户提供真实录屏，非 AI 生成',
      subtitleEn: 'Real screen recording provided by the project author — not AI-generated UI',
      visualRole: 'screen_recording',
      sourceQuote: '用户真实录屏（v0.5.3）',
    })
    expect(recordingScene.sourceRef).toContain(`visual:recording-1 · sha256:${sha256(recordingBytes).slice(0, 12)}`)
    const outro = extraction.script.scenes[4]
    expect(outro.subtitleZh).toContain('版本 v0.5.3 · 许可证 MIT')
    expect(outro.subtitleZh).toContain('https://github.com/paipiange2/gongzuotai')
    expect(outro.subtitleZh).toContain('未使用 AI 模拟界面')
    expect(outro.subtitleEn).toContain('Version 0.5.3 · License MIT')
    expect(outro.subtitleEn).toContain('no AI-simulated UI')
    expect(extraction.languages).toEqual({
      zh: { available: true, missingSceneIds: [] },
      en: { available: true, missingSceneIds: [] },
      bilingual: { available: true, missingSceneIds: [] },
    })

    const projectId = first.data.project.id
    const snapshotHash = first.data.import.snapshotHash
    const detail = await api<OpenMontageGithubPromoImportDetail>(base, `.openmontage.github.promo.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data).toMatchObject({
      projectId,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      paidCalls: false,
      sourceReference: {
        state: 'available',
        sourceType: 'github',
        sourceId: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        snapshotRetained: true,
        missingAssetRefs: [],
        warnings: [],
      },
      snapshot: {
        title: 'paipiange2/gongzuotai 0.5.3 宣传片素材',
        sourceStatus: 'available',
        license: { licenseStatus: 'declared', license: 'MIT', attribution: '拍片哥工作台项目及截图作者' },
      },
      render: null,
      renderOptions: {
        rendererAvailable: true,
        rendererReason: null,
        aspectRatios: ['16:9', '9:16'],
        subtitleLanguages: ['zh-CN', 'en-US', 'bilingual'],
      },
    })
    expect(detail.data.snapshot.assets).toHaveLength(3)
    expect(detail.data.snapshot.assets.map((asset) => asset.referenceState)).toEqual(['present', 'present', 'present'])
    expect(detail.data.extraction).toEqual(extraction)

    const replay = await api<ImportResponse>(base, '.openmontage.github.promo.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(projectId)
    expect(replay.data.import.importVersion).toBe(1)

    const conflictingKey = await api<ErrorResponse>(base, '.openmontage.github.promo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '同 key 不同载荷' }),
    })
    expect(conflictingKey.status).toBe(409)
    expect(conflictingKey.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const duplicateVersion = await api<ErrorResponse>(base, '.openmontage.github.promo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'github-promo-e2e-import-duplicate' }),
    })
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateVersion.data.details).toMatchObject({
      existingProjectId: projectId,
      existingImportVersion: 1,
    })

    const explicitVersion = await api<ImportResponse>(base, '.openmontage.github.promo.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'github-promo-e2e-import-v2', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.duplicate).toBe(false)
    expect(explicitVersion.data.project.id).not.toBe(projectId)
    expect(explicitVersion.data.import).toMatchObject({
      sourceType: 'github',
      sourceId: 'github:paipiange2/gongzuotai',
      sourceRevision: 1,
      importVersion: 2,
      snapshotHash,
      assetCount: 3,
      missingAssetCount: 0,
    })

    const invalidCases: Array<[Record<string, unknown>, number, string]> = [
      [{ ...importBody, clientRequestId: 'github-promo-e2e-no-repo', repoUrl: undefined }, 422, 'VALIDATION_ERROR'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-secret', apiKey: 'should-not-pass' }, 422, 'VALIDATION_ERROR'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-pipeline', pipeline: 'missing-pipeline' }, 422, 'VALIDATION_ERROR'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-new-version-type', newVersion: 'yes' }, 422, 'VALIDATION_ERROR'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-unknown', extraField: true }, 422, 'VALIDATION_ERROR'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-no-visual', screenshots: [], recording: null }, 422, 'GITHUB_PROMO_VISUAL_REQUIRED'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-bad-asset', screenshots: [{ assetId: 'missing-asset' }] }, 422, 'GITHUB_PROMO_ASSET_INVALID'],
      [{ ...importBody, clientRequestId: 'github-promo-e2e-bad-repo', repoUrl: 'https://example.com/not-github' }, 422, 'GITHUB_PROMO_INVALID'],
    ]
    for (const [body, status, code] of invalidCases) {
      const rejected = await api<ErrorResponse>(base, '.openmontage.github.promo.import', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      expect(rejected.status, JSON.stringify(body)).toBe(status)
      expect(rejected.data.code, JSON.stringify(body)).toBe(code)
    }

    const ordinary = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'github-promo-e2e-ordinary-project', title: '普通草稿', pipeline: 'demo-pipeline' }),
    })
    expect(ordinary.status).toBe(201)
    const notGithub = await api<ErrorResponse>(base, `.openmontage.github.promo.import?id=${ordinary.data.project.id}`)
    expect(notGithub.status).toBe(404)
    expect(notGithub.data.code).toBe('PROJECT_IMPORT_NOT_FOUND')
    const missingProject = await api<ErrorResponse>(base, '.openmontage.github.promo.import?id=missing-project')
    expect(missingProject.status).toBe(404)
    expect(missingProject.data.code).toBe('PROJECT_NOT_FOUND')

    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const promoRow = storage.db.prepare(
        'SELECT source_repo, source_revision, extraction_json FROM video_project_github_promos WHERE project_id = ?',
      ).get(projectId) as { source_repo: string; source_revision: number; extraction_json: string }
      expect(promoRow.source_repo).toBe('github:paipiange2/gongzuotai')
      expect(promoRow.source_revision).toBe(1)
      expect(JSON.parse(promoRow.extraction_json)).toEqual(extraction)
      const eventRows = storage.db.prepare(
        "SELECT payload_json FROM video_project_events WHERE project_id = ? AND event_type = 'project.created'",
      ).all(projectId) as Array<{ payload_json: string }>
      expect(eventRows).toHaveLength(1)
      const payload = JSON.parse(eventRows[0].payload_json) as {
        import?: Record<string, unknown>
        githubPromoExtraction?: Record<string, unknown>
      }
      expect(payload.import).toMatchObject({
        sourceType: 'github',
        sourceId: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        snapshotHash,
        importVersion: 1,
        retentionPolicy: 'retain_snapshot',
        snapshotRetained: true,
        paidCalls: false,
        remoteFetchUsed: false,
        aiSimulatedUiUsed: false,
      })
      expect(payload.githubPromoExtraction).toMatchObject({
        projectVersion: '0.5.3',
        featureCount: 2,
        realVisualsOnly: true,
        aiSimulatedUiUsed: false,
        scriptSceneCount: 5,
      })
      expect(payload.githubPromoExtraction?.visualSummary).toMatchObject({
        screenshotCount: 2,
        recordingCount: 1,
        totalCount: 3,
        allRealAssets: true,
        aiSimulatedUiUsed: false,
      })
      const costCount = storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_costs WHERE project_id = ?').get(projectId) as { count: number }
      expect(costCount.count).toBe(0)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }

    expect(externalCalls).toEqual([])
  }, 60_000)

  it.skipIf(!realPlatform)('renders verified real-visual promos at 16:9 zh-CN and 9:16 bilingual with burned subtitles, serves range media, and blocks unapproved or unavailable variants', async () => {
    const { base, dataRoot } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)

    const shot1Bytes = makePng(640, 360, [104, 72, 42])
    const shot2Bytes = makePng(640, 360, [150, 108, 62])
    const recordingBytes = makeRecordingFixture(dataRoot)
    const shot1 = await uploadAsset(base, shot1Bytes, 'home.jpg', 'image/png')
    const shot2 = await uploadAsset(base, shot2Bytes, 'video-studio.png', 'image/png')
    const recording = await uploadAsset(base, recordingBytes, 'screen-recording.mp4', 'video/mp4')

    const imported = await importFixtureProject(base, {
      screenshots: [shot1, shot2],
      recording,
      readme: ZH_README,
      readmeEn: EN_README,
      clientRequestId: 'github-promo-render-e2e-import',
    })
    const projectId = imported.project.id

    const noRendererMedia = await api<ErrorResponse>(base, `.openmontage.github.promo.render.media?id=${projectId}`)
    expect(noRendererMedia.status).toBe(404)
    expect(noRendererMedia.data.code).toBe('GITHUB_PROMO_STATE_NOT_FOUND')

    const unapproved = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'github-promo-render-e2e-unapproved',
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
      }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('GITHUB_PROMO_PLAN_NOT_APPROVED')

    const explicitFalse = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'github-promo-render-e2e-false',
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
        approvePlan: false,
      }),
    })
    expect(explicitFalse.status).toBe(409)
    expect(explicitFalse.data.code).toBe('GITHUB_PROMO_PLAN_NOT_APPROVED')

    const invalidRenderCases: Array<[Record<string, unknown>, number, string]> = [
      [{ clientRequestId: 'github-promo-render-e2e-bad-aspect', aspectRatio: '1:1', subtitleLanguage: 'zh-CN', approvePlan: true }, 422, 'GITHUB_PROMO_INVALID'],
      [{ clientRequestId: 'github-promo-render-e2e-bad-lang', aspectRatio: '16:9', subtitleLanguage: 'fr-FR', approvePlan: true }, 422, 'GITHUB_PROMO_INVALID'],
      [{ clientRequestId: 'github-promo-render-e2e-extra', aspectRatio: '16:9', subtitleLanguage: 'zh-CN', approvePlan: true, ffmpegArgs: ['-y'] }, 422, 'VALIDATION_ERROR'],
    ]
    for (const [body, status, code] of invalidRenderCases) {
      const rejected = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${projectId}`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      expect(rejected.status, JSON.stringify(body)).toBe(status)
      expect(rejected.data.code, JSON.stringify(body)).toBe(code)
    }

    const zhBody = {
      clientRequestId: 'github-promo-render-e2e-zh-16x9',
      aspectRatio: '16:9',
      subtitleLanguage: 'zh-CN',
      approvePlan: true,
    }
    const zhRendered = await api<RenderOpenMontageGithubPromoResult>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(zhBody),
    })
    expect(zhRendered.status).toBe(200)
    expect(zhRendered.data).toMatchObject({
      projectId,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      aiSimulatedUiUsed: false,
      render: {
        projectId,
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
        status: 'succeeded',
        approved: true,
        sceneCount: 5,
        warnings: [],
        error: null,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
        aiSimulatedUiUsed: false,
      },
    })
    const zhOutput = zhRendered.data.render.output
    expect(zhOutput).not.toBeNull()
    expect(zhOutput).toMatchObject({
      path: 'renders/github-promo/promo-16x9-zh-CN.mp4',
      fileName: 'github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4',
      mimeType: 'video/mp4',
      aspectRatio: '16:9',
      subtitleLanguage: 'zh-CN',
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sceneCount: 5,
      featureCount: 2,
      projectVersion: '0.5.3',
      license: 'MIT',
      visualCount: 3,
      screenshotCount: 2,
      recordingCount: 1,
      realVisualsOnly: true,
      aiSimulatedUiUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/github-promo/promo-16x9-zh-CN.sources.json',
    })
    expect(zhOutput!.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(zhOutput!.durationSeconds).toBeGreaterThan(15.5)
    expect(zhOutput!.durationSeconds).toBeLessThan(17)
    expect(zhOutput!.sizeBytes).toBeGreaterThan(1024)
    expect(zhRendered.data.render.planHash).toMatch(/^[a-f0-9]{64}$/)
    expect(zhRendered.data.render.approvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const projectRoot = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    const zhVideoAbs = join(projectRoot, 'renders', 'github-promo', 'promo-16x9-zh-CN.mp4')
    const zhAssAbs = join(projectRoot, 'renders', 'github-promo', 'promo-16x9-zh-CN.ass')
    const zhSourcesAbs = join(projectRoot, 'renders', 'github-promo', 'promo-16x9-zh-CN.sources.json')
    expect(existsSync(zhVideoAbs)).toBe(true)
    expect(existsSync(zhAssAbs)).toBe(true)
    expect(existsSync(zhSourcesAbs)).toBe(true)
    const zhVideoBytes = readFileSync(zhVideoAbs)
    expect(zhVideoBytes.byteLength).toBe(zhOutput!.sizeBytes)
    expect(sha256(zhVideoBytes)).toBe(zhOutput!.sha256)

    const probe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', zhVideoAbs,
    ], { encoding: 'utf8' })) as {
      format: { duration: string }
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>
    }
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    const audioStream = probe.streams.find((stream) => stream.codec_type === 'audio')
    expect(videoStream).toMatchObject({ codec_name: 'h264', width: 1280, height: 720 })
    expect(audioStream).toMatchObject({ codec_name: 'aac' })

    const zhAss = readFileSync(zhAssAbs, 'utf8')
    expect(zhAss).toContain('PlayResX: 1280')
    expect(zhAss).toContain('PlayResY: 720')
    expect(zhAss).toContain('Style: Title')
    expect(zhAss).toContain('Style: Default')
    expect(zhAss).toContain('拍片哥工作台 v0.5.3 宣传片')
    expect(zhAss).toContain('文章工坊：支持多模板创作')
    expect(zhAss).toContain('视频工坊操作过程 · 用户提供真实录屏，非 AI 生成')
    expect(zhAss).not.toContain('Article studio: multi-template writing')

    const zhSources = JSON.parse(readFileSync(zhSourcesAbs, 'utf8')) as {
      schemaVersion: string
      repo: { fullName: string }
      projectVersion: string
      license: { license: string; licenseStatus: string }
      features: Array<{ id: string; textZh: string; source: { line: number; englishLine: number | null } }>
      visuals: Array<{ id: string; assetId: string; role: string; sha256: string; aiSimulatedUi: boolean; isRealScreenshot: boolean; isUserRecording: boolean }>
      scenes: Array<{ id: string; kind: string; sourceRef: string; sourceFeatureIds: string[]; visual: { assetId: string; sha256: string } }>
      output: { path: string; aspectRatio: string; subtitleLanguage: string; width: number; height: number }
      declarations: Record<string, unknown>
    }
    expect(zhSources).toMatchObject({
      schemaVersion: '1.0',
      repo: { fullName: 'paipiange2/gongzuotai' },
      projectVersion: '0.5.3',
      license: { license: 'MIT', licenseStatus: 'declared' },
      output: {
        path: 'renders/github-promo/promo-16x9-zh-CN.mp4',
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
        width: 1280,
        height: 720,
      },
      declarations: {
        visualPolicy: 'real_screenshots_or_user_recording_only',
        realVisualsOnly: true,
        aiSimulatedUiUsed: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      },
    })
    expect(zhSources.features).toHaveLength(2)
    expect(zhSources.features[0]).toMatchObject({
      id: 'feature-1',
      textZh: '文章工坊：支持多模板创作',
      source: { line: 9, englishLine: 7 },
    })
    expect(zhSources.visuals.map((visual) => visual.id)).toEqual(['screenshot-1', 'screenshot-2', 'recording-1'])
    expect(zhSources.visuals.every((visual) => visual.aiSimulatedUi === false)).toBe(true)
    expect(zhSources.visuals[0]).toMatchObject({ assetId: shot1.id, sha256: sha256(shot1Bytes), isRealScreenshot: true, isUserRecording: false })
    expect(zhSources.visuals[2]).toMatchObject({ assetId: recording.id, sha256: sha256(recordingBytes), isRealScreenshot: false, isUserRecording: true })
    expect(zhSources.scenes.map((scene) => scene.id)).toEqual([
      'scene-intro',
      'scene-feature-1',
      'scene-feature-2',
      'scene-recording',
      'scene-outro',
    ])
    expect(zhSources.scenes[1]).toMatchObject({ sourceRef: 'README.md#L9', sourceFeatureIds: ['feature-1'] })
    const inputDirFiles = readdirSync(join(projectRoot, 'renders', 'github-promo', 'inputs'))
    expect(inputDirFiles).toHaveLength(3)
    expect(inputDirFiles.some((name) => name.includes('recording-1') && name.endsWith('.mp4'))).toBe(true)

    // Media endpoint: full GET, byte range, HEAD, attachment download and invalid range.
    const mediaUrl = `${base}/api/paipiange.openmontage.github.promo.render.media?id=${projectId}`
    const mediaFull = await originalFetch(mediaUrl, { headers: { 'x-harness-auth': 'ok' } })
    expect(mediaFull.status).toBe(200)
    expect(mediaFull.headers.get('content-type')).toBe('video/mp4')
    expect(mediaFull.headers.get('accept-ranges')).toBe('bytes')
    expect(Number(mediaFull.headers.get('content-length'))).toBe(zhOutput!.sizeBytes)
    const mediaBytes = Buffer.from(await mediaFull.arrayBuffer())
    expect(mediaBytes.byteLength).toBe(zhOutput!.sizeBytes)
    expect(sha256(mediaBytes)).toBe(zhOutput!.sha256)

    const ranged = await originalFetch(mediaUrl, {
      headers: { 'x-harness-auth': 'ok', Range: 'bytes=0-99' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe(`bytes 0-99/${zhOutput!.sizeBytes}`)
    expect(Number(ranged.headers.get('content-length'))).toBe(100)
    expect(Buffer.from(await ranged.arrayBuffer())).toEqual(zhVideoBytes.subarray(0, 100))

    const head = await originalFetch(mediaUrl, { method: 'HEAD', headers: { 'x-harness-auth': 'ok' } })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('video/mp4')
    expect(head.headers.get('accept-ranges')).toBe('bytes')
    expect(Number(head.headers.get('content-length'))).toBe(zhOutput!.sizeBytes)
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await originalFetch(`${mediaUrl}&download=1`, { headers: { 'x-harness-auth': 'ok' } })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toBe('attachment; filename="github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4"')
    expect(sha256(Buffer.from(await download.arrayBuffer()))).toBe(zhOutput!.sha256)

    const badRange = await originalFetch(mediaUrl, {
      headers: { 'x-harness-auth': 'ok', Range: 'bytes=999999999-' },
    })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-type')).toContain('application/json')
    expect(await badRange.json()).toMatchObject({ totalBytes: zhOutput!.sizeBytes })

    const detailAfterZh = await api<OpenMontageGithubPromoImportDetail>(base, `.openmontage.github.promo.import?id=${projectId}`)
    expect(detailAfterZh.status).toBe(200)
    expect(detailAfterZh.data.render).toMatchObject({
      aspectRatio: '16:9',
      subtitleLanguage: 'zh-CN',
      status: 'succeeded',
      output: { sha256: zhOutput!.sha256, path: 'renders/github-promo/promo-16x9-zh-CN.mp4' },
    })

    const zhReplay = await api<RenderOpenMontageGithubPromoResult>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(zhBody),
    })
    expect(zhReplay.status).toBe(200)
    expect((zhReplay.data as unknown as { duplicate?: boolean }).duplicate).toBe(true)
    expect(zhReplay.data.render.output?.sha256).toBe(zhOutput!.sha256)
    const conflictRender = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ ...zhBody, aspectRatio: '9:16' }),
    })
    expect(conflictRender.status).toBe(409)
    expect(conflictRender.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const bilingual = await api<RenderOpenMontageGithubPromoResult>(base, `.openmontage.github.promo.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'github-promo-render-e2e-bilingual-9x16',
        aspectRatio: '9:16',
        subtitleLanguage: 'bilingual',
        approvePlan: true,
      }),
    })
    expect(bilingual.status).toBe(200)
    expect(bilingual.data).toMatchObject({
      projectId,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      aiSimulatedUiUsed: false,
    })
    const bilingualOutput = bilingual.data.render.output
    expect(bilingualOutput).not.toBeNull()
    expect(bilingualOutput).toMatchObject({
      path: 'renders/github-promo/promo-9x16-bilingual.mp4',
      fileName: 'github-promo-gongzuotai-0.5.3-9x16-bilingual.mp4',
      aspectRatio: '9:16',
      subtitleLanguage: 'bilingual',
      width: 720,
      height: 1280,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sceneCount: 5,
      featureCount: 2,
      projectVersion: '0.5.3',
      license: 'MIT',
      visualCount: 3,
      screenshotCount: 2,
      recordingCount: 1,
      realVisualsOnly: true,
      aiSimulatedUiUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/github-promo/promo-9x16-bilingual.sources.json',
    })
    expect(bilingualOutput!.durationSeconds).toBeGreaterThan(15.5)
    expect(bilingualOutput!.durationSeconds).toBeLessThan(17)
    const bilingualAss = readFileSync(join(projectRoot, 'renders', 'github-promo', 'promo-9x16-bilingual.ass'), 'utf8')
    expect(bilingualAss).toContain('PlayResX: 720')
    expect(bilingualAss).toContain('PlayResY: 1280')
    expect(bilingualAss).toContain('Style: En')
    const eventsSection = bilingualAss.slice(bilingualAss.indexOf('[Events]'))
    expect(eventsSection).toMatch(/Default,,0,0,0,,\{\\fad/)
    expect(eventsSection).toMatch(/En,,0,0,\d+,,\{\\fad/)
    expect(bilingualAss).toContain('文章工坊：支持多模板创作')
    expect(bilingualAss).toContain('Article studio: multi-template writing')
    expect(bilingualAss).toContain('核心功能 1')
    const bilingualSources = JSON.parse(
      readFileSync(join(projectRoot, 'renders', 'github-promo', 'promo-9x16-bilingual.sources.json'), 'utf8'),
    ) as { output: { width: number; height: number; aspectRatio: string; subtitleLanguage: string }; declarations: { paidCalls: boolean } }
    expect(bilingualSources.output).toMatchObject({ width: 720, height: 1280, aspectRatio: '9:16', subtitleLanguage: 'bilingual' })
    expect(bilingualSources.declarations.paidCalls).toBe(false)
    const bilingualMedia = await originalFetch(mediaUrl, { headers: { 'x-harness-auth': 'ok' } })
    expect(bilingualMedia.status).toBe(200)
    expect(sha256(Buffer.from(await bilingualMedia.arrayBuffer()))).toBe(bilingualOutput!.sha256)

    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const renderRow = storage.db.prepare(
        'SELECT state_json, output_json FROM video_project_github_promo_renders WHERE project_id = ?',
      ).get(projectId) as { state_json: string; output_json: string }
      const state = JSON.parse(renderRow.state_json) as { status: string; aspectRatio: string; subtitleLanguage: string; paidCalls: boolean }
      expect(state).toMatchObject({
        status: 'succeeded',
        aspectRatio: '9:16',
        subtitleLanguage: 'bilingual',
        paidCalls: false,
      })
      const storedOutput = JSON.parse(renderRow.output_json) as { sha256: string; path: string }
      expect(storedOutput).toMatchObject({ sha256: bilingualOutput!.sha256, path: 'renders/github-promo/promo-9x16-bilingual.mp4' })
      const renderedEvents = storage.db.prepare(
        "SELECT payload_json FROM video_project_events WHERE project_id = ? AND event_type = 'github.promo.rendered' ORDER BY seq",
      ).all(projectId) as Array<{ payload_json: string }>
      expect(renderedEvents).toHaveLength(2)
      const firstRenderEvent = JSON.parse(renderedEvents[0].payload_json) as Record<string, unknown>
      expect(firstRenderEvent).toMatchObject({
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
        status: 'succeeded',
        outputSha256: zhOutput!.sha256,
        projectVersion: '0.5.3',
        license: 'MIT',
        visualCount: 3,
        screenshotCount: 2,
        recordingCount: 1,
        realVisualsOnly: true,
        aiSimulatedUiUsed: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      })
      const secondRenderEvent = JSON.parse(renderedEvents[1].payload_json) as Record<string, unknown>
      expect(secondRenderEvent).toMatchObject({
        aspectRatio: '9:16',
        subtitleLanguage: 'bilingual',
        status: 'succeeded',
        outputSha256: bilingualOutput!.sha256,
        paidCalls: false,
        aiSimulatedUiUsed: false,
      })
      const costCount = storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_costs WHERE project_id = ?').get(projectId) as { count: number }
      expect(costCount.count).toBe(0)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }

    // Chinese-only project: unapproved/bilingual variant must be blocked with missing scene ids; deleted real asset blocks rendering.
    const zhOnlyImport = await importFixtureProject(base, {
      screenshots: [shot1],
      recording: null,
      readme: ZH_README_SINGLE,
      clientRequestId: 'github-promo-render-e2e-zh-only',
      title: '仅中文功能宣传片',
      newVersion: true,
    })
    const zhOnlyId = zhOnlyImport.project.id
    expect(zhOnlyImport.extraction.languages).toMatchObject({
      zh: { available: true, missingSceneIds: [] },
      en: { available: false, missingSceneIds: ['scene-feature-1'] },
      bilingual: { available: false, missingSceneIds: ['scene-feature-1'] },
    })
    const unavailable = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${zhOnlyId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'github-promo-render-e2e-en-unavailable',
        aspectRatio: '16:9',
        subtitleLanguage: 'en-US',
        approvePlan: true,
      }),
    })
    expect(unavailable.status).toBe(409)
    expect(unavailable.data.code).toBe('GITHUB_PROMO_VARIANT_UNAVAILABLE')
    expect(unavailable.data.details).toMatchObject({
      subtitleLanguage: 'en-US',
      missingSceneIds: ['scene-feature-1'],
    })

    const deleted = await api<{ ok: boolean }>(base, `.asset.delete?id=${shot1.id}`, { method: 'POST' })
    expect(deleted.status).toBe(200)
    const missingVisual = await api<ErrorResponse>(base, `.openmontage.github.promo.render?id=${zhOnlyId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'github-promo-render-e2e-visual-missing',
        aspectRatio: '16:9',
        subtitleLanguage: 'zh-CN',
        approvePlan: true,
      }),
    })
    expect(missingVisual.status).toBe(409)
    expect(missingVisual.data.code).toBe('GITHUB_PROMO_VISUAL_MISSING')
    expect(missingVisual.data.details).toMatchObject({ missing: ['home.jpg'], changed: [] })
    const zhOnlyDetail = await api<OpenMontageGithubPromoImportDetail>(base, `.openmontage.github.promo.import?id=${zhOnlyId}`)
    expect(zhOnlyDetail.status).toBe(200)
    expect(zhOnlyDetail.data.render).toBeNull()
    expect(zhOnlyDetail.data.sourceReference.missingAssetRefs).toEqual(['screenshot-1'])

    expect(externalCalls).toEqual([])
  }, 240_000)
})
