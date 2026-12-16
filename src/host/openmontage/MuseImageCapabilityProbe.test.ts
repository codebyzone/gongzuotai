import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { Backend } from '../imagegen/types'
import { MuseImageCapabilityProbe, museImageProviderId, type MuseBackendSettingsSource } from './MuseImageCapabilityProbe'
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
      image_selector: {
        status: 'unavailable',
        available: false,
        provider: 'selector',
        capability: 'image',
        runtime: null,
      },
      video_compose: {
        status: 'available',
        available: true,
        provider: 'ffmpeg',
        capability: 'video_compose',
        runtime: 'local',
      },
    },
    capabilitySummary: [],
    runtimeWarnings: [],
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
  imageModel?: string
  imageCapability?: boolean
  createdAt?: string
} = {}): Backend {
  return {
    id,
    name: `测试后端 ${id}`,
    kind: 'muse2api',
    muse: {
      baseUrl,
      apiKey: options.apiKey ?? 'sk-secret-probe-key',
      ...(options.imageModel ? { imageModel: options.imageModel } : {}),
      capabilities: { image: options.imageCapability ?? true, video: false, chat: false },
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

describe('MuseImageCapabilityProbe', () => {
  it('overlays image_selector with the Muse2API provider using unbilled model discovery only', async () => {
    const mock = await startModelsServer(['muse-spark', 'muse-image', 'muse-video'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseImageCapabilityProbe(base, settingsOf([backend('muse-a', mock.baseUrl)]))
    const snapshot = await probe.probe()

    expect(snapshot.tools.image_selector).toEqual({
      status: 'available',
      available: true,
      provider: museImageProviderId('muse-a'),
      capability: 'image',
      runtime: 'host-muse-gateway',
    })
    expect(snapshot.tools.video_compose).toEqual(baseSnapshot().tools.video_compose)
    expect(snapshot.source).toBe('upstream-registry')
    expect(snapshot.engineReady).toBe(true)
    expect(mock.requests).toEqual(['GET /v1/models'])
    expect(JSON.stringify(snapshot)).not.toContain('sk-secret-probe-key')
    expect(Object.values(snapshot.tools).every((tool) => !String(tool.provider).includes('sk-secret'))).toBe(true)
  })

  it('uses the configured image model only when discovery accepts it, otherwise keeps the base snapshot', async () => {
    const listed = await startModelsServer(['muse-spark', 'custom-image-model'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const honored = new MuseImageCapabilityProbe(
      base,
      settingsOf([backend('b1', listed.baseUrl, { imageModel: 'custom-image-model' })]),
    )
    expect((await honored.probe()).tools.image_selector.provider).toBe('muse2api:b1')

    const rejected = new MuseImageCapabilityProbe(
      base,
      settingsOf([backend('b2', listed.baseUrl, { imageModel: 'not-listed-image' })]),
    )
    expect((await rejected.probe()).tools.image_selector).toEqual(baseSnapshot().tools.image_selector)

    const emptyList = await startModelsServer([])
    const emptyConfigured = new MuseImageCapabilityProbe(
      base,
      settingsOf([backend('b3', emptyList.baseUrl, { imageModel: 'configured-image' })]),
    )
    expect((await emptyConfigured.probe()).tools.image_selector.provider).toBe('muse2api:b3')
  })

  it('falls back to the discovered suggested image model when no model is configured', async () => {
    const mock = await startModelsServer(['muse-spark', 'muse-image', 'other-image'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseImageCapabilityProbe(base, settingsOf([backend('auto', mock.baseUrl)]))
    expect((await probe.probe()).tools.image_selector.provider).toBe('muse2api:auto')
  })

  it('keeps the base snapshot when discovery fails, no image model exists, or the backend is disabled', async () => {
    const failing = await startModelsServer(null, 503)
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const failedProbe = new MuseImageCapabilityProbe(base, settingsOf([backend('down', failing.baseUrl)]))
    expect((await failedProbe.probe()).tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(failing.requests).toEqual(['GET /v1/models'])

    const textOnly = await startModelsServer(['muse-spark', 'muse-video'])
    const noImageProbe = new MuseImageCapabilityProbe(base, settingsOf([backend('text-only', textOnly.baseUrl)]))
    expect((await noImageProbe.probe()).tools.image_selector).toEqual(baseSnapshot().tools.image_selector)

    const unused = await startModelsServer(['muse-image'])
    const disabledProbe = new MuseImageCapabilityProbe(
      base,
      settingsOf([backend('disabled', unused.baseUrl, { imageCapability: false })]),
    )
    expect((await disabledProbe.probe()).tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(unused.requests).toEqual([])
  })

  it('skips discovery when the caller filters out image_selector and honors backend order', async () => {
    const first = await startModelsServer(['muse-image'])
    const second = await startModelsServer(['muse-image'])
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new MuseImageCapabilityProbe(base, settingsOf([
      backend('later', second.baseUrl, { createdAt: '2026-12-16T02:00:00.000Z' }),
      backend('earlier', first.baseUrl, { createdAt: '2026-12-16T01:00:00.000Z' }),
    ]))
    const filtered = await probe.probe({ toolNames: ['video_compose'] })
    expect(filtered.tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(first.requests).toEqual([])
    expect(second.requests).toEqual([])

    const full = await probe.probe()
    expect(full.tools.image_selector.provider).toBe('muse2api:earlier')
    expect(first.requests).toEqual(['GET /v1/models'])
    expect(second.requests).toEqual([])
  })
})
