export const EDIT_DEMO_MANIFEST = `name: edit-demo
version: "1.0"
description: Synthetic edit/audio/subtitle pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/edit/research-director
    produces: [research_brief]
    tools_available: []
  - name: proposal
    skill: pipelines/edit/proposal-director
    required_artifacts_in: [research_brief]
    produces: [proposal_packet, decision_log]
    tools_available: []
  - name: script
    skill: pipelines/edit/script-director
    required_artifacts_in: [proposal_packet]
    optional_artifacts_in: [research_brief]
    produces: [script]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: scene_plan
    skill: pipelines/edit/scene-plan-director
    required_artifacts_in: [script]
    optional_artifacts_in: [proposal_packet]
    produces: [scene_plan]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: assets
    skill: pipelines/edit/asset-director
    required_artifacts_in: [scene_plan]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_selector, diagram_gen, code_snippet, music_gen, math_animate]
    tools_available: [tts_selector, image_selector, video_selector, diagram_gen, code_snippet, music_gen, math_animate]
  - name: edit
    skill: pipelines/edit/edit-director
    required_artifacts_in: [scene_plan, asset_manifest]
    optional_artifacts_in: [script]
    produces: [edit_decisions]
    tools_available: [video_compose, audio_mixer]
    checkpoint_required: true
    human_approval_default: false
  - name: compose
    skill: pipelines/edit/compose-director
    required_artifacts_in: [edit_decisions]
    produces: [render_report]
    tools_available: [video_compose, audio_mixer]
`

export const EDIT_APPROVAL_DEMO_MANIFEST = EDIT_DEMO_MANIFEST
  .replace('name: edit-demo', 'name: edit-approval-demo')
  .replace('description: Synthetic edit/audio/subtitle pipeline fixture', 'description: Synthetic edit approval pipeline fixture')
  .replace('    human_approval_default: false', '    human_approval_default: true')

export const EDIT_DECISIONS_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/edit_decisions',
  title: 'Synthetic Edit Decisions Fixture',
  type: 'object',
  required: ['version', 'cuts', 'render_runtime'],
  properties: {
    version: { type: 'string', const: '1.0' },
    cuts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'source', 'in_seconds', 'out_seconds'],
        properties: {
          id: { type: 'string' },
          source: { type: 'string' },
          in_seconds: { type: 'number', minimum: 0 },
          out_seconds: { type: 'number', minimum: 0 },
          speed: { type: 'number', minimum: 0.1 },
          layer: { type: 'string', enum: ['primary', 'overlay', 'background'] },
          transform: {
            type: 'object',
            properties: {
              scale: { type: 'number', minimum: 0 },
              position: { type: 'string' },
              animation: { type: 'string' },
              crop: {
                type: 'object',
                properties: {
                  x: { type: 'number' },
                  y: { type: 'number' },
                  width: { type: 'number' },
                  height: { type: 'number' },
                },
                additionalProperties: false,
              },
            },
            additionalProperties: false,
          },
          transition_in: { type: 'string' },
          transition_out: { type: 'string' },
          transition_duration: { type: 'number', minimum: 0 },
          backgroundColor: { type: 'string' },
          reason: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    audio: {
      type: 'object',
      properties: {
        narration: {
          type: 'object',
          properties: {
            segments: {
              type: 'array',
              items: {
                type: 'object',
                required: ['asset_id', 'start_seconds'],
                properties: {
                  asset_id: { type: 'string' },
                  start_seconds: { type: 'number', minimum: 0 },
                  end_seconds: { type: 'number', minimum: 0 },
                },
                additionalProperties: false,
              },
            },
          },
          additionalProperties: false,
        },
        music: {
          type: 'object',
          properties: {
            asset_id: { type: 'string' },
            volume: { type: 'number', minimum: 0, maximum: 1 },
            fade_in_seconds: { type: 'number', minimum: 0 },
            fade_out_seconds: { type: 'number', minimum: 0 },
            ducking: {
              oneOf: [
                { type: 'boolean' },
                {
                  type: 'object',
                  properties: {
                    enabled: { type: 'boolean' },
                    threshold_db: { type: 'number' },
                    reduction_db: { type: 'number' },
                    attack_ms: { type: 'number', minimum: 0 },
                    release_ms: { type: 'number', minimum: 0 },
                  },
                  additionalProperties: false,
                },
              ],
            },
          },
          additionalProperties: false,
        },
        sfx: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              asset_id: { type: 'string' },
              start_seconds: { type: 'number', minimum: 0 },
              volume: { type: 'number', minimum: 0, maximum: 1 },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    subtitles: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        style: { type: 'string' },
        source: { type: 'string' },
        font: { type: 'string' },
        font_size: { type: 'integer' },
        color: { type: 'string' },
        outline_color: { type: 'string' },
        background: { type: 'string' },
        position: { type: 'string', enum: ['top-center', 'bottom-center', 'center'] },
        max_words_per_line: { type: 'integer', minimum: 1 },
        caption_props: { type: 'object' },
      },
      additionalProperties: false,
    },
    renderer_family: {
      type: 'string',
      enum: ['explainer-data', 'explainer-teacher', 'cinematic-trailer', 'documentary-montage', 'product-reveal', 'screen-demo', 'presenter', 'animation-first'],
    },
    render_runtime: { type: 'string', enum: ['remotion', 'hyperframes', 'ffmpeg'] },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}
