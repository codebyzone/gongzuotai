import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import { PipelineServiceError, validateJsonSchema, type PipelineCapabilitySnapshot, type PipelineManifestView, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ProposalError, type ApprovedProposalContext, type ProposalService } from './Proposal'
import { ScriptError, type ScriptService } from './Script'
import type {
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type ArcRole = 'hook' | 'setup' | 'build' | 'climax' | 'landing'
type RenderRuntimeName = 'remotion' | 'hyperframes' | 'ffmpeg'

const STAGE_KEY = 'scene_plan'
const ARTIFACT_TYPE = 'scene_plan'
const SCENE_PLAN_SCHEMA_RELATIVE = 'schemas/artifacts/scene_plan.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024
const MIN_SCENES = 3
const MAX_CHARACTER_REFERENCES = 10
const ARC_ROLES: ArcRole[] = ['hook', 'setup', 'build', 'climax', 'landing']
const ROLE_LABELS: Record<ArcRole, { zh: string; en: string }> = {
  hook: { zh: '钩子', en: 'Hook' },
  setup: { zh: '背景', en: 'Setup' },
  build: { zh: '展开', en: 'Build' },
  climax: { zh: '高潮', en: 'Climax' },
  landing: { zh: '收尾', en: 'Landing' },
}
const SYSTEM_METADATA_KEYS = [
  'generationMode',
  'sourceGenerationMode',
  'networkUsed',
  'paidCalls',
  'approvalStatus',
  'approvalId',
  'approvedAt',
  'actor',
  'reviewedArtifactHash',
  'reviewedScenePlanRevision',
  'approvedArtifactHash',
  'artifactHash',
  'previousArtifactId',
  'previousArtifactRevision',
  'scenePlanRevision',
  'inputHash',
  'scriptArtifactId',
  'scriptArtifactRevision',
  'scriptArtifactRelativePath',
  'scriptArtifactSha256',
  'scriptInputHash',
  'proposalArtifactId',
  'proposalArtifactRevision',
  'proposalArtifactHash',
  'proposalInputHash',
  'proposalBudgetHash',
  'renderRuntime',
  'renderer',
  'schemaHashes',
  'targetDurationSeconds',
  'aspectRatio',
  'fps',
  'availableAssetProviders',
  'characterReferences',
  'variation',
  'cueCoverage',
]
const ASSET_TOOL_ALLOWLIST: Record<string, string[]> = {
  diagram: ['diagram_gen', 'render_runtime'],
  image: ['image_selector'],
  video: ['video_selector'],
  music: ['music_gen'],
  motion_graphics: ['render_runtime'],
  title_card: ['render_runtime'],
  character_reference: ['render_runtime', 'image_selector'],
  screen_recording: ['code_snippet', 'video_selector'],
}
const TEMPLATE_LABELS: Record<string, { zh: string; en: string }> = {
  hero_title: { zh: '主标题开场卡', en: 'hero title card' },
  stat_card: { zh: '数据卡片', en: 'stat card' },
  stat_card_hero: { zh: '高潮数据卡片', en: 'hero stat card' },
  callout: { zh: '重点提示卡', en: 'callout card' },
  text_card: { zh: '文字卡片', en: 'text card' },
  diagram_reveal: { zh: '结构揭示图', en: 'diagram reveal' },
  diagram_reveal_hero: { zh: '高潮结构图', en: 'hero diagram reveal' },
  diagram_reveal_native: { zh: '原生结构图', en: 'native diagram reveal' },
  image_frame: { zh: '图片画框', en: 'image frame' },
  video_frame: { zh: '视频画框', en: 'video frame' },
  motion_fallback: { zh: '动效降级卡', en: 'motion fallback card' },
  data_animation_hero: { zh: '高潮数据动效', en: 'hero data animation' },
  motion_diagram: { zh: '动态图解', en: 'motion diagram' },
  code_walkthrough: { zh: '代码走查', en: 'code walkthrough' },
  code_panel: { zh: '代码面板', en: 'code panel' },
  character_spotlight: { zh: '角色聚焦', en: 'character spotlight' },
}

export type ScenePlanErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'SCENE_PLAN_STAGE_UNAVAILABLE'
  | 'SCENE_PLAN_SCHEMA_UNAVAILABLE'
  | 'SCENE_PLAN_SCHEMA_INVALID'
  | 'SCENE_PLAN_BLOCKED'
  | 'SCENE_PLAN_QUALITY_INSUFFICIENT'
  | 'SCENE_PLAN_TIMELINE_INVALID'
  | 'SCENE_PLAN_VARIETY_INSUFFICIENT'
  | 'SCENE_PLAN_UNKNOWN_REFERENCE'
  | 'SCENE_PLAN_PROVIDER_UNAVAILABLE'
  | 'SCENE_PLAN_APPROVAL_INVALID'
  | 'SCENE_PLAN_APPROVAL_REQUIRED'
  | 'SCENE_PLAN_ARTIFACT_NOT_FOUND'
  | 'SCENE_PLAN_ARTIFACT_INVALID'
  | 'SCENE_PLAN_ARTIFACT_WRITE_FAILED'
  | 'SCENE_PLAN_WORKSPACE_UNAVAILABLE'
  | 'SCENE_PLAN_SERVICE_UNAVAILABLE'
  | 'SCENE_PLAN_STALE'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'INVALID_STATE'

export class ScenePlanError extends Error {
  constructor(
    readonly code: ScenePlanErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ScenePlanError'
  }
}

export interface ScenePlanServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  proposal: ProposalService
  script: ScriptService
  now?: () => Date
}

export interface ScenePlanArtifactBundle {
  artifact: VideoArtifactRecord
  scenePlan: JsonObject
  scenePlanRevision: number
  artifactHash: string
  approvalStatus: 'pending' | 'approved' | 'rejected'
  networkUsed: false
  paidCalls: false
  sceneId?: string
  scene?: JsonObject
  sceneIndex?: number
  sceneCount?: number
}

export interface ScenePlanGenerateResult extends ScenePlanArtifactBundle {
  approvalRequired: true
  targetDurationSeconds: number
  variation: JsonObject
  cueCoverage: JsonObject
}

export interface ScenePlanReviseResult extends ScenePlanArtifactBundle {
  previousArtifactId: string
  previousArtifactRevision: number
  targetDurationSeconds: number
  variation: JsonObject
  cueCoverage: JsonObject
}

export interface ScenePlanApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  scenePlan: JsonObject
  scenePlanRevision: number
  artifactHash: string
  budgetHash: string
  inputHash: string
}

export interface ScenePlanFinalizeResult {
  approval: VideoApprovalRecord
  artifact: VideoArtifactRecord
  scenePlan: JsonObject
  scenePlanRevision: number
  reviewedArtifactHash: string
  approvedArtifactHash: string
  networkUsed: false
  paidCalls: false
}

export interface ScenePlanApprovalInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

export interface ScenePlanRejectInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

interface LoadedSchema {
  schema: JsonObject
  sha256: string
}

interface ProjectDirInfo {
  projectRoot: string
  artifactsReal: string
}

interface WrittenPlan {
  revision: number
  relativePath: string
  content: string
  sha256: string
  sizeBytes: number
  targetPath: string
}

interface CharacterReference {
  id: string
  name: string
  description: string
  referenceAssetId: string | null
}

interface CueInfo {
  type: string
  description: string
  timestamp: number | null
}

interface SceneTemplateMapping {
  sceneType: string
  template: string
  assetType: string
  tool: string
  source: 'generate' | 'provided'
}

interface ScenePlanContextData {
  project: VideoProjectRecord
  view: PipelineManifestView
  schema: LoadedSchema
  approvedProposal: ApprovedProposalContext
  scriptArtifact: VideoArtifactRecord
  script: JsonObject
  scriptSections: JsonObject[]
  targetDurationSeconds: number
  scriptTotalSeconds: number
  aspectRatio: string
  fps: number
  stylePlaybook: string
  inputHash: string
  renderRuntime: RenderRuntimeName
  isEnglish: boolean
  availableAssetTools: Map<string, string>
  availableAssetProviders: Record<string, string>
  characterReferences: CharacterReference[]
}

interface VariationViolation {
  code: string
  message: string
}

interface VariationReport {
  score: number
  verdict: 'strong' | 'acceptable' | 'revise' | 'fail'
  violations: VariationViolation[]
  stats: JsonObject
  [key: string]: unknown
}

interface BuiltScene {
  scene: JsonObject
  role: ArcRole
  template: string
  mapping: SceneTemplateMapping
  cue: CueInfo
  isCharacter: boolean
}

