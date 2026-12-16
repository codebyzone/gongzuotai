import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { PipelineService } from './PipelineService'
import { ProjectWorkspaceService } from './ProjectWorkspace'
import { SyntheticProjectInitializer } from './ProjectWorkspace.fixtures'
import { ProposalError, ProposalService, type ProposalPricingResolver } from './Proposal'
import {
  DECISION_LOG_SYNTHETIC_SCHEMA,
  PROPOSAL_DEMO_MANIFEST,
  PROPOSAL_MANIFEST_SCHEMA,
  PROPOSAL_PACKET_SYNTHETIC_SCHEMA,
  proposalDemoCapabilities,
} from './Proposal.fixtures'
import {
  RESEARCH_BRIEF_SYNTHETIC_SCHEMA,
  syntheticResearchSources,
} from './ResearchBrief.fixtures'
import { ResearchBriefService } from './ResearchBrief'

const roots: string[] = []
const storages: Array<{ close: () => void }> = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py')) && existsSync(REAL_PYTHON)
const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z')

afterEach(() => {
  for (const storage of storages.splice(0).reverse()) {
    try { storage.close() } catch { /* ignore */ }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-om-${prefix}-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function writeProposalEngineRepo(repoDir: string): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), PROPOSAL_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
}

const KNOWN_PRICING: ProposalPricingResolver = {
  quote(input) {
    if (!input.available) return [{ operation: `${input.toolName} 主操作`, status: 'unknown', note: 'unavailable' }]
    if (input.toolName === 'tts_selector') {
      return [{ operation: 'tts 生成', provider: 'synthetic-tts', quantity: 1, status: 'known', currency: 'USD', estimatedMinor: 300 }]
    }
    if (input.toolName === 'image_selector') {
      return [{ operation: 'image 生成', provider: 'synthetic-image', quantity: 2, status: 'known', currency: 'USD', estimatedMinor: 200 }]
    }
    return [{ operation: `${input.toolName} 本地执行`, status: 'free', currency: 'USD', estimatedMinor: 0 }]
  },
}

async function createFixture(options: {
  capabilities?: Parameters<typeof proposalDemoCapabilities>[0]
  pricing?: ProposalPricingResolver
  budget?: unknown
  sources?: unknown
  pipelineService?: PipelineService
  researchService?: ResearchBriefService
  capabilitySnapshot?: Record<string, unknown>
} = {}) {
  const root = makeTempRoot('proposal')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeProposalEngineRepo(repoDir)
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const pipeline = options.pipelineService ?? new PipelineService({
    repoDir,
    capabilityProbe: {
      probe: async () => (options.capabilitySnapshot ?? proposalDemoCapabilities(options.capabilities)) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
    },
    now: () => FIXED_NOW,
  })
  const settings = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: 'zh-CN',
    durationSec: 45,
    aspectRatio: '9:16',
    fps: 24,
    budget: options.budget === undefined ? { currency: 'USD', capMinor: 1000, requirePaidApproval: true } : options.budget,
    researchSources: options.sources === undefined ? syntheticResearchSources() : options.sources,
  }
  const manifestHash = pipeline.loadManifest('proposal-demo').manifestHash
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构方案测试项目',
    pipeline: 'proposal-demo',
    engineCommit: ENGINE_COMMIT,
    manifestHash,
    settings,
  })
  await workspace.syncProject({
    id: project.id,
    title: project.title,
    pipeline: project.pipeline,
    engineCommit: project.engineCommit,
    manifestHash,
    manifestVersion: '1.0',
    revision: 1,
    settings,
  })
  const research = options.researchService ?? new ResearchBriefService({ repo, pipeline, workspace, now: () => FIXED_NOW })
  const proposal = new ProposalService({
    repo,
    pipeline,
    workspace,
    research,
    ...(options.pricing ? { pricing: options.pricing } : {}),
    now: () => FIXED_NOW,
  })
  return { root, dataRoot, repoDir, projectsRoot, storage, repo, workspace, pipeline, research, proposal, project }
}

async function expectProposalError(promise: Promise<unknown>, code: string): Promise<ProposalError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(ProposalError)
    expect((cause as ProposalError).code).toBe(code)
    return cause as ProposalError
  }
  throw new Error(`Expected ProposalError ${code}`)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

async function generatePending(fixture: Awaited<ReturnType<typeof createFixture>>) {
  await fixture.research.generate(fixture.project.id)
  return fixture.proposal.generate(fixture.project.id)
}

