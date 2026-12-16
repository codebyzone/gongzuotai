import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GenerationQueue } from '../queue/GenerationQueue'
import { PaipiangeDatabase } from '../storage/database'
import { AssetRepository } from '../storage/assetRepository'
import { GzhRepository } from '../storage/gzhRepository'
import { GzhPipelineService, type GzhPipelineDeps } from '../gzh/GzhPipelineService'
import type { ArticleBlock, GzhFact, GzhProjectConfig, GzhQualityReport } from '../../shared/gzh/types'
import { OpenMontageApiService } from './OpenMontageApiService'
import { TaskRepository } from '../storage/taskRepository'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetService } from './Asset'
import { AssetToolError, BridgeAssetToolRunner, LocalSapiAssetToolRunner, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { ComposeService } from './Compose'
import { BridgeComposeToolRunner, ComposeToolError, type ComposeToolRequest, type ComposeToolResult, type ComposeToolRunner } from './ComposeTools'
import { EditService } from './Edit'
import { PipelineService } from './PipelineService'
import { ProjectWorkspaceService } from './ProjectWorkspace'
import { ProposalService } from './Proposal'
import { proposalDemoCapabilities } from './Proposal.fixtures'
import { ResearchBriefService } from './ResearchBrief'
import { syntheticResearchSources } from './ResearchBrief.fixtures'
import { ScenePlanService } from './ScenePlan'
import { ScriptService } from './Script'
import { LocalSapiNarrationMeasurer } from './ScriptTts'

const roots: string[] = []
const runtimes: WorkflowRuntime[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT_ENV = process.env.OPENMONTAGE_T24_ENGINE_ROOT
const REAL_ENGINE_ROOT = REAL_ENGINE_ROOT_ENV ?? join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const REAL_BRIDGE_DIR = process.env.OPENMONTAGE_T24_BRIDGE_DIR ?? resolve(process.cwd(), '..', 'paipiange-openmontage-bridge')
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

afterEach(async () => {
  for (const runtime of runtimes.splice(0).reverse()) {
    try { await runtime.close() } catch { /* best-effort test teardown */ }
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

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('等待旧视频队列任务完成超时')
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10))
  }
}

interface AssetCallTracker {
  calls: Array<{ toolName: string; assetId: string }>
  succeeded: Array<{ toolName: string; assetId: string }>
}

type AssetRunnerMode = 'real' | 'interruptAfterFirst' | 'record'

function wrapAssetRunner(inner: AssetToolRunner, mode: AssetRunnerMode, tracker?: AssetCallTracker): AssetToolRunner {
  if (mode === 'real') return inner
  return {
    id: inner.id,
    ...(inner.supports ? { supports: (toolName: string) => inner.supports!(toolName) } : {}),
    async execute(request: AssetToolRequest): Promise<AssetToolResult> {
      tracker?.calls.push({ toolName: request.toolName, assetId: request.assetId })
      if (mode === 'interruptAfterFirst' && tracker && tracker.calls.length > 1) {
        throw new AssetToolError('ASSET_TOOL_FAILED', '模拟素材生成阶段进程崩溃中断', true)
      }
      const result = await inner.execute(request)
      tracker?.succeeded.push({ toolName: request.toolName, assetId: request.assetId })
      return result
    },
    async close(): Promise<void> {
      await inner.close?.()
    },
  }
}

interface ComposeTracker {
  calls: number
  interruptedPath?: string
}

type ComposeRunnerMode = 'real' | 'interrupt'

function wrapComposeRunner(inner: ComposeToolRunner, mode: ComposeRunnerMode, tracker?: ComposeTracker): ComposeToolRunner {
  if (mode === 'real') return inner
  return {
    id: inner.id,
    supports: (toolName: string) => inner.supports ? inner.supports(toolName) : toolName === 'video_compose',
    async execute(request: ComposeToolRequest): Promise<ComposeToolResult> {
      if (tracker) tracker.calls += 1
      const outputAbs = resolve(request.projectRoot, ...request.outputPath.split('/'))
      mkdirSync(resolve(request.projectRoot, 'renders'), { recursive: true })
      writeFileSync(outputAbs, Buffer.from('partial-render-interrupted-by-test'))
      if (tracker) tracker.interruptedPath = outputAbs
      throw new ComposeToolError('COMPOSE_TOOL_FAILED', '模拟渲染阶段进程崩溃中断', true)
    },
    async close(): Promise<void> {
      await inner.close?.()
    },
  }
}

interface WorkflowRuntime {
  storage: Awaited<ReturnType<typeof PaipiangeDatabase.open>>
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  pipeline: PipelineService
  research: ResearchBriefService
  proposal: ProposalService
  script: ScriptService
  scenePlan: ScenePlanService
  assetService: AssetService
  editService: EditService
  composeService: ComposeService
  close(): Promise<void>
}

interface RuntimeOptions {
  dataRoot: string
  projectsRoot: string
  assetMode?: AssetRunnerMode
  assetTracker?: AssetCallTracker
  composeMode?: ComposeRunnerMode
  composeTracker?: ComposeTracker
}

async function createRuntime(options: RuntimeOptions): Promise<WorkflowRuntime> {
  const storage = await PaipiangeDatabase.open({ dataRoot: options.dataRoot, seedBuiltin: false })
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({
    repoDir: REAL_ENGINE_REPO,
    projectsRoot: options.projectsRoot,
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
  const bridgeAsset = new BridgeAssetToolRunner({
    bridgeDir: REAL_BRIDGE_DIR,
    engineRoot: REAL_ENGINE_ROOT,
    projectsDir: options.projectsRoot,
    engineCommit: ENGINE_COMMIT,
    allowTools: ['diagram_gen', 'code_snippet'],
    pythonPath: REAL_PYTHON,
    requestTimeoutMs: 120_000,
    handshakeTimeoutMs: 60_000,
  })
  const sapiRunner = new LocalSapiAssetToolRunner()
  const assetRunner = wrapAssetRunner(bridgeAsset, options.assetMode ?? 'real', options.assetTracker)
  const narrationRunner = wrapAssetRunner(sapiRunner, options.assetMode ?? 'real', options.assetTracker)
  const assetService = new AssetService({
    repo,
    pipeline,
    workspace,
    proposal,
    script,
    scenePlan,
    assetToolRunner: assetRunner,
    narrationRunner,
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
    projectsDir: options.projectsRoot,
    engineCommit: ENGINE_COMMIT,
    allowTools: ['video_compose'],
    pythonPath: REAL_PYTHON,
    requestTimeoutMs: 1_800_000,
    handshakeTimeoutMs: 60_000,
  })
  const composeRunner = wrapComposeRunner(composeBridge, options.composeMode ?? 'real', options.composeTracker)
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
    remotionConcurrency: 8,
    now: () => FIXED_NOW,
  })
  let closed = false
  const runtime: WorkflowRuntime = {
    storage,
    repo,
    workspace,
    pipeline,
    research,
    proposal,
    script,
    scenePlan,
    assetService,
    editService,
    composeService,
    async close(): Promise<void> {
      if (closed) return
      closed = true
      try { await composeBridge.close() } catch { /* best effort */ }
      try { await bridgeAsset.close() } catch { /* best effort */ }
      storage.close()
    },
  }
  runtimes.push(runtime)
  return runtime
}


function sortedCostSnapshot(costs: Array<{ operationId: string; provider: string; status: string; estimatedMinor: number; actualMinor: number | null }>) {
  return costs
    .map((item) => ({
      operationId: item.operationId,
      provider: item.provider,
      status: item.status,
      estimatedMinor: item.estimatedMinor,
      actualMinor: item.actualMinor,
    }))
    .sort((a, b) => a.operationId.localeCompare(b.operationId))
}

describe('OpenMontage first Chinese knowledge video workflow', () => {
  it.skipIf(!hasRealEngine || !hasFfmpeg || process.platform !== 'win32')(
    'completes a real Chinese knowledge video with approval, asset and render crash recovery',
    async () => {
      const root = makeTempRoot('workflow-e2e')
      const dataRoot = join(root, 'data')
      const projectsRoot = join(root, 'projects')

      let runtime = await createRuntime({ dataRoot, projectsRoot })
      const manifest = runtime.pipeline.loadManifest('animated-explainer')
      const settings = {
        topic: '虚构主题：固定时段排练如何提升到场率',
        language: 'zh-CN',
        durationSec: 36,
        aspectRatio: '9:16',
        fps: 30,
        budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
        researchSources: syntheticResearchSources(),
      }
      const project = runtime.repo.createProject({
        id: randomUUID(),
        title: '真实端到端中文知识视频测试项目',
        pipeline: 'animated-explainer',
        engineCommit: ENGINE_COMMIT,
        manifestHash: manifest.manifestHash,
        settings,
      })
      const projectId = project.id
      await runtime.workspace.syncProject({
        id: project.id,
        title: project.title,
        pipeline: project.pipeline,
        engineCommit: project.engineCommit,
        manifestHash: manifest.manifestHash,
        manifestVersion: manifest.view.version,
        revision: 1,
        settings,
      })

      const restart = async (options: Partial<RuntimeOptions> = {}): Promise<WorkflowRuntime> => {
        await runtime.close()
        runtime = await createRuntime({ dataRoot, projectsRoot, ...options })
        const snapshot = await runtime.workspace.readProject(projectId)
        expect(snapshot.projectDir).toBe(join(projectsRoot, projectId))
        expect(existsSync(join(snapshot.projectDir, 'project.json'))).toBe(true)
        expect(existsSync(join(snapshot.projectDir, 'project_context.json'))).toBe(true)
        return runtime
      }

      const approvals: Array<{ stageKey: string; id: string; artifactHash: string }> = []
      const captureApproval = (stageKey: string) => {
        const approved = runtime.repo.listApprovals(projectId, { stageKey }).find((item) => item.decision === 'approved')
        expect(approved).toBeTruthy()
        approvals.push({ stageKey, id: approved!.id, artifactHash: approved!.artifactHash })
        return approved!
      }

      await runtime.research.generate(projectId)

      const pendingProposal = await runtime.proposal.generate(projectId)
      expect((await runtime.proposal.read(projectId)).artifactHash).toBe(pendingProposal.artifactHash)
      await restart()
      expect((await runtime.proposal.read(projectId)).artifactHash).toBe(pendingProposal.artifactHash)
      const proposalContext = await runtime.proposal.resolveApprovalContext(projectId, 'proposal')
      expect(proposalContext.budgetHash).toBeTruthy()
      await runtime.proposal.finalizeApprovedProposal({
        projectId,
        stageKey: 'proposal',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准方案（重启后）',
        renderRuntime: 'remotion',
        artifactHash: pendingProposal.artifactHash,
        budgetHash: proposalContext.budgetHash,
      })
      await restart()
      const proposalApproval = captureApproval('proposal')
      expect(proposalApproval.artifactHash).toBe(pendingProposal.artifactHash)
      expect(runtime.repo.getStage(projectId, 'proposal', 1)?.status).toBe('approved')

      const pendingScript = await runtime.script.generate(projectId)
      await restart()
      expect((await runtime.script.read(projectId)).artifactHash).toBe(pendingScript.artifactHash)
      const scriptContext = await runtime.script.resolveApprovalContext(projectId, 'script')
      await runtime.script.finalizeApproval({
        projectId,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准剧本（重启后）',
        artifactHash: pendingScript.artifactHash,
        budgetHash: scriptContext.budgetHash,
      })
      await restart()
      const scriptApproval = captureApproval('script')
      expect(scriptApproval.artifactHash).toBe(pendingScript.artifactHash)
      const scriptRead = await runtime.script.read(projectId)
      expect(scriptRead.approvalStatus).toBe('approved')
      expect(scriptRead.artifact.artifactRevision).toBe(2)

      const sceneResult = await runtime.scenePlan.generate(projectId)
      const planClone = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
      const providers = planClone.metadata.availableAssetProviders as Record<string, string>
      expect(providers.diagram_gen).toBeTruthy()
      for (const scene of planClone.scenes as Array<Record<string, any>>) {
        scene.required_assets = [{
          type: 'diagram',
          description: '真实本地流程图素材：展示排练流程',
          source: 'generate',
          tool: 'diagram_gen',
          provider: providers.diagram_gen,
        }]
      }
      const revisedScene = await runtime.scenePlan.revise(projectId, sceneResult.artifact.id, planClone, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
      await restart()
      expect((await runtime.scenePlan.read(projectId)).artifactHash).toBe(revisedScene.artifactHash)
      const sceneContext = await runtime.scenePlan.resolveApprovalContext(projectId, 'scene_plan')
      await runtime.scenePlan.finalizeApproval({
        projectId,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准分镜（重启后）',
        artifactHash: revisedScene.artifactHash,
        budgetHash: sceneContext.budgetHash,
      })
      await restart()
      captureApproval('scene_plan')
      expect((await runtime.scenePlan.read(projectId)).approvalStatus).toBe('approved')

      const interruptedAssets: AssetCallTracker = { calls: [], succeeded: [] }
      await restart({ assetMode: 'interruptAfterFirst', assetTracker: interruptedAssets })
      await expect(runtime.assetService.generate(projectId)).rejects.toMatchObject({ code: 'ASSET_GENERATION_FAILED' })
      expect(interruptedAssets.succeeded).toHaveLength(1)
      const cachedAssetId = interruptedAssets.succeeded[0].assetId
      const firstProjectDir = (await runtime.workspace.readProject(projectId)).projectDir
      const cachePath = join(firstProjectDir, 'artifacts', 'asset_cache.json')
      expect(existsSync(cachePath)).toBe(true)
      const cacheAfterCrash = JSON.parse(readFileSync(cachePath, 'utf8')) as { entries: Record<string, any> }
      const cacheEntries = Object.values(cacheAfterCrash.entries)
      expect(cacheEntries).toHaveLength(1)
      const cachedEntry = cacheEntries[0]
      expect(typeof cachedEntry.operationId).toBe('string')
      expect(typeof cachedEntry.sha256).toBe('string')
      expect(runtime.repo.getStage(projectId, 'assets', 1)?.status).toBe('failed')
      expect(runtime.repo.getProject(projectId)?.status).toBe('failed')

      const resumedAssetCalls: AssetCallTracker = { calls: [], succeeded: [] }
      await restart({ assetMode: 'record', assetTracker: resumedAssetCalls })
      expect(runtime.repo.getStage(projectId, 'assets', 1)?.status).toBe('failed')
      const assetsResult = await runtime.assetService.generate(projectId)
      expect(assetsResult.cachedHits).toBe(1)
      expect(assetsResult.generatedCount).toBe(assetsResult.assetCount - 1)
      expect(resumedAssetCalls.calls.some((item) => item.assetId === cachedAssetId)).toBe(false)
      expect(resumedAssetCalls.succeeded).toHaveLength(assetsResult.assetCount - 1)
      const assetMeta = assetsResult.assetManifest.metadata as Record<string, any>
      expect(assetMeta.assetHashes[cachedAssetId].sha256).toBe(cachedEntry.sha256)
      expect(assetMeta.assetDetails[cachedAssetId].operationId).toBe(cachedEntry.operationId)
      expect(assetMeta.assetDetails[cachedAssetId].cached).toBe(true)
      const retriedAssetIds = resumedAssetCalls.calls.filter((item) => item.assetId !== cachedAssetId).map((item) => item.assetId)
      expect(retriedAssetIds.length).toBeGreaterThan(0)
      for (const assetId of retriedAssetIds) {
        expect(assetMeta.assetDetails[assetId].operationId).toContain(':attempt:2')
      }
      const assetCosts = runtime.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:'))
      const succeededAssetCosts = assetCosts.filter((item) => item.status === 'succeeded')
      expect(succeededAssetCosts).toHaveLength(assetsResult.assetCount)
      expect(new Set(succeededAssetCosts.map((item) => item.operationId)).size).toBe(assetsResult.assetCount)
      expect(succeededAssetCosts.every((item) => (item.actualMinor ?? 0) === 0)).toBe(true)
      expect(assetCosts.every((item) => (item.actualMinor ?? 0) === 0)).toBe(true)
      const assetContext = await runtime.assetService.resolveApprovalContext(projectId, 'assets')
      await runtime.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准素材（崩溃恢复后）',
        artifactHash: assetContext.artifactHash,
        budgetHash: assetContext.budgetHash,
      })
      await restart()
      captureApproval('assets')
      const assetRead = await runtime.assetService.read(projectId)
      expect(assetRead.approvalStatus).toBe('approved')
      expect(assetRead.assetManifestRevision).toBe(2)
      const costsAfterAssets = sortedCostSnapshot(runtime.repo.listCosts(projectId))
      const assetCostsAfterApproval = sortedCostSnapshot(runtime.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:')))

      const editResult = await runtime.editService.generate(projectId)
      const editReadBefore = await runtime.editService.read(projectId)
      expect(editReadBefore.artifactHash).toBe(editResult.artifactHash)
      await restart()
      const editReadAfter = await runtime.editService.read(projectId)
      expect(editReadAfter.artifactHash).toBe(editResult.artifactHash)
      expect(editReadAfter.artifact.id).toBe(editResult.artifact.id)
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId))).toEqual(costsAfterAssets)

      const interruptedCompose: ComposeTracker = { calls: 0 }
      await restart({ composeMode: 'interrupt', composeTracker: interruptedCompose })
      await expect(runtime.composeService.generate(projectId)).rejects.toMatchObject({ code: 'COMPOSE_RENDER_FAILED', retryable: true })
      expect(interruptedCompose.calls).toBe(1)
      const partialOutput = interruptedCompose.interruptedPath!
      expect(existsSync(partialOutput)).toBe(true)
      expect(partialOutput.endsWith(join('renders', 'render.r1.mp4'))).toBe(true)
      expect(runtime.repo.getStage(projectId, 'compose', 1)?.status).toBe('failed')
      expect(runtime.repo.getProject(projectId)?.status).toBe('draft')
      expect(runtime.repo.listEvents(projectId, { limit: 1000 }).some((event) => event.eventType === 'compose.render_failed')).toBe(true)
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId))).toEqual(costsAfterAssets)

      await restart({ composeMode: 'real' })
      const composeResult = await runtime.composeService.generate(projectId)
      expect(composeResult.composeRevision).toBe(2)
      expect(composeResult.output).not.toBeNull()
      expect(composeResult.output!.path).toBe('renders/render.r2.mp4')
      expect(composeResult.qcPassed).toBe(true)
      expect(composeResult.qc.issues).toEqual([])
      expect(composeResult.output!.width).toBe(1080)
      expect(composeResult.output!.height).toBe(1920)
      expect(Math.abs(composeResult.output!.fps - 30)).toBeLessThanOrEqual(1)
      expect(composeResult.output!.videoCodec).toBe('h264')
      expect(composeResult.output!.audioCodec).toBe('aac')
      expect(composeResult.output!.hasAudio).toBe(true)
      expect(composeResult.output!.durationSeconds).toBeGreaterThanOrEqual(30)
      expect(composeResult.output!.durationSeconds).toBeLessThanOrEqual(60)
      expect(composeResult.finalReview.status).toBe('pass')
      const report = composeResult.renderReport as Record<string, any>
      expect(report.outputs[0].resolution).toBe('1080x1920')
      expect(report.outputs[0].format).toBe('mp4')
      expect(report.metadata.qc.checks.visual_spotcheck.frames_sampled).toBe(4)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'video_compose')).toBe(true)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffprobe')).toBe(true)
      expect(report.metadata.qc.commands.some((cmd: any) => cmd.tool === 'ffmpeg')).toBe(true)
      expect(runtime.repo.getStage(projectId, 'compose', 1)?.status).toBe('succeeded')
      await expect(runtime.composeService.assertStageAllowed(projectId, 'publish')).resolves.toBeUndefined()
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId))).toEqual(costsAfterAssets)
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId).filter((item) => item.operationId.startsWith('asset:')))).toEqual(assetCostsAfterApproval)

      const finalOutputSha = composeResult.output!.sha256
      const finalArtifactId = composeResult.artifact.id
      await restart()
      const finalComposeRead = await runtime.composeService.read(projectId)
      expect(finalComposeRead.artifact.id).toBe(finalArtifactId)
      expect(finalComposeRead.composeRevision).toBe(2)
      expect(finalComposeRead.qcPassed).toBe(true)
      expect(finalComposeRead.output?.sha256).toBe(finalOutputSha)
      expect(finalComposeRead.finalReview.status).toBe('pass')
      expect((await runtime.assetService.read(projectId)).approvalStatus).toBe('approved')
      expect((await runtime.editService.read(projectId)).artifactHash).toBe(editResult.artifactHash)
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId))).toEqual(costsAfterAssets)

      const finalApprovals = runtime.repo.listApprovals(projectId)
      for (const expected of approvals) {
        expect(finalApprovals).toContainEqual(expect.objectContaining({
          id: expected.id,
          stageKey: expected.stageKey,
          decision: 'approved',
          artifactHash: expected.artifactHash,
        }))
      }
      expect(runtime.repo.getStage(projectId, 'assets', 1)?.status).toBe('approved')
      expect(runtime.repo.getStage(projectId, 'proposal', 1)?.status).toBe('approved')

      const projectDir = join(projectsRoot, projectId)
      for (const dir of ['artifacts', 'assets/images', 'assets/video', 'assets/audio', 'assets/music', 'renders']) {
        expect(existsSync(join(projectDir, ...dir.split('/')))).toBe(true)
      }
      expect(existsSync(join(projectDir, 'renders', 'render.r2.mp4'))).toBe(true)
      expect(existsSync(join(projectDir, 'artifacts', 'render_report.r2.json'))).toBe(true)
      expect(existsSync(join(projectDir, 'artifacts', 'final_review.r2.json'))).toBe(true)
      const dbArtifacts = runtime.repo.listArtifacts(projectId)
      expect(dbArtifacts.length).toBeGreaterThanOrEqual(8)
      for (const artifact of dbArtifacts) {
        const filePath = resolve(projectDir, ...artifact.relativePath.split('/'))
        expect(existsSync(filePath)).toBe(true)
        expect(sha256File(filePath)).toBe(artifact.sha256)
      }
      const finalAssetRead = await runtime.assetService.read(projectId)
      for (const asset of (finalAssetRead.assetManifest.assets as Array<Record<string, any>>)) {
        const assetPath = resolve(projectDir, ...String(asset.path).split('/'))
        expect(existsSync(assetPath)).toBe(true)
      }

      const tasks = new TaskRepository(runtime.storage.db)
      const queue = new GenerationQueue(tasks, { concurrency: 1, retryBaseDelayMs: 0 })
      let videoHandlerCalls = 0
      queue.register('video', async (task) => {
        videoHandlerCalls += 1
        return { ok: true, legacy: true, videoTask: task.id }
      })
      const videoTask = tasks.enqueue({ kind: 'video', queuePayload: { prompt: '虚构旧视频任务' } })
      queue.start()
      try {
        await waitFor(() => tasks.getById(videoTask.id)?.status === 'success')
      } finally {
        queue.stop()
      }
      expect(videoHandlerCalls).toBe(1)
      expect(tasks.getById(videoTask.id)?.result).toMatchObject({ ok: true, legacy: true, videoTask: videoTask.id })
      expect((await runtime.composeService.read(projectId)).output?.sha256).toBe(finalOutputSha)
      expect(runtime.repo.getStage(projectId, 'compose', 1)?.status).toBe('succeeded')
      expect(sortedCostSnapshot(runtime.repo.listCosts(projectId))).toEqual(costsAfterAssets)
    },
    1_800_000,
  )

  it.skipIf(!hasRealEngine || !hasFfmpeg || process.platform !== 'win32')(
    'imports a real approved gzh article, runs the real workflow and renders a 30-60 second MP4 without source mutation or WeChat sync',
    async () => {
      const root = makeTempRoot('workflow-gzh-e2e')
      const dataRoot = join(root, 'data')
      const projectsRoot = join(root, 'projects')
      const runtime = await createRuntime({ dataRoot, projectsRoot })
      const assets = new AssetRepository(runtime.storage.db, runtime.storage.paths)
      const gzhRepo = new GzhRepository(runtime.storage.db)
      const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
      const coverAssetId = assets.save({
        kind: 'image',
        name: '虚构封面：春季花园.png',
        mimeType: 'image/png',
        data: pngBytes,
        tags: ['synthetic'],
      }).id
      const inlineAssetId = assets.save({
        kind: 'image',
        name: '虚构插图：修剪工具.png',
        mimeType: 'image/png',
        data: pngBytes,
        tags: ['synthetic'],
      }).id

      const now = new Date().toISOString()
      const config: GzhProjectConfig = {
        topic: '虚构主题：社区花园的四季养护',
        sourceUrls: [],
        mode: 'simple',
        styleId: 'paipiange',
        generateImages: true,
        imageCount: 2,
        coverMode: 'first-image',
        extraRequirement: '',
        reviewMode: 'auto',
      }
      const sourceUrls = [
        'https://example.org/guides/garden-pruning',
        'https://example.org/guides/soil-moisture',
        'https://example.org/guides/season-plan',
        'https://example.org/guides/tool-care',
        'https://example.org/guides/compost-basics',
      ]
      const gzhProject = gzhRepo.createProject({
        title: '虚构文章：社区花园四季养护',
        mode: 'simple',
        config: { ...config, sourceUrls },
      })
      const gzhProjectId = gzhProject.id
      gzhRepo.addSourceUrls(gzhProjectId, sourceUrls)
      const storedSources = gzhRepo.listSources(gzhProjectId)
      expect(storedSources).toHaveLength(5)
      const sourceTitles = ['花木修剪指南', '土壤湿度记录', '四季养护计划', '园艺工具保养', '堆肥入门']
      const sourceExcerpts = ['春季修剪可减少养分消耗。', '表层土壤干燥后再浇水。', '按季节轮换养护任务。', '使用后清洁并晾干工具。', '干湿材料分层堆放。']
      storedSources.forEach((source, index) => {
        expect(gzhRepo.updateSource(source.id, {
          title: `虚构来源：${sourceTitles[index]}`,
          siteName: '虚构园艺站',
          status: 'retrieved',
          excerpt: `虚构摘要：${sourceExcerpts[index]}`,
          publishedAt: index === 0 ? '2026-03-01' : null,
          license: index === 0 ? 'CC-BY-4.0' : null,
          error: null,
          retrievedAt: now,
        })).toBe(true)
      })
      const facts: GzhFact[] = [
        { id: 'fact-1', claim: '春季修剪可以减少养分消耗。', sourceIds: [storedSources[0].id], status: 'verified' },
        { id: 'fact-2', claim: '表层土壤干燥后再浇水。', sourceIds: [storedSources[1].id], status: 'verified' },
        { id: 'fact-3', claim: '按季节轮换养护任务。', sourceIds: [storedSources[2].id], status: 'verified' },
      ]
      gzhRepo.replaceFacts(gzhProjectId, facts)
      const articleBlocks: ArticleBlock[] = [
        { id: 'h1', kind: 'h2', text: '春季修剪' },
        { id: 'p1', kind: 'p', text: '春季修剪可以减少养分消耗。园艺新手应先观察枝条状态，再决定修剪位置。' },
        { id: 'i1', kind: 'img', assetId: inlineAssetId, alt: '虚构插图：修剪工具', caption: '修剪工具' },
        { id: 'h2', kind: 'h2', text: '浇水与季节计划' },
        { id: 'p2', kind: 'p', text: '表层土壤干燥后再浇水，按季节轮换养护任务。' },
        { id: 'h3', kind: 'h2', text: '工具保养与堆肥' },
        { id: 'p3', kind: 'p', text: '使用后清洁并晾干工具。干湿材料分层堆放，能减少病虫害。' },
        { id: 'l1', kind: 'list', items: ['检查土壤湿度', '清洁并晾干工具'] },
      ]
      const articleMarkdown = '# 社区花园四季养护\n\n春季修剪可以减少养分消耗。园艺新手应先观察枝条状态，再决定修剪位置。\n\n表层土壤干燥后再浇水，按季节轮换养护任务。\n\n使用后清洁并晾干工具。干湿材料分层堆放，能减少病虫害。'
      gzhRepo.upsertRevision(gzhProjectId, 1, {
        title: '虚构文章：社区花园四季养护',
        digest: '虚构摘要：从修剪、浇水到工具保养的社区花园养护方法。',
        author: '匿名作者',
        markdown: articleMarkdown,
        blocks: articleBlocks,
        themeId: 'paipiange',
        ruleVersion: '1.0',
        humanized: true,
        wordCount: 150,
      })
      const quality: GzhQualityReport = {
        ruleVersion: '1.0',
        passed: true,
        hardFails: 0,
        warnings: 0,
        checks: [],
        issues: [],
        checkedAt: now,
      }
      gzhRepo.saveQualityReport(gzhProjectId, 1, quality)
      gzhRepo.updateProject(gzhProjectId, {
        status: 'ready',
        currentStep: 'finalize',
        currentDetail: '',
        errorCode: null,
        errorMessage: null,
        coverAssetId,
        wordCount: 150,
      })

      const gzhService = new GzhPipelineService({ repo: gzhRepo } as unknown as GzhPipelineDeps)
      const api = new OpenMontageApiService({
        repo: runtime.repo,
        tasks: new TaskRepository(runtime.storage.db),
        stageQueue: { probeRunner: async () => null } as never,
        assets,
        pipeline: runtime.pipeline,
        workspace: runtime.workspace,
        research: runtime.research,
        proposal: runtime.proposal,
        script: runtime.script,
        scenePlan: runtime.scenePlan,
        assetService: runtime.assetService,
        editService: runtime.editService,
        composeService: runtime.composeService,
        gzh: gzhService,
      })
      const imported = await api.importGzhProject({
        clientRequestId: 'gzh-workflow-import',
        gzhProjectId,
        pipeline: 'animated-explainer',
        retentionPolicy: 'retain_snapshot',
      }, 'gzh-workflow-import')
      expect(imported.status).toBe(201)
      const importedResponse = imported.response as {
        paidCalls: boolean
        project: { id: string; status: string; sourceType?: string; sourceId?: string; sourceRevision?: number; settings: Record<string, any> }
        snapshot: { stages: unknown[]; artifacts: unknown[]; costs: unknown[]; runs: unknown[]; approvals: unknown[]; activeRun: unknown }
        import: { sourceType: string; sourceId: string; sourceRevision: number; importVersion: number; assetCount: number; missingAssetCount: number }
        extraction: { version: string; narration: unknown[]; storyboard: unknown[]; images: Array<{ ref: string; assetState: string }>; facts: Array<{ verified: boolean }> }
      }
      expect(importedResponse.paidCalls).toBe(false)
      expect(importedResponse.project).toMatchObject({
        status: 'draft',
        sourceType: 'gzh',
        sourceId: gzhProjectId,
        sourceRevision: 1,
      })
      expect(importedResponse.project.settings.researchSources).toHaveLength(5)
      expect(importedResponse.snapshot.stages).toEqual([])
      expect(importedResponse.snapshot.artifacts).toEqual([])
      expect(importedResponse.snapshot.costs).toEqual([])
      expect(importedResponse.snapshot.runs).toEqual([])
      expect(importedResponse.snapshot.approvals).toEqual([])
      expect(importedResponse.snapshot.activeRun).toBeNull()
      expect(importedResponse.import).toMatchObject({
        sourceType: 'gzh',
        sourceId: gzhProjectId,
        sourceRevision: 1,
        importVersion: 1,
        assetCount: 2,
        missingAssetCount: 0,
      })
      expect(importedResponse.extraction.images.map((image) => [image.ref, image.assetState])).toEqual([
        ['cover', 'present'],
        ['inline-1', 'present'],
      ])
      expect(importedResponse.extraction.facts).toHaveLength(3)
      expect(importedResponse.extraction.facts.every((fact) => fact.verified)).toBe(true)
      const projectId = importedResponse.project.id

      const importDetail = api.getGzhImport(projectId)
      expect(importDetail.status).toBe(200)
      const detailResponse = importDetail.response as {
        paidCalls: boolean
        extraction: { version: string; articleTitle: string; sourceProjectId: string; storyboard: unknown[]; sources: unknown[] }
        snapshot: { text: { title: string }; license: { licenseStatus: string }; assets: Array<{ ref: string; referenceState: string }> }
      }
      expect(detailResponse.paidCalls).toBe(false)
      expect(detailResponse.extraction).toMatchObject({
        version: '1.0',
        articleTitle: '虚构文章：社区花园四季养护',
        sourceProjectId: gzhProjectId,
      })
      expect(detailResponse.extraction.storyboard.length).toBeGreaterThanOrEqual(2)
      expect(detailResponse.extraction.sources).toHaveLength(5)
      expect(detailResponse.snapshot.license.licenseStatus).toBe('not_declared')
      expect(detailResponse.snapshot.assets.map((asset) => asset.referenceState)).toEqual(['present', 'present'])

      const research = await runtime.research.generate(projectId)
      expect(research.networkUsed).toBe(false)
      expect(research.brief).toBeTruthy()

      const pendingProposal = await runtime.proposal.generate(projectId)
      const proposalContext = await runtime.proposal.resolveApprovalContext(projectId, 'proposal')
      await runtime.proposal.finalizeApprovedProposal({
        projectId,
        stageKey: 'proposal',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准方案（公众号导入）',
        renderRuntime: 'remotion',
        artifactHash: pendingProposal.artifactHash,
        budgetHash: proposalContext.budgetHash,
      })

      const pendingScript = await runtime.script.generate(projectId)
      const scriptContext = await runtime.script.resolveApprovalContext(projectId, 'script')
      await runtime.script.finalizeApproval({
        projectId,
        stageKey: 'script',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准剧本（公众号导入）',
        artifactHash: pendingScript.artifactHash,
        budgetHash: scriptContext.budgetHash,
      })

      const sceneResult = await runtime.scenePlan.generate(projectId)
      const planClone = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
      const providers = planClone.metadata.availableAssetProviders as Record<string, string>
      expect(providers.diagram_gen).toBeTruthy()
      for (const scene of planClone.scenes as Array<Record<string, any>>) {
        scene.required_assets = [{
          type: 'diagram',
          description: '真实本地流程图素材：展示社区花园四季养护流程',
          source: 'generate',
          tool: 'diagram_gen',
          provider: providers.diagram_gen,
        }]
      }
      const revisedScene = await runtime.scenePlan.revise(projectId, sceneResult.artifact.id, planClone, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
      const sceneContext = await runtime.scenePlan.resolveApprovalContext(projectId, 'scene_plan')
      await runtime.scenePlan.finalizeApproval({
        projectId,
        stageKey: 'scene_plan',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准分镜（公众号导入）',
        artifactHash: revisedScene.artifactHash,
        budgetHash: sceneContext.budgetHash,
      })

      const assetsResult = await runtime.assetService.generate(projectId)
      expect(assetsResult.generatedCount).toBeGreaterThan(0)
      const assetContext = await runtime.assetService.resolveApprovalContext(projectId, 'assets')
      await runtime.assetService.finalizeApproval({
        projectId,
        stageKey: 'assets',
        stageRevision: 1,
        expectedProjectRevision: runtime.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '批准素材（公众号导入）',
        artifactHash: assetContext.artifactHash,
        budgetHash: assetContext.budgetHash,
      })

      const editResult = await runtime.editService.generate(projectId)
      expect(editResult.artifactHash).toBeTruthy()
      const composeResult = await runtime.composeService.generate(projectId)
      expect(composeResult.output).not.toBeNull()
      expect(composeResult.qcPassed).toBe(true)
      expect(composeResult.qc.issues).toEqual([])
      expect(composeResult.output!.width).toBe(1080)
      expect(composeResult.output!.height).toBe(1920)
      expect(composeResult.output!.videoCodec).toBe('h264')
      expect(composeResult.output!.audioCodec).toBe('aac')
      expect(composeResult.output!.hasAudio).toBe(true)
      expect(composeResult.output!.durationSeconds).toBeGreaterThanOrEqual(30)
      expect(composeResult.output!.durationSeconds).toBeLessThanOrEqual(60)
      expect(composeResult.finalReview.status).toBe('pass')
      expect(runtime.repo.getStage(projectId, 'compose', 1)?.status).toBe('succeeded')
      const finalOutputPath = join(projectsRoot, projectId, ...composeResult.output!.path.split('/'))
      expect(existsSync(finalOutputPath)).toBe(true)
      expect(sha256File(finalOutputPath)).toBe(composeResult.output!.sha256)
      const probe = JSON.parse(execFileSync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height',
        '-of', 'json',
        finalOutputPath,
      ], { encoding: 'utf8' })) as { format: { duration: string }; streams: Array<Record<string, unknown>> }
      const probedDuration = Number(probe.format.duration)
      expect(probedDuration).toBeGreaterThanOrEqual(30)
      expect(probedDuration).toBeLessThanOrEqual(60)
      expect(probe.streams.some((stream) => stream.codec_type === 'video' && stream.codec_name === 'h264' && stream.width === 1080 && stream.height === 1920)).toBe(true)
      expect(probe.streams.some((stream) => stream.codec_type === 'audio' && stream.codec_name === 'aac')).toBe(true)

      const costs = runtime.repo.listCosts(projectId)
      expect(costs.every((item) => (item.actualMinor ?? 0) === 0)).toBe(true)
      const approvals = runtime.repo.listApprovals(projectId)
      for (const stageKey of ['proposal', 'script', 'scene_plan', 'assets']) {
        expect(approvals).toContainEqual(expect.objectContaining({ stageKey, decision: 'approved' }))
      }

      expect(gzhRepo.getProject(gzhProjectId)).toMatchObject({
        title: '虚构文章：社区花园四季养护',
        status: 'ready',
        currentRevision: 1,
        coverAssetId,
        wordCount: 150,
      })
      const unchangedRevision = gzhRepo.getRevision(gzhProjectId, 1)
      expect(unchangedRevision?.markdown).toBe(articleMarkdown)
      expect(unchangedRevision?.blocks).toEqual(articleBlocks)
      expect(gzhRepo.listSources(gzhProjectId)).toHaveLength(5)
      expect(gzhRepo.listFacts(gzhProjectId)).toHaveLength(3)
      expect(gzhRepo.listWechatSyncs(gzhProjectId)).toEqual([])
      expect(gzhRepo.listRevisions(gzhProjectId)).toHaveLength(1)

      const preservedImport = runtime.repo.getProjectImport(projectId)
      expect(preservedImport?.snapshot.sourceType).toBe('gzh')
      expect(preservedImport?.snapshot.sourceId).toBe(gzhProjectId)
      expect(preservedImport?.snapshot.sourceRevision).toBe(1)
      expect(runtime.repo.getProjectGzhImport(projectId)?.extraction.version).toBe('1.0')
    },
    1_800_000,
  )
})
