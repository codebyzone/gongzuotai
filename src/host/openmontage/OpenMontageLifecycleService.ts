import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type {
  OpenMontageLifecycleOperation,
  OpenMontageRollbackResult,
  OpenMontageUninstallInput,
  OpenMontageUninstallResult,
  OpenMontageVersionsSnapshot,
} from '../../shared/openmontage/types'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { EngineManager } from './EngineManager'
import {
  activateEngineVersion,
  isEngineCommit,
  listEngineVersions,
  normalizeEngineCommit,
  readEngineRegistry,
  resetEngineRegistry,
} from './EngineVersions'
import type { OpenMontageInstaller } from './OpenMontageInstaller'
import type { ProjectWorkspaceService } from './ProjectWorkspace'

export class OpenMontageLifecycleFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OpenMontageLifecycleFailure'
  }
}

export interface OpenMontageLifecycleServiceOptions {
  storageRoot: string
  engine: EngineManager
  installer: OpenMontageInstaller
  repo: VideoProjectRepository
  workspace?: ProjectWorkspaceService
  now?: () => Date
}

function copyOperation(operation: OpenMontageLifecycleOperation | null): OpenMontageLifecycleOperation | null {
  if (!operation) return null
  return {
    ...operation,
    error: operation.error ? { ...operation.error } : null,
    install: operation.install
      ? {
          ...operation.install,
          completedStages: [...operation.install.completedStages],
          warnings: [...operation.install.warnings],
          error: operation.install.error ? { ...operation.install.error } : null,
        }
      : null,
  }
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function assertSafeDirectoryTarget(baseDir: string, target: string): void {
  if (!existsSync(target)) return
  const stat = lstatSync(target)
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new OpenMontageLifecycleFailure('PATH_UNSAFE', '拒绝清理非标准目录或符号链接')
  }
  const realBase = realpathSync(baseDir)
  const realTarget = realpathSync(target)
  if (!isInside(realBase, realTarget)) {
    throw new OpenMontageLifecycleFailure('PATH_UNSAFE', '拒绝清理 OpenMontage 数据根之外的目录')
  }
}

function removeDirectory(baseDir: string, target: string): boolean {
  if (!existsSync(target)) return false
  assertSafeDirectoryTarget(baseDir, target)
  rmSync(target, { recursive: true, force: true })
  return true
}

function countFiles(root: string): number {
  if (!existsSync(root)) return 0
  let count = 0
  const visit = (dir: string) => {
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry)
      let stat
      try {
        stat = lstatSync(full)
      } catch {
        continue
      }
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) visit(full)
      else if (stat.isFile()) count += 1
    }
  }
  visit(root)
  return count
}

export class OpenMontageLifecycleService {
  private readonly storageRoot: string
  private readonly engine: EngineManager
  private readonly installer: OpenMontageInstaller
  private readonly repo: VideoProjectRepository
  private readonly workspace?: ProjectWorkspaceService
  private readonly now: () => Date
  private operation: OpenMontageLifecycleOperation | null = null
  private runPromise: Promise<void> | null = null
  private activeInstaller: OpenMontageInstaller | null = null

  constructor(options: OpenMontageLifecycleServiceOptions) {
    this.storageRoot = options.storageRoot
    this.engine = options.engine
    this.installer = options.installer
    this.repo = options.repo
    this.workspace = options.workspace
    this.now = options.now ?? (() => new Date())
  }

  getOperation(): OpenMontageLifecycleOperation | null {
    return copyOperation(this.operation)
  }

  async waitForIdle(): Promise<void> {
    const promise = this.runPromise
    if (promise) await promise
  }

  getVersionsSnapshot(): OpenMontageVersionsSnapshot {
    const registry = readEngineRegistry(this.storageRoot)
    const versions = listEngineVersions(this.storageRoot, { registry })
    const operation = this.currentOperationView()
    const active = registry.activeCommit
    const previous = registry.previousCommit
    const previousVersion = previous ? versions.find((item) => item.commit === previous) : null
    return {
      storageAvailable: existsSync(resolve(this.storageRoot, 'openmontage')),
      activeCommit: active,
      previousCommit: previous,
      versions,
      install: this.installer.getStatus(),
      operation,
      canRollback: Boolean(previous && previous !== active && previousVersion?.usable && operation?.status !== 'running' && !this.installer.isRunning()),
      notes: [
        '升级先写入独立 staging 目录，校验通过后才原子切换活动版本指针；旧版本目录保留以便回滚与旧项目固定版本恢复。',
        '项目创建时记录 engineCommit，旧项目继续使用其固定版本；运行中项目会阻止升级、回滚和破坏性卸载。',
        '卸载不会删除工作台素材库原始素材；项目和导出文件默认保留，只有显式勾选的清理项会被删除。',
      ],
    }
  }

