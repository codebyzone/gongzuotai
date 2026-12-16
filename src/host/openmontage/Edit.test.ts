import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { AssetError, AssetService } from './Asset'
import { createSyntheticAssetToolRunner } from './Asset.fixtures'
import { ASSET_MANIFEST_SYNTHETIC_SCHEMA } from './Asset.fixtures'
import { BridgeAssetToolRunner, LocalSapiAssetToolRunner } from './AssetTools'
import { EditError, EditService } from './Edit'
import {
  EDIT_APPROVAL_DEMO_MANIFEST,
  EDIT_DECISIONS_SYNTHETIC_SCHEMA,
  EDIT_DEMO_MANIFEST,
} from './Edit.fixtures'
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
const REAL_ENGINE_ROOT_ENV = process.env.OPENMONTAGE_T22_ENGINE_ROOT
const REAL_ENGINE_ROOT = REAL_ENGINE_ROOT_ENV ?? join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const REAL_BRIDGE_DIR = process.env.OPENMONTAGE_T22_BRIDGE_DIR ?? resolve(process.cwd(), '..', 'paipiange-openmontage-bridge')
const REAL_BRIDGE_SCRIPT = join(REAL_BRIDGE_DIR, 'bridge', 'openmontage_bridge.py')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py'))
  && existsSync(join(REAL_PYTHON))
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

function writeEditEngineRepo(repoDir: string): void {
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'artifacts'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'edit-demo.yaml'), EDIT_DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'edit-approval-demo.yaml'), EDIT_APPROVAL_DEMO_MANIFEST, 'utf8')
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
}

