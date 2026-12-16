import { WindowsSapiTtsProvider } from '../storybook/StorybookNarrationService'
import { WINDOWS_SAPI_PROVIDER_ID } from './ScriptTts'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'

export interface SapiVoiceSource {
  listVoices(): Promise<Array<{ id: string; language: string }>>
}

/**
 * Overlays the real local Windows SAPI narration capability onto the upstream
 * registry probe. The tool is only advertised when an installed voice is found;
 * actual synthesis still happens through LocalSapiAssetToolRunner at asset time.
 */
export class LocalSapiCapabilityProbe implements CapabilityProbe {
  private readonly base: CapabilityProbe
  private readonly voices: SapiVoiceSource

  constructor(
    base: CapabilityProbe,
    voices: SapiVoiceSource = new WindowsSapiTtsProvider(),
  ) {
    this.base = base
    this.voices = voices
  }

  async probe(options: { toolNames?: string[] } = {}): Promise<PipelineCapabilitySnapshot> {
    const snapshot = await this.base.probe(options)
    let voices: Array<{ id: string; language: string }> = []
    try {
      voices = await this.voices.listVoices()
    } catch {
      return snapshot
    }
    if (voices.length === 0) return snapshot
    const previous = snapshot.tools.tts_selector
    return {
      ...snapshot,
      tools: {
        ...snapshot.tools,
        tts_selector: {
          status: 'available',
          available: true,
          provider: WINDOWS_SAPI_PROVIDER_ID,
          capability: previous?.capability ?? 'tts',
          runtime: WINDOWS_SAPI_PROVIDER_ID,
        },
      },
    }
  }
}
