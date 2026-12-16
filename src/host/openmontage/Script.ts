import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import { PipelineServiceError, validateJsonSchema, type PipelineManifestView, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ResearchBriefService, ResearchError } from './ResearchBrief'
import { ProposalError, type ApprovedProposalContext, type ProposalService } from './Proposal'
import { LocalSapiNarrationMeasurer, ScriptTtsError, normalizeScriptTtsLanguage, type ScriptTtsMeasurer, type ScriptTtsMeasureRequest, type ScriptTtsMeasureResult } from './ScriptTts'
import type {
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type ArcRole = 'hook' | 'setup' | 'build' | 'climax' | 'landing'

const STAGE_KEY = 'script'
const ARTIFACT_TYPE = 'script'
const SCRIPT_SCHEMA_RELATIVE = 'schemas/artifacts/script.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024
const MIN_SECTIONS = 3
const ARC_ROLES: ArcRole[] = ['hook', 'setup', 'build', 'climax', 'landing']
const ROLE_WEIGHTS: Record<ArcRole, number> = {
  hook: 0.20,
  setup: 0.14,
  build: 0.28,
  climax: 0.24,
  landing: 0.14,
}
const PAUSE_SPECS: Record<ArcRole, { before: number; after: number }> = {
  hook: { before: 0, after: 0.25 },
  setup: { before: 0.15, after: 0.15 },
  build: { before: 0.1, after: 0.15 },
  climax: { before: 0.2, after: 0.25 },
  landing: { before: 0.15, after: 0.2 },
}
const ROLE_PACE: Record<ArcRole, 'brisk' | 'measured' | 'conversational' | 'slow'> = {
  hook: 'brisk',
  setup: 'measured',
  build: 'conversational',
  climax: 'measured',
  landing: 'conversational',
}
const ROLE_LABELS: Record<ArcRole, { zh: string; en: string }> = {
  hook: { zh: '钩子', en: 'Hook' },
  setup: { zh: '背景', en: 'Setup' },
  build: { zh: '展开', en: 'Build' },
  climax: { zh: '高潮', en: 'Climax' },
  landing: { zh: '收尾', en: 'Landing' },
}
const ROLE_ENERGY: Record<ArcRole, { zh: string; en: string }> = {
  hook: { zh: '中高，直接抛出证据', en: 'Medium-high, lead with evidence' },
  setup: { zh: '平稳，交代问题和背景', en: 'Steady, frame the question' },
  build: { zh: '中速，逐步展开证据', en: 'Moderate, build the evidence' },
  climax: { zh: '集中强调，突出对比', en: 'Focused, highlight the contrast' },
  landing: { zh: '收束，给出可执行动作', en: 'Calm, close with an action' },
}
const ROLE_SPEAKER: Record<ArcRole, { zh: string; en: string }> = {
  hook: { zh: '开头直接、清晰，先停顿半拍再报出数字', en: 'Open clearly and pause briefly before the number' },
  setup: { zh: '语气平和，像在和观众确认问题', en: 'Calm and conversational, inviting the viewer in' },
  build: { zh: '节奏稳定，每一句都落在证据上', en: 'Steady pacing, landing each line on evidence' },
  climax: { zh: '放慢一点，重读关键对比和数字', en: 'Slow slightly and stress the key contrast' },
  landing: { zh: '放轻收尾，把重点落在行动建议上', en: 'Lighten the close and land on the action' },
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
  'reviewedScriptRevision',
  'approvedArtifactHash',
  'previousArtifactId',
  'previousArtifactRevision',
  'scriptRevision',
  'inputHash',
  'proposalArtifactId',
  'proposalArtifactRevision',
  'proposalArtifactHash',
  'proposalInputHash',
  'proposalBudgetHash',
  'renderRuntime',
  'researchArtifactId',
  'researchArtifactRevision',
  'researchSha256',
  'schemaHashes',
  'targetDurationSeconds',
  'ttsMeasurement',
]

export type ScriptErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'SCRIPT_STAGE_UNAVAILABLE'
  | 'SCRIPT_SCHEMA_UNAVAILABLE'
  | 'SCRIPT_SCHEMA_INVALID'
  | 'SCRIPT_BLOCKED'
  | 'SCRIPT_QUALITY_INSUFFICIENT'
  | 'SCRIPT_CITATION_MISSING'
  | 'SCRIPT_APPROVAL_INVALID'
  | 'SCRIPT_APPROVAL_REQUIRED'
  | 'SCRIPT_ARTIFACT_NOT_FOUND'
  | 'SCRIPT_ARTIFACT_INVALID'
  | 'SCRIPT_ARTIFACT_WRITE_FAILED'
  | 'SCRIPT_WORKSPACE_UNAVAILABLE'
  | 'SCRIPT_SERVICE_UNAVAILABLE'
  | 'SCRIPT_STALE'
  | 'SCRIPT_TTS_UNAVAILABLE'
  | 'SCRIPT_TTS_FAILED'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'INVALID_STATE'

export class ScriptError extends Error {
  constructor(
    readonly code: ScriptErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ScriptError'
  }
}

export interface ScriptServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  proposal: ProposalService
  research?: ResearchBriefService
  tts?: ScriptTtsMeasurer
  now?: () => Date
}

export interface ScriptArtifactBundle {
  artifact: VideoArtifactRecord
  script: JsonObject
  scriptRevision: number
  artifactHash: string
  approvalStatus: 'pending' | 'approved' | 'rejected'
  networkUsed: boolean
  paidCalls: false
}

export interface ScriptGenerateResult extends ScriptArtifactBundle {
  approvalRequired: true
  targetDurationSeconds: number
  ttsMeasurement: JsonObject
}

export interface ScriptReviseResult extends ScriptArtifactBundle {
  previousArtifactId: string
  previousArtifactRevision: number
  targetDurationSeconds: number
  ttsMeasurement: JsonObject
}

export interface ScriptApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  script: JsonObject
  scriptRevision: number
  artifactHash: string
  budgetHash: string
  inputHash: string
}

export interface ScriptFinalizeResult {
  approval: VideoApprovalRecord
  artifact: VideoArtifactRecord
  script: JsonObject
  scriptRevision: number
  reviewedArtifactHash: string
  approvedArtifactHash: string
  networkUsed: false
  paidCalls: false
}

export interface ScriptApprovalInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

export interface ScriptRejectInput {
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

interface WrittenScript {
  revision: number
  relativePath: string
  content: string
  sha256: string
  sizeBytes: number
  targetPath: string
}

interface ResearchDataPoint {
  claim: string
  source_url: string
  source_name: string
  credibility: string
  surprise_factor: string
  usable_as: string
}

interface ConceptInfo {
  conceptId: string
  title: string
  hook: string
  coreMessage: string
  keyPoints: string[]
  cta: string
  tone: string
  targetAudience: string
  narrativeStructure: string
  targetDurationSeconds: number
}

interface ScriptContextData {
  project: VideoProjectRecord
  schema: LoadedSchema
  approvedProposal: ApprovedProposalContext
  researchArtifact: VideoArtifactRecord
  researchBrief: JsonObject
  concept: ConceptInfo
  targetDurationSeconds: number
  inputHash: string
  dataPoints: ResearchDataPoint[]
  dataPointUrls: Set<string>
  authorizedUrls: Set<string>
  questions: string[]
  misconceptions: Array<{ myth: string; reality: string }>
  language: string
  isEnglish: boolean
  ttsVoiceId: string | null
  ttsRemoteConsent: boolean
}

interface ComposedSection {
  role: ArcRole
  text: string
  sourceRef: string
  emphasisWords: string[]
  pace: string
  pauseBefore: number
  pauseAfter: number
}

interface MeasurementSummary {
  [key: string]: unknown
  providerId: string
  voiceId: string
  language: string
  isLocal: boolean
  timingSource: 'tts-measured'
  corrected: boolean
  targetDurationSeconds: number
  measuredSpeechSeconds: number
  pauseSeconds: number
  totalDurationSeconds: number
  deviationPercent: number
  passes: number
  sections: Array<{
    id: string
    role: ArcRole
    speechSeconds: number
    pauseBeforeSeconds: number
    pauseAfterSeconds: number
    startSeconds: number
    endSeconds: number
    providerId: string
    voiceId: string
    rate: number
  }>
}

export class ScriptService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly proposal: ProposalService
  private readonly research: ResearchBriefService
  private readonly tts: ScriptTtsMeasurer
  private readonly now: () => Date

