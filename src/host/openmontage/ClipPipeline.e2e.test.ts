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
  OpenMontageClipPipelineImportDetail,
  OpenMontageClipPipelineImportResult,
  OpenMontageClipPipelineRenderOutput,
  OpenMontageClipTemplateAvailability,
  RenderOpenMontageClipPipelineResult,
} from '../../shared/openmontage/clipPipeline'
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
  const root = join(tmpdir(), `paipiange-om-clip-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const SRT = `1
00:00:00,000 --> 00:00:03,000
说话人A：大家好，今天聊聊三个关键方法。

2
00:00:03,000 --> 00:00:06,000
说话人B：第一，先明确核心目标。

3
00:00:06,000 --> 00:00:09,000
说话人A：第二，把结果拆成小步骤。

4
00:00:09,000 --> 00:00:12,000
说话人B：最后，坚持复盘才能看到真正结果。
`

const UNLABELED_SRT = `1
00:00:00,000 --> 00:00:03,000
第一段没有标注说话人。

2
00:00:03,000 --> 00:00:06,000
第二段也没有标注。

3
00:00:06,000 --> 00:00:09,000
第三段没有标注。

4
00:00:09,000 --> 00:00:12,000
第四段没有标注。
`

function makeFixtures(root: string): { video: string; srt: string; unlabeledSrt: string; embedded: string } {
  const dir = join(root, 'fixtures')
  mkdirSync(dir, { recursive: true })
  const video = join(dir, 'long-video.mp4')
  const srt = join(dir, 'long-video.srt')
  const unlabeledSrt = join(dir, 'unlabeled.srt')
  const embedded = join(dir, 'long-video-embedded.mp4')
  writeFileSync(srt, SRT, 'utf8')
  writeFileSync(unlabeledSrt, UNLABELED_SRT, 'utf8')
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
  return { video, srt, unlabeledSrt, embedded }
}

const CLIP_MANIFESTS: Record<string, Record<string, unknown>> = {
  'clip-factory': {
    name: 'clip-factory',
    version: '2.0',
    description: 'Clip factory long-video highlight pipeline (test fixture mirroring upstream schema)',
    category: 'video',
    stability: 'beta',
    required_skills: ['pipelines/media/editor'],
    compatible_playbooks: {
      recommended: ['clean-professional', 'flat-motion-graphics'],
      also_works: ['documentary'],
      custom_allowed: false,
    },
    stages: [
      {
        name: 'script',
        required_tools: ['transcriber'],
        optional_tools: ['scene_detect'],
        tools_available: ['scene_detect', 'frame_sampler'],
      },
      {
        name: 'assets',
        required_tools: ['subtitle_gen'],
        optional_tools: ['audio_enhance'],
        tools_available: ['subtitle_gen', 'audio_enhance'],
      },
      {
        name: 'compose',
        required_tools: ['video_compose', 'video_trimmer', 'audio_mixer'],
        optional_tools: ['audio_enhance', 'color_grade'],
        tools_available: ['video_compose', 'video_trimmer', 'audio_mixer', 'audio_enhance', 'color_grade'],
      },
    ],
  },
  'podcast-repurpose': {
    name: 'podcast-repurpose',
    version: '2.0',
    description: 'Podcast repurpose pipeline (test fixture mirroring upstream schema)',
    category: 'video',
    stability: 'beta',
    required_skills: ['pipelines/media/editor'],
    compatible_playbooks: {
      recommended: ['clean-professional', 'flat-motion-graphics'],
      also_works: [],
      custom_allowed: false,
    },
    stages: [
      {
        name: 'script',
        required_tools: ['transcriber'],
        optional_tools: ['audio_enhance'],
        tools_available: ['transcriber', 'audio_enhance'],
      },
      {
        name: 'assets',
        required_tools: ['subtitle_gen'],
        optional_tools: ['image_selector', 'diagram_gen', 'music_gen', 'audio_enhance'],
        tools_available: ['subtitle_gen', 'image_selector', 'diagram_gen', 'music_gen', 'audio_enhance'],
      },
      {
        name: 'scene_plan',
        optional_tools: ['frame_sampler'],
        tools_available: ['frame_sampler'],
      },
      {
        name: 'compose',
        required_tools: ['video_compose', 'audio_mixer'],
        optional_tools: ['video_trimmer', 'audio_enhance'],
        tools_available: ['video_compose', 'audio_mixer', 'video_trimmer', 'audio_enhance'],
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
  for (const [name, manifest] of Object.entries(CLIP_MANIFESTS)) {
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
      throw new Error(`unexpected external request during clip pipeline flow: ${url}`)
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

interface ExtractionLike {
  pipeline: 'clip-factory' | 'podcast-repurpose'
  aspectRatio: string
  width: number
  height: number
  fps: number
  sourceVideo: {
    assetId: string
    name: string
    license: string
    probe: { durationSec: number; width: number; height: number; hasAudio: boolean; hasVideo: boolean }
  }
  transcript: {
    origin: string
    language: string
    segmentCount: number
    speakerLabelsComplete: boolean
    speakers: string[]
    segments: Array<{ id: string; startSec: number; endSec: number; sourceStartTimecode: string; sourceEndTimecode: string; speaker: string; speakerLabeled: boolean; text: string }>
  }
  subtitlePolicy: { width: number; height: number; maxLines: number; maxCharsPerLine: number; sideMarginPx: number; bottomMarginPx: number; topMarginPx: number; fontSize: number; fontName: string }
  candidates: Array<{
    id: string
    order: number
    sourceStartSec: number
    sourceEndSec: number
    sourceStartTimecode: string
    sourceEndTimecode: string
    durationSec: number
    segmentIds: string[]
    speakers: string[]
    text: string
    subtitleLines: Array<{ segmentId: string; text: string; speaker: string; speakerLabeled: boolean; startSec: number; endSec: number }>
    selectionReason: string
    noFabricatedSpeech: boolean
    sourceTimecodePreserved: boolean
  }>
  provider: { activeProvider: string; paidCalls: boolean; remoteCalls: number; networkUsed: boolean; remoteRequested: string[] }
  budget: { estimatedCostMinor: number; paidCalls: boolean; remoteCalls: number; networkUsed: boolean }
  capabilities: { localOnly: boolean; transcriptMode: string; localRenderAvailable: boolean }
  warnings: string[]
}

describe('Clip factory / podcast repurpose product walkthrough API E2E (T49)', () => {
  it('extracts transcript-backed highlight candidates from a real long video, renders at least two playable vertical clips and serves bounded subtitles and media', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoBytes = readFileSync(fixtures.video)
    const srtBytes = readFileSync(fixtures.srt)
    const videoAsset = await uploadAsset(base, videoBytes, 'long-video.mp4', 'video/mp4')
    const srtAsset = await uploadAsset(base, srtBytes, 'long-video.srt', 'application/x-subrip')

    const templates = await api<{ templates: OpenMontageClipTemplateAvailability[]; paidCalls: boolean; remoteCalls: number; networkUsed: boolean; transcriptMode: string }>(base, '.openmontage.clip.templates')
    expect(templates.status).toBe(200)
    expect(templates.data).toMatchObject({ paidCalls: false, remoteCalls: 0, networkUsed: false, transcriptMode: 'embedded_or_provided_only' })
    expect(templates.data.templates.map((template) => template.pipeline)).toEqual(['clip-factory', 'podcast-repurpose'])
    for (const template of templates.data.templates) {
      expect(template.available, JSON.stringify(template)).toBe(true)
      expect(template.disabledReasons).toEqual([])
      expect(template.manifestName).toBe(template.pipeline)
      expect(template.rendererAvailable).toBe(true)
      expect(template.localTools).toEqual(expect.arrayContaining(['transcriber', 'subtitle_gen', 'video_compose', 'video_trimmer', 'audio_mixer']))
      expect(template.providerOptions.find((option) => option.value === 'local-ffmpeg-clips')?.available).toBe(true)
      expect(template.providerOptions.filter((option) => option.value.startsWith('remote')).every((option) => !option.available)).toBe(true)
    }

    const importBody = {
      clientRequestId: 'clip-factory-import-1',
      pipeline: 'clip-factory',
      title: '真实长视频切片测试',
      brief: '从授权长视频抽取两个可追溯的精彩片段',
      playbook: 'clean-professional',
      aspectRatio: '9:16',
      fps: 24,
      candidateCount: 2,
      minClipDurationSec: 3,
      maxClipDurationSec: 20,
      requestedProvider: 'local-ffmpeg-clips',
      sourceVideo: {
        assetId: videoAsset.id,
        license: 'owner-produced',
        author: '测试作者',
        usageNotes: '自有合成测试长视频，授权切片与字幕烧录',
      },
      transcript: { assetId: srtAsset.id },
      budget: { currency: 'CNY', capMinor: 1000 },
      sourceAssetIds: [videoAsset.id, srtAsset.id],
    }
    const imported = await api<OpenMontageClipPipelineImportResult>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data).toMatchObject({ paidCalls: false, remoteCalls: 0, networkUsed: false })
    const projectId = String(imported.data.project.id)
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(imported.data.project).toMatchObject({ sourceType: 'clip_pipeline', status: 'draft', pipeline: 'clip-factory' })
    const extraction = imported.data.extraction as unknown as ExtractionLike
    expect(extraction.pipeline).toBe('clip-factory')
    expect(extraction.aspectRatio).toBe('9:16')
    expect(extraction.width).toBe(720)
    expect(extraction.height).toBe(1280)
    expect(extraction.fps).toBe(24)
    expect(extraction.sourceVideo).toMatchObject({ assetId: videoAsset.id, name: 'long-video.mp4', license: 'owner-produced' })
    expect(extraction.sourceVideo.probe).toMatchObject({ width: 640, height: 360, hasAudio: true, hasVideo: true })
    expect(extraction.sourceVideo.probe.durationSec).toBeGreaterThanOrEqual(11.5)
    expect(extraction.transcript).toMatchObject({ origin: 'provided_srt', language: 'zh-CN', segmentCount: 4, speakerLabelsComplete: true })
    expect(extraction.transcript.speakers).toEqual(['说话人A', '说话人B'])
    expect(extraction.transcript.segments.map((segment) => [segment.startSec, segment.endSec, segment.sourceStartTimecode, segment.sourceEndTimecode, segment.speaker])).toEqual([
      [0, 3, '00:00:00.000', '00:00:03.000', '说话人A'],
      [3, 6, '00:00:03.000', '00:00:06.000', '说话人B'],
      [6, 9, '00:00:06.000', '00:00:09.000', '说话人A'],
      [9, 12, '00:00:09.000', '00:00:12.000', '说话人B'],
    ])
    expect(extraction.candidates.length).toBeGreaterThanOrEqual(2)
    const segmentsById = new Map(extraction.transcript.segments.map((segment) => [segment.id, segment]))
    for (const candidate of extraction.candidates) {
      const first = segmentsById.get(candidate.segmentIds[0])!
      const last = segmentsById.get(candidate.segmentIds[candidate.segmentIds.length - 1])!
      expect(candidate.text).toBe(candidate.segmentIds.map((id) => segmentsById.get(id)!.text).join(' '))
      expect(candidate.sourceStartSec).toBe(first.startSec)
      expect(candidate.sourceEndSec).toBe(last.endSec)
      expect(candidate.sourceStartTimecode).toBe(first.sourceStartTimecode)
      expect(candidate.sourceEndTimecode).toBe(last.sourceEndTimecode)
      expect(candidate.noFabricatedSpeech).toBe(true)
      expect(candidate.sourceTimecodePreserved).toBe(true)
      expect(candidate.subtitleLines.map((line) => line.segmentId)).toEqual(candidate.segmentIds)
      expect(candidate.selectionReason).toContain('seg-')
    }
    expect(extraction.subtitlePolicy).toMatchObject({ width: 720, height: 1280, maxLines: 3 })
    expect(extraction.provider).toMatchObject({ activeProvider: 'local-ffmpeg-clips', paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(extraction.provider.remoteRequested).toEqual(expect.arrayContaining(['scene_detect']))
    expect(extraction.budget).toMatchObject({ estimatedCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(extraction.capabilities).toMatchObject({ localOnly: true, transcriptMode: 'embedded_or_provided_only', localRenderAvailable: true })

    const duplicate = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'clip-factory-import-dup' }),
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicate.data.details?.existingProjectId).toBe(projectId)

    const detail = await api<OpenMontageClipPipelineImportDetail>(base, `.openmontage.clip.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect((detail.data.extraction as unknown as ExtractionLike).pipeline).toBe('clip-factory')
    expect(detail.data.render).toBeNull()
    expect(detail.data.renderOptions.rendererAvailable).toBe(true)

    const gate = await api<ErrorResponse>(base, `.openmontage.clip.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'clip-factory-render-noapprove' }),
    })
    expect(gate.status).toBe(409)
    expect(gate.data.code).toBe('CLIP_PIPELINE_PLAN_NOT_APPROVED')

    const rendered = await api<RenderOpenMontageClipPipelineResult>(base, `.openmontage.clip.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'clip-factory-render-1', approvePlan: true }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data).toMatchObject({ paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(rendered.data.render.status).toBe('succeeded')
    expect(rendered.data.render.approved).toBe(true)
    const output = rendered.data.render.output as OpenMontageClipPipelineRenderOutput
    expect(output).toBeTruthy()
    expect(output.candidateCount).toBeGreaterThanOrEqual(2)
    expect(output.candidateCount).toBe(extraction.candidates.length)
    expect(output.candidates.length).toBe(output.candidateCount)
    expect(output.transcriptOrigin).toBe('provided_srt')
    expect(output.licenseCount).toBe(1)
    expect(output.totalDurationSeconds).toBeGreaterThanOrEqual(6)
    expect(output.transcriptPath).toBe('renders/clip-pipeline/transcript.srt')
    expect(existsSync(projectFile(dataRoot, projectId, output.transcriptPath))).toBe(true)
    expect(readFileSync(projectFile(dataRoot, projectId, output.transcriptPath), 'utf8')).toContain('说话人A：大家好，今天聊聊三个关键方法。')

    for (const candidate of output.candidates) {
      const planned = extraction.candidates.find((item) => item.id === candidate.candidateId)!
      expect(planned).toBeTruthy()
      const file = projectFile(dataRoot, projectId, candidate.path)
      expect(existsSync(file)).toBe(true)
      const bytes = readFileSync(file)
      expect(sha256(bytes)).toBe(candidate.sha256)
      expect(bytes.length).toBe(candidate.sizeBytes)
      const probed = probeMedia(file)
      expect(probed).toMatchObject({ width: 720, height: 1280, hasVideo: true, hasAudio: true, video: 'h264' })
      expect(Math.abs(probed.duration - planned.durationSec)).toBeLessThanOrEqual(Math.max(0.5, planned.durationSec * 0.08))
      expect(candidate).toMatchObject({
        width: 720,
        height: 1280,
        fps: 24,
        sourceStartSec: planned.sourceStartSec,
        sourceEndSec: planned.sourceEndSec,
        sourceStartTimecode: planned.sourceStartTimecode,
        sourceEndTimecode: planned.sourceEndTimecode,
        segmentIds: planned.segmentIds,
        speakers: planned.speakers,
        subtitleWithinBounds: true,
        sourceTimecodePreserved: true,
        noFabricatedSpeech: true,
      })
      expect(candidate.subtitlePath).toBe(`renders/clip-pipeline/candidates/${candidate.candidateId}.ass`)
      expect(candidate.subtitleSrtPath).toBe(`renders/clip-pipeline/candidates/${candidate.candidateId}.srt`)
      const assText = readFileSync(projectFile(dataRoot, projectId, candidate.subtitlePath), 'utf8')
      expect(assText).toContain('PlayResX: 720')
      expect(assText).toContain('PlayResY: 1280')
      expect(assText).toContain('WrapStyle: 2')
      expect(assText).toContain(`,2,${extraction.subtitlePolicy.sideMarginPx},${extraction.subtitlePolicy.sideMarginPx},${extraction.subtitlePolicy.bottomMarginPx},1`)
      const dialogueLines = assText.split('\n').filter((line) => line.startsWith('Dialogue:'))
      expect(dialogueLines).toHaveLength(candidate.subtitleEventCount)
      let renderedSubtitleText = ''
      for (const line of dialogueLines) {
        const fields = line.split(',')
        expect(fields.length).toBeGreaterThanOrEqual(10)
        const start = Number(fields[1].split(':')[2])
        const end = Number(fields[2].split(':')[2])
        expect(start).toBeGreaterThanOrEqual(0)
        expect(end).toBeGreaterThanOrEqual(start)
        expect(end).toBeLessThanOrEqual(planned.durationSec + 0.5)
        const text = fields.slice(9).join(',').replace(/\{\\[^}]+\}/g, '')
        const visualLines = text.split('\\N')
        expect(visualLines.length).toBeLessThanOrEqual(extraction.subtitlePolicy.maxLines)
        for (const visualLine of visualLines) {
          expect([...visualLine].length).toBeLessThanOrEqual(extraction.subtitlePolicy.maxCharsPerLine)
        }
        renderedSubtitleText += visualLines.join('')
      }
      const expectedSubtitleText = planned.subtitleLines
        .map((line) => `${line.speakerLabeled && line.speaker !== '未标注' ? `${line.speaker}：` : ''}${line.text}`)
        .join('')
      expect(renderedSubtitleText).toBe(expectedSubtitleText)
      const localSrt = readFileSync(projectFile(dataRoot, projectId, candidate.subtitleSrtPath), 'utf8')
      expect(localSrt).toContain('-->')
      expect(localSrt).toContain(planned.subtitleLines[0].text.slice(0, 4))
    }

    const sourcesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.sourcesPath), 'utf8'))
    expect(sourcesJson.declarations).toMatchObject({
      renderRuntime: 'local-ffmpeg-clips',
      localOnly: true,
      sourceVideoReal: true,
      userUploadedSource: true,
      transcriptFromEmbeddedOrProvided: true,
      transcriptOrigin: 'provided_srt',
      speechFabricated: false,
      speakerFabricated: false,
      subtitleBurnedIn: true,
      subtitleWithinBounds: true,
      remoteProvidersUsed: [],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(sourcesJson.output.candidateCount).toBe(output.candidateCount)
    const candidatesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.candidatesPath), 'utf8'))
    expect(candidatesJson.candidates).toHaveLength(output.candidateCount)
    expect(candidatesJson.outputs).toHaveLength(output.candidateCount)
    const licensesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.licensesPath), 'utf8'))
    expect(licensesJson.licenses[0]).toMatchObject({ license: 'owner-produced', declared: true })
    expect(JSON.stringify(licensesJson)).not.toContain('sk-')
    const budgetJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.budgetPath), 'utf8'))
    expect(budgetJson).toMatchObject({ actualCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false })

    const firstCandidate = output.candidates[0]
    const secondCandidate = output.candidates[1]
    const firstFileBytes = readFileSync(projectFile(dataRoot, projectId, firstCandidate.path))
    const firstMedia = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${firstCandidate.candidateId}`)
    expect(firstMedia.status).toBe(200)
    expect(firstMedia.headers.get('content-type')).toBe('video/mp4')
    expect(firstMedia.headers.get('accept-ranges')).toBe('bytes')
    expect(Buffer.from(await firstMedia.arrayBuffer()).equals(firstFileBytes)).toBe(true)

    const defaultMedia = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}`)
    expect(defaultMedia.status).toBe(200)
    expect(Buffer.from(await defaultMedia.arrayBuffer()).equals(firstFileBytes)).toBe(true)

    const secondMedia = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${secondCandidate.candidateId}`)
    expect(secondMedia.status).toBe(200)
    expect(Buffer.from(await secondMedia.arrayBuffer()).equals(readFileSync(projectFile(dataRoot, projectId, secondCandidate.path)))).toBe(true)

    const range = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${firstCandidate.candidateId}`, { headers: { Range: 'bytes=0-99' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe(`bytes 0-99/${firstFileBytes.length}`)
    expect(Buffer.from(await range.arrayBuffer()).length).toBe(100)

    const head = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${firstCandidate.candidateId}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${secondCandidate.candidateId}&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    expect(download.headers.get('content-disposition')).toContain(secondCandidate.fileName)
    await download.arrayBuffer()

    const invalidRange = await rawFetch(base, `.openmontage.clip.render.media?id=${projectId}&candidate=${firstCandidate.candidateId}`, { headers: { Range: `bytes=${firstFileBytes.length + 1000}-` } })
    expect(invalidRange.status).toBe(416)

    const unknownCandidate = await api<ErrorResponse>(base, `.openmontage.clip.render.media?id=${projectId}&candidate=candidate-99`)
    expect(unknownCandidate.status).toBe(422)
    expect(unknownCandidate.data.code).toBe('CLIP_PIPELINE_INVALID')

    const importedAgain = await api<OpenMontageClipPipelineImportDetail>(base, `.openmontage.clip.import?id=${projectId}`)
    expect(importedAgain.status).toBe(200)
    expect(importedAgain.data.render?.status).toBe('succeeded')
    expect(importedAgain.data.render?.output?.candidates).toHaveLength(output.candidateCount)
    expect(importedAgain.data.render?.output?.candidates[0].sha256).toBe(firstCandidate.sha256)

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 240_000)

  it('supports podcast-repurpose with pasted timestamped transcript, embedded subtitles and rejects unlabeled/no-timecode transcripts', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoAsset = await uploadAsset(base, readFileSync(fixtures.video), 'long-video.mp4', 'video/mp4')
    const embeddedBytes = readFileSync(fixtures.embedded)
    const embeddedAsset = await uploadAsset(base, embeddedBytes, 'long-video-embedded.mp4', 'video/mp4')

    const podcastBody = {
      clientRequestId: 'podcast-import-1',
      pipeline: 'podcast-repurpose',
      title: '播客切片再利用测试',
      brief: '保留说话人与原时间码的播客切片',
      playbook: 'clean-professional',
      aspectRatio: '16:9',
      fps: 12,
      candidateCount: 2,
      minClipDurationSec: 3,
      maxClipDurationSec: 20,
      sourceVideo: { assetId: videoAsset.id, license: 'CC-BY-4.0', author: '测试主播', licenseUrl: 'https://example.com/license', usageNotes: '公开测试长视频' },
      transcript: { text: SRT },
      budget: { currency: 'CNY', capMinor: 500 },
    }
    const podcast = await api<OpenMontageClipPipelineImportResult>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify(podcastBody),
    })
    expect(podcast.status, JSON.stringify(podcast.data)).toBe(201)
    const podcastId = String(podcast.data.project.id)
    const podcastExtraction = podcast.data.extraction as unknown as ExtractionLike
    expect(podcastExtraction.pipeline).toBe('podcast-repurpose')
    expect(podcastExtraction.aspectRatio).toBe('16:9')
    expect(podcastExtraction.width).toBe(1280)
    expect(podcastExtraction.height).toBe(720)
    expect(podcastExtraction.transcript.origin).toBe('provided_srt')
    expect(podcastExtraction.transcript.speakers).toEqual(['说话人A', '说话人B'])
    expect(podcastExtraction.candidates.length).toBeGreaterThanOrEqual(2)

    const podcastRendered = await api<RenderOpenMontageClipPipelineResult>(base, `.openmontage.clip.render?id=${podcastId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'podcast-render-1', approvePlan: true }),
    })
    expect(podcastRendered.status, JSON.stringify(podcastRendered.data)).toBe(200)
    const podcastOutput = podcastRendered.data.render.output!
    expect(podcastOutput.candidateCount).toBeGreaterThanOrEqual(2)
    for (const candidate of podcastOutput.candidates) {
      const probed = probeMedia(projectFile(dataRoot, podcastId, candidate.path))
      expect(probed).toMatchObject({ width: 1280, height: 720, hasVideo: true, hasAudio: true })
      expect(candidate.speakers.every((speaker) => speaker !== '未标注')).toBe(true)
      expect(candidate.subtitleWithinBounds).toBe(true)
      expect(candidate.noFabricatedSpeech).toBe(true)
    }

    const embedded = await api<OpenMontageClipPipelineImportResult>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({
        ...podcastBody,
        clientRequestId: 'podcast-import-embedded',
        title: '内嵌字幕播客切片',
        sourceVideo: { assetId: embeddedAsset.id, license: 'owner-produced' },
        transcript: undefined,
      }),
    })
    expect(embedded.status, JSON.stringify(embedded.data)).toBe(201)
    const embeddedExtraction = embedded.data.extraction as unknown as ExtractionLike
    expect(embeddedExtraction.transcript.origin).toBe('embedded_subtitle')
    expect(embeddedExtraction.transcript.segmentCount).toBe(4)
    expect(embeddedExtraction.transcript.speakers).toEqual(['说话人A', '说话人B'])
    expect(embeddedExtraction.sourceVideo.assetId).toBe(embeddedAsset.id)

    const common = {
      ...podcastBody,
      playbook: 'clean-professional',
      aspectRatio: '9:16',
      fps: 12,
      sourceVideo: { assetId: videoAsset.id, license: 'owner-produced' },
    }
    const unlabeledSrtAsset = await uploadAsset(base, readFileSync(fixtures.unlabeledSrt), 'unlabeled.srt', 'application/x-subrip')

    const unlabeled = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'podcast-invalid-unlabeled', transcript: { assetId: unlabeledSrtAsset.id } }),
    })
    expect(unlabeled.status).toBe(422)
    expect(unlabeled.data.code).toBe('CLIP_PIPELINE_TRANSCRIPT_INVALID')

    const missingTranscript = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'podcast-invalid-missing-transcript', transcript: { mode: 'none' } }),
    })
    expect(missingTranscript.status).toBe(422)
    expect(missingTranscript.data.code).toBe('CLIP_PIPELINE_TRANSCRIPT_REQUIRED')

    const noEmbedded = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'podcast-invalid-no-embedded', transcript: undefined }),
    })
    expect(noEmbedded.status).toBe(422)
    expect(noEmbedded.data.code).toBe('CLIP_PIPELINE_TRANSCRIPT_REQUIRED')

    const plainText = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'podcast-invalid-plain-text', transcript: { text: '只有纯文本，没有任何时间码，不能虚构时间码或说话内容。' } }),
    })
    expect(plainText.status).toBe(422)
    expect(plainText.data.code).toBe('CLIP_PIPELINE_TRANSCRIPT_REQUIRED')

    const noLicense = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'clip-invalid-license', sourceVideo: { assetId: videoAsset.id, license: 'unknown' }, transcript: { text: SRT } }),
    })
    expect(noLicense.status).toBe(422)
    expect(noLicense.data.code).toBe('CLIP_PIPELINE_LICENSE_REQUIRED')

    const remoteProvider = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'clip-invalid-provider', requestedProvider: 'remote-generation', transcript: { text: SRT } }),
    })
    expect(remoteProvider.status).toBe(422)
    expect(remoteProvider.data.code).toBe('CLIP_PIPELINE_PROVIDER_UNAVAILABLE')

    const missingAsset = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({ ...common, clientRequestId: 'clip-invalid-asset', sourceVideo: { assetId: 'missing-asset', license: 'owner-produced' }, transcript: { text: SRT } }),
    })
    expect(missingAsset.status).toBe(422)
    expect(missingAsset.data.code).toBe('CLIP_PIPELINE_SOURCE_INVALID')

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 240_000)

  it('reports disabled templates when manifests are missing and blocks unavailable pipeline imports', async () => {
    const { dataRoot, base } = await setupHarness({ skipManifest: 'podcast-repurpose' })
    const externalCalls = interceptExternalFetch(base)
    const fixtures = makeFixtures(dataRoot)
    const videoAsset = await uploadAsset(base, readFileSync(fixtures.video), 'long-video.mp4', 'video/mp4')

    const templates = await api<{ templates: OpenMontageClipTemplateAvailability[] }>(base, '.openmontage.clip.templates')
    expect(templates.status).toBe(200)
    const podcastTemplate = templates.data.templates.find((template) => template.pipeline === 'podcast-repurpose')
    expect(podcastTemplate).toMatchObject({ pipeline: 'podcast-repurpose', available: false })
    expect(podcastTemplate?.disabledReasons.join(' ')).toContain('podcast-repurpose')
    expect(templates.data.templates.find((template) => template.pipeline === 'clip-factory')?.available).toBe(true)

    const disabledImport = await api<ErrorResponse>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'clip-disabled-template',
        pipeline: 'podcast-repurpose',
        sourceVideo: { assetId: videoAsset.id, license: 'owner-produced' },
        transcript: { text: SRT },
      }),
    })
    expect(disabledImport.status).toBe(422)
    expect(disabledImport.data.code).toBe('CLIP_PIPELINE_MANIFEST_INVALID')

    const factoryImport = await api<OpenMontageClipPipelineImportResult>(base, '.openmontage.clip.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'clip-factory-only-manifest',
        pipeline: 'clip-factory',
        aspectRatio: '9:16',
        fps: 24,
        candidateCount: 2,
        minClipDurationSec: 3,
        maxClipDurationSec: 20,
        sourceVideo: { assetId: videoAsset.id, license: 'owner-produced' },
        transcript: { text: SRT },
      }),
    })
    expect(factoryImport.status, JSON.stringify(factoryImport.data)).toBe(201)
    expect((factoryImport.data.extraction as unknown as ExtractionLike).pipeline).toBe('clip-factory')

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 120_000)
})
