import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { redactBridgeText } from './BridgeClient'
import {
  CostProtectionError,
  assertBudgetAllowsAdditional,
  assertNoUnreconciledCosts,
  budgetHashForSettings,
  parseStrictBudget,
  providerPreferencesHashForSettings,
} from './CostProtection'
import { PipelineServiceError, type PipelineCapabilitySnapshot, type PipelineManifestView, type PipelineService } from './PipelineService'
import { ProjectWorkspaceError, type ProjectWorkspaceService } from './ProjectWorkspace'
import { ResearchBriefService, ResearchError } from './ResearchBrief'
import type {
  VideoApprovalRecord,
  VideoArtifactRecord,
  VideoProjectRecord,
  VideoProjectRepository,
  VideoStageRecord,
} from '../storage/videoProjectRepository'

type JsonObject = Record<string, unknown>

const PACKET_ARTIFACT_TYPE = 'proposal_packet'
const DECISION_ARTIFACT_TYPE = 'decision_log'
const STAGE_KEY = 'proposal'
const PACKET_SCHEMA_RELATIVE = 'schemas/artifacts/proposal_packet.schema.json'
const DECISION_SCHEMA_RELATIVE = 'schemas/artifacts/decision_log.schema.json'
const MAX_SCHEMA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024
const MIN_CONCEPTS = 3
const GROUNDING_PREFIX_PATTERN = /^(数据点|误区|常见问题|未满足缺口|现有内容|来源|证据|专家观点|趋势信号|视觉参考|用户研究|访谈|观察)[：:]\s*/
const FREE_TOOLS = new Set([
  'video_compose',
  'audio_mixer',
  'video_stitch',
  'diagram_gen',
  'code_snippet',
  'math_animate',
  'export_bundle',
  'ffmpeg',
  'remotion',
  'hyperframes',
])
const RUNTIMES = ['remotion', 'hyperframes', 'ffmpeg'] as const
type RenderRuntime = (typeof RUNTIMES)[number]

export type ProposalErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'PROPOSAL_STAGE_UNAVAILABLE'
  | 'PROPOSAL_SCHEMA_UNAVAILABLE'
  | 'PROPOSAL_SCHEMA_INVALID'
  | 'PROPOSAL_BLOCKED'
  | 'PROPOSAL_QUALITY_INSUFFICIENT'
  | 'PROPOSAL_CITATION_MISSING'
  | 'PROPOSAL_RUNTIME_SELECTION_INVALID'
  | 'PROPOSAL_APPROVAL_INVALID'
  | 'PROPOSAL_ARTIFACT_NOT_FOUND'
  | 'PROPOSAL_ARTIFACT_INVALID'
  | 'PROPOSAL_ARTIFACT_WRITE_FAILED'
  | 'PROPOSAL_WORKSPACE_UNAVAILABLE'
  | 'PROPOSAL_STALE'
  | 'REVISION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'APPROVAL_RUNTIME_REQUIRED'
  | 'APPROVAL_REQUIRED'
  | 'INVALID_STATE'
  | 'BUDGET_EXCEEDED'
  | 'COST_RECONCILIATION_REQUIRED'

export class ProposalError extends Error {
  constructor(
    readonly code: ProposalErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ProposalError'
  }
}

export interface ProposalCostQuote {
  operation: string
  provider?: string
  quantity?: number
  status: 'free' | 'known' | 'unknown'
  currency?: string
  estimatedMinor?: number
  note?: string
}

export interface ProposalPricingInput {
  project: VideoProjectRecord
  stageKey: string
  toolName: string
  available: boolean
  provider: string | null
}

export interface ProposalPricingResolver {
  quote(input: ProposalPricingInput): ProposalCostQuote[]
}

export interface ProposalServiceOptions {
  repo: VideoProjectRepository
  pipeline: PipelineService
  workspace: ProjectWorkspaceService
  research?: ResearchBriefService
  pricing?: ProposalPricingResolver
  now?: () => Date
}

export interface ProposalArtifactBundle {
  artifact: VideoArtifactRecord
  decisionArtifact: VideoArtifactRecord
  packet: JsonObject
  decisionLog: JsonObject
  proposalRevision: number
  artifactHash: string
  networkUsed: false
  paidCalls: false
}

export interface ProposalGenerateResult extends ProposalArtifactBundle {
  approvalRequired: true
}

export interface ProposalReviseResult extends ProposalArtifactBundle {
  previousArtifactId: string
  previousArtifactRevision: number
}

export interface ProposalApprovalContext {
  project: VideoProjectRecord
  artifact: VideoArtifactRecord
  decisionArtifact: VideoArtifactRecord
  packet: JsonObject
  decisionLog: JsonObject
  proposalRevision: number
  artifactHash: string
  budgetHash: string
  providerPreferencesHash: string
  inputHash: string
  renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean }
  dualRuntime: boolean
}

export interface ApprovedProposalContext {
  packet: JsonObject
  artifact: VideoArtifactRecord
  decisionArtifact: VideoArtifactRecord
  artifactHash: string
  budgetHash: string
  providerPreferencesHash: string | null
  inputHash: string
  renderRuntime: RenderRuntime
  approval: VideoApprovalRecord | null
}

export interface ProposalFinalizeResult {
  approval: VideoApprovalRecord
  artifact: VideoArtifactRecord
  decisionArtifact: VideoArtifactRecord
  packet: JsonObject
  decisionLog: JsonObject
  proposalRevision: number
  reviewedArtifactHash: string
  approvedBundleHash: string
  renderRuntime: RenderRuntime
  reservedCosts: Array<{ operationId: string; provider: string; currency: string; estimatedMinor: number }>
  unknownPriceCount: number
}

interface LoadedSchema {
  schema: JsonObject
  sha256: string
}

interface ProjectDirInfo {
  projectRoot: string
  artifactsReal: string
}

interface WrittenPairFile {
  relativePath: string
  sha256: string
  sizeBytes: number
  targetPath: string
  content: string
}

interface WrittenPair {
  revision: number
  packet: WrittenPairFile
  decision: WrittenPairFile
}

interface CostModelItem {
  stage: string
  tool: string
  operation: string
  provider: string
  currency: string
  estimatedMinor: number
  estimatedUsd: number
  priceStatus: 'free' | 'known'
  quantity: number | null
  note: string | null
}

interface UnknownCostItem {
  stage: string
  tool: string
  operation: string
  provider: string
  priceStatus: 'unknown'
  reason: string
}

interface CostModel {
  currency: string
  totalKnownMinorByCurrency: Record<string, number>
  totalEstimatedUsd: number
  complete: boolean
  unknownItems: UnknownCostItem[]
  pricedItems: CostModelItem[]
  budget: { currency: string; capMinor: number } | null
  budgetComparable: boolean
  note: string
}

const DEFAULT_PRICING: ProposalPricingResolver = {
  quote(input) {
    if (!input.available) {
      return [{
        operation: `${input.toolName} 主操作`,
        status: 'unknown',
        note: '工具当前不可用，价格未确认，不计入总额',
      }]
    }
    if (input.provider === 'windows-sapi') {
      return [{
        operation: `${input.toolName} 本地执行`,
        status: 'free',
        currency: 'USD',
        estimatedMinor: 0,
        note: 'Windows 本地语音（SAPI）离线合成，无付费调用',
      }]
    }
    if (FREE_TOOLS.has(input.toolName)) {
      return [{
        operation: `${input.toolName} 本地执行`,
        status: 'free',
        currency: 'USD',
        estimatedMinor: 0,
        note: '本地渲染或确定性工具，无付费调用',
      }]
    }
    if (input.provider?.startsWith('muse2api:')) {
      return [{
        operation: `${input.toolName} 外部生成调用`,
        status: 'unknown',
        note: 'Muse2API 当前协议未返回价格与用量，真实费用未知，未计入总额，不得视为 $0',
      }]
    }
    return [{
      operation: `${input.toolName} 生成调用`,
      status: 'unknown',
      note: '未配置供应商价格，未计入总额，不得视为 $0',
    }]
  },
}

export class ProposalService {
  private readonly repo: VideoProjectRepository
  private readonly pipeline: PipelineService
  private readonly workspace: ProjectWorkspaceService
  private readonly research: ResearchBriefService
  private readonly pricing: ProposalPricingResolver
  private readonly now: () => Date

  constructor(options: ProposalServiceOptions) {
    this.repo = options.repo
    this.pipeline = options.pipeline
    this.workspace = options.workspace
    this.research = options.research ?? new ResearchBriefService({
      repo: options.repo,
      pipeline: options.pipeline,
      workspace: options.workspace,
      ...(options.now ? { now: options.now } : {}),
    })
    this.pricing = options.pricing ?? DEFAULT_PRICING
    this.now = options.now ?? (() => new Date())
  }

