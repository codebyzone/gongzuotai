import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageDubTemplateAvailability,
  OpenMontageLocalizationDubImportDetail,
  OpenMontageLocalizationDubImportResult,
  RenderOpenMontageLocalizationDubResult,
} from '../../shared/openmontage/localizationDub'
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
  const root = join(tmpdir(), `paipiange-om-localization-dub-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

const SRT = `1
00:00:00,000 --> 00:00:04,000
大家好，这是虚构授权的产品介绍短片。

2
00:00:04,000 --> 00:00:08,000
请跟随镜头了解完整的使用方法。
`

function makeFixtureVideo(root: string): string {
  const dir = join(root, 'fixtures')
  mkdirSync(dir, { recursive: true })
  const video = join(dir, 'localization-source.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=8',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', video,
  ])
  return video
}

const LOCALIZATION_DUB_MANIFEST = {
  name: 'localization-dub',
  version: '2.0',
  description: 'Video localization and dubbing pipeline (test fixture mirroring upstream schema)',
  category: 'localization',
  stability: 'beta',
  required_skills: [],
  compatible_playbooks: {
    recommended: ['clean-professional'],
    also_works: ['flat-motion-graphics'],
    custom_allowed: true,
  },
  stages: [
    { name: 'script', required_tools: ['transcriber', 'subtitle_gen'], tools_available: [] },
    {
      name: 'compose',
      required_tools: ['tts_selector', 'video_compose', 'audio_mixer'],
      optional_tools: ['lip_sync', 'audio_enhance'],
    },
  ],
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

function writeEngineRepo(dataRoot: string, options: { skipManifest?: boolean } = {}): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  if (!options.skipManifest) {
    writeFileSync(join(repoDir, 'pipeline_defs', 'localization-dub.yaml'), JSON.stringify(LOCALIZATION_DUB_MANIFEST, null, 2), 'utf8')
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

async function startServer(routesOrHandler: Map<string, RouteHandler> | RouteHandler): Promise<{ server: ReturnType<typeof createServer>; base: string }> {
  const handler = typeof routesOrHandler === 'function'
    ? routesOrHandler
    : async (req: IncomingMessage, res: ServerResponse) => {
        const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
        const matched = routesOrHandler.get(path)
        if (!matched) {
          res.statusCode = 404
          res.end('not found')
          return
        }
        await matched(req, res)
      }
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((cause) => {
      res.statusCode = 500
      res.end(cause instanceof Error ? cause.message : String(cause))
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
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

async function setupHarness(options: { skipManifest?: boolean } = {}) {
  const dataRoot = makeTempRoot()
  writeEngineRepo(dataRoot, options)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: syntheticProbe,
  })
  const { base } = await startServer(harness.routes)
  return { dataRoot, base }
}

function interceptExternalFetch(allowedPrefixes: string[]): string[] {
  const externalCalls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!allowedPrefixes.some((prefix) => url.startsWith(prefix))) {
      externalCalls.push(url)
      throw new Error(`unexpected external request during localization-dub flow: ${url}`)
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

const TRANSLATIONS: Record<string, string> = {
  'seg-001': 'Hello everyone, this is a fictional authorized product video.',
  'seg-002': 'Please follow the camera to learn how to use it.',
}

async function startMockTranslationServer(): Promise<{ base: string; calls: string[]; authHeaders: string[] }> {
  const calls: string[] = []
  const authHeaders: string[] = []
  const { base } = await startServer(async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (req.method !== 'POST' || path !== '/v1/chat/completions') {
      res.statusCode = 404
      res.end('not found')
      return
    }
    calls.push(path)
    authHeaders.push(String(req.headers.authorization ?? ''))
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      model?: string
      messages?: Array<{ role?: string; content?: string }>
    }
    const user = body.messages?.find((message) => message.role === 'user')
    const parsedUser = JSON.parse(user?.content ?? '{}') as { segments?: Array<{ id?: string }> }
    const translations = (parsedUser.segments ?? []).map((segment) => ({
      id: String(segment.id ?? ''),
      text: TRANSLATIONS[String(segment.id ?? '')] ?? 'Localized subtitle line.',
    }))
    const payload = {
      id: 'chatcmpl-local-test',
      object: 'chat.completion',
      model: body.model ?? 'muse-spark',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: JSON.stringify({ translations }) },
        finish_reason: 'stop',
      }],
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(payload))
  })
  return { base, calls, authHeaders }
}

function baseImportBody(videoAssetId: string, voiceId: string) {
  return {
    pipeline: 'localization-dub',
    title: '虚构授权产品短片翻译配音测试',
    brief: '把虚构中文产品短片翻译为英文、按源时序合成英文配音并输出双语字幕与独立原语版本',
    playbook: 'clean-professional',
    targetLanguage: 'en-US',
    sourceLanguage: 'auto',
    requestedProvider: 'local-ffmpeg-dub',
    requestedTtsProvider: 'local-windows-sapi',
    requestedVoiceId: voiceId,
    sourceVideo: {
      assetId: videoAssetId,
      license: 'owner-produced',
      author: '虚构创作者',
      usageNotes: '自有虚构授权测试短片，允许翻译、配音与字幕烧录',
    },
    transcript: { mode: 'pasted', text: SRT },
    consent: {
      sourceRightsAuthorized: true,
      translationAuthorized: true,
      voiceSynthesisAuthorized: true,
      costConfirmed: true,
      consentNotes: '虚构授权人已确认源画面、源语音、翻译改编与本机 TTS 配音授权。',
    },
    budget: { currency: 'CNY', capMinor: 1000 },
  }
}

const hasFfmpeg = hasFfmpegTools()
const hasWindowsSapi = hasWindowsSapiTts()

describe('localization-dub video localization E2E (T51)', () => {
  it.skipIf(!hasWindowsSapi || !hasFfmpeg)('imports, validates review gates, renders dual-language versions with real loopback translation, SAPI TTS and FFmpeg, and persists records', async () => {
    const { dataRoot, base } = await setupHarness()
    const mock = await startMockTranslationServer()
    const externalCalls = interceptExternalFetch([base, mock.base])

    const backend = await api<{ backend: { id: string; kind: string } }>(base, '.backend', {
      method: 'POST',
      body: JSON.stringify({
        name: '本机回环翻译测试',
        kind: 'muse2api',
        muse: {
          baseUrl: mock.base,
          chatModel: 'muse-spark',
          capabilities: { image: false, video: false, chat: true },
          concurrency: 1,
        },
      }),
    })
    expect(backend.status, JSON.stringify(backend.data)).toBe(201)
    expect(backend.data.backend.kind).toBe('muse2api')

    const templates = await api<{
      templates: Array<OpenMontageDubTemplateAvailability & { label: string; languages: Array<{ value: string; label: string }> }>
      paidCalls: boolean
      remoteCalls: number
      networkUsed: boolean
      localOnly: boolean
    }>(base, '.openmontage.localization.templates')
    expect(templates.status).toBe(200)
    expect(templates.data.paidCalls).toBe(false)
    expect(templates.data.remoteCalls).toBe(0)
    expect(templates.data.networkUsed).toBe(false)
    expect(templates.data.localOnly).toBe(true)
    const template = templates.data.templates[0]
    expect(template.label).toBe('视频翻译与配音')
    expect(template.available).toBe(true)
    expect(template.disabledReasons).toEqual([])
    expect(template.manifestName).toBe('localization-dub')
    expect(template.manifestVersion).toBe('2.0')
    expect(template.rendererAvailable).toBe(true)
    expect(template.translationAvailable).toBe(true)
    expect(template.translationProvider?.backendKind).toBe('muse2api')
    expect(template.translationProvider?.loopback).toBe(true)
    expect(template.ttsAvailable).toBe(true)
    expect(template.lipSyncMode).toBe('lipsync_disabled_unverified')
    expect(template.providerOptions.find((option) => option.value === 'lip-sync-provider')?.available).toBe(false)
    const ttsProvider = template.ttsProviders.find((provider) => provider.voices.some((voice) => voice.language === 'en-US'))
    expect(ttsProvider).toBeTruthy()
    const enVoice = ttsProvider!.voices.find((voice) => voice.language === 'en-US')!

    const videoFile = makeFixtureVideo(dataRoot)
    const asset = await uploadAsset(base, readFileSync(videoFile), 'localization-source.mp4', 'video/mp4')
    const body = baseImportBody(asset.id, enVoice.id)

    const missingConsent = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-no-consent', consent: { ...body.consent, sourceRightsAuthorized: false } }),
    })
    expect(missingConsent.status).toBe(422)
    expect(missingConsent.data.code).toBe('LOCALIZATION_DUB_CONSENT_REQUIRED')

    const missingTranslationConsent = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-no-translation-consent', consent: { ...body.consent, translationAuthorized: false } }),
    })
    expect(missingTranslationConsent.status).toBe(422)
    expect(missingTranslationConsent.data.code).toBe('LOCALIZATION_DUB_CONSENT_REQUIRED')

    const missingVoiceConsent = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-no-voice-consent', consent: { ...body.consent, voiceSynthesisAuthorized: false } }),
    })
    expect(missingVoiceConsent.status).toBe(422)
    expect(missingVoiceConsent.data.code).toBe('LOCALIZATION_DUB_CONSENT_REQUIRED')

    const missingCost = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-no-cost', consent: { ...body.consent, costConfirmed: false } }),
    })
    expect(missingCost.status).toBe(422)
    expect(missingCost.data.code).toBe('LOCALIZATION_DUB_COST_NOT_CONFIRMED')

    const missingLicense = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'dub-no-license',
        sourceVideo: { ...body.sourceVideo, license: 'unknown' },
      }),
    })
    expect(missingLicense.status).toBe(422)
    expect(missingLicense.data.code).toBe('LOCALIZATION_DUB_LICENSE_REQUIRED')

    const noTimecode = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({
        ...body,
        clientRequestId: 'dub-no-timecode',
        transcript: { mode: 'pasted', text: '大家好这是没有时间码的文本' },
      }),
    })
    expect(noTimecode.status).toBe(422)
    expect(noTimecode.data.code).toBe('LOCALIZATION_DUB_TRANSCRIPT_REQUIRED')

    const sameLanguage = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-same-language', sourceLanguage: 'zh-CN', targetLanguage: 'zh-CN' }),
    })
    expect(sameLanguage.status).toBe(422)
    expect(sameLanguage.data.code).toBe('LOCALIZATION_DUB_LANGUAGE_INVALID')

    const lipSyncProvider = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-lipsync-provider', requestedProvider: 'lip-sync-provider' }),
    })
    expect(lipSyncProvider.status).toBe(422)
    expect(lipSyncProvider.data.code).toBe('LOCALIZATION_DUB_PROVIDER_UNAVAILABLE')

    expect(mock.calls).toHaveLength(0)

    const imported = await api<OpenMontageLocalizationDubImportResult>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-import-1' }),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.remoteCalls).toBe(0)
    expect(imported.data.networkUsed).toBe(false)
    expect(mock.calls).toEqual(['/v1/chat/completions'])
    const projectId = String(imported.data.project.id)
    expect(imported.data.project.pipeline).toBe('localization-dub')
    expect(imported.data.project.sourceType).toBe('localization_dub')
    const extraction = imported.data.extraction
    expect(extraction.sourceLanguage).toBe('zh-CN')
    expect(extraction.targetLanguage).toBe('en-US')
    expect(extraction.transcript.origin).toBe('provided_srt')
    expect(extraction.transcript.segmentCount).toBe(2)
    expect(extraction.translation.callCount).toBe(1)
    expect(extraction.translation.backend.backendKind).toBe('muse2api')
    expect(extraction.translation.backend.loopback).toBe(true)
    expect(extraction.translation.segments.map((segment) => segment.translatedText)).toEqual([
      TRANSLATIONS['seg-001'],
      TRANSLATIONS['seg-002'],
    ])
    expect(extraction.alignmentPlan.segments).toHaveLength(2)
    expect(extraction.alignmentPlan.totalDurationSec).toBeCloseTo(8, 1)
    expect(extraction.alignmentPlan.segments[0].startSec).toBe(0)
    expect(extraction.alignmentPlan.segments[1].startSec).toBe(4)
    expect(extraction.consent.sourceRightsAuthorized).toBe(true)
    expect(extraction.consent.translationAuthorized).toBe(true)
    expect(extraction.consent.voiceSynthesisAuthorized).toBe(true)
    expect(extraction.consent.costConfirmed).toBe(true)
    expect(extraction.budget.estimatedCostMinor).toBe(0)
    expect(extraction.budget.paidCalls).toBe(false)
    expect(extraction.provider.mode).toBe('local_ffmpeg_localization_dub')
    expect(extraction.provider.ttsProviderId).toBe(ttsProvider!.providerId)
    expect(extraction.provider.ttsVoiceId).toBe(enVoice.id)
    expect(extraction.provider.lipSync.available).toBe(false)
    expect(extraction.provider.voiceCloned).toBe(false)
    expect(extraction.provider.paidCalls).toBe(false)
    expect(extraction.capabilities.localOnly).toBe(true)
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.networkUsed).toBe(false)

    const duplicate = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...body, clientRequestId: 'dub-import-dup' }),
    })
    expect(duplicate.status).toBe(409)

    const detail = await api<OpenMontageLocalizationDubImportDetail>(base, `.openmontage.localization.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data.projectId).toBe(projectId)
    expect(detail.data.snapshot.sourceType).toBe('localization_dub')
    expect(detail.data.extraction.translation.segments).toHaveLength(2)
    expect(detail.data.render).toBeNull()
    expect(detail.data.renderOptions.rendererAvailable).toBe(true)
    expect(detail.data.renderOptions.reviewRequired).toBe(true)
    expect(detail.data.renderOptions.lipSyncAvailable).toBe(false)

    const notApproved = await api<ErrorResponse>(base, `.openmontage.localization.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'dub-render-no-approve', translationReviewConfirmed: true, timingReviewConfirmed: true, pronunciationReviewConfirmed: true }),
    })
    expect(notApproved.status).toBe(409)
    expect(notApproved.data.code).toBe('LOCALIZATION_DUB_PLAN_NOT_APPROVED')

    for (const [label, flags] of Object.entries({
      translation: { approvePlan: true, translationReviewConfirmed: false, timingReviewConfirmed: true, pronunciationReviewConfirmed: true },
      timing: { approvePlan: true, translationReviewConfirmed: true, timingReviewConfirmed: false, pronunciationReviewConfirmed: true },
      pronunciation: { approvePlan: true, translationReviewConfirmed: true, timingReviewConfirmed: true, pronunciationReviewConfirmed: false },
    })) {
      const blocked = await api<ErrorResponse>(base, `.openmontage.localization.render?id=${projectId}`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: `dub-render-missing-${label}`, ...flags }),
      })
      expect(blocked.status).toBe(409)
      expect(blocked.data.code).toBe('LOCALIZATION_DUB_REVIEW_REQUIRED')
    }

    const rendered = await api<RenderOpenMontageLocalizationDubResult>(base, `.openmontage.localization.render?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'dub-render-1',
        approvePlan: true,
        translationReviewConfirmed: true,
        timingReviewConfirmed: true,
        pronunciationReviewConfirmed: true,
      }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    const render = rendered.data.render
    expect(render.status).toBe('succeeded')
    expect(render.approved).toBe(true)
    expect(render.translationReviewConfirmed).toBe(true)
    expect(render.timingReviewConfirmed).toBe(true)
    expect(render.pronunciationReviewConfirmed).toBe(true)
    expect(render.error).toBeNull()
    expect(render.paidCalls).toBe(false)
    expect(render.networkUsed).toBe(false)
    const output = render.output!
    expect(output).toBeTruthy()
    expect(output.subtitleWithinBounds).toBe(true)
    expect(output.allSegmentsWithinTiming).toBe(true)
    expect(output.sourceTimingPreserved).toBe(true)
    expect(output.originalAudioReplaced).toBe(true)
    expect(output.originalAudioRetained).toBe(false)
    expect(output.voiceCloned).toBe(false)
    expect(output.providerLipSyncUsed).toBe(false)
    expect(output.translationActual).toBe(true)
    expect(output.translationSourceSegmentsPreserved).toBe(true)
    expect(output.sourceLanguage).toBe('zh-CN')
    expect(output.targetLanguage).toBe('en-US')
    expect(output.subtitleLineCount).toBeGreaterThanOrEqual(2)
    expect(output.subtitleEventCount).toBeGreaterThanOrEqual(2)
    expect(output.segments).toHaveLength(2)
    expect(output.segments.every((segment) => segment.withinSegment)).toBe(true)
    expect(output.segments.every((segment) => segment.ttsLanguage === 'en-US')).toBe(true)
    expect(output.review.required).toBe(true)
    expect(output.review.confirmed).toBe(true)
    expect(output.review.outcome).toBe('accepted')
    expect(output.width).toBe(640)
    expect(output.height).toBe(360)
    expect(output.durationSeconds).toBeGreaterThan(7.5)
    expect(output.durationSeconds).toBeLessThan(8.5)
    expect(output.hasAudio).toBe(true)
    expect(mock.calls).toEqual(['/v1/chat/completions', '/v1/chat/completions'])
    expect(mock.authHeaders).toEqual(['', ''])

    const originalPath = projectFile(dataRoot, projectId, output.originalPath)
    const dubPath = projectFile(dataRoot, projectId, output.path)
    const originalSrtPath = projectFile(dataRoot, projectId, output.originalSubtitleSrtPath)
    const targetSrtPath = projectFile(dataRoot, projectId, output.targetSubtitleSrtPath)
    const assPath = projectFile(dataRoot, projectId, output.subtitlePath)
    for (const file of [
      originalPath,
      dubPath,
      originalSrtPath,
      targetSrtPath,
      assPath,
      projectFile(dataRoot, projectId, output.planPath),
      projectFile(dataRoot, projectId, output.licensesPath),
      projectFile(dataRoot, projectId, output.consentPath),
      projectFile(dataRoot, projectId, output.budgetPath),
      projectFile(dataRoot, projectId, output.sourcesPath),
    ]) {
      expect(existsSync(file), file).toBe(true)
    }
    const originalProbe = probeMedia(originalPath)
    const dubProbe = probeMedia(dubPath)
    expect(originalProbe).toMatchObject({ width: 640, height: 360, hasAudio: true, hasVideo: true })
    expect(dubProbe).toMatchObject({ width: 640, height: 360, hasAudio: true, hasVideo: true })
    expect(originalProbe.duration).toBeGreaterThan(7.5)
    expect(dubProbe.duration).toBeGreaterThan(7.5)

    const originalSrt = readFileSync(originalSrtPath, 'utf8')
    const targetSrt = readFileSync(targetSrtPath, 'utf8')
    const ass = readFileSync(assPath, 'utf8')
    expect(originalSrt).toContain('大家好，这是虚构授权的产品介绍短片。')
    expect(originalSrt).toContain('00:00:04,000 --> 00:00:08,000')
    const targetSrtFlat = targetSrt.replace(/\s+/g, '')
    expect(targetSrtFlat).toContain(TRANSLATIONS['seg-001'].replace(/\s+/g, ''))
    expect(targetSrtFlat).toContain(TRANSLATIONS['seg-002'].replace(/\s+/g, ''))
    expect(targetSrt).not.toContain('大家好')
    expect(ass).toContain('[Script Info]')
    expect(ass).toContain('Dialogue:')
    expect(ass).toContain('PlayResX: 640')

    const plan = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.planPath), 'utf8'))
    expect(plan.outputs.path).toBe(output.path)
    expect(plan.outputs.originalPath).toBe(output.originalPath)
    expect(plan.translation.callCount).toBe(1)
    const sourcesJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.sourcesPath), 'utf8'))
    const declarations = sourcesJson.declarations
    expect(declarations.renderRuntime).toBe('local-ffmpeg-localization-dub')
    expect(declarations.translationBackendLoopback).toBe(true)
    expect(declarations.originalLanguageVersionPath).toBe(output.originalPath)
    expect(declarations.dubbedVersionPath).toBe(output.path)
    expect(declarations.subtitleBurnedIn).toBe(true)
    expect(declarations.voiceCloned).toBe(false)
    expect(declarations.providerLipSyncUsed).toBe(false)
    expect(declarations.paidCalls).toBe(false)
    const consentJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.consentPath), 'utf8'))
    expect(consentJson.consent.sourceRightsAuthorized).toBe(true)
    expect(consentJson.consent.voiceSynthesisAuthorized).toBe(true)
    expect(consentJson.declarations.voiceCloned).toBe(false)
    const budgetJson = JSON.parse(readFileSync(projectFile(dataRoot, projectId, output.budgetPath), 'utf8'))
    expect(budgetJson.budget.estimatedCostMinor).toBe(0)
    expect(budgetJson.paidCalls).toBe(false)

    const dubMedia = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=dub`)
    expect(dubMedia.status).toBe(200)
    expect(dubMedia.headers.get('content-type')).toBe('video/mp4')
    expect(dubMedia.headers.get('x-localization-dub-track')).toBe('dub')
    expect(dubMedia.headers.get('cache-control')).toBe('no-store')
    const dubBytes = Buffer.from(await dubMedia.arrayBuffer())
    expect(dubBytes.byteLength).toBe(output.sizeBytes)

    const originalMedia = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=original`)
    expect(originalMedia.status).toBe(200)
    expect(originalMedia.headers.get('x-localization-dub-track')).toBe('original')
    const originalBytes = Buffer.from(await originalMedia.arrayBuffer())
    expect(originalBytes.byteLength).toBe(output.originalSizeBytes)
    expect(Buffer.compare(dubBytes, originalBytes)).not.toBe(0)

    const range = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=original`, { headers: { Range: 'bytes=0-99' } })
    expect(range.status).toBe(206)
    expect((await range.arrayBuffer()).byteLength).toBe(100)

    const head = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=dub`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=original&download=1`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    await download.arrayBuffer()

    const invalidRange = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=dub`, { headers: { Range: 'bytes=99999999-' } })
    expect(invalidRange.status).toBe(416)
    await invalidRange.arrayBuffer()

    const invalidTrack = await rawFetch(base, `.openmontage.localization.render.media?id=${projectId}&track=unknown`)
    expect([404, 422]).toContain(invalidTrack.status)
    await invalidTrack.arrayBuffer()

    const afterRender = await api<OpenMontageLocalizationDubImportDetail>(base, `.openmontage.localization.import?id=${projectId}`)
    expect(afterRender.status).toBe(200)
    expect(afterRender.data.render?.status).toBe('succeeded')
    expect(afterRender.data.render?.output?.sha256).toBe(output.sha256)
    expect(afterRender.data.render?.output?.originalSha256).toBe(output.originalSha256)

    const db = new Database(join(dataRoot, 'paipiange', 'paipiange.sqlite'), { readonly: true })
    try {
      expect(db.prepare('SELECT pipeline, source_key FROM video_project_localization_dubs WHERE project_id = ?').get(projectId))
        .toMatchObject({ pipeline: 'localization-dub' })
      const renderRow = db.prepare('SELECT state_json, output_json FROM video_project_localization_dub_renders WHERE project_id = ?').get(projectId) as { state_json: string; output_json: string }
      expect(JSON.parse(renderRow.state_json).status).toBe('succeeded')
      expect(JSON.parse(renderRow.output_json).originalPath).toBe(output.originalPath)
      const events = db.prepare('SELECT event_type, payload_json FROM video_project_events WHERE project_id = ? ORDER BY seq').all(projectId) as Array<{ event_type: string; payload_json: string }>
      expect(events.map((event) => event.event_type)).toEqual(expect.arrayContaining(['project.created', 'localization.dub.rendered']))
      const created = events.find((event) => event.event_type === 'project.created')!
      const createdPayload = JSON.parse(created.payload_json)
      expect(createdPayload.import.sourceType).toBe('localization_dub')
      expect(createdPayload.localizationDubExtraction.translationBackendKind).toBe('muse2api')
      expect(createdPayload.localizationDubExtraction.paidCalls).toBe(false)
      const renderedEvent = events.find((event) => event.event_type === 'localization.dub.rendered')!
      const renderedPayload = JSON.parse(renderedEvent.payload_json)
      expect(renderedPayload.status).toBe('succeeded')
      expect(renderedPayload.paidCalls).toBe(false)
      expect(renderedPayload.remoteCalls).toBe(0)
      expect(renderedPayload.voiceCloned).toBe(false)
      expect(renderedPayload.providerLipSyncUsed).toBe(false)
      expect(renderedPayload.originalPath).toBe(output.originalPath)
      expect(renderedPayload.targetSubtitleSrtPath).toBe(output.targetSubtitleSrtPath)
    } finally {
      db.close()
    }

    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 180_000)

  it.skipIf(!hasFfmpeg)('reports unavailable translation when no local loopback backend is configured and rejects import without calling any remote API', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch([base])

    const templates = await api<{ templates: OpenMontageDubTemplateAvailability[] }>(base, '.openmontage.localization.templates')
    expect(templates.status).toBe(200)
    const template = templates.data.templates[0]
    expect(template.available).toBe(false)
    expect(template.translationAvailable).toBe(false)
    expect(template.disabledReasons.join('；')).toContain('本机回环')

    const videoFile = makeFixtureVideo(dataRoot)
    const asset = await uploadAsset(base, readFileSync(videoFile), 'localization-source.mp4', 'video/mp4')
    const voiceId = template.ttsProviders[0]?.voices.find((voice) => voice.language === 'en-US')?.id ?? 'Microsoft Zira Desktop'
    const imported = await api<ErrorResponse>(base, '.openmontage.localization.import', {
      method: 'POST',
      body: JSON.stringify({ ...baseImportBody(asset.id, voiceId), clientRequestId: 'dub-no-backend-import' }),
    })
    expect(imported.status).toBe(422)
    expect(imported.data.code).toBe('LOCALIZATION_DUB_TEMPLATE_UNAVAILABLE')
    expect(imported.data.details?.disabledReasons).toBeTruthy()
    expect(externalCalls.filter((url) => !url.includes('/src/host/assets/'))).toEqual([])
  }, 120_000)
})