  constructor(options: ScriptServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.proposal = options.proposal
    this.research = options.research ?? new ResearchBriefService({
      repo: options.repo,
      pipeline: options.pipeline,
      workspace: options.workspace,
      ...(options.now ? { now: options.now } : {}),
    })
    this.tts = options.tts ?? new LocalSapiNarrationMeasurer()
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<ScriptGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ScriptError('SCRIPT_BLOCKED', '视频项目已归档，不能生成剧本')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ScriptError('SCRIPT_BLOCKED', `项目状态 ${project.status} 不能生成新剧本`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new ScriptError('SCRIPT_BLOCKED', '项目存在活跃运行，暂不能生成新剧本')
    }
    const ctx = await this.loadContext(project)
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new ScriptError('SCRIPT_BLOCKED', '剧本阶段仍在执行，暂不能重新生成剧本')
    }
    const built = await this.buildGeneratedScript(ctx)
    this.validateScript(built.script, ctx, { requireTiming: true })
    const revision = this.nextScriptRevision(this.repo, projectId)
    const networkUsed = !built.summary.isLocal
    const systemMeta = {
      generationMode: 'offline-grounded-approved-proposal',
      networkUsed,
      paidCalls: false,
      scriptRevision: revision,
      proposalArtifactId: ctx.approvedProposal.artifact.id,
      proposalArtifactRevision: ctx.approvedProposal.artifact.artifactRevision,
      proposalArtifactHash: ctx.approvedProposal.artifactHash,
      proposalInputHash: ctx.approvedProposal.inputHash,
      proposalBudgetHash: ctx.approvedProposal.budgetHash,
      renderRuntime: ctx.approvedProposal.renderRuntime,
      researchArtifactId: ctx.researchArtifact.id,
      researchArtifactRevision: ctx.researchArtifact.artifactRevision,
      researchSha256: ctx.researchArtifact.sha256,
      schemaHashes: { script: ctx.schema.sha256 },
      targetDurationSeconds: ctx.targetDurationSeconds,
      inputHash: ctx.inputHash,
      approvalStatus: 'pending',
      ttsMeasurement: built.summary,
    }
    const script: JsonObject = {
      ...built.script,
      metadata: {
        ...systemMeta,
      },
    }
    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writeScriptFile(projectDir, revision, script)
    const artifactHash = computeScriptArtifactHash({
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
          metadata: { ...systemMeta, scriptRevision: written.revision, artifactHash },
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
          eventType: 'script.generated',
          payload: {
            artifactId: created.id,
            scriptRevision: written.revision,
            artifactHash,
            approvalStatus: 'pending',
            targetDurationSeconds: ctx.targetDurationSeconds,
            ttsDurationSeconds: built.summary.totalDurationSeconds,
            revision: updated.revision,
            networkUsed,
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
      script,
      scriptRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      approvalRequired: true,
      targetDurationSeconds: ctx.targetDurationSeconds,
      ttsMeasurement: built.summary,
      networkUsed,
      paidCalls: false,
    }
  }

  async read(projectId: string, artifactId?: string): Promise<ScriptArtifactBundle> {
    const project = this.requireProject(projectId)
    const artifact = this.findScriptArtifact(projectId, artifactId)
    if (!artifact) throw new ScriptError('SCRIPT_ARTIFACT_NOT_FOUND', '尚未生成剧本产物')
    const script = await this.readJsonArtifact(project, artifact)
    const meta = isPlainObject(script.metadata) ? script.metadata : {}
    const ttsMeasurement = isPlainObject(meta.ttsMeasurement) ? meta.ttsMeasurement : {}
    const networkUsed = meta.networkUsed === true || ttsMeasurement.isLocal === false
    return {
      artifact,
      script,
      scriptRevision: artifact.artifactRevision,
      artifactHash: computeScriptArtifactHash(artifact),
      approvalStatus: this.resolveApprovalStatus(projectId, artifact, script),
      networkUsed,
      paidCalls: false,
    }
  }

  async revise(
    projectId: string,
    artifactId: string,
    scriptInput: unknown,
    options: { expectedArtifactRevision?: number } = {},
  ): Promise<ScriptReviseResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ScriptError('SCRIPT_BLOCKED', '视频项目已归档，不能修改剧本')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ScriptError('SCRIPT_BLOCKED', `项目状态 ${project.status} 不能修改剧本`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new ScriptError('SCRIPT_BLOCKED', '项目存在活跃运行，暂不能修改剧本')
    }
    await this.assertScriptStage(project)
    const target = this.repo.getArtifact(artifactId)
    if (!target || target.projectId !== projectId || target.stageKey !== STAGE_KEY || target.type !== ARTIFACT_TYPE) {
      throw new ScriptError('SCRIPT_ARTIFACT_NOT_FOUND', '剧本产物不存在')
    }
    const latest = this.findScriptArtifact(projectId)
    if (!latest) throw new ScriptError('SCRIPT_ARTIFACT_NOT_FOUND', '尚未生成剧本产物')
    if (target.artifactRevision !== latest.artifactRevision) {
      throw new ScriptError('REVISION_CONFLICT', '只能基于最新剧本版本修改')
    }
    if (options.expectedArtifactRevision !== undefined && options.expectedArtifactRevision !== latest.artifactRevision) {
      throw new ScriptError('REVISION_CONFLICT', `expectedArtifactRevision ${options.expectedArtifactRevision} 已过期，当前为 ${latest.artifactRevision}`)
    }
    if (!isPlainObject(scriptInput)) {
      throw new ScriptError('SCRIPT_SCHEMA_INVALID', 'script 必须是 JSON 对象')
    }
    const ctx = await this.loadContext(project)
    const currentScript = await this.readJsonArtifact(project, latest)
    const nextRevision = this.pickScriptRevision(this.repo, projectId, projectId, latest.artifactRevision)
    const script = deepClone(scriptInput)
    const oldMetadata = isPlainObject(script.metadata) ? script.metadata : {}
    const userMetadata = stripSystemMetadata(oldMetadata)

    const schemaErrors = validateJsonSchema(script, ctx.schema.schema)
    if (schemaErrors.length > 0) {
      throw new ScriptError('SCRIPT_SCHEMA_INVALID', `剧本不符合 script schema：${schemaErrors.slice(0, 5).join('；')}`, false, {
        errors: schemaErrors.slice(0, 20),
      })
    }
    this.validateContentQuality(script, ctx, { requireTiming: false })

    const sections = script.sections as JsonObject[]
    const previousSections = Array.isArray(currentScript.sections) ? currentScript.sections as JsonObject[] : []
    const measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number; role: ArcRole }> = []
    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index]
      const role = detectRole(section) ?? defaultRoleForIndex(index, sections.length)
      const text = String(section.text ?? '').trim()
      if (!text) throw new ScriptError('SCRIPT_SCHEMA_INVALID', '剧本段落文本不能为空')
      const cues = isPlainObject(section.delivery_cues) ? section.delivery_cues : {}
      const pace = typeof cues.pace === 'string' && cues.pace ? cues.pace : ROLE_PACE[role]
      const pauseBefore = finiteNonNegative(cues.pause_before_seconds, defaultPauseBefore(role, ctx.targetDurationSeconds))
      const pauseAfter = finiteNonNegative(cues.pause_after_seconds, defaultPauseAfter(role, ctx.targetDurationSeconds))
      let result: ScriptTtsMeasureResult
      try {
        result = await this.measure(text, {
          text,
          language: ctx.language,
          sectionId: String(section.id ?? `section-${index + 1}`),
          pace,
          ...(ctx.ttsVoiceId ? { voiceId: ctx.ttsVoiceId } : {}),
          remoteConsent: ctx.ttsRemoteConsent,
        })
      } catch (cause) {
        throw this.mapTtsError(cause)
      }
      measurements.push({ result, pauseBefore, pauseAfter, role })
    }
    const timing = applySectionTimings(sections, measurements)
    script.total_duration_seconds = round3(timing.totalSeconds)
    const summary = buildMeasurementSummary(measurements, timing, {
      targetDurationSeconds: ctx.targetDurationSeconds,
      corrected: false,
      passes: 1,
      language: ctx.language,
      sections,
    })
    assertDurationWithinTolerance(timing.totalSeconds, ctx.targetDurationSeconds, summary.passes)
    remapEnhancementTimestamps(sections, previousSections)
    this.validateScript(script, ctx, { requireTiming: true })

    const networkUsed = !summary.isLocal
    const meta = {
      ...userMetadata,
      generationMode: 'user-edited',
      networkUsed,
      paidCalls: false,
      approvalStatus: 'pending',
      previousArtifactId: latest.id,
      previousArtifactRevision: latest.artifactRevision,
      scriptRevision: nextRevision,
      proposalArtifactId: ctx.approvedProposal.artifact.id,
      proposalArtifactRevision: ctx.approvedProposal.artifact.artifactRevision,
      proposalArtifactHash: ctx.approvedProposal.artifactHash,
      proposalInputHash: ctx.approvedProposal.inputHash,
      proposalBudgetHash: ctx.approvedProposal.budgetHash,
      renderRuntime: ctx.approvedProposal.renderRuntime,
      researchArtifactId: ctx.researchArtifact.id,
      researchArtifactRevision: ctx.researchArtifact.artifactRevision,
      researchSha256: ctx.researchArtifact.sha256,
      schemaHashes: { script: ctx.schema.sha256 },
      targetDurationSeconds: ctx.targetDurationSeconds,
      inputHash: ctx.inputHash,
      ttsMeasurement: summary,
    }
    script.metadata = meta
    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writeScriptFile(projectDir, nextRevision, script)
    const artifactHash = computeScriptArtifactHash({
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
          metadata: { ...meta, scriptRevision: written.revision, artifactHash },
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
          eventType: 'script.updated',
          payload: {
            artifactId: created.id,
            scriptRevision: written.revision,
            previousArtifactId: latest.id,
            previousArtifactRevision: latest.artifactRevision,
            artifactHash,
            approvalStatus: 'pending',
            targetDurationSeconds: ctx.targetDurationSeconds,
            ttsDurationSeconds: summary.totalDurationSeconds,
            revision: updated.revision,
            networkUsed,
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
      script,
      scriptRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      previousArtifactId: latest.id,
      previousArtifactRevision: latest.artifactRevision,
      targetDurationSeconds: ctx.targetDurationSeconds,
      ttsMeasurement: summary,
      networkUsed,
      paidCalls: false,
    }
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<ScriptApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new ScriptError('SCRIPT_APPROVAL_INVALID', '当前阶段不是剧本审批阶段')
    const project = this.requireProject(projectId)
    await this.assertScriptStage(project)
    const latest = this.findScriptArtifact(projectId)
    if (!latest) throw new ScriptError('SCRIPT_ARTIFACT_NOT_FOUND', '尚未生成可审批的剧本')
    const script = await this.readJsonArtifact(project, latest)
    let ctx: ScriptContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      if (cause instanceof ScriptError && (cause.code === 'SCRIPT_APPROVAL_REQUIRED' || cause.code === 'SCRIPT_BLOCKED')) {
        throw new ScriptError('SCRIPT_STALE', '项目设置、已批准方案或研究简报已变化，请重新生成剧本', false, {
          originalCode: cause.code,
        })
      }
      throw cause
    }
    const meta = isPlainObject(script.metadata) ? script.metadata : {}
    if (meta.approvalStatus === 'approved') {
      throw new ScriptError('SCRIPT_APPROVAL_INVALID', '当前剧本已批准，不能重复审批')
    }
    if (typeof meta.inputHash === 'string' && meta.inputHash !== ctx.inputHash) {
      throw new ScriptError('SCRIPT_STALE', '项目设置、已批准方案或研究简报已变化，请重新生成剧本')
    }
    this.validateScript(script, ctx, { requireTiming: true })
    const artifactHash = computeScriptArtifactHash(latest)
    return {
      project,
      artifact: latest,
      script,
      scriptRevision: latest.artifactRevision,
      artifactHash,
      budgetHash: sha256Hex(canonicalJson(project.settings.budget ?? null)),
      inputHash: ctx.inputHash,
    }
  }

  async finalizeApproval(input: ScriptApprovalInput): Promise<ScriptFinalizeResult> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ScriptError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ScriptError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ScriptError('INVALID_STATE', '剧本阶段不在等待审批')
    }
    const approvalId = randomUUID()
    const approvedAt = this.now().toISOString()
    const approvedScript = deepClone(context.script)
    const oldMeta = isPlainObject(approvedScript.metadata) ? approvedScript.metadata : {}
    const cleaned = stripSystemMetadata(oldMeta)
    const nextRevision = this.pickScriptRevision(this.repo, input.projectId, input.projectId, context.scriptRevision)
    const baseMeta = {
      generationMode: 'approved-script',
      sourceGenerationMode: typeof oldMeta.generationMode === 'string' ? oldMeta.generationMode : null,
      networkUsed: false,
      paidCalls: false,
      approvalId,
      approvedAt,
      actor: input.actor,
      reviewedArtifactHash: context.artifactHash,
      reviewedScriptRevision: context.scriptRevision,
      scriptRevision: nextRevision,
      proposalArtifactId: typeof oldMeta.proposalArtifactId === 'string' ? oldMeta.proposalArtifactId : null,
      proposalArtifactRevision: typeof oldMeta.proposalArtifactRevision === 'number' ? oldMeta.proposalArtifactRevision : null,
      proposalArtifactHash: typeof oldMeta.proposalArtifactHash === 'string' ? oldMeta.proposalArtifactHash : null,
      proposalInputHash: typeof oldMeta.proposalInputHash === 'string' ? oldMeta.proposalInputHash : null,
      proposalBudgetHash: typeof oldMeta.proposalBudgetHash === 'string' ? oldMeta.proposalBudgetHash : null,
      renderRuntime: typeof oldMeta.renderRuntime === 'string' ? oldMeta.renderRuntime : null,
      researchArtifactId: typeof oldMeta.researchArtifactId === 'string' ? oldMeta.researchArtifactId : null,
      researchArtifactRevision: typeof oldMeta.researchArtifactRevision === 'number' ? oldMeta.researchArtifactRevision : null,
      researchSha256: typeof oldMeta.researchSha256 === 'string' ? oldMeta.researchSha256 : null,
      schemaHashes: isPlainObject(oldMeta.schemaHashes) ? oldMeta.schemaHashes : {},
      targetDurationSeconds: typeof oldMeta.targetDurationSeconds === 'number' ? oldMeta.targetDurationSeconds : null,
      ttsMeasurement: isPlainObject(oldMeta.ttsMeasurement) ? oldMeta.ttsMeasurement : {},
      inputHash: context.inputHash,
      approvalStatus: 'approved',
    }
    approvedScript.metadata = {
      ...cleaned,
      ...baseMeta,
    }
    const projectDir = await this.prepareProjectDir(input.projectId)
    const written = this.writeScriptFile(projectDir, nextRevision, approvedScript)
    const approvedArtifactHash = computeScriptArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    const metadataBase = {
      ...baseMeta,
      scriptRevision: written.revision,
      approvedArtifactHash,
      artifactHash: approvedArtifactHash,
    }
    let result: {
      approval: VideoApprovalRecord
      artifact: VideoArtifactRecord
    }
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
          eventType: 'script.approved',
          payload: {
            approvalId,
            artifactId: created.id,
            scriptRevision: written.revision,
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
      script: approvedScript,
      scriptRevision: written.revision,
      reviewedArtifactHash: context.artifactHash,
      approvedArtifactHash,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async rejectScript(input: ScriptRejectInput): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ScriptError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ScriptError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ScriptError('INVALID_STATE', '剧本阶段不在等待审批')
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
        eventType: 'script.rejected',
        payload: {
          approvalId: approval.id,
          artifactId: context.artifact.id,
          scriptRevision: context.scriptRevision,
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
    const scriptIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (scriptIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= scriptIndex) return
    const latest = this.findScriptArtifact(projectId)
    if (!latest) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '进入剧本后续阶段前必须先生成并批准剧本', false, {
        stageKey,
        reason: 'script_missing',
      })
    }
    let script: JsonObject
    try {
      script = await this.readJsonArtifact(project, latest)
    } catch (cause) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '剧本产物不可用或已被修改，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
    const meta = isPlainObject(script.metadata) ? script.metadata : {}
    if (meta.approvalStatus !== 'approved' || typeof meta.reviewedArtifactHash !== 'string') {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '进入剧本后续阶段前必须批准最新剧本', false, {
        stageKey,
        reason: 'not_approved',
      })
    }
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    const latestApproval = approvals[0]
    if (!latestApproval || latestApproval.decision !== 'approved' || latestApproval.artifactHash !== meta.reviewedArtifactHash) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '剧本审批记录无效或已被驳回，审批失效', false, {
        stageKey,
        reason: 'approval_invalid',
      })
    }
    let approvedProposal: ApprovedProposalContext
    try {
      approvedProposal = await this.proposal.getApprovedProposal(projectId, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '已批准方案已变化或不可用，剧本审批失效', false, {
          stageKey,
          reason: 'proposal_changed',
          proposalCode: cause.code,
        })
      }
      throw cause
    }
    let concept: ConceptInfo
    try {
      concept = resolveSelectedConcept(approvedProposal.packet, project)
    } catch (cause) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '已批准方案缺少有效目标时长，剧本审批失效', false, {
        stageKey,
        reason: 'proposal_changed',
      })
    }
    const researchArtifact = this.latestResearchArtifact(projectId)
    if (!researchArtifact) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '研究简报缺失，剧本审批失效', false, {
        stageKey,
        reason: 'research_missing',
      })
    }
    const currentInputHash = computeScriptInputHash(project, approvedProposal, researchArtifact, concept.targetDurationSeconds)
    if (meta.inputHash !== currentInputHash) {
      throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '项目设置、方案或研究简报已变化，剧本审批失效', false, {
        stageKey,
        reason: 'input_changed',
      })
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ScriptError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new ScriptError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private async assertScriptStage(project: VideoProjectRecord): Promise<PipelineManifestView> {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new ScriptError('SCRIPT_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，剧本阶段不可用', false, { reason })
    }
    const view = loaded.view
    const stage = view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(ARTIFACT_TYPE)) {
      throw new ScriptError('SCRIPT_STAGE_UNAVAILABLE', '项目流水线不包含产出 script 的 script 阶段')
    }
    return view
  }

  private loadSchema(): LoadedSchema {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectoryPath(repoDir)) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取 script schema')
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...SCRIPT_SCHEMA_RELATIVE.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', `缺少 script schema 文件：${SCRIPT_SCHEMA_RELATIVE}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', `无法读取 script schema 文件：${SCRIPT_SCHEMA_RELATIVE}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', '无法解析 script schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', '读取 script schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new ScriptError('SCRIPT_SCHEMA_UNAVAILABLE', 'script schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
  }

  private async loadContext(project: VideoProjectRecord): Promise<ScriptContextData> {
    await this.assertScriptStage(project)
    const schema = this.loadSchema()
    const approvedProposal = await this.resolveApprovedProposal(project.id)
    const research = await this.readValidatedResearch(project)
    const concept = resolveSelectedConcept(approvedProposal.packet, project)
    const dataPoints = extractDataPoints(research.brief)
    if (dataPoints.length < 2) {
      throw new ScriptError('SCRIPT_BLOCKED', '研究简报缺少足够的数据点（至少需要 2 条）来生成有依据的剧本', false, {
        blockingReasons: ['研究简报缺少足够的数据点（至少需要 2 条）'],
      })
    }
    const authorizedUrls = collectAuthorizedUrls(research.brief)
    const dataPointUrls = new Set(dataPoints.map((point) => point.source_url))
    const questions = extractStringArray(isPlainObject(research.brief.audience_insights) ? research.brief.audience_insights.common_questions : undefined)
    const misconceptions = extractMisconceptions(research.brief)
    const rawLanguage = typeof project.settings.language === 'string'
      ? project.settings.language
      : typeof project.settings.scriptLanguage === 'string'
        ? project.settings.scriptLanguage
        : 'zh-CN'
    const language = normalizeScriptTtsLanguage(rawLanguage)
    const settings = isPlainObject(project.settings) ? project.settings : {}
    const ttsVoiceId = typeof settings.ttsVoiceId === 'string' && settings.ttsVoiceId.trim()
      ? settings.ttsVoiceId.trim()
      : null
    const ttsRemoteConsent = settings.ttsRemoteConsent === true
    const inputHash = computeScriptInputHash(project, approvedProposal, research.artifact, concept.targetDurationSeconds)
    return {
      project,
      schema,
      approvedProposal,
      researchArtifact: research.artifact,
      researchBrief: research.brief,
      concept,
      targetDurationSeconds: concept.targetDurationSeconds,
      inputHash,
      dataPoints,
      dataPointUrls,
      authorizedUrls,
      questions,
      misconceptions,
      language,
      isEnglish: language.startsWith('en'),
      ttsVoiceId,
      ttsRemoteConsent,
    }
  }

  private async resolveApprovedProposal(projectId: string): Promise<ApprovedProposalContext> {
    try {
      return await this.proposal.getApprovedProposal(projectId, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        if (cause.code === 'APPROVAL_REQUIRED' || cause.code === 'PROPOSAL_APPROVAL_INVALID') {
          throw new ScriptError('SCRIPT_APPROVAL_REQUIRED', '生成或修订剧本前必须存在已批准且未过期的 AI 创意方案', cause.retryable, {
            proposalCode: cause.code,
            ...(cause.details ? { proposalDetails: cause.details } : {}),
          })
        }
        throw new ScriptError('SCRIPT_BLOCKED', `无法读取已批准方案：${redactBridgeText(cause.message)}`, cause.retryable, {
          proposalCode: cause.code,
        })
      }
      throw cause
    }
  }

  private async readValidatedResearch(project: VideoProjectRecord): Promise<{ artifact: VideoArtifactRecord; brief: JsonObject }> {
    try {
      const result = await this.research.read(project.id)
      this.research.validateResearchBrief(project.id, result.brief)
      return { artifact: result.artifact, brief: result.brief }
    } catch (cause) {
      if (cause instanceof ResearchError) {
        const reasons = cause.code === 'RESEARCH_ARTIFACT_NOT_FOUND'
          ? ['尚未生成研究简报（research_brief），需先完成研究阶段']
          : [redactBridgeText(cause.message)]
        throw new ScriptError('SCRIPT_BLOCKED', `无法生成剧本：${reasons.join('；')}`, cause.retryable, {
          blockingReasons: reasons,
          researchCode: cause.code,
        })
      }
      throw cause
    }
  }

  private async buildGeneratedScript(ctx: ScriptContextData): Promise<{ script: JsonObject; summary: MeasurementSummary }> {
    const measureCache = new Map<string, ScriptTtsMeasureResult>()
    const measureCached = async (request: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult> => {
      const key = `${request.language}|${request.pace ?? ''}|${request.voiceId ?? ''}|${request.remoteConsent ? 'remote' : 'local'}|${request.text}`
      const cached = measureCache.get(key)
      if (cached) return cached
      const result = await this.measure(request.text, request)
      measureCache.set(key, result)
      return result
    }
    const report = await generateMeasuredDraft(ctx, measureCached, (cause) => this.mapTtsError(cause))
    const { sections, drafts, timing, summary, scriptBase } = report
    const finalScript: JsonObject = {
      version: '1.0',
      title: scriptBase.title,
      total_duration_seconds: summary.totalDurationSeconds,
      voice_performance: scriptBase.voicePerformance,
      sections,
    }
    return { script: finalScript, summary: { ...summary, sections: summary.sections.map((item, index) => ({ ...item, role: drafts[index].role })) } }
  }

  private async measure(text: string, request: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult> {
    try {
      const result = await this.tts.measure({ ...request, text })
      if (!result || !Number.isFinite(result.durationSeconds) || result.durationSeconds <= 0) {
        throw new ScriptError('SCRIPT_TTS_FAILED', 'TTS 测量返回了无效时长')
      }
      return result
    } catch (cause) {
      throw this.mapTtsError(cause)
    }
  }

  private mapTtsError(cause: unknown): ScriptError {
    if (cause instanceof ScriptError) return cause
    if (cause instanceof ScriptTtsError) {
      const code: ScriptErrorCode = cause.code === 'SCRIPT_TTS_UNAVAILABLE' ? 'SCRIPT_TTS_UNAVAILABLE' : 'SCRIPT_TTS_FAILED'
      return new ScriptError(code, redactBridgeText(cause.message), cause.retryable)
    }
    return new ScriptError('SCRIPT_TTS_FAILED', `实际 TTS 时长测量失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`, true)
  }

  private validateScript(script: JsonObject, ctx: ScriptContextData, options: { requireTiming: boolean }): void {
    const schemaErrors = validateJsonSchema(script, ctx.schema.schema)
    if (schemaErrors.length > 0) {
      throw new ScriptError('SCRIPT_SCHEMA_INVALID', `剧本不符合 script schema：${schemaErrors.slice(0, 5).join('；')}`, false, {
        errors: schemaErrors.slice(0, 20),
      })
    }
    this.validateContentQuality(script, ctx, options)
  }

  private validateContentQuality(script: JsonObject, ctx: ScriptContextData, options: { requireTiming: boolean }): void {
    const sections = Array.isArray(script.sections) ? script.sections.filter(isPlainObject) : []
    if (sections.length < MIN_SECTIONS) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `剧本至少需要 ${MIN_SECTIONS} 个段落以覆盖完整叙事弧线`, false, {
        reason: 'section_count_insufficient',
        sectionCount: sections.length,
      })
    }
    const title = typeof script.title === 'string' ? script.title.trim() : ''
    if (!title) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本标题不能为空', false, { reason: 'title_missing' })
    }
    const ids = new Set<string>()
    const roles: Array<ArcRole | null> = []
    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index]
      const id = typeof section.id === 'string' ? section.id.trim() : ''
      if (!id) throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `第 ${index + 1} 段缺少 id`, false, { reason: 'section_id_missing' })
      if (ids.has(id)) throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `剧本段落 id 重复：${id}`, false, { reason: 'section_id_duplicate', sectionId: id })
      ids.add(id)
      const label = typeof section.label === 'string' ? section.label.trim() : ''
      if (!label) throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 缺少 label`, false, { reason: 'section_label_missing', sectionId: id })
      const text = typeof section.text === 'string' ? section.text.trim() : ''
      if (text.length < 4) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 旁白文本过短`, false, { reason: 'section_text_too_short', sectionId: id })
      }
      roles.push(detectRole(section))
      const speaker = typeof section.speaker_directions === 'string' ? section.speaker_directions.trim() : ''
      if (!speaker) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 缺少 speaker_directions`, false, { reason: 'speaker_directions_missing', sectionId: id })
      }
      const cues = isPlainObject(section.delivery_cues) ? section.delivery_cues : null
      if (!cues || countConcreteCueFields(cues) < 2) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 的 delivery_cues 至少需要两个具体字段（节奏、能量、重读词、停顿或备注）`, false, {
          reason: 'delivery_cue_insufficient',
          sectionId: id,
        })
      }
      const enhancements = Array.isArray(section.enhancement_cues) ? section.enhancement_cues.filter(isPlainObject) : []
      if (enhancements.length < 1) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 至少需要一个 enhancement_cues 镜头/视觉提示`, false, {
          reason: 'enhancement_cue_missing',
          sectionId: id,
        })
      }
      for (const cue of enhancements) {
        const desc = typeof cue.description === 'string' ? cue.description.trim() : ''
        if (!desc) {
          throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 的镜头提示缺少描述`, false, {
            reason: 'enhancement_cue_description_missing',
            sectionId: id,
          })
        }
      }
      this.validatePronunciation(section, id)
      const sourceRef = section.source_ref
      if (sourceRef !== undefined) {
        if (typeof sourceRef !== 'string' || !sourceRef.trim()) {
          throw new ScriptError('SCRIPT_CITATION_MISSING', `段落 ${id} 的 source_ref 必须是授权研究来源 URL`, false, {
            sectionId: id,
            reason: 'source_ref_invalid',
          })
        }
        const trimmedRef = sourceRef.trim()
        if (!ctx.authorizedUrls.has(trimmedRef)) {
          throw new ScriptError('SCRIPT_CITATION_MISSING', `段落 ${id} 的 source_ref 不在已授权研究简报来源中`, false, {
            sectionId: id,
            reason: 'source_ref_unauthorized',
            sourceRef: trimmedRef,
          })
        }
      }
    }
    if (roles[0] !== 'hook') {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本第一段必须是 hook 钩子', false, {
        reason: 'narrative_arc_invalid',
        detail: 'first_section_not_hook',
      })
    }
    if (roles[roles.length - 1] !== 'landing') {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本最后一段必须是 landing 收尾', false, {
        reason: 'narrative_arc_invalid',
        detail: 'last_section_not_landing',
      })
    }
    const middleRoles = roles.slice(1, -1).filter((role): role is ArcRole => role !== null)
    const distinctRoles = new Set(roles.filter((role): role is ArcRole => role !== null))
    if (distinctRoles.size < 3 || !middleRoles.some((role) => role === 'setup' || role === 'build' || role === 'climax')) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本缺少 hook→setup/build/climax→landing 的完整叙事弧线', false, {
        reason: 'narrative_arc_invalid',
        detail: 'middle_roles_missing',
      })
    }
    const voice = isPlainObject(script.voice_performance) ? script.voice_performance : null
    if (!voice) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本缺少顶层 voice_performance 配音表演计划', false, {
        reason: 'voice_performance_missing',
      })
    }
    for (const field of ['performance_intent', 'pacing_profile', 'energy_curve', 'pause_policy', 'sample_section_id']) {
      if (typeof voice[field] !== 'string' || !String(voice[field]).trim()) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `voice_performance.${field} 不能为空`, false, {
          reason: 'voice_performance_incomplete',
          field,
        })
      }
    }
    if (!ids.has(String(voice.sample_section_id))) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', 'voice_performance.sample_section_id 必须指向存在的段落', false, {
        reason: 'voice_sample_section_invalid',
      })
    }
    if (voice.provider_notes !== undefined) {
      if (!isPlainObject(voice.provider_notes) || Object.values(voice.provider_notes).some((value) => typeof value !== 'string')) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', 'voice_performance.provider_notes 必须是字符串映射', false, {
          reason: 'voice_provider_notes_invalid',
        })
      }
    }
    const citedSections = sections.filter((section) => typeof section.source_ref === 'string' && section.source_ref.trim())
    const dataPointCitedSections = citedSections.filter((section) => ctx.dataPointUrls.has(String(section.source_ref).trim()))
    const minCited = Math.min(3, sections.length)
    if (citedSections.length < minCited || dataPointCitedSections.length < 2) {
      throw new ScriptError('SCRIPT_CITATION_MISSING', '剧本段落必须标注授权研究来源，且至少 2 个段落引用真实数据点来源', false, {
        reason: 'citation_coverage_insufficient',
        citedSections: citedSections.length,
        dataPointCitedSections: dataPointCitedSections.length,
      })
    }
    if (!options.requireTiming) return
    const target = ctx.targetDurationSeconds
    let previousEnd = 0
    let totalCues = 0
    for (let index = 0; index < sections.length; index += 1) {
      const section = sections[index]
      const id = String(section.id ?? `#${index + 1}`)
      const start = Number(section.start_seconds)
      const end = Number(section.end_seconds)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 的时间轴无效`, false, {
          reason: 'timing_invalid',
          sectionId: id,
        })
      }
      if (index === 0 && Math.abs(start) > 0.01) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本必须从 0 秒开始', false, { reason: 'timing_invalid', sectionId: id })
      }
      if (index > 0 && Math.abs(start - previousEnd) > 0.01) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 与上一段时间轴不连续`, false, {
          reason: 'timing_invalid',
          sectionId: id,
        })
      }
      const enhancements = Array.isArray(section.enhancement_cues) ? section.enhancement_cues.filter(isPlainObject) : []
      totalCues += enhancements.length
      for (const cue of enhancements) {
        if (cue.timestamp_seconds === undefined) continue
        const timestamp = Number(cue.timestamp_seconds)
        if (!Number.isFinite(timestamp) || timestamp < start - 0.01 || timestamp > end + 0.01) {
          throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 的镜头提示时间戳超出段落范围`, false, {
            reason: 'enhancement_timestamp_invalid',
            sectionId: id,
          })
        }
      }
      previousEnd = end
    }
    const total = Number(script.total_duration_seconds)
    if (!Number.isFinite(total) || Math.abs(previousEnd - total) > 0.02) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本总时长与最后一段结束时间不一致', false, {
        reason: 'timing_invalid',
      })
    }
    assertDurationWithinTolerance(total, target, 0)
    const requiredCues = Math.max(1, Math.ceil(total / 10 - 1e-9))
    if (totalCues < requiredCues) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `镜头提示密度不足：至少需要 ${requiredCues} 个 enhancement_cues`, false, {
        reason: 'enhancement_cue_density_insufficient',
        totalCues,
        requiredCues,
      })
    }
  }

  private validatePronunciation(section: JsonObject, id: string): void {
    const text = typeof section.text === 'string' ? section.text : ''
    const guides = Array.isArray(section.pronunciation_guides) ? section.pronunciation_guides.filter(isPlainObject) : []
    const guideWords = new Set<string>()
    for (const guide of guides) {
      const word = typeof guide.word === 'string' ? guide.word.trim() : ''
      const phonetic = typeof guide.phonetic === 'string' ? guide.phonetic.trim() : ''
      if (!word || !phonetic) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 的 pronunciation_guides 缺少 word 或 phonetic`, false, {
          reason: 'pronunciation_guide_invalid',
          sectionId: id,
        })
      }
      guideWords.add(word)
    }
    const requiredTokens = extractPronunciationTokens(text)
    for (const token of requiredTokens) {
      if (!guideWords.has(token)) {
        throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `段落 ${id} 缺少「${token}」的发音指南`, false, {
          reason: 'pronunciation_guide_missing',
          sectionId: id,
          token,
        })
      }
    }
  }

  private assertProvidedHashes(context: ScriptApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      const value = requireHashString(provided.artifactHash, 'artifactHash')
      if (value !== context.artifactHash) {
        throw new ScriptError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批剧本不一致', false, {
          field: 'artifactHash',
          expected: context.artifactHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      const value = requireHashString(provided.budgetHash, 'budgetHash')
      if (value !== context.budgetHash) {
        throw new ScriptError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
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

  private latestResearchArtifact(projectId: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { type: 'research_brief' })
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private findScriptArtifact(projectId: string, artifactId?: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    if (artifactId) {
      return artifacts.find((item) => item.id === artifactId) ?? null
    }
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private resolveApprovalStatus(projectId: string, artifact: VideoArtifactRecord, script: JsonObject): 'pending' | 'approved' | 'rejected' {
    const meta = isPlainObject(script.metadata) ? script.metadata : {}
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    if (meta.approvalStatus === 'approved') {
      const matched = approvals.find((item) => item.decision === 'approved' && item.artifactHash === meta.reviewedArtifactHash)
      if (matched) return 'approved'
    }
    const ownHash = computeScriptArtifactHash(artifact)
    const matched = approvals.find((item) => item.artifactHash === ownHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    return 'pending'
  }

  private nextScriptRevision(repo: VideoProjectRepository, projectId: string): number {
    const artifacts = repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    let max = 0
    for (const artifact of artifacts) max = Math.max(max, artifact.artifactRevision)
    return max + 1
  }

  private pickScriptRevision(repo: VideoProjectRepository, projectId: string, _unused: string, minimum: number): number {
    let revision = Math.max(this.nextScriptRevision(repo, projectId), minimum + 1)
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
      throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...segments)
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物路径超出项目目录')
    }
    if (!existsSync(target)) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件不存在')
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '无法读取剧本产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物必须是普通文件')
    if (stat.size > MAX_ARTIFACT_BYTES) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件超过大小上限')
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '读取剧本产物文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件哈希与记录不一致')
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件大小与记录不一致')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) throw new ScriptError('SCRIPT_ARTIFACT_INVALID', '剧本产物文件结构无效')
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
          throw new ScriptError('SCRIPT_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new ScriptError('SCRIPT_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new ScriptError('SCRIPT_WORKSPACE_UNAVAILABLE', redactBridgeText(cause instanceof Error ? cause.message : String(cause)))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', '剧本产物目录不在项目目录内')
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof ScriptError) throw cause
      throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', `无法准备剧本产物目录：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    return { projectRoot, artifactsReal }
  }

  private writeScriptFile(projectDir: ProjectDirInfo, revision: number, script: JsonObject): WrittenScript {
    let chosenRevision = revision
    let relativePath = `artifacts/${ARTIFACT_TYPE}.r${chosenRevision}.json`
    let targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${chosenRevision}.json`)
    while (existsSync(targetPath) && chosenRevision < revision + 1000) {
      chosenRevision += 1
      relativePath = `artifacts/${ARTIFACT_TYPE}.r${chosenRevision}.json`
      targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${chosenRevision}.json`)
    }
    if (existsSync(targetPath)) throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', '剧本产物目标文件已存在')
    if (!isPathInside(projectDir.artifactsReal, targetPath)) throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', '剧本产物路径超出项目 artifacts 目录')
    const content = `${JSON.stringify(script, null, 2)}\n`
    const tempPath = resolve(projectDir.artifactsReal, `.script-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', `写入剧本产物失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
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

  private removeFile(written: WrittenScript): void {
    try { rmSync(written.targetPath, { force: true }) } catch { /* best effort */ }
  }

  private mapWriteError(cause: unknown): unknown {
    if (cause instanceof ScriptError) return cause
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    return new ScriptError('SCRIPT_ARTIFACT_WRITE_FAILED', `保存剧本产物失败：${message}`)
  }
}

