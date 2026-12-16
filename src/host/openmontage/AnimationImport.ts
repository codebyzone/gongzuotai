import { createHash } from 'node:crypto'
import type { OpenMontageImportSourceInput } from '../../shared/openmontage/import'
import {
  OPENMONTAGE_ANIMATION_ASPECT_RATIOS,
  OPENMONTAGE_ANIMATION_CAMERA_MOVES,
  OPENMONTAGE_ANIMATION_DIMENSIONS,
  OPENMONTAGE_ANIMATION_PIPELINES,
  type OpenMontageAnimationActionInput,
  type OpenMontageAnimationActionTimeline,
  type OpenMontageAnimationArtifacts,
  type OpenMontageAnimationCapabilities,
  type OpenMontageAnimationCharacterDesign,
  type OpenMontageAnimationCharacterInput,
  type OpenMontageAnimationCharacterReference,
  type OpenMontageAnimationCharacterSpec,
  type OpenMontageAnimationDimension,
  type OpenMontageAnimationExtraction,
  type OpenMontageAnimationManifestInfo,
  type OpenMontageAnimationPoseLibrary,
  type OpenMontageAnimationResolvedAction,
  type OpenMontageAnimationRigPlan,
  type OpenMontageAnimationScene,
  type OpenMontageAnimationSceneInput,
  type OpenMontageAnimationPipeline,
  type OpenMontageAnimationAspectRatio,
} from '../../shared/openmontage/animation'
import { redactSensitiveText } from './ScreenDemoImport'

export type AnimationErrorCode =
  | 'ANIMATION_INVALID'
  | 'ANIMATION_MANIFEST_INVALID'
  | 'ANIMATION_3D_UNSUPPORTED'
  | 'ANIMATION_ASSET_INVALID'
  | 'ANIMATION_PLAN_NOT_APPROVED'
  | 'ANIMATION_SHOT_NOT_FOUND'
  | 'ANIMATION_IMPORT_NOT_FOUND'
  | 'ANIMATION_STATE_NOT_FOUND'
  | 'ANIMATION_SERVICE_UNAVAILABLE'
  | 'ANIMATION_RENDER_FAILED'
  | 'ANIMATION_QA_FAILED'

export class AnimationError extends Error {
  constructor(
    readonly code: AnimationErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'AnimationError'
  }
}

export interface AnimationReferenceAssetLookup {
  id: string
  name: string
  kind: string
  mimeType: string
  contentSha256: string | null
  sizeBytes: number
  deleted: boolean
  readable: boolean
}

export interface AnimationManifestInput {
  name: string
  version: string
  manifestHash: string
  manifest: Record<string, unknown>
}

export interface BuildAnimationImportInput {
  pipeline: string
  title?: string
  brief?: string
  playbook?: string
  aspectRatio?: string
  fps?: number
  manifest: AnimationManifestInput
  scenes: OpenMontageAnimationSceneInput[]
  characters?: OpenMontageAnimationCharacterInput[]
}

export interface BuildAnimationImportOptions {
  lookupAsset?: (assetId: string) => AnimationReferenceAssetLookup | null
}

export interface AnimationImportBundle {
  source: OpenMontageImportSourceInput
  extraction: OpenMontageAnimationExtraction
}

const SHA_PATTERN = /^[a-f0-9]{64}$/i
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const CHARACTER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/
const PLAYBOOK_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/
const IMAGE_MIME_PATTERN = /^image\/(png|jpeg|jpg|webp|gif)$/i
const DEFAULT_PALETTES = [
  ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26'],
  ['#6dc5b8', '#2e6f68', '#e6fbf7', '#243330'],
  ['#e76f8a', '#7c3148', '#ffe3ea', '#33222a'],
  ['#8d8ff2', '#4a4aa8', '#e8e8ff', '#25253d'],
]
const DEFAULT_EMOTIONS = ['neutral', 'curious', 'happy', 'surprised']
const DEFAULT_ACTIONS = ['idle', 'blink', 'look', 'gesture']
const CHARACTER_PIPELINE_REQUIRED_TOOLS = [
  'character_spec_generator',
  'svg_rig_builder',
  'pose_library_builder',
  'action_timeline_compiler',
  'character_rig_renderer',
  'character_animation_reviewer',
]
const THREE_D_TOOL_NAMES = new Set([
  'threejs_world',
  'threejs_asset_catalog',
  'atlas_3d',
  'fal_3d',
  'meshy_3d',
  'blender_world',
])
const MAX_SCENES = 8
const MAX_CHARACTERS = 4
const MAX_DURATION_SEC = 120

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown, field: string, max = 4000): string {
  if (typeof value !== 'string') {
    throw new AnimationError('ANIMATION_INVALID', `${field} 必须是字符串`)
  }
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!trimmed) throw new AnimationError('ANIMATION_INVALID', `${field} 不能为空`)
  if (trimmed.length > max) throw new AnimationError('ANIMATION_INVALID', `${field} 超过最大长度 ${max}`)
  return trimmed
}

function optionalString(value: unknown, field: string, max = 4000): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new AnimationError('ANIMATION_INVALID', `${field} 必须是字符串`)
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new AnimationError('ANIMATION_INVALID', `${field} 必须是字符串数组`)
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') throw new AnimationError('ANIMATION_INVALID', `${field} 必须是字符串数组`)
    const trimmed = item.trim()
    if (trimmed && !result.includes(trimmed)) result.push(trimmed.slice(0, 160))
  }
  return result
}

