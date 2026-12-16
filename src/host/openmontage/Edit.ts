import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import { AssetError, type AssetArtifactBundle, type AssetService } from './Asset'
import { PipelineServiceError, validateJsonSchema, type PipelineCapabilitySnapshot, type PipelineManifestView, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ProposalError, type ApprovedProposalContext, type ProposalService } from './Proposal'
import { ScriptError, type ScriptService } from './Script'
import { ScenePlanError, type ScenePlanService } from './ScenePlan'
import { normalizeScriptTtsLanguage } from './ScriptTts'
import type {
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type RenderRuntimeName = 'remotion' | 'hyperframes' | 'ffmpeg'

const STAGE_KEY = 'edit'
const ARTIFACT_TYPE = 'edit_decisions'
const EDIT_DECISIONS_SCHEMA_RELATIVE = 'schemas/artifacts/edit_decisions.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024
const MAX_MEDIA_BYTES = 256 * 1024 * 1024
const MUSIC_VOLUME = 0.12
const MUSIC_FADE_IN_SECONDS = 0.5
const MUSIC_FADE_OUT_SECONDS = 0.75
const TRANSITION_SECONDS = 0.25
const MIX_SAMPLE_RATE = 48000
const MIX_CHANNELS = 2
const SUBTITLE_MAX_UNITS = 18
const BACKGROUND_COLOR = '#1A120B'
const RENDERER_FAMILIES = [
  'explainer-data',
  'explainer-teacher',
  'cinematic-trailer',
  'documentary-montage',
  'product-reveal',
  'screen-demo',
  'presenter',
  'animation-first',
]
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
  'reviewedEditDecisionsRevision',
  'editDecisionsRevision',
  'approvedArtifactHash',
  'artifactHash',
  'inputHash',
  'schemaHashes',
  'renderRuntime',
  'rendererSelection',
  'targetDurationSeconds',
  'target_duration_seconds',
  'proposal_render_runtime',
  'delivery_promise',
  'aspectRatio',
  'fps',
  'language',
  'assetManifestArtifactId',
  'assetManifestArtifactRevision',
  'assetManifestArtifactHash',
  'assetManifestInputHash',
  'assetManifestReviewedArtifactHash',
  'assetManifestApprovalId',
  'scenePlanArtifactId',
  'scenePlanArtifactRevision',
  'scenePlanArtifactRelativePath',
  'scenePlanArtifactSha256',
  'scenePlanInputHash',
  'scenePlanReviewedArtifactHash',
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
  'timeline',
  'subtitles',
  'audioMix',
  'mediaProbes',
  'runtimeCards',
  'narrationSegments',
  'cutCount',
  'musicStatus',
  'musicAssetId',
  'editTools',
]

export type EditErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'EDIT_STAGE_UNAVAILABLE'
  | 'EDIT_SCHEMA_UNAVAILABLE'
  | 'EDIT_SCHEMA_INVALID'
  | 'EDIT_BLOCKED'
  | 'EDIT_QUALITY_INSUFFICIENT'
  | 'EDIT_UNKNOWN_REFERENCE'
  | 'EDIT_SUBTITLE_OUT_OF_BOUNDS'
  | 'EDIT_SUBTITLE_INVALID'
  | 'EDIT_RUNTIME_MISMATCH'
  | 'EDIT_RESOLUTION_MISMATCH'
  | 'EDIT_MEDIA_DURATION_MISMATCH'
  | 'EDIT_AUDIO_MISSING'
  | 'EDIT_MEDIA_MISSING'
  | 'EDIT_MEDIA_INVALID'
  | 'EDIT_PROBE_FAILED'
  | 'EDIT_MIX_FAILED'
  | 'EDIT_APPROVAL_INVALID'
  | 'EDIT_APPROVAL_REQUIRED'
  | 'EDIT_ARTIFACT_NOT_FOUND'
  | 'EDIT_ARTIFACT_INVALID'
  | 'EDIT_ARTIFACT_WRITE_FAILED'
  | 'EDIT_WORKSPACE_UNAVAILABLE'
  | 'EDIT_SERVICE_UNAVAILABLE'
  | 'EDIT_STALE'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'INVALID_STATE'

export class EditError extends Error {
  constructor(
    readonly code: EditErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'EditError'
  }
}

export interface EditServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  proposal: ProposalService
  script: ScriptService
  scenePlan: ScenePlanService
  assetService: AssetService
  ffprobePath?: string
  ffmpegPath?: string
  now?: () => Date
}

export interface EditArtifactBundle {
  artifact: VideoArtifactRecord
  editDecisions: JsonObject
  editDecisionsRevision: number
  artifactHash: string
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected'
  timeline: JsonObject
  subtitles: JsonObject
  audioMix: JsonObject
  runtimeCards: JsonObject[]
  cutCount: number
  narrationSegmentCount: number
  musicUsed: boolean
  renderRuntime: RenderRuntimeName
  networkUsed: false
  paidCalls: boolean
}

export interface EditGenerateResult extends EditArtifactBundle {
  approvalRequired: boolean
}

export interface EditApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  editDecisions: JsonObject
  editDecisionsRevision: number
  artifactHash: string
  budgetHash: string
  inputHash: string
}

export interface EditFinalizeResult {
  approval: VideoApprovalRecord
  artifact: VideoArtifactRecord
  editDecisions: JsonObject
  editDecisionsRevision: number
  reviewedArtifactHash: string
  approvedArtifactHash: string
  networkUsed: false
  paidCalls: false
}

export interface EditApprovalInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

export interface EditRejectInput extends EditApprovalInput {}

interface LoadedSchema {
  schema: JsonObject
  sha256: string
}

interface ProjectDirInfo {
  projectRoot: string
  artifactsReal: string
}

interface WrittenEditFile {
  revision: number
  relativePath: string
  content: string
  sha256: string
  sizeBytes: number
  targetPath: string
}

interface MediaProbe {
  path: string
  durationSeconds?: number
  width?: number
  height?: number
  hasAudio: boolean
  hasVideo: boolean
  sampleRate?: number
  channels?: number
}

interface EditAssetContext {
  asset: JsonObject
  meta: JsonObject
  assets: JsonObject[]
  assetById: Map<string, JsonObject>
  assetHashById: Record<string, JsonObject>
  narrationBySection: Map<string, JsonObject>
  musicAsset: JsonObject | null
}

interface EditContextData {
  project: VideoProjectRecord
  view: PipelineManifestView
  stage: PipelineManifestView['stages'][number]
  schema: LoadedSchema
  assetBundle: AssetArtifactBundle
  asset: EditAssetContext
  approvedProposal: ApprovedProposalContext
  scriptArtifact: VideoArtifactRecord
  script: JsonObject
  scriptMeta: JsonObject
  scriptSections: JsonObject[]
  scenePlanArtifact: VideoArtifactRecord
  scenePlan: JsonObject
  scenePlanMeta: JsonObject
  scenes: JsonObject[]
  targetDurationSeconds: number
  aspectRatio: string
  fps: number
  language: string
  renderRuntime: RenderRuntimeName
  capabilities: PipelineCapabilitySnapshot
  approvalRequired: boolean
  inputHash: string
}

interface SectionTiming {
  sectionId: string
  label: string
  assetId: string
  assetPath: string
  text: string
  startMs: number
  endMs: number
  durationMs: number
  narrationStartMs: number
  narrationEndMs: number
  pauseBeforeMs: number
  pauseAfterMs: number
  probe: MediaProbe
}

interface CueTiming {
  index: number
  sectionId: string
  startMs: number
  endMs: number
  startSeconds: number
  endSeconds: number
  startTime: string
  endTime: string
  text: string
}

interface SceneTiming {
  sceneId: string
  sectionId: string
  startMs: number
  endMs: number
  durationMs: number
  sourceAssetId: string | null
  sourcePath: string
  sourceKind: 'image' | 'video' | 'runtime_card'
  sourceProbe: MediaProbe
  transitionIn: string
  transitionOut: string
  transitionDuration: number
  animation?: string
}

interface RuntimeCardRecord extends JsonObject {
  sceneId: string
  path: string
  sha256: string
  sizeBytes: number
  width: number
  height: number
}

interface RuntimeCardCopy {
  label: string
  text: string
  index: number
  total: number
}

interface EditGeneratedFiles {
  artifact?: WrittenEditFile
  subtitlePath?: string
  mixPath?: string
  cardPaths: string[]
}