function computeScriptArtifactHash(input: { artifactRevision: number; relativePath: string; sha256: string }): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: input.artifactRevision,
    relativePath: input.relativePath,
    sha256: input.sha256,
  }))
}

function computeScriptInputHash(
  project: VideoProjectRecord,
  approvedProposal: ApprovedProposalContext,
  researchArtifact: VideoArtifactRecord | null,
  targetDurationSeconds: number,
): string {
  const settings = isPlainObject(project.settings) ? project.settings : {}
  const safeSettings = stripSecretKeys(settings)
  return sha256Hex(canonicalJson({
    pipeline: project.pipeline,
    title: project.title,
    settings: safeSettings,
    proposal: {
      artifactId: approvedProposal.artifact.id,
      artifactRevision: approvedProposal.artifact.artifactRevision,
      artifactHash: approvedProposal.artifactHash,
      inputHash: approvedProposal.inputHash,
      budgetHash: approvedProposal.budgetHash,
      renderRuntime: approvedProposal.renderRuntime,
      approvalId: approvedProposal.approval?.id ?? null,
    },
    research: researchArtifact
      ? {
          artifactId: researchArtifact.id,
          artifactRevision: researchArtifact.artifactRevision,
          relativePath: researchArtifact.relativePath,
          sha256: researchArtifact.sha256,
        }
      : null,
    targetDurationSeconds,
  }))
}

