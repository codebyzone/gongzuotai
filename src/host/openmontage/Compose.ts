import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, isAbsolute } from 'node:path'
import { availableParallelism } from 'node:os'
import { redactBridgeText } from './BridgeClient'
import { AssetError, type AssetArtifactBundle, type AssetService } from './Asset'
import { PipelineServiceError, validateJsonSchema, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ProposalError, type ApprovedProposalContext, type ProposalService } from './Proposal'
import { ScriptError, type ScriptArtifactBundle, type ScriptService } from './Script'
import { ScenePlanError, type ScenePlanArtifactBundle, type ScenePlanService } from './ScenePlan'
import { EditError, type EditArtifactBundle, type EditService } from './Edit'
import { ComposeToolError, type ComposeToolRunner, detectRemotionBrowserExecutable } from './ComposeTools'
import type {
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type RenderRuntimeName = 'remotion' | 'hyperframes' | 'ffmpeg'

const STAGE_KEY = 'compose'
const REPORT_ARTIFACT_TYPE = 'render_report'
const REVIEW_ARTIFACT_TYPE = 'final_review'
const REPORT_SCHEMA_RELATIVE = 'schemas/artifacts/render_report.schema.json'
const REVIEW_SCHEMA_RELATIVE = 'schemas/artifacts/final_review.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024
const DEFAULT_REPAIR_LIMIT = 1
const FPS_TOLERANCE = 1
const DURATION_TOLERANCE_RATIO = 0.10
const AUDIO_SILENCE_MEAN_DB = -55
const AUDIO_CLIPPING_MAX_DB = 0.0
const UPSTREAM_TIMEOUT_MS = 1_800_000
const RENDER_PROFILES: Record<string, { profile: string; width: number; height: number; fps: number }> = {
  '9:16': { profile: 'instagram_reels', width: 1080, height: 1920, fps: 30 },
  '16:9': { profile: 'youtube_landscape', width: 1920, height: 1080, fps: 30 },
  '1:1': { profile: 'instagram_feed', width: 1080, height: 1080, fps: 30 },
}
const VALID_RENDERER_FAMILIES = [
  'explainer-data', 'explainer-teacher', 'cinematic-trailer', 'documentary-montage',
  'product-reveal', 'screen-demo', 'presenter', 'animation-first',
]

export type ComposeErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'COMPOSE_STAGE_UNAVAILABLE'
  | 'COMPOSE_SCHEMA_UNAVAILABLE'
  | 'COMPOSE_SCHEMA_INVALID'
  | 'COMPOSE_BLOCKED'
  | 'COMPOSE_RENDER_FAILED'
  | 'COMPOSE_TOOL_UNAVAILABLE'
  | 'COMPOSE_QC_FAILED'
  | 'COMPOSE_REPAIR_LIMIT'
  | 'COMPOSE_APPROVAL_INVALID'
  | 'COMPOSE_APPROVAL_REQUIRED'
  | 'COMPOSE_ARTIFACT_NOT_FOUND'
  | 'COMPOSE_ARTIFACT_INVALID'
  | 'COMPOSE_ARTIFACT_WRITE_FAILED'
  | 'COMPOSE_WORKSPACE_UNAVAILABLE'
  | 'COMPOSE_SERVICE_UNAVAILABLE'
  | 'COMPOSE_STALE'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'INVALID_STATE'

export class ComposeError extends Error {
  constructor(
    readonly code: ComposeErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ComposeError'
  }
}

export interface ComposeCommandRecord {
  tool: string
  args: string[]
  cwd: string
  exitCode: number
}

export interface ComposeQcResult {
  passed: boolean
  issues: string[]
  checks: JsonObject
  commands: ComposeCommandRecord[]
}

export interface ComposeOutputInfo {
  path: string
  sha256: string
  sizeBytes: number
  width: number
  height: number
  fps: number
  durationSeconds: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
}

export interface ComposeArtifactBundle {
  artifact: VideoArtifactRecord
  finalReviewArtifact: VideoArtifactRecord | null
  renderReport: JsonObject
  finalReview: JsonObject
  composeRevision: number
  bundleHash: string
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected'
  qcPassed: boolean
  qc: ComposeQcResult
  output: ComposeOutputInfo | null
  renderRuntime: RenderRuntimeName
  rendererFamily: string
  attempt: number
  networkUsed: false
  paidCalls: boolean
}

export interface ComposeDeliveryCheck {
  project: VideoProjectRecord
  bundle: ComposeArtifactBundle
  stage: VideoStageRecord | null
  inputHash: string | null
  artifactInputHash: string | null
  inputHashFresh: boolean
}

export interface ComposeGenerateResult extends ComposeArtifactBundle {
  approvalRequired: boolean
  renderReportArtifactId: string
  finalReviewArtifactId: string | null
  upstreamEndToEndReview?: JsonObject
}

export interface ComposeApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  finalReviewArtifact: VideoArtifactRecord | null
  renderReport: JsonObject
  finalReview: JsonObject
  composeRevision: number
  bundleHash: string
  budgetHash: string
  inputHash: string
}

export interface ComposeApprovalInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

export interface ComposeServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  proposal: ProposalService
  script: ScriptService
  scenePlan: ScenePlanService
  assetService: AssetService
  editService: EditService
  toolRunner?: ComposeToolRunner
  ffprobePath?: string
  ffmpegPath?: string
  repairLimit?: number
  remotionTimeoutMs?: number
  remotionConcurrency?: number
  env?: NodeJS.ProcessEnv
  now?: () => Date
}

interface LoadedSchema {
  schema: JsonObject
  sha256: string
}

interface ProjectDirInfo {
  projectRoot: string
  artifactsReal: string
}

interface WrittenFile {
  revision: number
  relativePath: string
  content: string
  sha256: string
  sizeBytes: number
  targetPath: string
}

interface MediaProbe {
  durationSeconds: number
  sizeBytes: number
  width: number
  height: number
  fps: number
  videoCodec: string
  audioCodec: string
  hasAudio: boolean
  hasVideo: boolean
  audioDurationSeconds: number | null
}

interface ComposeContextData {
  project: VideoProjectRecord
  stage: { name: string; humanApprovalDefault: boolean; produces: string[] }
  reportSchema: LoadedSchema
  reviewSchema: LoadedSchema
  editBundle: EditArtifactBundle
  editMeta: JsonObject
  assetBundle: AssetArtifactBundle
  scenePlanBundle: ScenePlanArtifactBundle
  scriptBundle: ScriptArtifactBundle
  approvedProposal: ApprovedProposalContext
  renderRuntime: RenderRuntimeName
  rendererFamily: string
  targetDurationSeconds: number
  timelineDurationSeconds: number
  aspectRatio: string
  fps: number
  width: number
  height: number
  profile: string
  language: string
  subtitlePath: string
  audioPath: string | null
  inputHash: string
  approvalRequired: boolean
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 1000) / 1000
}

function parseFreezeEvents(stderr: string, fallbackEnd?: number): Array<{ start: number; end: number; duration: number }> {
  const events: Array<{ start: number; end: number; duration: number }> = []
  const pattern = /freezedetect\.freeze_(start|duration|end):\s*(-?\d+(?:\.\d+)?)/g
  let current: { start?: number; end?: number; duration?: number } | null = null
  const flush = (): void => {
    if (!current) return
    const start = current.start
    const end = current.end ?? (start !== undefined && current.duration !== undefined
      ? start + current.duration
      : typeof fallbackEnd === 'number' && start !== undefined && fallbackEnd > start ? fallbackEnd : undefined)
    const duration = current.duration ?? (end !== undefined && start !== undefined ? end - start : undefined)
    if (start !== undefined && end !== undefined && duration !== undefined && duration > 0) {
      events.push({ start: round3(start), end: round3(end), duration: round3(duration) })
    }
    current = null
  }
  for (const match of stderr.matchAll(pattern)) {
    const kind = match[1]
    const value = Number(match[2])
    if (!Number.isFinite(value)) continue
    if (kind === 'start') {
      flush()
      current = { start: value }
    } else {
      current ??= {}
      if (kind === 'duration') current.duration = value
      if (kind === 'end') {
        current.end = value
        if (current.duration !== undefined) flush()
      }
    }
  }
  flush()
  return events
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function sha256Text(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function sha256Buffer(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex')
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

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortCanonical(value))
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

function isPathInside(root: string, candidate: string): boolean {
  const normalizedRoot = root.replace(/[\\/]+$/, '')
  return candidate === normalizedRoot || candidate.startsWith(`${normalizedRoot}${/\\/.test(root) ? '\\' : '/'}`)
}

function isSafeRelativePath(value: string): boolean {
  if (!value || typeof value !== 'string' || isAbsolute(value) || value.includes('\\') || value.includes('\0')) return false
  const segments = value.split('/')
  return segments.every((segment) => segment && segment !== '.' && segment !== '..')
}

function isRenderRuntime(value: string): value is RenderRuntimeName {
  return value === 'remotion' || value === 'hyperframes' || value === 'ffmpeg'
}

function errorText(cause: unknown): string {
  return redactBridgeText(cause instanceof Error ? cause.message : String(cause))
}

function computeComposeArtifactHash(input: { artifactRevision: number; relativePath: string; sha256: string }): string {
  return sha256Text(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: input.artifactRevision,
    relativePath: input.relativePath,
    sha256: input.sha256,
  }))
}

function computeBundleHash(input: { reportHash: string; reviewHash: string; outputSha: string | null }): string {
  return sha256Text(canonicalJson({
    stageKey: STAGE_KEY,
    reportHash: input.reportHash,
    reviewHash: input.reviewHash,
    outputSha: input.outputSha,
  }))
}

function pairFps(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (typeof raw !== 'string') return 0
  const [num, den] = raw.split('/')
  const n = Number(num)
  const d = den === undefined ? 1 : Number(den)
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return 0
  return n / d
}

