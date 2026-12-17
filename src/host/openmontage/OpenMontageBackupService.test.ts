import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../shared/openmontage/types'
import { PaipiangeDatabase } from '../storage/database'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { OpenMontageBackupError, OpenMontageBackupService } from './OpenMontageBackupService'

const temps: string[] = []
const cleanups: Array<() => void | Promise<void>> = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function createFixture() {
  const dataRoot = join(tempDir('paipiange-om-backup-'), 'private storage')
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  cleanups.push(() => storage.close())
  const repo = new VideoProjectRepository(storage.db)
  const project = repo.createProject({
    title: '真实备份项目',
    pipeline: 'animated-explainer',
    engineCommit: OPENMONTAGE_ENGINE_COMMIT,
    status: 'succeeded',
  })
  const projectsRoot = join(dataRoot, 'openmontage', 'projects')
  const projectDir = join(projectsRoot, project.id)
  mkdirSync(join(projectDir, 'renders'), { recursive: true })
  mkdirSync(join(projectDir, 'checkpoints'), { recursive: true })
  const mp4Bytes = Buffer.from('00000018ftypmp42-real-bytes-for-backup-restore')
  const checkpointText = JSON.stringify({ stage: 'research', approved: true, fixtures: ['synthetic'] })
  writeFileSync(join(projectDir, 'renders', 'render.r1.mp4'), mp4Bytes)
  writeFileSync(join(projectDir, 'checkpoints', 'checkpoint_research.json'), checkpointText, 'utf8')
  const mp4Hash = sha256(mp4Bytes)
  const checkpointHash = sha256(checkpointText)

  repo.ensureStage(project.id, 'research', 1)
  repo.transitionStage({
    projectId: project.id,
    stageKey: 'research',
    stageRevision: 1,
    status: 'approved',
    checkpointRef: `${project.id}/checkpoints/checkpoint_research.json`,
    checkpointHash,
  })
  const artifact = repo.createArtifact({
    projectId: project.id,
    stageKey: 'research',
    type: 'render',
    relativePath: 'renders/render.r1.mp4',
    sha256: mp4Hash,
    mime: 'video/mp4',
    sizeBytes: mp4Bytes.length,
  })
  const renderOutput = repo.createRenderOutput({
    projectId: project.id,
    kind: 'preview',
    runtime: 'local-ffmpeg',
    aspect: '16:9',
    label: '交付预览',
    width: 1280,
    height: 720,
    durationSeconds: 3,
    mimeType: 'video/mp4',
    fileName: 'render.r1.mp4',
    relativePath: 'renders/render.r1.mp4',
    sizeBytes: mp4Bytes.length,
    sha256: mp4Hash,
    sourceSha256: checkpointHash,
  })
  const service = new OpenMontageBackupService({ storageRoot: dataRoot, repo, database: storage })
  return {
    dataRoot,
    storage,
    repo,
    service,
    project,
    projectDir,
    mp4Bytes,
    checkpointText,
    mp4Hash,
    checkpointHash,
    artifact,
    renderOutput,
  }
}

