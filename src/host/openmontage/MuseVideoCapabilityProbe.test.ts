import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { Backend } from '../imagegen/types'
import type { MuseBackendSettingsSource } from './MuseImageCapabilityProbe'
import {
  MUSE_VIDEO_CANCEL_NOTE,
  MuseVideoCapabilityProbe,
  museVideoProviderId,
} from './MuseVideoCapabilityProbe'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'

const servers: Server[] = []

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
})

function baseSnapshot(): PipelineCapabilitySnapshot {
  return {
    source: 'upstream-registry',
    generatedAt: '2026-12-16T00:00:00.000Z',
    engineReady: true,
    renderReady: true,
    agent: { available: false, reason: 'agent unavailable' },
    renderers: { ffmpeg: true, remotion: false, hyperframes: true },
    tools: {
      video_selector: {
        status: 'unavailable',
        available: false,
        provider: 'selector',
        capability: 'video',
        runtime: null,
      },
      image_selector: {
        status: 'available',
        available: true,
        provider: 'muse2api:muse-a',
        capability: 'image',
        runtime: 'host-muse-gateway',
      },
    },
    capabilitySummary: [],
    runtimeWarnings: ['existing warning'],
    issues: [],
  }
}

async function startModelsServer(models: string[] | null, status = 200): Promise<{ baseUrl: string; requests: string[] }> {
  const requests: string[] = []
  const server = createServer((req, res: ServerResponse) => {
    requests.push(`${req.method} ${req.url}`)
    if (status !== 200 || !models) {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'models unavailable' }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: models.map((id) => ({ id })) }))
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${port}/v1`, requests }
}

function backend(id: string, baseUrl: string, options: {
  apiKey?: string
  videoModel?: string
  videoCapability?: boolean
  createdAt?: string
} = {}): Backend {
  return {
    id,
    name: `测试视频后端 ${id}`,
    kind: 'muse2api',
    muse: {
      baseUrl,
      apiKey: options.apiKey ?? 'sk-secret-video-probe-key',
      ...(options.videoModel ? { videoModel: options.videoModel } : {}),
      capabilities: { image: false, video: options.videoCapability ?? true, chat: false },
      concurrency: 1,
      requestTimeoutMs: 5000,
      imageDeadlineMs: 60_000,
      videoDeadlineMs: 60_000,
    },
    createdAt: options.createdAt ?? '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
}

function settingsOf(backends: Backend[]): MuseBackendSettingsSource {
  return {
    listBackendsWithSecrets: () => backends,
    getBackend: () => null,
  } as unknown as MuseBackendSettingsSource
}

describe('MuseVideoCapabilityProbe', () => {
  it('overlays video_selector with the Muse2API provider, cancel-unsupported flag and warning using unbilled discovery only', async () => {
    const mock = await startModelsServer(['muse-spark', 'muse-image', 'muse-video'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseVideoCapabilityProbe(base, settingsOf([backend('muse-a', mock.baseUrl)]))
    const snapshot = await probe.probe()

    expect(snapshot.tools.video_selector).toEqual({
      status: 'available',
      available: true,
      provider: museVideoProviderId('muse-a'),
      capability: 'video',
      runtime: 'host-muse-gateway',
      cancelSupported: false,
      cancelNote: MUSE_VIDEO_CANCEL_NOTE,
    })
    expect(snapshot.tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(snapshot.runtimeWarnings).toHaveLength(2)
    expect(snapshot.runtimeWarnings[0]).toBe('existing warning')
    expect(snapshot.runtimeWarnings[1]).toContain('不支持远端取消')
    expect(snapshot.runtimeWarnings[1]).toContain(MUSE_VIDEO_CANCEL_NOTE)
    expect(snapshot.source).toBe('upstream-registry')
    expect(snapshot.engineReady).toBe(true)
    expect(mock.requests).toEqual(['GET /v1/models'])
    expect(JSON.stringify(snapshot)).not.toContain('sk-secret-video-probe-key')
    expect(Object.values(snapshot.tools).every((tool) => !String(tool.provider).includes('sk-secret'))).toBe(true)
  })

  it('uses the configured video model only when discovery accepts it, otherwise keeps the base snapshot', async () => {
    const listed = await startModelsServer(['muse-spark', 'custom-video-model'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const honored = new MuseVideoCapabilityProbe(
      base,
      settingsOf([backend('b1', listed.baseUrl, { videoModel: 'custom-video-model' })]),
    )
    expect((await honored.probe()).tools.video_selector.provider).toBe('muse2api:b1')

    const rejected = new MuseVideoCapabilityProbe(
      base,
      settingsOf([backend('b2', listed.baseUrl, { videoModel: 'not-listed-video' })]),
    )
    const rejectedSnapshot = await rejected.probe()
    expect(rejectedSnapshot.tools.video_selector).toEqual(baseSnapshot().tools.video_selector)
    expect(rejectedSnapshot.runtimeWarnings).toEqual(['existing warning'])

    const emptyList = await startModelsServer([])
    const emptyConfigured = new MuseVideoCapabilityProbe(
      base,
      settingsOf([backend('b3', emptyList.baseUrl, { videoModel: 'configured-video' })]),
    )
    expect((await emptyConfigured.probe()).tools.video_selector.provider).toBe('muse2api:b3')
  })

  it('falls back to the discovered suggested video model when no model is configured', async () => {
    const mock = await startModelsServer(['muse-spark', 'muse-image', 'muse-video'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseVideoCapabilityProbe(base, settingsOf([backend('auto', mock.baseUrl)]))
    expect((await probe.probe()).tools.video_selector.provider).toBe('muse2api:auto')
  })

  it('keeps the base snapshot when discovery fails, no video model exists, or the backend is disabled', async () => {
    const failing = await startModelsServer(null, 503)
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const failedProbe = new MuseVideoCapabilityProbe(base, settingsOf([backend('down', failing.baseUrl)]))
    const failedSnapshot = await failedProbe.probe()
    expect(failedSnapshot.tools.video_selector).toEqual(baseSnapshot().tools.video_selector)
    expect(failedSnapshot.runtimeWarnings).toEqual(['existing warning'])
    expect(failing.requests).toEqual(['GET /v1/models'])

    const imageOnly = await startModelsServer(['muse-spark', 'muse-image'])
    const noVideoProbe = new MuseVideoCapabilityProbe(base, settingsOf([backend('image-only', imageOnly.baseUrl)]))
    expect((await noVideoProbe.probe()).tools.video_selector).toEqual(baseSnapshot().tools.video_selector)

    const unused = await startModelsServer(['muse-video'])
    const disabledProbe = new MuseVideoCapabilityProbe(
      base,
      settingsOf([backend('disabled', unused.baseUrl, { videoCapability: false })]),
    )
    expect((await disabledProbe.probe()).tools.video_selector).toEqual(baseSnapshot().tools.video_selector)
    expect(unused.requests).toEqual([])
  })

  it('skips discovery when the caller filters out video_selector and honors backend order', async () => {
    const first = await startModelsServer(['muse-video'])
    const second = await startModelsServer(['muse-video'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseVideoCapabilityProbe(base, settingsOf([
      backend('later', second.baseUrl, { createdAt: '2026-12-16T02:00:00.000Z' }),
      backend('earlier', first.baseUrl, { createdAt: '2026-12-16T01:00:00.000Z' }),
    ]))
    const filtered = await probe.probe({ toolNames: ['image_selector'] })
    expect(filtered.tools.video_selector).toEqual(baseSnapshot().tools.video_selector)
    expect(filtered.runtimeWarnings).toEqual(['existing warning'])
    expect(first.requests).toEqual([])
    expect(second.requests).toEqual([])

    const full = await probe.probe()
    expect(full.tools.video_selector.provider).toBe('muse2api:earlier')
    expect(first.requests).toEqual(['GET /v1/models'])
    expect(second.requests).toEqual([])
  })
})