  upgrade(targetCommitInput: string, options: { confirm: boolean }): OpenMontageLifecycleOperation {
    if (!options.confirm) {
      throw new OpenMontageLifecycleFailure('CONFIRMATION_REQUIRED', '需要显式确认后才能升级 OpenMontage 引擎（confirm: true）')
    }
    if (!isEngineCommit(targetCommitInput)) {
      throw new OpenMontageLifecycleFailure('INVALID_COMMIT', '目标 engine commit 必须为 40 位十六进制')
    }
    const targetCommit = normalizeEngineCommit(targetCommitInput)
    this.assertIdle()
    this.assertNoActiveProjects('升级')
    const previousCommit = this.engine.getActiveCommit()
    if (targetCommit === previousCommit) {
      throw new OpenMontageLifecycleFailure('SAME_VERSION', '目标版本已经是当前活动版本')
    }
    const now = this.now().toISOString()
    const operation: OpenMontageLifecycleOperation = {
      jobId: randomUUID(),
      kind: 'upgrade',
      status: 'running',
      targetCommit,
      previousCommit,
      stage: 'queued',
      message: '升级任务已排队，准备隔离 staging',
      progress: 0,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      error: null,
      install: null,
    }
    this.operation = operation
    this.activeInstaller = null
    this.runPromise = this.runUpgrade(operation).finally(() => {
      this.activeInstaller = null
      this.runPromise = null
    })
    return copyOperation(operation)!
  }

  async rollback(options: { confirm: boolean; targetCommit?: string }): Promise<OpenMontageRollbackResult> {
    if (!options.confirm) {
      throw new OpenMontageLifecycleFailure('CONFIRMATION_REQUIRED', '需要显式确认后才能回滚 OpenMontage 引擎（confirm: true）')
    }
    this.assertIdle()
    this.assertNoActiveProjects('回滚')
    const registry = readEngineRegistry(this.storageRoot)
    const activeCommit = registry.activeCommit
    const targetRaw = options.targetCommit ?? registry.previousCommit
    if (!targetRaw) {
      throw new OpenMontageLifecycleFailure('ROLLBACK_TARGET_NOT_FOUND', '没有可回滚的上一版本')
    }
    if (!isEngineCommit(targetRaw)) {
      throw new OpenMontageLifecycleFailure('INVALID_COMMIT', '回滚目标 engine commit 必须为 40 位十六进制')
    }
    const targetCommit = normalizeEngineCommit(targetRaw)
    if (targetCommit === activeCommit) {
      throw new OpenMontageLifecycleFailure('SAME_VERSION', '回滚目标已经是当前活动版本')
    }
    const versions = listEngineVersions(this.storageRoot, { registry })
    const targetVersion = versions.find((item) => item.commit === targetCommit)
    if (!targetVersion) {
      throw new OpenMontageLifecycleFailure('ROLLBACK_TARGET_NOT_FOUND', '未找到可回滚的目标引擎版本目录')
    }
    if (!targetVersion.usable) {
      throw new OpenMontageLifecycleFailure('ROLLBACK_TARGET_UNAVAILABLE', '目标引擎版本不完整或仓库 commit 不匹配，无法回滚')
    }
    const diagnostics = await this.engine.diagnose(targetCommit)
    if (!diagnostics.engineReady) {
      throw new OpenMontageLifecycleFailure('ROLLBACK_TARGET_UNAVAILABLE', `目标引擎诊断未通过：${diagnostics.issues.slice(0, 2).join('；') || '核心组件不可用'}`)
    }
    const next = activateEngineVersion(this.storageRoot, targetCommit, 'rollback', { previousCommit: activeCommit })
    const finishedAt = this.now().toISOString()
    this.operation = {
      jobId: randomUUID(),
      kind: 'rollback',
      status: 'completed',
      targetCommit,
      previousCommit: activeCommit,
      stage: 'completed',
      message: `已回滚到 ${targetCommit.slice(0, 12)}`,
      progress: 100,
      startedAt: finishedAt,
      updatedAt: finishedAt,
      finishedAt,
      error: null,
      install: null,
    }
    return {
      activeCommit: next.activeCommit,
      previousCommit: next.previousCommit,
      rolledBackFrom: activeCommit,
      versions: listEngineVersions(this.storageRoot, { registry: next }),
    }
  }