describe('ProposalService', () => {
  it('generates a schema-valid grounded pending proposal offline, marks unknown prices and reads artifacts', async () => {
    const fixture = await createFixture()
    const result = await generatePending(fixture)

    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
    expect(result.approvalRequired).toBe(true)
    expect(result.artifact).toMatchObject({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      type: 'proposal_packet',
      artifactRevision: 1,
      relativePath: 'artifacts/proposal_packet.r1.json',
    })
    expect(result.decisionArtifact).toMatchObject({
      stageKey: 'proposal',
      type: 'decision_log',
      artifactRevision: 1,
      relativePath: 'artifacts/decision_log.r1.json',
    })
    expect(result.artifact.metadata).toMatchObject({
      generationMode: 'offline-grounded-research',
      networkUsed: false,
      paidCalls: false,
      dualRuntime: false,
      runtimeRecommended: 'hyperframes',
    })
    const packet = result.packet as Record<string, any>
    expect(packet.version).toBe('1.0')
    expect(packet.approval).toEqual({ status: 'pending' })
    expect(packet.concept_options).toHaveLength(3)
    expect(new Set(packet.concept_options.map((concept: { id: string }) => concept.id)).size).toBe(3)
    for (const concept of packet.concept_options as Array<Record<string, unknown>>) {
      expect(Array.isArray(concept.grounded_in)).toBe(true)
      expect((concept.grounded_in as string[]).length).toBeGreaterThan(0)
    }
    expect(packet.selected_concept.concept_id).toBe(packet.concept_options[0].id)
    expect(packet.production_plan.pipeline).toBe('proposal-demo')
    expect(packet.production_plan.render_runtime).toBe('hyperframes')
    expect(packet.production_plan.composition_mode).toBe('atelier')
    expect(packet.production_plan.alternative_paths.length).toBeGreaterThanOrEqual(2)
    expect(packet.production_plan.quality_tradeoffs.length).toBeGreaterThan(0)
    expect(packet.production_plan.stages.map((stage: { stage: string }) => stage.stage)).toEqual(['assets', 'compose'])
    expect(packet.production_plan.music_source).toMatchObject({ source_type: 'none' })
    expect(packet.production_plan.voice_selection).toMatchObject({ provider: 'tts_selector' })

    const unknownItems = packet.metadata.cost_model.unknownItems as Array<{ tool: string; priceStatus: string }>
    expect(unknownItems.map((item) => item.tool)).toEqual(expect.arrayContaining(['tts_selector', 'image_selector', 'video_selector', 'music_gen']))
    expect(unknownItems.every((item) => item.priceStatus === 'unknown')).toBe(true)
    const lineTools = packet.cost_estimate.line_items.map((item: { tool: string }) => item.tool)
    expect(lineTools).not.toContain('tts_selector')
    expect(lineTools).toContain('video_compose')
    expect(lineTools).toContain('audio_mixer')
    expect(packet.cost_estimate.total_estimated_usd).toBe(0)
    expect(packet.cost_estimate.budget_verdict).toBe('within_budget')
    expect((packet.metadata as Record<string, unknown>).unknownPriceCount).toBe(unknownItems.length)

    const decisionLog = result.decisionLog as Record<string, any>
    expect(decisionLog.version).toBe('1.0')
    expect(decisionLog.project_id).toBe(fixture.project.id)
    const runtimeDecision = decisionLog.decisions.find((decision: { category: string }) => decision.category === 'render_runtime_selection')
    expect(runtimeDecision.options_considered).toEqual(expect.arrayContaining([
      expect.objectContaining({ option_id: 'hyperframes' }),
      expect.objectContaining({ option_id: 'remotion' }),
      expect.objectContaining({ option_id: 'ffmpeg' }),
    ]))
    expect(runtimeDecision.selected).toBe('hyperframes')

    const projectAfter = fixture.repo.getProject(fixture.project.id)
    expect(projectAfter?.status).toBe('awaiting_approval')
    expect(projectAfter?.currentStage).toBe('proposal')
    const stage = fixture.repo.listStages(fixture.project.id).find((item) => item.stageKey === 'proposal')
    expect(stage).toMatchObject({ status: 'awaiting_approval', checkpointHash: result.artifactHash })
    expect(fixture.repo.listApprovals(fixture.project.id)).toHaveLength(0)

    const filePath = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'proposal_packet.r1.json')
    const raw = readFileSync(filePath)
    expect(createHash('sha256').update(raw).digest('hex')).toBe(result.artifact.sha256)
    expect(JSON.parse(raw.toString('utf8'))).toEqual(result.packet)

    const readBack = await fixture.proposal.read(fixture.project.id)
    expect(readBack.packet).toEqual(result.packet)
    expect(readBack.decisionLog).toEqual(result.decisionLog)
    expect(readBack.artifactHash).toBe(result.artifactHash)
    const readByDecision = await fixture.proposal.read(fixture.project.id, result.decisionArtifact.id)
    expect(readByDecision.packet).toEqual(result.packet)

    writeFileSync(filePath, '{"tampered":true}', 'utf8')
    await expectProposalError(fixture.proposal.read(fixture.project.id), 'PROPOSAL_ARTIFACT_INVALID')
  })

  it('marks Muse2API image provider costs as unknown and excludes them from the total', async () => {
    const capabilities = proposalDemoCapabilities({ tools: { image_selector: true } }) as Record<string, any>
    capabilities.tools.image_selector.provider = 'muse2api:test-backend'
    const fixture = await createFixture({ capabilitySnapshot: capabilities })
    const result = await generatePending(fixture)
    const packet = result.packet as Record<string, any>
    const unknownItems = packet.metadata.cost_model.unknownItems as Array<{ tool: string; provider: string; priceStatus: string; reason: string }>
    const imageItem = unknownItems.find((item) => item.tool === 'image_selector')
    expect(imageItem).toMatchObject({
      tool: 'image_selector',
      provider: 'muse2api:test-backend',
      priceStatus: 'unknown',
    })
    expect(imageItem!.reason).toContain('Muse2API 当前协议未返回价格与用量')
    expect(imageItem!.reason).toContain('不得视为 $0')
    const pricedTools = (packet.cost_estimate.line_items as Array<{ tool: string }>).map((item) => item.tool)
    expect(pricedTools).not.toContain('image_selector')
    expect(packet.cost_estimate.total_estimated_usd).toBe(0)
    expect(result.paidCalls).toBe(false)
  })

  it('blocks generation without validated research and requires proposal schema files', async () => {
    const fixture = await createFixture()
    const noResearch = await expectProposalError(fixture.proposal.generate(fixture.project.id), 'PROPOSAL_BLOCKED')
    expect(noResearch.details).toBeDefined()
    expect(fixture.repo.listArtifacts(fixture.project.id)).toHaveLength(0)

    const second = await createFixture()
    await second.research.generate(second.project.id)
    rmSync(join(second.repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'))
    await expectProposalError(second.proposal.generate(second.project.id), 'PROPOSAL_SCHEMA_UNAVAILABLE')
    expect(second.repo.listArtifacts(second.project.id, { stageKey: 'proposal' })).toHaveLength(0)
  })

  it('supports dual runtime contract: pending plan omits render_runtime, approval requires explicit available runtime', async () => {
    const fixture = await createFixture({ capabilities: { remotion: true, hyperframes: true, ffmpeg: true } })
    const result = await generatePending(fixture)
    const packet = result.packet as Record<string, any>
    expect(packet.metadata.dualRuntime).toBe(true)
    expect(packet.production_plan.render_runtime).toBeUndefined()
    const runtimeDecision = (result.decisionLog as Record<string, any>).decisions
      .find((decision: { category: string }) => decision.category === 'render_runtime_selection')
    expect(runtimeDecision.options_considered.map((option: { option_id: string }) => option.option_id)).toEqual(expect.arrayContaining(['remotion', 'hyperframes', 'ffmpeg']))
    expect(runtimeDecision.selected).toBe('hyperframes')

    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '缺少运行时',
    }), 'APPROVAL_RUNTIME_REQUIRED')
    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '非法运行时',
      renderRuntime: 'unknown-runtime',
    }), 'PROPOSAL_RUNTIME_SELECTION_INVALID')

    const finalized = await fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '批准 remotion',
      renderRuntime: 'remotion',
      artifactHash: result.artifactHash,
    })
    expect(finalized.renderRuntime).toBe('remotion')
    expect((finalized.packet as Record<string, any>).approval.status).toBe('approved')
    expect((finalized.packet as Record<string, any>).production_plan.render_runtime).toBe('remotion')
    expect(finalized.approvedBundleHash).toHaveLength(64)
    expect(finalized.proposalRevision).toBe(2)
    const decisions = (finalized.decisionLog as Record<string, any>).decisions as Array<Record<string, any>>
    expect(decisions.every((decision) => decision.user_approved === true)).toBe(true)
    expect(decisions.find((decision) => decision.category === 'render_runtime_selection')?.selected).toBe('remotion')
    expect(decisions.find((decision) => decision.category === 'approval_policy')?.user_approved).toBe(true)
  })

  it('validates approval hashes, rejects stale proposals after settings change, reserves integer costs and guards downstream stages', async () => {
    const fixture = await createFixture({ pricing: KNOWN_PRICING })
    const result = await generatePending(fixture)
    const packet = result.packet as Record<string, any>
    expect(packet.cost_estimate.total_estimated_usd).toBe(5)
    expect(packet.cost_estimate.budget_verdict).toBe('within_budget')
    const lineItems = packet.cost_estimate.line_items as Array<Record<string, unknown>>
    expect(lineItems.find((item) => item.tool === 'tts_selector')).toMatchObject({ estimated_usd: 3 })
    expect(lineItems.find((item) => item.tool === 'image_selector')).toMatchObject({ estimated_usd: 2 })
    expect(packet.metadata.cost_model.unknownItems).toHaveLength(0)
    expect(packet.metadata.cost_model.totalKnownMinorByCurrency.USD).toBe(500)

    await expectProposalError(fixture.proposal.assertStageAllowed(fixture.project.id, 'assets'), 'APPROVAL_REQUIRED')

    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '错误产物哈希',
      artifactHash: '0'.repeat(64),
    }), 'APPROVAL_HASH_MISMATCH')
    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '错误预算哈希',
      budgetHash: '1'.repeat(64),
    }), 'APPROVAL_HASH_MISMATCH')
    expect(fixture.repo.listApprovals(fixture.project.id)).toHaveLength(0)
    expect(fixture.repo.listCosts(fixture.project.id)).toHaveLength(0)
  })

  it('rejects stale proposals when project settings change after generation', async () => {
    const fixture = await createFixture({ pricing: KNOWN_PRICING })
    await generatePending(fixture)
    const project = fixture.repo.getProject(fixture.project.id)!
    const updated = fixture.repo.updateProject(fixture.project.id, project.revision, {
      settings: { ...project.settings, topic: '虚构主题：生成后已修改' },
    })
    const stage = fixture.repo.getStage(fixture.project.id, 'proposal', 1)!
    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: stage.stageRevision,
      expectedProjectRevision: updated.revision,
      actor: 'reviewer',
      comment: '过期方案',
    }), 'PROPOSAL_STALE')
  })

  it('approves with correct hashes, reserves costs and invalidates downstream access when budget changes', async () => {
    const fixture = await createFixture({ pricing: KNOWN_PRICING })
    const result = await generatePending(fixture)
    const context = await fixture.proposal.resolveApprovalContext(fixture.project.id, 'proposal')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    const finalized = await fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '批准',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(finalized.approval).toMatchObject({ decision: 'approved', artifactHash: result.artifactHash, budgetHash: context.budgetHash })
    expect(finalized.reservedCosts).toHaveLength(2)
    expect(finalized.reservedCosts.map((item) => item.estimatedMinor).sort()).toEqual([200, 300])
    expect(finalized.unknownPriceCount).toBe(0)
    const costs = fixture.repo.listCosts(fixture.project.id).filter((cost) => cost.operationId.startsWith('proposal:'))
    expect(costs).toHaveLength(2)
    expect(costs.every((cost) => cost.status === 'reserved' && Number.isInteger(cost.reservedMinor))).toBe(true)
    expect(costs.reduce((sum, cost) => sum + cost.reservedMinor, 0)).toBe(500)

    const projectAfter = fixture.repo.getProject(fixture.project.id)!
    expect(projectAfter).toMatchObject({ status: 'queued', currentStage: 'proposal' })
    expect(fixture.repo.getStage(fixture.project.id, 'proposal', 1)).toMatchObject({
      status: 'approved',
      checkpointHash: finalized.approvedBundleHash,
    })
    const approvedRead = await fixture.proposal.read(fixture.project.id)
    expect((approvedRead.packet as Record<string, any>).approval.status).toBe('approved')
    expect((approvedRead.packet as Record<string, any>).production_plan.render_runtime).toBe('hyperframes')
    expect(approvedRead.artifact.artifactRevision).toBe(2)
    expect(approvedRead.artifact.metadata.costAuthorization).toMatchObject({
      approvalId: finalized.approval.id,
      budgetHash: context.budgetHash,
      providerPreferencesHash: context.providerPreferencesHash,
      unknownPriceCount: 0,
      unknownPricesAcknowledged: true,
    })
    const authorizedToolNames = (approvedRead.artifact.metadata.costAuthorization as { authorizedTools: Array<{ tool: string }> }).authorizedTools.map((item) => item.tool)
    expect(authorizedToolNames).toEqual(expect.arrayContaining(['image_selector', 'tts_selector', 'video_compose']))

    await fixture.proposal.assertStageAllowed(fixture.project.id, 'assets')

    const budgetChanged = fixture.repo.updateProject(fixture.project.id, projectAfter.revision, {
      settings: { ...projectAfter.settings, budget: { currency: 'USD', capMinor: 900, requirePaidApproval: true } },
    })
    const budgetError = await expectProposalError(fixture.proposal.assertStageAllowed(fixture.project.id, 'assets'), 'APPROVAL_REQUIRED')
    expect(budgetError.details?.reason).toBe('budget_changed')
    const providerChanged = fixture.repo.updateProject(fixture.project.id, budgetChanged.revision, {
      settings: { ...budgetChanged.settings, budget: projectAfter.settings.budget, providerPreferences: { image_selector: 'local-other' } },
    })
    const providerError = await expectProposalError(fixture.proposal.assertStageAllowed(fixture.project.id, 'assets'), 'APPROVAL_REQUIRED')
    expect(providerError.details?.reason).toBe('provider_changed')
    const settingsChanged = fixture.repo.updateProject(fixture.project.id, providerChanged.revision, {
      settings: { ...providerChanged.settings, providerPreferences: projectAfter.settings.providerPreferences, topic: '虚构主题：变更后的主题' },
    })
    const inputError = await expectProposalError(fixture.proposal.assertStageAllowed(fixture.project.id, 'assets'), 'APPROVAL_REQUIRED')
    expect(inputError.details?.reason).toBe('input_changed')
    void settingsChanged
  })

  it('rejects approval when budget would be exceeded and leaves no approval, artifacts or reservations', async () => {
    const fixture = await createFixture({
      pricing: KNOWN_PRICING,
      budget: { currency: 'USD', capMinor: 100, requirePaidApproval: true },
    })
    const result = await generatePending(fixture)
    const packet = result.packet as Record<string, any>
    expect(packet.cost_estimate.budget_verdict).toBe('over_budget')
    const context = await fixture.proposal.resolveApprovalContext(fixture.project.id, 'proposal')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    await expectProposalError(fixture.proposal.finalizeApprovedProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '超额',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    }), 'BUDGET_EXCEEDED')
    expect(fixture.repo.listApprovals(fixture.project.id)).toHaveLength(0)
    expect(fixture.repo.listCosts(fixture.project.id)).toHaveLength(0)
    expect(fixture.repo.listArtifacts(fixture.project.id, { stageKey: 'proposal' }).every((item) => item.artifactRevision === 1)).toBe(true)
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'awaiting_approval' })
    const pendingRead = await fixture.proposal.read(fixture.project.id)
    expect((pendingRead.packet as Record<string, any>).approval.status).toBe('pending')
  })

  it('revises proposals into new revisions while preserving history and reports stale revisions', async () => {
    const fixture = await createFixture()
    const result = await generatePending(fixture)
    const modified = clone(result.packet)
    const plan = modified.production_plan as Record<string, any>
    plan.art_direction = '修订后的美术方向：暖米色纸张质感与克制的朱砂强调。'
    const revised = await fixture.proposal.revise(
      fixture.project.id,
      result.artifact.id,
      { packet: modified },
      { expectedArtifactRevision: 1 },
    )
    expect(revised.proposalRevision).toBe(2)
    expect(revised.artifact.artifactRevision).toBe(2)
    expect(revised.decisionArtifact.artifactRevision).toBe(2)
    expect(revised.previousArtifactId).toBe(result.artifact.id)
    expect(revised.previousArtifactRevision).toBe(1)
    expect(revised.artifact.metadata).toMatchObject({ generationMode: 'user-edited', previousArtifactId: result.artifact.id })
    expect((revised.packet as Record<string, any>).approval.status).toBe('pending')
    expect((revised.packet as Record<string, any>).production_plan.decision_log_ref).toBe('artifacts/decision_log.r2.json')
    expect(existsSync(join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'proposal_packet.r1.json'))).toBe(true)
    expect(existsSync(join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'proposal_packet.r2.json'))).toBe(true)
    await expectProposalError(fixture.proposal.revise(
      fixture.project.id,
      result.artifact.id,
      { packet: modified },
      { expectedArtifactRevision: 1 },
    ), 'REVISION_CONFLICT')
    await expectProposalError(fixture.proposal.revise(
      fixture.project.id,
      revised.artifact.id,
      { packet: modified },
      { expectedArtifactRevision: 1 },
    ), 'REVISION_CONFLICT')
    const latest = await fixture.proposal.read(fixture.project.id)
    expect(latest.artifact.id).toBe(revised.artifact.id)
    const old = await fixture.proposal.read(fixture.project.id, result.artifact.id)
    expect((old.packet as Record<string, any>).production_plan.art_direction).not.toBe(plan.art_direction)

    const approvedAttempt = clone(revised.packet) as Record<string, any>
    approvedAttempt.approval = { status: 'approved' }
    await expectProposalError(fixture.proposal.revise(
      fixture.project.id,
      revised.artifact.id,
      { packet: approvedAttempt },
    ), 'PROPOSAL_APPROVAL_INVALID')

    const broken = clone(revised.packet) as Record<string, any>
    broken.concept_options[0].grounded_in = ['研究简报中不存在的伪造证据内容']
    await expectProposalError(fixture.proposal.revise(
      fixture.project.id,
      revised.artifact.id,
      { packet: broken },
    ), 'PROPOSAL_CITATION_MISSING')
    expect(fixture.repo.listArtifacts(fixture.project.id, { stageKey: 'proposal' })).toHaveLength(4)
  })

  it('rejects a pending proposal and releases reservations', async () => {
    const fixture = await createFixture({ pricing: KNOWN_PRICING })
    const result = await generatePending(fixture)
    const context = await fixture.proposal.resolveApprovalContext(fixture.project.id, 'proposal')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    const approval = await fixture.proposal.rejectProposal({
      projectId: fixture.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '预算需要复核',
      artifactHash: result.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approval).toMatchObject({ decision: 'rejected', comment: '预算需要复核' })
    expect(fixture.repo.getProject(fixture.project.id)?.status).toBe('draft')
    expect(fixture.repo.getStage(fixture.project.id, 'proposal', 1)?.status).toBe('pending')
    expect(fixture.repo.listCosts(fixture.project.id)).toHaveLength(0)
    await expectProposalError(fixture.proposal.assertStageAllowed(fixture.project.id, 'assets'), 'APPROVAL_REQUIRED')
  })

  it.skipIf(!hasRealEngine)('generates a pending proposal valid against the real installed upstream schemas', async () => {
    const root = makeTempRoot('proposal-real')
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 30_000,
    })
    const pipeline = new PipelineService({
      repoDir: REAL_ENGINE_REPO,
      capabilityProbe: { probe: async () => proposalDemoCapabilities({ remotion: false, hyperframes: true, ffmpeg: true }) as unknown as import('./PipelineService').PipelineCapabilitySnapshot },
      now: () => FIXED_NOW,
    })
    const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
    storages.push(storage)
    const repo = new VideoProjectRepository(storage.db)
    const manifest = pipeline.loadManifest('animated-explainer')
    const settings = {
      topic: '虚构主题：本地解释视频流水线',
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游方案测试项目',
      pipeline: 'animated-explainer',
      engineCommit: ENGINE_COMMIT,
      manifestHash: manifest.manifestHash,
      settings,
    })
    await workspace.syncProject({
      id: project.id,
      title: project.title,
      pipeline: project.pipeline,
      engineCommit: project.engineCommit,
      manifestHash: manifest.manifestHash,
      manifestVersion: manifest.view.version,
      revision: 1,
      settings,
    })
    const research = new ResearchBriefService({ repo, pipeline, workspace, now: () => FIXED_NOW })
    const proposal = new ProposalService({ repo, pipeline, workspace, research, now: () => FIXED_NOW })
    await research.generate(project.id)
    const result = await proposal.generate(project.id)
    const packet = result.packet as Record<string, any>
    expect(result.artifact).toMatchObject({ type: 'proposal_packet', stageKey: 'proposal' })
    expect(result.decisionArtifact).toMatchObject({ type: 'decision_log', stageKey: 'proposal' })
    expect(packet.approval.status).toBe('pending')
    expect(packet.production_plan.render_runtime).toBe('hyperframes')
    expect(packet.concept_options.length).toBeGreaterThanOrEqual(3)
    expect((result.artifact.metadata as Record<string, any>).schemaHashes.proposalPacket).toHaveLength(64)
    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
  }, 60_000)
})