export class ScenePlanService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly proposal: ProposalService
  private readonly script: ScriptService
  private readonly now: () => Date

  constructor(options: ScenePlanServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.proposal = options.proposal
    this.script = options.script
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<ScenePlanGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ScenePlanError('SCENE_PLAN_BLOCKED', '视频项目已归档，不能生成分镜计划')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `项目状态 ${project.status} 不能生成新分镜计划`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '项目存在活跃运行，暂不能生成新分镜计划')
    }
    const ctx = await this.loadContext(project)
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '分镜阶段仍在执行，暂不能重新生成分镜计划')
    }
    const built = this.buildGeneratedPlan(ctx)
    this.validatePlan(built.scenePlan, ctx)
    const variation = built.variation
    const cueCoverage = built.cueCoverage
    const revision = this.nextScenePlanRevision(this.repo, projectId)
    const systemMeta = this.buildSystemMetadata(ctx, {
      mode: 'offline-grounded-approved-script',
      revision,
      approvalStatus: 'pending',
      variation,
      cueCoverage,
    })
    const scenePlan: JsonObject = {
      ...built.scenePlan,
      metadata: {
        ...systemMeta,
      },
    }
    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writePlanFile(projectDir, revision, scenePlan)
    const artifactHash = computeScenePlanArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    let artifact: VideoArtifactRecord
    try {
      artifact = this.repo.runInTransaction(() => {
        const previousStage = this.latestStage(projectId, STAGE_KEY)
        const stageRevision = previousStage?.stageRevision ?? 1
        this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        const created = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.relativePath,
          sha256: written.sha256,
          mime: 'application/json',
          sizeBytes: written.sizeBytes,
          metadata: { ...systemMeta, scenePlanRevision: written.revision, artifactHash },
        })
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: 'awaiting_approval',
          checkpointRef: written.relativePath,
          checkpointHash: artifactHash,
          errorCode: null,
        })
        const latestProject = this.requireProject(projectId)
        const updated = this.repo.updateProject(projectId, latestProject.revision, {
          status: 'awaiting_approval',
          currentStage: STAGE_KEY,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'scene_plan.generated',
          payload: {
            artifactId: created.id,
            scenePlanRevision: written.revision,
            artifactHash,
            approvalStatus: 'pending',
            sceneCount: built.sceneCount,
            targetDurationSeconds: ctx.targetDurationSeconds,
            totalDurationSeconds: ctx.scriptTotalSeconds,
            revision: updated.revision,
            networkUsed: false,
            paidCalls: false,
          },
        })
        return created
      })
    } catch (cause) {
      this.removeFile(written)
      throw this.mapWriteError(cause)
    }
    return {
      artifact,
      scenePlan,
      scenePlanRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      approvalRequired: true,
      targetDurationSeconds: ctx.targetDurationSeconds,
      variation,
      cueCoverage,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async read(projectId: string, artifactId?: string, sceneId?: string): Promise<ScenePlanArtifactBundle> {
    const project = this.requireProject(projectId)
    const artifact = this.findScenePlanArtifact(projectId, artifactId)
    if (!artifact) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_NOT_FOUND', '尚未生成分镜计划产物')
    const scenePlan = await this.readJsonArtifact(project, artifact)
    const bundle: ScenePlanArtifactBundle = {
      artifact,
      scenePlan,
      scenePlanRevision: artifact.artifactRevision,
      artifactHash: computeScenePlanArtifactHash(artifact),
      approvalStatus: this.resolveApprovalStatus(projectId, artifact, scenePlan),
      networkUsed: false,
      paidCalls: false,
    }
    if (sceneId !== undefined) {
      const scenes = Array.isArray(scenePlan.scenes) ? scenePlan.scenes.filter(isPlainObject) : []
      const index = scenes.findIndex((scene) => scene.id === sceneId)
      if (index < 0) {
        throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `分镜计划中不存在镜头 ${sceneId}`, false, {
          reason: 'unknown_scene_id',
          sceneId,
        })
      }
      bundle.sceneId = sceneId
      bundle.scene = scenes[index]
      bundle.sceneIndex = index
      bundle.sceneCount = scenes.length
    }
    return bundle
  }

  async revise(
    projectId: string,
    artifactId: string,
    scenePlanInput: unknown,
    options: { expectedArtifactRevision?: number } = {},
  ): Promise<ScenePlanReviseResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ScenePlanError('SCENE_PLAN_BLOCKED', '视频项目已归档，不能修改分镜计划')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `项目状态 ${project.status} 不能修改分镜计划`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '项目存在活跃运行，暂不能修改分镜计划')
    }
    await this.assertScenePlanStage(project)
    const target = this.repo.getArtifact(artifactId)
    if (!target || target.projectId !== projectId || target.stageKey !== STAGE_KEY || target.type !== ARTIFACT_TYPE) {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_NOT_FOUND', '分镜计划产物不存在')
    }
    const latest = this.findScenePlanArtifact(projectId)
    if (!latest) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_NOT_FOUND', '尚未生成分镜计划产物')
    if (target.artifactRevision !== latest.artifactRevision) {
      throw new ScenePlanError('REVISION_CONFLICT', '只能基于最新分镜计划版本修改')
    }
    if (options.expectedArtifactRevision !== undefined && options.expectedArtifactRevision !== latest.artifactRevision) {
      throw new ScenePlanError('REVISION_CONFLICT', `expectedArtifactRevision ${options.expectedArtifactRevision} 已过期，当前为 ${latest.artifactRevision}`)
    }
    if (!isPlainObject(scenePlanInput)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_INVALID', 'scenePlan 必须是 JSON 对象')
    }
    const ctx = await this.loadContext(project)
    await this.readJsonArtifact(project, latest)
    const nextRevision = this.pickScenePlanRevision(this.repo, projectId, latest.artifactRevision)
    const scenePlan = deepClone(scenePlanInput)
    const oldMetadata = isPlainObject(scenePlan.metadata) ? scenePlan.metadata : {}
    const userMetadata = stripSystemMetadata(oldMetadata)
    this.validatePlan(scenePlan, ctx)
    const variation = evaluateVariation(scenePlan)
    const cueCoverage = summarizeCueCoverage(ctx.scriptSections, scenePlan)
    const meta = {
      ...userMetadata,
      ...this.buildSystemMetadata(ctx, {
        mode: 'user-edited',
        revision: nextRevision,
        approvalStatus: 'pending',
        variation,
        cueCoverage,
        previousArtifactId: latest.id,
        previousArtifactRevision: latest.artifactRevision,
      }),
    }
    scenePlan.metadata = meta
    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writePlanFile(projectDir, nextRevision, scenePlan)
    const artifactHash = computeScenePlanArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    let artifact: VideoArtifactRecord
    try {
      artifact = this.repo.runInTransaction(() => {
        const previousStage = this.latestStage(projectId, STAGE_KEY)
        const stageRevision = previousStage?.stageRevision ?? 1
        this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        const created = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.relativePath,
          sha256: written.sha256,
          mime: 'application/json',
          sizeBytes: written.sizeBytes,
          metadata: { ...meta, scenePlanRevision: written.revision, artifactHash },
        })
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: 'awaiting_approval',
          checkpointRef: written.relativePath,
          checkpointHash: artifactHash,
          errorCode: null,
        })
        const latestProject = this.requireProject(projectId)
        const updated = this.repo.updateProject(projectId, latestProject.revision, {
          status: 'awaiting_approval',
          currentStage: STAGE_KEY,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'scene_plan.updated',
          payload: {
            artifactId: created.id,
            scenePlanRevision: written.revision,
            previousArtifactId: latest.id,
            previousArtifactRevision: latest.artifactRevision,
            artifactHash,
            approvalStatus: 'pending',
            revision: updated.revision,
            networkUsed: false,
            paidCalls: false,
          },
        })
        return created
      })
    } catch (cause) {
      this.removeFile(written)
      throw this.mapWriteError(cause)
    }
    return {
      artifact,
      scenePlan,
      scenePlanRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      previousArtifactId: latest.id,
      previousArtifactRevision: latest.artifactRevision,
      targetDurationSeconds: ctx.targetDurationSeconds,
      variation,
      cueCoverage,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<ScenePlanApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new ScenePlanError('SCENE_PLAN_APPROVAL_INVALID', '当前阶段不是分镜计划审批阶段')
    const project = this.requireProject(projectId)
    await this.assertScenePlanStage(project)
    const latest = this.findScenePlanArtifact(projectId)
    if (!latest) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_NOT_FOUND', '尚未生成可审批的分镜计划')
    const scenePlan = await this.readJsonArtifact(project, latest)
    let ctx: ScenePlanContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      if (cause instanceof ScenePlanError && (cause.code === 'SCENE_PLAN_BLOCKED' || cause.code === 'SCENE_PLAN_APPROVAL_REQUIRED')) {
        throw new ScenePlanError('SCENE_PLAN_STALE', '项目设置、已批准剧本、方案或素材工具已变化，请重新生成分镜计划', false, {
          originalCode: cause.code,
        })
      }
      throw cause
    }
    const meta = isPlainObject(scenePlan.metadata) ? scenePlan.metadata : {}
    if (meta.approvalStatus === 'approved') {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_INVALID', '当前分镜计划已批准，不能重复审批')
    }
    if (typeof meta.inputHash === 'string' && meta.inputHash !== ctx.inputHash) {
      throw new ScenePlanError('SCENE_PLAN_STALE', '项目设置、已批准剧本、方案或素材工具已变化，请重新生成分镜计划')
    }
    this.validatePlan(scenePlan, ctx)
    const artifactHash = computeScenePlanArtifactHash(latest)
    return {
      project,
      artifact: latest,
      scenePlan,
      scenePlanRevision: latest.artifactRevision,
      artifactHash,
      budgetHash: sha256Hex(canonicalJson(project.settings.budget ?? null)),
      inputHash: ctx.inputHash,
    }
  }

  async finalizeApproval(input: ScenePlanApprovalInput): Promise<ScenePlanFinalizeResult> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ScenePlanError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ScenePlanError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ScenePlanError('INVALID_STATE', '分镜计划阶段不在等待审批')
    }
    const approvalId = randomUUID()
    const approvedAt = this.now().toISOString()
    const approvedPlan = deepClone(context.scenePlan)
    const oldMeta = isPlainObject(approvedPlan.metadata) ? approvedPlan.metadata : {}
    const cleaned = stripSystemMetadata(oldMeta)
    const nextRevision = this.pickScenePlanRevision(this.repo, input.projectId, context.scenePlanRevision)
    const baseMeta = {
      ...cleaned,
      generationMode: 'approved-scene-plan',
      sourceGenerationMode: typeof oldMeta.generationMode === 'string' ? oldMeta.generationMode : null,
      networkUsed: false,
      paidCalls: false,
      approvalId,
      approvedAt,
      actor: input.actor,
      reviewedArtifactHash: context.artifactHash,
      reviewedScenePlanRevision: context.scenePlanRevision,
      scenePlanRevision: nextRevision,
      inputHash: context.inputHash,
      approvalStatus: 'approved',
      ...this.carryContextMeta(oldMeta),
    }
    approvedPlan.metadata = baseMeta
    const projectDir = await this.prepareProjectDir(input.projectId)
    const written = this.writePlanFile(projectDir, nextRevision, approvedPlan)
    const approvedArtifactHash = computeScenePlanArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    const metadataBase = {
      ...baseMeta,
      scenePlanRevision: written.revision,
      approvedArtifactHash,
      artifactHash: approvedArtifactHash,
    }
    let result: { approval: VideoApprovalRecord; artifact: VideoArtifactRecord }
    try {
      result = this.repo.runInTransaction(() => {
        const approval = this.repo.recordApproval({
          id: approvalId,
          projectId: input.projectId,
          stageKey: input.stageKey,
          stageRevision: input.stageRevision,
          decision: 'approved',
          actor: input.actor,
          artifactHash: context.artifactHash,
          budgetHash: context.budgetHash,
          comment: input.comment,
          expectedProjectRevision: input.expectedProjectRevision,
        })
        const created = this.repo.createArtifact({
          projectId: input.projectId,
          stageKey: STAGE_KEY,
          type: ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.relativePath,
          sha256: written.sha256,
          mime: 'application/json',
          sizeBytes: written.sizeBytes,
          metadata: metadataBase,
        })
        this.repo.transitionStage({
          projectId: input.projectId,
          stageKey: STAGE_KEY,
          stageRevision: input.stageRevision,
          status: 'approved',
          checkpointRef: written.relativePath,
          checkpointHash: approvedArtifactHash,
        })
        this.repo.appendEvent({
          projectId: input.projectId,
          eventType: 'scene_plan.approved',
          payload: {
            approvalId,
            artifactId: created.id,
            scenePlanRevision: written.revision,
            reviewedArtifactHash: context.artifactHash,
            approvedArtifactHash,
            inputHash: context.inputHash,
            networkUsed: false,
            paidCalls: false,
          },
        })
        return { approval, artifact: created }
      })
    } catch (cause) {
      this.removeFile(written)
      throw this.mapWriteError(cause)
    }
    return {
      approval: result.approval,
      artifact: result.artifact,
      scenePlan: approvedPlan,
      scenePlanRevision: written.revision,
      reviewedArtifactHash: context.artifactHash,
      approvedArtifactHash,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async rejectPlan(input: ScenePlanRejectInput): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ScenePlanError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ScenePlanError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ScenePlanError('INVALID_STATE', '分镜计划阶段不在等待审批')
    }
    return this.repo.runInTransaction(() => {
      const approval = this.repo.recordApproval({
        projectId: input.projectId,
        stageKey: input.stageKey,
        stageRevision: input.stageRevision,
        decision: 'rejected',
        actor: input.actor,
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
        comment: input.comment,
        expectedProjectRevision: input.expectedProjectRevision,
      })
      this.repo.appendEvent({
        projectId: input.projectId,
        eventType: 'scene_plan.rejected',
        payload: {
          approvalId: approval.id,
          artifactId: context.artifact.id,
          scenePlanRevision: context.scenePlanRevision,
          reviewedArtifactHash: context.artifactHash,
          decision: 'rejected',
          networkUsed: false,
          paidCalls: false,
        },
      })
      return approval
    })
  }

  async assertStageAllowed(projectId: string, stageKey: string): Promise<void> {
    if (!stageKey || stageKey === STAGE_KEY) return
    const project = this.requireProject(projectId)
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      void (cause instanceof PipelineServiceError)
      return
    }
    const stages = loaded.view.stages
    const planIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (planIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= planIndex) return
    const latest = this.findScenePlanArtifact(projectId)
    if (!latest) {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '进入分镜后续阶段前必须先生成并批准分镜计划', false, {
        stageKey,
        reason: 'scene_plan_missing',
      })
    }
    let scenePlan: JsonObject
    try {
      scenePlan = await this.readJsonArtifact(project, latest)
    } catch (cause) {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '分镜计划产物不可用或已被修改，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
    const meta = isPlainObject(scenePlan.metadata) ? scenePlan.metadata : {}
    if (meta.approvalStatus !== 'approved' || typeof meta.reviewedArtifactHash !== 'string') {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '进入分镜后续阶段前必须批准最新分镜计划', false, {
        stageKey,
        reason: 'not_approved',
      })
    }
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    const latestApproval = approvals[0]
    if (!latestApproval || latestApproval.decision !== 'approved' || latestApproval.artifactHash !== meta.reviewedArtifactHash) {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '分镜计划审批记录无效或已被驳回，审批失效', false, {
        stageKey,
        reason: 'approval_invalid',
      })
    }
    let ctx: ScenePlanContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '项目设置、剧本、方案或素材工具已变化，分镜计划审批失效', false, {
        stageKey,
        reason: 'input_changed',
        causeCode: cause instanceof ScenePlanError ? cause.code : undefined,
      })
    }
    if (meta.inputHash !== ctx.inputHash) {
      throw new ScenePlanError('SCENE_PLAN_APPROVAL_REQUIRED', '项目设置、剧本、方案或素材工具已变化，分镜计划审批失效', false, {
        stageKey,
        reason: 'input_changed',
      })
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ScenePlanError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new ScenePlanError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private async assertScenePlanStage(project: VideoProjectRecord): Promise<PipelineManifestView> {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new ScenePlanError('SCENE_PLAN_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，分镜阶段不可用', false, { reason })
    }
    const view = loaded.view
    const stage = view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(ARTIFACT_TYPE)) {
      throw new ScenePlanError('SCENE_PLAN_STAGE_UNAVAILABLE', '项目流水线不包含产出 scene_plan 的 scene_plan 阶段')
    }
    return view
  }

  private loadSchema(): LoadedSchema {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectoryPath(repoDir)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取 scene_plan schema')
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...SCENE_PLAN_SCHEMA_RELATIVE.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', `缺少 scene_plan schema 文件：${SCENE_PLAN_SCHEMA_RELATIVE}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', `无法读取 scene_plan schema 文件：${SCENE_PLAN_SCHEMA_RELATIVE}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', '无法解析 scene_plan schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', '读取 scene_plan schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_UNAVAILABLE', 'scene_plan schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
  }

  private async loadContext(project: VideoProjectRecord): Promise<ScenePlanContextData> {
    const view = await this.assertScenePlanStage(project)
    const schema = this.loadSchema()
    try {
      await this.script.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ScriptError) {
        throw new ScenePlanError('SCENE_PLAN_BLOCKED', `生成分镜计划前必须存在已批准且未过期的剧本：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'script_not_approved',
          scriptCode: cause.code,
        })
      }
      throw cause
    }
    let scriptBundle
    try {
      scriptBundle = await this.script.read(project.id)
    } catch (cause) {
      if (cause instanceof ScriptError) {
        throw new ScenePlanError('SCENE_PLAN_BLOCKED', `无法读取已批准剧本：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'script_read_failed',
          scriptCode: cause.code,
        })
      }
      throw cause
    }
    const scriptMeta = isPlainObject(scriptBundle.script.metadata) ? scriptBundle.script.metadata : {}
    if (scriptBundle.approvalStatus !== 'approved' || scriptMeta.approvalStatus !== 'approved') {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '生成分镜计划前必须批准最新剧本', false, {
        reason: 'script_not_approved',
      })
    }
    let approvedProposal: ApprovedProposalContext
    try {
      approvedProposal = await this.proposal.getApprovedProposal(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        throw new ScenePlanError('SCENE_PLAN_BLOCKED', `无法读取已批准方案：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'proposal_not_available',
          proposalCode: cause.code,
        })
      }
      throw cause
    }
    let capabilities: PipelineCapabilitySnapshot
    try {
      const result = await this.pipeline.getCapabilities({ refresh: true })
      capabilities = result.snapshot
    } catch {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '无法获取 OpenMontage 能力预检结果，不能生成使用真实可用工具的分镜计划', false, {
        reason: 'capabilities_unavailable',
      })
    }
    const renderRuntime = approvedProposal.renderRuntime
    if (!capabilities.renderers[renderRuntime]) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `已批准的渲染运行时 ${renderRuntime} 当前不可用`, false, {
        reason: 'render_runtime_unavailable',
      })
    }
    const availableAssetTools = collectAvailableAssetTools(approvedProposal, capabilities, renderRuntime)
    const availableAssetProviders: Record<string, string> = {}
    for (const [toolName, provider] of [...availableAssetTools.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      availableAssetProviders[toolName] = provider
    }
    const plan = isPlainObject(approvedProposal.packet.production_plan) ? approvedProposal.packet.production_plan : {}
    const stylePlaybook = typeof plan.playbook === 'string' && plan.playbook.trim()
      ? plan.playbook.trim()
      : view.compatiblePlaybooks[0] ?? 'clean-professional'
    const scriptSections = Array.isArray(scriptBundle.script.sections)
      ? scriptBundle.script.sections.filter(isPlainObject)
      : []
    if (scriptSections.length === 0) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '已批准剧本缺少有效段落，无法生成分镜计划', false, {
        reason: 'script_sections_missing',
      })
    }
    const scriptTotalSeconds = finitePositive(scriptBundle.script.total_duration_seconds, Number.NaN)
    if (!Number.isFinite(scriptTotalSeconds)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', '已批准剧本缺少有效总时长，无法生成分镜计划', false, {
        reason: 'script_duration_invalid',
      })
    }
    const targetDurationSeconds = resolveTargetDuration(scriptBundle.script, scriptMeta, approvedProposal.packet, project)
    const settings = isPlainObject(project.settings) ? project.settings : {}
    const aspectRatio = typeof settings.aspectRatio === 'string' && settings.aspectRatio.trim() ? settings.aspectRatio.trim() : '16:9'
    const fpsRaw = Number(settings.fps)
    const fps = Number.isFinite(fpsRaw) && fpsRaw >= 1 && fpsRaw <= 120 ? fpsRaw : 30
    const languageRaw = typeof settings.language === 'string'
      ? settings.language
      : typeof settings.scriptLanguage === 'string'
        ? settings.scriptLanguage
        : 'zh-CN'
    const isEnglish = languageRaw.toLowerCase().startsWith('en')
    const characterReferences = parseCharacterReferences(settings.characterReferences)
    const inputHash = computeScenePlanInputHash({
      project,
      approvedProposal,
      scriptArtifact: scriptBundle.artifact,
      scriptMeta,
      targetDurationSeconds,
      aspectRatio,
      fps,
      stylePlaybook,
      renderRuntime,
      availableAssetProviders,
    })
    return {
      project,
      view,
      schema,
      approvedProposal,
      scriptArtifact: scriptBundle.artifact,
      script: scriptBundle.script,
      scriptSections,
      targetDurationSeconds,
      scriptTotalSeconds,
      aspectRatio,
      fps,
      stylePlaybook,
      inputHash,
      renderRuntime,
      isEnglish,
      availableAssetTools,
      availableAssetProviders,
      characterReferences,
    }
  }

  private buildSystemMetadata(
    ctx: ScenePlanContextData,
    input: {
      mode: string
      revision: number
      approvalStatus: 'pending' | 'approved'
      variation: VariationReport
      cueCoverage: JsonObject
      previousArtifactId?: string
      previousArtifactRevision?: number
    },
  ): JsonObject {
    const scriptMeta = isPlainObject(ctx.script.metadata) ? ctx.script.metadata : {}
    return {
      generationMode: input.mode,
      sourceGenerationMode: null,
      networkUsed: false,
      paidCalls: false,
      approvalStatus: input.approvalStatus,
      scenePlanRevision: input.revision,
      inputHash: ctx.inputHash,
      scriptArtifactId: ctx.scriptArtifact.id,
      scriptArtifactRevision: ctx.scriptArtifact.artifactRevision,
      scriptArtifactRelativePath: ctx.scriptArtifact.relativePath,
      scriptArtifactSha256: ctx.scriptArtifact.sha256,
      scriptInputHash: typeof scriptMeta.inputHash === 'string' ? scriptMeta.inputHash : null,
      proposalArtifactId: ctx.approvedProposal.artifact.id,
      proposalArtifactRevision: ctx.approvedProposal.artifact.artifactRevision,
      proposalArtifactHash: ctx.approvedProposal.artifactHash,
      proposalInputHash: ctx.approvedProposal.inputHash,
      proposalBudgetHash: ctx.approvedProposal.budgetHash,
      renderRuntime: ctx.renderRuntime,
      renderer: ctx.renderRuntime,
      schemaHashes: { scene_plan: ctx.schema.sha256 },
      targetDurationSeconds: ctx.targetDurationSeconds,
      aspectRatio: ctx.aspectRatio,
      fps: ctx.fps,
      availableAssetProviders: ctx.availableAssetProviders,
      characterReferences: ctx.characterReferences,
      variation: input.variation,
      cueCoverage: input.cueCoverage,
      ...(input.previousArtifactId ? { previousArtifactId: input.previousArtifactId } : {}),
      ...(input.previousArtifactRevision !== undefined ? { previousArtifactRevision: input.previousArtifactRevision } : {}),
    }
  }

  private carryContextMeta(oldMeta: JsonObject): JsonObject {
    const out: JsonObject = {}
    for (const key of [
      'scriptArtifactId',
      'scriptArtifactRevision',
      'scriptArtifactRelativePath',
      'scriptArtifactSha256',
      'scriptInputHash',
      'proposalArtifactId',
      'proposalArtifactRevision',
      'proposalArtifactHash',
      'proposalInputHash',
      'proposalBudgetHash',
      'renderRuntime',
      'renderer',
      'schemaHashes',
      'targetDurationSeconds',
      'aspectRatio',
      'fps',
      'availableAssetProviders',
      'characterReferences',
      'variation',
      'cueCoverage',
    ]) {
      if (oldMeta[key] !== undefined) out[key] = oldMeta[key]
    }
    return out
  }

  private buildGeneratedPlan(ctx: ScenePlanContextData): {
    scenePlan: JsonObject
    variation: VariationReport
    cueCoverage: JsonObject
    sceneCount: number
  } {
    const sectionInfos = ctx.scriptSections.map((section, index) => {
      const role = detectSectionRole(section, index, ctx.scriptSections.length)
      const start = finitePositive(section.start_seconds, 0)
      const end = Math.max(start, finitePositive(section.end_seconds, start))
      const id = typeof section.id === 'string' && section.id.trim() ? section.id.trim() : `section-${index + 1}`
      const text = typeof section.text === 'string' ? section.text.trim() : ''
      const cues = extractSectionCues(section, role, ctx, index)
      return { id, role, start, end, text, cues }
    })
    const totalCues = sectionInfos.reduce((sum, item) => sum + item.cues.length, 0)
    const built: BuiltScene[] = []
    for (let sectionIndex = 0; sectionIndex < sectionInfos.length; sectionIndex += 1) {
      const info = sectionInfos[sectionIndex]
      const duration = Math.max(0.1, info.end - info.start)
      let count = Math.min(3, Math.max(1, info.cues.length))
      while (count > 1 && duration / count < 0.8) count -= 1
      const segments = buildSegments(info, count)
      for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
        const segment = segments[segmentIndex]
        const isLastSegment = segmentIndex === segments.length - 1
        const segmentCues = isLastSegment ? info.cues.slice(segmentIndex) : [info.cues[segmentIndex]]
        const mainCue = segmentCues[0] ?? fallbackCue(info, ctx)
        const extraCues = segmentCues.slice(1)
        const globalIndex = built.length
        const isCharacter = globalIndex === 0 && shouldUseCharacterScene(ctx)
        const mapping = isCharacter
          ? characterMapping(ctx)
          : mapCueToScene(mainCue.type, info.role, ctx, globalIndex)
        const label = templateLabel(mapping.template, ctx.isEnglish)
        const keyword = shortSnippet(info.text || mainCue.description, ctx.isEnglish ? 42 : 22)
        const extraNote = extraCues.length > 0
          ? extraCues.map((cue) => shortSnippet(cue.description, ctx.isEnglish ? 48 : 30)).join(ctx.isEnglish ? '; ' : '；')
          : ''
        const description = buildSceneDescription({
          ctx,
          role: info.role,
          template: mapping.template,
          label,
          keyword,
          cue: mainCue,
          extraNote,
        })
        const requiredAssets = buildRequiredAssets(ctx, mapping, info.role, label, mainCue, isCharacter)
        const scene: JsonObject = {
          id: `scene-${globalIndex + 1}`,
          type: mapping.sceneType,
          description,
          start_seconds: round3(segment.start),
          end_seconds: round3(segment.end),
          script_section_id: info.id,
          framing: '',
          movement: '',
          transition_in: '',
          transition_out: '',
          overlay_notes: buildOverlayNotes(ctx, extraCues.length > 0),
          shot_language: {},
          shot_intent: buildShotIntent(ctx, info.role, label, mapping.template, keyword),
          narrative_role: '',
          information_role: buildInformationRole(ctx, info.role, mainCue),
          hero_moment: false,
          texture_keywords: buildTextureKeywords(mapping.sceneType),
          required_assets: requiredAssets,
        }
        if (isCharacter) {
          const ref = ctx.characterReferences[0]
          scene.character_actions = [buildCharacterAction(ctx, ref, info.role, info.text)]
        }
        built.push({ scene, role: info.role, template: mapping.template, mapping, cue: mainCue, isCharacter })
      }
    }
    const scenes: JsonObject[] = built.map((item) => item.scene)
    // ensure contiguous timeline across total script duration
    if (scenes.length > 0) {
      const first = scenes[0]
      first.start_seconds = 0
      const last = scenes[scenes.length - 1]
      last.end_seconds = round3(ctx.scriptTotalSeconds)
      let cursor = 0
      for (let index = 0; index < scenes.length; index += 1) {
        const scene = scenes[index]
        if (index > 0) scene.start_seconds = round3(cursor)
        const end = index === scenes.length - 1 ? round3(ctx.scriptTotalSeconds) : Math.max(round3(cursor + 0.01), finitePositive(scene.end_seconds, round3(cursor + 0.1)))
        scene.end_seconds = end
        cursor = end
      }
    }
    // transitions
    for (let index = 0; index < scenes.length; index += 1) {
      const transitionIn = index === 0 ? 'fade' : index % 3 === 1 ? 'dissolve' : index % 3 === 2 ? 'slide' : 'fade'
      const nextIn = index + 1 < scenes.length
        ? ((index + 1) % 3 === 1 ? 'dissolve' : (index + 1) % 3 === 2 ? 'slide' : 'fade')
        : 'fade'
      scenes[index].transition_in = transitionIn
      scenes[index].transition_out = nextIn
    }
    // hero selection
    let heroIndex = built.findIndex((item) => item.role === 'climax')
    if (heroIndex < 0) heroIndex = Math.floor(scenes.length / 2)
    if (heroIndex >= scenes.length) heroIndex = Math.max(0, scenes.length - 1)
    decorateShotLanguage(built, heroIndex, ctx)
    for (let index = 0; index < scenes.length; index += 1) {
      scenes[index].hero_moment = index === heroIndex
    }
    const scenePlan: JsonObject = {
      version: '1.0',
      style_playbook: ctx.stylePlaybook,
      scenes,
    }
    const variation = evaluateVariation(scenePlan)
    return {
      scenePlan,
      variation,
      cueCoverage: {
        total_cues: totalCues,
        covered_cues: totalCues,
        sections_total: sectionInfos.length,
        sections_covered: new Set(scenes.map((scene) => String(scene.script_section_id ?? ''))).size,
      },
      sceneCount: scenes.length,
    }
  }

  private validatePlan(scenePlan: JsonObject, ctx: ScenePlanContextData): void {
    const schemaErrors = validateJsonSchema(scenePlan, ctx.schema.schema)
    if (schemaErrors.length > 0) {
      throw new ScenePlanError('SCENE_PLAN_SCHEMA_INVALID', `分镜计划不符合 scene_plan schema：${schemaErrors.slice(0, 5).join('；')}`, false, {
        errors: schemaErrors.slice(0, 20),
      })
    }
    const scenes = Array.isArray(scenePlan.scenes) ? scenePlan.scenes.filter(isPlainObject) : []
    if (scenes.length < MIN_SCENES) {
      throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `分镜计划至少需要 ${MIN_SCENES} 个镜头`, false, {
        reason: 'scene_count_insufficient',
        sceneCount: scenes.length,
      })
    }
    this.validateSceneStructure(scenes, ctx)
    this.validateTimeline(scenes, ctx)
    this.validateReferencesAndProviders(scenes, ctx)
    const variation = evaluateVariation(scenePlan)
    if (variation.violations.length > 0) {
      const first = variation.violations[0]
      throw new ScenePlanError('SCENE_PLAN_VARIETY_INSUFFICIENT', `分镜视觉多样性不足：${first.message}`, false, {
        reason: first.code,
        violations: variation.violations.slice(0, 12),
        violationCount: variation.violations.length,
      })
    }
  }

  private validateSceneStructure(scenes: JsonObject[], ctx: ScenePlanContextData): void {
    const sectionIds = new Set(ctx.scriptSections.map((section) => String(section.id ?? '').trim()).filter(Boolean))
    const sceneIds = new Set<string>()
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index]
      const id = typeof scene.id === 'string' ? scene.id.trim() : ''
      if (!id) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `第 ${index + 1} 个镜头缺少稳定 id`, false, { reason: 'scene_id_missing' })
      }
      if (sceneIds.has(id)) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 id 重复：${id}`, false, { reason: 'scene_id_duplicate', sceneId: id })
      }
      sceneIds.add(id)
      const description = typeof scene.description === 'string' ? scene.description.trim() : ''
      if (description.length < 6) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 description 过短`, false, { reason: 'scene_description_insufficient', sceneId: id })
      }
      const sectionId = typeof scene.script_section_id === 'string' ? scene.script_section_id.trim() : ''
      if (!sectionId || !sectionIds.has(sectionId)) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 缺少有效的 script_section_id`, false, { reason: 'scene_section_missing', sceneId: id })
      }
      for (const field of ['framing', 'movement', 'transition_in', 'transition_out', 'overlay_notes', 'shot_intent', 'information_role', 'narrative_role'] as const) {
        if (typeof scene[field] !== 'string' || !String(scene[field]).trim()) {
          throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 缺少 ${field}`, false, { reason: 'scene_field_missing', sceneId: id, field })
        }
      }
      const shot = isPlainObject(scene.shot_language) ? scene.shot_language : null
      if (!shot) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 缺少 shot_language`, false, { reason: 'shot_language_missing', sceneId: id })
      }
      for (const field of ['shot_size', 'camera_movement', 'lighting_key', 'depth_of_field', 'color_temperature'] as const) {
        if (typeof shot[field] !== 'string' || !String(shot[field]).trim()) {
          throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 shot_language.${field} 不能为空`, false, { reason: 'shot_language_incomplete', sceneId: id, field })
        }
      }
      if (typeof shot.lens_mm !== 'number' || !Number.isFinite(shot.lens_mm)) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 shot_language.lens_mm 必须是有效数字`, false, { reason: 'shot_language_incomplete', sceneId: id, field: 'lens_mm' })
      }
      const assets = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      if (assets.length === 0) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 至少需要一个 required_assets 素材需求`, false, { reason: 'required_assets_missing', sceneId: id })
      }
      for (const asset of assets) {
        for (const field of ['type', 'description', 'source'] as const) {
          if (typeof asset[field] !== 'string' || !String(asset[field]).trim()) {
            throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的素材需求缺少 ${field}`, false, { reason: 'required_asset_incomplete', sceneId: id, field })
          }
        }
      }
      const keywords = Array.isArray(scene.texture_keywords) ? scene.texture_keywords.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []
      if (keywords.length === 0) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 缺少 texture_keywords`, false, { reason: 'texture_keywords_missing', sceneId: id })
      }
      const sceneType = String(scene.type ?? '')
      const actionsRaw = scene.character_actions
      if (actionsRaw !== undefined && !Array.isArray(actionsRaw)) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 character_actions 必须是数组`, false, { reason: 'character_actions_invalid', sceneId: id })
      }
      const actions = Array.isArray(actionsRaw) ? actionsRaw.filter(isPlainObject) : []
      const isCharacterScene = sceneType === 'character_scene' || sceneType === 'talking_head'
      if (isCharacterScene && actions.length === 0) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `角色镜头 ${id} 必须提供 character_actions`, false, { reason: 'character_actions_missing', sceneId: id })
      }
      if (!isCharacterScene && actions.length > 0) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `非角色镜头 ${id} 不允许声明 character_actions`, false, { reason: 'character_actions_scene_type', sceneId: id })
      }
      if (isCharacterScene && !assets.some((asset) => asset.type === 'character_reference')) {
        throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `角色镜头 ${id} 必须声明 character_reference 素材需求`, false, { reason: 'character_reference_asset_missing', sceneId: id })
      }
      for (const action of actions) {
        const charId = typeof action.character_id === 'string' ? action.character_id.trim() : ''
        if (!charId) {
          throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 character_actions 缺少 character_id`, false, { reason: 'character_action_invalid', sceneId: id })
        }
        const sequence = Array.isArray(action.action_sequence)
          ? action.action_sequence.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          : []
        if (sequence.length === 0) {
          throw new ScenePlanError('SCENE_PLAN_QUALITY_INSUFFICIENT', `镜头 ${id} 的 character_actions 缺少 action_sequence`, false, { reason: 'character_action_invalid', sceneId: id })
        }
      }
    }
  }

  private validateTimeline(scenes: JsonObject[], ctx: ScenePlanContextData): void {
    const sections = ctx.scriptSections
    const sectionMap = new Map<string, { start: number; end: number }>()
    for (const section of sections) {
      const id = String(section.id ?? '').trim()
      const start = finitePositive(section.start_seconds, 0)
      const end = Math.max(start, finitePositive(section.end_seconds, start))
      sectionMap.set(id, { start, end })
    }
    let previousEnd = 0
    const coveredSections = new Set<string>()
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index]
      const id = String(scene.id ?? `#${index + 1}`)
      const start = Number(scene.start_seconds)
      const end = Number(scene.end_seconds)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', `镜头 ${id} 的时间轴无效`, false, { reason: 'timeline_invalid', sceneId: id })
      }
      if (index === 0 && Math.abs(start) > 0.01) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', '分镜计划必须从 0 秒开始', false, { reason: 'timeline_invalid', sceneId: id })
      }
      if (index > 0 && Math.abs(start - previousEnd) > 0.01) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', `镜头 ${id} 与上一镜头之间存在空档或重叠`, false, { reason: 'timeline_gap', sceneId: id })
      }
      const sectionId = typeof scene.script_section_id === 'string' ? scene.script_section_id.trim() : ''
      const bounds = sectionMap.get(sectionId)
      if (!bounds) {
        throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `镜头 ${id} 引用了未知剧本段落 ${sectionId}`, false, { reason: 'unknown_script_section', sceneId: id, sectionId })
      }
      if (start < bounds.start - 0.011 || end > bounds.end + 0.011) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', `镜头 ${id} 超出所属剧本段落时间范围`, false, { reason: 'scene_out_of_bounds', sceneId: id, sectionId })
      }
      coveredSections.add(sectionId)
      previousEnd = end
    }
    const total = Number(ctx.script.total_duration_seconds)
    if (!Number.isFinite(total) || Math.abs(previousEnd - total) > 0.02) {
      throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', '分镜计划总时长必须与已批准剧本总时长一致且无越界', false, {
        reason: 'timeline_total_mismatch',
        sceneTotal: round3(previousEnd),
        scriptTotal: round3(total),
      })
    }
    for (const section of sections) {
      const id = String(section.id ?? '').trim()
      if (id && !coveredSections.has(id)) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', `剧本段落 ${id} 没有被任何镜头覆盖`, false, { reason: 'script_section_uncovered', sectionId: id })
      }
    }
    const target = ctx.targetDurationSeconds
    if (Number.isFinite(target) && target > 0) {
      const deviation = Math.abs(total - target) / target
      if (deviation > 0.1) {
        throw new ScenePlanError('SCENE_PLAN_TIMELINE_INVALID', `分镜计划总时长 ${round3(total)}s 与目标 ${round3(target)}s 偏差超过 ±10%`, false, {
          reason: 'duration_out_of_tolerance',
          totalDurationSeconds: round3(total),
          targetDurationSeconds: round3(target),
          deviationPercent: round3(deviation * 100),
        })
      }
    }
  }

  private validateReferencesAndProviders(scenes: JsonObject[], ctx: ScenePlanContextData): void {
    const sectionIds = new Set(ctx.scriptSections.map((section) => String(section.id ?? '').trim()).filter(Boolean))
    const characterIds = new Set(ctx.characterReferences.map((ref) => ref.id))
    for (const scene of scenes) {
      const id = String(scene.id ?? '')
      const sectionId = typeof scene.script_section_id === 'string' ? scene.script_section_id.trim() : ''
      if (!sectionIds.has(sectionId)) {
        throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `镜头 ${id} 引用了未知剧本段落 ${sectionId}`, false, { reason: 'unknown_script_section', sceneId: id, sectionId })
      }
      const actions = Array.isArray(scene.character_actions) ? scene.character_actions.filter(isPlainObject) : []
      for (const action of actions) {
        const charId = typeof action.character_id === 'string' ? action.character_id.trim() : ''
        if (!characterIds.has(charId)) {
          throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `镜头 ${id} 引用了未配置的角色参考 ${charId}`, false, { reason: 'unknown_character_reference', sceneId: id, characterId: charId })
        }
      }
      const assets = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      for (const asset of assets) {
        const type = String(asset.type ?? '').trim()
        const allowedTools = ASSET_TOOL_ALLOWLIST[type]
        if (!allowedTools) {
          throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `镜头 ${id} 使用了未知素材类型 ${type}`, false, { reason: 'unknown_asset_type', sceneId: id, assetType: type })
        }
        const tool = typeof asset.tool === 'string' ? asset.tool.trim() : ''
        const provider = typeof asset.provider === 'string' ? asset.provider.trim() : ''
        if (!tool) {
          throw new ScenePlanError('SCENE_PLAN_PROVIDER_UNAVAILABLE', `镜头 ${id} 的素材需求 ${type} 未绑定可用工具`, false, { reason: 'asset_tool_missing', sceneId: id, assetType: type })
        }
        if (!allowedTools.includes(tool)) {
          throw new ScenePlanError('SCENE_PLAN_UNKNOWN_REFERENCE', `素材类型 ${type} 不允许使用工具 ${tool}`, false, { reason: 'asset_tool_not_allowed', sceneId: id, assetType: type, tool })
        }
        const expectedProvider = ctx.availableAssetTools.get(tool)
        if (!expectedProvider) {
          throw new ScenePlanError('SCENE_PLAN_PROVIDER_UNAVAILABLE', `镜头 ${id} 引用的工具 ${tool} 当前未配置或不可用`, false, { reason: 'tool_not_available', sceneId: id, tool })
        }
        if (!provider || provider !== expectedProvider) {
          throw new ScenePlanError('SCENE_PLAN_PROVIDER_UNAVAILABLE', `镜头 ${id} 的素材需求 ${type} 绑定的 provider 与当前预检不一致`, false, {
            reason: 'provider_mismatch',
            sceneId: id,
            tool,
            expectedProvider,
            providedProvider: provider || null,
          })
        }
      }
    }
  }

  private assertProvidedHashes(context: ScenePlanApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      const value = requireHashString(provided.artifactHash, 'artifactHash')
      if (value !== context.artifactHash) {
        throw new ScenePlanError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批分镜计划不一致', false, {
          field: 'artifactHash',
          expected: context.artifactHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      const value = requireHashString(provided.budgetHash, 'budgetHash')
      if (value !== context.budgetHash) {
        throw new ScenePlanError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
          field: 'budgetHash',
          expected: context.budgetHash,
        })
      }
    }
  }

  private latestStage(projectId: string, stageKey: string): VideoStageRecord | null {
    const stages = this.repo.listStages(projectId).filter((stage) => stage.stageKey === stageKey)
    stages.sort((a, b) => b.stageRevision - a.stageRevision)
    return stages[0] ?? null
  }

  private findScenePlanArtifact(projectId: string, artifactId?: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    if (artifactId) {
      return artifacts.find((item) => item.id === artifactId) ?? null
    }
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private resolveApprovalStatus(projectId: string, artifact: VideoArtifactRecord, scenePlan: JsonObject): 'pending' | 'approved' | 'rejected' {
    const meta = isPlainObject(scenePlan.metadata) ? scenePlan.metadata : {}
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    if (meta.approvalStatus === 'approved') {
      const matched = approvals.find((item) => item.decision === 'approved' && item.artifactHash === meta.reviewedArtifactHash)
      if (matched) return 'approved'
    }
    const ownHash = computeScenePlanArtifactHash(artifact)
    const matched = approvals.find((item) => item.artifactHash === ownHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    return 'pending'
  }

  private nextScenePlanRevision(repo: VideoProjectRepository, projectId: string): number {
    const artifacts = repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    let max = 0
    for (const artifact of artifacts) max = Math.max(max, artifact.artifactRevision)
    return max + 1
  }

  private pickScenePlanRevision(repo: VideoProjectRepository, projectId: string, minimum: number): number {
    let revision = Math.max(this.nextScenePlanRevision(repo, projectId), minimum + 1)
    while (true) {
      const relativePath = `artifacts/${ARTIFACT_TYPE}.r${revision}.json`
      const existing = repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
        .find((artifact) => artifact.relativePath === relativePath || artifact.artifactRevision === revision)
      if (!existing) return revision
      revision += 1
    }
  }

  private async readJsonArtifact(project: VideoProjectRecord, artifact: VideoArtifactRecord): Promise<JsonObject> {
    const projectDir = await this.prepareProjectDir(project.id)
    const segments = artifact.relativePath.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...segments)
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物路径超出项目目录')
    }
    if (!existsSync(target)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件不存在')
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '无法读取分镜计划产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物必须是普通文件')
    if (stat.size > MAX_ARTIFACT_BYTES) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件超过大小上限')
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '读取分镜计划产物文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件哈希与记录不一致')
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件大小与记录不一致')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', '分镜计划产物文件结构无效')
    return parsed
  }

  private async prepareProjectDir(projectId: string): Promise<ProjectDirInfo> {
    let projectDir: string
    try {
      const snapshot = await this.workspace.readProject(projectId)
      projectDir = snapshot.projectDir
    } catch (cause) {
      if (cause instanceof ProjectWorkspaceError) {
        if (cause.code === 'PROJECT_ID_INVALID') {
          throw new ScenePlanError('SCENE_PLAN_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new ScenePlanError('SCENE_PLAN_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new ScenePlanError('SCENE_PLAN_WORKSPACE_UNAVAILABLE', redactBridgeText(cause instanceof Error ? cause.message : String(cause)))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', '分镜计划产物目录不在项目目录内')
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof ScenePlanError) throw cause
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', `无法准备分镜计划产物目录：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    return { projectRoot, artifactsReal }
  }

  private writePlanFile(projectDir: ProjectDirInfo, revision: number, scenePlan: JsonObject): WrittenPlan {
    let chosenRevision = revision
    let relativePath = `artifacts/${ARTIFACT_TYPE}.r${chosenRevision}.json`
    let targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${chosenRevision}.json`)
    while (existsSync(targetPath) && chosenRevision < revision + 1000) {
      chosenRevision += 1
      relativePath = `artifacts/${ARTIFACT_TYPE}.r${chosenRevision}.json`
      targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${chosenRevision}.json`)
    }
    if (existsSync(targetPath)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', '分镜计划产物目标文件已存在')
    if (!isPathInside(projectDir.artifactsReal, targetPath)) throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', '分镜计划产物路径超出项目 artifacts 目录')
    const content = `${JSON.stringify(scenePlan, null, 2)}\n`
    const tempPath = resolve(projectDir.artifactsReal, `.scene-plan-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', `写入分镜计划产物失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    return {
      revision: chosenRevision,
      relativePath,
      content,
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      targetPath,
    }
  }

  private removeFile(written: WrittenPlan): void {
    try { rmSync(written.targetPath, { force: true }) } catch { /* best effort */ }
  }

  private mapWriteError(cause: unknown): unknown {
    if (cause instanceof ScenePlanError) return cause
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    return new ScenePlanError('SCENE_PLAN_ARTIFACT_WRITE_FAILED', `保存分镜计划产物失败：${message}`)
  }
}

function computeScenePlanArtifactHash(input: { artifactRevision: number; relativePath: string; sha256: string }): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: input.artifactRevision,
    relativePath: input.relativePath,
    sha256: input.sha256,
  }))
}

