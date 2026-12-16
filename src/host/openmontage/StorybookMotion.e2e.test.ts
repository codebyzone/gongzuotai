import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultStorybookSettings } from '../../shared/storybook/presets'
import { apply } from '../index'
import { AssetRepository } from '../storage/assetRepository'
import { PaipiangeDatabase } from '../storage/database'
import { StorybookRepository } from '../storage/StorybookRepository'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetToolError, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'
import type { OpenMontageStorybookExtraction } from '../../shared/openmontage/storybookImport'
import { StorybookMotionRenderer } from './StorybookMotionRenderer'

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
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-storybook-motion-${prefix}-${randomUUID()}`)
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
description: 合成测试流水线，仅用于动画故事测试 fixture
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

interface SeededStorybook {
  bookId: string
  pageIds: string[]
  assets: { page1: string; page2: string; reference: string; audioZh: string }
  bytes: { page1: Buffer; page2: Buffer; reference: Buffer; audioZh: Buffer }
  sourceState: string
}

async function seedStorybook(dataRoot: string, options: { withTranslations?: boolean; title?: string } = {}): Promise<SeededStorybook> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const books = new StorybookRepository(storage.db)
    const assets = new AssetRepository(storage.db, storage.paths)
    const settings = {
      ...defaultStorybookSettings,
      protagonistName: '小禾',
      description: '虚构故事：小禾在月光花园里找回走失的纸风筝。',
      requestedPages: 4,
      pageLayout: 'portrait-4x5' as const,
    }
    const book = books.createBook(settings)
    const page1Bytes = makePng(80, 100, [160, 110, 70])
    const page2Bytes = makePng(80, 100, [70, 120, 150])
    const referenceBytes = makePng(64, 64, [190, 160, 90])
    const audioZi = wavSilence(0.4)
    const page1 = assets.save({
      kind: 'image', name: '第1页插画.png', mimeType: 'image/png', data: page1Bytes,
      tags: ['synthetic'], privateBookId: book.id, privatePurpose: 'illustration',
    })
    const page2 = assets.save({
      kind: 'image', name: '第2页插画.png', mimeType: 'image/png', data: page2Bytes,
      tags: ['synthetic'], privateBookId: book.id, privatePurpose: 'illustration',
    })
    const reference = assets.save({
      kind: 'image', name: '主角参考图.png', mimeType: 'image/png', data: referenceBytes,
      tags: ['synthetic'], privateBookId: book.id, privatePurpose: 'reference',
    })
    const audioZh = assets.save({
      kind: 'file', name: '第1页中文配音.wav', mimeType: 'audio/wav', data: audioZi.data,
      tags: ['synthetic'], privateBookId: book.id, privatePurpose: 'audio',
    })
    const now = '2026-12-16T08:00:00.000Z'
    const title = options.title ?? '小禾的月光风筝'
    const pageIds = [`${book.id}-page-1`, `${book.id}-page-2`]
    storage.db.prepare(`UPDATE storybooks SET title = ?, story_bible_json = ?, revision = 4,
      plan_revision = 2, confirmed_plan_revision = 2, updated_at = ? WHERE id = ?`).run(
      title,
      JSON.stringify({
        style: '水彩绘本',
        palette: ['月白', '暖金'],
        characters: [{ id: 'hero', name: '小禾', appearance: '虚构角色：戴暖黄围巾的小女孩' }],
        continuityRules: ['主角始终戴暖黄围巾'],
      }),
      now,
      book.id,
    )
    storage.db.prepare(`UPDATE storybook_characters SET description = ?, reference_asset_id = ?,
      reference_version = 1, desired_version = 1, locked_at = ?, updated_at = ? WHERE book_id = ?`).run(
      '虚构角色：戴暖黄围巾的小女孩', reference.id, now, now, book.id,
    )
    const insertPage = storage.db.prepare(`INSERT INTO storybook_pages (
      id, book_id, page_no, page_type, title, body_text, visual_brief, character_ids_json,
      scene, composition, prompt, image_asset_id, image_revision, text_revision,
      desired_image_version, generated_character_version, image_status, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, 'story', ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 'success', NULL, ?, ?)`)
    insertPage.run(pageIds[0], book.id, 1, '月光下的小路', '小禾在月光花园里散步。', '月光下的花园小路', '["hero"]', '月光花园', '中景', '暖色绘本插画', page1.id, now, now)
    insertPage.run(pageIds[1], book.id, 2, '找回纸风筝', '小禾把纸风筝带回了家。', '小禾举着纸风筝', '["hero"]', '花园门口', '全景', '暖色绘本插画', page2.id, now, now)
    if (options.withTranslations !== false) {
      const insertTranslation = storage.db.prepare(`INSERT INTO storybook_page_translations (
        page_id, language, source_text_revision, translated_title, translated_text,
        translation_revision, status, task_id, last_error, updated_at
      ) VALUES (?, 'en-US', 1, ?, ?, 1, 'success', NULL, NULL, ?)`)
      insertTranslation.run(pageIds[0], 'Moonlit Path', 'Xiao He walks in the moonlit garden.', now)
      insertTranslation.run(pageIds[1], 'The Paper Kite Returns', 'Xiao He brings the paper kite home.', now)
    }
    storage.db.prepare(`INSERT INTO storybook_page_audio (
      page_id, language, voice_key, source_text_revision, audio_asset_id, duration_ms,
      status, task_id, last_error, updated_at
    ) VALUES (?, 'zh-CN', 'sapi:zh', 1, ?, 400, 'success', NULL, NULL, ?)`).run(pageIds[0], audioZh.id, now)
    const sourceState = JSON.stringify({
      book: storage.db.prepare('SELECT title, revision, updated_at, deleted_at FROM storybooks WHERE id = ?').get(book.id),
      pages: storage.db.prepare('SELECT id, title, body_text, text_revision, image_asset_id, image_status FROM storybook_pages WHERE book_id = ? ORDER BY page_no').all(book.id),
      translations: storage.db.prepare(`SELECT COUNT(*) AS c FROM storybook_page_translations t JOIN storybook_pages p ON p.id = t.page_id WHERE p.book_id = ?`).get(book.id),
      audio: storage.db.prepare(`SELECT COUNT(*) AS c FROM storybook_page_audio a JOIN storybook_pages p ON p.id = a.page_id WHERE p.book_id = ?`).get(book.id),
      assets: storage.db.prepare('SELECT id, content_sha256, private_purpose FROM assets WHERE private_book_id = ? ORDER BY id').all(book.id),
    })
    return {
      bookId: book.id,
      pageIds,
      assets: { page1: page1.id, page2: page2.id, reference: reference.id, audioZh: audioZh.id },
      bytes: { page1: page1Bytes, page2: page2Bytes, reference: referenceBytes, audioZh: audioZi.data },
      sourceState,
    }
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

interface StorybookImportResponse {
  duplicate: boolean
  paidCalls: boolean
  project: {
    id: string
    status: string
    revision: number
    sourceType?: string
    sourceId?: string
    sourceRevision?: number
    settings: { aspectRatio?: string; durationSec?: number; language?: string; fps?: number }
  }
  snapshot: {
    stages: unknown[]
    artifacts: unknown[]
    costs: unknown[]
    runs: unknown[]
    approvals: unknown[]
    license: { licenseStatus: string; usageNotes?: string }
    assets: Array<{ ref: string; kind: string; assetId: string }>
  }
  import: { importVersion: number; snapshotHash: string; sourceType: string; sourceId: string; sourceRevision: number; warnings: string[]; assetCount: number; license: { licenseStatus: string; usageNotes: string | null } }
  extraction: {
    version: string
    bookTitle: string
    pageCount: number
    characterCount: number
    aspectRatio: string
    paidCalls: boolean
    privateMaterial: { pageImages: number; referenceImages: number; audioAssets: number; policy: string }
    pages: Array<{ id: string; pageNo: number; imageState: string; imageAssetId: string | null; translation: { state: string }; audio: { zh: { state: string } | null; en: { state: string } | null } }>
    languages: { zh: { available: boolean }; en: { available: boolean; missingPages: number[] }; bilingual: { available: boolean } }
    audioSummary: { existingZhPages: number; existingEnPages: number }
  }
}

interface StorybookMotionResponse {
  error?: string
  code?: string
  details?: { variant?: string; missingPages?: number[]; pages?: number[] }
  projectId?: string
  paidCalls?: boolean
  remoteCalls?: number
  networkUsed?: boolean
  privateAssetsExported?: boolean
  duplicate?: boolean
  motion?: {
    mode: string
    variant: string
    status: string
    paidCalls: boolean
    networkUsed: boolean
    remoteCalls: number
    privateAssetsExported: boolean
    succeededPages: number
    failedPages: number
    warnings: string[]
    pages: Array<{
      pageId: string
      pageNo: number
      status: string
      provider: string | null
      inputHash: string
      subtitleLines: number
      narrationSource: string
      durationSec: number | null
      outputPath: string | null
      attempts: Array<{ attempt: number; status: string; error: string | null }>
    }>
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
      pageCount: number
      variant: string
    }
  }
}

async function readSourceStateAsync(dataRoot: string, bookId: string): Promise<string> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    return JSON.stringify({
      book: storage.db.prepare('SELECT title, revision, updated_at, deleted_at FROM storybooks WHERE id = ?').get(bookId),
      pages: storage.db.prepare('SELECT id, title, body_text, text_revision, image_asset_id, image_status FROM storybook_pages WHERE book_id = ? ORDER BY page_no').all(bookId),
      translations: storage.db.prepare(`SELECT COUNT(*) AS c FROM storybook_page_translations t JOIN storybook_pages p ON p.id = t.page_id WHERE p.book_id = ?`).get(bookId),
      audio: storage.db.prepare(`SELECT COUNT(*) AS c FROM storybook_page_audio a JOIN storybook_pages p ON p.id = a.page_id WHERE p.book_id = ?`).get(bookId),
      assets: storage.db.prepare('SELECT id, content_sha256, private_purpose FROM assets WHERE private_book_id = ? ORDER BY id').all(bookId),
    })
  } finally {
    storage.close()
  }
}

describe('StorybookMotionRenderer', () => {
  const canRun = realPlatform

  it.skipIf(!canRun)('imports a real storybook draft with zero paid calls, renders local zh and bilingual videos, keeps source and variants intact, and serves media', async () => {
    const dataRoot = makeTempRoot('local')
    writeDemoEngineRepo(dataRoot)
    const seeded = await seedStorybook(dataRoot)
    const noTranslation = await seedStorybook(dataRoot, { withTranslations: false, title: '没有翻译的童话书' })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: syntheticProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const importBody = {
      clientRequestId: 'storybook-import-e2e-first',
      storybookProjectId: seeded.bookId,
      pipeline: 'demo-pipeline',
      retentionPolicy: 'retain_snapshot',
    }
    const imported = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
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
      sourceType: 'storybook',
      sourceId: seeded.bookId,
      sourceRevision: 4,
    })
    expect(imported.data.project.settings).toMatchObject({ aspectRatio: '4:5', language: 'zh-CN', fps: 30, durationSec: expect.any(Number) })
    expect(imported.data.snapshot).toMatchObject({ stages: [], artifacts: [], costs: [], runs: [], approvals: [] })
    expect(imported.data.import.license.licenseStatus).toBe('not_declared')
    expect(imported.data.import.license.usageNotes).toContain('私有素材')
    expect(imported.data.import.assetCount).toBe(4)
    expect(imported.data.extraction).toMatchObject({
      version: '1.0',
      bookTitle: '小禾的月光风筝',
      pageCount: 2,
      characterCount: 1,
      aspectRatio: '4:5',
      paidCalls: false,
      privateMaterial: { pageImages: 2, referenceImages: 1, audioAssets: 1, policy: 'local_only_by_default' },
      audioSummary: { existingZhPages: 1, existingEnPages: 0 },
    })
    expect(imported.data.extraction.languages.en.available).toBe(true)
    expect(imported.data.extraction.pages.map((page) => [page.pageNo, page.imageState, page.translation.state, page.audio.zh?.state ?? null])).toEqual([
      [1, 'present', 'available', 'available'],
      [2, 'present', 'available', null],
    ])
    const projectId = imported.data.project.id
    const snapshotHash = imported.data.import.snapshotHash
    expect(imported.data.import).toMatchObject({ sourceType: 'storybook', sourceId: seeded.bookId, sourceRevision: 4, importVersion: 1 })

    const replay = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(projectId)

    const conflict = await api<{ code: string }>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '另一标题' }),
    })
    expect(conflict.status).toBe(409)

    const duplicateVersion = await api<{ code: string }>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'storybook-import-e2e-duplicate' }),
    })
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')

    const explicitVersion = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'storybook-import-e2e-new-version', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.import.importVersion).toBe(2)
    expect(explicitVersion.data.import.snapshotHash).toBe(snapshotHash)

    const unknownBook = await api<{ code: string }>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'storybook-import-e2e-missing', storybookProjectId: 'missing-book' }),
    })
    expect(unknownBook.status).toBe(404)
    expect(unknownBook.data.code).toBe('STORYBOOK_PROJECT_NOT_FOUND')

    const detail = await api<{
      projectId: string
      paidCalls: boolean
      motion: null
      motionOptions: { localMotionAvailable: boolean; localMotionReason: string | null; museAvailable: boolean; museReason: string | null }
      extraction: { pages: unknown[]; characters: Array<{ name: string; referenceState: string; referenceRef: string | null }>; privateMaterial: { policy: string } }
      snapshot: { assets: Array<{ ref: string }>; license: { licenseStatus: string; usageNotes: string | null } }
    }>(base, `.openmontage.storybook.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.paidCalls).toBe(false)
    expect(detail.data.motion).toBeNull()
    expect(detail.data.snapshot.license.licenseStatus).toBe('not_declared')
    expect(detail.data.snapshot.license.usageNotes).toContain('私有素材')
    expect(detail.data.snapshot.assets.map((asset) => asset.ref)).toEqual([
      'page-1-image',
      'page-1-audio-zh',
      'page-2-image',
      'character-hero-reference',
    ])
    expect(detail.data.motionOptions).toMatchObject({ localMotionAvailable: true, localMotionReason: null, museAvailable: false })
    expect(detail.data.motionOptions.museReason).toContain('未检测到已启用视频能力的 Muse2API 后端')
    expect(detail.data.extraction.characters).toEqual([
      expect.objectContaining({ name: '小禾', referenceState: 'present', referenceRef: 'character-hero-reference' }),
    ])
    expect(detail.data.extraction.privateMaterial.policy).toBe('local_only_by_default')

    const notRendered = await api<{ code: string }>(base, `.openmontage.storybook.motion?id=${projectId}`)
    expect(notRendered.status).toBe(404)
    expect(notRendered.data.code).toBe('STORYBOOK_MOTION_STATE_NOT_FOUND')

    const unapproved = await api<{ code: string }>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'storybook-motion-unapproved', mode: 'local_page_motion', variant: 'zh-CN', approvePlan: false }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('STORYBOOK_MOTION_PLAN_NOT_APPROVED')

    const noConsent = await api<{ code: string }>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'storybook-motion-no-consent', mode: 'muse_image_to_video', variant: 'zh-CN', approvePlan: true, allowRemoteAssets: false }),
    })
    expect(noConsent.status).toBe(409)
    expect(noConsent.data.code).toBe('STORYBOOK_PRIVATE_ASSET_CONSENT_REQUIRED')

    const noMuse = await api<{ code: string }>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'storybook-motion-no-muse', mode: 'muse_image_to_video', variant: 'zh-CN', approvePlan: true, allowRemoteAssets: true }),
    })
    expect(noMuse.status).toBe(503)
    expect(noMuse.data.code).toBe('STORYBOOK_MUSE_UNAVAILABLE')

    const motionBody = {
      clientRequestId: 'storybook-motion-zh-first',
      mode: 'local_page_motion',
      variant: 'zh-CN',
      approvePlan: true,
      maxRetries: 1,
    }
    const rendered = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(motionBody),
    })
    expect(rendered.status).toBe(200)
    expect(rendered.data).toMatchObject({ projectId, paidCalls: false, remoteCalls: 0, networkUsed: false, privateAssetsExported: false })
    const zhMotion = rendered.data.motion!
    expect(zhMotion).toMatchObject({
      mode: 'local_page_motion',
      variant: 'zh-CN',
      status: 'succeeded',
      paidCalls: false,
      networkUsed: false,
      remoteCalls: 0,
      privateAssetsExported: false,
      succeededPages: 2,
      failedPages: 0,
    })
    expect(zhMotion.pages.map((page) => [page.status, page.provider, page.attempts.length, page.narrationSource, page.subtitleLines])).toEqual([
      ['succeeded', 'local-page-motion', 1, 'existing-audio', 1],
      ['succeeded', 'local-page-motion', 1, 'local-synthesis', 1],
    ])
    const zhOutput = zhMotion.output!
    expect(zhOutput).toMatchObject({
      path: 'renders/storybook-motion/story-zh-CN.mp4',
      fileName: 'animated-storybook-zh-CN.mp4',
      mimeType: 'video/mp4',
      width: 720,
      height: 900,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      pageCount: 2,
      variant: 'zh-CN',
    })
    expect(zhOutput.sizeBytes).toBeGreaterThan(10_000)
    expect(zhOutput.durationSeconds).toBeGreaterThan(2.5)
    expect(zhOutput.sha256).toMatch(/^[a-f0-9]{64}$/)

    // Existing zh audio was copied and preferred for page 1 instead of local synthesis.
    const zhProjectRoot = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    const zhAudioDir = join(zhProjectRoot, 'renders', 'storybook-motion', 'audio')
    const zhAudioFiles = execFileSync('cmd', ['/c', 'dir', '/b', zhAudioDir], { encoding: 'utf8' }).trim().split(/\r?\n/)
    const existingAudioFile = zhAudioFiles.find((name) => name.includes('page-1') && name.endsWith('-existing.wav'))
    expect(existingAudioFile).toBeTruthy()
    expect(readFileSync(join(zhAudioDir, existingAudioFile!))).toEqual(seeded.bytes.audioZh)

    const motionReplay = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(motionBody),
    })
    expect(motionReplay.status).toBe(200)
    expect(motionReplay.data.duplicate).toBe(true)

    const storedMotion = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`)
    expect(storedMotion.status).toBe(200)
    expect(storedMotion.data.motion?.status).toBe('succeeded')
    expect(storedMotion.data.motion?.variant).toBe('zh-CN')

    const okProject = await api<{ project: { id: string; status: string; revision: number }; stages: unknown[]; costs: unknown[] }>(base, `.openmontage.project?id=${projectId}`)
    expect(okProject.status).toBe(200)
    expect(okProject.data.project).toMatchObject({ id: projectId, status: 'draft', revision: 1 })
    expect(okProject.data.stages).toEqual([])
    expect(okProject.data.costs).toEqual([])

    const mediaPath = `.openmontage.storybook.motion.media?id=${projectId}`
    const full = await fetch(`${base}/api/paipiange${mediaPath}`, { headers: { 'x-harness-auth': 'ok' } })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.headers.get('cache-control')).toBe('no-store')
    expect(full.headers.get('x-content-type-options')).toBe('nosniff')
    const fullBytes = Buffer.from(await full.arrayBuffer())
    expect(fullBytes.subarray(4, 8).toString('ascii')).toBe('ftyp')
    expect(createHash('sha256').update(fullBytes).digest('hex')).toBe(zhOutput.sha256)
    expect(fullBytes.length).toBe(zhOutput.sizeBytes)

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
    expect(download.headers.get('content-disposition')).toContain('animated-storybook-zh-CN.mp4')

    // Bilingual render produces its own file and never overwrites the zh output or the source storybook.
    const bilingual = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-bilingual',
        mode: 'local_page_motion',
        variant: 'bilingual',
        approvePlan: true,
        maxRetries: 0,
      }),
    })
    expect(bilingual.status).toBe(200)
    expect(bilingual.data.motion).toMatchObject({
      variant: 'bilingual',
      status: 'succeeded',
      succeededPages: 2,
      paidCalls: false,
      networkUsed: false,
      remoteCalls: 0,
      privateAssetsExported: false,
    })
    expect(bilingual.data.motion!.pages.map((page) => [page.narrationSource, page.subtitleLines])).toEqual([
      ['mixed', 2],
      ['local-synthesis', 2],
    ])
    const bilingualOutput = bilingual.data.motion!.output!
    expect(bilingualOutput).toMatchObject({
      path: 'renders/storybook-motion/story-bilingual.mp4',
      fileName: 'animated-storybook-bilingual.mp4',
      variant: 'bilingual',
      width: 720,
      height: 900,
      hasAudio: true,
    })
    const zhFinalAbs = join(zhProjectRoot, 'renders', 'storybook-motion', 'story-zh-CN.mp4')
    expect(readFileSync(zhFinalAbs).length).toBe(zhOutput.sizeBytes)
    expect(createHash('sha256').update(readFileSync(zhFinalAbs)).digest('hex')).toBe(zhOutput.sha256)
    const bilingualAbs = join(zhProjectRoot, 'renders', 'storybook-motion', 'story-bilingual.mp4')
    expect(bilingualAbs).not.toBe(zhFinalAbs)
    expect(createHash('sha256').update(readFileSync(bilingualAbs)).digest('hex')).toBe(bilingualOutput.sha256)
    expect(existsSync(zhFinalAbs)).toBe(true)

    // Source storybook and its private assets are untouched after imports and renders.
    expect(await readSourceStateAsync(dataRoot, seeded.bookId)).toBe(seeded.sourceState)

    // A storybook without translations rejects the en-US/bilingual variant with an explicit error.
    const importedNoEn = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-import-e2e-no-en',
        storybookProjectId: noTranslation.bookId,
        pipeline: 'demo-pipeline',
        retentionPolicy: 'retain_snapshot',
      }),
    })
    expect(importedNoEn.status).toBe(201)
    expect(importedNoEn.data.extraction.languages.en.available).toBe(false)
    const noEnProjectId = importedNoEn.data.project.id
    const variantUnavailable = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${noEnProjectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-no-en',
        mode: 'local_page_motion',
        variant: 'en-US',
        approvePlan: true,
        maxRetries: 0,
      }),
    })
    expect(variantUnavailable.status).toBe(409)
    expect(variantUnavailable.data.code).toBe('STORYBOOK_MOTION_VARIANT_UNAVAILABLE')
    expect(variantUnavailable.data.details).toMatchObject({ variant: 'en-US', missingPages: [1, 2] })

    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const costs = storage.db.prepare('SELECT COUNT(*) AS c FROM video_project_costs WHERE project_id = ?').get(projectId) as { c: number }
      expect(costs.c).toBe(0)
      const events = storage.db.prepare(`SELECT COUNT(*) AS c FROM video_project_events WHERE project_id = ? AND event_type = 'storybook.motion.rendered'`).get(projectId) as { c: number }
      expect(events.c).toBe(2)
      const motionRows = storage.db.prepare('SELECT * FROM video_project_storybook_motions WHERE project_id = ?').get(projectId) as { state_json: string; output_json: string }
      expect(JSON.parse(motionRows.state_json).variant).toBe('bilingual')
      expect(JSON.parse(motionRows.output_json).fileName).toBe('animated-storybook-bilingual.mp4')
      const importRows = storage.db.prepare('SELECT COUNT(*) AS c FROM video_project_storybook_imports WHERE source_project_id = ?').get(seeded.bookId) as { c: number }
      expect(importRows.c).toBe(2)
      const fk = storage.db.prepare('PRAGMA foreign_key_check').all()
      expect(fk).toEqual([])
    } finally {
      storage.close()
    }
  }, 180_000)

  it.skipIf(!canRun)('rejects unauthorized remote export without calling the video runner, then sends only authorized page images to Muse', async () => {
    const dataRoot = makeTempRoot('muse')
    writeDemoEngineRepo(dataRoot)
    const seeded = await seedStorybook(dataRoot)
    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    cleanups.push(() => storage.close())
    const workspace = createSyntheticWorkspace(dataRoot).workspace
    const calls: AssetToolRequest[] = []
    const videoRunner: AssetToolRunner = {
      id: 'muse-test-runner',
      async execute(request): Promise<AssetToolResult> {
        calls.push(request)
        const abs = join(request.projectRoot, request.outputPath)
        mkdirSync(dirname(abs), { recursive: true })
        execFileSync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x2f8f6f:s=720x900:d=1:r=30',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', abs,
        ], { stdio: 'ignore' })
        return { outputPath: request.outputPath, costUsd: 0, durationSeconds: 1, provider: 'muse-test-provider' }
      },
    }
    const renderer = new StorybookMotionRenderer({
      repo: new VideoProjectRepository(storage.db),
      workspace,
      assets: new AssetRepository(storage.db, storage.paths),
      videoRunner,
      museProvider: 'muse-test-provider',
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageStorybookMotion: renderer,
      openmontageCapabilityProbe: syntheticProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const imported = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-import-e2e-muse',
        storybookProjectId: seeded.bookId,
        pipeline: 'demo-pipeline',
        retentionPolicy: 'retain_snapshot',
      }),
    })
    expect(imported.status).toBe(201)
    const projectId = imported.data.project.id
    const detail = await api<{ motionOptions: { museAvailable: boolean; museReason: string | null } }>(base, `.openmontage.storybook.import?id=${projectId}`)
    expect(detail.data.motionOptions).toEqual({
      localMotionAvailable: true,
      localMotionReason: null,
      museAvailable: true,
      museReason: null,
    })

    const rejected = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-muse-unauthorized',
        mode: 'muse_image_to_video',
        variant: 'zh-CN',
        approvePlan: true,
        allowRemoteAssets: false,
        maxRetries: 2,
      }),
    })
    expect(rejected.status).toBe(409)
    expect(rejected.data.code).toBe('STORYBOOK_PRIVATE_ASSET_CONSENT_REQUIRED')
    expect(calls).toHaveLength(0)

    const rendered = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-muse-authorized',
        mode: 'muse_image_to_video',
        variant: 'zh-CN',
        approvePlan: true,
        allowRemoteAssets: true,
        maxRetries: 1,
      }),
    })
    expect(rendered.status).toBe(200)
    expect(rendered.data).toMatchObject({
      paidCalls: true,
      remoteCalls: 2,
      networkUsed: true,
      privateAssetsExported: true,
    })
    const motion = rendered.data.motion!
    expect(motion).toMatchObject({
      mode: 'muse_image_to_video',
      variant: 'zh-CN',
      status: 'succeeded',
      paidCalls: true,
      networkUsed: true,
      remoteCalls: 2,
      privateAssetsExported: true,
      succeededPages: 2,
      failedPages: 0,
    })
    expect(motion.pages.map((page) => [page.status, page.provider, page.attempts.length, page.narrationSource])).toEqual([
      ['succeeded', 'muse-test-provider', 1, 'existing-audio'],
      ['succeeded', 'muse-test-provider', 1, 'local-synthesis'],
    ])
    expect(motion.output).toMatchObject({
      fileName: 'animated-storybook-zh-CN.mp4',
      variant: 'zh-CN',
      width: 720,
      height: 900,
      hasAudio: true,
    })

    expect(calls).toHaveLength(2)
    const referenceBase64 = seeded.bytes.reference.toString('base64')
    const audioBase64 = seeded.bytes.audioZh.toString('base64')
    const pageBase64 = [seeded.bytes.page1.toString('base64'), seeded.bytes.page2.toString('base64')]
    calls.forEach((call, index) => {
      expect(call.toolName).toBe('video_selector')
      expect(call.provider).toBe('muse-test-provider')
      expect(call.inputs.operation).toBe('image_to_video')
      expect(call.inputs.aspect_ratio).toBe('9:16')
      expect(call.inputs.reference_images).toEqual([`data:image/png;base64,${pageBase64[index]}`])
      const serialized = JSON.stringify(call.inputs)
      expect(serialized).not.toContain(referenceBase64)
      expect(serialized).not.toContain(audioBase64)
    })

    const stored = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`)
    expect(stored.data).toMatchObject({ paidCalls: true, remoteCalls: 2, networkUsed: true, privateAssetsExported: true })
    expect(await readSourceStateAsync(dataRoot, seeded.bookId)).toBe(seeded.sourceState)
  }, 180_000)

  it.skipIf(!canRun)('stops remote retries on billing-uncertain errors and supports retrying only failed pages', async () => {
    const dataRoot = makeTempRoot('retry')
    writeDemoEngineRepo(dataRoot)
    const seeded = await seedStorybook(dataRoot)
    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    cleanups.push(() => storage.close())
    const workspace = createSyntheticWorkspace(dataRoot).workspace
    let mode: 'fail-all' | 'fail-once' = 'fail-all'
    let calls = 0
    const videoRunner: AssetToolRunner = {
      id: 'muse-test-runner',
      async execute(request): Promise<AssetToolResult> {
        calls += 1
        if (mode === 'fail-all') {
          throw new AssetToolError('ASSET_TOOL_FAILED', '远端计费状态不确定', true, { billingUncertain: true })
        }
        if (mode === 'fail-once' && calls === 2) {
          throw new Error('第 1 次临时网络中断')
        }
        const abs = join(request.projectRoot, request.outputPath)
        mkdirSync(dirname(abs), { recursive: true })
        execFileSync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x2f8f6f:s=720x900:d=1:r=30',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', abs,
        ], { stdio: 'ignore' })
        return { outputPath: request.outputPath, costUsd: 0, durationSeconds: 1, provider: 'muse-test-provider' }
      },
    }
    const renderer = new StorybookMotionRenderer({
      repo: new VideoProjectRepository(storage.db),
      workspace,
      assets: new AssetRepository(storage.db, storage.paths),
      videoRunner,
      museProvider: 'muse-test-provider',
    })
    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: workspace,
      openmontageStorybookMotion: renderer,
      openmontageCapabilityProbe: syntheticProbe,
    })
    const base = await startHarnessServer(harness.routes)
    const imported = await api<StorybookImportResponse>(base, '.openmontage.storybook.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-import-e2e-retry',
        storybookProjectId: seeded.bookId,
        pipeline: 'demo-pipeline',
        retentionPolicy: 'retain_snapshot',
      }),
    })
    const projectId = imported.data.project.id

    // Billing-uncertain failure must stop automatic retries immediately despite maxRetries: 3.
    const fatal = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-muse-fatal',
        mode: 'muse_image_to_video',
        variant: 'zh-CN',
        approvePlan: true,
        allowRemoteAssets: true,
        maxRetries: 3,
      }),
    })
    expect(fatal.status).toBe(200)
    const fatalMotion = fatal.data.motion!
    expect(fatalMotion.status).toBe('failed')
    expect(fatalMotion.output).toBeNull()
    expect(fatalMotion.succeededPages).toBe(0)
    expect(fatalMotion.failedPages).toBe(2)
    expect(fatalMotion.pages.map((page) => page.attempts.length)).toEqual([1, 1])
    expect(fatalMotion.warnings.join('\n')).toContain('已停止自动重试')
    expect(fatalMotion.paidCalls).toBe(true)
    expect(fatalMotion.remoteCalls).toBe(2)
    expect(fatalMotion.networkUsed).toBe(true)
    expect(fatalMotion.privateAssetsExported).toBe(true)
    expect(calls).toBe(2)

    // First retry: page 1 succeeds, page 2 fails once and is retried once, then succeeds.
    mode = 'fail-once'
    calls = 0
    const firstSuccess = await api<StorybookMotionResponse>(base, `.openmontage.storybook.motion?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'storybook-motion-muse-retry-1',
        mode: 'muse_image_to_video',
        variant: 'zh-CN',
        approvePlan: true,
        allowRemoteAssets: true,
        maxRetries: 1,
      }),
    })
    expect(firstSuccess.status).toBe(200)
    expect(firstSuccess.data.motion).toMatchObject({ status: 'succeeded', succeededPages: 2, failedPages: 0, remoteCalls: 3 })
    expect(calls).toBe(3)
    expect(firstSuccess.data.motion!.pages.map((page) => page.attempts.length)).toEqual([1, 2])

    // Simulate a partial state by rendering with maxRetries 0 while page 2 always fails on its first call.
    mode = 'fail-once'
    calls = 0
    const videoRunnerPartial: AssetToolRunner = {
      id: 'muse-test-runner-partial',
      async execute(request): Promise<AssetToolResult> {
        calls += 1
        if (calls === 2) throw new Error('模拟第 2 页失败')
        const abs = join(request.projectRoot, request.outputPath)
        mkdirSync(dirname(abs), { recursive: true })
        execFileSync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x2f8f6f:s=720x900:d=1:r=30',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', abs,
        ], { stdio: 'ignore' })
        return { outputPath: request.outputPath, costUsd: 0, durationSeconds: 1, provider: 'muse-test-provider' }
      },
    }
    const partialRenderer = new StorybookMotionRenderer({
      repo: new VideoProjectRepository(storage.db),
      workspace,
      assets: new AssetRepository(storage.db, storage.paths),
      videoRunner: videoRunnerPartial,
      museProvider: 'muse-test-provider',
    })
    const partialState = await partialRenderer.render({
      projectId,
      extraction: (await api<{ extraction: OpenMontageStorybookExtraction }>(base, `.openmontage.storybook.import?id=${projectId}`)).data.extraction,
      mode: 'muse_image_to_video',
      variant: 'zh-CN',
      approved: true,
      allowRemoteAssets: true,
      maxRetries: 0,
      retryFailedOnly: false,
    })
    expect(partialState.status).toBe('partial')
    expect(partialState.pages.map((page) => page.status)).toEqual(['succeeded', 'failed'])
    expect(calls).toBe(2)

    // Retry failed only reuses page 1 output and calls Muse only for page 2.
    calls = 0
    let onlyPage2Calls = 0
    const reuseRunner: AssetToolRunner = {
      id: 'muse-test-runner-reuse',
      async execute(request): Promise<AssetToolResult> {
        onlyPage2Calls += 1
        const abs = join(request.projectRoot, request.outputPath)
        mkdirSync(dirname(abs), { recursive: true })
        execFileSync('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', 'color=c=0x2f8f6f:s=720x900:d=1:r=30',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', abs,
        ], { stdio: 'ignore' })
        return { outputPath: request.outputPath, costUsd: 0, durationSeconds: 1, provider: 'muse-test-provider' }
      },
    }
    const reuseRenderer = new StorybookMotionRenderer({
      repo: new VideoProjectRepository(storage.db),
      workspace,
      assets: new AssetRepository(storage.db, storage.paths),
      videoRunner: reuseRunner,
      museProvider: 'muse-test-provider',
    })
    const retried = await reuseRenderer.render({
      projectId,
      extraction: (await api<{ extraction: OpenMontageStorybookExtraction }>(base, `.openmontage.storybook.import?id=${projectId}`)).data.extraction,
      mode: 'muse_image_to_video',
      variant: 'zh-CN',
      approved: true,
      allowRemoteAssets: true,
      maxRetries: 0,
      retryFailedOnly: true,
    })
    expect(onlyPage2Calls).toBe(1)
    expect(retried.status).toBe('succeeded')
    expect(retried.pages.map((page) => page.attempts.length)).toEqual([1, 2])
    expect(retried.warnings.join('\n')).toContain('已复用通过的页面')
    expect(retried.output?.fileName).toBe('animated-storybook-zh-CN.mp4')
  }, 180_000)
})
