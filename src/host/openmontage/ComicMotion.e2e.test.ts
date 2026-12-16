import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ComicProjectRecord,
  ComicProjectSettings,
  ComicStoryboard,
  ComicStyleDefinition,
} from '../../shared/comic/types'
import { apply } from '../index'
import { AssetRepository } from '../storage/assetRepository'
import { ComicRepository } from '../storage/comicRepository'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetToolError, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { ComicMotionRenderer } from './ComicMotionRenderer'
import { buildComicVideoImport } from './ComicVideoImport'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const hasFfmpeg = (() => {
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
const realPlatform = process.platform === 'win32' && hasFfmpeg

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-comic-motion-${prefix}-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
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

function wavSilence(seconds = 0.35): { data: Buffer; durationSeconds: number } {
  const sampleRate = 16000
  const channels = 1
  const bitsPerSample = 16
  const frames = Math.round(sampleRate * seconds)
  const dataBytes = frames * channels * (bitsPerSample / 8)
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28)
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32)
  buf.writeUInt16LE(bitsPerSample, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  return { data: buf, durationSeconds: frames / sampleRate }
}

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于动态漫画测试 fixture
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

const settings: ComicProjectSettings = {
  pageCount: 2,
  resolvedPageCount: 2,
  aspectRatio: '3:4',
  rewriteMode: 'faithful',
  dialogue: true,
  textPlacement: 'bottom',
  generateCopywriting: false,
  generateCover: false,
  characterMode: 'auto',
  platform: 'xiaohongshu',
  engine: 'online',
}

const style: ComicStyleDefinition = {
  id: 'warm-window',
  schemaVersion: 1,
  name: '暖窗手绘',
  description: '虚构画风：暖棕线条与柔和窗光。',
  category: '治愈',
  isBuiltin: true,
  colors: '暖棕、米白',
  lines: '细线描边',
  characterProportion: '三头身',
  referenceImages: [],
  prompts: { positive: '暖棕色手绘漫画，清晰中文对白', negative: '低清晰度' },
  defaults: { pageCount: 2, aspectRatio: '3:4', language: 'zh-CN', dialogue: true, characterConsistency: true, textPlacement: 'bottom' },
}

const storyboard: ComicStoryboard = {
  title: '虚构漫画：雨夜小摊',
  description: '虚构故事：雨中的小摊与一碗热汤。',
  tags: ['虚构', '治愈'],
  characters: [
    { id: 'c1', name: '阿青', description: '虚构角色：穿青色围裙的摊主', referenceAssetIds: [] },
    { id: 'c2', name: '小满', description: '虚构角色：撑黄色雨伞的客人', referenceAssetIds: [] },
  ],
  pages: [
    {
      index: 1,
      scene: '雨夜街角的小摊',
      caption: '雨点落在棚布上。',
      dialogues: [
        { speakerId: 'c1', text: '热汤出锅了。' },
        { speakerId: 'c2', text: '正好赶上。' },
      ],
      imagePrompt: '',
      negativePrompt: '',
      characterIds: ['c1', 'c2'],
    },
    {
      index: 2,
      scene: '摊前递出热汤',
      caption: '',
      dialogues: [{ speakerId: 'c1', text: '小心烫。' }],
      imagePrompt: '',
      negativePrompt: '',
      characterIds: ['c1'],
    },
  ],
}

async function seedComic(dataRoot: string): Promise<{ dataRoot: string; comicProjectId: string; version: number }> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const assets = new AssetRepository(storage.db, storage.paths)
    const panel1 = assets.save({ kind: 'image', name: '第1页成图.png', mimeType: 'image/png', data: makePng(64, 96, [150, 90, 60]), tags: ['synthetic'] })
    const panel2 = assets.save({ kind: 'image', name: '第2页成图.png', mimeType: 'image/png', data: makePng(64, 96, [80, 110, 130]), tags: ['synthetic'] })
    const comics = new ComicRepository(storage.db)
    const created = comics.createProject({
      title: storyboard.title,
      description: storyboard.description,
      tags: storyboard.tags,
      sourceBlocks: [{ id: 'b1', type: 'text', order: 1, text: '虚构故事原文' }],
      settings,
      styleSnapshot: style,
      storyboard,
    })
    comics.syncPanelsFromStoryboard(created.id, storyboard, 'bottom')
    comics.updatePanel(created.id, 1, { rawAssetId: panel1.id, composedAssetId: panel1.id, status: 'completed' })
    comics.updatePanel(created.id, 2, { rawAssetId: panel2.id, composedAssetId: panel2.id, status: 'completed' })
    const updated = comics.updateProject(created.id, { status: 'completed', stage: 'completed' })
    if (!updated) throw new Error('failed to seed comic project')
    return { dataRoot, comicProjectId: updated.id, version: updated.version }
  } finally {
    storage.close()
  }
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

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await fetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', 'Content-Type': 'application/json', ...init.headers },
  })
  return { status: response.status, data: await response.json() as T }
}

