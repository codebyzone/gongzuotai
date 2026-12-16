import { describe, expect, it } from 'vitest'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import { LocalSapiCapabilityProbe } from './LocalSapiCapabilityProbe'

function baseSnapshot(): PipelineCapabilitySnapshot {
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

describe('LocalSapiCapabilityProbe', () => {
  it('advertises tts_selector with the local windows-sapi provider when a voice is installed', async () => {
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const probe = new LocalSapiCapabilityProbe(base, {
      listVoices: async () => [{ id: 'Microsoft Huihui', language: 'zh-CN' }],
    })
    const snapshot = await probe.probe()
    expect(snapshot.tools.tts_selector).toEqual({
      status: 'available',
      available: true,
      provider: 'windows-sapi',
      capability: 'tts',
      runtime: 'windows-sapi',
    })
    expect(snapshot.tools.video_compose).toEqual(baseSnapshot().tools.video_compose)
    expect(snapshot.source).toBe('upstream-registry')
    expect(snapshot.agent.available).toBe(false)
  })

  it('keeps the upstream snapshot when no local voice is available or probing fails', async () => {
    const base: CapabilityProbe = { probe: async () => baseSnapshot() }
    const noVoices = new LocalSapiCapabilityProbe(base, { listVoices: async () => [] })
    expect((await noVoices.probe()).tools.tts_selector.available).toBe(false)

    const failingVoices = new LocalSapiCapabilityProbe(base, {
      listVoices: async () => { throw new Error('powershell unavailable') },
    })
    expect((await failingVoices.probe()).tools.tts_selector).toEqual(baseSnapshot().tools.tts_selector)
  })
})