function num(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AnimationError('ANIMATION_INVALID', `${field} 必须是有限数字`)
  }
  return value
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function sanitizeText(value: string): { text: string; redactions: number } {
  const result = redactSensitiveText(value)
  return { text: result.text, redactions: result.count }
}

function parseManifestPlaybooks(raw: unknown): OpenMontageAnimationManifestInfo['compatiblePlaybooks'] {
  const source = isPlainObject(raw) ? raw : {}
  return {
    recommended: stringArray(source.recommended, 'manifest.compatible_playbooks.recommended'),
    alsoWorks: stringArray(source.also_works, 'manifest.compatible_playbooks.also_works'),
    customAllowed: source.custom_allowed === true,
  }
}

function collectSubStageTools(raw: unknown, path: string): string[] {
  if (!Array.isArray(raw)) return []
  const tools: string[] = []
  raw.forEach((sub, index) => {
    if (!isPlainObject(sub)) return
    tools.push(
      ...stringArray(sub.required_tools, `${path}[${index}].required_tools`),
      ...stringArray(sub.optional_tools, `${path}[${index}].optional_tools`),
      ...stringArray(sub.tools_available, `${path}[${index}].tools_available`),
      ...collectSubStageTools(sub.sub_stages, `${path}[${index}].sub_stages`),
    )
  })
  return tools
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)]
}

function parseManifestStages(raw: unknown): OpenMontageAnimationManifestInfo['stages'] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 缺少 stages 阶段定义')
  }
  return raw.map((item, index) => {
    if (!isPlainObject(item) || typeof item.name !== 'string' || !item.name.trim()) {
      throw new AnimationError('ANIMATION_MANIFEST_INVALID', `manifest.stages[${index}] 缺少阶段名称`)
    }
    const requiredTools = stringArray(item.required_tools, `manifest.stages[${index}].required_tools`)
    const optionalTools = uniqueStrings([
      ...stringArray(item.optional_tools, `manifest.stages[${index}].optional_tools`),
      ...stringArray(item.tools_available, `manifest.stages[${index}].tools_available`),
      ...collectSubStageTools(item.sub_stages, `manifest.stages[${index}].sub_stages`),
    ])
    return {
      name: item.name.trim(),
      checkpointRequired: item.checkpoint_required === true,
      requiredTools,
      optionalTools,
      produces: stringArray(item.produces, `manifest.stages[${index}].produces`),
    }
  })
}

export function detectAnimationPipelineFromManifest(manifest: Record<string, unknown>): OpenMontageAnimationPipeline {
  const stages = parseManifestStages(manifest.stages)
  const stageNames = new Set(stages.map((stage) => stage.name))
  const tools = new Set(stages.flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]))
  const skillNames = stringArray(manifest.required_skills, 'manifest.required_skills')
  const hasCharacterStages = stageNames.has('character_design') && stageNames.has('rig_plan')
  const hasCharacterTools = tools.has('character_spec_generator') || tools.has('svg_rig_builder') || tools.has('pose_library_builder')
  const hasCharacterSkills = skillNames.some((skill) => skill.includes('character-design-director') || skill.includes('rig-plan-director'))
  if (hasCharacterStages || hasCharacterTools || hasCharacterSkills) {
    return 'character-animation'
  }
  if (stageNames.has('script') && stageNames.has('scene_plan') && stageNames.has('compose')) {
    return 'animation'
  }
  throw new AnimationError('ANIMATION_MANIFEST_INVALID', '无法从 manifest 阶段与工具声明识别 animation 或 character-animation 流水线')
}

