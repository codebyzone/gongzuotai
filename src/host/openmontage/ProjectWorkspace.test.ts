import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_SECURITY_BOUNDARY } from './OpenMontageSecurity'
import { ProjectWorkspaceError, ProjectWorkspaceService, type ProjectWorkspaceProjectInput } from './ProjectWorkspace'
import { SyntheticProjectInitializer } from './ProjectWorkspace.fixtures'

const roots: string[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
const REAL_ENGINE_ROOT = join(homedir(), '.dsh', 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT)
const REAL_ENGINE_REPO = join(REAL_ENGINE_ROOT, 'repo')
const REAL_PYTHON = join(REAL_ENGINE_ROOT, 'venv', 'Scripts', 'python.exe')
const hasRealEngine = existsSync(join(REAL_ENGINE_REPO, 'lib', 'checkpoint.py')) && existsSync(REAL_PYTHON)

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeRoot(): string {
  const root = join(tmpdir(), `paipiange-om-workspace-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function projectInput(root: string, overrides: Partial<ProjectWorkspaceProjectInput> = {}): ProjectWorkspaceProjectInput {
  return {
    id: overrides.id ?? `project-${randomUUID()}`,
    title: overrides.title ?? '虚构中文项目',
    pipeline: overrides.pipeline ?? 'animated-explainer',
    engineCommit: overrides.engineCommit ?? ENGINE_COMMIT,
    manifestHash: overrides.manifestHash ?? 'f'.repeat(64),
    manifestVersion: overrides.manifestVersion ?? '2.0',
    revision: overrides.revision ?? 1,
    settings: overrides.settings ?? {
      topic: '虚构中文主题 brief',
      language: 'zh-CN',
      durationSec: 45,
      aspectRatio: '9:16',
      fps: 30,
      sourceAssetIds: ['asset-a', 'asset-b'],
      providerPreferences: { llm: 'muse-text', image: 'muse-image', tts: 'local-tts' },
      budget: { currency: 'CNY', capMinor: 500, requirePaidApproval: true },
    },
  }
}

async function expectWorkspaceError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(ProjectWorkspaceError)
  await promise.catch((cause) => {
    expect((cause as ProjectWorkspaceError).code).toBe(code)
  })
}

describe('ProjectWorkspaceService', () => {
  it('creates real project.json and context with settings, assets, brief and security boundary', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const initializer = new SyntheticProjectInitializer()
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer, now: () => new Date('2026-12-15T10:00:00.000Z') })
    const project = projectInput(root, { title: '中文视频 方案' })

    const result = await workspace.syncProject(project)
    expect(initializer.calls).toHaveLength(1)
    expect(initializer.calls[0]).toMatchObject({
      projectId: project.id,
      title: '中文视频 方案',
      pipeline: 'animated-explainer',
      projectsRoot,
    })
    expect(result.created).toBe(true)
    expect(result.rebuilt).toBe(false)

    const markerPath = join(projectsRoot, project.id, 'project.json')
    const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Record<string, unknown>
    expect(marker).toMatchObject({
      version: '1.0',
      project_id: project.id,
      title: '中文视频 方案',
      pipeline_type: 'animated-explainer',
      engine_commit: ENGINE_COMMIT,
      workspace_version: '1.0',
      manifest_hash: project.manifestHash,
      manifest_version: '2.0',
      project_revision: 1,
      language: 'zh-CN',
      target_duration_seconds: 45,
      aspect_ratio: '9:16',
      fps: 30,
    })
    expect(typeof marker.created_at).toBe('string')

    for (const segment of ['artifacts', 'assets/images', 'assets/video', 'assets/audio', 'assets/music', 'renders']) {
      expect(existsSync(join(projectsRoot, project.id, ...segment.split('/')))).toBe(true)
    }

    const context = JSON.parse(readFileSync(join(projectsRoot, project.id, 'project_context.json'), 'utf8')) as Record<string, unknown>
    expect(context).toMatchObject({
      version: '1.0',
      project_id: project.id,
      pipeline: 'animated-explainer',
      engine_commit: ENGINE_COMMIT,
      manifest_hash: project.manifestHash,
      manifest_version: '2.0',
      project_revision: 1,
      title: '中文视频 方案',
      language: 'zh-CN',
      target_duration_seconds: 45,
      aspect_ratio: '9:16',
      fps: 30,
      brief: {
        title: '中文视频 方案',
        topic: '虚构中文主题 brief',
        user_brief: '虚构中文主题 brief',
      },
      source_asset_ids: ['asset-a', 'asset-b'],
      provider_preferences: { llm: 'muse-text', image: 'muse-image', tts: 'local-tts' },
      budget: { currency: 'CNY', capMinor: 500, requirePaidApproval: true },
      security_boundary: AGENT_SECURITY_BOUNDARY,
    })
    expect(result.context.security_boundary).toBe(AGENT_SECURITY_BOUNDARY)

    const snapshot = await workspace.readProject(project.id)
    expect(snapshot.marker.project_id).toBe(project.id)
    expect(snapshot.context.project_id).toBe(project.id)
  })

  it('supports English titles and keeps same-title projects isolated by project id', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const initializer = new SyntheticProjectInitializer()
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer })
    const first = projectInput(root, { title: 'English Demo Video', settings: { language: 'en-US', topics: 'x' } })
    const second = projectInput(root, { title: 'English Demo Video', settings: { language: 'en-US', topic: 'different brief' } })

    const firstResult = await workspace.syncProject(first)
    const secondResult = await workspace.syncProject(second)
    expect(first.id).not.toBe(second.id)
    expect(firstResult.projectDir).not.toBe(secondResult.projectDir)
    expect(JSON.parse(readFileSync(join(firstResult.projectDir, 'project.json'), 'utf8'))).toMatchObject({
      project_id: first.id,
      title: 'English Demo Video',
    })
    expect(JSON.parse(readFileSync(join(secondResult.projectDir, 'project.json'), 'utf8'))).toMatchObject({
      project_id: second.id,
      title: 'English Demo Video',
    })
    expect(firstResult.context.brief.topic).toBe('')
    expect(secondResult.context.brief.topic).toBe('different brief')
  })

  it('updates marker/context on revision and settings changes without re-running initializer', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const initializer = new SyntheticProjectInitializer()
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer })
    const project = projectInput(root)
    const first = await workspace.syncProject(project)
    const createdAt = first.marker.created_at

    const updated = await workspace.syncProject({
      ...project,
      title: '更新后标题',
      revision: 2,
      settings: {
        ...project.settings,
        language: 'en-US',
        durationSec: 90,
        aspectRatio: '16:9',
        fps: 24,
        topic: 'updated brief',
      },
    })
    expect(initializer.calls).toHaveLength(1)
    expect(updated.created).toBe(false)
    expect(updated.rebuilt).toBe(false)
    expect(updated.marker).toMatchObject({
      title: '更新后标题',
      project_revision: 2,
      language: 'en-US',
      target_duration_seconds: 90,
      aspect_ratio: '16:9',
      fps: 24,
      created_at: createdAt,
    })
    expect(updated.context.brief.user_brief).toBe('updated brief')
    expect(updated.context.project_revision).toBe(2)
  })

  it('rebuilds incomplete workspaces and backs up corrupt project.json before rebuilding', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const initializer = new SyntheticProjectInitializer()
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer })
    const project = projectInput(root, { title: '重建项目' })
    const first = await workspace.syncProject(project)

    rmSync(join(first.projectDir, 'renders'), { recursive: true, force: true })
    const rebuiltLayout = await workspace.syncProject({ ...project, title: '重建项目标题' })
    expect(initializer.calls).toHaveLength(2)
    expect(rebuiltLayout.rebuilt).toBe(true)
    expect(rebuiltLayout.created).toBe(false)
    expect(rebuiltLayout.marker.project_id).toBe(project.id)
    expect(rebuiltLayout.marker.title).toBe('重建项目标题')
    expect(rebuiltLayout.marker.created_at).toBe(first.marker.created_at)

    writeFileSync(join(first.projectDir, 'project.json'), '{not-json', 'utf8')
    const rebuiltCorrupt = await workspace.syncProject({ ...project, title: '损坏恢复项目' })
    expect(rebuiltCorrupt.corruptMarkerBackup).toMatch(/^project\.json\.corrupt-/)
    const backups = readdirSync(first.projectDir).filter((name) => name.startsWith('project.json.corrupt-'))
    expect(backups.length).toBeGreaterThanOrEqual(1)
    expect(readFileSync(join(first.projectDir, rebuiltCorrupt.corruptMarkerBackup!), 'utf8')).toBe('{not-json')
    expect(JSON.parse(readFileSync(join(first.projectDir, 'project.json'), 'utf8'))).toMatchObject({
      project_id: project.id,
      title: '损坏恢复项目',
    })
    expect(JSON.parse(readFileSync(join(first.projectDir, 'project_context.json'), 'utf8'))).toMatchObject({
      project_id: project.id,
      brief: { title: '损坏恢复项目' },
    })
  })

  it('rejects unsafe project ids and exposes workspace errors with stable codes', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const initializer = new SyntheticProjectInitializer()
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer })

    for (const id of ['../escape', 'CON', 'trailing.', 'a/b', 'a\\b', '']) {
      await expectWorkspaceError(workspace.syncProject(projectInput(root, { id })), 'PROJECT_ID_INVALID')
    }
    expect(initializer.calls).toHaveLength(0)

    const unconfigured = new ProjectWorkspaceService({ initializer })
    expect(() => unconfigured.getProjectsRoot()).toThrowError(ProjectWorkspaceError)
    await expectWorkspaceError(unconfigured.syncProject(projectInput(root)), 'WORKSPACE_UNAVAILABLE')

    initializer.failWith = new Error('synthetic init failure')
    await expectWorkspaceError(workspace.syncProject(projectInput(root, { id: 'fail-project' })), 'WORKSPACE_INIT_FAILED')
    expect(existsSync(join(projectsRoot, 'fail-project', 'project.json'))).toBe(false)
  })

  it('discards only a newly created project directory during compensation', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer: new SyntheticProjectInitializer() })
    const project = projectInput(root)
    const result = await workspace.syncProject(project)
    expect(existsSync(result.projectDir)).toBe(true)
    workspace.discardNewProject(project.id)
    expect(existsSync(result.projectDir)).toBe(false)
    workspace.discardNewProject(project.id)
  })

  it('removes a project workspace on explicit delete and reports whether it existed', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'projects')
    const workspace = new ProjectWorkspaceService({ projectsRoot, initializer: new SyntheticProjectInitializer() })
    const project = projectInput(root)
    const result = await workspace.syncProject(project)
    expect(existsSync(result.projectDir)).toBe(true)
    expect(workspace.deleteProjectWorkspace(project.id)).toBe(true)
    expect(existsSync(result.projectDir)).toBe(false)
    expect(workspace.deleteProjectWorkspace(project.id)).toBe(false)
    expect(() => workspace.deleteProjectWorkspace('../escape')).toThrowError(ProjectWorkspaceError)
  })

  it.skipIf(!hasRealEngine)('initializes a real upstream project via installed engine init_project', async () => {
    const root = makeRoot()
    const projectsRoot = join(root, 'real-projects')
    const workspace = new ProjectWorkspaceService({
      repoDir: REAL_ENGINE_REPO,
      projectsRoot,
      pythonPath: REAL_PYTHON,
      timeoutMs: 30_000,
    })
    const project = projectInput(root, {
      title: '真实上游中文项目',
      settings: {
        topic: '真实上游 brief 主题',
        language: 'zh-CN',
        durationSec: 30,
        aspectRatio: '16:9',
        fps: 24,
        sourceAssetIds: ['licensed-asset-1'],
        providerPreferences: { image: 'muse-image' },
      },
    })

    const result = await workspace.syncProject(project)
    expect(result.created).toBe(true)
    expect(result.projectDir).toBe(join(projectsRoot, project.id))
    const marker = JSON.parse(readFileSync(join(result.projectDir, 'project.json'), 'utf8')) as Record<string, unknown>
    expect(marker).toMatchObject({
      version: '1.0',
      project_id: project.id,
      title: '真实上游中文项目',
      pipeline_type: 'animated-explainer',
      workspace_version: '1.0',
      language: 'zh-CN',
      target_duration_seconds: 30,
      aspect_ratio: '16:9',
      fps: 24,
      project_revision: 1,
    })
    expect(typeof marker.created_at).toBe('string')
    for (const segment of ['artifacts', 'assets/images', 'assets/video', 'assets/audio', 'assets/music', 'renders']) {
      expect(existsSync(join(result.projectDir, ...segment.split('/')))).toBe(true)
    }
    const createdAt = marker.created_at
    const updated = await workspace.syncProject({ ...project, title: '真实上游重建标题', revision: 2 })
    expect(updated.created).toBe(false)
    expect(updated.marker.project_id).toBe(project.id)
    expect(updated.marker.title).toBe('真实上游重建标题')
    expect(updated.marker.created_at).toBe(createdAt)
    expect(updated.context.brief.topic).toBe('真实上游 brief 主题')
    expect(updated.context.source_asset_ids).toEqual(['licensed-asset-1'])
  }, 45_000)
})
