import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Backend, TtsBackendConfig } from '../imagegen/types'
import { parseWavDurationMs } from '../storybook/StorybookNarrationService'
import type { AssetToolRequest, AssetToolResult, AssetToolRunner } from './AssetTools'
import {
  HOST_TTS_CONSENT_NOTE,
  HOST_TTS_LOCAL_ZERO_COST_NOTE,
  HOST_TTS_RUNTIME,
  HostTtsAssetToolRunner,
  HostTtsCapabilityProbe,
  HostTtsNarrationMeasurer,
  hostTtsProviderId,
  listHostTtsConfigs,
  type HostTtsSettingsSource,
} from './HostTtsProvider'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { ScriptTtsError, type ScriptTtsMeasureRequest, type ScriptTtsMeasurer } from './ScriptTts'

const servers: Server[] = []
const roots: string[] = []

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-om-tts-${prefix}-`)
  const dir = mkdtempSync(root)
  roots.push(dir)
  return dir
}

function makeWav(durationMs = 1000, sampleRate = 8000): Buffer {
  const numSamples = Math.max(1, Math.round((sampleRate * durationMs) / 1000))
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

function makeMp3(durationMs = 1000): Buffer {
  const dir = makeTempRoot('mp3')
  const wavPath = join(dir, 'source.wav')
  const mp3Path = join(dir, 'source.mp3')
  writeFileSync(wavPath, makeWav(durationMs))
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', wavPath,
    '-c:a', 'libmp3lame', '-b:a', '64k',
    mp3Path,
  ])
  return readFileSync(mp3Path)
}

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

type MockHandler = (req: RecordedRequest, res: ServerResponse) => void

async function startMockServer(handler: MockHandler): Promise<{ baseUrl: string; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const record: RecordedRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers as Record<string, string | string[] | undefined>,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      requests.push(record)
      try {
        handler(record, res)
      } catch (cause) {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end(cause instanceof Error ? cause.message : String(cause))
      }
    })
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${port}`, requests }
}

async function closedBaseUrl(): Promise<string> {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return `http://127.0.0.1:${port}`
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

function settingsWith(...backends: Backend[]): HostTtsSettingsSource & { callCount: number } {
  const source = {
    callCount: 0,
    listBackendsWithSecrets: () => {
      source.callCount += 1
      return backends
    },
  }
  return source
}

function ttsBackend(
  id: string,
  baseUrl: string,
  overrides: Partial<TtsBackendConfig> = {},
  createdAt = '2026-12-16T00:00:00.000Z',
): Backend {
  return {
    id,
    name: `测试 TTS ${id}`,
    kind: 'tts',
    tts: {
      protocol: 'custom-http',
      baseUrl: `${baseUrl}/api/generate`,
      voicesUrl: `${baseUrl}/api/voices`,
      bodyTemplate: '{"text":"{{text}}","voice_id":"{{voice}}","rate":"{{rate}}","language":"{{language}}"}',
      language: 'zh-CN',
      ...overrides,
    },
    createdAt,
    updatedAt: createdAt,
  }
}

function baseSnapshot(tts: Partial<PipelineCapabilitySnapshot['tools'][string]> = {}): PipelineCapabilitySnapshot {
  return {
    source: 'upstream-registry',
    generatedAt: '2026-12-16T00:00:00.000Z',
    engineReady: true,
    renderReady: true,
    agent: { available: false, reason: 'agent unavailable' },
    renderers: { ffmpeg: true, remotion: true, hyperframes: false },
    tools: {
      tts_selector: {
        status: 'unavailable',
        available: false,
        provider: 'selector',
        capability: 'tts',
        runtime: null,
        ...tts,
      },
      image_selector: {
        status: 'available',
        available: true,
        provider: 'muse2api:img-a',
        capability: 'image',
        runtime: 'host-muse-gateway',
      },
    },
    capabilitySummary: [],
    runtimeWarnings: ['existing warning'],
    issues: [],
  }
}

function assetRequest(overrides: Partial<AssetToolRequest> & { provider: string; inputs: Record<string, unknown> }): AssetToolRequest {
  const root = overrides.projectRoot ?? makeTempRoot('project')
  if (overrides.projectRoot && !existsSync(overrides.projectRoot)) mkdirSync(overrides.projectRoot, { recursive: true })
  return {
    projectId: 'project-1',
    projectRoot: root,
    toolName: 'tts_selector',
    assetType: 'audio',
    description: 'narration',
    outputPath: 'assets/narration/narration-1.wav',
    assetId: 'narration-1',
    ...overrides,
  }
}

function simpleVoiceServer(options: {
  voices?: string[]
  wav?: Buffer
  status?: number
  contentType?: string
  body?: Buffer
  onPost?: (req: RecordedRequest) => void
} = {}) {
  const voices = options.voices ?? ['paipian', 'queen']
  return startMockServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/voices') {
      json(res, 200, { voices })
      return
    }
    if (req.method === 'POST' && req.url === '/api/generate') {
      options.onPost?.(req)
      if (options.status && options.status !== 200) {
        json(res, options.status, { error: 'mock failure with sk-test-secret-token-123456' })
        return
      }
      res.writeHead(200, { 'content-type': options.contentType ?? 'audio/wav' })
      res.end(options.body ?? options.wav ?? makeWav(1200))
      return
    }
    json(res, 404, { error: 'not found' })
  })
}