  async generate(projectId: string): Promise<ProposalGenerateResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ProposalError('PROPOSAL_BLOCKED', '视频项目已归档，不能生成方案')
    if (['queued', 'running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ProposalError('PROPOSAL_BLOCKED', `项目状态 ${project.status} 不能生成新方案`)
    }
    const loaded = this.assertProposalStage(project)
    const schemas = this.loadSchemas()
    const research = await this.readValidatedResearch(project)
    const capabilities = await this.getCapabilitiesSnapshot()
    const stageRecord = this.latestStage(projectId, STAGE_KEY)
    if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
      throw new ProposalError('PROPOSAL_BLOCKED', '方案阶段仍在执行，暂不能重新生成方案')
    }
    const revision = this.nextProposalRevision(projectId)
    const inputHash = computeInputHash(project, research.artifact)
    const built = this.buildDocuments({
      project,
      loaded,
      schemas,
      brief: research.brief,
      researchArtifact: research.artifact,
      capabilities,
      revision,
      inputHash,
      generationMode: 'offline-grounded-research',
    })
    this.validateDocuments(project, built.packet, built.decisionLog, {
      schemas,
      brief: research.brief,
      capabilities,
      expectedApprovalStatus: 'pending',
    })

    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writePairFiles(projectDir, revision, built.packet, built.decisionLog)
    const bundleHash = computeBundleHash(written)
    const metadataBase = {
      generationMode: 'offline-grounded-research',
      networkUsed: false,
      paidCalls: false,
      proposalRevision: written.revision,
      researchArtifactId: research.artifact.id,
      researchArtifactRevision: research.artifact.artifactRevision,
      researchSha256: research.artifact.sha256,
      inputHash,
      budgetHash: budgetHashForSettings(project.settings),
      providerPreferencesHash: providerPreferencesHashForSettings(project.settings),
      schemaHashes: { proposalPacket: schemas.packet.sha256, decisionLog: schemas.decisionLog.sha256 },
      rendererAvailability: built.rendererAvailability,
      dualRuntime: built.dualRuntime,
      runtimeRecommended: built.runtimeRecommended,
      unknownPriceCount: built.unknownPriceCount,
      bundleHash,
    }
    let artifacts: { packet: VideoArtifactRecord; decision: VideoArtifactRecord }
    try {
      artifacts = this.persistGenerated({
        project,
        written,
        metadataBase,
        packetMetadata: { ...metadataBase, costModel: built.costModel },
        decisionMetadata: { ...metadataBase },
        eventType: 'proposal.generated',
        eventPayload: {
          proposalRevision: written.revision,
          packetRelativePath: written.packet.relativePath,
          decisionRelativePath: written.decision.relativePath,
          packetSha256: written.packet.sha256,
          decisionSha256: written.decision.sha256,
          bundleHash,
          approvalStatus: 'pending',
          renderRuntime: built.runtimeRecommended,
          dualRuntime: built.dualRuntime,
          unknownPriceCount: built.unknownPriceCount,
          networkUsed: false,
          paidCalls: false,
        },
      })
    } catch (cause) {
      this.removeFiles(written)
      throw this.mapWriteError(cause)
    }
    return {
      artifact: artifacts.packet,
      decisionArtifact: artifacts.decision,
      packet: built.packet,
      decisionLog: built.decisionLog,
      proposalRevision: written.revision,
      artifactHash: bundleHash,
      approvalRequired: true,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async read(projectId: string, artifactId?: string): Promise<ProposalArtifactBundle> {
    const project = this.requireProject(projectId)
    const pair = this.findArtifactPair(projectId, artifactId)
    if (!pair) throw new ProposalError('PROPOSAL_ARTIFACT_NOT_FOUND', '尚未生成 AI 创意方案')
    const packet = await this.readJsonArtifact(project, pair.packet)
    const decisionLog = await this.readJsonArtifact(project, pair.decision)
    return {
      artifact: pair.packet,
      decisionArtifact: pair.decision,
      packet,
      decisionLog,
      proposalRevision: pair.packet.artifactRevision,
      artifactHash: computeBundleHashFromRecords(pair.packet, pair.decision),
      networkUsed: false,
      paidCalls: false,
    }
  }

  async revise(
    projectId: string,
    artifactId: string,
    input: { packet?: unknown; decisionLog?: unknown },
    options: { expectedArtifactRevision?: number } = {},
  ): Promise<ProposalReviseResult> {
    const project = this.requireProject(projectId)
    if (project.archivedAt) throw new ProposalError('PROPOSAL_BLOCKED', '视频项目已归档，不能修改方案')
    if (['queued', 'running', 'cancelling', 'succeeded'].includes(project.status)) {
      throw new ProposalError('PROPOSAL_BLOCKED', `项目状态 ${project.status} 不能修改方案`)
    }
    const loaded = this.assertProposalStage(project)
    const schemas = this.loadSchemas()
    const target = this.repo.getArtifact(artifactId)
    if (!target || target.projectId !== projectId || target.stageKey !== STAGE_KEY
      || (target.type !== PACKET_ARTIFACT_TYPE && target.type !== DECISION_ARTIFACT_TYPE)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_NOT_FOUND', '方案产物不存在')
    }
    const latestPair = this.findArtifactPair(projectId)
    if (!latestPair) throw new ProposalError('PROPOSAL_ARTIFACT_NOT_FOUND', '方案产物不完整')
    if (target.artifactRevision !== latestPair.packet.artifactRevision) {
      throw new ProposalError('REVISION_CONFLICT', '只能基于最新方案版本修改')
    }
    const current = latestPair
    if (options.expectedArtifactRevision !== undefined && options.expectedArtifactRevision !== latestPair.packet.artifactRevision) {
      throw new ProposalError('REVISION_CONFLICT', `expectedArtifactRevision ${options.expectedArtifactRevision} 已过期，当前为 ${latestPair.packet.artifactRevision}`)
    }
    const hasPacket = input.packet !== undefined
    const hasDecision = input.decisionLog !== undefined
    if (!hasPacket && !hasDecision) {
      throw new ProposalError('PROPOSAL_SCHEMA_INVALID', '至少需要提供 packet 或 decisionLog')
    }
    if (hasPacket && !isPlainObject(input.packet)) {
      throw new ProposalError('PROPOSAL_SCHEMA_INVALID', 'packet 必须是 JSON 对象')
    }
    if (hasDecision && !isPlainObject(input.decisionLog)) {
      throw new ProposalError('PROPOSAL_SCHEMA_INVALID', 'decisionLog 必须是 JSON 对象')
    }
    const research = await this.readValidatedResearch(project)
    const capabilities = await this.getCapabilitiesSnapshot()
    const currentPacket = await this.readJsonArtifact(project, current.packet)
    const currentDecision = await this.readJsonArtifact(project, current.decision)
    const nextRevision = await this.nextRevisionAfterCheck(projectId, current.packet.artifactRevision)
    const packet = hasPacket ? deepClone(input.packet as JsonObject) : deepClone(currentPacket)
    const decisionLog = hasDecision ? deepClone(input.decisionLog as JsonObject) : deepClone(currentDecision)

    const approvalObj = isPlainObject(packet.approval) ? packet.approval : null
    if (approvalObj && approvalObj.status !== 'pending') {
      throw new ProposalError('PROPOSAL_APPROVAL_INVALID', '修改方案不能直接设置批准状态，方案必须保持待审批')
    }
    packet.approval = { ...(approvalObj ?? {}), status: 'pending' }
    if (isPlainObject(packet.production_plan)) {
      packet.production_plan.decision_log_ref = `artifacts/${DECISION_ARTIFACT_TYPE}.r${nextRevision}.json`
    }
    const inputHash = computeInputHash(project, research.artifact)
    const baseMetadata = isPlainObject(packet.metadata) ? packet.metadata : {}
    packet.metadata = {
      ...baseMetadata,
      generationMode: 'user-edited',
      networkUsed: false,
      paidCalls: false,
      previousArtifactId: current.packet.id,
      previousArtifactRevision: current.packet.artifactRevision,
      proposalRevision: nextRevision,
      inputHash,
      budgetHash: budgetHashForSettings(project.settings),
      providerPreferencesHash: providerPreferencesHashForSettings(project.settings),
      researchArtifactId: research.artifact.id,
      researchArtifactRevision: research.artifact.artifactRevision,
      researchSha256: research.artifact.sha256,
      schemaHashes: { proposalPacket: schemas.packet.sha256, decisionLog: schemas.decisionLog.sha256 },
    }
    this.validateDocuments(project, packet, decisionLog, {
      schemas,
      brief: research.brief,
      capabilities,
      expectedApprovalStatus: 'pending',
    })

    const projectDir = await this.prepareProjectDir(projectId)
    const written = this.writePairFiles(projectDir, nextRevision, packet, decisionLog)
    const bundleHash = computeBundleHash(written)
    const metadataBase = {
      generationMode: 'user-edited',
      networkUsed: false,
      paidCalls: false,
      proposalRevision: written.revision,
      previousArtifactId: current.packet.id,
      previousArtifactRevision: current.packet.artifactRevision,
      researchArtifactId: research.artifact.id,
      researchArtifactRevision: research.artifact.artifactRevision,
      researchSha256: research.artifact.sha256,
      inputHash,
      budgetHash: budgetHashForSettings(project.settings),
      providerPreferencesHash: providerPreferencesHashForSettings(project.settings),
      schemaHashes: { proposalPacket: schemas.packet.sha256, decisionLog: schemas.decisionLog.sha256 },
      bundleHash,
    }
    const costModel = isPlainObject(baseMetadata.costModel) ? baseMetadata.costModel : null
    let artifacts: { packet: VideoArtifactRecord; decision: VideoArtifactRecord }
    try {
      artifacts = this.repo.runInTransaction(() => {
        const previousStage = this.repo.getStage(projectId, STAGE_KEY, this.latestStageRevision(projectId, STAGE_KEY))
        const stageRevision = previousStage?.stageRevision ?? 1
        this.repo.ensureStage(projectId, STAGE_KEY, stageRevision)
        this.releaseProposalReservations(projectId)
        const createdPacket = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: PACKET_ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.packet.relativePath,
          sha256: written.packet.sha256,
          mime: 'application/json',
          sizeBytes: written.packet.sizeBytes,
          metadata: { ...metadataBase, ...(costModel ? { costModel } : {}) },
        })
        const createdDecision = this.repo.createArtifact({
          projectId,
          stageKey: STAGE_KEY,
          type: DECISION_ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.decision.relativePath,
          sha256: written.decision.sha256,
          mime: 'application/json',
          sizeBytes: written.decision.sizeBytes,
          metadata: { ...metadataBase },
        })
        this.repo.transitionStage({
          projectId,
          stageKey: STAGE_KEY,
          stageRevision,
          status: 'awaiting_approval',
          checkpointRef: written.packet.relativePath,
          checkpointHash: bundleHash,
          errorCode: null,
        })
        const latestProject = this.requireProject(projectId)
        const updated = this.repo.updateProject(projectId, latestProject.revision, {
          status: 'awaiting_approval',
          currentStage: STAGE_KEY,
        })
        this.repo.appendEvent({
          projectId,
          eventType: 'proposal.updated',
          payload: {
            artifactId: createdPacket.id,
            decisionArtifactId: createdDecision.id,
            proposalRevision: written.revision,
            previousArtifactId: current.packet.id,
            previousArtifactRevision: current.packet.artifactRevision,
            bundleHash,
            approvalStatus: 'pending',
            revision: updated.revision,
            networkUsed: false,
            paidCalls: false,
          },
        })
        return { packet: createdPacket, decision: createdDecision }
      })
    } catch (cause) {
      this.removeFiles(written)
      throw this.mapWriteError(cause)
    }
    return {
      artifact: artifacts.packet,
      decisionArtifact: artifacts.decision,
      packet,
      decisionLog,
      proposalRevision: written.revision,
      artifactHash: bundleHash,
      previousArtifactId: current.packet.id,
      previousArtifactRevision: current.packet.artifactRevision,
      networkUsed: false,
      paidCalls: false,
    }
  }

  async resolveApprovalContext(projectId: string, stageKey: string): Promise<ProposalApprovalContext> {
    if (stageKey !== STAGE_KEY) throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '当前阶段不是方案审批阶段')
    const project = this.requireProject(projectId)
    const loaded = this.assertProposalStage(project)
    void loaded
    const pair = this.findArtifactPair(projectId)
    if (!pair) throw new ProposalError('PROPOSAL_ARTIFACT_NOT_FOUND', '尚未生成可审批的 AI 创意方案')
    const packet = await this.readJsonArtifact(project, pair.packet)
    const decisionLog = await this.readJsonArtifact(project, pair.decision)
    const capabilities = await this.getCapabilitiesSnapshot()
    const researchArtifact = this.latestResearchArtifact(projectId)
    const inputHash = computeInputHash(project, researchArtifact)
    const packetMeta = isPlainObject(packet.metadata) ? packet.metadata : {}
    if (typeof packetMeta.inputHash === 'string' && packetMeta.inputHash !== inputHash) {
      throw new ProposalError('PROPOSAL_STALE', '项目设置或研究简报已变化，请重新生成并审批方案')
    }
    const storedAvailability = isPlainObject(packetMeta.rendererAvailability) ? packetMeta.rendererAvailability : null
    const currentAvailability = {
      remotion: capabilities.renderers.remotion,
      hyperframes: capabilities.renderers.hyperframes,
      ffmpeg: capabilities.renderers.ffmpeg,
    }
    if (storedAvailability && RUNTIMES.some((runtime) => Boolean(storedAvailability[runtime]) !== currentAvailability[runtime])) {
      throw new ProposalError('PROPOSAL_STALE', '渲染运行时可用性已变化，请重新生成方案')
    }
    const dualRuntime = currentAvailability.remotion && currentAvailability.hyperframes
    return {
      project,
      artifact: pair.packet,
      decisionArtifact: pair.decision,
      packet,
      decisionLog,
      proposalRevision: pair.packet.artifactRevision,
      artifactHash: computeBundleHashFromRecords(pair.packet, pair.decision),
      budgetHash: budgetHashForSettings(project.settings),
      providerPreferencesHash: providerPreferencesHashForSettings(project.settings),
      inputHash,
      renderers: currentAvailability,
      dualRuntime,
    }
  }

  assertProvidedHashes(context: ProposalApprovalContext, provided: { artifactHash?: unknown; budgetHash?: unknown }): void {
    if (provided.artifactHash !== undefined) {
      const value = requireHashString(provided.artifactHash, 'artifactHash')
      if (value !== context.artifactHash) {
        throw new ProposalError('APPROVAL_HASH_MISMATCH', '审批产物哈希与当前待审批方案不一致', false, {
          field: 'artifactHash',
          expected: context.artifactHash,
        })
      }
    }
    if (provided.budgetHash !== undefined) {
      const value = requireHashString(provided.budgetHash, 'budgetHash')
      if (value !== context.budgetHash) {
        throw new ProposalError('APPROVAL_HASH_MISMATCH', '审批预算哈希与当前预算不一致', false, {
          field: 'budgetHash',
          expected: context.budgetHash,
        })
      }
    }
  }

  async finalizeApprovedProposal(input: {
    projectId: string
    stageKey: string
    stageRevision: number
    expectedProjectRevision: number
    actor: string
    comment: string
    artifactHash?: unknown
    budgetHash?: unknown
    renderRuntime?: unknown
  }): Promise<ProposalFinalizeResult> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ProposalError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    if (context.project.revision !== input.expectedProjectRevision) {
      throw new ProposalError('REVISION_CONFLICT', `expectedRevision ${input.expectedProjectRevision} 已过期，当前 revision 为 ${context.project.revision}`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ProposalError('INVALID_STATE', '方案阶段不在等待审批')
    }
    if (!isPlainObject(context.packet.approval) || context.packet.approval.status !== 'pending') {
      throw new ProposalError('PROPOSAL_APPROVAL_INVALID', '方案当前不是待审批状态')
    }
    const renderRuntime = resolveApprovalRuntime(context.renderers, context.dualRuntime, input.renderRuntime)
    const decisionRuntime = findRuntimeDecision(context.decisionLog)
    if (context.dualRuntime) {
      for (const requiredRuntime of ['remotion', 'hyperframes']) {
        if (!decisionHasOption(decisionRuntime, requiredRuntime)) {
          throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `双运行时可用时 decision_log 必须列出 ${requiredRuntime}`)
        }
      }
    }
    const costModel = readCostModel(context.packet)
    const pricedItems = costModel.pricedItems
    const reservationItems = pricedItems.filter((item) => item.estimatedMinor > 0)
    this.assertBudgetForReservations(context.project, reservationItems)
    const unknownPriceCount = costModel.unknownItems.length

    const approvalId = randomUUID()
    const approvedAt = this.now().toISOString()
    const approvedPacket = deepClone(context.packet)
    const approvedDecision = deepClone(context.decisionLog)
    const approvalMeta = isPlainObject(approvedPacket.approval) ? approvedPacket.approval : {}
    approvedPacket.approval = {
      ...approvalMeta,
      status: 'approved',
      ...(input.comment ? { user_notes: input.comment } : {}),
    }
    if (!isPlainObject(approvedPacket.production_plan)) approvedPacket.production_plan = {}
    const approvedPlan = approvedPacket.production_plan as JsonObject
    approvedPlan.render_runtime = renderRuntime
    const oldMetadata = isPlainObject(approvedPacket.metadata) ? approvedPacket.metadata : {}
    const authorizedTools: Array<{
      tool: string
      provider: string
      priceStatus: 'free' | 'known' | 'unknown'
      currency: string | null
      estimatedMinor: number
    }> = []
    const authorizedKeys = new Set<string>()
    for (const item of pricedItems) {
      const key = `${item.tool}\u0000${item.provider || 'openmontage'}`
      if (!item.tool || authorizedKeys.has(key)) continue
      authorizedKeys.add(key)
      authorizedTools.push({
        tool: item.tool,
        provider: item.provider || 'openmontage',
        priceStatus: item.priceStatus,
        currency: item.currency,
        estimatedMinor: item.estimatedMinor,
      })
    }
    for (const item of costModel.unknownItems) {
      const key = `${item.tool}\u0000${item.provider || 'openmontage'}`
      if (!item.tool || authorizedKeys.has(key)) continue
      authorizedKeys.add(key)
      authorizedTools.push({
        tool: item.tool,
        provider: item.provider || 'openmontage',
        priceStatus: 'unknown',
        currency: null,
        estimatedMinor: 0,
      })
    }
    const costAuthorization = {
      approvalId,
      approvedAt,
      actor: input.actor,
      budgetHash: context.budgetHash,
      providerPreferencesHash: context.providerPreferencesHash,
      unknownPriceCount,
      unknownPricesAcknowledged: true,
      authorizedTools,
    }
    const baseMeta = {
      generationMode: 'approved-proposal',
      networkUsed: false,
      paidCalls: false,
      approvalId,
      approvedAt,
      actor: input.actor,
      reviewedArtifactHash: context.artifactHash,
      renderRuntime,
      budgetHash: context.budgetHash,
      providerPreferencesHash: context.providerPreferencesHash,
      inputHash: context.inputHash,
      previousArtifactId: context.artifact.id,
      previousArtifactRevision: context.artifact.artifactRevision,
      costAuthorization,
    }
    approvedPacket.metadata = {
      ...oldMetadata,
      ...baseMeta,
      costModel,
      unknownPriceCount,
    }
    updateDecisionForApproval(approvedDecision, renderRuntime, input.actor, approvedAt)

    const nextRevision = this.nextProposalRevision(input.projectId)
    const projectDir = await this.prepareProjectDir(input.projectId)
    const written = this.writePairFiles(projectDir, nextRevision, approvedPacket, approvedDecision)
    const approvedBundleHash = computeBundleHash(written)
    const metadataBase = {
      ...baseMeta,
      generationMode: 'approved-proposal',
      proposalRevision: written.revision,
      approvedBundleHash,
      unknownPriceCount,
    }
    let result: ProposalFinalizeResult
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
        const createdPacket = this.repo.createArtifact({
          projectId: input.projectId,
          stageKey: STAGE_KEY,
          type: PACKET_ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.packet.relativePath,
          sha256: written.packet.sha256,
          mime: 'application/json',
          sizeBytes: written.packet.sizeBytes,
          metadata: { ...metadataBase, costModel },
        })
        const createdDecision = this.repo.createArtifact({
          projectId: input.projectId,
          stageKey: STAGE_KEY,
          type: DECISION_ARTIFACT_TYPE,
          artifactRevision: written.revision,
          relativePath: written.decision.relativePath,
          sha256: written.decision.sha256,
          mime: 'application/json',
          sizeBytes: written.decision.sizeBytes,
          metadata: { ...metadataBase },
        })
        this.repo.transitionStage({
          projectId: input.projectId,
          stageKey: STAGE_KEY,
          stageRevision: input.stageRevision,
          status: 'approved',
          checkpointRef: written.packet.relativePath,
          checkpointHash: approvedBundleHash,
        })
        const reservedCosts: Array<{ operationId: string; provider: string; currency: string; estimatedMinor: number }> = []
        reservationItems.forEach((item, index) => {
          const operationId = buildCostOperationId(approvalId, index, item)
          this.repo.reserveCost({
            projectId: input.projectId,
            operationId,
            provider: item.provider || 'openmontage',
            currency: item.currency,
            estimatedMinor: item.estimatedMinor,
            reservedMinor: item.estimatedMinor,
          })
          reservedCosts.push({
            operationId,
            provider: item.provider || 'openmontage',
            currency: item.currency,
            estimatedMinor: item.estimatedMinor,
          })
        })
        this.repo.appendEvent({
          projectId: input.projectId,
          eventType: 'proposal.approved',
          payload: {
            approvalId,
            artifactId: createdPacket.id,
            decisionArtifactId: createdDecision.id,
            proposalRevision: written.revision,
            reviewedArtifactHash: context.artifactHash,
            approvedBundleHash,
            renderRuntime,
            budgetHash: context.budgetHash,
            reservedCostCount: reservedCosts.length,
            unknownPriceCount,
            networkUsed: false,
            paidCalls: false,
          },
        })
        return {
          approval,
          artifact: createdPacket,
          decisionArtifact: createdDecision,
          packet: approvedPacket,
          decisionLog: approvedDecision,
          proposalRevision: written.revision,
          reviewedArtifactHash: context.artifactHash,
          approvedBundleHash,
          renderRuntime,
          reservedCosts,
          unknownPriceCount,
        }
      })
    } catch (cause) {
      this.removeFiles(written)
      throw this.mapWriteError(cause)
    }
    return result
  }

  async rejectProposal(input: {
    projectId: string
    stageKey: string
    stageRevision: number
    expectedProjectRevision: number
    actor: string
    comment: string
    artifactHash?: unknown
    budgetHash?: unknown
  }): Promise<VideoApprovalRecord> {
    const context = await this.resolveApprovalContext(input.projectId, input.stageKey)
    this.assertProvidedHashes(context, { artifactHash: input.artifactHash, budgetHash: input.budgetHash })
    if (context.project.status !== 'awaiting_approval') {
      throw new ProposalError('INVALID_STATE', `项目状态 ${context.project.status} 不在等待审批`)
    }
    const stage = this.repo.getStage(input.projectId, input.stageKey, input.stageRevision)
    if (!stage || stage.status !== 'awaiting_approval') {
      throw new ProposalError('INVALID_STATE', '方案阶段不在等待审批')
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
      this.releaseProposalReservations(input.projectId)
      return approval
    })
  }

  async assertStageAllowed(projectId: string, stageKey: string | null | undefined): Promise<void> {
    if (!stageKey) return
    const project = this.requireProject(projectId)
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch {
      return
    }
    const stages = loaded.view.stages
    const proposalIndex = stages.findIndex((stage) => stage.name === STAGE_KEY)
    if (proposalIndex < 0) return
    const targetIndex = stages.findIndex((stage) => stage.name === stageKey)
    if (targetIndex <= proposalIndex) return
    const requirements = this.readApprovedContext(projectId)
    if (!requirements) {
      throw new ProposalError('APPROVAL_REQUIRED', '进入后续阶段前必须先生成并明确批准 AI 创意方案', false, { stageKey })
    }
    const {
      packet,
      artifactHash,
      budgetHash,
      inputHash,
      renderRuntime,
      approval,
    } = requirements
    const latestProject = this.requireProject(projectId)
    const currentBudgetHash = budgetHashForSettings(latestProject.settings)
    if (budgetHash !== currentBudgetHash) {
      throw new ProposalError('APPROVAL_REQUIRED', '项目预算已变化，需要重新审批方案后才能继续', false, { stageKey, reason: 'budget_changed' })
    }
    const currentProviderPreferencesHash = providerPreferencesHashForSettings(latestProject.settings)
    if (requirements.providerPreferencesHash && requirements.providerPreferencesHash !== currentProviderPreferencesHash) {
      throw new ProposalError('APPROVAL_REQUIRED', 'Provider 配置已切换，需要重新审批方案后才能继续', false, { stageKey, reason: 'provider_changed' })
    }
    const latestResearchArtifact = this.latestResearchArtifact(projectId)
    if (inputHash !== computeInputHash(latestProject, latestResearchArtifact)) {
      throw new ProposalError('APPROVAL_REQUIRED', '项目设置或研究简报已变化，需要重新审批方案后才能继续', false, { stageKey, reason: 'input_changed' })
    }
    void artifactHash
    void packet
    if (!approval || approval.decision !== 'approved') {
      throw new ProposalError('APPROVAL_REQUIRED', 'AI 创意方案尚未批准', false, { stageKey })
    }
    const capabilities = await this.getCapabilitiesSnapshot()
    if (!capabilities.renderers[renderRuntime]) {
      throw new ProposalError('APPROVAL_REQUIRED', `已批准的渲染运行时 ${renderRuntime} 当前不可用，请重新生成并审批方案`, false, { stageKey })
    }
    this.assertBudgetCommittedNotExceeded(latestProject)
  }

  async getApprovedProposal(projectId: string, downstreamStageKey = STAGE_KEY): Promise<ApprovedProposalContext> {
    await this.assertStageAllowed(projectId, downstreamStageKey)
    const context = this.readApprovedContext(projectId)
    if (!context) {
      throw new ProposalError('APPROVAL_REQUIRED', '进入后续阶段前必须先生成并明确批准 AI 创意方案', false, { stageKey: downstreamStageKey })
    }
    return {
      packet: context.packet,
      artifact: context.artifact,
      decisionArtifact: context.decisionArtifact,
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
      providerPreferencesHash: context.providerPreferencesHash,
      inputHash: context.inputHash,
      renderRuntime: context.renderRuntime,
      approval: context.approval,
    }
  }

  private requireProject(projectId: string): VideoProjectRecord {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ProposalError('PROJECT_NOT_FOUND', '视频项目不存在')
    }
    const project = this.repo.getProject(projectId)
    if (!project) throw new ProposalError('PROJECT_NOT_FOUND', '视频项目不存在')
    return project
  }

  private assertProposalStage(project: VideoProjectRecord): { manifest: JsonObject; view: PipelineManifestView } {
    let loaded
    try {
      loaded = this.pipeline.loadManifest(project.pipeline)
    } catch (cause) {
      const reason = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_UNAVAILABLE'
      throw new ProposalError('PROPOSAL_STAGE_UNAVAILABLE', '无法读取项目流水线 manifest，方案阶段不可用', false, { reason })
    }
    const stage = loaded.view.stages.find((item) => item.name === STAGE_KEY)
    if (!stage || !stage.produces.includes(PACKET_ARTIFACT_TYPE) || !stage.produces.includes(DECISION_ARTIFACT_TYPE)) {
      throw new ProposalError('PROPOSAL_STAGE_UNAVAILABLE', '项目流水线不包含产出 proposal_packet 与 decision_log 的 proposal 阶段')
    }
    return { manifest: loaded.manifest, view: loaded.view }
  }

  private loadSchemas(): { packet: LoadedSchema; decisionLog: LoadedSchema } {
    const repoDir = this.pipeline.getRepoDir() ?? this.workspace.getRepoDir()
    if (!repoDir || !isDirectoryPath(repoDir)) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法读取方案产物 schema')
    }
    const repoRoot = realpathSync(repoDir)
    return {
      packet: this.loadSchemaFile(repoRoot, PACKET_SCHEMA_RELATIVE),
      decisionLog: this.loadSchemaFile(repoRoot, DECISION_SCHEMA_RELATIVE),
    }
  }

  private loadSchemaFile(repoRoot: string, relativePath: string): LoadedSchema {
    const target = resolve(repoRoot, ...relativePath.split('/'))
    if (!isPathInside(repoRoot, target)) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 路径超出引擎仓库范围')
    }
    if (!existsSync(target)) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', `缺少方案产物 schema 文件：${relativePath}`)
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', `无法读取方案产物 schema 文件：${relativePath}`)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 必须是引擎仓库内的普通文件')
    }
    if (stat.size > MAX_SCHEMA_BYTES) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 文件超过大小上限')
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
    } catch {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '无法解析方案产物 schema 文件')
    }
    if (!isPathInside(repoRoot, realTarget)) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 解析后超出引擎仓库范围')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '读取方案产物 schema 文件失败')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 不是有效 JSON')
    }
    if (!isPlainObject(parsed) || parsed.type !== 'object' || !isPlainObject(parsed.properties)) {
      throw new ProposalError('PROPOSAL_SCHEMA_UNAVAILABLE', '方案产物 schema 结构不受支持')
    }
    return { schema: parsed, sha256: createHash('sha256').update(raw).digest('hex') }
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
        throw new ProposalError('PROPOSAL_BLOCKED', `无法生成方案：${reasons.join('；')}`, cause.retryable, {
          blockingReasons: reasons,
          researchCode: cause.code,
          networkUsed: false,
        })
      }
      throw cause
    }
  }

  private async getCapabilitiesSnapshot(): Promise<PipelineCapabilitySnapshot> {
    try {
      const result = await this.pipeline.getCapabilities({ refresh: true })
      return result.snapshot
    } catch {
      throw new ProposalError('PROPOSAL_BLOCKED', '无法获取 OpenMontage 能力预检结果，不能生成真实可用方案')
    }
  }

  private buildDocuments(input: {
    project: VideoProjectRecord
    loaded: { manifest: JsonObject; view: PipelineManifestView }
    schemas: { packet: LoadedSchema; decisionLog: LoadedSchema }
    brief: JsonObject
    researchArtifact: VideoArtifactRecord
    capabilities: PipelineCapabilitySnapshot
    revision: number
    inputHash: string
    generationMode: string
  }): {
    packet: JsonObject
    decisionLog: JsonObject
    costModel: CostModel
    rendererAvailability: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean }
    dualRuntime: boolean
    runtimeRecommended: RenderRuntime
    unknownPriceCount: number
  } {
    const { project, loaded, brief, capabilities, revision, inputHash } = input
    const renderers = {
      remotion: capabilities.renderers.remotion,
      hyperframes: capabilities.renderers.hyperframes,
      ffmpeg: capabilities.renderers.ffmpeg,
    }
    const runtimeDecision = selectRuntime(renderers)
    const dualRuntime = renderers.remotion && renderers.hyperframes
    const availableRuntimes = RUNTIMES.filter((runtime) => renderers[runtime])
    const topic = typeof project.settings.topic === 'string' && project.settings.topic.trim()
      ? project.settings.topic.trim()
      : project.title
    const duration = typeof project.settings.durationSec === 'number' && project.settings.durationSec > 0
      ? project.settings.durationSec
      : 30
    const playbook = loaded.view.compatiblePlaybooks[0] ?? 'clean-professional'
    const planStages = loaded.view.stages.slice(loaded.view.stages.findIndex((stage) => stage.name === STAGE_KEY) + 1)
    const evidence = collectGroundingCandidates(brief)
    const concepts = buildConceptOptions(topic, duration, playbook, evidence)
    const selectedConcept = concepts[0]
    const costLines: CostModelItem[] = []
    const unknownItems: UnknownCostItem[] = []
    const planStagesOut: JsonObject[] = []
    const providerRankings: Record<string, JsonObject[]> = { video: [], image: [], tts: [], music: [] }
    const providerDecisions: JsonObject[] = []

    for (const stage of planStages) {
      const toolNames = uniqueStrings([
        ...stage.toolsAvailable,
        ...(stage.toolsAvailable.length > 0 ? [] : [...stage.requiredTools, ...stage.optionalTools]),
      ])
      const toolsOut: JsonObject[] = []
      const unavailableTools: string[] = []
      for (const toolName of toolNames) {
        const status = capabilities.tools[toolName]
        const available = Boolean(status?.available)
        if (!available) unavailableTools.push(toolName)
        const provider = typeof status?.provider === 'string' && status.provider ? status.provider : toolName
        const quotes = normalizeQuotes(this.pricing.quote({
          project,
          stageKey: stage.name,
          toolName,
          available,
          provider: status?.provider ?? null,
        }), toolName)
        const knownUsdValues: number[] = []
        let costKnown = false
        for (const quote of quotes) {
          const item = toCostItem(stage.name, toolName, provider, quote, unknownItems, costLines)
          if (item) {
            costKnown = true
            knownUsdValues.push(item.estimatedUsd)
          }
        }
        const toolEntry: JsonObject = {
          tool_name: toolName,
          role: describeToolRole(toolName, stage.name),
          provider,
          available,
          why_this_provider: available
            ? `能力预检显示 ${toolName} 可用（provider: ${provider}）`
            : `${toolName} 当前不可用，已列出降级或阻塞说明，不会伪造可用状态`,
        }
        if (costKnown && knownUsdValues.length > 0) {
          toolEntry.estimated_cost_usd = round6(knownUsdValues.reduce((sum, value) => sum + value, 0))
        }
        toolsOut.push(toolEntry)
        providerDecisions.push(buildProviderDecision(providerDecisions.length + 1, stage.name, toolName, available, provider))
        addProviderRanking(providerRankings, toolName, provider, available)
      }
      planStagesOut.push({
        stage: stage.name,
        tools: toolsOut,
        approach: stage.toolsAvailable.length > 0 || toolNames.length > 0
          ? `按 manifest 阶段 ${stage.name} 执行：${stage.skill ? `技能 ${stage.skill}，` : ''}使用能力预检确认状态后的工具组合，并在执行前再次校验可用性与预算。`
          : `阶段 ${stage.name} 不依赖外部生成工具，按 manifest 流程与检查点要求执行。`,
        fallback_if_unavailable: unavailableTools.length > 0
          ? `若 ${unavailableTools.join('、')} 不可用，执行前将阻塞该阶段并要求审批降级路径，不虚构产物。`
          : '当前所需工具均可用；若执行前预检发现不可用，将阻塞阶段并记录降级决策。',
      })
    }
    if (planStagesOut.length === 0) {
      planStagesOut.push({
        stage: 'compose',
        tools: [],
        approach: '流水线未声明方案之后的阶段，按本地渲染与人工检查完成。',
        fallback_if_unavailable: '若本地渲染不可用，将阻塞并记录替代路径。',
      })
    }
    const pricedItems = costLines
    const totalEstimatedUsd = round6(pricedItems.reduce((sum, item) => sum + item.estimatedUsd, 0))
    const budget = parseBudget(project.settings.budget)
    const totalKnownMinorByCurrency: Record<string, number> = {}
    for (const item of pricedItems) {
      totalKnownMinorByCurrency[item.currency] = (totalKnownMinorByCurrency[item.currency] ?? 0) + item.estimatedMinor
    }
    const budgetComparable = computeBudgetComparable(budget, pricedItems)
    const budgetVerdict = computeBudgetVerdict(budget, pricedItems, budgetComparable)
    const costModel: CostModel = {
      currency: budget?.currency ?? pricedItems[0]?.currency ?? 'USD',
      totalKnownMinorByCurrency,
      totalEstimatedUsd,
      complete: unknownItems.length === 0,
      unknownItems,
      pricedItems,
      budget: budget ? { currency: budget.currency, capMinor: budget.capMinor } : null,
      budgetComparable,
      note: '未知价格不会按 0 计入总额；它们已单独标记，必须在批准前核验，并在执行付费调用前再次报价与预留。',
    }
    const runtimeOptions: JsonObject[] = RUNTIMES.map((runtime) => {
      const available = renderers[runtime]
      const score = runtime === runtimeDecision.selected ? 0.88 : runtime === 'remotion' ? 0.8 : runtime === 'hyperframes' ? 0.82 : 0.45
      return {
        option_id: runtime,
        label: runtimeLabel(runtime),
        score: available ? score : 0,
        reason: available
          ? runtimeReason(runtime, available)
          : 'runtime not available on this machine（本机能力预检不可用）',
        ...(!available ? { rejected_because: '本机能力预检显示该运行时不可用' } : {}),
      }
    })
    const rejectedRuntimes = RUNTIMES.filter((runtime) => !renderers[runtime])
    void rejectedRuntimes
    const decisionLog: JsonObject = {
      version: '1.0',
      project_id: project.id,
      decisions: [
        decisionEntry('pipeline_selection', '选择项目流水线', [{
          option_id: project.pipeline,
          label: `流水线 ${project.pipeline}`,
          score: 1,
          reason: '项目已锁定该流水线 manifest，方案阶段按其阶段与工具约束生成',
        }], project.pipeline, `遵循已安装流水线 ${project.pipeline} 的阶段依赖与审核检查点`),
        decisionEntry('concept_selection', '选择首选创意概念', concepts.map((concept, index) => ({
          option_id: concept.id as string,
          label: concept.title as string,
          score: index === 0 ? 0.9 : 0.78 - index * 0.04,
          reason: concept.why_this_works as string,
        })), selectedConcept.id as string, `选择 ${selectedConcept.id}：结构、钩子、受众与证据引用更贴合当前授权研究简报`),
        decisionEntry('renderer_family_selection', '选择创意语法 renderer_family', [{
          option_id: 'explainer-data',
          label: '数据解释型创意语法',
          score: 0.85,
          reason: '基于研究简报中的数据点与问题组织信息，不绑定特定技术引擎',
        }, {
          option_id: 'explainer-teacher',
          label: '教师讲解型创意语法',
          score: 0.65,
          reason: '适合循序讲解，但数据可视化冲击力较弱',
        }], 'explainer-data', 'renderer_family 与 render_runtime 正交；按研究证据选择数据解释型语法'),
        decisionEntry(
          'render_runtime_selection',
          '选择技术渲染运行时 render_runtime',
          runtimeOptions,
          runtimeDecision.selected,
          dualRuntime
            ? `本机 Remotion 与 HyperFrames 同时可用，推荐 ${runtimeDecision.selected}；按上游契约暂不把 render_runtime 写入待审批 production_plan，等待用户显式批准`
            : `仅 ${availableRuntimes.join('、')} 可用，按能力预检选择 ${runtimeDecision.selected}`,
        ),
        decisionEntry('composition_mode', '选择构图模式 composition_mode', [{
          option_id: 'atelier',
          label: '项目专属手工构图（atelier）',
          score: 0.88,
          reason: '默认主角作品采用项目本地手工构图，形成独立视觉语言',
        }, {
          option_id: 'templated',
          label: '模板化组件拼接（templated）',
          score: 0.55,
          reason: '交付更快但复用模板，视觉区分度较低',
        }], 'atelier', '默认选择 atelier，同时记录 templated 选项与取舍'),
        decisionEntry('playbook_selection', '选择风格 playbook', [{
          option_id: playbook,
          label: playbook,
          score: 0.9,
          reason: '取自流水线兼容 playbook 列表或默认本地解释风格',
        }], playbook, `采用 ${playbook} 作为视觉与节奏规范`),
        ...providerDecisions,
        decisionEntry('budget_tradeoff', '预算与质量取舍', [{
          option_id: 'approve_planned_path',
          label: '按当前计划批准并预留已确认成本',
          score: budgetVerdict === 'over_budget' ? 0.45 : 0.82,
          reason: `已知成本 $${totalEstimatedUsd}，预算结论 ${budgetVerdict}；未知价格项 ${unknownItems.length} 个，不按 $0 处理`,
        }, {
          option_id: 'switch_to_free_fallback',
          label: '切换到全本地免费降级路径',
          score: budgetVerdict === 'over_budget' ? 0.78 : 0.55,
          reason: '仅使用免费本地渲染与静态图表，避免付费调用但表现力较低',
        }], 'approve_planned_path', `当前预算结论 ${budgetVerdict}，所有已知成本逐项列出，未知价格单列待确认`),
        decisionEntry('music_source', '选择音乐来源', [{
          option_id: 'none',
          label: '不使用背景音乐',
          score: 0.72,
          reason: '避免未报价音乐调用与版权不确定性，突出旁白节奏',
        }, {
          option_id: 'ai_generated',
          label: '使用音乐生成工具',
          score: capabilities.tools.music_gen?.available ? 0.58 : 0.1,
          reason: capabilities.tools.music_gen?.available
            ? 'music_gen 可用，但价格未明确时不自动发起付费生成'
            : 'music_gen 当前不可用',
        }], 'none', '明确不使用背景音乐，避免未确认的付费与授权风险'),
        decisionEntry('voice_selection', '选择配音来源', [{
          option_id: 'tts_selector',
          label: '通过 tts_selector 选择配音',
          score: capabilities.tools.tts_selector?.available ? 0.86 : 0.2,
          reason: capabilities.tools.tts_selector?.available
            ? 'tts_selector 在预检中可用；具体音色与价格在资产阶段确认'
            : 'tts_selector 当前不可用，资产阶段将阻塞或需要降级审批',
        }, {
          option_id: 'fallback',
          label: '无配音降级方案',
          score: 0.45,
          reason: '仅用于无法使用 TTS 时的阻塞降级说明，不自动替代主方案',
        }], capabilities.tools.tts_selector?.available ? 'tts_selector' : 'fallback', '配音选择与成本在方案中明确记录，未知价格不按 $0 处理'),
        decisionEntry('motion_commitment', '动态程度承诺', [{
          option_id: 'motion_led',
          label: '动态图形与关键帧动画',
          score: 0.8,
          reason: '解释型视频以动态图形辅助理解研究证据',
        }, {
          option_id: 'static_led',
          label: '静态图文为主',
          score: 0.45,
          reason: '成本更低但观看节奏与信息密度较低',
        }], 'motion_led', '选择适度动态图形，兼顾信息清晰度与本地渲染能力'),
        decisionEntry('approval_policy', '方案审批策略', [{
          option_id: 'require_explicit_approval',
          label: '必须由用户显式批准方案',
          score: 1,
          reason: '未批准前不得进入付费资产或后续生产阶段',
        }], 'require_explicit_approval', '方案阶段是强制人工审批闸门，拒绝后不得继续下游阶段'),
      ],
    }
    const packet: JsonObject = {
      version: '1.0',
      concept_options: concepts,
      selected_concept: {
        concept_id: selectedConcept.id,
        rationale: `在 ${concepts.length} 个可区分概念中选择 ${selectedConcept.id}：${selectedConcept.why_this_works}`,
        modifications: [],
      },
      production_plan: {
        pipeline: project.pipeline,
        playbook,
        stages: planStagesOut,
        quality_tradeoffs: [
          {
            tradeoff: '付费生成工具的供应商价格未在本地配置中给出',
            recommendation: '保持待审批；未知价格逐项标记，批准前确认，绝不当作 $0',
            quality_impact: '确认后可获得更丰富的素材质量，但未确认前不产生付费调用',
          },
          {
            tradeoff: 'atelier 手工构图 vs templated 模板拼接',
            recommendation: '默认 atelier 并保留 templated 备选记录',
            quality_impact: 'atelier 视觉一致性更高，templated 交付更快',
          },
        ],
        alternative_paths: [
          {
            description: '当前推荐路径：按能力预检使用可用工具，已知成本逐项列出',
            total_cost_usd: totalEstimatedUsd,
            quality_level: 'standard',
            what_changes: '保留当前生产计划；未知价格项需在批准前人工确认',
          },
          {
            description: '全本地免费降级路径：仅使用本地渲染与静态图表，不调用付费生成工具',
            total_cost_usd: 0,
            quality_level: 'free',
            what_changes: '关闭未报价的付费工具；如必需工具不可用则阻塞该阶段',
          },
        ],
        delivery_promise: {
          promise_type: 'data_explainer',
          motion_required: true,
          source_required: false,
          tone_mode: '清晰、可信、节奏明快',
          quality_floor: 'presentable',
          approved_fallback: null,
        },
        renderer_family: 'explainer-data',
        ...(dualRuntime ? {} : { render_runtime: runtimeDecision.selected }),
        composition_mode: 'atelier',
        art_direction: '以暖米色纸感底色、深墨文字与朱砂强调色构建统一视觉；用细线图标、数字卡片与节奏化转场形成本项目专属视觉语言。',
        taste_profile: {
          design_read: `围绕「${topic}」保持克制而清晰的信息图语气，强调证据与节奏。`,
          visual_variance: 5,
          motion_intensity: 6,
          information_density: 6,
          palette_discipline: '暖米色底、深墨文字、朱砂强调色，限制在三种主色内',
          layout_variation: '数据卡、对照栏与步骤流交替出现以避免同质化',
          reference_strategy: '仅参考授权研究简报中的证据与角度，不复刻未授权素材',
          anti_patterns: ['不要在未报价时虚构供应商价格', '不要使用未授权素材或模板截图'],
          quality_gates: ['每屏至少一个视觉焦点', '关键数字必须来自研究简报证据'],
        },
        music_source: {
          source_type: 'none',
          mood_direction: '不使用背景音乐，突出旁白与关键信息停顿',
          estimated_cost_usd: 0,
        },
        voice_selection: {
          provider: 'tts_selector',
          voice_id: 'pending-selection-after-approval',
          rationale: '配音通过工作台既有 TTS 选择器在资产阶段确认；待审批前不选择具体付费音色',
          delivery_style: '清晰、稳定、重点句适度放慢',
          pacing_policy: '按句切分并保留自然停顿',
          sample_approval_required: false,
        },
        decision_log_ref: `artifacts/${DECISION_ARTIFACT_TYPE}.r${revision}.json`,
        provider_rankings: providerRankings,
      },
      cost_estimate: {
        total_estimated_usd: totalEstimatedUsd,
        line_items: pricedItems.map((item) => ({
          tool: item.tool,
          operation: item.operation,
          ...(item.quantity !== null ? { quantity: item.quantity } : {}),
          estimated_usd: item.estimatedUsd,
          notes: [item.priceStatus === 'free' ? '本地/免费' : `已知价格 ${item.currency} ${item.estimatedMinor} 最小货币单位`, item.note]
            .filter(Boolean).join('；'),
        })),
        ...(budget && budgetComparable ? { budget_cap_usd: round6(budget.capMinor / 100) } : {}),
        budget_verdict: budgetVerdict,
        savings_options: [
          '优先使用本地渲染与静态图表，避免未确认价格的付费调用',
          '将未知价格工具延后到供应商价格确认与预算预留之后再执行',
        ],
      },
      approval: { status: 'pending' },
      metadata: {
        generationMode: input.generationMode,
        networkUsed: false,
        paidCalls: false,
        researchArtifactId: input.researchArtifact.id,
        researchArtifactRevision: input.researchArtifact.artifactRevision,
        researchSha256: input.researchArtifact.sha256,
        inputHash,
        runtimeRecommended: runtimeDecision.selected,
        dualRuntime,
        unknownPriceCount: unknownItems.length,
        cost_model: costModel,
      },
    }
    return {
      packet,
      decisionLog,
      costModel,
      rendererAvailability: renderers,
      dualRuntime,
      runtimeRecommended: runtimeDecision.selected,
      unknownPriceCount: unknownItems.length,
    }
  }

  private validateDocuments(
    project: VideoProjectRecord,
    packet: JsonObject,
    decisionLog: JsonObject,
    context: {
      schemas: { packet: LoadedSchema; decisionLog: LoadedSchema }
      brief: JsonObject
      capabilities: PipelineCapabilitySnapshot
      expectedApprovalStatus: 'pending'
    },
  ): void {
    const packetErrors = validateAgainstSchema(context.schemas.packet.schema, packet, context.schemas.packet.schema, '$')
    if (packetErrors.length > 0) {
      throw new ProposalError('PROPOSAL_SCHEMA_INVALID', `proposal_packet 未通过 schema 校验：${packetErrors.slice(0, 3).join('；')}`, false, {
        errors: packetErrors.slice(0, 20),
      })
    }
    const decisionErrors = validateAgainstSchema(context.schemas.decisionLog.schema, decisionLog, context.schemas.decisionLog.schema, '$')
    if (decisionErrors.length > 0) {
      throw new ProposalError('PROPOSAL_SCHEMA_INVALID', `decision_log 未通过 schema 校验：${decisionErrors.slice(0, 3).join('；')}`, false, {
        errors: decisionErrors.slice(0, 20),
      })
    }
    const concepts = Array.isArray(packet.concept_options) ? packet.concept_options : []
    if (concepts.length < MIN_CONCEPTS) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `至少需要 ${MIN_CONCEPTS} 个可区分的创意概念`)
    }
    const evidence = collectGroundingCandidates(context.brief)
    const evidenceTexts = collectEvidenceTexts(context.brief)
    const seenConceptIds = new Set<string>()
    const normalizedConcepts: Array<Record<string, string>> = []
    concepts.forEach((rawConcept, index) => {
      const concept = rawConcept as JsonObject
      const id = String(concept.id ?? '')
      if (seenConceptIds.has(id)) {
        throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `概念 ID 重复：${id}`)
      }
      seenConceptIds.add(id)
      const grounded = Array.isArray(concept.grounded_in) ? concept.grounded_in : []
      if (grounded.length === 0) {
        throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `第 ${index + 1} 个概念缺少 research_brief 证据引用`, false, {
          path: `$.concept_options[${index}].grounded_in`,
        })
      }
      for (const entry of grounded) {
        if (typeof entry !== 'string' || !groundedInEvidence(entry, evidenceTexts)) {
          throw new ProposalError('PROPOSAL_CITATION_MISSING', `第 ${index + 1} 个概念引用了研究简报中不存在的证据`, false, {
            path: `$.concept_options[${index}].grounded_in`,
          })
        }
      }
      normalizedConcepts.push({
        id,
        title: String(concept.title ?? '').trim(),
        hook: String(concept.hook ?? '').trim(),
        structure: String(concept.narrative_structure ?? '').trim(),
        audience: String(concept.target_audience ?? '').trim(),
        visual: String(concept.visual_approach ?? '').trim(),
        grounded: [...grounded].sort().join('|'),
      })
    })
    for (let i = 0; i < normalizedConcepts.length; i += 1) {
      for (let j = i + 1; j < normalizedConcepts.length; j += 1) {
        const a = normalizedConcepts[i]
        const b = normalizedConcepts[j]
        const differences = [
          a.title !== b.title,
          a.hook !== b.hook,
          a.structure !== b.structure,
          a.audience !== b.audience,
          a.visual !== b.visual,
          a.grounded !== b.grounded,
        ].filter(Boolean).length
        if (differences < 2) {
          throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `概念 ${a.id} 与 ${b.id} 不够可区分，需要不同的结构、钩子、受众或证据依据`)
        }
      }
    }
    const selected = packet.selected_concept as JsonObject
    if (!seenConceptIds.has(String(selected?.concept_id ?? ''))) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'selected_concept 必须引用有效的 concept_id')
    }
    const approval = packet.approval as JsonObject
    if (!approval || approval.status !== context.expectedApprovalStatus) {
      throw new ProposalError('PROPOSAL_APPROVAL_INVALID', '新生成或修订的方案必须保持待审批状态')
    }
    const plan = packet.production_plan as JsonObject
    if (String(plan.pipeline ?? '') !== project.pipeline) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'production_plan.pipeline 必须与项目流水线一致')
    }
    const stages = Array.isArray(plan.stages) ? plan.stages : []
    if (stages.length === 0) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'production_plan.stages 不能为空')
    }
    for (const rawStage of stages) {
      const stage = rawStage as JsonObject
      const tools = Array.isArray(stage.tools) ? stage.tools : []
      for (const rawTool of tools) {
        const tool = rawTool as JsonObject
        const toolName = String(tool.tool_name ?? '')
        const status = context.capabilities.tools[toolName]
        const expectedAvailable = Boolean(status?.available)
        if (tool.available !== expectedAvailable) {
          throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `工具 ${toolName} 的 available 与实际能力预检不一致`, false, {
            tool: toolName,
            expectedAvailable,
          })
        }
      }
    }
    const renderers = context.capabilities.renderers
    const runtimeDecision = findRuntimeDecision(decisionLog)
    const dual = renderers.remotion && renderers.hyperframes
    if (!runtimeDecision) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'decision_log 缺少 render_runtime_selection 决策')
    }
    const availableRuntimes = RUNTIMES.filter((runtime) => renderers[runtime])
    if (availableRuntimes.length === 0) {
      throw new ProposalError('PROPOSAL_BLOCKED', '本机没有可用的渲染运行时，无法生成可执行方案')
    }
    for (const runtime of availableRuntimes) {
      if (!decisionHasOption(runtimeDecision, runtime)) {
        throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `decision_log 的运行时选项缺少可用运行时 ${runtime}`)
      }
    }
    if (dual) {
      if (plan.render_runtime !== undefined) {
        throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', 'Remotion 与 HyperFrames 同时可用时，待审批方案不得提前写入 render_runtime')
      }
    } else {
      const primary = resolveSingleRuntime(renderers)
      if (plan.render_runtime !== primary) {
        throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `仅 ${primary} 可用时 production_plan.render_runtime 必须为 ${primary}`)
      }
      if (runtimeDecision.selected !== primary) {
        throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `decision_log 运行时选择必须为唯一可用运行时 ${primary}`)
      }
    }
    const costEstimate = packet.cost_estimate as JsonObject
    const lineItems = Array.isArray(costEstimate.line_items) ? costEstimate.line_items : []
    const sum = round6(lineItems.reduce((acc, raw) => acc + Number((raw as JsonObject).estimated_usd ?? 0), 0))
    const total = Number(costEstimate.total_estimated_usd ?? 0)
    if (Math.abs(sum - total) > 0.000001) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `cost_estimate.total_estimated_usd (${total}) 与逐项成本合计 (${sum}) 不一致`)
    }
    const budget = parseBudget(project.settings.budget)
    if (!budget && costEstimate.budget_verdict !== 'no_budget_set') {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', '未设置项目预算时 budget_verdict 必须为 no_budget_set')
    }
    if (budget && costEstimate.budget_verdict === 'no_budget_set') {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', '项目已设置预算时 budget_verdict 不能为 no_budget_set')
    }
    validateDecisionLogContract(project, packet, decisionLog, renderers)
  }

  private persistGenerated(input: {
    project: VideoProjectRecord
    written: WrittenPair
    metadataBase: JsonObject
    packetMetadata: JsonObject
    decisionMetadata: JsonObject
    eventType: string
    eventPayload: JsonObject
  }): { packet: VideoArtifactRecord; decision: VideoArtifactRecord } {
    return this.repo.runInTransaction(() => {
      const previousStage = this.repo.getStage(input.project.id, STAGE_KEY, this.latestStageRevision(input.project.id, STAGE_KEY))
      const stageRevision = previousStage?.stageRevision ?? 1
      this.repo.ensureStage(input.project.id, STAGE_KEY, stageRevision)
      this.releaseProposalReservations(input.project.id)
      const packet = this.repo.createArtifact({
        projectId: input.project.id,
        stageKey: STAGE_KEY,
        type: PACKET_ARTIFACT_TYPE,
        artifactRevision: input.written.revision,
        relativePath: input.written.packet.relativePath,
        sha256: input.written.packet.sha256,
        mime: 'application/json',
        sizeBytes: input.written.packet.sizeBytes,
        metadata: input.packetMetadata,
      })
      const decision = this.repo.createArtifact({
        projectId: input.project.id,
        stageKey: STAGE_KEY,
        type: DECISION_ARTIFACT_TYPE,
        artifactRevision: input.written.revision,
        relativePath: input.written.decision.relativePath,
        sha256: input.written.decision.sha256,
        mime: 'application/json',
        sizeBytes: input.written.decision.sizeBytes,
        metadata: input.decisionMetadata,
      })
      this.repo.transitionStage({
        projectId: input.project.id,
        stageKey: STAGE_KEY,
        stageRevision,
        status: 'awaiting_approval',
        checkpointRef: input.written.packet.relativePath,
        checkpointHash: String(input.metadataBase.bundleHash ?? ''),
        errorCode: null,
      })
      const latestProject = this.requireProject(input.project.id)
      const updated = this.repo.updateProject(input.project.id, latestProject.revision, {
        status: 'awaiting_approval',
        currentStage: STAGE_KEY,
      })
      this.repo.appendEvent({
        projectId: input.project.id,
        eventType: input.eventType,
        payload: {
          artifactId: packet.id,
          decisionArtifactId: decision.id,
          revision: updated.revision,
          ...input.eventPayload,
        },
      })
      return { packet, decision }
    })
  }

  private latestStage(projectId: string, stageKey: string): VideoStageRecord | null {
    const stages = this.repo.listStages(projectId).filter((stage) => stage.stageKey === stageKey)
    stages.sort((a, b) => b.stageRevision - a.stageRevision)
    return stages[0] ?? null
  }

  private latestStageRevision(projectId: string, stageKey: string): number {
    return this.latestStage(projectId, stageKey)?.stageRevision ?? 1
  }

  private nextProposalRevision(projectId: string): number {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY })
    let max = 0
    for (const artifact of artifacts) {
      if (artifact.type === PACKET_ARTIFACT_TYPE || artifact.type === DECISION_ARTIFACT_TYPE) {
        max = Math.max(max, artifact.artifactRevision)
      }
    }
    return max + 1
  }

  private async nextRevisionAfterCheck(projectId: string, currentRevision: number): Promise<number> {
    const next = this.nextProposalRevision(projectId)
    return Math.max(next, currentRevision + 1)
  }

  private latestResearchArtifact(projectId: string): VideoArtifactRecord | null {
    const artifacts = this.repo.listArtifacts(projectId, { type: 'research_brief' })
    if (artifacts.length === 0) return null
    return artifacts.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
  }

  private findArtifactPair(projectId: string, artifactId?: string): { packet: VideoArtifactRecord; decision: VideoArtifactRecord } | null {
    const all = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY })
    const packets = all.filter((item) => item.type === PACKET_ARTIFACT_TYPE)
    const decisions = all.filter((item) => item.type === DECISION_ARTIFACT_TYPE)
    let revision: number | null = null
    if (artifactId) {
      const target = all.find((item) => item.id === artifactId)
      if (!target) return null
      revision = target.artifactRevision
    } else {
      if (packets.length === 0) return null
      revision = packets.reduce((max, item) => Math.max(max, item.artifactRevision), 0)
    }
    const packet = packets.find((item) => item.artifactRevision === revision) ?? null
    const decision = decisions.find((item) => item.artifactRevision === revision) ?? null
    if (!packet || !decision) return null
    return { packet, decision }
  }

  private async readJsonArtifact(project: VideoProjectRecord, artifact: VideoArtifactRecord): Promise<JsonObject> {
    const projectDir = await this.prepareProjectDir(project.id)
    const segments = artifact.relativePath.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物路径不安全')
    }
    const target = resolve(projectDir.projectRoot, ...segments)
    if (!isPathInside(projectDir.projectRoot, target)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物路径超出项目目录')
    }
    if (!existsSync(target)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件不存在')
    }
    let stat: ReturnType<typeof lstatSync>
    try {
      stat = lstatSync(target)
    } catch {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '无法读取方案产物文件')
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物必须是普通文件')
    }
    if (stat.size > MAX_ARTIFACT_BYTES) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件超过大小上限')
    }
    let raw: Buffer
    try {
      raw = readFileSync(target)
    } catch {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '读取方案产物文件失败')
    }
    const digest = createHash('sha256').update(raw).digest('hex')
    if (digest !== artifact.sha256.toLowerCase()) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件哈希与记录不一致')
    }
    if (artifact.sizeBytes > 0 && stat.size !== artifact.sizeBytes) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件大小与记录不一致')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件不是有效 JSON')
    }
    if (!isPlainObject(parsed)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件结构无效')
    }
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
          throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', redactBridgeText(cause.message))
        }
        throw new ProposalError('PROPOSAL_WORKSPACE_UNAVAILABLE', redactBridgeText(cause.message), cause.retryable)
      }
      throw new ProposalError('PROPOSAL_WORKSPACE_UNAVAILABLE', redactBridgeText(cause instanceof Error ? cause.message : String(cause)))
    }
    const projectRoot = realpathSync(projectDir)
    const artifactsDir = resolve(projectRoot, 'artifacts')
    if (!isPathInside(projectRoot, artifactsDir)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', '方案产物目录不在项目目录内')
    }
    try {
      if (existsSync(artifactsDir)) {
        const stat = lstatSync(artifactsDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
          throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录不安全')
        }
      } else {
        mkdirSync(artifactsDir, { recursive: true })
      }
    } catch (cause) {
      if (cause instanceof ProposalError) throw cause
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', `无法准备方案产物目录：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const artifactsReal = realpathSync(artifactsDir)
    if (!isPathInside(projectRoot, artifactsReal)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', '项目 artifacts 目录解析后超出项目目录')
    }
    return { projectRoot, artifactsReal }
  }

  private writePairFiles(projectDir: ProjectDirInfo, revision: number, packet: JsonObject, decisionLog: JsonObject): WrittenPair {
    let chosenRevision = revision
    let packetRelative = `artifacts/${PACKET_ARTIFACT_TYPE}.r${chosenRevision}.json`
    let decisionRelative = `artifacts/${DECISION_ARTIFACT_TYPE}.r${chosenRevision}.json`
    let packetTarget = resolve(projectDir.artifactsReal, `${PACKET_ARTIFACT_TYPE}.r${chosenRevision}.json`)
    let decisionTarget = resolve(projectDir.artifactsReal, `${DECISION_ARTIFACT_TYPE}.r${chosenRevision}.json`)
    while ((existsSync(packetTarget) || existsSync(decisionTarget)) && chosenRevision < revision + 1000) {
      chosenRevision += 1
      packetRelative = `artifacts/${PACKET_ARTIFACT_TYPE}.r${chosenRevision}.json`
      decisionRelative = `artifacts/${DECISION_ARTIFACT_TYPE}.r${chosenRevision}.json`
      packetTarget = resolve(projectDir.artifactsReal, `${PACKET_ARTIFACT_TYPE}.r${chosenRevision}.json`)
      decisionTarget = resolve(projectDir.artifactsReal, `${DECISION_ARTIFACT_TYPE}.r${chosenRevision}.json`)
    }
    if (existsSync(packetTarget) || existsSync(decisionTarget)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', '方案产物目标文件已存在')
    }
    if (!isPathInside(projectDir.artifactsReal, packetTarget) || !isPathInside(projectDir.artifactsReal, decisionTarget)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', '方案产物路径超出项目 artifacts 目录')
    }
    const packetContent = `${JSON.stringify(packet, null, 2)}\n`
    const decisionContent = `${JSON.stringify(decisionLog, null, 2)}\n`
    const packetTemp = resolve(projectDir.artifactsReal, `.proposal-${randomUUID()}.tmp`)
    const decisionTemp = resolve(projectDir.artifactsReal, `.decision-${randomUUID()}.tmp`)
    try {
      writeFileSync(packetTemp, packetContent, { encoding: 'utf8', flag: 'wx' })
      writeFileSync(decisionTemp, decisionContent, { encoding: 'utf8', flag: 'wx' })
      renameSync(packetTemp, packetTarget)
      renameSync(decisionTemp, decisionTarget)
    } catch (cause) {
      try { rmSync(packetTemp, { force: true }) } catch { /* best effort */ }
      try { rmSync(decisionTemp, { force: true }) } catch { /* best effort */ }
      try { rmSync(packetTarget, { force: true }) } catch { /* best effort */ }
      try { rmSync(decisionTarget, { force: true }) } catch { /* best effort */ }
      throw new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', `写入方案产物失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    return {
      revision: chosenRevision,
      packet: {
        relativePath: packetRelative,
        content: packetContent,
        sha256: createHash('sha256').update(packetContent, 'utf8').digest('hex'),
        sizeBytes: Buffer.byteLength(packetContent, 'utf8'),
        targetPath: packetTarget,
      },
      decision: {
        relativePath: decisionRelative,
        content: decisionContent,
        sha256: createHash('sha256').update(decisionContent, 'utf8').digest('hex'),
        sizeBytes: Buffer.byteLength(decisionContent, 'utf8'),
        targetPath: decisionTarget,
      },
    }
  }

  private removeFiles(written: WrittenPair): void {
    try { rmSync(written.packet.targetPath, { force: true }) } catch { /* best effort */ }
    try { rmSync(written.decision.targetPath, { force: true }) } catch { /* best effort */ }
  }

  private mapWriteError(cause: unknown): unknown {
    if (cause instanceof ProposalError) return cause
    const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
    return new ProposalError('PROPOSAL_ARTIFACT_WRITE_FAILED', `保存方案产物失败：${message}`)
  }

  private releaseProposalReservations(projectId: string): void {
    for (const cost of this.repo.listCosts(projectId)) {
      if (cost.status === 'reserved' && cost.operationId.startsWith('proposal:')) {
        this.repo.settleCost(cost.operationId, { status: 'released' })
      }
    }
  }

  private readApprovedContext(projectId: string): {
    packet: JsonObject
    artifact: VideoArtifactRecord
    decisionArtifact: VideoArtifactRecord
    artifactHash: string
    budgetHash: string
    providerPreferencesHash: string | null
    inputHash: string
    renderRuntime: RenderRuntime
    approval: VideoApprovalRecord | null
  } | null {
    const artifacts = this.repo.listArtifacts(projectId, { stageKey: STAGE_KEY })
    const packets = artifacts.filter((item) => item.type === PACKET_ARTIFACT_TYPE)
    if (packets.length === 0) return null
    const packetRecord = packets.reduce((best, item) => (item.artifactRevision > best.artifactRevision ? item : best))
    const decisionRecord = artifacts.find((item) => item.type === DECISION_ARTIFACT_TYPE && item.artifactRevision === packetRecord.artifactRevision)
    if (!decisionRecord) return null
    let packet: JsonObject
    try {
      packet = this.readArtifactSync(projectId, packetRecord)
    } catch {
      return null
    }
    const approval = packet.approval as JsonObject
    if (!approval || (approval.status !== 'approved' && approval.status !== 'approved_with_changes')) return null
    const metadata = isPlainObject(packet.metadata) ? packet.metadata : {}
    const reviewedArtifactHash = typeof metadata.reviewedArtifactHash === 'string' ? metadata.reviewedArtifactHash : ''
    const renderRuntime = metadata.renderRuntime
    if (!reviewedArtifactHash || !isRuntime(renderRuntime)) return null
    const plan = isPlainObject(packet.production_plan) ? packet.production_plan : {}
    if (plan.render_runtime !== renderRuntime) return null
    const approvals = this.repo.listApprovals(projectId, { stageKey: STAGE_KEY })
    const proposedApproval = approvals.find((item) => item.stageKey === STAGE_KEY) ?? null
    if (!proposedApproval || proposedApproval.decision !== 'approved' || proposedApproval.artifactHash !== reviewedArtifactHash) {
      return null
    }
    if (typeof metadata.budgetHash !== 'string' || proposedApproval.budgetHash !== metadata.budgetHash) {
      return null
    }
    const inputHash = typeof metadata.inputHash === 'string' ? metadata.inputHash : ''
    if (!inputHash) return null
    const providerPreferencesHash = typeof metadata.providerPreferencesHash === 'string'
      ? metadata.providerPreferencesHash
      : null
    return {
      packet,
      artifact: packetRecord,
      decisionArtifact: decisionRecord,
      artifactHash: proposedApproval.artifactHash,
      budgetHash: proposedApproval.budgetHash,
      providerPreferencesHash,
      inputHash,
      renderRuntime,
      approval: proposedApproval,
    }
  }

  private readArtifactSync(projectId: string, artifact: VideoArtifactRecord): JsonObject {
    const projectRootPath = this.workspace.getProjectDir(projectId)
    if (!projectRootPath || !existsSync(projectRootPath)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '项目目录不存在')
    }
    const projectRoot = realpathSync(projectRootPath)
    const segments = artifact.relativePath.split('/')
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物路径不安全')
    }
    const target = resolve(projectRoot, ...segments)
    if (!isPathInside(projectRoot, target) || !existsSync(target)) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件不存在')
    }
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_ARTIFACT_BYTES) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件不安全')
    }
    const raw = readFileSync(target)
    if (createHash('sha256').update(raw).digest('hex') !== artifact.sha256.toLowerCase()) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物文件哈希与记录不一致')
    }
    const parsed = JSON.parse(raw.toString('utf8')) as unknown
    if (!isPlainObject(parsed)) throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案产物结构无效')
    return parsed
  }

  private assertBudgetForReservations(project: VideoProjectRecord, items: CostModelItem[]): void {
    const budget = parseStrictBudget(project.settings.budget)
    const existingCosts = this.repo.listCosts(project.id)
    try {
      assertNoUnreconciledCosts(existingCosts)
    } catch (cause) {
      throw this.mapCostProtectionError(cause)
    }
    if (items.length === 0) return
    const newByCurrency = new Map<string, number>()
    for (const item of items) {
      if (!item.currency || !Number.isSafeInteger(item.estimatedMinor) || item.estimatedMinor <= 0) {
        throw new ProposalError('BUDGET_EXCEEDED', '付费成本项缺少有效的整数最小货币单位价格')
      }
      newByCurrency.set(item.currency, (newByCurrency.get(item.currency) ?? 0) + item.estimatedMinor)
    }
    if (!budget) {
      throw new ProposalError('BUDGET_EXCEEDED', '存在付费成本项但项目未设置预算上限，需先配置预算并重新确认方案')
    }
    try {
      for (const currency of newByCurrency.keys()) {
        if (currency !== budget.currency) {
          throw new ProposalError('BUDGET_EXCEEDED', `成本项币种 ${currency} 与项目预算币种 ${budget.currency} 不一致，无法安全预留`)
        }
      }
      assertBudgetAllowsAdditional(existingCosts, budget, Object.fromEntries(newByCurrency.entries()))
    } catch (cause) {
      throw this.mapCostProtectionError(cause)
    }
  }

  private assertBudgetCommittedNotExceeded(project: VideoProjectRecord): void {
    const budget = parseStrictBudget(project.settings.budget)
    try {
      const costs = this.repo.listCosts(project.id)
      assertNoUnreconciledCosts(costs)
      if (!budget) return
      assertBudgetAllowsAdditional(costs, budget)
    } catch (cause) {
      throw this.mapCostProtectionError(cause)
    }
  }

  private mapCostProtectionError(cause: unknown): unknown {
    if (cause instanceof ProposalError) return cause
    if (cause instanceof CostProtectionError) {
      const code = cause.code === 'COST_RECONCILIATION_REQUIRED'
        ? 'COST_RECONCILIATION_REQUIRED'
        : 'BUDGET_EXCEEDED'
      return new ProposalError(code, cause.message, false, cause.details)
    }
    return cause
  }
}

