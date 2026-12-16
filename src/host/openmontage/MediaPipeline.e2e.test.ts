import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ImportOpenMontageMediaPipelineProjectInput,
  ImportOpenMontageMediaPipelineResult,
  OpenMontageMediaPipelineImportDetail,
  OpenMontageMediaTemplateAvailability,
  RenderOpenMontageMediaPipelineResult,
} from '../../shared/openmontage/mediaPipeline'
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
  const root = join(tmpdir(), `paipiange-om-media-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function makeFixtures(root: string): { video: string; still: string; music: string } {
  const dir = join(root, 'fixtures')
  mkdirSync(dir, { recursive: true })
  const video = join(dir, 'clip.mp4')
  const still = join(dir, 'still.png')
  const music = join(dir, 'bgm.wav')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-movflags', '+faststart', video,
  ])
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0xB07A3C:s=320x180:d=1',
    '-frames:v', '1', still,
  ])
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'pcm_s16le', music,
  ])
  return { video, still, music }
}

const MANIFESTS: Record<string, Record<string, unknown>> = {
  cinematic: {
    name: 'cinematic',
    version: '2.0',
    description: 'Cinematic short film pipeline (test fixture mirroring upstream schema)',
    category: 'video',
    stability: 'beta',
    required_skills: ['pipelines/cinematic/idea-director'],
    compatible_playbooks: {
      recommended: ['flat-motion-graphics'],
      also_works: ['clean-professional', 'minimalist-diagram'],
      custom_allowed: true,
    },
    stages: [
      { name: 'research', tools_available: ['web_search'], checkpoint_required: true },
      {
        name: 'proposal',
        tools_available: [],
        sub_stages: [{ name: 'sample', tools_available: ['tts_selector', 'image_selector', 'video_selector', 'video_compose', 'audio_mixer', 'color_grade'] }],
      },
      { name: 'assets', tools_available: ['frame_sampler', 'scene_detect', 'threejs_world'] },
      {
        name: 'compose',
        required_tools: ['video_compose', 'audio_mixer'],
        optional_tools: ['video_stitch', 'video_trimmer', 'color_grade', 'audio_enhance', 'bgm_montage_lite'],
        tools_available: ['video_compose', 'hyperframes_compose', 'audio_mixer', 'video_stitch', 'video_trimmer', 'color_grade', 'audio_enhance', 'bgm_montage_lite'],
      },
    ],
  },
  hybrid: {
    name: 'hybrid',
    version: '2.0',
    description: 'Hybrid mixed asset pipeline',
    category: 'video',
    stability: 'beta',
    required_skills: ['pipelines/hybrid/director'],
    compatible_playbooks: {
      recommended: ['clean-professional', 'flat-motion-graphics'],
      also_works: ['minimalist-diagram'],
      custom_allowed: true,
    },
    stages: [
      { name: 'research', tools_available: ['web_search', 'transcriber'] },
      {
        name: 'compose',
        required_tools: ['video_compose', 'audio_mixer'],
        optional_tools: ['video_stitch', 'video_trimmer', 'color_grade', 'audio_enhance'],
        tools_available: ['video_compose', 'hyperframes_compose', 'audio_mixer', 'video_stitch', 'video_trimmer', 'color_grade', 'audio_enhance'],
      },
    ],
  },
  'documentary-montage': {
    name: 'documentary-montage',
    version: '1.0',
    description: 'Documentary montage pipeline',
    category: 'video',
    stability: 'beta',
    required_skills: ['pipelines/documentary-montage/director'],
    compatible_playbooks: { custom_allowed: true },
    stages: [
      {
        name: 'assets',
        required_tools: [],
        optional_tools: ['direct_clip_search'],
        tools_available: ['direct_clip_search', 'corpus_builder', 'clip_search', 'music_gen'],
      },
      {
        name: 'compose',
        required_tools: ['video_compose'],
        optional_tools: ['audio_mixer', 'color_grade', 'video_trimmer', 'video_stitch'],
        tools_available: ['video_compose', 'audio_mixer', 'color_grade', 'video_trimmer', 'video_stitch'],
      },
    ],
  },
}

const PIPELINE_SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    stages: { type: 'array', minItems: 1, items: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } },
  },
})

function writeEngineRepo(dataRoot: string, skip?: string): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  for (const [name, manifest] of Object.entries(MANIFESTS)) {
    if (name === skip) continue
    writeFileSync(join(repoDir, 'pipeline_defs', `${name}.yaml`), JSON.stringify(manifest, null, 2), 'utf8')
  }
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), PIPELINE_SCHEMA, 'utf8')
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
    headers: { 'Content-Type': mimeType, 'X-File-Name': encodeURIComponent(fileName) },
    body: new Uint8Array(bytes),
  })
  expect(response.status, await response.clone().text()).toBe(201)
  const data = await response.json() as { asset: { id: string; name: string; mimeType: string; sizeBytes: number } }
  return data.asset
}

async function setupHarness(options: { skipManifest?: string } = {}) {
  const dataRoot = makeTempRoot()
  writeEngineRepo(dataRoot, options.skipManifest)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: syntheticProbe,
  })
  const base = await startHarnessServer(harness.routes)
  return { dataRoot, base }
}

function interceptExternalFetch(base: string): string[] {
  const externalCalls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!url.startsWith(base)) {
      externalCalls.push(url)
      throw new Error(`unexpected external request during media pipeline flow: ${url}`)
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return externalCalls
}

interface ErrorResponse {
  code: string
  error: string
  details?: Record<string, unknown>
}

function projectFile(dataRoot: string, projectId: string, rel: string): string {
  return join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId, ...rel.split('/'))
}

function probeMedia(file: string): { width: number; height: number; duration: number; video: string; audio: string; hasAudio: boolean; hasVideo: boolean } {
  const raw = execFileSync('ffprobe', ['-hide_banner', '-loglevel', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8' })
  const parsed = JSON.parse(raw) as { streams: Array<Record<string, unknown>>; format?: Record<string, unknown> }
  const video = parsed.streams.find((stream) => stream.codec_type === 'video')
  const audio = parsed.streams.find((stream) => stream.codec_type === 'audio')
  return {
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    duration: Number(parsed.format?.duration ?? 0),
    video: String(video?.codec_name ?? ''),
    audio: String(audio?.codec_name ?? ''),
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
  }
}

describe('Media pipeline product walkthrough API E2E (T48)', () => {
  it('exposes real templates, imports, approves and renders all three material templates with real FFmpeg assets', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoBytes = readFileSync(fixtures.video)
    const stillBytes = readFileSync(fixtures.still)
    const musicBytes = readFileSync(fixtures.music)
    const videoAsset = await uploadAsset(base, videoBytes, 'clip.mp4', 'video/mp4')
    const stillAsset = await uploadAsset(base, stillBytes, 'still.png', 'image/png')
    const musicAsset = await uploadAsset(base, musicBytes, 'bgm.wav', 'audio/wav')

    const templates = await api<{ templates: OpenMontageMediaTemplateAvailability[]; paidCalls: boolean; remoteCalls: number; networkUsed: boolean }>(base, '.openmontage.media.templates')
    expect(templates.status).toBe(200)
    expect(templates.data.paidCalls).toBe(false)
    expect(templates.data.remoteCalls).toBe(0)
    expect(templates.data.networkUsed).toBe(false)
    expect(templates.data.templates).toHaveLength(3)
    for (const template of templates.data.templates) {
      expect(template.available, JSON.stringify(template)).toBe(true)
      expect(template.disabledReasons).toEqual([])
      expect(template.manifestName).toBe(template.pipeline)
      expect(template.playbooks).toBeTruthy()
      expect(template.providerOptions.find((option) => option.value === 'local-ffmpeg-assets')?.available).toBe(true)
      expect(template.providerOptions.filter((option) => option.value.startsWith('remote')).every((option) => !option.available)).toBe(true)
    }

    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const email = 'alice' + '@example.com'
    const cinematicBody: ImportOpenMontageMediaPipelineProjectInput = {
      clientRequestId: 'media-cinematic-import-1',
      pipeline: 'cinematic',
      title: `真实素材短片 ${secret}`,
      brief: `电影短片测试 ${email}`,
      playbook: 'flat-motion-graphics',
      aspectRatio: '16:9',
      fps: 12,
      requestedProvider: 'local-ffmpeg-assets',
      materials: [
        { assetId: videoAsset.id, role: 'footage', sourceKind: 'user-upload', author: '测试作者', license: 'owner-produced', usageNotes: '本机合成测试素材' },
        { assetId: stillAsset.id, role: 'still', license: 'CC0-1.0', usageNotes: '本机合成测试图片' },
        { assetId: musicAsset.id, role: 'music', author: '测试作曲', license: 'CC-BY-4.0', licenseUrl: 'https://example.com/license' },
      ],
      beats: [
        { title: '开场建立', narration: '开场旁白', durationSec: 1.2, materialId: 'mat-01', shotType: 'establishing', transition: 'cut' },
        { title: '定格推进', durationSec: 1.2, materialId: 'mat-02', shotType: 'detail', transition: 'fade', continuityNote: '暖金色调衔接' },
      ],
      musicPlan: { mode: 'uploaded_licensed_audio', assetId: musicAsset.id },
      budget: { currency: 'CNY', capMinor: 1000 },
      sourceAssetIds: [videoAsset.id, stillAsset.id, musicAsset.id],
    }
    const imported = await api<ImportOpenMontageMediaPipelineResult>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify(cinematicBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.remoteCalls).toBe(0)
    expect(imported.data.networkUsed).toBe(false)
    const projectId = (imported.data.project as { id: string }).id
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(imported.data.project).toMatchObject({ sourceType: 'media_pipeline', status: 'draft', pipeline: 'cinematic' })
    expect((imported.data.project as { title: string }).title).not.toContain(secret)
    expect(String((imported.data.project as { title: string }).title)).toContain('[密钥已遮蔽]')
    const extraction = imported.data.extraction
    expect(extraction.pipeline).toBe('cinematic')
    expect(extraction.manifest).toMatchObject({ name: 'cinematic', version: '2.0' })
    expect(extraction.manifest.manifestHash).toMatch(/^[a-f0-9]{64}$/)
    expect(extraction.materials).toHaveLength(3)
    expect(extraction.materials[0]).toMatchObject({ role: 'footage', mimeType: 'video/mp4', sha256: sha256(videoBytes) })
    expect(extraction.materials[1]).toMatchObject({ role: 'still', mimeType: 'image/png', sha256: sha256(stillBytes) })
    expect(extraction.materials[2]).toMatchObject({ role: 'music', mimeType: 'audio/wav', sha256: sha256(musicBytes), license: 'CC-BY-4.0' })
    expect(extraction.materials[0].probe).toMatchObject({ width: 320, height: 180, hasVideo: true })
    expect(extraction.materials[2].probe).toMatchObject({ hasAudio: true, audioCodec: 'pcm_s16le' })
    expect(extraction.story.beats.map((beat) => [beat.id, beat.startSec, beat.endSec])).toEqual([['beat-01', 0, 1.2], ['beat-02', 1.2, 2.4]])
    expect(extraction.story.totalDurationSec).toBe(2.4)
    expect(extraction.story.continuity).toMatchObject({ aspectRatio: '16:9', width: 1280, height: 720, fps: 12 })
    expect(extraction.story.continuity.adjacentShots).toHaveLength(1)
    expect(extraction.musicPlan).toMatchObject({ mode: 'uploaded_licensed_audio', assetId: musicAsset.id, license: 'CC-BY-4.0' })
    expect(extraction.licenses).toHaveLength(3)
    expect(extraction.licenses.every((license) => license.declared === true)).toBe(true)
    expect(extraction.budget).toMatchObject({ currency: 'CNY', capMinor: 1000, estimatedCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(extraction.provider).toMatchObject({ activeProvider: 'local-ffmpeg-assets', paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(extraction.provider.tools.find((tool) => tool.name === 'web_search')).toMatchObject({ available: false, kind: 'remote' })
    expect(extraction.redactionCount).toBeGreaterThan(0)
    expect(JSON.stringify(imported.data)).not.toContain(secret)
    expect(JSON.stringify(imported.data)).not.toContain(email)
    const sourcesBeforeRender = (imported.data.snapshot as { import?: unknown }).import
    expect(sourcesBeforeRender).toBeTruthy()

    const duplicate = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...cinematicBody, clientRequestId: 'media-cinematic-dup' }),
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicate.data.details?.existingProjectId).toBe(projectId)

    const detail = await api<OpenMontageMediaPipelineImportDetail>(base, `.openmontage.media.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.extraction.pipeline).toBe('cinematic')
    expect(detail.data.render).toBeNull()
    expect(detail.data.renderOptions.rendererAvailable).toBe(true)

    const gate = await api<ErrorResponse>(base, `.openmontage.media.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'media-cinematic-render-noapprove' }),
    })
    expect(gate.status).toBe(409)
    expect(gate.data.code).toBe('MEDIA_PIPELINE_PLAN_NOT_APPROVED')

    const rendered = await api<RenderOpenMontageMediaPipelineResult>(base, `.openmontage.media.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'media-cinematic-render-1', approvePlan: true }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    expect(rendered.data.render.status).toBe('succeeded')
    expect(rendered.data.render.approved).toBe(true)
    const output = rendered.data.render.output
    expect(output).toBeTruthy()
    expect(output!.path).toBe('renders/media-pipeline/sample.mp4')
    expect(output!.width).toBe(1280)
    expect(output!.height).toBe(720)
    expect(output!.fps).toBe(12)
    expect(output!.beatCount).toBe(2)
    expect(output!.licenseCount).toBe(3)
    expect(output!.musicMode).toBe('uploaded_licensed_audio')
    expect(output!.musicMixed).toBe(true)
    expect(output!.budgetCostMinor).toBe(0)
    expect(Math.abs(output!.durationSeconds - 2.4)).toBeLessThanOrEqual(0.3)
    const outputFile = projectFile(dataRoot, projectId, output!.path)
    expect(existsSync(outputFile)).toBe(true)
    const outputBytes = readFileSync(outputFile)
    expect(sha256(outputBytes)).toBe(output!.sha256)
    expect(outputBytes.length).toBe(output!.sizeBytes)
    const probed = probeMedia(outputFile)
    expect(probed).toMatchObject({ width: 1280, height: 720, hasVideo: true, hasAudio: true, video: 'h264' })
    expect(Math.abs(probed.duration - 2.4)).toBeLessThanOrEqual(0.3)

    const sourcesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output!.sourcesPath), 'utf8'))
    expect(sourcesJson.declarations).toMatchObject({
      renderRuntime: 'local-ffmpeg-assets',
      localOnly: true,
      sourceMaterialsReal: true,
      userUploadedOnly: true,
      remoteProvidersUsed: [],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(sourcesJson.output.sha256).toBe(output!.sha256)
    const licensesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output!.licensesPath), 'utf8'))
    expect(licensesJson.licenses).toHaveLength(3)
    expect(JSON.stringify(licensesJson)).toContain('CC-BY-4.0')
    expect(JSON.stringify(licensesJson)).not.toContain(secret)
    const budgetJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output!.budgetPath), 'utf8'))
    expect(budgetJson).toMatchObject({ actualCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(budgetJson.budget.estimatedCostMinor).toBe(0)
    const storyJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output!.manifestPath), 'utf8'))
    expect(storyJson).toMatchObject({ pipeline: 'cinematic', playbook: 'flat-motion-graphics' })
    expect(storyJson.story.beats).toHaveLength(2)
    expect(existsSync(projectFile(dataRoot, projectId, output!.manifestPath))).toBe(true)

    const media = await rawFetch(base, `.openmontage.media.render.media?id=${projectId}`)
    expect(media.status).toBe(200)
    expect(media.headers.get('content-type')).toBe('video/mp4')
    expect(media.headers.get('accept-ranges')).toBe('bytes')
    const mediaBytes = Buffer.from(await media.arrayBuffer())
    expect(mediaBytes.equals(outputBytes)).toBe(true)

    const range = await rawFetch(base, `.openmontage.media.render.media?id=${projectId}`, { headers: { Range: 'bytes=0-99' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-99/${outputBytes.length}`)
    expect(Buffer.from(await range.arrayBuffer()).length).toBe(100)

    const head = await rawFetch(base, `.openmontage.media.render.media?id=${projectId}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await rawFetch(base, `.openmontage.media.render.media?id=${projectId}&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    await download.arrayBuffer()

    const invalidRange = await rawFetch(base, `.openmontage.media.render.media?id=${projectId}`, { headers: { Range: `bytes=${outputBytes.length + 1000}-` } })
    expect(invalidRange.status).toBe(416)

    const hybrid = await api<ImportOpenMontageMediaPipelineResult>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'media-hybrid-import-1',
        pipeline: 'hybrid',
        title: '混合素材短片',
        brief: '静音 opt-out + 图片与视频混剪',
        playbook: 'clean-professional',
        aspectRatio: '1:1',
        fps: 12,
        materials: [
          { assetId: stillAsset.id, role: 'still', license: 'CC0-1.0' },
          { assetId: videoAsset.id, role: 'footage', license: 'owner-produced' },
        ],
        beats: [
          { title: '图片开场', durationSec: 1, materialId: 'mat-01', shotType: 'establishing', transition: 'cut' },
          { title: '视频延续', durationSec: 1, materialId: 'mat-02', shotType: 'broll', transition: 'dissolve' },
        ],
        musicPlan: { mode: 'silent_opt_out', silentOptOutReason: '测试仅用现场画面，无授权音乐' },
        budget: { currency: 'USD', capMinor: 500 },
      } satisfies Record<string, unknown>),
    })
    expect(hybrid.status, JSON.stringify(hybrid.data)).toBe(201)
    const hybridId = (hybrid.data.project as { id: string }).id
    expect(hybrid.data.extraction.playbook).toBe('clean-professional')
    expect(hybrid.data.extraction.playbookSource).toBe('recommended')
    expect(hybrid.data.extraction.story.continuity).toMatchObject({ aspectRatio: '1:1', width: 1080, height: 1080 })
    expect(hybrid.data.extraction.musicPlan).toMatchObject({ mode: 'silent_opt_out', license: null, silentOptOutReason: '测试仅用现场画面，无授权音乐' })
    const hybridRendered = await api<RenderOpenMontageMediaPipelineResult>(base, `.openmontage.media.render?id=${hybridId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'media-hybrid-render-1', approvePlan: true }),
    })
    expect(hybridRendered.status, JSON.stringify(hybridRendered.data)).toBe(200)
    expect(hybridRendered.data.render.output).toMatchObject({ width: 1080, height: 1080, musicMode: 'silent_opt_out', musicMixed: false, budgetCostMinor: 0 })
    const hybridFile = projectFile(dataRoot, hybridId, hybridRendered.data.render.output!.path)
    expect(probeMedia(hybridFile)).toMatchObject({ width: 1080, height: 1080, hasVideo: true, hasAudio: true })
    expect(Math.abs(hybridRendered.data.render.output!.durationSeconds - 2)).toBeLessThanOrEqual(0.3)

    const docBody = {
      clientRequestId: 'media-doc-import-1',
      pipeline: 'documentary-montage',
      title: '纪录片蒙太奇测试',
      brief: '两个 hero 镜头 + 已声明许可音乐',
      playbook: 'first-person-doc',
      aspectRatio: '9:16',
      fps: 12,
      materials: [
        { assetId: videoAsset.id, role: 'footage', license: 'owner-produced' },
        { assetId: stillAsset.id, role: 'still', license: 'CC0-1.0' },
        { assetId: musicAsset.id, role: 'music', author: '测试作曲', license: 'CC-BY-4.0' },
      ],
      beats: [
        { title: 'hero 开场', durationSec: 1, materialId: 'mat-01', shotType: 'hero', hero: true, transition: 'cut' },
        { title: '中段细节', durationSec: 0.8, materialId: 'mat-02', shotType: 'detail', transition: 'fade' },
        { title: 'hero 收尾', durationSec: 1, materialId: 'mat-01', shotType: 'hero', hero: true, transition: 'dissolve' },
      ],
      musicPlan: { mode: 'uploaded_licensed_audio', assetId: musicAsset.id },
      budget: { currency: 'CNY', capMinor: 0 },
    } satisfies Record<string, unknown>
    const doc = await api<ImportOpenMontageMediaPipelineResult>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify(docBody),
    })
    expect(doc.status, JSON.stringify(doc.data)).toBe(201)
    const docId = (doc.data.project as { id: string }).id
    expect(doc.data.extraction.story.heroBeatCount).toBe(2)
    expect(doc.data.extraction.story.continuity).toMatchObject({ aspectRatio: '9:16', width: 720, height: 1280 })
    expect(doc.data.extraction.playbookSource).toBe('custom')
    expect(doc.data.extraction.provider.remoteRequested).toEqual(expect.arrayContaining(['direct_clip_search', 'corpus_builder', 'clip_search', 'music_gen']))
    const docRendered = await api<RenderOpenMontageMediaPipelineResult>(base, `.openmontage.media.render?id=${docId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'media-doc-render-1', approvePlan: true }),
    })
    expect(docRendered.status, JSON.stringify(docRendered.data)).toBe(200)
    expect(docRendered.data.render.output).toMatchObject({ width: 720, height: 1280, beatCount: 3, musicMixed: true, budgetCostMinor: 0 })
    const docFile = projectFile(dataRoot, docId, docRendered.data.render.output!.path)
    expect(probeMedia(docFile)).toMatchObject({ width: 720, height: 1280, hasVideo: true, hasAudio: true })
    expect(Math.abs(docRendered.data.render.output!.durationSeconds - 2.8)).toBeLessThanOrEqual(0.4)

    const importedAgain = await api<OpenMontageMediaPipelineImportDetail>(base, `.openmontage.media.import?id=${projectId}`)
    expect(importedAgain.status).toBe(200)
    expect(importedAgain.data.render?.status).toBe('succeeded')
    expect(importedAgain.data.render?.output?.sha256).toBe(output!.sha256)

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 180_000)

  it('rejects invalid licenses, providers, music plans, documentary heroes and reports disabled templates', async () => {
    const { dataRoot, base } = await setupHarness({ skipManifest: 'hybrid' })
    const fixtures = makeFixtures(dataRoot)
    const videoAsset = await uploadAsset(base, readFileSync(fixtures.video), 'clip.mp4', 'video/mp4')
    const musicAsset = await uploadAsset(base, readFileSync(fixtures.music), 'bgm.wav', 'audio/wav')

    const templates = await api<{ templates: OpenMontageMediaTemplateAvailability[] }>(base, '.openmontage.media.templates')
    expect(templates.status).toBe(200)
    const hybridTemplate = templates.data.templates.find((template) => template.pipeline === 'hybrid')
    expect(hybridTemplate).toMatchObject({ available: false, pipeline: 'hybrid' })
    expect(hybridTemplate?.disabledReasons.join(' ')).toContain('hybrid')
    expect(templates.data.templates.find((template) => template.pipeline === 'cinematic')?.available).toBe(true)

    const baseBody = {
      clientRequestId: 'media-invalid-base',
      pipeline: 'cinematic',
      playbook: 'flat-motion-graphics',
      fps: 12,
      materials: [
        { assetId: videoAsset.id, role: 'footage', license: 'owner-produced' },
        { assetId: musicAsset.id, role: 'music', license: 'CC0-1.0' },
      ],
      beats: [{ title: '测试', durationSec: 1, materialId: 'mat-01' }],
      musicPlan: { mode: 'uploaded_licensed_audio', assetId: musicAsset.id },
    }
    const noLicense = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, clientRequestId: 'media-invalid-license', materials: [{ assetId: videoAsset.id, role: 'footage', license: 'unknown' }, { assetId: musicAsset.id, role: 'music', license: 'CC0-1.0' }] }),
    })
    expect(noLicense.status).toBe(422)
    expect(noLicense.data.code).toBe('MEDIA_PIPELINE_LICENSE_REQUIRED')

    const noMusic = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, clientRequestId: 'media-invalid-music', materials: [{ assetId: videoAsset.id, role: 'footage', license: 'owner-produced' }], musicPlan: { mode: 'uploaded_licensed_audio' } }),
    })
    expect(noMusic.status).toBe(422)
    expect(noMusic.data.code).toBe('MEDIA_PIPELINE_MUSIC_REQUIRED')

    const remoteProvider = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, clientRequestId: 'media-invalid-provider', requestedProvider: 'remote-generation' }),
    })
    expect(remoteProvider.status).toBe(422)
    expect(remoteProvider.data.code).toBe('MEDIA_PIPELINE_PROVIDER_UNAVAILABLE')

    const disabledTemplate = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, clientRequestId: 'media-invalid-hybrid', pipeline: 'hybrid' }),
    })
    expect(disabledTemplate.status).toBe(422)
    expect(disabledTemplate.data.code).toBe('MEDIA_PIPELINE_MANIFEST_INVALID')

    const docNoHeroes = await api<ErrorResponse>(base, '.openmontage.media.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseBody, clientRequestId: 'media-invalid-doc-heroes', pipeline: 'documentary-montage', playbook: 'first-person-doc' }),
    })
    expect(docNoHeroes.status).toBe(422)
    expect(docNoHeroes.data.code).toBe('MEDIA_PIPELINE_INVALID')
    expect(docNoHeroes.data.error).toContain('hero')
  })
})
