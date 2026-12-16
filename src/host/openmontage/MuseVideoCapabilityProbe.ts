import { MuseApiClient } from '../muse/MuseApiClient'
import { probeMuseCapabilities } from '../muse/MuseCapabilities'
import { resolveMuseConfig, type ResolvedMuseConfig } from '../muse/types'
import type { MuseBackendSettingsSource } from './MuseImageCapabilityProbe'
import { MUSE_OPENMONTAGE_RUNTIME } from './MuseImageCapabilityProbe'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'

export const MUSE_VIDEO_PROVIDER_PREFIX = 'muse2api:'
export const MUSE_VIDEO_CANCEL_SUPPORTED = false
export const MUSE_VIDEO_CANCEL_NOTE = 'Muse2API 当前协议未提供视频任务取消端点；取消本地等待不会取消远端任务，重跑会继续查询同一远端任务'

export function museVideoProviderId(backendId: string): string {
  return `${MUSE_VIDEO_PROVIDER_PREFIX}${backendId}`
}

export function parseMuseVideoProviderId(provider: string): string | null {
  const value = provider.trim()
  if (!value.startsWith(MUSE_VIDEO_PROVIDER_PREFIX)) return null
  const id = value.slice(MUSE_VIDEO_PROVIDER_PREFIX.length).trim()
  return id || null
}

/** Enabled video-capable Muse2API backends in deterministic order; configs stay Host-side only. */
export function listMuseVideoConfigs(settings: MuseBackendSettingsSource): ResolvedMuseConfig[] {
  const backends = settings.listBackendsWithSecrets()
    .filter((backend) => backend.kind === 'muse2api' && backend.muse)
    .slice()
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
  const configs: ResolvedMuseConfig[] = []
  for (const backend of backends) {
    try {
      const config = resolveMuseConfig(backend.id, backend.muse!)
      if (!config.capabilities.video || !config.baseUrl) continue
      configs.push(config)
    } catch {
      // Invalid/incomplete backend entries are skipped; never surface secrets.
    }
  }
  return configs
}

/** Resolve one configured video-capable backend by id (runner entry point). */
export function resolveMuseVideoConfig(
  settings: MuseBackendSettingsSource,
  backendId: string,
): ResolvedMuseConfig | null {
  const backend = settings.listBackendsWithSecrets().find((item) => item.id === backendId && item.kind === 'muse2api')
  if (!backend?.muse) return null
  try {
    const config = resolveMuseConfig(backend.id, backend.muse)
    if (!config.capabilities.video || !config.baseUrl) return null
    return config
  } catch {
    return null
  }
}

/**
 * Overlay Muse2API video discovery on top of the upstream capability snapshot.
 * Discovery only calls GET /models (unbilled) and never persists credentials.
 * Muse2API exposes no public remote-cancel endpoint; the overlay states that
 * explicitly instead of advertising a cancel capability that does not exist.
 */
export class MuseVideoCapabilityProbe implements CapabilityProbe {
  private readonly base: CapabilityProbe
  private readonly settings: MuseBackendSettingsSource
  private readonly discoveryTimeoutMs: number

  constructor(
    base: CapabilityProbe,
    settings: MuseBackendSettingsSource,
    options: { discoveryTimeoutMs?: number } = {},
  ) {
    this.base = base
    this.settings = settings
    this.discoveryTimeoutMs = options.discoveryTimeoutMs ?? 5_000
  }

  async probe(options: { toolNames?: string[] } = {}): Promise<PipelineCapabilitySnapshot> {
    const snapshot = await this.base.probe(options)
    const requested = options.toolNames
    if (requested && !requested.includes('video_selector')) return snapshot
    for (const config of listMuseVideoConfigs(this.settings)) {
      const client = new MuseApiClient({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requestTimeoutMs: Math.min(config.requestTimeoutMs, this.discoveryTimeoutMs),
      })
      const view = await probeMuseCapabilities(client)
      if (!view.ok) continue
      const configured = config.videoModel
      const model = configured
        ? (view.models.length === 0 || view.models.includes(configured) ? configured : undefined)
        : view.suggestedVideoModel
      if (!model) continue
      const previous = snapshot.tools.video_selector
      const warning = `视频工具 video_selector（provider ${museVideoProviderId(config.backendId)}）不支持远端取消：${MUSE_VIDEO_CANCEL_NOTE}`
      return {
        ...snapshot,
        tools: {
          ...snapshot.tools,
          video_selector: {
            status: 'available',
            available: true,
            provider: museVideoProviderId(config.backendId),
            capability: previous?.capability ?? 'video',
            runtime: MUSE_OPENMONTAGE_RUNTIME,
            cancelSupported: MUSE_VIDEO_CANCEL_SUPPORTED,
            cancelNote: MUSE_VIDEO_CANCEL_NOTE,
          },
        },
        runtimeWarnings: snapshot.runtimeWarnings.includes(warning)
          ? snapshot.runtimeWarnings
          : [...snapshot.runtimeWarnings, warning],
      }
    }
    return snapshot
  }
}