function resolveSelectedConcept(packet: JsonObject, project: VideoProjectRecord): ConceptInfo {
  const selected = isPlainObject(packet.selected_concept) ? packet.selected_concept : null
  const options = Array.isArray(packet.concept_options) ? packet.concept_options.filter(isPlainObject) : []
  const selectedId = selected ? String(selected.concept_id ?? '').trim() : ''
  if (!selected || !selectedId) {
    throw new ScriptError('SCRIPT_BLOCKED', '已批准方案缺少有效的 selected_concept，无法生成剧本')
  }
  const rawConcept = options.find((item) => String(item.id ?? item.concept_id ?? '').trim() === selectedId)
  if (!rawConcept) {
    throw new ScriptError('SCRIPT_BLOCKED', `已批准方案缺少所选概念 ${selectedId} 的完整定义，无法生成剧本`)
  }
  const concept = mergeConceptSelection(rawConcept, selected)
  const target = Number(concept.target_duration_seconds)
  const settingDuration = Number(isPlainObject(project.settings) ? project.settings.durationSec : undefined)
  const targetDurationSeconds = Number.isFinite(target) && target >= 1
    ? target
    : Number.isFinite(settingDuration) && settingDuration >= 1
      ? settingDuration
      : 30
  return {
    conceptId: selectedId,
    title: stringOr(concept.title, project.title || 'OpenMontage 剧本'),
    hook: stringOr(concept.hook, ''),
    coreMessage: stringOr(concept.core_message, stringOr(concept.title, project.title || '')),
    keyPoints: Array.isArray(concept.key_points) ? concept.key_points.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()) : [],
    cta: stringOr(concept.cta, ''),
    tone: stringOr(concept.tone, '清晰、克制、可验证'),
    targetAudience: stringOr(concept.target_audience, '对该主题感兴趣的观众'),
    narrativeStructure: stringOr(concept.narrative_structure, 'hook → setup → build → climax → landing'),
    targetDurationSeconds: round3(targetDurationSeconds),
  }
}

