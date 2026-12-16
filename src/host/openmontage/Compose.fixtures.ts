import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ComposeToolError, type ComposeToolRequest, type ComposeToolResult, type ComposeToolRunner } from './ComposeTools'

type JsonObject = Record<string, unknown>

export const COMPOSE_DEMO_MANIFEST = `name: compose-demo
version: "1.0"
description: Synthetic render and quality inspection pipeline fixture
category: demo
stages:
  - name: research
    skill: pipelines/compose/research-director
    produces: [research_brief]
    tools_available: []
  - name: proposal
    skill: pipelines/compose/proposal-director
    required_artifacts_in: [research_brief]
    produces: [proposal_packet, decision_log]
    tools_available: []
  - name: script
    skill: pipelines/compose/script-director
    required_artifacts_in: [proposal_packet]
    optional_artifacts_in: [research_brief]
    produces: [script]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: scene_plan
    skill: pipelines/compose/scene-plan-director
    required_artifacts_in: [script]
    optional_artifacts_in: [proposal_packet]
    produces: [scene_plan]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
  - name: assets
    skill: pipelines/compose/asset-director
    required_artifacts_in: [scene_plan]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector, diagram_gen]
    optional_tools: [video_selector, code_snippet, music_gen]
    tools_available: [tts_selector, image_selector, video_selector, diagram_gen, code_snippet, music_gen]
  - name: edit
    skill: pipelines/compose/edit-director
    required_artifacts_in: [scene_plan, asset_manifest]
    optional_artifacts_in: [script]
    produces: [edit_decisions]
    tools_available: [video_compose, audio_mixer]
    checkpoint_required: true
    human_approval_default: false
  - name: compose
    skill: pipelines/compose/compose-director
    required_artifacts_in: [edit_decisions, asset_manifest]
    optional_artifacts_in: [scene_plan]
    produces: [render_report, final_review]
    required_tools: [video_compose, audio_mixer]
    optional_tools: [video_stitch]
    tools_available: [video_compose, audio_mixer, video_stitch]
    checkpoint_required: true
    human_approval_default: false
  - name: publish
    skill: pipelines/compose/publish-director
    required_artifacts_in: [render_report, final_review]
    produces: [publish_record]
    tools_available: []
    human_approval_default: true
`

export const COMPOSE_APPROVAL_DEMO_MANIFEST = COMPOSE_DEMO_MANIFEST
  .replace('name: compose-demo', 'name: compose-approval-demo')
  .replace('description: Synthetic render and quality inspection pipeline fixture', 'description: Synthetic compose approval pipeline fixture')
  .replace(/  - name: compose\n([\s\S]*?)    human_approval_default: false/, (block) => block.replace('    human_approval_default: false', '    human_approval_default: true'))

export const RENDER_REPORT_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/render_report',
  title: 'Synthetic Render Report Fixture',
  type: 'object',
  required: ['version', 'outputs'],
  properties: {
    version: { type: 'string', const: '1.0' },
    outputs: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['path', 'format', 'resolution', 'duration_seconds'],
        properties: {
          path: { type: 'string' },
          format: { type: 'string' },
          codec: { type: 'string' },
          audio_codec: { type: 'string' },
          resolution: { type: 'string' },
          fps: { type: 'number', minimum: 0 },
          duration_seconds: { type: 'number', minimum: 0 },
          file_size_bytes: { type: 'integer', minimum: 0 },
          platform_target: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    render_time_seconds: { type: 'number', minimum: 0 },
    warnings: { type: 'array', items: { type: 'string' } },
    verification_notes: { type: 'array', items: { type: 'string' } },
    render_grammar: { type: 'string' },
    slideshow_risk_score: {
      type: 'object',
      properties: {
        average: { type: 'number' },
        verdict: { type: 'string' },
      },
      additionalProperties: true,
    },
    decision_log_ref: { type: 'string' },
    final_review_ref: { type: 'string' },
    metadata: { type: 'object' },
  },
  additionalProperties: false,
}

export const FINAL_REVIEW_SYNTHETIC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/artifacts/final_review',
  title: 'Synthetic Final Review Fixture',
  type: 'object',
  required: ['version', 'output_path', 'status', 'checks'],
  properties: {
    version: { type: 'string', const: '1.0' },
    output_path: { type: 'string' },
    status: { type: 'string', enum: ['pass', 'revise', 'fail'] },
    checks: {
      type: 'object',
      required: ['technical_probe', 'visual_spotcheck', 'audio_spotcheck', 'promise_preservation', 'subtitle_check'],
      properties: {
        technical_probe: { type: 'object' },
        visual_spotcheck: { type: 'object' },
        audio_spotcheck: { type: 'object' },
        promise_preservation: { type: 'object' },
        subtitle_check: { type: 'object' },
        transcript_comparison: { type: 'object' },
        atelier: { type: 'object' },
      },
      additionalProperties: true,
    },
    issues_found: { type: 'array', items: { type: 'string' } },
    recommended_action: {
      type: 'string',
      enum: ['present_to_user', 're_render', 'revise_edit', 'revise_assets', 'block', 're_author'],
    },
    metadata: { type: 'object' },
  },
  additionalProperties: true,
}