function normalizeQuotes(quotes: ProposalCostQuote[], toolName: string): ProposalCostQuote[] {
  if (!Array.isArray(quotes) || quotes.length === 0) {
    return [{ operation: `${toolName} 操作`, status: 'unknown', note: '价格解析器未返回报价' }]
  }
  return quotes
}

function toCostItem(
  stage: string,
  tool: string,
  defaultProvider: string,
  quote: ProposalCostQuote,
  unknownItems: UnknownCostItem[],
  costLines: CostModelItem[],
): CostModelItem | null {
  const operation = typeof quote.operation === 'string' && quote.operation.trim() ? quote.operation.trim() : `${tool} 操作`
  const provider = typeof quote.provider === 'string' && quote.provider.trim() ? quote.provider.trim() : defaultProvider
  const quantity = typeof quote.quantity === 'number' && Number.isFinite(quote.quantity) && quote.quantity > 0 ? quote.quantity : null
  const note = typeof quote.note === 'string' && quote.note.trim() ? quote.note.trim() : null
  if (quote.status === 'unknown') {
    unknownItems.push({
      stage,
      tool,
      operation,
      provider,
      priceStatus: 'unknown',
      reason: note ?? '价格未知，未计入总额',
    })
    return null
  }
  const currency = typeof quote.currency === 'string' && quote.currency.trim() ? quote.currency.trim() : 'USD'
  const estimatedMinor = quote.status === 'free' ? 0 : quote.estimatedMinor
  if (quote.status === 'known' && (typeof estimatedMinor !== 'number' || !Number.isInteger(estimatedMinor) || estimatedMinor < 0)) {
    unknownItems.push({
      stage,
      tool,
      operation,
      provider,
      priceStatus: 'unknown',
      reason: '价格缺少合法的整数最小货币单位，未计入总额',
    })
    return null
  }
  const item: CostModelItem = {
    stage,
    tool,
    operation,
    provider,
    currency,
    estimatedMinor: estimatedMinor as number,
    estimatedUsd: round6((estimatedMinor as number) / 100),
    priceStatus: quote.status,
    quantity,
    note,
  }
  costLines.push(item)
  return item
}

