import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetService } from './Asset'
import { ASSET_MANIFEST_SYNTHETIC_SCHEMA, createSyntheticAssetToolRunner } from './Asset.fixtures'
import { LocalSapiAssetToolRunner } from './AssetTools'
import { EditService } from './Edit'
import { EDIT_DECISIONS_SYNTHETIC_SCHEMA } from './Edit.fixtures'
import { ComposeError, ComposeService } from './Compose'
import { BridgeComposeToolRunner } from './ComposeTools'
import {
  COMPOSE_APPROVAL_DEMO_MANIFEST,
  COMPOSE_DEMO_MANIFEST,
  FINAL_REVIEW_SYNTHETIC_SCHEMA,
  RENDER_REPORT_SYNTHETIC_SCHEMA,
  createSyntheticComposeToolRunner,
  type SyntheticComposeMode,
  type SyntheticComposeToolRunner,
} from './Compose.fixtures'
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
import { RESEARCH_BRIEF_SYNTHETIC_SCHEMA, syntheticResearchSources } from './ResearchBrief.fixtures'
import { ScriptService } from './Script'
import {
  SCRIPT_DEMO_MANIFEST,
  SCRIPT_MANIFEST_SCHEMA,
  SCRIPT_SYNTHETIC_SCHEMA,
  createSyntheticTtsMeasurer,
} from './Script.fixtures'
import { LocalSapiNarrationMeasurer } from './ScriptTts'
import { SCENE_PLAN_SYNTHETIC_SCHEMA } from './ScenePlan.fixtures'
import { ScenePlanService } from './ScenePlan'

const roots: string[] = []
const storages: Array<{ close: () => void }> = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT_ENV = process.env.OPENMONTAGE_T23_ENGINE_ROOT
const REAL_ENGINE_ROOT = REAL_ENGINE_ROOT_ENV ?? join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const REAL_BRIDGE_DIR = process.env.OPENMONTAGE_T23_BRIDGE_DIR ?? resolve(process.cwd(), '..', 'paipiange-openmontage-bridge')
const REAL_BRIDGE_SCRIPT = join(REAL_BRIDGE_DIR, 'bridge', 'openmontage_bridge.py')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py'))
  && existsSync(REAL_PYTHON)
  && existsSync(REAL_BRIDGE_SCRIPT)
const hasFfmpeg = (() => {
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
const FIXED_NOW = new Date('2026-12-16T08:00:00.000Z')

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

const DEFAULT_COSTS = {
  image_selector: 0.12,
  diagram_gen: 0.08,
  code_snippet: 0.05,
  video_selector: 0.3,
  music_gen: 0.2,
}

afterEach(() => {
  for (const storage of storages.splice(0).reverse()) {
    try { storage.close() } catch { /* ignore */ }
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-om-${prefix}-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function writeComposeEngineRepo(repoDir: string): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'compose-demo.yaml'), COMPOSE_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'compose-approval-demo.yaml'), COMPOSE_APPROVAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'script-demo.yaml'), SCRIPT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'scene_plan.schema.json'), JSON.stringify(SCENE_PLAN_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'asset_manifest.schema.json'), JSON.stringify(ASSET_MANIFEST_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'edit_decisions.schema.json'), JSON.stringify(EDIT_DECISIONS_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'render_report.schema.json'), JSON.stringify(RENDER_REPORT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'final_review.schema.json'), JSON.stringify(FINAL_REVIEW_SYNTHETIC_SCHEMA, null, 2), 'utf8')
}