async function createFixture(options: {
  pipelineName?: string
  budget?: Record<string, unknown>
  runnerOptions?: Parameters<typeof createSyntheticAssetToolRunner>[0]
  capabilities?: { remotion?: boolean; hyperframes?: boolean; ffmpeg?: boolean; tools?: Record<string, boolean> }
} = {}) {
  const root = makeTempRoot('edit')
  const dataRoot = join(root, 'data')
  const repoDir = join(root, 'engine', 'repo')
  const projectsRoot = join(root, 'projects')
  writeEditEngineRepo(repoDir)
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  storages.push(storage)
  const repo = new VideoProjectRepository(storage.db)
  const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
  let capabilities = {
    hyperframes: true,
    ...(options.capabilities ?? {}),
  }
  const pipeline = new PipelineService({
    repoDir,
    capabilityProbe: {
      probe: async () => proposalDemoCapabilities({ tools: ALL_TOOLS, ...capabilities }) as unknown as import('./PipelineService').PipelineCapabilitySnapshot,
    },
    now: () => FIXED_NOW,
  })
  const pipelineName = options.pipelineName ?? 'edit-demo'
  const settings: Record<string, unknown> = {
    topic: '虚构主题：固定时段排练如何提升到场率',
    language: 'zh-CN',
    durationSec: 30,
    aspectRatio: '9:16',
    fps: 24,
    budget: options.budget ?? { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    researchSources: syntheticResearchSources(),
  }
  const manifest = pipeline.loadManifest(pipelineName)
  const project = repo.createProject({
    id: randomUUID(),
    title: '虚构剪辑字幕混音测试项目',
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
    tts: createSyntheticTtsMeasurer({
      secondsPerChineseChar: options.runnerOptions?.secondsPerChineseChar,
      secondsPerEnglishWord: options.runnerOptions?.secondsPerEnglishWord,
    }),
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
    visualDimensionsByTool: {
      diagram_gen: { width: 720, height: 1280 },
      code_snippet: { width: 720, height: 1280 },
      image_selector: { width: 720, height: 1280 },
    },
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
    project,
    settings,
    setCapabilities(next: { remotion?: boolean; hyperframes?: boolean; ffmpeg?: boolean }) {
      capabilities = { ...capabilities, ...next }
    },
  }
}

type Fixture = Awaited<ReturnType<typeof createFixture>>

function projectDirOf(fixture: Fixture): string {
  return join(fixture.projectsRoot, fixture.project.id)
}

async function prepareApprovedAssetManifest(fixture: Fixture, options: { music?: boolean; diagramEveryScene?: boolean } = {}) {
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
    comment: '批准方案以生成剪辑测试素材',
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
    comment: '批准剧本以生成剪辑测试素材',
    artifactHash: scriptGenerated.artifactHash,
    budgetHash: scriptContext.budgetHash,
  })
  const sceneResult = await fixture.scenePlan.generate(projectId)
  const plan = JSON.parse(JSON.stringify(sceneResult.scenePlan)) as Record<string, any>
  const providers = plan.metadata.availableAssetProviders as Record<string, string>
  let changed = false
  if (options.diagramEveryScene !== false) {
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
  }
  const needsMusic = options.music !== false
  if (needsMusic) {
    const firstScene = plan.scenes[0] as Record<string, any>
    const required = Array.isArray(firstScene.required_assets) ? firstScene.required_assets : []
    firstScene.required_assets = required
    const hasMusic = required.some((asset: Record<string, any>) => asset.tool === 'music_gen')
    if (!hasMusic && providers.music_gen) {
      required.push({
        type: 'music',
        description: '验证用本地背景配乐',
        source: 'generate',
        tool: 'music_gen',
        provider: providers.music_gen,
      })
      changed = true
    }
  }
  const revised = changed
    ? await fixture.scenePlan.revise(projectId, sceneResult.artifact.id, plan, {
        expectedArtifactRevision: sceneResult.scenePlanRevision,
      })
    : sceneResult
  const sceneContext = await fixture.scenePlan.resolveApprovalContext(projectId, 'scene_plan')
  await fixture.scenePlan.finalizeApproval({
    projectId,
    stageKey: 'scene_plan',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准分镜以生成剪辑测试素材',
    artifactHash: revised.artifactHash,
    budgetHash: sceneContext.budgetHash,
  })
  const generatedAssets = await fixture.assetService.generate(projectId)
  const assetContext = await fixture.assetService.resolveApprovalContext(projectId, 'assets')
  await fixture.assetService.finalizeApproval({
    projectId,
    stageKey: 'assets',
    stageRevision: 1,
    expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
    actor: 'reviewer',
    comment: '批准素材清单以生成剪辑决策',
    artifactHash: assetContext.artifactHash,
    budgetHash: assetContext.budgetHash,
  })
  return { generatedAssets, sceneResult: revised }
}

async function expectEditError(promise: Promise<unknown>, code: string): Promise<EditError> {
  try {
    await promise
  } catch (cause) {
    expect(cause).toBeInstanceOf(EditError)
    expect((cause as EditError).code).toBe(code)
    return cause as EditError
  }
  throw new Error(`Expected EditError ${code}`)
}

function ffprobeJson(filePath: string): Record<string, any> {
  const stdout = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath], {
    encoding: 'utf8',
    timeout: 15_000,
  })
  return JSON.parse(stdout) as Record<string, any>
}