function computeScenePlanInputHash(input: {
  project: VideoProjectRecord
  approvedProposal: ApprovedProposalContext
  scriptArtifact: VideoArtifactRecord
  scriptMeta: JsonObject
  targetDurationSeconds: number
  aspectRatio: string
  fps: number
  stylePlaybook: string
  renderRuntime: RenderRuntimeName
  availableAssetProviders: Record<string, string>
}): string {
  const settings = isPlainObject(input.project.settings) ? input.project.settings : {}
  return sha256Hex(canonicalJson({
    pipeline: input.project.pipeline,
    title: input.project.title,
    settings: stripSecretKeys(settings),
    script: {
      artifactId: input.scriptArtifact.id,
      artifactRevision: input.scriptArtifact.artifactRevision,
      relativePath: input.scriptArtifact.relativePath,
      sha256: input.scriptArtifact.sha256,
      inputHash: typeof input.scriptMeta.inputHash === 'string' ? input.scriptMeta.inputHash : null,
      reviewedArtifactHash: typeof input.scriptMeta.reviewedArtifactHash === 'string' ? input.scriptMeta.reviewedArtifactHash : null,
    },
    proposal: {
      artifactId: input.approvedProposal.artifact.id,
      artifactRevision: input.approvedProposal.artifact.artifactRevision,
      artifactHash: input.approvedProposal.artifactHash,
      inputHash: input.approvedProposal.inputHash,
      budgetHash: input.approvedProposal.budgetHash,
      renderRuntime: input.approvedProposal.renderRuntime,
      approvalId: input.approvedProposal.approval?.id ?? null,
    },
    targetDurationSeconds: input.targetDurationSeconds,
    aspectRatio: input.aspectRatio,
    fps: input.fps,
    stylePlaybook: input.stylePlaybook,
    renderRuntime: input.renderRuntime,
    availableAssetProviders: input.availableAssetProviders,
  }))
}

