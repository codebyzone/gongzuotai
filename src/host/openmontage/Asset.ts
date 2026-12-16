import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import {
  CostProtectionError,
  assertBudgetAllowsAdditional,
  assertNoUnreconciledCosts,
  extractApprovedCostAuthorization,
  findUnauthorizedCostTasks,
  parseStrictBudget,
} from './CostProtection'
import {
  LocalSapiAssetToolRunner,
  AssetToolError,
  type AssetToolRequest,
  type AssetToolResult,
  type AssetToolRunner,
} from './AssetTools'
import { PipelineServiceError, validateJsonSchema, type PipelineCapabilitySnapshot, type PipelineManifestView, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ProposalError, type ApprovedProposalContext, type ProposalService } from './Proposal'
import { ScriptError, type ScriptService } from './Script'
import { ScenePlanError, type ScenePlanService } from './ScenePlan'
import { normalizeScriptTtsLanguage } from './ScriptTts'
import { parseWavDurationMs } from '../storybook/StorybookNarrationService'
import { probeMp4 } from '../muse/MuseMediaService'
import {
  ProviderContractViolation,
  buildProviderOperationId,
  normalizeMimeType,
  providerInputHash,
  providerOutputMime,
  resolveProviderCost,
  resolveProviderErrorContract,
  validateProviderOutputContract,
  type ProviderCostStatus,
} from './ProviderContract'
import type {
  SettleVideoCostInput,
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>
type RenderRuntimeName = 'remotion' | 'hyperframes' | 'ffmpeg'
type AssetFormat = 'png' | 'wav' | 'mp4' | 'mp3'

const STAGE_KEY = 'assets'
const ARTIFACT_TYPE = 'asset_manifest'
const ASSET_MANIFEST_SCHEMA_RELATIVE = 'schemas/artifacts/asset_manifest.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024
const MAX_ASSET_BYTES = 64 * 1024 * 1024
const MAX_CACHE_BYTES = 4 * 1024 * 1024
const NARRATION_DURATION_TOLERANCE = 0.15
const CACHE_FILE_NAME = 'asset_cache.json'
const SYSTEM_METADATA_KEYS = [
  'generationMode',
  'sourceGenerationMode',
  'networkUsed',
  'paidCalls',
  'costStatus',
  'unknownCostAssetIds',
  'approvalStatus',
  'approvalId',
  'approvedAt',
  'actor',
  'reviewedArtifactHash',
  'reviewedAssetManifestRevision',
  'approvedArtifactHash',
  'assetManifestRevision',
  'inputHash',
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
  'renderRuntime',
  'renderer',
  'schemaHashes',
  'targetDurationSeconds',
  'aspectRatio',
  'fps',
  'language',
  'availableAssetProviders',
  'budget',
  'assetHashes',
  'assetDetails',
  'deferredAssets',
  'sceneCoverage',
  'narrationCoverage',
  'samples',
  'musicStatus',
  'cachedHits',
  'generatedCount',
  'totalTasks',
  'cachedAssetIds',
  'generatedAssetIds',
  'costLedger',
  'runCostUsd',
  'sampleSectionId',
]

export type AssetErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'ASSET_STAGE_UNAVAILABLE'
  | 'ASSET_SCHEMA_UNAVAILABLE'
  | 'ASSET_SCHEMA_INVALID'
  | 'ASSET_BLOCKED'
  | 'ASSET_QUALITY_INSUFFICIENT'
  | 'ASSET_UNKNOWN_REFERENCE'
  | 'ASSET_PROVIDER_UNAVAILABLE'
  | 'ASSET_TOOL_UNAVAILABLE'
  | 'ASSET_TOOL_FAILED'
  | 'ASSET_TOOL_COST_REQUIRED'
  | 'ASSET_COST_RECONCILIATION_REQUIRED'
  | 'ASSET_GENERATION_FAILED'
  | 'ASSET_APPROVAL_INVALID'
  | 'ASSET_APPROVAL_REQUIRED'
  | 'ASSET_ARTIFACT_NOT_FOUND'
  | 'ASSET_ARTIFACT_INVALID'
  | 'ASSET_ARTIFACT_WRITE_FAILED'
  | 'ASSET_WORKSPACE_UNAVAILABLE'
  | 'ASSET_SERVICE_UNAVAILABLE'
  | 'ASSET_STALE'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'INVALID_STATE'

export class AssetError extends Error {
  constructor(
    readonly code: AssetErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'AssetError'
  }
}

export interface AssetServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  proposal: ProposalService
  script: ScriptService
  scenePlan: ScenePlanService
  assetToolRunner?: AssetToolRunner
  narrationRunner?: AssetToolRunner
  now?: () => Date
}

export interface AssetArtifactBundle {
  artifact: VideoArtifactRecord
  assetManifest: JsonObject
  assetManifestRevision: number
  artifactHash: string
  approvalStatus: 'pending' | 'approved' | 'rejected'
  networkUsed: boolean
  paidCalls: boolean
  assetId?: string
  asset?: JsonObject
  assetIndex?: number
  assetCount?: number
}

export interface AssetGenerateResult extends AssetArtifactBundle {
  approvalRequired: true
  assetCount: number
  totalCostUsd: number
  cachedHits: number
  generatedCount: number
  deferredCount: number
  samples: JsonObject
}

export interface AssetSceneRegenerateResult extends AssetGenerateResult {
  sceneId: string
  previousArtifactId: string
  previousArtifactRevision: number
  regeneratedAssetIds: string[]
  preservedAssetIds: string[]
}

export interface AssetApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  assetManifest: JsonObject
  assetManifestRevision: number
  artifactHash: string
  budgetHash: string
  inputHash: string
}

export interface AssetFinalizeResult {
  approval: VideoApprovalRecord
  artifact: VideoArtifactRecord
  assetManifest: JsonObject
  assetManifestRevision: number
  reviewedArtifactHash: string
  approvedArtifactHash: string
  networkUsed: boolean
  paidCalls: boolean
}

export interface AssetApprovalInput {
  projectId: string
  stageKey: string
  stageRevision: number
  expectedProjectRevision: number
  actor: string
  comment: string
  artifactHash?: unknown
  budgetHash?: unknown
}

export interface AssetRejectInput {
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

interface WrittenManifest {
  revision: number
  relativePath: string
  content: string
  sha256: string
  sizeBytes: number
  targetPath: string
}

interface BudgetInfo {
  currency: string
  capMinor: number | null
  requirePaidApproval: boolean
}

interface PlannedTask {
  assetId: string
  kind: 'narration' | 'visual'
  toolName: string
  provider: string
  assetType: string
  subtype?: string
  format: AssetFormat
  sceneId: string
  sceneIndex: number
  sectionId?: string
  description: string
  prompt: string
  promptTriplet: JsonObject
  outputPath: string
  toolInputs: JsonObject
  cacheKey: string
  targetResolution?: { width: number; height: number }
  expectedSpeechSeconds?: number
  sectionSpanSeconds?: number
  deliveryCuesApplied?: boolean
  providerTextUsed?: boolean
  pace?: string
  language?: string
}

interface DeferredAsset {
  scene_id: string
  sceneIndex: number
  type: string
  description: string
  tool: string
  provider: string
  source: string
  reason: string
}

interface CompletedTask {
  task: PlannedTask
  sha256: string
  sizeBytes: number
  format: AssetFormat
  mimeType: string
  licenseStatus: 'declared' | 'not_declared'
  costStatus: ProviderCostStatus
  remoteJobId?: string | null
  durationSeconds?: number
  resolution?: string
  seed?: number
  model?: string
  provider: string
  license: string
  generationSummary: string
  runnerMetadata?: JsonObject
  networkUsed?: boolean
  costUsd: number
  cached: boolean
  cacheKey: string
  operationId?: string
}

interface TaskFailure {
  assetId: string
  toolName: string
  code: string
  message: string
  retryable: boolean
  billingUncertain?: boolean
  remoteJobId?: string | null
  authRevoked?: boolean
}

interface CostLedgerEntry {
  assetId: string
  operationId: string
  provider: string
  currency: string
  costUsd: number
  actualMinor: number
  costStatus?: ProviderCostStatus
  remoteJobId?: string | null
}

interface SampleInfo extends JsonObject {
  narration: JsonObject
  visual?: JsonObject
}

interface AssetContextData {
  project: VideoProjectRecord
  view: PipelineManifestView
  schema: LoadedSchema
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
  availableAssetTools: Map<string, string>
  availableAssetProviders: Record<string, string>
  stylePlaybook: string
  budget: BudgetInfo
  inputHash: string
}

interface AssetCacheEntry extends JsonObject {
  path: string
  sha256: string
  sizeBytes: number
  format: AssetFormat
  mimeType?: string
  licenseStatus?: 'declared' | 'not_declared'
  costStatus?: ProviderCostStatus
  remoteJobId?: string | null
  provider: string
  license: string
  generationSummary: string
  costUsd: number
  networkUsed?: boolean
  operationId?: string
  durationSeconds?: number
  resolution?: string
  seed?: number
  model?: string
  metadata?: JsonObject
  generatedAt: string
}

interface CacheIndex extends JsonObject {
  version: string
  entries: Record<string, AssetCacheEntry>
}

export class AssetService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly proposal: ProposalService
  private readonly script: ScriptService
  private readonly scenePlan: ScenePlanService
  private readonly assetToolRunner?: AssetToolRunner
  private readonly narrationRunner: AssetToolRunner
  private readonly now: () => Date

  constructor(options: AssetServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.proposal = options.proposal
    this.script = options.script
    this.scenePlan = options.scenePlan
    this.assetToolRunner = options.assetToolRunner
    this.narrationRunner = options.narrationRunner ?? new LocalSapiAssetToolRunner()
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<AssetGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new AssetError('ASSET_BLOCKED', '视频项目已归档，不能生成素材')
    this.assertNoUnreconciledProjectCosts(projectId)
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new AssetError('ASSET_BLOCKED', `项目状态 ${project.status} 不能生成新素材清单`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new AssetError('ASSET_BLOCKED', '项目存在活跃运行，暂不能生成素材')
    }
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new AssetError('ASSET_BLOCKED', '素材阶段仍在执行，暂不能重新生成素材')
    }
    const latestBefore = this.findAssetArtifact(projectId)
    let existingMeta: JsonObject | null = null
    if (latestBefore) {
      const existing = await this.readJsonArtifact(project, latestBefore)
      existingMeta = isPlainObject(existing.metadata) ? existing.metadata : {}
    }
    const ctx = await this.loadContext(project)
    if (existingMeta && existingMeta.approvalStatus === 'approved' && existingMeta.inputHash === ctx.inputHash) {
      throw new AssetError('ASSET_BLOCKED', '当前素材清单已批准，不能直接重新生成')
    }
    const namespace = latestBefore && existingMeta && existingMeta.inputHash !== ctx.inputHash
      ? ctx.inputHash.slice(0, 12)
      : undefined
    const assetStageRevision = stageRecord?.stageRevision ?? 1
    const planned = this.planTasks(ctx, { namespace })
    this.assertCostGuards(ctx, planned.tasks)
    const projectDir = await this.prepareProjectDir(projectId)
    const cache = this.loadCacheIndex(projectDir)
    const execution = await this.executeTasks({
      projectId,
      ctx,
      assetStageRevision,
      projectDir,
      tasks: planned.tasks,
      cache,
    })
    const { completed, failures, costLedger } = execution

    if (failures.length > 0) {
      this.markStageFailed(projectId, failures, completed, ctx)
      throw new AssetError(
        'ASSET_GENERATION_FAILED',
        `素材生成失败 ${failures.length} 项，已保留成功的缓存素材`,
        true,
        {
          stageKey: STAGE_KEY,
          failedAssets: failures,
          succeededAssetIds: completed.map((item) => item.task.assetId),
          cachedHits: completed.filter((item) => item.cached).length,
        },
      )
    }

