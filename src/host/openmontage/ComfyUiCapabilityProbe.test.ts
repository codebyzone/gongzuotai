import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { ComicWorkflowRecord } from '../../shared/comic/types'
import type { Backend, ComfyUiConfig } from '../imagegen/types'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { ComfyUiCapabilityProbe } from './ComfyUiCapabilityProbe'
import type { ComfyUiSettingsSource, ComfyUiWorkflowSource } from './ComfyUiWorkflowSupport'

const servers: Server[] = []

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.()
    server.close()
  }
})

const IMAGE_WORKFLOW = {
  '1': { class_type: 'UNETLoader', inputs: { unet_name: 'mock-unet.safetensors', weight_dtype: 'default' } },
  '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
  '3': { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
  '4': { class_type: 'KSampler', inputs: { seed: 1, steps: 4, model: ['1', 0], positive: ['2', 0], latent_image: ['3', 0] } },
  '5': { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'mock' } },
}

function catalog(options: { unetModels?: string[]; omitNode?: string } = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    UNETLoader: { input: { required: { unet_name: [options.unetModels ?? ['mock-unet.safetensors'], {}], weight_dtype: [['default'], {}] } } },
    CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } },
    EmptyLatentImage: { input: { required: { width: ['INT', {}], height: ['INT', {}], batch_size: ['INT', {}] } } },
    KSampler: { input: { required: { seed: ['INT', {}], steps: ['INT', {}] } } },
    SaveImage: { input: { required: { images: ['IMAGE', {}], filename_prefix: ['STRING', {}] } } },
  }
  if (options.omitNode) delete base[options.omitNode]
  return base
}

function baseSnapshot(): PipelineCapabilitySnapshot {
  return {
    source: 'upstream-registry',
    generatedAt: '2026-12-16T00:00:00.000Z',
    engineReady: true,
    renderReady: true,
    agent: { available: false, reason: 'agent unavailable' },
    renderers: { ffmpeg: true, remotion: false, hyperframes: true },
    tools: {
      image_selector: { status: 'unavailable', available: false, provider: 'selector', capability: 'image', runtime: null },
      video_selector: { status: 'unavailable', available: false, provider: 'selector', capability: 'video', runtime: null },
      video_compose: { status: 'available', available: true, provider: 'ffmpeg', capability: 'video_compose', runtime: 'local' },
    },
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: [],
  }
}

function workflow(id: string, options: {
  backendId?: string | null
  outputKind?: 'image' | 'video'
  enabled?: boolean
  verified?: boolean
} = {}): ComicWorkflowRecord {
  return {
    id,
    name: `测试工作流 ${id}`,
    purpose: 'textToImage',
    backendId: options.backendId === undefined ? 'comfy-a' : options.backendId,
    workflow: IMAGE_WORKFLOW,
    mapping: {
      schemaVersion: 1,
      capabilities: ['textToImage'],
      inputs: {
        positivePrompt: { nodeId: '2', input: 'text' },
        width: { nodeId: '3', input: 'width' },
        height: { nodeId: '3', input: 'height' },
      },
      ...(options.outputKind ? { outputKind: options.outputKind } : {}),
      ...(options.outputKind === 'video' ? { fps: 8 } : {}),
      outputNodeIds: ['5'],
    },
    capabilities: ['textToImage'],
    enabled: options.enabled ?? true,
    verified: options.verified ?? true,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
}

function workflowSource(items: ComicWorkflowRecord[]): ComfyUiWorkflowSource {
  return {
    listWorkflows(backendId?: string) {
      return backendId
        ? items.filter((item) => item.backendId === backendId || item.backendId === null)
        : items
    },
    getWorkflow(id: string) {
      return items.find((item) => item.id === id) ?? null
    },
  }
}

function backendOf(server: string): Backend {
  return {
    id: 'comfy-a',
    name: '本机 ComfyUI',
    kind: 'comfyui',
    comfyui: { server },
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
}

function settingsOf(server: string | null, legacyConfig?: ComfyUiConfig | null): ComfyUiSettingsSource {
  const backends = server ? [backendOf(server)] : []
  return {
    listBackendsWithSecrets: () => backends,
    getComfyUiConfig: () => legacyConfig ?? null,
  }
}

async function startMockComfy(options: {
  gpu?: boolean
  catalog?: Record<string, unknown>
} = {}): Promise<{ baseUrl: string; requests: string[] }> {
  const requests: string[] = []
  const server = createServer((req, res: ServerResponse) => {
    requests.push(`${req.method} ${req.url}`)
    if (req.method === 'GET' && req.url === '/system_stats') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        system: {
          devices: options.gpu === false
            ? [{ name: 'Mock CPU', type: 'cpu' }]
            : [{ name: 'Mock RTX GPU', type: 'cuda', vram_total: 16_000_000_000 }],
        },
      }))
      return
    }
    if (req.method === 'GET' && req.url === '/object_info') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(options.catalog ?? catalog()))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${port}`, requests }
}

async function closedServerUrl(): Promise<string> {
  const server = createServer((_req, res) => res.end('{}'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return `http://127.0.0.1:${port}`
}

