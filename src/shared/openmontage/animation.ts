import type {
  OpenMontageProjectImportDetail,
  OpenMontageProjectImportSummary,
} from './import'

export const OPENMONTAGE_ANIMATION_PIPELINES = ['animation', 'character-animation'] as const
export type OpenMontageAnimationPipeline = (typeof OPENMONTAGE_ANIMATION_PIPELINES)[number]

export const OPENMONTAGE_ANIMATION_CAMERA_MOVES = [
  'static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down',
] as const
export type OpenMontageAnimationCameraMove = (typeof OPENMONTAGE_ANIMATION_CAMERA_MOVES)[number]

export const OPENMONTAGE_ANIMATION_DIMENSIONS = ['2d', '3d'] as const
export type OpenMontageAnimationDimension = (typeof OPENMONTAGE_ANIMATION_DIMENSIONS)[number]

export const OPENMONTAGE_ANIMATION_ASPECT_RATIOS = ['16:9', '9:16'] as const
export type OpenMontageAnimationAspectRatio = (typeof OPENMONTAGE_ANIMATION_ASPECT_RATIOS)[number]

export interface OpenMontageAnimationCameraInput {
  move: OpenMontageAnimationCameraMove | string
  intensity?: number
}

export interface OpenMontageAnimationActionInput {
  characterId: string
  action: string
  emotion?: string
  pose?: string
  atSec?: number
  durationSec?: number
}

export interface OpenMontageAnimationSceneInput {
  id?: string
  title: string
  description: string
  startSec: number
  endSec: number
  camera?: OpenMontageAnimationCameraInput | string
  dimension?: OpenMontageAnimationDimension | string
  actions?: OpenMontageAnimationActionInput[]
  narrationText?: string
}

export interface OpenMontageAnimationCharacterInput {
  id: string
  role: string
  bodyType: string
  displayName?: string
  palette?: string[]
  requiredEmotions?: string[]
  requiredActions?: string[]
  referenceAssetId?: string
}

export interface ImportOpenMontageAnimationProjectInput {
  clientRequestId: string
  pipeline: OpenMontageAnimationPipeline | string
  title?: string
  brief?: string
  playbook?: string
  language?: string
  durationSec?: number
  aspectRatio?: OpenMontageAnimationAspectRatio | string
  fps?: number
  budget?: Record<string, unknown>
  sourceAssetIds?: string[]
  providerPreferences?: Record<string, unknown>
  researchSources?: unknown[]
  newVersion?: boolean
  retentionPolicy?: 'retain_snapshot' | 'require_source'
  scenes: OpenMontageAnimationSceneInput[]
  characters?: OpenMontageAnimationCharacterInput[]
}

export interface OpenMontageAnimationManifestStage {
  name: string
  checkpointRequired: boolean
  requiredTools: string[]
  optionalTools: string[]
  produces: string[]
}

export interface OpenMontageAnimationManifestPlaybooks {
  recommended: string[]
  alsoWorks: string[]
  customAllowed: boolean
}

export interface OpenMontageAnimationManifestInfo {
  name: string
  version: string
  manifestHash: string
  description: string
  category: string
  stability: string
  requiredSkills: string[]
  compatiblePlaybooks: OpenMontageAnimationManifestPlaybooks
  stages: OpenMontageAnimationManifestStage[]
  tools: string[]
  assetTools: string[]
  composeTools: string[]
  referenceInputSupported: boolean
  analysisTools: string[]
  detectedPipeline: OpenMontageAnimationPipeline
}

export interface OpenMontageAnimationCapabilities {
  runtime: 'local-vector-2d'
  twoD: {
    supported: true
    renderer: 'local-2d-vector'
    note: string
  }
  threeD: {
    supported: false
    declaredTools: string[]
    availableTools: string[]
    scenesRequested: number
    note: string
  }
  browserPreviewAvailable: boolean
  browserPreviewNote: string
  output: {
    width: number
    height: number
    fps: number
    aspectRatio: OpenMontageAnimationAspectRatio
  }
}