async function createFixture(options: {
  pipelineName?: string
  composeRunner?: SyntheticComposeToolRunner
  composeMode?: SyntheticComposeMode
  repairLimit?: number
  fps?: number
  durationSec?: number
} = {}) {
  const root = makeTempRoot('compose')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeComposeEngineRepo(repoDir)
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const capabilities = { remotion: true, hyperframes: true, ffmpeg: true }
  const pipeline = new PipelineService({
    repoDir,
    capabilityProbe: {
      probe: async () => proposalDemoCapabilities({ tools: ALL_TOOLS, ...capabilities }) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
    },
    now: () => FIXED_NOW,
  })
  const pipelineName = options.pipelineName ?? 'compose-demo'
  const settings: Record<string, unknown> = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: 'zh-CN',
    durationSec: options.durationSec ?? 30,
    aspectRatio: '9:16',
    fps: options.fps ?? 30,
    budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    researchSources: syntheticResearchSources(),
  }
  const manifest = pipeline.loadManifest(pipelineName)
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构成片渲染质检测试项目',
    pipeline: pipelineName,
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
  const scenePlan = new ScenePlanService({ repo, pipeline, workspace, proposal, script, now: () => FIXED_NOW })
  const runner = createSyntheticAssetToolRunner({
    costUsdByTool: DEFAULT_COSTS,
    visualDimensionsByTool: {
      diagram_gen: { width: 720, height: 1280 },
      code_snippet: { width: 720, height: 1280 },
      image_selector: { width: 720, height: 1280 },
    },
  })
  const assetService = new AssetService({
    repo,
    pipeline,
    workspace,
    proposal,
    script,
    scenePlan,
    assetToolRunner: runner,
    narrationRunner: runner,
    now: () => FIXED_NOW,
  })
  const editService = new EditService({
    repo,
    pipeline,
    workspace,
    proposal,
    script,
    scenePlan,
    assetService,
    now: () => FIXED_NOW,
  })
  const composeRunner = options.composeRunner ?? createSyntheticComposeToolRunner({ mode: options.composeMode ?? 'ok' })
  const composeService = new ComposeService({
    repo,
    pipeline,
    workspace,
    proposal,
    script,
    scenePlan,
    assetService,
    editService,
    toolRunner: composeRunner,
    repairLimit: options.repairLimit,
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
    runner,
    assetService,
    editService,
    composeRunner,
    composeService,
    project,
    settings,
  }
}

type Fixture = Awaited<ReturnType<typeof createFixture>>

async function prepareApprovedEdit(fixture: Fixture) {
  const projectId = fixture.project.id
  await fixture.research.generate(projectId)
  const proposalResult = await fixture.proposal.generate(projectId)
  const proposalContext = await fixture.proposal.resolveApprovalContext(projectId, 'proposal')
  await fixture.proposal.finalizeApprovedProposal({
    projectId,
    stageKey: 'proposal',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准方案',
    renderRuntime: 'remotion',
    artifactHash: proposalResult.artifactHash,
    budgetHash: proposalContext.budgetHash,
  })
  const scriptGenerated = await fixture.script.generate(projectId)
  const scriptContext = await fixture.script.resolveApprovalContext(projectId, 'script')
  await fixture.script.finalizeApproval({
    projectId,
    stageKey: 'script',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准剧本',
    artifactHash: scriptGenerated.artifactHash,
    budgetHash: scriptContext.budgetHash,
  })
  const sceneResult = await fixture.scenePlan.generate(projectId)
  const plan = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
  const providers = plan.metadata.availableAssetProviders as Record<string, string>
  let changed = false
  for (const scene of plan.scenes as Array<Record<string, any>>) {
    const required = Array.isArray(scene.required_assets) ? scene.required_assets : []
    scene.required_assets = required
    const hasDiagram = required.some((asset: Record<string, any>) => asset.tool === 'diagram_gen')
    if (!hasDiagram && providers.diagram_gen) {
      required.push({
        type: 'diagram',
        description: '验证用本地流程图素材',
        source: 'generate',
        tool: 'diagram_gen',
        provider: providers.diagram_gen,
      })
      changed = true
    }
  }
  const revised = changed
    ? await fixture.scenePlan.revise(projectId, sceneResult.artifact.id, plan, { expectedArtifactRevision: sceneResult.scenePlanRevision })
    : sceneResult
  const sceneContext = await fixture.scenePlan.resolveApprovalContext(projectId, 'scene_plan')
  await fixture.scenePlan.finalizeApproval({
    projectId,
    stageKey: 'scene_plan',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准分镜',
    artifactHash: revised.artifactHash,
    budgetHash: sceneContext.budgetHash,
  })
  await fixture.assetService.generate(projectId)
  const assetContext = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
  await fixture.assetService.finalizeApproval({
    projectId,
    stageKey: 'assets',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准素材清单',
    artifactHash: assetContext.artifactHash,
    budgetHash: assetContext.budgetHash,
  })
  const editResult = await fixture.editService.generate(projectId)
  return { editResult }
}

async function expectComposeError(promise: Promise<unknown>, code: string): Promise<ComposeError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(ComposeError)
    if ((cause as ComposeError).code !== code) {
      throw new Error(`Expected ComposeError ${code}, got ${(cause as ComposeError).code}: ${(cause as Error).message} ${JSON.stringify((cause as ComposeError).details ?? {})}`)
    }
    expect((cause as ComposeError).code).toBe(code)
    return cause as ComposeError
  }
  throw new Error(`Expected ComposeError ${code}`)
}