  uninstall(input: OpenMontageUninstallInput): OpenMontageUninstallResult {
    if (!input || input.confirm !== true) {
      throw new OpenMontageLifecycleFailure('CONFIRMATION_REQUIRED', '需要显式确认后才能卸载 OpenMontage 引擎（confirm: true）')
    }
    this.assertIdle()
    this.assertNoActiveProjects('卸载')
    const openmontageRoot = resolve(this.storageRoot, 'openmontage')
    const enginesDir = join(openmontageRoot, 'engines')
    const projectsDir = join(openmontageRoot, 'projects')
    const exportsDir = join(openmontageRoot, 'exports')
    const logsDir = join(openmontageRoot, 'logs')
    const backupsDir = join(openmontageRoot, 'backups')
    const removeEngines = input.removeEngines !== false

    let removedEngines = 0
    let engineBackups = false
    let registryReset = false
    const preservedExportsBefore = countFiles(exportsDir)

    if (removeEngines) {
      if (existsSync(enginesDir)) {
        assertSafeDirectoryTarget(openmontageRoot, enginesDir)
        for (const entry of readdirSync(enginesDir)) {
          const full = join(enginesDir, entry)
          if (isEngineCommit(entry)) {
            const stat = lstatSync(full)
            if (stat.isSymbolicLink() || !stat.isDirectory()) {
              throw new OpenMontageLifecycleFailure('PATH_UNSAFE', '引擎版本目录不能是符号链接或普通文件')
            }
            assertSafeDirectoryTarget(openmontageRoot, full)
            rmSync(full, { recursive: true, force: true })
            removedEngines += 1
          }
        }
        for (const internal of ['.staging', '.backups']) {
          const target = join(enginesDir, internal)
          if (internal === '.backups') {
            engineBackups = removeDirectory(openmontageRoot, target)
          } else {
            removeDirectory(openmontageRoot, target)
          }
        }
      }
      resetEngineRegistry(this.storageRoot)
      registryReset = true
    }

    let removedProjects = 0
    if (input.removeProjects === true) {
      for (;;) {
        const projects = this.repo.listProjects({ includeArchived: true, limit: 200, offset: 0 })
        if (projects.length === 0) break
        for (const project of projects) {
          const deleted = this.repo.deleteProject(project.id, project.revision)
          if (!deleted) throw new OpenMontageLifecycleFailure('PROJECT_DELETE_FAILED', `删除项目失败：${project.id}`)
          if (this.workspace) {
            try {
              this.workspace.deleteProjectWorkspace(project.id)
            } catch (cause) {
              if (!(cause instanceof Error && 'code' in cause && String((cause as { code?: string }).code).startsWith('WORKSPACE_PATH'))) {
                throw cause
              }
            }
          }
          removedProjects += 1
        }
      }
      if (existsSync(projectsDir)) removeDirectory(openmontageRoot, projectsDir)
    }

    let removedExports = false
    if (input.removeExports === true) {
      removedExports = removeDirectory(openmontageRoot, exportsDir)
    }
    let removedLogs = false
    if (input.removeLogs === true) {
      removedLogs = removeDirectory(openmontageRoot, logsDir)
    }
    let removedBackups = false
    if (input.removeBackups === true) {
      removedBackups = removeDirectory(openmontageRoot, backupsDir)
    }

    const registry = readEngineRegistry(this.storageRoot)
    return {
      removed: {
        engines: removedEngines,
        engineBackups,
        projects: removedProjects,
        exports: removedExports,
        logs: removedLogs,
        backups: removedBackups,
      },
      preserved: {
        userProjects: this.repo.countProjects(),
        sourceAssets: true,
        exportedFiles: input.removeExports === true ? 0 : preservedExportsBefore,
      },
      activeCommit: removeEngines ? null : registry.activeCommit,
      registryReset,
    }
  }

  private currentOperationView(): OpenMontageLifecycleOperation | null {
    const operation = copyOperation(this.operation)
    if (!operation || operation.status !== 'running' || !this.activeInstaller) return operation
    const install = this.activeInstaller.getStatus()
    return {
      ...operation,
      install: install
        ? {
            ...install,
            completedStages: [...install.completedStages],
            warnings: [...install.warnings],
            error: install.error ? { ...install.error } : null,
          }
        : null,
      progress: Math.max(operation.progress, install?.progress ?? 0),
      updatedAt: this.now().toISOString(),
    }
  }

  private assertIdle(): void {
    if (this.installer.isRunning() || (this.operation?.status === 'running') || this.runPromise) {
      throw new OpenMontageLifecycleFailure('INSTALL_IN_PROGRESS', '已有 OpenMontage 安装、升级或回滚任务正在运行')
    }
  }

  private assertNoActiveProjects(action: string): void {
    const active = this.repo.listActiveProjectIds()
    if (active.length > 0) {
      throw new OpenMontageLifecycleFailure(
        'ACTIVE_WORK',
        `存在运行中的 OpenMontage 项目（${active.slice(0, 3).join('、')}${active.length > 3 ? ' 等' : ''}），请先等待完成或取消后再${action}`,
      )
    }
  }

