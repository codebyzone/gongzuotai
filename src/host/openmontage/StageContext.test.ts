import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { VideoProjectRecord } from '../storage/videoProjectRepository'
import { AGENT_SECURITY_BOUNDARY } from './OpenMontageSecurity'
import { PipelineService } from './PipelineService'
import { ProjectWorkspaceService } from './ProjectWorkspace'
import { SyntheticProjectInitializer } from './ProjectWorkspace.fixtures'
import { StageContextBuilder, StageContextError } from './StageContext'
import { syntheticResearchSources } from './ResearchBrief.fixtures'

const roots: string[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py')) && existsSync(REAL_PYTHON)

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const MANIFEST = `name: context-demo
version: "2.0"
description: Synthetic context fixture
category: demo
stages:
  - name: research
    skill: pipelines/context/research-director
  - name: script
    skill: pipelines/context/script-director
  - name: assets
  - name: escape
    skill: ../outside-director
  - name: missing
    skill: pipelines/context/missing-director
`

const SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          skill: { type: 'string' },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
})

function makeRepo(): { root: string; repoDir: string; projectsRoot: string } {
  const root = join(tmpdir(), `paipiange-om-context-${randomUUID()}`)
  roots.push(root)
  const repoDir = join(root, 'repo')
  const projectsRoot = join(root, 'projects')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'context'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'context-demo.yaml'), MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), SCHEMA, 'utf8')
  writeFileSync(
    join(repoDir, 'skills', 'pipelines', 'context', 'research-director.md'),
    '# Research Director\n\nSynthetic research skill content.\n',
    'utf8',
  )
  writeFileSync(
    join(repoDir, 'skills', 'pipelines', 'context', 'script-director.md'),
    '# Script Director\n\nSynthetic script skill content.\n',
    'utf8',
  )
  writeFileSync(
    join(repoDir, 'skills', 'pipelines', 'context', 'unrelated-director.md'),
    '# Unrelated\n\nUNRELATED_SKILL_MARKER_SHOULD_NOT_LOAD\n',
    'utf8',
  )
  writeFileSync(
    join(repoDir, 'outside-director.md'),
    '# Outside\n\nOUTSIDE_MARKER\n',
    'utf8',
  )
  return { root, repoDir, projectsRoot }
}

function projectRecord(root: string, overrides: Partial<VideoProjectRecord> = {}): VideoProjectRecord {
  return {
    id: overrides.id ?? `project-${randomUUID()}`,
    title: overrides.title ?? '虚构阶段上下文项目',
    pipeline: overrides.pipeline ?? 'context-demo',
    engineCommit: overrides.engineCommit ?? ENGINE_COMMIT,
    manifestHash: overrides.manifestHash ?? 'a'.repeat(64),
    agentKind: 'harness-headless',
    revision: overrides.revision ?? 1,
    status: 'draft',
    currentStage: null,
    sourceType: null,
    sourceId: null,
    sourceRevision: null,
    settings: overrides.settings ?? {
      topic: '虚构 brief：介绍本地视频流水线',
      language: 'zh-CN',
      durationSec: 60,
      aspectRatio: '9:16',
      fps: 30,
      sourceAssetIds: ['asset-1', 'asset-2'],
      providerPreferences: { llm: 'muse-text', image: 'muse-image' },
      budget: { currency: 'CNY', capMinor: 800, requirePaidApproval: true },
    },
    createdAt: overrides.createdAt ?? new Date().toISOString(),
    updatedAt: overrides.updatedAt ?? new Date().toISOString(),
    archivedAt: null,
  }
}

async function expectContextError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(StageContextError)
  await promise.catch((cause) => {
    expect((cause as StageContextError).code).toBe(code)
  })
}