const syntheticProbe = {
  async probe() {
    return {
      source: 'provided' as const,
      generatedAt: '2026-12-16T00:00:00.000Z',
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

interface ComicImportResponse {
  duplicate: boolean
  paidCalls: boolean
  project: {
    id: string
    status: string
    revision: number
    sourceType?: string
    sourceId?: string
    sourceRevision?: number
    settings: { aspectRatio?: string; durationSec?: number }
  }
  snapshot: { stages: unknown[]; artifacts: unknown[]; costs: unknown[]; runs: unknown[]; approvals: unknown[] }
  import: { importVersion: number; snapshotHash: string; sourceType: string; sourceId: string; sourceRevision: number; warnings: string[] }
  extraction: {
    version: string
    comicTitle: string
    pageCount: number
    dialogueCount: number
    shots: Array<{ id: string; dialogues: Array<{ speakerId: string; speakerName: string; text: string }> }>
    paidCalls: boolean
  }
}

interface ComicMotionResponse {
  error?: string
  code?: string
  projectId?: string
  paidCalls?: boolean
  remoteCalls?: number
  networkUsed?: boolean
  duplicate?: boolean
  motion?: {
    mode: string
    status: string
    paidCalls: boolean
    networkUsed: boolean
    remoteCalls: number
    succeededShots: number
    failedShots: number
    warnings: string[]
    shots: Array<{ shotId: string; status: string; provider: string | null; attempts: Array<{ attempt: number; status: string; error: string | null }> }>
    output: null | {
      path: string
      fileName: string
      mimeType: string
      sizeBytes: number
      sha256: string
      durationSeconds: number
      width: number
      height: number
      fps: number
      videoCodec: string
      audioCodec: string
      hasAudio: boolean
      shotCount: number
    }
  }
}

describe('ComicMotionRenderer', () => {
  const canRun = realPlatform

  it.skipIf(!canRun)('imports a real comic draft, renders a two-shot local static motion video with real ffmpeg/SAPI and serves range media', async () => {
    const dataRoot = makeTempRoot('api')
    writeDemoEngineRepo(dataRoot)
    const seeded = await seedComic(dataRoot)
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: syntheticProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const importBody = {
      clientRequestId: 'comic-import-e2e-first',
      comicProjectId: seeded.comicProjectId,
      pipeline: 'demo-pipeline',
      retentionPolicy: 'retain_snapshot',
    }
    const imported = await api<ComicImportResponse>(base, '.openmontage.comic.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status).toBe(201)
    expect(imported.data.duplicate).toBe(false)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.extraction.paidCalls).toBe(false)
    expect(imported.data.project).toMatchObject({
      status: 'draft',
      revision: 1,
      sourceType: 'comic',
      sourceId: seeded.comicProjectId,
      sourceRevision: seeded.version,
    })
    expect(imported.data.project.settings).toMatchObject({ aspectRatio: '3:4', durationSec: expect.any(Number) })
    expect(imported.data.snapshot).toMatchObject({ stages: [], artifacts: [], costs: [], runs: [], approvals: [] })
    expect(imported.data.extraction).toMatchObject({
      version: '1.0',
      comicTitle: '虚构漫画：雨夜小摊',
      pageCount: 2,
      dialogueCount: 3,
      paidCalls: false,
    })
    expect(imported.data.extraction.shots[0].dialogues).toEqual([
      { speakerId: 'c1', speakerName: '阿青', text: '热汤出锅了。' },
      { speakerId: 'c2', speakerName: '小满', text: '正好赶上。' },
    ])
    const projectId = imported.data.project.id
    const snapshotHash = imported.data.import.snapshotHash
    expect(imported.data.import.sourceType).toBe('comic')

    const replay = await api<ComicImportResponse>(base, '.openmontage.comic.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(projectId)

    const conflict = await api<{ code: string }>(base, '.openmontage.comic.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '另一标题' }),
    })
    expect(conflict.status).toBe(409)

    const duplicateVersion = await api<{ code: string }>(base, '.openmontage.comic.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'comic-import-e2e-duplicate' }),
    })
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')

    const explicitVersion = await api<ComicImportResponse>(base, '.openmontage.comic.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'comic-import-e2e-new-version', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.import.importVersion).toBe(2)
    expect(explicitVersion.data.import.snapshotHash).toBe(snapshotHash)

    const detail = await api<{
      projectId: string
      paidCalls: boolean
      motion: null
      motionOptions: { staticMotionAvailable: boolean; museAvailable: boolean; museReason: string | null }
      extraction: { shots: unknown[]; characters: Array<{ name: string; referenceState: string }> }
      snapshot: { license: { licenseStatus: string }; assets: Array<{ ref: string }> }
    }>(base, `.openmontage.comic.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.paidCalls).toBe(false)
    expect(detail.data.motion).toBeNull()
    expect(detail.data.motionOptions).toMatchObject({ staticMotionAvailable: true, museAvailable: false })
    expect(detail.data.motionOptions.museReason).toContain('未检测到已启用视频能力的 Muse2API 后端')
    expect(detail.data.extraction.shots).toHaveLength(2)
    expect(detail.data.extraction.characters.map((c) => c.name)).toEqual(['阿青', '小满'])
    expect(detail.data.snapshot.license.licenseStatus).toBe('not_declared')
    expect(detail.data.snapshot.assets.map((a) => a.ref)).toEqual(['panel-1', 'panel-2'])

    const notRendered = await api<{ code: string }>(base, `.openmontage.comic.motion?id=${projectId}`)
    expect(notRendered.status).toBe(404)
    expect(notRendered.data.code).toBe('COMIC_MOTION_STATE_NOT_FOUND')

    const unapproved = await api<{ code: string }>(base, `.openmontage.comic.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'comic-motion-unapproved', mode: 'static_motion', approvePlan: false }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('COMIC_MOTION_PLAN_NOT_APPROVED')

    const noConsent = await api<{ code: string }>(base, `.openmontage.comic.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'comic-motion-no-consent', mode: 'muse_image_to_video', approvePlan: true, allowRemoteAssets: false }),
    })
    expect(noConsent.status).toBe(409)
    expect(noConsent.data.code).toBe('COMIC_REMOTE_ASSET_CONSENT_REQUIRED')

    const noMuse = await api<{ code: string }>(base, `.openmontage.comic.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'comic-motion-no-muse', mode: 'muse_image_to_video', approvePlan: true, allowRemoteAssets: true }),
    })
    expect(noMuse.status).toBe(503)
    expect(noMuse.data.code).toBe('COMIC_MUSE_UNAVAILABLE')

    const motionBody = {
      clientRequestId: 'comic-motion-static-first',
      mode: 'static_motion',
      approvePlan: true,
      maxRetries: 1,
    }
    const rendered = await api<ComicMotionResponse>(base, `.openmontage.comic.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(motionBody),
    })
    expect(rendered.status).toBe(200)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    const motion = rendered.data.motion!
    expect(motion).toMatchObject({
      mode: 'static_motion',
      status: 'succeeded',
      paidCalls: false,
      networkUsed: false,
      remoteCalls: 0,
      succeededShots: 2,
      failedShots: 0,
    })
    expect(motion.shots.map((shot) => [shot.status, shot.provider, shot.attempts.length])).toEqual([
      ['succeeded', 'local-static-motion', 1],
      ['succeeded', 'local-static-motion', 1],
    ])
    const output = motion.output!
    expect(output).toMatchObject({
      fileName: 'dynamic-comic.mp4',
      mimeType: 'video/mp4',
      width: 720,
      height: 960,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      shotCount: 2,
    })
    expect(output.sizeBytes).toBeGreaterThan(10_000)
    expect(output.durationSeconds).toBeGreaterThan(2.5)
    expect(output.sha256).toMatch(/^[a-f0-9]{64}$/)

    const motionReplay = await api<ComicMotionResponse>(base, `.openmontage.comic.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(motionBody),
    })
    expect(motionReplay.status).toBe(200)
    expect(motionReplay.data.duplicate).toBe(true)

    const storedMotion = await api<ComicMotionResponse>(base, `.openmontage.comic.motion?id=${projectId}`)
    expect(storedMotion.status).toBe(200)
    expect(storedMotion.data.motion?.status).toBe('succeeded')

    const okProject = await api<{ project: { id: string; status: string; revision: number }; stages: unknown[]; costs: unknown[] }>(base, `.openmontage.project?id=${projectId}`)
    expect(okProject.status).toBe(200)
    expect(okProject.data.project).toMatchObject({ id: projectId, status: 'draft', revision: 1 })
    expect(okProject.data.stages).toEqual([])
    expect(okProject.data.costs).toEqual([])

    const mediaPath = `.openmontage.comic.motion.media?id=${projectId}`
    const full = await fetch(`${base}/api/paipiange${mediaPath}`, { headers: { 'x-harness-auth': 'ok' } })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.headers.get('cache-control')).toBe('no-store')
    expect(full.headers.get('x-content-type-options')).toBe('nosniff')
    const fullBytes = Buffer.from(await full.arrayBuffer())
    expect(fullBytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
    expect(createHash('sha256').update(fullBytes).digest('hex')).toBe(output.sha256)
    expect(fullBytes.length).toBe(output.sizeBytes)

    const ranged = await fetch(`${base}/api/paipiange${mediaPath}`, {
      headers: { 'x-harness-auth': 'ok', Range: 'bytes=0-99' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe(`bytes 0-99/${fullBytes.length}`)
    expect(Buffer.from(await ranged.arrayBuffer()).length).toBe(100)

    const head = await fetch(`${base}/api/paipiange${mediaPath}`, {
      method: 'HEAD',
      headers: { 'x-harness-auth': 'ok' },
    })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(fullBytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await fetch(`${base}/api/paipiange${mediaPath}&download=1`, {
      headers: { 'x-harness-auth': 'ok' },
    })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    expect(download.headers.get('content-disposition')).toContain('dynamic-comic.mp4')

    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const comics = new ComicRepository(storage.db)
      const sourceAfter = comics.getProject(seeded.comicProjectId)
      expect(sourceAfter?.version).toBe(seeded.version)
      expect(sourceAfter?.status).toBe('completed')
      expect(sourceAfter?.panels.every((panel) => panel.status === 'completed')).toBe(true)
      const rows = storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_costs').get() as { count: number }
      expect(rows.count).toBe(0)
    } finally {
      storage.close()
    }
  }, 90_000)

  it.skipIf(!canRun)('supports retryFailedOnly reuse, fatal remote retry stops and synthetic Muse image_to_video mode without paid calls', async () => {
    const dataRoot = makeTempRoot('unit')
    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const repo = new VideoProjectRepository(storage.db)
      const assets = new AssetRepository(storage.db, storage.paths)
      const workspace = createSyntheticWorkspace(dataRoot).workspace
      const panel1 = assets.save({ kind: 'image', name: '第1页成图.png', mimeType: 'image/png', data: makePng(64, 96, [150, 90, 60]), tags: ['synthetic'] })
      const panel2 = assets.save({ kind: 'image', name: '第2页成图.png', mimeType: 'image/png', data: makePng(64, 96, [80, 110, 130]), tags: ['synthetic'] })
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      const bundle = buildComicVideoImport({
        ...seedComicRecord(panel1.id, panel2.id, storage.db),
      }, {
        lookupAsset: (assetId) => {
          const asset = assets.getById(assetId)
          return asset
            ? { id: asset.id, name: asset.name, mimeType: asset.mimeType, contentSha256: asset.contentSha256, sizeBytes: asset.sizeBytes, deleted: asset.deletedAt !== null, private: asset.privateBookId != null }
            : null
        },
      })
      repo.saveProjectComicImport({
        projectId: project.id,
        sourceProjectId: bundle.extraction.sourceProjectId,
        sourceRevision: bundle.extraction.sourceRevision,
        extraction: bundle.extraction,
      })
      const extraction = bundle.extraction

      const makeNarration = (options: { failOnceOnShot2?: boolean } = {}) => {
        let failedShot2 = false
        const runner: AssetToolRunner = {
          id: 'stub-narration',
          async execute(request: AssetToolRequest): Promise<AssetToolResult> {
            if (options.failOnceOnShot2 && !failedShot2 && request.assetId.includes('shot-2')) {
              failedShot2 = true
              throw new Error('虚构临时语音失败')
            }
            const wav = wavSilence(0.35)
            const abs = join(request.projectRoot, ...request.outputPath.split('/'))
            mkdirSync(join(request.projectRoot, 'renders', 'comic-motion', 'audio'), { recursive: true })
            writeFileSync(abs, wav.data)
            return { outputPath: request.outputPath, costUsd: 0, durationSeconds: wav.durationSeconds, provider: 'stub-narration', format: 'wav' }
          },
        }
        return runner
      }

      const staticRenderer = new ComicMotionRenderer({
        repo,
        workspace,
        assets,
        narrationRunner: makeNarration({ failOnceOnShot2: true }),
      })
      const retried = await staticRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'static_motion',
        approved: true,
        allowRemoteAssets: false,
        maxRetries: 1,
        retryFailedOnly: false,
      })
      expect(retried.status).toBe('succeeded')
      expect(retried.paidCalls).toBe(false)
      expect(retried.shots[0].attempts).toHaveLength(1)
      expect(retried.shots[1].attempts.map((a) => a.status)).toEqual(['failed', 'succeeded'])
      expect(retried.shots[1].attempts[0].error).toContain('虚构临时语音失败')
      expect(retried.output?.shotCount).toBe(2)

      await expect(staticRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'static_motion',
        approved: false,
        allowRemoteAssets: false,
        maxRetries: 1,
        retryFailedOnly: false,
      })).rejects.toMatchObject({ code: 'COMIC_MOTION_PLAN_NOT_APPROVED' })
      await expect(staticRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'muse_image_to_video',
        approved: true,
        allowRemoteAssets: true,
        maxRetries: 1,
        retryFailedOnly: false,
      })).rejects.toMatchObject({ code: 'COMIC_MUSE_UNAVAILABLE' })
      await expect(staticRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'muse_image_to_video',
        approved: true,
        allowRemoteAssets: false,
        maxRetries: 1,
        retryFailedOnly: false,
      })).rejects.toMatchObject({ code: 'COMIC_REMOTE_ASSET_CONSENT_REQUIRED' })

      const clipPath = join(dataRoot, 'stub-muse-clip.mp4')
      execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
        '-i', 'testsrc=size=180x240:rate=30:duration=1',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', clipPath,
      ], { stdio: 'ignore' })

      const videoRequests: AssetToolRequest[] = []
      let failShot2 = true
      const makeVideoRunner = (): AssetToolRunner => ({
        id: 'stub-muse-video',
        async execute(request: AssetToolRequest): Promise<AssetToolResult> {
          videoRequests.push(request)
          if (failShot2 && request.assetId.includes('shot-2')) {
            throw new AssetToolError('ASSET_TOOL_FAILED', '虚构远端单镜头失败')
          }
          const abs = join(request.projectRoot, ...request.outputPath.split('/'))
          mkdirSync(join(abs, '..'), { recursive: true })
          writeFileSync(abs, readFileSync(clipPath))
          return { outputPath: request.outputPath, costUsd: 0, durationSeconds: 1, provider: 'muse2api', format: 'mp4', mimeType: 'video/mp4' }
        },
      })
      const museRenderer = new ComicMotionRenderer({
        repo,
        workspace,
        assets,
        narrationRunner: makeNarration(),
        videoRunner: makeVideoRunner(),
        museProvider: 'muse2api',
      })
      expect(museRenderer.getMotionOptions()).toMatchObject({ staticMotionAvailable: true, museAvailable: true, museReason: null })

      const partial = await museRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'muse_image_to_video',
        approved: true,
        allowRemoteAssets: true,
        maxRetries: 0,
        retryFailedOnly: false,
      })
      expect(partial.status).toBe('partial')
      expect(partial.paidCalls).toBe(true)
      expect(partial.networkUsed).toBe(true)
      expect(partial.remoteCalls).toBe(2)
      expect(partial.succeededShots).toBe(1)
      expect(partial.failedShots).toBe(1)
      expect(partial.output).toBeNull()
      expect(videoRequests).toHaveLength(2)
      const firstRequest = videoRequests[0]
      expect(firstRequest).toMatchObject({
        toolName: 'video_selector',
        provider: 'muse2api',
        inputs: {
          operation: 'image_to_video',
          aspect_ratio: '3:4',
          duration: 4,
        },
      })
      expect((firstRequest.inputs.reference_images as string[])[0]).toMatch(/^data:image\/png;base64,/)
      expect(firstRequest.inputs.prompt as string).toContain('雨夜街角的小摊')
      expect(firstRequest.inputs.prompt as string).toContain('阿青')
      expect(firstRequest.inputs.prompt as string).toContain('热汤出锅了。')
      expect(partial.shots[0].provider).toBe('muse2api')
      expect(partial.shots[0].outputPath).toContain('muse')
      expect(partial.shots[1].attempts[0].error).toContain('虚构远端单镜头失败')

      failShot2 = false
      const beforeRetryCalls = videoRequests.length
      const reused = await museRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'muse_image_to_video',
        approved: true,
        allowRemoteAssets: true,
        maxRetries: 1,
        retryFailedOnly: true,
      })
      expect(reused.status).toBe('succeeded')
      expect(reused.succeededShots).toBe(2)
      expect(reused.failedShots).toBe(0)
      expect(reused.warnings.some((line) => line.includes('已复用通过的镜头'))).toBe(true)
      expect(videoRequests.length).toBe(beforeRetryCalls + 1)
      expect(videoRequests[videoRequests.length - 1].assetId).toContain('shot-2')
      expect(reused.shots[0].attempts).toHaveLength(1)
      expect(reused.shots[0].provider).toBe('muse2api')
      expect(reused.remoteCalls).toBe(3)
      expect(reused.output).toMatchObject({ width: 720, height: 960, shotCount: 2, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true })

      let fatalCalls = 0
      const fatalRenderer = new ComicMotionRenderer({
        repo,
        workspace,
        assets,
        narrationRunner: makeNarration(),
        videoRunner: {
          id: 'stub-fatal-video',
          async execute(): Promise<AssetToolResult> {
            fatalCalls += 1
            throw new AssetToolError('ASSET_TOOL_FAILED', '虚构远端状态不确定', false, { billingUncertain: true })
          },
        },
        museProvider: 'muse2api',
      })
      const fatal = await fatalRenderer.render({
        projectId: project.id,
        extraction,
        mode: 'muse_image_to_video',
        approved: true,
        allowRemoteAssets: true,
        maxRetries: 2,
        retryFailedOnly: false,
      })
      expect(fatal.status).toBe('failed')
      expect(fatal.failedShots).toBe(2)
      expect(fatal.remoteCalls).toBe(2)
      expect(fatal.shots[0].attempts).toHaveLength(1)
      expect(fatal.shots[1].attempts).toHaveLength(1)
      expect(fatalCalls).toBe(2)
      expect(fatal.warnings.join('\n')).toContain('已停止自动重试')
    } finally {
      storage.close()
    }
  }, 90_000)
})

function seedComicRecord(panel1: string, panel2: string, db: import('better-sqlite3').Database): ComicProjectRecord {
  const comics = new ComicRepository(db)
  const created = comics.createProject({
    title: storyboard.title,
    description: storyboard.description,
    tags: storyboard.tags,
    sourceBlocks: [{ id: 'b1', type: 'text', order: 1, text: '虚构故事原文' }],
    settings,
    styleSnapshot: style,
    storyboard,
  })
  comics.syncPanelsFromStoryboard(created.id, storyboard, 'bottom')
  comics.updatePanel(created.id, 1, { rawAssetId: panel1, composedAssetId: panel1, status: 'completed' })
  comics.updatePanel(created.id, 2, { rawAssetId: panel2, composedAssetId: panel2, status: 'completed' })
  return comics.updateProject(created.id, { status: 'completed', stage: 'completed' })!
}