    const totalCostUsd = roundUsd(completed.reduce((sum, item) => sum + roundUsd(item.costUsd), 0))
    if (ctx.budget.capMinor !== null && Math.round(totalCostUsd * 100) > ctx.budget.capMinor) {
      throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `素材生成费用 ${totalCostUsd} 超出项目预算上限`, false, {
        reason: 'budget_exceeded',
        totalCostUsd,
        capMinor: ctx.budget.capMinor,
        currency: ctx.budget.currency,
      })
    }

    const samples = this.createSamples(projectDir, ctx, completed, namespace)
    const revision = this.pickAssetRevision(projectId, projectDir, 0)
    const runCostUsd = roundUsd(costLedger.reduce((sum, item) => sum + item.costUsd, 0))
    const cachedHits = completed.filter((item) => item.cached).length
    const generatedCount = completed.length - cachedHits
    const usage = this.usageFlags(completed)
    const paidCalls = runCostUsd > 0 || usage.unknownCostAssetIds.length > 0
    const manifest = this.buildManifest(ctx, completed, samples, {
      revision,
      totalCostUsd,
      runCostUsd,
      costLedger,
      cachedHits,
      generatedCount,
      planned,
      usage,
      paidCalls,
    })
    this.validateManifest(manifest, ctx, projectDir, { verifyFiles: true })
    const written = this.writeManifestFile(projectDir, revision, manifest)
    const artifactHash = computeAssetArtifactHash({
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
            ...(isPlainObject(manifest.metadata) ? manifest.metadata : {}),
            assetManifestRevision: written.revision,
            artifactHash,
          },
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
          eventType: 'assets.generated',
          payload: {
            artifactId: created.id,
            assetManifestRevision: written.revision,
            artifactHash,
            approvalStatus: 'pending',
            assetCount: completed.length,
            totalCostUsd,
            runCostUsd,
            cachedHits,
            generatedCount,
            deferredCount: planned.deferred.length,
            revision: updated.revision,
            networkUsed: usage.networkUsed,
            paidCalls,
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
      assetManifest: manifest,
      assetManifestRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      approvalRequired: true,
      assetCount: completed.length,
      totalCostUsd,
      cachedHits,
      generatedCount,
      deferredCount: planned.deferred.length,
      samples,
      networkUsed: usage.networkUsed,
      paidCalls,
    }
  }

  private assertNoUnreconciledProjectCosts(projectId: string): void {
    try {
      assertNoUnreconciledCosts(this.repo.listCosts(projectId))
    } catch (cause) {
      if (cause instanceof CostProtectionError) {
        throw new AssetError('ASSET_COST_RECONCILIATION_REQUIRED', cause.message, false, cause.details)
      }
      throw cause
    }
  }

  private assertCostGuards(ctx: AssetContextData, tasks: PlannedTask[]): void {
    const costs = this.repo.listCosts(ctx.project.id)
    try {
      assertNoUnreconciledCosts(costs)
      const budget = parseStrictBudget(ctx.project.settings.budget)
      if (budget) assertBudgetAllowsAdditional(costs, budget)
    } catch (cause) {
      if (cause instanceof CostProtectionError) {
        if (cause.code === 'COST_RECONCILIATION_REQUIRED') {
          throw new AssetError('ASSET_COST_RECONCILIATION_REQUIRED', cause.message, false, cause.details)
        }
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', cause.message, false, {
          reason: 'budget_exceeded',
          ...(cause.details ?? {}),
        })
      }
      throw cause
    }
    const authorization = extractApprovedCostAuthorization(ctx.approvedProposal.artifact.metadata)
    const check = findUnauthorizedCostTasks(
      authorization,
      tasks.map((task) => ({ toolName: task.toolName, provider: task.provider || task.toolName })),
    )
    if (check.missingApproval) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '已批准方案缺少成本授权记录，禁止执行付费或外部工具调用', false, {
        reason: 'cost_authorization_required',
        tools: check.unauthorizedTools,
      })
    }
    if (check.unauthorizedTools.length > 0) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '素材任务包含未在已批准方案中授权的工具，必须先重新审批方案', false, {
        reason: 'tool_not_approved',
        tools: check.unauthorizedTools,
      })
    }
    if (check.providerMismatches.length > 0) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '素材任务使用了与已批准方案不同的 provider，必须先重新审批方案', false, {
        reason: 'provider_changed',
        mismatches: check.providerMismatches,
      })
    }
  }

  private async executeTasks(input: {
    projectId: string
    ctx: AssetContextData
    assetStageRevision: number
    projectDir: ProjectDirInfo
    tasks: PlannedTask[]
    cache: CacheIndex
  }): Promise<{ completed: CompletedTask[]; failures: TaskFailure[]; costLedger: CostLedgerEntry[] }> {
    const { projectId, ctx, assetStageRevision, projectDir, cache } = input
    const completed: CompletedTask[] = []
    const failures: TaskFailure[] = []
    const costLedger: CostLedgerEntry[] = []
    for (const task of input.tasks) {
      const cacheEntry = cache.entries[task.cacheKey]
      if (cacheEntry && this.isValidCachedEntry(projectDir, task, cacheEntry)) {
        completed.push(this.completedFromCache(task, cacheEntry))
        continue
      }
      const runner = this.resolveRunner(task)
      if (!runner) {
        failures.push({
          assetId: task.assetId,
          toolName: task.toolName,
          code: 'ASSET_TOOL_UNAVAILABLE',
          message: `素材工具 ${task.toolName} 未配置可用的本地运行器`,
          retryable: false,
        })
        continue
      }
      const operation = this.resolveAssetOperationId(projectId, assetStageRevision, task)
      if (!operation.ok) {
        failures.push({
          assetId: task.assetId,
          toolName: task.toolName,
          code: 'ASSET_COST_RECONCILIATION_REQUIRED',
          message: `素材 ${task.assetId} 已存在费用记录（${operation.existing.status}），禁止自动重复付费；请恢复缓存或人工对账`,
          retryable: false,
        })
        continue
      }
      const operationId = operation.operationId
      try {
        this.repo.reserveCost({
          projectId,
          operationId,
          provider: task.provider || task.toolName,
          currency: ctx.budget.currency,
          estimatedMinor: 0,
        })
      } catch (cause) {
        const conflict = cause instanceof Error && (cause as { code?: unknown }).code === 'COST_OPERATION_CONFLICT'
        failures.push({
          assetId: task.assetId,
          toolName: task.toolName,
          code: conflict ? 'ASSET_COST_RECONCILIATION_REQUIRED' : 'ASSET_GENERATION_FAILED',
          message: conflict
            ? `素材 ${task.assetId} 的费用操作已存在，禁止自动重复付费；请人工对账`
            : `无法登记素材费用：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
          retryable: !conflict,
        })
        continue
      }
      const request: AssetToolRequest = {
        projectId,
        projectRevision: ctx.project.revision,
        projectRoot: projectDir.projectRoot,
        toolName: task.toolName,
        provider: task.provider,
        assetType: task.assetType,
        description: task.description,
        inputs: { ...task.toolInputs, output_path: task.outputPath },
        outputPath: task.outputPath,
        assetId: task.assetId,
        ...(task.targetResolution ? { targetResolution: task.targetResolution } : {}),
      }
      let result: AssetToolResult
      try {
        result = await runner.execute(request)
      } catch (cause) {
        const contract = resolveProviderErrorContract(cause)
        const uncertain = contract.billingUncertain || contract.remoteJobId !== null
        if (uncertain) {
          this.safeSettleCost(operationId, {
            status: 'unknown',
            ...(contract.remoteJobId ? { remoteJobId: contract.remoteJobId } : {}),
          })
        } else {
          this.safeSettleCost(operationId, { status: 'failed', actualMinor: 0 })
        }
        failures.push(this.failureFromToolError(task, cause))
        continue
      }
      try {
        const verified = await this.verifyAndBuildCompleted(task, result, projectDir, runner.id)
        const built: CompletedTask = { ...verified, operationId }
        const actualMinor = built.costStatus === 'unknown' ? 0 : Math.round(built.costUsd * 100)
        if (built.costStatus === 'unknown') {
          this.safeSettleCost(operationId, {
            status: 'unknown',
            ...(built.remoteJobId ? { remoteJobId: built.remoteJobId } : {}),
          })
        } else {
          this.safeSettleCost(operationId, {
            status: 'succeeded',
            actualMinor,
            ...(built.remoteJobId ? { remoteJobId: built.remoteJobId } : {}),
          })
        }
        const cacheEntryNext: AssetCacheEntry = {
          path: built.task.outputPath,
          sha256: built.sha256,
          sizeBytes: built.sizeBytes,
          format: built.format,
          mimeType: built.mimeType,
          licenseStatus: built.licenseStatus,
          costStatus: built.costStatus,
          ...(built.remoteJobId ? { remoteJobId: built.remoteJobId } : {}),
          provider: built.provider,
          license: built.license,
          generationSummary: built.generationSummary,
          costUsd: built.costUsd,
          operationId,
          ...(built.durationSeconds !== undefined ? { durationSeconds: built.durationSeconds } : {}),
          ...(built.resolution ? { resolution: built.resolution } : {}),
          ...(built.seed !== undefined ? { seed: built.seed } : {}),
          ...(built.model ? { model: built.model } : {}),
          ...(built.networkUsed ? { networkUsed: true } : {}),
          ...(built.runnerMetadata ? { metadata: built.runnerMetadata } : {}),
          generatedAt: this.now().toISOString(),
        }
        cache.entries[task.cacheKey] = cacheEntryNext
        this.writeCacheIndex(projectDir, cache)
        completed.push(built)
        costLedger.push({
          assetId: task.assetId,
          operationId,
          provider: task.provider,
          currency: ctx.budget.currency,
          costUsd: roundUsd(built.costUsd),
          actualMinor,
          costStatus: built.costStatus,
          ...(built.remoteJobId ? { remoteJobId: built.remoteJobId } : {}),
        })
      } catch (cause) {
        const normalized = resolveProviderCost(result)
        const errorContract = resolveProviderErrorContract(cause)
        const remoteJobId = normalized.remoteJobId ?? errorContract.remoteJobId
        const uncertain = normalized.costStatus === 'unknown' || remoteJobId !== null || errorContract.billingUncertain
        if (uncertain) {
          this.safeSettleCost(operationId, {
            status: 'unknown',
            ...(remoteJobId ? { remoteJobId } : {}),
          })
        } else if (normalized.costStatus === 'known' && normalized.actualMinor !== null) {
          this.safeSettleCost(operationId, { status: 'failed', actualMinor: normalized.actualMinor })
        } else {
          this.safeSettleCost(operationId, { status: 'failed', actualMinor: 0 })
        }
        failures.push(this.failureFromVerification(task, cause, uncertain ? 'unknown' : normalized.costStatus === 'known' ? 'known' : 'local'))
      }
    }
    return { completed, failures, costLedger }
  }

  async regenerateScene(
    projectId: string,
    sceneId: string,
    options: { expectedArtifactRevision?: number } = {},
  ): Promise<AssetSceneRegenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new AssetError('ASSET_BLOCKED', '视频项目已归档，不能重新生成镜头素材')
    this.assertNoUnreconciledProjectCosts(projectId)
    if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new AssetError('ASSET_BLOCKED', `项目状态 ${project.status} 不能重新生成镜头素材`)
    }
    if (project.status === 'queued' && this.repo.getActiveRun(projectId)) {
      throw new AssetError('ASSET_BLOCKED', '项目存在活跃运行，暂不能重新生成镜头素材')
    }
    const normalizedSceneId = typeof sceneId === 'string' ? sceneId.trim() : ''
    if (!normalizedSceneId || normalizedSceneId.length > 200) {
      throw new AssetError('ASSET_UNKNOWN_REFERENCE', '必须指定有效的镜头 ID', false, {
        reason: 'unknown_scene_reference',
      })
    }
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new AssetError('ASSET_BLOCKED', '素材阶段仍在执行，暂不能重新生成镜头素材')
    }
    const latestBefore = this.findAssetArtifact(projectId)
    if (!latestBefore) {
      throw new AssetError('ASSET_ARTIFACT_NOT_FOUND', '尚未生成素材清单，无法单镜头重新生成')
    }
    if (options.expectedArtifactRevision !== undefined) {
      if (!Number.isInteger(options.expectedArtifactRevision) || options.expectedArtifactRevision < 1) {
        throw new AssetError('REVISION_CONFLICT', 'expectedArtifactRevision 必须为正整数')
      }
      if (latestBefore.artifactRevision !== options.expectedArtifactRevision) {
        throw new AssetError(
          'REVISION_CONFLICT',
          `expectedArtifactRevision ${options.expectedArtifactRevision} 已过期，当前素材清单修订为 ${latestBefore.artifactRevision}`,
          false,
          { expectedArtifactRevision: options.expectedArtifactRevision, actualArtifactRevision: latestBefore.artifactRevision },
        )
      }
    }
    const existingManifest = await this.readJsonArtifact(project, latestBefore)
    const existingMeta = isPlainObject(existingManifest.metadata) ? existingManifest.metadata : {}
    const ctx = await this.loadContext(project)
    if (existingMeta.inputHash !== ctx.inputHash) {
      throw new AssetError('ASSET_STALE', '当前素材清单基于旧输入，请先重新生成并批准最新素材清单', false, {
        reason: 'asset_input_stale',
        expectedInputHash: ctx.inputHash,
        actualInputHash: typeof existingMeta.inputHash === 'string' ? existingMeta.inputHash : null,
      })
    }
    if (!ctx.scenes.some((scene) => typeof scene.id === 'string' && scene.id.trim() === normalizedSceneId)) {
      throw new AssetError('ASSET_UNKNOWN_REFERENCE', `未找到镜头 ${normalizedSceneId}`, false, {
        reason: 'unknown_scene_reference',
        sceneId: normalizedSceneId,
      })
    }
    const projectDir = await this.prepareProjectDir(projectId)
    this.validateManifest(existingManifest, ctx, projectDir, { verifyFiles: true })
    const planned = this.planTasks(ctx)
    const targetTasks = planned.tasks.filter((task) => task.kind === 'visual' && task.sceneId === normalizedSceneId)
    if (targetTasks.length === 0) {
      throw new AssetError('ASSET_BLOCKED', `镜头 ${normalizedSceneId} 没有可重新生成的素材需求`, false, {
        reason: 'scene_has_no_generatable_assets',
        sceneId: normalizedSceneId,
      })
    }
    const revision = this.pickAssetRevision(projectId, projectDir, latestBefore.artifactRevision + 1)
    const existingAssets = Array.isArray(existingManifest.assets) ? existingManifest.assets.filter(isPlainObject) : []
    const droppedAssets = existingAssets.filter((asset) => !isNarrationAssetEntry(asset)
      && typeof asset.scene_id === 'string' && asset.scene_id.trim() === normalizedSceneId)
    const droppedIds = new Set(droppedAssets.map((asset) => (typeof asset.id === 'string' ? asset.id.trim() : '')).filter(Boolean))
    const preservedAssets = existingAssets.filter((asset) => {
      const id = typeof asset.id === 'string' ? asset.id.trim() : ''
      return !droppedIds.has(id)
    })
    const preservedAssetIds = preservedAssets
      .map((asset) => (typeof asset.id === 'string' ? asset.id.trim() : ''))
      .filter(Boolean)
    const usedIds = new Set(existingAssets.map((asset) => (typeof asset.id === 'string' ? asset.id.trim() : '')).filter(Boolean))
    const usedPaths = new Set(existingAssets.map((asset) => (typeof asset.path === 'string' ? asset.path.trim() : '')).filter(Boolean))
    const regenTasks: PlannedTask[] = targetTasks.map((task) => {
      const assetId = uniqueName(`${task.assetId}-r${revision}`, usedIds)
      const slash = task.outputPath.lastIndexOf('/')
      const dir = slash >= 0 ? task.outputPath.slice(0, slash + 1) : ''
      const outputPath = uniquePath(`${dir}${assetId}.${task.format}`, usedPaths)
      const cacheKey = sha256Hex(canonicalJson({
        baseCacheKey: task.cacheKey,
        regenerationRevision: revision,
        sceneId: normalizedSceneId,
        assetId,
      }))
      return { ...task, assetId, outputPath, cacheKey }
    })
    this.assertCostGuards(ctx, regenTasks)
    const cache = this.loadCacheIndex(projectDir)
    const execution = await this.executeTasks({
      projectId,
      ctx,
      assetStageRevision: stageRecord?.stageRevision ?? 1,
      projectDir,
      tasks: regenTasks,
      cache,
    })
    const { completed, failures, costLedger } = execution
    if (failures.length > 0) {
      this.markStageFailed(projectId, failures, completed, ctx)
      throw new AssetError(
        'ASSET_GENERATION_FAILED',
        `镜头 ${normalizedSceneId} 素材重新生成失败 ${failures.length} 项，已保留其他素材`,
        true,
        {
          stageKey: STAGE_KEY,
          sceneId: normalizedSceneId,
          failedAssets: failures,
          succeededAssetIds: completed.map((item) => item.task.assetId),
          cachedHits: completed.filter((item) => item.cached).length,
        },
      )
    }
    const preservedCost = preservedAssets.reduce((sum, asset) => {
      const cost = Number(asset.cost_usd ?? 0)
      return sum + (Number.isFinite(cost) && cost > 0 ? cost : 0)
    }, 0)
    const generatedCost = completed.reduce((sum, item) => sum + roundUsd(item.costUsd), 0)
    const totalCostUsd = roundUsd(preservedCost + generatedCost)
    if (ctx.budget.capMinor !== null && Math.round(totalCostUsd * 100) > ctx.budget.capMinor) {
      throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `素材生成费用 ${totalCostUsd} 超出项目预算上限`, false, {
        reason: 'budget_exceeded',
        totalCostUsd,
        capMinor: ctx.budget.capMinor,
        currency: ctx.budget.currency,
      })
    }
    const oldSamples = isPlainObject(existingMeta.samples) ? existingMeta.samples : {}
    const preservedIdSet = new Set(preservedAssetIds)
    let narrationSample: JsonObject | null = null
    const oldNarration = isPlainObject(oldSamples.narration) ? oldSamples.narration : null
    const oldNarrationId = oldNarration && typeof oldNarration.assetId === 'string' ? oldNarration.assetId.trim() : ''
    if (oldNarration && preservedIdSet.has(oldNarrationId)) {
      narrationSample = { ...deepClone(oldNarration), status: 'pending' }
    } else {
      const narrationAsset = preservedAssets.find((asset) => isNarrationAssetEntry(asset))
      const narrationAssetId = narrationAsset && typeof narrationAsset.id === 'string' ? narrationAsset.id : ''
      const narrationPath = narrationAsset && typeof narrationAsset.path === 'string' ? narrationAsset.path : ''
      if (narrationAsset && narrationAssetId && narrationPath) {
        const raw = this.readSafeAssetFile(projectDir.projectRoot, narrationPath, undefined, undefined, 'ASSET_ARTIFACT_INVALID')
        const fallbackPath = `assets/samples/narration-sample-r${revision}.wav`
        this.writeProjectFileAtomic(projectDir.projectRoot, fallbackPath, raw)
        const vp = isPlainObject(narrationAsset.voice_performance) ? narrationAsset.voice_performance : {}
        narrationSample = {
          assetId: narrationAssetId,
          path: fallbackPath,
          sha256: sha256Buffer(raw),
          sizeBytes: raw.length,
          sectionId: typeof vp.source_section_id === 'string' ? vp.source_section_id : null,
          status: 'pending',
        }
      }
    }
    if (!narrationSample) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '当前素材清单缺少可保留的旁白样片，无法单镜头重新生成')
    }
    const narrationSamplePath = typeof narrationSample.path === 'string' ? narrationSample.path : ''
    const samples: SampleInfo = { narration: narrationSample }
    const oldVisual = isPlainObject(oldSamples.visual) ? oldSamples.visual : null
    const oldVisualId = oldVisual && typeof oldVisual.assetId === 'string' ? oldVisual.assetId.trim() : ''
    if (oldVisual && preservedIdSet.has(oldVisualId)) {
      samples.visual = { ...deepClone(oldVisual), status: 'pending' }
    } else {
      const visualCompleted = completed.find((item) => item.task.kind === 'visual')
      if (visualCompleted) {
        const visualBuffer = this.readSafeAssetFile(
          projectDir.projectRoot,
          visualCompleted.task.outputPath,
          visualCompleted.sha256,
          visualCompleted.sizeBytes,
          'ASSET_ARTIFACT_INVALID',
        )
        const visualPath = `assets/samples/visual-sample-r${revision}.${visualCompleted.format}`
        this.writeProjectFileAtomic(projectDir.projectRoot, visualPath, visualBuffer)
        samples.visual = {
          assetId: visualCompleted.task.assetId,
          path: visualPath,
          sha256: sha256Buffer(visualBuffer),
          sizeBytes: visualBuffer.length,
          status: 'pending',
        }
      }
    }
    const adjustedPreserved = preservedAssets.map((asset) => {
      const clone = deepClone(asset)
      if (isNarrationAssetEntry(clone) && isPlainObject(clone.voice_performance)) {
        clone.voice_performance = {
          ...clone.voice_performance,
          sample_approved: false,
          sample_path: narrationSamplePath,
          review_notes: 'awaiting_human_sample_review',
        }
      }
      return clone
    })
    const newEntries = completed.map((item) => this.buildAssetEntry(ctx, item, narrationSamplePath))
    const mergedAssets: JsonObject[] = [...adjustedPreserved, ...newEntries]
    const mergedIds = new Set(mergedAssets.map((asset) => (typeof asset.id === 'string' ? asset.id.trim() : '')).filter(Boolean))
    const oldAssetHashes = isPlainObject(existingMeta.assetHashes) ? existingMeta.assetHashes : {}
    const oldAssetDetails = isPlainObject(existingMeta.assetDetails) ? existingMeta.assetDetails : {}
    const assetHashes: JsonObject = {}
    const assetDetails: JsonObject = {}
    for (const asset of adjustedPreserved) {
      const id = typeof asset.id === 'string' ? asset.id.trim() : ''
      if (!id) continue
      if (isPlainObject(oldAssetHashes[id])) assetHashes[id] = deepClone(oldAssetHashes[id])
      if (isPlainObject(oldAssetDetails[id])) assetDetails[id] = deepClone(oldAssetDetails[id])
    }
    for (const item of completed) {
      const task = item.task
      assetHashes[task.assetId] = {
        path: task.outputPath,
        sha256: item.sha256,
        sizeBytes: item.sizeBytes,
        mimeType: item.mimeType,
      }
      assetDetails[task.assetId] = this.buildAssetDetail(item)
    }
    const deferredAssets = planned.deferred.map((item) => ({
      scene_id: item.scene_id,
      type: item.type,
      description: item.description,
      tool: item.tool,
      provider: item.provider,
      source: item.source,
      reason: item.reason,
    }))
    const sceneCoverage = ctx.scenes.map((scene, sceneIndex) => {
      const sid = typeof scene.id === 'string' ? scene.id.trim() : ''
      const required = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      const nonDeferred = required.filter((req) => {
        const tool = typeof req.tool === 'string' ? req.tool.trim() : ''
        const source = typeof req.source === 'string' && req.source.trim() ? req.source.trim() : 'generate'
        return tool !== 'render_runtime' && source !== 'provided'
      })
      const generatedIds = mergedAssets
        .filter((asset) => !isNarrationAssetEntry(asset)
          && typeof asset.scene_id === 'string' && asset.scene_id.trim() === sid)
        .map((asset) => (typeof asset.id === 'string' ? asset.id.trim() : ''))
        .filter(Boolean)
      const deferredTypes = planned.deferred
        .filter((item) => item.sceneIndex === sceneIndex)
        .map((item) => item.type)
      return {
        sceneId: sid,
        requiredCount: nonDeferred.length,
        generatedCount: generatedIds.length,
        generatedAssetIds: generatedIds,
        deferredTypes,
      }
    })
    const narrationCoverage = Array.isArray(existingMeta.narrationCoverage)
      ? deepClone(existingMeta.narrationCoverage)
      : mergedAssets
        .filter((asset) => isNarrationAssetEntry(asset))
        .map((asset) => {
          const id = typeof asset.id === 'string' ? asset.id : ''
          const detail = isPlainObject(assetDetails[id]) ? assetDetails[id] : {}
          const vp = isPlainObject(asset.voice_performance) ? asset.voice_performance : {}
          return {
            sectionId: typeof vp.source_section_id === 'string' ? vp.source_section_id : '',
            assetId: id,
            expectedSpeechSeconds: typeof detail.expectedSpeechSeconds === 'number' ? detail.expectedSpeechSeconds : 0,
            sectionSpanSeconds: typeof detail.sectionSpanSeconds === 'number' ? detail.sectionSpanSeconds : 0,
            durationSeconds: typeof asset.duration_seconds === 'number' ? asset.duration_seconds : 0,
          }
        })
    const musicTask = planned.tasks.find((task) => task.toolName === 'music_gen')
    const voice = isPlainObject(ctx.script.voice_performance) ? ctx.script.voice_performance : {}
    const sampleSectionId = typeof voice.sample_section_id === 'string' ? voice.sample_section_id : null
    const runCostUsd = roundUsd(costLedger.reduce((sum, item) => sum + item.costUsd, 0))
    const cachedHits = completed.filter((item) => item.cached).length
    const generatedCount = completed.length - cachedHits
    const regeneratedAssetIds = completed.map((item) => item.task.assetId)
    const usage = this.usageFlags(completed)
    const previousUnknownCost = Array.isArray(existingMeta.unknownCostAssetIds)
      ? existingMeta.unknownCostAssetIds.filter((id): id is string => typeof id === 'string' && mergedIds.has(id))
      : []
    const unknownCostAssetIds = [...new Set([...previousUnknownCost, ...usage.unknownCostAssetIds])]
    const networkUsed = usage.networkUsed || existingMeta.networkUsed === true
    const paidCalls = existingMeta.paidCalls === true || runCostUsd > 0 || unknownCostAssetIds.length > 0
    const userMetadata = stripSystemMetadata(existingMeta)
    const metadata: JsonObject = {
      ...userMetadata,
      ...this.buildManifestContextMetadata(ctx, revision, networkUsed),
      paidCalls,
      unknownCostAssetIds,
      costStatus: unknownCostAssetIds.length > 0 ? 'partial_unknown' : 'known',
      assetHashes,
      assetDetails,
      deferredAssets,
      sceneCoverage,
      narrationCoverage,
      samples,
      musicStatus: musicTask ? 'generated' : 'not_requested',
      musicStatusReason: musicTask ? null : 'scene_plan_did_not_require_music',
      cachedHits,
      generatedCount,
      totalTasks: regenTasks.length,
      cachedAssetIds: completed.filter((item) => item.cached).map((item) => item.task.assetId),
      generatedAssetIds: completed.filter((item) => !item.cached).map((item) => item.task.assetId),
      costLedger,
      runCostUsd,
      sampleSectionId,
      regeneration: {
        sceneId: normalizedSceneId,
        previousArtifactId: latestBefore.id,
        previousArtifactRevision: latestBefore.artifactRevision,
        regeneratedAssetIds,
        preservedAssetIds,
        replacedAssetIds: [...droppedIds],
      },
    }
    const manifest: JsonObject = {
      version: '1.0',
      assets: mergedAssets,
      total_cost_usd: totalCostUsd,
      metadata,
    }
    for (const id of mergedIds) {
      if (!assetHashes[id] || !assetDetails[id]) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 缺少可保留的来源记录，无法单镜头重新生成`)
      }
    }
    this.validateManifest(manifest, ctx, projectDir, { verifyFiles: true })
    const written = this.writeManifestFile(projectDir, revision, manifest)
    const artifactHash = computeAssetArtifactHash({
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
            ...(isPlainObject(manifest.metadata) ? manifest.metadata : {}),
            assetManifestRevision: written.revision,
            artifactHash,
          },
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
          eventType: 'assets.regenerated',
          payload: {
            artifactId: created.id,
            sceneId: normalizedSceneId,
            previousArtifactId: latestBefore.id,
            previousArtifactRevision: latestBefore.artifactRevision,
            regeneratedAssetIds,
            preservedAssetIds,
            assetManifestRevision: written.revision,
            artifactHash,
            approvalStatus: 'pending',
            assetCount: mergedAssets.length,
            totalCostUsd,
            runCostUsd,
            cachedHits,
            generatedCount,
            deferredCount: planned.deferred.length,
            revision: updated.revision,
            networkUsed,
            paidCalls,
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
      assetManifest: manifest,
      assetManifestRevision: written.revision,
      artifactHash,
      approvalStatus: 'pending',
      approvalRequired: true,
      assetCount: mergedAssets.length,
      totalCostUsd,
      cachedHits,
      generatedCount,
      deferredCount: planned.deferred.length,
      samples,
      networkUsed,
      paidCalls,
      sceneId: normalizedSceneId,
      previousArtifactId: latestBefore.id,
      previousArtifactRevision: latestBefore.artifactRevision,
      regeneratedAssetIds,
      preservedAssetIds,
    }
  }

  async read(projectId: string, artifactId?: string, assetId?: string): Promise<AssetArtifactBundle> {
    const project = this.requireProject(projectId)
    const artifact = this.findAssetArtifact(projectId, artifactId)
    if (!artifact) throw new AssetError('ASSET_ARTIFACT_NOT_FOUND', '尚未生成素材清单产物')
    const assetManifest = await this.readJsonArtifact(project, artifact)
    const projectDir = await this.prepareProjectDir(projectId)
    this.verifyStoredManifestFiles(projectDir, assetManifest)
    const meta = isPlainObject(assetManifest.metadata) ? assetManifest.metadata : {}
    const bundle: AssetArtifactBundle = {
      artifact,
      assetManifest,
      assetManifestRevision: artifact.artifactRevision,
      artifactHash: computeAssetArtifactHash(artifact),
      approvalStatus: this.resolveApprovalStatus(projectId, artifact, assetManifest),
      networkUsed: meta.networkUsed === true,
      paidCalls: meta.paidCalls === true,
    }
    if (assetId !== undefined) {
      const assets = Array.isArray(assetManifest.assets) ? assetManifest.assets.filter(isPlainObject) : []
      const index = assets.findIndex((item) => item.id === assetId)
      if (index < 0) {
        throw new AssetError('ASSET_UNKNOWN_REFERENCE', `素材清单中不存在素材 ${assetId}`, false, {
          reason: 'unknown_asset_id',
          assetId,
        })
      }
      bundle.assetId = assetId
      bundle.asset = assets[index]
      bundle.assetIndex = index
      bundle.assetCount = assets.length
    }
    return bundle
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<AssetApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new AssetError('ASSET_APPROVAL_INVALID', '当前阶段不是素材清单审批阶段')
    const project = this.requireProject(projectId)
    this.assertNoUnreconciledProjectCosts(projectId)
    await this.assertAssetStage(project)
    const latest = this.findAssetArtifact(projectId)
    if (!latest) throw new AssetError('ASSET_ARTIFACT_NOT_FOUND', '尚未生成可审批的素材清单')
    const assetManifest = await this.readJsonArtifact(project, latest)
    let ctx: AssetContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      if (cause instanceof AssetError && (cause.code === 'ASSET_BLOCKED' || cause.code === 'ASSET_APPROVAL_REQUIRED')) {
        throw new AssetError('ASSET_STALE', '项目设置、分镜计划、剧本或可用工具已变化，请重新生成素材清单', false, {
          originalCode: cause.code,
        })
      }
      throw cause
    }
    const meta = isPlainObject(assetManifest.metadata) ? assetManifest.metadata : {}
    if (meta.approvalStatus === 'approved') {
      throw new AssetError('ASSET_APPROVAL_INVALID', '当前素材清单已批准，不能重复审批')
    }
    if (typeof meta.inputHash === 'string' && meta.inputHash !== ctx.inputHash) {
      throw new AssetError('ASSET_STALE', '项目设置、分镜计划、剧本或可用工具已变化，请重新生成素材清单')
    }
    const projectDir = await this.prepareProjectDir(projectId)
    this.validateManifest(assetManifest, ctx, projectDir, { verifyFiles: true })
    return {
      project,
      artifact: latest,
      assetManifest,
      assetManifestRevision: latest.artifactRevision,
      artifactHash: computeAssetArtifactHash(latest),
      budgetHash: sha256Hex(canonicalJson(project.settings.budget ?? null)),
      inputHash: ctx.inputHash,
    }
  }

  async finalizeApproval(input: AssetApprovalInput): Promise<AssetFinalizeResult> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new AssetError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new AssetError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new AssetError('INVALID_STATE', '素材清单阶段不在等待审批')
    }
    try {
      assertNoUnreconciledCosts(this.repo.listCosts(input.projectId))
    } catch (cause) {
      if (cause instanceof CostProtectionError) {
        throw new AssetError('ASSET_COST_RECONCILIATION_REQUIRED', cause.message, false, cause.details)
      }
      throw cause
    }
    const approvalId = randomUUID()
    const approvedAt = this.now().toISOString()
    const approvedManifest = deepClone(context.assetManifest)
    const oldMeta = isPlainObject(approvedManifest.metadata) ? approvedManifest.metadata : {}
    const cleaned = stripSystemMetadata(oldMeta)
    const projectDir = await this.prepareProjectDir(input.projectId)
    const nextRevision = this.pickAssetRevision(input.projectId, projectDir, context.assetManifestRevision + 1)
    const networkUsed = oldMeta.networkUsed === true
    const paidCalls = oldMeta.paidCalls === true
    const samples = isPlainObject(oldMeta.samples) ? deepClone(oldMeta.samples) : {}
    for (const key of ['narration', 'visual']) {
      const entry = samples[key]
      if (isPlainObject(entry)) samples[key] = { ...entry, status: 'approved' }
    }
    const approvedAssets = Array.isArray(approvedManifest.assets)
      ? approvedManifest.assets.filter(isPlainObject).map((asset) => {
          const next = deepClone(asset)
          if (isPlainObject(next.voice_performance)) {
            next.voice_performance = {
              ...next.voice_performance,
              sample_approved: true,
              review_notes: 'approved_in_asset_manifest',
            }
          }
          return next
        })
      : []
    approvedManifest.assets = approvedAssets
    const baseMeta = {
      ...cleaned,
      generationMode: 'approved-asset-manifest',
      sourceGenerationMode: typeof oldMeta.generationMode === 'string' ? oldMeta.generationMode : null,
      networkUsed,
      paidCalls,
      ...(typeof oldMeta.costStatus === 'string' ? { costStatus: oldMeta.costStatus } : {}),
      ...(Array.isArray(oldMeta.unknownCostAssetIds) ? { unknownCostAssetIds: deepClone(oldMeta.unknownCostAssetIds) } : {}),
      approvalId,
      approvedAt,
      actor: input.actor,
      reviewedArtifactHash: context.artifactHash,
      reviewedAssetManifestRevision: context.assetManifestRevision,
      assetManifestRevision: nextRevision,
      inputHash: context.inputHash,
      approvalStatus: 'approved',
      ...this.carryContextMeta(oldMeta),
      samples,
    }
    approvedManifest.metadata = baseMeta
    const written = this.writeManifestFile(projectDir, nextRevision, approvedManifest)
    const approvedArtifactHash = computeAssetArtifactHash({
      artifactRevision: written.revision,
      relativePath: written.relativePath,
      sha256: written.sha256,
    })
    const metadataBase = {
      ...baseMeta,
      assetManifestRevision: written.revision,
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
          eventType: 'assets.approved',
          payload: {
            approvalId,
            artifactId: created.id,
            assetManifestRevision: written.revision,
            reviewedArtifactHash: context.artifactHash,
            approvedArtifactHash,
            inputHash: context.inputHash,
            networkUsed,
            paidCalls,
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
      assetManifest: approvedManifest,
      assetManifestRevision: written.revision,
      reviewedArtifactHash: context.artifactHash,
      approvedArtifactHash,
      networkUsed,
      paidCalls,
    }
  }

  async rejectAssetManifest(input: AssetRejectInput): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new AssetError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new AssetError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new AssetError('INVALID_STATE', '素材清单阶段不在等待审批')
    }
    const meta = isPlainObject(context.assetManifest.metadata) ? context.assetManifest.metadata : {}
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
        eventType: 'assets.rejected',
        payload: {
          approvalId: approval.id,
          artifactId: context.artifact.id,
          assetManifestRevision: context.assetManifestRevision,
          reviewedArtifactHash: context.artifactHash,
          decision: 'rejected',
          networkUsed: meta.networkUsed === true,
          paidCalls: meta.paidCalls === true,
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
    const assetsIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (assetsIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= assetsIndex) return
    const latest = this.findAssetArtifact(projectId)
    if (!latest) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '进入素材后续阶段前必须先生成并批准素材清单', false, {
        stageKey,
        reason: 'asset_manifest_missing',
      })
    }
    let assetManifest: JsonObject
    try {
      assetManifest = await this.readJsonArtifact(project, latest)
    } catch (cause) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '素材清单产物不可用或已被修改，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
    const meta = isPlainObject(assetManifest.metadata) ? assetManifest.metadata : {}
    if (meta.approvalStatus !== 'approved' || typeof meta.reviewedArtifactHash !== 'string') {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '进入素材后续阶段前必须批准最新素材清单', false, {
        stageKey,
        reason: 'not_approved',
      })
    }
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    const latestApproval = approvals[0]
    if (!latestApproval || latestApproval.decision !== 'approved' || latestApproval.artifactHash !== meta.reviewedArtifactHash) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '素材清单审批记录无效或已被驳回，审批失效', false, {
        stageKey,
        reason: 'approval_invalid',
      })
    }
    let ctx: AssetContextData
    try {
      ctx = await this.loadContext(project)
    } catch (cause) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '项目设置、分镜计划、剧本或可用工具已变化，素材清单审批失效', false, {
        stageKey,
        reason: 'input_changed',
        causeCode: cause instanceof AssetError ? cause.code : undefined,
      })
    }
    if (meta.inputHash !== ctx.inputHash) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '项目设置、分镜计划、剧本或可用工具已变化，素材清单审批失效', false, {
        stageKey,
        reason: 'input_changed',
      })
    }
    const projectDir = await this.prepareProjectDir(projectId)
    try {
      this.validateManifest(assetManifest, ctx, projectDir, { verifyFiles: true })
    } catch (cause) {
      throw new AssetError('ASSET_APPROVAL_REQUIRED', '素材清单产物或磁盘素材不可用，审批失效', false, {
        stageKey,
        reason: 'artifact_invalid',
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new AssetError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new AssetError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private async assertAssetStage(project: VideoProjectRecord): Promise<PipelineManifestView> {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new AssetError('ASSET_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，素材阶段不可用', false, { reason })
    }
    const view = loaded.view
    const stage = view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(ARTIFACT_TYPE)) {
      throw new AssetError('ASSET_STAGE_UNAVAILABLE', '项目流水线不包含产出 asset_manifest 的 assets 阶段')
    }
    return view
  }

  private loadSchema(): LoadedSchema {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectoryPath(repoDir)) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取 asset_manifest schema')
    }
    const repoRoot = realpathSync(repoDir)
    const target = resolve(repoRoot, ...ASSET_MANIFEST_SCHEMA_RELATIVE.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', `缺少 asset_manifest schema 文件：${ASSET_MANIFEST_SCHEMA_RELATIVE}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', `无法读取 asset_manifest schema 文件：${ASSET_MANIFEST_SCHEMA_RELATIVE}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', '无法解析 asset_manifest schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', '读取 asset_manifest schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new AssetError('ASSET_SCHEMA_UNAVAILABLE', 'asset_manifest schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
  }

  private async loadContext(project: VideoProjectRecord): Promise<AssetContextData> {
    const view = await this.assertAssetStage(project)
    const schema = this.loadSchema()
    try {
      await this.scenePlan.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ScenePlanError) {
        throw new AssetError('ASSET_BLOCKED', `生成素材前必须存在已批准且未过期的分镜计划：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'scene_plan_not_approved',
          scenePlanCode: cause.code,
        })
      }
      throw cause
    }
    let scenePlanBundle
    try {
      scenePlanBundle = await this.scenePlan.read(project.id)
    } catch (cause) {
      if (cause instanceof ScenePlanError) {
        throw new AssetError('ASSET_BLOCKED', `无法读取已批准分镜计划：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'scene_plan_read_failed',
          scenePlanCode: cause.code,
        })
      }
      throw cause
    }
    const scenePlanMeta = isPlainObject(scenePlanBundle.scenePlan.metadata) ? scenePlanBundle.scenePlan.metadata : {}
    if (scenePlanBundle.approvalStatus !== 'approved' || scenePlanMeta.approvalStatus !== 'approved') {
      throw new AssetError('ASSET_BLOCKED', '生成素材前必须批准最新分镜计划', false, {
        reason: 'scene_plan_not_approved',
      })
    }
    const scenes = Array.isArray(scenePlanBundle.scenePlan.scenes)
      ? scenePlanBundle.scenePlan.scenes.filter(isPlainObject)
      : []
    if (scenes.length === 0) {
      throw new AssetError('ASSET_BLOCKED', '已批准分镜计划缺少有效镜头，无法生成素材', false, {
        reason: 'scene_plan_scenes_missing',
      })
    }
    try {
      await this.script.assertStageAllowed(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ScriptError) {
        throw new AssetError('ASSET_BLOCKED', `生成素材前必须存在已批准且未过期的剧本：${redactBridgeText(cause.message)}`, cause.retryable, {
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
        throw new AssetError('ASSET_BLOCKED', `无法读取已批准剧本：${redactBridgeText(cause.message)}`, cause.retryable, {
          reason: 'script_read_failed',
          scriptCode: cause.code,
        })
      }
      throw cause
    }
    const scriptMeta = isPlainObject(scriptBundle.script.metadata) ? scriptBundle.script.metadata : {}
    if (scriptBundle.approvalStatus !== 'approved' || scriptMeta.approvalStatus !== 'approved') {
      throw new AssetError('ASSET_BLOCKED', '生成素材前必须批准最新剧本', false, {
        reason: 'script_not_approved',
      })
    }
    const scriptSections = Array.isArray(scriptBundle.script.sections)
      ? scriptBundle.script.sections.filter(isPlainObject)
      : []
    if (scriptSections.length === 0) {
      throw new AssetError('ASSET_BLOCKED', '已批准剧本缺少有效段落，无法生成旁白素材', false, {
        reason: 'script_sections_missing',
      })
    }
    let approvedProposal: ApprovedProposalContext
    try {
      approvedProposal = await this.proposal.getApprovedProposal(project.id, STAGE_KEY)
    } catch (cause) {
      if (cause instanceof ProposalError) {
        throw new AssetError('ASSET_BLOCKED', `无法读取已批准方案：${redactBridgeText(cause.message)}`, cause.retryable, {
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
      throw new AssetError('ASSET_BLOCKED', '无法获取 OpenMontage 能力预检结果，不能生成使用真实可用工具的素材', false, {
        reason: 'capabilities_unavailable',
      })
    }
    const renderRuntimeRaw = typeof scenePlanMeta.renderRuntime === 'string'
      ? scenePlanMeta.renderRuntime
      : approvedProposal.renderRuntime
    const renderRuntime = isRenderRuntime(renderRuntimeRaw) ? renderRuntimeRaw : approvedProposal.renderRuntime
    if (!capabilities.renderers[renderRuntime]) {
      throw new AssetError('ASSET_BLOCKED', `已批准的渲染运行时 ${renderRuntime} 当前不可用`, false, {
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
    const settings = isPlainObject(project.settings) ? project.settings : {}
    const targetFromScene = Number(scenePlanMeta.targetDurationSeconds)
    const settingDuration = Number(settings.durationSec)
    const scriptDuration = Number(scriptBundle.script.total_duration_seconds)
    const targetDurationSeconds = Number.isFinite(targetFromScene) && targetFromScene >= 1
      ? round3(targetFromScene)
      : Number.isFinite(settingDuration) && settingDuration >= 1
        ? round3(settingDuration)
        : Number.isFinite(scriptDuration) && scriptDuration >= 1
          ? round3(scriptDuration)
          : 30
    const aspectRatio = typeof scenePlanMeta.aspectRatio === 'string' && scenePlanMeta.aspectRatio.trim()
      ? scenePlanMeta.aspectRatio.trim()
      : typeof settings.aspectRatio === 'string' && settings.aspectRatio.trim()
        ? settings.aspectRatio.trim()
        : '16:9'
    const sceneFps = Number(scenePlanMeta.fps)
    const settingFps = Number(settings.fps)
    const fps = Number.isFinite(sceneFps) && sceneFps >= 1 && sceneFps <= 120
      ? sceneFps
      : Number.isFinite(settingFps) && settingFps >= 1 && settingFps <= 120
        ? settingFps
        : 30
    const languageRaw = typeof settings.language === 'string'
      ? settings.language
      : typeof settings.scriptLanguage === 'string'
        ? settings.scriptLanguage
        : 'zh-CN'
    const language = normalizeScriptTtsLanguage(languageRaw)
    const budget = parseBudget(settings)
    const inputHash = computeAssetInputHash({
      project,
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
      availableAssetProviders,
    })
    return {
      project,
      view,
      schema,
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
      availableAssetTools,
      availableAssetProviders,
      stylePlaybook,
      budget,
      inputHash,
    }
  }

  private planTasks(ctx: AssetContextData, options: { namespace?: string } = {}): { tasks: PlannedTask[]; deferred: DeferredAsset[] } {
    const tasks: PlannedTask[] = []
    const deferred: DeferredAsset[] = []
    const usedIds = new Set<string>()
    const usedPaths = new Set<string>()
    const sceneIds = new Set<string>()
    const namespaceSuffix = options.namespace ? `-${safeSegment(options.namespace)}` : ''
    for (let sceneIndex = 0; sceneIndex < ctx.scenes.length; sceneIndex += 1) {
      const scene = ctx.scenes[sceneIndex]
      const sceneId = typeof scene.id === 'string' ? scene.id.trim() : ''
      if (!sceneId) {
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', '分镜计划存在缺少 ID 的镜头，无法生成素材', false, {
          reason: 'scene_id_missing',
          sceneIndex,
        })
      }
      if (sceneIds.has(sceneId)) {
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `分镜计划镜头 ID 重复：${sceneId}`, false, {
          reason: 'scene_id_duplicate',
          sceneId,
        })
      }
      sceneIds.add(sceneId)
      const sectionId = typeof scene.script_section_id === 'string' ? scene.script_section_id.trim() : ''
      const required = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      if (required.length === 0) {
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `镜头 ${sceneId} 缺少 required_assets，无法生成素材`, false, {
          reason: 'scene_required_assets_missing',
          sceneId,
        })
      }
      const sceneStart = finiteNumber(scene.start_seconds, 0)
      const sceneEnd = finiteNumber(scene.end_seconds, sceneStart + 3)
      const sceneDuration = Math.max(0.5, Math.min(120, sceneEnd - sceneStart))
      for (let reqIndex = 0; reqIndex < required.length; reqIndex += 1) {
        const req = required[reqIndex]
        const type = typeof req.type === 'string' ? req.type.trim() : ''
        const description = typeof req.description === 'string' ? req.description.trim() : ''
        const source = typeof req.source === 'string' && req.source.trim() ? req.source.trim() : 'generate'
        const tool = typeof req.tool === 'string' ? req.tool.trim() : ''
        const provider = typeof req.provider === 'string' ? req.provider.trim() : ''
        if (!type || !description) {
          throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `镜头 ${sceneId} 第 ${reqIndex + 1} 项素材缺少类型或描述`, false, {
            reason: 'required_asset_incomplete',
            sceneId,
          })
        }
        if (!tool) {
          throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', `镜头 ${sceneId} 的素材需求 ${type} 未绑定可用工具`, false, {
            reason: 'asset_tool_missing',
            sceneId,
            assetType: type,
          })
        }
        const expectedProvider = ctx.availableAssetTools.get(tool)
        if (!expectedProvider) {
          throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', `镜头 ${sceneId} 引用的工具 ${tool} 当前未配置或不可用`, false, {
            reason: 'tool_not_available',
            sceneId,
            tool,
          })
        }
        if (!provider || provider !== expectedProvider) {
          throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', `镜头 ${sceneId} 的素材需求 ${type} 绑定的 provider 与当前预检不一致`, false, {
            reason: 'provider_mismatch',
            sceneId,
            tool,
            expectedProvider,
            providedProvider: provider || null,
          })
        }
        if (tool === 'render_runtime' || source === 'provided') {
          deferred.push({
            scene_id: sceneId,
            sceneIndex,
            type,
            description,
            tool,
            provider,
            source,
            reason: tool === 'render_runtime' ? 'render_runtime_compose' : 'provided_external_asset',
          })
          continue
        }
        const spec = VISUAL_TOOL_SPECS[tool]
        if (!spec) {
          throw new AssetError('ASSET_UNKNOWN_REFERENCE', `素材需求使用了不支持的生成工具 ${tool}`, false, {
            reason: 'unsupported_asset_tool',
            sceneId,
            tool,
            assetType: type,
          })
        }
        const assetId = uniqueName(`${spec.idPrefix}-${safeSegment(sceneId)}-${reqIndex + 1}${namespaceSuffix}`, usedIds)
        const outputDir = tool === 'music_gen' ? 'audio' : tool === 'video_selector' ? 'videos' : 'images'
        const outputPath = uniquePath(`assets/${outputDir}/${assetId}.${spec.format}`, usedPaths)
        const promptTriplet = buildPromptTriplet(tool, description, sceneId, sectionId, sceneDuration, ctx)
        const toolInputs = buildVisualToolInputs(tool, String(promptTriplet.post), sceneId, sectionId, sceneDuration, ctx)
        const targetResolution = spec.format === 'png' ? resolutionForAspect(ctx.aspectRatio) : undefined
        const cacheKey = computeTaskCacheKey({
          toolName: tool,
          provider,
          assetType: spec.assetType,
          subtype: spec.subtype ?? null,
          format: spec.format,
          prompt: description,
          toolInputs,
          sceneId,
          expectedSpeechSeconds: null,
          namespace: options.namespace ?? null,
          targetResolution: targetResolution ?? null,
        })
        tasks.push({
          assetId,
          kind: 'visual',
          toolName: tool,
          provider,
          assetType: spec.assetType,
          ...(spec.subtype ? { subtype: spec.subtype } : {}),
          format: spec.format,
          sceneId,
          sceneIndex,
          ...(sectionId ? { sectionId } : {}),
          description,
          prompt: String(promptTriplet.post),
          promptTriplet,
          outputPath,
          toolInputs,
          cacheKey,
          ...(targetResolution ? { targetResolution } : {}),
        })
      }
    }

    const ttsProvider = ctx.availableAssetTools.get('tts_selector')
    if (!ttsProvider) {
      throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', '旁白生成工具 tts_selector 当前未配置或不可用', false, {
        reason: 'tts_tool_unavailable',
      })
    }
    const settings = isPlainObject(ctx.project.settings) ? ctx.project.settings : {}
    const requestedVoice = typeof settings.ttsVoiceId === 'string' && settings.ttsVoiceId.trim()
      ? settings.ttsVoiceId.trim()
      : null
    const ttsRemoteConsent = settings.ttsRemoteConsent === true
    if (ctx.capabilities.tools.tts_selector?.requiresConsent === true && !ttsRemoteConsent) {
      throw new AssetError(
        'ASSET_PROVIDER_UNAVAILABLE',
        '当前旁白工具为远程 TTS 服务，会将旁白文本发送至外部服务；请先在项目设置中显式设置 ttsRemoteConsent=true 确认外发授权后再生成素材',
        false,
        { reason: 'tts_remote_consent_required', provider: ttsProvider },
      )
    }
    const firstScene = ctx.scenes[0]
    const firstSceneId = typeof firstScene?.id === 'string' ? firstScene.id.trim() : 'scene-1'
    for (let index = 0; index < ctx.scriptSections.length; index += 1) {
      const section = ctx.scriptSections[index]
      const sectionId = typeof section.id === 'string' && section.id.trim() ? section.id.trim() : `section-${index + 1}`
      const sectionText = typeof section.text === 'string' ? section.text.trim() : ''
      if (!sectionText) {
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `剧本段落 ${sectionId} 缺少文本，无法生成旁白`, false, {
          reason: 'script_section_text_missing',
          sectionId,
        })
      }
      const cues = isPlainObject(section.delivery_cues) ? section.delivery_cues : {}
      const providerTextRaw = typeof cues.provider_text === 'string' ? cues.provider_text.trim() : ''
      const providerTextUsed = Boolean(providerTextRaw)
      const providerText = providerTextUsed ? providerTextRaw : sectionText
      const pace = typeof cues.pace === 'string' && cues.pace.trim() ? cues.pace.trim() : 'conversational'
      const language = normalizeScriptTtsLanguage(ctx.language)
      const deliveryCuesApplied = countCueFields(cues) > 0
      const start = finiteNumber(section.start_seconds, 0)
      const end = finiteNumber(section.end_seconds, start + 1)
      const sectionSpanSeconds = round3(Math.max(0.1, end - start))
      const pauseBefore = finiteNonNegative(cues.pause_before_seconds, 0)
      const pauseAfter = finiteNonNegative(cues.pause_after_seconds, 0)
      const expectedSpeechSeconds = round3(Math.max(0.1, sectionSpanSeconds - pauseBefore - pauseAfter))
      const matchedScene = ctx.scenes.find((scene) => typeof scene.script_section_id === 'string' && scene.script_section_id.trim() === sectionId)
      const sceneId = matchedScene && typeof matchedScene.id === 'string' && matchedScene.id.trim()
        ? matchedScene.id.trim()
        : firstSceneId
      const sceneIndex = ctx.scenes.indexOf(matchedScene ?? firstScene)
      const assetId = uniqueName(`narration-${safeSegment(sectionId)}${namespaceSuffix}`, usedIds)
      const outputPath = uniquePath(`assets/narration/${assetId}.wav`, usedPaths)
      const toolInputs: JsonObject = {
        text: providerText,
        language,
        pace,
        ...(requestedVoice ? { voice_id: requestedVoice } : {}),
        ...(ttsRemoteConsent ? { remote_tts_consent: true } : {}),
      }
      const description = `Narration for script section ${sectionId}`
      const promptTriplet: JsonObject = {
        pre: sectionText,
        critique: 'Applied delivery cues, provider text and paced narration settings; verified duration against the scripted speech span.',
        post: providerText,
      }
      const cacheKey = computeTaskCacheKey({
        toolName: 'tts_selector',
        provider: ttsProvider,
        assetType: 'audio',
        subtype: 'narration',
        format: 'wav',
        prompt: providerText,
        toolInputs,
        sceneId,
        expectedSpeechSeconds,
        namespace: options.namespace ?? null,
      })
      tasks.push({
        assetId,
        kind: 'narration',
        toolName: 'tts_selector',
        provider: ttsProvider,
        assetType: 'audio',
        subtype: 'narration',
        format: 'wav',
        sceneId,
        sceneIndex: sceneIndex < 0 ? 0 : sceneIndex,
        sectionId,
        description,
        prompt: providerText,
        promptTriplet,
        outputPath,
        toolInputs,
        cacheKey,
        expectedSpeechSeconds,
        sectionSpanSeconds,
        deliveryCuesApplied,
        providerTextUsed,
        pace,
        language,
      })
    }
    return { tasks, deferred }
  }

  private resolveRunner(task: PlannedTask): AssetToolRunner | null {
    const runner = task.kind === 'narration' ? this.narrationRunner : this.assetToolRunner
    if (!runner) return null
    if (runner.supports && !runner.supports(task.toolName, task.provider)) return null
    return runner
  }

  private failureFromToolError(task: PlannedTask, cause: unknown): TaskFailure {
    const contract = resolveProviderErrorContract(cause)
    const uncertain = contract.billingUncertain || contract.remoteJobId !== null
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    const flags: Pick<TaskFailure, 'billingUncertain' | 'remoteJobId' | 'authRevoked'> = {
      ...(uncertain ? { billingUncertain: true } : {}),
      ...(contract.remoteJobId ? { remoteJobId: contract.remoteJobId } : {}),
      ...(contract.authRevoked ? { authRevoked: true } : {}),
    }
    if (uncertain) {
      return {
        assetId: task.assetId,
        toolName: task.toolName,
        code: 'ASSET_COST_RECONCILIATION_REQUIRED',
        message: `${message}（远端任务费用状态未知，需人工对账，禁止自动重试）`,
        retryable: false,
        ...flags,
      }
    }
    if (cause instanceof AssetToolError) {
      return {
        assetId: task.assetId,
        toolName: task.toolName,
        code: cause.code,
        message: contract.authRevoked
          ? `${message}（凭据被拒绝或已撤销，禁止自动重试或切换供应商，请更新配置）`
          : message,
        retryable: cause.retryable && !contract.authRevoked,
        ...flags,
      }
    }
    return {
      assetId: task.assetId,
      toolName: task.toolName,
      code: 'ASSET_TOOL_FAILED',
      message: contract.authRevoked
        ? `${message}（凭据被拒绝或已撤销，禁止自动重试或切换供应商，请更新配置）`
        : message,
      retryable: !contract.authRevoked && !contract.billingUncertain,
      ...flags,
    }
  }

  private failureFromVerification(
    task: PlannedTask,
    cause: unknown,
    billingSettlement: 'unknown' | 'known' | 'local' = 'local',
  ): TaskFailure {
    const suffix = billingSettlement === 'unknown'
      ? '（远端任务费用状态未知，需人工对账，禁止自动重试）'
      : billingSettlement === 'known'
        ? '（远端已产生确认费用，禁止自动重试）'
        : ''
    const flags = billingSettlement === 'unknown' ? { billingUncertain: true } : {}
    if (cause instanceof AssetError) {
      return {
        assetId: task.assetId,
        toolName: task.toolName,
        code: cause.code,
        message: `${redactBridgeText(cause.message)}${suffix}`,
        retryable: billingSettlement === 'local' ? cause.retryable : false,
        ...flags,
      }
    }
    return {
      assetId: task.assetId,
      toolName: task.toolName,
      code: 'ASSET_TOOL_FAILED',
      message: `${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}${suffix}`,
      retryable: billingSettlement === 'local',
      ...flags,
    }
  }

  private async verifyAndBuildCompleted(
    task: PlannedTask,
    result: AssetToolResult,
    projectDir: ProjectDirInfo,
    runnerId: string,
  ): Promise<CompletedTask> {
    if (!result || typeof result.outputPath !== 'string') {
      throw new AssetError('ASSET_TOOL_FAILED', '素材工具未返回有效的输出路径')
    }
    const normalized = result.outputPath.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (normalized !== task.outputPath) {
      throw new AssetError('ASSET_TOOL_FAILED', `素材工具输出路径与请求不一致：${normalized}`)
    }
    const raw = this.readSafeAssetFile(projectDir.projectRoot, task.outputPath, undefined, undefined, 'ASSET_TOOL_FAILED')
    const detected = detectFormat(raw)
    if (detected !== task.format) {
      throw new AssetError('ASSET_TOOL_FAILED', `素材输出 ${task.outputPath} 的实际格式 ${detected ?? 'unknown'} 与预期 ${task.format} 不一致`)
    }
    const sha256 = sha256Buffer(raw)
    const sizeBytes = raw.length
    let durationSeconds: number | undefined
    let resolution: string | undefined
    if (task.format === 'wav') {
      const durationMs = parseWavDurationMs(raw)
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        throw new AssetError('ASSET_QUALITY_INSUFFICIENT', `旁白音频 ${task.outputPath} 时长无效`, false, {
          reason: 'narration_duration_invalid',
          assetId: task.assetId,
        })
      }
      durationSeconds = round3(durationMs / 1000)
      if (task.kind === 'narration' && task.expectedSpeechSeconds !== undefined) {
        const expected = task.expectedSpeechSeconds
        if (Math.abs(durationSeconds - expected) / expected > NARRATION_DURATION_TOLERANCE + 1e-9) {
          throw new AssetError(
            'ASSET_QUALITY_INSUFFICIENT',
            `旁白音频时长 ${durationSeconds}s 超出预期 ${expected}s 的 ±15% 范围`,
            false,
            {
              reason: 'narration_duration_out_of_tolerance',
              assetId: task.assetId,
              sectionId: task.sectionId ?? null,
              expectedSpeechSeconds: expected,
              actualDurationSeconds: durationSeconds,
            },
          )
        }
      }
    } else if (task.format === 'png') {
      const dims = parsePngDimensions(raw)
      if (!dims) throw new AssetError('ASSET_TOOL_FAILED', `图片素材 ${task.outputPath} 尺寸无效`)
      resolution = `${dims.width}x${dims.height}`
    } else if (task.format === 'mp4') {
      const probe = probeMp4(raw)
      if (!probe.width || !probe.height) {
        throw new AssetError('ASSET_TOOL_FAILED', `视频素材 ${task.outputPath} 尺寸无效`)
      }
      if (!probe.durationSec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) {
        throw new AssetError('ASSET_TOOL_FAILED', `视频素材 ${task.outputPath} 时长无效`)
      }
      resolution = `${probe.width}x${probe.height}`
      durationSeconds = round3(probe.durationSec)
    } else if (task.format === 'mp3') {
      if (typeof result.durationSeconds === 'number' && Number.isFinite(result.durationSeconds) && result.durationSeconds >= 0) {
        durationSeconds = round3(result.durationSeconds)
      }
    }
    const provider = typeof result.provider === 'string' && result.provider.trim() ? result.provider.trim() : task.provider
    const fallbackLicense = `Output generated locally by ${runnerId} for ${task.toolName}; license not declared by runner`
    let outputContract: ReturnType<typeof validateProviderOutputContract>
    try {
      outputContract = validateProviderOutputContract({
        format: task.format,
        actualSha256: sha256,
        actualSizeBytes: sizeBytes,
        ...(resolution ? { actualResolution: resolution } : {}),
        ...(durationSeconds !== undefined ? { actualDurationSeconds: durationSeconds } : {}),
        result,
        fallbackLicense,
      })
    } catch (cause) {
      if (cause instanceof ProviderContractViolation) {
        throw new AssetError('ASSET_TOOL_FAILED', `素材输出契约校验失败：${cause.message}`, false, {
          reason: `provider_contract_${cause.reason}`,
          assetId: task.assetId,
          provider,
        })
      }
      throw cause
    }
    const normalizedCost = resolveProviderCost(result)
    const costUsd = normalizedCost.costStatus === 'unknown' ? 0 : roundUsd(normalizedCost.costUsd)
    const generationSummary = typeof result.generationSummary === 'string' && result.generationSummary.trim()
      ? result.generationSummary.trim()
      : `${task.toolName} generated via ${runnerId}`
    const model = typeof result.model === 'string' && result.model.trim() ? result.model.trim() : undefined
    const seed = typeof result.seed === 'number' && Number.isInteger(result.seed) ? result.seed : undefined
    const runnerMetadata = isPlainObject(result.metadata) ? deepClone(result.metadata) : undefined
    const networkUsed = result.networkUsed === true || normalizedCost.networkUsed
    return {
      task,
      sha256,
      sizeBytes,
      format: task.format,
      mimeType: outputContract.mimeType,
      licenseStatus: outputContract.licenseStatus,
      costStatus: normalizedCost.costStatus,
      ...(normalizedCost.remoteJobId ? { remoteJobId: normalizedCost.remoteJobId } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(resolution ? { resolution } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(model ? { model } : {}),
      provider,
      license: outputContract.license,
      generationSummary,
      ...(runnerMetadata ? { runnerMetadata } : {}),
      ...(networkUsed ? { networkUsed: true } : {}),
      costUsd,
      cached: false,
      cacheKey: task.cacheKey,
    }
  }

  private loadCacheIndex(projectDir: ProjectDirInfo): CacheIndex {
    const cachePath = resolve(projectDir.artifactsReal, CACHE_FILE_NAME)
    if (!existsSync(cachePath)) return { version: '1.0', entries: {} }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(cachePath)
    } catch {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '无法读取素材缓存索引')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材缓存索引必须是普通文件')
    }
    if (stat.size > MAX_CACHE_BYTES) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材缓存索引超过大小上限')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(cachePath, 'utf8'))
    } catch {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材缓存索引不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.version !== '1.0' || !isPlainObject(parsed.entries)) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材缓存索引结构无效')
    }
    const entries: Record<string, AssetCacheEntry> = {}
    for (const [key, value] of Object.entries(parsed.entries)) {
      if (!isPlainObject(value)) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', '素材缓存条目结构无效')
      }
      entries[key] = value as AssetCacheEntry
    }
    return { version: '1.0', entries }
  }

  private writeCacheIndex(projectDir: ProjectDirInfo, cache: CacheIndex): void {
    const content = `${JSON.stringify({ version: '1.0', entries: cache.entries }, null, 2)}\n`
    const target = resolve(projectDir.artifactsReal, CACHE_FILE_NAME)
    if (!isPathInside(projectDir.artifactsReal, target)) {
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材缓存索引路径超出项目 artifacts 目录')
    }
    const temp = resolve(projectDir.artifactsReal, `.asset-cache-${randomUUID()}.tmp`)
    try {
      writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(temp, target)
    } catch (cause) {
      try { rmSync(temp, { force: true }) } catch { /* best effort */ }
      throw new AssetError(
        'ASSET_ARTIFACT_WRITE_FAILED',
        `写入素材缓存索引失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    }
  }

  private isValidCachedEntry(projectDir: ProjectDirInfo, task: PlannedTask, entry: AssetCacheEntry): boolean {
    if (!isPlainObject(entry)) return false
    if (entry.path !== task.outputPath) return false
    if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)) return false
    if (!Number.isInteger(entry.sizeBytes) || entry.sizeBytes < 0) return false
    if (entry.format !== task.format) return false
    const expectedMime = providerOutputMime(task.format)
    if (expectedMime && entry.mimeType !== undefined
      && (typeof entry.mimeType !== 'string' || normalizeMimeType(entry.mimeType) !== expectedMime)) return false
    if (entry.licenseStatus !== undefined && entry.licenseStatus !== 'declared' && entry.licenseStatus !== 'not_declared') return false
    if (entry.costStatus !== undefined && entry.costStatus !== 'known' && entry.costStatus !== 'local-zero' && entry.costStatus !== 'unknown') return false
    if (typeof entry.provider !== 'string' || !entry.provider.trim()) return false
    if (typeof entry.license !== 'string' || !entry.license.trim()) return false
    if (typeof entry.generationSummary !== 'string' || !entry.generationSummary.trim()) return false
    if (typeof entry.costUsd !== 'number' || !Number.isFinite(entry.costUsd) || entry.costUsd < 0) return false
    let raw: Buffer
    try {
      raw = this.readSafeAssetFile(projectDir.projectRoot, task.outputPath, entry.sha256, entry.sizeBytes, 'ASSET_TOOL_FAILED')
    } catch {
      return false
    }
    if (detectFormat(raw) !== task.format) return false
    if (task.format === 'wav') {
      const durationMs = parseWavDurationMs(raw)
      if (!Number.isFinite(durationMs) || durationMs <= 0) return false
      const durationSeconds = round3(durationMs / 1000)
      if (typeof entry.durationSeconds === 'number' && Math.abs(entry.durationSeconds - durationSeconds) > 0.05) return false
      if (task.kind === 'narration' && task.expectedSpeechSeconds !== undefined) {
        if (Math.abs(durationSeconds - task.expectedSpeechSeconds) / task.expectedSpeechSeconds > NARRATION_DURATION_TOLERANCE + 1e-9) return false
      }
    } else if (task.format === 'png') {
      const dims = parsePngDimensions(raw)
      if (!dims) return false
      if (entry.resolution && entry.resolution !== `${dims.width}x${dims.height}`) return false
    } else if (task.format === 'mp4') {
      const probe = probeMp4(raw)
      if (!probe.width || !probe.height || !probe.durationSec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) return false
      if (entry.resolution && entry.resolution !== `${probe.width}x${probe.height}`) return false
      if (typeof entry.durationSeconds === 'number' && Math.abs(entry.durationSeconds - probe.durationSec) > 0.1) return false
    }
    return true
  }

  private resolveAssetOperationId(
    projectId: string,
    stageRevision: number,
    task: PlannedTask,
  ): { ok: true; operationId: string } | { ok: false; existing: { status: string } } {
    const base = buildProviderOperationId({
      projectId,
      stageKey: STAGE_KEY,
      stageRevision,
      assetId: task.assetId,
      provider: task.provider || task.toolName,
      inputHash: task.cacheKey,
    })
    const existing = this.repo.getCostByOperationId(base)
    if (!existing) return { ok: true, operationId: base }
    if (!canRetryAssetCost(existing)) return { ok: false, existing }
    let attempt = 2
    while (attempt < 1000) {
      const candidate = `${base}:attempt:${attempt}`
      const record = this.repo.getCostByOperationId(candidate)
      if (!record) return { ok: true, operationId: candidate }
      if (!canRetryAssetCost(record)) return { ok: false, existing: record }
      attempt += 1
    }
    return { ok: false, existing }
  }

  private completedFromCache(task: PlannedTask, entry: AssetCacheEntry): CompletedTask {
    const metadata = isPlainObject(entry.metadata) ? entry.metadata : undefined
    const declaredCost = metadata && (metadata.costStatus === 'unknown' || metadata.costStatus === 'local-zero' || metadata.costStatus === 'known')
      ? metadata.costStatus as ProviderCostStatus
      : undefined
    const costStatus: ProviderCostStatus = entry.costStatus === 'known' || entry.costStatus === 'local-zero' || entry.costStatus === 'unknown'
      ? entry.costStatus
      : declaredCost ?? (entry.costUsd > 0 ? 'known' : entry.networkUsed === true ? 'unknown' : 'local-zero')
    const remoteJobId = typeof entry.remoteJobId === 'string' && entry.remoteJobId.trim()
      ? entry.remoteJobId.trim()
      : metadata && typeof metadata.remoteJobId === 'string' && metadata.remoteJobId.trim()
        ? metadata.remoteJobId.trim()
        : metadata && typeof metadata.remoteTaskId === 'string' && metadata.remoteTaskId.trim()
          ? metadata.remoteTaskId.trim()
          : undefined
    return {
      task,
      sha256: entry.sha256.toLowerCase(),
      sizeBytes: entry.sizeBytes,
      format: task.format,
      mimeType: typeof entry.mimeType === 'string' && entry.mimeType.trim()
        ? entry.mimeType.trim()
        : (providerOutputMime(task.format) ?? 'application/octet-stream'),
      licenseStatus: entry.licenseStatus === 'declared' || entry.licenseStatus === 'not_declared'
        ? entry.licenseStatus
        : 'not_declared',
      costStatus,
      ...(remoteJobId ? { remoteJobId } : {}),
      ...(typeof entry.durationSeconds === 'number' ? { durationSeconds: round3(entry.durationSeconds) } : {}),
      ...(typeof entry.resolution === 'string' && entry.resolution ? { resolution: entry.resolution } : {}),
      ...(typeof entry.seed === 'number' && Number.isInteger(entry.seed) ? { seed: entry.seed } : {}),
      ...(typeof entry.model === 'string' && entry.model ? { model: entry.model } : {}),
      provider: entry.provider,
      license: entry.license,
      generationSummary: entry.generationSummary,
      ...(metadata ? { runnerMetadata: deepClone(metadata) } : {}),
      ...(entry.networkUsed === true || costStatus === 'unknown' ? { networkUsed: true } : {}),
      costUsd: costStatus === 'unknown' ? 0 : roundUsd(entry.costUsd),
      cached: true,
      cacheKey: task.cacheKey,
      ...(typeof entry.operationId === 'string' && entry.operationId.trim() ? { operationId: entry.operationId } : {}),
    }
  }

  private createSamples(projectDir: ProjectDirInfo, ctx: AssetContextData, completed: CompletedTask[], namespace?: string): SampleInfo {
    const narrationTasks = completed.filter((item) => item.task.kind === 'narration')
    if (narrationTasks.length === 0) {
      throw new AssetError('ASSET_QUALITY_INSUFFICIENT', '素材生成结果缺少旁白音频，无法生成试听样片', false, {
        reason: 'narration_missing',
      })
    }
    const voice = isPlainObject(ctx.script.voice_performance) ? ctx.script.voice_performance : {}
    const preferredSectionId = typeof voice.sample_section_id === 'string' ? voice.sample_section_id.trim() : ''
    const chosenNarration = (preferredSectionId
      ? narrationTasks.find((item) => item.task.sectionId === preferredSectionId)
      : undefined) ?? narrationTasks[0]
    const narrationBuffer = this.readSafeAssetFile(
      projectDir.projectRoot,
      chosenNarration.task.outputPath,
      chosenNarration.sha256,
      chosenNarration.sizeBytes,
      'ASSET_ARTIFACT_INVALID',
    )
    const sampleSuffix = namespace ? `-${safeSegment(namespace)}` : ''
    const narrationPath = `assets/samples/narration-sample${sampleSuffix}.wav`
    this.writeProjectFileAtomic(projectDir.projectRoot, narrationPath, narrationBuffer)
    const narrationSample: JsonObject = {
      assetId: chosenNarration.task.assetId,
      path: narrationPath,
      sha256: sha256Buffer(narrationBuffer),
      sizeBytes: narrationBuffer.length,
      sectionId: chosenNarration.task.sectionId ?? null,
      status: 'pending',
    }
    const visual = completed.find((item) => item.task.kind === 'visual')
    const samples: SampleInfo = { narration: narrationSample }
    if (visual) {
      const visualBuffer = this.readSafeAssetFile(
        projectDir.projectRoot,
        visual.task.outputPath,
        visual.sha256,
        visual.sizeBytes,
        'ASSET_ARTIFACT_INVALID',
      )
      const visualPath = `assets/samples/visual-sample${sampleSuffix}.${visual.format}`
      this.writeProjectFileAtomic(projectDir.projectRoot, visualPath, visualBuffer)
      samples.visual = {
        assetId: visual.task.assetId,
        path: visualPath,
        sha256: sha256Buffer(visualBuffer),
        sizeBytes: visualBuffer.length,
        status: 'pending',
      }
    }
    return samples
  }

  private buildAssetEntry(ctx: AssetContextData, item: CompletedTask, narrationSamplePath: string): JsonObject {
    const task = item.task
    const entry: JsonObject = {
      id: task.assetId,
      type: task.assetType,
      path: task.outputPath,
      source_tool: task.toolName,
      scene_id: task.sceneId,
      prompt: task.prompt,
      cost_usd: roundUsd(item.costUsd),
      format: item.format,
      generation_summary: item.generationSummary,
      provider: item.provider,
      license: item.license,
      ...(task.subtype ? { subtype: task.subtype } : {}),
      ...(item.model ? { model: item.model } : {}),
      ...(item.seed !== undefined ? { seed: item.seed } : {}),
      ...(item.durationSeconds !== undefined ? { duration_seconds: item.durationSeconds } : {}),
      ...(item.resolution ? { resolution: item.resolution } : {}),
    }
    if (task.kind === 'narration') {
      const voiceId = item.runnerMetadata && typeof item.runnerMetadata.voiceId === 'string'
        ? item.runnerMetadata.voiceId
        : null
      const rate = item.runnerMetadata && typeof item.runnerMetadata.rate === 'number'
        ? item.runnerMetadata.rate
        : null
      entry.voice_performance = {
        source_section_id: task.sectionId ?? '',
        delivery_cues_applied: task.deliveryCuesApplied === true,
        provider_text_used: task.providerTextUsed === true,
        provider_settings: {
          pace: task.pace ?? 'conversational',
          language: task.language ?? ctx.language,
          voiceId,
          rate,
          providerTool: 'tts_selector',
          isLocal: item.runnerMetadata?.isLocal === true,
        },
        sample_approved: false,
        sample_path: narrationSamplePath,
        review_notes: 'awaiting_human_sample_review',
      }
    }
    return entry
  }

  private buildAssetDetail(item: CompletedTask): JsonObject {
    const task = item.task
    return {
      cacheKey: item.cacheKey,
      cached: item.cached,
      ...(item.operationId ? { operationId: item.operationId } : {}),
      sourceTool: task.toolName,
      requestedTool: task.toolName,
      requestedProvider: task.provider,
      resolvedProvider: item.provider,
      sceneId: task.sceneId,
      ...(task.sectionId ? { sourceSectionId: task.sectionId } : {}),
      promptTriplet: task.promptTriplet,
      costUsd: roundUsd(item.costUsd),
      costStatus: item.costStatus,
      ...(item.remoteJobId ? { remoteJobId: item.remoteJobId } : {}),
      mimeType: item.mimeType,
      sha256: item.sha256,
      sizeBytes: item.sizeBytes,
      license: item.license,
      licenseStatus: item.licenseStatus,
      ...(item.resolution ? { resolution: item.resolution } : {}),
      ...(item.durationSeconds !== undefined ? { durationSeconds: item.durationSeconds } : {}),
      ...(item.networkUsed ? { networkUsed: true } : {}),
      ...(item.runnerMetadata ? { runnerMetadata: deepClone(item.runnerMetadata) } : {}),
      ...(task.expectedSpeechSeconds !== undefined ? { expectedSpeechSeconds: task.expectedSpeechSeconds } : {}),
      ...(task.sectionSpanSeconds !== undefined ? { sectionSpanSeconds: task.sectionSpanSeconds } : {}),
    }
  }

  private buildManifestContextMetadata(ctx: AssetContextData, revision: number, networkUsed = false): JsonObject {
    return {
      generationMode: 'offline-local-tool-assets',
      sourceGenerationMode: null,
      networkUsed,
      approvalStatus: 'pending',
      assetManifestRevision: revision,
      inputHash: ctx.inputHash,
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
      renderer: ctx.renderRuntime,
      schemaHashes: { asset_manifest: ctx.schema.sha256 },
      targetDurationSeconds: ctx.targetDurationSeconds,
      aspectRatio: ctx.aspectRatio,
      fps: ctx.fps,
      language: ctx.language,
      availableAssetProviders: ctx.availableAssetProviders,
      budget: {
        currency: ctx.budget.currency,
        capMinor: ctx.budget.capMinor,
        requirePaidApproval: ctx.budget.requirePaidApproval,
        budgetHash: sha256Hex(canonicalJson(ctx.project.settings.budget ?? null)),
      },
    }
  }

  private usageFlags(completed: CompletedTask[]): { networkUsed: boolean; unknownCostAssetIds: string[] } {
    const unknownCostAssetIds: string[] = []
    let networkUsed = false
    for (const item of completed) {
      if (item.networkUsed === true || item.costStatus === 'unknown') networkUsed = true
      const metadata = isPlainObject(item.runnerMetadata) ? item.runnerMetadata : null
      if (item.costStatus === 'unknown' || (metadata && metadata.costStatus === 'unknown')) unknownCostAssetIds.push(item.task.assetId)
    }
    return { networkUsed, unknownCostAssetIds }
  }

  private buildManifest(
    ctx: AssetContextData,
    completed: CompletedTask[],
    samples: SampleInfo,
    options: {
      revision: number
      totalCostUsd: number
      runCostUsd: number
      costLedger: CostLedgerEntry[]
      cachedHits: number
      generatedCount: number
      planned: { tasks: PlannedTask[]; deferred: DeferredAsset[] }
      usage: { networkUsed: boolean; unknownCostAssetIds: string[] }
      paidCalls: boolean
    },
  ): JsonObject {
    const narrationSamplePath = typeof samples.narration.path === 'string' ? samples.narration.path : ''
    const assets: JsonObject[] = completed.map((item) => this.buildAssetEntry(ctx, item, narrationSamplePath))
    const assetHashes: JsonObject = {}
    const assetDetails: JsonObject = {}
    for (const item of completed) {
      const task = item.task
      assetHashes[task.assetId] = {
        path: task.outputPath,
        sha256: item.sha256,
        sizeBytes: item.sizeBytes,
        mimeType: item.mimeType,
      }
      assetDetails[task.assetId] = this.buildAssetDetail(item)
    }
    const deferredAssets = options.planned.deferred.map((item) => ({
      scene_id: item.scene_id,
      type: item.type,
      description: item.description,
      tool: item.tool,
      provider: item.provider,
      source: item.source,
      reason: item.reason,
    }))
    const sceneCoverage = ctx.scenes.map((scene, sceneIndex) => {
      const sceneId = typeof scene.id === 'string' ? scene.id.trim() : ''
      const required = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      const nonDeferred = required.filter((req) => {
        const tool = typeof req.tool === 'string' ? req.tool.trim() : ''
        const source = typeof req.source === 'string' && req.source.trim() ? req.source.trim() : 'generate'
        return tool !== 'render_runtime' && source !== 'provided'
      })
      const generatedIds = completed
        .filter((item) => item.task.kind === 'visual' && item.task.sceneIndex === sceneIndex)
        .map((item) => item.task.assetId)
      const deferredTypes = options.planned.deferred
        .filter((item) => item.sceneIndex === sceneIndex)
        .map((item) => item.type)
      return {
        sceneId,
        requiredCount: nonDeferred.length,
        generatedCount: generatedIds.length,
        generatedAssetIds: generatedIds,
        deferredTypes,
      }
    })
    const narrationCoverage = completed
      .filter((item) => item.task.kind === 'narration')
      .map((item) => ({
        sectionId: item.task.sectionId ?? '',
        assetId: item.task.assetId,
        expectedSpeechSeconds: item.task.expectedSpeechSeconds ?? 0,
        sectionSpanSeconds: item.task.sectionSpanSeconds ?? 0,
        durationSeconds: item.durationSeconds ?? 0,
      }))
    const musicTask = options.planned.tasks.find((task) => task.toolName === 'music_gen')
    const musicStatus = musicTask ? 'generated' : 'not_requested'
    const voice = isPlainObject(ctx.script.voice_performance) ? ctx.script.voice_performance : {}
    const sampleSectionId = typeof voice.sample_section_id === 'string' ? voice.sample_section_id : null
    const metadata: JsonObject = {
      ...this.buildManifestContextMetadata(ctx, options.revision, options.usage.networkUsed),
      paidCalls: options.paidCalls,
      unknownCostAssetIds: options.usage.unknownCostAssetIds,
      costStatus: options.usage.unknownCostAssetIds.length > 0 ? 'partial_unknown' : 'known',
      assetHashes,
      assetDetails,
      deferredAssets,
      sceneCoverage,
      narrationCoverage,
      samples,
      musicStatus,
      musicStatusReason: musicTask ? null : 'scene_plan_did_not_require_music',
      cachedHits: options.cachedHits,
      generatedCount: options.generatedCount,
      totalTasks: options.planned.tasks.length,
      cachedAssetIds: completed.filter((item) => item.cached).map((item) => item.task.assetId),
      generatedAssetIds: completed.filter((item) => !item.cached).map((item) => item.task.assetId),
      costLedger: options.costLedger,
      runCostUsd: options.runCostUsd,
      sampleSectionId,
    }
    return {
      version: '1.0',
      assets,
      total_cost_usd: options.totalCostUsd,
      metadata,
    }
  }

  private validateManifest(
    manifest: JsonObject,
    ctx: AssetContextData,
    projectDir: ProjectDirInfo,
    options: { verifyFiles: boolean },
  ): void {
    const schemaErrors = validateJsonSchema(manifest, ctx.schema.schema)
    if (schemaErrors.length > 0) {
      throw new AssetError('ASSET_SCHEMA_INVALID', `素材清单不符合 asset_manifest schema：${schemaErrors.slice(0, 5).join('；')}`, false, {
        errors: schemaErrors.slice(0, 20),
      })
    }
    if (!Array.isArray(manifest.assets) || manifest.assets.length === 0) {
      qualityFail('assets_empty', '素材清单不能为空')
    }
    const assets = (manifest.assets as unknown[]).filter(isPlainObject)
    const meta = isPlainObject(manifest.metadata) ? manifest.metadata : null
    if (!meta) qualityFail('metadata_missing', '素材清单缺少 metadata')
    const metadata = meta as JsonObject
    const assetHashes = isPlainObject(metadata.assetHashes) ? metadata.assetHashes : null
    const assetDetails = isPlainObject(metadata.assetDetails) ? metadata.assetDetails : null
    if (!assetHashes || !assetDetails) {
      qualityFail('asset_metadata_missing', '素材清单缺少素材哈希或来源记录')
    }
    const sceneIds = new Set(ctx.scenes.map((scene) => (typeof scene.id === 'string' ? scene.id.trim() : '')).filter(Boolean))
    const sectionById = new Map<string, JsonObject>()
    for (const section of ctx.scriptSections) {
      const id = typeof section.id === 'string' ? section.id.trim() : ''
      if (id) sectionById.set(id, section)
    }
    const ids = new Set<string>()
    const paths = new Set<string>()
    const narrationSections = new Set<string>()
    let costSum = 0
    for (const asset of assets) {
      const id = typeof asset.id === 'string' ? asset.id.trim() : ''
      const type = typeof asset.type === 'string' ? asset.type.trim() : ''
      const path = typeof asset.path === 'string' ? asset.path.trim() : ''
      const sourceTool = typeof asset.source_tool === 'string' ? asset.source_tool.trim() : ''
      const sceneId = typeof asset.scene_id === 'string' ? asset.scene_id.trim() : ''
      const format = typeof asset.format === 'string' ? asset.format.trim().toLowerCase() : ''
      if (!id || !type || !path || !sourceTool || !sceneId) {
        qualityFail('asset_required_field_missing', '素材条目缺少必填字段')
      }
      if (ids.has(id)) qualityFail('asset_id_duplicate', `素材 ID 重复：${id}`, { assetId: id })
      ids.add(id)
      if (paths.has(path)) qualityFail('asset_path_duplicate', `素材路径重复：${path}`, { assetId: id })
      paths.add(path)
      if (!isSafeRelativePath(path)) qualityFail('asset_path_unsafe', `素材路径不安全：${path}`, { assetId: id })
      if (!sceneIds.has(sceneId)) {
        throw new AssetError('ASSET_UNKNOWN_REFERENCE', `素材 ${id} 引用了未知镜头 ${sceneId}`, false, {
          reason: 'unknown_scene_reference',
          assetId: id,
          sceneId,
        })
      }
      if (typeof asset.license !== 'string' || !asset.license.trim()) {
        qualityFail('asset_license_missing', `素材 ${id} 缺少许可信息`, { assetId: id })
      }
      if (typeof asset.generation_summary !== 'string' || !asset.generation_summary.trim()) {
        qualityFail('asset_summary_missing', `素材 ${id} 缺少来源摘要`, { assetId: id })
      }
      if (typeof asset.provider !== 'string' || !asset.provider.trim()) {
        qualityFail('asset_provider_missing', `素材 ${id} 缺少 provider`, { assetId: id })
      }
      const cost = Number(asset.cost_usd ?? 0)
      if (!Number.isFinite(cost) || cost < 0) qualityFail('asset_cost_invalid', `素材 ${id} 费用无效`, { assetId: id })
      costSum += cost
      const detail = assetDetails[id]
      if (!isPlainObject(detail)) qualityFail('asset_detail_missing', `素材 ${id} 缺少来源明细`, { assetId: id })
      const tri = isPlainObject(detail.promptTriplet) ? detail.promptTriplet : null
      if (!tri || typeof tri.pre !== 'string' || typeof tri.critique !== 'string' || typeof tri.post !== 'string'
        || !tri.pre.trim() || !tri.critique.trim() || !tri.post.trim()) {
        qualityFail('prompt_review_missing', `素材 ${id} 缺少提示词自检记录`, { assetId: id })
      }
      if (typeof detail.requestedTool !== 'string' || detail.requestedTool !== sourceTool) {
        qualityFail('asset_tool_mismatch', `素材 ${id} 的工具记录不一致`, { assetId: id })
      }
      const expectedProvider = ctx.availableAssetTools.get(sourceTool)
      if (!expectedProvider) {
        throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', `素材 ${id} 引用的工具 ${sourceTool} 当前未配置或不可用`, false, {
          reason: 'tool_not_available',
          assetId: id,
          tool: sourceTool,
        })
      }
      if (typeof detail.requestedProvider !== 'string' || detail.requestedProvider !== expectedProvider) {
        throw new AssetError('ASSET_PROVIDER_UNAVAILABLE', `素材 ${id} 的工具 provider 与当前预检不一致`, false, {
          reason: 'provider_mismatch',
          assetId: id,
          tool: sourceTool,
          expectedProvider,
          providedProvider: typeof detail.requestedProvider === 'string' ? detail.requestedProvider : null,
        })
      }
      const extensionAllowed = ALLOWED_FORMATS_BY_TOOL[sourceTool]
      if (!extensionAllowed || extensionAllowed.format !== format || !path.toLowerCase().endsWith(`.${format}`)) {
        qualityFail('asset_format_mismatch', `素材 ${id} 的输出格式 ${format} 与工具 ${sourceTool} 不匹配`, { assetId: id })
      }
      const hashEntry = assetHashes[id]
      if (!isPlainObject(hashEntry) || hashEntry.path !== path
        || typeof hashEntry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(hashEntry.sha256)
        || !Number.isInteger(hashEntry.sizeBytes) || (hashEntry.sizeBytes as number) < 0) {
        qualityFail('asset_hash_entry_invalid', `素材 ${id} 缺少有效的哈希记录`, { assetId: id })
      }
      const expectedMime = providerOutputMime(format)
      if (expectedMime && hashEntry.mimeType !== undefined
        && (typeof hashEntry.mimeType !== 'string' || normalizeMimeType(hashEntry.mimeType) !== expectedMime)) {
        qualityFail('asset_mime_mismatch', `素材 ${id} 的 MIME 类型与输出格式不一致`, { assetId: id, format })
      }
      if (options.verifyFiles) {
        const raw = this.readSafeAssetFile(
          projectDir.projectRoot,
          path,
          String(hashEntry.sha256),
          Number(hashEntry.sizeBytes),
          'ASSET_ARTIFACT_INVALID',
        )
        const detected = detectFormat(raw)
        if (detected !== format) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 磁盘文件格式与清单不一致`, false, {
            reason: 'asset_format_mismatch',
            assetId: id,
          })
        }
        if (format === 'png') {
          const dims = parsePngDimensions(raw)
          if (!dims || (typeof asset.resolution === 'string' && asset.resolution !== `${dims.width}x${dims.height}`)) {
            throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 图片尺寸与清单不一致`, false, {
              reason: 'asset_resolution_mismatch',
              assetId: id,
            })
          }
        }
        if (format === 'mp4') {
          const probe = probeMp4(raw)
          if (!probe.width || !probe.height || !probe.durationSec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) {
            throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频元数据无效`, false, {
              reason: 'asset_video_metadata_invalid',
              assetId: id,
            })
          }
          if (typeof asset.resolution === 'string' && asset.resolution !== `${probe.width}x${probe.height}`) {
            throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频尺寸与清单不一致`, false, {
              reason: 'asset_resolution_mismatch',
              assetId: id,
            })
          }
          if (typeof asset.duration_seconds === 'number' && Math.abs(asset.duration_seconds - probe.durationSec) > 0.15) {
            throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频时长与清单不一致`, false, {
              reason: 'asset_duration_mismatch',
              assetId: id,
            })
          }
        }
        if (format === 'wav') {
          const durationSeconds = round3(parseWavDurationMs(raw) / 1000)
          if (!Number.isFinite(durationSeconds) || durationSeconds <= 0
            || (typeof asset.duration_seconds === 'number' && Math.abs(asset.duration_seconds - durationSeconds) > 0.05)) {
            throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 音频时长与清单不一致`, false, {
              reason: 'asset_duration_mismatch',
              assetId: id,
            })
          }
        }
      }
      const isNarration = sourceTool === 'tts_selector' || type === 'narration' || (type === 'audio' && asset.subtype === 'narration')
      if (isNarration) {
        const voicePerformance = isPlainObject(asset.voice_performance) ? asset.voice_performance : null
        if (!voicePerformance) qualityFail('voice_performance_missing', `旁白素材 ${id} 缺少 voice_performance`, { assetId: id })
        const sectionId = typeof voicePerformance.source_section_id === 'string' ? voicePerformance.source_section_id.trim() : ''
        const section = sectionById.get(sectionId)
        if (!section) {
          throw new AssetError('ASSET_UNKNOWN_REFERENCE', `旁白素材 ${id} 引用了未知剧本段落 ${sectionId}`, false, {
            reason: 'unknown_section_reference',
            assetId: id,
            sectionId,
          })
        }
        if (voicePerformance.delivery_cues_applied !== true || typeof voicePerformance.provider_text_used !== 'boolean'
          || !isPlainObject(voicePerformance.provider_settings) || Object.keys(voicePerformance.provider_settings).length === 0
          || typeof voicePerformance.sample_path !== 'string' || !voicePerformance.sample_path.trim()
          || typeof voicePerformance.sample_approved !== 'boolean') {
          qualityFail('voice_performance_incomplete', `旁白素材 ${id} 的 voice_performance 不完整`, { assetId: id })
        }
        narrationSections.add(sectionId)
        const expected = expectedSpeechSecondsForSection(section)
        const actual = Number(asset.duration_seconds)
        if (!Number.isFinite(actual) || actual <= 0 || Math.abs(actual - expected) / expected > NARRATION_DURATION_TOLERANCE + 1e-9) {
          qualityFail('narration_duration_out_of_tolerance', `旁白素材 ${id} 时长 ${actual}s 超出预期 ${expected}s 的 ±15% 范围`, {
            assetId: id,
            sectionId,
            expectedSpeechSeconds: expected,
            actualDurationSeconds: Number.isFinite(actual) ? actual : null,
          })
        }
      }
    }
    for (const sectionId of sectionById.keys()) {
      if (!narrationSections.has(sectionId)) {
        qualityFail('narration_missing', `剧本段落 ${sectionId} 缺少旁白素材`, { sectionId })
      }
    }
    const deferredRaw = metadata.deferredAssets
    const deferred = Array.isArray(deferredRaw) ? deferredRaw.filter(isPlainObject) : []
    if (deferredRaw !== undefined && !Array.isArray(deferredRaw)) {
      qualityFail('deferred_assets_invalid', 'deferredAssets 必须是数组')
    }
    for (const item of deferred) {
      const sceneId = typeof item.scene_id === 'string' ? item.scene_id.trim() : ''
      if (!sceneIds.has(sceneId) || item.tool !== 'render_runtime') {
        qualityFail('deferred_asset_invalid', '延后处理素材记录无效', { sceneId })
      }
    }
    const sceneCoverageRaw = metadata.sceneCoverage
    if (!Array.isArray(sceneCoverageRaw) || sceneCoverageRaw.length !== ctx.scenes.length) {
      qualityFail('scene_coverage_missing', '素材清单缺少完整的镜头覆盖记录')
    }
    const sceneCoverage = (sceneCoverageRaw as unknown[]).filter(isPlainObject)
    for (let sceneIndex = 0; sceneIndex < ctx.scenes.length; sceneIndex += 1) {
      const scene = ctx.scenes[sceneIndex]
      const sceneId = typeof scene.id === 'string' ? scene.id.trim() : ''
      const coverage = sceneCoverage.find((item) => item.sceneId === sceneId)
      if (!coverage) qualityFail('scene_coverage_missing', `镜头 ${sceneId} 缺少素材覆盖记录`, { sceneId })
      const required = Array.isArray(scene.required_assets) ? scene.required_assets.filter(isPlainObject) : []
      const nonDeferred = required.filter((req) => {
        const tool = typeof req.tool === 'string' ? req.tool.trim() : ''
        const source = typeof req.source === 'string' && req.source.trim() ? req.source.trim() : 'generate'
        return tool !== 'render_runtime' && source !== 'provided'
      })
      for (const req of nonDeferred) {
        const tool = typeof req.tool === 'string' ? req.tool.trim() : ''
        const matched = completedAssetForRequirement(assets, detailLookup(assetDetails), sceneId, tool)
        if (!matched) {
          qualityFail('scene_asset_missing', `镜头 ${sceneId} 缺少工具 ${tool} 生成的素材`, { sceneId, tool })
        }
        const coverageIds = Array.isArray(coverage.generatedAssetIds) ? coverage.generatedAssetIds : []
        if (!coverageIds.includes(matched)) {
          qualityFail('scene_coverage_mismatch', `镜头 ${sceneId} 素材覆盖记录与实际产物不一致`, { sceneId })
        }
      }
      const runtimeRequired = required.filter((req) => typeof req.tool === 'string' && req.tool.trim() === 'render_runtime').length
      const deferredForScene = deferred.filter((item) => item.scene_id === sceneId).length
      if (runtimeRequired !== deferredForScene) {
        qualityFail('deferred_assets_mismatch', `镜头 ${sceneId} 的渲染延时素材记录不完整`, { sceneId, runtimeRequired, deferredForScene })
      }
    }
    const samples = isPlainObject(metadata.samples) ? metadata.samples : null
    const narrationSample = samples && isPlainObject(samples.narration) ? samples.narration : null
    if (!samples || !narrationSample) {
      qualityFail('samples_missing', '素材清单缺少旁白试听样片记录')
    }
    for (const key of ['narration', 'visual']) {
      const sample = samples?.[key]
      if (sample === undefined) continue
      if (!isPlainObject(sample)) qualityFail('sample_invalid', `样片 ${key} 记录无效`, { sampleKey: key })
      const sampleAssetId = typeof sample.assetId === 'string' ? sample.assetId.trim() : ''
      const samplePath = typeof sample.path === 'string' ? sample.path.trim() : ''
      const sampleSha = typeof sample.sha256 === 'string' ? sample.sha256 : ''
      const sampleSize = sample.sizeBytes
      const status = sample.status
      if (!sampleAssetId || !ids.has(sampleAssetId) || !isSafeRelativePath(samplePath)
        || !/^[0-9a-f]{64}$/i.test(sampleSha) || !Number.isInteger(sampleSize) || (sampleSize as number) < 0
        || (status !== 'pending' && status !== 'approved')) {
        qualityFail('sample_invalid', `样片 ${key} 记录不完整`, { sampleKey: key })
      }
      if (options.verifyFiles) {
        const sampleRaw = this.readSafeAssetFile(
          projectDir.projectRoot,
          samplePath,
          sampleSha,
          Number(sampleSize),
          'ASSET_ARTIFACT_INVALID',
        )
        const detected = detectFormat(sampleRaw)
        if (!detected) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `样片 ${key} 文件格式无效`, false, { sampleKey: key })
        }
      }
    }
    const narrationSamplePath = typeof narrationSample.path === 'string' ? narrationSample.path : ''
    const narrationSampleApproved = narrationSample.status === 'approved'
    for (const asset of assets) {
      const voicePerformance = isPlainObject(asset.voice_performance) ? asset.voice_performance : null
      if (!voicePerformance) continue
      if (voicePerformance.sample_path !== narrationSamplePath) {
        qualityFail('voice_sample_path_mismatch', `旁白素材 ${String(asset.id)} 引用的样片路径不一致`, { assetId: asset.id })
      }
      if (voicePerformance.sample_approved !== narrationSampleApproved) {
        qualityFail('voice_sample_approval_mismatch', `旁白素材 ${String(asset.id)} 的样片审核状态不一致`, { assetId: asset.id })
      }
    }
    const totalRaw = Number(manifest.total_cost_usd ?? 0)
    if (!Number.isFinite(totalRaw) || totalRaw < 0 || Math.abs(totalRaw - costSum) > 0.0001) {
      qualityFail('total_cost_mismatch', `素材清单 total_cost_usd 与素材费用合计不一致`, {
        totalCostUsd: Number.isFinite(totalRaw) ? totalRaw : null,
        assetCostSum: roundUsd(costSum),
      })
    }
    if (ctx.budget.capMinor !== null && Math.round(totalRaw * 100) > ctx.budget.capMinor) {
      qualityFail('budget_exceeded', '素材清单费用超出项目预算上限', {
        totalCostUsd: totalRaw,
        capMinor: ctx.budget.capMinor,
        currency: ctx.budget.currency,
      })
    }
    if (typeof metadata.musicStatus !== 'string' || !metadata.musicStatus.trim()) {
      qualityFail('music_status_missing', '素材清单缺少 musicStatus 记录')
    }
  }

  private verifyStoredManifestFiles(projectDir: ProjectDirInfo, manifest: JsonObject): void {
    const assets = Array.isArray(manifest.assets) ? manifest.assets.filter(isPlainObject) : []
    if (assets.length === 0) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单缺少素材记录或文件已损坏')
    }
    const meta = isPlainObject(manifest.metadata) ? manifest.metadata : null
    const assetHashes = meta && isPlainObject(meta.assetHashes) ? meta.assetHashes : null
    if (!meta || !assetHashes) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单缺少素材哈希记录')
    }
    for (const asset of assets) {
      const id = typeof asset.id === 'string' ? asset.id.trim() : ''
      const path = typeof asset.path === 'string' ? asset.path.trim() : ''
      const format = typeof asset.format === 'string' ? asset.format.trim().toLowerCase() : ''
      const entry = id ? assetHashes[id] : undefined
      if (!id || !path || !format || !isPlainObject(entry) || entry.path !== path
        || typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)
        || !Number.isInteger(entry.sizeBytes) || (entry.sizeBytes as number) < 0) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id || '(unknown)'} 的哈希记录无效`)
      }
      const raw = this.readSafeAssetFile(
        projectDir.projectRoot,
        path,
        entry.sha256,
        Number(entry.sizeBytes),
        'ASSET_ARTIFACT_INVALID',
      )
      if (detectFormat(raw) !== format) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 磁盘文件格式与清单不一致`)
      }
      if (format === 'png') {
        const dims = parsePngDimensions(raw)
        if (!dims || (typeof asset.resolution === 'string' && asset.resolution !== `${dims.width}x${dims.height}`)) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 图片尺寸与清单不一致`)
        }
      }
      if (format === 'mp4') {
        const probe = probeMp4(raw)
        if (!probe.width || !probe.height || !probe.durationSec || !Number.isFinite(probe.durationSec) || probe.durationSec <= 0) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频元数据无效`)
        }
        if (typeof asset.resolution === 'string' && asset.resolution !== `${probe.width}x${probe.height}`) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频尺寸与清单不一致`)
        }
        if (typeof asset.duration_seconds === 'number' && Math.abs(asset.duration_seconds - probe.durationSec) > 0.15) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 视频时长与清单不一致`)
        }
      }
      if (format === 'wav') {
        const durationSeconds = round3(parseWavDurationMs(raw) / 1000)
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0
          || (typeof asset.duration_seconds === 'number' && Math.abs(asset.duration_seconds - durationSeconds) > 0.05)) {
          throw new AssetError('ASSET_ARTIFACT_INVALID', `素材 ${id} 音频时长与清单不一致`)
        }
      }
    }
    const samples = isPlainObject(meta.samples) ? meta.samples : null
    const narrationSample = samples && isPlainObject(samples.narration) ? samples.narration : null
    if (!samples || !narrationSample) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单缺少旁白样片记录')
    }
    for (const key of ['narration', 'visual']) {
      const sample = samples[key]
      if (sample === undefined) continue
      if (!isPlainObject(sample) || typeof sample.path !== 'string' || typeof sample.sha256 !== 'string'
        || !/^[0-9a-f]{64}$/i.test(sample.sha256) || !Number.isInteger(sample.sizeBytes) || (sample.sizeBytes as number) < 0) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', `样片 ${key} 记录无效`)
      }
      const raw = this.readSafeAssetFile(
        projectDir.projectRoot,
        sample.path,
        sample.sha256,
        Number(sample.sizeBytes),
        'ASSET_ARTIFACT_INVALID',
      )
      if (!detectFormat(raw)) {
        throw new AssetError('ASSET_ARTIFACT_INVALID', `样片 ${key} 文件格式无效`)
      }
    }
  }

  private markStageFailed(
    projectId: string,
    failures: TaskFailure[],
    completed: CompletedTask[],
    ctx: AssetContextData,
  ): void {
    try {
      this.repo.runInTransaction(() => {
        const previousStage = this.latestStage(projectId, STAGE_KEY)
        const stageRevision = previousStage?.stageRevision ?? 1
        if (!previousStage) this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: 'failed',
          errorCode: 'ASSET_GENERATION_FAILED',
        })
        const latestProject = this.requireProject(projectId)
        if (latestProject.status !== 'failed') {
          this.repo.updateProject(projectId, latestProject.revision, {
            status: 'failed',
            currentStage: STAGE_KEY,
          })
        }
        this.repo.appendEvent({
          projectId,
          eventType: 'assets.failed',
          payload: {
            stageKey: STAGE_KEY,
            failedAssets: failures,
            succeededAssetIds: completed.map((item) => item.task.assetId),
            cachedHits: completed.filter((item) => item.cached).length,
            errorCode: 'ASSET_GENERATION_FAILED',
            networkUsed: completed.some((item) => item.networkUsed === true),
            paidCalls: completed.some((item) => item.costUsd > 0 || item.costStatus === 'unknown' || (isPlainObject(item.runnerMetadata) && item.runnerMetadata.costStatus === 'unknown')),
          },
        })
      })
    } catch {
      void ctx
    }
  }

  private safeSettleCost(operationId: string, input: SettleVideoCostInput): void {
    try {
      this.repo.settleCost(operationId, input)
    } catch { /* best effort */ }
  }

  private assertProvidedHashes(context: AssetApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      const value = requireHashString(provided.artifactHash, 'artifactHash')
      if (value !== context.artifactHash) {
        throw new AssetError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批素材清单不一致', false, {
          field: 'artifactHash',
          expected: context.artifactHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      const value = requireHashString(provided.budgetHash, 'budgetHash')
      if (value !== context.budgetHash) {
        throw new AssetError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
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

  private findAssetArtifact(projectId: string, artifactId?: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    if (artifactId) {
      return artifacts.find((item) => item.id === artifactId) ?? null
    }
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private resolveApprovalStatus(projectId: string, artifact: VideoArtifactRecord, manifest: JsonObject): 'pending' | 'approved' | 'rejected' {
    const meta = isPlainObject(manifest.metadata) ? manifest.metadata : {}
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    if (meta.approvalStatus === 'approved') {
      const matched = approvals.find((item) => item.decision === 'approved' && item.artifactHash === meta.reviewedArtifactHash)
      if (matched) return 'approved'
    }
    const ownHash = computeAssetArtifactHash(artifact)
    const matched = approvals.find((item) => item.artifactHash === ownHash)
    if (matched) return matched.decision === 'rejected' ? 'rejected' : 'approved'
    return 'pending'
  }

  private pickAssetRevision(projectId: string, projectDir: ProjectDirInfo, minimum: number): number {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY, type: ARTIFACT_TYPE })
    let revision = Math.max(1, minimum)
    while (true) {
      const relativePath = `artifacts/${ARTIFACT_TYPE}.r${revision}.json`
      const existsInDb = artifacts.some((artifact) => artifact.relativePath === relativePath || artifact.artifactRevision === revision)
      const target = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${revision}.json`)
      if (!existsInDb && !existsSync(target)) return revision
      revision += 1
    }
  }

  private async readJsonArtifact(project: VideoProjectRecord, artifact: VideoArtifactRecord): Promise<JsonObject> {
    const projectDir = await this.prepareProjectDir(project.id)
    if (!isSafeRelativePath(artifact.relativePath)) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...artifact.relativePath.split('/'))
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物路径超出项目目录')
    }
    if (!existsSync(target)) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件不存在')
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '无法读取素材清单产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物必须是普通文件')
    if (stat.size > MAX_ARTIFACT_BYTES) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件超过大小上限')
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '读取素材清单产物文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件哈希与记录不一致')
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件大小与记录不一致')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) throw new AssetError('ASSET_ARTIFACT_INVALID', '素材清单产物文件结构无效')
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
          throw new AssetError('ASSET_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new AssetError('ASSET_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new AssetError('ASSET_WORKSPACE_UNAVAILABLE', redactBridgeText(cause instanceof Error ? cause.message : String(cause)))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材清单产物目录不在项目目录内')
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof AssetError) throw cause
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', `无法准备素材清单产物目录：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    return { projectRoot, artifactsReal }
  }

  private writeManifestFile(projectDir: ProjectDirInfo, revision: number, manifest: JsonObject): WrittenManifest {
    const relativePath = `artifacts/${ARTIFACT_TYPE}.r${revision}.json`
    const targetPath = resolve(projectDir.artifactsReal, `${ARTIFACT_TYPE}.r${revision}.json`)
    if (!isPathInside(projectDir.artifactsReal, targetPath)) throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材清单产物路径超出项目 artifacts 目录')
    if (existsSync(targetPath)) throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材清单产物目标文件已存在')
    const content = `${JSON.stringify(manifest, null, 2)}\n`
    const tempPath = resolve(projectDir.artifactsReal, `.asset-manifest-${randomUUID()}.tmp`)
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', flag: 'wx' })
      renameSync(tempPath, targetPath)
    } catch (cause) {
      try { rmSync(tempPath, { force: true }) } catch { /* best effort */ }
      try { rmSync(targetPath, { force: true }) } catch { /* best effort */ }
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', `写入素材清单产物失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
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

  private writeProjectFileAtomic(projectRoot: string, relativePath: string, data: Buffer): void {
    if (!isSafeRelativePath(relativePath)) {
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材文件路径不安全')
    }
    const root = realpathSync(projectRoot)
    const segments = relativePath.split('/')
    const target = resolve(root, ...segments)
    if (!isPathInside(root, target) || target === root) {
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材文件路径超出项目目录')
    }
    let cursor = root
    try {
      for (const segment of segments.slice(0, -1)) {
        cursor = resolve(cursor, segment)
        if (existsSync(cursor)) {
          const stat = lstatSync(cursor)
          if (stat.isSymbolicLink() || !stat.isDirectory()) {
            throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', '素材输出目录不安全')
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
      if (cause instanceof AssetError) throw cause
      throw new AssetError('ASSET_ARTIFACT_WRITE_FAILED', `写入素材文件失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
  }

  private readSafeAssetFile(
    projectRoot: string,
    relativePath: string,
    expectedSha?: string,
    expectedSize?: number,
    errorCode: AssetErrorCode = 'ASSET_ARTIFACT_INVALID',
  ): Buffer {
    if (!isSafeRelativePath(relativePath)) {
      throw new AssetError(errorCode, '素材路径必须是项目内安全相对路径')
    }
    const root = realpathSync(projectRoot)
    const target = resolve(root, ...relativePath.split('/'))
    if (!isPathInside(root, target) || target === root) {
      throw new AssetError(errorCode, '素材路径超出项目目录')
    }
    if (!existsSync(target)) {
      throw new AssetError(errorCode, `素材文件不存在：${relativePath}`, false, { reason: 'asset_file_missing', path: relativePath })
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new AssetError(errorCode, `无法读取素材文件：${relativePath}`, false, { reason: 'asset_file_unreadable', path: relativePath })
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AssetError(errorCode, `素材必须是普通文件：${relativePath}`, false, { reason: 'asset_file_unsafe', path: relativePath })
    }
    if (stat.size > MAX_ASSET_BYTES) {
      throw new AssetError(errorCode, `素材文件超过大小上限：${relativePath}`, false, { reason: 'asset_file_too_large', path: relativePath })
    }
    if (expectedSize !== undefined && stat.size !== expectedSize) {
      throw new AssetError(errorCode, `素材文件大小与记录不一致：${relativePath}`, false, {
        reason: 'asset_size_mismatch',
        path: relativePath,
        expectedSize,
        actualSize: stat.size,
      })
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new AssetError(errorCode, `读取素材文件失败：${relativePath}`, false, { reason: 'asset_file_unreadable', path: relativePath })
    }
    if (expectedSha !== undefined) {
      const digest = sha256Buffer(raw)
      if (digest !== expectedSha.toLowerCase()) {
        throw new AssetError(errorCode, `素材文件哈希与记录不一致：${relativePath}`, false, {
          reason: 'asset_hash_mismatch',
          path: relativePath,
        })
      }
    }
    return raw
  }

  private carryContextMeta(oldMeta: JsonObject): JsonObject {
    const out: JsonObject = {}
    for (const key of [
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
      'renderRuntime',
      'renderer',
      'schemaHashes',
      'targetDurationSeconds',
      'aspectRatio',
      'fps',
      'language',
      'availableAssetProviders',
      'budget',
      'assetHashes',
      'assetDetails',
      'deferredAssets',
      'sceneCoverage',
      'narrationCoverage',
      'musicStatus',
      'musicStatusReason',
      'cachedHits',
      'generatedCount',
      'totalTasks',
      'cachedAssetIds',
      'generatedAssetIds',
      'costLedger',
      'runCostUsd',
      'sampleSectionId',
    ]) {
      if (oldMeta[key] !== undefined) out[key] = oldMeta[key]
    }
    return out
  }

  private removeFile(written: WrittenManifest): void {
    try { rmSync(written.targetPath, { force: true }) } catch { /* best effort */ }
  }

  private mapWriteError(cause: unknown): unknown {
    if (cause instanceof AssetError) return cause
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    return new AssetError('ASSET_ARTIFACT_WRITE_FAILED', `保存素材清单产物失败：${message}`)
  }
}

const VISUAL_TOOL_SPECS: Record<string, { idPrefix: string; assetType: string; subtype?: string; format: AssetFormat }> = {
  diagram_gen: { idPrefix: 'diagram', assetType: 'diagram', format: 'png' },
  code_snippet: { idPrefix: 'code', assetType: 'code_snippet', format: 'png' },
  image_selector: { idPrefix: 'image', assetType: 'image', format: 'png' },
  video_selector: { idPrefix: 'video', assetType: 'video', format: 'mp4' },
  music_gen: { idPrefix: 'music', assetType: 'audio', subtype: 'music', format: 'mp3' },
}

const ALLOWED_FORMATS_BY_TOOL: Record<string, { format: AssetFormat }> = {
  diagram_gen: { format: 'png' },
  code_snippet: { format: 'png' },
  image_selector: { format: 'png' },
  video_selector: { format: 'mp4' },
  music_gen: { format: 'mp3' },
  tts_selector: { format: 'wav' },
}

function computeAssetArtifactHash(input: { artifactRevision: number; relativePath: string; sha256: string }): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: input.artifactRevision,
    relativePath: input.relativePath,
    sha256: input.sha256,
  }))
}

function computeAssetInputHash(input: {
  project: VideoProjectRecord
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
  availableAssetProviders: Record<string, string>
}): string {
  const settings = isPlainObject(input.project.settings) ? input.project.settings : {}
  return sha256Hex(canonicalJson({
    pipeline: input.project.pipeline,
    title: input.project.title,
    settings: stripSecretKeys(settings),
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
    schemaHashes: { asset_manifest: input.schema.sha256 },
    targetDurationSeconds: input.targetDurationSeconds,
    aspectRatio: input.aspectRatio,
    fps: input.fps,
    language: input.language,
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

function buildPromptTriplet(
  tool: string,
  description: string,
  sceneId: string,
  sectionId: string,
  duration: number,
  ctx: AssetContextData,
): JsonObject {
  const pre = description
  const critique = `Checked subject and information role for ${sceneId}${sectionId ? ` (${sectionId})` : ''}; framing matches ${ctx.aspectRatio}; ` +
    `${tool === 'video_selector' ? `motion is bounded to ${Math.max(1, Math.round(Math.min(10, duration)))}s` : 'static visual has no accidental camera motion'}; ` +
    `palette is anchored to ${ctx.stylePlaybook} with warm brown-gold clarity.`
  let post = description
  if (tool === 'diagram_gen') {
    post = `${description} | Input: left-to-right three-node flowchart; high-contrast light theme; legible sans-serif labels; generous spacing.`
  } else if (tool === 'code_snippet') {
    post = `${description} | Input: concise four-line JavaScript code card; monokai highlight theme; readable line numbers.`
  } else if (tool === 'music_gen') {
    post = `${description} | Instrumental background bed covering ${Math.max(3, Math.round(ctx.targetDurationSeconds))}s, no vocals, steady energy.`
  }
  return { pre, critique, post }
}

function buildVisualToolInputs(
  tool: string,
  post: string,
  sceneId: string,
  sectionId: string,
  duration: number,
  ctx: AssetContextData,
): JsonObject {
  const sceneLabel = asciiLabel(sceneId || 'scene')
  const sectionLabel = asciiLabel(sectionId || 'section')
  if (tool === 'diagram_gen') {
    const { width, height } = resolutionForAspect(ctx.aspectRatio)
    return {
      diagram_type: 'flowchart',
      boxes: [{ label: sceneLabel }, { label: sectionLabel }, { label: 'Takeaway' }],
      connections: [{ from: 0, to: 1, label: 'next' }, { from: 1, to: 2, label: 'then' }],
      title: `Scene ${sceneLabel} diagram`,
      theme: 'light',
      width,
      height,
    }
  }
  if (tool === 'code_snippet') {
    const code = `const scene = "${sceneLabel}";\nconst section = "${sectionLabel}";\nconst beat = { scene, section };\nconsole.log(JSON.stringify(beat));`
    return {
      code,
      language: 'javascript',
      theme: 'monokai',
      line_numbers: true,
      title: `Scene ${sceneLabel}`,
    }
  }
  if (tool === 'image_selector') {
    const { width, height } = resolutionForAspect(ctx.aspectRatio)
    return {
      prompt: post,
      aspect_ratio: ctx.aspectRatio,
      width,
      height,
    }
  }
  if (tool === 'video_selector') {
    const aspect = ['16:9', '9:16', '1:1'].includes(ctx.aspectRatio) ? ctx.aspectRatio : '16:9'
    const seconds = Math.max(1, Math.min(10, Math.round(duration)))
    return {
      prompt: post,
      operation: 'text_to_video',
      aspect_ratio: aspect,
      duration: String(seconds),
    }
  }
  if (tool === 'music_gen') {
    return {
      prompt: post,
      duration_seconds: Math.max(3, Math.min(600, Math.ceil(ctx.targetDurationSeconds * 1.2))),
      force_instrumental: true,
    }
  }
  return { prompt: post }
}

function computeTaskCacheKey(input: {
  toolName: string
  provider: string
  assetType: string
  subtype: string | null
  format: AssetFormat
  prompt: string
  toolInputs: JsonObject
  sceneId: string
  expectedSpeechSeconds: number | null
  namespace?: string | null
  targetResolution?: { width: number; height: number } | null
}): string {
  return providerInputHash({
    toolName: input.toolName,
    provider: input.provider,
    assetType: input.assetType,
    subtype: input.subtype,
    format: input.format,
    prompt: input.prompt,
    toolInputs: input.toolInputs,
    sceneId: input.sceneId,
    expectedSpeechSeconds: input.expectedSpeechSeconds,
    ...(input.namespace ? { namespace: input.namespace } : {}),
    ...(input.targetResolution ? { targetResolution: input.targetResolution } : {}),
  })
}

function parseBudget(settings: JsonObject): BudgetInfo {
  const raw = isPlainObject(settings.budget) ? settings.budget : null
  if (!raw) return { currency: 'USD', capMinor: null, requirePaidApproval: false }
  const currency = typeof raw.currency === 'string' && raw.currency.trim() ? raw.currency.trim() : 'USD'
  const capRaw = Number(raw.capMinor)
  const capMinor = Number.isFinite(capRaw) && capRaw >= 0 ? Math.floor(capRaw) : null
  return { currency, capMinor, requirePaidApproval: raw.requirePaidApproval === true }
}

function expectedSpeechSecondsForSection(section: JsonObject): number {
  const start = finiteNumber(section.start_seconds, 0)
  const end = finiteNumber(section.end_seconds, start + 1)
  const span = Math.max(0.1, end - start)
  const cues = isPlainObject(section.delivery_cues) ? section.delivery_cues : {}
  const pauseBefore = finiteNonNegative(cues.pause_before_seconds, 0)
  const pauseAfter = finiteNonNegative(cues.pause_after_seconds, 0)
  return round3(Math.max(0.1, span - pauseBefore - pauseAfter))
}

function countCueFields(cues: JsonObject): number {
  let count = 0
  for (const key of ['pace', 'energy', 'emphasis_words', 'pause_before_seconds', 'pause_after_seconds', 'delivery_note', 'provider_text']) {
    if (cues[key] !== undefined && cues[key] !== null) count += 1
  }
  return count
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

function asciiLabel(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._ -]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').trim()
  return (cleaned || 'Node').slice(0, 32)
}

function canRetryAssetCost(record: { status: string; actualMinor?: number | null }): boolean {
  return (record.status === 'failed' || record.status === 'cancelled' || record.status === 'released')
    && (record.actualMinor ?? 0) === 0
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return cleaned || 'asset'
}

function uniqueName(base: string, used: Set<string>): string {
  const seed = base || 'asset'
  let candidate = seed
  let counter = 2
  while (used.has(candidate)) {
    candidate = `${seed}-${counter}`
    counter += 1
  }
  used.add(candidate)
  return candidate
}

function uniquePath(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base)
    return base
  }
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  let counter = 2
  while (used.has(`${stem}-${counter}${ext}`)) counter += 1
  const chosen = `${stem}-${counter}${ext}`
  used.add(chosen)
  return chosen
}

function completedAssetForRequirement(assets: JsonObject[], details: JsonObject, sceneId: string, tool: string): string | null {
  for (const asset of assets) {
    if (asset.scene_id !== sceneId || asset.source_tool !== tool) continue
    const id = typeof asset.id === 'string' ? asset.id : ''
    const detail = id && isPlainObject(details[id]) ? details[id] : null
    if (detail && detail.requestedTool === tool) return id
  }
  return null
}

function detailLookup(details: JsonObject): JsonObject {
  return details
}

function detectFormat(buffer: Buffer): AssetFormat | null {
  if (buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return 'png'
  }
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WAVE') {
    return 'wav'
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'mp4'
  }
  if (buffer.length >= 3 && (buffer.subarray(0, 3).toString('ascii') === 'ID3'
    || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))) {
    return 'mp3'
  }
  return null
}

function parsePngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24 || detectFormat(buffer) !== 'png') return null
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (!width || !height) return null
  return { width, height }
}

function isNarrationAssetEntry(asset: JsonObject): boolean {
  const sourceTool = typeof asset.source_tool === 'string' ? asset.source_tool.trim() : ''
  const type = typeof asset.type === 'string' ? asset.type.trim() : ''
  return sourceTool === 'tts_selector' || type === 'narration' || (type === 'audio' && asset.subtype === 'narration')
}

function isSafeRelativePath(value: string): boolean {
  if (!value || typeof value !== 'string' || isAbsolute(value) || value.includes('\\') || value.includes('\0')) return false
  const segments = value.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return false
  return true
}

function isRenderRuntime(value: string): value is RenderRuntimeName {
  return value === 'remotion' || value === 'hyperframes' || value === 'ffmpeg'
}

function stripSystemMetadata(meta: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(meta)) {
    if (!SYSTEM_METADATA_KEYS.includes(key)) out[key] = value
  }
  return out
}

function qualityFail(reason: string, message: string, extra: JsonObject = {}): never {
  throw new AssetError('ASSET_QUALITY_INSUFFICIENT', message, false, { reason, ...extra })
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function finiteNonNegative(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 1000) / 1000
}

function roundUsd(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 10000) / 10000
}

function requireHashString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
    throw new AssetError('APPROVAL_HASH_MISMATCH', `${field} 必须是非空哈希字符串`)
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
