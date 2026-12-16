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
import {
  DECISION_LOG_SYNTHETIC_SCHEMA,
  PROPOSAL_DEMO_MANIFEST,
  PROPOSAL_PACKET_SYNTHETIC_SCHEMA,
  proposalDemoCapabilities,
} from './Proposal.fixtures'
import { ResearchBriefService } from './ResearchBrief'
import {
  RESEARCH_BRIEF_SYNTHETIC_SCHEMA,
  syntheticResearchSources,
} from './ResearchBrief.fixtures'
import { ScriptService } from './Script'
import {
  SCRIPT_DEMO_MANIFEST,
  SCRIPT_MANIFEST_SCHEMA,
  SCRIPT_SYNTHETIC_SCHEMA,
  createSyntheticTtsMeasurer,
} from './Script.fixtures'
import { LocalSapiNarrationMeasurer } from './ScriptTts'
import {
  SCENE_PLAN_DEMO_MANIFEST,
  SCENE_PLAN_SYNTHETIC_SCHEMA,
} from './ScenePlan.fixtures'
import { ScenePlanError, ScenePlanService } from './ScenePlan'

const roots: string[] = []
const storages: Array<{ close: () => void }> = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py')) && existsSync(REAL_PYTHON)
const FIXED_NOW = new Date('2026-12-15T08:00:00.000Z')

const ALL_TOOLS: Record<string, boolean> = {
  tts_selector: true,
  image_selector: true,
  video_selector: true,
  music_gen: true,
  diagram_gen: true,
  code_snippet: true,
  math_animate: true,
  video_compose: true,
  audio_mixer: true,
  video_stitch: true,
}

const SCENE_PLAN_STAGE_BLOCK = `  - name: scene_plan
    skill: pipelines/scene-plan/scene-plan-director
    required_artifacts_in: [script]
    optional_artifacts_in: [proposal_packet]
    produces: [scene_plan]
    tools_available: []
    checkpoint_required: true
    human_approval_default: true
`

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

function writeScenePlanEngineRepo(
  repoDir: string,
  options: { includeScenePlanSchema?: boolean; includeScenePlanStage?: boolean } = {},
): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(
    join(repoDir, 'pipeline_defs', 'scene-plan-demo.yaml'),
    options.includeScenePlanStage === false
      ? SCENE_PLAN_DEMO_MANIFEST.replace(SCENE_PLAN_STAGE_BLOCK, '')
      : SCENE_PLAN_DEMO_MANIFEST,
    'utf8',
  )
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'script-demo.yaml'), SCRIPT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  if (options.includeScenePlanSchema !== false) {
    writeFileSync(
      join(repoDir, 'schemas', 'artifacts', 'scene_plan.schema.json'),
      JSON.stringify(SCENE_PLAN_SYNTHETIC_SCHEMA, null, 2),
      'utf8',
    )
  }
}

async function createFixture(options: {
  language?: string
  durationSec?: number
  includeScenePlanSchema?: boolean
  includeScenePlanStage?: boolean
  capabilities?: Parameters<typeof proposalDemoCapabilities>[0]
  characterReferences?: Array<Record<string, unknown>>
} = {}) {
  const root = makeTempRoot('scene-plan')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeScenePlanEngineRepo(repoDir, {
    includeScenePlanSchema: options.includeScenePlanSchema,
    includeScenePlanStage: options.includeScenePlanStage,
  })
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const capabilitiesOptions = options.capabilities ?? { tools: ALL_TOOLS }
  const pipeline = new PipelineService({
    repoDir,
    capabilityProbe: {
      probe: async () => proposalDemoCapabilities(capabilitiesOptions) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
    },
    now: () => FIXED_NOW,
  })
  const settings: Record<string, unknown> = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: options.language ?? 'zh-CN',
    durationSec: options.durationSec ?? 30,
    aspectRatio: '9:16',
    fps: 24,
    budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    researchSources: syntheticResearchSources(),
  }
  if (options.characterReferences) settings.characterReferences = options.characterReferences
  const manifest = pipeline.loadManifest('scene-plan-demo')
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构分镜计划测试项目',
    pipeline: 'scene-plan-demo',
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
  const script = new ScriptService({
    repo,
    pipeline,
    workspace,
    proposal,
    research,
    tts: createSyntheticTtsMeasurer(),
    now: () => FIXED_NOW,
  })
  const scenePlan = new ScenePlanService({
    repo,
    pipeline,
    workspace,
    proposal,
    script,
    now: () => FIXED_NOW,
  })
  return {
    root,
    dataRoot,
    repoDir,
    projectsRoot,
    storage,
    repo,
    workspace,
    pipeline,
    research,
    proposal,
    script,
    scenePlan,
    project,
    settings,
    capabilitiesOptions,
  }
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
    comment: '批准方案以生成分镜计划',
    renderRuntime: 'hyperframes',
    artifactHash: proposalResult.artifactHash,
    budgetHash: proposalContext.budgetHash,
  })
  return { proposalResult, proposalContext, approved }
}