describe('StageContextBuilder', () => {
  it('passes project brief, licensed assets, provider preferences and security boundary with only the selected skill', async () => {
    const { repoDir, projectsRoot } = makeRepo()
    const workspace = new ProjectWorkspaceService({
      repoDir,
      projectsRoot,
      initializer: new SyntheticProjectInitializer(),
    })
    const pipeline = new PipelineService({ repoDir })
    const builder = new StageContextBuilder({ workspace, pipeline })
    const project = projectRecord(repoDir)

    const context = await builder.buildStageContext(project, 'research')
    expect(context).toMatchObject({
      version: '1.0',
      projectId: project.id,
      title: project.title,
      pipeline: 'context-demo',
      stage: 'research',
      revision: 1,
      language: 'zh-CN',
      targetDurationSeconds: 60,
      aspectRatio: '9:16',
      fps: 30,
      brief: {
        title: project.title,
        topic: '虚构 brief：介绍本地视频流水线',
        userBrief: '虚构 brief：介绍本地视频流水线',
      },
      sourceAssetIds: ['asset-1', 'asset-2'],
      providerPreferences: { llm: 'muse-text', image: 'muse-image' },
      budget: { currency: 'CNY', capMinor: 800, requirePaidApproval: true },
      securityBoundary: AGENT_SECURITY_BOUNDARY,
      contextFile: 'project_context.json',
    })
    expect(context.skill).toMatchObject({
      name: 'pipelines/context/research-director',
      relativePath: 'skills/pipelines/context/research-director.md',
    })
    const expectedContent = readFileSync(join(repoDir, 'skills', 'pipelines', 'context', 'research-director.md'), 'utf8')
    expect(context.skill?.content).toBe(expectedContent)
    expect(context.skill?.sha256).toBe(createHash('sha256').update(expectedContent, 'utf8').digest('hex'))

    expect(context.prompt).toContain(AGENT_SECURITY_BOUNDARY)
    expect(context.prompt).toContain('虚构 brief：介绍本地视频流水线')
    expect(context.prompt).toContain('Licensed source asset IDs: asset-1, asset-2')
    expect(context.prompt).toContain('Provider preferences: {"llm":"muse-text","image":"muse-image"}')
    expect(context.prompt).toContain('Stage skill: skills/pipelines/context/research-director.md')
    const serialized = JSON.stringify(context)
    expect(serialized).not.toContain('UNRELATED_SKILL_MARKER_SHOULD_NOT_LOAD')
    expect(serialized).not.toContain('OUTSIDE_MARKER')
    expect(serialized).not.toContain('Synthetic script skill content')

    const contextFile = JSON.parse(readFileSync(join(projectsRoot, project.id, 'project_context.json'), 'utf8')) as Record<string, unknown>
    expect(contextFile.brief).toMatchObject({
      title: project.title,
      topic: '虚构 brief：介绍本地视频流水线',
      user_brief: '虚构 brief：介绍本地视频流水线',
    })
    expect(contextFile.security_boundary).toBe(AGENT_SECURITY_BOUNDARY)
    const marker = JSON.parse(readFileSync(join(projectsRoot, project.id, 'project.json'), 'utf8')) as Record<string, unknown>
    expect(marker).toMatchObject({
      project_id: project.id,
      title: project.title,
      pipeline_type: 'context-demo',
      language: 'zh-CN',
      target_duration_seconds: 60,
      aspect_ratio: '9:16',
      fps: 30,
    })
  })

  it('passes authorized research source summaries into the stage context without raw source facts', async () => {
    const { repoDir, projectsRoot } = makeRepo()
    const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
    const pipeline = new PipelineService({ repoDir })
    const builder = new StageContextBuilder({ workspace, pipeline })
    const project = projectRecord(repoDir, {
      settings: {
        topic: '虚构 brief：授权来源进入上下文',
        language: 'zh-CN',
        researchSources: syntheticResearchSources(),
      },
    })
    const context = await builder.buildStageContext(project, 'research')
    expect(context.authorizedSources).toHaveLength(5)
    expect(context.authorizedSources[0]).toMatchObject({
      id: 'src-a',
      title: '虚构社区排练观察报告 A',
      url: 'https://example.org/studies/synthetic-rehearsal-a',
      reliability: 'primary',
    })
    expect(context.prompt).toContain('Authorized research sources (only cite URLs from this list):')
    expect(context.prompt).toContain('https://example.org/studies/synthetic-rehearsal-a')
    expect(context.prompt).toContain('虚构社区排练观察报告 A')
    expect(context.prompt).not.toContain('虚构社区 A 在四周内完成了 42 次固定时段排练')
    const serialized = JSON.stringify(context)
    expect(serialized).not.toContain('虚构社区 A 在四周内完成了 42 次固定时段排练')

    const invalidProject = projectRecord(repoDir, {
      settings: { topic: '虚构 brief', researchSources: [{ title: '不安全来源', url: 'http://127.0.0.1/internal' }] },
    })
    await expectContextError(builder.buildStageContext(invalidProject, 'research'), 'STAGE_CONTEXT_INVALID')
  })

  it('returns null skill for stages without a skill and selects the requested stage skill', async () => {
    const { repoDir, projectsRoot } = makeRepo()
    const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
    const builder = new StageContextBuilder({ workspace, pipeline: new PipelineService({ repoDir }) })
    const project = projectRecord(repoDir)

    const assets = await builder.buildStageContext(project, 'assets')
    expect(assets.skill).toBeNull()
    expect(assets.prompt).toContain('Stage skill: none')

    const script = await builder.buildStageContext(project, 'script')
    expect(script.stage).toBe('script')
    expect(script.skill?.relativePath).toBe('skills/pipelines/context/script-director.md')
    expect(script.skill?.content).toContain('Synthetic script skill content')
    expect(JSON.stringify(script)).not.toContain('Synthetic research skill content')
  })

  it('rejects invalid stages, traversal skills and missing skills with stable error codes', async () => {
    const { repoDir, projectsRoot } = makeRepo()
    const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
    const builder = new StageContextBuilder({ workspace, pipeline: new PipelineService({ repoDir }) })
    const project = projectRecord(repoDir)

    await expectContextError(builder.buildStageContext(project, '../escape'), 'STAGE_KEY_INVALID')
    await expectContextError(builder.buildStageContext(project, 'unknown-stage'), 'STAGE_NOT_FOUND_IN_MANIFEST')
    await expectContextError(builder.buildStageContext(project, 'escape'), 'STAGE_SKILL_INVALID')
    await expectContextError(builder.buildStageContext(project, 'missing'), 'STAGE_SKILL_MISSING')
    expect(JSON.stringify(project)).not.toContain('OUTSIDE_MARKER')
  })

  it('rebuilds a corrupted workspace before building the stage context', async () => {
    const { repoDir, projectsRoot } = makeRepo()
    const workspace = new ProjectWorkspaceService({ repoDir, projectsRoot, initializer: new SyntheticProjectInitializer() })
    const builder = new StageContextBuilder({ workspace, pipeline: new PipelineService({ repoDir }) })
    const project = projectRecord(repoDir)
    await workspace.syncProject({
      id: project.id,
      title: project.title,
      pipeline: project.pipeline,
      engineCommit: project.engineCommit,
      settings: project.settings,
    })
    writeFileSync(join(projectsRoot, project.id, 'project.json'), 'corrupted', 'utf8')

    const context = await builder.buildStageContext(project, 'research')
    expect(context.projectId).toBe(project.id)
    const repaired = JSON.parse(readFileSync(join(projectsRoot, project.id, 'project.json'), 'utf8')) as Record<string, unknown>
    expect(repaired.project_id).toBe(project.id)
  })

  it.skipIf(!hasRealEngine)('loads only the requested stage skill from the real installed pipeline manifest', async () => {
    const root = join(tmpdir(), `paipiange-om-context-real-${randomUUID()}`)
    roots.push(root)
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 30_000,
    })
    const pipeline = new PipelineService({ repoDir: REAL_ENGINE_REPO })
    const builder = new StageContextBuilder({ workspace, pipeline })
    const manifestHash = pipeline.loadManifest('animated-explainer').manifestHash
    const project = projectRecord(REAL_ENGINE_REPO, {
      title: '真实上游上下文项目',
      pipeline: 'animated-explainer',
      manifestHash,
      settings: {
        topic: '真实上游中文 brief',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '9:16',
        fps: 24,
        sourceAssetIds: ['licensed-asset-1'],
        providerPreferences: { image: 'muse-image' },
      },
    })

    const context = await builder.buildStageContext(project, 'research')
    expect(context.skill?.relativePath).toBe('skills/pipelines/explainer/research-director.md')
    const expectedContent = readFileSync(join(REAL_ENGINE_REPO, 'skills', 'pipelines', 'explainer', 'research-director.md'), 'utf8')
    expect(context.skill?.content).toBe(expectedContent)
    expect(context.skill?.sha256).toBe(createHash('sha256').update(expectedContent, 'utf8').digest('hex'))
    expect(context.prompt).toContain(AGENT_SECURITY_BOUNDARY)
    expect(context.prompt).toContain('真实上游中文 brief')
    expect(context.prompt).toContain('Licensed source asset IDs: licensed-asset-1')
    expect(context.prompt).toContain('Stage skill: skills/pipelines/explainer/research-director.md')
    expect(context.brief.userBrief).toBe('真实上游中文 brief')
    expect(context.sourceAssetIds).toEqual(['licensed-asset-1'])
    expect(context.providerPreferences).toEqual({ image: 'muse-image' })

    const marker = JSON.parse(readFileSync(join(projectsRoot, project.id, 'project.json'), 'utf8')) as Record<string, unknown>
    expect(marker).toMatchObject({
      version: '1.0',
      project_id: project.id,
      title: '真实上游上下文项目',
      pipeline_type: 'animated-explainer',
      language: 'zh-CN',
      target_duration_seconds: 30,
      aspect_ratio: '9:16',
      fps: 24,
    })
  }, 45_000)
})
