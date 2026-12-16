import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GenerationQueue } from '../queue/GenerationQueue'
import { PaipiangeDatabase } from '../storage/database'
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
})