describe('EditService', () => {
  it.skipIf(!hasFfmpeg)('generates schema-valid edit_decisions with measured timeline, aligned SRT, real mixed audio and transitions', async () => {
    const fixture = await createFixture()
    await prepareApprovedAssetManifest(fixture)
    const projectId = fixture.project.id
    const result = await fixture.editService.generate(projectId)
    const doc = result.editDecisions as Record<string, any>
    const meta = doc.metadata as Record<string, any>
    const timeline = result.timeline as Record<string, any>
    const subtitles = result.subtitles as Record<string, any>
    const audioMix = result.audioMix as Record<string, any>

    expect(result.artifact).toMatchObject({
      projectId,
      stageKey: 'edit',
      type: 'edit_decisions',
      artifactRevision: 1,
      relativePath: 'artifacts/edit_decisions.r1.json',
    })
    expect(result.approvalStatus).toBe('not_required')
    expect(result.approvalRequired).toBe(false)
    expect(result.networkUsed).toBe(false)
    expect(result.paidCalls).toBe(false)
    expect(doc.version).toBe('1.0')
    expect(doc.render_runtime).toBe('hyperframes')
    expect(meta.timingSource).toBe('ffprobe_measured')
    expect(meta.generationMode).toBe('local-edit-audio-subtitles')
    expect(meta.musicStatus).toBe('mixed')
    expect(result.musicUsed).toBe(true)
    expect(result.cutCount).toBe(Array.isArray(doc.cuts) ? doc.cuts.length : 0)
    expect(result.cutCount).toBeGreaterThan(0)
    expect(result.narrationSegmentCount).toBeGreaterThan(0)

    const sections = timeline.sections as Array<Record<string, any>>
    expect(sections).toHaveLength(result.narrationSegmentCount)
    expect(timeline.timingSource).toBe('ffprobe_measured')
    let cursorMs = 0
    let previousStartMs = 0
    for (const section of sections) {
      expect(section.measuredBy).toBe('ffprobe')
      expect(section.startMs).toBe(cursorMs)
      expect(section.endMs).toBe(section.startMs + section.durationMs)
      expect(section.durationMs).toBeGreaterThan(0)
      expect(section.durationSeconds).toBeCloseTo(section.durationMs / 1000, 3)
      cursorMs = section.endMs
      previousStartMs = Math.max(previousStartMs, section.startMs)
    }
    void previousStartMs
    expect(cursorMs).toBe(timeline.totalDurationMs)
    expect(timeline.totalDurationSeconds).toBeCloseTo(timeline.totalDurationMs / 1000, 3)

    const cuts = doc.cuts as Array<Record<string, any>>
    expect(cuts).toHaveLength(result.cutCount)
    let cutCursor = 0
    for (let index = 0; index < cuts.length; index += 1) {
      const cut = cuts[index]
      const timing = (timeline.cuts as Array<Record<string, any>>)[index]
      expect(cut.id).toBe(timing.cutId)
      expect(cut.in_seconds).toBe(0)
      expect(cut.out_seconds).toBeCloseTo(timing.durationSeconds, 3)
      expect(cut.out_seconds).toBeCloseTo((timing.endMs - timing.startMs) / 1000, 3)
      expect(timing.startMs).toBe(cutCursor)
      expect(cut.transition_duration).toBeGreaterThanOrEqual(0)
      expect(typeof cut.transition_in).toBe('string')
      expect(timing.sourceKind === 'runtime_card' || timing.sourceKind === 'image' || timing.sourceKind === 'video').toBe(true)
      cutCursor = timing.endMs
    }
    expect(cutCursor).toBe(timeline.totalDurationMs)
    expect(cuts.some((cut) => cut.transition_duration > 0)).toBe(true)

    expect(subtitles.enabled).toBe(true)
    expect(subtitles.format).toBe('srt')
    expect(subtitles.path).toBe('assets/subtitles/edit.r1.srt')
    expect(existsSync(join(projectDirOf(fixture), subtitles.path))).toBe(true)
    const srtText = readFileSync(join(projectDirOf(fixture), subtitles.path), 'utf8')
    const cues = subtitles.cues as Array<Record<string, any>>
    expect(cues.length).toBe(subtitles.cueCount)
    expect(cues.length).toBeGreaterThan(0)
    expect(srtText).toContain('-->')
    let lastEnd = 0
    for (const cue of cues) {
      expect(cue.startMs).toBeGreaterThanOrEqual(lastEnd)
      expect(cue.endMs).toBeGreaterThan(cue.startMs)
      expect(cue.endMs).toBeLessThanOrEqual(timeline.totalDurationMs)
      expect(cue.text.length).toBeGreaterThan(0)
      expect(cue.startTime).toMatch(/^\d{2}:\d{2}:\d{2},\d{3}$/)
      expect(cue.endTime).toMatch(/^\d{2}:\d{2}:\d{2},\d{3}$/)
      expect(srtText).toContain(`${cue.startTime} --> ${cue.endTime}`)
      lastEnd = cue.endMs
    }
    expect(lastEnd).toBeLessThanOrEqual(timeline.totalDurationMs)
    expect(lastEnd).toBeGreaterThan(timeline.totalDurationMs - 2000)

    const segments = doc.audio.narration.segments as Array<Record<string, any>>
    expect(segments).toHaveLength(sections.length)
    for (let index = 0; index < segments.length; index += 1) {
      expect(segments[index].asset_id).toBe(sections[index].assetId)
      expect(segments[index].start_seconds).toBeCloseTo(sections[index].narrationStartMs / 1000, 3)
      expect(segments[index].end_seconds).toBeCloseTo(sections[index].narrationEndMs / 1000, 3)
    }
    expect(doc.audio.music.asset_id).toBeTruthy()
    expect(doc.audio.music.volume).toBeGreaterThan(0)
    expect(doc.audio.music.ducking.enabled).toBe(true)

    expect(audioMix.hasAudio).toBe(true)
    expect(audioMix.musicIncluded).toBe(true)
    expect(audioMix.path).toBe('assets/audio/edit.mix.r1.wav')
    const mixPath = join(projectDirOf(fixture), audioMix.path)
    expect(existsSync(mixPath)).toBe(true)
    expect(readFileSync(mixPath).subarray(0, 4).toString('ascii')).toBe('RIFF')
    const mixProbe = ffprobeJson(mixPath)
    const audioStream = (mixProbe.streams as Array<Record<string, any>>).find((stream) => stream.codec_type === 'audio')
    expect(audioStream).toBeTruthy()
    expect(audioStream!.sample_rate).toBe('48000')
    expect(audioStream!.channels).toBe(2)
    expect(Number(mixProbe.format.duration)).toBeCloseTo(timeline.totalDurationSeconds, 1)

    const persisted = JSON.parse(readFileSync(join(projectDirOf(fixture), result.artifact.relativePath), 'utf8')) as Record<string, any>
    expect(persisted).toEqual(doc)
    const read = await fixture.editService.read(projectId)
    expect(read.artifact.id).toBe(result.artifact.id)
    expect(read.editDecisions).toEqual(doc)
    expect(read.approvalStatus).toBe('not_required')
    expect(read.audioMix).toEqual(audioMix)
    expect(read.subtitles).toEqual(subtitles)
    await expect(fixture.editService.assertStageAllowed(projectId, 'compose')).resolves.toBeUndefined()
    await expect(fixture.editService.assertStageAllowed(projectId, 'edit')).resolves.toBeUndefined()
    await expect(fixture.assetService.assertStageAllowed(projectId, 'compose')).resolves.toBeUndefined()
  }, 90_000)

  it.skipIf(!hasFfmpeg)('derives subtitle and cut timing from measured narration audio instead of script nominal timestamps', async () => {
    const slowFixture = await createFixture({ runnerOptions: { secondsPerChineseChar: 0.19, secondsPerEnglishWord: 0.32 } })
    await prepareApprovedAssetManifest(slowFixture)
    const slow = await slowFixture.editService.generate(slowFixture.project.id)

    const fastFixture = await createFixture({ runnerOptions: { secondsPerChineseChar: 0.31, secondsPerEnglishWord: 0.32 } })
    await prepareApprovedAssetManifest(fastFixture)
    const fast = await fastFixture.editService.generate(fastFixture.project.id)

    const slowTimeline = slow.timeline as Record<string, any>
    const fastTimeline = fast.timeline as Record<string, any>
    expect(fastTimeline.totalDurationMs).toBeGreaterThan(slowTimeline.totalDurationMs + 500)
    expect((fast.subtitles as Record<string, any>).cues[0].endMs).toBeGreaterThan((slow.subtitles as Record<string, any>).cues[0].endMs)
    expect(slowTimeline.timingSource).toBe('ffprobe_measured')

    const audioAssets = ((await slowFixture.assetService.read(slowFixture.project.id)).assetManifest as Record<string, any>).assets as Array<Record<string, any>>
    const narrationAssets = audioAssets.filter((asset) => asset.source_tool === 'tts_selector')
    const metricsDir = join(slowFixture.projectsRoot, slowFixture.project.id)
    for (const asset of narrationAssets) {
      const probe = ffprobeJson(join(metricsDir, asset.path))
      const measuredMs = Math.round(Number(probe.format.duration) * 1000)
      const timelineSection = (slowTimeline.sections as Array<Record<string, any>>).find((section) => section.assetId === asset.id)!
      expect(Math.abs((timelineSection.narrationEndMs - timelineSection.narrationStartMs) - measuredMs)).toBeLessThanOrEqual(1)
    }
  }, 120_000)

  it.skipIf(!hasFfmpeg)('rejects out-of-bounds subtitles, missing audio tracks, wrong resolution and runtime mismatches', async () => {
    const fixture = await createFixture()
    await prepareApprovedAssetManifest(fixture)
    const projectId = fixture.project.id
    const first = await fixture.editService.generate(projectId)
    const srtPath = join(projectDirOf(fixture), String((first.subtitles as Record<string, any>).path))
    const originalSrt = readFileSync(srtPath, 'utf8')
    writeFileSync(srtPath, originalSrt.replace(/(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})/, '00:00:00,000 --> 99:59:59,000'), 'utf8')
    const tamperedRead = await expectEditError(fixture.editService.read(projectId), 'EDIT_SUBTITLE_OUT_OF_BOUNDS')
    expect(tamperedRead.details?.reason).toBe('subtitle_out_of_bounds')
    writeFileSync(srtPath, originalSrt, 'utf8')
    await expect(fixture.editService.read(projectId)).resolves.toBeTruthy()

    const missingAudioFixture = await createFixture()
    await prepareApprovedAssetManifest(missingAudioFixture)
    const missingDir = projectDirOf(missingAudioFixture)
    const missingManifest = (await missingAudioFixture.assetService.read(missingAudioFixture.project.id)).assetManifest as Record<string, any>
    const narrationAsset = (missingManifest.assets as Array<Record<string, any>>).find((asset) => asset.source_tool === 'tts_selector')!
    rmSync(join(missingDir, narrationAsset.path))
    const missingNarration = await expectEditError(missingAudioFixture.editService.generate(missingAudioFixture.project.id), 'EDIT_AUDIO_MISSING')
    expect(missingNarration.details?.reason).toBe('asset_audio_file_missing')

    const missingMusicFixture = await createFixture()
    await prepareApprovedAssetManifest(missingMusicFixture)
    const musicDir = projectDirOf(missingMusicFixture)
    const musicManifest = (await missingMusicFixture.assetService.read(missingMusicFixture.project.id)).assetManifest as Record<string, any>
    const musicAsset = (musicManifest.assets as Array<Record<string, any>>).find((asset) => asset.source_tool === 'music_gen')!
    rmSync(join(musicDir, musicAsset.path))
    const missingMusic = await expectEditError(missingMusicFixture.editService.generate(missingMusicFixture.project.id), 'EDIT_AUDIO_MISSING')
    expect(missingMusic.details?.reason).toBe('asset_audio_file_missing')

    const resolutionFixture = await createFixture({
      runnerOptions: {
        visualDimensionsByTool: {
          diagram_gen: { width: 640, height: 360 },
          code_snippet: { width: 640, height: 360 },
          image_selector: { width: 640, height: 360 },
        },
      },
    })
    await prepareApprovedAssetManifest(resolutionFixture)
    const wrongResolution = await expectEditError(resolutionFixture.editService.generate(resolutionFixture.project.id), 'EDIT_RESOLUTION_MISMATCH')
    expect(wrongResolution.details?.reason).toBe('aspect_ratio_mismatch')
    expect(existsSync(join(projectDirOf(resolutionFixture), 'artifacts', 'edit_decisions.r1.json'))).toBe(false)

    const runtimeFixture = await createFixture()
    await prepareApprovedAssetManifest(runtimeFixture)
    runtimeFixture.setCapabilities({ hyperframes: false })
    const runtimeMismatch = await expectEditError(runtimeFixture.editService.generate(runtimeFixture.project.id), 'EDIT_RUNTIME_MISMATCH')
    expect(runtimeMismatch.details?.reason).toBe('render_runtime_unavailable')

    const shortMusicFixture = await createFixture({ runnerOptions: { musicDurationCapSeconds: 2 } })
    await prepareApprovedAssetManifest(shortMusicFixture)
    const shortMusic = await expectEditError(shortMusicFixture.editService.generate(shortMusicFixture.project.id), 'EDIT_MEDIA_DURATION_MISMATCH')
    expect(shortMusic.details?.reason).toBe('music_too_short')
    expect(existsSync(join(projectDirOf(shortMusicFixture), 'artifacts', 'edit_decisions.r1.json'))).toBe(false)
    expect(existsSync(join(projectDirOf(shortMusicFixture), 'assets', 'audio', 'edit.mix.r1.wav'))).toBe(false)
  }, 180_000)

  it.skipIf(!hasFfmpeg)('supports approval pipelines and blocks downstream compose until edit decisions are approved', async () => {
    const fixture = await createFixture({ pipelineName: 'edit-approval-demo' })
    await prepareApprovedAssetManifest(fixture)
    const projectId = fixture.project.id
    const missingGuard = await expectEditError(fixture.editService.assertStageAllowed(projectId, 'compose'), 'EDIT_APPROVAL_REQUIRED')
    expect(missingGuard.details?.reason).toBe('edit_artifact_missing')
    const generated = await fixture.editService.generate(projectId)
    expect(generated.approvalRequired).toBe(true)
    expect(generated.approvalStatus).toBe('pending')
    expect(fixture.repo.getProject(projectId)!.status).toBe('awaiting_approval')
    const pendingGuard = await expectEditError(fixture.editService.assertStageAllowed(projectId, 'compose'), 'EDIT_APPROVAL_REQUIRED')
    expect(pendingGuard.details?.reason).toBe('not_approved')
    const context = await fixture.editService.resolveApprovalContext(projectId, 'edit')
    const before = fixture.repo.getProject(projectId)!
    const approved = await fixture.editService.finalizeApproval({
      projectId,
      stageKey: 'edit',
      stageRevision: 1,
      expectedProjectRevision: before.revision,
      actor: 'reviewer',
      comment: '批准剪辑决策',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(approved.approval.decision).toBe('approved')
    expect(approved.reviewedArtifactHash).toBe(context.artifactHash)
    expect(approved.approvedArtifactHash).not.toBe(context.artifactHash)
    expect(approved.editDecisionsRevision).toBe(2)
    expect(approved.artifact.relativePath).toBe('artifacts/edit_decisions.r2.json')
    expect(approved.networkUsed).toBe(false)
    expect(approved.paidCalls).toBe(false)
    const approvedRead = await fixture.editService.read(projectId)
    expect(approvedRead.approvalStatus).toBe('approved')
    await expect(fixture.editService.assertStageAllowed(projectId, 'compose')).resolves.toBeUndefined()
    await expect(
      fixture.editService.finalizeApproval({
        projectId,
        stageKey: 'edit',
        stageRevision: 1,
        expectedProjectRevision: fixture.repo.getProject(projectId)!.revision,
        actor: 'reviewer',
        comment: '重复审批',
        artifactHash: context.artifactHash,
        budgetHash: context.budgetHash,
      }),
    ).rejects.toMatchObject({ code: 'EDIT_APPROVAL_INVALID' })
    const latest = fixture.repo.getProject(projectId)!
    fixture.repo.updateProject(projectId, latest.revision, {
      settings: { ...(latest.settings as Record<string, unknown>), topic: '虚构主题：审批后修改主题' },
    })
    const staleGuard = await expectEditError(fixture.editService.assertStageAllowed(projectId, 'compose'), 'EDIT_APPROVAL_REQUIRED')
    expect(staleGuard.details?.reason).toBe('input_changed')
  }, 90_000)

  it.skipIf(!hasFfmpeg)('rejects tampered artifact hashes and supports rejection flow', async () => {
    const fixture = await createFixture({ pipelineName: 'edit-approval-demo' })
    await prepareApprovedAssetManifest(fixture)
    const projectId = fixture.project.id
    await fixture.editService.generate(projectId)
    const artifactPath = join(projectDirOf(fixture), 'artifacts', 'edit_decisions.r1.json')
    const original = readFileSync(artifactPath, 'utf8')
    const tampered = JSON.parse(original) as Record<string, any>
    tampered.render_runtime = 'remotion'
    writeFileSync(artifactPath, JSON.stringify(tampered, null, 2), 'utf8')
    await expectEditError(fixture.editService.read(projectId), 'EDIT_ARTIFACT_INVALID')
    writeFileSync(artifactPath, original, 'utf8')

    const context = await fixture.editService.resolveApprovalContext(projectId, 'edit')
    const before = fixture.repo.getProject(projectId)!
    const rejected = await fixture.editService.rejectEditDecisions({
      projectId,
      stageKey: 'edit',
      stageRevision: 1,
      expectedProjectRevision: before.revision,
      actor: 'reviewer',
      comment: '驳回剪辑决策',
      artifactHash: context.artifactHash,
      budgetHash: context.budgetHash,
    })
    expect(rejected.decision).toBe('rejected')
    expect(fixture.repo.getProject(projectId)!.status).toBe('draft')
    expect((await fixture.editService.read(projectId)).approvalStatus).toBe('rejected')
    const guard = await expectEditError(fixture.editService.assertStageAllowed(projectId, 'compose'), 'EDIT_APPROVAL_REQUIRED')
    expect(guard.details?.reason).toBe('not_approved')
  }, 90_000)

  it.skipIf(!hasRealEngine || !hasFfmpeg)('generates real edit decisions from the installed upstream engine with real SAPI narration and ffmpeg mix', async () => {
    const root = makeTempRoot('edit-real')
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
      topic: '虚构主题：本地解释视频剪辑混音验证',
      language: 'zh-CN',
      durationSec: 30,
      aspectRatio: '9:16',
      fps: 24,
      budget: { currency: 'USD', capMinor: 10000, requirePaidApproval: true },
      researchSources: syntheticResearchSources(),
    }
    const project = repo.createProject({
      id: randomUUID(),
      title: '真实上游剪辑决策测试项目',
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
      const result = await editService.generate(project.id)
      const doc = result.editDecisions as Record<string, any>
      const meta = doc.metadata as Record<string, any>
      expect(result.approvalStatus).toBe('not_required')
      expect(result.renderRuntime).toBe('hyperframes')
      expect(meta.timingSource).toBe('ffprobe_measured')
      expect(meta.schemaHashes.edit_decisions).toHaveLength(64)
      const timeline = result.timeline as Record<string, any>
      expect(timeline.totalDurationMs).toBeGreaterThan(1000)
      expect((doc.cuts as Array<Record<string, any>>).length).toBeGreaterThan(0)
      const subtitles = result.subtitles as Record<string, any>
      expect(subtitles.cueCount).toBeGreaterThan(0)
      expect(existsSync(join(projectsRoot, project.id, subtitles.path))).toBe(true)
      const audioMix = result.audioMix as Record<string, any>
      const mixPath = join(projectsRoot, project.id, audioMix.path)
      expect(existsSync(mixPath)).toBe(true)
      const probe = ffprobeJson(mixPath)
      expect(Number(probe.format.duration)).toBeCloseTo(timeline.totalDurationSeconds, 1)
      expect((await editService.read(project.id)).artifact.id).toBe(result.artifact.id)
      await expect(editService.assertStageAllowed(project.id, 'compose')).resolves.toBeUndefined()
    } finally {
      await bridgeRunner.close()
    }
  }, 240_000)
})