function collectAvailableAssetTools(
  approvedProposal: ApprovedProposalContext,
  capabilities: PipelineCapabilitySnapshot,
  renderRuntime: RenderRuntimeName,
): Map<string, string> {
  const result = new Map<string, string>()
  const productionPlan = isPlainObject(approvedProposal.packet.production_plan) ? approvedProposal.packet.production_plan : {}
  const stages = Array.isArray(productionPlan.stages) ? productionPlan.stages.filter(isPlainObject) : []
  for (const stage of stages) {
    const tools = Array.isArray(stage.tools) ? stage.tools.filter(isPlainObject) : []
    for (const tool of tools) {
      const name = typeof tool.tool_name === 'string' ? tool.tool_name.trim() : ''
      if (!name || tool.available !== true) continue
      const cap = capabilities.tools[name]
      if (!cap || cap.available !== true) continue
      const planProvider = typeof tool.provider === 'string' ? tool.provider.trim() : ''
      const capProvider = typeof cap.provider === 'string' ? cap.provider.trim() : ''
      if (planProvider && capProvider && planProvider !== capProvider) continue
      const provider = capProvider || planProvider || name
      result.set(name, provider)
    }
  }
  if (capabilities.renderers[renderRuntime]) result.set('render_runtime', renderRuntime)
  return result
}