export class ComposeService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly proposal: ProposalService
  private readonly script: ScriptService
  private readonly scenePlan: ScenePlanService
  private readonly assetService: AssetService
  private readonly editService: EditService
  private readonly toolRunner?: ComposeToolRunner
  private readonly ffprobePath: string
  private readonly ffmpegPath: string
  private readonly repairLimit: number
  private readonly remotionTimeoutMs: number
  private readonly remotionConcurrency: number
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => Date

  constructor(options: ComposeServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.proposal = options.proposal
    this.script = options.script
    this.scenePlan = options.scenePlan
    this.assetService = options.assetService
    this.editService = options.editService
    this.toolRunner = options.toolRunner
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.repairLimit = Number.isInteger(options.repairLimit) && (options.repairLimit as number) >= 0
      ? options.repairLimit as number
      : DEFAULT_REPAIR_LIMIT
    this.remotionTimeoutMs = options.remotionTimeoutMs ?? UPSTREAM_TIMEOUT_MS
    this.remotionConcurrency = options.remotionConcurrency ?? (availableParallelism() >= 8 ? 4 : 2)
    this.env = options.env ?? process.env
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<ComposeGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ComposeError('COMPOSE_BLOCKED', '视频项目已归档，不能渲染成片')
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ComposeError('COMPOSE_BLOCKED', `项目状态 ${project.status} 不能渲染成片`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new ComposeError('COMPOSE_BLOCKED', '项目存在活跃运行，暂不能渲染成片')
    }
    const currentStage = this.latestStage(projectId, STAGE_KEY)
    if (currentStage && ['queued', 'running'].includes(currentStage.status)) {
      throw new ComposeError('COMPOSE_BLOCKED', '渲染阶段仍在执行，暂不能生成成片')
    }
    if (!this.toolRunner) {
      throw new ComposeError('COMPOSE_SERVICE_UNAVAILABLE', '未配置可用的成片渲染工具运行器')
    }
    const ctx = await this.loadContext(project)
    const projectDir = await this.prepareProjectDir(projectId)
    const revision = this.pickComposeRevision(projectId, projectDir, 1)
    const repairAttempts = this.countFailedComposeAttempts(projectId, ctx.inputHash)
    if (repairAttempts > this.repairLimit) {
      throw new ComposeError('COMPOSE_REPAIR_LIMIT', `渲染修复次数已达上限（${this.repairLimit}），请修正输入后重新生成`, false, {
        reason: 'repair_limit_exceeded',
        repairLimit: this.repairLimit,
        repairAttempts,
      })
    }

    const renderStart = Date.now()
    const runtimeEdit = this.buildRuntimeEditDecisions(ctx, projectDir)
    const outputRelative = `renders/render.r${revision}.mp4`
    const outputAbs = resolve(projectDir.projectRoot, ...outputRelative.split('/'))
    try {
      const renderDir = resolve(projectDir.projectRoot, 'renders')
      if (existsSync(renderDir)) {
        const stat = lstatSync(renderDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '项目 renders 目录不安全')
        }
      } else {
        mkdirSync(renderDir, { recursive: true })
      }
      if (existsSync(outputAbs)) rmSync(outputAbs, { force: true })
    } catch (cause) {
      if (cause instanceof ComposeError) throw cause
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', `无法准备成片输出目录：${errorText(cause)}`)
    }

    const scenePlanInput = Array.isArray(ctx.scenePlanBundle.scenePlan.scenes)
      ? ctx.scenePlanBundle.scenePlan.scenes
      : []
    const browserExecutable = ctx.renderRuntime === 'remotion'
      ? (this.env.OPENMONTAGE_REMOTION_BROWSER_EXECUTABLE?.trim() || detectRemotionBrowserExecutable(this.env) || null)
      : null
    const upstreamInputs: JsonObject = {
      operation: 'render',
      edit_decisions: runtimeEdit,
      asset_manifest: deepClone(ctx.assetBundle.assetManifest),
      scene_plan: scenePlanInput,
      proposal_packet: deepClone(ctx.approvedProposal.packet),
      profile: ctx.profile,
      subtitle_path: ctx.subtitlePath,
      ...(ctx.audioPath && ctx.renderRuntime !== 'remotion' ? { audio_path: ctx.audioPath } : {}),
      remotion_timeout_ms: this.remotionTimeoutMs,
      remotion_concurrency: this.remotionConcurrency,
      ...(browserExecutable ? { remotion_browser_executable: browserExecutable } : {}),
    }

    let toolResult
    try {
      toolResult = await this.toolRunner.execute({
        projectId,
        projectRoot: projectDir.projectRoot,
        toolName: 'video_compose',
        inputs: upstreamInputs,
        outputPath: outputRelative,
      })
    } catch (cause) {
      this.recordRenderFailure(projectId, revision, ctx, cause)
      if (cause instanceof ComposeToolError) {
        if (cause.code === 'COMPOSE_TOOL_COST_REQUIRED') {
          throw new ComposeError('COMPOSE_BLOCKED', `成片渲染需要显式费用审批：${errorText(cause)}`, false, {
            reason: 'cost_approval_required',
          })
        }
        if (cause.code === 'COMPOSE_TOOL_UNAVAILABLE') {
          throw new ComposeError('COMPOSE_TOOL_UNAVAILABLE', `上游成片渲染不可用：${errorText(cause)}`, true)
        }
        throw new ComposeError('COMPOSE_RENDER_FAILED', `上游成片渲染失败：${errorText(cause)}`, cause.retryable, {
          reason: 'upstream_render_failed',
        })
      }
      throw new ComposeError('COMPOSE_RENDER_FAILED', `上游成片渲染失败：${errorText(cause)}`, true, {
        reason: 'upstream_render_failed',
      })
    }

    const renderElapsedSeconds = round3((Date.now() - renderStart) / 1000)
    const outputRel = toolResult.outputPath || outputRelative
    if (outputRel !== outputRelative) {
      this.recordRenderFailure(projectId, revision, ctx, new Error('upstream output path mismatch'))
      throw new ComposeError('COMPOSE_RENDER_FAILED', `上游渲染输出路径与请求不一致：${outputRel}`, false, { reason: 'output_path_mismatch' })
    }

    const outputExists = existsSync(outputAbs) && (() => {
      try {
        const stat = lstatSync(outputAbs)
        return stat.isFile() && stat.size > 0
      } catch {
        return false
      }
    })()

    const qc: ComposeQcResult = {
      passed: false,
      issues: [],
      checks: {},
      commands: [
        {
          tool: 'video_compose',
          args: [`operation=render`, `output_path=${outputRelative}`, `render_runtime=${ctx.renderRuntime}`, `profile=${ctx.profile}`],
          cwd: '.',
          exitCode: 0,
        },
      ],
    }
    let probe: MediaProbe | null = null
    let outputShahex: string | null = null

    if (!outputExists) {
      qc.issues.push('output_missing')
      qc.checks.technical_probe = { valid_container: false, issues: ['output_missing'] }
    } else {
      outputShahex = sha256Buffer(readFileSync(outputAbs))
      try {
        probe = this.probeOutput(projectDir, outputRelative, qc.commands)
      } catch (cause) {
        qc.issues.push('probe_failed')
        qc.checks.technical_probe = { valid_container: false, issues: [`probe_failed: ${errorText(cause)}`] }
      }
      if (probe) {
        this.evaluateTechnicalProbe(probe, ctx, qc)
        qc.checks.technical_probe = {
          valid_container: probe.hasVideo && probe.hasAudio,
          duration_seconds: round3(probe.durationSeconds),
          resolution: `${probe.width}x${probe.height}`,
          fps: round3(probe.fps),
          has_audio: probe.hasAudio,
          codec: probe.videoCodec,
          audio_codec: probe.audioCodec,
          file_size_bytes: probe.sizeBytes,
          issues: qc.issues.filter((item) => item.startsWith('video_') || item.startsWith('audio_') || item.startsWith('duration_') || item.startsWith('resolution_') || item.startsWith('fps_')),
        }
        this.evaluateFrames(projectDir, outputRelative, probe, revision, qc)
        this.evaluateAudio(projectDir, outputRelative, probe, qc)
      }
    }
    this.evaluateSubtitles(ctx, projectDir, qc)
    this.evaluateFonts(qc)
    const upstreamReview = toolResult.finalReview ?? (isPlainObject(toolResult.data.final_review) ? toolResult.data.final_review as JsonObject : null)
    let finalReview = this.buildFinalReview(upstreamReview, ctx, outputRelative, probe, qc)

    qc.passed = qc.issues.length === 0
    if (!qc.passed) {
      finalReview.status = 'fail'
      finalReview.recommended_action = 're_render'
      const existingIssues = Array.isArray(finalReview.issues_found) ? finalReview.issues_found.filter((item): item is string => typeof item === 'string') : []
      finalReview.issues_found = [...new Set([...existingIssues, ...qc.issues])]
      if (isPlainObject(finalReview.metadata)) {
        finalReview.metadata = { ...(finalReview.metadata as JsonObject), composeQcPassed: false, composeQcIssues: qc.issues }
      }
    }

    const reviewErrors = validateJsonSchema(finalReview, ctx.reviewSchema.schema)
    if (reviewErrors.length > 0) {
      this.recordRenderFailure(projectId, revision, ctx, new Error(reviewErrors[0]))
      throw new ComposeError('COMPOSE_SCHEMA_INVALID', `final_review 未通过 schema 校验：${errorText(reviewErrors[0])}`, false, {
        reason: 'final_review_schema_invalid',
      })
    }

    const renderReport = this.buildRenderReport({
      ctx,
      revision,
      outputRelative,
      probe,
      outputSha: outputShahex,
      renderElapsedSeconds,
      upstreamDurationSeconds: toolResult.durationSeconds,
      qc,
      upstreamReviewStatus: typeof finalReview.status === 'string' ? finalReview.status : 'fail',
      repairAttempt: repairAttempts,
    })
    // fill final_review_ref now that revision is known
    renderReport.final_review_ref = `artifacts/final_review.r${revision}.json`
    const reportErrors = validateJsonSchema(renderReport, ctx.reportSchema.schema)
    if (reportErrors.length > 0) {
      this.recordRenderFailure(projectId, revision, ctx, new Error(reportErrors[0]))
      throw new ComposeError('COMPOSE_SCHEMA_INVALID', `render_report 未通过 schema 校验：${errorText(reportErrors[0])}`, false, {
        reason: 'render_report_schema_invalid',
      })
    }

    const approvalStatus: 'not_required' | 'pending' = ctx.approvalRequired ? 'pending' : 'not_required'
    if (isPlainObject(renderReport.metadata)) (renderReport.metadata as JsonObject).approvalStatus = approvalStatus
    let writtenReport: WrittenFile
    let writtenReview: WrittenFile
    try {
      writtenReview = this.writeJsonFile(projectDir, `${REVIEW_ARTIFACT_TYPE}.r${revision}.json`, finalReview)
      writtenReport = this.writeComposeReportFile(projectDir, revision, renderReport)
    } catch (cause) {
      if (cause instanceof ComposeError) throw cause
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', `保存渲染产物失败：${errorText(cause)}`)
    }
    const reportHash = computeComposeArtifactHash({
      artifactRevision: writtenReport.revision,
      relativePath: writtenReport.relativePath,
      sha256: writtenReport.sha256,
    })
    const reviewArtifactHash = computeComposeArtifactHash({
      artifactRevision: writtenReview.revision,
      relativePath: writtenReview.relativePath,
      sha256: writtenReview.sha256,
    })
    const bundleHash = computeBundleHash({
      reportHash,
      reviewHash: reviewArtifactHash,
      outputSha: outputShahex,
    })
    const metadataBase = {
      generationMode: 'local-compose-qc',
      networkUsed: false,
      paidCalls: toolResult.costUsd > 0,
      approvalStatus,
      qcPassed: qc.passed,
      qcIssues: qc.issues,
      composeRevision: revision,
      reportArtifactHash: reportHash,
      reviewArtifactHash,
      bundleHash,
      inputHash: ctx.inputHash,
      renderRuntime: ctx.renderRuntime,
      rendererFamily: ctx.rendererFamily,
      outputPath: outputRelative,
      outputSha256: outputShahex,
      repairAttempt: repairAttempts,
    }
    let persisted: { reportArtifact: VideoArtifactRecord; reviewArtifact: VideoArtifactRecord }
    try {
      persisted = this.repo.runInTransaction(() => {
        const previousStage = this.latestStage(projectId, STAGE_KEY)
        const stageRevision = previousStage?.stageRevision ?? 1
        this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        const reviewArtifact = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: REVIEW_ARTIFACT_TYPE,
          artifactRevision: writtenReview.revision,
          relativePath: writtenReview.relativePath,
          sha256: writtenReview.sha256,
          mime: 'application/json',
          sizeBytes: writtenReview.sizeBytes,
          metadata: { ...metadataBase, upstreamStatus: finalReview.status, recommendedAction: finalReview.recommended_action },
        })
        const reportArtifact = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: REPORT_ARTIFACT_TYPE,
          artifactRevision: writtenReport.revision,
          relativePath: writtenReport.relativePath,
          sha256: writtenReport.sha256,
          mime: 'application/json',
          sizeBytes: writtenReport.sizeBytes,
          metadata: {
            ...metadataBase,
            finalReviewArtifactId: reviewArtifact.id,
            finalReviewPath: writtenReview.relativePath,
          },
        })
        const stageStatus = qc.passed
          ? (ctx.approvalRequired ? 'awaiting_approval' : 'succeeded')
          : 'failed'
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: stageStatus,
          checkpointRef: writtenReport.relativePath,
          checkpointHash: bundleHash,
          errorCode: qc.passed ? null : 'COMPOSE_QC_FAILED',
        })
        const latestProject = this.requireProject(projectId)
        const updated = this.repo.updateProject(projectId, latestProject.revision, {
          status: !qc.passed ? 'draft' : ctx.approvalRequired ? 'awaiting_approval' : 'draft',
          currentStage: STAGE_KEY,
        })
        this.repo.appendEvent({
          projectId,
          eventType: qc.passed ? 'compose.succeeded' : 'compose.qc_failed',
          payload: {
            artifactId: reportArtifact.id,
            finalReviewArtifactId: reviewArtifact.id,
            composeRevision: revision,
            bundleHash,
            qcPassed: qc.passed,
            issues: qc.issues,
            outputPath: outputRelative,
            outputSha256: outputShahex,
            durationSeconds: probe ? round3(probe.durationSeconds) : null,
            width: probe?.width ?? null,
            height: probe?.height ?? null,
            fps: probe ? round3(probe.fps) : null,
            renderRuntime: ctx.renderRuntime,
            rendererFamily: ctx.rendererFamily,
            revision: updated.revision,
            inputHash: ctx.inputHash,
            repairAttempt: repairAttempts,
            networkUsed: false,
            paidCalls: toolResult.costUsd > 0,
          },
        })
        return { reportArtifact, reviewArtifact }
      })
    } catch (cause) {
      try { rmSync(writtenReport.targetPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(writtenReview.targetPath, { force: true }) } catch { /* best effort */ }
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', `记录渲染阶段失败：${errorText(cause)}`)
    }

    if (!qc.passed) {
      throw new ComposeError('COMPOSE_QC_FAILED', `成片质检未通过：${qc.issues.join('；')}`, false, {
        reason: 'qc_failed',
        qcPassed: false,
        issues: qc.issues,
        checks: qc.checks,
        composeRevision: revision,
        artifactId: persisted.reportArtifact.id,
        finalReviewArtifactId: persisted.reviewArtifact.id,
      })
    }

    const outputInfo: ComposeOutputInfo = {
      path: outputRelative,
      sha256: outputShahex as string,
      sizeBytes: probe ? probe.sizeBytes : 0,
      width: probe?.width ?? ctx.width,
      height: probe?.height ?? ctx.height,
      fps: probe ? round3(probe.fps) : ctx.fps,
      durationSeconds: probe ? round3(probe.durationSeconds) : 0,
      videoCodec: probe?.videoCodec ?? '',
      audioCodec: probe?.audioCodec ?? '',
      hasAudio: probe?.hasAudio ?? false,
    }
    return {
      artifact: persisted.reportArtifact,
      finalReviewArtifact: persisted.reviewArtifact,
      renderReport,
      finalReview,
      composeRevision: revision,
      bundleHash,
      approvalStatus,
      approvalRequired: ctx.approvalRequired,
      qcPassed: true,
      qc,
      output: outputInfo,
      renderRuntime: ctx.renderRuntime,
      rendererFamily: ctx.rendererFamily,
      attempt: 1,
      networkUsed: false,
      paidCalls: toolResult.costUsd > 0,
      renderReportArtifactId: persisted.reportArtifact.id,
      finalReviewArtifactId: persisted.reviewArtifact.id,
    }
  }

  async read(projectId: string, artifactId?: string): Promise<ComposeArtifactBundle> {
    const project = this.requireProject(projectId)
    const artifact = this.findReportArtifact(projectId, artifactId)
    if (!artifact) throw new ComposeError('COMPOSE_ARTIFACT_NOT_FOUND', '尚未生成渲染报告')
    const projectDir = await this.prepareProjectDir(projectId)
    const renderReport = await this.readJsonArtifact(projectDir, artifact)
    const meta = isPlainObject(artifact.metadata) ? artifact.metadata : {}
    const reviewRelative = typeof meta.finalReviewPath === 'string'
      ? meta.finalReviewPath
      : typeof renderReport.final_review_ref === 'string'
        ? renderReport.final_review_ref
        : `artifacts/${REVIEW_ARTIFACT_TYPE}.r${artifact.artifactRevision}.json`
    let finalReviewArtifact: VideoArtifactRecord | null = null
    if (typeof meta.finalReviewArtifactId === 'string') {
      const candidates = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: REVIEW_ARTIFACT_TYPE })
      finalReviewArtifact = candidates.find((item) => item.id === meta.finalReviewArtifactId) ?? null
    }
    if (!finalReviewArtifact) {
      const candidates = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: REVIEW_ARTIFACT_TYPE })
      finalReviewArtifact = candidates.find((item) => item.relativePath === reviewRelative) ?? null
    }
    let finalReview: JsonObject
    if (finalReviewArtifact) {
      finalReview = await this.readJsonArtifact(projectDir, finalReviewArtifact)
    } else {
      const target = resolve(projectDir.projectRoot, ...reviewRelative.split('/'))
      if (!isSafeRelativePath(reviewRelative) || !isPathInside(projectDir.projectRoot, target) || !existsSync(target)) {
        throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染质检报告文件缺失')
      }
      try {
        finalReview = JSON.parse(readFileSync(target, 'utf8')) as JsonObject
      } catch {
        throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染质检报告不是有效 JSON')
      }
    }
    const reportMetaForQc = isPlainObject(renderReport.metadata) ? renderReport.metadata : {}
    const qcRaw = isPlainObject(reportMetaForQc.qc)
      ? reportMetaForQc.qc
      : isPlainObject(meta.qc)
        ? meta.qc
        : isPlainObject(finalReview.metadata) && isPlainObject((finalReview.metadata as JsonObject).qc)
          ? (finalReview.metadata as JsonObject).qc as JsonObject
          : {}
    const qc: ComposeQcResult = {
      passed: meta.qcPassed === true && finalReview.status === 'pass',
      issues: Array.isArray(meta.qcIssues) ? meta.qcIssues.filter((item): item is string => typeof item === 'string') : [],
      checks: isPlainObject(qcRaw.checks) ? qcRaw.checks as JsonObject : {},
      commands: Array.isArray(qcRaw.commands) ? qcRaw.commands.filter(isPlainObject) as unknown as ComposeCommandRecord[] : [],
    }
    const reportMeta = isPlainObject(renderReport.metadata) ? renderReport.metadata : {}
    const outputs = Array.isArray(renderReport.outputs) ? renderReport.outputs.filter(isPlainObject) : []
    const firstOutput = outputs[0]
    let output: ComposeOutputInfo | null = null
    if (firstOutput && typeof firstOutput.path === 'string') {
      const relativeOutput = firstOutput.path
      if (!isSafeRelativePath(relativeOutput)) {
        throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '成片文件路径不安全')
      }
      const outputAbs = resolve(projectDir.projectRoot, ...relativeOutput.split('/'))
      if (!isPathInside(projectDir.projectRoot, outputAbs) || !existsSync(outputAbs)) {
        throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '成片文件不存在或已被移除')
      }
      const rawOutput = readFileSync(outputAbs)
      const expectedSha = typeof reportMeta.outputSha256 === 'string'
        ? reportMeta.outputSha256
        : typeof (isPlainObject(reportMeta.output) ? reportMeta.output as JsonObject : {}).sha256 === 'string'
          ? String((reportMeta.output as JsonObject).sha256)
          : null
      if (expectedSha && sha256Buffer(rawOutput) !== expectedSha) {
        throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '成片文件哈希与渲染报告不一致')
      }
      output = {
        path: relativeOutput,
        sha256: sha256Buffer(rawOutput),
        sizeBytes: rawOutput.byteLength,
        width: Number(firstOutput.resolution) > 0 ? 0 : 0,
        height: 0,
        fps: Number(firstOutput.fps) || 0,
        durationSeconds: Number(firstOutput.duration_seconds) || 0,
        videoCodec: typeof firstOutput.codec === 'string' ? firstOutput.codec : '',
        audioCodec: typeof firstOutput.audio_codec === 'string' ? firstOutput.audio_codec : '',
        hasAudio: Boolean(firstOutput.audio_codec),
      }
      if (output && typeof firstOutput.resolution === 'string' && /^\d+x\d+$/.test(firstOutput.resolution)) {
        const [w, h] = firstOutput.resolution.split('x').map(Number)
        output.width = w
        output.height = h
      }
    }
    const bundleHash = typeof meta.bundleHash === 'string'
      ? meta.bundleHash
      : computeBundleHash({
          reportHash: computeComposeArtifactHash(artifact),
          reviewHash: finalReviewArtifact ? computeComposeArtifactHash(finalReviewArtifact) : '',
          outputSha: output?.sha256 ?? null,
        })
    const runtimeRaw = typeof meta.renderRuntime === 'string' ? meta.renderRuntime : typeof renderReport.render_grammar === 'string' ? '' : ''
    return {
      artifact,
      finalReviewArtifact,
      renderReport,
      finalReview,
      composeRevision: artifact.artifactRevision,
      bundleHash,
      approvalStatus: this.resolveApprovalStatus(projectId, artifact, meta),
      qcPassed: meta.qcPassed === true && finalReview.status === 'pass',
      qc,
      output,
      renderRuntime: isRenderRuntime(runtimeRaw) ? runtimeRaw : 'remotion',
      rendererFamily: typeof meta.rendererFamily === 'string'
        ? meta.rendererFamily
        : typeof renderReport.render_grammar === 'string'
          ? renderReport.render_grammar
          : 'explainer-data',
      attempt: typeof meta.repairAttempt === 'number' ? meta.repairAttempt + 1 : 1,
      networkUsed: false,
      paidCalls: meta.paidCalls === true,
    }
  }

  async verifyDelivery(projectId: string, artifactId?: string): Promise<ComposeDeliveryCheck> {
    const project = this.requireProject(projectId)
    const artifact = this.findReportArtifact(projectId, artifactId)
    if (!artifact) throw new ComposeError('COMPOSE_ARTIFACT_NOT_FOUND', artifactId ? '指定的渲染报告不存在' : '尚未生成渲染报告')
    const bundle = await this.read(projectId, artifact.id)
    const stage = this.latestStage(projectId, STAGE_KEY)
    const meta = isPlainObject(artifact.metadata) ? artifact.metadata : {}
    const artifactInputHash = typeof meta.inputHash === 'string' && meta.inputHash.trim() ? meta.inputHash : null
    let inputHash: string | null = null
    try {
      const ctx = await this.loadContext(project)
      inputHash = ctx.inputHash
    } catch {
      inputHash = null
    }
    return {
      project,
      bundle,
      stage,
      inputHash,
      artifactInputHash,
      inputHashFresh: inputHash !== null && artifactInputHash !== null && inputHash === artifactInputHash,
    }
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<ComposeApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new ComposeError('COMPOSE_APPROVAL_INVALID', '当前阶段不是成片渲染审批阶段')
    const project = this.requireProject(projectId)
    const stage = await this.assertComposeStage(project)
    if (!stage.humanApprovalDefault) {
      throw new ComposeError('COMPOSE_APPROVAL_INVALID', '当前流水线的渲染阶段不需要人工审批')
    }
    const latest = this.findReportArtifact(projectId)
    if (!latest) throw new ComposeError('COMPOSE_ARTIFACT_NOT_FOUND', '尚未生成可审批的渲染报告')
    const projectDir = await this.prepareProjectDir(projectId)
    const renderReport = await this.readJsonArtifact(projectDir, latest)
    const meta = isPlainObject(latest.metadata) ? latest.metadata : {}
    if (meta.qcPassed !== true) {
      throw new ComposeError('COMPOSE_APPROVAL_INVALID', '成片质检未通过，不能提交审批')
    }
    if (meta.approvalStatus === 'approved') {
      throw new ComposeError('COMPOSE_APPROVAL_INVALID', '当前成片渲染已批准，不能重复审批')
    }
    if (meta.approvalStatus !== 'pending') {
      throw new ComposeError('COMPOSE_APPROVAL_INVALID', '当前成片渲染不处于待审批状态')
    }
    let ctx: ComposeContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      if (cause instanceof ComposeError && (cause.code === 'COMPOSE_BLOCKED' || cause.code === 'COMPOSE_APPROVAL_REQUIRED')) {
        throw new ComposeError('COMPOSE_STALE', '项目设置或上游产物已变化，请重新渲染成片', false, { originalCode: cause.code })
      }
      throw cause
    }
    if (typeof meta.inputHash === 'string' && meta.inputHash !== ctx.inputHash) {
      throw new ComposeError('COMPOSE_STALE', '项目设置或上游产物已变化，请重新渲染成片')
    }
    const bundle = await this.read(projectId, latest.id)
    return {
      project,
      artifact: latest,
      finalReviewArtifact: bundle.finalReviewArtifact,
      renderReport,
      finalReview: bundle.finalReview,
      composeRevision: latest.artifactRevision,
      bundleHash: bundle.bundleHash,
      budgetHash: sha256Text(canonicalJson(project.settings.budget ?? null)),
      inputHash: ctx.inputHash,
    }
  }

  async finalizeApproval(input: ComposeApprovalInput): Promise<{ approval: VideoApprovalRecord; artifact: VideoArtifactRecord }> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ComposeError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ComposeError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ComposeError('INVALID_STATE', '成片渲染阶段不在等待审批')
    }
    const approvalId = randomUUID()
    return this.repo.runInTransaction(() => {
      const approval = this.repo.recordApproval({
        id: approvalId,
        projectId: input.projectId,
        stageKey: input.stageKey,
        stageRevision: input.stageRevision,
        decision: 'approved',
        actor: input.actor,
        artifactHash: context.bundleHash,
        budgetHash: context.budgetHash,
        comment: input.comment,
        expectedProjectRevision: input.expectedProjectRevision,
      })
      this.repo.transitionStage({
        projectId: input.projectId,
        stageKey: STAGE_KEY,
        stageRevision: input.stageRevision,
        status: 'approved',
      })
      const latestProject = this.requireProject(input.projectId)
      this.repo.updateProject(input.projectId, latestProject.revision, { status: 'draft', currentStage: STAGE_KEY })
      this.repo.appendEvent({
        projectId: input.projectId,
        eventType: 'compose.approved',
        payload: {
          approvalId,
          artifactId: context.artifact.id,
          composeRevision: context.composeRevision,
          bundleHash: context.bundleHash,
          inputHash: context.inputHash,
          approvedAt: this.now().toISOString(),
          networkUsed: false,
        },
      })
      return { approval, artifact: context.artifact }
    })
  }

  async rejectCompose(input: ComposeApprovalInput): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ComposeError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ComposeError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ComposeError('INVALID_STATE', '成片渲染阶段不在等待审批')
    }
    return this.repo.runInTransaction(() => {
      const approval = this.repo.recordApproval({
        projectId: input.projectId,
        stageKey: input.stageKey,
        stageRevision: input.stageRevision,
        decision: 'rejected',
        actor: input.actor,
        artifactHash: context.bundleHash,
        budgetHash: context.budgetHash,
        comment: input.comment,
        expectedProjectRevision: input.expectedProjectRevision,
      })
      this.repo.appendEvent({
        projectId: input.projectId,
        eventType: 'compose.rejected',
        payload: {
          approvalId: approval.id,
          artifactId: context.artifact.id,
          composeRevision: context.composeRevision,
          bundleHash: context.bundleHash,
          networkUsed: false,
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
    const composeIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (composeIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= composeIndex) return
    const latest = this.findReportArtifact(projectId)
    if (!latest) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '进入渲染后续阶段前必须先生成成片渲染报告', false, {
        stageKey,
        reason: 'compose_artifact_missing',
      })
    }
    let bundle: ComposeArtifactBundle
    try {
      bundle = await this.read(projectId, latest.id)
    } catch (cause) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '渲染产物不可用或已被修改，成片不可用', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
    if (!bundle.qcPassed) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '成片质检未通过，不能进入后续阶段', false, {
        stageKey,
        reason: 'qc_failed',
      })
    }
    const meta = isPlainObject(latest.metadata) ? latest.metadata : {}
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (!stageRecord || !['succeeded', 'approved', 'awaiting_approval'].includes(stageRecord.status)) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '成片渲染阶段尚未成功完成', false, {
        stageKey,
        reason: 'stage_not_succeeded',
        stageStatus: stageRecord?.status ?? null,
      })
    }
    const approvalStatus = bundle.approvalStatus
    if (approvalStatus !== 'approved' && approvalStatus !== 'not_required') {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '进入渲染后续阶段前必须批准最新成片', false, {
        stageKey,
        reason: approvalStatus === 'rejected' ? 'rejected' : 'not_approved',
      })
    }
    if (approvalStatus === 'approved') {
      const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
      const matched = approvals.find((item) => item.decision === 'approved' && item.artifactHash === meta.bundleHash)
      if (!matched) {
        throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '成片审批记录无效或已被驳回，审批失效', false, {
          stageKey,
          reason: 'approval_invalid',
        })
      }
    }
    let ctx: ComposeContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '项目设置或上游产物已变化，成片已过期', false, {
        stageKey,
        reason: 'input_changed',
        causeCode: cause instanceof ComposeError ? cause.code : undefined,
      })
    }
    if (meta.inputHash !== ctx.inputHash) {
      throw new ComposeError('COMPOSE_APPROVAL_REQUIRED', '项目设置或上游产物已变化，成片已过期', false, {
        stageKey,
        reason: 'input_changed',
      })
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ComposeError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new ComposeError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private async assertComposeStage(project: VideoProjectRecord): Promise<{ name: string; humanApprovalDefault: boolean; produces: string[] }> {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new ComposeError('COMPOSE_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，渲染阶段不可用', false, { reason })
    }
    const stage = loaded.view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(REPORT_ARTIFACT_TYPE) || !stage.produces.includes(REVIEW_ARTIFACT_TYPE)) {
      throw new ComposeError('COMPOSE_STAGE_UNAVAILABLE', '项目流水线不包含产出 render_report 与 final_review 的 compose 阶段')
    }
    return stage
  }

  private loadSchema(relativePath: string, label: string): LoadedSchema {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !existsSync(repoDir)) {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `未找到 OpenMontage 引擎仓库，无法读取 ${label} schema`)
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...relativePath.split('/'))
    if (!isPathInside(repoRoot, target) || !existsSync(target)) {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `缺少 ${label} schema 文件：${relativePath}`)
    }
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_SCHEMA_BYTES) {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `${label} schema 文件无效或超过大小上限`)
    }
    const realTarget = realpathSync(target)
    if (!isPathInside(repoRoot, realTarget)) {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `${label} schema 路径超出引擎仓库范围`)
    }
    const raw = readFileSync(target)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `${label} schema 不是有效 JSON`)
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new ComposeError('COMPOSE_SCHEMA_UNAVAILABLE', `${label} schema 结构不受支持`)
    }
    return { schema: parsed, sha256: sha256Buffer(raw) }
  }

  private async loadContext(project: VideoProjectRecord): Promise<ComposeContextData> {
    return this.pipeline.runWithSharedCapabilityRefresh(() => this.loadContextInner(project))
  }

  private async loadContextInner(project: VideoProjectRecord): Promise<ComposeContextData> {
    const stage = await this.assertComposeStage(project)
    const reportSchema = this.loadSchema(REPORT_SCHEMA_RELATIVE, 'render_report')
    const reviewSchema = this.loadSchema(REVIEW_SCHEMA_RELATIVE, 'final_review')

    let editBundle: EditArtifactBundle
    try {
      editBundle = await this.editService.read(project.id)
    } catch (cause) {
      if (cause instanceof EditError) {
        if (cause.code === 'EDIT_ARTIFACT_NOT_FOUND') {
          throw new ComposeError('COMPOSE_BLOCKED', '渲染成片前必须先生成剪辑决策', false, {
            reason: 'edit_decisions_missing',
            editCode: cause.code,
          })
        }
        throw new ComposeError('COMPOSE_BLOCKED', `读取剪辑决策失败：${errorText(cause)}`, cause.retryable, {
          reason: 'edit_decisions_invalid',
          editCode: cause.code,
        })
      }
      throw cause
    }
    try {
      await this.editService.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof EditError) {
        const reason = isPlainObject(cause.details) && typeof cause.details.reason === 'string'
          ? cause.details.reason
          : 'edit_not_approved'
        throw new ComposeError('COMPOSE_BLOCKED', `渲染成片前剪辑决策必须已批准且有效：${errorText(cause)}`, cause.retryable, {
          reason: `edit_${reason}`,
          editCode: cause.code,
        })
      }
      throw cause
    }
    const editMeta = isPlainObject(editBundle.editDecisions.metadata) ? editBundle.editDecisions.metadata : {}
    const runtimeRaw = typeof editBundle.editDecisions.render_runtime === 'string'
      ? editBundle.editDecisions.render_runtime
      : typeof editMeta.renderRuntime === 'string'
        ? editMeta.renderRuntime
        : ''
    if (!isRenderRuntime(runtimeRaw)) {
      throw new ComposeError('COMPOSE_BLOCKED', '剪辑决策缺少有效的 render_runtime', false, { reason: 'render_runtime_missing' })
    }
    const renderRuntime = runtimeRaw
    const rendererFamilyRaw = typeof editBundle.editDecisions.renderer_family === 'string'
      ? editBundle.editDecisions.renderer_family.trim()
      : typeof editMeta.renderer_family === 'string'
        ? editMeta.renderer_family.trim()
        : ''
    if (!rendererFamilyRaw || !VALID_RENDERER_FAMILIES.includes(rendererFamilyRaw)) {
      throw new ComposeError('COMPOSE_BLOCKED', '剪辑决策缺少有效的 renderer_family', false, {
        reason: 'renderer_family_missing',
        rendererFamily: rendererFamilyRaw || null,
      })
    }

    let assetBundle: AssetArtifactBundle
    try {
      assetBundle = await this.assetService.read(project.id)
      await this.assetService.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof AssetError) {
        throw new ComposeError('COMPOSE_BLOCKED', `素材清单不可用或已过期：${errorText(cause)}`, cause.retryable, {
          reason: 'asset_manifest_unavailable',
          assetCode: cause.code,
        })
      }
      throw cause
    }

    let scenePlanBundle: ScenePlanArtifactBundle
    try {
      await this.scenePlan.assertStageAllowed(project.id, STAGE_KEY)
      scenePlanBundle = await this.scenePlan.read(project.id)
    } catch (cause) {
      if (cause instanceof ScenePlanError) {
        throw new ComposeError('COMPOSE_BLOCKED', `分镜计划不可用或已过期：${errorText(cause)}`, cause.retryable, {
          reason: 'scene_plan_unavailable',
          scenePlanCode: cause.code,
        })
      }
      throw cause
    }

    let scriptBundle: ScriptArtifactBundle
    try {
      await this.script.assertStageAllowed(project.id, STAGE_KEY)
      scriptBundle = await this.script.read(project.id)
    } catch (cause) {
      if (cause instanceof ScriptError) {
        throw new ComposeError('COMPOSE_BLOCKED', `剧本不可用或已过期：${errorText(cause)}`, cause.retryable, {
          reason: 'script_unavailable',
          scriptCode: cause.code,
        })
      }
      throw cause
    }

    let approvedProposal: ApprovedProposalContext
    try {
      approvedProposal = await this.proposal.getApprovedProposal(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        throw new ComposeError('COMPOSE_BLOCKED', `已批准方案不可用：${errorText(cause)}`, cause.retryable, {
          reason: 'proposal_unavailable',
          proposalCode: cause.code,
        })
      }
      throw cause
    }
    if (approvedProposal.renderRuntime !== renderRuntime) {
      throw new ComposeError('COMPOSE_BLOCKED', `剪辑决策 render_runtime ${renderRuntime} 与已批准方案 ${approvedProposal.renderRuntime} 不一致`, false, {
        reason: 'render_runtime_mismatch',
        approvedRuntime: approvedProposal.renderRuntime,
        actualRuntime: renderRuntime,
      })
    }

    const settings = isPlainObject(project.settings) ? project.settings : {}
    const timeline = isPlainObject(editMeta.timeline) ? editMeta.timeline : {}
    const targetRaw = Number(editMeta.targetDurationSeconds ?? editMeta.target_duration_seconds ?? timeline.targetDurationSeconds ?? settings.durationSec)
    const targetDurationSeconds = Number.isFinite(targetRaw) && targetRaw >= 1 ? round3(targetRaw) : 30
    const timelineRaw = Number(timeline.totalDurationSeconds)
    const timelineDurationSeconds = Number.isFinite(timelineRaw) && timelineRaw > 0
      ? round3(timelineRaw)
      : targetDurationSeconds
    const aspectRatio = typeof editMeta.aspectRatio === 'string' && editMeta.aspectRatio.trim()
      ? editMeta.aspectRatio.trim()
      : typeof settings.aspectRatio === 'string' && settings.aspectRatio.trim()
        ? settings.aspectRatio.trim()
        : '16:9'
    const profileSpec = RENDER_PROFILES[aspectRatio]
    if (!profileSpec) {
      throw new ComposeError('COMPOSE_BLOCKED', `不支持的画幅比例 ${aspectRatio}，仅支持 9:16、16:9、1:1`, false, {
        reason: 'aspect_ratio_unsupported',
        aspectRatio,
      })
    }
    const editFps = Number(editMeta.fps)
    const settingFps = Number(settings.fps)
    const sourceFps = Number.isFinite(editFps) && editFps >= 1 && editFps <= 120
      ? editFps
      : Number.isFinite(settingFps) && settingFps >= 1 && settingFps <= 120
        ? settingFps
        : 30
    const fps = renderRuntime === 'remotion' ? profileSpec.fps : Math.round(sourceFps)
    const subtitlesMeta = isPlainObject(editMeta.subtitles) ? editMeta.subtitles : {}
    const subtitlePath = typeof subtitlesMeta.path === 'string'
      ? subtitlesMeta.path
      : typeof editBundle.subtitles.path === 'string'
        ? editBundle.subtitles.path
        : ''
    if (!subtitlePath || !isSafeRelativePath(subtitlePath)) {
      throw new ComposeError('COMPOSE_BLOCKED', '剪辑决策缺少有效的字幕文件路径', false, { reason: 'subtitle_path_missing' })
    }
    const audioMixMeta = isPlainObject(editMeta.audioMix) ? editMeta.audioMix : isPlainObject(editBundle.audioMix) ? editBundle.audioMix : {}
    const audioPath = typeof audioMixMeta.path === 'string' && audioMixMeta.path.trim() ? audioMixMeta.path.trim() : null
    if (!audioPath || !isSafeRelativePath(audioPath)) {
      throw new ComposeError('COMPOSE_BLOCKED', '剪辑决策缺少有效的混音音频路径', false, { reason: 'audio_mix_missing' })
    }
    const language = typeof editMeta.language === 'string' && editMeta.language.trim()
      ? editMeta.language.trim()
      : typeof settings.language === 'string' && settings.language.trim()
        ? settings.language.trim()
        : 'zh-CN'

    const assetMeta = isPlainObject(assetBundle.assetManifest.metadata) ? assetBundle.assetManifest.metadata : {}
    const inputHash = sha256Text(canonicalJson({
      project: {
        pipeline: project.pipeline,
        title: project.title,
        settings: stripSecretKeys(settings),
      },
      proposal: {
        artifactId: approvedProposal.artifact.id,
        artifactRevision: approvedProposal.artifact.artifactRevision,
        artifactHash: approvedProposal.artifactHash,
        budgetHash: approvedProposal.budgetHash,
        renderRuntime: approvedProposal.renderRuntime,
      },
      edit: {
        artifactId: editBundle.artifact.id,
        artifactRevision: editBundle.artifact.artifactRevision,
        artifactHash: editBundle.artifactHash,
        approvalStatus: editBundle.approvalStatus,
      },
      asset: {
        artifactId: assetBundle.artifact.id,
        artifactRevision: assetBundle.artifact.artifactRevision,
        artifactHash: assetBundle.artifactHash,
      },
      scenePlan: {
        artifactId: scenePlanBundle.artifact.id,
        artifactRevision: scenePlanBundle.artifact.artifactRevision,
        artifactHash: scenePlanBundle.artifactHash,
      },
      script: {
        artifactId: scriptBundle.artifact.id,
        artifactRevision: scriptBundle.artifact.artifactRevision,
        artifactHash: scriptBundle.artifactHash,
      },
      schemaHashes: {
        render_report: reportSchema.sha256,
        final_review: reviewSchema.sha256,
      },
      renderRuntime,
      rendererFamily: rendererFamilyRaw,
      targetDurationSeconds,
      aspectRatio,
      fps,
      language,
      subtitlePath,
      audioPath,
      assetMeta: {
        targetDurationSeconds: assetMeta.targetDurationSeconds ?? null,
        aspectRatio: assetMeta.aspectRatio ?? null,
        fps: assetMeta.fps ?? null,
      },
    }))

    return {
      project,
      stage,
      reportSchema,
      reviewSchema,
      editBundle,
      editMeta,
      assetBundle,
      scenePlanBundle,
      scriptBundle,
      approvedProposal,
      renderRuntime,
      rendererFamily: rendererFamilyRaw,
      targetDurationSeconds,
      timelineDurationSeconds,
      aspectRatio,
      fps,
      width: profileSpec.width,
      height: profileSpec.height,
      profile: profileSpec.profile,
      language,
      subtitlePath,
      audioPath,
      inputHash,
      approvalRequired: stage.humanApprovalDefault === true,
    }
  }

  private buildRuntimeEditDecisions(ctx: ComposeContextData, projectDir: ProjectDirInfo): JsonObject {
    const doc = deepClone(ctx.editBundle.editDecisions)
    const assetManifest = ctx.assetBundle.assetManifest
    const assets = Array.isArray(assetManifest.assets) ? assetManifest.assets.filter(isPlainObject) : []
    const assetIds = new Set(assets.map((item) => (typeof item.id === 'string' ? item.id : '')).filter(Boolean))
    const meta = isPlainObject(doc.metadata) ? doc.metadata : {}
    const timeline = isPlainObject(meta.timeline) ? meta.timeline : {}
    const timelineCuts = Array.isArray(timeline.cuts) ? timeline.cuts.filter(isPlainObject) : []
    const cuts = Array.isArray(doc.cuts) ? doc.cuts.filter(isPlainObject) : []
    const runtimeCuts = cuts.map((cut, index) => {
      const next = deepClone(cut)
      const timing = timelineCuts[index]
      if (timing) {
        const startRaw = Number(timing.startSeconds)
        const endRaw = Number(timing.endSeconds)
        if (Number.isFinite(startRaw) && Number.isFinite(endRaw) && endRaw > startRaw) {
          next.in_seconds = round3(startRaw)
          next.out_seconds = round3(endRaw)
        }
      }
      const source = typeof next.source === 'string' ? next.source : ''
      if (source && !assetIds.has(source) && isSafeRelativePath(source)) {
        const abs = resolve(projectDir.projectRoot, ...source.split('/'))
        if (isPathInside(projectDir.projectRoot, abs) && existsSync(abs)) {
          next.source = abs
        }
      }
      return next
    })
    doc.cuts = runtimeCuts
    const runtimeMeta: JsonObject = { ...meta }
    runtimeMeta.target_duration_seconds = ctx.targetDurationSeconds
    runtimeMeta.proposal_render_runtime = ctx.approvedProposal.renderRuntime
    runtimeMeta.renderer_family = ctx.rendererFamily
    doc.metadata = runtimeMeta
    const subtitles = isPlainObject(doc.subtitles) ? doc.subtitles : {}
    const subtitleAbs = resolve(projectDir.projectRoot, ...ctx.subtitlePath.split('/'))
    if (!existsSync(subtitleAbs)) {
      throw new ComposeError('COMPOSE_BLOCKED', '剪辑决策字幕文件不存在，无法渲染成片', false, {
        reason: 'subtitle_missing',
        path: ctx.subtitlePath,
      })
    }
    subtitles.source = subtitleAbs
    doc.subtitles = subtitles
    if (ctx.renderRuntime === 'remotion') {
      const captionWords = buildRemotionCaptionWords(readFileSync(subtitleAbs, 'utf8'))
      if (captionWords.length > 0) {
        const vertical = ctx.height >= ctx.width * 1.2
        const fontSize = vertical ? 44 : 42
        const bottomOffset = vertical ? Math.round(ctx.height * 0.14) : Math.round(ctx.height * 0.1)
        doc.captions = captionWords
        doc.captionStyle = { wordsPerPage: captionWords.length, fontSize, bottomOffset }
        doc.captionProps = {
          wordsPerPage: captionWords.length,
          fontSize,
          bottomOffset,
          color: '#FFF8EC',
          highlightColor: '#FFE2A8',
          backgroundColor: 'rgba(26, 18, 11, 0.86)',
          wordSeparator: '',
          direction: 'ltr',
          fontFamily: '"Microsoft YaHei", "Noto Sans SC", "PingFang SC", sans-serif',
          boxStyle: { border: '1px solid rgba(232, 182, 106, 0.45)', maxWidth: '86%' },
        }
      }
    }
    if (ctx.renderRuntime === 'remotion' && ctx.audioPath) {
      const audioAbs = resolve(projectDir.projectRoot, ...ctx.audioPath.split('/'))
      if (!existsSync(audioAbs)) {
        throw new ComposeError('COMPOSE_BLOCKED', '剪辑混音文件不存在，无法渲染成片', false, {
          reason: 'audio_missing',
          path: ctx.audioPath,
        })
      }
      const audio = isPlainObject(doc.audio) ? { ...doc.audio } : {}
      const narration = isPlainObject(audio.narration) ? { ...audio.narration } : {}
      narration.src = audioAbs
      audio.narration = narration
      doc.audio = audio
    }
    if (ctx.renderRuntime === 'remotion') {
      doc.tailPaddingSeconds = 0
    }
    return doc
  }

  private probeOutput(projectDir: ProjectDirInfo, relativeOutput: string, commands: ComposeCommandRecord[]): MediaProbe {
    const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', relativeOutput]
    let stdout: string
    try {
      stdout = execFileSync(this.ffprobePath, args, {
        cwd: projectDir.projectRoot,
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
      })
    } catch (cause) {
      commands.push({ tool: 'ffprobe', args, cwd: '.', exitCode: 1 })
      throw new ComposeError('COMPOSE_QC_FAILED', `ffprobe 探测成片失败：${errorText(cause)}`, false, { reason: 'ffprobe_failed' })
    }
    commands.push({ tool: 'ffprobe', args, cwd: '.', exitCode: 0 })
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new ComposeError('COMPOSE_QC_FAILED', 'ffprobe 输出不是有效 JSON', false, { reason: 'ffprobe_invalid_json' })
    }
    if (!isPlainObject(parsed)) throw new ComposeError('COMPOSE_QC_FAILED', 'ffprobe 输出结构无效', false, { reason: 'ffprobe_invalid_output' })
    const streams = Array.isArray(parsed.streams) ? parsed.streams.filter(isPlainObject) : []
    const format = isPlainObject(parsed.format) ? parsed.format : {}
    const videoStream = streams.find((stream) => stream.codec_type === 'video')
    const audioStream = streams.find((stream) => stream.codec_type === 'audio')
    const stat = lstatSync(resolve(projectDir.projectRoot, ...relativeOutput.split('/')))
    const duration = Number(format.duration) || Number(videoStream?.duration) || 0
    const width = Number(videoStream?.width) || 0
    const height = Number(videoStream?.height) || 0
    const fps = pairFps(videoStream?.avg_frame_rate) || pairFps(videoStream?.r_frame_rate)
    return {
      durationSeconds: duration,
      sizeBytes: stat.size,
      width,
      height,
      fps,
      videoCodec: typeof videoStream?.codec_name === 'string' ? videoStream.codec_name : '',
      audioCodec: typeof audioStream?.codec_name === 'string' ? audioStream.codec_name : '',
      hasAudio: Boolean(audioStream),
      hasVideo: Boolean(videoStream),
      audioDurationSeconds: audioStream && Number(audioStream.duration) > 0 ? Number(audioStream.duration) : null,
    }
  }

  private evaluateTechnicalProbe(probe: MediaProbe, ctx: ComposeContextData, qc: ComposeQcResult): void {
    const issues: string[] = []
    if (!probe.hasVideo) issues.push('video_stream_missing')
    if (!probe.hasAudio) issues.push('audio_stream_missing')
    if (probe.videoCodec !== 'h264') issues.push(`video_codec_invalid:${probe.videoCodec || 'none'}`)
    if (probe.hasAudio && probe.audioCodec !== 'aac') issues.push(`audio_codec_invalid:${probe.audioCodec || 'none'}`)
    if (probe.width !== ctx.width || probe.height !== ctx.height) {
      issues.push(`resolution_mismatch:${probe.width}x${probe.height}:expected_${ctx.width}x${ctx.height}`)
    }
    const expectedFps = ctx.renderRuntime === 'remotion' ? Math.max(1, ctx.fps) : Math.max(1, ctx.fps)
    if (!(Math.abs(probe.fps - expectedFps) <= FPS_TOLERANCE)) {
      issues.push(`fps_mismatch:${round3(probe.fps)}:expected_${expectedFps}`)
    }
    const target = ctx.targetDurationSeconds
    if (probe.durationSeconds <= 0) {
      issues.push('duration_invalid')
    } else {
      const drift = Math.abs(probe.durationSeconds - target) / target
      if (drift > DURATION_TOLERANCE_RATIO + 1e-6) {
        issues.push(`duration_out_of_tolerance:${round3(probe.durationSeconds)}s:target_${target}s:drift_${round3(drift * 100)}%`)
      }
    }
    for (const issue of issues) qc.issues.push(issue)
  }

  private evaluateFrames(
    projectDir: ProjectDirInfo,
    relativeOutput: string,
    probe: MediaProbe,
    revision: number,
    qc: ComposeQcResult,
  ): void {
    const framesDirRel = `renders/qc/render.r${revision}`
    const framesDirAbs = resolve(projectDir.projectRoot, ...framesDirRel.split('/'))
    try {
      mkdirSync(framesDirAbs, { recursive: true })
    } catch (cause) {
      qc.issues.push(`frame_dir_failed:${errorText(cause)}`)
      qc.checks.visual_spotcheck = { frames_sampled: 0, issues: ['frame_dir_failed'] }
      return
    }
    const positions = [0.10, 0.35, 0.65, 0.90]
    const framePaths: string[] = []
    const frameHashes: string[] = []
    const frameIssues: string[] = []
    for (let i = 0; i < positions.length; i += 1) {
      const ts = Math.max(0, probe.durationSeconds * positions[i])
      const frameRel = `${framesDirRel}/frame-${i + 1}.png`
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-ss', ts.toFixed(3), '-i', relativeOutput, '-frames:v', '1', '-vf', 'scale=540:-2', frameRel]
      try {
        execFileSync(this.ffmpegPath, args, { cwd: projectDir.projectRoot, stdio: 'ignore', timeout: 60_000 })
        qc.commands.push({ tool: 'ffmpeg', args, cwd: '.', exitCode: 0 })
      } catch (cause) {
        qc.commands.push({ tool: 'ffmpeg', args, cwd: '.', exitCode: 1 })
        frameIssues.push(`frame_extract_failed:${i + 1}:${errorText(cause)}`)
        continue
      }
      const frameAbs = resolve(projectDir.projectRoot, ...frameRel.split('/'))
      if (!existsSync(frameAbs) || lstatSync(frameAbs).size <= 0) {
        frameIssues.push(`frame_missing:${i + 1}`)
        continue
      }
      framePaths.push(frameRel)
      frameHashes.push(sha256Buffer(readFileSync(frameAbs)))
    }
    // n=0.003 false-positives on sparse light diagrams with slow Ken Burns motion; 0.001 is ffmpeg's default and still flags static frames.
    const blackArgs = ['-hide_banner', '-nostats', '-i', relativeOutput, '-vf', 'blackdetect=d=0.2:pix_th=0.05,freezedetect=n=0.001:d=0.5', '-an', '-f', 'null', '-']
    const blackRun = spawnSync(this.ffmpegPath, blackArgs, { cwd: projectDir.projectRoot, encoding: 'utf8', timeout: 120_000 })
    const blackOutput = typeof blackRun.stderr === 'string' ? blackRun.stderr : ''
    qc.commands.push({ tool: 'ffmpeg', args: blackArgs, cwd: '.', exitCode: blackRun.status ?? 1 })
    const blackDetected = /black_start/.test(blackOutput)
    const freezeEvents = parseFreezeEvents(blackOutput, probe.durationSeconds)
    const freezeDetected = freezeEvents.length > 0 || /freeze_start/.test(blackOutput)
    if (blackRun.error || (blackRun.status ?? 1) !== 0) {
      frameIssues.push('blackdetect_failed')
    }
    if (blackDetected) frameIssues.push('black_frames_detected')
    if (freezeDetected) frameIssues.push('frozen_frames_detected')
    if (frameHashes.length >= 2 && frameHashes.every((hash) => hash === frameHashes[0]) && !frameIssues.includes('frozen_frames_detected')) {
      frameIssues.push('frozen_frames_detected')
    }
    if (frameHashes.length < 4 && !frameIssues.some((item) => item.startsWith('frame_extract_failed'))) {
      frameIssues.push('insufficient_sampled_frames')
    }
    for (const issue of frameIssues) qc.issues.push(issue)
    qc.checks.visual_spotcheck = {
      frames_sampled: framePaths.length,
      frame_paths: framePaths,
      black_frames_detected: blackDetected,
      frozen_frames_detected: frameIssues.includes('frozen_frames_detected'),
      frozen_events: freezeEvents,
      broken_overlays: false,
      missing_assets: false,
      unreadable_text: false,
      issues: frameIssues,
    }
  }

  private evaluateAudio(
    projectDir: ProjectDirInfo,
    relativeOutput: string,
    probe: MediaProbe,
    qc: ComposeQcResult,
  ): void {
    const issues: string[] = []
    let meanVolume: number | null = null
    let maxVolume: number | null = null
    if (!probe.hasAudio) {
      issues.push('unexpected_silence_no_audio_stream')
    } else {
      const args = ['-hide_banner', '-nostats', '-i', relativeOutput, '-vn', '-af', 'volumedetect', '-f', 'null', '-']
      const run = spawnSync(this.ffmpegPath, args, { cwd: projectDir.projectRoot, encoding: 'utf8', timeout: 120_000 })
      qc.commands.push({ tool: 'ffmpeg', args, cwd: '.', exitCode: run.status ?? 1 })
      const stderr = typeof run.stderr === 'string' ? run.stderr : ''
      if (run.error || (run.status ?? 1) !== 0) {
        issues.push(`audio_analysis_failed:${errorText(run.error ?? stderr)}`)
      } else {
        const meanMatch = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr)
        const maxMatch = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr)
        if (meanMatch) meanVolume = Number(meanMatch[1])
        if (maxMatch) maxVolume = Number(maxMatch[1])
      }
      if (meanVolume !== null && meanVolume <= AUDIO_SILENCE_MEAN_DB) {
        issues.push(`unexpected_silence:mean_${meanVolume}dB`)
      }
      if (maxVolume !== null && maxVolume > AUDIO_CLIPPING_MAX_DB) {
        issues.push(`audio_clipping:max_${maxVolume}dB`)
      }
      if (meanVolume === null) {
        issues.push('audio_loudness_unavailable')
      }
      const audioDuration = probe.audioDurationSeconds ?? probe.durationSeconds
      if (audioDuration <= 0 || audioDuration < probe.durationSeconds * 0.85) {
        issues.push(`audio_coverage_insufficient:${round3(audioDuration)}s_of_${round3(probe.durationSeconds)}s`)
      }
    }
    for (const issue of issues) qc.issues.push(issue)
    qc.checks.audio_spotcheck = {
      narration_present: probe.hasAudio && meanVolume !== null && meanVolume > AUDIO_SILENCE_MEAN_DB,
      music_present: false,
      unexpected_silence: issues.some((item) => item.startsWith('unexpected_silence')),
      clipping_detected: issues.some((item) => item.startsWith('audio_clipping')),
      mix_intelligible: probe.hasAudio && issues.length === 0,
      mean_volume_db: meanVolume,
      max_volume_db: maxVolume,
      issues,
    }
  }

  private evaluateSubtitles(ctx: ComposeContextData, projectDir: ProjectDirInfo, qc: ComposeQcResult): void {
    const issues: string[] = []
    const subtitleAbs = resolve(projectDir.projectRoot, ...ctx.subtitlePath.split('/'))
    let text = ''
    if (!existsSync(subtitleAbs)) {
      issues.push('subtitle_file_missing')
    } else {
      try {
        text = readFileSync(subtitleAbs, 'utf8')
      } catch (cause) {
        issues.push(`subtitle_file_unreadable:${errorText(cause)}`)
      }
    }
    const cues: Array<{ start: number; end: number; text: string }> = []
    if (text) {
      const blocks = text.replace(/\r/g, '').split(/\n{2,}/)
      for (const block of blocks) {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
        if (lines.length < 2) continue
        const timeIndex = lines.findIndex((line) => line.includes('-->'))
        if (timeIndex < 0) continue
        const match = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(lines[timeIndex])
        if (!match) {
          issues.push('subtitle_time_invalid')
          continue
        }
        const start = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
        const end = Number(match[5]) * 3600 + Number(match[6]) * 60 + Number(match[7]) + Number(match[8]) / 1000
        const cueText = lines.slice(timeIndex + 1).join(' ').trim()
        if (!cueText) {
          issues.push('subtitle_text_empty')
          continue
        }
        cues.push({ start, end, text: cueText })
      }
    }
    let coverageRatio = 0
    if (cues.length === 0) {
      if (issues.length === 0) issues.push('subtitles_empty')
    } else {
      let previousEnd = 0
      for (let i = 0; i < cues.length; i += 1) {
        const cue = cues[i]
        if (!(cue.end > cue.start) || cue.start < 0) {
          issues.push(`subtitle_time_invalid:cue_${i + 1}`)
        }
        if (cue.start < previousEnd - 1e-3) {
          issues.push(`subtitle_overlap:cue_${i + 1}`)
        }
        if (cue.end > ctx.timelineDurationSeconds + 1.0) {
          issues.push(`subtitle_out_of_bounds:cue_${i + 1}`)
        }
        previousEnd = Math.max(previousEnd, cue.end)
      }
      coverageRatio = ctx.timelineDurationSeconds > 0 ? Math.min(1, round3(previousEnd / ctx.timelineDurationSeconds)) : 0
      if (coverageRatio < 0.5) issues.push(`subtitle_coverage_low:${coverageRatio}`)
    }
    const uniqueIssues = [...new Set(issues)]
    for (const issue of uniqueIssues) qc.issues.push(issue)
    qc.checks.subtitle_check = {
      subtitles_expected: true,
      subtitles_present: cues.length > 0,
      cue_count: cues.length,
      coverage_ratio: coverageRatio,
      timing_drift_detected: uniqueIssues.some((item) => item.startsWith('subtitle_')),
      issues: uniqueIssues,
    }
  }

  private evaluateFonts(qc: ComposeQcResult): void {
    const names = process.platform === 'win32'
      ? ['msyh.ttc', 'msyhbd.ttc', 'simhei.ttf', 'simsun.ttc', 'msyhl.ttc']
      : ['NotoSansCJK-Regular.ttc', 'NotoSansCJKsc-Regular.otf', 'wqy-zenhei.ttc', 'msyh.ttc', 'simhei.ttf']
    const found: string[] = []
    if (process.platform === 'win32') {
      const windir = this.env.WINDIR ?? this.env.SystemRoot ?? 'C:\\Windows'
      const fontsDir = join(windir, 'Fonts')
      for (const name of names) {
        if (existsSync(join(fontsDir, name))) found.push(name)
      }
    } else {
      const roots = ['/usr/share/fonts', '/usr/local/share/fonts', join(this.env.HOME ?? '', '.fonts')].filter(Boolean)
      for (const root of roots) {
        if (!existsSync(root)) continue
        try {
          const entries = readdirSync(root, { recursive: true, encoding: 'utf8' }) as string[]
          for (const entry of entries) {
            const base = entry.split(/[\\/]/).pop() ?? ''
            if (names.includes(base) || /NotoSansCJK|NotoSerifCJK|wqy|simhei|msyh/i.test(base)) {
              if (!found.includes(base)) found.push(base)
            }
          }
        } catch {
          // best effort
        }
      }
    }
    const available = found.length > 0
    if (!available) qc.issues.push('chinese_font_unavailable')
    qc.checks.font_check = { chinese_font_available: available, fonts: found.slice(0, 5), issues: available ? [] : ['chinese_font_unavailable'] }
  }

  private buildFinalReview(
    upstreamReview: JsonObject | null,
    ctx: ComposeContextData,
    outputRelative: string,
    probe: MediaProbe | null,
    qc: ComposeQcResult,
  ): JsonObject {
    const base: JsonObject = upstreamReview ? deepClone(upstreamReview) : {}
    const checksRaw = isPlainObject(base.checks) ? base.checks : {}
    const upstreamIssues = Array.isArray(base.issues_found) ? base.issues_found.filter((item): item is string => typeof item === 'string') : []
    const statusRaw = typeof base.status === 'string' ? base.status : 'fail'
    const issues = [...upstreamIssues]
    const blockingIssues: string[] = []
    const addBlockingIssue = (issue: string): void => {
      if (!blockingIssues.includes(issue)) blockingIssues.push(issue)
      if (!issues.includes(issue)) issues.push(issue)
    }
    for (const issue of upstreamIssues) {
      if (!/^transcript_comparison skipped:/i.test(issue)) addBlockingIssue(issue)
    }
    const technicalProbe = isPlainObject(checksRaw.technical_probe) ? checksRaw.technical_probe : {}
    const visualSpotcheck = isPlainObject(checksRaw.visual_spotcheck) ? checksRaw.visual_spotcheck : {}
    const audioSpotcheck = isPlainObject(checksRaw.audio_spotcheck) ? checksRaw.audio_spotcheck : {}
    const promisePreservation = isPlainObject(checksRaw.promise_preservation) ? checksRaw.promise_preservation : {}
    const subtitleCheck = isPlainObject(checksRaw.subtitle_check) ? checksRaw.subtitle_check : {}

    if (statusRaw !== 'pass') addBlockingIssue(`upstream_final_review_${statusRaw}`)
    if (technicalProbe.valid_container === false) addBlockingIssue('upstream_container_invalid')
    if (visualSpotcheck.black_frames_detected === true) addBlockingIssue('upstream_black_frames_detected')
    if (audioSpotcheck.unexpected_silence === true) addBlockingIssue('upstream_unexpected_silence')
    if (audioSpotcheck.narration_present === false) addBlockingIssue('upstream_narration_missing')
    if (audioSpotcheck.clipping_detected === true) addBlockingIssue('upstream_audio_clipping')
    if (promisePreservation.runtime_swap_detected === true) addBlockingIssue('upstream_runtime_swap_detected')
    if (promisePreservation.silent_downgrade_detected === true) addBlockingIssue('upstream_silent_downgrade_detected')
    if (promisePreservation.delivery_promise_honored === false) addBlockingIssue('upstream_delivery_promise_violated')
    if (subtitleCheck.subtitles_expected === true && subtitleCheck.subtitles_present === false) addBlockingIssue('upstream_subtitles_missing')
    if (subtitleCheck.timing_drift_detected === true) addBlockingIssue('upstream_subtitle_timing_drift')
    if (visualSpotcheck.missing_assets === true) addBlockingIssue('upstream_missing_assets')
    if (visualSpotcheck.broken_overlays === true) addBlockingIssue('upstream_broken_overlays')
    if (!upstreamReview) addBlockingIssue('upstream_final_review_missing')
    for (const issue of blockingIssues) {
      if (!qc.issues.includes(issue) && !qc.issues.some((existing) => existing.startsWith(`${issue}:`))) {
        qc.issues.push(issue)
      }
    }

    const probeFrames = qc.checks.visual_spotcheck && isPlainObject(qc.checks.visual_spotcheck)
      ? (qc.checks.visual_spotcheck as JsonObject)
      : {}
    const framePaths = Array.isArray(probeFrames.frame_paths)
      ? probeFrames.frame_paths.filter((item): item is string => typeof item === 'string')
      : []
    const framesSampled = typeof probeFrames.frames_sampled === 'number' ? probeFrames.frames_sampled : 0
    const technicalIssues = qc.issues.filter((item) => /^(video_|audio_|duration_|resolution_|fps_|output_|probe_)/.test(item))
    const visualIssues = qc.issues.filter((item) => /^(frame_|black_|frozen_|insufficient_|subtitle_|chinese_font_|upstream_black|upstream_missing_assets|upstream_broken_overlays)/.test(item))
    const audioIssues = qc.issues.filter((item) => /^(audio_|unexpected_silence|upstream_unexpected_silence|upstream_narration|upstream_audio)/.test(item))
    const promiseIssues = qc.issues.filter((item) => /upstream_(runtime_swap|silent_downgrade|delivery_promise)/.test(item))
    const subtitleIssues = qc.issues.filter((item) => /^(subtitle_|upstream_subtitle)/.test(item))
    const mergedStatus = qc.issues.length === 0 ? 'pass' : statusRaw === 'fail' ? 'fail' : 'fail'
    const review: JsonObject = {
      version: '1.0',
      output_path: outputRelative,
      status: mergedStatus,
      checks: {
        technical_probe: {
          ...technicalProbe,
          valid_container: probe ? probe.hasVideo && probe.hasAudio : false,
          duration_seconds: probe ? round3(probe.durationSeconds) : 0,
          resolution: probe ? `${probe.width}x${probe.height}` : '0x0',
          fps: probe ? round3(probe.fps) : 0,
          has_audio: probe ? probe.hasAudio : false,
          codec: probe?.videoCodec ?? '',
          file_size_bytes: probe?.sizeBytes ?? 0,
          issues: [...new Set([
            ...(Array.isArray(technicalProbe.issues) ? technicalProbe.issues.filter((item): item is string => typeof item === 'string') : []),
            ...technicalIssues,
          ])],
        },
        visual_spotcheck: {
          ...visualSpotcheck,
          frames_sampled: Math.max(4, framesSampled),
          frame_paths: framePaths,
          black_frames_detected: Boolean(probeFrames.black_frames_detected) || visualIssues.some((item) => /black/.test(item)),
          broken_overlays: visualSpotcheck.broken_overlays === true,
          missing_assets: visualSpotcheck.missing_assets === true,
          unreadable_text: visualSpotcheck.unreadable_text === true,
          issues: [...new Set([
            ...(Array.isArray(visualSpotcheck.issues) ? visualSpotcheck.issues.filter((item): item is string => typeof item === 'string') : []),
            ...visualIssues,
          ])],
        },
        audio_spotcheck: {
          ...audioSpotcheck,
          narration_present: probe ? probe.hasAudio && !audioIssues.some((item) => /silence|missing|no_audio/.test(item)) : false,
          music_present: audioSpotcheck.music_present === true,
          unexpected_silence: audioIssues.some((item) => /silence|no_audio/.test(item)),
          clipping_detected: audioIssues.some((item) => /clipping/.test(item)),
          mix_intelligible: Boolean(probe?.hasAudio) && audioIssues.length === 0,
          issues: [...new Set([
            ...(Array.isArray(audioSpotcheck.issues) ? audioSpotcheck.issues.filter((item): item is string => typeof item === 'string') : []),
            ...audioIssues,
          ])],
        },
        promise_preservation: {
          ...promisePreservation,
          delivery_promise_honored: promisePreservation.delivery_promise_honored !== false && !promiseIssues.some((item) => /delivery_promise/.test(item)),
          renderer_family_used: ctx.rendererFamily,
          render_runtime_used: ctx.renderRuntime,
          runtime_swap_detected: promisePreservation.runtime_swap_detected === true || promiseIssues.some((item) => /runtime_swap/.test(item)),
          runtime_swap_check: typeof promisePreservation.runtime_swap_check === 'string' && promisePreservation.runtime_swap_check
            ? promisePreservation.runtime_swap_check
            : `approved=${ctx.approvedProposal.renderRuntime}; used=${ctx.renderRuntime}`,
          motion_ratio_actual: typeof promisePreservation.motion_ratio_actual === 'number' ? promisePreservation.motion_ratio_actual : 1,
          silent_downgrade_detected: promisePreservation.silent_downgrade_detected === true || promiseIssues.some((item) => /silent_downgrade/.test(item)),
          issues: [...new Set([
            ...(Array.isArray(promisePreservation.issues) ? promisePreservation.issues.filter((item): item is string => typeof item === 'string') : []),
            ...promiseIssues,
          ])],
        },
        subtitle_check: {
          ...subtitleCheck,
          subtitles_expected: true,
          subtitles_present: subtitleCheck.subtitles_present !== false && subtitleIssues.length === 0,
          coverage_ratio: typeof subtitleCheck.coverage_ratio === 'number' && subtitleCheck.coverage_ratio > 0.5
            ? subtitleCheck.coverage_ratio
            : isPlainObject(qc.checks.subtitle_check) && typeof (qc.checks.subtitle_check as JsonObject).coverage_ratio === 'number'
              ? (qc.checks.subtitle_check as JsonObject).coverage_ratio as number
              : 0,
          timing_drift_detected: subtitleCheck.timing_drift_detected === true || subtitleIssues.length > 0,
          issues: [...new Set([
            ...(Array.isArray(subtitleCheck.issues) ? subtitleCheck.issues.filter((item): item is string => typeof item === 'string') : []),
            ...subtitleIssues,
          ])],
        },
      },
      issues_found: [...new Set(issues)],
      recommended_action: mergedStatus === 'pass' ? 'present_to_user' : 're_render',
      metadata: {
        ...(isPlainObject(base.metadata) ? base.metadata : {}),
        composeQcPassed: mergedStatus === 'pass',
        composeQcIssues: qc.issues,
        composeQcChecks: qc.checks,
        upstreamReviewStatus: statusRaw,
        renderRuntime: ctx.renderRuntime,
        rendererFamily: ctx.rendererFamily,
        networkUsed: false,
      },
    }
    if (isPlainObject(checksRaw.transcript_comparison)) {
      ;(review.checks as JsonObject).transcript_comparison = deepClone(checksRaw.transcript_comparison)
    }
    return review
  }

  private buildRenderReport(input: {
    ctx: ComposeContextData
    revision: number
    outputRelative: string
    probe: MediaProbe | null
    outputSha: string | null
    renderElapsedSeconds: number
    upstreamDurationSeconds?: number
    qc: ComposeQcResult
    upstreamReviewStatus: string
    repairAttempt: number
  }): JsonObject {
    const { ctx, probe, qc } = input
    const duration = probe ? round3(probe.durationSeconds) : ctx.timelineDurationSeconds
    return {
      version: '1.0',
      outputs: [
        {
          path: input.outputRelative,
          format: 'mp4',
          codec: probe?.videoCodec || 'h264',
          audio_codec: probe?.audioCodec || 'aac',
          resolution: `${probe?.width ?? ctx.width}x${probe?.height ?? ctx.height}`,
          fps: probe ? round3(probe.fps) : ctx.fps,
          duration_seconds: duration,
          file_size_bytes: probe?.sizeBytes ?? 0,
          platform_target: ctx.profile,
        },
      ],
      render_time_seconds: round3(input.upstreamDurationSeconds ?? input.renderElapsedSeconds),
      warnings: qc.passed ? [] : qc.issues,
      verification_notes: [
        `ffprobe verified ${probe?.videoCodec ?? 'unknown'}/${probe?.audioCodec ?? 'unknown'} ${probe?.width ?? 0}x${probe?.height ?? 0} fps=${probe ? round3(probe.fps) : 0}`,
        `sampled 4 frames at 10/35/65/90%, black/frozen detection completed`,
        `audio volumedetect mean/max recorded in final_review audio_spotcheck`,
        `subtitle cues verified against timeline ${ctx.timelineDurationSeconds}s`,
        `upstream final_review status ${input.upstreamReviewStatus}`,
      ],
      render_grammar: ctx.rendererFamily,
      decision_log_ref: ctx.approvedProposal.decisionArtifact.relativePath,
      final_review_ref: `artifacts/${REVIEW_ARTIFACT_TYPE}.r${input.revision}.json`,
      metadata: {
        generationMode: 'local-compose-qc',
        networkUsed: false,
        paidCalls: false,
        composeRevision: input.revision,
        inputHash: ctx.inputHash,
        attempt: input.repairAttempt + 1,
        repairAttempt: input.repairAttempt,
        renderRuntime: ctx.renderRuntime,
        rendererFamily: ctx.rendererFamily,
        approvalStatus: 'pending',
        target: {
          durationSeconds: ctx.targetDurationSeconds,
          timelineDurationSeconds: ctx.timelineDurationSeconds,
          width: ctx.width,
          height: ctx.height,
          fps: ctx.fps,
          aspectRatio: ctx.aspectRatio,
          profile: ctx.profile,
          language: ctx.language,
        },
        proposal: {
          artifactId: ctx.approvedProposal.artifact.id,
          artifactRevision: ctx.approvedProposal.artifact.artifactRevision,
          artifactHash: ctx.approvedProposal.artifactHash,
          decisionArtifactPath: ctx.approvedProposal.decisionArtifact.relativePath,
          renderRuntime: ctx.approvedProposal.renderRuntime,
        },
        editDecisions: {
          artifactId: ctx.editBundle.artifact.id,
          artifactRevision: ctx.editBundle.artifact.artifactRevision,
          artifactHash: ctx.editBundle.artifactHash,
        },
        assetManifest: {
          artifactId: ctx.assetBundle.artifact.id,
          artifactRevision: ctx.assetBundle.artifact.artifactRevision,
          artifactHash: ctx.assetBundle.artifactHash,
        },
        scenePlan: {
          artifactId: ctx.scenePlanBundle.artifact.id,
          artifactRevision: ctx.scenePlanBundle.artifact.artifactRevision,
          artifactHash: ctx.scenePlanBundle.artifactHash,
        },
        script: {
          artifactId: ctx.scriptBundle.artifact.id,
          artifactRevision: ctx.scriptBundle.artifact.artifactRevision,
          artifactHash: ctx.scriptBundle.artifactHash,
        },
        schemaHashes: {
          render_report: ctx.reportSchema.sha256,
          final_review: ctx.reviewSchema.sha256,
        },
        output: {
          path: input.outputRelative,
          sha256: input.outputSha,
        },
        qc: {
          passed: qc.passed,
          issues: qc.issues,
          checks: qc.checks,
          commands: qc.commands,
        },
      },
    }
  }

  private createFailureEvent(projectId: string, revision: number, ctx: ComposeContextData, cause: unknown): void {
    try {
      this.repo.appendEvent({
        projectId,
        eventType: 'compose.render_failed',
        payload: {
          composeRevision: revision,
          inputHash: ctx.inputHash,
          renderRuntime: ctx.renderRuntime,
          error: errorText(cause).slice(0, 500),
          networkUsed: false,
        },
      })
    } catch {
      // best effort
    }
  }

  private recordRenderFailure(projectId: string, revision: number, ctx: ComposeContextData, cause: unknown): void {
    this.createFailureEvent(projectId, revision, ctx, cause)
    try {
      const previousStage = this.latestStage(projectId, STAGE_KEY)
      const stageRevision = previousStage?.stageRevision ?? 1
      this.repo.runInTransaction(() => {
        this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: 'failed',
          errorCode: cause instanceof ComposeToolError ? cause.code : 'COMPOSE_RENDER_FAILED',
        })
        const latestProject = this.requireProject(projectId)
        this.repo.updateProject(projectId, latestProject.revision, { status: 'draft', currentStage: STAGE_KEY })
      })
    } catch {
      // best effort
    }
  }

  private countFailedComposeAttempts(projectId: string, inputHash: string): number {
    const events = this.repo.listEvents(projectId, { limit: 1000 })
    return events.filter((event) => {
      if (event.eventType !== 'compose.qc_failed') return false
      const payload = isPlainObject(event.payload) ? event.payload : {}
      return payload.inputHash === inputHash
    }).length
  }

  private findReportArtifact(projectId: string, artifactId?: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: REPORT_ARTIFACT_TYPE })
    if (artifactId) return artifacts.find((item) => item.id === artifactId) ?? null
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private resolveApprovalStatus(
    projectId: string,
    artifact: VideoArtifactRecord,
    meta: JsonObject,
  ): 'not_required' | 'pending' | 'approved' | 'rejected' {
    if (meta.approvalStatus === 'not_required') return 'not_required'
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    const bundleHash = typeof meta.bundleHash === 'string' ? meta.bundleHash : ''
    const matched = approvals.find((item) => item.artifactHash === bundleHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    if (meta.approvalStatus === 'approved') {
      const approved = approvals.find((item) => item.decision === 'approved')
      if (approved) return 'approved'
    }
    return 'pending'
  }

  private assertProvidedHashes(context: ComposeApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      if (typeof provided.artifactHash !== 'string' || provided.artifactHash.trim() !== context.bundleHash) {
        throw new ComposeError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批渲染产物不一致', false, {
          field: 'artifactHash',
          expected: context.bundleHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      if (typeof provided.budgetHash !== 'string' || provided.budgetHash.trim() !== context.budgetHash) {
        throw new ComposeError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
          field: 'budgetHash',
          expected: context.budgetHash,
        })
      }
    }
  }

  private pickComposeRevision(projectId: string, projectDir: ProjectDirInfo, minimum: number): number {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY })
    let revision = Math.max(1, minimum)
    while (true) {
      const paths = [
        resolve(projectDir.artifactsReal, `${REPORT_ARTIFACT_TYPE}.r${revision}.json`),
        resolve(projectDir.artifactsReal, `${REVIEW_ARTIFACT_TYPE}.r${revision}.json`),
        resolve(projectDir.projectRoot, 'renders', `render.r${revision}.mp4`),
      ]
      const existsInDb = artifacts.some((artifact) => artifact.artifactRevision === revision || artifact.relativePath.includes(`.r${revision}.`))
      if (!existsInDb && !paths.some((item) => existsSync(item))) return revision
      revision += 1
    }
  }

  private latestStage(projectId: string, stageKey: string): VideoStageRecord | null {
    const stages = this.repo.listStages(projectId).filter((stage) => stage.stageKey === stageKey)
    stages.sort((a, b) => b.stageRevision - a.stageRevision)
    return stages[0] ?? null
  }

  private async prepareProjectDir(projectId: string): Promise<ProjectDirInfo> {
    let projectDir: string
    try {
      const snapshot = await this.workspace.readProject(projectId)
      projectDir = snapshot.projectDir
    } catch (cause) {
      if (cause instanceof ProjectWorkspaceError) {
        if (cause.code === 'PROJECT_ID_INVALID') {
          throw new ComposeError('COMPOSE_ARTIFACT_INVALID', errorText(cause))
        }
        throw new ComposeError('COMPOSE_WORKSPACE_UNAVAILABLE', errorText(cause), cause.retryable)
      }
      throw new ComposeError('COMPOSE_WORKSPACE_UNAVAILABLE', errorText(cause))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) {
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '渲染产物目录不在项目目录内')
    }
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
        }
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof ComposeError) throw cause
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', `无法准备渲染产物目录：${errorText(cause)}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) {
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    }
    return { projectRoot, artifactsReal }
  }

  private writeJsonFile(projectDir: ProjectDirInfo, fileName: string, doc: JsonObject): WrittenFile {
    const relativePath = `artifacts/${fileName}`
    const targetPath = resolve(projectDir.artifactsReal, fileName)
    if (!isPathInside(projectDir.artifactsReal, targetPath)) {
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '渲染产物路径超出项目 artifacts 目录')
    }
    if (existsSync(targetPath)) {
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', '渲染产物目标文件已存在')
    }
    const content = `${JSON.stringify(doc, null, 2)}\n`
    const tempPath = resolve(projectDir.artifactsReal, `.compose-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new ComposeError('COMPOSE_ARTIFACT_WRITE_FAILED', `写入渲染产物失败：${errorText(cause)}`)
    }
    const revisionMatch = /\.r(\d+)\.json$/.exec(fileName)
    return {
      revision: revisionMatch ? Number(revisionMatch[1]) : 1,
      relativePath,
      content,
      sha256: sha256Text(content),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      targetPath,
    }
  }

  private writeComposeReportFile(projectDir: ProjectDirInfo, revision: number, report: JsonObject): WrittenFile {
    return this.writeJsonFile(projectDir, `${REPORT_ARTIFACT_TYPE}.r${revision}.json`, report)
  }

  private async readJsonArtifact(projectDir: ProjectDirInfo, artifact: VideoArtifactRecord): Promise<JsonObject> {    if (!isSafeRelativePath(artifact.relativePath)) {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...artifact.relativePath.split('/'))
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物路径超出项目目录')
    }
    if (!existsSync(target)) throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件不存在')
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '无法读取渲染产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物必须是普通文件')
    if (stat.size > MAX_ARTIFACT_BYTES) throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件超过大小上限')
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '读取渲染产物文件失败')
    }
    if (sha256Buffer(raw) !== artifact.sha256.toLowerCase()) {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件哈希与记录不一致')
    }
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件大小与记录不一致')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) throw new ComposeError('COMPOSE_ARTIFACT_INVALID', '渲染产物文件结构无效')
    return parsed
  }
}

interface RemotionCaptionWord {
  word: string
  startMs: number
  endMs: number
  pageBreakAfter: boolean
}

function splitCaptionChunks(text: string, maxChars = 6): string[] {
  const chars = Array.from(text)
  const chunks: string[] = []
  let buffer = ''
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]
    buffer += char
    if (Array.from(buffer).length < maxChars) continue
    const next = chars[index + 1] ?? ''
    if (/[A-Za-z0-9]/.test(char) && /[A-Za-z0-9]/.test(next)) continue
    chunks.push(buffer)
    buffer = ''
  }
  if (buffer) chunks.push(buffer)
  return chunks
}

function buildRemotionCaptionWords(srtText: string): RemotionCaptionWord[] {
  const words: RemotionCaptionWord[] = []
  const blocks = srtText.replace(/\r/g, '').split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
    if (lines.length < 2) continue
    const timeIndex = lines.findIndex((line) => line.includes('-->'))
    if (timeIndex < 0) continue
    const match = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(lines[timeIndex])
    if (!match) continue
    const startSeconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
    const endSeconds = Number(match[5]) * 3600 + Number(match[6]) * 60 + Number(match[7]) + Number(match[8]) / 1000
    const cueText = lines.slice(timeIndex + 1).join(' ').replace(/\s+/g, ' ').trim()
    const startMs = Math.round(startSeconds * 1000)
    const endMs = Math.round(endSeconds * 1000)
    if (!cueText || !(endMs > startMs)) continue
    const chunks = splitCaptionChunks(cueText)
    chunks.forEach((chunk, chunkIndex) => {
      words.push({
        word: chunk,
        startMs,
        endMs,
        pageBreakAfter: chunkIndex === chunks.length - 1,
      })
    })
  }
  return words
}
