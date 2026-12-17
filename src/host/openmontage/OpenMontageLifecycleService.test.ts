import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OPENMONTAGE_ENGINE_COMMIT, type OpenMontageEngineVersion, type OpenMontageInstallProgress } from '../../shared/openmontage/types'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { EngineManager, resolveOpenMontageDirectories } from './EngineManager'
import { activateEngineVersion, readEngineRegistry } from './EngineVersions'
import { OpenMontageLifecycleFailure, OpenMontageLifecycleService } from './OpenMontageLifecycleService'
import type { OpenMontageInstaller } from './OpenMontageInstaller'
import { PipelineService } from './PipelineService'

const temps: string[] = []
const cleanups: Array<() => void | Promise<void>> = []
const OLD_COMMIT = OPENMONTAGE_ENGINE_COMMIT
const NEW_COMMIT = 'b'.repeat(40)

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function emptyEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: '', Path: '' }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function openStorage(): Promise<{ dataRoot: string; storage: PaipiangeDatabase; repo: VideoProjectRepository }> {
  const dataRoot = join(tempDir('paipiange-om-lifecycle-'), 'private storage')
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  cleanups.push(() => storage.close())
  return { dataRoot, storage, repo: new VideoProjectRepository(storage.db) }
}

function writeEngineLayout(dataRoot: string, commit: string): void {
  const dirs = resolveOpenMontageDirectories(dataRoot, commit)
  mkdirSync(join(dirs.repo, '.git', 'refs', 'heads'), { recursive: true })
  writeFileSync(join(dirs.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(dirs.repo, '.git', 'refs', 'heads', 'main'), `${commit}\n`)
  if (process.platform === 'win32') {
    mkdirSync(join(dirs.venv, 'Scripts'), { recursive: true })
    writeFileSync(join(dirs.venv, 'Scripts', 'python.exe'), 'fixture')
    mkdirSync(dirs.node, { recursive: true })
    writeFileSync(join(dirs.node, 'node.exe'), 'fixture')
  } else {
    mkdirSync(join(dirs.venv, 'bin'), { recursive: true })
    writeFileSync(join(dirs.venv, 'bin', 'python'), 'fixture')
    mkdirSync(join(dirs.node, 'bin'), { recursive: true })
    writeFileSync(join(dirs.node, 'bin', 'node'), 'fixture')
  }
  writeFileSync(join(dirs.engine, 'install-state.json'), JSON.stringify({
    schemaVersion: 1,
    commit,
    status: 'completed',
    stage: 'completed',
    completedStages: [],
    repoUrl: 'fixture',
    pythonVersion: '3.11',
    nodeVersion: process.versions.node,
    startedAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    finishedAt: new Date(0).toISOString(),
    error: null,
    warnings: [],
    previousEngineBackup: null,
  }))
}

function createStubEngine(dataRoot: string, usableCommits: string[], readyCommits: string[]) {
  return {
    getActiveCommit: () => readEngineRegistry(dataRoot).activeCommit,
    getInstalledVersions: () => usableCommits.map((commit): OpenMontageEngineVersion => ({
      commit,
      path: resolveOpenMontageDirectories(dataRoot, commit).engine,
      active: readEngineRegistry(dataRoot).activeCommit === commit,
      previous: readEngineRegistry(dataRoot).previousCommit === commit,
      usable: true,
      repoCommit: commit,
      pythonVersion: '3.11',
      nodeVersion: process.versions.node,
      installedAt: new Date(0).toISOString(),
      installStatus: 'completed',
    })),
    diagnose: async (commit?: string) => {
      const resolved = (commit ?? readEngineRegistry(dataRoot).activeCommit).toLowerCase()
      const ready = readyCommits.includes(resolved)
      return {
        commit: resolved,
        engineReady: ready,
        issues: ready ? [] : ['fixture 引擎不可用'],
      }
    },
    getDirectories: (commit?: string) => resolveOpenMontageDirectories(dataRoot, commit ?? readEngineRegistry(dataRoot).activeCommit),
  } as unknown as EngineManager
}

function createStubInstaller(
  behavior: { status: OpenMontageInstallProgress['status']; error?: { code: string; message: string } | null },
): OpenMontageInstaller {
  const statusOf = (commit: string): OpenMontageInstallProgress => ({
    jobId: `job-${commit.slice(0, 6)}`,
    commit,
    status: behavior.status,
    stage: behavior.status === 'completed' ? 'completed' : behavior.status === 'failed' ? 'failed' : 'installing-composer',
    completedStages: [],
    progress: behavior.status === 'completed' ? 100 : 10,
    message: behavior.status === 'completed' ? 'fixture install complete' : 'fixture install result',
    resumed: false,
    alreadyInstalled: false,
    startedAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    finishedAt: new Date(0).toISOString(),
    error: behavior.error ?? null,
    warnings: [],
  })
  let running = false
  const installer = {
    getStatus: () => null,
    isRunning: () => running,
    createForCommit: (commit: string) => ({
      getStatus: () => statusOf(commit),
      isRunning: () => false,
      startInstall: () => {
        running = true
        return statusOf(commit)
      },
      waitForCompletion: async () => {
        running = false
        return statusOf(commit)
      },
    }),
  }
  return installer as unknown as OpenMontageInstaller
}

describe('OpenMontageLifecycleService', () => {
  it('upgrades through validation, atomically switches registry, keeps old project pinned and supports rollback', async () => {
    const { dataRoot, repo } = await openStorage()
    const project = repo.createProject({ title: '旧项目', pipeline: 'explainer', engineCommit: OLD_COMMIT, status: 'succeeded' })
    writeEngineLayout(dataRoot, OLD_COMMIT)
    writeEngineLayout(dataRoot, NEW_COMMIT)
    const engine = createStubEngine(dataRoot, [NEW_COMMIT], [OLD_COMMIT, NEW_COMMIT])
    const installer = createStubInstaller({ status: 'completed' })
    const lifecycle = new OpenMontageLifecycleService({ storageRoot: dataRoot, engine, installer, repo })

    expect(lifecycle.getVersionsSnapshot().activeCommit).toBe(OLD_COMMIT)
    const started = lifecycle.upgrade(NEW_COMMIT, { confirm: true })
    expect(started.status).toBe('running')
    await lifecycle.waitForIdle()

    const operation = lifecycle.getOperation()
    expect(operation?.status).toBe('completed')
    expect(operation?.targetCommit).toBe(NEW_COMMIT)
    const registry = readEngineRegistry(dataRoot)
    expect(registry.activeCommit).toBe(NEW_COMMIT)
    expect(registry.previousCommit).toBe(OLD_COMMIT)
    expect(registry.history.at(-1)).toMatchObject({ commit: NEW_COMMIT, previousCommit: OLD_COMMIT, reason: 'upgrade' })
    expect(repo.getProject(project.id)?.engineCommit).toBe(OLD_COMMIT)

    const snapshot = lifecycle.getVersionsSnapshot()
    expect(snapshot.activeCommit).toBe(NEW_COMMIT)
    expect(snapshot.previousCommit).toBe(OLD_COMMIT)
    expect(snapshot.canRollback).toBe(true)
    expect(snapshot.versions.find((item) => item.commit === OLD_COMMIT)).toMatchObject({ usable: true, previous: true, active: false })
    expect(snapshot.versions.find((item) => item.commit === NEW_COMMIT)).toMatchObject({ usable: true, active: true })

    await expect(lifecycle.rollback({ confirm: false })).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' })
    const rolled = await lifecycle.rollback({ confirm: true })
    expect(rolled.activeCommit).toBe(OLD_COMMIT)
    expect(rolled.previousCommit).toBe(NEW_COMMIT)
    expect(rolled.rolledBackFrom).toBe(NEW_COMMIT)
    const after = readEngineRegistry(dataRoot)
    expect(after.activeCommit).toBe(OLD_COMMIT)
    expect(after.previousCommit).toBe(NEW_COMMIT)
    expect(after.history.at(-1)).toMatchObject({ commit: OLD_COMMIT, previousCommit: NEW_COMMIT, reason: 'rollback' })
    expect(repo.getProject(project.id)?.engineCommit).toBe(OLD_COMMIT)
  })

  it('keeps the old active engine when upgrade install or validation fails', async () => {
    const { dataRoot, repo } = await openStorage()
    writeEngineLayout(dataRoot, OLD_COMMIT)
    const engine = createStubEngine(dataRoot, [], [OLD_COMMIT, NEW_COMMIT])
    const failingInstaller = createStubInstaller({ status: 'failed', error: { code: 'FIXTURE_INSTALL_FAILED', message: 'fixture failure' } })
    const lifecycle = new OpenMontageLifecycleService({ storageRoot: dataRoot, engine, installer: failingInstaller, repo })

    lifecycle.upgrade(NEW_COMMIT, { confirm: true })
    await lifecycle.waitForIdle()
    const failed = lifecycle.getOperation()
    expect(failed?.status).toBe('failed')
    expect(failed?.error?.code).toBe('FIXTURE_INSTALL_FAILED')
    expect(failed?.message).toContain('fixture failure')
    expect(readEngineRegistry(dataRoot).activeCommit).toBe(OLD_COMMIT)
    expect(readEngineRegistry(dataRoot).previousCommit).toBeNull()

    const invalidEngine = createStubEngine(dataRoot, [], [OLD_COMMIT])
    const validatingLifecycle = new OpenMontageLifecycleService({
      storageRoot: dataRoot,
      engine: invalidEngine,
      installer: createStubInstaller({ status: 'completed' }),
      repo,
    })
    validatingLifecycle.upgrade(NEW_COMMIT, { confirm: true })
    await validatingLifecycle.waitForIdle()
    const validationFailed = validatingLifecycle.getOperation()
    expect(validationFailed?.status).toBe('failed')
    expect(validationFailed?.error?.code).toBe('UPGRADE_VALIDATION_FAILED')
    expect(readEngineRegistry(dataRoot).activeCommit).toBe(OLD_COMMIT)

    await expect(lifecycle.rollback({ confirm: true })).rejects.toMatchObject({ code: 'ROLLBACK_TARGET_NOT_FOUND' })
    expect(() => lifecycle.upgrade('not-a-commit', { confirm: true })).toThrow(OpenMontageLifecycleFailure)
  })

  it('refuses upgrade, rollback and uninstall while a project is active', async () => {
    const { dataRoot, repo } = await openStorage()
    writeEngineLayout(dataRoot, OLD_COMMIT)
    writeEngineLayout(dataRoot, NEW_COMMIT)
    activateEngineVersion(dataRoot, OLD_COMMIT, 'activate')
    const running = repo.createProject({ title: '进行中的项目', pipeline: 'explainer', engineCommit: OLD_COMMIT, status: 'running' })
    const engine = createStubEngine(dataRoot, [OLD_COMMIT, NEW_COMMIT], [OLD_COMMIT, NEW_COMMIT])
    const lifecycle = new OpenMontageLifecycleService({
      storageRoot: dataRoot,
      engine,
      installer: createStubInstaller({ status: 'completed' }),
      repo,
    })
    expect(() => lifecycle.upgrade(NEW_COMMIT, { confirm: true })).toThrow(/运行中|活动/)
    await expect(lifecycle.rollback({ confirm: true })).rejects.toMatchObject({ code: 'ACTIVE_WORK' })
    expect(() => lifecycle.uninstall({ confirm: true })).toThrow(/运行中|活动/)
    expect(readEngineRegistry(dataRoot).activeCommit).toBe(OLD_COMMIT)
    expect(repo.getProject(running.id)?.status).toBe('running')
  })

  it('uninstall preserves projects and source assets by default and only removes explicitly selected data', async () => {
    const { dataRoot, repo } = await openStorage()
    writeEngineLayout(dataRoot, OLD_COMMIT)
    const project = repo.createProject({ title: '保留项目', pipeline: 'explainer', engineCommit: OLD_COMMIT, status: 'succeeded' })
    const projectsRoot = join(dataRoot, 'openmontage', 'projects')
    const projectDir = join(projectsRoot, project.id)
    mkdirSync(join(projectDir, 'renders'), { recursive: true })
    writeFileSync(join(projectDir, 'renders', 'render.mp4'), Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]))
    const exportsDir = join(dataRoot, 'openmontage', 'exports')
    mkdirSync(exportsDir, { recursive: true })
    writeFileSync(join(exportsDir, 'final.mp4'), 'export')
    const sourceAsset = join(dataRoot, 'assets', 'source.png')
    mkdirSync(join(dataRoot, 'assets'), { recursive: true })
    writeFileSync(sourceAsset, Buffer.from([137, 80, 78, 71]))

    const engine = createStubEngine(dataRoot, [], [OLD_COMMIT])
    const lifecycle = new OpenMontageLifecycleService({
      storageRoot: dataRoot,
      engine,
      installer: createStubInstaller({ status: 'completed' }),
      repo,
    })
    expect(() => lifecycle.uninstall({ confirm: false } as unknown as Parameters<typeof lifecycle.uninstall>[0])).toThrow(/确认/)

    const removed = lifecycle.uninstall({ confirm: true })
    expect(removed.removed.engines).toBe(1)
    expect(removed.removed.projects).toBe(0)
    expect(removed.removed.exports).toBe(false)
    expect(removed.preserved.userProjects).toBe(1)
    expect(removed.preserved.sourceAssets).toBe(true)
    expect(removed.preserved.exportedFiles).toBe(1)
    expect(removed.activeCommit).toBeNull()
    expect(removed.registryReset).toBe(true)
    expect(existsSync(resolveOpenMontageDirectories(dataRoot, OLD_COMMIT).engine)).toBe(false)
    expect(repo.getProject(project.id)).not.toBeNull()
    expect(existsSync(join(projectDir, 'renders', 'render.mp4'))).toBe(true)
    expect(existsSync(sourceAsset)).toBe(true)

    const cleaned = lifecycle.uninstall({
      confirm: true,
      removeEngines: false,
      removeProjects: true,
      removeExports: true,
      removeLogs: true,
      removeBackups: true,
    })
    expect(cleaned.removed.projects).toBe(1)
    expect(cleaned.removed.exports).toBe(true)
    expect(cleaned.preserved.userProjects).toBe(0)
    expect(cleaned.preserved.sourceAssets).toBe(true)
    expect(cleaned.activeCommit).toBe(OLD_COMMIT)
    expect(repo.getProject(project.id)).toBeNull()
    expect(existsSync(projectDir)).toBe(false)
    expect(existsSync(exportsDir)).toBe(false)
    expect(existsSync(sourceAsset)).toBe(true)
  })

  it('EngineManager and PipelineService resolve each project against its pinned engine commit', async () => {
    const dataRoot = tempDir('paipiange-om-pin-')
    writeEngineLayout(dataRoot, OLD_COMMIT)
    writeEngineLayout(dataRoot, NEW_COMMIT)
    activateEngineVersion(dataRoot, NEW_COMMIT, 'upgrade', { previousCommit: OLD_COMMIT })
    const manager = new EngineManager({ storageRoot: dataRoot, env: emptyEnv(), resourcesPath: '', probeTimeoutMs: 1_000 })
    expect(manager.getActiveCommit()).toBe(NEW_COMMIT)
    const activeDiag = await manager.diagnose()
    expect(activeDiag.commit).toBe(NEW_COMMIT)
    expect(activeDiag.directories.repo).toBe(resolveOpenMontageDirectories(dataRoot, NEW_COMMIT).repo)
    expect(activeDiag.probes.repo.actualCommit).toBe(NEW_COMMIT)
    const oldDiag = await manager.diagnose(OLD_COMMIT)
    expect(oldDiag.commit).toBe(OLD_COMMIT)
    expect(oldDiag.directories.repo).toBe(resolveOpenMontageDirectories(dataRoot, OLD_COMMIT).repo)
    expect(oldDiag.probes.repo.actualCommit).toBe(OLD_COMMIT)

    const pipeline = new PipelineService({ engine: manager })
    expect(pipeline.getRepoDir()).toBe(resolveOpenMontageDirectories(dataRoot, NEW_COMMIT).repo)
    await pipeline.withEngineCommit(OLD_COMMIT, async () => {
      expect(pipeline.getRepoDir()).toBe(resolveOpenMontageDirectories(dataRoot, OLD_COMMIT).repo)
    })
    expect(pipeline.getRepoDir()).toBe(resolveOpenMontageDirectories(dataRoot, NEW_COMMIT).repo)
  })
})