export function parseAnimationManifest(
  pipelineInput: string,
  manifestInput: AnimationManifestInput,
): OpenMontageAnimationManifestInfo {
  const pipeline = pipelineInput as OpenMontageAnimationPipeline
  if (!(OPENMONTAGE_ANIMATION_PIPELINES as readonly string[]).includes(pipeline)) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '仅支持 animation 与 character-animation 两种真实动画流水线')
  }
  if (!isPlainObject(manifestInput)) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '缺少真实动画流水线 manifest')
  }
  const manifest = manifestInput.manifest
  if (!isPlainObject(manifest)) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 内容无效')
  }
  const name = typeof manifest.name === 'string' ? manifest.name.trim() : ''
  if (name !== pipeline) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', `manifest 名称 ${name || '（空）'} 与请求的流水线 ${pipeline} 不一致`, {
      declaredPipeline: pipeline,
      manifestName: name || null,
    })
  }
  if (manifestInput.name && manifestInput.name !== name) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '加载的 manifest 元数据名称与内容不一致')
  }
  if (typeof manifestInput.version !== 'string' || !manifestInput.version.trim()) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 缺少版本号')
  }
  if (!SHA_PATTERN.test(manifestInput.manifestHash)) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 缺少有效 SHA-256 哈希')
  }
  const detectedPipeline = detectAnimationPipelineFromManifest(manifest)
  if (detectedPipeline !== pipeline) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', `manifest 内容识别为 ${detectedPipeline}，与请求的 ${pipeline} 不一致`, {
      declaredPipeline: pipeline,
      detectedPipeline,
    })
  }
  const stages = parseManifestStages(manifest.stages)
  const tools = [...new Set(stages.flatMap((stage) => [...stage.requiredTools, ...stage.optionalTools]))]
  const requiredSkills = stringArray(manifest.required_skills, 'manifest.required_skills')
  if (requiredSkills.length === 0) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 缺少 required_skills 声明')
  }
  if (pipeline === 'character-animation') {
    const missing = CHARACTER_PIPELINE_REQUIRED_TOOLS.filter((tool) => !tools.includes(tool))
    if (missing.length > 0) {
      throw new AnimationError('ANIMATION_MANIFEST_INVALID', `character-animation manifest 缺少角色动画工具声明：${missing.join(' / ')}`, { missingTools: missing })
    }
  } else if (!stages.some((stage) => stage.name === 'compose' && [...stage.requiredTools, ...stage.optionalTools].some((tool) => tool === 'video_compose' || tool === 'hyperframes_compose'))) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', 'animation manifest 的 compose 阶段缺少 video_compose / hyperframes_compose 工具声明')
  }
  const compatiblePlaybooks = parseManifestPlaybooks(manifest.compatible_playbooks)
  if (compatiblePlaybooks.recommended.length === 0 && compatiblePlaybooks.alsoWorks.length === 0) {
    throw new AnimationError('ANIMATION_MANIFEST_INVALID', '动画流水线 manifest 缺少 compatible_playbooks 风格声明')
  }
  const assetStage = stages.find((stage) => stage.name === 'assets')
  const composeStage = stages.find((stage) => stage.name === 'compose')
  const referenceInput = isPlainObject(manifest.reference_input) ? manifest.reference_input : {}
  return {
    name,
    version: manifestInput.version.trim(),
    manifestHash: manifestInput.manifestHash.toLowerCase(),
    description: typeof manifest.description === 'string' ? manifest.description.trim().slice(0, 2000) : '',
    category: typeof manifest.category === 'string' ? manifest.category.trim().slice(0, 80) : 'animation',
    stability: typeof manifest.stability === 'string' ? manifest.stability.trim().slice(0, 40) : 'unknown',
    requiredSkills,
    compatiblePlaybooks,
    stages,
    tools,
    assetTools: assetStage ? [...new Set([...assetStage.requiredTools, ...assetStage.optionalTools])] : [],
    composeTools: composeStage ? [...new Set([...composeStage.requiredTools, ...composeStage.optionalTools])] : [],
    referenceInputSupported: referenceInput.supported === true,
    analysisTools: stringArray(referenceInput.analysis_tools, 'manifest.reference_input.analysis_tools'),
    detectedPipeline,
  }
}

function resolvePlaybook(
  manifest: OpenMontageAnimationManifestInfo,
  requested: string | undefined,
): { playbook: string; source: OpenMontageAnimationExtraction['playbookSource'] } {
  const { recommended, alsoWorks, customAllowed } = manifest.compatiblePlaybooks
  const fallback = recommended[0] ?? alsoWorks[0]
  if (!requested || !requested.trim()) {
    return { playbook: fallback, source: recommended[0] ? 'default' : 'also_works' }
  }
  const value = requested.trim()
  if (!PLAYBOOK_NAME_PATTERN.test(value)) {
    throw new AnimationError('ANIMATION_INVALID', '风格 playbook 名称只能包含小写字母、数字与连字符', { field: 'playbook' })
  }
  if (recommended.includes(value)) return { playbook: value, source: 'recommended' }
  if (alsoWorks.includes(value)) return { playbook: value, source: 'also_works' }
  if (customAllowed) return { playbook: value, source: 'custom' }
  throw new AnimationError('ANIMATION_INVALID', `风格 playbook「${value}」不在 manifest 兼容列表中`, {
    allowedPlaybooks: [...recommended, ...alsoWorks],
  })
}

function normalizeReference(
  characterId: string,
  referenceAssetId: string | undefined,
  lookup: BuildAnimationImportOptions['lookupAsset'],
): { reference: OpenMontageAnimationCharacterReference; asset: NonNullable<OpenMontageImportSourceInput['assets']>[number] | null } {
  if (!referenceAssetId) {
    return {
      reference: { state: 'none', assetId: null, name: null, mimeType: null, sha256: null, sizeBytes: null },
      asset: null,
    }
  }
  const id = referenceAssetId.trim()
  if (!id || id.length > 200) {
    throw new AnimationError('ANIMATION_ASSET_INVALID', `角色 ${characterId} 的参考图 assetId 无效`)
  }
  const asset = lookup ? lookup(id) : null
  if (!asset || asset.deleted || !asset.readable) {
    throw new AnimationError('ANIMATION_ASSET_INVALID', `角色 ${characterId} 的参考图素材不存在、已删除或不可读`, {
      characterId,
      assetId: id,
    })
  }
  if ((asset.kind !== 'image' && asset.kind !== 'file') || !IMAGE_MIME_PATTERN.test(asset.mimeType)) {
    throw new AnimationError('ANIMATION_ASSET_INVALID', `角色 ${characterId} 的参考图必须是 PNG/JPEG/WebP/GIF 图片`, {
      characterId,
      assetId: id,
      mimeType: asset.mimeType,
    })
  }
  const sha = asset.contentSha256 && SHA_PATTERN.test(asset.contentSha256) ? asset.contentSha256.toLowerCase() : null
  return {
    reference: {
      state: 'available',
      assetId: asset.id,
      name: asset.name,
      mimeType: asset.mimeType.toLowerCase(),
      sha256: sha,
      sizeBytes: asset.sizeBytes,
    },
    asset: {
      ref: `character:${characterId}:reference`,
      assetId: asset.id,
      kind: 'image',
      name: asset.name,
      mimeType: asset.mimeType.toLowerCase(),
      ...(sha ? { sha256: sha } : {}),
      sizeBytes: asset.sizeBytes,
      licenseStatus: 'not_declared',
      attribution: 'character reference',
    },
  }
}