async function approveScript(fixture: Fixture) {
  const proposal = await approveProposal(fixture)
  const projectId = fixture.project.id
  const generated = await fixture.script.generate(projectId)
  const context = await fixture.script.resolveApprovalContext(projectId, 'script')
  const before = fixture.repo.getProject(projectId)!
  const approved = await fixture.script.finalizeApproval({
    projectId,
    stageKey: 'script',
    stageRevision: 1,
    expectedProjectRevision: before.revision,
    actor: 'reviewer',
    comment: '批准剧本以生成分镜计划',
    artifactHash: generated.artifactHash,
    budgetHash: context.budgetHash,
  })
  return { ...proposal, scriptGenerated: generated, scriptContext: context, scriptApproved: approved }
}

async function expectScenePlanError(promise: Promise<unknown>, code: string): Promise<ScenePlanError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(ScenePlanError)
    expect((cause as ScenePlanError).code).toBe(code)
    return cause as ScenePlanError
  }
  throw new Error(`Expected ScenePlanError ${code}`)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('ScenePlanService', () => {
  it('generates a schema-valid contiguous pending scene plan with stable scene IDs and provider-bound assets', async () => {
    const fixture = await createFixture()
    await approveScript(fixture)
    const result = await fixture.scenePlan.generate(fixture.project.id)
    const plan = result.scenePlan as Record<string, any>
    const scenes = plan.scenes as Array<Record<string, any>>
    const script = (await fixture.script.read(fixture.project.id)).script as Record<string, any>
    const scriptSections = script.sections as Array<Record<string, any>>

    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
    expect(result.approvalRequired).toBe(true)
    expect(result.approvalStatus).toBe('pending')
    expect(result.artifact).toMatchObject({
      projectId: fixture.project.id,
      stageKey: 'scene_plan',
      type: 'scene_plan',
      artifactRevision: 1,
      relativePath: 'artifacts/scene_plan.r1.json',
    })
    expect(plan.version).toBe('1.0')
    expect(scenes.length).toBeGreaterThanOrEqual(5)
    expect(new Set(scenes.map((scene) => scene.id)).size).toBe(scenes.length)
    scenes.forEach((scene, index) => expect(scene.id).toBe(`scene-${index + 1}`))
    expect(scenes[0].start_seconds).toBe(0)
    expect(scenes[scenes.length - 1].end_seconds).toBe(script.total_duration_seconds)
    for (let index = 1; index < scenes.length; index += 1) {
      expect(scenes[index].start_seconds).toBeCloseTo(scenes[index - 1].end_seconds, 6)
    }
    const target = result.targetDurationSeconds
    expect(Math.abs(script.total_duration_seconds - target) / target).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(new Set(scenes.map((scene) => scene.script_section_id))).toEqual(new Set(scriptSections.map((section) => section.id)))
    const distinctTypes = new Set(scenes.map((scene) => scene.type))
    expect(distinctTypes.size).toBeGreaterThanOrEqual(3)
    for (let index = 2; index < scenes.length; index += 1) {
      expect(scenes[index].type === scenes[index - 1].type && scenes[index].type === scenes[index - 2].type).toBe(false)
    }
    expect(scenes.filter((scene) => scene.hero_moment === true)).toHaveLength(1)
    for (const scene of scenes) {
      expect(scene.type).toBeTruthy()
      expect(scene.description.length).toBeGreaterThanOrEqual(6)
      expect(scene.framing).toContain('9:16')
      for (const field of ['movement', 'transition_in', 'transition_out', 'overlay_notes', 'shot_intent', 'information_role', 'narrative_role']) {
        expect(typeof scene[field]).toBe('string')
        expect(scene[field].length).toBeGreaterThan(0)
      }
      expect(scene.shot_language).toMatchObject({
        shot_size: expect.any(String),
        camera_movement: expect.any(String),
        lighting_key: expect.any(String),
        depth_of_field: expect.any(String),
        color_temperature: expect.any(String),
      })
      expect(typeof scene.shot_language.lens_mm).toBe('number')
      expect(Array.isArray(scene.texture_keywords)).toBe(true)
      expect(scene.texture_keywords.length).toBeGreaterThan(0)
      expect(Array.isArray(scene.required_assets)).toBe(true)
      expect(scene.required_assets.length).toBeGreaterThan(0)
      for (const asset of scene.required_assets) {
        expect(asset.type).toBeTruthy()
        expect(asset.description).toBeTruthy()
        expect(['generate', 'source', 'provided', 'record']).toContain(asset.source)
        expect(asset.tool).toBeTruthy()
        expect(asset.provider).toBeTruthy()
      }
    }
    expect(result.variation).toMatchObject({ verdict: 'strong', score: 0, violations: [] })
    expect(result.cueCoverage).toMatchObject({
      sections_total: scriptSections.length,
      sections_covered: scriptSections.length,
    })
    expect(result.variation).toEqual(plan.metadata.variation)
    expect(plan.metadata).toMatchObject({
      generationMode: 'offline-grounded-approved-script',
      networkUsed: false,
      paidCalls: false,
      approvalStatus: 'pending',
      targetDurationSeconds: target,
      aspectRatio: '9:16',
      fps: 24,
      scenePlanRevision: 1,
    })
    expect(plan.metadata.schemaHashes.scene_plan).toHaveLength(64)
    const providers = plan.metadata.availableAssetProviders as Record<string, string>
    expect(providers.render_runtime).toBe('hyperframes')
    expect(providers.image_selector).toBe('selector')
    expect(providers.tts_selector).toBe('selector')
    for (const scene of scenes) {
      for (const asset of scene.required_assets) {
        expect(asset.provider).toBe(providers[asset.tool])
        expect(providers[asset.tool]).toBeTruthy()
      }
    }
    expect(result.artifactHash).toHaveLength(64)
    expect(existsSync(join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'scene_plan.r1.json'))).toBe(true)
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'awaiting_approval', currentStage: 'scene_plan' })
    expect(fixture.repo.getStage(fixture.project.id, 'scene_plan', 1)?.status).toBe('awaiting_approval')
    expect(fixture.repo.listEvents(fixture.project.id).some((event) => event.eventType === 'scene_plan.generated')).toBe(true)
    expect(fixture.repo.listCosts(fixture.project.id)).toHaveLength(0)

    const read = await fixture.scenePlan.read(fixture.project.id)
    expect(read.scenePlan).toEqual(result.scenePlan)
    expect(read.artifactHash).toBe(result.artifactHash)
    expect(read.approvalStatus).toBe('pending')
    const readById = await fixture.scenePlan.read(fixture.project.id, result.artifact.id)
    expect(readById.scenePlan).toEqual(result.scenePlan)
    const readScene = await fixture.scenePlan.read(fixture.project.id, undefined, 'scene-2')
    expect(readScene.scene).toEqual(scenes[1])
    expect(readScene.sceneId).toBe('scene-2')
    expect(readScene.sceneIndex).toBe(1)
    expect(readScene.sceneCount).toBe(scenes.length)
    const unknownScene = await expectScenePlanError(fixture.scenePlan.read(fixture.project.id, undefined, 'scene-999'), 'SCENE_PLAN_UNKNOWN_REFERENCE')
    expect(unknownScene.details?.reason).toBe('unknown_scene_id')

    const artifactPath = join(fixture.projectsRoot, fixture.project.id, 'artifacts', 'scene_plan.r1.json')
    writeFileSync(artifactPath, readFileSync(artifactPath, 'utf8').replace('分镜', '被篡改'), 'utf8')
    await expectScenePlanError(fixture.scenePlan.read(fixture.project.id), 'SCENE_PLAN_ARTIFACT_INVALID')
  })

  it('requires an approved non-stale script and the scene_plan stage and schema', async () => {
    const fixture = await createFixture()
    await fixture.research.generate(fixture.project.id)
    await fixture.proposal.generate(fixture.project.id)
    await expectScenePlanError(fixture.scenePlan.generate(fixture.project.id), 'SCENE_PLAN_BLOCKED')

    const pendingScript = await createFixture()
    await approveProposal(pendingScript)
    await pendingScript.script.generate(pendingScript.project.id)
    const blocked = await expectScenePlanError(pendingScript.scenePlan.generate(pendingScript.project.id), 'SCENE_PLAN_BLOCKED')
    expect(blocked.details?.reason).toBe('script_not_approved')

    const missingSchema = await createFixture({ includeScenePlanSchema: false })
    await approveScript(missingSchema)
    await expectScenePlanError(missingSchema.scenePlan.generate(missingSchema.project.id), 'SCENE_PLAN_SCHEMA_UNAVAILABLE')

    const missingStage = await createFixture({ includeScenePlanStage: false })
    await approveScript(missingStage)
    await expectScenePlanError(missingStage.scenePlan.generate(missingStage.project.id), 'SCENE_PLAN_STAGE_UNAVAILABLE')
  })

  it('never references unavailable asset tools and falls back to the approved render runtime', async () => {
    const fixture = await createFixture({
      durationSec: 45,
      capabilities: {
        tools: {
          ...ALL_TOOLS,
          image_selector: false,
          video_selector: false,
          diagram_gen: false,
          code_snippet: false,
          math_animate: false,
        },
      },
    })
    await approveScript(fixture)
    const result = await fixture.scenePlan.generate(fixture.project.id)
    const plan = result.scenePlan as Record<string, any>
    const providers = plan.metadata.availableAssetProviders as Record<string, string>
    expect(providers.image_selector).toBeUndefined()
    expect(providers.video_selector).toBeUndefined()
    expect(providers.diagram_gen).toBeUndefined()
    expect(providers.code_snippet).toBeUndefined()
    expect(providers.render_runtime).toBe('hyperframes')
    for (const scene of plan.scenes as Array<Record<string, any>>) {
      for (const asset of scene.required_assets) {
        expect(providers[asset.tool]).toBeTruthy()
        expect(['image_selector', 'video_selector', 'diagram_gen', 'code_snippet', 'math_animate']).not.toContain(asset.tool)
        expect(asset.provider).toBe(providers[asset.tool])
      }
    }
    expect(result.variation).toMatchObject({ violations: [] })

    await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, result.artifact.id, (() => {
        const edited = clone(plan)
        edited.scenes[0].required_assets = [{
          type: 'image',
          description: '需要图片素材',
          source: 'generate',
          tool: 'image_selector',
          provider: 'selector',
        }]
        return edited
      })()),
      'SCENE_PLAN_PROVIDER_UNAVAILABLE',
    )
    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'scene_plan' })).toHaveLength(1)
  })

  it('approves with hash checks and enforces the downstream scene_plan guard', async () => {
    const fixture = await createFixture()
    await approveScript(fixture)
    const generated = await fixture.scenePlan.generate(fixture.project.id)
    const context = await fixture.scenePlan.resolveApprovalContext(fixture.project.id, 'scene_plan')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!

    const badArtifactHash = await expectScenePlanError(
      fixture.scenePlan.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'scene_plan',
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
    const badBudgetHash = await expectScenePlanError(
      fixture.scenePlan.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'scene_plan',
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
    await expectScenePlanError(
      fixture.scenePlan.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: projectBefore.revision - 1,
        actor: 'reviewer',
        comment: '过期 revision',
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
      }),
      'REVISION_CONFLICT',
    )
    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'scene_plan' })).toHaveLength(1)
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'scene_plan' })).toHaveLength(0)

    const approved = await fixture.scenePlan.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'scene_plan',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '批准分镜计划',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.networkUsed).toBe(false)
    expect(approved.paidCalls).toBe(false)
    expect(approved.approval).toMatchObject({ decision: 'approved', stageKey: 'scene_plan', artifactHash: context.artifactHash })
    expect(approved.reviewedArtifactHash).toBe(generated.artifactHash)
    expect(approved.approvedArtifactHash).toHaveLength(64)
    expect(approved.scenePlanRevision).toBe(2)
    expect(approved.artifact).toMatchObject({ artifactRevision: 2, relativePath: 'artifacts/scene_plan.r2.json' })
    expect((approved.scenePlan.metadata as Record<string, any>)).toMatchObject({
      generationMode: 'approved-scene-plan',
      sourceGenerationMode: 'offline-grounded-approved-script',
      approvalStatus: 'approved',
      reviewedArtifactHash: generated.artifactHash,
      approvalId: approved.approval.id,
    })
    expect(fixture.repo.getStage(fixture.project.id, 'scene_plan', 1)).toMatchObject({
      status: 'approved',
      checkpointHash: approved.approvedArtifactHash,
    })
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'queued', currentStage: 'scene_plan' })
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'scene_plan' })).toHaveLength(1)
    const readApproved = await fixture.scenePlan.read(fixture.project.id)
    expect(readApproved.approvalStatus).toBe('approved')
    expect(readApproved.scenePlanRevision).toBe(2)

    await expect(fixture.scenePlan.assertStageAllowed(fixture.project.id, 'assets')).resolves.toBeUndefined()
    await expectScenePlanError(fixture.scenePlan.resolveApprovalContext(fixture.project.id, 'scene_plan'), 'SCENE_PLAN_APPROVAL_INVALID')
  })

  it('editing creates a new pending revision that preserves old files and invalidates approval, and reject resets state', async () => {
    const fixture = await createFixture()
    await approveScript(fixture)
    const generated = await fixture.scenePlan.generate(fixture.project.id)
    const context = await fixture.scenePlan.resolveApprovalContext(fixture.project.id, 'scene_plan')
    const projectBefore = fixture.repo.getProject(fixture.project.id)!
    const approved = await fixture.scenePlan.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'scene_plan',
      stageRevision: 1,
      expectedProjectRevision: projectBefore.revision,
      actor: 'reviewer',
      comment: '批准分镜计划',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    await fixture.scenePlan.assertStageAllowed(fixture.project.id, 'assets')

    const edited = clone(generated.scenePlan) as Record<string, any>
    edited.scenes[0].description = `${edited.scenes[0].description} 修订说明。`
    edited.metadata.userNote = '保留的用户备注'
    const editedResult = await fixture.scenePlan.revise(fixture.project.id, approved.artifact.id, edited, { expectedArtifactRevision: 2 })
    const revisedPlan = editedResult.scenePlan as Record<string, any>
    expect(editedResult.previousArtifactId).toBe(approved.artifact.id)
    expect(editedResult.previousArtifactRevision).toBe(2)
    expect(editedResult.artifact).toMatchObject({ artifactRevision: 3, relativePath: 'artifacts/scene_plan.r3.json' })
    expect(editedResult.approvalStatus).toBe('pending')
    expect(editedResult.scenePlanRevision).toBe(3)
    expect(revisedPlan.scenes[0].description).toContain('修订说明。')
    expect(revisedPlan.metadata).toMatchObject({
      generationMode: 'user-edited',
      approvalStatus: 'pending',
      previousArtifactId: approved.artifact.id,
      previousArtifactRevision: 2,
      userNote: '保留的用户备注',
    })
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'awaiting_approval', currentStage: 'scene_plan' })
    expect(fixture.repo.getStage(fixture.project.id, 'scene_plan', 1)?.status).toBe('awaiting_approval')
    const artifactDir = join(fixture.projectsRoot, fixture.project.id, 'artifacts')
    expect(existsSync(join(artifactDir, 'scene_plan.r1.json'))).toBe(true)
    expect(existsSync(join(artifactDir, 'scene_plan.r2.json'))).toBe(true)
    expect(existsSync(join(artifactDir, 'scene_plan.r3.json'))).toBe(true)
    await expectScenePlanError(fixture.scenePlan.assertStageAllowed(fixture.project.id, 'assets'), 'SCENE_PLAN_APPROVAL_REQUIRED')

    await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, approved.artifact.id, edited, { expectedArtifactRevision: 2 }),
      'REVISION_CONFLICT',
    )
    await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, generated.artifact.id, edited),
      'REVISION_CONFLICT',
    )

    const rejected = await fixture.scenePlan.rejectPlan({
      projectId: fixture.project.id,
      stageKey: 'scene_plan',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '需要再改分镜',
      artifactHash: editedResult.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(rejected.decision).toBe('rejected')
    expect(fixture.repo.getProject(fixture.project.id)).toMatchObject({ status: 'draft', currentStage: 'scene_plan' })
    expect(fixture.repo.getStage(fixture.project.id, 'scene_plan', 1)?.status).toBe('pending')
    expect((await fixture.scenePlan.read(fixture.project.id)).approvalStatus).toBe('rejected')
    await expectScenePlanError(fixture.scenePlan.assertStageAllowed(fixture.project.id, 'assets'), 'SCENE_PLAN_APPROVAL_REQUIRED')
    const rejectedContext = await fixture.scenePlan.resolveApprovalContext(fixture.project.id, 'scene_plan')
    await expectScenePlanError(
      fixture.scenePlan.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'scene_plan',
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

  it('rejects abnormal edited plans without writing new artifacts or advancing', async () => {
    const fixture = await createFixture()
    await approveScript(fixture)
    const generated = await fixture.scenePlan.generate(fixture.project.id)
    const latest = generated.artifact
    const artifactCountBefore = fixture.repo.listArtifacts(fixture.project.id, { type: 'scene_plan' }).length

    const invalidVersion = clone(generated.scenePlan) as Record<string, any>
    invalidVersion.version = '2.0'
    await expectScenePlanError(fixture.scenePlan.revise(fixture.project.id, latest.id, invalidVersion), 'SCENE_PLAN_SCHEMA_INVALID')

    const extraProperty = clone(generated.scenePlan) as Record<string, any>
    extraProperty.scenes[0].unexpected_field = true
    await expectScenePlanError(fixture.scenePlan.revise(fixture.project.id, latest.id, extraProperty), 'SCENE_PLAN_SCHEMA_INVALID')

    const missingAssets = clone(generated.scenePlan) as Record<string, any>
    missingAssets.scenes[0].required_assets = []
    const missingAssetsError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, missingAssets),
      'SCENE_PLAN_QUALITY_INSUFFICIENT',
    )
    expect(missingAssetsError.details?.reason).toBe('required_assets_missing')

    const unknownAsset = clone(generated.scenePlan) as Record<string, any>
    unknownAsset.scenes[0].required_assets = [{ type: 'hologram', description: '未知素材', source: 'generate', tool: 'diagram_gen', provider: 'local' }]
    const unknownAssetError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, unknownAsset),
      'SCENE_PLAN_UNKNOWN_REFERENCE',
    )
    expect(unknownAssetError.details?.reason).toBe('unknown_asset_type')

    const disallowedTool = clone(generated.scenePlan) as Record<string, any>
    disallowedTool.scenes[0].required_assets = [{ type: 'diagram', description: '结构图', source: 'generate', tool: 'fake_tool', provider: 'local' }]
    const disallowedToolError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, disallowedTool),
      'SCENE_PLAN_UNKNOWN_REFERENCE',
    )
    expect(disallowedToolError.details?.reason).toBe('asset_tool_not_allowed')

    const providerMismatch = clone(generated.scenePlan) as Record<string, any>
    providerMismatch.scenes[0].required_assets[0].provider = 'wrong-provider'
    const providerMismatchError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, providerMismatch),
      'SCENE_PLAN_PROVIDER_UNAVAILABLE',
    )
    expect(providerMismatchError.details?.reason).toBe('provider_mismatch')

    const timelineGap = clone(generated.scenePlan) as Record<string, any>
    timelineGap.scenes[1].start_seconds = Number(timelineGap.scenes[1].start_seconds) + 0.2
    const timelineGapError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, timelineGap),
      'SCENE_PLAN_TIMELINE_INVALID',
    )
    expect(timelineGapError.details?.reason).toBe('timeline_gap')

    const outOfBounds = clone(generated.scenePlan) as Record<string, any>
    const scenes = outOfBounds.scenes as Array<Record<string, any>>
    scenes[scenes.length - 1].end_seconds = Number(scenes[scenes.length - 1].end_seconds) + 5
    const outOfBoundsError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, outOfBounds),
      'SCENE_PLAN_TIMELINE_INVALID',
    )
    expect(outOfBoundsError.details?.reason).toBe('scene_out_of_bounds')

    const homogeneousTypes = clone(generated.scenePlan) as Record<string, any>
    for (const scene of homogeneousTypes.scenes) scene.type = 'text_card'
    const homogeneousError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, homogeneousTypes),
      'SCENE_PLAN_VARIETY_INSUFFICIENT',
    )
    expect(homogeneousError.details?.reason).toBe('scene_type_variety_insufficient')

    const repeatedTypes = clone(generated.scenePlan) as Record<string, any>
    repeatedTypes.scenes[0].type = 'animation'
    repeatedTypes.scenes[1].type = 'animation'
    repeatedTypes.scenes[2].type = 'animation'
    repeatedTypes.scenes[3].type = 'diagram'
    repeatedTypes.scenes[4].type = 'text_card'
    const repeatedTypesError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, repeatedTypes),
      'SCENE_PLAN_VARIETY_INSUFFICIENT',
    )
    expect(repeatedTypesError.details?.reason).toBe('consecutive_same_type')

    const homogeneousShots = clone(generated.scenePlan) as Record<string, any>
    for (const scene of homogeneousShots.scenes) scene.shot_language.shot_size = 'medium'
    const homogeneousShotsError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, homogeneousShots),
      'SCENE_PLAN_VARIETY_INSUFFICIENT',
    )
    expect(homogeneousShotsError.details?.reason).toBe('shot_size_homogeneous')

    const noHero = clone(generated.scenePlan) as Record<string, any>
    for (const scene of noHero.scenes) scene.hero_moment = false
    const noHeroError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, noHero),
      'SCENE_PLAN_VARIETY_INSUFFICIENT',
    )
    expect(noHeroError.details?.reason).toBe('hero_moment_missing')

    const unknownSection = clone(generated.scenePlan) as Record<string, any>
    unknownSection.scenes[0].script_section_id = 'missing-section'
    const unknownSectionError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, unknownSection),
      'SCENE_PLAN_QUALITY_INSUFFICIENT',
    )
    expect(unknownSectionError.details?.reason).toBe('scene_section_missing')

    const characterOnText = clone(generated.scenePlan) as Record<string, any>
    characterOnText.scenes[0].character_actions = [{ character_id: 'host-1', action_sequence: ['挥手'] }]
    const characterOnTextError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, latest.id, characterOnText),
      'SCENE_PLAN_QUALITY_INSUFFICIENT',
    )
    expect(characterOnTextError.details?.reason).toBe('character_actions_scene_type')

    expect(fixture.repo.listArtifacts(fixture.project.id, { type: 'scene_plan' })).toHaveLength(artifactCountBefore)
    expect(fixture.repo.getProject(fixture.project.id)?.status).toBe('awaiting_approval')
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'scene_plan' })).toHaveLength(0)
    await expectScenePlanError(fixture.scenePlan.assertStageAllowed(fixture.project.id, 'assets'), 'SCENE_PLAN_APPROVAL_REQUIRED')
  })

  it('marks pending approval stale when project settings or capability providers change', async () => {
    const fixture = await createFixture()
    await approveScript(fixture)
    const generated = await fixture.scenePlan.generate(fixture.project.id)
    const project = fixture.repo.getProject(fixture.project.id)!
    fixture.repo.updateProject(fixture.project.id, project.revision, {
      settings: { ...project.settings, topic: '虚构主题：修改后的分镜主题' },
    })
    const stale = await expectScenePlanError(fixture.scenePlan.resolveApprovalContext(fixture.project.id, 'scene_plan'), 'SCENE_PLAN_STALE')
    expect(stale.code).toBe('SCENE_PLAN_STALE')
    await expectScenePlanError(
      fixture.scenePlan.finalizeApproval({
        projectId: fixture.project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: fixture.repo.getProject(fixture.project.id)!.revision,
        actor: 'reviewer',
        comment: '过期输入',
        artifactHash: generated.artifactHash,
      }),
      'SCENE_PLAN_STALE',
    )
    expect(fixture.repo.listApprovals(fixture.project.id, { stageKey: 'scene_plan' })).toHaveLength(0)

    const capabilityFixture = await createFixture()
    await approveScript(capabilityFixture)
    const plan = await capabilityFixture.scenePlan.generate(capabilityFixture.project.id)
    const ctx = await capabilityFixture.scenePlan.resolveApprovalContext(capabilityFixture.project.id, 'scene_plan')
    const approved = await capabilityFixture.scenePlan.finalizeApproval({
      projectId: capabilityFixture.project.id,
      stageKey: 'scene_plan',
      stageRevision: 1,
      expectedProjectRevision: capabilityFixture.repo.getProject(capabilityFixture.project.id)!.revision,
      actor: 'reviewer',
      comment: '批准分镜',
      artifactHash: ctx.artifactHash,
      budgetHash: ctx.budgetHash,
    })
    expect(approved.approval.decision).toBe('approved')
    capabilityFixture.capabilitiesOptions.tools = { ...ALL_TOOLS, image_selector: false }
    const guardError = await expectScenePlanError(
      capabilityFixture.scenePlan.assertStageAllowed(capabilityFixture.project.id, 'assets'),
      'SCENE_PLAN_APPROVAL_REQUIRED',
    )
    expect(guardError.details?.reason).toBe('input_changed')
  })

  it('supports configured character references with actions and reference-bound assets', async () => {
    const fixture = await createFixture({
      characterReferences: [
        {
          id: 'host-1',
          name: '虚构主持人',
          description: '暖色调虚拟主播，用于开场角色聚焦镜头',
          referenceAssetId: 'asset-ref-host-1',
        },
      ],
    })
    await approveScript(fixture)
    const result = await fixture.scenePlan.generate(fixture.project.id)
    const plan = result.scenePlan as Record<string, any>
    const first = plan.scenes[0] as Record<string, any>
    expect(first.type).toBe('character_scene')
    expect(first.character_actions).toHaveLength(1)
    expect(first.character_actions[0]).toMatchObject({ character_id: 'host-1' })
    expect(first.character_actions[0].action_sequence.length).toBeGreaterThan(0)
    const referenceAsset = first.required_assets.find((asset: Record<string, any>) => asset.type === 'character_reference')
    expect(referenceAsset).toBeTruthy()
    expect(referenceAsset.source).toBe('provided')
    expect(referenceAsset.tool).toBe('render_runtime')
    expect(referenceAsset.provider).toBe('hyperframes')
    expect(plan.metadata.characterReferences).toEqual([
      {
        id: 'host-1',
        name: '虚构主持人',
        description: '暖色调虚拟主播，用于开场角色聚焦镜头',
        referenceAssetId: 'asset-ref-host-1',
      },
    ])
    expect(result.variation).toMatchObject({ violations: [] })
    expect(plan.metadata.availableAssetProviders.render_runtime).toBe('hyperframes')

    const unknownCharacter = clone(plan) as Record<string, any>
    unknownCharacter.scenes[0].character_actions[0].character_id = 'ghost-9'
    const unknownCharacterError = await expectScenePlanError(
      fixture.scenePlan.revise(fixture.project.id, result.artifact.id, unknownCharacter),
      'SCENE_PLAN_UNKNOWN_REFERENCE',
    )
    expect(unknownCharacterError.details?.reason).toBe('unknown_character_reference')
  })

  it.skipIf(!hasRealEngine)('generates a real scene plan valid against the installed upstream schema', async () => {
    const root = makeTempRoot('scene-plan-real')
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 30_000,
    })
    const pipeline = new PipelineService({
      repoDir: REAL_ENGINE_REPO,
      capabilityProbe: {
        probe: async () => proposalDemoCapabilities({ remotion: false, hyperframes: true, ffmpeg: true }) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
      },
      now: () => FIXED_NOW,
    })
    const storage = await PaipiangeDatabase.open({ dataRoot: join(root, 'data'), seedBuiltin: false })
    storages.push(storage)
    const repo = new VideoProjectRepository(storage.db)
    const manifest = pipeline.loadManifest('animated-explainer')
    const settings = {
      topic: '虚构主题：本地解释视频流水线分镜规划',
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游分镜计划测试项目',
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
    const script = new ScriptService({
      repo,
      pipeline,
      workspace,
      proposal,
      research,
      tts: new LocalSapiNarrationMeasurer(),
      now: () => FIXED_NOW,
    })
    const scenePlanService = new ScenePlanService({
      repo,
      pipeline,
      workspace,
      proposal,
      script,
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
    const scriptResult = await script.generate(project.id)
    const scriptContext = await script.resolveApprovalContext(project.id, 'script')
    await script.finalizeApproval({
      projectId: project.id,
      stageKey: 'script',
      stageRevision: 1,
      expectedProjectRevision: repo.getProject(project.id)!.revision,
      actor: 'reviewer',
      comment: '批准真实上游剧本',
      artifactHash: scriptResult.artifactHash,
      budgetHash: scriptContext.budgetHash,
    })
    const result = await scenePlanService.generate(project.id)
    const plan = result.scenePlan as Record<string, any>
    const scenes = plan.scenes as Array<Record<string, any>>
    expect(result.artifact).toMatchObject({ type: 'scene_plan', stageKey: 'scene_plan' })
    expect(plan.version).toBe('1.0')
    expect(scenes.length).toBeGreaterThanOrEqual(3)
    expect((result.artifact.metadata as Record<string, any>).schemaHashes.scene_plan).toHaveLength(64)
    const scriptParsed = (await script.read(project.id)).script as Record<string, any>
    expect(Math.abs(scriptParsed.total_duration_seconds - result.targetDurationSeconds) / result.targetDurationSeconds).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(scenes[0].start_seconds).toBe(0)
    expect(scenes[scenes.length - 1].end_seconds).toBe(scriptParsed.total_duration_seconds)
    const providers = plan.metadata.availableAssetProviders as Record<string, string>
    expect(providers.render_runtime).toBe('hyperframes')
    for (const scene of scenes) {
      for (const asset of scene.required_assets) {
        expect(providers[asset.tool]).toBeTruthy()
        expect(asset.provider).toBe(providers[asset.tool])
      }
    }
    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
    expect(result.approvalStatus).toBe('pending')
  }, 180_000)
})