function buildProviderDecision(seq: number, stage: string, toolName: string, available: boolean, provider: string): JsonObject {
  return {
    decision_id: `dec-provider-${seq}-${toolName}`,
    stage: 'proposal',
    category: 'provider_selection',
    subject: `${stage} 阶段工具 ${toolName} 的提供方`,
    options_considered: [
      {
        option_id: toolName,
        label: `${toolName}（${provider}）`,
        score: available ? 0.86 : 0.2,
        reason: available ? '能力预检确认可用，按当前提供方配置使用' : '能力预检确认不可用，不能伪造可用状态',
      },
      {
        option_id: 'fallback',
        label: '降级或阻塞处理',
        score: available ? 0.42 : 0.8,
        reason: available ? '保留作执行前不可用时的降级路径' : '工具不可用时在阶段执行前阻塞并要求审批替代路径',
      },
    ],
    selected: available ? toolName : 'fallback',
    reason: available
      ? `${stage} 阶段选用可用工具 ${toolName}，provider 来自能力预检`
      : `${stage} 阶段所需工具 ${toolName} 当前不可用，选择降级/阻塞说明`,
    user_visible: true,
    user_approved: false,
    confidence: 0.8,
  }
}

function addProviderRanking(
  rankings: Record<string, JsonObject[]>,
  toolName: string,
  provider: string,
  available: boolean,
): void {
  const category = toolName.startsWith('video')
    ? 'video'
    : toolName.startsWith('image') || toolName === 'diagram_gen'
      ? 'image'
      : toolName.startsWith('tts')
        ? 'tts'
        : toolName.startsWith('music')
          ? 'music'
          : null
  if (!category) return
  rankings[category].push({
    tool_name: toolName,
    provider,
    weighted_score: available ? 0.85 : 0.1,
    task_fit: available ? 0.85 : 0.1,
    output_quality: available ? 0.8 : 0.1,
    explanation: available ? '能力预检可用，价格状态见 cost_estimate 与未知价格标记' : '当前不可用',
  })
}