function mergeConceptSelection(option: JsonObject, selected: JsonObject): JsonObject {
  const merged: JsonObject = { ...option }
  for (const key of ['title', 'hook', 'core_message', 'cta', 'tone', 'target_audience', 'narrative_structure', 'target_duration_seconds', 'key_points']) {
    if (selected[key] !== undefined && selected[key] !== null && selected[key] !== '') merged[key] = selected[key]
  }
  return merged
}

function extractDataPoints(brief: JsonObject): ResearchDataPoint[] {
  if (!Array.isArray(brief.data_points)) return []
  const out: ResearchDataPoint[] = []
  for (const item of brief.data_points) {
    if (!isPlainObject(item)) continue
    const claim = typeof item.claim === 'string' ? item.claim.trim() : ''
    const sourceUrl = typeof item.source_url === 'string' ? item.source_url.trim() : ''
    if (!claim || !sourceUrl) continue
    out.push({
      claim,
      source_url: sourceUrl,
      source_name: typeof item.source_name === 'string' ? item.source_name.trim() : '',
      credibility: typeof item.credibility === 'string' ? item.credibility : '',
      surprise_factor: typeof item.surprise_factor === 'string' ? item.surprise_factor : '',
      usable_as: typeof item.usable_as === 'string' ? item.usable_as : '',
    })
  }
  return out
}

function collectAuthorizedUrls(brief: JsonObject): Set<string> {
  const urls = new Set<string>()
  if (Array.isArray(brief.sources)) {
    for (const item of brief.sources) {
      if (isPlainObject(item) && typeof item.url === 'string' && item.url.trim()) urls.add(item.url.trim())
    }
  }
  if (Array.isArray(brief.data_points)) {
    for (const item of brief.data_points) {
      if (isPlainObject(item) && typeof item.source_url === 'string' && item.source_url.trim()) urls.add(item.source_url.trim())
    }
  }
  return urls
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
}

