import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { PipelineService } from './PipelineService'
import { ProjectWorkspaceService } from './ProjectWorkspace'
import { SyntheticProjectInitializer } from './ProjectWorkspace.fixtures'
import { ProposalService } from './Proposal'
import { proposalDemoCapabilities } from './Proposal.fixtures'
import { ResearchBriefService } from './ResearchBrief'
import {
  RESEARCH_BRIEF_SYNTHETIC_SCHEMA,
  syntheticResearchSources,
} from './ResearchBrief.fixtures'
import { ScriptError, ScriptService } from './Script'
import {
  SCRIPT_DEMO_MANIFEST,
  SCRIPT_MANIFEST_SCHEMA,
  SCRIPT_SYNTHETIC_SCHEMA,
  createSyntheticTtsMeasurer,
  type CountingTtsMeasurer,
} from './Script.fixtures'
import { LocalSapiNarrationMeasurer, ScriptTtsError, type ScriptTtsMeasurer } from './ScriptTts'
import {
  DECISION_LOG_SYNTHETIC_SCHEMA,
  PROPOSAL_DEMO_MANIFEST,
  PROPOSAL_PACKET_SYNTHETIC_SCHEMA,
} from './Proposal.fixtures'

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

function writeScriptEngineRepo(repoDir: string, options: { includeScriptSchema?: boolean; includeScriptStage?: boolean } = {}): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(
    join(repoDir, 'pipeline_defs', 'script-demo.yaml'),
    options.includeScriptStage === false ? SCRIPT_DEMO_MANIFEST.replace('  - name: script\n    skill: pipelines/script/script-director\n    required_artifacts_in: [proposal_packet]\n    optional_artifacts_in: [research_brief]\n    produces: [script]\n    tools_available: []\n    checkpoint_required: true\n    human_approval_default: true\n', '') : SCRIPT_DEMO_MANIFEST,
    'utf8',
  )
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  if (options.includeScriptSchema !== false) {
    writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  }
}

async function createFixture(options: {
  language?: string
  durationSec?: number
  tts?: ScriptTtsMeasurer
  includeScriptSchema?: boolean
  includeScriptStage?: boolean
  capabilities?: Parameters<typeof proposalDemoCapabilities>[0]
} = {}) {
  const root = makeTempRoot('script')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeScriptEngineRepo(repoDir, {
    includeScriptSchema: options.includeScriptSchema,
    includeScriptStage: options.includeScriptStage,
  })
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const pipeline = new PipelineService({
    repoDir,
    capabilityProbe: { probe: async () => proposalDemoCapabilities(options.capabilities) as unknown as import('./PipelineService').PipelineCapabilitySnapshot },
    now: () => FIXED_NOW,
  })
  const settings = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: options.language ?? 'zh-CN',
    durationSec: options.durationSec ?? 30,
    aspectRatio: '9:16',
    fps: 24,
    budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    researchSources: syntheticResearchSources(),
  }
  const manifestHash = pipeline.loadManifest('script-demo').manifestHash
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构剧本测试项目',
    pipeline: 'script-demo',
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
  const research = new ResearchBriefService({ repo, pipeline, workspace, now: () => FIXED_NOW })
  const proposal = new ProposalService({ repo, pipeline, workspace, research, now: () => FIXED_NOW })
  const measurer: CountingTtsMeasurer = options.tts instanceof Object && 'resetCalls' in options.tts
    ? options.tts as CountingTtsMeasurer
    : createSyntheticTtsMeasurer()
  const tts = options.tts ?? measurer
  const script = new ScriptService({
    repo,
    pipeline,
    workspace,
    proposal,
    research,
    tts,
    now: () => FIXED_NOW,
  })
  return { root, dataRoot, repoDir, projectsRoot, storage, repo, workspace, pipeline, research, proposal, script, project, measurer, tts }
}

type Fixture = Awaited<ReturnType<typeof createFixture>>