function normalizeCharacters(
  pipeline: OpenMontageAnimationPipeline,
  raw: OpenMontageAnimationCharacterInput[] | undefined,
  lookup: BuildAnimationImportOptions['lookupAsset'],
  textRedactions: { count: number },
): { characters: OpenMontageAnimationCharacterSpec[]; assets: NonNullable<OpenMontageImportSourceInput['assets']> } {
  const list = Array.isArray(raw) ? raw : []
  if (pipeline === 'animation') {
    if (list.length > 0) {
      throw new AnimationError('ANIMATION_INVALID', 'animation 流水线不接受角色 spec；需要角色动画请选择 character-animation 流水线')
    }
    return { characters: [], assets: [] }
  }
  if (list.length === 0) {
    throw new AnimationError('ANIMATION_INVALID', 'character-animation 至少需要 1 个角色 spec')
  }
  if (list.length > MAX_CHARACTERS) {
    throw new AnimationError('ANIMATION_INVALID', `character-animation 最多支持 ${MAX_CHARACTERS} 个角色`)
  }
  const seen = new Set<string>()
  const characters: OpenMontageAnimationCharacterSpec[] = []
  const assets: NonNullable<OpenMontageImportSourceInput['assets']> = []
  list.forEach((item, index) => {
    if (!isPlainObject(item)) throw new AnimationError('ANIMATION_INVALID', `characters[${index}] 必须是对象`)
    const id = asString(item.id, `characters[${index}].id`, 40).toLowerCase()
    if (!CHARACTER_ID_PATTERN.test(id)) {
      throw new AnimationError('ANIMATION_INVALID', `角色 id「${id}」只能包含小写字母、数字、连字符与下划线`)
    }
    if (seen.has(id)) throw new AnimationError('ANIMATION_INVALID', `角色 id「${id}」重复`)
    seen.add(id)
    const roleRaw = asString(item.role, `characters[${index}].role`, 200)
    const bodyTypeRaw = asString(item.bodyType, `characters[${index}].bodyType`, 200)
    const displayRaw = optionalString(item.displayName, `characters[${index}].displayName`, 120) || id
    const role = sanitizeText(roleRaw)
    const bodyType = sanitizeText(bodyTypeRaw)
    const displayName = sanitizeText(displayRaw)
    textRedactions.count += role.redactions + bodyType.redactions + displayName.redactions
    let palette: string[] = []
    if (Array.isArray(item.palette) && item.palette.length > 0) {
      if (item.palette.length > 6) throw new AnimationError('ANIMATION_INVALID', `角色 ${id} 的调色板最多 6 种颜色`)
      palette = item.palette.map((color, colorIndex) => {
        if (typeof color !== 'string' || !HEX_COLOR_PATTERN.test(color.trim())) {
          throw new AnimationError('ANIMATION_INVALID', `角色 ${id} 的调色板颜色 #${colorIndex + 1} 必须是 #RRGGBB 格式`)
        }
        return color.trim().toLowerCase()
      })
    } else {
      palette = [...(DEFAULT_PALETTES[index % DEFAULT_PALETTES.length])]
    }
    while (palette.length < 4) palette.push(DEFAULT_PALETTES[index % DEFAULT_PALETTES.length][palette.length] ?? '#2f2a26')
    const emotions = stringArray(item.requiredEmotions, `characters[${index}].requiredEmotions`)
    const actions = stringArray(item.requiredActions, `characters[${index}].requiredActions`)
    const normalized = normalizeReference(id, typeof item.referenceAssetId === 'string' ? item.referenceAssetId : undefined, lookup)
    if (normalized.asset) assets.push(normalized.asset)
    characters.push({
      id,
      role: role.text,
      bodyType: bodyType.text,
      displayName: displayName.text,
      style: 'local-vector-2d',
      palette,
      requiredEmotions: emotions.length > 0 ? emotions.map((value) => value.toLowerCase().slice(0, 40)) : [...DEFAULT_EMOTIONS],
      requiredActions: actions.length > 0 ? actions.map((value) => value.toLowerCase().slice(0, 40)) : [...DEFAULT_ACTIONS],
      reference: normalized.reference,
    })
  })
  return { characters, assets }
}

function normalizeCamera(
  sceneId: string,
  raw: OpenMontageAnimationSceneInput['camera'],
): { move: OpenMontageAnimationScene['camera']['move']; intensity: number } {
  const moveRaw = typeof raw === 'string' ? raw : isPlainObject(raw) && typeof raw.move === 'string' ? raw.move : 'static'
  const move = moveRaw.trim().toLowerCase()
  if (!(OPENMONTAGE_ANIMATION_CAMERA_MOVES as readonly string[]).includes(move)) {
    throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的相机动作 ${moveRaw} 不受支持`, {
      allowedCameraMoves: [...OPENMONTAGE_ANIMATION_CAMERA_MOVES],
    })
  }
  const intensityRaw = isPlainObject(raw) && raw.intensity !== undefined ? raw.intensity : 1
  const intensity = num(intensityRaw, `scenes.${sceneId}.camera.intensity`)
  if (intensity < 0.2 || intensity > 2) {
    throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的相机强度必须在 0.2–2 之间`)
  }
  return { move: move as OpenMontageAnimationScene['camera']['move'], intensity: round(intensity, 2) }
}

