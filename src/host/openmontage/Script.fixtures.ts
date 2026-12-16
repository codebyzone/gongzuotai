import { ttsRateForPace, type ScriptTtsMeasureRequest, type ScriptTtsMeasureResult, type ScriptTtsMeasurer } from './ScriptTts'

export const SCRIPT_DEMO_MANIFEST = `name: script-demo
version: "1.0"
description: Synthetic script pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/script/research-director
    produces: [research_brief]
    tools_available: []
  - name: proposal
    skill: pipelines/script/proposal-director
    required_artifacts_in: [research_brief]
    produces: [proposal_packet, decision_log]
    tools_available: []
  - name: script
    skill: pipelines/script/script-director
    required_artifacts_in: [proposal_packet]
    optional_artifacts_in: [research_brief]
    produces: [script]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: scene_plan
    skill: pipelines/script/scene-plan-director
    required_artifacts_in: [script]
    optional_artifacts_in: [proposal_packet]
    produces: [scene_plan]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: assets
    skill: pipelines/script/asset-director
    required_artifacts_in: [scene_plan]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector]
    tools_available: [tts_selector, image_selector]
`

export const SCRIPT_MANIFEST_SCHEMA = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          skill: { type: 'string' },
          required_artifacts_in: { type: 'array', items: { type: 'string' } },
          optional_artifacts_in: { type: 'array', items: { type: 'string' } },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
          tools_available: { type: 'array', items: { type: 'string' } },
          checkpoint_required: { type: 'boolean' },
          human_approval_default: { type: 'boolean' },
        },
      },
    },
  },
})

const stringArray = { type: 'array', items: { type: 'string' } }

export const SCRIPT_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/script',
  title: 'Synthetic Production Script Fixture',
  type: 'object',
  required: ['version', 'title', 'total_duration_seconds', 'sections'],
  properties: {
    version: { type: 'string', const: '1.0' },
    title: { type: 'string' },
    total_duration_seconds: { type: 'number', minimum: 1 },
    voice_performance: {
      type: 'object',
      properties: {
        performance_intent: { type: 'string' },
        pacing_profile: {
          type: 'string',
          enum: ['contemplative', 'conversational', 'energetic', 'technical', 'cinematic', 'custom'],
        },
        energy_curve: { type: 'string' },
        pause_policy: { type: 'string' },
        sample_section_id: { type: 'string' },
        provider_notes: { type: 'object', additionalProperties: { type: 'string' } },
      },
      additionalProperties: false,
    },
    sections: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'text', 'start_seconds', 'end_seconds'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          text: { type: 'string' },
          start_seconds: { type: 'number', minimum: 0 },
          end_seconds: { type: 'number', minimum: 0 },
          speaker_directions: { type: 'string' },
          delivery_cues: {
            type: 'object',
            properties: {
              pace: { type: 'string', enum: ['slow', 'measured', 'conversational', 'brisk', 'fast', 'custom'] },
              energy: { type: 'string' },
              emphasis_words: stringArray,
              pause_before_seconds: { type: 'number', minimum: 0 },
              pause_after_seconds: { type: 'number', minimum: 0 },
              delivery_note: { type: 'string' },
              provider_text: { type: 'string' },
            },
            additionalProperties: false,
          },
          enhancement_cues: {
            type: 'array',
            items: {
              type: 'object',
              required: ['type', 'description'],
              properties: {
                type: { type: 'string', enum: ['overlay', 'broll', 'diagram', 'stat_card', 'code_snippet', 'animation'] },
                description: { type: 'string' },
                timestamp_seconds: { type: 'number' },
              },
              additionalProperties: false,
            },
          },
          pronunciation_guides: {
            type: 'array',
            items: {
              type: 'object',
              required: ['word', 'phonetic'],
              properties: {
                word: { type: 'string' },
                phonetic: { type: 'string' },
              },
              additionalProperties: false,
            },
          },
          source_ref: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}

export interface SyntheticTtsMeasurerOptions {
  secondsPerChineseChar?: number
  secondsPerEnglishWord?: number
  providerId?: string
  voiceId?: string
  failWith?: Error
}

export interface CountingTtsMeasurer extends ScriptTtsMeasurer {
  readonly calls: ScriptTtsMeasureRequest[]
  resetCalls(): void
}

export function createSyntheticTtsMeasurer(options: SyntheticTtsMeasurerOptions = {}): CountingTtsMeasurer {
  const perChinese = options.secondsPerChineseChar ?? 0.19
  const perEnglishWord = options.secondsPerEnglishWord ?? 0.32
  const providerId = options.providerId ?? 'synthetic-measurer'
  const voiceId = options.voiceId ?? 'synthetic-voice'
  const calls: ScriptTtsMeasureRequest[] = []
  return {
    id: providerId,
    calls,
    resetCalls() { calls.length = 0 },
    async measure(request: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult> {
      calls.push({ ...request })
      if (options.failWith) throw options.failWith
      const text = request.text.trim()
      const isEnglish = /^[A-Za-z0-9\s.,!?'"():;%+-]+$/.test(text) && /[A-Za-z]{2,}/.test(text)
      const units = isEnglish
        ? text.split(/\s+/).filter(Boolean).length
        : text.replace(/\s+/g, '').length
      const rawSeconds = isEnglish ? units * perEnglishWord : units * perChinese
      const rate = ttsRateForPace(request.pace)
      const durationSeconds = Math.round(Math.max(0.5, rawSeconds / rate) * 1000) / 1000
      return { durationSeconds, providerId, voiceId, isLocal: true, rate }
    },
  }
}