export class EditService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly proposal: ProposalService
  private readonly script: ScriptService
  private readonly scenePlan: ScenePlanService
  private readonly assetService: AssetService
  private readonly ffprobePath: string
  private readonly ffmpegPath: string
  private readonly now: () => Date

  constructor(options: EditServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.proposal = options.proposal
    this.script = options.script
    this.scenePlan = options.scenePlan
    this.assetService = options.assetService
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<EditGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new EditError('EDIT_BLOCKED', '视频项目已归档，不能生成剪辑决策')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new EditError('EDIT_BLOCKED', `项目状态 ${project.status} 不能生成剪辑决策`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new EditError('EDIT_BLOCKED', '项目存在活跃运行，暂不能生成剪辑决策')
    }
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new EditError('EDIT_BLOCKED', '剪辑阶段仍在执行，暂不能生成剪辑决策')
    }
    const ctx = await this.loadContext(project)
    const projectDir = await this.prepareProjectDir(projectId)
    const revision = this.pickEditRevision(projectId, projectDir, 1)
    const generatedFiles: EditGeneratedFiles = { cardPaths: [] }
    try {
      const probes = new Map<string, MediaProbe>()
      const sections = this.buildSectionTimings(ctx, projectDir, probes)
      const timeline = this.buildSceneTimeline(ctx, projectDir, revision, sections, probes, generatedFiles)
      const subtitles = this.buildSubtitles(ctx, projectDir, revision, timeline, sections, generatedFiles)
      const audioMix = this.buildAudioMix(ctx, projectDir, revision, sections, toolMixTotalSeconds(sections), generatedFiles)
      const cuts = timeline.scenes.map((scene, index) => this.buildCut(ctx, scene, index, timeline.scenes.length))
      const doc = this.buildEditDecisions(ctx, {
        revision,
        timeline,
        cuts,
        subtitles,
        audioMix,
        sections,
        probes,
        runtimeCards: timeline.runtimeCards,
      })
      this.validateEditDecisions(doc, ctx, projectDir, { verifyFiles: true, generatedFiles })
      const written = this.writeEditFile(projectDir, revision, doc)
      generatedFiles.artifact = written
      const artifactHash = computeEditArtifactHash({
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
            metadata: {
              ...(isPlainObject(doc.metadata) ? doc.metadata : {}),
              editDecisionsRevision: written.revision,
              artifactHash,
            },
          })
          this.repo.transitionStage({
            projectId,
            stageKey: STAGE_KEY,
            stageRevision,
            status: ctx.approvalRequired ? 'awaiting_approval' : 'succeeded',
            checkpointRef: written.relativePath,
            checkpointHash: artifactHash,
            errorCode: null,
          })
          const latestProject = this.requireProject(projectId)
          const updated = this.repo.updateProject(projectId, latestProject.revision, {
            status: ctx.approvalRequired ? 'awaiting_approval' : 'draft',
            currentStage: STAGE_KEY,
          })
          this.repo.appendEvent({
            projectId,
            eventType: 'edit.generated',
            payload: {
              artifactId: created.id,
              editDecisionsRevision: written.revision,
              artifactHash,
              approvalStatus: ctx.approvalRequired ? 'pending' : 'not_required',
              cutCount: cuts.length,
              narrationSegmentCount: sections.length,
              musicUsed: Boolean(ctx.asset.musicAsset),
              totalDurationSeconds: timeline.totalSeconds,
              renderRuntime: ctx.renderRuntime,
              revision: updated.revision,
              networkUsed: false,
              paidCalls: false,
            },
          })
          return created
        })
      } catch (cause) {
        this.removeWrittenFile(written)
        throw this.mapWriteError(cause)
      }
      return {
        artifact,
        editDecisions: doc,
        editDecisionsRevision: written.revision,
        artifactHash,
        approvalStatus: ctx.approvalRequired ? 'pending' : 'not_required',
        approvalRequired: ctx.approvalRequired,
        timeline: docTimelineObject(doc),
        subtitles: isPlainObject(doc.metadata) && isPlainObject(doc.metadata.subtitles) ? doc.metadata.subtitles : {},
        audioMix: isPlainObject(doc.metadata) && isPlainObject(doc.metadata.audioMix) ? doc.metadata.audioMix : {},
        runtimeCards: timeline.runtimeCards,
        cutCount: cuts.length,
        narrationSegmentCount: sections.length,
        musicUsed: Boolean(ctx.asset.musicAsset),
        renderRuntime: ctx.renderRuntime,
        networkUsed: false,
        paidCalls: false,
      }
    } catch (cause) {
      this.cleanupGeneratedFiles(projectDir, generatedFiles)
      throw cause
    }
  }

  async read(projectId: string, artifactId?: string): Promise<EditArtifactBundle> {
    const project = this.requireProject(projectId)
    const artifact = this.findEditArtifact(projectId, artifactId)
    if (!artifact) throw new EditError('EDIT_ARTIFACT_NOT_FOUND', '尚未生成剪辑决策产物')
    const editDecisions = await this.readJsonArtifact(project, artifact)
    const projectDir = await this.prepareProjectDir(projectId)
    this.verifyStoredEditFiles(projectDir, editDecisions)
    const meta = isPlainObject(editDecisions.metadata) ? editDecisions.metadata : {}
    const timeline = isPlainObject(meta.timeline) ? meta.timeline : {}
    const subtitles = isPlainObject(meta.subtitles) ? meta.subtitles : {}
    const audioMix = isPlainObject(meta.audioMix) ? meta.audioMix : {}
    const runtimeCards = Array.isArray(meta.runtimeCards) ? meta.runtimeCards.filter(isPlainObject) as JsonObject[] : []
    const cuts = Array.isArray(editDecisions.cuts) ? editDecisions.cuts.filter(isPlainObject) : []
    const narrationSegments = extractNarrationSegments(editDecisions)
    const runtimeRaw = typeof editDecisions.render_runtime === 'string' ? editDecisions.render_runtime : ''
    return {
      artifact,
      editDecisions,
      editDecisionsRevision: artifact.artifactRevision,
      artifactHash: computeEditArtifactHash(artifact),
      approvalStatus: this.resolveApprovalStatus(projectId, artifact, editDecisions),
      timeline,
      subtitles,
      audioMix,
      runtimeCards,
      cutCount: cuts.length,
      narrationSegmentCount: narrationSegments.length,
      musicUsed: Boolean(meta.musicAssetId),
      renderRuntime: isRenderRuntime(runtimeRaw) ? runtimeRaw : 'ffmpeg',
      networkUsed: false,
      paidCalls: meta.paidCalls === true,
    }
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<EditApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new EditError('EDIT_APPROVAL_INVALID', '当前阶段不是剪辑决策审批阶段')
    const project = this.requireProject(projectId)
    const stage = await this.assertEditStage(project)
    if (!stage.humanApprovalDefault) {
      throw new EditError('EDIT_APPROVAL_INVALID', '当前流水线的剪辑阶段不需要人工审批')
    }
    const latest = this.findEditArtifact(projectId)
    if (!latest) throw new EditError('EDIT_ARTIFACT_NOT_FOUND', '尚未生成可审批的剪辑决策')
    const editDecisions = await this.readJsonArtifact(project, latest)
    const projectDir = await this.prepareProjectDir(projectId)
    this.verifyStoredEditFiles(projectDir, editDecisions)
    let ctx: EditContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      if (cause instanceof EditError && (cause.code === 'EDIT_BLOCKED' || cause.code === 'EDIT_APPROVAL_REQUIRED')) {
        throw new EditError('EDIT_STALE', '项目设置、素材清单、分镜或渲染路径已变化，请重新生成剪辑决策', false, {
          originalCode: cause.code,
        })
      }
      throw cause
    }
    const meta = isPlainObject(editDecisions.metadata) ? editDecisions.metadata : {}
    if (meta.approvalStatus === 'approved') {
      throw new EditError('EDIT_APPROVAL_INVALID', '当前剪辑决策已批准，不能重复审批')
    }
    if (meta.approvalStatus !== 'pending') {
      throw new EditError('EDIT_APPROVAL_INVALID', '当前剪辑决策不处于待审批状态')
    }
    if (typeof meta.inputHash === 'string' && meta.inputHash !== ctx.inputHash) {
      throw new EditError('EDIT_STALE', '项目设置、素材清单、分镜或渲染路径已变化，请重新生成剪辑决策')
    }
    this.validateEditDecisions(editDecisions, ctx, projectDir, { verifyFiles: true })
    return {
      project,
      artifact: latest,
      editDecisions,
      editDecisionsRevision: latest.artifactRevision,
      artifactHash: computeEditArtifactHash(latest),
      budgetHash: sha256Hex(canonicalJson(project.settings.budget ?? null)),
      inputHash: ctx.inputHash,
    }
  }

  async finalizeApproval(input: EditApprovalInput): Promise<EditFinalizeResult> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new EditError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new EditError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new EditError('INVALID_STATE', '剪辑阶段不在等待审批')
    }
    const approvalId = randomUUID()
    const approvedAt = this.now().toISOString()
    const approvedDoc = deepClone(context.editDecisions)
    const oldMeta = isPlainObject(approvedDoc.metadata) ? approvedDoc.metadata : {}
    const cleaned = stripSystemMetadata(oldMeta)
    const projectDir = await this.prepareProjectDir(input.projectId)
    const nextRevision = this.pickEditRevision(input.projectId, projectDir, context.editDecisionsRevision + 1)
    const baseMeta = {
      ...cleaned,
      generationMode: 'approved-edit-decisions',
      sourceGenerationMode: typeof oldMeta.generationMode === 'string' ? oldMeta.generationMode : null,
      networkUsed: false,
      paidCalls: false,
      approvalId,
      approvedAt,
      actor: input.actor,
      reviewedArtifactHash: context.artifactHash,
      reviewedEditDecisionsRevision: context.editDecisionsRevision,
      editDecisionsRevision: nextRevision,
      inputHash: context.inputHash,
      approvalStatus: 'approved',
      ...this.carryContextMeta(oldMeta),
    }
    approvedDoc.metadata = baseMeta
    const written = this.writeEditFile(projectDir, nextRevision, approvedDoc)
    const approvedArtifactHash = computeEditArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    const metadataBase = {
      ...baseMeta,
      editDecisionsRevision: written.revision,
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
          eventType: 'edit.approved',
          payload: {
            approvalId,
            artifactId: created.id,
            editDecisionsRevision: written.revision,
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
      this.removeWrittenFile(written)
      throw this.mapWriteError(cause)
    }
    return {
      approval: result.approval,
      artifact: result.artifact,
      editDecisions: approvedDoc,
      editDecisionsRevision: written.revision,
      reviewedArtifactHash: context.artifactHash,
      approvedArtifactHash,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async rejectEditDecisions(input: EditRejectInput): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new EditError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new EditError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new EditError('INVALID_STATE', '剪辑阶段不在等待审批')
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
        eventType: 'edit.rejected',
        payload: {
          approvalId: approval.id,
          artifactId: context.artifact.id,
          editDecisionsRevision: context.editDecisionsRevision,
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
    const editIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (editIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= editIndex) return
    const latest = this.findEditArtifact(projectId)
    if (!latest) {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '进入剪辑后续阶段前必须先生成剪辑决策', false, {
        stageKey,
        reason: 'edit_artifact_missing',
      })
    }
    let editDecisions: JsonObject
    try {
      editDecisions = await this.readJsonArtifact(project, latest)
    } catch (cause) {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '剪辑决策产物不可用或已被修改，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
    const meta = isPlainObject(editDecisions.metadata) ? editDecisions.metadata : {}
    const approvalStatus = typeof meta.approvalStatus === 'string' ? meta.approvalStatus : ''
    if (approvalStatus !== 'approved' && approvalStatus !== 'not_required') {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '进入剪辑后续阶段前必须批准最新剪辑决策', false, {
        stageKey,
        reason: approvalStatus === 'rejected' ? 'rejected' : 'not_approved',
      })
    }
    if (approvalStatus === 'approved') {
      if (typeof meta.reviewedArtifactHash !== 'string') {
        throw new EditError('EDIT_APPROVAL_REQUIRED', '剪辑决策审批记录无效，审批失效', false, {
          stageKey,
          reason: 'approval_invalid',
        })
      }
      const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
      const latestApproval = approvals[0]
      if (!latestApproval || latestApproval.decision !== 'approved' || latestApproval.artifactHash !== meta.reviewedArtifactHash) {
        throw new EditError('EDIT_APPROVAL_REQUIRED', '剪辑决策审批记录无效或已被驳回，审批失效', false, {
          stageKey,
          reason: 'approval_invalid',
        })
      }
    }
    let ctx: EditContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '项目设置、素材清单、分镜或渲染路径已变化，剪辑决策失效', false, {
        stageKey,
        reason: 'input_changed',
        causeCode: cause instanceof EditError ? cause.code : undefined,
      })
    }
    if (meta.inputHash !== ctx.inputHash) {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '项目设置、素材清单、分镜或渲染路径已变化，剪辑决策失效', false, {
        stageKey,
        reason: 'input_changed',
      })
    }
    const projectDir = await this.prepareProjectDir(projectId)
    try {
      this.verifyStoredEditFiles(projectDir, editDecisions)
    } catch (cause) {
      throw new EditError('EDIT_APPROVAL_REQUIRED', '剪辑决策产物或媒体文件不可用，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new EditError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new EditError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private async assertEditStage(project: VideoProjectRecord): Promise<PipelineManifestView['stages'][number]> {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new EditError('EDIT_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，剪辑阶段不可用', false, { reason })
    }
    const stage = loaded.view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(ARTIFACT_TYPE)) {
      throw new EditError('EDIT_STAGE_UNAVAILABLE', '项目流水线不包含产出 edit_decisions 的 edit 阶段')
    }
    return stage
  }

  private loadSchema(): LoadedSchema {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectoryPath(repoDir)) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取 edit_decisions schema')
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...EDIT_DECISIONS_SCHEMA_RELATIVE.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', `缺少 edit_decisions schema 文件：${EDIT_DECISIONS_SCHEMA_RELATIVE}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', `无法读取 edit_decisions schema 文件：${EDIT_DECISIONS_SCHEMA_RELATIVE}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', '无法解析 edit_decisions schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', '读取 edit_decisions schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new EditError('EDIT_SCHEMA_UNAVAILABLE', 'edit_decisions schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
  }

  private async loadContext(project: VideoProjectRecord): Promise<EditContextData> {
    const stage = await this.assertEditStage(project)
    const view = this.pipeline.loadManifest(project.pipeline).view
    const schema = this.loadSchema()
    let assetBundle: AssetArtifactBundle
    try {
      assetBundle = await this.assetService.read(project.id)
    } catch (cause) {
      throw mapAssetReadError(cause)
    }
    try {
      await this.assetService.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof AssetError) {
        const reason = isPlainObject(cause.details) && typeof cause.details.reason === 'string'
          ? cause.details.reason
          : 'asset_manifest_blocked'
        if (reason === 'render_runtime_unavailable') {
          throw new EditError('EDIT_RUNTIME_MISMATCH', `已批准的渲染运行时当前不可用，不能生成剪辑决策`, cause.retryable, {
            reason: 'render_runtime_unavailable',
            assetCode: cause.code,
          })
        }
        if (cause.code === 'ASSET_APPROVAL_REQUIRED' && reason === 'input_changed') {
          const manifestMeta = isPlainObject(assetBundle.assetManifest.metadata) ? assetBundle.assetManifest.metadata : {}
          const runtimeRaw = typeof manifestMeta.renderRuntime === 'string' ? manifestMeta.renderRuntime : ''
          if (runtimeRaw && isRenderRuntime(runtimeRaw)) {
            try {
              const refreshed = await this.pipeline.getCapabilities({ refresh: true })
              if (!refreshed.snapshot.renderers[runtimeRaw]) {
                throw new EditError('EDIT_RUNTIME_MISMATCH', `已批准的渲染运行时 ${runtimeRaw} 当前不可用，不能生成剪辑决策`, cause.retryable, {
                  reason: 'render_runtime_unavailable',
                  renderRuntime: runtimeRaw,
                  assetCode: cause.code,
                })
              }
            } catch (inner) {
              if (inner instanceof EditError) throw inner
            }
          }
        }
        throw new EditError('EDIT_BLOCKED', `生成剪辑决策前素材清单必须已批准且有效：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: `asset_${reason}`,
          assetCode: cause.code,
        })
      }
      throw cause
    }
    if (assetBundle.approvalStatus !== 'approved') {
      throw new EditError('EDIT_BLOCKED', '生成剪辑决策前必须批准最新素材清单', false, {
        reason: 'asset_manifest_not_approved',
      })
    }
    const asset = extractAssetContext(assetBundle)
    if (!asset.meta || !isPlainObject(asset.meta)) {
      throw new EditError('EDIT_BLOCKED', '素材清单缺少元数据，无法生成剪辑决策', false, {
        reason: 'asset_metadata_missing',
      })
    }
    const assetMeta = asset.meta

    let scenePlanBundle
    try {
      await this.scenePlan.assertStageAllowed(project.id, STAGE_KEY)
      scenePlanBundle = await this.scenePlan.read(project.id)
    } catch (cause) {
      if (cause instanceof ScenePlanError) {
        throw new EditError('EDIT_BLOCKED', `生成剪辑决策前必须存在已批准且未过期的分镜计划：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'scene_plan_not_approved',
          scenePlanCode: cause.code,
        })
      }
      throw cause
    }
    const scenePlanMeta = isPlainObject(scenePlanBundle.scenePlan.metadata) ? scenePlanBundle.scenePlan.metadata : {}
    if (scenePlanBundle.approvalStatus !== 'approved' || scenePlanMeta.approvalStatus !== 'approved') {
      throw new EditError('EDIT_BLOCKED', '生成剪辑决策前必须批准最新分镜计划', false, {
        reason: 'scene_plan_not_approved',
      })
    }
    const scenes = Array.isArray(scenePlanBundle.scenePlan.scenes)
      ? scenePlanBundle.scenePlan.scenes.filter(isPlainObject)
      : []
    if (scenes.length === 0) {
      throw new EditError('EDIT_BLOCKED', '已批准分镜计划缺少有效镜头，无法生成剪辑决策', false, {
        reason: 'scene_plan_scenes_missing',
      })
    }

    let scriptBundle
    try {
      await this.script.assertStageAllowed(project.id, STAGE_KEY)
      scriptBundle = await this.script.read(project.id)
    } catch (cause) {
      if (cause instanceof ScriptError) {
        throw new EditError('EDIT_BLOCKED', `生成剪辑决策前必须存在已批准且未过期的剧本：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'script_not_approved',
          scriptCode: cause.code,
        })
      }
      throw cause
    }
    const scriptMeta = isPlainObject(scriptBundle.script.metadata) ? scriptBundle.script.metadata : {}
    if (scriptBundle.approvalStatus !== 'approved' || scriptMeta.approvalStatus !== 'approved') {
      throw new EditError('EDIT_BLOCKED', '生成剪辑决策前必须批准最新剧本', false, {
        reason: 'script_not_approved',
      })
    }
    const scriptSections = Array.isArray(scriptBundle.script.sections)
      ? scriptBundle.script.sections.filter(isPlainObject)
      : []
    if (scriptSections.length === 0) {
      throw new EditError('EDIT_BLOCKED', '已批准剧本缺少有效段落，无法生成剪辑决策', false, {
        reason: 'script_sections_missing',
      })
    }

    let approvedProposal: ApprovedProposalContext
    try {
      approvedProposal = await this.proposal.getApprovedProposal(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        throw new EditError('EDIT_BLOCKED', `无法读取已批准方案：${redactBridgeText(cause.message)}`, cause.retryable, {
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
      throw new EditError('EDIT_BLOCKED', '无法获取 OpenMontage 能力预检结果，不能检查批准渲染路径', false, {
        reason: 'capabilities_unavailable',
      })
    }
    const renderRuntime = approvedProposal.renderRuntime
    if (!capabilities.renderers[renderRuntime]) {
      throw new EditError('EDIT_RUNTIME_MISMATCH', `已批准的渲染运行时 ${renderRuntime} 当前不可用，不能生成剪辑决策`, false, {
        reason: 'render_runtime_unavailable',
        renderRuntime,
      })
    }
    if (typeof assetMeta.renderRuntime === 'string' && assetMeta.renderRuntime.trim()) {
      const assetRuntime = assetMeta.renderRuntime.trim()
      if (!isRenderRuntime(assetRuntime) || assetRuntime !== renderRuntime) {
        throw new EditError('EDIT_RUNTIME_MISMATCH', '素材清单的渲染运行时与批准方案不一致，必须使用批准渲染路径', false, {
          reason: 'render_runtime_mismatch',
          approvedRuntime: renderRuntime,
          assetRuntime,
        })
      }
    }

    const settings = isPlainObject(project.settings) ? project.settings : {}
    const targetFromAsset = Number(assetMeta.targetDurationSeconds)
    const settingDuration = Number(settings.durationSec)
    const scriptDuration = Number(scriptBundle.script.total_duration_seconds)
    const targetDurationSeconds = Number.isFinite(targetFromAsset) && targetFromAsset >= 1
      ? round3(targetFromAsset)
      : Number.isFinite(settingDuration) && settingDuration >= 1
        ? round3(settingDuration)
        : Number.isFinite(scriptDuration) && scriptDuration >= 1
          ? round3(scriptDuration)
          : 30
    const aspectRatio = typeof assetMeta.aspectRatio === 'string' && assetMeta.aspectRatio.trim()
      ? assetMeta.aspectRatio.trim()
      : typeof scenePlanMeta.aspectRatio === 'string' && scenePlanMeta.aspectRatio.trim()
        ? scenePlanMeta.aspectRatio.trim()
        : typeof settings.aspectRatio === 'string' && settings.aspectRatio.trim()
          ? settings.aspectRatio.trim()
          : '16:9'
    const sceneFps = Number(assetMeta.fps)
    const settingFps = Number(settings.fps)
    const fps = Number.isFinite(sceneFps) && sceneFps >= 1 && sceneFps <= 120
      ? sceneFps
      : Number.isFinite(settingFps) && settingFps >= 1 && settingFps <= 120
        ? settingFps
        : 30
    const languageRaw = typeof assetMeta.language === 'string' && assetMeta.language.trim()
      ? assetMeta.language
      : typeof settings.language === 'string'
        ? settings.language
        : typeof settings.scriptLanguage === 'string'
          ? settings.scriptLanguage
          : 'zh-CN'
    const language = normalizeScriptTtsLanguage(languageRaw)
    const narrationBySection = new Map<string, JsonObject>()
    for (const item of asset.assets) {
      if (item.source_tool !== 'tts_selector') continue
      const voice = isPlainObject(item.voice_performance) ? item.voice_performance : {}
      const sectionId = typeof voice.source_section_id === 'string' ? voice.source_section_id.trim() : ''
      if (!sectionId) continue
      if (!narrationBySection.has(sectionId)) narrationBySection.set(sectionId, item)
    }
    for (const section of scriptSections) {
      const sectionId = typeof section.id === 'string' ? section.id.trim() : ''
      if (!sectionId) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', '剧本段落缺少 ID，无法对齐旁白音频', false, {
          reason: 'script_section_id_missing',
        })
      }
      if (!narrationBySection.has(sectionId)) {
        throw new EditError('EDIT_AUDIO_MISSING', `剧本段落 ${sectionId} 缺少旁白音频素材`, false, {
          reason: 'narration_asset_missing',
          sectionId,
        })
      }
    }
    const musicAsset = asset.assets.find((item) =>
      item.type === 'music' || item.subtype === 'music' || item.source_tool === 'music_gen',
    ) ?? null
    const assetContext: EditAssetContext = {
      ...asset,
      meta: assetMeta,
      narrationBySection,
      musicAsset,
    }
    const inputHash = computeEditInputHash({
      project,
      assetBundle,
      assetMeta,
      scenePlanArtifact: scenePlanBundle.artifact,
      scenePlanMeta,
      scriptArtifact: scriptBundle.artifact,
      scriptMeta,
      approvedProposal,
      schema,
      targetDurationSeconds,
      aspectRatio,
      fps,
      language,
      renderRuntime,
    })
    return {
      project,
      view,
      stage,
      schema,
      assetBundle,
      asset: assetContext,
      approvedProposal,
      scriptArtifact: scriptBundle.artifact,
      script: scriptBundle.script,
      scriptMeta,
      scriptSections,
      scenePlanArtifact: scenePlanBundle.artifact,
      scenePlan: scenePlanBundle.scenePlan,
      scenePlanMeta,
      scenes,
      targetDurationSeconds,
      aspectRatio,
      fps,
      language,
      renderRuntime,
      capabilities,
      approvalRequired: stage.humanApprovalDefault === true,
      inputHash,
    }
  }

  private buildSectionTimings(ctx: EditContextData, projectDir: ProjectDirInfo, probeCache: Map<string, MediaProbe>): SectionTiming[] {
    const timings: SectionTiming[] = []
    let cursorMs = 0
    for (const section of ctx.scriptSections) {
      const sectionId = typeof section.id === 'string' ? section.id.trim() : ''
      const text = typeof section.text === 'string' ? section.text.trim() : ''
      if (!text) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `剧本段落 ${sectionId} 缺少旁白文本，无法生成字幕`, false, {
          reason: 'script_section_text_missing',
          sectionId,
        })
      }
      const asset = ctx.asset.narrationBySection.get(sectionId)
      if (!asset) {
        throw new EditError('EDIT_AUDIO_MISSING', `剧本段落 ${sectionId} 缺少旁白音频素材`, false, {
          reason: 'narration_asset_missing',
          sectionId,
        })
      }
      const assetId = String(asset.id)
      const assetPath = String(asset.path)
      const probe = this.probeProjectMedia(ctx, projectDir, assetPath, probeCache)
      if (!probe.hasAudio || !probe.durationSeconds || probe.durationSeconds <= 0) {
        throw new EditError('EDIT_AUDIO_MISSING', `旁白素材 ${assetPath} 缺少有效音轨或时长为空`, false, {
          reason: 'narration_audio_missing',
          assetId,
          sectionId,
        })
      }
      const cues = isPlainObject(section.delivery_cues) ? section.delivery_cues : {}
      const pauseBeforeMs = Math.max(0, Math.round(finiteNumber(cues.pause_before_seconds, 0) * 1000))
      const pauseAfterMs = Math.max(0, Math.round(finiteNumber(cues.pause_after_seconds, 0) * 1000))
      const speechDurationMs = Math.max(1, Math.round(probe.durationSeconds * 1000))
      const startMs = cursorMs
      const narrationStartMs = startMs + pauseBeforeMs
      const narrationEndMs = narrationStartMs + speechDurationMs
      const endMs = narrationEndMs + pauseAfterMs
      timings.push({
        sectionId,
        label: typeof section.label === 'string' ? section.label.trim() : '',
        assetId,
        assetPath,
        text,
        startMs,
        endMs,
        durationMs: endMs - startMs,
        narrationStartMs,
        narrationEndMs,
        pauseBeforeMs,
        pauseAfterMs,
        probe,
      })
      cursorMs = endMs
    }
    return timings
  }

  private buildSceneTimeline(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    revision: number,
    sections: SectionTiming[],
    probeCache: Map<string, MediaProbe>,
    generatedFiles: EditGeneratedFiles,
  ): { scenes: SceneTiming[]; totalMs: number; totalSeconds: number; runtimeCards: RuntimeCardRecord[] } {
    const scenes = ctx.scenes
    const sectionById = new Map(sections.map((item) => [item.sectionId, item]))
    const scenesBySection = new Map<string, number[]>()
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index]
      const sectionId = typeof scene.script_section_id === 'string' ? scene.script_section_id.trim() : ''
      if (!sectionId || !sectionById.has(sectionId)) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `镜头 ${String(scene.id ?? index + 1)} 未关联有效剧本段落，无法对齐旁白时间轴`, false, {
          reason: 'scene_section_reference_invalid',
          sceneId: typeof scene.id === 'string' ? scene.id : null,
        })
      }
      const list = scenesBySection.get(sectionId) ?? []
      list.push(index)
      scenesBySection.set(sectionId, list)
    }
    for (const section of sections) {
      if (!scenesBySection.has(section.sectionId)) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `剧本段落 ${section.sectionId} 没有对应镜头，无法生成连续时间轴`, false, {
          reason: 'section_scene_missing',
          sectionId: section.sectionId,
        })
      }
    }

    const allocations = new Array<{ startMs: number; endMs: number; durationMs: number; sectionId: string }>(scenes.length)
    for (const section of sections) {
      const indices = scenesBySection.get(section.sectionId) ?? []
      const weights = indices.map((index) => {
        const scene = scenes[index]
        const start = finiteNumber(scene.start_seconds, 0)
        const end = finiteNumber(scene.end_seconds, start + 1)
        return Math.max(0.1, end - start)
      })
      const weightSum = weights.reduce((sum, item) => sum + item, 0) || indices.length
      const durations = allocateIntegerMs(section.durationMs, weights.map((weight) => weight / weightSum))
      let cursor = section.startMs
      for (let i = 0; i < indices.length; i += 1) {
        const durationMs = durations[i]
        allocations[indices[i]] = {
          startMs: cursor,
          endMs: cursor + durationMs,
          durationMs,
          sectionId: section.sectionId,
        }
        cursor += durationMs
      }
    }
    const totalMs = sections.reduce((sum, item) => sum + item.durationMs, 0)
    const { width: targetWidth, height: targetHeight } = resolutionForAspect(ctx.aspectRatio)
    const runtimeCards: RuntimeCardRecord[] = []
    const timelineScenes: SceneTiming[] = []
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index]
      const sceneId = typeof scene.id === 'string' && scene.id.trim() ? scene.id.trim() : `scene-${index + 1}`
      const allocation = allocations[index]
      const visual = findSceneVisual(ctx, sceneId)
      let sourceAssetId: string | null = null
      let sourcePath = ''
      let sourceKind: SceneTiming['sourceKind'] = 'runtime_card'
      let sourceProbe: MediaProbe
      if (visual) {
        sourceAssetId = String(visual.id)
        sourcePath = String(visual.path)
        const probe = this.probeProjectMedia(ctx, projectDir, sourcePath, probeCache)
        if (!probe.hasVideo || !probe.width || !probe.height) {
          throw new EditError('EDIT_MEDIA_INVALID', `镜头 ${sceneId} 的视觉素材 ${sourcePath} 没有有效画面`, false, {
            reason: 'visual_stream_missing',
            sceneId,
            assetId: sourceAssetId,
            path: sourcePath,
          })
        }
        const format = typeof visual.format === 'string' ? visual.format.toLowerCase() : ''
        const declaredResolution = typeof visual.resolution === 'string' ? visual.resolution.trim() : ''
        const actualResolution = `${probe.width}x${probe.height}`
        if (declaredResolution && declaredResolution !== actualResolution) {
          throw new EditError('EDIT_RESOLUTION_MISMATCH', `镜头 ${sceneId} 视觉素材声明分辨率 ${declaredResolution} 与实际 $${actualResolution} 不一致`, false, {
            reason: 'declared_resolution_mismatch',
            sceneId,
            assetId: sourceAssetId,
            declaredResolution,
            actualResolution,
          })
        }
        this.assertAspectRatio(ctx, sceneId, sourceAssetId, probe.width, probe.height)
        sourceKind = format === 'mp4' ? 'video' : 'image'
        const allocatedSeconds = round3(allocation.durationMs / 1000)
        if (sourceKind === 'video') {
          if (!probe.durationSeconds || probe.durationSeconds + 0.05 < allocatedSeconds) {
            throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', `镜头 ${sceneId} 视频素材实际时长 ${probe.durationSeconds ?? 0}s 短于分配时长 ${allocatedSeconds}s`, false, {
              reason: 'video_too_short',
              sceneId,
              assetId: sourceAssetId,
              actualDurationSeconds: probe.durationSeconds ?? 0,
              requiredDurationSeconds: allocatedSeconds,
            })
          }
        }
        sourceProbe = probe
      } else {
        const section = sectionById.get(allocation.sectionId)
        const card = this.createRuntimeCard(
          ctx,
          projectDir,
          revision,
          sceneId,
          targetWidth,
          targetHeight,
          generatedFiles,
          {
            label: section?.label ?? '',
            text: section?.text ?? '',
            index: index + 1,
            total: scenes.length,
          },
        )
        runtimeCards.push(card)
        sourcePath = card.path
        sourceKind = 'runtime_card'
        const probe = this.probeProjectMedia(ctx, projectDir, sourcePath, probeCache)
        if (!probe.hasVideo || probe.width !== targetWidth || probe.height !== targetHeight) {
          throw new EditError('EDIT_RESOLUTION_MISMATCH', `镜头 ${sceneId} 运行时补位画面分辨率不符合目标画幅`, false, {
            reason: 'runtime_card_resolution_invalid',
            sceneId,
            width: probe.width,
            height: probe.height,
            expectedWidth: targetWidth,
            expectedHeight: targetHeight,
          })
        }
        sourceProbe = probe
      }
      const plannedIn = normalizeTransition(scene.transition_in, index === 0 ? 'fade' : 'dissolve')
      const plannedOut = normalizeTransition(scene.transition_out, index === scenes.length - 1 ? 'fade' : 'dissolve')
      const transitionIn = plannedIn
      const transitionOut = plannedOut
      const transitionDuration = plannedIn === 'cut' ? 0 : TRANSITION_SECONDS
      const animation = sourceKind === 'image' || sourceKind === 'runtime_card' ? animationForScene(scene) : undefined
      timelineScenes.push({
        sceneId,
        sectionId: allocation.sectionId,
        startMs: allocation.startMs,
        endMs: allocation.endMs,
        durationMs: allocation.durationMs,
        sourceAssetId,
        sourcePath,
        sourceKind,
        sourceProbe,
        transitionIn,
        transitionOut,
        transitionDuration,
        ...(animation ? { animation } : {}),
      })
    }
    return { scenes: timelineScenes, totalMs, totalSeconds: round3(totalMs / 1000), runtimeCards }
  }

  private assertAspectRatio(ctx: EditContextData, sceneId: string, assetId: string | null, width: number, height: number): void {
    const target = parseAspectRatio(ctx.aspectRatio)
    const actual = width / height
    const expected = target.width / target.height
    if (!Number.isFinite(actual) || !Number.isFinite(expected) || expected <= 0) return
    if (Math.abs(actual - expected) / expected > 0.02 + 1e-9) {
      throw new EditError('EDIT_RESOLUTION_MISMATCH', `镜头 ${sceneId} 视觉素材分辨率 ${width}x${height} 比例与目标 ${ctx.aspectRatio} 不一致`, false, {
        reason: 'aspect_ratio_mismatch',
        sceneId,
        assetId,
        width,
        height,
        expectedAspectRatio: ctx.aspectRatio,
      })
    }
  }

  private createRuntimeCard(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    revision: number,
    sceneId: string,
    width: number,
    height: number,
    generatedFiles: EditGeneratedFiles,
    copy: RuntimeCardCopy,
  ): RuntimeCardRecord {
    const fileName = `${safeSegment(sceneId)}.png`
    const relativePath = `assets/edit/runtime-cards.r${revision}/${fileName}`
    const tempDir = join(tmpdir(), `paipiange-om-card-${randomUUID()}`)
    mkdirSync(tempDir, { recursive: true })
    const tempFile = join(tempDir, 'card.png')
    try {
      const fontFile = resolveRuntimeCardFont()
      const fontSize = Math.min(72, Math.max(36, Math.round(Math.min(width, height) * 0.075)))
      const margin = Math.round(width * 0.11)
      const usableWidth = Math.max(fontSize, width - margin * 2)
      const maxUnits = Math.max(4, Math.floor(usableWidth / fontSize))
      const lines = wrapRuntimeCardText(copy.text, maxUnits)
      const mainText = lines.length > 0 ? lines.join('\n') : sceneId
      const kicker = `${copy.label || '镜头'} · ${String(copy.index).padStart(2, '0')} / ${String(copy.total).padStart(2, '0')}`
      if (!fontFile && /[\u2E80-\u9FFF]/.test(`${kicker}${mainText}`)) {
        throw new EditError('EDIT_MIX_FAILED', '本机缺少中文字体，无法生成镜头文字画面', false, { sceneId, reason: 'runtime_card_font_missing' })
      }
      writeFileSync(join(tempDir, 'main.txt'), mainText, 'utf8')
      writeFileSync(join(tempDir, 'kicker.txt'), kicker, 'utf8')
      const borderInset = Math.round(width * 0.05)
      const barWidth = Math.round(width * 0.16)
      const barHeight = Math.max(6, Math.min(10, Math.round(height * 0.007)))
      const barX = Math.round((width - barWidth) / 2)
      const barY = Math.round(height * 0.33)
      const kickerSize = Math.max(20, Math.round(fontSize * 0.46))
      const kickerY = barY + barHeight + Math.round(fontSize * 0.45)
      const mainCenterY = Math.round(height * 0.56)
      const lineSpacing = Math.round(fontSize * 0.38)
      const fontFilter = fontFile ? `fontfile='${escapeFfmpegFilterPath(fontFile)}':` : ''
      const filter = [
        `drawbox=x=${borderInset}:y=${borderInset}:w=${width - borderInset * 2}:h=${height - borderInset * 2}:color=0xE8B66A@0.28:t=2`,
        `drawbox=x=${barX}:y=${barY}:w=${barWidth}:h=${barHeight}:color=0xE8B66A:t=fill`,
        `drawtext=${fontFilter}textfile=kicker.txt:expansion=none:fontsize=${kickerSize}:fontcolor=0xE8B66A:x=(w-text_w)/2:y=${kickerY}`,
        `drawtext=${fontFilter}textfile=main.txt:expansion=none:fontsize=${fontSize}:fontcolor=0xFFF7EA:line_spacing=${lineSpacing}:x=(w-text_w)/2:y=${mainCenterY}-text_h/2`,
      ].join(',')
      execFileSync(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `gradients=s=${width}x${height}:c0=0x2A1A10:c1=0x130D09:x0=0:y0=0:x1=${width}:y1=${height}`,
        '-vf', filter, '-frames:v', '1', '-pix_fmt', 'rgb24', '-y', tempFile,
      ], { cwd: tempDir, timeout: 30_000, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      const bytes = readFileSync(tempFile)
      this.writeProjectFileAtomic(projectDir.projectRoot, relativePath, bytes)
      generatedFiles.cardPaths.push(relativePath)
      return {
        sceneId,
        path: relativePath,
        sha256: sha256Buffer(bytes),
        sizeBytes: bytes.length,
        width,
        height,
      }
    } catch (cause) {
      if (cause instanceof EditError) throw cause
      throw new EditError('EDIT_MIX_FAILED', `生成运行时补位画面失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`, true, {
        sceneId,
      })
    } finally {
      try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* best effort */ }
    }
  }

  private buildSubtitles(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    revision: number,
    timeline: { scenes: SceneTiming[]; totalMs: number; totalSeconds: number; runtimeCards: RuntimeCardRecord[] },
    sections: SectionTiming[],
    generatedFiles: EditGeneratedFiles,
  ): JsonObject {
    const relativePath = `assets/subtitles/edit.r${revision}.srt`
    const cues: CueTiming[] = []
    let index = 1
    let previousEnd = 0
    for (const section of sections) {
      const sectionStart = section.narrationStartMs
      const sectionDuration = section.narrationEndMs - section.narrationStartMs
      const parts = splitSubtitleCues(section.text)
      if (parts.length === 0) continue
      const weights = parts.map((part) => Math.max(1, part.length))
      const durations = allocateIntegerMs(sectionDuration, weights.map((weight) => weight / weights.reduce((sum, item) => sum + item, 0)))
      let cursor = sectionStart
      for (let i = 0; i < parts.length; i += 1) {
        const startMs = cursor
        const endMs = cursor + durations[i]
        if (startMs < previousEnd) {
          throw new EditError('EDIT_SUBTITLE_INVALID', '字幕时间轴出现重叠', false, {
            reason: 'subtitle_overlap',
            sectionId: section.sectionId,
          })
        }
        if (startMs < 0 || endMs > timeline.totalMs || endMs <= startMs) {
          throw new EditError('EDIT_SUBTITLE_OUT_OF_BOUNDS', '字幕时间超出成片时间轴范围', false, {
            reason: 'subtitle_out_of_bounds',
            startMs,
            endMs,
            totalMs: timeline.totalMs,
          })
        }
        cues.push({
          index,
          sectionId: section.sectionId,
          startMs,
          endMs,
          startSeconds: round3(startMs / 1000),
          endSeconds: round3(endMs / 1000),
          startTime: formatSrtTime(startMs),
          endTime: formatSrtTime(endMs),
          text: parts[i],
        })
        cursor = endMs
        previousEnd = endMs
        index += 1
      }
    }
    if (cues.length === 0) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '剧本没有可生成字幕的文本', false, {
        reason: 'subtitles_empty',
      })
    }
    this.validateSubtitleBounds(cues, timeline.totalMs)
    const srt = renderSrt(cues)
    const bytes = Buffer.from(srt, 'utf8')
    this.writeProjectFileAtomic(projectDir.projectRoot, relativePath, bytes)
    generatedFiles.subtitlePath = relativePath
    return {
      enabled: true,
      style: 'sentence',
      source: relativePath,
      path: relativePath,
      format: 'srt',
      font: 'Noto Sans SC',
      font_size: 42,
      color: '#FFFFFF',
      outline_color: '#1A120B',
      background: '#1A120BB8',
      position: 'bottom-center',
      max_words_per_line: SUBTITLE_MAX_UNITS,
      sha256: sha256Buffer(bytes),
      sizeBytes: bytes.length,
      cueCount: cues.length,
      cues: cues.map((cue) => ({
        index: cue.index,
        sectionId: cue.sectionId,
        startMs: cue.startMs,
        endMs: cue.endMs,
        startSeconds: cue.startSeconds,
        endSeconds: cue.endSeconds,
        startTime: cue.startTime,
        endTime: cue.endTime,
        text: cue.text,
      })),
    }
  }

  private buildAudioMix(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    revision: number,
    sections: SectionTiming[],
    totalSeconds: number,
    generatedFiles: EditGeneratedFiles,
  ): JsonObject {
    const relativePath = `assets/audio/edit.mix.r${revision}.wav`
    const targetPath = resolve(projectDir.projectRoot, ...relativePath.split('/'))
    const parentDir = dirname(targetPath)
    this.ensureSafeDirectory(projectDir.projectRoot, parentDir)
    const tempPath = resolve(parentDir, `.edit-mix.r${revision}.${randomUUID()}.tmp.wav`)
    const totalMs = Math.round(totalSeconds * 1000)
    const music = ctx.asset.musicAsset
    const musicPath = music && typeof music.path === 'string' ? music.path : null
    const args: string[] = ['-hide_banner', '-loglevel', 'error']
    const inputPaths: string[] = []
    for (const section of sections) {
      const abs = this.safeAbsoluteMediaPath(projectDir.projectRoot, section.assetPath)
      inputPaths.push(abs)
      args.push('-i', abs)
    }
    if (musicPath) {
      const abs = this.safeAbsoluteMediaPath(projectDir.projectRoot, musicPath)
      inputPaths.push(abs)
      args.push('-i', abs)
    }
    const filters: string[] = []
    const narrLabels: string[] = []
    for (let i = 0; i < sections.length; i += 1) {
      const section = sections[i]
      const label = `n${i}`
      filters.push(
        `[${i}:a]aresample=${MIX_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `adelay=${section.narrationStartMs}|${section.narrationStartMs},apad=whole_dur=${totalSeconds},atrim=0:${totalSeconds},asetpts=PTS-STARTPTS[${label}]`,
      )
      narrLabels.push(`[${label}]`)
    }
    let narrMixLabel: string
    if (narrLabels.length === 1) {
      narrMixLabel = 'n0'
    } else {
      filters.push(`${narrLabels.join('')}amix=inputs=${narrLabels.length}:duration=longest:normalize=0[narrMix]`)
      narrMixLabel = 'narrMix'
    }
    const fadeOutStart = Math.max(0, round3(totalSeconds - MUSIC_FADE_OUT_SECONDS))
    if (musicPath) {
      const musicIndex = sections.length
      filters.push(
        `[${musicIndex}:a]aresample=${MIX_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `atrim=0:${totalSeconds},volume=${MUSIC_VOLUME},apad=whole_dur=${totalSeconds},atrim=0:${totalSeconds},asetpts=PTS-STARTPTS,` +
        `afade=t=in:st=0:d=${MUSIC_FADE_IN_SECONDS},afade=t=out:st=${fadeOutStart}:d=${MUSIC_FADE_OUT_SECONDS}[mbase]`,
      )
      filters.push(`[${narrMixLabel}]asplit=2[narrPass][narrSidechain]`)
      filters.push('[mbase][narrSidechain]sidechaincompress=threshold=0.1258:ratio=6:attack=200:release=400[mduck]')
      filters.push('[narrPass][mduck]amix=inputs=2:duration=longest:normalize=0[out]')
    } else {
      filters.push(`[${narrMixLabel}]anull[out]`)
    }
    args.push(
      '-filter_complex', filters.join(';'),
      '-map', '[out]',
      '-vn', '-c:a', 'pcm_s16le', '-ar', String(MIX_SAMPLE_RATE), '-ac', String(MIX_CHANNELS),
      '-y', tempPath,
    )
    try {
      execFileSync(this.ffmpegPath, args, {
        timeout: 120_000,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      })
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      const stderr = extractProcessStderr(cause)
      throw new EditError('EDIT_MIX_FAILED', `旁白与配乐混合失败${stderr ? `：${redactBridgeText(stderr)}` : ''}`, true, {
        reason: 'ffmpeg_mix_failed',
        narrationSegmentCount: sections.length,
        musicIncluded: Boolean(musicPath),
      })
    }
    let probe: MediaProbe
    try {
      probe = this.probeAbsoluteMedia(tempPath, relativePath)
      if (!probe.hasAudio || !probe.durationSeconds || probe.durationSeconds <= 0) {
        throw new EditError('EDIT_AUDIO_MISSING', '混合输出缺少有效音轨', false, {
          reason: 'mixed_audio_stream_missing',
          path: relativePath,
        })
      }
      if (Math.abs(probe.durationSeconds - totalSeconds) > 0.2) {
        throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', `混合音频时长 ${probe.durationSeconds}s 与时间轴 ${totalSeconds}s 不一致`, false, {
          reason: 'mixed_audio_duration_mismatch',
          durationSeconds: probe.durationSeconds,
          expectedDurationSeconds: totalSeconds,
        })
      }
      if (existsSync(targetPath)) {
        throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '剪辑混合音频目标文件已存在')
      }
      renameSync(tempPath, targetPath)
      const bytes = readFileSync(targetPath)
      generatedFiles.mixPath = relativePath
      return {
        path: relativePath,
        format: 'wav',
        codec: 'pcm_s16le',
        sha256: sha256Buffer(bytes),
        sizeBytes: bytes.length,
        durationSeconds: round3(probe.durationSeconds),
        durationMs: totalMs,
        hasAudio: true,
        sampleRate: probe.sampleRate ?? MIX_SAMPLE_RATE,
        channels: probe.channels ?? MIX_CHANNELS,
        narrationSegmentCount: sections.length,
        musicAssetId: music && typeof music.id === 'string' ? music.id : null,
        musicIncluded: Boolean(musicPath),
        musicVolume: musicPath ? MUSIC_VOLUME : null,
        fadeInSeconds: musicPath ? MUSIC_FADE_IN_SECONDS : null,
        fadeOutSeconds: musicPath ? MUSIC_FADE_OUT_SECONDS : null,
        ducking: musicPath
          ? { enabled: true, threshold_db: -18, reduction_db: -12, attack_ms: 200, release_ms: 400 }
          : { enabled: false },
        tool: 'ffmpeg',
        filterSummary: musicPath
          ? 'adelay+apad+atrim narration segments; music volume+fade; sidechaincompress ducking; amix normalize=0; pcm_s16le 48kHz stereo'
          : 'adelay+apad+atrim narration segments; amix normalize=0; pcm_s16le 48kHz stereo',
      }
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      if (cause instanceof EditError) throw cause
      throw new EditError('EDIT_MIX_FAILED', `校验混合音频失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`, true, {
        reason: 'mixed_audio_validation_failed',
      })
    }
  }

  private buildCut(ctx: EditContextData, scene: SceneTiming, index: number, count: number): JsonObject {
    const durationSeconds = round3(scene.durationMs / 1000)
    const cut: JsonObject = {
      id: `cut-${index + 1}-${safeSegment(scene.sceneId)}`,
      source: scene.sourceAssetId ?? scene.sourcePath,
      in_seconds: 0,
      out_seconds: scene.sourceKind === 'video' ? durationSeconds : durationSeconds,
      speed: 1,
      layer: 'primary',
      ...(scene.sourceKind === 'image' || scene.sourceKind === 'runtime_card'
        ? {
            transform: {
              scale: 1,
              position: 'center',
              animation: scene.animation ?? 'static',
            },
          }
        : {}),
      transition_in: scene.transitionIn,
      transition_out: scene.transitionOut,
      transition_duration: scene.transitionDuration,
      backgroundColor: BACKGROUND_COLOR,
      reason: `镜头 ${scene.sceneId} 使用 ffprobe 实测旁白时长 ${durationSeconds}s（段落 ${scene.sectionId}）并按顺序占满 ${ctx.renderRuntime} 时间轴`,
    }
    void count
    return cut
  }

  private buildEditDecisions(
    ctx: EditContextData,
    options: {
      revision: number
      timeline: { scenes: SceneTiming[]; totalMs: number; totalSeconds: number; runtimeCards: RuntimeCardRecord[] }
      cuts: JsonObject[]
      subtitles: JsonObject
      audioMix: JsonObject
      sections: SectionTiming[]
      probes: Map<string, MediaProbe>
      runtimeCards: RuntimeCardRecord[]
    },
  ): JsonObject {
    const { timeline, cuts, subtitles, audioMix, sections, probes, runtimeCards } = options
    const music = ctx.asset.musicAsset
    const musicAssetId = music && typeof music.id === 'string' ? music.id : null
    const audio: JsonObject = {
      narration: {
        segments: sections.map((section) => ({
          asset_id: section.assetId,
          start_seconds: round3(section.narrationStartMs / 1000),
          end_seconds: round3(section.narrationEndMs / 1000),
        })),
      },
      ...(musicAssetId
        ? {
            music: {
              asset_id: musicAssetId,
              volume: MUSIC_VOLUME,
              fade_in_seconds: MUSIC_FADE_IN_SECONDS,
              fade_out_seconds: MUSIC_FADE_OUT_SECONDS,
              ducking: { enabled: true, threshold_db: -18, reduction_db: -12, attack_ms: 200, release_ms: 400 },
            },
          }
        : {}),
      sfx: [],
    }
    const subtitleConfig: JsonObject = {
      enabled: true,
      style: 'sentence',
      source: subtitles.source,
      font: subtitles.font,
      font_size: subtitles.font_size,
      color: subtitles.color,
      outline_color: subtitles.outline_color,
      background: subtitles.background,
      position: subtitles.position,
      max_words_per_line: subtitles.max_words_per_line,
    }
    const productionPlan = isPlainObject(ctx.approvedProposal.packet.production_plan)
      ? ctx.approvedProposal.packet.production_plan
      : {}
    const rendererFamilyRaw = typeof productionPlan.renderer_family === 'string' ? productionPlan.renderer_family.trim() : ''
    const rendererFamily = RENDERER_FAMILIES.includes(rendererFamilyRaw) ? rendererFamilyRaw : 'explainer-data'
    const deliveryPromise = isPlainObject(productionPlan.delivery_promise)
      ? deepClone(productionPlan.delivery_promise)
      : undefined
    const meta: JsonObject = {
      generationMode: 'local-edit-audio-subtitles',
      sourceGenerationMode: null,
      networkUsed: false,
      paidCalls: false,
      approvalStatus: ctx.approvalRequired ? 'pending' : 'not_required',
      editDecisionsRevision: options.revision,
      inputHash: ctx.inputHash,
      assetManifestArtifactId: ctx.assetBundle.artifact.id,
      assetManifestArtifactRevision: ctx.assetBundle.artifact.artifactRevision,
      assetManifestArtifactHash: ctx.assetBundle.artifactHash,
      assetManifestInputHash: typeof ctx.asset.meta.inputHash === 'string' ? ctx.asset.meta.inputHash : null,
      assetManifestReviewedArtifactHash: typeof ctx.asset.meta.reviewedArtifactHash === 'string' ? ctx.asset.meta.reviewedArtifactHash : null,
      assetManifestApprovalId: typeof ctx.asset.meta.approvalId === 'string' ? ctx.asset.meta.approvalId : null,
      scenePlanArtifactId: ctx.scenePlanArtifact.id,
      scenePlanArtifactRevision: ctx.scenePlanArtifact.artifactRevision,
      scenePlanArtifactRelativePath: ctx.scenePlanArtifact.relativePath,
      scenePlanArtifactSha256: ctx.scenePlanArtifact.sha256,
      scenePlanInputHash: typeof ctx.scenePlanMeta.inputHash === 'string' ? ctx.scenePlanMeta.inputHash : null,
      scenePlanReviewedArtifactHash: typeof ctx.scenePlanMeta.reviewedArtifactHash === 'string' ? ctx.scenePlanMeta.reviewedArtifactHash : null,
      scriptArtifactId: ctx.scriptArtifact.id,
      scriptArtifactRevision: ctx.scriptArtifact.artifactRevision,
      scriptArtifactRelativePath: ctx.scriptArtifact.relativePath,
      scriptArtifactSha256: ctx.scriptArtifact.sha256,
      scriptInputHash: typeof ctx.scriptMeta.inputHash === 'string' ? ctx.scriptMeta.inputHash : null,
      proposalArtifactId: ctx.approvedProposal.artifact.id,
      proposalArtifactRevision: ctx.approvedProposal.artifact.artifactRevision,
      proposalArtifactHash: ctx.approvedProposal.artifactHash,
      proposalInputHash: ctx.approvedProposal.inputHash,
      proposalBudgetHash: ctx.approvedProposal.budgetHash,
      renderRuntime: ctx.renderRuntime,
      renderer_family: rendererFamily,
      proposal_render_runtime: ctx.approvedProposal.renderRuntime,
      ...(deliveryPromise ? { delivery_promise: deliveryPromise } : {}),
      rendererSelection: {
        approvedRuntime: ctx.approvedProposal.renderRuntime,
        appliedRuntime: ctx.renderRuntime,
        runtimeAvailable: ctx.capabilities.renderers[ctx.renderRuntime] === true,
      },
      schemaHashes: { edit_decisions: ctx.schema.sha256 },
      targetDurationSeconds: ctx.targetDurationSeconds,
      target_duration_seconds: ctx.targetDurationSeconds,
      aspectRatio: ctx.aspectRatio,
      fps: ctx.fps,
      language: ctx.language,
      timingSource: 'ffprobe_measured',
      timeline: {
        totalDurationMs: timeline.totalMs,
        totalDurationSeconds: timeline.totalSeconds,
        targetDurationSeconds: ctx.targetDurationSeconds,
        aspectRatio: ctx.aspectRatio,
        fps: ctx.fps,
        timingSource: 'ffprobe_measured',
        sections: sections.map((section) => ({
          sectionId: section.sectionId,
          assetId: section.assetId,
          path: section.assetPath,
          durationMs: section.durationMs,
          durationSeconds: round3(section.durationMs / 1000),
          startMs: section.startMs,
          endMs: section.endMs,
          startSeconds: round3(section.startMs / 1000),
          endSeconds: round3(section.endMs / 1000),
          narrationStartMs: section.narrationStartMs,
          narrationEndMs: section.narrationEndMs,
          speechDurationMs: section.narrationEndMs - section.narrationStartMs,
          pauseBeforeMs: section.pauseBeforeMs,
          pauseAfterMs: section.pauseAfterMs,
          measuredBy: 'ffprobe',
        })),
        cuts: timeline.scenes.map((scene, index) => ({
          cutId: cuts[index]?.id ?? null,
          sceneId: scene.sceneId,
          sectionId: scene.sectionId,
          startMs: scene.startMs,
          endMs: scene.endMs,
          durationMs: scene.durationMs,
          startSeconds: round3(scene.startMs / 1000),
          endSeconds: round3(scene.endMs / 1000),
          durationSeconds: round3(scene.durationMs / 1000),
          sourceAssetId: scene.sourceAssetId,
          sourcePath: scene.sourcePath,
          sourceKind: scene.sourceKind,
          sourceDurationSeconds: scene.sourceProbe.durationSeconds !== undefined ? round3(scene.sourceProbe.durationSeconds) : null,
          width: scene.sourceProbe.width ?? null,
          height: scene.sourceProbe.height ?? null,
        })),
      },
      subtitles: {
        ...subtitles,
      },
      audioMix,
      runtimeCards,
      narrationSegments: sections.map((section) => ({
        sectionId: section.sectionId,
        assetId: section.assetId,
        path: section.assetPath,
        startMs: section.startMs,
        endMs: section.endMs,
        durationMs: section.durationMs,
        narrationStartMs: section.narrationStartMs,
        narrationEndMs: section.narrationEndMs,
        speechDurationMs: section.narrationEndMs - section.narrationStartMs,
        pauseBeforeMs: section.pauseBeforeMs,
        pauseAfterMs: section.pauseAfterMs,
        probeDurationSeconds: section.probe.durationSeconds !== undefined ? round3(section.probe.durationSeconds) : null,
        sampleRate: section.probe.sampleRate ?? null,
        channels: section.probe.channels ?? null,
      })),
      mediaProbes: [...probes.values()]
        .map((probe) => ({ ...probe }))
        .sort((a, b) => String(a.path).localeCompare(String(b.path))),
      cutCount: cuts.length,
      musicStatus: musicAssetId ? 'mixed' : 'not_requested',
      musicAssetId,
      editTools: { timeline: 'ffprobe', subtitles: 'internal-srt-writer', audioMix: ['ffmpeg', 'audio_mixer'] },
    }
    return {
      version: '1.0',
      cuts,
      audio,
      subtitles: subtitleConfig,
      render_runtime: ctx.renderRuntime,
      renderer_family: rendererFamily,
      metadata: meta,
    }
  }

  private validateEditDecisions(
    doc: JsonObject,
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    options: { verifyFiles: boolean; generatedFiles?: EditGeneratedFiles },
  ): void {
    try {
      validateJsonSchema(doc, ctx.schema.schema)
    } catch (cause) {
      if (cause instanceof PipelineServiceError) {
        throw new EditError('EDIT_SCHEMA_INVALID', `edit_decisions 未通过 schema 校验：${redactBridgeText(cause.message)}`, false, {
          reason: 'schema_validation_failed',
        })
      }
      throw new EditError('EDIT_SCHEMA_INVALID', `edit_decisions 未通过 schema 校验：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    if (doc.version !== '1.0') {
      throw new EditError('EDIT_SCHEMA_INVALID', 'edit_decisions version 必须为 1.0')
    }
    if (doc.render_runtime !== ctx.renderRuntime) {
      throw new EditError('EDIT_RUNTIME_MISMATCH', `edit_decisions render_runtime 必须为已批准的 ${ctx.renderRuntime}`, false, {
        reason: 'render_runtime_mismatch',
        expected: ctx.renderRuntime,
        actual: doc.render_runtime,
      })
    }
    const cuts = Array.isArray(doc.cuts) ? doc.cuts.filter(isPlainObject) : []
    if (cuts.length === 0) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', 'edit_decisions 缺少镜头剪辑', false, { reason: 'cuts_missing' })
    }
    const meta = isPlainObject(doc.metadata) ? doc.metadata : null
    if (!meta) throw new EditError('EDIT_QUALITY_INSUFFICIENT', 'edit_decisions 缺少 metadata', false, { reason: 'metadata_missing' })
    if (meta.timingSource !== 'ffprobe_measured' || meta.networkUsed !== false || meta.paidCalls !== false) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', 'edit_decisions 必须记录 ffprobe 实测时间轴且不得联网或产生付费调用', false, {
        reason: 'timeline_provenance_invalid',
      })
    }
    if (meta.renderRuntime !== ctx.renderRuntime) {
      throw new EditError('EDIT_RUNTIME_MISMATCH', 'edit_decisions metadata 渲染路径与批准路径不一致', false, {
        reason: 'render_runtime_mismatch',
      })
    }
    const timeline = isPlainObject(meta.timeline) ? meta.timeline : null
    if (!timeline || timeline.timingSource !== 'ffprobe_measured') {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', 'edit_decisions 缺少实测时间轴记录', false, {
        reason: 'timeline_missing',
      })
    }
    const totalMs = Number(timeline.totalDurationMs)
    if (!Number.isInteger(totalMs) || totalMs <= 0) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '时间轴总时长无效', false, { reason: 'timeline_duration_invalid' })
    }
    const timelineCuts = Array.isArray(timeline.cuts) ? timeline.cuts.filter(isPlainObject) : []
    if (timelineCuts.length !== cuts.length) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '时间轴镜头数量与 cuts 不一致', false, {
        reason: 'timeline_cut_count_mismatch',
      })
    }
    const assetIds = new Set(ctx.asset.assets.map((item) => typeof item.id === 'string' ? item.id : '').filter(Boolean))
    const runtimeCardScenes = new Set(
      (Array.isArray(meta.runtimeCards) ? meta.runtimeCards.filter(isPlainObject) : [])
        .map((item) => typeof item.sceneId === 'string' ? item.sceneId : ''),
    )
    const runtimeCardPaths = new Set(
      (Array.isArray(meta.runtimeCards) ? meta.runtimeCards.filter(isPlainObject) : [])
        .map((item) => typeof item.path === 'string' ? item.path : ''),
    )
    let cursorMs = 0
    let cumulativeSeconds = 0
    for (let index = 0; index < cuts.length; index += 1) {
      const cut = cuts[index]
      const timing = timelineCuts[index]
      const id = typeof cut.id === 'string' ? cut.id.trim() : ''
      const source = typeof cut.source === 'string' ? cut.source.trim() : ''
      const inSeconds = Number(cut.in_seconds)
      const outSeconds = Number(cut.out_seconds)
      if (!id || !source || !Number.isFinite(inSeconds) || inSeconds < 0 || !Number.isFinite(outSeconds) || outSeconds <= inSeconds) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `剪辑 ${index + 1} 字段无效`, false, {
          reason: 'cut_fields_invalid',
          cutIndex: index,
        })
      }
      const isAsset = assetIds.has(source)
      if (!isAsset && !runtimeCardPaths.has(source)) {
        throw new EditError('EDIT_UNKNOWN_REFERENCE', `剪辑 ${id} 引用了不存在的素材或补位画面 ${source}`, false, {
          reason: 'unknown_cut_source',
          cutId: id,
          source,
        })
      }
      const sceneId = typeof timing.sceneId === 'string' ? timing.sceneId : ''
      const timingStartMs = Number(timing.startMs)
      const timingEndMs = Number(timing.endMs)
      const timingDurationMs = Number(timing.durationMs)
      if (timingStartMs !== cursorMs || timingEndMs !== timingStartMs + timingDurationMs || timingDurationMs <= 0) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `镜头 ${sceneId} 时间轴不连续或时长无效`, false, {
          reason: 'timeline_cut_sequence_invalid',
          cutIndex: index,
          expectedStartMs: cursorMs,
          actualStartMs: timingStartMs,
        })
      }
      const expectedSeconds = round3(timingDurationMs / 1000)
      if (Math.abs((outSeconds - inSeconds) - expectedSeconds) > 0.021) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `剪辑 ${id} 时长 ${outSeconds - inSeconds}s 与实测镜头时长 ${expectedSeconds}s 不一致`, false, {
          reason: 'cut_duration_mismatch',
          cutId: id,
          expectedSeconds,
        })
      }
      const sourceKind = typeof timing.sourceKind === 'string' ? timing.sourceKind : ''
      if (sourceKind === 'image' || sourceKind === 'runtime_card') {
        if (inSeconds !== 0) {
          throw new EditError('EDIT_QUALITY_INSUFFICIENT', `静帧剪辑 ${id} in_seconds 必须为 0`, false, {
            reason: 'image_cut_in_seconds_invalid',
            cutId: id,
          })
        }
      }
      if (sourceKind === 'runtime_card' && !runtimeCardScenes.has(sceneId)) {
        throw new EditError('EDIT_UNKNOWN_REFERENCE', `镜头 ${sceneId} 缺少运行时补位画面记录`, false, {
          reason: 'runtime_card_missing',
          sceneId,
        })
      }
      if (sourceKind === 'image' || sourceKind === 'runtime_card') {
        this.assertDeclaredCutResolution(ctx, projectDir, timing, id)
      }
      cursorMs = timingEndMs
      cumulativeSeconds += outSeconds - inSeconds
    }
    if (cursorMs !== totalMs) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '剪辑时间轴未完整覆盖实测旁白总时长', false, {
        reason: 'timeline_coverage_mismatch',
        cursorMs,
        totalMs,
      })
    }
    if (Math.abs(cumulativeSeconds - totalMs / 1000) > 0.05) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', 'cuts 总时长与实测时间轴不一致', false, {
        reason: 'cuts_total_duration_mismatch',
        cumulativeSeconds,
        expectedSeconds: totalMs / 1000,
      })
    }
    const timelineSections = Array.isArray(timeline.sections) ? timeline.sections.filter(isPlainObject) : []
    if (timelineSections.length !== ctx.scriptSections.length) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '时间轴段落数量与剧本不一致', false, {
        reason: 'timeline_section_count_mismatch',
      })
    }
    let sectionCursor = 0
    for (let index = 0; index < timelineSections.length; index += 1) {
      const section = timelineSections[index]
      const scriptSection = ctx.scriptSections[index]
      const sectionId = typeof scriptSection.id === 'string' ? scriptSection.id.trim() : ''
      if (section.sectionId !== sectionId) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `时间轴第 ${index + 1} 段与剧本段落顺序不一致`, false, {
          reason: 'timeline_section_order_mismatch',
          expectedSectionId: sectionId,
          actualSectionId: section.sectionId,
        })
      }
      const startMs = Number(section.startMs)
      const endMs = Number(section.endMs)
      const durationMs = Number(section.durationMs)
      if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || !Number.isInteger(durationMs)
        || startMs !== sectionCursor || endMs !== startMs + durationMs || durationMs <= 0) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `段落 ${sectionId} 时间轴不连续或无效`, false, {
          reason: 'timeline_section_invalid',
          sectionId,
        })
      }
      if (section.measuredBy !== 'ffprobe') {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `段落 ${sectionId} 未记录 ffprobe 实测来源`, false, {
          reason: 'timeline_section_provenance_invalid',
          sectionId,
        })
      }
      const narrationAsset = ctx.asset.narrationBySection.get(sectionId)
      if (!narrationAsset || section.assetId !== narrationAsset.id) {
        throw new EditError('EDIT_UNKNOWN_REFERENCE', `段落 ${sectionId} 旁白素材引用不一致`, false, {
          reason: 'narration_reference_mismatch',
          sectionId,
        })
      }
      sectionCursor = endMs
    }
    if (sectionCursor !== totalMs) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '段落时间轴总时长与成片时间轴不一致', false, {
        reason: 'timeline_section_total_mismatch',
      })
    }
    this.validateAudioConfig(doc, ctx, meta, totalMs, projectDir, options.verifyFiles)
    this.validateSubtitleConfig(doc, ctx, meta, totalMs, projectDir, options.verifyFiles)
    this.validateRuntimeCardRecords(ctx, meta, projectDir, options.verifyFiles)
    this.validateSourceMedia(ctx, projectDir, timelineCuts, totalMs)
    if (options.generatedFiles) {
      void options.generatedFiles
    }
  }

  private assertDeclaredCutResolution(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    timing: JsonObject,
    cutId: string,
  ): void {
    const width = Number(timing.width)
    const height = Number(timing.height)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new EditError('EDIT_RESOLUTION_MISMATCH', `剪辑 ${cutId} 缺少有效分辨率记录`, false, {
        reason: 'cut_resolution_missing',
        cutId,
      })
    }
    this.assertAspectRatio(ctx, typeof timing.sceneId === 'string' ? timing.sceneId : cutId, typeof timing.sourceAssetId === 'string' ? timing.sourceAssetId : null, width, height)
    const sourcePath = typeof timing.sourcePath === 'string' ? timing.sourcePath : ''
    if (sourcePath && existsSync(resolve(projectDir.projectRoot, ...sourcePath.split('/')))) {
      const probe = this.probeAbsoluteMedia(
        resolve(projectDir.projectRoot, ...sourcePath.split('/')),
        sourcePath,
      )
      if (!probe.width || !probe.height || `${probe.width}x${probe.height}` !== `${width}x${height}`) {
        throw new EditError('EDIT_RESOLUTION_MISMATCH', `剪辑 ${cutId} 记录分辨率 ${width}x${height} 与实际素材不一致`, false, {
          reason: 'cut_resolution_mismatch',
          cutId,
          width,
          height,
          actualWidth: probe.width ?? null,
          actualHeight: probe.height ?? null,
        })
      }
    }
    void ctx
  }

  private validateAudioConfig(
    doc: JsonObject,
    ctx: EditContextData,
    meta: JsonObject,
    totalMs: number,
    projectDir: ProjectDirInfo,
    verifyFiles: boolean,
  ): void {
    const audio = isPlainObject(doc.audio) ? doc.audio : null
    const timeline = isPlainObject(meta.timeline) ? meta.timeline : {}
    const sections = Array.isArray(timeline.sections) ? timeline.sections.filter(isPlainObject) : []
    if (!audio || !isPlainObject(audio.narration) || !Array.isArray(audio.narration.segments)) {
      throw new EditError('EDIT_AUDIO_MISSING', 'edit_decisions 缺少旁白音频段配置', false, {
        reason: 'narration_segments_missing',
      })
    }
    const segments = audio.narration.segments.filter(isPlainObject)
    if (segments.length !== sections.length || segments.length === 0) {
      throw new EditError('EDIT_AUDIO_MISSING', '旁白音频段数量与剧本段落不一致', false, {
        reason: 'narration_segment_count_mismatch',
      })
    }
    let previousEndMs = 0
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      const section = sections[index]
      const assetId = typeof segment.asset_id === 'string' ? segment.asset_id : ''
      const startSeconds = Number(segment.start_seconds)
      const endSeconds = Number(segment.end_seconds)
      if (!assetId || assetId !== section.assetId) {
        throw new EditError('EDIT_UNKNOWN_REFERENCE', `旁白段 ${index + 1} 引用了不存在的素材 ${assetId || '(empty)'}`, false, {
          reason: 'narration_asset_unknown',
          assetId,
        })
      }
      if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
        throw new EditError('EDIT_AUDIO_MISSING', `旁白段 ${index + 1} 时间范围无效`, false, {
          reason: 'narration_segment_time_invalid',
          assetId,
        })
      }
      const startMs = Math.round(startSeconds * 1000)
      const endMs = Math.round(endSeconds * 1000)
      const expectedStartMs = Number.isFinite(Number(section.narrationStartMs)) ? Number(section.narrationStartMs) : Number(section.startMs)
      const expectedEndMs = Number.isFinite(Number(section.narrationEndMs)) ? Number(section.narrationEndMs) : Number(section.endMs)
      if (startMs !== expectedStartMs || endMs !== expectedEndMs || startMs < previousEndMs || endMs > totalMs) {
        throw new EditError('EDIT_QUALITY_INSUFFICIENT', `旁白段 ${index + 1} 时间未与实测时间轴对齐`, false, {
          reason: 'narration_segment_misaligned',
          assetId,
          startMs,
          endMs,
          expectedStartMs,
          expectedEndMs,
        })
      }
      previousEndMs = endMs
      const asset = ctx.asset.assetById.get(assetId)
      const entry = ctx.asset.assetHashById[assetId]
      if (!asset || !entry) {
        throw new EditError('EDIT_AUDIO_MISSING', `旁白素材 ${assetId} 在素材清单中不存在`, false, {
          reason: 'narration_asset_missing',
          assetId,
        })
      }
      if (verifyFiles) {
        const path = typeof asset.path === 'string' ? asset.path : ''
        const probe = this.probeProjectMedia(ctx, projectDir, path, new Map())
        if (!probe.hasAudio || !probe.durationSeconds || probe.durationSeconds <= 0) {
          throw new EditError('EDIT_AUDIO_MISSING', `旁白素材 ${path} 缺少有效音轨`, false, {
            reason: 'narration_audio_stream_missing',
            assetId,
            path,
          })
        }
        if (Math.abs(probe.durationSeconds - (endMs - startMs) / 1000) > 0.05) {
          throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', `旁白素材 ${path} 实测时长与时间轴记录不一致`, false, {
            reason: 'narration_timing_mismatch',
            assetId,
            measuredDurationSeconds: round3(probe.durationSeconds),
            recordedDurationSeconds: (endMs - startMs) / 1000,
          })
        }
      }
    }
    const music = ctx.asset.musicAsset
    const musicConfig = isPlainObject(audio.music) ? audio.music : null
    if (music) {
      const musicId = typeof music.id === 'string' ? music.id : ''
      const musicEntry = ctx.asset.assetHashById[musicId]
      if (!musicEntry) {
        throw new EditError('EDIT_AUDIO_MISSING', '配乐素材在素材清单中缺少哈希记录', false, {
          reason: 'music_asset_missing',
          assetId: musicId,
        })
      }
      if (!musicConfig || musicConfig.asset_id !== musicId) {
        throw new EditError('EDIT_AUDIO_MISSING', '素材清单包含配乐，但 edit_decisions 未绑定配乐音轨', false, {
          reason: 'music_config_missing',
          assetId: musicId,
        })
      }
      if (verifyFiles) {
        const musicPath = typeof music.path === 'string' ? music.path : ''
        const probe = this.probeProjectMedia(ctx, projectDir, musicPath, new Map())
        if (!probe.hasAudio || !probe.durationSeconds || probe.durationSeconds <= 0) {
          throw new EditError('EDIT_AUDIO_MISSING', `配乐素材 ${musicPath} 缺少有效音轨`, false, {
            reason: 'music_audio_stream_missing',
            assetId: musicId,
            path: musicPath,
          })
        }
        const totalSeconds = totalMs / 1000
        if (probe.durationSeconds + 0.05 < totalSeconds) {
          throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', `配乐素材实际时长 ${round3(probe.durationSeconds)}s 短于时间轴 ${round3(totalSeconds)}s`, false, {
            reason: 'music_too_short',
            assetId: musicId,
            actualDurationSeconds: round3(probe.durationSeconds),
            requiredDurationSeconds: round3(totalSeconds),
          })
        }
      }
    } else if (musicConfig) {
      throw new EditError('EDIT_AUDIO_MISSING', 'edit_decisions 声明了配乐但素材清单中没有配乐文件', false, {
        reason: 'music_asset_absent',
      })
    }
    const audioMix = isPlainObject(meta.audioMix) ? meta.audioMix : null
    if (!audioMix || typeof audioMix.path !== 'string' || audioMix.hasAudio !== true) {
      throw new EditError('EDIT_AUDIO_MISSING', 'edit_decisions 缺少真实混合音频记录', false, {
        reason: 'audio_mix_record_missing',
      })
    }
    if (typeof audioMix.narrationSegmentCount !== 'number' || audioMix.narrationSegmentCount !== segments.length) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '混合音频记录的旁白段数量不一致', false, {
        reason: 'audio_mix_segment_count_mismatch',
      })
    }
    if (Boolean(audioMix.musicIncluded) !== Boolean(music)) {
      throw new EditError('EDIT_AUDIO_MISSING', '混合音频记录的配乐状态与素材清单不一致', false, {
        reason: 'audio_mix_music_mismatch',
      })
    }
  }

  private validateSubtitleConfig(
    doc: JsonObject,
    ctx: EditContextData,
    meta: JsonObject,
    totalMs: number,
    projectDir: ProjectDirInfo,
    verifyFiles: boolean,
  ): void {
    const subtitles = isPlainObject(doc.subtitles) ? doc.subtitles : null
    const subMeta = isPlainObject(meta.subtitles) ? meta.subtitles : null
    if (!subtitles || !subMeta || subtitles.enabled !== true) {
      throw new EditError('EDIT_SUBTITLE_INVALID', 'edit_decisions 必须启用字幕配置', false, {
        reason: 'subtitles_missing',
      })
    }
    if (typeof subtitles.source !== 'string' || subtitles.source !== subMeta.path || subtitles.source !== subMeta.source) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件路径引用不一致', false, {
        reason: 'subtitle_path_mismatch',
      })
    }
    if (!Array.isArray(subMeta.cues) || subMeta.cues.length === 0) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕缺少对齐后的字幕条目', false, {
        reason: 'subtitle_cues_missing',
      })
    }
    const metaCues = subMeta.cues.filter(isPlainObject)
    const cues: CueTiming[] = metaCues.map((cue, index) => ({
      index: Number(cue.index),
      sectionId: typeof cue.sectionId === 'string' ? cue.sectionId : '',
      startMs: Number(cue.startMs),
      endMs: Number(cue.endMs),
      startSeconds: Number(cue.startSeconds),
      endSeconds: Number(cue.endSeconds),
      startTime: typeof cue.startTime === 'string' ? cue.startTime : '',
      endTime: typeof cue.endTime === 'string' ? cue.endTime : '',
      text: typeof cue.text === 'string' ? cue.text : '',
    }))
    if (cues.some((cue, index) => !cue.text || !Number.isInteger(cue.startMs) || !Number.isInteger(cue.endMs) || cue.index !== index + 1)) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕条目字段无效', false, {
        reason: 'subtitle_cue_fields_invalid',
      })
    }
    this.validateSubtitleBounds(cues, totalMs)
    if (typeof subMeta.cueCount !== 'number' || subMeta.cueCount !== cues.length) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕条目数量记录不一致', false, {
        reason: 'subtitle_cue_count_mismatch',
      })
    }
    const timelineMeta = isPlainObject(meta.timeline) ? meta.timeline : {}
    const sectionList = Array.isArray(timelineMeta.sections) ? timelineMeta.sections.filter(isPlainObject) : []
    const sectionsById = new Map(sectionList.map((section) => [String(section.sectionId), section]))
    for (const cue of cues) {
      const section = sectionsById.get(cue.sectionId)
      if (!section) {
        throw new EditError('EDIT_SUBTITLE_INVALID', `字幕条目 ${cue.index} 引用了不存在的剧本段落`, false, {
          reason: 'subtitle_section_unknown',
          cueIndex: cue.index,
        })
      }
      if (cue.startMs < Number(section.startMs) || cue.endMs > Number(section.endMs)) {
        throw new EditError('EDIT_SUBTITLE_OUT_OF_BOUNDS', `字幕条目 ${cue.index} 超出所属段落时间范围`, false, {
          reason: 'subtitle_section_out_of_bounds',
          cueIndex: cue.index,
          startMs: cue.startMs,
          endMs: cue.endMs,
          sectionStartMs: section.startMs,
          sectionEndMs: section.endMs,
        })
      }
      if (cue.startSeconds !== round3(cue.startMs / 1000) || cue.endSeconds !== round3(cue.endMs / 1000)
        || cue.startTime !== formatSrtTime(cue.startMs) || cue.endTime !== formatSrtTime(cue.endMs)) {
        throw new EditError('EDIT_SUBTITLE_INVALID', `字幕条目 ${cue.index} 时间戳格式不一致`, false, {
          reason: 'subtitle_timestamp_mismatch',
          cueIndex: cue.index,
        })
      }
    }
    void ctx
    if (verifyFiles) {
      this.verifySubtitleFile(projectDir, meta, totalMs)
    }
  }

  private validateRuntimeCardRecords(
    ctx: EditContextData,
    meta: JsonObject,
    projectDir: ProjectDirInfo,
    verifyFiles: boolean,
  ): void {
    const cards = Array.isArray(meta.runtimeCards) ? meta.runtimeCards.filter(isPlainObject) : []
    for (const card of cards) {
      if (typeof card.sceneId !== 'string' || typeof card.path !== 'string' || typeof card.sha256 !== 'string'
        || !/^[0-9a-f]{64}$/i.test(card.sha256) || !Number.isInteger(card.sizeBytes) || (card.sizeBytes as number) < 0
        || !Number.isInteger(card.width) || !Number.isInteger(card.height)) {
        throw new EditError('EDIT_MEDIA_INVALID', '运行时补位画面记录无效', false, {
          reason: 'runtime_card_record_invalid',
        })
      }
      if (verifyFiles) {
        this.verifyRuntimeCardFile(projectDir, card, ctx)
      }
    }
  }

  private validateSourceMedia(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    timelineCuts: JsonObject[],
    totalMs: number,
  ): void {
    void totalMs
    const probeCache = new Map<string, MediaProbe>()
    for (const timing of timelineCuts) {
      const sourcePath = typeof timing.sourcePath === 'string' ? timing.sourcePath : ''
      const sourceKind = typeof timing.sourceKind === 'string' ? timing.sourceKind : ''
      if (!sourcePath) continue
      if (sourceKind === 'runtime_card') continue
      const probe = this.probeProjectMedia(ctx, projectDir, sourcePath, probeCache)
      const width = Number(timing.width)
      const height = Number(timing.height)
      if (!probe.width || !probe.height || probe.width !== width || probe.height !== height) {
        throw new EditError('EDIT_RESOLUTION_MISMATCH', `镜头素材 ${sourcePath} 实际分辨率与剪辑决策记录不一致`, false, {
          reason: 'source_resolution_mismatch',
          path: sourcePath,
          expectedWidth: width,
          expectedHeight: height,
          actualWidth: probe.width ?? null,
          actualHeight: probe.height ?? null,
        })
      }
    }
  }

  private verifyStoredEditFiles(projectDir: ProjectDirInfo, doc: JsonObject): void {
    const meta = isPlainObject(doc.metadata) ? doc.metadata : null
    if (!meta) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物缺少 metadata')
    const cuts = Array.isArray(doc.cuts) ? doc.cuts.filter(isPlainObject) : []
    if (cuts.length === 0) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物缺少有效 cuts')
    const timeline = isPlainObject(meta.timeline) ? meta.timeline : null
    if (!timeline) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物缺少时间轴记录')
    const totalMs = Number(timeline.totalDurationMs)
    if (!Number.isInteger(totalMs) || totalMs <= 0) {
      throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策时间轴时长无效')
    }
    const subtitles = isPlainObject(meta.subtitles) ? meta.subtitles : null
    if (!subtitles || typeof subtitles.path !== 'string') {
      throw new EditError('EDIT_SUBTITLE_INVALID', '剪辑决策产物缺少字幕文件记录', false, {
        reason: 'subtitle_record_missing',
      })
    }
    this.verifySubtitleFile(projectDir, meta, totalMs)
    const audioMix = isPlainObject(meta.audioMix) ? meta.audioMix : null
    if (!audioMix || typeof audioMix.path !== 'string') {
      throw new EditError('EDIT_AUDIO_MISSING', '剪辑决策产物缺少混合音频记录', false, {
        reason: 'audio_mix_record_missing',
      })
    }
    this.verifyAudioMixFile(projectDir, audioMix, totalMs)
    const cards = Array.isArray(meta.runtimeCards) ? meta.runtimeCards.filter(isPlainObject) : []
    for (const card of cards) {
      this.verifyRuntimeCardFile(projectDir, card)
    }
    const timelineCuts = Array.isArray(timeline.cuts) ? timeline.cuts.filter(isPlainObject) : []
    if (timelineCuts.length !== cuts.length) {
      throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策镜头记录与时间轴不一致')
    }
    for (let index = 0; index < timelineCuts.length; index += 1) {
      const timing = timelineCuts[index]
      const sourceKind = typeof timing.sourceKind === 'string' ? timing.sourceKind : ''
      const sourcePath = typeof timing.sourcePath === 'string' ? timing.sourcePath : ''
      if (!sourcePath) continue
      if (sourceKind === 'runtime_card') {
        const card = cards.find((item) => item.path === sourcePath)
        if (!card) {
          throw new EditError('EDIT_MEDIA_MISSING', `镜头 ${String(timing.sceneId ?? index + 1)} 缺少运行时补位画面`, false, {
            reason: 'runtime_card_missing',
            path: sourcePath,
          })
        }
        continue
      }
      const absolute = this.safeAbsoluteMediaPath(projectDir.projectRoot, sourcePath)
      if (!existsSync(absolute)) {
        const errorCode: EditErrorCode = /\.(wav|mp3|aac|m4a)$/i.test(sourcePath) ? 'EDIT_AUDIO_MISSING' : 'EDIT_MEDIA_MISSING'
        throw new EditError(errorCode, `剪辑决策引用的媒体文件不存在：${sourcePath}`, false, {
          reason: 'media_file_missing',
          path: sourcePath,
        })
      }
    }
  }

  private verifySubtitleFile(projectDir: ProjectDirInfo, meta: JsonObject, totalMs: number): void {
    const subtitles = isPlainObject(meta.subtitles) ? meta.subtitles : null
    if (!subtitles || typeof subtitles.path !== 'string') {
      throw new EditError('EDIT_SUBTITLE_INVALID', '剪辑决策缺少字幕文件记录', false, {
        reason: 'subtitle_record_missing',
      })
    }
    const relativePath = subtitles.path
    const target = this.resolveSafeProjectFile(projectDir.projectRoot, relativePath)
    if (!existsSync(target)) {
      throw new EditError('EDIT_MEDIA_MISSING', `字幕文件不存在：${relativePath}`, false, {
        reason: 'subtitle_file_missing',
        path: relativePath,
      })
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new EditError('EDIT_SUBTITLE_INVALID', `无法读取字幕文件：${relativePath}`, false, {
        reason: 'subtitle_file_unreadable',
      })
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件必须是普通文件', false, {
        reason: 'subtitle_file_unsafe',
      })
    }
    if (stat.size > MAX_ARTIFACT_BYTES) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件超过大小上限', false, {
        reason: 'subtitle_file_too_large',
      })
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new EditError('EDIT_SUBTITLE_INVALID', '读取字幕文件失败', false, {
        reason: 'subtitle_file_unreadable',
      })
    }
    let parsed: CueTiming[]
    try {
      parsed = parseSrt(raw.toString('utf8'))
    } catch (cause) {
      throw new EditError('EDIT_SUBTITLE_INVALID', `字幕文件格式无效：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`, false, {
        reason: 'subtitle_parse_failed',
      })
    }
    if (parsed.length === 0) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件不包含任何条目', false, {
        reason: 'subtitle_empty',
      })
    }
    this.validateSubtitleBounds(parsed, totalMs)
    const recordedCues = Array.isArray(subtitles.cues) ? subtitles.cues.filter(isPlainObject) : []
    if (recordedCues.length !== parsed.length) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件条目数量与剪辑决策记录不一致', false, {
        reason: 'subtitle_cue_mismatch',
      })
    }
    for (let index = 0; index < parsed.length; index += 1) {
      const cue = parsed[index]
      const recorded = recordedCues[index]
      if (cue.index !== Number(recorded.index) || cue.startMs !== Number(recorded.startMs) || cue.endMs !== Number(recorded.endMs) || cue.text !== recorded.text) {
        throw new EditError('EDIT_SUBTITLE_INVALID', `字幕文件第 ${index + 1} 条与剪辑决策记录不一致`, false, {
          reason: 'subtitle_cue_mismatch',
          cueIndex: index + 1,
        })
      }
    }
    if (typeof subtitles.sha256 !== 'string' || sha256Buffer(raw) !== subtitles.sha256.toLowerCase()) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件哈希与剪辑决策记录不一致', false, {
        reason: 'subtitle_hash_mismatch',
        path: relativePath,
      })
    }
    if (typeof subtitles.sizeBytes !== 'number' || subtitles.sizeBytes !== raw.length) {
      throw new EditError('EDIT_SUBTITLE_INVALID', '字幕文件大小与剪辑决策记录不一致', false, {
        reason: 'subtitle_size_mismatch',
        path: relativePath,
      })
    }
  }

  private verifyAudioMixFile(projectDir: ProjectDirInfo, audioMix: JsonObject, totalMs: number): void {
    const relativePath = String(audioMix.path)
    const target = this.resolveSafeProjectFile(projectDir.projectRoot, relativePath)
    if (!existsSync(target)) {
      throw new EditError('EDIT_AUDIO_MISSING', `混合音频文件不存在：${relativePath}`, false, {
        reason: 'mixed_audio_missing',
        path: relativePath,
      })
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new EditError('EDIT_MEDIA_INVALID', `无法读取混合音频文件：${relativePath}`, false, {
        reason: 'audio_file_unreadable',
        path: relativePath,
      })
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new EditError('EDIT_MEDIA_INVALID', '混合音频必须是普通文件', false, {
        reason: 'audio_file_unsafe',
        path: relativePath,
      })
    }
    if (stat.size > MAX_MEDIA_BYTES) {
      throw new EditError('EDIT_MEDIA_INVALID', '混合音频文件超过大小上限', false, {
        reason: 'audio_file_too_large',
        path: relativePath,
      })
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new EditError('EDIT_MEDIA_INVALID', '读取混合音频文件失败', false, {
        reason: 'audio_file_unreadable',
        path: relativePath,
      })
    }
    if (typeof audioMix.sha256 !== 'string' || sha256Buffer(raw) !== audioMix.sha256.toLowerCase()) {
      throw new EditError('EDIT_MEDIA_INVALID', '混合音频文件哈希与剪辑决策记录不一致', false, {
        reason: 'audio_hash_mismatch',
        path: relativePath,
      })
    }
    if (typeof audioMix.sizeBytes !== 'number' || audioMix.sizeBytes !== raw.length) {
      throw new EditError('EDIT_MEDIA_INVALID', '混合音频文件大小与剪辑决策记录不一致', false, {
        reason: 'audio_size_mismatch',
        path: relativePath,
      })
    }
    const probe = this.probeAbsoluteMedia(target, relativePath)
    if (!probe.hasAudio || !probe.durationSeconds || probe.durationSeconds <= 0) {
      throw new EditError('EDIT_AUDIO_MISSING', `混合音频文件没有有效音轨：${relativePath}`, false, {
        reason: 'mixed_audio_stream_missing',
        path: relativePath,
      })
    }
    const totalSeconds = totalMs / 1000
    if (Math.abs(probe.durationSeconds - totalSeconds) > 0.25) {
      throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', `混合音频实际时长 ${round3(probe.durationSeconds)}s 与时间轴 ${round3(totalSeconds)}s 不一致`, false, {
        reason: 'mixed_audio_duration_mismatch',
        actualDurationSeconds: round3(probe.durationSeconds),
        expectedDurationSeconds: round3(totalSeconds),
      })
    }
    if (typeof audioMix.durationSeconds === 'number' && Math.abs(audioMix.durationSeconds - probe.durationSeconds) > 0.2) {
      throw new EditError('EDIT_MEDIA_DURATION_MISMATCH', '混合音频记录时长与实际时长不一致', false, {
        reason: 'mixed_audio_recorded_duration_mismatch',
      })
    }
  }

  private verifyRuntimeCardFile(projectDir: ProjectDirInfo, card: JsonObject, ctx?: EditContextData): void {
    const relativePath = typeof card.path === 'string' ? card.path : ''
    if (!relativePath) {
      throw new EditError('EDIT_MEDIA_INVALID', '运行时补位画面缺少路径')
    }
    const target = this.resolveSafeProjectFile(projectDir.projectRoot, relativePath)
    if (!existsSync(target)) {
      throw new EditError('EDIT_MEDIA_MISSING', `运行时补位画面不存在：${relativePath}`, false, {
        reason: 'runtime_card_missing',
        path: relativePath,
      })
    }
    const bytes = this.readSafeMediaFile(projectDir.projectRoot, relativePath, 'EDIT_MEDIA_MISSING', 'runtime_card')
    if (typeof card.sha256 !== 'string' || sha256Buffer(bytes) !== card.sha256.toLowerCase()) {
      throw new EditError('EDIT_MEDIA_INVALID', `运行时补位画面哈希不一致：${relativePath}`, false, {
        reason: 'runtime_card_hash_mismatch',
        path: relativePath,
      })
    }
    if (typeof card.sizeBytes !== 'number' || card.sizeBytes !== bytes.length) {
      throw new EditError('EDIT_MEDIA_INVALID', `运行时补位画面大小不一致：${relativePath}`, false, {
        reason: 'runtime_card_size_mismatch',
        path: relativePath,
      })
    }
    const probe = this.probeAbsoluteMedia(target, relativePath)
    if (!probe.hasVideo || probe.width !== Number(card.width) || probe.height !== Number(card.height)) {
      throw new EditError('EDIT_RESOLUTION_MISMATCH', `运行时补位画面实际分辨率与记录不一致：${relativePath}`, false, {
        reason: 'runtime_card_resolution_mismatch',
        path: relativePath,
        actualWidth: probe.width ?? null,
        actualHeight: probe.height ?? null,
        expectedWidth: card.width,
        expectedHeight: card.height,
      })
    }
    if (ctx) {
      this.assertAspectRatio(ctx, String(card.sceneId ?? ''), null, Number(card.width), Number(card.height))
    }
  }

  private readSafeMediaFile(projectRoot: string, relativePath: string, code: EditErrorCode, label: string): Buffer {
    if (!isSafeRelativePath(relativePath)) {
      throw new EditError(code, `${label} 路径不安全`)
    }
    const target = this.resolveSafeProjectFile(projectRoot, relativePath)
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new EditError(code, `${label} 必须是普通文件`, false, { reason: `${label}_unsafe`, path: relativePath })
    }
    if (stat.size > MAX_MEDIA_BYTES) {
      throw new EditError(code, `${label} 超过大小上限`, false, { reason: `${label}_too_large`, path: relativePath })
    }
    return readFileSync(target)
  }

  private resolveSafeProjectFile(projectRoot: string, relativePath: string): string {
    if (!isSafeRelativePath(relativePath)) {
      throw new EditError('EDIT_MEDIA_INVALID', '媒体路径必须是项目内安全相对路径')
    }
    const root = realpathSync(projectRoot)
    const target = resolve(root, ...relativePath.split('/'))
    if (!isPathInside(root, target) || target === root) {
      throw new EditError('EDIT_MEDIA_INVALID', '媒体路径超出项目目录')
    }
    return target
  }

  private safeAbsoluteMediaPath(projectRoot: string, relativePath: string): string {
    const target = this.resolveSafeProjectFile(projectRoot, relativePath)
    const root = realpathSync(projectRoot)
    let cursor = root
    for (const segment of relativePath.split('/').slice(0, -1)) {
      cursor = resolve(cursor, segment)
      if (!existsSync(cursor)) break
      const stat = lstatSync(cursor)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new EditError('EDIT_MEDIA_INVALID', '媒体路径包含不安全的目录或符号链接')
      }
    }
    if (!existsSync(target)) {
      const errorCode: EditErrorCode = /\.(wav|mp3|aac|m4a)$/i.test(relativePath) ? 'EDIT_AUDIO_MISSING' : 'EDIT_MEDIA_MISSING'
      throw new EditError(errorCode, `媒体文件不存在：${relativePath}`, false, {
        reason: 'media_file_missing',
        path: relativePath,
      })
    }
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new EditError('EDIT_MEDIA_INVALID', `媒体必须是普通文件：${relativePath}`, false, {
        reason: 'media_file_unsafe',
        path: relativePath,
      })
    }
    return target
  }

  private probeProjectMedia(
    ctx: EditContextData,
    projectDir: ProjectDirInfo,
    relativePath: string,
    cache: Map<string, MediaProbe>,
  ): MediaProbe {
    void ctx
    const existing = cache.get(relativePath)
    if (existing) return existing
    const target = this.safeAbsoluteMediaPath(projectDir.projectRoot, relativePath)
    const probe = this.probeAbsoluteMedia(target, relativePath)
    cache.set(relativePath, probe)
    return probe
  }

  private probeAbsoluteMedia(absolutePath: string, displayPath: string): MediaProbe {
    let stdout: string
    try {
      stdout = execFileSync(this.ffprobePath, [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absolutePath,
      ], {
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (cause) {
      const code = isPlainObject(cause) && typeof cause.code === 'string' ? cause.code : ''
      if (code === 'ENOENT') {
        throw new EditError('EDIT_PROBE_FAILED', '本机缺少 ffprobe，无法测量真实媒体时长和分辨率', false, {
          reason: 'ffprobe_missing',
          path: displayPath,
        })
      }
      const stderr = extractProcessStderr(cause)
      throw new EditError('EDIT_MEDIA_INVALID', `无法探测媒体文件：${displayPath}${stderr ? `（${redactBridgeText(stderr)}）` : ''}`, false, {
        reason: 'media_probe_failed',
        path: displayPath,
      })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new EditError('EDIT_MEDIA_INVALID', `ffprobe 输出不是有效 JSON：${displayPath}`, false, {
        reason: 'media_probe_failed',
        path: displayPath,
      })
    }
    if (!isPlainObject(parsed)) {
      throw new EditError('EDIT_MEDIA_INVALID', `ffprobe 输出结构无效：${displayPath}`, false, {
        reason: 'media_probe_failed',
        path: displayPath,
      })
    }
    const streams = Array.isArray(parsed.streams) ? parsed.streams.filter(isPlainObject) : []
    const audio = streams.find((stream) => stream.codec_type === 'audio')
    const video = streams.find((stream) => stream.codec_type === 'video' && !(isPlainObject(stream.disposition) && stream.disposition.attached_pic === 1))
    const format = isPlainObject(parsed.format) ? parsed.format : {}
    const candidates = [
      Number(format.duration),
      ...(audio ? [Number(audio.duration)] : []),
      ...(video ? [Number(video.duration)] : []),
    ].filter((value) => Number.isFinite(value) && value > 0)
    const durationSeconds = candidates.length > 0 ? Math.max(...candidates) : undefined
    const width = video && Number(video.width) > 0 ? Number(video.width) : undefined
    const height = video && Number(video.height) > 0 ? Number(video.height) : undefined
    const sampleRate = audio && Number(audio.sample_rate) > 0 ? Number(audio.sample_rate) : undefined
    const channels = audio && Number(audio.channels) > 0 ? Number(audio.channels) : undefined
    return {
      path: displayPath,
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      hasAudio: Boolean(audio),
      hasVideo: Boolean(video),
      ...(sampleRate !== undefined ? { sampleRate } : {}),
      ...(channels !== undefined ? { channels } : {}),
    }
  }

  private validateSubtitleBounds(cues: CueTiming[], totalMs: number): void {
    let previousEnd = 0
    for (const cue of cues) {
      if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs) {
        throw new EditError('EDIT_SUBTITLE_INVALID', `字幕条目 ${cue.index} 时间范围无效`, false, {
          reason: 'subtitle_time_invalid',
          cueIndex: cue.index,
        })
      }
      if (cue.startMs < previousEnd) {
        throw new EditError('EDIT_SUBTITLE_INVALID', `字幕条目 ${cue.index} 与上一条重叠`, false, {
          reason: 'subtitle_overlap',
          cueIndex: cue.index,
        })
      }
      if (cue.endMs > totalMs || cue.startMs > totalMs) {
        throw new EditError('EDIT_SUBTITLE_OUT_OF_BOUNDS', `字幕条目 ${cue.index} 超出成片总时长 ${round3(totalMs / 1000)}s`, false, {
          reason: 'subtitle_out_of_bounds',
          cueIndex: cue.index,
          startMs: cue.startMs,
          endMs: cue.endMs,
          totalMs,
        })
      }
      previousEnd = cue.endMs
    }
  }

  private findEditArtifact(projectId: string, artifactId?: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    if (artifactId) {
      return artifacts.find((item) => item.id === artifactId) ?? null
    }
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private resolveApprovalStatus(
    projectId: string,
    artifact: VideoArtifactRecord,
    doc: JsonObject,
  ): 'not_required' | 'pending' | 'approved' | 'rejected' {
    const meta = isPlainObject(doc.metadata) ? doc.metadata : {}
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    if (meta.approvalStatus === 'approved') {
      const matched = approvals.find((item) => item.decision === 'approved' && item.artifactHash === meta.reviewedArtifactHash)
      if (matched) return 'approved'
    }
    if (meta.approvalStatus === 'not_required') return 'not_required'
    const ownHash = computeEditArtifactHash(artifact)
    const matched = approvals.find((item) => item.artifactHash === ownHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    return 'pending'
  }

  private assertProvidedHashes(context: EditApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      const value = requireHashString(provided.artifactHash, 'artifactHash')
      if (value !== context.artifactHash) {
        throw new EditError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批剪辑决策不一致', false, {
          field: 'artifactHash',
          expected: context.artifactHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      const value = requireHashString(provided.budgetHash, 'budgetHash')
      if (value !== context.budgetHash) {
        throw new EditError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
          field: 'budgetHash',
          expected: context.budgetHash,
        })
      }
    }
  }

  private pickEditRevision(projectId: string, projectDir: ProjectDirInfo, minimum: number): number {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    let revision = Math.max(1, minimum)
    while (true) {
      const relativePath = `artifacts/${ARTIFACT_TYPE}.r${revision}.json`
      const existsInDb = artifacts.some((artifact) => artifact.relativePath === relativePath || artifact.artifactRevision === revision)
      const files = [
        resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${revision}.json`),
        resolve(projectDir.projectRoot, 'assets', 'subtitles', `edit.r${revision}.srt`),
        resolve(projectDir.projectRoot, 'assets', 'audio', `edit.mix.r${revision}.wav`),
        resolve(projectDir.projectRoot, 'assets', 'edit', `runtime-cards.r${revision}`),
      ]
      if (!existsInDb && !files.some((file) => existsSync(file))) return revision
      revision += 1
    }
  }

  private latestStage(projectId: string, stageKey: string): VideoStageRecord | null {
    const stages = this.repo.listStages(projectId).filter((stage) => stage.stageKey === stageKey)
    stages.sort((a, b) => b.stageRevision - a.stageRevision)
    return stages[0] ?? null
  }

  private async readJsonArtifact(project: VideoProjectRecord, artifact: VideoArtifactRecord): Promise<JsonObject> {
    const projectDir = await this.prepareProjectDir(project.id)
    if (!isSafeRelativePath(artifact.relativePath)) {
      throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...artifact.relativePath.split('/'))
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物路径超出项目目录')
    }
    if (!existsSync(target)) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件不存在')
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new EditError('EDIT_ARTIFACT_INVALID', '无法读取剪辑决策产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物必须是普通文件')
    if (stat.size > MAX_ARTIFACT_BYTES) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件超过大小上限')
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new EditError('EDIT_ARTIFACT_INVALID', '读取剪辑决策产物文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件哈希与记录不一致')
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件大小与记录不一致')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) throw new EditError('EDIT_ARTIFACT_INVALID', '剪辑决策产物文件结构无效')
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
          throw new EditError('EDIT_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new EditError('EDIT_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new EditError('EDIT_WORKSPACE_UNAVAILABLE', redactBridgeText(cause instanceof Error ? cause.message : String(cause)))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '剪辑决策产物目录不在项目目录内')
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof EditError) throw cause
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', `无法准备剪辑决策产物目录：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    return { projectRoot, artifactsReal }
  }

  private writeEditFile(projectDir: ProjectDirInfo, revision: number, doc: JsonObject): WrittenEditFile {
    const relativePath = `artifacts/${ARTIFACT_TYPE}.r${revision}.json`
    const targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${revision}.json`)
    if (!isPathInside(projectDir.artifactsReal, targetPath)) throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '剪辑决策产物路径超出项目 artifacts 目录')
    if (existsSync(targetPath)) throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '剪辑决策产物目标文件已存在')
    const content = `${JSON.stringify(doc, null, 2)}\n`
    const tempPath = resolve(projectDir.artifactsReal, `.edit-decisions-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', `写入剪辑决策产物失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    return {
      revision,
      relativePath,
      content,
      sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      targetPath,
    }
  }

  private ensureSafeDirectory(projectRoot: string, directory: string): void {
    const root = realpathSync(projectRoot)
    if (!isPathInside(root, directory) || directory === root) {
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '媒体输出目录超出项目目录')
    }
    const relative = directory.slice(root.length).replace(/^[\\/]+/, '')
    let cursor = root
    try {
      for (const segment of relative.split(/[\\/]+/).filter(Boolean)) {
        cursor = resolve(cursor, segment)
        if (existsSync(cursor)) {
          const stat = lstatSync(cursor)
          if (stat.isSymbolicLink() || !stat.isDirectory()) {
            throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '媒体输出目录不安全')
          }
        } else {
          mkdirSync(cursor, { recursive: true })
        }
      }
    } catch (cause) {
      if (cause instanceof EditError) throw cause
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', `准备媒体输出目录失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
  }

  private writeProjectFileAtomic(projectRoot: string, relativePath: string, data: Buffer): void {
    if (!isSafeRelativePath(relativePath)) {
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '媒体文件路径不安全')
    }
    const root = realpathSync(projectRoot)
    const segments = relativePath.split('/')
    const target = resolve(root, ...segments)
    if (!isPathInside(root, target) || target === root) {
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '媒体文件路径超出项目目录')
    }
    let cursor = root
    try {
      for (const segment of segments.slice(0, -1)) {
        cursor = resolve(cursor, segment)
        if (existsSync(cursor)) {
          const stat = lstatSync(cursor)
          if (stat.isSymbolicLink() || !stat.isDirectory()) {
            throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', '媒体输出目录不安全')
          }
        } else {
          mkdirSync(cursor, { recursive: true })
        }
      }
      const parent = dirname(target)
      const temp = resolve(parent, `.${basename(target)}.${randomUUID()}.tmp`)
      writeFileSync(temp, data, { flag: 'wx' })
      renameSync(temp, target)
    } catch (cause) {
      if (cause instanceof EditError) throw cause
      throw new EditError('EDIT_ARTIFACT_WRITE_FAILED', `写入媒体文件失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
  }

  private carryContextMeta(oldMeta: JsonObject): JsonObject {
    const out: JsonObject = {}
    for (const key of [
      'assetManifestArtifactId',
      'assetManifestArtifactRevision',
      'assetManifestArtifactHash',
      'assetManifestInputHash',
      'assetManifestReviewedArtifactHash',
      'assetManifestApprovalId',
      'scenePlanArtifactId',
      'scenePlanArtifactRevision',
      'scenePlanArtifactRelativePath',
      'scenePlanArtifactSha256',
      'scenePlanInputHash',
      'scenePlanReviewedArtifactHash',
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
      'schemaHashes',
      'renderRuntime',
      'renderer_family',
      'proposal_render_runtime',
      'delivery_promise',
      'rendererSelection',
      'targetDurationSeconds',
      'target_duration_seconds',
      'aspectRatio',
      'fps',
      'language',
      'timingSource',
      'timeline',
      'subtitles',
      'audioMix',
      'mediaProbes',
      'runtimeCards',
      'narrationSegments',
      'cutCount',
      'musicStatus',
      'musicAssetId',
      'editTools',
    ]) {
      if (oldMeta[key] !== undefined) out[key] = oldMeta[key]
    }
    return out
  }

  private removeWrittenFile(written: WrittenEditFile): void {
    try { rmSync(written.targetPath, { force: true }) } catch { /* best effort */ }
  }

  private cleanupGeneratedFiles(projectDir: ProjectDirInfo, files: EditGeneratedFiles): void {
    if (files.artifact) this.removeWrittenFile(files.artifact)
    for (const relativePath of [files.mixPath, files.subtitlePath, ...files.cardPaths]) {
      if (!relativePath) continue
      try {
        rmSync(resolve(projectDir.projectRoot, ...relativePath.split('/')), { force: true })
      } catch { /* best effort */ }
    }
  }

  private mapWriteError(cause: unknown): unknown {
    if (cause instanceof EditError) return cause
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    return new EditError('EDIT_ARTIFACT_WRITE_FAILED', `保存剪辑决策产物失败：${message}`)
  }
}

function extractAssetContext(bundle: AssetArtifactBundle): EditAssetContext {
  const manifest = bundle.assetManifest
  const metaRaw = isPlainObject(manifest.metadata) ? manifest.metadata : {}
  const assets = Array.isArray(manifest.assets) ? manifest.assets.filter(isPlainObject) : []
  const assetById = new Map<string, JsonObject>()
  for (const asset of assets) {
    if (typeof asset.id === 'string' && asset.id.trim()) assetById.set(asset.id.trim(), asset)
  }
  const assetHashesRaw = isPlainObject(metaRaw.assetHashes) ? metaRaw.assetHashes : {}
  const normalizedHashes: Record<string, JsonObject> = {}
  for (const [key, value] of Object.entries(assetHashesRaw)) {
    if (isPlainObject(value)) normalizedHashes[key] = value
  }
  return {
    asset: manifest,
    meta: metaRaw,
    assets,
    assetById,
    assetHashById: normalizedHashes,
    narrationBySection: new Map(),
    musicAsset: null,
  }
}

function mapAssetReadError(cause: unknown): EditError {
  if (cause instanceof EditError) return cause
  if (cause instanceof AssetError) {
    if (cause.code === 'ASSET_ARTIFACT_NOT_FOUND') {
      return new EditError('EDIT_BLOCKED', '生成剪辑决策前必须先生成并批准素材清单', false, {
        reason: 'asset_manifest_missing',
        assetCode: cause.code,
      })
    }
    const details = isPlainObject(cause.details) ? cause.details : {}
    const reason = typeof details.reason === 'string' ? details.reason : ''
    const path = typeof details.path === 'string' ? details.path : ''
    const audioLike = /\.(wav|mp3|aac|m4a)$/i.test(path)
    if (reason === 'asset_file_missing') {
      if (audioLike) {
        return new EditError('EDIT_AUDIO_MISSING', `素材清单音频文件缺失：${path}`, false, {
          reason: 'asset_audio_file_missing',
          path,
          assetCode: cause.code,
        })
      }
      return new EditError('EDIT_MEDIA_MISSING', `素材清单媒体文件缺失：${path}`, false, {
        reason: 'asset_media_file_missing',
        path,
        assetCode: cause.code,
      })
    }
    if (reason === 'asset_hash_mismatch' || reason === 'asset_size_mismatch') {
      if (audioLike) {
        return new EditError('EDIT_AUDIO_MISSING', `素材清单音频文件损坏或哈希不一致：${path}`, false, {
          reason: 'asset_audio_hash_mismatch',
          path,
          assetCode: cause.code,
        })
      }
      return new EditError('EDIT_MEDIA_INVALID', `素材清单媒体文件哈希或大小不一致：${path}`, false, {
        reason: 'asset_media_hash_mismatch',
        path,
        assetCode: cause.code,
      })
    }
    if (reason === 'asset_file_unsafe' || reason === 'asset_file_unreadable' || reason === 'asset_file_too_large') {
      return new EditError('EDIT_MEDIA_INVALID', `素材清单媒体文件无效：${path || reason}`, false, {
        reason,
        path: path || null,
        assetCode: cause.code,
      })
    }
    return new EditError('EDIT_BLOCKED', `素材清单不可用：${redactBridgeText(cause.message)}`, cause.retryable, {
      reason: 'asset_manifest_invalid',
      assetCode: cause.code,
    })
  }
  return new EditError('EDIT_BLOCKED', `读取素材清单失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`, false, {
    reason: 'asset_manifest_read_failed',
  })
}

function findSceneVisual(ctx: EditContextData, sceneId: string): JsonObject | null {
  const candidates = ctx.asset.assets.filter((asset) => {
    if (asset.scene_id !== sceneId) return false
    const tool = typeof asset.source_tool === 'string' ? asset.source_tool : ''
    if (tool === 'tts_selector' || tool === 'music_gen') return false
    const type = typeof asset.type === 'string' ? asset.type : ''
    const subtype = typeof asset.subtype === 'string' ? asset.subtype : ''
    if (type === 'audio' || type === 'narration' || type === 'music' || type === 'sfx') return false
    if (subtype === 'narration' || subtype === 'music' || subtype === 'sfx') return false
    const format = typeof asset.format === 'string' ? asset.format.toLowerCase() : ''
    return format === 'png' || format === 'mp4'
  })
  if (candidates.length === 0) return null
  return candidates.find((asset) => asset.format === 'mp4') ?? candidates[0]
}


function computeEditArtifactHash(input: { artifactRevision: number; relativePath: string; sha256: string }): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: input.artifactRevision,
    relativePath: input.relativePath,
    sha256: input.sha256,
  }))
}

function computeEditInputHash(input: {
  project: VideoProjectRecord
  assetBundle: AssetArtifactBundle
  assetMeta: JsonObject
  scenePlanArtifact: VideoArtifactRecord
  scenePlanMeta: JsonObject
  scriptArtifact: VideoArtifactRecord
  scriptMeta: JsonObject
  approvedProposal: ApprovedProposalContext
  schema: LoadedSchema
  targetDurationSeconds: number
  aspectRatio: string
  fps: number
  language: string
  renderRuntime: RenderRuntimeName
}): string {
  const settings = isPlainObject(input.project.settings) ? input.project.settings : {}
  return sha256Hex(canonicalJson({
    pipeline: input.project.pipeline,
    title: input.project.title,
    settings: stripSecretKeys(settings),
    assetManifest: {
      artifactId: input.assetBundle.artifact.id,
      artifactRevision: input.assetBundle.artifact.artifactRevision,
      relativePath: input.assetBundle.artifact.relativePath,
      sha256: input.assetBundle.artifact.sha256,
      artifactHash: input.assetBundle.artifactHash,
      inputHash: typeof input.assetMeta.inputHash === 'string' ? input.assetMeta.inputHash : null,
      reviewedArtifactHash: typeof input.assetMeta.reviewedArtifactHash === 'string' ? input.assetMeta.reviewedArtifactHash : null,
      approvalId: typeof input.assetMeta.approvalId === 'string' ? input.assetMeta.approvalId : null,
    },
    scenePlan: {
      artifactId: input.scenePlanArtifact.id,
      artifactRevision: input.scenePlanArtifact.artifactRevision,
      relativePath: input.scenePlanArtifact.relativePath,
      sha256: input.scenePlanArtifact.sha256,
      inputHash: typeof input.scenePlanMeta.inputHash === 'string' ? input.scenePlanMeta.inputHash : null,
      reviewedArtifactHash: typeof input.scenePlanMeta.reviewedArtifactHash === 'string' ? input.scenePlanMeta.reviewedArtifactHash : null,
    },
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
    schemaHashes: { edit_decisions: input.schema.sha256 },
    targetDurationSeconds: input.targetDurationSeconds,
    aspectRatio: input.aspectRatio,
    fps: input.fps,
    language: input.language,
    renderRuntime: input.renderRuntime,
  }))
}

function docTimelineObject(doc: JsonObject): JsonObject {
  const meta = isPlainObject(doc.metadata) ? doc.metadata : {}
  return isPlainObject(meta.timeline) ? meta.timeline : {}
}

function extractNarrationSegments(doc: JsonObject): JsonObject[] {
  const audio = isPlainObject(doc.audio) ? doc.audio : {}
  const narration = isPlainObject(audio.narration) ? audio.narration : {}
  return Array.isArray(narration.segments) ? narration.segments.filter(isPlainObject) : []
}

function allocateIntegerMs(totalMs: number, weights: number[]): number[] {
  if (weights.length === 0) return []
  const count = weights.length
  if (totalMs < count) {
    throw new EditError('EDIT_QUALITY_INSUFFICIENT', '时间轴过短，无法为非空片段分配至少 1ms', false, {
      reason: 'timeline_too_short',
      totalMs,
      partCount: count,
    })
  }
  const safeWeights = weights.map((weight) => (Number.isFinite(weight) && weight > 0 ? weight : 0))
  const sum = safeWeights.reduce((acc, item) => acc + item, 0)
  if (sum <= 0) {
    const base = Math.floor(totalMs / count)
    const remainder = totalMs - base * count
    return safeWeights.map((_, index) => base + (index === count - 1 ? remainder : 0))
  }
  const durations = safeWeights.map((weight) => Math.max(1, Math.floor((totalMs * weight) / sum)))
  let sumDurations = durations.reduce((acc, item) => acc + item, 0)
  let cursor = count - 1
  while (sumDurations < totalMs) {
    durations[cursor] += 1
    sumDurations += 1
    cursor = cursor > 0 ? cursor - 1 : count - 1
  }
  while (sumDurations > totalMs) {
    let largestIndex = 0
    for (let index = 1; index < count; index += 1) {
      if (durations[index] > durations[largestIndex]) largestIndex = index
    }
    if (durations[largestIndex] <= 1) {
      throw new EditError('EDIT_QUALITY_INSUFFICIENT', '无法在保持片段非空的前提下分配时间轴', false, {
        reason: 'timeline_allocation_failed',
      })
    }
    durations[largestIndex] -= 1
    sumDurations -= 1
  }
  return durations
}

function toolMixTotalSeconds(sections: SectionTiming[]): number {
  if (sections.length === 0) return 0
  return round3(sections[sections.length - 1].endMs / 1000)
}

function extractTimelineSections(
  scenes: SceneTiming[],
  ctx: EditContextData,
): Array<{ sectionId: string; startMs: number; endMs: number; durationMs: number; text: string }> {
  const result: Array<{ sectionId: string; startMs: number; endMs: number; durationMs: number; text: string }> = []
  const seen = new Set<string>()
  for (const scene of scenes) {
    if (seen.has(scene.sectionId)) continue
    seen.add(scene.sectionId)
    const section = ctx.scriptSections.find((item) => typeof item.id === 'string' && item.id.trim() === scene.sectionId)
    const startMs = scene.startMs
    const endMs = scene.endMs
    result.push({
      sectionId: scene.sectionId,
      startMs,
      endMs,
      durationMs: endMs - startMs,
      text: typeof section?.text === 'string' ? section.text.trim() : '',
    })
  }
  return result
}

function splitSubtitleCues(text: string): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const isEnglish = /^[A-Za-z0-9\s.,!?'"():;%+-]+$/.test(trimmed) && /[A-Za-z]{2,}/.test(trimmed)
  const maxUnits = isEnglish ? 10 : SUBTITLE_MAX_UNITS
  const clauses = trimmed.match(/[^。！？；，、,.!?;]+[。！？；，、,.!?;]?/g)?.map((item) => item.trim()).filter(Boolean) ?? [trimmed]
  const pieces: string[] = []
  for (const clause of clauses) {
    if (isEnglish) {
      const words = clause.split(/\s+/).filter(Boolean)
      if (words.length <= maxUnits) {
        pieces.push(clause)
        continue
      }
      for (let index = 0; index < words.length; index += maxUnits) {
        pieces.push(words.slice(index, index + maxUnits).join(' '))
      }
    } else {
      const chars = Array.from(clause)
      if (chars.length <= maxUnits) {
        pieces.push(clause)
        continue
      }
      for (let index = 0; index < chars.length; index += maxUnits) {
        pieces.push(chars.slice(index, index + maxUnits).join(''))
      }
    }
  }
  const cues: string[] = []
  let buffer = ''
  for (const piece of pieces) {
    const next = buffer ? (isEnglish ? `${buffer} ${piece}` : `${buffer}${piece}`) : piece
    const units = isEnglish ? next.split(/\s+/).filter(Boolean).length : Array.from(next).length
    if (buffer && units > maxUnits) {
      cues.push(buffer)
      buffer = piece
    } else {
      buffer = next
    }
  }
  if (buffer) cues.push(buffer)
  return cues.map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

function formatSrtTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  const hours = Math.floor(safe / 3_600_000)
  const minutes = Math.floor((safe % 3_600_000) / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1000)
  const millis = safe % 1000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`
}

function parseSrtTime(value: string): number {
  const match = /^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(value.trim())
  if (!match) throw new Error(`非法 SRT 时间戳：${value}`)
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  const millis = Number(match[4])
  if (minutes >= 60 || seconds >= 60) throw new Error(`非法 SRT 时间戳：${value}`)
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis
}

function renderSrt(cues: CueTiming[]): string {
  return `${cues.map((cue) => `${cue.index}\n${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}\n${cue.text}\n`).join('\n')}`
}

function parseSrt(content: string): CueTiming[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  if (!normalized) return []
  const blocks = normalized.split(/\n{2,}/)
  const cues: CueTiming[] = []
  for (const block of blocks) {
    const lines = block.split('\n')
    if (lines.length < 3) throw new Error('SRT 条目缺少序号、时间轴或文本')
    const index = Number(lines[0].trim())
    if (!Number.isInteger(index) || index <= 0) throw new Error('SRT 条目序号无效')
    const timeLine = lines[1].trim()
    const parts = timeLine.split('-->')
    if (parts.length !== 2) throw new Error('SRT 时间轴格式无效')
    const startMs = parseSrtTime(parts[0])
    const endMs = parseSrtTime(parts[1])
    const text = lines.slice(2).join('\n').trim()
    if (!text) throw new Error('SRT 条目缺少文本')
    cues.push({
      index,
      sectionId: '',
      startMs,
      endMs,
      startSeconds: round3(startMs / 1000),
      endSeconds: round3(endMs / 1000),
      startTime: formatSrtTime(startMs),
      endTime: formatSrtTime(endMs),
      text,
    })
  }
  if (cues.some((cue, index) => cue.index !== index + 1)) throw new Error('SRT 条目序号不连续')
  return cues
}

function normalizeTransition(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!raw) return fallback
  if (raw.includes('cut') || raw === 'none' || raw === 'hard') return 'cut'
  if (raw.includes('wipe')) return 'wipe'
  if (raw.includes('dissolve') || raw.includes('cross')) return 'dissolve'
  if (raw.includes('fade')) return 'fade'
  return fallback
}