export interface OpenMontageAnimationCharacterReference {
  state: 'none' | 'available' | 'missing'
  assetId: string | null
  name: string | null
  mimeType: string | null
  sha256: string | null
  sizeBytes: number | null
}

export interface OpenMontageAnimationCharacterSpec {
  id: string
  role: string
  bodyType: string
  displayName: string
  style: string
  palette: string[]
  requiredEmotions: string[]
  requiredActions: string[]
  reference: OpenMontageAnimationCharacterReference
}

export interface OpenMontageAnimationResolvedAction {
  atSec: number
  durationSec: number
  characterId: string
  action: string
  pose: string
  emotion: string
}

export interface OpenMontageAnimationScene {
  id: string
  order: number
  title: string
  description: string
  startSec: number
  endSec: number
  durationSec: number
  camera: {
    move: OpenMontageAnimationCameraMove
    intensity: number
  }
  dimension: '2d'
  actions: OpenMontageAnimationResolvedAction[]
  narrationText: string
}

export interface OpenMontageAnimationCharacterDesign {
  version: '1.0'
  style: {
    visual_style: string
    palette: string[]
    line_style: string
  }
  characters: Array<{
    id: string
    role: string
    body_type: string
    display_name: string
    style: string
    required_emotions: string[]
    required_actions: string[]
    required_views: string[]
    reference_ref: string | null
  }>
}

export interface OpenMontageAnimationRigPlan {
  version: '1.0'
  characters: Array<{
    character_id: string
    rig_type: 'svg_rig'
    parts: Array<{ id: string; kind: string; layer: number; parent?: string }>
    joints: Record<string, { pivot: [number, number]; rotation?: [number, number]; scale?: [number, number] }>
    layers: string[]
    views: string[]
    required_poses: string[]
    required_actions: string[]
    risks: string[]
  }>
}

export interface OpenMontageAnimationPoseLibrary {
  version: '1.0'
  characters: Array<{
    character_id: string
    poses: Record<string, {
      description: string
      parts: Record<string, { x?: number; y?: number; rotation?: number; scale?: number; opacity?: number }>
      expression: string
      hold_frames: number
      transition: string
    }>
    mouth_shapes: Record<string, string>
    action_cycles: Record<string, string>
  }>
}

export interface OpenMontageAnimationActionTimeline {
  version: '1.0'
  fps: number
  scenes: Array<{
    scene_id: string
    start_seconds: number
    end_seconds: number
    camera: { move: string; intensity: number }
    background: string
    effects: string[]
    actions: Array<{
      at_seconds: number
      duration_seconds: number
      character_id: string
      action: string
      pose: string
      emotion: string
      easing: string
      notes: string
    }>
  }>
  metadata: {
    pipeline: OpenMontageAnimationPipeline
    source: string
  }
}

export interface OpenMontageAnimationArtifacts {
  characterDesign: OpenMontageAnimationCharacterDesign | null
  rigPlan: OpenMontageAnimationRigPlan | null
  poseLibrary: OpenMontageAnimationPoseLibrary | null
  actionTimeline: OpenMontageAnimationActionTimeline
}

export interface OpenMontageAnimationExtraction {
  version: '1.0'
  pipeline: OpenMontageAnimationPipeline
  projectTitle: string
  brief: string
  playbook: string
  playbookSource: 'recommended' | 'also_works' | 'custom' | 'default'
  manifest: OpenMontageAnimationManifestInfo
  capabilities: OpenMontageAnimationCapabilities
  characters: OpenMontageAnimationCharacterSpec[]
  scenes: OpenMontageAnimationScene[]
  artifacts: OpenMontageAnimationArtifacts
  estimatedDurationSec: number
  warnings: string[]
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
}