  private updateOperation(operation: OpenMontageLifecycleOperation, patch: Partial<OpenMontageLifecycleOperation>): void {
    Object.assign(operation, patch, { updatedAt: this.now().toISOString() })
    if (operation === this.operation) this.operation = operation
  }

  private async runUpgrade(operation: OpenMontageLifecycleOperation): Promise<void> {
    const targetCommit = operation.targetCommit
    const previousCommit = operation.previousCommit ?? this.engine.getActiveCommit()
    try {
      const existing = this.engine.getInstalledVersions().find((item) => item.commit === targetCommit)
      if (existing?.usable) {
        const ready = await this.engine.diagnose(targetCommit)
        if (ready.engineReady) {
          this.updateOperation(operation, {
            stage: 'validating',
            progress: 60,
            message: '目标版本已存在于本机，正在校验并切换',
          })
          this.activateTarget(operation, previousCommit)
          this.completeUpgrade(operation)
          return
        }
      }
      const targetInstaller = this.installer.createForCommit(targetCommit)
      this.activeInstaller = targetInstaller
      this.updateOperation(operation, {
        stage: 'installing',
        progress: 1,
        message: '正在隔离 staging 目录安装目标版本',
      })
      targetInstaller.startInstall({ confirm: true })
      const status = await targetInstaller.waitForCompletion()
      if (!status || status.status !== 'completed') {
        const detail = status?.error?.message ?? (status?.status === 'cancelled' ? '安装已取消' : '安装未完成')
        this.failOperation(operation, status?.error?.code ?? 'UPGRADE_INSTALL_FAILED', `升级安装失败，已保持旧版本 ${previousCommit.slice(0, 12)} 激活：${detail}`, 'failed')
        return
      }
      this.updateOperation(operation, {
        stage: 'validating',
        progress: 80,
        message: 'staging 校验完成，正在复核目标版本诊断',
      })
      const diagnostics = await this.engine.diagnose(targetCommit)
      if (!diagnostics.engineReady) {
        this.failOperation(
          operation,
          'UPGRADE_VALIDATION_FAILED',
          `升级校验未通过，已保持旧版本 ${previousCommit.slice(0, 12)} 激活：${diagnostics.issues.slice(0, 2).join('；') || '核心组件不可用'}`,
          'failed',
        )
        return
      }
      this.activateTarget(operation, previousCommit)
      this.completeUpgrade(operation)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      const stillActive = readEngineRegistry(this.storageRoot).activeCommit
      if (stillActive !== previousCommit) {
        try {
          activateEngineVersion(this.storageRoot, previousCommit, 'rollback', { previousCommit: targetCommit })
        } catch {
          // Best-effort rollback; the original failure is still reported.
        }
      }
      this.failOperation(operation, 'UPGRADE_FAILED', `升级失败，已保持旧版本 ${previousCommit.slice(0, 12)} 激活：${message}`, 'failed')
    }
  }

  private activateTarget(operation: OpenMontageLifecycleOperation, previousCommit: string): void {
    this.updateOperation(operation, {
      stage: 'activating',
      progress: 90,
      message: '校验通过，正在原子切换活动版本指针',
    })
    try {
      activateEngineVersion(this.storageRoot, operation.targetCommit, 'upgrade', { previousCommit })
    } catch (cause) {
      try {
        activateEngineVersion(this.storageRoot, previousCommit, 'rollback', { previousCommit: operation.targetCommit })
      } catch {
        // Best-effort restore of the previous active pointer.
      }
      throw new OpenMontageLifecycleFailure(
        'UPGRADE_ACTIVATION_FAILED',
        `切换活动版本失败：${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    const active = readEngineRegistry(this.storageRoot).activeCommit
    if (active !== operation.targetCommit) {
      throw new OpenMontageLifecycleFailure('UPGRADE_ACTIVATION_FAILED', '活动版本指针切换后校验不一致')
    }
  }

  private completeUpgrade(operation: OpenMontageLifecycleOperation): void {
    const finishedAt = this.now().toISOString()
    this.updateOperation(operation, {
      status: 'completed',
      stage: 'completed',
      progress: 100,
      message: `已升级并切换到 ${operation.targetCommit.slice(0, 12)}，旧版本 ${operation.previousCommit?.slice(0, 12) ?? '-'} 已保留`,
      finishedAt,
      error: null,
    })
  }

  private failOperation(
    operation: OpenMontageLifecycleOperation,
    code: string,
    message: string,
    stage: OpenMontageLifecycleOperation['stage'],
  ): void {
    const finishedAt = this.now().toISOString()
    this.updateOperation(operation, {
      status: 'failed',
      stage,
      message,
      finishedAt,
      error: { code, message },
    })
  }
}