function animationForScene(scene: JsonObject): string {
  const shot = isPlainObject(scene.shot_language) ? scene.shot_language : {}
  const movement = typeof shot.camera_movement === 'string' ? shot.camera_movement : ''
  if (movement === 'dolly_in' || movement === 'zoom_in') return 'ken-burns-slow-zoom'
  if (movement === 'pan_left' || movement === 'tracking_left') return 'pan-left'
  if (movement === 'pan_right' || movement === 'tracking_right') return 'pan-right'
  return 'ken-burns-slow-zoom'
}

function resolveRuntimeCardFont(): string | null {
  const candidates: string[] = []
  const pushDir = (dir: string, names: string[]) => {
    for (const name of names) candidates.push(join(dir, name))
  }
  if (process.platform === 'win32') {
    const windir = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows'
    pushDir(join(windir, 'Fonts'), ['msyhbd.ttc', 'msyh.ttc', 'simhei.ttf', 'simsun.ttc'])
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/System/Library/Fonts/PingFang.ttc',
      '/System/Library/Fonts/STHeiti Medium.ttc',
      '/Library/Fonts/Arial Unicode.ttf',
    )
  } else {
    pushDir('/usr/share/fonts', [
      'opentype/noto/NotoSansCJK-Bold.ttc',
      'opentype/noto/NotoSansCJK-Regular.ttc',
      'noto-cjk/NotoSansCJK-Regular.ttc',
      'truetype/wqy/wqy-zenhei.ttc',
      'truetype/noto/NotoSansCJK-Regular.ttc',
    ])
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

function runtimeCardTextUnits(char: string): number {
  if (/\s/.test(char)) return 0.35
  if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(char)) return 1
  if (/[A-Za-z0-9]/.test(char)) return 0.58
  return 0.5
}