function resolveTargetDuration(
  script: JsonObject,
  scriptMeta: JsonObject,
  packet: JsonObject,
  project: VideoProjectRecord,
): number {
  const fromMeta = Number(scriptMeta.targetDurationSeconds)
  if (Number.isFinite(fromMeta) && fromMeta >= 1) return round3(fromMeta)
  const selected = isPlainObject(packet.selected_concept) ? packet.selected_concept : {}
  const options = Array.isArray(packet.concept_options) ? packet.concept_options.filter(isPlainObject) : []
  const selectedId = typeof selected.concept_id === 'string' ? selected.concept_id.trim() : ''
  const concept = options.find((item) => String(item.id ?? item.concept_id ?? '').trim() === selectedId)
  const merged = { ...(concept ?? {}), ...selected }
  const mergedTarget = Number(merged.target_duration_seconds)
  if (Number.isFinite(mergedTarget) && mergedTarget >= 1) return round3(mergedTarget)
  const settings = isPlainObject(project.settings) ? project.settings : {}
  const settingDuration = Number(settings.durationSec)
  if (Number.isFinite(settingDuration) && settingDuration >= 1) return round3(settingDuration)
  const total = Number(script.total_duration_seconds)
  if (Number.isFinite(total) && total >= 1) return round3(total)
  return 30
}

