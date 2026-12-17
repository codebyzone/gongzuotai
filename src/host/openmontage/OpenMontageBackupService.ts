import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import type {
  OpenMontageProjectBackupFile,
  OpenMontageProjectBackupManifest,
  OpenMontageProjectBackupSummary,
  OpenMontageProjectRestoreResult,
} from '../../shared/openmontage/types'
import type { PaipiangeDatabase } from '../storage/database'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

const BACKUP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,249}$/
const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export class OpenMontageBackupError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OpenMontageBackupError'
  }
}

export interface OpenMontageBackupServiceOptions {
  storageRoot: string
  repo: VideoProjectRepository
  database: PaipiangeDatabase
  workspace?: ProjectWorkspaceService
  now?: () => Date
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

function normalizeRelativeFile(pathValue: string): string {
  if (!pathValue || pathValue.includes('\\') || pathValue.includes('\0') || posix.isAbsolute(pathValue) || /^[A-Za-z]:/.test(pathValue)) {
    throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份文件路径不合法')
  }
  const segments = pathValue.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份文件路径包含非法片段')
  }
  return pathValue
}

function isCheckpointFile(pathValue: string): boolean {
  if (/(^|\/)checkpoints\//i.test(pathValue)) return true
  const base = pathValue.split('/').pop() ?? ''
  return /^checkpoint.*\.json$/i.test(base)
}

function resolveBundleChild(root: string, relativePath: string): string {
  const safe = normalizeRelativeFile(relativePath)
  const target = resolve(root, ...safe.split('/'))
  if (!isInside(root, target)) {
    throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份文件解析后超出备份目录')
  }
  return target
}

export class OpenMontageBackupService {
  private readonly storageRoot: string
  private readonly repo: VideoProjectRepository
  private readonly database: PaipiangeDatabase
  private readonly workspace?: ProjectWorkspaceService
  private readonly now: () => Date
  private readonly backupsRoot: string

  constructor(options: OpenMontageBackupServiceOptions) {
    this.storageRoot = options.storageRoot
    this.repo = options.repo
    this.database = options.database
    this.workspace = options.workspace
    this.now = options.now ?? (() => new Date())
    this.backupsRoot = resolve(options.storageRoot, 'openmontage', 'backups')
  }

  async createBackup(projectId: string, options: { label?: string } = {}): Promise<OpenMontageProjectBackupSummary> {
    this.assertProjectId(projectId)
    const project = this.repo.getProject(projectId)
    if (!project) throw new OpenMontageBackupError('PROJECT_NOT_FOUND', '视频项目不存在')
    this.assertProjectIdle(projectId, project.status)
    const label = this.normalizeLabel(options.label)
    const projectsRoot = this.resolveProjectsRoot()
    const projectDir = resolve(projectsRoot, projectId)
    if (!isInside(projectsRoot, projectDir)) {
      throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '项目目录超出项目根目录')
    }
    const stamp = this.now().toISOString().replace(/[-:.TZ]/g, '')
    const backupId = `${projectId}-${stamp}-${randomUUID().slice(0, 8)}`
    if (!BACKUP_ID_PATTERN.test(backupId)) {
      throw new OpenMontageBackupError('BACKUP_ID_INVALID', '生成的备份 ID 不合法')
    }
    const bundleDir = resolve(this.backupsRoot, backupId)
    if (!isInside(this.backupsRoot, bundleDir)) {
      throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份目录超出备份根目录')
    }
    const workspaceCopyDir = join(bundleDir, 'workspace')
    const databaseSnapshotPath = join(bundleDir, 'database.sqlite')
    mkdirSync(workspaceCopyDir, { recursive: true })
    try {
      const files: OpenMontageProjectBackupFile[] = []
      if (existsSync(projectDir)) {
        const projectStat = lstatSync(projectDir)
        if (projectStat.isSymbolicLink() || !projectStat.isDirectory()) {
          throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '项目目录不能是符号链接或普通文件')
        }
        const walk = async (dir: string, relDir: string): Promise<void> => {
          const entries = readdirSync(dir).sort()
          for (const entry of entries) {
            const abs = join(dir, entry)
            const rel = relDir ? `${relDir}/${entry}` : entry
            const stat = lstatSync(abs)
            if (stat.isSymbolicLink()) {
              throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', `备份拒绝符号链接：${rel}`)
            }
            if (stat.isDirectory()) {
              await walk(abs, rel)
              continue
            }
            if (!stat.isFile()) continue
            const safeRel = normalizeRelativeFile(rel)
            const dest = resolveBundleChild(workspaceCopyDir, safeRel)
            mkdirSync(resolve(dest, '..'), { recursive: true })
            copyFileSync(abs, dest)
            const hash = await sha256File(dest)
            files.push({ path: safeRel, sha256: hash, size: stat.size })
          }
        }
        await walk(projectDir, '')
      }
      await this.database.db.backup(databaseSnapshotPath)
      const databaseSha256 = await sha256File(databaseSnapshotPath)
      const artifacts = this.repo.listArtifacts(projectId)
      const stages = this.repo.listStages(projectId)
      const renderOutputs = this.repo.listRenderOutputs(projectId)
      const manifest: OpenMontageProjectBackupManifest = {
        schemaVersion: 1,
        kind: 'openmontage-project-backup',
        id: backupId,
        projectId: project.id,
        title: project.title,
        pipeline: project.pipeline,
        engineCommit: project.engineCommit,
        projectRevision: project.revision,
        projectStatus: project.status,
        createdAt: this.now().toISOString(),
        label,
        databaseSnapshot: 'database.sqlite',
        databaseSha256,
        files,
        counts: {
          files: files.length,
          totalBytes: files.reduce((sum, file) => sum + file.size, 0),
          artifacts: artifacts.length,
          stages: stages.length,
          renderOutputs: renderOutputs.length,
          mp4Files: files.filter((file) => file.path.toLowerCase().endsWith('.mp4')).length,
          checkpointFiles: files.filter((file) => isCheckpointFile(file.path)).length,
        },
      }
      const manifestPath = join(bundleDir, 'manifest.json')
      const tempPath = `${manifestPath}.${randomUUID()}.tmp`
      writeFileSync(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
      renameSync(tempPath, manifestPath)
      return this.toSummary(manifest)
    } catch (cause) {
      rmSync(bundleDir, { recursive: true, force: true })
      if (cause instanceof OpenMontageBackupError) throw cause
      throw new OpenMontageBackupError('BACKUP_CREATE_FAILED', `创建项目备份失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  listBackups(projectId?: string): OpenMontageProjectBackupSummary[] {
    if (projectId !== undefined) this.assertProjectId(projectId)
    if (!existsSync(this.backupsRoot)) return []
    let entries: string[]
    try {
      entries = readdirSync(this.backupsRoot)
    } catch {
      return []
    }
    const summaries: OpenMontageProjectBackupSummary[] = []
    for (const entry of entries) {
      if (entry.startsWith('.') || !BACKUP_ID_PATTERN.test(entry)) continue
      const bundleDir = resolve(this.backupsRoot, entry)
      if (!isInside(this.backupsRoot, bundleDir)) continue
      try {
        const stat = lstatSync(bundleDir)
        if (stat.isSymbolicLink() || !stat.isDirectory()) continue
        const manifest = this.readManifest(bundleDir)
        if (projectId && manifest.projectId !== projectId) continue
        summaries.push(this.toSummary(manifest))
      } catch {
        // Skip malformed or incomplete backup bundles.
      }
    }
    summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    return summaries
  }

  async restoreBackup(backupId: string): Promise<OpenMontageProjectRestoreResult> {
    if (typeof backupId !== 'string' || !BACKUP_ID_PATTERN.test(backupId) || backupId.includes('..')) {
      throw new OpenMontageBackupError('BACKUP_ID_INVALID', '备份 ID 不合法')
    }
    const bundleDir = resolve(this.backupsRoot, backupId)
    if (!isInside(this.backupsRoot, bundleDir) || !existsSync(bundleDir)) {
      throw new OpenMontageBackupError('BACKUP_NOT_FOUND', '备份不存在')
    }
    const bundleStat = lstatSync(bundleDir)
    if (bundleStat.isSymbolicLink() || !bundleStat.isDirectory()) {
      throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份目录不安全')
    }
    const manifest = this.readManifest(bundleDir)
    if (manifest.id !== backupId) {
      throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', '备份清单 ID 与目录不一致')
    }
    this.assertProjectId(manifest.projectId)
    const databaseSnapshotPath = resolveBundleChild(bundleDir, manifest.databaseSnapshot)
    const workspaceCopyDir = join(bundleDir, 'workspace')
    await this.verifyBackupIntegrity(manifest, databaseSnapshotPath, workspaceCopyDir)

    const live = this.repo.getProject(manifest.projectId)
    if (live) this.assertProjectIdle(manifest.projectId, live.status)
    const preRestoreBackupId = live ? (await this.createBackup(manifest.projectId, { label: 'pre-restore' })).id : null

    const projectsRoot = this.resolveProjectsRoot()
    mkdirSync(projectsRoot, { recursive: true })
    const realProjectsRoot = realpathSync(projectsRoot)
    const projectDir = resolve(projectsRoot, manifest.projectId)
    if (!isInside(projectsRoot, projectDir)) {
      throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '项目目录超出项目根目录')
    }
    if (existsSync(projectDir)) {
      const targetStat = lstatSync(projectDir)
      if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
        throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '项目目录不能是符号链接或普通文件')
      }
      const realTarget = realpathSync(projectDir)
      if (!isInside(realProjectsRoot, realTarget)) {
        throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '项目目录解析后超出项目根目录')
      }
    }

    const token = randomUUID().slice(0, 8)
    const stagingDir = resolve(projectsRoot, `.restore-staging-${manifest.projectId}-${token}`)
    const oldDir = resolve(projectsRoot, `.restore-old-${manifest.projectId}-${token}`)
    mkdirSync(stagingDir, { recursive: true })
    try {
      for (const file of manifest.files) {
        const src = resolveBundleChild(workspaceCopyDir, file.path)
        const dest = resolveBundleChild(stagingDir, file.path)
        mkdirSync(resolve(dest, '..'), { recursive: true })
        copyFileSync(src, dest)
      }
    } catch (cause) {
      rmSync(stagingDir, { recursive: true, force: true })
      if (cause instanceof OpenMontageBackupError) throw cause
      throw new OpenMontageBackupError('BACKUP_RESTORE_FAILED', `准备项目文件恢复失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }

    let restoredRows: number
    try {
      restoredRows = await this.restoreDatabaseRows(manifest.projectId, databaseSnapshotPath)
    } catch (cause) {
      rmSync(stagingDir, { recursive: true, force: true })
      if (cause instanceof OpenMontageBackupError) throw cause
      throw new OpenMontageBackupError('BACKUP_RESTORE_FAILED', `恢复项目数据库记录失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }

    let movedOld = false
    try {
      if (existsSync(projectDir)) {
        renameSync(projectDir, oldDir)
        movedOld = true
      }
      renameSync(stagingDir, projectDir)
    } catch (cause) {
      if (movedOld && !existsSync(projectDir)) {
        try { renameSync(oldDir, projectDir) } catch { /* keep old directory for manual recovery */ }
      }
      rmSync(stagingDir, { recursive: true, force: true })
      throw new OpenMontageBackupError('BACKUP_RESTORE_FAILED', `切换恢复后的项目目录失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }
    if (movedOld) {
      try { rmSync(oldDir, { recursive: true, force: true }) } catch { /* best effort cleanup */ }
    }

    return {
      backupId,
      projectId: manifest.projectId,
      projectRevision: manifest.projectRevision,
      restoredFiles: manifest.files.length,
      restoredRows,
      integrityVerified: true,
      preRestoreBackupId,
      restartRequired: false,
    }
  }

  private resolveProjectsRoot(): string {
    if (this.workspace) {
      try {
        return resolve(this.workspace.getProjectsRoot())
      } catch (cause) {
        throw new OpenMontageBackupError('WORKSPACE_UNAVAILABLE', cause instanceof Error ? cause.message : String(cause))
      }
    }
    return resolve(this.storageRoot, 'openmontage', 'projects')
  }

  private assertProjectId(projectId: string): void {
    if (typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId) || projectId.endsWith('.')) {
      throw new OpenMontageBackupError('PROJECT_ID_INVALID', '项目 ID 不合法')
    }
  }

  private assertProjectIdle(projectId: string, status: string): void {
    if (['queued', 'running', 'cancelling'].includes(status)) {
      throw new OpenMontageBackupError('PROJECT_ACTIVE', '项目正在运行，无法备份或恢复')
    }
    if (this.repo.getActiveRun(projectId)) {
      throw new OpenMontageBackupError('PROJECT_ACTIVE', '项目存在活动运行，无法备份或恢复')
    }
  }

  private normalizeLabel(label?: string): string | null {
    if (label === undefined || label === null) return null
    if (typeof label !== 'string') throw new OpenMontageBackupError('VALIDATION_ERROR', '备份备注必须为字符串')
    const trimmed = label.trim()
    if (trimmed.length > 200) throw new OpenMontageBackupError('VALIDATION_ERROR', '备份备注不能超过 200 字符')
    return trimmed || null
  }

  private toSummary(manifest: OpenMontageProjectBackupManifest): OpenMontageProjectBackupSummary {
    return {
      id: manifest.id,
      projectId: manifest.projectId,
      title: manifest.title,
      pipeline: manifest.pipeline,
      engineCommit: manifest.engineCommit,
      projectRevision: manifest.projectRevision,
      createdAt: manifest.createdAt,
      label: manifest.label,
      counts: { ...manifest.counts },
    }
  }

  private readManifest(bundleDir: string): OpenMontageProjectBackupManifest {
    const manifestPath = join(bundleDir, 'manifest.json')
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
    } catch {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份清单不存在或无法解析')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份清单结构无效')
    }
    const raw = parsed as Record<string, unknown>
    if (raw.schemaVersion !== 1 || raw.kind !== 'openmontage-project-backup') {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份清单版本不受支持')
    }
    const requiredStrings = ['id', 'projectId', 'title', 'pipeline', 'engineCommit', 'databaseSnapshot', 'databaseSha256', 'createdAt']
    for (const field of requiredStrings) {
      if (typeof raw[field] !== 'string') {
        throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', `备份清单缺少字段：${field}`)
      }
    }
    if (!BACKUP_ID_PATTERN.test(raw.id as string) || !PROJECT_ID_PATTERN.test(raw.projectId as string)) {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份清单标识无效')
    }
    if (!/^[0-9a-f]{64}$/i.test(raw.databaseSha256 as string)) {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份数据库校验值无效')
    }
    if (typeof raw.projectRevision !== 'number' || !Number.isInteger(raw.projectRevision) || raw.projectRevision < 1) {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份项目版本无效')
    }
    if (typeof raw.projectStatus !== 'string') {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份项目状态无效')
    }
    const filesRaw = raw.files
    if (!Array.isArray(filesRaw)) throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份文件清单无效')
    const files: OpenMontageProjectBackupFile[] = []
    for (const item of filesRaw) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份文件条目无效')
      }
      const file = item as Record<string, unknown>
      if (typeof file.path !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') {
        throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份文件条目字段无效')
      }
      if (!/^[0-9a-f]{64}$/i.test(file.sha256) || !Number.isInteger(file.size) || file.size < 0) {
        throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份文件校验值或大小无效')
      }
      files.push({ path: normalizeRelativeFile(file.path), sha256: file.sha256.toLowerCase(), size: file.size })
    }
    const countsRaw = raw.counts
    if (!countsRaw || typeof countsRaw !== 'object' || Array.isArray(countsRaw)) {
      throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', '备份统计信息无效')
    }
    const counts = countsRaw as Record<string, unknown>
    for (const key of ['files', 'totalBytes', 'artifacts', 'stages', 'renderOutputs', 'mp4Files', 'checkpointFiles']) {
      if (typeof counts[key] !== 'number' || !Number.isInteger(counts[key]) || (counts[key] as number) < 0) {
        throw new OpenMontageBackupError('BACKUP_MANIFEST_INVALID', `备份统计字段无效：${key}`)
      }
    }
    return {
      schemaVersion: 1,
      kind: 'openmontage-project-backup',
      id: raw.id as string,
      projectId: raw.projectId as string,
      title: raw.title as string,
      pipeline: raw.pipeline as string,
      engineCommit: raw.engineCommit as string,
      projectRevision: raw.projectRevision,
      projectStatus: raw.projectStatus,
      createdAt: raw.createdAt as string,
      label: typeof raw.label === 'string' ? raw.label : null,
      databaseSnapshot: raw.databaseSnapshot as string,
      databaseSha256: (raw.databaseSha256 as string).toLowerCase(),
      files,
      counts: {
        files: counts.files as number,
        totalBytes: counts.totalBytes as number,
        artifacts: counts.artifacts as number,
        stages: counts.stages as number,
        renderOutputs: counts.renderOutputs as number,
        mp4Files: counts.mp4Files as number,
        checkpointFiles: counts.checkpointFiles as number,
      },
    }
  }

  private async verifyBackupIntegrity(
    manifest: OpenMontageProjectBackupManifest,
    databaseSnapshotPath: string,
    workspaceCopyDir: string,
  ): Promise<void> {
    if (!existsSync(databaseSnapshotPath)) {
      throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', '备份数据库快照缺失')
    }
    const snapshotStat = lstatSync(databaseSnapshotPath)
    if (snapshotStat.isSymbolicLink() || !snapshotStat.isFile()) {
      throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', '备份数据库快照文件不安全')
    }
    const actualDbHash = await sha256File(databaseSnapshotPath)
    if (actualDbHash !== manifest.databaseSha256) {
      throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', '备份数据库快照 SHA-256 校验失败')
    }
    for (const file of manifest.files) {
      const abs = resolveBundleChild(workspaceCopyDir, file.path)
      if (!existsSync(abs)) {
        throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', `备份文件缺失：${file.path}`)
      }
      const stat = lstatSync(abs)
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new OpenMontageBackupError('BACKUP_PATH_UNSAFE', `备份文件不安全：${file.path}`)
      }
      if (stat.size !== file.size) {
        throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', `备份文件大小不一致：${file.path}`)
      }
      const hash = await sha256File(abs)
      if (hash !== file.sha256) {
        throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', `备份文件 SHA-256 校验失败：${file.path}`)
      }
    }
  }

  private async restoreDatabaseRows(projectId: string, snapshotPath: string): Promise<number> {
    const db = this.database.db
    let attached = false
    try {
      db.prepare('ATTACH DATABASE ? AS backup_src').run(snapshotPath)
      attached = true
      const snapshotProject = db.prepare('SELECT id FROM backup_src.video_projects WHERE id = ?').get(projectId) as { id: string } | undefined
      if (!snapshotProject) {
        throw new OpenMontageBackupError('BACKUP_INTEGRITY_FAILED', '备份数据库快照中缺少目标项目记录')
      }
      const liveTables = db.prepare(
        `SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'backup_%'`,
      ).all() as Array<{ name: string }>
      const snapshotTableNames = new Set(
        (db.prepare(
          `SELECT name FROM backup_src.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
        ).all() as Array<{ name: string }>).map((row) => row.name),
      )
      const scopedTables: Array<{ name: string; columns: string[]; hasProjectId: boolean }> = []
      const restoredTables = new Set<string>()
      for (const { name } of liveTables) {
        if (!snapshotTableNames.has(name)) continue
        const liveColumns = db.prepare(`PRAGMA main.table_info(${quoteIdent(name)})`).all() as Array<{ name: string }>
        const snapshotColumns = new Set(
          (db.prepare(`PRAGMA backup_src.table_info(${quoteIdent(name)})`).all() as Array<{ name: string }>).map((col) => col.name),
        )
        const common = liveColumns.map((col) => col.name).filter((col) => snapshotColumns.has(col))
        if (name === 'video_projects') {
          scopedTables.push({ name, columns: common, hasProjectId: false })
          restoredTables.add(name)
          continue
        }
        if (common.includes('project_id')) {
          scopedTables.push({ name, columns: common, hasProjectId: true })
          restoredTables.add(name)
        }
      }

      const run = db.transaction((): number => {
        db.exec('PRAGMA defer_foreign_keys = ON')
        let changes = 0
        for (const table of scopedTables) {
          if (table.name === 'video_projects') continue
          db.prepare(`DELETE FROM main.${quoteIdent(table.name)} WHERE project_id = ?`).run(projectId)
        }
        db.prepare('DELETE FROM main.video_projects WHERE id = ?').run(projectId)

        const copyRows = (table: { name: string; columns: string[]; hasProjectId: boolean }): void => {
          if (table.columns.length === 0) return
          const cols = table.columns.map(quoteIdent).join(', ')
          const where = table.hasProjectId ? 'project_id = ?' : 'id = ?'
          const result = db.prepare(
            `INSERT OR REPLACE INTO main.${quoteIdent(table.name)} (${cols}) SELECT ${cols} FROM backup_src.${quoteIdent(table.name)} WHERE ${where}`,
          ).run(projectId)
          changes += result.changes
        }

        // Restore referenced batch parents before batch items when present.
        if (snapshotTableNames.has('video_production_batches') && snapshotTableNames.has('video_production_batch_items')) {
          const batchIds = db.prepare(
            'SELECT DISTINCT batch_id AS id FROM backup_src.video_production_batch_items WHERE project_id = ?',
          ).all(projectId) as Array<{ id: string }>
          if (batchIds.length > 0) {
            const liveCols = (db.prepare('PRAGMA main.table_info("video_production_batches")').all() as Array<{ name: string }>).map((c) => c.name)
            const snapCols = new Set((db.prepare('PRAGMA backup_src.table_info("video_production_batches")').all() as Array<{ name: string }>).map((c) => c.name))
            const common = liveCols.filter((c) => snapCols.has(c))
            const cols = common.map(quoteIdent).join(', ')
            const existsStmt = db.prepare('SELECT 1 FROM main.video_production_batches WHERE id = ?')
            const insertBatch = db.prepare(
              `INSERT OR REPLACE INTO main.video_production_batches (${cols}) SELECT ${cols} FROM backup_src.video_production_batches WHERE id = ?`,
            )
            for (const row of batchIds) {
              if (!existsStmt.get(row.id)) {
                const inserted = insertBatch.run(row.id)
                changes += inserted.changes
              }
            }
          }
        }

        const projectTable = scopedTables.find((table) => table.name === 'video_projects')
        if (projectTable) copyRows(projectTable)
        for (const table of scopedTables) {
          if (table.name === 'video_projects') continue
          copyRows(table)
        }

        // Null out dangling references to external shared tables (e.g. deleted task/asset rows).
        for (const table of scopedTables) {
          const fkRows = db.prepare(`PRAGMA main.foreign_key_list(${quoteIdent(table.name)})`).all() as Array<{ table: string; from: string; to: string }>
          if (fkRows.length === 0) continue
          const infoRows = db.prepare(`PRAGMA main.table_info(${quoteIdent(table.name)})`).all() as Array<{ name: string; notnull: number; pk: number }>
          const infoByName = new Map(infoRows.map((row) => [row.name, row]))
          for (const fk of fkRows) {
            if (restoredTables.has(fk.table)) continue
            const colInfo = infoByName.get(fk.from)
            if (!colInfo || colInfo.notnull === 1 || colInfo.pk === 1) continue
            if (fk.table === 'video_projects') continue
            try {
              db.prepare(`
                UPDATE main.${quoteIdent(table.name)}
                SET ${quoteIdent(fk.from)} = NULL
                WHERE ${quoteIdent(fk.from)} IS NOT NULL
                  AND NOT EXISTS (
                    SELECT 1 FROM main.${quoteIdent(fk.table)} ref
                    WHERE CAST(ref.${quoteIdent(fk.to)} AS TEXT) = CAST(main.${quoteIdent(table.name)}.${quoteIdent(fk.from)} AS TEXT)
                  )
              `).run()
            } catch {
              // Unknown target table in snapshot restore: leave FK for constraint checking.
            }
          }
        }
        return changes
      })

      return run.immediate()
    } finally {
      if (attached) {
        try {
          db.prepare('DETACH DATABASE backup_src').run()
        } catch {
          // ignore detach failure after successful transaction
        }
      }
    }
  }
}