function wrapRuntimeCardText(text: string, maxUnits: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const closingPunctuation = /[，。！？；：、）》】」』”’%.,!?;:)]/
  const lines: string[] = []
  let current = ''
  let units = 0
  for (const char of normalized) {
    const width = runtimeCardTextUnits(char)
    if (current && units + width > maxUnits && !closingPunctuation.test(char)) {
      lines.push(current.trimEnd())
      current = ''
      units = 0
    }
    current += char
    units += width
  }
  if (current.trim()) lines.push(current.trim())
  return lines
}

function parseAspectRatio(aspect: string): { width: number; height: number } {
  const match = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(aspect.trim())
  if (match) {
    const width = Number(match[1])
    const height = Number(match[2])
    if (width > 0 && height > 0) return { width, height }
  }
  return { width: 16, height: 9 }
}

function resolutionForAspect(aspect: string): { width: number; height: number } {
  switch (aspect) {
    case '9:16': return { width: 720, height: 1280 }
    case '1:1': return { width: 1024, height: 1024 }
    case '4:5': return { width: 1024, height: 1280 }
    case '4:3': return { width: 1024, height: 768 }
    case '16:9':
    default:
      return { width: 1280, height: 720 }
  }
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return cleaned || 'item'
}

function extractProcessStderr(cause: unknown): string {
  if (!isPlainObject(cause)) return ''
  const raw = cause.stderr
  if (typeof raw === 'string') return raw.trim().slice(0, 500)
  if (raw instanceof Uint8Array) return Buffer.from(raw).toString('utf8').trim().slice(0, 500)
  return ''
}

function stripSystemMetadata(meta: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!SYSTEM_METADATA_KEYS.includes(key)) out[key] = value
  }
  return out
}

function requireHashString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
    throw new EditError('APPROVAL_HASH_MISMATCH', `${field} 必须是非空哈希字符串`)
  }
  return value.trim()
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 1000) / 1000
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

function isSafeRelativePath(value: string): boolean {
  if (!value || typeof value !== 'string' || isAbsolute(value) || value.includes('\\') || value.includes('\0')) return false
  const segments = value.split('/')
  return segments.every((segment) => segment && segment !== '.' && segment !== '..')
}

function isRenderRuntime(value: string): value is RenderRuntimeName {
  return value === 'remotion' || value === 'hyperframes' || value === 'ffmpeg'
}

function sha256Buffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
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