function buildConceptOptions(
  topic: string,
  duration: number,
  playbook: string,
  evidence: { dataPoints: string[]; questions: string[]; misconceptions: string[]; gaps: string[]; angles: string[] },
): JsonObject[] {
  const allEvidence = uniqueStrings([
    ...evidence.dataPoints,
    ...evidence.questions,
    ...evidence.misconceptions,
    ...evidence.gaps,
    ...evidence.angles,
  ])
  if (allEvidence.length === 0) {
    throw new ProposalError('PROPOSAL_BLOCKED', '研究简报未提供可用于概念依据的证据文本')
  }
  const dataFallback = evidence.dataPoints[0] ?? evidence.angles[0] ?? allEvidence[0]
  const dataSecond = evidence.dataPoints[1] ?? evidence.angles[1] ?? allEvidence[1] ?? allEvidence[0]
  const hasMyth = evidence.misconceptions.length > 0
  const myth = evidence.misconceptions[0] ?? evidence.questions[0] ?? allEvidence[0]
  const reality = evidence.misconceptions[1] ?? evidence.misconceptions[0]
    ?? evidence.gaps[0] ?? evidence.dataPoints[2] ?? allEvidence[Math.min(2, allEvidence.length - 1)]
  const gap = evidence.gaps[0] ?? evidence.questions[0] ?? allEvidence[Math.min(1, allEvidence.length - 1)]
  const question = evidence.questions[0] ?? evidence.gaps[0] ?? allEvidence[Math.min(2, allEvidence.length - 1)]
  const questionSecond = evidence.questions[1] ?? evidence.dataPoints[2] ?? dataFallback
  const angle = evidence.angles[0] ?? dataFallback
  const concepts: JsonObject[] = [
    {
      id: 'concept-data-narrative',
      title: `数据叙事：用可验证数字讲清「${topic}」`,
      hook: `先用一条关键数据开场：${truncateText(dataFallback, 90)}`,
      narrative_structure: 'data_narrative',
      visual_approach: '以数据卡片、数字递增动画与简洁折线图逐步展开证据，关键结论用高对比字幕停留',
      suggested_playbook: playbook,
      target_audience: '关注结果与可验证证据的实践者',
      target_platform: 'generic',
      target_duration_seconds: duration,
      key_points: [truncateText(dataFallback, 100), truncateText(dataSecond, 100), truncateText(angle, 100)],
      core_message: `用研究简报中的可验证数据解释「${topic}」的关键变化`,
      cta: '收藏关键数据并在自己的场景中验证',
      tone: '理性、清晰、节奏明快',
      grounded_in: uniqueStrings([dataFallback, dataSecond]),
      why_this_works: '以真实研究数据点作为开场钩子与核心论据，信息密度高且便于核验',
    },
    {
      id: hasMyth ? 'concept-myth-busting' : 'concept-comparison',
      title: hasMyth ? `误区拆解：关于「${topic}」的认知反转` : `对比观察：关于「${topic}」的不同侧面`,
      hook: hasMyth ? `先抛出常见误区：${truncateText(myth, 90)}` : `先呈现研究中的关键对比：${truncateText(reality, 90)}`,
      narrative_structure: hasMyth ? 'myth_busting' : 'comparison',
      visual_approach: hasMyth
        ? '左右对照呈现误区与事实，使用划线、反转色块与证据弹窗完成认知反转'
        : '左右分栏对比研究中的不同证据与问题，使用高亮连线标出差异',
      suggested_playbook: playbook,
      target_audience: hasMyth ? '曾被常见说法误导的初学者与观望者' : '希望比较不同观点与证据的观众',
      target_platform: 'generic',
      target_duration_seconds: duration,
      key_points: [truncateText(myth, 100), truncateText(reality, 100)].filter((item, index, list) => item && list.indexOf(item) === index),
      core_message: hasMyth
        ? `澄清关于「${topic}」的误区，并给出研究简报中的现实证据`
        : `对比关于「${topic}」的关键证据与不同侧面`,
      cta: hasMyth ? '把这条澄清分享给仍相信旧说法的人' : '对照研究证据形成自己的判断',
      tone: hasMyth ? '直接、有反转感、不过度夸张' : '客观、对照鲜明、克制',
      grounded_in: uniqueStrings([myth, reality]),
      why_this_works: hasMyth
        ? '误区与现实的对照天然具备钩子与反转结构，能直接利用研究简报中的误区证据'
        : '以研究中的对比关系组织内容，能直接利用多条授权证据形成清晰区分',
    },
    {
      id: 'concept-problem-solution',
      title: `问题解决：从「${truncateText(question, 40)}」到可执行步骤`,
      hook: `从真实问题切入：${truncateText(question, 90)}`,
      narrative_structure: 'problem_solution',
      visual_approach: '用步骤流、清单动画与局部放大图示拆解问题，结尾给出可执行检查表',
      suggested_playbook: playbook,
      target_audience: '希望按步骤落地并解决具体问题的创作者',
      target_platform: 'generic',
      target_duration_seconds: duration,
      key_points: [truncateText(question, 100), truncateText(questionSecond, 100), truncateText(gap, 100)]
        .filter((item, index, list) => item && list.indexOf(item) === index)
        .concat(question === gap ? [truncateText(angle, 100)] : []),
      core_message: `把「${topic}」中的常见问题拆成可执行步骤，并诚实标注研究缺口`,
      cta: '按步骤实践，并记录仍待验证的问题',
      tone: '务实、循序渐进、鼓励行动',
      grounded_in: uniqueStrings([question, gap]),
      why_this_works: '以受众真实问题为结构主线，结合研究缺口形成可落地的教程式表达',
    },
  ]
  return concepts.map((concept) => {
    const grounded = concept.grounded_in as string[]
    if (grounded.length === 0) concept.grounded_in = [dataFallback]
    return concept
  })
}

