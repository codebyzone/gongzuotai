export const PROPOSAL_DEMO_MANIFEST = `name: proposal-demo
version: "1.0"
description: Synthetic proposal pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/proposal/research-director
    produces: [research_brief]
    tools_available: []
  - name: proposal
    skill: pipelines/proposal/proposal-director
    required_artifacts_in: [research_brief]
    produces: [proposal_packet, decision_log]
    tools_available: []
  - name: assets
    skill: pipelines/proposal/asset-director
    required_artifacts_in: [proposal_packet]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_selector, music_gen, diagram_gen]
    tools_available: [tts_selector, image_selector, video_selector, music_gen, diagram_gen]
  - name: compose
    skill: pipelines/proposal/compose-director
    required_artifacts_in: [asset_manifest]
    produces: [render_report]
    required_tools: [video_compose, audio_mixer]
    optional_tools: [video_stitch]
    tools_available: [video_compose, audio_mixer, video_stitch]
`

export const PROPOSAL_MANIFEST_SCHEMA = JSON.stringify({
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

export const PROPOSAL_PACKET_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/proposal_packet',
  title: 'Synthetic Proposal Packet Fixture',
  type: 'object',
  required: ['version', 'concept_options', 'selected_concept', 'production_plan', 'cost_estimate', 'approval'],
  properties: {
    version: { type: 'string', const: '1.0' },
    concept_options: {
      type: 'array',
      minItems: 3,
      items: {
        type: 'object',
        required: ['id', 'title', 'hook', 'narrative_structure', 'visual_approach', 'target_duration_seconds', 'why_this_works'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          hook: { type: 'string' },
          narrative_structure: {
            type: 'string',
            enum: ['analogy', 'problem_solution', 'journey', 'debate', 'myth_busting', 'timeline', 'comparison', 'tutorial', 'story', 'data_narrative'],
          },
          visual_approach: { type: 'string' },
          suggested_playbook: { type: 'string' },
          target_audience: { type: 'string' },
          target_platform: { type: 'string', enum: ['youtube', 'instagram', 'tiktok', 'linkedin', 'generic'] },
          target_duration_seconds: { type: 'number', minimum: 1 },
          key_points: { type: 'array', minItems: 2, items: { type: 'string' } },
          core_message: { type: 'string' },
          cta: { type: 'string' },
          tone: { type: 'string' },
          grounded_in: stringArray,
          why_this_works: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    selected_concept: {
      type: 'object',
      required: ['concept_id', 'rationale'],
      properties: {
        concept_id: { type: 'string' },
        rationale: { type: 'string' },
        modifications: stringArray,
      },
      additionalProperties: false,
    },
    production_plan: {
      type: 'object',
      required: ['pipeline', 'stages'],
      properties: {
        pipeline: { type: 'string' },
        playbook: { type: 'string' },
        stages: {
          type: 'array',
          items: {
            type: 'object',
            required: ['stage', 'tools', 'approach'],
            properties: {
              stage: { type: 'string' },
              tools: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['tool_name', 'role', 'available'],
                  properties: {
                    tool_name: { type: 'string' },
                    role: { type: 'string' },
                    provider: { type: 'string' },
                    available: { type: 'boolean' },
                    estimated_cost_usd: { type: 'number', minimum: 0 },
                    why_this_provider: { type: 'string' },
                  },
                  additionalProperties: false,
                },
              },
              approach: { type: 'string' },
              fallback_if_unavailable: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        quality_tradeoffs: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tradeoff', 'recommendation'],
            properties: {
              tradeoff: { type: 'string' },
              recommendation: { type: 'string' },
              quality_impact: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        alternative_paths: {
          type: 'array',
          items: {
            type: 'object',
            required: ['description', 'total_cost_usd', 'quality_level'],
            properties: {
              description: { type: 'string' },
              total_cost_usd: { type: 'number', minimum: 0 },
              quality_level: { type: 'string', enum: ['premium', 'standard', 'budget', 'free'] },
              what_changes: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        delivery_promise: {
          type: 'object',
          required: ['promise_type', 'motion_required', 'tone_mode', 'quality_floor'],
          properties: {
            promise_type: {
              type: 'string',
              enum: ['motion_led', 'source_led', 'data_explainer', 'teacher_explainer', 'screen_demo', 'avatar_presenter', 'hybrid', 'localization'],
            },
            motion_required: { type: 'boolean' },
            source_required: { type: 'boolean' },
            tone_mode: { type: 'string' },
            quality_floor: { type: 'string', enum: ['draft', 'presentable', 'broadcast'] },
            approved_fallback: { type: ['string', 'null'] },
          },
          additionalProperties: false,
        },
        renderer_family: {
          type: 'string',
          enum: ['explainer-data', 'explainer-teacher', 'cinematic-trailer', 'documentary-montage', 'product-reveal', 'screen-demo', 'presenter', 'animation-first'],
        },
        render_runtime: { type: 'string', enum: ['remotion', 'hyperframes', 'ffmpeg'] },
        composition_mode: { type: 'string', enum: ['templated', 'atelier'] },
        art_direction: { type: 'string' },
        taste_profile: { $ref: '#/$defs/taste_profile' },
        music_source: {
          type: 'object',
          properties: {
            source_type: { type: 'string', enum: ['user_library', 'ai_generated', 'bring_your_own', 'none'] },
            track_path: { type: 'string' },
            provider: { type: 'string' },
            mood_direction: { type: 'string' },
            estimated_cost_usd: { type: 'number', minimum: 0 },
          },
          additionalProperties: false,
        },
        voice_selection: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
            voice_id: { type: 'string' },
            rationale: { type: 'string' },
            estimated_cost_usd: { type: 'number', minimum: 0 },
            delivery_style: { type: 'string' },
            pacing_policy: { type: 'string' },
            sample_approval_required: { type: 'boolean' },
          },
          additionalProperties: false,
        },
        decision_log_ref: { type: 'string' },
        provider_rankings: {
          type: 'object',
          properties: {
            video: { type: 'array', items: { $ref: '#/$defs/provider_ranking' } },
            image: { type: 'array', items: { $ref: '#/$defs/provider_ranking' } },
            tts: { type: 'array', items: { $ref: '#/$defs/provider_ranking' } },
            music: { type: 'array', items: { $ref: '#/$defs/provider_ranking' } },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    cost_estimate: {
      type: 'object',
      required: ['total_estimated_usd', 'line_items', 'budget_verdict'],
      properties: {
        total_estimated_usd: { type: 'number', minimum: 0 },
        line_items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tool', 'operation', 'estimated_usd'],
            properties: {
              tool: { type: 'string' },
              operation: { type: 'string' },
              quantity: { type: 'number' },
              estimated_usd: { type: 'number', minimum: 0 },
              notes: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
        budget_cap_usd: { type: 'number', minimum: 0 },
        budget_verdict: { type: 'string', enum: ['within_budget', 'near_limit', 'over_budget', 'no_budget_set'] },
        savings_options: stringArray,
      },
      additionalProperties: false,
    },
    approval: {
      type: 'object',
      required: ['status'],
      properties: {
        status: { type: 'string', enum: ['pending', 'approved', 'approved_with_changes', 'rejected'] },
        user_notes: { type: 'string' },
        approved_budget_usd: { type: 'number', minimum: 0 },
      },
      additionalProperties: false,
    },
    metadata: { type: 'object' },
  },
  $defs: {
    taste_profile: {
      type: 'object',
      required: ['design_read', 'visual_variance', 'motion_intensity', 'information_density'],
      properties: {
        design_read: { type: 'string' },
        visual_variance: { type: 'integer', minimum: 1, maximum: 10 },
        motion_intensity: { type: 'integer', minimum: 1, maximum: 10 },
        information_density: { type: 'integer', minimum: 1, maximum: 10 },
        palette_discipline: { type: 'string' },
        layout_variation: { type: 'string' },
        reference_strategy: { type: 'string' },
        anti_patterns: stringArray,
        quality_gates: stringArray,
      },
      additionalProperties: false,
    },
    provider_ranking: {
      type: 'object',
      required: ['tool_name', 'provider', 'weighted_score'],
      properties: {
        tool_name: { type: 'string' },
        provider: { type: 'string' },
        weighted_score: { type: 'number' },
        task_fit: { type: 'number' },
        output_quality: { type: 'number' },
        explanation: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  allOf: [
    {
      if: {
        properties: {
          approval: {
            properties: { status: { enum: ['approved', 'approved_with_changes'] } },
            required: ['status'],
          },
        },
      },
      then: {
        properties: {
          production_plan: { required: ['render_runtime'] },
        },
      },
    },
  ],
  additionalProperties: false,
}

export const DECISION_LOG_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/decision_log',
  title: 'Synthetic Decision Log Fixture',
  type: 'object',
  required: ['version', 'project_id', 'decisions'],
  properties: {
    version: { type: 'string', const: '1.0' },
    project_id: { type: 'string' },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['decision_id', 'stage', 'category', 'subject', 'options_considered', 'selected', 'reason'],
        properties: {
          decision_id: { type: 'string' },
          stage: { type: 'string' },
          category: {
            type: 'string',
            enum: [
              'pipeline_selection', 'provider_selection', 'renderer_family_selection', 'render_runtime_selection',
              'composition_mode', 'playbook_selection', 'fallback_decision', 'budget_tradeoff', 'downgrade_approval',
              'music_source', 'motion_commitment', 'concept_selection', 'voice_selection', 'capability_extension',
              'playbook_override', 'visual_accuracy_check', 'approval_policy',
            ],
          },
          subject: { type: 'string' },
          options_considered: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['option_id', 'label', 'score', 'reason'],
              properties: {
                option_id: { type: 'string' },
                label: { type: 'string' },
                score: { type: 'number', minimum: 0, maximum: 1 },
                reason: { type: 'string' },
                rejected_because: { type: 'string' },
              },
              additionalProperties: false,
            },
          },
          selected: { type: 'string' },
          reason: { type: 'string' },
          user_visible: { type: 'boolean' },
          user_approved: { type: 'boolean' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
}

export function proposalDemoCapabilities(options: {
  remotion?: boolean
  hyperframes?: boolean
  ffmpeg?: boolean
  tools?: Record<string, boolean>
} = {}): Record<string, unknown> {
  const tools = options.tools ?? {
    tts_selector: true,
    image_selector: true,
    video_selector: true,
    music_gen: true,
    diagram_gen: true,
    video_compose: true,
    audio_mixer: true,
    video_stitch: true,
  }
  const toolEntries: Record<string, Record<string, unknown>> = {}
  for (const [name, available] of Object.entries(tools)) {
    toolEntries[name] = {
      available,
      status: available ? 'ok' : 'unavailable',
      provider: name.endsWith('_selector') ? 'selector' : 'local',
      capability: name.replace(/_selector$/, ''),
    }
  }
  return {
    source: 'provided',
    generatedAt: '2026-12-15T08:00:00.000Z',
    engineReady: true,
    renderReady: Boolean(options.ffmpeg ?? true),
    agent: { available: true, reason: null },
    renderers: {
      ffmpeg: Boolean(options.ffmpeg ?? true),
      remotion: Boolean(options.remotion ?? false),
      hyperframes: Boolean(options.hyperframes ?? true),
    },
    tools: toolEntries,
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: [],
  }
}