function extractMisconceptions(brief: JsonObject): Array<{ myth: string; reality: string }> {
  const insights = isPlainObject(brief.audience_insights) ? brief.audience_insights : null
  if (!insights || !Array.isArray(insights.misconceptions)) return []
  const out: Array<{ myth: string; reality: string }> = []
  for (const item of insights.misconceptions) {
    if (!isPlainObject(item)) continue
    const myth = typeof item.myth === 'string' ? item.myth.trim() : ''
    const reality = typeof item.reality === 'string' ? item.reality.trim() : ''
    if (myth && reality) out.push({ myth, reality })
  }
  return out
}

interface DraftReport {
  sections: JsonObject[]
  drafts: ComposedSection[]
  timing: Array<{ startSeconds: number; endSeconds: number }>
  summary: MeasurementSummary
  scriptBase: { title: string; voicePerformance: JsonObject }
}

async function generateMeasuredDraft(
  ctx: ScriptContextData,
  measure: (request: ScriptTtsMeasureRequest) => Promise<ScriptTtsMeasureResult>,
  mapTtsError: (cause: unknown) => ScriptError,
): Promise<DraftReport> {
  const target = ctx.targetDurationSeconds
  const pauseScale = Math.min(1, Math.max(0.3, target / 30))
  const pauses = ARC_ROLES.map((role) => ({
    role,
    before: round3(PAUSE_SPECS[role].before * pauseScale),
    after: round3(PAUSE_SPECS[role].after * pauseScale),
  }))
  const totalPause = pauses.reduce((sum, item) => sum + item.before + item.after, 0)
  const charsPerSecond = ctx.isEnglish ? 13.0 : 4.8
  const targetSpeech = Math.max(1, target - totalPause)
  const totalBudget = Math.max(ARN_MIN_CHARS(ctx), Math.round(targetSpeech * charsPerSecond))
  const budgets: Record<ArcRole, number> = {
    hook: 0,
    setup: 0,
    build: 0,
    climax: 0,
    landing: 0,
  }
  for (const role of ARC_ROLES) {
    budgets[role] = Math.max(ARN_MIN_CHARS(ctx), Math.round(totalBudget * ROLE_WEIGHTS[role]))
  }
  const maxPasses = 3
  let lastSignature = ''
  let pass = 0
  let final: {
    drafts: ComposedSection[]
    measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number; role: ArcRole }>
    timing: Array<{ startSeconds: number; endSeconds: number }>
    totalSeconds: number
  } | null = null
  while (pass < maxPasses) {
    pass += 1
    const drafts = ARC_ROLES.map((role) => composeDraftSection(role, budgets[role], ctx))
    const signature = drafts.map((item) => item.text).join('|')
    if (signature === lastSignature && final) {
      throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `按实际 TTS 测量，文案长度无法进一步调整以匹配目标 ${target}s`, false, {
        reason: 'duration_out_of_tolerance',
        targetDurationSeconds: target,
        measuredDurationSeconds: final.totalSeconds,
        passes: pass,
      })
    }
    lastSignature = signature
    const measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number; role: ArcRole }> = []
    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index]
      const pause = pauses[index]
      draft.pauseBefore = pause.before
      draft.pauseAfter = pause.after
      const sectionId = `${draft.role}-${index + 1}`
      let result: ScriptTtsMeasureResult
      try {
        result = await measure({
          text: draft.text,
          language: ctx.language,
          sectionId,
          pace: draft.pace,
          ...(ctx.ttsVoiceId ? { voiceId: ctx.ttsVoiceId } : {}),
          remoteConsent: ctx.ttsRemoteConsent,
        })
      } catch (cause) {
        throw mapTtsError(cause)
      }
      measurements.push({ result, pauseBefore: pause.before, pauseAfter: pause.after, role: draft.role })
    }
    const sectionsLike = drafts.map((draft, index) => ({
      id: `${draft.role}-${index + 1}`,
      text: draft.text,
      delivery_cues: { pace: draft.pace },
    })) as JsonObject[]
    const timing = computeTimings(measurements)
    const totalSeconds = round3(timing[timing.length - 1].endSeconds)
    final = { drafts, measurements, timing, totalSeconds }
    const deviation = Math.abs(totalSeconds - target) / target
    if (deviation <= 0.1) break
    if (pass === maxPasses) break
    const measuredSpeech = measurements.reduce((sum, item) => sum + item.result.durationSeconds, 0)
    if (measuredSpeech <= 0) break
    const desiredSpeech = Math.max(0.5, target - totalPause)
    const scale = clampNumber(desiredSpeech / measuredSpeech, 0.35, 1.8)
    for (const role of ARC_ROLES) {
      budgets[role] = Math.max(ARN_MIN_CHARS(ctx), Math.round(budgets[role] * scale))
    }
  }
  if (!final) {
    throw new ScriptError('SCRIPT_TTS_FAILED', '未能获得有效的 TTS 时长测量结果')
  }
  const deviationPercent = Math.round(((final.totalSeconds - target) / target) * 10000) / 100
  if (Math.abs(final.totalSeconds - target) / target > 0.1) {
    throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `按实际 TTS 测量，文案总时长 ${final.totalSeconds.toFixed(2)}s 超出目标 ${target}s 的 ±10% 范围`, false, {
      reason: 'duration_out_of_tolerance',
      targetDurationSeconds: target,
      measuredDurationSeconds: final.totalSeconds,
      deviationPercent,
      passes: pass,
    })
  }
  const summarySections = final.measurements.map((item, index) => ({
    id: `${item.role}-${index + 1}`,
    role: item.role,
    speechSeconds: round3(item.result.durationSeconds),
    pauseBeforeSeconds: item.pauseBefore,
    pauseAfterSeconds: item.pauseAfter,
    startSeconds: final.timing[index].startSeconds,
    endSeconds: final.timing[index].endSeconds,
    providerId: item.result.providerId,
    voiceId: item.result.voiceId,
    rate: item.result.rate,
  }))
  const measuredSpeechSeconds = round3(final.measurements.reduce((sum, item) => sum + item.result.durationSeconds, 0))
  const summary: MeasurementSummary = {
    providerId: final.measurements[0]?.result.providerId ?? 'unknown',
    voiceId: final.measurements[0]?.result.voiceId ?? 'unknown',
    language: ctx.language,
    isLocal: final.measurements.every((item) => item.result.isLocal),
    timingSource: 'tts-measured',
    corrected: true,
    targetDurationSeconds: target,
    measuredSpeechSeconds,
    pauseSeconds: round3(totalPause),
    totalDurationSeconds: final.totalSeconds,
    deviationPercent,
    passes: pass,
    sections: summarySections,
  }
  const sections = final.drafts.map((draft, index) => buildFinalSection(draft, index, final!.timing[index], ctx))
  const voicePerformance = buildVoicePerformance(ctx, final.totalSeconds)
  return {
    sections,
    drafts: final.drafts,
    timing: final.timing,
    summary,
    scriptBase: { title: ctx.concept.title, voicePerformance },
  }
}

function ARN_MIN_CHARS(ctx: ScriptContextData): number {
  return ctx.isEnglish ? 24 : 10
}

function composeDraftSection(role: ArcRole, budget: number, ctx: ScriptContextData): ComposedSection {
  const data = ctx.dataPoints
  const primary = data[0]
  const second = data[1] ?? data[0]
  const third = data[2] ?? second
  const normalizedBudget = Math.max(ARN_MIN_CHARS(ctx), budget)
  const required = buildRequiredClause(role, normalizedBudget, ctx, primary, second, third)
  const extras = buildExtraClauses(role, ctx)
  let text = required.text
  for (const extra of extras) {
    const candidate = ctx.isEnglish ? `${text} ${extra}` : `${text}${extra}`
    if (visibleLength(candidate) <= normalizedBudget) {
      text = candidate
    }
  }
  if (!text.trim()) text = ctx.isEnglish ? 'Evidence from the research brief.' : '来自研究简报的证据。'
  return {
    role,
    text,
    sourceRef: required.sourceRef,
    emphasisWords: pickEmphasisWords(text, ctx, role),
    pace: ROLE_PACE[role],
    pauseBefore: 0,
    pauseAfter: 0,
  }
}

function buildRequiredClause(
  role: ArcRole,
  budget: number,
  ctx: ScriptContextData,
  primary: ResearchDataPoint,
  second: ResearchDataPoint,
  third: ResearchDataPoint,
): { text: string; sourceRef: string } {
  if (ctx.isEnglish) {
    const claimFor = (point: ResearchDataPoint) => trimPreservingTokens(point.claim, Math.max(12, budget - 1))
    switch (role) {
      case 'hook':
        return { text: ensureSentence(claimFor(primary), true), sourceRef: primary.source_url }
      case 'setup': {
        const question = ctx.questions[0] || ctx.concept.hook || ctx.concept.coreMessage
        return { text: ensureSentence(trimPreservingTokens(question, budget), true), sourceRef: primary.source_url }
      }
      case 'build':
        return { text: ensureSentence(claimFor(second), true), sourceRef: second.source_url }
      case 'climax':
        return { text: ensureSentence(claimFor(third), true), sourceRef: third.source_url }
      case 'landing': {
        const cta = ctx.concept.cta || ctx.concept.coreMessage
        return { text: ensureSentence(trimPreservingTokens(cta, budget), true), sourceRef: primary.source_url }
      }
      default:
        return { text: ensureSentence(claimFor(primary), true), sourceRef: primary.source_url }
    }
  }
  const claimFor = (point: ResearchDataPoint, maxLen = budget) => trimPreservingTokens(stripSpaces(point.claim), maxLen)
  switch (role) {
    case 'hook':
      return { text: ensureSentence(claimFor(primary), false), sourceRef: primary.source_url }
    case 'setup': {
      const question = ctx.questions[0] || ctx.concept.hook || ctx.concept.coreMessage
      return { text: ensureSentence(trimPreservingTokens(stripSpaces(question), budget), false), sourceRef: primary.source_url }
    }
    case 'build':
      return { text: ensureSentence(claimFor(second), false), sourceRef: second.source_url }
    case 'climax':
      return { text: ensureSentence(claimFor(third), false), sourceRef: third.source_url }
    case 'landing': {
      const cta = ctx.concept.cta || ctx.concept.coreMessage
      return { text: ensureSentence(trimPreservingTokens(stripSpaces(cta), budget), false), sourceRef: primary.source_url }
    }
    default:
      return { text: ensureSentence(claimFor(primary), false), sourceRef: primary.source_url }
  }
}