function decisionEntry(
  category: string,
  subject: string,
  options: JsonObject[],
  selected: string,
  reason: string,
): JsonObject {
  return {
    decision_id: `dec-${category}`,
    stage: 'proposal',
    category,
    subject,
    options_considered: options,
    selected,
    reason,
    user_visible: true,
    user_approved: false,
    confidence: 0.82,
  }
}

function selectRuntime(renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean }): { selected: RenderRuntime } {
  if (!renderers.remotion && !renderers.hyperframes && !renderers.ffmpeg) {
    throw new ProposalError('PROPOSAL_BLOCKED', '本机没有可用的渲染运行时（Remotion / HyperFrames / FFmpeg），不能生成可执行方案')
  }
  if (renderers.remotion && renderers.hyperframes) return { selected: 'hyperframes' }
  if (renderers.remotion) return { selected: 'remotion' }
  if (renderers.hyperframes) return { selected: 'hyperframes' }
  return { selected: 'ffmpeg' }
}

function resolveSingleRuntime(renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean }): RenderRuntime {
  if (renderers.remotion) return 'remotion'
  if (renderers.hyperframes) return 'hyperframes'
  if (renderers.ffmpeg) return 'ffmpeg'
  throw new ProposalError('PROPOSAL_BLOCKED', '没有可用的渲染运行时')
}