function parseCharacterReferences(raw: unknown): CharacterReference[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) {
    throw new ScenePlanError('SCENE_PLAN_BLOCKED', '项目角色参考配置 characterReferences 必须是数组', false, {
      reason: 'invalid_character_references',
    })
  }
  if (raw.length > MAX_CHARACTER_REFERENCES) {
    throw new ScenePlanError('SCENE_PLAN_BLOCKED', `项目角色参考数量超过上限 ${MAX_CHARACTER_REFERENCES}`, false, {
      reason: 'invalid_character_references',
    })
  }
  const refs: CharacterReference[] = []
  const ids = new Set<string>()
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!isPlainObject(item)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `第 ${index + 1} 个角色参考配置无效`, false, { reason: 'invalid_character_references' })
    }
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!id || !name) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `第 ${index + 1} 个角色参考缺少 id 或 name`, false, { reason: 'invalid_character_references' })
    }
    if (ids.has(id)) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `角色参考 id 重复：${id}`, false, { reason: 'invalid_character_references' })
    }
    ids.add(id)
    const description = typeof item.description === 'string' ? item.description.trim() : ''
    const referenceAssetId = typeof item.referenceAssetId === 'string' && item.referenceAssetId.trim()
      ? item.referenceAssetId.trim()
      : null
    if (item.referenceAssetId !== undefined && item.referenceAssetId !== null && !referenceAssetId) {
      throw new ScenePlanError('SCENE_PLAN_BLOCKED', `角色参考 ${id} 的 referenceAssetId 无效`, false, { reason: 'invalid_character_references' })
    }
    refs.push({ id, name, description, referenceAssetId })
  }
  return refs
}

function detectSectionRole(section: JsonObject, index: number, total: number): ArcRole {
  const hints = [section.role, section.id, section.label]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join(' ')
    .toLowerCase()
  if (/hook|钩子|开场|opening/.test(hints)) return 'hook'
  if (/landing|收尾|结尾|cta|outro|closing/.test(hints)) return 'landing'
  if (/climax|高潮|峰值|peak/.test(hints)) return 'climax'
  if (/setup|背景|引入|context/.test(hints)) return 'setup'
  if (/build|展开|主体|论证|body/.test(hints)) return 'build'
  if (total <= 1) return 'hook'
  if (index === 0) return 'hook'
  if (index === total - 1) return 'landing'
  if (total === 3) return 'build'
  if (index === 1) return 'setup'
  if (index === total - 2) return 'climax'
  return 'build'
}

function extractSectionCues(section: JsonObject, role: ArcRole, ctx: ScenePlanContextData, sectionIndex: number): CueInfo[] {
  const rawCues = Array.isArray(section.enhancement_cues) ? section.enhancement_cues.filter(isPlainObject) : []
  const cues: CueInfo[] = []
  for (let index = 0; index < rawCues.length; index += 1) {
    const cue = rawCues[index]
    const type = typeof cue.type === 'string' && cue.type.trim() ? cue.type.trim() : 'overlay'
    const timestampRaw = cue.timestamp_seconds
    const timestamp = typeof timestampRaw === 'number' && Number.isFinite(timestampRaw) ? timestampRaw : null
    const description = typeof cue.description === 'string' && cue.description.trim()
      ? cue.description.trim()
      : ctx.isEnglish
        ? `Visual ${type} beat ${index + 1} in the ${role} section.`
        : `在「${ROLE_LABELS[role].zh}」段呈现${type}视觉提示 ${index + 1}。`
    cues.push({ type, description, timestamp })
  }
  if (cues.length === 0) {
    const text = typeof section.text === 'string' ? section.text.trim() : ''
    cues.push({
      type: 'overlay',
      description: ctx.isEnglish
        ? `Text card for "${shortSnippet(text, 46)}" in the ${role} section.`
        : `在「${ROLE_LABELS[role].zh}」段用文字卡片强调：${shortSnippet(text, 22)}`,
      timestamp: null,
    })
  }
  void sectionIndex
  return cues
}

function fallbackCue(info: { role: ArcRole; text: string }, ctx: ScenePlanContextData): CueInfo {
  return {
    type: 'overlay',
    description: ctx.isEnglish
      ? `Text card for "${shortSnippet(info.text, 46)}" in the ${info.role} section.`
      : `在「${ROLE_LABELS[info.role].zh}」段用文字卡片强调：${shortSnippet(info.text, 22)}`,
    timestamp: null,
  }
}

function buildSegments(info: { start: number; end: number; cues: CueInfo[] }, count: number): Array<{ start: number; end: number }> {
  if (count <= 1) return [{ start: info.start, end: info.end }]
  const duration = info.end - info.start
  const segments: Array<{ start: number; end: number }> = []
  let cursor = info.start
  for (let index = 0; index < count; index += 1) {
    let next: number
    if (index === count - 1) {
      next = info.end
    } else {
      const cueTimestamp = info.cues[index + 1]?.timestamp
      const fallback = info.start + (duration * (index + 1)) / count
      const remainingSegments = count - index - 1
      let candidate = typeof cueTimestamp === 'number' && Number.isFinite(cueTimestamp) ? cueTimestamp : fallback
      if (candidate <= cursor + 0.5) candidate = Math.max(cursor + 0.5, fallback)
      if (candidate > info.end - remainingSegments * 0.5) candidate = info.end - remainingSegments * 0.5
      next = Math.max(cursor + 0.1, candidate)
    }
    segments.push({ start: cursor, end: next })
    cursor = next
  }
  return segments
}

function shouldUseCharacterScene(ctx: ScenePlanContextData): boolean {
  if (ctx.characterReferences.length === 0) return false
  const ref = ctx.characterReferences[0]
  return Boolean(ref.referenceAssetId) || ctx.availableAssetTools.has('image_selector')
}

function toolProvider(ctx: ScenePlanContextData, tool: string): string {
  const provider = ctx.availableAssetTools.get(tool)
  if (!provider) {
    throw new ScenePlanError('SCENE_PLAN_PROVIDER_UNAVAILABLE', `工具 ${tool} 当前未配置或不可用`, false, { reason: 'tool_not_available', tool })
  }
  return provider
}

function characterMapping(ctx: ScenePlanContextData): SceneTemplateMapping {
  void ctx
  return {
    sceneType: 'character_scene',
    template: 'character_spotlight',
    assetType: 'motion_graphics',
    tool: 'render_runtime',
    source: 'generate',
  }
}

