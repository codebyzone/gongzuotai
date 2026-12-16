import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetError, AssetService } from './Asset'
import {
  ASSET_MANIFEST_SYNTHETIC_SCHEMA,
  createSyntheticAssetToolRunner,
  type SyntheticAssetToolRunner,
} from './Asset.fixtures'
import { AssetToolError, BridgeAssetToolRunner, LocalSapiAssetToolRunner } from './AssetTools'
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
import { SCENE_PLAN_DEMO_MANIFEST, SCENE_PLAN_SYNTHETIC_SCHEMA } from './ScenePlan.fixtures'
import { ScenePlanService } from './ScenePlan'

const roots: string[] = []
const storages: Array<{ close: () => void }> = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const REAL_BRIDGE_DIR = process.env.OPENMONTAGE_T21_BRIDGE_DIR ?? resolve(process.cwd(), '..', 'paipiange-openmontage-bridge')
const REAL_BRIDGE_SCRIPT = join(REAL_BRIDGE_DIR, 'bridge', 'openmontage_bridge.py')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py'))
  && existsSync(REAL_PYTHON)
  && existsSync(REAL_BRIDGE_SCRIPT)
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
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
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeTempRoot(prefix: string): string {
  const root = join(tmpdir(), `paipiange-om-${prefix}-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function writeAssetEngineRepo(repoDir: string): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'scene-plan-demo.yaml'), SCENE_PLAN_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'proposal-demo.yaml'), PROPOSAL_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'script-demo.yaml'), SCRIPT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCRIPT_MANIFEST_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'research_brief.schema.json'), JSON.stringify(RESEARCH_BRIEF_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'proposal_packet.schema.json'), JSON.stringify(PROPOSAL_PACKET_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'decision_log.schema.json'), JSON.stringify(DECISION_LOG_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'script.schema.json'), JSON.stringify(SCRIPT_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'scene_plan.schema.json'), JSON.stringify(SCENE_PLAN_SYNTHETIC_SCHEMA, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'artifacts', 'asset_manifest.schema.json'), JSON.stringify(ASSET_MANIFEST_SYNTHETIC_SCHEMA, null, 2), 'utf8')
}

async function createFixture(options: {
  budget?: Record<string, unknown>
  runnerOptions?: Parameters<typeof createSyntheticAssetToolRunner>[0]
  capabilities?: Record<string, unknown>
} = {}) {
  const root = makeTempRoot('asset')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeAssetEngineRepo(repoDir)
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  const capabilitySnapshot = options.capabilities ?? proposalDemoCapabilities({ tools: ALL_TOOLS })
  const pipeline = new PipelineService({
    repoDir,
    capabilityProbe: {
      probe: async () => capabilitySnapshot as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
    },
    now: () => FIXED_NOW,
  })
  const settings: Record<string, unknown> = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: 'zh-CN',
    durationSec: 30,
    aspectRatio: '9:16',
    fps: 24,
    budget: options.budget ?? { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    researchSources: syntheticResearchSources(),
  }
  const manifest = pipeline.loadManifest('scene-plan-demo')
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构素材清单测试项目',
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
  const runner = createSyntheticAssetToolRunner({
    costUsdByTool: DEFAULT_COSTS,
    ...(options.runnerOptions ?? {}),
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
    project,
    settings,
  }
}

type Fixture = Awaited<ReturnType<typeof createFixture>>

function projectDirOf(fixture: Fixture): string {
  return join(fixture.projectsRoot, fixture.project.id)
}

async function approveScene(fixture: Fixture, options: { ensureDiagram?: boolean; imageProvider?: string } = {}) {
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
    comment: '批准方案以生成素材',
    renderRuntime: 'hyperframes',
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
    comment: '批准剧本以生成素材',
    artifactHash: scriptGenerated.artifactHash,
    budgetHash: scriptContext.budgetHash,
  })
  let sceneResult = await fixture.scenePlan.generate(projectId)
  let sceneArtifactHash = sceneResult.artifactHash
  if (options.ensureDiagram) {
    const plan = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
    const providers = plan.metadata.availableAssetProviders as Record<string, string>
    const hasDiagram = plan.scenes.some((scene: Record<string, any>) =>
      Array.isArray(scene.required_assets) && scene.required_assets.some((asset: Record<string, any>) => asset.tool === 'diagram_gen'))
    if (!hasDiagram && providers.diagram_gen) {
      plan.scenes[0].required_assets.push({
        type: 'diagram',
        description: '验证用本地流程图素材',
        source: 'generate',
        tool: 'diagram_gen',
        provider: providers.diagram_gen,
      })
      const revised = await fixture.scenePlan.revise(projectId, sceneResult.artifact.id, plan, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
      sceneArtifactHash = revised.artifactHash
    }
  }
  if (options.imageProvider) {
    const plan = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
    const providers = plan.metadata.availableAssetProviders as Record<string, string>
    const hasImage = plan.scenes.some((scene: Record<string, any>) =>
      Array.isArray(scene.required_assets) && scene.required_assets.some((asset: Record<string, any>) => asset.tool === 'image_selector'))
    if (!hasImage && providers.image_selector) {
      plan.scenes[0].required_assets.push({
        type: 'image',
        description: '验证用远端图片素材',
        source: 'generate',
        tool: 'image_selector',
        provider: options.imageProvider,
      })
      const revised = await fixture.scenePlan.revise(projectId, sceneResult.artifact.id, plan, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
      sceneArtifactHash = revised.artifactHash
    }
  }
  const sceneContext = await fixture.scenePlan.resolveApprovalContext(projectId, 'scene_plan')
  await fixture.scenePlan.finalizeApproval({
    projectId,
    stageKey: 'scene_plan',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准分镜以生成素材',
    artifactHash: sceneArtifactHash,
    budgetHash: sceneContext.budgetHash,
  })
  return { sceneResult }
}

async function expectAssetError(promise: Promise<unknown>, code: string): Promise<AssetError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(AssetError)
    expect((cause as AssetError).code).toBe(code)
    return cause as AssetError
  }
  throw new Error(`Expected AssetError ${code}`)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('AssetService', () => {
  it('generates a schema-valid asset manifest with real files, hashes, licenses, costs and narration samples', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const result = await fixture.assetService.generate(projectId)
    const manifest = result.assetManifest as Record<string, any>
    const assets = manifest.assets as Array<Record<string, any>>
    const metadata = manifest.metadata as Record<string, any>

    expect(result.artifact).toMatchObject({
      projectId,
      stageKey: 'assets',
      type: 'asset_manifest',
      artifactRevision: 1,
      relativePath: 'artifacts/asset_manifest.r1.json',
    })
    expect(result.approvalStatus).toBe('pending')
    expect(result.approvalRequired).toBe(true)
    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(true)
    expect(assets.length).toBeGreaterThan(0)
    const dir = projectDirOf(fixture)
    const existingManifest = JSON.parse(readFileSync(join(dir, 'artifacts', 'asset_manifest.r1.json'), 'utf8')) as Record<string, any>
    expect(existingManifest.assets).toHaveLength(assets.length)
    expect(existingManifest.total_cost_usd).toBeCloseTo(result.totalCostUsd, 4)

    const visualAssets = assets.filter((asset) => asset.source_tool !== 'tts_selector')
    expect(visualAssets.length).toBeGreaterThan(0)
    for (const asset of assets) {
      expect(asset.license).toBeTruthy()
      expect(asset.provider).toBeTruthy()
      expect(asset.generation_summary).toBeTruthy()
      expect(asset.cost_usd).toBeGreaterThanOrEqual(0)
      const diskPath = join(dir, asset.path)
      expect(existsSync(diskPath)).toBe(true)
      const raw = readFileSync(diskPath)
      const hashEntry = metadata.assetHashes[asset.id]
      expect(hashEntry).toMatchObject({ path: asset.path, sizeBytes: raw.length })
      expect(hashEntry.sha256).toHaveLength(64)
      expect(metadata.assetDetails[asset.id].promptTriplet.pre).toBeTruthy()
      expect(metadata.assetDetails[asset.id].promptTriplet.critique).toBeTruthy()
      expect(metadata.assetDetails[asset.id].promptTriplet.post).toBeTruthy()
    }
    expect(visualAssets.some((asset) => asset.format === 'png')).toBe(true)
    const pngAsset = visualAssets.find((asset) => asset.format === 'png')!
    const pngBytes = readFileSync(join(dir, pngAsset.path))
    expect(pngBytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

    const narrationAssets = assets.filter((asset) => asset.source_tool === 'tts_selector')
    const script = (await fixture.script.read(projectId)).script as Record<string, any>
    expect(narrationAssets).toHaveLength(script.sections.length)
    for (const asset of narrationAssets) {
      expect(asset.type).toBe('audio')
      expect(asset.subtype).toBe('narration')
      expect(asset.voice_performance.delivery_cues_applied).toBe(true)
      expect(asset.voice_performance.provider_text_used).toBe(true)
      expect(asset.voice_performance.sample_approved).toBe(false)
      expect(asset.voice_performance.sample_path).toBe(metadata.samples.narration.path)
      expect(asset.voice_performance.source_section_id).toBeTruthy()
      const bytes = readFileSync(join(dir, asset.path))
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
      const coverage = metadata.narrationCoverage.find((item: Record<string, any>) => item.assetId === asset.id)
      expect(coverage).toBeTruthy()
      expect(Math.abs(asset.duration_seconds - coverage.expectedSpeechSeconds) / coverage.expectedSpeechSeconds).toBeLessThanOrEqual(0.15 + 1e-9)
    }
    expect(metadata.samples.narration.status).toBe('pending')
    expect(existsSync(join(dir, metadata.samples.narration.path))).toBe(true)
    expect(result.samples.narration).toMatchObject({ status: 'pending', path: metadata.samples.narration.path })
    const scenePlanRead = await fixture.scenePlan.read(projectId)
    const scenePlanScenes = (scenePlanRead.scenePlan as Record<string, any>).scenes as unknown[]
    expect(metadata.sceneCoverage).toHaveLength(scenePlanScenes.length)
    expect(metadata.musicStatus).toBe('not_requested')
    expect(metadata.deferredAssets.length).toBeGreaterThan(0)
    expect(result.deferredCount).toBe(metadata.deferredAssets.length)
    expect(result.assetCount).toBe(assets.length)
    expect(result.generatedCount).toBe(assets.length)
    expect(result.cachedHits).toBe(0)
    expect(fixture.runner.calls).toHaveLength(assets.length)
    expect(fixture.runner.calls.some((call) => call.toolName === 'tts_selector')).toBe(true)
    expect(fixture.runner.calls.some((call) => call.toolName !== 'tts_selector')).toBe(true)

    const costs = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(costs).toHaveLength(assets.length)
    expect(costs.every((item) => item.status === 'succeeded')).toBe(true)
    const expectedTotal = assets.reduce((sum, asset) => sum + Number(asset.cost_usd), 0)
    expect(result.totalCostUsd).toBeCloseTo(expectedTotal, 4)
    const ledgerCost = metadata.costLedger.reduce((sum: number, item: Record<string, any>) => sum + Number(item.costUsd), 0)
    expect(ledgerCost).toBeCloseTo(result.totalCostUsd, 4)

    const read = await fixture.assetService.read(projectId)
    expect(read.assetManifest).toMatchObject({ version: '1.0' })
    expect(read.approvalStatus).toBe('pending')
    expect(read.artifact.id).toBe(result.artifact.id)
    const targetAsset = assets[0]
    const assetRead = await fixture.assetService.read(projectId, result.artifact.id, targetAsset.id)
    expect(assetRead.assetId).toBe(targetAsset.id)
    expect(assetRead.asset).toMatchObject({ id: targetAsset.id, path: targetAsset.path })
    expect(assetRead.assetIndex).toBe(0)
    expect(assetRead.assetCount).toBe(assets.length)
    const unknownAsset = await expectAssetError(fixture.assetService.read(projectId, undefined, 'ghost-asset'), 'ASSET_UNKNOWN_REFERENCE')
    expect(unknownAsset.details?.reason).toBe('unknown_asset_id')
    await expectAssetError(fixture.assetService.read(projectId, 'ghost-artifact'), 'ASSET_ARTIFACT_NOT_FOUND')
  })

  it('records Muse2API remote generation as network used with unknown cost in manifest and asset details', async () => {
    const capabilities = proposalDemoCapabilities({ tools: ALL_TOOLS }) as Record<string, any>
    capabilities.tools.image_selector.provider = 'muse2api:test-backend'
    const fixture = await createFixture({
      capabilities,
      runnerOptions: {
        costUsdByTool: { ...DEFAULT_COSTS, image_selector: 0 },
        providerByTool: { image_selector: 'muse2api:test-backend' },
        networkUsedByTool: { image_selector: true },
        metadataByTool: {
          image_selector: {
            backendId: 'test-backend',
            remoteTaskId: 'remote-job-1',
            elapsedMs: 12,
            reused: false,
            costStatus: 'unknown',
            costNote: '真实费用未知',
            networkUsed: true,
          },
        },
      },
    })
    await approveScene(fixture, { imageProvider: 'muse2api:test-backend' })
    const projectId = fixture.project.id
    const generated = await fixture.assetService.generate(projectId)
    expect(generated.networkUsed).toBe(true)
    expect(generated.paidCalls).toBe(true)

    const manifest = generated.assetManifest as Record<string, any>
    const metadata = manifest.metadata as Record<string, any>
    expect(metadata.networkUsed).toBe(true)
    expect(metadata.paidCalls).toBe(true)
    expect(metadata.costStatus).toBe('partial_unknown')
    const imageAsset = (manifest.assets as Array<Record<string, any>>).find((item) => item.source_tool === 'image_selector')
    expect(imageAsset).toBeTruthy()
    expect(imageAsset!.provider).toBe('muse2api:test-backend')
    expect(imageAsset!.cost_usd).toBe(0)
    expect(metadata.unknownCostAssetIds).toContain(imageAsset!.id)
    expect(metadata.assetDetails[imageAsset!.id]).toMatchObject({
      requestedProvider: 'muse2api:test-backend',
      resolvedProvider: 'muse2api:test-backend',
      networkUsed: true,
      runnerMetadata: {
        backendId: 'test-backend',
        remoteTaskId: 'remote-job-1',
        elapsedMs: 12,
        reused: false,
        costStatus: 'unknown',
        costNote: '真实费用未知',
        networkUsed: true,
      },
    })

    const read = await fixture.assetService.read(projectId)
    expect(read.networkUsed).toBe(true)
    expect(read.paidCalls).toBe(true)
    const assetCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(assetCosts.length).toBeGreaterThan(1)
    const unknownCosts = assetCosts.filter((item) => item.status === 'unknown')
    expect(unknownCosts).toHaveLength(1)
    expect(unknownCosts[0]).toMatchObject({
      actualMinor: null,
      remoteJobId: 'remote-job-1',
    })
    const blockedContext = await expectAssetError(
      fixture.assetService.resolveApprovalContext(projectId, 'assets'),
      'ASSET_COST_RECONCILIATION_REQUIRED',
    )
    expect(blockedContext.retryable).toBe(false)
    const blocked = await expectAssetError(fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
      actor: 'reviewer',
      comment: '批准素材清单',
      artifactHash: generated.artifactHash,
    }), 'ASSET_COST_RECONCILIATION_REQUIRED')
    expect(blocked.retryable).toBe(false)
    const reconciled = fixture.repo.settleCost(unknownCosts[0].operationId, {
      status: 'reconciled',
      actualMinor: 120,
      remoteJobId: 'remote-job-1',
    })
    expect(reconciled.status).toBe('reconciled')
    const context = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    const approved = await fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
      actor: 'reviewer',
      comment: '批准素材清单',
      artifactHash: generated.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.networkUsed).toBe(true)
    expect(approved.paidCalls).toBe(true)
    expect((approved.assetManifest.metadata as Record<string, any>).costStatus).toBe('partial_unknown')
    expect((approved.assetManifest.metadata as Record<string, any>).assetDetails[imageAsset!.id].runnerMetadata).toMatchObject({
      remoteTaskId: 'remote-job-1',
      costStatus: 'unknown',
    })
  })

  it('blocks remote TTS narration when project consent is missing', async () => {
    const capabilities = proposalDemoCapabilities({ tools: ALL_TOOLS }) as Record<string, any>
    capabilities.tools.tts_selector.provider = 'tts-backend-test'
    capabilities.tools.tts_selector.requiresConsent = true
    const fixture = await createFixture({ capabilities })
    await approveScene(fixture)
    const projectId = fixture.project.id
    const failure = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_PROVIDER_UNAVAILABLE')
    expect(failure.details).toMatchObject({
      reason: 'tts_remote_consent_required',
      provider: 'tts-backend-test',
    })
    expect(fixture.runner.calls).toHaveLength(0)
  })

  it('passes ttsRemoteConsent and ttsVoiceId into narration tool inputs for approved remote TTS', async () => {
    const capabilities = proposalDemoCapabilities({ tools: ALL_TOOLS }) as Record<string, any>
    capabilities.tools.tts_selector.provider = 'tts-backend-test'
    capabilities.tools.tts_selector.requiresConsent = true
    const fixture = await createFixture({ capabilities })
    const projectId = fixture.project.id
    const current = fixture.repo.getProject(projectId)!
    fixture.repo.updateProject(projectId, current.revision, {
      settings: { ...current.settings, ttsRemoteConsent: true, ttsVoiceId: 'paipian' },
    })
    await approveScene(fixture)
    const result = await fixture.assetService.generate(projectId)
    const narrationCalls = fixture.runner.calls.filter((call) => call.toolName === 'tts_selector')
    expect(narrationCalls.length).toBeGreaterThan(0)
    for (const call of narrationCalls) {
      expect(call.inputs).toMatchObject({
        remote_tts_consent: true,
        voice_id: 'paipian',
        language: 'zh-CN',
      })
    }
    const manifest = result.assetManifest as Record<string, any>
    const narrationAssets = (manifest.assets as Array<Record<string, any>>).filter((asset) => asset.source_tool === 'tts_selector')
    expect(narrationAssets).toHaveLength(narrationCalls.length)
    expect(narrationAssets.every((asset) => asset.provider === 'tts-backend-test')).toBe(true)
  })

  it('reuses cached assets on repeated generation without rerunning tools or paying again', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const first = await fixture.assetService.generate(projectId)
    const firstCalls = fixture.runner.calls.length
    const firstCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:')).length
    expect(firstCalls).toBeGreaterThan(0)
    expect(firstCosts).toBe(firstCalls)

    fixture.runner.resetCalls()
    const second = await fixture.assetService.generate(projectId)
    expect(fixture.runner.calls).toHaveLength(0)
    expect(second.artifact.artifactRevision).toBe(2)
    expect(second.cachedHits).toBe(second.assetCount)
    expect(second.generatedCount).toBe(0)
    expect(second.totalCostUsd).toBeCloseTo(first.totalCostUsd, 4)
    expect(second.paidCalls).toBe(false)
    const secondCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:')).length
    expect(secondCosts).toBe(firstCosts)
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r1.json'))).toBe(true)
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r2.json'))).toBe(true)
    expect((second.assetManifest.metadata as Record<string, any>).cachedAssetIds.length).toBe(second.assetCount)
  })

  it('builds deterministic operation IDs and blocks automatic re-pay when cache disappears', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const first = await fixture.assetService.generate(projectId)
    const manifest = first.assetManifest as Record<string, any>
    const metadata = manifest.metadata as Record<string, any>
    const assets = manifest.assets as Array<Record<string, any>>
    const segment = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'asset'
    for (const asset of assets) {
      const detail = metadata.assetDetails[asset.id]
      expect(detail.operationId).toBe(
        `asset:${segment(projectId)}:assets:r1:${segment(asset.id)}:${segment(detail.requestedProvider)}:${detail.cacheKey}`,
      )
      const cost = fixture.repo.getCostByOperationId(detail.operationId)
      expect(cost).toMatchObject({ status: 'succeeded', projectId })
      expect(cost?.actualMinor).toBe(Math.round(Number(asset.cost_usd) * 100))
    }
    const firstCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(firstCosts).toHaveLength(assets.length)
    expect(new Set(firstCosts.map((item) => item.operationId)).size).toBe(firstCosts.length)

    fixture.runner.resetCalls()
    unlinkSync(join(projectDirOf(fixture), 'artifacts', 'asset_cache.json'))
    const failure = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_GENERATION_FAILED')
    expect(fixture.runner.calls).toHaveLength(0)
    const failedAssets = failure.details?.failedAssets as Array<Record<string, unknown>>
    expect(failedAssets.length).toBe(assets.length)
    expect(failedAssets.every((item) => item.code === 'ASSET_COST_RECONCILIATION_REQUIRED' && item.retryable === false)).toBe(true)
    const secondCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(secondCosts.map((item) => item.operationId)).toEqual(firstCosts.map((item) => item.operationId))
    expect(secondCosts.every((item) => item.status === 'succeeded')).toBe(true)
  })

  it('does not rerun already successful assets after a single asset failure and recovers on retry', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    let visualCalls = 0
    let firstSucceededCall: { assetId: string; toolName: string } | null = null
    let failedOnce = false
    const failSecondVisual = (request: { toolName: string; assetId: string }): Error | null => {
      if (request.toolName === 'tts_selector') return null
      visualCalls += 1
      if (visualCalls === 1) {
        firstSucceededCall = { assetId: request.assetId, toolName: request.toolName }
        return null
      }
      if (!failedOnce && visualCalls === 2) {
        failedOnce = true
        return new AssetToolError('ASSET_TOOL_FAILED', '模拟第二项视觉素材生成失败', true)
      }
      return null
    }
    fixture.runner.setFailWith(failSecondVisual)
    const failure = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_GENERATION_FAILED')
    expect(firstSucceededCall).toBeTruthy()
    const failedAssets = failure.details?.failedAssets as Array<Record<string, unknown>>
    expect(failedAssets).toHaveLength(1)
    expect(failedAssets[0]).toMatchObject({ code: 'ASSET_TOOL_FAILED' })
    expect(failure.details?.cachedHits).toBe(0)
    expect(fixture.repo.getProject(projectId)!.status).toBe('failed')
    const firstRunCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(firstRunCosts.some((item) => item.status === 'succeeded')).toBe(true)
    expect(firstRunCosts.some((item) => item.status === 'failed')).toBe(true)
    const cacheAfterFailure = JSON.parse(
      readFileSync(join(projectDirOf(fixture), 'artifacts', 'asset_cache.json'), 'utf8'),
    ) as { entries: Record<string, Record<string, any>> }
    const cachedEntry = Object.values(cacheAfterFailure.entries)
      .find((entry) => entry && entry.sha256 && entry.operationId)!
    expect(cachedEntry).toBeTruthy()
    const cachedOperationId = String(cachedEntry.operationId)
    expect(cachedOperationId).toContain(`:${firstSucceededCall!.assetId}:`)
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r1.json'))).toBe(false)
    const narrationCalls = fixture.runner.calls.filter((call) => call.toolName === 'tts_selector').length
    expect(narrationCalls).toBeGreaterThan(0)

    fixture.runner.setFailWith(undefined)
    fixture.runner.resetCalls()
    const recovered = await fixture.assetService.generate(projectId)
    expect(fixture.runner.calls.some((call) => call.assetId === firstSucceededCall!.assetId)).toBe(false)
    expect(fixture.runner.calls.filter((call) => call.toolName === 'tts_selector')).toHaveLength(0)
    expect(recovered.cachedHits).toBeGreaterThan(0)
    expect(recovered.generatedCount).toBeGreaterThan(0)
    expect(recovered.artifact.relativePath).toBe('artifacts/asset_manifest.r1.json')
    expect(recovered.approvalStatus).toBe('pending')
    const meta = recovered.assetManifest.metadata as Record<string, any>
    expect(meta.cachedAssetIds).toContain(firstSucceededCall!.assetId)
    expect(meta.generatedAssetIds).toContain(String(failedAssets[0].assetId))
    const failedAssetId = String(failedAssets[0].assetId)
    const recoveredOpId = String(meta.assetDetails[failedAssetId].operationId)
    expect(recoveredOpId).toMatch(/:attempt:2$/)
    const recoveredCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(recoveredCosts.filter((item) => item.status === 'succeeded')).toHaveLength(recovered.assetCount)
    expect(recoveredCosts.find((item) => item.operationId === recoveredOpId)).toMatchObject({ status: 'succeeded' })
    expect(recoveredCosts.find((item) => item.operationId === recoveredOpId.replace(/:attempt:2$/, ''))).toMatchObject({
      status: 'failed',
      actualMinor: 0,
    })
    expect(meta.assetDetails[firstSucceededCall!.assetId].operationId).toBe(cachedOperationId)
    expect(recoveredCosts.filter((item) => item.operationId === cachedOperationId)).toEqual([
      expect.objectContaining({ status: 'succeeded' }),
    ])
    const successfulAfter = await fixture.assetService.read(projectId)
    expect(successfulAfter.approvalStatus).toBe('pending')
  })

  it('settles billing-uncertain failures as unknown costs and blocks automatic re-pay', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    let failedOnce = false
    fixture.runner.setFailWith((request) => {
      if (request.toolName === 'tts_selector' || failedOnce) return null
      failedOnce = true
      return new AssetToolError('ASSET_TOOL_FAILED', '模拟远端网络中断', true, {
        billingUncertain: true,
        remoteJobId: 'remote-job-uncertain',
      })
    })
    const failure = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_GENERATION_FAILED')
    const failedAssets = failure.details?.failedAssets as Array<Record<string, unknown>>
    expect(failedAssets).toHaveLength(1)
    expect(failedAssets[0]).toMatchObject({
      code: 'ASSET_COST_RECONCILIATION_REQUIRED',
      retryable: false,
      billingUncertain: true,
      remoteJobId: 'remote-job-uncertain',
    })
    expect(String(failedAssets[0].message)).toContain('禁止自动重试')

    const assetCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    const unknownCosts = assetCosts.filter((item) => item.status === 'unknown')
    expect(unknownCosts).toHaveLength(1)
    expect(unknownCosts[0]).toMatchObject({
      actualMinor: null,
      remoteJobId: 'remote-job-uncertain',
    })
    expect(assetCosts.some((item) => item.status === 'succeeded')).toBe(true)

    fixture.runner.setFailWith(undefined)
    fixture.runner.resetCalls()
    await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_COST_RECONCILIATION_REQUIRED')
    expect(fixture.runner.calls).toHaveLength(0)

    const reconciled = fixture.repo.settleCost(unknownCosts[0].operationId, {
      status: 'reconciled',
      actualMinor: 50,
      remoteJobId: 'remote-job-uncertain',
    })
    expect(reconciled.status).toBe('reconciled')
    fixture.runner.resetCalls()
    const afterReconcile = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_GENERATION_FAILED')
    const stillBlocked = afterReconcile.details?.failedAssets as Array<Record<string, unknown>>
    expect(stillBlocked).toHaveLength(1)
    expect(stillBlocked[0]).toMatchObject({
      code: 'ASSET_COST_RECONCILIATION_REQUIRED',
      retryable: false,
    })
    expect(fixture.runner.calls).toHaveLength(0)
  })

  it('maps auth-revoked failures to non-retryable errors without switching providers or charging unknown', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    fixture.runner.setFailWith(() => new AssetToolError('ASSET_TOOL_FAILED', 'Muse 凭据被拒绝', true, { authRevoked: true }))
    const failure = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_GENERATION_FAILED')
    const failedAssets = failure.details?.failedAssets as Array<Record<string, unknown>>
    expect(failedAssets.length).toBeGreaterThan(0)
    expect(failedAssets.length).toBe(fixture.runner.calls.length)
    for (const item of failedAssets) {
      expect(item).toMatchObject({
        code: 'ASSET_TOOL_FAILED',
        retryable: false,
        authRevoked: true,
      })
      expect(String(item.message)).toContain('禁止自动重试或切换供应商')
    }
    const assetCosts = fixture.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
    expect(assetCosts).toHaveLength(fixture.runner.calls.length)
    expect(assetCosts.every((item) => item.status === 'failed' && item.actualMinor === 0)).toBe(true)
  })

  it('rejects runner results whose declared hash or resolution contradicts the real output contract', async () => {
    for (const variant of ['sha256', 'resolution'] as const) {
      const fixture = await createFixture()
      await approveScene(fixture)
      const projectId = fixture.project.id
      let mutated = false
      const customRunner = {
        id: 'contract-check-runner',
        supports: (toolName: string, provider?: string) => (
          fixture.runner.supports ? fixture.runner.supports(toolName, provider) : true
        ),
        execute: async (request: Parameters<typeof fixture.runner.execute>[0]) => {
          const result = await fixture.runner.execute(request)
          if (!mutated && request.toolName !== 'tts_selector') {
            mutated = true
            if (variant === 'sha256') return { ...result, sha256: '0'.repeat(64) }
            return { ...result, resolution: '4096x4096' }
          }
          return result
        },
      }
      const service = new AssetService({
        repo: fixture.repo,
        pipeline: fixture.pipeline,
        workspace: fixture.workspace,
        proposal: fixture.proposal,
        script: fixture.script,
        scenePlan: fixture.scenePlan,
        assetToolRunner: customRunner,
        narrationRunner: fixture.runner,
        now: () => FIXED_NOW,
      })
      const failure = await expectAssetError(service.generate(projectId), 'ASSET_GENERATION_FAILED')
      const failedAssets = failure.details?.failedAssets as Array<Record<string, unknown>>
      expect(failedAssets).toHaveLength(1)
      expect(failedAssets[0]).toMatchObject({ code: 'ASSET_TOOL_FAILED', retryable: false })
      expect(String(failedAssets[0].message)).toContain('素材输出契约校验失败')
      expect(String(failedAssets[0].message)).toContain(variant === 'sha256' ? 'SHA-256' : '分辨率')
      const failedAssetId = String(failedAssets[0].assetId)
      const failedCost = fixture.repo.listCosts(projectId)
        .find((item) => item.operationId.startsWith('asset:') && item.operationId.includes(`:${failedAssetId}:`))
      expect(failedCost).toBeTruthy()
      expect(failedCost!.status).toBe('failed')
      expect(fixture.repo.listCosts(projectId).some((item) => (
        item.operationId.includes(`:${failedAssetId}:`) && item.status === 'succeeded'
      ))).toBe(false)
    }
  })

  it('rejects tampered or missing asset files on read, approval and downstream guards', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const generated = await fixture.assetService.generate(projectId)
    const manifest = generated.assetManifest as Record<string, any>
    const target = (manifest.assets as Array<Record<string, any>>)[0]
    const targetPath = join(projectDirOf(fixture), target.path)
    const original = readFileSync(targetPath)

    const corrupted = Buffer.from(original)
    corrupted[corrupted.length - 1] ^= 0xff
    writeFileSync(targetPath, corrupted)
    const corruptRead = await expectAssetError(fixture.assetService.read(projectId), 'ASSET_ARTIFACT_INVALID')
    expect(corruptRead.message).toContain('哈希')
    const corruptApproval = await expectAssetError(
      fixture.assetService.resolveApprovalContext(projectId, 'assets'),
      'ASSET_ARTIFACT_INVALID',
    )
    expect(corruptApproval.code).toBe('ASSET_ARTIFACT_INVALID')

    unlinkSync(targetPath)
    const missingRead = await expectAssetError(fixture.assetService.read(projectId), 'ASSET_ARTIFACT_INVALID')
    expect(String(missingRead.details?.reason ?? missingRead.message)).toContain('missing')
    await expectAssetError(fixture.assetService.resolveApprovalContext(projectId, 'assets'), 'ASSET_ARTIFACT_INVALID')

    writeFileSync(targetPath, original)
    const restored = await fixture.assetService.read(projectId)
    expect(restored.approvalStatus).toBe('pending')

    const context = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    const before = fixture.repo.getProject(projectId)!
    const wrongHash = await expectAssetError(
      fixture.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: before.revision,
        actor: 'reviewer',
        comment: '错误哈希审批',
        artifactHash: '0'.repeat(64),
      }),
      'APPROVAL_HASH_MISMATCH',
    )
    expect(wrongHash.details).toMatchObject({ field: 'artifactHash' })
    await expectAssetError(
      fixture.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: before.revision,
        actor: 'reviewer',
        comment: '错误预算哈希审批',
        budgetHash: 'f'.repeat(64),
      }),
      'APPROVAL_HASH_MISMATCH',
    )
    await expectAssetError(
      fixture.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: before.revision + 99,
        actor: 'reviewer',
        comment: '过期 revision 审批',
        artifactHash: context.artifactHash,
      }),
      'REVISION_CONFLICT',
    )
  })

  it('approves, rejects, enforces revision hashes, preserves revisions and blocks downstream stages until approved', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id

    const missing = await expectAssetError(fixture.assetService.assertStageAllowed(projectId, 'compose'), 'ASSET_APPROVAL_REQUIRED')
    expect(missing.details?.reason).toBe('asset_manifest_missing')

    const generated = await fixture.assetService.generate(projectId)
    const pendingGuard = await expectAssetError(fixture.assetService.assertStageAllowed(projectId, 'compose'), 'ASSET_APPROVAL_REQUIRED')
    expect(pendingGuard.details?.reason).toBe('not_approved')
    await fixture.assetService.assertStageAllowed(projectId, 'assets')

    const context = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    const before = fixture.repo.getProject(projectId)!
    const approved = await fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: before.revision,
      actor: 'reviewer',
      comment: '批准素材清单',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.approval.decision).toBe('approved')
    expect(approved.reviewedArtifactHash).toBe(context.artifactHash)
    expect(approved.approvedArtifactHash).not.toBe(context.artifactHash)
    expect(approved.assetManifestRevision).toBe(2)
    expect(approved.paidCalls).toBe(true)
    expect(approved.artifact.relativePath).toBe('artifacts/asset_manifest.r2.json')
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r1.json'))).toBe(true)
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r2.json'))).toBe(true)
    expect(fixture.repo.getProject(projectId)!.status).toBe('queued')
    const approvedManifest = approved.assetManifest as Record<string, any>
    expect(approvedManifest.metadata.approvalStatus).toBe('approved')
    expect(approvedManifest.metadata.samples.narration.status).toBe('approved')
    for (const asset of approvedManifest.assets as Array<Record<string, any>>) {
      if (asset.source_tool === 'tts_selector') {
        expect(asset.voice_performance.sample_approved).toBe(true)
        expect(asset.voice_performance.review_notes).toBe('approved_in_asset_manifest')
      }
    }
    const readApproved = await fixture.assetService.read(projectId)
    expect(readApproved.approvalStatus).toBe('approved')
    expect(readApproved.assetManifestRevision).toBe(2)
    await expect(fixture.assetService.assertStageAllowed(projectId, 'compose')).resolves.toBeUndefined()
    await expect(fixture.assetService.assertStageAllowed(projectId, 'assets')).resolves.toBeUndefined()
    await expect(
      fixture.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '重复审批',
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
      }),
    ).rejects.toMatchObject({ code: 'ASSET_APPROVAL_INVALID' })

    const latest = fixture.repo.getProject(projectId)!
    fixture.repo.updateProject(projectId, latest.revision, {
      settings: { ...(latest.settings as Record<string, unknown>), topic: '虚构主题：已变化的项目主题' },
    })
    const staleGuard = await expectAssetError(fixture.assetService.assertStageAllowed(projectId, 'compose'), 'ASSET_APPROVAL_REQUIRED')
    expect(staleGuard.details?.reason).toBe('input_changed')

    const rejectFixture = await createFixture()
    await approveScene(rejectFixture)
    const rejectProjectId = rejectFixture.project.id
    const rejectGenerated = await rejectFixture.assetService.generate(rejectProjectId)
    const rejectContext = await rejectFixture.assetService.resolveApprovalContext(rejectProjectId, 'assets')
    const rejectBefore = rejectFixture.repo.getProject(rejectProjectId)!
    const rejected = await rejectFixture.assetService.rejectAssetManifest({
      projectId: rejectProjectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: rejectBefore.revision,
      actor: 'reviewer',
      comment: '驳回素材清单',
      artifactHash: rejectContext.artifactHash,
      budgetHash: rejectContext.budgetHash,
    })
    expect(rejected.decision).toBe('rejected')
    expect(rejectFixture.repo.getProject(rejectProjectId)!.status).toBe('draft')
    const rejectedRead = await rejectFixture.assetService.read(rejectProjectId)
    expect(rejectedRead.approvalStatus).toBe('rejected')
    expect(rejectGenerated.approvalStatus).toBe('pending')
    const rejectGuard = await expectAssetError(rejectFixture.assetService.assertStageAllowed(rejectProjectId, 'compose'), 'ASSET_APPROVAL_REQUIRED')
    expect(rejectGuard.details?.reason).toBe('not_approved')
    await expectAssetError(
      rejectFixture.assetService.finalizeApproval({
        projectId: rejectProjectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: rejectFixture.repo.getProject(rejectProjectId)!.revision,
        actor: 'reviewer',
        comment: '驳回后直接重批',
        artifactHash: rejectContext.artifactHash,
      }),
      'INVALID_STATE',
    )
  })

  it('rejects generation when the budget cap would be exceeded and when assets stage dependencies are unapproved', async () => {
    const fixture = await createFixture({ budget: { currency: 'USD', capMinor: 1, requirePaidApproval: true } })
    await approveScene(fixture)
    const projectId = fixture.project.id
    const budgetError = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_QUALITY_INSUFFICIENT')
    expect(budgetError.details?.reason).toBe('budget_exceeded')
    expect(existsSync(join(projectDirOf(fixture), 'artifacts', 'asset_manifest.r1.json'))).toBe(false)

    const blockedFixture = await createFixture()
    await blockedFixture.research.generate(blockedFixture.project.id)
    const blocked = await expectAssetError(blockedFixture.assetService.generate(blockedFixture.project.id), 'ASSET_BLOCKED')
    expect(blocked.details?.reason).toBe('scene_plan_not_approved')
  })

  it('regenerates one scene while preserving unrelated assets and requiring re-approval', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const dir = projectDirOf(fixture)
    const first = await fixture.assetService.generate(projectId)
    const manifest = first.assetManifest as Record<string, any>
    const assets = manifest.assets as Array<Record<string, any>>
    const metadata = manifest.metadata as Record<string, any>
    const targetVisual = assets.find((asset) => asset.source_tool !== 'tts_selector')!
    expect(targetVisual).toBeTruthy()
    const sceneId = String(targetVisual.scene_id)
    const targetIds = assets
      .filter((asset) => asset.source_tool !== 'tts_selector' && asset.scene_id === sceneId)
      .map((asset) => String(asset.id))
    expect(targetIds.length).toBeGreaterThan(0)
    const preservedIds = assets.filter((asset) => !targetIds.includes(String(asset.id))).map((asset) => String(asset.id))
    const originalBytes = new Map<string, Buffer>()
    for (const asset of assets) {
      originalBytes.set(String(asset.id), readFileSync(join(dir, String(asset.path))))
    }
    const oldCostById = new Map(assets.map((asset) => [String(asset.id), Number(asset.cost_usd)]))
    const preservedCost = preservedIds.reduce((sum, id) => sum + (oldCostById.get(id) ?? 0), 0)

    const context = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    const approved = await fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
      actor: 'reviewer',
      comment: '批准素材清单',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.assetManifestRevision).toBe(2)

    fixture.runner.resetCalls()
    await expectAssetError(
      fixture.assetService.regenerateScene(projectId, sceneId, { expectedArtifactRevision: 1 }),
      'REVISION_CONFLICT',
    )
    await expectAssetError(
      fixture.assetService.regenerateScene(projectId, 'ghost-scene'),
      'ASSET_UNKNOWN_REFERENCE',
    )

    const regenerated = await fixture.assetService.regenerateScene(projectId, sceneId)
    expect(regenerated.approvalStatus).toBe('pending')
    expect(regenerated.assetManifestRevision).toBe(3)
    expect(regenerated.previousArtifactId).toBe(approved.artifact.id)
    expect(regenerated.previousArtifactRevision).toBe(2)
    expect(regenerated.sceneId).toBe(sceneId)
    expect(regenerated.preservedAssetIds).toEqual(preservedIds)
    expect(regenerated.regeneratedAssetIds).toHaveLength(targetIds.length)
    expect(regenerated.regeneratedAssetIds.every((id) => !targetIds.includes(id))).toBe(true)
    expect(fixture.runner.calls).toHaveLength(targetIds.length)
    expect(fixture.runner.calls.every((call) => call.toolName !== 'tts_selector')).toBe(true)
    expect(fixture.runner.calls.every((call) => regenerated.regeneratedAssetIds.includes(call.assetId))).toBe(true)

    const nextManifest = regenerated.assetManifest as Record<string, any>
    const nextAssets = nextManifest.assets as Array<Record<string, any>>
    const nextMetadata = nextManifest.metadata as Record<string, any>
    expect(nextMetadata.approvalStatus).toBe('pending')
    expect(nextMetadata.regeneration).toMatchObject({
      sceneId,
      previousArtifactId: approved.artifact.id,
      previousArtifactRevision: 2,
      regeneratedAssetIds: regenerated.regeneratedAssetIds,
      preservedAssetIds: preservedIds,
    })
    expect(nextMetadata.assetDetails[regenerated.regeneratedAssetIds[0]].cacheKey).not.toBe(
      metadata.assetDetails[targetIds[0]].cacheKey,
    )
    for (const targetId of targetIds) {
      expect(nextAssets.some((asset) => asset.id === targetId)).toBe(false)
    }
    for (const preservedId of preservedIds) {
      const oldAsset = assets.find((asset) => asset.id === preservedId)!
      const keptAsset = nextAssets.find((asset) => asset.id === preservedId)
      expect(keptAsset).toBeTruthy()
      expect(keptAsset!.path).toBe(oldAsset.path)
      expect(keptAsset!.cost_usd).toBe(oldAsset.cost_usd)
      expect(nextMetadata.assetHashes[preservedId]).toEqual(metadata.assetHashes[preservedId])
      expect(nextMetadata.assetDetails[preservedId]).toEqual(metadata.assetDetails[preservedId])
      expect(readFileSync(join(dir, oldAsset.path)).equals(originalBytes.get(preservedId)!)).toBe(true)
    }
    for (const regeneratedId of regenerated.regeneratedAssetIds) {
      const entry = nextAssets.find((asset) => asset.id === regeneratedId)!
      expect(entry).toBeTruthy()
      expect(entry.path).toMatch(new RegExp(`-r3\\.`))
      expect(nextMetadata.assetHashes[regeneratedId].path).toBe(entry.path)
      expect(nextMetadata.assetDetails[regeneratedId].promptTriplet.post).toBeTruthy()
      expect(existsSync(join(dir, String(entry.path)))).toBe(true)
    }
    const newCostSum = regenerated.regeneratedAssetIds.reduce((sum, id) => {
      const asset = nextAssets.find((item) => item.id === id)!
      return sum + Number(asset.cost_usd)
    }, 0)
    expect(regenerated.totalCostUsd).toBeCloseTo(preservedCost + newCostSum, 4)
    expect(nextManifest.total_cost_usd).toBeCloseTo(preservedCost + newCostSum, 4)
    expect(regenerated.cachedHits).toBe(0)
    expect(regenerated.generatedCount).toBe(targetIds.length)
    expect(regenerated.paidCalls).toBe(true)
    expect(nextMetadata.samples.narration.status).toBe('pending')
    for (const asset of nextAssets.filter((item) => item.source_tool === 'tts_selector')) {
      expect(asset.voice_performance.sample_approved).toBe(false)
      expect(asset.voice_performance.sample_path).toBe(nextMetadata.samples.narration.path)
    }
    expect((regenerated.samples.visual as Record<string, unknown>).assetId).toBe(regenerated.regeneratedAssetIds[0])

    const oldPendingRead = await fixture.assetService.read(projectId, first.artifact.id)
    expect(oldPendingRead.assetManifestRevision).toBe(1)
    expect(oldPendingRead.approvalStatus).toBe('approved')
    expect((oldPendingRead.assetManifest.assets as unknown[]).length).toBe(assets.length)
    const oldApprovedRead = await fixture.assetService.read(projectId, approved.artifact.id)
    expect(oldApprovedRead.assetManifestRevision).toBe(2)
    expect(oldApprovedRead.approvalStatus).toBe('approved')
    expect(oldApprovedRead.assetManifest).toEqual(approved.assetManifest)
    for (const asset of assets) {
      expect(existsSync(join(dir, String(asset.path)))).toBe(true)
    }

    const pendingGuard = await expectAssetError(fixture.assetService.assertStageAllowed(projectId, 'compose'), 'ASSET_APPROVAL_REQUIRED')
    expect(pendingGuard.details?.reason).toBe('not_approved')
    const nextContext = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    expect(nextContext.artifact.id).toBe(regenerated.artifact.id)
    const reapproved = await fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
      actor: 'reviewer',
      comment: '重新批准单镜头重生成素材清单',
      artifactHash: nextContext.artifactHash,
      budgetHash: nextContext.budgetHash,
    })
    expect(reapproved.assetManifestRevision).toBe(4)
    expect((reapproved.assetManifest.metadata as Record<string, any>).approvalStatus).toBe('approved')
    expect((reapproved.assetManifest.metadata as Record<string, any>).samples.narration.status).toBe('approved')
    await expect(fixture.assetService.assertStageAllowed(projectId, 'compose')).resolves.toBeUndefined()
  })

  it('allows full regeneration of stale inputs without overwriting old assets and rejects stale or missing manifests', async () => {
    const fixture = await createFixture()
    await approveScene(fixture)
    const projectId = fixture.project.id
    const dir = projectDirOf(fixture)
    const missingFixture = await createFixture()
    await approveScene(missingFixture)
    await expectAssetError(
      missingFixture.assetService.regenerateScene(missingFixture.project.id, 'scene-1'),
      'ASSET_ARTIFACT_NOT_FOUND',
    )
    const first = await fixture.assetService.generate(projectId)
    const firstManifest = first.assetManifest as Record<string, any>
    const firstAssets = firstManifest.assets as Array<Record<string, any>>
    const firstPaths = new Set(firstAssets.map((asset) => String(asset.path)))
    const firstBytes = new Map(firstAssets.map((asset) => [String(asset.path), readFileSync(join(dir, String(asset.path)))]))
    const context = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
    const approved = await fixture.assetService.finalizeApproval({
      projectId,
      stageKey: 'assets',
      stageRevision: 1,
      expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
      actor: 'reviewer',
      comment: '批准素材清单',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })

    const sameInput = await expectAssetError(fixture.assetService.generate(projectId), 'ASSET_BLOCKED')
    expect(sameInput.message).toContain('已批准')

    const schemaPath = join(fixture.repoDir, 'schemas', 'artifacts', 'asset_manifest.schema.json')
    writeFileSync(schemaPath, `${readFileSync(schemaPath, 'utf8')}\n`, 'utf8')
    const targetSceneId = String(firstAssets.find((asset) => asset.source_tool !== 'tts_selector')!.scene_id)
    const staleRegenerate = await expectAssetError(
      fixture.assetService.regenerateScene(projectId, targetSceneId),
      'ASSET_STALE',
    )
    expect(staleRegenerate.details?.reason).toBe('asset_input_stale')

    fixture.runner.resetCalls()
    const regenerated = await fixture.assetService.generate(projectId)
    expect(regenerated.artifact.artifactRevision).toBe(3)
    expect(regenerated.approvalStatus).toBe('pending')
    const nextManifest = regenerated.assetManifest as Record<string, any>
    const nextAssets = nextManifest.assets as Array<Record<string, any>>
    expect(nextAssets.length).toBe(firstAssets.length)
    for (const asset of nextAssets) {
      expect(firstPaths.has(String(asset.path))).toBe(false)
      expect(String(asset.path)).toContain(String(nextManifest.metadata.inputHash).slice(0, 12))
      expect(existsSync(join(dir, String(asset.path)))).toBe(true)
    }
    for (const [path, bytes] of firstBytes) {
      expect(readFileSync(join(dir, path)).equals(bytes)).toBe(true)
    }
    const oldRead = await fixture.assetService.read(projectId, approved.artifact.id)
    expect(oldRead.approvalStatus).toBe('approved')
    expect(oldRead.assetManifest).toEqual(approved.assetManifest)
  })

  it.skipIf(!hasRealEngine || !hasFfmpeg)('adapts real upstream code_snippet output to the target project canvas', async () => {
    const root = makeTempRoot('asset-canvas')
    const projectsRoot = join(root, 'projects')
    const projectId = randomUUID()
    const projectRoot = join(projectsRoot, projectId)
    mkdirSync(join(projectRoot, 'assets', 'images'), { recursive: true })
    writeFileSync(join(projectRoot, 'project.json'), JSON.stringify({ id: projectId }), 'utf8')
    const runner = new BridgeAssetToolRunner({
      bridgeDir: REAL_BRIDGE_DIR,
      engineRoot: REAL_ENGINE_ROOT,
      projectsDir: projectsRoot,
      engineCommit: ENGINE_COMMIT,
      allowTools: ['code_snippet'],
      pythonPath: REAL_PYTHON,
      requestTimeoutMs: 120_000,
      handshakeTimeoutMs: 60_000,
    })
    try {
      const result = await runner.execute({
        projectId,
        projectRoot,
        toolName: 'code_snippet',
        provider: 'pygments',
        assetType: 'code',
        description: '真实代码片段画布适配',
        inputs: {
          code: 'const rehearsal = "十分钟约定";\nconsole.log(rehearsal);',
          language: 'javascript',
          theme: 'monokai',
          line_numbers: true,
          title: 'Scene 3',
          output_path: 'assets/images/code-canvas-test.png',
        },
        outputPath: 'assets/images/code-canvas-test.png',
        assetId: 'code-canvas-test',
        targetResolution: { width: 720, height: 1280 },
      })
      expect(result.resolution).toBe('720x1280')
      const bytes = readFileSync(join(projectRoot, 'assets', 'images', 'code-canvas-test.png'))
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(bytes.readUInt32BE(16)).toBe(720)
      expect(bytes.readUInt32BE(20)).toBe(1280)
      expect(result.metadata?.canvasTarget).toBe('720x1280')
      expect(typeof result.metadata?.canvasAdaptedFrom).toBe('string')
      expect(result.generationSummary).toContain('等比适配到 720x1280')
    } finally {
      await runner.close()
    }
  })

  it.skipIf(!hasRealEngine)('generates a real local asset manifest with real upstream schema, real Pillow diagram and real SAPI narration', async () => {
    const root = makeTempRoot('asset-real')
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
      topic: '虚构主题：本地解释视频素材生成验证',
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游素材清单测试项目',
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
    const bridgeRunner = new BridgeAssetToolRunner({
      bridgeDir: REAL_BRIDGE_DIR,
      engineRoot: REAL_ENGINE_ROOT,
      projectsDir: projectsRoot,
      engineCommit: ENGINE_COMMIT,
      allowTools: ['diagram_gen', 'code_snippet'],
      pythonPath: REAL_PYTHON,
      requestTimeoutMs: 120_000,
      handshakeTimeoutMs: 60_000,
    })
    const assetService = new AssetService({
      repo,
      pipeline,
      workspace,
      proposal,
      script,
      scenePlan,
      assetToolRunner: bridgeRunner,
      narrationRunner: new LocalSapiAssetToolRunner(),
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
      let sceneResult = await scenePlan.generate(project.id)
      let sceneArtifactHash = sceneResult.artifactHash
      const planClone = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
      const providers = planClone.metadata.availableAssetProviders as Record<string, string>
      const hasDiagram = planClone.scenes.some((scene: Record<string, any>) =>
        Array.isArray(scene.required_assets) && scene.required_assets.some((item: Record<string, any>) => item.tool === 'diagram_gen'))
      if (!hasDiagram && providers.diagram_gen) {
        planClone.scenes[0].required_assets.push({
          type: 'diagram',
          description: '真实本地流程图素材：展示排练流程',
          source: 'generate',
          tool: 'diagram_gen',
          provider: providers.diagram_gen,
        })
        const revised = await scenePlan.revise(project.id, sceneResult.artifact.id, planClone, {
          expectedArtifactRevision: sceneResult.scenePlanRevision,
        })
        sceneArtifactHash = revised.artifactHash
      }
      const sceneContext = await scenePlan.resolveApprovalContext(project.id, 'scene_plan')
      await scenePlan.finalizeApproval({
        projectId: project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: repo.getProject(project.id)!.revision,
        actor: 'reviewer',
        comment: '批准真实上游分镜',
        artifactHash: sceneArtifactHash,
        budgetHash: sceneContext.budgetHash,
      })
      const generated = await assetService.generate(project.id)
      const assetManifest = generated.assetManifest as Record<string, any>
      const assets = assetManifest.assets as Array<Record<string, any>>
      const metadata = assetManifest.metadata as Record<string, any>
      expect(generated.networkUsed).toBe(false)
      expect(generated.paidCalls).toBe(false)
      expect(generated.approvalStatus).toBe('pending')
      expect(generated.totalCostUsd).toBe(0)
      expect(assetManifest.version).toBe('1.0')
      expect(metadata.schemaHashes.asset_manifest).toHaveLength(64)
      const realVisual = assets.find((asset) => asset.source_tool === 'diagram_gen' || asset.source_tool === 'code_snippet')
      expect(realVisual).toBeTruthy()
      expect(realVisual!.format).toBe('png')
      const dir = join(projectsRoot, project.id)
      const visualBytes = readFileSync(join(dir, realVisual!.path))
      expect(visualBytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      const visualWidth = visualBytes.readUInt32BE(16)
      const visualHeight = visualBytes.readUInt32BE(20)
      expect(visualWidth).toBeGreaterThan(100)
      expect(visualHeight).toBeGreaterThan(50)
      const narrationAssets = assets.filter((asset) => asset.source_tool === 'tts_selector')
      expect(narrationAssets.length).toBeGreaterThan(0)
      for (const asset of narrationAssets) {
        const bytes = readFileSync(join(dir, asset.path))
        expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
        expect(asset.duration_seconds).toBeGreaterThan(0.2)
        expect(asset.voice_performance.delivery_cues_applied).toBe(true)
        expect(metadata.assetHashes[asset.id].sha256).toHaveLength(64)
      }
      const sampleBytes = readFileSync(join(dir, metadata.samples.narration.path))
      expect(sampleBytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
      const read = await assetService.read(project.id)
      expect(read.approvalStatus).toBe('pending')
      const context = await assetService.resolveApprovalContext(project.id, 'assets')
      const approved = await assetService.finalizeApproval({
        projectId: project.id,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: repo.getProject(project.id)!.revision,
        actor: 'reviewer',
        comment: '批准真实上游素材清单',
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
      })
      expect(approved.assetManifestRevision).toBe(2)
      await expect(assetService.assertStageAllowed(project.id, 'compose')).resolves.toBeUndefined()
    } finally {
      await bridgeRunner.close()
    }
  }, 180_000)
})