function resolveApprovalRuntime(
  renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean },
  dualRuntime: boolean,
  raw: unknown,
): RenderRuntime {
  const available: RenderRuntime[] = RUNTIMES.filter((runtime) => renderers[runtime])
  if (available.length === 0) throw new ProposalError('PROPOSAL_BLOCKED', '没有可用的渲染运行时')
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'string' || !isRuntime(raw) || !available.includes(raw)) {
      throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', '所选 renderRuntime 不在本机可用运行时中')
    }
  }
  if (dualRuntime) {
    if (raw === undefined || raw === null) {
      throw new ProposalError('APPROVAL_RUNTIME_REQUIRED', 'Remotion 与 HyperFrames 同时可用，批准时必须显式选择 renderRuntime')
    }
    return raw as RenderRuntime
  }
  const primary = resolveSingleRuntime(renderers)
  if (raw !== undefined && raw !== null && raw !== primary) {
    throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `仅 ${primary} 可用于主渲染路径，批准时必须选择 ${primary}`)
  }
  return primary
}

function findRuntimeDecision(decisionLog: JsonObject): JsonObject | null {
  const decisions = Array.isArray(decisionLog.decisions) ? decisionLog.decisions : []
  for (const raw of decisions) {
    if (!isPlainObject(raw)) continue
    if (raw.category === 'render_runtime_selection') return raw
  }
  return null
}

function decisionHasOption(decision: JsonObject | null, optionId: string): boolean {
  if (!decision) return false
  const options = Array.isArray(decision.options_considered) ? decision.options_considered : []
  return options.some((raw) => isPlainObject(raw) && raw.option_id === optionId)
}

function validateDecisionLogContract(
  project: VideoProjectRecord,
  packet: JsonObject,
  decisionLog: JsonObject,
  renderers: { remotion: boolean; hyperframes: boolean; ffmpeg: boolean },
): void {
  if (decisionLog.project_id !== project.id) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'decision_log.project_id 必须与项目 ID 一致')
  }
  const decisions = Array.isArray(decisionLog.decisions) ? decisionLog.decisions : []
  const seenDecisionIds = new Set<string>()
  const byCategory = new Map<string, JsonObject[]>()
  for (const raw of decisions) {
    const decision = raw as JsonObject
    const id = String(decision.decision_id ?? '')
    if (!id || seenDecisionIds.has(id)) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'decision_log 中 decision_id 必须唯一且非空')
    }
    seenDecisionIds.add(id)
    if (decision.user_approved === true && packet.approval && (packet.approval as JsonObject).status === 'pending') {
      throw new ProposalError('PROPOSAL_APPROVAL_INVALID', '待审批方案的 decision_log 不能标记 user_approved=true')
    }
    const options = Array.isArray(decision.options_considered) ? decision.options_considered : []
    const optionIds = options.map((rawOption) => String((rawOption as JsonObject).option_id ?? ''))
    if (!optionIds.includes(String(decision.selected ?? ''))) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `决策 ${id} 的 selected 必须是 options_considered 中的选项`)
    }
    const category = String(decision.category ?? '')
    const list = byCategory.get(category) ?? []
    list.push(decision)
    byCategory.set(category, list)
  }
  const requiredCategories = [
    'pipeline_selection',
    'concept_selection',
    'renderer_family_selection',
    'render_runtime_selection',
    'composition_mode',
    'playbook_selection',
    'provider_selection',
    'budget_tradeoff',
    'music_source',
    'voice_selection',
    'approval_policy',
  ]
  for (const category of requiredCategories) {
    if (!byCategory.has(category)) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `decision_log 缺少必需决策类别 ${category}`)
    }
  }
  const plan = packet.production_plan as JsonObject
  const concepts = (packet.concept_options as JsonObject[]) ?? []
  const conceptIds = concepts.map((concept) => String(concept.id))
  const conceptDecision = byCategory.get('concept_selection')?.[0]
  if (!conceptDecision || conceptDecision.selected !== (packet.selected_concept as JsonObject).concept_id) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'concept_selection 的 selected 必须与 selected_concept.concept_id 一致')
  }
  const conceptOptions = (conceptDecision.options_considered as JsonObject[]).map((option) => String(option.option_id))
  for (const conceptId of conceptIds) {
    if (!conceptOptions.includes(conceptId)) {
      throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', `concept_selection 的 options_considered 缺少概念 ${conceptId}`)
    }
  }
  const pipelineDecision = byCategory.get('pipeline_selection')?.[0]
  if (!pipelineDecision || pipelineDecision.selected !== plan.pipeline) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'pipeline_selection 的 selected 必须与 production_plan.pipeline 一致')
  }
  const familyDecision = byCategory.get('renderer_family_selection')?.[0]
  if (!familyDecision || familyDecision.selected !== plan.renderer_family) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'renderer_family_selection 的 selected 必须与 production_plan.renderer_family 一致')
  }
  const compositionDecision = byCategory.get('composition_mode')?.[0]
  if (!compositionDecision || compositionDecision.selected !== plan.composition_mode) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'composition_mode 的 selected 必须与 production_plan.composition_mode 一致')
  }
  if (!decisionHasOption(compositionDecision, 'templated') || !decisionHasOption(compositionDecision, 'atelier')) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'composition_mode 决策必须同时列出 templated 与 atelier 两个选项')
  }
  const playbookDecision = byCategory.get('playbook_selection')?.[0]
  if (!playbookDecision || playbookDecision.selected !== plan.playbook) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'playbook_selection 的 selected 必须与 production_plan.playbook 一致')
  }
  const runtimeDecision = byCategory.get('render_runtime_selection')?.[0]
  if (!runtimeDecision) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', '缺少 render_runtime_selection 决策')
  }
  const dual = renderers.remotion && renderers.hyperframes
  if (dual) {
    if (!decisionHasOption(runtimeDecision, 'remotion') || !decisionHasOption(runtimeDecision, 'hyperframes')) {
      throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', '双运行时可用时 render_runtime_selection 必须同时列出 remotion 与 hyperframes')
    }
  }
  for (const runtime of RUNTIMES) {
    if (renderers[runtime] && !decisionHasOption(runtimeDecision, runtime)) {
      throw new ProposalError('PROPOSAL_RUNTIME_SELECTION_INVALID', `render_runtime_selection 缺少可用运行时选项 ${runtime}`)
    }
  }
  const music = isPlainObject(plan.music_source) ? plan.music_source : {}
  const musicDecision = byCategory.get('music_source')?.[0]
  if (musicDecision && typeof music.source_type === 'string' && musicDecision.selected !== music.source_type) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', 'music_source 决策的 selected 必须与 production_plan.music_source.source_type 一致')
  }
  const alternatives = Array.isArray(plan.alternative_paths) ? plan.alternative_paths : []
  if (alternatives.length < 2) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', '至少需要 2 条不同成本/质量层级的 alternative_paths')
  }
  const tradeoffs = Array.isArray(plan.quality_tradeoffs) ? plan.quality_tradeoffs : []
  if (tradeoffs.length === 0) {
    throw new ProposalError('PROPOSAL_QUALITY_INSUFFICIENT', '缺少 quality_tradeoffs 质量与成本取舍说明')
  }
}

function updateDecisionForApproval(decisionLog: JsonObject, renderRuntime: RenderRuntime, actor: string, approvedAt: string): void {
  const decisions = Array.isArray(decisionLog.decisions) ? decisionLog.decisions : []
  for (const raw of decisions) {
    if (!isPlainObject(raw)) continue
    raw.user_approved = true
    if (raw.category === 'render_runtime_selection') {
      raw.selected = renderRuntime
      raw.reason = `${String(raw.reason ?? '')} 用户 ${actor} 于 ${approvedAt} 明确批准运行时 ${renderRuntime}。`
    }
    if (raw.category === 'approval_policy') {
      raw.reason = `${String(raw.reason ?? '')} 用户 ${actor} 于 ${approvedAt} 已显式批准方案。`
    }
  }
}