function buildRigPlan(characters: OpenMontageAnimationCharacterSpec[]): OpenMontageAnimationRigPlan {
  return {
    version: '1.0',
    characters: characters.map((character) => {
      const hasTail = /mouse|cat|fox|dog|tail|鼠|猫|狐|狗|尾/i.test(character.bodyType)
      const hasWings = /bird|wing|鸟|翼/i.test(character.bodyType)
      const parts: OpenMontageAnimationRigPlan['characters'][number]['parts'] = [
        { id: 'leg_left', kind: 'leg', layer: 1, parent: 'torso' },
        { id: 'leg_right', kind: 'leg', layer: 1, parent: 'torso' },
        { id: 'torso', kind: 'body', layer: 2 },
        { id: 'arm_left', kind: 'arm', layer: 3, parent: 'torso' },
        { id: 'arm_right', kind: 'arm', layer: 4, parent: 'torso' },
        { id: 'head', kind: 'head', layer: 5, parent: 'torso' },
        { id: 'eye_left', kind: 'eye', layer: 6, parent: 'head' },
        { id: 'eye_right', kind: 'eye', layer: 6, parent: 'head' },
        { id: 'mouth', kind: 'mouth', layer: 7, parent: 'head' },
      ]
      if (hasTail) parts.push({ id: 'tail', kind: 'tail', layer: 2, parent: 'torso' })
      if (hasWings) parts.push({ id: 'wing', kind: 'wing', layer: 3, parent: 'torso' })
      const requiredPoses = [...new Set(['idle', 'blink', 'look_left', 'look_right', 'surprised', ...character.requiredActions.slice(0, 8)])]
      return {
        character_id: character.id,
        rig_type: 'svg_rig',
        parts,
        joints: {
          root: { pivot: [0.5, 0.92], rotation: [-10, 10], scale: [0.92, 1.06] },
          torso: { pivot: [0.5, 0.68], rotation: [-8, 8], scale: [0.96, 1.04] },
          head: { pivot: [0.5, 0.36], rotation: [-14, 14], scale: [0.94, 1.08] },
          arm_left: { pivot: [0.28, 0.56], rotation: [-60, 40] },
          arm_right: { pivot: [0.72, 0.56], rotation: [-40, 60] },
          ...(hasTail ? { tail: { pivot: [0.2, 0.7], rotation: [-25, 25] } } : {}),
          ...(hasWings ? { wing: { pivot: [0.78, 0.54], rotation: [-30, 30] } } : {}),
        },
        layers: ['legs', 'torso', 'arms', 'head', 'face', 'accessories'],
        views: ['front'],
        required_poses: requiredPoses,
        required_actions: character.requiredActions,
        risks: ['first-pass pivots are deterministic local vector joints; inspect single-shot redo when consistency differs'],
      }
    }),
  }
}

function buildPoseLibrary(rigPlan: OpenMontageAnimationRigPlan): OpenMontageAnimationPoseLibrary {
  return {
    version: '1.0',
    characters: rigPlan.characters.map((rig) => {
      const poses: OpenMontageAnimationPoseLibrary['characters'][number]['poses'] = {
        idle: {
          description: 'neutral relaxed stance with gentle breathing',
          parts: { torso: { scale: 1 }, head: { rotation: 0 } },
          expression: 'neutral',
          hold_frames: 12,
          transition: 'ease-in-out',
        },
        blink: {
          description: 'eyes close briefly',
          parts: { eye_left: { scale: 0.08 }, eye_right: { scale: 0.08 } },
          expression: 'neutral',
          hold_frames: 3,
          transition: 'linear',
        },
        look_left: {
          description: 'pupils and head look toward stage left',
          parts: { head: { rotation: -6, x: -4 } },
          expression: 'curious',
          hold_frames: 10,
          transition: 'ease-out',
        },
        look_right: {
          description: 'pupils and head look toward stage right',
          parts: { head: { rotation: 6, x: 4 } },
          expression: 'curious',
          hold_frames: 10,
          transition: 'ease-out',
        },
        surprised: {
          description: 'wide eyes, raised brows, small hop',
          parts: { head: { scale: 1.06, y: -6 }, torso: { scale: 1.03 } },
          expression: 'surprised',
          hold_frames: 8,
          transition: 'back-out',
        },
      }
      for (const action of rig.required_actions) {
        if (!poses[action]) {
          poses[action] = {
            description: `action ${action} pose for ${rig.character_id}`,
            parts: { torso: { rotation: 4 }, arm_right: { rotation: 24 } },
            expression: 'active',
            hold_frames: 8,
            transition: 'ease-in-out',
          }
        }
      }
      return {
        character_id: rig.character_id,
        poses,
        mouth_shapes: { neutral: 'line', happy: 'smile', surprised: 'o', active: 'open' },
        action_cycles: { breathe: 'idle-hold-return', walk: 'leg_left-leg_right-loop', gesture: 'anticipate-perform-settle' },
      }
    }),
  }
}

