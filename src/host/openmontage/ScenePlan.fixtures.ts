export const SCENE_PLAN_DEMO_MANIFEST = `name: scene-plan-demo
version: "1.0"
description: Synthetic scene plan pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/scene-plan/research-director
    produces: [research_brief]
    tools_available: []
  - name: proposal
    skill: pipelines/scene-plan/proposal-director
    required_artifacts_in: [research_brief]
    produces: [proposal_packet, decision_log]
    tools_available: []
  - name: script
    skill: pipelines/scene-plan/script-director
    required_artifacts_in: [proposal_packet]
    optional_artifacts_in: [research_brief]
    produces: [script]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: scene_plan
    skill: pipelines/scene-plan/scene-plan-director
    required_artifacts_in: [script]
    optional_artifacts_in: [proposal_packet]
    produces: [scene_plan]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: assets
    skill: pipelines/scene-plan/asset-director
    required_artifacts_in: [scene_plan]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_selector, diagram_gen, code_snippet, music_gen, math_animate]
    tools_available: [tts_selector, image_selector, video_selector, diagram_gen, code_snippet, music_gen, math_animate]
  - name: compose
    skill: pipelines/scene-plan/compose-director
    required_artifacts_in: [asset_manifest]
    produces: [edit_decision_list]
    tools_available: [video_compose]
`

const stringArray = { type: 'array', items: { type: 'string' } }

export const SCENE_PLAN_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/scene_plan',
  title: 'Synthetic Scene Plan Fixture',
  type: 'object',
  required: ['version', 'scenes'],
  properties: {
    version: { type: 'string', const: '1.0' },
    style_playbook: { type: 'string' },
    scenes: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['id', 'type', 'description', 'start_seconds', 'end_seconds'],
        properties: {
          id: { type: 'string' },
          type: {
            type: 'string',
            enum: ['talking_head', 'broll', 'animation', 'character_scene', 'diagram', 'text_card', 'transition', 'generated', 'screen_recording'],
          },
          description: { type: 'string' },
          start_seconds: { type: 'number', minimum: 0 },
          end_seconds: { type: 'number', minimum: 0 },
          script_section_id: { type: 'string' },
          framing: { type: 'string' },
          movement: { type: 'string' },
          transition_in: { type: 'string' },
          transition_out: { type: 'string' },
          overlay_notes: { type: 'string' },
          shot_language: {
            type: 'object',
            properties: {
              shot_size: {
                type: 'string',
                enum: ['extreme_wide', 'wide', 'medium_wide', 'medium', 'medium_close', 'close_up', 'extreme_close_up', 'over_shoulder', 'insert', 'establishing'],
              },
              camera_movement: {
                type: 'string',
                enum: ['static', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down', 'dolly_in', 'dolly_out', 'tracking_left', 'tracking_right', 'crane_up', 'crane_down', 'handheld', 'steadicam', 'whip_pan', 'orbital', 'zoom_in', 'zoom_out', 'rack_focus'],
              },
              lens_mm: { type: 'integer', enum: [14, 24, 35, 50, 85, 135, 200] },
              lighting_key: {
                type: 'string',
                enum: ['high_key', 'low_key', 'natural', 'golden_hour', 'blue_hour', 'tungsten_warm', 'neon', 'silhouette', 'rim_lit', 'volumetric', 'overcast_soft'],
              },
              depth_of_field: { type: 'string', enum: ['shallow', 'medium', 'deep'] },
              color_temperature: { type: 'string', enum: ['cool', 'neutral', 'warm', 'mixed'] },
            },
            additionalProperties: false,
          },
          shot_intent: { type: 'string' },
          narrative_role: {
            type: 'string',
            enum: ['establish_context', 'introduce_subject', 'build_tension', 'deliver_payload', 'transition', 'emotional_beat', 'evidence', 'comparison', 'resolution', 'call_to_action'],
          },
          information_role: { type: 'string' },
          hero_moment: { type: 'boolean' },
          character_actions: {
            type: 'array',
            items: {
              type: 'object',
              required: ['character_id', 'action_sequence'],
              properties: {
                character_id: { type: 'string' },
                emotion: { type: 'string' },
                action_sequence: { type: 'array', minItems: 1, items: { type: 'string' } },
                dialogue: { type: 'string' },
                target: { type: 'string' },
                notes: { type: 'string' },
              },
              additionalProperties: false,
            },
          },
          texture_keywords: stringArray,
          required_assets: {
            type: 'array',
            items: {
              type: 'object',
              required: ['type', 'description', 'source'],
              properties: {
                type: { type: 'string' },
                description: { type: 'string' },
                source: { type: 'string', enum: ['generate', 'source', 'provided', 'record'] },
                tool: { type: 'string' },
                provider: { type: 'string' },
              },
            },
          },
        },
        additionalProperties: false,
      },
    },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}