export interface OpenMontageAnimationQAReport {
  version: '1.0'
  status: 'pass' | 'revise' | 'fail'
  preview_path: string
  checks: {
    schema_valid: boolean
    assets_exist: boolean
    pivots_defined: boolean
    poses_defined: boolean
    actions_timed: boolean
    motion_detected: boolean
    browser_preview_checked: boolean
    frame_samples_checked: boolean
  }
  issues: string[]
  recommended_action: 'present_to_user' | 'fix_rig' | 'fix_assets' | 'fix_timeline' | 'block'
  metadata: {
    source: 'animation_local_qa'
    pipeline: OpenMontageAnimationPipeline
    upstream_contract: string
    render_runtime: 'local-2d-vector'
    motion_ratio: number
    sampled_frames: number
    duration_ok: boolean
    runtime_consistent: boolean
    still_image_motion: boolean
    two_d_only: boolean
    character_qa_applicable: boolean
    browser_preview_engine: string | null
    frame_paths: string[]
  }
}

export interface OpenMontageAnimationShotAttempt {
  attempt: number
  status: 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string
  error: string | null
  sha256: string | null
  redoReason: string | null
  variant: string
}

export interface OpenMontageAnimationShotTweak {
  characterId: string
  palette?: string[]
  bodyType?: string
  pose?: string
}

export interface OpenMontageAnimationShotActionOverride {
  characterId: string
  action?: string
  pose?: string
  emotion?: string
}

export interface OpenMontageAnimationShotState {
  sceneId: string
  order: number
  title: string
  status: 'pending' | 'succeeded' | 'failed'
  redoCount: number
  lastRedoReason: string | null
  lastRedoAt: string | null
  inputHash: string
  outputPath: string | null
  sha256: string | null
  durationSec: number
  attempts: OpenMontageAnimationShotAttempt[]
  appliedTweaks: OpenMontageAnimationShotTweak[]
  appliedActionOverrides: OpenMontageAnimationShotActionOverride[]
}

export interface OpenMontageAnimationRenderOutput {
  path: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256: string
  durationSeconds: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  sceneCount: number
  characterCount: number
  qaStatus: OpenMontageAnimationQAReport['status']
  previewPath: string
  artifactsPath: string
  qaReportPath: string
  sourcesPath: string
  createdAt: string
}

export interface OpenMontageAnimationRenderState {
  projectId: string
  pipeline: OpenMontageAnimationPipeline
  status: 'pending' | 'rendering' | 'partial' | 'succeeded' | 'failed'
  approved: boolean
  approvedAt: string | null
  planHash: string
  shots: OpenMontageAnimationShotState[]
  qa: OpenMontageAnimationQAReport | null
  output: OpenMontageAnimationRenderOutput | null
  warnings: string[]
  error: string | null
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  createdAt: string
  updatedAt: string
}

export interface OpenMontageAnimationRenderOptions {
  rendererAvailable: boolean
  rendererReason: string | null
  twoDAvailable: boolean
  threeDAvailable: boolean
  threeDReason: string
  browserPreviewAvailable: boolean
  browserPreviewNote: string
}

export interface OpenMontageAnimationImportDetail extends OpenMontageProjectImportDetail {
  extraction: OpenMontageAnimationExtraction
  render: OpenMontageAnimationRenderState | null
  renderOptions: OpenMontageAnimationRenderOptions
}

export interface OpenMontageAnimationSnapshot extends OpenMontageProjectImportSummary {
  sourceType: 'animation'
}

export interface ImportOpenMontageAnimationProjectResult {
  project: Record<string, unknown>
  snapshot: Record<string, unknown>
  import: OpenMontageProjectImportSummary
  extraction: OpenMontageAnimationExtraction
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  twoDOnly: true
  threeDUsed: false
}

export interface RenderOpenMontageAnimationInput {
  clientRequestId: string
  approvePlan: true
}

export interface RenderOpenMontageAnimationResult {
  projectId: string
  render: OpenMontageAnimationRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  twoDOnly: true
  threeDUsed: false
}

export interface RedoOpenMontageAnimationShotInput {
  clientRequestId: string
  shotId: string
  reason: string
  characterTweaks?: OpenMontageAnimationShotTweak[]
  actionOverrides?: OpenMontageAnimationShotActionOverride[]
}

export interface RedoOpenMontageAnimationShotResult {
  projectId: string
  shotId: string
  shot: OpenMontageAnimationShotState | null
  render: OpenMontageAnimationRenderState
  paidCalls: false
  remoteCalls: 0
  networkUsed: false
  twoDOnly: true
  threeDUsed: false
}