export type SyntheticComposeMode =
  | 'ok'
  | 'black'
  | 'frozen'
  | 'no_audio'
  | 'silent_audio'
  | 'wrong_duration'
  | 'wrong_resolution'
  | 'missing_output'
  | 'upstream_fail'
  | 'upstream_revise'

export interface SyntheticComposeCall {
  toolName: string
  outputPath: string
  inputs: JsonObject
}

export interface SyntheticComposeToolRunner extends ComposeToolRunner {
  readonly calls: SyntheticComposeCall[]
  resetCalls(): void
  setMode(mode: SyntheticComposeMode): void
  setFailWith(handler: ((request: ComposeToolRequest) => Error | null) | undefined): void
}

function probeFps(raw: unknown): number {
  const value = typeof raw === 'string' ? Number(raw.split('/')[0]) / Number(raw.split('/')[1] || 1) : Number(raw)
  return Number.isFinite(value) && value > 0 ? value : 30
}

function transformInputs(projectId: string, request: ComposeToolRequest): { aspect: string; width: number; height: number; fps: number; duration: number; audioPath: string | null } {
  const edit = request.inputs.edit_decisions as JsonObject | undefined
  const meta = edit && typeof edit.metadata === 'object' && edit.metadata ? edit.metadata as JsonObject : {}
  const aspect = typeof meta.aspectRatio === 'string' ? meta.aspectRatio : '16:9'
  const rawFps = Number(meta.fps)
  const fps = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : 30
  const timeline = meta.timeline && typeof meta.timeline === 'object' ? meta.timeline as JsonObject : {}
  const rawDuration = Number(timeline.totalDurationSeconds)
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 5
  const dims = aspect === '9:16' ? { width: 1080, height: 1920 }
    : aspect === '1:1' ? { width: 1080, height: 1080 }
      : { width: 1920, height: 1080 }
  const audioMix = meta.audioMix && typeof meta.audioMix === 'object' ? meta.audioMix as JsonObject : {}
  const audioRel = typeof audioMix.path === 'string' ? audioMix.path : null
  const audioPath = audioRel ? resolve(request.projectRoot, ...audioRel.split('/')) : null
  void projectId
  return { aspect, ...dims, fps, duration, audioPath }
}

/**
 * Deterministic local compose fixture for unit/API contract tests. It uses
 * real ffmpeg to produce an actual MP4 and clearly simulates only the upstream
 * tool boundary; the real-engine test exercises the actual upstream bridge.
 */