async function approveProposal(fixture: Fixture) {
  const projectId = fixture.project.id
  await fixture.research.generate(projectId)
  const proposalResult = await fixture.proposal.generate(projectId)
  const proposalContext = await fixture.proposal.resolveApprovalContext(projectId, 'proposal')
  const before = fixture.repo.getProject(projectId)!
  const approved = await fixture.proposal.finalizeApprovedProposal({
    projectId,
    stageKey: 'proposal',
    stageRevision: 1,
    expectedProjectRevision: before.revision,
    actor: 'reviewer',
    comment: '批准方案以生成剧本',
    renderRuntime: 'hyperframes',
    artifactHash: proposalResult.artifactHash,
    budgetHash: proposalContext.budgetHash,
  })
  return { proposalResult, proposalContext, approved }
}

async function expectScriptError(promise: Promise<unknown>, code: string): Promise<ScriptError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(ScriptError)
    expect((cause as ScriptError).code).toBe(code)
    return cause as ScriptError
  }
  throw new Error(`Expected ScriptError ${code}`)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('ScriptService', () => {
  it('generates a real TTS-measured pending script grounded in authorized research and reads it back', async () => {
    const fixture = await createFixture()
    await approveProposal(fixture)
    const result = await fixture.script.generate(fixture.project.id)
    const script = result.script as Record<string, any>

    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
    expect(result.approvalRequired).toBe(true)
    expect(result.approvalStatus).toBe('pending')
    expect(result.artifact).toMatchObject({
      projectId: fixture.project.id,
      stageKey: 'script',
      type: 'script',
      artifactRevision: 1,
      relativePath: 'artifacts/script.r1.json',
    })
    expect(script.version).toBe('1.0')
    expect(script.sections.length).toBeGreaterThanOrEqual(5)
    expect(script.voice_performance).toMatchObject({
      pacing_profile: 'technical',
      sample_section_id: 'climax-4',
    })
    expect(script.sections[0]).toMatchObject({ id: 'hook-1', label: '钩子' })
    expect(script.sections[script.sections.length - 1]).toMatchObject({ id: 'landing-5', label: '收尾' })
    for (const section of script.sections) {
      expect(section.source_ref).toMatch(/^https:\/\/example\.org\//)
      expect(section.speaker_directions.length).toBeGreaterThan(0)
      expect(Object.keys(section.delivery_cues).length).toBeGreaterThanOrEqual(2)
      expect(section.enhancement_cues.length).toBeGreaterThanOrEqual(1)
      expect(section.end_seconds).toBeGreaterThan(section.start_seconds)
    }
    expect(script.sections[0].start_seconds).toBe(0)
    expect(script.sections[script.sections.length - 1].end_seconds).toBe(script.total_duration_seconds)
    const target = result.targetDurationSeconds
    expect(Math.abs(script.total_duration_seconds - target) / target).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(result.ttsMeasurement).toMatchObject({
      providerId: 'synthetic-measurer',
      language: 'zh-CN',
      isLocal: true,
      timingSource: 'tts-measured',
      corrected: true,
      targetDurationSeconds: target,
    })
    expect((result.ttsMeasurement as Record<string, any>).sections).toHaveLength(script.sections.length)
    expect(fixture.measurer.calls.length).toBeGreaterThanOrEqual(script.sections.length)
    expect(fixture.measurer.calls.some((call) => call.language === 'zh-CN')).toBe(true)
    expect(script.sections.some((section: Record<string, any>) => Array.isArray(section.pronunciation_guides) && section.pronunciation_guides.some((guide: any) => guide.word.includes('%')))).toBe(true)
    expect(script.metadata).toMatchObject({
      generationMode: 'offline-grounded-approved-proposal',
      networkUsed: false,
      paidCalls: false,
      approvalStatus: 'pending',
      targetDurationSeconds: target,
    })
    expect(script.metadata.schemaHashes.script).toHaveLength(64)
    expect(result.artifactHash).toHaveLength(64)
    expect(existsSync(join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'script.r1.json'))).toBe(true)
    expect(fixture.repo.getProject(fixture.project.id)?.status).toBe('awaiting_approval')
    expect(fixture.repo.getStage(fixture.project.id, 'script', 1)?.status).toBe('awaiting_approval')
    expect(fixture.repo.listEvents(fixture.project.id).some((event) => event.eventType === 'script.generated')).toBe(true)
    expect(fixture.repo.listCosts(fixture.project.id)).toHaveLength(0)

    const read = await fixture.script.read(fixture.project.id)
    expect(read.script).toEqual(result.script)
    expect(read.artifactHash).toBe(result.artifactHash)
    expect(read.approvalStatus).toBe('pending')
    const readById = await fixture.script.read(fixture.project.id, result.artifact.id)
    expect(readById.script).toEqual(result.script)

    const artifactPath = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'script.r1.json')
    writeFileSync(artifactPath, readFileSync(artifactPath, 'utf8').replace('钩子', '被篡改'), 'utf8')
    await expectScriptError(fixture.script.read(fixture.project.id), 'SCRIPT_ARTIFACT_INVALID')
  })

  it('requires an approved non-stale proposal and the script stage/schema', async () => {
    const fixture = await createFixture()
    await fixture.research.generate(fixture.project.id)
    await fixture.proposal.generate(fixture.project.id)
    await expectScriptError(fixture.script.generate(fixture.project.id), 'SCRIPT_APPROVAL_REQUIRED')

    const missingSchema = await createFixture({ includeScriptSchema: false })
    await approveProposal(missingSchema)
    await expectScriptError(missingSchema.script.generate(missingSchema.project.id), 'SCRIPT_SCHEMA_UNAVAILABLE')

    const missingStage = await createFixture({ includeScriptStage: false })
    await missingStage.research.generate(missingStage.project.id)
    await missingStage.proposal.generate(missingStage.project.id)
    const context = await missingStage.proposal.resolveApprovalContext(missingStage.project.id, 'proposal')
    const before = missingStage.repo.getProject(missingStage.project.id)!
    await missingStage.proposal.finalizeApprovedProposal({
      projectId: missingStage.project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: before.revision,
      actor: 'reviewer',
      comment: '批准方案',
      renderRuntime: 'hyperframes',
      budgetHash: context.budgetHash,
    })
    await expectScriptError(missingStage.script.generate(missingStage.project.id), 'SCRIPT_STAGE_UNAVAILABLE')
  })

  it('measures Chinese via the injected TTS measurer and rejects TTS failures without writing artifacts', async () => {
    const failingMeasurer: ScriptTtsMeasurer = {
      id: 'failing-tts',
      async measure() {
        throw new ScriptTtsError('SCRIPT_TTS_FAILED', '模拟本地语音失败', true)
      },
    }
    const fixture = await createFixture({ tts: failingMeasurer })
    await approveProposal(fixture)
    await expectScriptError(fixture.script.generate(fixture.project.id), 'SCRIPT_TTS_FAILED')
    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'script' })).toHaveLength(0)
    expect(fixture.repo.getProject(fixture.project.id)?.status).toBe('queued')

    const unavailableMeasurer: ScriptTtsMeasurer = {
      id: 'unavailable-tts',
      async measure() {
        throw new ScriptTtsError('SCRIPT_TTS_UNAVAILABLE', '缺少系统语音包', true)
      },
    }
    const fixture2 = await createFixture({ tts: unavailableMeasurer })
    await approveProposal(fixture2)
    await expectScriptError(fixture2.script.generate(fixture2.project.id), 'SCRIPT_TTS_UNAVAILABLE')
    expect(fixture2.repo.listArtifacts(fixture2.project.id, { type: 'script' })).toHaveLength(0)
  })

  it('approves with hash checks and enforces downstream script approval guard', async () => {
    const fixture = await createFixture()
    await approveProposal(fixture)
    const generated = await fixture.script.generate(fixture.project.id)
    const context = await fixture.script.resolveApprovalContext(fixture.project.id, 'script')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!

    const badArtifactHash = await expectScriptError(
      fixture.script.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: projectBefore.revision,
        actor: 'reviewer',
        comment: '哈希错误',
        artifactHash: '0'.repeat(64),
        budgetHash: context.budgetHash,
      }),
      'APPROVAL_HASH_MISMATCH',
    )
    expect(badArtifactHash.details?.field).toBe('artifactHash')
    const badBudgetHash = await expectScriptError(
      fixture.script.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: projectBefore.revision,
        actor: 'reviewer',
        comment: '预算哈希错误',
        artifactHash: context.artifactHash,
        budgetHash: '1'.repeat(64),
      }),
      'APPROVAL_HASH_MISMATCH',
    )
    expect(badBudgetHash.details?.field).toBe('budgetHash')
    await expectScriptError(
      fixture.script.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: projectBefore.revision - 1,
        actor: 'reviewer',
        comment: '过期 revision',
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
      }),
      'REVISION_CONFLICT',
    )
    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'script' })).toHaveLength(1)
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'script' })).toHaveLength(0)

    const approved = await fixture.script.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'script',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '批准剧本',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.networkUsed).toBe(false)
    expect(approved.paidCalls).toBe(false)
    expect(approved.approval).toMatchObject({ decision: 'approved', stageKey: 'script', artifactHash: context.artifactHash })
    expect(approved.reviewedArtifactHash).toBe(generated.artifactHash)
    expect(approved.approvedArtifactHash).toHaveLength(64)
    expect(approved.scriptRevision).toBe(2)
    expect(approved.artifact).toMatchObject({ artifactRevision: 2, relativePath: 'artifacts/script.r2.json' })
    expect((approved.script.metadata as Record<string, any>)).toMatchObject({
      generationMode: 'approved-script',
      sourceGenerationMode: 'offline-grounded-approved-proposal',
      approvalStatus: 'approved',
      reviewedArtifactHash: generated.artifactHash,
      approvalId: approved.approval.id,
    })
    expect(fixture.repo.getStage(fixture.project.id, 'script', 1)).toMatchObject({ status: 'approved', checkpointHash: approved.approvedArtifactHash })
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'queued', currentStage: 'script' })
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'script' })).toHaveLength(1)
    expect(fixture.repo.listApprovals(fixture.project.id, { decision: 'approved' } as never)).toBeDefined()
    const readApproved = await fixture.script.read(fixture.project.id)
    expect(readApproved.approvalStatus).toBe('approved')
    expect(readApproved.scriptRevision).toBe(2)

    await expect(fixture.script.assertStageAllowed(fixture.project.id, 'scene_plan')).resolves.toBeUndefined()
    await expectScriptError(fixture.script.resolveApprovalContext(fixture.project.id, 'script'), 'SCRIPT_APPROVAL_INVALID')
  })

  it('editing creates a new pending revision that preserves old files and invalidates approval', async () => {
    const fixture = await createFixture()
    await approveProposal(fixture)
    const generated = await fixture.script.generate(fixture.project.id)
    const context = await fixture.script.resolveApprovalContext(fixture.project.id, 'script')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    const approved = await fixture.script.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'script',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '批准剧本',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    await fixture.script.assertStageAllowed(fixture.project.id, 'scene_plan')

    const edited = clone(generated.script) as Record<string, any>
    const last = edited.sections[edited.sections.length - 1]
    last.text = `${last.text}再看一眼来源。`
    if (last.delivery_cues?.provider_text) last.delivery_cues.provider_text = last.text
    last.speaker_directions = `${last.speaker_directions}（修订）`
    const editedResult = await fixture.script.revise(fixture.project.id, approved.artifact.id, edited, { expectedArtifactRevision: 2 })
    const revisedScript = editedResult.script as Record<string, any>
    expect(editedResult.previousArtifactId).toBe(approved.artifact.id)
    expect(editedResult.previousArtifactRevision).toBe(2)
    expect(editedResult.artifact).toMatchObject({ artifactRevision: 3, relativePath: 'artifacts/script.r3.json' })
    expect(editedResult.approvalStatus).toBe('pending')
    expect(editedResult.scriptRevision).toBe(3)
    expect(revisedScript.sections[revisedScript.sections.length - 1].speaker_directions).toContain('（修订）')
    expect(revisedScript.metadata).toMatchObject({
      generationMode: 'user-edited',
      approvalStatus: 'pending',
      previousArtifactId: approved.artifact.id,
      previousArtifactRevision: 2,
    })
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'awaiting_approval', currentStage: 'script' })
    expect(fixture.repo.getStage(fixture.project.id, 'script', 1)?.status).toBe('awaiting_approval')
    const artifactDir = join(fixture.projectsRoot, fixture.project.id, 'artifacts')
    expect(existsSync(join(artifactDir, 'script.r1.json'))).toBe(true)
    expect(existsSync(join(artifactDir, 'script.r2.json'))).toBe(true)
    expect(existsSync(join(artifactDir, 'script.r3.json'))).toBe(true)
    expect(fixture.measurer.calls.length).toBeGreaterThanOrEqual(scriptSectionCount(generated.script) * 2)
    await expectScriptError(fixture.script.assertStageAllowed(fixture.project.id, 'scene_plan'), 'SCRIPT_APPROVAL_REQUIRED')

    const stalePatch = await expectScriptError(
      fixture.script.revise(fixture.project.id, approved.artifact.id, edited, { expectedArtifactRevision: 2 }),
      'REVISION_CONFLICT',
    )
    expect(stalePatch.code).toBe('REVISION_CONFLICT')
    const oldTarget = await expectScriptError(
      fixture.script.revise(fixture.project.id, generated.artifact.id, edited),
      'REVISION_CONFLICT',
    )
    expect(oldTarget.code).toBe('REVISION_CONFLICT')

    const rejected = await fixture.script.rejectScript({
      projectId: fixture.project.id,
      stageKey: 'script',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '需要再改文案',
      artifactHash: editedResult.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(rejected.decision).toBe('rejected')
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'draft', currentStage: 'script' })
    expect(fixture.repo.getStage(fixture.project.id, 'script', 1)?.status).toBe('pending')
    expect((await fixture.script.read(fixture.project.id)).approvalStatus).toBe('rejected')
    await expectScriptError(fixture.script.assertStageAllowed(fixture.project.id, 'scene_plan'), 'SCRIPT_APPROVAL_REQUIRED')
    const rejectedContext = await fixture.script.resolveApprovalContext(fixture.project.id, 'script')
    await expectScriptError(
      fixture.script.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: rejectedContext.project.revision,
        actor: 'reviewer',
        comment: '拒绝后直接审批应失败',
        artifactHash: rejectedContext.artifactHash,
        budgetHash: rejectedContext.budgetHash,
      }),
      'INVALID_STATE',
    )
  })

  it('rejects abnormal edited scripts without writing new artifacts or advancing', async () => {
    const fixture = await createFixture()
    await approveProposal(fixture)
    const generated = await fixture.script.generate(fixture.project.id)
    const latest = generated.artifact
    const artifactCountBefore = fixture.repo.listArtifacts(fixture.project.id, { type: 'script' }).length

    const invalidSchema = clone(generated.script) as Record<string, any>
    invalidSchema.version = '2.0'
    await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, invalidSchema), 'SCRIPT_SCHEMA_INVALID')

    const extraProperty = clone(generated.script) as Record<string, any>
    extraProperty.sections[0].unexpected_field = true
    await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, extraProperty), 'SCRIPT_SCHEMA_INVALID')

    const unauthorizedSource = clone(generated.script) as Record<string, any>
    unauthorizedSource.sections[0].source_ref = 'https://example.org/unauthorized'
    await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, unauthorizedSource), 'SCRIPT_CITATION_MISSING')

    const invalidArc = clone(generated.script) as Record<string, any>
    invalidArc.sections[0].id = 's1'
    invalidArc.sections[0].label = '第一段'
    await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, invalidArc), 'SCRIPT_QUALITY_INSUFFICIENT')

    const missingPronunciation = clone(generated.script) as Record<string, any>
    const percentSection = missingPronunciation.sections.find((section: Record<string, any>) => section.text.includes('%'))
    expect(percentSection).toBeTruthy()
    percentSection.pronunciation_guides = []
    const pronunciationError = await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, missingPronunciation), 'SCRIPT_QUALITY_INSUFFICIENT')
    expect(pronunciationError.details?.reason).toBe('pronunciation_guide_missing')

    const tooLong = clone(generated.script) as Record<string, any>
    for (const section of tooLong.sections) section.text = `${section.text}${'加长内容'.repeat(60)}`
    const longError = await expectScriptError(fixture.script.revise(fixture.project.id, latest.id, tooLong), 'SCRIPT_QUALITY_INSUFFICIENT')
    expect(longError.details?.reason).toBe('duration_out_of_tolerance')

    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'script' })).toHaveLength(artifactCountBefore)
    expect(fixture.repo.getProject(fixture.project.id)?.status).toBe('awaiting_approval')
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'script' })).toHaveLength(0)
    await expectScriptError(fixture.script.assertStageAllowed(fixture.project.id, 'scene_plan'), 'SCRIPT_APPROVAL_REQUIRED')
  })

  it('marks pending approval stale when project settings or approved proposal inputs change', async () => {
    const fixture = await createFixture()
    await approveProposal(fixture)
    const generated = await fixture.script.generate(fixture.project.id)
    const project = fixture.repo.getProject(fixture.project.id)!
    fixture.repo.updateProject(fixture.project.id, project.revision, {
      settings: { ...project.settings, topic: '虚构主题：修改后的主题' },
    })
    const stale = await expectScriptError(fixture.script.resolveApprovalContext(fixture.project.id, 'script'), 'SCRIPT_STALE')
    expect(stale.code).toBe('SCRIPT_STALE')
    await expectScriptError(
      fixture.script.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
        actor: 'reviewer',
        comment: '过期输入',
        artifactHash: generated.artifactHash,
      }),
      'SCRIPT_STALE',
    )
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'script' })).toHaveLength(0)
  })

  it('supports English scripts and generates pronunciation guides for percentages and acronyms', async () => {
    const fixture = await createFixture({ language: 'en-US', durationSec: 30 })
    await approveProposal(fixture)
    const result = await fixture.script.generate(fixture.project.id)
    const script = result.script as Record<string, any>
    expect(script.sections[0]).toMatchObject({ id: 'hook-1', label: 'Hook' })
    expect(script.sections[script.sections.length - 1]).toMatchObject({ id: 'landing-5', label: 'Landing' })
    expect(fixture.measurer.calls.every((call) => call.language === 'en-US')).toBe(true)
    const percentSection = script.sections.find((section: Record<string, any>) => section.text.includes('%'))
    expect(percentSection).toBeTruthy()
    expect(percentSection.pronunciation_guides.some((guide: any) => guide.word.endsWith('%') && guide.phonetic.includes('percent'))).toBe(true)
    expect(script.voice_performance.performance_intent).toContain('tone')
  })

  it.skipIf(!hasRealEngine)('generates a real script valid against installed upstream schema with real local TTS measurement', async () => {
    const root = makeTempRoot('script-real')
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
      title: '真实上游剧本测试项目',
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
    const localMeasurer = new LocalSapiNarrationMeasurer()
    const script = new ScriptService({
      repo,
      pipeline,
      workspace,
      proposal,
      research,
      tts: localMeasurer,
      now: () => FIXED_NOW,
    })
    await research.generate(project.id)
    const proposalResult = await proposal.generate(project.id)
    const proposalContext = await proposal.resolveApprovalContext(project.id, 'proposal')
    await proposal.finalizeApprovedProposal({
      projectId: project.id,
      stageKey: 'proposal',
      stageRevision: 1,
      expectedProjectRevision: repo.getProject(project.id)!.revision,
      actor: 'reviewer',
      comment: '批准真实上游方案',
      renderRuntime: 'hyperframes',
      artifactHash: proposalResult.artifactHash,
      budgetHash: proposalContext.budgetHash,
    })
    const result = await script.generate(project.id)
    const parsed = result.script as Record<string, any>
    expect(result.artifact).toMatchObject({ type: 'script', stageKey: 'script' })
    expect(parsed.version).toBe('1.0')
    expect(parsed.sections.length).toBeGreaterThanOrEqual(3)
    expect((result.artifact.metadata as Record<string, any>).schemaHashes.script).toHaveLength(64)
    const target = result.targetDurationSeconds
    expect(Math.abs(parsed.total_duration_seconds - target) / target).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(result.ttsMeasurement).toMatchObject({
      providerId: 'windows-sapi',
      timingSource: 'tts-measured',
      corrected: true,
      language: 'zh-CN',
      isLocal: true,
    })
    expect((result.ttsMeasurement as Record<string, any>).sections).toHaveLength(parsed.sections.length)
    for (const section of (result.ttsMeasurement as Record<string, any>).sections) {
      expect(section.speechSeconds).toBeGreaterThan(0)
    }
    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
  }, 180_000)
})

function scriptSectionCount(script: Record<string, unknown>): number {
  return Array.isArray(script.sections) ? script.sections.length : 0
}