describe('ComposeService', () => {
  it.skipIf(!hasFfmpeg)('renders a synthetic MP4 with real ffprobe/ffmpeg QC, schema-valid reports and stage success', async () => {
    const fixture = await createFixture()
    await prepareApprovedEdit(fixture)
    const result = await fixture.composeService.generate(fixture.project.id)
    expect(result.qcPassed).toBe(true)
    expect(result.qc.issues).toEqual([])
    expect(result.approvalStatus).toBe('not_required')
    expect(result.renderRuntime).toBe('remotion')
    expect(result.rendererFamily).toBe('explainer-data')
    expect(result.finalReview.status).toBe('pass')
    expect(result.output).not.toBeNull()
    expect(result.output!.width).toBe(1080)
    expect(result.output!.height).toBe(1920)
    expect(Math.abs(result.output!.fps - 30)).toBeLessThanOrEqual(1)
    expect(result.output!.videoCodec).toBe('h264')
    expect(result.output!.audioCodec).toBe('aac')
    const projectDir = join(fixture.projectsRoot, fixture.project.id)
    expect(existsSync(join(projectDir, result.output!.path))).toBe(true)
    const report = result.renderReport as Record<string, any>
    expect(report.version).toBe('1.0')
    expect(report.outputs[0].resolution).toBe('1080x1920')
    expect(report.outputs[0].format).toBe('mp4')
    expect(report.final_review_ref).toBe(`artifacts/final_review.r${result.composeRevision}.json`)
    expect(report.metadata.output.sha256).toBe(result.output!.sha256)
    expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffprobe')).toBe(true)
    expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffmpeg')).toBe(true)
    expect(report.metadata.qc.checks.visual_spotcheck.frames_sampled).toBe(4)
    expect(report.metadata.networkUsed).toBe(false)
    const read = await fixture.composeService.read(fixture.project.id)
    expect(read.qcPassed).toBe(true)
    expect(read.approvalStatus).toBe('not_required')
    const stage = fixture.repo.listStages(fixture.project.id).find((item) => item.stageKey === 'compose')
    expect(stage?.status).toBe('succeeded')
    expect(fixture.repo.getProject(fixture.project.id)!.status).toBe('draft')
    await expect(fixture.composeService.assertStageAllowed(fixture.project.id, 'publish')).resolves.toBeUndefined()
    const events = fixture.repo.listEvents(fixture.project.id, { limit: 1000 })
    expect(events.some((event) => event.eventType === 'compose.succeeded')).toBe(true)
  }, 120_000)

  it.skipIf(!hasFfmpeg)('blocks succeeded on each QC failure mode', async () => {
    const fixture = await createFixture({ repairLimit: 20 })
    await prepareApprovedEdit(fixture)
    const modes: SyntheticComposeMode[] = [
      'black', 'frozen', 'no_audio', 'silent_audio', 'wrong_duration', 'wrong_resolution', 'upstream_fail', 'upstream_revise',
    ]
    for (const mode of modes) {
      fixture.composeRunner.setMode(mode)
      let failure: ComposeError
      try {
        failure = await expectComposeError(fixture.composeService.generate(fixture.project.id), 'COMPOSE_QC_FAILED')
      } catch (cause) {
        throw new Error(`mode=${mode}: ${(cause as Error).message}`)
      }
      expect(failure.details?.qcPassed).toBe(false)
      expect(Array.isArray(failure.details?.issues)).toBe(true)
      const stage = fixture.repo.listStages(fixture.project.id).find((item) => item.stageKey === 'compose')
      expect(stage?.status).toBe('failed')
      expect(fixture.repo.getProject(fixture.project.id)!.status).toBe('draft')
      const read = await fixture.composeService.read(fixture.project.id)
      expect(read.qcPassed).toBe(false)
      expect(read.finalReview.status).toBe('fail')
      const guard = await expectComposeError(fixture.composeService.assertStageAllowed(fixture.project.id, 'publish'), 'COMPOSE_APPROVAL_REQUIRED')
      expect(guard.details?.reason).toBe('qc_failed')
    }
    fixture.composeRunner.setMode('ok')
    const recovered = await fixture.composeService.generate(fixture.project.id)
    expect(recovered.qcPassed).toBe(true)
    expect(fixture.repo.listStages(fixture.project.id).find((item) => item.stageKey === 'compose')?.status).toBe('succeeded')
  }, 240_000)

  it.skipIf(!hasFfmpeg)('limits repair attempts per input hash and blocks stale/tampered artifacts', async () => {
    const fixture = await createFixture()
    await prepareApprovedEdit(fixture)
    fixture.composeRunner.setMode('no_audio')
    await expectComposeError(fixture.composeService.generate(fixture.project.id), 'COMPOSE_QC_FAILED')
    fixture.composeRunner.setMode('no_audio')
    await expectComposeError(fixture.composeService.generate(fixture.project.id), 'COMPOSE_QC_FAILED')
    await expectComposeError(fixture.composeService.generate(fixture.project.id), 'COMPOSE_REPAIR_LIMIT')

    const okFixture = await createFixture()
    await prepareApprovedEdit(okFixture)
    const success = await okFixture.composeService.generate(okFixture.project.id)
    const projectDir = join(okFixture.projectsRoot, okFixture.project.id)
    const outputPath = join(projectDir, success.output!.path)
    // Mutate output bytes so the stored hash no longer matches.
    const bytes = readFileSync(outputPath)
    bytes[0] = bytes[0] ^ 0xff
    writeFileSync(outputPath, bytes)
    await expectComposeError(okFixture.composeService.read(okFixture.project.id), 'COMPOSE_ARTIFACT_INVALID')
  }, 180_000)

  it.skipIf(!hasFfmpeg)('requires approval when manifest compose stage demands human approval', async () => {
    const fixture = await createFixture({ pipelineName: 'compose-approval-demo' })
    await prepareApprovedEdit(fixture)
    const result = await fixture.composeService.generate(fixture.project.id)
    expect(result.approvalStatus).toBe('pending')
    expect(result.approvalRequired).toBe(true)
    expect(fixture.repo.getProject(fixture.project.id)!.status).toBe('awaiting_approval')
    const guardPending = await expectComposeError(fixture.composeService.assertStageAllowed(fixture.project.id, 'publish'), 'COMPOSE_APPROVAL_REQUIRED')
    expect(guardPending.details?.reason).toBe('not_approved')
    const stage = fixture.repo.listStages(fixture.project.id).find((item) => item.stageKey === 'compose')!
    expect(stage.status).toBe('awaiting_approval')
    const context = await fixture.composeService.resolveApprovalContext(fixture.project.id, 'compose')
    const project = fixture.repo.getProject(fixture.project.id)!
    await expectComposeError(fixture.composeService.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'compose',
      stageRevision: stage.stageRevision,
      expectedProjectRevision: project.revision,
      actor: 'reviewer',
      comment: '错误哈希',
      artifactHash: 'deadbeef',
      budgetHash: context.budgetHash,
    }), 'APPROVAL_HASH_MISMATCH')
    const approved = await fixture.composeService.finalizeApproval({
      projectId: fixture.project.id,
      stageKey: 'compose',
      stageRevision: stage.stageRevision,
      expectedProjectRevision: project.revision,
      actor: 'reviewer',
      comment: '批准成片',
      artifactHash: context.bundleHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.approval.decision).toBe('approved')
    expect((await fixture.composeService.read(fixture.project.id)).approvalStatus).toBe('approved')
    await expect(fixture.composeService.assertStageAllowed(fixture.project.id, 'publish')).resolves.toBeUndefined()
  }, 120_000)

  it.skipIf(!hasRealEngine || !hasFfmpeg)('renders a real 30-60s Chinese MP4 through upstream compose/reviewer with Remotion', async () => {
    const root = makeTempRoot('compose-real')
    const dataRoot = join(root, 'data')
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 60_000,
    })
    const pipeline = new PipelineService({
      repoDir: REAL_ENGINE_REPO,
      capabilityProbe: {
        probe: async () => proposalDemoCapabilities({ remotion: true, hyperframes: true, ffmpeg: true, tools: ALL_TOOLS }) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
      },
      now: () => FIXED_NOW,
    })
    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    storages.push(storage)
    const repo = new VideoProjectRepository(storage.db)
    const manifest = pipeline.loadManifest('animated-explainer')
    const settings = {
      topic: '虚构主题：本地解释视频成片渲染质检验证',
      language: 'zh-CN',
      durationSec: 36,
      aspectRatio: '9:16',
      fps: 30,
      budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游成片渲染测试项目',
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
    const scenePlan = new ScenePlanService({ repo, pipeline, workspace, proposal, script, now: () => FIXED_NOW })
    const assetRunner = createSyntheticAssetToolRunner({
      costUsdByTool: DEFAULT_COSTS,
      visualDimensionsByTool: {
        diagram_gen: { width: 1080, height: 1920 },
        code_snippet: { width: 1080, height: 1920 },
        image_selector: { width: 1080, height: 1920 },
      },
    })
    const assetService = new AssetService({
      repo,
      pipeline,
      workspace,
      proposal,
      script,
      scenePlan,
      assetToolRunner: assetRunner,
      narrationRunner: new LocalSapiAssetToolRunner(),
      now: () => FIXED_NOW,
    })
    const editService = new EditService({
      repo,
      pipeline,
      workspace,
      proposal,
      script,
      scenePlan,
      assetService,
      now: () => FIXED_NOW,
    })
    const composeBridge = new BridgeComposeToolRunner({
      bridgeDir: REAL_BRIDGE_DIR,
      engineRoot: REAL_ENGINE_ROOT,
      projectsDir: projectsRoot,
      engineCommit: ENGINE_COMMIT,
      allowTools: ['video_compose'],
      pythonPath: REAL_PYTHON,
      requestTimeoutMs: 1_800_000,
      handshakeTimeoutMs: 60_000,
    })
    const composeService = new ComposeService({
      repo,
      pipeline,
      workspace,
      proposal,
      script,
      scenePlan,
      assetService,
      editService,
      toolRunner: composeBridge,
      remotionConcurrency: 8,
      now: () => FIXED_NOW,
    })
    try {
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
        renderRuntime: 'remotion',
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
      const sceneResult = await scenePlan.generate(project.id)
      const planClone = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
      const providers = planClone.metadata.availableAssetProviders as Record<string, string>
      for (const scene of planClone.scenes as Array<Record<string, any>>) {
        const required = Array.isArray(scene.required_assets) ? scene.required_assets : []
        scene.required_assets = required
        const hasDiagram = required.some((item: Record<string, any>) => item.tool === 'diagram_gen')
        if (!hasDiagram && providers.diagram_gen) {
          required.push({
            type: 'diagram',
            description: '真实本地流程图素材：展示排练流程',
            source: 'generate',
            tool: 'diagram_gen',
            provider: providers.diagram_gen,
          })
        }
      }
      const revised = await scenePlan.revise(project.id, sceneResult.artifact.id, planClone, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
      const sceneContext = await scenePlan.resolveApprovalContext(project.id, 'scene_plan')
      await scenePlan.finalizeApproval({
        projectId: project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: repo.getProject(project.id)!.revision,
        actor: 'reviewer',
        comment: '批准真实上游分镜',
        artifactHash: revised.artifactHash,
        budgetHash: sceneContext.budgetHash,
      })
      await assetService.generate(project.id)
      const assetContext = await assetService.resolveApprovalContext(project.id, 'assets')
      await assetService.finalizeApproval({
        projectId: project.id,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: repo.getProject(project.id)!.revision,
        actor: 'reviewer',
        comment: '批准真实上游素材清单',
        artifactHash: assetContext.artifactHash,
        budgetHash: assetContext.budgetHash,
      })
      await editService.generate(project.id)
      const result = await composeService.generate(project.id)
      expect(result.qcPassed).toBe(true)
      expect(result.qc.issues).toEqual([])
      expect(result.output).not.toBeNull()
      expect(result.output!.width).toBe(1080)
      expect(result.output!.height).toBe(1920)
      expect(Math.abs(result.output!.fps - 30)).toBeLessThanOrEqual(1)
      expect(result.output!.videoCodec).toBe('h264')
      expect(result.output!.audioCodec).toBe('aac')
      expect(result.output!.hasAudio).toBe(true)
      expect(result.output!.durationSeconds).toBeGreaterThanOrEqual(30)
      expect(result.output!.durationSeconds).toBeLessThanOrEqual(60)
      expect(result.finalReview.status).toBe('pass')
      const report = result.renderReport as Record<string, any>
      expect(report.outputs[0].resolution).toBe('1080x1920')
      expect(report.outputs[0].format).toBe('mp4')
      expect(report.metadata.qc.checks.visual_spotcheck.frames_sampled).toBe(4)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'video_compose')).toBe(true)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffprobe')).toBe(true)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffmpeg')).toBe(true)
      const projectDir = join(projectsRoot, project.id)
      expect(existsSync(join(projectDir, result.output!.path))).toBe(true)
      expect(existsSync(join(projectDir, `artifacts/render_report.r${result.composeRevision}.json`))).toBe(true)
      expect(existsSync(join(projectDir, `artifacts/final_review.r${result.composeRevision}.json`))).toBe(true)
      const read = await composeService.read(project.id)
      expect(read.qcPassed).toBe(true)
      expect(repo.listStages(project.id).find((item) => item.stageKey === 'compose')?.status).toBe('succeeded')
      await expect(composeService.assertStageAllowed(project.id, 'publish')).resolves.toBeUndefined()
    } finally {
      await composeBridge.close()
    }
  }, 1_800_000)
})
