import type { Backend } from '../imagegen/types'
import { MuseApiClient } from '../muse/MuseApiClient'
import { probeMuseCapabilities } from '../muse/MuseCapabilities'
import { resolveMuseConfig, type ResolvedMuseConfig } from '../muse/types'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'

export interface MuseBackendSettingsSource {
  listBackendsWithSecrets(): Backend[]
}

export const MUSE_OPENMONTAGE_RUNTIME = 'host-muse-gateway'
export const MUSE_IMAGE_PROVIDER_PREFIX = 'muse2api:'

export function museImageProviderId(backendId: string): string {
  return `${MUSE_IMAGE_PROVIDER_PREFIX}${backendId}`
}

export function parseMuseImageProviderId(provider: string): string | null {
  const value = provider.trim()
  if (!value.startsWith(MUSE_IMAGE_PROVIDER_PREFIX)) return null
  const id = value.slice(MUSE_IMAGE_PROVIDER_PREFIX.length).trim()
  return id || null
}

/** Enabled Muse2API backends in deterministic order; configs stay Host-side only. */
export function listMuseImageConfigs(settings: MuseBackendSettingsSource): ResolvedMuseConfig[] {
  const backends = settings.listBackendsWithSecrets()
    .filter((backend) => backend.kind === 'muse2api' && backend.muse)
    .slice()
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
  const configs: ResolvedMuseConfig[] = []
  for (const backend of backends) {
    try {
      const config = resolveMuseConfig(backend.id, backend.muse!)
      if (!config.capabilities.image || !config.baseUrl) continue
      configs.push(config)
    } catch {
      // Invalid/incomplete backend entries are skipped; never surface secrets.
    }
  }
  return configs
}

/** Resolve one configured image-capable backend by id (runner entry point). */
export function resolveMuseImageConfig(
  settings: MuseBackendSettingsSource,
  backendId: string,
): ResolvedMuseConfig | null {
  const backend = settings.listBackendsWithSecrets().find((item) => item.id === backendId && item.kind === 'muse2api')
  if (!backend?.muse) return null
  try {
    const config = resolveMuseConfig(backend.id, backend.muse)
    if (!config.capabilities.image || !config.baseUrl) return null
    return config
  } catch {
    return null
  }
}

/**
 * Overlay Muse2API image discovery on top of the upstream capability snapshot.
 * Discovery only calls GET /models (unbilled) and never persists credentials.
 */
export class MuseImageCapabilityProbe implements CapabilityProbe {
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
    if (requested && !requested.includes('image_selector')) return snapshot
    for (const config of listMuseImageConfigs(this.settings)) {
      const client = new MuseApiClient({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requestTimeoutMs: Math.min(config.requestTimeoutMs, this.discoveryTimeoutMs),
      })
      const view = await probeMuseCapabilities(client)
      if (!view.ok) continue
      const configured = config.imageModel
      const model = configured
        ? (view.models.length === 0 || view.models.includes(configured) ? configured : undefined)
        : view.suggestedImageModel
      if (!model) continue
      const previous = snapshot.tools.image_selector
      return {
        ...snapshot,
        tools: {
          ...snapshot.tools,
          image_selector: {
            status: 'available',
            available: true,
            provider: museImageProviderId(config.backendId),
            capability: previous?.capability ?? 'image',
            runtime: MUSE_OPENMONTAGE_RUNTIME,
          },
        },
      }
    }
    return snapshot
  }
}