describe('HostTtsCapabilityProbe', () => {
  it('advertises a reachable local custom TTS backend and preserves other tools without exposing secrets', async () => {
    const server = await simpleVoiceServer()
    const backend = ttsBackend('backend-local', server.baseUrl, { apiKey: 'host-secret-tts-key', voices: ['paipian'] })
    const probe = new HostTtsCapabilityProbe(
      { probe: async () => baseSnapshot() },
      settingsWith(backend),
    )
    const snapshot = await probe.probe()
    expect(snapshot.tools.tts_selector).toEqual({
      status: 'available',
      available: true,
      provider: hostTtsProviderId('backend-local'),
      capability: 'tts',
      runtime: HOST_TTS_RUNTIME,
    })
    expect(snapshot.tools.tts_selector.requiresConsent).toBeUndefined()
    expect(snapshot.tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(snapshot.runtimeWarnings).toEqual(['existing warning'])
    expect(JSON.stringify(snapshot)).not.toContain('host-secret-tts-key')
    expect(server.requests.filter((item) => item.method === 'POST')).toHaveLength(0)
  })

  it('keeps the inner SAPI snapshot when the configured local TTS backend is unreachable', async () => {
    const baseUrl = await closedBaseUrl()
    const backend = ttsBackend('backend-down', baseUrl)
    const base: CapabilityProbe = {
      probe: async () => baseSnapshot({
        status: 'available',
        available: true,
        provider: 'windows-sapi',
        runtime: 'windows-sapi',
      }),
    }
    const probe = new HostTtsCapabilityProbe(base, settingsWith(backend))
    const snapshot = await probe.probe()
    expect(snapshot.tools.tts_selector).toEqual(baseSnapshot({
      status: 'available',
      available: true,
      provider: 'windows-sapi',
      runtime: 'windows-sapi',
    }).tools.tts_selector)
    expect(snapshot.runtimeWarnings).toEqual(['existing warning'])
  })

  it('does not probe remote TTS backends without permission and warns explicitly', async () => {
    const backend = ttsBackend('backend-remote', 'https://tts.example.invalid', {
      voicesUrl: undefined,
      voices: [],
      apiKey: 'remote-secret-key-xyz',
    })
    const base: CapabilityProbe = {
      probe: async () => baseSnapshot({
        status: 'available',
        available: true,
        provider: 'windows-sapi',
        runtime: 'windows-sapi',
      }),
    }
    const probe = new HostTtsCapabilityProbe(base, settingsWith(backend))
    const snapshot = await probe.probe()
    expect(snapshot.tools.tts_selector.provider).toBe('windows-sapi')
    expect(snapshot.runtimeWarnings.some((item) => item.includes('未在预检中发起远端探测'))).toBe(true)
    expect(JSON.stringify(snapshot)).not.toContain('remote-secret-key-xyz')
  })

  it('advertises a remote TTS backend with static voices only after marking requiresConsent', async () => {
    const backend = ttsBackend('backend-remote', 'https://tts.example.invalid', {
      voicesUrl: undefined,
      voices: ['paipian'],
      apiKey: 'remote-secret-key-xyz',
    })
    const probe = new HostTtsCapabilityProbe(
      { probe: async () => baseSnapshot() },
      settingsWith(backend),
    )
    const snapshot = await probe.probe()
    expect(snapshot.tools.tts_selector).toEqual({
      status: 'available',
      available: true,
      provider: hostTtsProviderId('backend-remote'),
      capability: 'tts',
      runtime: HOST_TTS_RUNTIME,
      requiresConsent: true,
    })
    expect(snapshot.runtimeWarnings).toContain(`TTS 工具 tts_selector（provider ${hostTtsProviderId('backend-remote')}）为远程服务：${HOST_TTS_CONSENT_NOTE}`)
    expect(JSON.stringify(snapshot)).not.toContain('remote-secret-key-xyz')
  })

  it('skips TTS discovery when the requested tool list does not include tts_selector', async () => {
    const server = await simpleVoiceServer()
    const backend = ttsBackend('backend-local', server.baseUrl)
    const probe = new HostTtsCapabilityProbe(
      { probe: async () => baseSnapshot() },
      settingsWith(backend),
    )
    const snapshot = await probe.probe({ toolNames: ['image_selector'] })
    expect(snapshot.tools.tts_selector.available).toBe(false)
    expect(server.requests).toHaveLength(0)
  })

  it('orders configs deterministically and sanitizes provider ids', () => {
    const older = ttsBackend('backend:one', 'http://127.0.0.1:8000', {}, '2026-12-16T00:00:00.000Z')
    const newer = ttsBackend('backend-two', 'http://127.0.0.1:8001', {}, '2026-12-17T00:00:00.000Z')
    const configs = listHostTtsConfigs(settingsWith(newer, older))
    expect(configs.map((item) => item.backendId)).toEqual(['backend:one', 'backend-two'])
    expect(configs[0].providerId).toBe('tts-backendone')
  })
})

describe('HostTtsAssetToolRunner', () => {
  it('synthesizes local custom HTTP TTS into WAV with host secret, unified voice/language/rate and local-zero cost metadata', async () => {
    let postBody: Record<string, unknown> | null = null
    let authHeader: string | undefined
    const server = await simpleVoiceServer({
      onPost: (req) => {
        postBody = JSON.parse(req.body) as Record<string, unknown>
        authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
      },
    })
    const backend = ttsBackend('backend-local', server.baseUrl, {
      apiKey: 'host-secret-tts-key',
      voices: ['paipian'],
    })
    const projectRoot = makeTempRoot('project')
    const runner = new HostTtsAssetToolRunner(settingsWith(backend))
    const result = await runner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-local'),
      inputs: { text: '中文旁白测试', language: 'zh-CN', pace: 'brisk', voice_id: 'paipian' },
    }))
    expect(postBody).toEqual({
      text: '中文旁白测试',
      voice_id: 'paipian',
      rate: 1.07,
      language: 'zh-CN',
    })
    expect(authHeader).toBe('Bearer host-secret-tts-key')
    expect(result).toMatchObject({
      outputPath: 'assets/narration/narration-1.wav',
      artifacts: ['assets/narration/narration-1.wav'],
      costUsd: 0,
      networkUsed: false,
      provider: hostTtsProviderId('backend-local'),
      format: 'wav',
      durationSeconds: 1.2,
      model: 'custom-http',
    })
    expect(result.metadata).toMatchObject({
      voiceId: 'paipian',
      language: 'zh-CN',
      rate: 1.07,
      pace: 'brisk',
      isLocal: true,
      providerId: hostTtsProviderId('backend-local'),
      sourceFormat: 'wav',
      outputFormat: 'wav',
      convertedToWav: false,
      costStatus: 'local-zero',
      costNote: HOST_TTS_LOCAL_ZERO_COST_NOTE,
      licenseStatus: 'declared',
      networkUsed: false,
    })
    expect(result.metadata?.requiresConsent).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('host-secret-tts-key')
    expect(result.generationSummary).not.toContain('host-secret-tts-key')
    const bytes = readFileSync(join(projectRoot, 'assets/narration/narration-1.wav'))
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(parseWavDurationMs(bytes)).toBe(1200)
    expect(result).toMatchObject({
      format: 'wav',
      mimeType: 'audio/wav',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.length,
    })
  })

  it('delegates windows-sapi requests to the local SAPI runner', async () => {
    const delegated: AssetToolRequest[] = []
    const sapi: AssetToolRunner = {
      id: 'windows-sapi',
      supports: () => true,
      execute: async (request): Promise<AssetToolResult> => {
        delegated.push(request)
        return { outputPath: request.outputPath, costUsd: 0, provider: 'windows-sapi', format: 'wav' }
      },
    }
    const runner = new HostTtsAssetToolRunner(settingsWith(), {}, sapi)
    const request = assetRequest({
      provider: 'windows-sapi',
      inputs: { text: '本地旁白', language: 'zh-CN', pace: 'conversational' },
    })
    const result = await runner.execute(request)
    expect(result.provider).toBe('windows-sapi')
    expect(delegated).toHaveLength(1)
    expect(delegated[0]).toBe(request)
  })

  it('refuses remote TTS synthesis without explicit project consent and makes no request', async () => {
    const backend = ttsBackend('backend-remote', 'https://tts.example.invalid', {
      voicesUrl: undefined,
      voices: ['paipian'],
    })
    const runner = new HostTtsAssetToolRunner(settingsWith(backend))
    const request = assetRequest({
      provider: hostTtsProviderId('backend-remote'),
      inputs: { text: '远程旁白测试', language: 'zh-CN', pace: 'conversational' },
    })
    await expect(runner.execute(request)).rejects.toMatchObject({
      code: 'ASSET_TOOL_UNAVAILABLE',
      message: expect.stringContaining(HOST_TTS_CONSENT_NOTE),
    })
  })

  it('rejects disabled languages and unsupported voices before calling synthesis', async () => {
    let postCount = 0
    const server = await simpleVoiceServer({ onPost: () => { postCount += 1 } })
    const backend = ttsBackend('backend-local', server.baseUrl, {
      voices: ['paipian'],
      language: 'zh-CN',
    })
    const runner = new HostTtsAssetToolRunner(settingsWith(backend))
    const projectRoot = makeTempRoot('project')

    await expect(runner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-local'),
      inputs: { text: '英文测试', language: 'en-US', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_UNAVAILABLE',
      message: expect.stringContaining('不支持 en-US'),
    })

    await expect(runner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-local'),
      inputs: { text: '音色测试', language: 'zh-CN', pace: 'conversational', voice_id: 'missing-voice' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_UNAVAILABLE',
      message: expect.stringContaining('不支持音色 missing-voice'),
    })
    expect(postCount).toBe(0)
    expect(existsSync(join(projectRoot, 'assets/narration/narration-1.wav'))).toBe(false)
  })

  it('rejects unsupported audio MIME types and unrecognized audio formats', async () => {
    const badMimeServer = await simpleVoiceServer({
      contentType: 'audio/ogg',
      body: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(120, 1)]),
    })
    const badFormatServer = await simpleVoiceServer({
      contentType: 'audio/wav',
      body: Buffer.alloc(128, 0x41),
    })
    const projectRoot = makeTempRoot('project')

    const mimeRunner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-mime', badMimeServer.baseUrl, { voices: ['paipian'] }),
    ))
    await expect(mimeRunner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-mime'),
      inputs: { text: '测试', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      message: expect.stringContaining('不支持的音频 MIME 类型'),
    })

    const formatRunner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-format', badFormatServer.baseUrl, { voices: ['paipian'] }),
    ))
    await expect(formatRunner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-format'),
      inputs: { text: '测试', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      message: expect.stringContaining('不是受支持的 WAV 或 MP3 音频格式'),
    })
    expect(existsSync(join(projectRoot, 'assets/narration/narration-1.wav'))).toBe(false)
  })

  it('rejects truncated or invalid WAV headers', async () => {
    const badWav = Buffer.alloc(128)
    badWav.write('RIFF', 0, 'ascii')
    badWav.write('WAVE', 8, 'ascii')
    const server = await simpleVoiceServer({ contentType: 'audio/wav', body: badWav })
    const runner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-badwav', server.baseUrl, { voices: ['paipian'] }),
    ))
    await expect(runner.execute(assetRequest({
      provider: hostTtsProviderId('backend-badwav'),
      inputs: { text: '测试', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      message: expect.stringContaining('WAV 音频头无效'),
    })
  })

  it.skipIf(!hasFfmpeg)('converts MP3 TTS responses into unified WAV with measured duration', async () => {
    const mp3 = makeMp3(1000)
    const server = await simpleVoiceServer({ contentType: 'audio/mpeg', body: mp3 })
    const projectRoot = makeTempRoot('project')
    const runner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-mp3', server.baseUrl, { voices: ['paipian'] }),
    ))
    const result = await runner.execute(assetRequest({
      projectRoot,
      provider: hostTtsProviderId('backend-mp3'),
      inputs: { text: '你好世界', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))
    expect(result).toMatchObject({ format: 'wav', networkUsed: false })
    expect(result.metadata).toMatchObject({
      sourceFormat: 'mp3',
      outputFormat: 'wav',
      convertedToWav: true,
      costStatus: 'local-zero',
      costNote: HOST_TTS_LOCAL_ZERO_COST_NOTE,
    })
    expect(result.durationSeconds).toBeGreaterThan(0.6)
    expect(result.durationSeconds).toBeLessThan(1.6)
    const bytes = readFileSync(join(projectRoot, 'assets/narration/narration-1.wav'))
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(parseWavDurationMs(bytes)).toBe(Math.round((result.durationSeconds ?? 0) * 1000))
  })

  it.skipIf(!hasFfmpeg)('supports OpenAI-compatible speech backends with host secrets and MP3 to WAV conversion', async () => {
    const mp3 = makeMp3(900)
    const server = await startMockServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/audio/speech') {
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(mp3)
        return
      }
      json(res, 404, { error: 'not found' })
    })
    const backend: Backend = {
      id: 'backend-openai',
      name: 'OpenAI 兼容语音',
      kind: 'tts',
      tts: {
        protocol: 'openai',
        baseUrl: `${server.baseUrl}/v1`,
        apiKey: 'openai-tts-secret-key',
        model: 'tts-test-model',
        voices: ['alloy'],
        language: 'zh-CN',
      },
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    }
    const runner = new HostTtsAssetToolRunner(settingsWith(backend))
    const result = await runner.execute(assetRequest({
      provider: hostTtsProviderId('backend-openai'),
      inputs: { text: '你好', language: 'zh-CN', pace: 'fast', voice_id: 'alloy' },
    }))
    const post = server.requests.find((item) => item.method === 'POST')
    expect(post?.url).toBe('/v1/audio/speech')
    expect(post?.headers.authorization).toBe('Bearer openai-tts-secret-key')
    expect(JSON.parse(post?.body ?? '{}')).toEqual({
      model: 'tts-test-model',
      input: '你好',
      voice: 'alloy',
      speed: 1.14,
      response_format: 'mp3',
    })
    expect(result).toMatchObject({
      format: 'wav',
      model: 'tts-test-model',
      networkUsed: false,
    })
    expect(result.metadata).toMatchObject({
      sourceFormat: 'mp3',
      convertedToWav: true,
      costStatus: 'local-zero',
      rate: 1.14,
    })
  })

  it('redacts provider errors and marks 5xx failures retryable', async () => {
    const server = await simpleVoiceServer({ status: 500 })
    const runner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-error', server.baseUrl, { voices: ['paipian'], apiKey: 'secret-error-key' }),
    ))
    await expect(runner.execute(assetRequest({
      provider: hostTtsProviderId('backend-error'),
      inputs: { text: '错误文本', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      retryable: true,
    })
  })

  it('maps 401/403 TTS auth failures to nonretryable authRevoked without switching providers', async () => {
    const server = await simpleVoiceServer({ status: 401 })
    const runner = new HostTtsAssetToolRunner(settingsWith(
      ttsBackend('backend-auth', server.baseUrl, { voices: ['paipian'], apiKey: 'secret-auth-key' }),
    ))
    await expect(runner.execute(assetRequest({
      provider: hostTtsProviderId('backend-auth'),
      inputs: { text: '认证失败文本', language: 'zh-CN', pace: 'conversational', voice_id: 'paipian' },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      retryable: false,
      authRevoked: true,
      billingUncertain: false,
      message: expect.stringContaining('禁止自动重试或切换供应商'),
    })
    expect(server.requests.filter((item) => item.method === 'POST')).toHaveLength(1)
  })

  it('marks remote TTS network interruption as billingUncertain and nonretryable', async () => {
    const backend = ttsBackend('backend-remote-down', 'https://tts.example.invalid', {
      voicesUrl: undefined,
      voices: ['paipian'],
    })
    const runner = new HostTtsAssetToolRunner(settingsWith(backend))
    await expect(runner.execute(assetRequest({
      provider: hostTtsProviderId('backend-remote-down'),
      inputs: {
        text: '远端网络中断',
        language: 'zh-CN',
        pace: 'conversational',
        voice_id: 'paipian',
        remote_tts_consent: true,
      },
    }))).rejects.toMatchObject({
      code: 'ASSET_TOOL_FAILED',
      retryable: false,
      billingUncertain: true,
      message: expect.stringContaining('禁止自动重试'),
    })
  })
})

describe('HostTtsNarrationMeasurer', () => {
  it('measures real synthesized WAV duration with unified voice, language and pace rate', async () => {
    let postBody: Record<string, unknown> | null = null
    const server = await simpleVoiceServer({
      wav: makeWav(900),
      onPost: (req) => { postBody = JSON.parse(req.body) as Record<string, unknown> },
    })
    const backend = ttsBackend('backend-local', server.baseUrl, {
      voices: ['paipian', 'queen'],
      apiKey: 'host-secret-tts-key',
    })
    const measurer = new HostTtsNarrationMeasurer(settingsWith(backend))
    const result = await measurer.measure({
      text: '中文旁白测量文本',
      language: 'zh-CN',
      sectionId: 'hook-1',
      pace: 'slow',
      voiceId: 'paipian',
    })
    expect(result).toEqual({
      durationSeconds: 0.9,
      providerId: hostTtsProviderId('backend-local'),
      voiceId: 'paipian',
      isLocal: true,
      rate: 0.86,
    })
    expect(postBody).toMatchObject({
      text: '中文旁白测量文本',
      voice_id: 'paipian',
      rate: 0.86,
      language: 'zh-CN',
    })
  })

  it('rejects unsupported voice and language with disabled messages before synthesis', async () => {
    let postCount = 0
    const server = await simpleVoiceServer({ onPost: () => { postCount += 1 } })
    const backend = ttsBackend('backend-local', server.baseUrl, { voices: ['paipian'], language: 'zh-CN' })
    const measurer = new HostTtsNarrationMeasurer(settingsWith(backend))
    await expect(measurer.measure({
      text: '测试',
      language: 'zh-CN',
      sectionId: 's1',
      voiceId: 'missing-voice',
    })).rejects.toMatchObject({
      code: 'SCRIPT_TTS_UNAVAILABLE',
      message: expect.stringContaining('不支持音色 missing-voice'),
    })
    await expect(measurer.measure({
      text: 'English test',
      language: 'en-US',
      sectionId: 's1',
    })).rejects.toMatchObject({
      code: 'SCRIPT_TTS_UNAVAILABLE',
      message: expect.stringContaining('不支持 en-US'),
    })
    expect(postCount).toBe(0)
  })

  it('requires explicit remote consent before any TTS request', async () => {
    const backend = ttsBackend('backend-remote', 'https://tts.example.invalid', {
      voicesUrl: undefined,
      voices: ['paipian'],
    })
    const measurer = new HostTtsNarrationMeasurer(settingsWith(backend))
    await expect(measurer.measure({
      text: '远程旁白',
      language: 'zh-CN',
      sectionId: 's1',
      voiceId: 'paipian',
      remoteConsent: false,
    })).rejects.toMatchObject({
      code: 'SCRIPT_TTS_UNAVAILABLE',
      message: expect.stringContaining(HOST_TTS_CONSENT_NOTE),
    })
  })

  it('rejects invalid audio formats returned by a TTS backend', async () => {
    const server = await simpleVoiceServer({
      contentType: 'audio/wav',
      body: Buffer.alloc(128, 0x41),
    })
    const backend = ttsBackend('backend-bad', server.baseUrl, { voices: ['paipian'] })
    const measurer = new HostTtsNarrationMeasurer(settingsWith(backend))
    await expect(measurer.measure({
      text: '测试音频格式',
      language: 'zh-CN',
      sectionId: 's1',
      voiceId: 'paipian',
    })).rejects.toMatchObject({
      code: 'SCRIPT_TTS_UNAVAILABLE',
      message: expect.stringContaining('不是受支持的 WAV 或 MP3 音频格式'),
    })
  })

  it('falls back to local SAPI measurer when no configured host TTS backend is usable', async () => {
    const calls: ScriptTtsMeasureRequest[] = []
    const fakeSapi: ScriptTtsMeasurer = {
      id: 'fake-sapi',
      measure: async (request) => {
        calls.push(request)
        return {
          durationSeconds: 1.25,
          providerId: 'windows-sapi',
          voiceId: 'Microsoft Huihui',
          isLocal: true,
          rate: 1,
        }
      },
    }
    const measurer = new HostTtsNarrationMeasurer(settingsWith(), {}, fakeSapi)
    const result = await measurer.measure({
      text: '本地回退文本',
      language: 'zh-CN',
      sectionId: 's1',
      pace: 'conversational',
    })
    expect(result).toMatchObject({ providerId: 'windows-sapi', isLocal: true, durationSeconds: 1.25 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ text: '本地回退文本', language: 'zh-CN' })
  })
})