export function createSyntheticComposeToolRunner(options: { mode?: SyntheticComposeMode } = {}): SyntheticComposeToolRunner {
  const calls: SyntheticComposeCall[] = []
  let mode: SyntheticComposeMode = options.mode ?? 'ok'
  let failWith: ((request: ComposeToolRequest) => Error | null) | undefined

  const runner: SyntheticComposeToolRunner = {
    id: 'synthetic-compose-fixture',
    calls,
    resetCalls() { calls.length = 0 },
    setMode(next) { mode = next },
    setFailWith(handler) { failWith = handler },
    supports(toolName: string): boolean {
      return toolName === 'video_compose'
    },
    async execute(request: ComposeToolRequest): Promise<ComposeToolResult> {
      calls.push({ toolName: request.toolName, outputPath: request.outputPath, inputs: { ...request.inputs } })
      if (failWith) {
        const failure = failWith(request)
        if (failure) throw failure
      }
      const target = resolve(request.projectRoot, ...request.outputPath.split('/'))
      mkdirSync(dirname(target), { recursive: true })
      try { rmSync(target, { force: true }) } catch { /* best effort */ }
      const targetInfo = transformInputs(request.projectId, request)
      const width = mode === 'wrong_resolution' ? 640 : targetInfo.width
      const height = mode === 'wrong_resolution' ? 360 : targetInfo.height
      const duration = mode === 'wrong_duration' ? Math.max(1, Math.round(targetInfo.duration * 1.25 * 100) / 100) : targetInfo.duration
      const fps = targetInfo.fps
      if (mode !== 'missing_output') {
        const audioInput = targetInfo.audioPath && existsSync(targetInfo.audioPath) && mode !== 'wrong_duration'
          ? ['-i', targetInfo.audioPath]
          : ['-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:duration=${duration}`]
        const videoFilter = mode === 'black'
          ? `color=c=black:s=${width}x${height}:r=${fps}:d=${duration}`
          : mode === 'frozen'
            ? `color=c=0x1A120B:s=${width}x${height}:r=${fps}:d=${duration}`
            : `testsrc2=s=${width}x${height}:r=${fps}:d=${duration}`
        const videoInput = ['-f', 'lavfi', '-i', videoFilter]
        const args = [
          '-y',
          ...videoInput,
          ...audioInput,
          '-map', '0:v:0',
          ...(mode === 'no_audio' ? [] : ['-map', '1:a:0']),
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-b:v', '400k', '-maxrate', '600k', '-bufsize', '1200k',
          ...(mode === 'no_audio'
            ? []
            : mode === 'silent_audio'
              ? ['-af', 'volume=0', '-c:a', 'aac', '-b:a', '128k']
              : ['-c:a', 'aac', '-b:a', '128k']),
          '-t', String(duration),
          '-shortest',
          '-movflags', '+faststart',
          target,
        ]
        try {
          execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 180_000 })
        } catch (cause) {
          const stderr = cause && typeof cause === 'object' && 'stderr' in cause ? String((cause as { stderr?: unknown }).stderr ?? '') : ''
          throw new ComposeToolError('COMPOSE_TOOL_FAILED', `synthetic ffmpeg compose failed: ${cause instanceof Error ? cause.message : String(cause)} ${stderr.slice(-500)}`, true)
        }
        if (!existsSync(target) || statSync(target).size <= 0) {
          throw new ComposeToolError('COMPOSE_TOOL_FAILED', 'synthetic compose did not produce an MP4', true)
        }
      }
      const status = mode === 'upstream_fail' ? 'fail' : mode === 'upstream_revise' ? 'revise' : 'pass'
      const outputSize = existsSync(target) ? statSync(target).size : 0
      const finalReview: JsonObject = {
        version: '1.0',
        output_path: request.outputPath,
        status,
        checks: {
          technical_probe: {
            valid_container: mode !== 'missing_output',
            duration_seconds: duration,
            resolution: `${width}x${height}`,
            fps: probeFps(fps),
            has_audio: mode !== 'no_audio',
            codec: 'h264',
            file_size_bytes: outputSize,
            issues: mode === 'missing_output' ? ['Output file missing'] : [],
          },
          visual_spotcheck: {
            frames_sampled: 4,
            frame_paths: [],
            black_frames_detected: mode === 'black',
            broken_overlays: false,
            missing_assets: false,
            unreadable_text: false,
            issues: mode === 'black' ? ['Black frame detected'] : [],
          },
          audio_spotcheck: {
            narration_present: mode !== 'no_audio' && mode !== 'silent_audio',
            music_present: false,
            unexpected_silence: mode === 'no_audio' || mode === 'silent_audio',
            clipping_detected: false,
            mix_intelligible: mode !== 'no_audio' && mode !== 'silent_audio',
            issues: mode === 'no_audio' ? ['No audio stream'] : mode === 'silent_audio' ? ['Audio is silent'] : [],
          },
          promise_preservation: {
            delivery_promise_honored: true,
            renderer_family_used: 'explainer-data',
            render_runtime_used: typeof request.inputs.edit_decisions === 'object'
              ? String((request.inputs.edit_decisions as JsonObject).render_runtime ?? 'remotion')
              : 'remotion',
            runtime_swap_detected: false,
            runtime_swap_check: 'ok — synthetic fixture',
            motion_ratio_actual: 1,
            silent_downgrade_detected: false,
            issues: [],
          },
          subtitle_check: {
            subtitles_expected: true,
            subtitles_present: true,
            coverage_ratio: 1,
            timing_drift_detected: false,
            issues: [],
          },
        },
        issues_found: status === 'pass' ? [] : [`synthetic upstream ${status}`],
        recommended_action: status === 'pass' ? 'present_to_user' : 're_render',
        metadata: { fixture: true },
      }
      return {
        outputPath: request.outputPath,
        artifacts: mode === 'missing_output' ? [] : [request.outputPath],
        data: {
          output: request.outputPath,
          method: 'synthetic-ffmpeg-fixture',
          render_runtime: typeof request.inputs.edit_decisions === 'object'
            ? (request.inputs.edit_decisions as JsonObject).render_runtime ?? 'remotion'
            : 'remotion',
          renderer_family: 'explainer-data',
          final_review: finalReview,
        },
        finalReview,
        costUsd: 0,
        durationSeconds: duration,
      }
    },
  }
  return runner
}