function probeWith(base: PipelineCapabilitySnapshot, settings: ComfyUiSettingsSource, workflows: ComicWorkflowRecord[], timeoutMs = 3000) {
  const provider: CapabilityProbe = { probe: async () => base }
  return new ComfyUiCapabilityProbe(provider, settings, workflowSource(workflows), { timeoutMs })
}

describe('ComfyUiCapabilityProbe', () => {
  it('advertises configured image/video workflows with live GPU/node/model checks and no submission calls', async () => {
    const mock = await startMockComfy()
    const snapshot = await probeWith(
      baseSnapshot(),
      settingsOf(mock.baseUrl),
      [workflow('wf-image'), workflow('wf-video', { outputKind: 'video' })],
    ).probe()

    expect(snapshot.tools.image_selector).toEqual({
      status: 'available',
      available: true,
      provider: 'comfyui:comfy-a:wf-image',
      capability: 'image',
      runtime: 'host-comfyui-gateway',
    })
    expect(snapshot.tools.video_selector).toMatchObject({
      status: 'available',
      available: true,
      provider: 'comfyui:comfy-a:wf-video',
      capability: 'video',
      runtime: 'host-comfyui-gateway',
      cancelSupported: false,
    })
    expect(snapshot.tools.video_selector.cancelNote).toContain('不支持安全取消')
    expect(snapshot.runtimeWarnings.some((line) => line.includes('不支持安全取消'))).toBe(true)
    expect(snapshot.tools.video_compose).toEqual(baseSnapshot().tools.video_compose)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('缺少模型') || line.includes('缺少节点'))).toBe(false)
    expect(mock.requests).toEqual(['GET /system_stats', 'GET /object_info'])
    expect(JSON.stringify(snapshot)).not.toContain('sk-secret')
  })

  it('reports a missing model explicitly and leaves the tool unavailable', async () => {
    const mock = await startMockComfy({ catalog: catalog({ unetModels: ['other-model.safetensors'] }) })
    const snapshot = await probeWith(baseSnapshot(), settingsOf(mock.baseUrl), [workflow('wf-image')]).probe()

    expect(snapshot.tools.image_selector).toEqual(baseSnapshot().tools.image_selector)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('缺少模型') && line.includes('mock-unet.safetensors'))).toBe(true)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('测试工作流 wf-image'))).toBe(true)
  })

  it('reports a missing custom node explicitly and leaves the tool unavailable', async () => {
    const mock = await startMockComfy({ catalog: catalog({ omitNode: 'KSampler' }) })
    const snapshot = await probeWith(baseSnapshot(), settingsOf(mock.baseUrl), [workflow('wf-image')]).probe()

    expect(snapshot.tools.image_selector.available).toBe(false)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('缺少节点') && line.includes('KSampler'))).toBe(true)
  })

  it('reports no GPU explicitly and keeps an already available cloud route intact', async () => {
    const mock = await startMockComfy({ gpu: false })
    const cloudBase = baseSnapshot()
    cloudBase.tools.image_selector = {
      status: 'available',
      available: true,
      provider: 'muse2api:cloud-image',
      capability: 'image',
      runtime: 'host-muse-gateway',
    }
    cloudBase.tools.video_selector = {
      status: 'available',
      available: true,
      provider: 'muse2api:cloud-video',
      capability: 'video',
      runtime: 'host-muse-gateway',
    }
    const snapshot = await probeWith(cloudBase, settingsOf(mock.baseUrl), [
      workflow('wf-image'),
      workflow('wf-video', { outputKind: 'video' }),
    ]).probe()

    expect(snapshot.tools.image_selector).toEqual(cloudBase.tools.image_selector)
    expect(snapshot.tools.video_selector).toEqual(cloudBase.tools.video_selector)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('未检测到可用 GPU'))).toBe(true)
  })

  it('reports unreachable servers without claiming local tools', async () => {
    const url = await closedServerUrl()
    const snapshot = await probeWith(baseSnapshot(), settingsOf(url), [workflow('wf-image')], 1500).probe()

    expect(snapshot.tools.image_selector.available).toBe(false)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('无法连接 ComfyUI'))).toBe(true)
  })

  it('never advertises disabled or unverified workflows and avoids contacting the server', async () => {
    const mock = await startMockComfy()
    const snapshot = await probeWith(baseSnapshot(), settingsOf(mock.baseUrl), [
      workflow('disabled', { enabled: false }),
      workflow('unverified', { verified: false }),
      workflow('other-backend', { backendId: 'another-backend' }),
    ]).probe()

    expect(snapshot.tools.image_selector.available).toBe(false)
    expect(snapshot.runtimeWarnings.some((line) => line.includes('未配置已启用且已验证的工作流'))).toBe(true)
    expect(mock.requests).toEqual([])
  })

  it('supports the legacy single ComfyUI config as the default backend', async () => {
    const mock = await startMockComfy()
    const legacySettings: ComfyUiSettingsSource = {
      listBackendsWithSecrets: () => [],
      getComfyUiConfig: () => ({ server: mock.baseUrl }),
    }
    const snapshot = await probeWith(baseSnapshot(), legacySettings, [workflow('wf-image', { backendId: null })]).probe()
    expect(snapshot.tools.image_selector).toMatchObject({
      available: true,
      provider: 'comfyui:default:wf-image',
    })
  })
})