function readCostModel(packet: JsonObject): CostModel {
  const metadata = isPlainObject(packet.metadata) ? packet.metadata : {}
  const raw = isPlainObject(metadata.cost_model) ? metadata.cost_model : null
  if (!raw) {
    throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '方案缺少成本模型元数据，无法安全预留费用')
  }
  const pricedItems = Array.isArray(raw.pricedItems)
    ? raw.pricedItems.filter(isPlainObject).map((item) => ({
        stage: String(item.stage ?? ''),
        tool: String(item.tool ?? ''),
        operation: String(item.operation ?? ''),
        provider: String(item.provider ?? 'openmontage'),
        currency: String(item.currency ?? 'USD'),
        estimatedMinor: Number(item.estimatedMinor),
        estimatedUsd: Number(item.estimatedUsd ?? 0),
        priceStatus: item.priceStatus === 'free' ? 'free' as const : 'known' as const,
        quantity: typeof item.quantity === 'number' ? item.quantity : null,
        note: typeof item.note === 'string' ? item.note : null,
      }))
    : []
  const unknownItems = Array.isArray(raw.unknownItems)
    ? raw.unknownItems.filter(isPlainObject).map((item) => ({
        stage: String(item.stage ?? ''),
        tool: String(item.tool ?? ''),
        operation: String(item.operation ?? ''),
        provider: String(item.provider ?? ''),
        priceStatus: 'unknown' as const,
        reason: String(item.reason ?? ''),
      }))
    : []
  for (const item of pricedItems) {
    if (!Number.isInteger(item.estimatedMinor) || item.estimatedMinor < 0) {
      throw new ProposalError('PROPOSAL_ARTIFACT_INVALID', '成本模型包含非法的整数最小货币单位价格')
    }
  }
  return {
    currency: String(raw.currency ?? 'USD'),
    totalKnownMinorByCurrency: isPlainObject(raw.totalKnownMinorByCurrency)
      ? Object.fromEntries(Object.entries(raw.totalKnownMinorByCurrency).map(([key, value]) => [key, Number(value)]))
      : {},
    totalEstimatedUsd: Number(raw.totalEstimatedUsd ?? 0),
    complete: unknownItems.length === 0,
    unknownItems,
    pricedItems,
    budget: isPlainObject(raw.budget) && typeof raw.budget.currency === 'string' && typeof raw.budget.capMinor === 'number'
      ? { currency: raw.budget.currency, capMinor: raw.budget.capMinor }
      : null,
    budgetComparable: Boolean(raw.budgetComparable),
    note: String(raw.note ?? ''),
  }
}

function buildCostOperationId(approvalId: string, index: number, item: CostModelItem): string {
  const tool = item.tool.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40)
  const operation = item.operation.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60)
  return `proposal:${approvalId}:${index}:${item.stage}:${tool}:${operation}`
}

function computeBundleHash(written: WrittenPair): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: written.revision,
    packet: { relativePath: written.packet.relativePath, sha256: written.packet.sha256 },
    decisionLog: { relativePath: written.decision.relativePath, sha256: written.decision.sha256 },
  }))
}

function computeBundleHashFromRecords(packet: VideoArtifactRecord, decision: VideoArtifactRecord): string {
  return sha256Hex(canonicalJson({
    stageKey: STAGE_KEY,
    artifactRevision: packet.artifactRevision,
    packet: { relativePath: packet.relativePath, sha256: packet.sha256 },
    decisionLog: { relativePath: decision.relativePath, sha256: decision.sha256 },
  }))
}

function computeInputHash(project: VideoProjectRecord, researchArtifact: VideoArtifactRecord | null): string {
  const settings = project.settings ?? {}
  return sha256Hex(canonicalJson({
    pipeline: project.pipeline,
    title: project.title,
    topic: settings.topic ?? null,
    language: settings.language ?? null,
    durationSec: settings.durationSec ?? null,
    aspectRatio: settings.aspectRatio ?? null,
    fps: settings.fps ?? null,
    budget: settings.budget ?? null,
    providerPreferences: settings.providerPreferences ?? null,
    researchSources: settings.researchSources ?? null,
    research: researchArtifact
      ? { artifactRevision: researchArtifact.artifactRevision, relativePath: researchArtifact.relativePath, sha256: researchArtifact.sha256 }
      : null,
  }))
}

function parseBudget(value: unknown): { currency: string; capMinor: number; requirePaidApproval: boolean } | null {
  if (!isPlainObject(value)) return null
  if (typeof value.currency !== 'string' || !value.currency.trim()) return null
  if (typeof value.capMinor !== 'number' || !Number.isInteger(value.capMinor) || value.capMinor < 0) return null
  return {
    currency: value.currency.trim(),
    capMinor: value.capMinor,
    requirePaidApproval: Boolean(value.requirePaidApproval),
  }
}

function computeBudgetComparable(budget: { currency: string; capMinor: number } | null, items: CostModelItem[]): boolean {
  if (!budget) return false
  return items.every((item) => item.estimatedMinor === 0 || item.currency === budget.currency)
}

function computeBudgetVerdict(
  budget: { currency: string; capMinor: number } | null,
  items: CostModelItem[],
  comparable: boolean,
): 'within_budget' | 'near_limit' | 'over_budget' | 'no_budget_set' {
  if (!budget) return 'no_budget_set'
  const knownMinor = items.reduce((sum, item) => sum + (item.currency === budget.currency ? item.estimatedMinor : 0), 0)
  if (!comparable && items.some((item) => item.estimatedMinor > 0 && item.currency !== budget.currency)) return 'over_budget'
  if (knownMinor > budget.capMinor) return 'over_budget'
  if (knownMinor * 5 >= budget.capMinor * 4 && budget.capMinor > 0) return 'near_limit'
  return 'within_budget'
}

function collectGroundingCandidates(brief: JsonObject): {
  dataPoints: string[]
  questions: string[]
  misconceptions: string[]
  gaps: string[]
  angles: string[]
} {
  const dataPoints = Array.isArray(brief.data_points)
    ? brief.data_points.filter(isPlainObject).map((item) => String(item.claim ?? '').trim()).filter(Boolean)
    : []
  const questions: string[] = []
  const misconceptions: string[] = []
  if (isPlainObject(brief.audience_insights)) {
    if (Array.isArray(brief.audience_insights.common_questions)) {
      for (const item of brief.audience_insights.common_questions) {
        if (typeof item === 'string' && item.trim()) questions.push(item.trim())
      }
    }
    if (Array.isArray(brief.audience_insights.misconceptions)) {
      for (const item of brief.audience_insights.misconceptions) {
        if (!isPlainObject(item)) continue
        const myth = String(item.myth ?? '').trim()
        const reality = String(item.reality ?? '').trim()
        if (myth) misconceptions.push(myth)
        if (reality) misconceptions.push(reality)
      }
    }
  }
  const gaps: string[] = []
  if (isPlainObject(brief.landscape) && Array.isArray(brief.landscape.underserved_gaps)) {
    for (const item of brief.landscape.underserved_gaps) {
      if (typeof item === 'string' && item.trim()) gaps.push(item.trim())
    }
  }
  const angles: string[] = []
  if (Array.isArray(brief.angles_discovered)) {
    for (const item of brief.angles_discovered) {
      if (!isPlainObject(item)) continue
      if (typeof item.hook === 'string' && item.hook.trim()) angles.push(item.hook.trim())
      if (typeof item.why_now === 'string' && item.why_now.trim()) angles.push(item.why_now.trim())
    }
  }
  return { dataPoints, questions, misconceptions, gaps, angles }
}

function collectEvidenceTexts(brief: JsonObject): string[] {
  const candidates = collectGroundingCandidates(brief)
  const texts = [
    ...candidates.dataPoints,
    ...candidates.questions,
    ...candidates.misconceptions,
    ...candidates.gaps,
    ...candidates.angles,
  ]
  if (Array.isArray(brief.angles_discovered)) {
    for (const item of brief.angles_discovered) {
      if (isPlainObject(item)) {
        if (typeof item.name === 'string' && item.name.trim()) texts.push(item.name.trim())
        if (Array.isArray(item.grounded_in)) {
          for (const entry of item.grounded_in) if (typeof entry === 'string' && entry.trim()) texts.push(entry.trim())
        }
      }
    }
  }
  return uniqueStrings(texts)
}

function groundedInEvidence(grounded: string, evidenceTexts: string[]): boolean {
  const cleaned = grounded.replace(GROUNDING_PREFIX_PATTERN, '').trim()
  const normalized = normalizeComparableText(cleaned)
  if (normalized.length < 2) return false
  const claimBigrams = toBigrams(normalized)
  for (const evidenceText of evidenceTexts) {
    const evidence = normalizeComparableText(evidenceText)
    if (!evidence) continue
    if (evidence.includes(normalized) || normalized.includes(evidence)) return true
    const evidenceBigrams = toBigrams(evidence)
    let overlap = 0
    for (const gram of claimBigrams) {
      if (evidenceBigrams.has(gram)) overlap += 1
    }
    if (overlap >= Math.max(3, Math.ceil(Math.min(claimBigrams.size, evidenceBigrams.size) * 0.5))) return true
  }
  return false
}

function normalizeComparableText(value: string): string {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function toBigrams(normalized: string): Set<string> {
  const grams = new Set<string>()
  for (let i = 0; i < normalized.length - 1; i += 1) grams.add(normalized.slice(i, i + 2))
  return grams
}

function validateAgainstSchema(schema: JsonObject, data: unknown, root: JsonObject, path: string): string[] {
  const resolved = resolveSchemaRef(schema, root)
  const errors: string[] = []
  if (!isPlainObject(resolved)) return errors
  if (resolved.const !== undefined && !deepEqualValue(data, resolved.const)) {
    errors.push(`${path} 必须等于固定值`)
  }
  if (Array.isArray(resolved.enum) && !resolved.enum.some((item) => deepEqualValue(data, item))) {
    errors.push(`${path} 不在允许的枚举值中`)
  }
  if (resolved.type !== undefined) {
    const types = Array.isArray(resolved.type) ? resolved.type.map(String) : [String(resolved.type)]
    if (!types.some((type) => matchesType(type, data))) {
      errors.push(`${path} 类型应为 ${types.join('|')}`)
      return errors
    }
  }
  if (isPlainObject(data)) {
    if (Array.isArray(resolved.required)) {
      for (const key of resolved.required) {
        if (typeof key === 'string' && !(key in data)) errors.push(`${path}.${key} 为必填字段`)
      }
    }
    const properties = isPlainObject(resolved.properties) ? resolved.properties : {}
    if (resolved.additionalProperties === false) {
      for (const key of Object.keys(data)) {
        if (!(key in properties)) errors.push(`${path}.${key} 不允许的额外字段`)
      }
    }
    for (const [key, childSchema] of Object.entries(properties)) {
      if (!(key in data)) continue
      if (isPlainObject(childSchema) || typeof childSchema === 'boolean') {
        errors.push(...validateAgainstSchema(childSchema as JsonObject, data[key], root, `${path}.${key}`))
      }
    }
  }
  if (Array.isArray(data)) {
    if (typeof resolved.minItems === 'number' && data.length < resolved.minItems) {
      errors.push(`${path} 至少需要 ${resolved.minItems} 项`)
    }
    if (typeof resolved.maxItems === 'number' && data.length > resolved.maxItems) {
      errors.push(`${path} 最多允许 ${resolved.maxItems} 项`)
    }
    if (isPlainObject(resolved.items)) {
      data.forEach((item, index) => {
        errors.push(...validateAgainstSchema(resolved.items as JsonObject, item, root, `${path}[${index}]`))
      })
    }
  }
  if (typeof data === 'string') {
    if (typeof resolved.minLength === 'number' && data.length < resolved.minLength) errors.push(`${path} 长度不足`)
    if (typeof resolved.maxLength === 'number' && data.length > resolved.maxLength) errors.push(`${path} 长度超过上限`)
    if (typeof resolved.pattern === 'string') {
      try {
        if (!new RegExp(resolved.pattern).test(data)) errors.push(`${path} 不匹配所需格式`)
      } catch { /* ignore unsupported pattern */ }
    }
  }
  if (typeof data === 'number') {
    if (typeof resolved.minimum === 'number' && data < resolved.minimum) errors.push(`${path} 小于最小值`)
    if (typeof resolved.maximum === 'number' && data > resolved.maximum) errors.push(`${path} 超过最大值`)
    if (resolved.type === 'integer' && !Number.isInteger(data)) errors.push(`${path} 必须为整数`)
  }
  if (Array.isArray(resolved.allOf)) {
    for (const child of resolved.allOf) {
      if (!isPlainObject(child)) continue
      errors.push(...validateAgainstSchema(child, data, root, path))
    }
  }
  if (isPlainObject(resolved.if) && isPlainObject(resolved.then)) {
    const conditionErrors = validateAgainstSchema(resolved.if, data, root, path)
    if (conditionErrors.length === 0) {
      errors.push(...validateAgainstSchema(resolved.then, data, root, path))
    }
  }
  return errors
}

function resolveSchemaRef(schema: JsonObject, root: JsonObject): JsonObject {
  let current: JsonObject = schema
  let guard = 0
  while (typeof current.$ref === 'string' && guard < 10) {
    const ref = current.$ref
    const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref)
    if (!match) break
    const defs = root.$defs
    if (!isPlainObject(defs) || !isPlainObject(defs[match[1]])) break
    current = defs[match[1]] as JsonObject
    guard += 1
  }
  return current
}

function matchesType(type: string, value: unknown): boolean {
  if (type === 'object') return isPlainObject(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'null') return value === null
  return true
}

function deepEqualValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqualValue(item, b[index]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    return keysA.length === keysB.length && keysA.every((key) => key in b && deepEqualValue(a[key], b[key]))
  }
  return false
}

function describeToolRole(toolName: string, stageName: string): string {
  if (toolName.includes('tts')) return `${stageName} 阶段配音合成`
  if (toolName.includes('image')) return `${stageName} 阶段画面素材生成`
  if (toolName.includes('video')) return `${stageName} 阶段视频渲染/合成`
  if (toolName.includes('music')) return `${stageName} 阶段音乐（当前方案不使用付费音乐）`
  if (toolName === 'diagram_gen' || toolName === 'math_animate' || toolName === 'code_snippet') {
    return `${stageName} 阶段图表或动画辅助生成`
  }
  if (toolName === 'audio_mixer') return `${stageName} 阶段音频混合`
  return `${stageName} 阶段执行 ${toolName}`
}

function runtimeLabel(runtime: RenderRuntime): string {
  if (runtime === 'remotion') return 'Remotion（React 场景组件渲染）'
  if (runtime === 'hyperframes') return 'HyperFrames（HTML/CSS/GSAP 动画渲染）'
  return 'FFmpeg（本地拼接与基础转场）'
}

function runtimeReason(runtime: RenderRuntime, available: boolean): string {
  if (!available) return '本机不可用'
  if (runtime === 'remotion') return 'React 场景组件适合复杂交互式画面，但构建链路更重'
  if (runtime === 'hyperframes') return 'HTML/CSS/GSAP 动画适合解释型动态图形，链路轻且可本地逐帧渲染'
  return 'FFmpeg 只适合简单拼接与转场，表达力有限'
}

function isRuntime(value: unknown): value is RenderRuntime {
  return typeof value === 'string' && (RUNTIMES as readonly string[]).includes(value)
}

function requireHashString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) {
    throw new ProposalError('APPROVAL_HASH_MISMATCH', `${field} 必须是非空哈希字符串`)
  }
  return value.trim()
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue
    const key = value.trim()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim()
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength)}…`
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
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