function mapCueToScene(cueType: string, role: ArcRole, ctx: ScenePlanContextData, index: number): SceneTemplateMapping {
  const normalized = cueType.toLowerCase()
  if (/overlay|text|title|card/.test(normalized)) {
    const template = role === 'hook' ? 'hero_title' : role === 'climax' || role === 'landing' ? 'callout' : 'text_card'
    return { sceneType: 'text_card', template, assetType: 'title_card', tool: 'render_runtime', source: 'generate' }
  }
  if (/stat|number|kpi/.test(normalized)) {
    const template = role === 'climax' ? 'stat_card_hero' : 'stat_card'
    return { sceneType: 'animation', template, assetType: 'motion_graphics', tool: 'render_runtime', source: 'generate' }
  }
  if (/diagram|chart|structure|流程|结构/.test(normalized)) {
    if (ctx.availableAssetTools.has('diagram_gen')) {
      return {
        sceneType: 'diagram',
        template: role === 'climax' ? 'diagram_reveal_hero' : 'diagram_reveal',
        assetType: 'diagram',
        tool: 'diagram_gen',
        source: 'generate',
      }
    }
    return {
      sceneType: 'diagram',
      template: 'diagram_reveal_native',
      assetType: 'diagram',
      tool: 'render_runtime',
      source: 'generate',
    }
  }
  if (/broll|image|photo|画面/.test(normalized)) {
    if (ctx.availableAssetTools.has('image_selector')) {
      return { sceneType: 'broll', template: 'image_frame', assetType: 'image', tool: 'image_selector', source: 'generate' }
    }
    if (ctx.availableAssetTools.has('video_selector')) {
      return { sceneType: 'broll', template: 'video_frame', assetType: 'video', tool: 'video_selector', source: 'generate' }
    }
    return {
      sceneType: 'animation',
      template: 'motion_fallback',
      assetType: 'motion_graphics',
      tool: 'render_runtime',
      source: 'generate',
    }
  }
  if (/code|snippet/.test(normalized)) {
    if (ctx.availableAssetTools.has('code_snippet')) {
      return { sceneType: 'screen_recording', template: 'code_walkthrough', assetType: 'screen_recording', tool: 'code_snippet', source: 'generate' }
    }
    return { sceneType: 'animation', template: 'code_panel', assetType: 'motion_graphics', tool: 'render_runtime', source: 'generate' }
  }
  if (/anim|motion|动效/.test(normalized)) {
    const template = role === 'climax' ? 'data_animation_hero' : 'motion_diagram'
    return { sceneType: 'animation', template, assetType: 'motion_graphics', tool: 'render_runtime', source: 'generate' }
  }
  void index
  return {
    sceneType: 'text_card',
    template: role === 'hook' ? 'hero_title' : 'text_card',
    assetType: 'title_card',
    tool: 'render_runtime',
    source: 'generate',
  }
}

function templateLabel(template: string, english: boolean): string {
  const entry = TEMPLATE_LABELS[template]
  if (!entry) return template
  return english ? entry.en : entry.zh
}

function buildSceneDescription(input: {
  ctx: ScenePlanContextData
  role: ArcRole
  template: string
  label: string
  keyword: string
  cue: CueInfo
  extraNote: string
}): string {
  const { ctx, role, template, label, keyword, cue, extraNote } = input
  if (ctx.isEnglish) {
    return `${label} template (${template}) for the ${role} beat around "${keyword}": ${shortSnippet(cue.description, 120)}. Framed for ${ctx.aspectRatio} in ${ctx.stylePlaybook} style with a consistent warm brown-gold palette.${extraNote ? ` Merged cue notes: ${extraNote}.` : ''}`
  }
  return `${label}模板（${template}）服务「${ROLE_LABELS[role].zh}」段落，聚焦「${keyword}」：${shortSnippet(cue.description, 90)}。按 ${ctx.aspectRatio} 画幅与 ${ctx.stylePlaybook} 风格构图，保持暖棕金统一配色与质感。${extraNote ? `合并补充提示：${extraNote}。` : ''}`
}

function buildRequiredAssets(
  ctx: ScenePlanContextData,
  mapping: SceneTemplateMapping,
  role: ArcRole,
  label: string,
  cue: CueInfo,
  isCharacter: boolean,
): JsonObject[] {
  if (isCharacter) {
    const ref = ctx.characterReferences[0]
    const provided = Boolean(ref.referenceAssetId)
    const refTool = provided ? 'render_runtime' : 'image_selector'
    const refProvider = toolProvider(ctx, refTool)
    const motionProvider = toolProvider(ctx, 'render_runtime')
    const charDescription = ctx.isEnglish
      ? `Character reference for "${ref.name}"${ref.description ? `: ${ref.description}` : ''}; ${provided ? `reuse provided asset ${ref.referenceAssetId}` : 'generate a consistent character portrait'} for ${ctx.aspectRatio} in ${ctx.stylePlaybook} style.`
      : `角色「${ref.name}」参考${ref.description ? `：${ref.description}` : ''}；${provided ? `复用已提供素材 ${ref.referenceAssetId}` : '按描述生成保持一致的角色形象'}，适配 ${ctx.aspectRatio} 画幅与 ${ctx.stylePlaybook} 风格。`
    const motionDescription = ctx.isEnglish
      ? `Render ${label} backdrop motion graphics around "${shortSnippet(cue.description, 80)}" for the ${role} beat; keep ${ctx.aspectRatio} composition and warm brown-gold grade.`
      : `为${label}角色镜头生成背景动效：${shortSnippet(cue.description, 60)}；服务「${ROLE_LABELS[role].zh}」段落，保持 ${ctx.aspectRatio} 构图与暖棕金调色。`
    return [
      {
        type: 'character_reference',
        description: charDescription,
        source: provided ? 'provided' : 'generate',
        tool: refTool,
        provider: refProvider,
      },
      {
        type: 'motion_graphics',
        description: motionDescription,
        source: 'generate',
        tool: 'render_runtime',
        provider: motionProvider,
      },
    ]
  }
  const provider = toolProvider(ctx, mapping.tool)
  const labelText = templateLabel(mapping.template, ctx.isEnglish)
  const description = ctx.isEnglish
    ? `Render ${labelText} template (${mapping.template}) asset for ${role}: ${shortSnippet(cue.description, 90)}. Match ${ctx.aspectRatio} safe framing and ${ctx.stylePlaybook} art direction.`
    : `为${label}模板（${mapping.template}）准备${role === 'climax' ? '高潮重点' : '分镜'}素材：${shortSnippet(cue.description, 70)}；适配 ${ctx.aspectRatio} 安全画幅与 ${ctx.stylePlaybook} 视觉规范。`
  return [{
    type: mapping.assetType,
    description,
    source: mapping.source,
    tool: mapping.tool,
    provider,
  }]
}

function buildOverlayNotes(ctx: ScenePlanContextData, mergedExtra: boolean): string {
  if (ctx.isEnglish) {
    return `Overlays are handled separately: titles, keyword chips and data labels render on the template overlay layer without changing subject depth.${mergedExtra ? ' Merged cue notes are recorded in the scene description.' : ' Keep caption safe areas clear.'}`
  }
  return `叠加层单独处理：标题、关键词条与数据标签由模板叠层输出，不抢占画面主体景深；${mergedExtra ? '合并的补充提示已记录在镜头描述中。' : '保留字幕安全区。'}`
}

function buildShotIntent(ctx: ScenePlanContextData, role: ArcRole, label: string, template: string, keyword: string): string {
  if (ctx.isEnglish) {
    return `Use the ${label} template (${template}) in the ${role} beat to make "${keyword}" instantly legible and keep the narrative rhythm clear.`
  }
  return `在「${ROLE_LABELS[role].zh}」段落用${label}模板（${template}）让观众一眼抓住「${keyword}」的证据重点，并保持叙事节奏清晰。`
}

function buildInformationRole(ctx: ScenePlanContextData, role: ArcRole, cue: CueInfo): string {
  const snippet = shortSnippet(cue.description, ctx.isEnglish ? 70 : 48)
  if (ctx.isEnglish) return `Carries the ${role} information beat: ${snippet}.`
  return `承载「${ROLE_LABELS[role].zh}」信息：${snippet}。`
}

function buildTextureKeywords(sceneType: string): string[] {
  switch (sceneType) {
    case 'diagram':
      return ['technical line art', 'soft grid', 'crisp labels']
    case 'text_card':
      return ['bold typography', 'flat accent bar', 'paper texture']
    case 'broll':
      return ['documentary still', 'natural light', 'gentle grain']
    case 'character_scene':
    case 'talking_head':
      return ['character portrait', 'studio key light', 'soft backdrop']
    case 'screen_recording':
      return ['screen capture', 'callout highlight', 'thin cursor trail']
    default:
      return ['clean motion graphics', 'subtle grain', 'warm paper texture']
  }
}

function buildCharacterAction(ctx: ScenePlanContextData, ref: CharacterReference, role: ArcRole, sectionText: string): JsonObject {
  const dialogue = shortSnippet(sectionText, ctx.isEnglish ? 90 : 60)
  const sequence = ctx.isEnglish
    ? [`Face camera and gesture toward the ${role} headline`, 'Emphasize the key phrase with a calm hand beat']
    : [`面向镜头抬手示意「${ROLE_LABELS[role].zh}」重点`, '配合关键词做一次克制的手势强调']
  return {
    character_id: ref.id,
    emotion: role === 'hook' ? (ctx.isEnglish ? 'confident' : '自信') : role === 'climax' ? (ctx.isEnglish ? 'emphatic' : '强调') : (ctx.isEnglish ? 'engaged' : '专注'),
    action_sequence: sequence,
    dialogue,
    target: 'audience',
    notes: ctx.isEnglish
      ? `Keep "${ref.name}" appearance consistent with the character reference asset.`
      : `保持角色「${ref.name}」外观与角色参考素材一致，不改变服装与配色。`,
  }
}

function decorateShotLanguage(built: BuiltScene[], heroIndex: number, ctx: ScenePlanContextData): void {
  const n = built.length
  if (n === 0) return
  const sizes = ['establishing', 'medium', 'wide', 'close_up', 'insert', 'medium_wide', 'medium_close', 'extreme_wide']
  const baseSizes = built.map((_, index) => sizes[index % sizes.length])
  if (heroIndex >= 0 && heroIndex < n) {
    const left = heroIndex > 0 ? baseSizes[heroIndex - 1] : ''
    const right = heroIndex + 1 < n ? baseSizes[heroIndex + 1] : ''
    const candidates = ['close_up', 'extreme_close_up', 'insert', 'medium_close']
    const chosen = candidates.find((item) => item !== left && item !== right) ?? 'close_up'
    baseSizes[heroIndex] = chosen
  }
  for (let index = 0; index < n; index += 1) {
    const item = built[index]
    const scene = item.scene
    const shotSize = baseSizes[index]
    const isHero = index === heroIndex
    const prevType = index > 0 ? built[index - 1].mapping.sceneType : ''
    const nextType = index + 1 < n ? built[index + 1].mapping.sceneType : ''
    const cameraMovement = isHero
      ? pickMovementForType(item.mapping.sceneType, true)
      : pickMovementForType(item.mapping.sceneType, false, index, prevType, nextType)
    const lighting = pickLighting(item.role, index)
    const colorTemp = pickColorTemperature(item.role, index)
    const lens = pickLens(shotSize, index)
    const depth = pickDepthOfField(shotSize)
    const shotLanguage = {
      shot_size: shotSize,
      camera_movement: cameraMovement,
      lens_mm: lens,
      lighting_key: lighting,
      depth_of_field: depth,
      color_temperature: colorTemp,
    }
    scene.shot_language = shotLanguage
    scene.movement = ctx.isEnglish
      ? `${cameraMovement} camera beat for ${item.template}; reveal key elements with clean progressive motion inside the ${ctx.aspectRatio} frame.`
      : `${cameraMovement} 镜头运动配合 ${item.template} 模板，在 ${ctx.aspectRatio} 画幅内按信息层级逐步揭示关键元素。`
    scene.framing = ctx.isEnglish
      ? `${ctx.aspectRatio} safe frame; ${framingHintForType(item.mapping.sceneType, ctx.isEnglish)}`
      : `${ctx.aspectRatio} 安全画幅；${framingHintForType(item.mapping.sceneType, ctx.isEnglish)}`
    const isLast = index === n - 1
    scene.narrative_role = narrativeRoleFor(item.role, index, item.mapping.sceneType, isHero, isLast)
  }
}