function resolveSceneActions(input: {
  pipeline: OpenMontageAnimationPipeline
  sceneId: string
  sceneDuration: number
  rawActions: OpenMontageAnimationActionInput[] | undefined
  characters: OpenMontageAnimationCharacterSpec[]
}): OpenMontageAnimationResolvedAction[] {
  const { pipeline, sceneId, sceneDuration, rawActions, characters } = input
  if (pipeline === 'animation') {
    if (Array.isArray(rawActions) && rawActions.length > 0) {
      throw new AnimationError('ANIMATION_INVALID', `animation 流水线镜头 ${sceneId} 的镜头运动由 camera 控制，不接受角色动作`)
    }
    return [{
      atSec: 0,
      durationSec: round(sceneDuration),
      characterId: 'graphic-primary',
      action: 'motion',
      pose: 'primary',
      emotion: 'neutral',
    }]
  }
  const characterIds = new Set(characters.map((character) => character.id))
  const actions: OpenMontageAnimationResolvedAction[] = []
  if (Array.isArray(rawActions)) {
    for (const raw of rawActions) {
      if (!isPlainObject(raw)) throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的动作必须是对象`)
      const characterId = asString(raw.characterId, `scenes.${sceneId}.actions.characterId`, 40).toLowerCase()
      if (!characterIds.has(characterId)) {
        throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的动作引用了未定义角色「${characterId}」`, { sceneId, characterId })
      }
      const actionRaw = asString(raw.action, `scenes.${sceneId}.actions.action`, 80)
      const atSec = raw.atSec === undefined ? 0 : num(raw.atSec, `scenes.${sceneId}.actions.atSec`)
      const durationSec = raw.durationSec === undefined ? sceneDuration - atSec : num(raw.durationSec, `scenes.${sceneId}.actions.durationSec`)
      if (atSec < 0 || durationSec <= 0 || atSec + durationSec > sceneDuration + 0.01) {
        throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的角色动作时间超出镜头范围（0–${sceneDuration}s）`)
      }
      const action = sanitizeText(actionRaw).text
      const pose = sanitizeText(optionalString(raw.pose, `scenes.${sceneId}.actions.pose`, 80) || actionRaw).text
      const emotion = sanitizeText(optionalString(raw.emotion, `scenes.${sceneId}.actions.emotion`, 40) || 'neutral').text
      actions.push({
        atSec: round(atSec),
        durationSec: round(Math.min(durationSec, sceneDuration)),
        characterId,
        action,
        pose,
        emotion,
      })
    }
  }
  for (const character of characters) {
    if (!actions.some((action) => action.characterId === character.id)) {
      actions.push({
        atSec: 0,
        durationSec: round(sceneDuration),
        characterId: character.id,
        action: 'idle',
        pose: 'idle',
        emotion: 'neutral',
      })
    }
  }
  return actions
}

function buildActionTimeline(input: {
  pipeline: OpenMontageAnimationPipeline
  fps: number
  playbook: string
  scenes: OpenMontageAnimationScene[]
}): OpenMontageAnimationActionTimeline {
  return {
    version: '1.0',
    fps: input.fps,
    scenes: input.scenes.map((scene) => ({
      scene_id: scene.id,
      start_seconds: scene.startSec,
      end_seconds: scene.endSec,
      camera: { move: scene.camera.move, intensity: scene.camera.intensity },
      background: input.playbook,
      effects: scene.camera.move === 'static' ? [] : [`camera_${scene.camera.move}`],
      actions: scene.actions.map((action) => ({
        at_seconds: action.atSec,
        duration_seconds: action.durationSec,
        character_id: action.characterId,
        action: action.action,
        pose: action.pose,
        emotion: action.emotion,
        easing: 'ease-in-out',
        notes: `${input.pipeline} local 2d vector timeline`,
      })),
    })),
    metadata: {
      pipeline: input.pipeline,
      source: 'workbench-animation-import',
    },
  }
}

export function computeAnimationSourceHash(extraction: Pick<OpenMontageAnimationExtraction,
  'pipeline' | 'projectTitle' | 'brief' | 'playbook' | 'characters' | 'scenes' | 'manifest'
>): string {
  return createHash('sha256').update(JSON.stringify({
    pipeline: extraction.pipeline,
    manifestHash: extraction.manifest.manifestHash,
    title: extraction.projectTitle,
    brief: extraction.brief,
    playbook: extraction.playbook,
    characters: extraction.characters.map((character) => ({
      id: character.id,
      role: character.role,
      bodyType: character.bodyType,
      palette: character.palette,
      requiredEmotions: character.requiredEmotions,
      requiredActions: character.requiredActions,
      reference: character.reference,
    })),
    scenes: extraction.scenes,
  })).digest('hex')
}

function defaultProjectTitle(pipeline: OpenMontageAnimationPipeline): string {
  return pipeline === 'character-animation' ? '角色动画' : '动态图形动画'
}

export function buildAnimationImport(
  input: BuildAnimationImportInput,
  options: BuildAnimationImportOptions = {},
): AnimationImportBundle {
  if (!isPlainObject(input)) throw new AnimationError('ANIMATION_INVALID', '动画导入参数必须是对象')
  const manifest = parseAnimationManifest(input.pipeline, input.manifest)
  const pipeline = manifest.detectedPipeline
  const playbook = resolvePlaybook(manifest, input.playbook)
  const aspectRatioRaw = (input.aspectRatio ?? '16:9').trim()
  if (!(OPENMONTAGE_ANIMATION_ASPECT_RATIOS as readonly string[]).includes(aspectRatioRaw)) {
    throw new AnimationError('ANIMATION_INVALID', 'aspectRatio 仅支持 16:9 或 9:16')
  }
  const aspectRatio = aspectRatioRaw as OpenMontageAnimationAspectRatio
  const fpsRaw = input.fps === undefined ? 24 : num(input.fps, 'fps')
  if (!Number.isInteger(fpsRaw) || fpsRaw < 12 || fpsRaw > 30) {
    throw new AnimationError('ANIMATION_INVALID', 'fps 必须是 12–30 之间的整数')
  }
  const fps = fpsRaw
  const width = aspectRatio === '9:16' ? 720 : 1280
  const height = aspectRatio === '9:16' ? 1280 : 720
  const warnings: string[] = []
  const textRedactions = { count: 0 }
  const titleRaw = input.title === undefined ? defaultProjectTitle(pipeline) : asString(input.title, 'title', 200)
  const titleRedacted = sanitizeText(titleRaw)
  textRedactions.count += titleRedacted.redactions
  const projectTitle = titleRedacted.text.slice(0, 200) || defaultProjectTitle(pipeline)
  const briefRedacted = sanitizeText(optionalString(input.brief, 'brief', 4000))
  textRedactions.count += briefRedacted.redactions
  const brief = briefRedacted.text

  const charactersResult = normalizeCharacters(pipeline, input.characters, options.lookupAsset, textRedactions)
  const characters = charactersResult.characters

  const rawScenes = Array.isArray(input.scenes) ? input.scenes : []
  if (rawScenes.length === 0) throw new AnimationError('ANIMATION_INVALID', '至少需要 1 个动画镜头')
  if (rawScenes.length > MAX_SCENES) throw new AnimationError('ANIMATION_INVALID', `最多支持 ${MAX_SCENES} 个动画镜头`)
  const scenes: OpenMontageAnimationScene[] = []
  let cursor = 0
  let requested3D = 0
  rawScenes.forEach((raw, index) => {
    if (!isPlainObject(raw)) throw new AnimationError('ANIMATION_INVALID', `scenes[${index}] 必须是对象`)
    const sceneIdRaw = optionalString(raw.id, `scenes[${index}].id`, 40)
    const sceneId = sceneIdRaw || `shot-${String(index + 1).padStart(2, '0')}`
    if (!CHARACTER_ID_PATTERN.test(sceneId)) {
      throw new AnimationError('ANIMATION_INVALID', `镜头 id「${sceneId}」只能包含小写字母、数字、连字符与下划线`)
    }
    if (scenes.some((scene) => scene.id === sceneId)) {
      throw new AnimationError('ANIMATION_INVALID', `镜头 id「${sceneId}」重复`)
    }
    const titleText = sanitizeText(asString(raw.title, `scenes[${index}].title`, 160))
    const descText = sanitizeText(asString(raw.description, `scenes[${index}].description`, 2000))
    const narrationText = sanitizeText(optionalString(raw.narrationText, `scenes[${index}].narrationText`, 2000))
    textRedactions.count += titleText.redactions + descText.redactions + narrationText.redactions
    const startSec = num(raw.startSec, `scenes.${sceneId}.startSec`)
    const endSec = num(raw.endSec, `scenes.${sceneId}.endSec`)
    if (startSec < 0 || endSec <= startSec) {
      throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的起止时间无效（需要 0 ≤ startSec < endSec）`)
    }
    if (startSec < cursor - 0.001) {
      throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 与上一镜头时间重叠（上一镜头结束于 ${cursor}s）`)
    }
    const durationSec = round(endSec - startSec)
    if (durationSec < 0.5) throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 时长至少 0.5 秒`)
    if (durationSec > 30) throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 时长最多 30 秒`)
    if (endSec > MAX_DURATION_SEC) throw new AnimationError('ANIMATION_INVALID', `动画总时长不能超过 ${MAX_DURATION_SEC} 秒`)
    const dimensionRaw = (raw.dimension ?? '2d') as string
    if (typeof dimensionRaw !== 'string' || !(OPENMONTAGE_ANIMATION_DIMENSIONS as readonly string[]).includes(dimensionRaw)) {
      throw new AnimationError('ANIMATION_INVALID', `镜头 ${sceneId} 的 dimension 只能是 2d 或 3d`)
    }
    const dimension = dimensionRaw as OpenMontageAnimationDimension
    if (dimension === '3d') {
      requested3D += 1
      const declared3D = manifest.tools.filter((tool) => THREE_D_TOOL_NAMES.has(tool))
      throw new AnimationError(
        'ANIMATION_3D_UNSUPPORTED',
        `镜头 ${sceneId} 请求 3D 渲染，但工作台本地仅支持 2D 矢量角色/动态图形渲染；manifest 声明的 3D 工具（${declared3D.join(' / ') || '无'}）尚未接入，不会伪造 3D 成片`,
        {
          sceneId,
          declared3DTools: declared3D,
          available3DTools: [],
          supportedDimensions: ['2d'],
        },
      )
    }
    const camera = normalizeCamera(sceneId, raw.camera)
    const actions = resolveSceneActions({
      pipeline,
      sceneId,
      sceneDuration: durationSec,
      rawActions: raw.actions,
      characters,
    })
    scenes.push({
      id: sceneId,
      order: index + 1,
      title: titleText.text,
      description: descText.text,
      startSec: round(startSec),
      endSec: round(endSec),
      durationSec,
      camera,
      dimension: '2d',
      actions,
      narrationText: narrationText.text,
    })
    cursor = endSec
  })
  const estimatedDurationSec = round(scenes[scenes.length - 1]?.endSec ?? 0)

  const declared3DTools = manifest.tools.filter((tool) => THREE_D_TOOL_NAMES.has(tool))
  const capabilities: OpenMontageAnimationCapabilities = {
    runtime: 'local-vector-2d',
    twoD: {
      supported: true,
      renderer: 'local-2d-vector',
      note: '本机软件矢量光栅化 + FFmpeg 编码：真实逐帧动画（镜头运动/角色骨架动作/姿态），零付费、零远端、零网络。',
    },
    threeD: {
      supported: false,
      declaredTools: declared3DTools,
      availableTools: [],
      scenesRequested: requested3D,
      note: declared3DTools.length > 0
        ? `manifest 声明了 3D 工具（${declared3DTools.join(' / ')}），但工作台本地未接入 3D 渲染管线；仅开放 2D 实际能力，3D 镜头会被明确拒绝而不是伪造成 3D。`
        : '该 manifest 未声明 3D 工具，工作台本地仅开放 2D 实际能力。',
    },
    browserPreviewAvailable: true,
    browserPreviewNote: '渲染时将调用本机无头浏览器打开预览页截图用于质检；不可用时质检会明确标记未通过。',
    output: { width, height, fps, aspectRatio },
  }
  if (declared3DTools.length > 0) {
    warnings.push('manifest 声明了 3D 工具但本机未接入；本次仅使用 2D 实际能力渲染，未调用任何 3D 工具。')
  }
  if (textRedactions.count > 0) {
    warnings.push(`已自动遮蔽疑似敏感文本 ${textRedactions.count} 处（不保存原值）。`)
  }
  warnings.push('成片由本机确定性 2D 矢量逐帧渲染 + FFmpeg 合成，音轨为静音占位；零付费、零远端调用。')

  const artifacts: OpenMontageAnimationArtifacts = pipeline === 'character-animation'
    ? {
        characterDesign: buildCharacterDesign(characters, playbook),
        rigPlan: buildRigPlan(characters),
        poseLibrary: null,
        actionTimeline: buildActionTimeline({ pipeline, fps, playbook: playbook.playbook, scenes }),
      }
    : {
        characterDesign: null,
        rigPlan: null,
        poseLibrary: null,
        actionTimeline: buildActionTimeline({ pipeline, fps, playbook: playbook.playbook, scenes }),
      }
  if (artifacts.rigPlan) {
    artifacts.poseLibrary = buildPoseLibrary(artifacts.rigPlan)
  }

  const extraction: OpenMontageAnimationExtraction = {
    version: '1.0',
    pipeline,
    projectTitle,
    brief,
    playbook: playbook.playbook,
    playbookSource: playbook.source,
    manifest,
    capabilities,
    characters,
    scenes,
    artifacts,
    estimatedDurationSec,
    warnings,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
  const sourceHash = computeAnimationSourceHash(extraction)
  const source: OpenMontageImportSourceInput = {
    type: 'animation',
    id: `animation:${pipeline}:${sourceHash.slice(0, 12)}`,
    revision: 1,
    title: projectTitle,
    status: 'available',
    text: {
      title: projectTitle,
      summary: brief.slice(0, 4000),
      body: JSON.stringify({
        pipeline,
        playbook: playbook.playbook,
        manifest: { name: manifest.name, version: manifest.version, manifestHash: manifest.manifestHash },
        capabilities: { twoD: true, threeD: false, renderer: capabilities.twoD.renderer },
        characters: characters.map((character) => ({
          id: character.id,
          role: character.role,
          bodyType: character.bodyType,
          palette: character.palette,
          requiredEmotions: character.requiredEmotions,
          requiredActions: character.requiredActions,
          reference: character.reference,
        })),
        scenes: scenes.map((scene) => ({
          id: scene.id,
          title: scene.title,
          description: scene.description,
          startSec: scene.startSec,
          endSec: scene.endSec,
          camera: scene.camera,
          dimension: scene.dimension,
          actions: scene.actions,
          narrationText: scene.narrationText,
        })),
      }, null, 2).slice(0, 200_000),
      language: 'zh-CN',
    },
    assets: charactersResult.assets,
    license: {
      licenseStatus: 'not_declared',
      usageNotes: '由工作台本地确定性 2D 矢量渲染生成，未使用第三方素材；角色参考图仅作私有快照引用。',
    },
  }
  return { source, extraction }
}

function buildCharacterDesign(
  characters: OpenMontageAnimationCharacterSpec[],
  playbook: { playbook: string },
): OpenMontageAnimationCharacterDesign {
  return {
    version: '1.0',
    style: {
      visual_style: playbook.playbook,
      palette: characters.flatMap((character) => character.palette).slice(0, 12),
      line_style: 'ink-outline',
    },
    characters: characters.map((character) => ({
      id: character.id,
      role: character.role,
      body_type: character.bodyType,
      display_name: character.displayName,
      style: character.style,
      required_emotions: character.requiredEmotions,
      required_actions: character.requiredActions,
      required_views: ['front'],
      reference_ref: character.reference.assetId ? `character:${character.id}:reference` : null,
    })),
  }
}

export function listAnimationPipelines(): OpenMontageAnimationPipeline[] {
  return [...OPENMONTAGE_ANIMATION_PIPELINES]
}