function buildExtraClauses(role: ArcRole, ctx: ScriptContextData): string[] {
  if (ctx.isEnglish) {
    const core = trimPreservingTokens(stripSpaces(ctx.concept.coreMessage), 120)
    switch (role) {
      case 'hook':
        return ['Pause here.', 'That is the number to watch.', 'Keep it concrete.', 'The rest of this short video explains why it matters.']
      case 'setup':
        return ['Here is the question.', 'Context comes first.', 'Watch the contrast.', 'We will keep every claim tied to a source.']
      case 'build':
        return ['Look at the pattern.', `The core point: ${core}.`, 'It is a repeatable practice.', 'This is where the evidence leads.']
      case 'climax':
        return ['Remember this contrast.', `Core takeaway: ${core}.`, 'The numbers make the turn clear.', 'Connect the evidence to the action.']
      case 'landing':
        return ['One action is enough.', 'Try it in your own setting.', 'Check the cited source when needed.', 'Keep the change small and repeatable.']
      default:
        return ['Keep it simple.']
    }
  }
  const core = trimPreservingTokens(stripSpaces(ctx.concept.coreMessage), 80)
  switch (role) {
    case 'hook':
      return ['先记住这个数字。', '别急着下结论。', '接下来用短片的篇幅讲清楚。', '每一条事实都保留来源。']
    case 'setup':
      return ['先问一句。', '背景其实不复杂。', '误区往往藏在直觉里。', '下面只围绕有出处的证据展开。']
    case 'build':
      return ['再看一个变化。', `核心判断：${core}。`, '关键不是堆信息。', '而是找到可重复的做法。', '把证据和主题放在一起看。']
    case 'climax':
      return ['注意这个对比。', `一句话总结：${core}。`, '这就是全片最该记住的转折。', '把证据和行动连起来。']
    case 'landing':
      return ['只带走一个动作。', '先在自己的场景里试一次。', '需要复核时可以回到授权来源。', '把这条方法分享给需要的人。']
    default:
      return ['保持简洁。']
  }
}

function buildFinalSection(
  draft: ComposedSection,
  index: number,
  timing: { startSeconds: number; endSeconds: number },
  ctx: ScriptContextData,
): JsonObject {
  const id = `${draft.role}-${index + 1}`
  const labelBase = ROLE_LABELS[draft.role]
  const cues = buildEnhancementCues(draft.role, index, timing, draft.text, ctx)
  const pronunciation = buildPronunciationGuides(draft.text, ctx)
  const speaker = ROLE_SPEAKER[draft.role][ctx.isEnglish ? 'en' : 'zh']
  const energy = ROLE_ENERGY[draft.role][ctx.isEnglish ? 'en' : 'zh']
  const deliveryNote = ctx.isEnglish
    ? `Pace ${draft.pace}; keep emphasis on ${draft.emphasisWords.join(', ') || 'the key number'}.`
    : `节奏 ${draft.pace}；重读 ${draft.emphasisWords.join('、') || '关键数字'}，句间按停顿标记换气。`
  const section: JsonObject = {
    id,
    label: ctx.isEnglish ? labelBase.en : labelBase.zh,
    text: draft.text,
    start_seconds: timing.startSeconds,
    end_seconds: timing.endSeconds,
    speaker_directions: speaker,
    delivery_cues: {
      pace: draft.pace,
      energy,
      emphasis_words: draft.emphasisWords,
      pause_before_seconds: draft.pauseBefore,
      pause_after_seconds: draft.pauseAfter,
      delivery_note: deliveryNote,
      provider_text: draft.text,
    },
    enhancement_cues: cues,
    source_ref: draft.sourceRef,
  }
  if (pronunciation.length > 0) section.pronunciation_guides = pronunciation
  return section
}

function buildEnhancementCues(
  role: ArcRole,
  sectionIndex: number,
  timing: { startSeconds: number; endSeconds: number },
  text: string,
  ctx: ScriptContextData,
): JsonObject[] {
  const duration = Math.max(0.1, timing.endSeconds - timing.startSeconds)
  const count = Math.max(1, Math.ceil(duration / 9))
  const keyword = shortSnippet(text, ctx.isEnglish ? 46 : 22)
  const typesByRole: Record<ArcRole, string[]> = {
    hook: ['stat_card', 'text_overlay', 'animation', 'broll'],
    setup: ['overlay', 'diagram', 'broll', 'animation'],
    build: ['diagram', 'stat_card', 'code_snippet', 'overlay', 'animation'],
    climax: ['animation', 'stat_card', 'diagram', 'overlay'],
    landing: ['overlay', 'broll', 'animation', 'stat_card'],
  }
  const allowedTypes = ['overlay', 'broll', 'diagram', 'stat_card', 'code_snippet', 'animation']
  const rawTypes = typesByRole[role].map((type) => (allowedTypes.includes(type) ? type : 'overlay'))
  const cues: JsonObject[] = []
  for (let i = 0; i < count; i += 1) {
    const type = rawTypes[(sectionIndex + i) % rawTypes.length]
    const ratio = count === 1 ? 0.35 : 0.2 + (0.6 * i) / (count - 1)
    const timestamp = round3(clampNumber(timing.startSeconds + duration * ratio, timing.startSeconds, Math.max(timing.startSeconds, timing.endSeconds - 0.01)))
    const baseDesc = ctx.isEnglish
      ? `Visual ${type} beat for "${keyword}" in the ${role} section.`
      : `在「${ROLE_LABELS[role].zh}」段用${type === 'stat_card' ? '数据卡片' : type === 'overlay' ? '字幕叠加' : type === 'diagram' ? '结构图' : type === 'animation' ? '动效' : type === 'broll' ? '补充画面' : '代码片段'}强调：${keyword}`
    cues.push({
      type,
      description: count > 1 ? `${baseDesc}（提示 ${i + 1}/${count}）` : baseDesc,
      timestamp_seconds: timestamp,
    })
  }
  return cues
}

function buildVoicePerformance(ctx: ScriptContextData, totalSeconds: number): JsonObject {
  const profile = pickPacingProfile(ctx.concept.tone)
  const intent = ctx.isEnglish
    ? `Deliver in a ${ctx.concept.tone} tone for ${ctx.concept.targetAudience}, following the ${ctx.concept.narrativeStructure} arc with source-backed claims.`
    : `以「${ctx.concept.tone}」语气面向${ctx.concept.targetAudience}，按「${ctx.concept.narrativeStructure}」结构推进，所有事实都回到授权来源。`
  return {
    performance_intent: intent,
    pacing_profile: profile,
    energy_curve: ctx.isEnglish
      ? 'Open with evidence, stay clear through setup and build, slow on the climax contrast, and finish with one concrete action.'
      : '开场直接抛出证据，背景与展开保持稳定，高潮放慢强调对比，收尾回到一个可执行动作。',
    pause_policy: ctx.isEnglish
      ? 'Follow delivery_cues pauses; add a short beat before key numbers and a natural breath between sections.'
      : '按各段 delivery_cues 的停顿执行，关键数字前留半拍，段落之间自然换气，不抢拍。',
    sample_section_id: 'climax-4',
    provider_notes: {
      'tts-measurer': `实际 TTS 测量总时长 ${totalSeconds}s（目标 ${ctx.targetDurationSeconds}s，偏差在 ±10% 内）`,
      pronunciation: ctx.isEnglish
        ? 'Read percentages and acronyms as noted in pronunciation_guides.'
        : '百分比与英文缩写按 pronunciation_guides 朗读。',
    },
  }
}

function pickPacingProfile(tone: string): string {
  const value = tone.toLowerCase()
  if (/contemplative|沉思|沉静|缓慢/.test(value)) return 'contemplative'
  if (/energetic|活力|快节奏|热烈/.test(value)) return 'energetic'
  if (/technical|技术|理性/.test(value)) return 'technical'
  if (/cinematic|电影|史诗/.test(value)) return 'cinematic'
  return 'conversational'
}

function computeTimings(measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number }>): Array<{ startSeconds: number; endSeconds: number }> {
  let cursor = 0
  const timings: Array<{ startSeconds: number; endSeconds: number }> = []
  for (const item of measurements) {
    const start = round3(cursor)
    const end = round3(start + item.pauseBefore + item.result.durationSeconds + item.pauseAfter)
    timings.push({ startSeconds: start, endSeconds: end })
    cursor = end
  }
  return timings
}

function applySectionTimings(
  sections: JsonObject[],
  measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number; role: ArcRole }>,
): { totalSeconds: number; timings: Array<{ startSeconds: number; endSeconds: number }> } {
  const timings = computeTimings(measurements)
  for (let index = 0; index < sections.length; index += 1) {
    sections[index].start_seconds = timings[index].startSeconds
    sections[index].end_seconds = timings[index].endSeconds
  }
  return { totalSeconds: timings[timings.length - 1]?.endSeconds ?? 0, timings }
}

function buildMeasurementSummary(
  measurements: Array<{ result: ScriptTtsMeasureResult; pauseBefore: number; pauseAfter: number; role: ArcRole }>,
  timing: { totalSeconds: number; timings: Array<{ startSeconds: number; endSeconds: number }> },
  options: {
    targetDurationSeconds: number
    corrected: boolean
    passes: number
    language: string
    sections: JsonObject[]
  },
): MeasurementSummary {
  const target = options.targetDurationSeconds
  const measuredSpeechSeconds = round3(measurements.reduce((sum, item) => sum + item.result.durationSeconds, 0))
  const pauseSeconds = round3(measurements.reduce((sum, item) => sum + item.pauseBefore + item.pauseAfter, 0))
  return {
    providerId: measurements[0]?.result.providerId ?? 'unknown',
    voiceId: measurements[0]?.result.voiceId ?? 'unknown',
    language: options.language,
    isLocal: measurements.length > 0 && measurements.every((item) => item.result.isLocal),
    timingSource: 'tts-measured',
    corrected: options.corrected,
    targetDurationSeconds: target,
    measuredSpeechSeconds,
    pauseSeconds,
    totalDurationSeconds: round3(timing.totalSeconds),
    deviationPercent: Math.round(((timing.totalSeconds - target) / target) * 10000) / 100,
    passes: options.passes,
    sections: measurements.map((item, index) => ({
      id: String(options.sections[index]?.id ?? `section-${index + 1}`),
      role: item.role,
      speechSeconds: round3(item.result.durationSeconds),
      pauseBeforeSeconds: item.pauseBefore,
      pauseAfterSeconds: item.pauseAfter,
      startSeconds: timing.timings[index]?.startSeconds ?? 0,
      endSeconds: timing.timings[index]?.endSeconds ?? 0,
      providerId: item.result.providerId,
      voiceId: item.result.voiceId,
      rate: item.result.rate,
    })),
  }
}