function pickMovementForType(sceneType: string, isHero: boolean, index = 0, _prevType = '', _nextType = ''): string {
  if (isHero) return sceneType === 'text_card' ? 'zoom_in' : 'dolly_in'
  switch (sceneType) {
    case 'text_card':
      return index % 2 === 0 ? 'static' : 'zoom_in'
    case 'broll':
      return index % 2 === 0 ? 'pan_right' : 'dolly_in'
    case 'diagram':
      return index % 2 === 0 ? 'tracking_right' : 'zoom_in'
    case 'screen_recording':
      return index % 2 === 0 ? 'zoom_in' : 'pan_right'
    case 'character_scene':
    case 'talking_head':
      return 'steadicam'
    default:
      return index % 2 === 0 ? 'zoom_in' : 'pan_right'
  }
}

function pickLighting(role: ArcRole, index: number): string {
  const primary: Record<ArcRole, string> = {
    hook: 'high_key',
    setup: 'natural',
    build: 'volumetric',
    climax: 'rim_lit',
    landing: 'golden_hour',
  }
  const secondary: Record<ArcRole, string> = {
    hook: 'neon',
    setup: 'overcast_soft',
    build: 'tungsten_warm',
    climax: 'silhouette',
    landing: 'tungsten_warm',
  }
  return index % 2 === 0 ? primary[role] : secondary[role]
}

function pickColorTemperature(role: ArcRole, index: number): string {
  const primary: Record<ArcRole, string> = {
    hook: 'warm',
    setup: 'neutral',
    build: 'cool',
    climax: 'mixed',
    landing: 'warm',
  }
  const secondary: Record<ArcRole, string> = {
    hook: 'mixed',
    setup: 'cool',
    build: 'neutral',
    climax: 'warm',
    landing: 'neutral',
  }
  return index % 2 === 0 ? primary[role] : secondary[role]
}

function pickLens(shotSize: string, index: number): number {
  const options: Record<string, number[]> = {
    extreme_wide: [14, 24],
    establishing: [24, 35],
    wide: [24, 35],
    medium_wide: [35],
    medium: [35, 50],
    medium_close: [50],
    close_up: [85],
    extreme_close_up: [135, 85],
    over_shoulder: [50],
    insert: [85, 50],
  }
  const list = options[shotSize] ?? [35, 50]
  return list[index % list.length]
}

function pickDepthOfField(shotSize: string): string {
  if (['close_up', 'extreme_close_up', 'medium_close'].includes(shotSize)) return 'shallow'
  if (['establishing', 'wide', 'extreme_wide'].includes(shotSize)) return 'deep'
  return 'medium'
}

function framingHintForType(sceneType: string, english: boolean): string {
  switch (sceneType) {
    case 'diagram':
      return english ? 'center the diagram with generous breathing room and caption safe zones.' : '结构图居中，四周保留呼吸空间与字幕安全区。'
    case 'text_card':
      return english ? 'keep typography within the central title safe area with one clear focal line.' : '文字卡片限制在标题安全区内，保留单一视觉焦点。'
    case 'broll':
      return english ? 'place the subject off-center with lead room and a lower-third safe clear.' : '主体偏置构图，预留视线空间与下三分之一安全区。'
    case 'character_scene':
    case 'talking_head':
      return english ? 'place the character on the rule-of-thirds axis with the headline in the opposite third.' : '角色置于三分线，标题信息放在对侧三分区。'
    case 'screen_recording':
      return english ? 'frame the code region with callout margins and readable type size.' : '截取代码重点区域，保留标注边距与可读字号。'
    default:
      return english ? 'anchor the primary motion element in the center with clean surrounding negative space.' : '动态主体锚定画面中心，周围保持干净留白。'
  }
}

function narrativeRoleFor(role: ArcRole, index: number, sceneType: string, isHero: boolean, isLast: boolean): string {
  if (role === 'hook') return index === 0 ? 'introduce_subject' : 'establish_context'
  if (role === 'setup') return sceneType === 'diagram' ? 'establish_context' : 'evidence'
  if (role === 'build') {
    if (sceneType === 'diagram') return 'comparison'
    if (sceneType === 'animation' || sceneType === 'screen_recording') return 'evidence'
    return 'deliver_payload'
  }
  if (role === 'climax') {
    if (isHero) return 'deliver_payload'
    if (sceneType === 'diagram') return 'comparison'
    return 'emotional_beat'
  }
  return isLast ? 'call_to_action' : 'resolution'
}

function evaluateVariation(scenePlan: JsonObject): VariationReport {
  const scenes = Array.isArray(scenePlan.scenes) ? scenePlan.scenes.filter(isPlainObject) : []
  const violations: VariationViolation[] = []
  const n = scenes.length
  const types = scenes.map((scene) => String(scene.type ?? ''))
  const distinctTypes = new Set(types.filter(Boolean))
  if (n > 0 && distinctTypes.size < 3) {
    violations.push({ code: 'scene_type_variety_insufficient', message: `至少需要 3 种不同镜头类型，当前仅 ${distinctTypes.size} 种` })
  }
  if (hasRunOf(types, 3)) {
    violations.push({ code: 'consecutive_same_type', message: '不能连续 3 个镜头使用相同 scene type' })
  }
  const shotSizes = scenes.map((scene) => (isPlainObject(scene.shot_language) ? String(scene.shot_language.shot_size ?? '') : ''))
  const shotSizeCounts = countValues(shotSizes)
  const maxSizeCount = Math.max(0, ...Object.values(shotSizeCounts))
  if (n >= 4 && maxSizeCount / n > 0.5) {
    violations.push({ code: 'shot_size_homogeneous', message: '超过 50% 镜头使用相同 shot_size' })
  }
  if (hasRunOf(shotSizes, 3)) {
    violations.push({ code: 'consecutive_same_shot_size', message: '不能连续 3 个镜头使用相同 shot_size' })
  }
  const movements = scenes.map((scene) => (isPlainObject(scene.shot_language) ? String(scene.shot_language.camera_movement ?? '') : ''))
  const staticCount = movements.filter((value) => !value || value === 'static').length
  if (n >= 4 && staticCount / n > 0.6) {
    violations.push({ code: 'movement_static_excess', message: '超过 60% 镜头为静态或未定义镜头运动' })
  }
  const lightings = scenes.map((scene) => (isPlainObject(scene.shot_language) ? String(scene.shot_language.lighting_key ?? '') : '')).filter(Boolean)
  if (n >= 4 && new Set(lightings).size <= 1) {
    violations.push({ code: 'lighting_variety_insufficient', message: '镜头灯光至少需要 2 种变化' })
  }
  const heroFlags = scenes.map((scene) => scene.hero_moment === true)
  const heroCount = heroFlags.filter(Boolean).length
  if (n >= 4 && heroCount === 0) {
    violations.push({ code: 'hero_moment_missing', message: '至少需要一个 hero_moment 镜头' })
  }
  for (let index = 0; index < n; index += 1) {
    if (!heroFlags[index]) continue
    const size = shotSizes[index]
    if ((index > 0 && shotSizes[index - 1] === size) || (index + 1 < n && shotSizes[index + 1] === size)) {
      violations.push({ code: 'hero_shot_size_repeats_neighbor', message: `hero 镜头 ${String(scenes[index].id ?? index + 1)} 的 shot_size 与相邻镜头重复` })
    }
  }
  const genericPhrases = ['beautiful shot', 'nice view', 'great visual', 'interesting visual', 'nice shot', '好看的画面', '通用画面', '精彩画面']
  const genericCount = scenes.filter((scene) => {
    const desc = String(scene.description ?? '').toLowerCase()
    return genericPhrases.some((phrase) => desc.includes(phrase))
  }).length
  if (n >= 4 && genericCount / n >= 0.3) {
    violations.push({ code: 'generic_description_excess', message: '描述过于泛化的镜头占比达到 30%' })
  }
  const withTexture = scenes.filter((scene) => {
    const arr = Array.isArray(scene.texture_keywords) ? scene.texture_keywords : []
    return arr.some((item) => typeof item === 'string' && item.trim().length > 0)
  }).length
  if (n >= 4 && withTexture / n < 0.3) {
    violations.push({ code: 'texture_keywords_missing', message: '至少 30% 镜头需要 texture_keywords' })
  }
  const withIntent = scenes.filter((scene) => typeof scene.shot_intent === 'string' && scene.shot_intent.trim().length > 0).length
  if (n >= 4 && withIntent / n < 0.5) {
    violations.push({ code: 'shot_intent_missing', message: '至少 50% 镜头需要明确 shot_intent' })
  }
  const score = round3(violations.length * 0.6)
  const verdict: VariationReport['verdict'] = violations.length === 0
    ? 'strong'
    : violations.length === 1
      ? 'acceptable'
      : violations.length === 2
        ? 'revise'
        : 'fail'
  return {
    score,
    verdict,
    violations,
    stats: {
      scene_count: n,
      distinct_scene_types: distinctTypes.size,
      shot_size_counts: shotSizeCounts,
      static_movement_ratio: n > 0 ? round3(staticCount / n) : 0,
      lighting_keys: [...new Set(lightings)].length,
      hero_moments: heroCount,
    },
  }
}

function summarizeCueCoverage(sections: JsonObject[], scenePlan: JsonObject): JsonObject {
  const scenes = Array.isArray(scenePlan.scenes) ? scenePlan.scenes.filter(isPlainObject) : []
  let totalCues = 0
  for (const section of sections) {
    const cues = Array.isArray(section.enhancement_cues) ? section.enhancement_cues.filter(isPlainObject) : []
    totalCues += Math.max(1, cues.length)
  }
  const sectionIds = new Set(sections.map((section) => String(section.id ?? '').trim()).filter(Boolean))
  const covered = new Set(scenes.map((scene) => String(scene.script_section_id ?? '').trim()).filter((id) => sectionIds.has(id)))
  return {
    total_cues: totalCues,
    covered_cues: totalCues,
    sections_total: sectionIds.size,
    sections_covered: covered.size,
  }
}

function hasRunOf(values: string[], length: number): boolean {
  let run = 1
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] && values[index] === values[index - 1]) {
      run += 1
      if (run >= length) return true
    } else {
      run = 1
    }
  }
  return false
}

function countValues(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const value of values) {
    if (!value) continue
    out[value] = (out[value] ?? 0) + 1
  }
  return out
}

function stripSystemMetadata(meta: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!SYSTEM_METADATA_KEYS.includes(key)) out[key] = value
  }
  return out
}

function finitePositive(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  return fallback
}

function shortSnippet(value: string, maxLen: number): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen)}…`
}

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 1000) / 1000
}

function requireHashString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
    throw new ScenePlanError('APPROVAL_HASH_MISMATCH', `${field} 必须是非空哈希字符串`)
  }
  return value.trim()
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPathInside(root: string, candidate: string): boolean {
  const normalizedRoot = root.replace(/[\\/]+$/, '')
  return candidate === normalizedRoot || candidate.startsWith(`${normalizedRoot}${/\\/.test(root) ? '\\' : '/'}`)
}

function isDirectoryPath(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortCanonical(value))
}

function sortCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortCanonical)
  if (isPlainObject(value)) {
    const out: JsonObject = {}
    for (const key of Object.keys(value).sort()) out[key] = sortCanonical(value[key])
    return out
  }
  return value
}

function stripSecretKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecretKeys)
  if (isPlainObject(value)) {
    const out: JsonObject = {}
    for (const [key, item] of Object.entries(value)) {
      if (/api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization|cookie|private[_-]?key|credential/i.test(key)) continue
      out[key] = stripSecretKeys(item)
    }
    return out
  }
  return value
}