describe('OpenMontageBackupService', () => {
  it('creates a DB and workspace consistent backup and restores real MP4, checkpoint and references', async () => {
    const fixture = await createFixture()
    const { repo, service, project, projectDir, mp4Bytes, checkpointText, mp4Hash, artifact, renderOutput } = fixture
    const summary = await service.createBackup(project.id, { label: '交付前归档' })
    expect(summary.projectId).toBe(project.id)
    expect(summary.engineCommit).toBe(OPENMONTAGE_ENGINE_COMMIT)
    expect(summary.label).toBe('交付前归档')
    expect(summary.counts).toMatchObject({
      files: 2,
      totalBytes: mp4Bytes.length + Buffer.byteLength(checkpointText),
      artifacts: 1,
      stages: 1,
      renderOutputs: 1,
      mp4Files: 1,
      checkpointFiles: 1,
    })
    const manifest = JSON.parse(readFileSync(join(fixture.dataRoot, 'openmontage', 'backups', summary.id, 'manifest.json'), 'utf8')) as {
      databaseSnapshot: string
      databaseSha256: string
      files: Array<{ path: string; sha256: string }>
    }
    expect(manifest.databaseSnapshot).toBe('database.sqlite')
    expect(manifest.databaseSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.files.find((file) => file.path === 'renders/render.r1.mp4')?.sha256).toBe(mp4Hash)
    expect(service.listBackups(project.id).map((item) => item.id)).toEqual([summary.id])
    expect(service.listBackups('another-project')).toEqual([])

    // Simulate drift: mutate live files and DB rows, then restore the bundle.
    writeFileSync(join(projectDir, 'renders', 'render.r1.mp4'), 'corrupted live bytes')
    rmSync(join(projectDir, 'checkpoints', 'checkpoint_research.json'))
    repo.updateProject(project.id, project.revision, { title: '已修改标题' })
    fixture.storage.db.prepare('DELETE FROM video_project_artifacts WHERE id = ?').run(artifact.id)
    expect(repo.deleteRenderOutput(renderOutput.id)).toBe(true)

    const result = await service.restoreBackup(summary.id)
    expect(result.backupId).toBe(summary.id)
    expect(result.projectId).toBe(project.id)
    expect(result.integrityVerified).toBe(true)
    expect(result.restoredFiles).toBe(2)
    expect(result.restoredRows).toBeGreaterThan(0)
    expect(result.restartRequired).toBe(false)
    expect(result.preRestoreBackupId).toBeTruthy()

    const restoredProject = repo.getProject(project.id)
    expect(restoredProject?.title).toBe('真实备份项目')
    const restoredArtifact = repo.getArtifact(artifact.id)
    expect(restoredArtifact).toMatchObject({
      projectId: project.id,
      stageKey: 'research',
      type: 'render',
      relativePath: 'renders/render.r1.mp4',
      sha256: mp4Hash,
      assetId: null,
    })
    expect(repo.listArtifacts(project.id).map((item) => item.id)).toEqual([artifact.id])
    expect(repo.listRenderOutputs(project.id).map((item) => item.id)).toEqual([renderOutput.id])
    const stages = repo.listStages(project.id)
    expect(stages).toHaveLength(1)
    expect(stages[0]).toMatchObject({
      stageKey: 'research',
      stageRevision: 1,
      status: 'approved',
      checkpointRef: `${project.id}/checkpoints/checkpoint_research.json`,
    })
    expect(readFileSync(join(projectDir, 'renders', 'render.r1.mp4')).equals(mp4Bytes)).toBe(true)
    expect(readFileSync(join(projectDir, 'checkpoints', 'checkpoint_research.json'), 'utf8')).toBe(checkpointText)
    expect(service.listBackups(project.id)).toHaveLength(2)
    expect(service.listBackups(project.id).some((item) => item.label === 'pre-restore')).toBe(true)
  })

  it('restores a deleted project from backup and rejects corrupted bundles without touching live data', async () => {
    const fixture = await createFixture()
    const { repo, service, project, projectDir, mp4Bytes, checkpointText } = fixture
    const summary = await service.createBackup(project.id)

    // Corrupt backup bundle copy; restore must refuse and keep live state untouched.
    const bundleFile = join(fixture.dataRoot, 'openmontage', 'backups', summary.id, 'workspace', 'renders', 'render.r1.mp4')
    writeFileSync(bundleFile, 'tampered backup file')
    await expect(service.restoreBackup(summary.id)).rejects.toMatchObject({ code: 'BACKUP_INTEGRITY_FAILED' })
    expect(repo.getProject(project.id)?.title).toBe('真实备份项目')

    // Recreate a valid bundle, delete the project entirely, then restore it.
    const second = await service.createBackup(project.id)
    const current = repo.getProject(project.id)
    expect(current).not.toBeNull()
    expect(repo.deleteProject(project.id, current!.revision)).toBe(true)
    rmSync(projectDir, { recursive: true, force: true })
    expect(repo.getProject(project.id)).toBeNull()
    expect(existsSync(projectDir)).toBe(false)

    const result = await service.restoreBackup(second.id)
    expect(result.preRestoreBackupId).toBeNull()
    expect(result.restoredFiles).toBe(2)
    expect(repo.getProject(project.id)?.title).toBe('真实备份项目')
    expect(repo.listArtifacts(project.id)).toHaveLength(1)
    expect(repo.listStages(project.id)).toHaveLength(1)
    expect(repo.listRenderOutputs(project.id)).toHaveLength(1)
    expect(readFileSync(join(projectDir, 'renders', 'render.r1.mp4')).equals(mp4Bytes)).toBe(true)
    expect(readFileSync(join(projectDir, 'checkpoints', 'checkpoint_research.json'), 'utf8')).toBe(checkpointText)
    await expect(service.restoreBackup('../escape')).rejects.toBeInstanceOf(OpenMontageBackupError)
    await expect(service.restoreBackup('missing-backup-id')).rejects.toMatchObject({ code: 'BACKUP_NOT_FOUND' })
  })

  it('refuses backup and restore while the project is active', async () => {
    const fixture = await createFixture()
    const { repo, service, project } = fixture
    const summary = await service.createBackup(project.id)
    const active = repo.updateProject(project.id, project.revision, { status: 'running' })
    expect(active.status).toBe('running')
    await expect(service.createBackup(project.id)).rejects.toMatchObject({ code: 'PROJECT_ACTIVE' })
    await expect(service.restoreBackup(summary.id)).rejects.toMatchObject({ code: 'PROJECT_ACTIVE' })
    await expect(service.createBackup('missing-project')).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
  })
})