function remapEnhancementTimestamps(sections: JsonObject[], previousSections: JsonObject[]): void {
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    const previous = previousSections.find((item) => String(item.id ?? '') === String(section.id ?? '')) ?? previousSections[index]
    const cues = Array.isArray(section.enhancement_cues) ? section.enhancement_cues.filter(isPlainObject) : []
    if (!Array.isArray(section.enhancement_cues)) continue
    const newStart = Number(section.start_seconds)
    const newEnd = Number(section.end_seconds)
    const oldStart = previous ? Number(previous.start_seconds) : NaN
    const oldEnd = previous ? Number(previous.end_seconds) : NaN
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const cue = cues[cueIndex]
      if (cue.timestamp_seconds === undefined) continue
      const timestamp = Number(cue.timestamp_seconds)
      if (!Number.isFinite(timestamp)) continue
      let ratio: number
      if (Number.isFinite(oldStart) && Number.isFinite(oldEnd) && oldEnd > oldStart) {
        ratio = clampNumber((timestamp - oldStart) / (oldEnd - oldStart), 0, 1)
      } else {
        ratio = (cueIndex + 1) / (cues.length + 1)
      }
      cue.timestamp_seconds = round3(clampNumber(newStart + (newEnd - newStart) * ratio, newStart, Math.max(newStart, newEnd - 0.01)))
    }
  }
}

function assertDurationWithinTolerance(totalSeconds: number, target: number, passes: number): void {
  if (!Number.isFinite(totalSeconds) || !Number.isFinite(target) || target <= 0) {
    throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', '剧本目标时长无效，无法校验', false, {
      reason: 'duration_out_of_tolerance',
      targetDurationSeconds: target,
      measuredDurationSeconds: totalSeconds,
      passes,
    })
  }
  if (Math.abs(totalSeconds - target) / target > 0.1 + 1e-9) {
    throw new ScriptError('SCRIPT_QUALITY_INSUFFICIENT', `按实际 TTS 测量，剧本总时长 ${totalSeconds.toFixed(2)}s 超出目标 ${target}s 的 ±10% 范围`, false, {
      reason: 'duration_out_of_tolerance',
      targetDurationSeconds: target,
      measuredDurationSeconds: totalSeconds,
      deviationPercent: Math.round(((totalSeconds - target) / target) * 10000) / 100,
      passes,
    })
  }
}

function detectRole(section: JsonObject): ArcRole | null {
  const label = typeof section.label === 'string' ? section.label.toLowerCase() : ''
  const id = typeof section.id === 'string' ? section.id.toLowerCase() : ''
  const raw = `${label} ${id}`
  if (/(^|[^a-z])hook([^a-z]|$)|钩子|开场|引子/.test(raw)) return 'hook'
  if (/climax|高潮|揭示|反转/.test(raw)) return 'climax'
  if (/landing|收尾|结尾|总结|落点/.test(raw)) return 'landing'
  if (/setup|背景|引入|设问/.test(raw)) return 'setup'
  if (/build|展开|要点|论证|主体|发展/.test(raw)) return 'build'
  return null
}

function defaultRoleForIndex(index: number, total: number): ArcRole {
  if (index === 0) return 'hook'
  if (index === total - 1) return 'landing'
  if (index === 1) return 'setup'
  if (index === total - 2) return 'climax'
  return 'build'
}

function defaultPauseBefore(role: ArcRole, target: number): number {
  const scale = Math.min(1, Math.max(0.3, target / 30))
  return round3(PAUSE_SPECS[role].before * scale)
}

function defaultPauseAfter(role: ArcRole, target: number): number {
  const scale = Math.min(1, Math.max(0.3, target / 30))
  return round3(PAUSE_SPECS[role].after * scale)
}

function countConcreteCueFields(cues: JsonObject): number {
  let count = 0
  if (typeof cues.pace === 'string' && cues.pace.trim()) count += 1
  if (typeof cues.energy === 'string' && cues.energy.trim()) count += 1
  if (Array.isArray(cues.emphasis_words) && cues.emphasis_words.some((item) => typeof item === 'string' && item.trim())) count += 1
  if (typeof cues.pause_before_seconds === 'number' && Number.isFinite(cues.pause_before_seconds)) count += 1
  if (typeof cues.pause_after_seconds === 'number' && Number.isFinite(cues.pause_after_seconds)) count += 1
  if (typeof cues.delivery_note === 'string' && cues.delivery_note.trim()) count += 1
  if (typeof cues.provider_text === 'string' && cues.provider_text.trim()) count += 1
  return count
}

function pickEmphasisWords(text: string, ctx: ScriptContextData, role: ArcRole): string[] {
  const tokens = text.match(/[0-9]+(?:\.[0-9]+)?%?|[A-Za-z]{2,}/g) ?? []
  const unique: string[] = []
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token)
    if (unique.length >= 3) break
  }
  if (unique.length < 2) {
    const fallback = ctx.isEnglish ? ROLE_LABELS[role].en : ROLE_LABELS[role].zh
    if (!unique.includes(fallback)) unique.push(fallback)
  }
  if (unique.length < 2) unique.push(ctx.isEnglish ? 'evidence' : '证据')
  return unique
}

function buildPronunciationGuides(text: string, ctx: ScriptContextData): JsonObject[] {
  const tokens = extractPronunciationTokens(text)
  const guides: JsonObject[] = []
  for (const token of tokens) {
    if (token.includes('%')) {
      const numeric = token.slice(0, -1)
      guides.push({
        word: token,
        phonetic: ctx.isEnglish ? `${numeric} percent` : `百分之${numberToChineseText(numeric)}`,
      })
    } else {
      guides.push({
        word: token,
        phonetic: token.split('').join('-'),
      })
    }
  }
  return guides
}

function extractPronunciationTokens(text: string): string[] {
  const matches = text.match(/[0-9]+(?:\.[0-9]+)?%|[A-Z]{2,}/g) ?? []
  const out: string[] = []
  for (const match of matches) {
    if (!out.includes(match)) out.push(match)
  }
  return out
}

function numberToChineseText(numeric: string): string {
  const [intPartRaw, fracPart] = numeric.split('.')
  const intPart = Number(intPartRaw)
  if (!Number.isFinite(intPart) || intPart < 0) return numeric
  const intText = integerToChinese(Math.trunc(intPart))
  if (!fracPart) return intText
  const digits = fracPart.split('').map((char) => CHINESE_DIGITS[Number(char)] ?? char).join('')
  return `${intText}点${digits}`
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

function integerToChinese(value: number): string {
  if (!Number.isInteger(value) || value < 0) return String(value)
  if (value === 0) return '零'
  const smallUnits = ['', '十', '百', '千']
  const bigUnits = ['', '万', '亿']
  let n = value
  let bigIndex = 0
  let result = ''
  while (n > 0) {
    const part = n % 10000
    if (part > 0) {
      const digits = String(part).padStart(4, '0').split('').map(Number)
      let partStr = ''
      let pendingZero = false
      for (let i = 0; i < 4; i += 1) {
        const digit = digits[i]
        const unit = smallUnits[3 - i]
        if (digit === 0) {
          if (partStr) pendingZero = true
          continue
        }
        if (pendingZero) {
          partStr += '零'
          pendingZero = false
        }
        if (!(partStr === '' && bigIndex === 0 && digit === 1 && unit === '十')) {
          partStr += CHINESE_DIGITS[digit]
        }
        partStr += unit
      }
      if (result && !result.startsWith('零')) {
        result = `${partStr}${bigUnits[bigIndex]}${result}`
      } else {
        result = `${partStr}${bigUnits[bigIndex]}${result}`
      }
    } else if (result && !result.startsWith('零')) {
      result = `零${result}`
    }
    n = Math.floor(n / 10000)
    bigIndex += 1
  }
  return result
}

function stripSystemMetadata(meta: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!SYSTEM_METADATA_KEYS.includes(key)) out[key] = value
  }
  return out
}

function finiteNonNegative(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return round3(value)
  return round3(fallback)
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function visibleLength(value: string): number {
  return value.replace(/\s+/g, '').length + (value.match(/\s+/g)?.length ?? 0)
}

function stripSpaces(value: string): string {
  return value.replace(/\s+/g, '')
}

function shortSnippet(value: string, maxLen: number): string {
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen)}…`
}

function trimPreservingTokens(text: string, maxLen: number): string {
  const clean = text.trim()
  if (clean.length <= maxLen) return clean
  const hardCut = Math.max(2, maxLen - 1)
  const spans = collectTokenSpans(clean)
  let cut = hardCut
  for (const span of spans) {
    if (cut > span.start && cut < span.end) {
      cut = span.start
      break
    }
    if (cut === span.start && span.end <= hardCut + 2) {
      cut = span.end
      break
    }
  }
  if (cut < 2) cut = hardCut
  const prefix = clean.slice(0, cut).replace(/[，。；：、,.;:!?！？\s]+$/u, '')
  return prefix ? `${prefix}…` : `${clean.slice(0, hardCut)}…`
}

function collectTokenSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = []
  const pattern = /[0-9]+(?:\.[0-9]+)?%?|[A-Za-z]{2,}/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length })
  }
  return spans
}

function ensureSentence(text: string, english: boolean): string {
  const trimmed = text.trim()
  if (!trimmed) return english ? 'Evidence from the research brief.' : '来自研究简报的证据。'
  if (/[。！？.!?]$/u.test(trimmed)) return trimmed
  if (/[，,；;：:…]$/u.test(trimmed)) return `${trimmed.slice(0, -1)}${english ? '.' : '。'}`
  return `${trimmed}${english ? '.' : '。'}`
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function requireHashString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
    throw new ScriptError('APPROVAL_HASH_MISMATCH', `${field} 必须是非空哈希字符串`)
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
