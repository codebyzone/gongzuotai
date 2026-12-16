import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonImportDetail,
  OpenMontageSpokespersonImportResult,
  OpenMontageSpokespersonRenderOutput,
  OpenMontageSpokespersonTemplateAvailability,
  RenderOpenMontageSpokespersonResult,
} from '../../shared/openmontage/spokespersonPipeline'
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
  const root = join(tmpdir(), `paipiange-om-spokesperson-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const SRT = `1
00:00:00,000 --> 00:00:03,000
说话人A：大家好，这是授权口播第一段。

2
00:00:03,000 --> 00:00:06,000
说话人A：中间段被剪切计划跳过。

3
00:00:06,000 --> 00:00:09,000
说话人B：最后一段由另一位出镜人收尾。
`

function makeFixtures(root: string): { video: string; srt: string; embedded: string } {
  const dir = join(root, 'fixtures')
  mkdirSync(dir, { recursive: true })
  const video = join(dir, 'talking-source.mp4')
  const srt = join(dir, 'talking-source.srt')
  const embedded = join(dir, 'talking-embedded.mp4')
  writeFileSync(srt, SRT, 'utf8')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', video,
  ])
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', video, '-i', srt,
    '-map', '0:v:0', '-map', '0:a:0', '-map', '1:0',
    '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text',
    '-metadata:s:s:0', 'language=chi', '-movflags', '+faststart', embedded,
  ])
  return { video, srt, embedded }
}

const SPOKESPERSON_MANIFESTS: Record<string, Record<string, unknown>> = {
  'talking-head': {
    name: 'talking-head',
    version: '2.0',
    description: 'Talking head real footage pipeline (test fixture mirroring upstream schema)',
    category: 'talking_head',
    stability: 'beta',
    required_skills: ['pipelines/media/editor'],
    compatible_playbooks: {
      recommended: ['clean-professional'],
      also_works: ['flat-motion-graphics'],
      custom_allowed: true,
    },
    stages: [
      { name: 'script', required_tools: ['transcriber'], tools_available: ['face_tracker'] },
      { name: 'assets', required_tools: ['subtitle_gen'], tools_available: ['audio_mixer'] },
      { name: 'compose', required_tools: ['video_compose', 'audio_mixer'], tools_available: ['face_enhance'] },
    ],
  },
  'avatar-spokesperson': {
    name: 'avatar-spokesperson',
    version: '2.0',
    description: 'Avatar spokesperson pipeline (test fixture mirroring upstream schema)',
    category: 'custom',
    stability: 'production',
    required_skills: ['pipelines/media/editor'],
    compatible_playbooks: {
      recommended: ['clean-professional'],
      also_works: [],
      custom_allowed: true,
    },
    stages: [
      { name: 'assets', required_tools: [], tools_available: ['heygen_avatar', 'talking_head', 'lip_sync'] },
      { name: 'compose', required_tools: ['video_compose', 'audio_mixer'], tools_available: ['video_stitch'] },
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
  for (const [name, manifest] of Object.entries(SPOKESPERSON_MANIFESTS)) {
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
      throw new Error(`unexpected external request during spokesperson flow: ${url}`)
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

function baseImportBody(videoAssetId: string) {
  return {
    pipeline: 'talking-head',
    title: '真实口播授权剪辑测试',
    brief: '按转录片段边界剪辑授权口播并保留原始音画同步',
    playbook: 'clean-professional',
    aspectRatio: '9:16',
    fps: 24,
    maxDurationSec: 20,
    selectedSegmentIds: ['seg-001', 'seg-003'],
    requestedProvider: 'local-ffmpeg-talking-head',
    sourceVideo: {
      assetId: videoAssetId,
      license: 'owner-produced',
      author: '虚构出镜人',
      presenterName: '虚构出镜人',
      usageNotes: '自有授权口播录制，允许剪辑与字幕烧录',
    },
    transcript: { text: SRT },
    consent: {
      footageAuthorized: true,
      voiceAuthorized: true,
      costConfirmed: true,
      consentNotes: '虚构授权人已确认本人口播素材与源声音用于本项目剪辑。',
    },
    budget: { currency: 'CNY', capMinor: 1000 },
  }
}

function assTimeToSeconds(value: string): { seconds: number; text: string } {
  const [hms, cs] = value.split('.')
  const [h, m, s] = hms.split(':').map((part) => Number(part))
  return { seconds: h * 3600 + m * 60 + s + Number(cs) / 100, text: value }
}

describe('Talking-head / avatar-spokesperson pipeline API E2E (T50)', () => {
  it('disables avatar providers with reasons, imports authorized real-footage talking-head, requires manual lip-sync review and renders a real local MP4 with bounded subtitles and declarations', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoBytes = readFileSync(fixtures.video)
    const videoAsset = await uploadAsset(base, videoBytes, 'talking-source.mp4', 'video/mp4')

    const templates = await api<{
      templates: OpenMontageSpokespersonTemplateAvailability[]
      paidCalls: boolean
      remoteCalls: number
      networkUsed: boolean
      transcriptMode: string
      realtimeConversation: boolean
    }>(base, '.openmontage.spokesperson.templates')
    expect(templates.status).toBe(200)
    expect(templates.data).toMatchObject({
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      transcriptMode: 'embedded_or_provided_only',
      realtimeConversation: false,
    })
    expect(templates.data.templates.map((template) => template.pipeline)).toEqual(['talking-head', 'avatar-spokesperson'])
    const talking = templates.data.templates.find((template) => template.pipeline === 'talking-head')!
    expect(talking.available, JSON.stringify(talking)).toBe(true)
    expect(talking.path).toBe('real_footage')
    expect(talking.disabledReasons).toEqual([])
    expect(talking.manifestName).toBe('talking-head')
    expect(talking.providerOptions.find((option) => option.value === 'local-ffmpeg-talking-head')?.available).toBe(true)
    expect(talking.lipSyncMode).toBe('original_footage_preserved')
    expect(talking.unsupportedTools).toEqual(expect.arrayContaining(['face_tracker', 'face_enhance']))
    expect(talking.providerOptions.filter((option) => option.value !== 'local-ffmpeg-talking-head').every((option) => !option.available)).toBe(true)
    const avatar = templates.data.templates.find((template) => template.pipeline === 'avatar-spokesperson')!
    expect(avatar.available).toBe(false)
    expect(avatar.path).toBe('avatar_provider')
    expect(avatar.disabledReasons.join(' ')).toMatch(/数字人|接口|授权|唇同步/)
    expect(avatar.providerOptions.every((option) => !option.available)).toBe(true)
    expect(avatar.lipSyncMode).toBe('provider_lipsync_unverified')

    const body = baseImportBody(videoAsset.id)

    const avatarImport = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'spokesperson-avatar-blocked', pipeline: 'avatar-spokesperson' }),
    })
    expect(avatarImport.status).toBe(422)
    expect(avatarImport.data.code).toBe('SPOKESPERSON_PROVIDER_UNAVAILABLE')
    expect(Array.isArray(avatarImport.data.details?.disabledReasons)).toBe(true)

    const providerOnTalking = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'spokesperson-avatar-provider-token', requestedProvider: 'heygen_avatar' }),
    })
    expect(providerOnTalking.status).toBe(422)
    expect(providerOnTalking.data.code).toBe('SPOKESPERSON_PROVIDER_UNAVAILABLE')

    const noFootageAuth = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-no-footage-auth',
        consent: { ...body.consent, footageAuthorized: false },
      }),
    })
    expect(noFootageAuth.status).toBe(422)
    expect(noFootageAuth.data.code).toBe('SPOKESPERSON_AUTHORIZATION_REQUIRED')

    const noVoiceAuth = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-no-voice-auth',
        consent: { ...body.consent, voiceAuthorized: false },
      }),
    })
    expect(noVoiceAuth.status).toBe(422)
    expect(noVoiceAuth.data.code).toBe('SPOKESPERSON_AUTHORIZATION_REQUIRED')

    const noCostConfirm = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-no-cost-confirm',
        consent: { ...body.consent, costConfirmed: false },
      }),
    })
    expect(noCostConfirm.status).toBe(422)
    expect(noCostConfirm.data.code).toBe('SPOKESPERSON_COST_NOT_CONFIRMED')

    const noLicense = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-no-license',
        sourceVideo: { ...body.sourceVideo, license: 'unknown' },
      }),
    })
    expect(noLicense.status).toBe(422)
    expect(noLicense.data.code).toBe('SPOKESPERSON_LICENSE_REQUIRED')

    const plainTranscript = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-plain-transcript',
        transcript: { text: '纯文本没有时间码，不能虚构时间码或说话内容。' },
      }),
    })
    expect(plainTranscript.status).toBe(422)
    expect(plainTranscript.data.code).toBe('SPOKESPERSON_TRANSCRIPT_REQUIRED')

    const missingAsset = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-missing-asset',
        sourceVideo: { ...body.sourceVideo, assetId: 'missing-asset' },
      }),
    })
    expect(missingAsset.status).toBe(422)
    expect(missingAsset.data.code).toBe('SPOKESPERSON_SOURCE_INVALID')

    const imported = await api<OpenMontageSpokespersonImportResult>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'spokesperson-import-1' }),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data).toMatchObject({ paidCalls: false, remoteCalls: 0, networkUsed: false })
    const projectId = String(imported.data.project.id)
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(imported.data.project).toMatchObject({
      sourceType: 'spokesperson_pipeline',
      status: 'draft',
      pipeline: 'talking-head',
    })
    const extraction = imported.data.extraction as OpenMontageSpokespersonExtraction
    expect(extraction).toMatchObject({
      pipeline: 'talking-head',
      path: 'real_footage',
      aspectRatio: '9:16',
      width: 720,
      height: 1280,
      fps: 24,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(extraction.manifest).toMatchObject({ name: 'talking-head', version: '2.0' })
    expect(extraction.sourceVideo).toMatchObject({
      assetId: videoAsset.id,
      name: 'talking-source.mp4',
      license: 'owner-produced',
      sha256: sha256(videoBytes),
    })
    expect(extraction.sourceVideo.probe).toMatchObject({
      width: 640,
      height: 360,
      hasAudio: true,
      hasVideo: true,
      videoCodec: 'h264',
    })
    expect(extraction.sourceVideo.probe.durationSec).toBeGreaterThanOrEqual(11.5)
    expect(extraction.transcript).toMatchObject({
      origin: 'provided_srt',
      language: 'zh-CN',
      segmentCount: 3,
      noFabricatedSpeech: true,
    })
    expect(extraction.transcript.speakers).toEqual(['说话人A', '说话人B'])
    expect(extraction.transcript.segments.map((segment) => [segment.id, segment.startSec, segment.endSec, segment.sourceStartTimecode, segment.sourceEndTimecode, segment.speaker])).toEqual([
      ['seg-001', 0, 3, '00:00:00.000', '00:00:03.000', '说话人A'],
      ['seg-002', 3, 6, '00:00:03.000', '00:00:06.000', '说话人A'],
      ['seg-003', 6, 9, '00:00:06.000', '00:00:09.000', '说话人B'],
    ])
    expect(extraction.consent).toMatchObject({
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarAuthorized: false,
      costConfirmed: true,
      currency: 'CNY',
      capMinor: 1000,
    })
    expect(extraction.lipSync).toMatchObject({
      mode: 'original_footage_preserved',
      providerSynthesis: false,
      interfaceVerified: true,
      verified: true,
      manualReviewRequired: true,
    })
    expect(extraction.editPlan).toMatchObject({
      mode: 'transcript_segment_cuts',
      cutCount: 2,
      totalDurationSec: 6,
      selectedSegmentIds: ['seg-001', 'seg-003'],
    })
    expect(extraction.editPlan.segments.map((segment) => ({
      id: segment.id,
      sourceStart: segment.sourceStartSec,
      sourceEnd: segment.sourceEndSec,
      outputStart: segment.outputStartSec,
      outputEnd: segment.outputEndSec,
      sourceTimecode: segment.sourceStartTimecode,
      speaker: segment.speaker,
    }))).toEqual([
      { id: 'edit-01', sourceStart: 0, sourceEnd: 3, outputStart: 0, outputEnd: 3, sourceTimecode: '00:00:00.000', speaker: '说话人A' },
      { id: 'edit-02', sourceStart: 6, sourceEnd: 9, outputStart: 3, outputEnd: 6, sourceTimecode: '00:00:06.000', speaker: '说话人B' },
    ])
    expect(extraction.editPlan.segments[0].subtitleLines[0].text).not.toContain('说话人A：')
    expect(extraction.provider).toMatchObject({
      path: 'real_footage',
      activeProvider: 'local-ffmpeg-talking-head',
      avatarProvidersAvailable: false,
      realtimeConversation: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(extraction.provider.avatarProviders.every((provider) => !provider.available && provider.interfaceVerified === false)).toBe(true)
    expect(extraction.provider.tools.find((tool) => tool.name === 'video_compose')?.available).toBe(true)
    expect(extraction.provider.tools.find((tool) => tool.name === 'heygen_avatar')?.available ?? false).toBe(false)
    expect(extraction.budget).toMatchObject({
      estimatedCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      capMinor: 1000,
    })
    expect(extraction.capabilities).toMatchObject({
      localOnly: true,
      transcriptMode: 'embedded_or_provided_only',
      realtimeConversation: false,
      localRenderAvailable: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(extraction.licenses).toHaveLength(1)
    expect(extraction.licenses[0]).toMatchObject({
      ref: 'src-01',
      assetId: videoAsset.id,
      license: 'owner-produced',
      declared: true,
      sha256: sha256(videoBytes),
    })

    const duplicate = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'spokesperson-import-dup' }),
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicate.data.details?.existingProjectId).toBe(projectId)

    const detail = await api<OpenMontageSpokespersonImportDetail>(base, `.openmontage.spokesperson.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.extraction.pipeline).toBe('talking-head')
    expect(detail.data.extraction.editPlan.segments).toHaveLength(2)
    expect(detail.data.render).toBeNull()
    expect(detail.data.renderOptions).toMatchObject({
      rendererAvailable: true,
      lipSyncReviewRequired: true,
      realtimeConversation: false,
    })

    const notApproved = await api<ErrorResponse>(base, `.openmontage.spokesperson.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'spokesperson-render-noapprove', lipSyncReviewConfirmed: true }),
    })
    expect(notApproved.status).toBe(409)
    expect(notApproved.data.code).toBe('SPOKESPERSON_PLAN_NOT_APPROVED')

    const noLipSync = await api<ErrorResponse>(base, `.openmontage.spokesperson.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'spokesperson-render-nolipsync', approvePlan: true }),
    })
    expect(noLipSync.status).toBe(409)
    expect(noLipSync.data.code).toBe('SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED')

    const lipSyncFalse = await api<ErrorResponse>(base, `.openmontage.spokesperson.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'spokesperson-render-lipsync-false', approvePlan: true, lipSyncReviewConfirmed: false }),
    })
    expect(lipSyncFalse.status).toBe(409)
    expect(lipSyncFalse.data.code).toBe('SPOKESPERSON_LIPSYNC_REVIEW_REQUIRED')

    const rendered = await api<RenderOpenMontageSpokespersonResult>(base, `.openmontage.spokesperson.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'spokesperson-render-1',
        approvePlan: true,
        lipSyncReviewConfirmed: true,
      }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data).toMatchObject({ paidCalls: false, remoteCalls: 0, networkUsed: false, projectId })
    expect(rendered.data.render).toMatchObject({
      status: 'succeeded',
      pipeline: 'talking-head',
      approved: true,
      lipSyncReviewConfirmed: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      error: null,
    })
    expect(rendered.data.render.planHash).toMatch(/^[a-f0-9]{64}$/)
    expect(rendered.data.render.lipSyncReview).toMatchObject({
      required: true,
      confirmed: true,
      method: 'manual',
      outcome: 'accepted',
    })
    const output = rendered.data.render.output as OpenMontageSpokespersonRenderOutput
    expect(output).toBeTruthy()
    expect(output).toMatchObject({
      mimeType: 'video/mp4',
      width: 720,
      height: 1280,
      hasAudio: true,
      sourceAssetId: videoAsset.id,
      transcriptOrigin: 'provided_srt',
      licenseCount: 1,
      cutCount: 2,
      subtitlePath: 'renders/spokesperson/edit.ass',
      subtitleSrtPath: 'renders/spokesperson/edit.srt',
      subtitleWithinBounds: true,
      subtitleLineCount: 2,
      transcriptPath: 'renders/spokesperson/transcript.srt',
      editPlanPath: 'renders/spokesperson/edit-plan.json',
      licensesPath: 'renders/spokesperson/licenses.json',
      consentPath: 'renders/spokesperson/consent.json',
      budgetPath: 'renders/spokesperson/budget.json',
      sourcesPath: 'renders/spokesperson/spokesperson.sources.json',
    })
    expect(output.videoCodec).toBe('h264')
    expect(output.audioCodec).toBe('aac')
    expect(output.fps).toBeGreaterThanOrEqual(23.5)
    expect(output.fps).toBeLessThanOrEqual(24.5)
    expect(output.durationSeconds).toBeGreaterThanOrEqual(5.5)
    expect(output.durationSeconds).toBeLessThanOrEqual(6.6)
    expect(output.fileName).toBe(`talking-head-${projectId.slice(0, 8)}.mp4`)
    expect(output.editSegments).toHaveLength(2)
    expect(output.editSegments.map((segment) => ({
      id: segment.id,
      transcriptSegmentId: segment.transcriptSegmentId,
      sourceStartSec: segment.sourceStartSec,
      sourceEndSec: segment.sourceEndSec,
      outputStartSec: segment.outputStartSec,
      outputEndSec: segment.outputEndSec,
      sourceStartTimecode: segment.sourceStartTimecode,
      subtitleLineCount: segment.subtitleLineCount,
    }))).toEqual([
      { id: 'edit-01', transcriptSegmentId: 'seg-001', sourceStartSec: 0, sourceEndSec: 3, outputStartSec: 0, outputEndSec: 3, sourceStartTimecode: '00:00:00.000', subtitleLineCount: 1 },
      { id: 'edit-02', transcriptSegmentId: 'seg-003', sourceStartSec: 6, sourceEndSec: 9, outputStartSec: 3, outputEndSec: 6, sourceStartTimecode: '00:00:06.000', subtitleLineCount: 1 },
    ])
    expect(output.lipSyncReview).toMatchObject({ required: true, confirmed: true, method: 'manual', outcome: 'accepted' })

    const outputFile = projectFile(dataRoot, projectId, output.path)
    expect(existsSync(outputFile)).toBe(true)
    const outputBytes = readFileSync(outputFile)
    expect(sha256(outputBytes)).toBe(output.sha256)
    expect(outputBytes.byteLength).toBe(output.sizeBytes)
    const probed = probeMedia(outputFile)
    expect(probed).toMatchObject({ width: 720, height: 1280, video: 'h264', audio: 'aac', hasAudio: true, hasVideo: true })
    expect(Math.abs(probed.duration - 6)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(probed.duration - output.durationSeconds)).toBeLessThanOrEqual(0.05)

    const assText = readFileSync(projectFile(dataRoot, projectId, output.subtitlePath), 'utf8')
    expect(assText).toContain('PlayResX: 720')
    expect(assText).toContain('PlayResY: 1280')
    expect(assText).toContain('WrapStyle: 2')
    expect(assText).toContain(`,2,${extraction.subtitlePolicy.sideMarginPx},${extraction.subtitlePolicy.sideMarginPx},${extraction.subtitlePolicy.bottomMarginPx},1`)
    const dialogueLines = assText.split('\n').filter((line) => line.startsWith('Dialogue:'))
    expect(dialogueLines).toHaveLength(2)
    const dialogueTimes: Array<[number, number]> = []
    let renderedText = ''
    for (const line of dialogueLines) {
      const fields = line.split(',')
      expect(fields.length).toBeGreaterThanOrEqual(10)
      const start = assTimeToSeconds(fields[1])
      const end = assTimeToSeconds(fields[2])
      expect(start.seconds).toBeGreaterThanOrEqual(0)
      expect(end.seconds).toBeGreaterThan(start.seconds)
      expect(end.seconds).toBeLessThanOrEqual(6.05)
      dialogueTimes.push([start.seconds, end.seconds])
      const text = fields.slice(9).join(',').replace(/\{\\[^}]+\}/g, '')
      const visualLines = text.split('\\N')
      expect(visualLines.length).toBeLessThanOrEqual(extraction.subtitlePolicy.maxLines)
      for (const visualLine of visualLines) {
        expect([...visualLine].length).toBeLessThanOrEqual(extraction.subtitlePolicy.maxCharsPerLine)
      }
      renderedText += visualLines.join('')
    }
    expect(dialogueTimes[0][0]).toBeLessThan(0.5)
    expect(dialogueTimes[1][0]).toBeGreaterThanOrEqual(2.9)
    expect(dialogueTimes[1][0]).toBeLessThanOrEqual(3.5)
    expect(renderedText).toBe('说话人A：大家好，这是授权口播第一段。说话人B：最后一段由另一位出镜人收尾。')
    expect(renderedText).not.toContain('中间段')

    const srtLocal = readFileSync(projectFile(dataRoot, projectId, output.subtitleSrtPath), 'utf8')
    expect(srtLocal).toContain('-->')
    expect(srtLocal).toContain('大家好，这是授权口播第一段。')

    const transcriptSrt = readFileSync(projectFile(dataRoot, projectId, output.transcriptPath), 'utf8')
    expect(transcriptSrt).toContain('00:00:06,000 --> 00:00:09,000')
    expect(transcriptSrt).toContain('最后一段由另一位出镜人收尾。')

    const editPlanJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.editPlanPath), 'utf8'))
    expect(editPlanJson).toMatchObject({ projectId, pipeline: 'talking-head', path: 'real_footage' })
    expect(editPlanJson.editPlan.segments).toHaveLength(2)
    expect(editPlanJson.lipSyncReview).toMatchObject({ confirmed: true, method: 'manual', outcome: 'accepted' })
    expect(editPlanJson.outputs.sha256).toBe(output.sha256)

    const licensesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.licensesPath), 'utf8'))
    expect(licensesJson.licenses[0]).toMatchObject({ license: 'owner-produced', declared: true, assetId: videoAsset.id })
    expect(JSON.stringify(licensesJson)).not.toContain('sk-')

    const consentJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.consentPath), 'utf8'))
    expect(consentJson.consent).toMatchObject({
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarAuthorized: false,
      costConfirmed: true,
    })
    expect(consentJson.lipSyncReview).toMatchObject({ confirmed: true, method: 'manual', outcome: 'accepted' })
    expect(consentJson.declarations).toEqual({
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarSynthesized: false,
      voiceCloned: false,
      realtimeVideoCall: false,
    })

    const budgetJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.budgetPath), 'utf8'))
    expect(budgetJson).toMatchObject({
      costConfirmed: true,
      actualCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })

    const sourcesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.sourcesPath), 'utf8'))
    expect(sourcesJson.declarations).toMatchObject({
      renderRuntime: 'local-ffmpeg-talking-head',
      path: 'real_footage',
      localOnly: true,
      sourceVideoReal: true,
      userUploadedSource: true,
      transcriptFromEmbeddedOrProvided: true,
      transcriptOrigin: 'provided_srt',
      speechFabricated: false,
      voiceCloned: false,
      avatarSynthesized: false,
      providerLipSyncUsed: false,
      lipSyncOriginalAudioPreserved: true,
      manualLipSyncReviewRequired: true,
      manualLipSyncReviewConfirmed: true,
      subtitleBurnedIn: true,
      subtitleWithinBounds: true,
      realtimeVideoCall: false,
      realtimeConversation: false,
      avatarProvidersAvailable: false,
      remoteProvidersUsed: [],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(sourcesJson.output.cutCount).toBe(2)
    expect(sourcesJson.transcript.origin).toBe('provided_srt')

    const media = await rawFetch(base, `.openmontage.spokesperson.render.media?id=${projectId}`)
    expect(media.status).toBe(200)
    expect(media.headers.get('content-type')).toBe('video/mp4')
    expect(media.headers.get('accept-ranges')).toBe('bytes')
    expect(media.headers.get('cache-control')).toBe('no-store')
    expect(media.headers.get('x-content-type-options')).toBe('nosniff')
    expect(Buffer.from(await media.arrayBuffer()).equals(outputBytes)).toBe(true)

    const range = await rawFetch(base, `.openmontage.spokesperson.render.media?id=${projectId}`, { headers: { Range: 'bytes=0-99' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-99/${outputBytes.length}`)
    expect(Buffer.from(await range.arrayBuffer()).length).toBe(100)

    const head = await rawFetch(base, `.openmontage.spokesperson.render.media?id=${projectId}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await rawFetch(base, `.openmontage.spokesperson.render.media?id=${projectId}&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    expect(download.headers.get('content-disposition')).toContain(output.fileName)
    expect(Buffer.from(await download.arrayBuffer()).equals(outputBytes)).toBe(true)

    const invalidRange = await rawFetch(base, `.openmontage.spokesperson.render.media?id=${projectId}`, {
      headers: { Range: `bytes=${outputBytes.length + 1000}-` },
    })
    expect(invalidRange.status).toBe(416)

    const afterRender = await api<OpenMontageSpokespersonImportDetail>(base, `.openmontage.spokesperson.import?id=${projectId}`)
    expect(afterRender.status).toBe(200)
    expect(afterRender.data.render?.status).toBe('succeeded')
    expect(afterRender.data.render?.lipSyncReviewConfirmed).toBe(true)
    expect(afterRender.data.render?.output?.sha256).toBe(output.sha256)

    const db = new Database(join(dataRoot, 'paipiange', 'paipiange.sqlite'), { readonly: true })
    try {
      expect(db.prepare('SELECT pipeline, source_key FROM video_project_spokesperson_pipelines WHERE project_id = ?').get(projectId))
        .toMatchObject({ pipeline: 'talking-head' })
      const renderRow = db.prepare('SELECT state_json, output_json FROM video_project_spokesperson_renders WHERE project_id = ?').get(projectId) as { state_json: string; output_json: string }
      expect(JSON.parse(renderRow.state_json).status).toBe('succeeded')
      expect(JSON.parse(renderRow.output_json).sha256).toBe(output.sha256)
      const events = db.prepare('SELECT event_type, payload_json FROM video_project_events WHERE project_id = ? ORDER BY seq').all(projectId) as Array<{ event_type: string; payload_json: string }>
      expect(events.map((event) => event.event_type)).toEqual(expect.arrayContaining(['project.created', 'spokesperson.pipeline.rendered']))
      const created = events.find((event) => event.event_type === 'project.created')!
      expect(JSON.parse(created.payload_json).spokespersonExtraction).toMatchObject({
        template: 'talking-head',
        path: 'real_footage',
        lipSyncMode: 'original_footage_preserved',
        manualLipSyncReviewRequired: true,
        avatarProvidersAvailable: false,
        realtimeConversation: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      })
      const renderedEvent = events.find((event) => event.event_type === 'spokesperson.pipeline.rendered')!
      expect(JSON.parse(renderedEvent.payload_json)).toMatchObject({
        status: 'succeeded',
        pipeline: 'talking-head',
        lipSyncReviewConfirmed: true,
        voiceCloned: false,
        avatarSynthesized: false,
        providerLipSyncUsed: false,
        realtimeConversation: false,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      })
    } finally {
      db.close()
    }

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 240_000)

  it('accepts embedded subtitles via ffmpeg extraction and blocks missing manifest templates', async () => {
    const { dataRoot, base } = await setupHarness({ skipManifest: 'avatar-spokesperson' })
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const embeddedAsset = await uploadAsset(base, readFileSync(fixtures.embedded), 'talking-embedded.mp4', 'video/mp4')

    const templates = await api<{ templates: OpenMontageSpokespersonTemplateAvailability[] }>(base, '.openmontage.spokesperson.templates')
    expect(templates.status).toBe(200)
    expect(templates.data.templates.find((template) => template.pipeline === 'talking-head')?.available).toBe(true)
    const avatar = templates.data.templates.find((template) => template.pipeline === 'avatar-spokesperson')
    expect(avatar?.available).toBe(false)
    expect(avatar?.disabledReasons.join(' ')).toContain('avatar-spokesperson')

    const body = baseImportBody(embeddedAsset.id)
    const embedded = await api<OpenMontageSpokespersonImportResult>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-embedded-subtitle',
        title: '内嵌字幕口播剪辑',
        transcript: undefined,
      }),
    })
    expect(embedded.status, JSON.stringify(embedded.data)).toBe(201)
    const extraction = embedded.data.extraction as OpenMontageSpokespersonExtraction
    expect(extraction.transcript.origin).toBe('embedded_subtitle')
    expect(extraction.transcript.segmentCount).toBe(3)
    expect(extraction.transcript.speakers).toEqual(['说话人A', '说话人B'])
    expect(extraction.sourceVideo.assetId).toBe(embeddedAsset.id)
    expect(extraction.editPlan.segments).toHaveLength(2)

    const missingTranscript = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'spokesperson-embedded-none',
        transcript: { mode: 'none' },
      }),
    })
    expect(missingTranscript.status).toBe(422)
    expect(missingTranscript.data.code).toBe('SPOKESPERSON_TRANSCRIPT_REQUIRED')

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 180_000)

  it('disables talking-head when its manifest is missing', async () => {
    const { dataRoot, base } = await setupHarness({ skipManifest: 'talking-head' })
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoAsset = await uploadAsset(base, readFileSync(fixtures.video), 'talking-source.mp4', 'video/mp4')

    const templates = await api<{ templates: OpenMontageSpokespersonTemplateAvailability[] }>(base, '.openmontage.spokesperson.templates')
    expect(templates.status).toBe(200)
    const talking = templates.data.templates.find((template) => template.pipeline === 'talking-head')
    expect(talking?.available).toBe(false)
    expect(talking?.disabledReasons.join(' ')).toContain('talking-head')

    const blocked = await api<ErrorResponse>(base, '.openmontage.spokesperson.import', {
      method: 'POST',
      body: JSON.stringify({
        ...baseImportBody(videoAsset.id),
        clientRequestId: 'spokesperson-missing-manifest',
      }),
    })
    expect(blocked.status).toBe(422)
    expect(blocked.data.code).toBe('SPOKESPERSON_MANIFEST_INVALID')

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 120_000)
})
