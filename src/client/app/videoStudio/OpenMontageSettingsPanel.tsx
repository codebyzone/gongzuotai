import {
  Archive,
  ArrowClockwise,
  ArrowCounterClockwise,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  GearSix,
  SpinnerGap,
  StopCircle,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelOpenMontageInstall,
  createOpenMontageProjectBackup,
  getOpenMontageCapabilities,
  getOpenMontageEngine,
  getOpenMontageInstall,
  getOpenMontageVersions,
  listBackends,
  listOpenMontageProjectBackups,
  listOpenMontageProjects,
  restoreOpenMontageProjectBackup,
  rollbackOpenMontage,
  startOpenMontageInstall,
  startOpenMontageUpgrade,
  uninstallOpenMontage,
  type Backend,
  type OpenMontageCapabilitiesResponse,
  type OpenMontageEngineDiagnostics,
  type OpenMontageInstallProgress,
  type OpenMontageProjectBackupSummary,
  type OpenMontageProjectRecord,
  type OpenMontageVersionsSnapshot,
} from '../hostClient'
import { formatLocalTime, type ToastState } from '../primitives'
import {
  OPENMONTAGE_INSTALL_STEPS,
  buildOpenMontageProbeRows,
  capabilityStatusLabel,
  formatByteSize,
  formatInstallProgress,
  groupOpenMontageModelConfigs,
  installStepLabel,
  lifecycleStageLabel,
  lifecycleStatusLabel,
  probeStatusLabel,
  shortCommit,
  summarizeOpenMontageSetup,
} from './openMontageSettingsModel'
import settingsStyles from './openMontageSettings.css?raw'

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback
}

const INSTALL_STATUS_LABELS: Record<OpenMontageInstallProgress['status'], string> = {
  running: '安装中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const CAPABILITY_LABELS: Record<string, string> = {
  engine: '引擎',
  render: '渲染依赖',
  agent: 'Agent 运行器',
  paid_generation: '付费生成',
}

export type OpenMontageSettingsActionBusy =
  | 'install'
  | 'cancel'
  | 'upgrade'
  | 'rollback'
  | 'uninstall'
  | 'backup'
  | 'restore'

export interface OpenMontageUninstallOptions {
  removeEngines: boolean
  removeProjects: boolean
  removeExports: boolean
  removeLogs: boolean
  removeBackups: boolean
}

export interface OpenMontageSettingsViewProps {
  engine: OpenMontageEngineDiagnostics | null
  install: OpenMontageInstallProgress | null
  capabilities: OpenMontageCapabilitiesResponse | null
  backends: Backend[]
  versions?: OpenMontageVersionsSnapshot | null
  projects?: OpenMontageProjectRecord[]
  backupProjectId?: string
  backups?: OpenMontageProjectBackupSummary[]
  backupsLoading?: boolean
  backupsError?: string | null
  loading?: boolean
  error?: string | null
  actionBusy?: OpenMontageSettingsActionBusy | null
  confirmOpen?: boolean
  confirmError?: string | null
  reinstall?: boolean
  modalError?: string | null
  upgradeOpen?: boolean
  upgradeTarget?: string
  rollbackOpen?: boolean
  uninstallOpen?: boolean
  uninstallOptions?: OpenMontageUninstallOptions
  restoreTarget?: OpenMontageProjectBackupSummary | null
  onRefresh?: () => void
  onRequestInstall?: (reinstall: boolean) => void
  onCloseConfirm?: () => void
  onConfirmInstall?: () => void
  onCancelInstall?: () => void
  onSelectBackupProject?: (projectId: string) => void
  onRefreshBackups?: () => void
  onCreateBackup?: () => void
  onOpenUpgrade?: () => void
  onCloseUpgrade?: () => void
  onChangeUpgradeTarget?: (value: string) => void
  onConfirmUpgrade?: () => void
  onOpenRollback?: () => void
  onCloseRollback?: () => void
  onConfirmRollback?: () => void
  onOpenUninstall?: () => void
  onCloseUninstall?: () => void
  onToggleUninstallOption?: (key: keyof OpenMontageUninstallOptions) => void
  onConfirmUninstall?: () => void
  onRequestRestore?: (backup: OpenMontageProjectBackupSummary) => void
  onCloseRestore?: () => void
  onConfirmRestore?: () => void
}

const DEFAULT_UNINSTALL_OPTIONS: OpenMontageUninstallOptions = {
  removeEngines: true,
  removeProjects: false,
  removeExports: false,
  removeLogs: false,
  removeBackups: false,
}

const ACTIVE_PROJECT_STATUSES = new Set(['queued', 'running', 'cancelling'])

export function OpenMontageSettingsView({
  engine,
  install,
  capabilities,
  backends,
  versions = null,
  projects = [],
  backupProjectId = '',
  backups = [],
  backupsLoading = false,
  backupsError = null,
  loading = false,
  error = null,
  actionBusy = null,
  confirmOpen = false,
  confirmError = null,
  reinstall = false,
  modalError = null,
  upgradeOpen = false,
  upgradeTarget = '',
  rollbackOpen = false,
  uninstallOpen = false,
  uninstallOptions = DEFAULT_UNINSTALL_OPTIONS,
  restoreTarget = null,
  onRefresh,
  onRequestInstall,
  onCloseConfirm,
  onConfirmInstall,
  onCancelInstall,
  onSelectBackupProject,
  onRefreshBackups,
  onCreateBackup,
  onOpenUpgrade,
  onCloseUpgrade,
  onChangeUpgradeTarget,
  onConfirmUpgrade,
  onOpenRollback,
  onCloseRollback,
  onConfirmRollback,
  onOpenUninstall,
  onCloseUninstall,
  onToggleUninstallOption,
  onConfirmUninstall,
  onRequestRestore,
  onCloseRestore,
  onConfirmRestore,
}: OpenMontageSettingsViewProps) {
  const summary = summarizeOpenMontageSetup({ engine, install, capabilities })
  const probes = buildOpenMontageProbeRows(engine)
  const progress = formatInstallProgress(install)
  const installBusy = install?.status === 'running'
  const groups = groupOpenMontageModelConfigs(backends)
  const commit = engine?.commit ?? install?.commit ?? '—'
  const platformSupport = engine?.platformSupport ?? null
  const installUnsupported = platformSupport?.status === 'unsupported'
  const policy = engine?.policy
  const policyLabel = policy
    ? `${policy.installMode === 'opt-in' ? '仅手动确认安装' : policy.installMode} · ${policy.autoInstall ? '允许自动安装' : '不自动安装'} · ${policy.modifiesGlobalPath ? '会修改全局 PATH' : '不修改全局 PATH'}`
    : '隔离安装，不修改全局 PATH'
  const operation = versions?.operation ?? null
  const operationRunning = operation?.status === 'running'
  const selectedBackupProject = projects.find((project) => project.id === backupProjectId) ?? null
  const selectedBackupActive = selectedBackupProject ? ACTIVE_PROJECT_STATUSES.has(selectedBackupProject.status) : false
  const lifecycleBlocked = loading || actionBusy !== null || installBusy || operationRunning
  const backupBlocked = loading || actionBusy !== null || installBusy || operationRunning
  const upgradeTargetValid = /^[0-9a-f]{40}$/i.test(upgradeTarget.trim())

  return (
    <section className="pa-panel pa-om-settings" aria-labelledby="pa-om-settings-title" aria-busy={loading}>
      <style>{settingsStyles}</style>

      <header className="pa-om-settings__head">
        <div className="pa-om-settings__head-main">
          <div className="pa-om-settings__head-icon"><GearSix aria-hidden="true" size={22} /></div>
          <div>
            <h2 id="pa-om-settings-title">OpenMontage 引擎与供应商</h2>
            <p>查看隔离引擎安装状态、依赖缺口与真实能力快照；模型沿用工作台已有配置 ID，本面板不读取、不展示、不要求重新填写任何密钥。</p>
          </div>
        </div>
        <div className="pa-om-settings__actions">
          <span className="pa-om-settings__badge" data-tone={summary.tone}>{summary.label}</span>
          <button type="button" className="pa-om-settings__btn" onClick={onRefresh} disabled={loading || actionBusy !== null}>
            <ArrowClockwise aria-hidden="true" size={16} />{loading ? '读取中…' : '刷新状态'}
          </button>
          {installBusy ? (
            <button
              type="button"
              className="pa-om-settings__btn"
              data-danger="true"
              onClick={onCancelInstall}
              disabled={actionBusy !== null}
            >
              <StopCircle aria-hidden="true" size={16} />{actionBusy === 'cancel' ? '正在取消…' : '取消安装'}
            </button>
          ) : (
            <button
              type="button"
              className="pa-om-settings__btn"
              data-primary="true"
              onClick={() => onRequestInstall?.(summary.engineReady)}
              disabled={loading || actionBusy !== null || installUnsupported}
              title={installUnsupported ? platformSupport?.note : undefined}
            >
              <DownloadSimple aria-hidden="true" size={16} />{summary.engineReady ? '重新安装引擎' : '确认安装引擎'}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="pa-om-settings__notice" role="alert" data-tone="danger">
          <strong>OpenMontage 状态读取失败</strong>
          <span>{error}</span>
        </div>
      )}

      {platformSupport && platformSupport.status !== 'supported' && (
        <div className="pa-om-settings__notice" role="status" data-tone={platformSupport.status === 'unsupported' ? 'danger' : 'warning'}>
          <strong>平台支持：{platformSupport.label}</strong>
          <span>{platformSupport.note}</span>
        </div>
      )}

      {loading && !engine && !capabilities && (
        <div className="pa-om-settings__loading" role="status" aria-live="polite">
          <SpinnerGap aria-hidden="true" size={20} className="pa-om-settings__spin" />正在读取真实引擎状态与能力快照…
        </div>
      )}

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-state-title">
        <h3 id="pa-om-settings-state-title">
          <span>安装状态与版本</span>
          <span className="pa-om-settings__badge" data-tone={summary.tone}>{summary.label}</span>
        </h3>
        <div className="pa-om-settings__notice" role="status">
          {summary.tone === 'success'
            ? <CheckCircle aria-hidden="true" size={17} />
            : <WarningCircle aria-hidden="true" size={17} />}
          <strong>{summary.label}</strong>
          <span>{summary.description}</span>
        </div>
        <dl className="pa-om-settings__summary">
          <div><dt>引擎状态</dt><dd>{summary.engineReady ? '已安装并就绪' : summary.installed ? '已安装但未就绪' : '未安装'}</dd></div>
          <div><dt>渲染依赖</dt><dd>{summary.renderReady ? 'FFmpeg / ffprobe 就绪' : '未全部就绪'}</dd></div>
          <div><dt>Agent 运行器</dt><dd>{summary.agentReady ? '可用' : '不可用'}</dd></div>
          <div><dt>平台支持</dt><dd>{platformSupport ? platformSupport.label : '读取诊断后显示'}</dd></div>
          <div><dt>固定 commit</dt><dd className="pa-om-settings__mono">{commit}</dd></div>
          <div><dt>隔离策略</dt><dd>{policyLabel}</dd></div>
          {engine?.featureFlag && (
            <div><dt>功能开关</dt><dd>{engine.featureFlag.enabled ? '已启用（openmontage）' : '未启用（openmontage）'}</dd></div>
          )}
          {engine?.generatedAt && (
            <div><dt>诊断时间</dt><dd>{formatLocalTime(engine.generatedAt)}</dd></div>
          )}
        </dl>
        {summary.issues.length > 0 && (
          <ul className="pa-om-settings__notice" data-tone="danger" role="list">
            {summary.issues.map((issue) => <li key={issue}>{issue}</li>)}
          </ul>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-deps-title">
        <h3 id="pa-om-settings-deps-title">
          <span>依赖探测与缺口</span>
          <span className="pa-om-settings__hint">来自 Host 真实诊断</span>
        </h3>
        {probes.length === 0 ? (
          <p className="pa-om-settings__hint">暂无诊断数据，请点击刷新状态或检查本地服务连接。</p>
        ) : (
          <ul className="pa-om-settings__probe-list">
            {probes.map((probe) => (
              <li key={probe.key} className="pa-om-settings__probe">
                <div className="pa-om-settings__probe-main">
                  <strong>{probe.name}</strong>
                  <p>{probe.message}</p>
                  <span className="pa-om-settings__probe-meta">
                    期望：{probe.expected}{probe.actual ? ` · 实际：${probe.actual}` : ' · 实际：未检测到'}
                  </span>
                  {probe.hint && <span className="pa-om-settings__probe-meta">提示：{probe.hint}</span>}
                </div>
                <span className="pa-om-settings__badge" data-tone={probe.ok ? 'success' : 'danger'}>
                  {probeStatusLabel(probe.status)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-install-title">
        <h3 id="pa-om-settings-install-title">
          <span>安装任务</span>
          {install && (
            <span className="pa-om-settings__badge" data-tone={install.status === 'running' ? 'active' : install.status === 'completed' ? 'success' : install.status === 'failed' ? 'danger' : 'warning'}>
              {INSTALL_STATUS_LABELS[install.status]}
            </span>
          )}
        </h3>
        {install ? (
          <div className="pa-om-settings__progress" aria-live="polite">
            <div className="pa-om-settings__progress-head">
              <span>{installStepLabel(install.stage)}</span>
              <span>{progress === null ? '进度未知' : `${progress}%`}</span>
            </div>
            {progress !== null && (
              <progress className="pa-om-settings__bar" max={100} value={progress} aria-label="OpenMontage 安装进度" />
            )}
            <p className="pa-om-settings__hint">{install.message}</p>
            <ol className="pa-om-settings__steps" aria-label="安装步骤">
              {OPENMONTAGE_INSTALL_STEPS.map((step) => (
                <li
                  key={step.key}
                  data-done={install.completedStages.includes(step.key)}
                  data-current={install.stage === step.key}
                >
                  {step.label}
                </li>
              ))}
            </ol>
            <p className="pa-om-settings__hint">
              任务 {install.jobId} · 提交 {install.commit}
              {install.resumed ? ' · 已恢复' : ''}
              {install.alreadyInstalled ? ' · 检测到已安装版本' : ''}
              {' · '}开始 {formatLocalTime(install.startedAt)}
              {install.finishedAt ? ` · 结束 ${formatLocalTime(install.finishedAt)}` : ''}
            </p>
            {install.error && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>安装失败：{install.error.code}</strong>
                <span>{install.error.message}</span>
              </div>
            )}
            {install.warnings.length > 0 && (
              <div className="pa-om-settings__notice" role="status">
                <strong>安装警告</strong>
                <ul>{install.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              </div>
            )}
          </div>
        ) : (
          <p className="pa-om-settings__hint">当前没有安装任务记录。安装前需要在本页显式确认；安装会在隔离目录内准备固定 commit 仓库、隔离 Node/Python 环境与合成器依赖，不会修改系统全局 PATH。</p>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-versions-title">
        <h3 id="pa-om-settings-versions-title">
          <span>引擎版本、升级与回滚</span>
          {versions && (
            <span className="pa-om-settings__badge" data-tone={operationRunning ? 'active' : 'success'}>
              活动 {shortCommit(versions.activeCommit)}
            </span>
          )}
        </h3>
        <p className="pa-om-settings__hint">
          升级先写入独立 staging 目录并在校验通过后原子切换活动版本；项目创建时会固定 engine commit，旧项目继续按其固定版本恢复。正在运行的项目会阻止升级、回滚和卸载。
        </p>
        {versions ? (
          <>
            <dl className="pa-om-settings__summary">
              <div><dt>活动版本</dt><dd className="pa-om-settings__mono">{versions.activeCommit}</dd></div>
              <div><dt>上一版本</dt><dd className="pa-om-settings__mono">{versions.previousCommit ?? '无'}</dd></div>
              <div><dt>已安装版本</dt><dd>{versions.versions.length} 个</dd></div>
            </dl>
            {versions.versions.length > 0 ? (
              <ul className="pa-om-settings__version-list">
                {versions.versions.map((version) => (
                  <li key={version.commit} className="pa-om-settings__version">
                    <div className="pa-om-settings__version-main">
                      <strong className="pa-om-settings__mono">{version.commit}</strong>
                      <span className="pa-om-settings__probe-meta">
                        {version.installStatus ? `安装状态：${version.installStatus}` : '安装状态未知'}
                        {version.pythonVersion ? ` · Python ${version.pythonVersion}` : ''}
                        {version.nodeVersion ? ` · Node ${version.nodeVersion}` : ''}
                        {version.installedAt ? ` · ${formatLocalTime(version.installedAt)}` : ''}
                      </span>
                    </div>
                    <div className="pa-om-settings__version-badges">
                      {version.active && <span className="pa-om-settings__badge" data-tone="success">活动</span>}
                      {version.previous && <span className="pa-om-settings__badge" data-tone="warning">上一版本</span>}
                      <span className="pa-om-settings__badge" data-tone={version.usable ? 'success' : 'danger'}>
                        {version.usable ? '可用' : '不可用'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pa-om-settings__hint">尚未在本地隔离目录发现版本目录；可先安装引擎，或升级时会写入新的隔离版本目录。</p>
            )}
            <div className="pa-om-settings__actions">
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onOpenUpgrade}
                disabled={lifecycleBlocked || installUnsupported}
                title={installUnsupported ? platformSupport?.note : undefined}
              >
                <UploadSimple aria-hidden="true" size={16} />升级到指定 commit
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                onClick={onOpenRollback}
                disabled={lifecycleBlocked || !versions.canRollback}
                title={versions.canRollback ? undefined : '没有可用且完整的上一版本，或当前有任务正在运行'}
              >
                <ArrowCounterClockwise aria-hidden="true" size={16} />回滚到上一版本
              </button>
            </div>
            {operation && (
              <div className="pa-om-settings__progress" aria-live="polite">
                <div className="pa-om-settings__progress-head">
                  <span>{operation.kind === 'upgrade' ? '升级任务' : '回滚任务'} · {lifecycleStageLabel(operation.stage)}</span>
                  <span className="pa-om-settings__badge" data-tone={operation.status === 'running' ? 'active' : operation.status === 'completed' ? 'success' : 'danger'}>
                    {lifecycleStatusLabel(operation.status)}
                  </span>
                </div>
                {operation.status === 'running' && (
                  <progress className="pa-om-settings__bar" max={100} value={Math.max(0, Math.min(100, Math.round(operation.progress)))} aria-label="OpenMontage 版本操作进度" />
                )}
                <p className="pa-om-settings__hint">{operation.message}</p>
                <p className="pa-om-settings__hint">
                  目标 {shortCommit(operation.targetCommit)} · 原活动版本 {shortCommit(operation.previousCommit)} · 开始 {formatLocalTime(operation.startedAt)}
                  {operation.finishedAt ? ` · 结束 ${formatLocalTime(operation.finishedAt)}` : ''}
                </p>
                {operation.error && (
                  <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                    <strong>版本操作失败：{operation.error.code}</strong>
                    <span>{operation.error.message}</span>
                  </div>
                )}
              </div>
            )}
            {versions.notes.length > 0 && (
              <ul className="pa-om-settings__hint" aria-label="版本管理说明">
                {versions.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            )}
          </>
        ) : (
          <p className="pa-om-settings__hint">暂无版本快照，请点击刷新状态或检查本地服务连接。</p>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-backup-title">
        <h3 id="pa-om-settings-backup-title">
          <span>项目备份与恢复</span>
          {backups.length > 0 && <span className="pa-om-settings__badge">{backups.length} 份备份</span>}
        </h3>
        <p className="pa-om-settings__hint">
          备份会对项目 SQLite 记录与工作目录文件做一致性快照（含真实 MP4、检查点、产物与渲染输出引用）并记录 SHA-256；恢复前会校验完整性，并为现有项目自动创建 pre-restore 安全备份。
        </p>
        <div className="pa-om-settings__backup-controls">
          <label className="pa-om-settings__select-field">
            <span>选择项目</span>
            <select
              value={backupProjectId}
              onChange={(event) => onSelectBackupProject?.(event.target.value)}
              disabled={backupBlocked || projects.length === 0}
            >
              {projects.length === 0 && <option value="">暂无可备份项目</option>}
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title} · r{project.revision} · {shortCommit(project.engineCommit)}
                </option>
              ))}
            </select>
          </label>
          <div className="pa-om-settings__actions">
            <button
              type="button"
              className="pa-om-settings__btn"
              onClick={onCreateBackup}
              disabled={backupBlocked || !backupProjectId || selectedBackupActive}
              title={selectedBackupActive ? '项目正在运行，需先停止后才能备份' : undefined}
            >
              <Archive aria-hidden="true" size={16} />{actionBusy === 'backup' ? '正在备份…' : '创建项目备份'}
            </button>
            <button
              type="button"
              className="pa-om-settings__btn"
              onClick={onRefreshBackups}
              disabled={backupBlocked || backupsLoading || !backupProjectId}
            >
              <ArrowClockwise aria-hidden="true" size={16} />{backupsLoading ? '读取中…' : '刷新备份'}
            </button>
          </div>
        </div>
        {selectedBackupActive && (
          <div className="pa-om-settings__notice" role="status" data-tone="warning">
            <strong>项目正在运行</strong>
            <span>请先在 AI 视频工坊停止运行中的项目，再创建备份或恢复备份。</span>
          </div>
        )}
        {backupsError && (
          <div className="pa-om-settings__notice" role="alert" data-tone="danger">
            <strong>读取备份失败</strong>
            <span>{backupsError}</span>
          </div>
        )}
        {backupsLoading ? (
          <div className="pa-om-settings__loading" role="status" aria-live="polite">
            <SpinnerGap aria-hidden="true" size={18} className="pa-om-settings__spin" />正在读取项目备份…
          </div>
        ) : backups.length === 0 ? (
          <p className="pa-om-settings__hint">当前项目还没有备份包。创建备份会保存数据库快照与项目工作目录文件，可用于恢复被修改或丢失的成片与检查点。</p>
        ) : (
          <ul className="pa-om-settings__backup-list">
            {backups.map((backup) => (
              <li key={backup.id} className="pa-om-settings__backup">
                <div className="pa-om-settings__backup-main">
                  <strong>{backup.label ? `${backup.label} · ${backup.title}` : backup.title}</strong>
                  <span className="pa-om-settings__probe-meta">备份 ID：{backup.id}</span>
                  <span className="pa-om-settings__probe-meta">
                    创建 {formatLocalTime(backup.createdAt)} · r{backup.projectRevision} · 引擎 {shortCommit(backup.engineCommit)}
                  </span>
                  <span className="pa-om-settings__probe-meta">
                    文件 {backup.counts.files}（{formatByteSize(backup.counts.totalBytes)}）· MP4 {backup.counts.mp4Files} · 检查点 {backup.counts.checkpointFiles}
                    {' '}· 产物 {backup.counts.artifacts} · 阶段 {backup.counts.stages} · 渲染输出 {backup.counts.renderOutputs}
                  </span>
                </div>
                <button
                  type="button"
                  className="pa-om-settings__btn"
                  onClick={() => onRequestRestore?.(backup)}
                  disabled={backupBlocked || selectedBackupActive}
                >
                  <ClockCounterClockwise aria-hidden="true" size={16} />恢复此备份
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-uninstall-title">
        <h3 id="pa-om-settings-uninstall-title">
          <span>卸载与清理</span>
        </h3>
        <div className="pa-om-settings__notice" role="note">
          <strong>卸载影响说明</strong>
          <ul>
            <li>卸载只会移除本机隔离目录中的 OpenMontage 引擎与隔离运行时（位于插件数据目录 `~/.dsh/paipiange/openmontage/` 下），不会修改系统 PATH 或全局 Python/Node。</li>
            <li>默认保留所有视频项目的 SQLite 记录、项目目录、已导出成片与项目备份；只有你在确认弹窗中显式勾选的清理项会被删除。</li>
            <li>工作台素材库中的原始素材始终保留，不会被卸载误删。</li>
            <li>项目仍在运行、升级或回滚进行中时，后台会拒绝执行卸载并说明原因。</li>
          </ul>
        </div>
        <div className="pa-om-settings__actions">
          <button
            type="button"
            className="pa-om-settings__btn"
            data-danger="true"
            onClick={onOpenUninstall}
            disabled={lifecycleBlocked}
          >
            <Trash aria-hidden="true" size={16} />卸载引擎或清理数据…
          </button>
        </div>
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-cap-title">
        <h3 id="pa-om-settings-cap-title">
          <span>真实能力快照</span>
          {capabilities?.capabilitySource && (
            <span className="pa-om-settings__badge">{capabilities.capabilitySource}</span>
          )}
        </h3>
        {!capabilities ? (
          <p className="pa-om-settings__hint">暂无能力快照，请检查本地服务或刷新状态。</p>
        ) : (
          <>
            <ul className="pa-om-settings__cap-list">
              {capabilities.capabilities.map((item) => (
                <li key={item.name} className="pa-om-settings__cap">
                  <div className="pa-om-settings__cap-main">
                    <strong>{CAPABILITY_LABELS[item.name] ?? item.name}</strong>
                    <p>{item.reason || '能力可用'}</p>
                  </div>
                  <span className="pa-om-settings__badge" data-tone={item.available ? 'success' : 'danger'}>
                    {capabilityStatusLabel(item.available ? 'available' : 'unavailable')}
                  </span>
                </li>
              ))}
            </ul>

            {capabilities.renderers && (
              <div>
                <p className="pa-om-settings__hint">合成器渲染能力</p>
                <div className="pa-om-settings__renderers">
                  {(['ffmpeg', 'remotion', 'hyperframes'] as const).map((name) => (
                    <span key={name} className="pa-om-settings__badge" data-tone={capabilities.renderers?.[name] ? 'success' : 'warning'}>
                      {name} · {capabilities.renderers?.[name] ? '可用' : '不可用'}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {capabilities.capabilitySummary && capabilities.capabilitySummary.length > 0 && (
              <ul className="pa-om-settings__cap-list" aria-label="能力供应商统计">
                {capabilities.capabilitySummary.map((item) => (
                  <li key={item.capability} className="pa-om-settings__cap">
                    <div className="pa-om-settings__cap-main">
                      <strong>{item.capability}</strong>
                      <p>
                        已配置 {item.configured} / 共 {item.total}
                        {item.availableProviders.length > 0 ? ` · 可用：${item.availableProviders.join('、')}` : ''}
                        {item.unavailableProviders.length > 0 ? ` · 不可用：${item.unavailableProviders.join('、')}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {capabilities.tools && Object.keys(capabilities.tools).length > 0 && (
              <details className="pa-om-settings__details">
                <summary>查看全部工具状态（{Object.keys(capabilities.tools).length}）</summary>
                <ul className="pa-om-settings__tool-list">
                  {Object.entries(capabilities.tools).map(([name, tool]) => (
                    <li key={name}>
                      <div className="pa-om-settings__tool-name">
                        {name}
                        <p className="pa-om-settings__tool-sub">
                          {[
                            tool.provider,
                            tool.capability,
                            tool.runtime,
                            tool.status,
                            tool.cancelSupported === false ? '取消：不支持' : null,
                            tool.requiresConsent === true ? '需项目外发授权（ttsRemoteConsent）' : null,
                          ].filter(Boolean).join(' · ')}
                        </p>
                        {tool.cancelSupported === false && tool.cancelNote && (
                          <p className="pa-om-settings__tool-sub">{tool.cancelNote}</p>
                        )}
                      </div>
                      <span className="pa-om-settings__badge" data-tone={tool.available ? 'success' : 'danger'}>
                        {tool.available ? '可用' : '不可用'}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {capabilities.runtimeWarnings && capabilities.runtimeWarnings.length > 0 && (
              <div className="pa-om-settings__notice" role="status">
                <strong>运行警告</strong>
                <ul>{capabilities.runtimeWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
              </div>
            )}

            {capabilities.issues.length > 0 && (
              <div className="pa-om-settings__notice" data-tone="danger">
                <strong>能力缺口</strong>
                <ul>{capabilities.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
              </div>
            )}

            {capabilities.notes.length > 0 && (
              <ul className="pa-om-settings__hint" aria-label="能力说明">
                {capabilities.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            )}

            <p className="pa-om-settings__hint">
              {capabilities.capabilityGeneratedAt ? `快照生成于 ${formatLocalTime(capabilities.capabilityGeneratedAt)}` : '快照时间未知'}
              {capabilities.capabilityCached ? ' · 来自缓存' : ' · 实时探测'}
              {' · '}付费生成能力：{capabilities.capabilities.find((item) => item.name === 'paid_generation')?.available ? '可用' : '未接入'}
            </p>
          </>
        )}
      </section>

      <section className="pa-om-settings__section" aria-labelledby="pa-om-settings-models-title">
        <h3 id="pa-om-settings-models-title">
          <span>已有模型配置（复用 ID）</span>
          <a href="#pa-backend-manager" className="pa-om-settings__link">前往模型配置</a>
        </h3>
        <p className="pa-om-settings__hint">这里只读取现有模型配置的名称、ID 与用途分组，用于 OpenMontage 阶段选择；密钥由「后端管理」统一保存，本面板不展示也不要求重新填写密钥。</p>
        <div className="pa-om-settings__model-groups">
          {groups.map((group) => (
            <div key={group.key} className="pa-om-settings__model-group">
              <h4>
                <span>{group.label}</span>
                <span className="pa-om-settings__badge">{group.models.length}</span>
              </h4>
              {group.models.length === 0 ? (
                <p className="pa-om-settings__hint">暂无已配置的模型，可在后端管理中新增。</p>
              ) : (
                <ul className="pa-om-settings__model-list">
                  {group.models.map((model) => (
                    <li key={model.id}>
                      <div className="pa-om-settings__model-top">
                        <strong>{model.name}</strong>
                        <span className="pa-om-settings__badge" data-tone={model.hasSavedSecret ? 'success' : 'warning'}>
                          {model.hasSavedSecret ? '已有密钥' : '无密钥'}
                        </span>
                      </div>
                      <span className="pa-om-settings__model-id">ID：{model.id} · {model.kindLabel}</span>
                      {model.summary && <span className="pa-om-settings__model-summary">{model.summary}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>

      {confirmOpen && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'install') onCloseConfirm?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-install-confirm-title">
            <h3 id="pa-om-install-confirm-title">{reinstall ? '确认重新安装 OpenMontage 引擎' : '确认安装 OpenMontage 引擎'}</h3>
            <p>此操作只会在本机隔离目录中安装或更新引擎，不会调用任何付费生成 API。请确认以下影响后再继续：</p>
            <ul>
              <li>从固定上游 commit <span className="pa-om-settings__mono">{commit}</span> 获取引擎仓库，并在插件数据目录的隔离目录内准备 Node、Python 虚拟环境与合成器依赖。</li>
              {platformSupport && platformSupport.status === 'experimental' && (
                <li>当前平台 {platformSupport.label} 尚未实机验证，安装与运行仅供实验使用。</li>
              )}
              {platformSupport && platformSupport.status === 'unsupported' && (
                <li>当前平台 {platformSupport.label}，暂无固定校验值的隔离 Node 分发，无法继续安装。</li>
              )}
              <li>安装过程需要联网下载依赖并写入本机磁盘，耗时取决于网络与环境；不会修改系统全局 PATH，也不会安装系统级 Python/Node。</li>
              <li>{reinstall ? '重新安装会保留旧版本备份并在校验通过后切换；' : '安装失败时会保留现有版本或保持未安装状态；'}项目 SQLite 记录、项目目录与成片不会被删除。</li>
              <li>安装期间请保持 Harness 运行；可在设置面板中取消正在运行的安装任务。</li>
            </ul>
            {confirmError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法启动安装</strong>
                <span>{confirmError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button
                type="button"
                className="pa-om-settings__btn"
                onClick={onCloseConfirm}
                disabled={actionBusy === 'install'}
                autoFocus
              >
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onConfirmInstall}
                disabled={actionBusy === 'install'}
              >
                {actionBusy === 'install'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <DownloadSimple aria-hidden="true" size={16} />}
                {actionBusy === 'install' ? '正在启动…' : reinstall ? '确认重新安装' : '确认安装'}
              </button>
            </div>
          </section>
        </div>
      )}

      {upgradeOpen && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'upgrade') onCloseUpgrade?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-upgrade-confirm-title">
            <h3 id="pa-om-upgrade-confirm-title">确认升级 OpenMontage 引擎</h3>
            <p>升级会在独立 staging 目录安装目标 commit，并在校验通过后才原子切换活动版本；升级失败会保持旧版本继续激活，旧项目仍使用各自固定版本。</p>
            <label className="pa-om-settings__field">
              <span>目标 engine commit（40 位十六进制）</span>
              <input
                type="text"
                className="pa-om-settings__input pa-om-settings__mono"
                value={upgradeTarget}
                onChange={(event) => onChangeUpgradeTarget?.(event.target.value)}
                placeholder="例如 f8caaff1a75e4ebd231748890d311dd7bed89e41"
                disabled={actionBusy === 'upgrade'}
                autoFocus
              />
            </label>
            <p className="pa-om-settings__hint">当前活动版本：<span className="pa-om-settings__mono">{versions?.activeCommit ?? commit}</span></p>
            {upgradeTarget.trim() && !upgradeTargetValid && (
              <p className="pa-om-settings__hint">请输入完整 40 位十六进制 commit。</p>
            )}
            {modalError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法启动升级</strong>
                <span>{modalError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button type="button" className="pa-om-settings__btn" onClick={onCloseUpgrade} disabled={actionBusy === 'upgrade'}>
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onConfirmUpgrade}
                disabled={actionBusy === 'upgrade' || !upgradeTargetValid}
              >
                {actionBusy === 'upgrade'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <UploadSimple aria-hidden="true" size={16} />}
                {actionBusy === 'upgrade' ? '正在启动…' : '确认升级'}
              </button>
            </div>
          </section>
        </div>
      )}

      {rollbackOpen && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'rollback') onCloseRollback?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-rollback-confirm-title">
            <h3 id="pa-om-rollback-confirm-title">确认回滚 OpenMontage 引擎</h3>
            <p>回滚会校验上一版本完整后，将活动版本指针切回上一版本；当前版本目录会保留以便再次切换，已有项目仍按其固定 engine commit 恢复。</p>
            <dl className="pa-om-settings__summary">
              <div><dt>当前活动版本</dt><dd className="pa-om-settings__mono">{versions?.activeCommit ?? '—'}</dd></div>
              <div><dt>回滚目标版本</dt><dd className="pa-om-settings__mono">{versions?.previousCommit ?? '—'}</dd></div>
            </dl>
            {modalError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法回滚</strong>
                <span>{modalError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button type="button" className="pa-om-settings__btn" onClick={onCloseRollback} disabled={actionBusy === 'rollback'}>
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onConfirmRollback}
                disabled={actionBusy === 'rollback' || !versions?.canRollback}
              >
                {actionBusy === 'rollback'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <ArrowCounterClockwise aria-hidden="true" size={16} />}
                {actionBusy === 'rollback' ? '正在回滚…' : '确认回滚'}
              </button>
            </div>
          </section>
        </div>
      )}

      {uninstallOpen && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'uninstall') onCloseUninstall?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-uninstall-confirm-title">
            <h3 id="pa-om-uninstall-confirm-title">确认卸载 OpenMontage 引擎或清理数据</h3>
            <p>请明确勾选要删除的内容；未勾选的用户项目、导出文件与备份会保留，素材库中的原始素材始终保留。</p>
            <div className="pa-om-settings__check-list">
              {([
                ['removeEngines', '卸载隔离引擎与运行时目录（默认勾选，保留项目与导出）'],
                ['removeProjects', '同时删除工作台视频项目记录与项目目录'],
                ['removeExports', '同时删除 openmontage/exports 已导出文件'],
                ['removeLogs', '同时删除 openmontage/logs 日志'],
                ['removeBackups', '同时删除 openmontage/backups 项目备份包'],
              ] as const).map(([key, label]) => (
                <label key={key} className="pa-om-settings__check">
                  <input
                    type="checkbox"
                    checked={uninstallOptions[key]}
                    onChange={() => onToggleUninstallOption?.(key)}
                    disabled={actionBusy === 'uninstall'}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <p className="pa-om-settings__hint">当前项目数量：{projects.length}。正在运行的项目、升级或回滚任务会阻止卸载；若勾选删除项目、导出、日志或备份将无法恢复，请先按需创建备份。</p>
            {modalError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法卸载</strong>
                <span>{modalError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button type="button" className="pa-om-settings__btn" onClick={onCloseUninstall} disabled={actionBusy === 'uninstall'}>
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-danger="true"
                onClick={onConfirmUninstall}
                disabled={actionBusy === 'uninstall' || !uninstallOptions.removeEngines && !uninstallOptions.removeProjects && !uninstallOptions.removeExports && !uninstallOptions.removeLogs && !uninstallOptions.removeBackups}
              >
                {actionBusy === 'uninstall'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <Trash aria-hidden="true" size={16} />}
                {actionBusy === 'uninstall' ? '正在执行…' : '确认卸载并清理选中项'}
              </button>
            </div>
          </section>
        </div>
      )}

      {restoreTarget && (
        <div
          className="pa-om-settings__modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && actionBusy !== 'restore') onCloseRestore?.()
          }}
        >
          <section className="pa-om-settings__modal" role="dialog" aria-modal="true" aria-labelledby="pa-om-restore-confirm-title">
            <h3 id="pa-om-restore-confirm-title">确认恢复项目备份</h3>
            <p>恢复前会校验备份数据库与全部文件的 SHA-256，为当前项目自动创建 pre-restore 安全备份，然后恢复项目记录与工作目录文件。</p>
            <dl className="pa-om-settings__summary">
              <div><dt>备份 ID</dt><dd className="pa-om-settings__mono">{restoreTarget.id}</dd></div>
              <div><dt>项目</dt><dd>{restoreTarget.title}</dd></div>
              <div><dt>文件统计</dt><dd>文件 {restoreTarget.counts.files} · MP4 {restoreTarget.counts.mp4Files} · 检查点 {restoreTarget.counts.checkpointFiles} · 产物 {restoreTarget.counts.artifacts}</dd></div>
            </dl>
            {modalError && (
              <div className="pa-om-settings__notice" role="alert" data-tone="danger">
                <strong>无法恢复备份</strong>
                <span>{modalError}</span>
              </div>
            )}
            <div className="pa-om-settings__modal-actions">
              <button type="button" className="pa-om-settings__btn" onClick={onCloseRestore} disabled={actionBusy === 'restore'}>
                <X aria-hidden="true" size={16} />取消
              </button>
              <button
                type="button"
                className="pa-om-settings__btn"
                data-primary="true"
                onClick={onConfirmRestore}
                disabled={actionBusy === 'restore'}
              >
                {actionBusy === 'restore'
                  ? <SpinnerGap aria-hidden="true" size={16} className="pa-om-settings__spin" />
                  : <ClockCounterClockwise aria-hidden="true" size={16} />}
                {actionBusy === 'restore' ? '正在恢复…' : '确认恢复备份'}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  )
}

export function OpenMontageSettingsPanel({ onToast }: { onToast: (message: string, tone?: ToastState['tone']) => void }) {
  const [engine, setEngine] = useState<OpenMontageEngineDiagnostics | null>(null)
  const [install, setInstall] = useState<OpenMontageInstallProgress | null>(null)
  const [capabilities, setCapabilities] = useState<OpenMontageCapabilitiesResponse | null>(null)
  const [backends, setBackends] = useState<Backend[]>([])
  const [versions, setVersions] = useState<OpenMontageVersionsSnapshot | null>(null)
  const [projects, setProjects] = useState<OpenMontageProjectRecord[]>([])
  const [backupProjectId, setBackupProjectId] = useState('')
  const [backups, setBackups] = useState<OpenMontageProjectBackupSummary[]>([])
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [backupsError, setBackupsError] = useState<string | null>(null)
  const [backupsReloadKey, setBackupsReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState<OpenMontageSettingsActionBusy | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [reinstall, setReinstall] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [upgradeTarget, setUpgradeTarget] = useState('')
  const [rollbackOpen, setRollbackOpen] = useState(false)
  const [uninstallOpen, setUninstallOpen] = useState(false)
  const [uninstallOptions, setUninstallOptions] = useState<OpenMontageUninstallOptions>(DEFAULT_UNINSTALL_OPTIONS)
  const [restoreTarget, setRestoreTarget] = useState<OpenMontageProjectBackupSummary | null>(null)
  const seqRef = useRef(0)

  const load = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    setError(null)
    const [engineResult, installResult, capabilitiesResult, backendsResult, versionsResult, projectsResult] = await Promise.allSettled([
      getOpenMontageEngine(),
      getOpenMontageInstall(),
      getOpenMontageCapabilities(),
      listBackends(),
      getOpenMontageVersions(),
      listOpenMontageProjects({ includeArchived: true, limit: 200 }),
    ])
    if (seq !== seqRef.current) return
    const errors: string[] = []
    if (engineResult.status === 'fulfilled') setEngine(engineResult.value.engine)
    else errors.push(errorMessage(engineResult.reason, '读取引擎诊断失败'))
    if (installResult.status === 'fulfilled') setInstall(installResult.value.install)
    else errors.push(errorMessage(installResult.reason, '读取安装任务失败'))
    if (capabilitiesResult.status === 'fulfilled') setCapabilities(capabilitiesResult.value)
    else errors.push(errorMessage(capabilitiesResult.reason, '读取能力快照失败'))
    if (backendsResult.status === 'fulfilled') setBackends(backendsResult.value)
    else errors.push(errorMessage(backendsResult.reason, '读取模型配置失败'))
    if (versionsResult.status === 'fulfilled') setVersions(versionsResult.value.versions)
    else errors.push(errorMessage(versionsResult.reason, '读取版本信息失败'))
    if (projectsResult.status === 'fulfilled') {
      const list = projectsResult.value.projects
      setProjects(list)
      setBackupProjectId((current) => list.some((project) => project.id === current) ? current : (list[0]?.id ?? ''))
    } else {
      errors.push(errorMessage(projectsResult.reason, '读取视频项目失败'))
    }
    setError(errors.length > 0 ? Array.from(new Set(errors)).join('；') : null)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
    return () => {
      seqRef.current += 1
    }
  }, [load])

  useEffect(() => {
    if (!backupProjectId) {
      setBackups([])
      setBackupsError(null)
      return
    }
    let cancelled = false
    setBackupsLoading(true)
    setBackupsError(null)
    void listOpenMontageProjectBackups(backupProjectId)
      .then((result) => {
        if (!cancelled) setBackups(result.backups)
      })
      .catch((cause) => {
        if (cancelled) return
        setBackups([])
        setBackupsError(errorMessage(cause, '读取项目备份失败'))
      })
      .finally(() => {
        if (!cancelled) setBackupsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [backupProjectId, backupsReloadKey])

  useEffect(() => {
    if (install?.status !== 'running') return
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const result = await getOpenMontageInstall()
          setInstall(result.install)
          if (result.install && result.install.status !== 'running') void load()
        } catch {
          // 轮询失败时保留下一次重试，不打断当前进度显示
        }
      })()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [install?.status, load])

  useEffect(() => {
    if (versions?.operation?.status !== 'running') return
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const result = await getOpenMontageVersions()
          const nextOperation = result.versions.operation
          setVersions(result.versions)
          if (nextOperation && nextOperation.status !== 'running') {
            if (nextOperation.status === 'completed') onToast(nextOperation.message, 'success')
            else onToast(nextOperation.error?.message ?? '版本操作失败，已保持旧版本', 'warning')
            void load()
          }
        } catch {
          // 轮询失败时保留下一次重试
        }
      })()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [versions?.operation?.status, load, onToast])

  useEffect(() => {
    if (!confirmOpen && !upgradeOpen && !rollbackOpen && !uninstallOpen && !restoreTarget) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || actionBusy !== null) return
      event.preventDefault()
      setConfirmOpen(false)
      setConfirmError(null)
      setUpgradeOpen(false)
      setRollbackOpen(false)
      setUninstallOpen(false)
      setRestoreTarget(null)
      setModalError(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmOpen, upgradeOpen, rollbackOpen, uninstallOpen, restoreTarget, actionBusy])

  const requestInstall = (asReinstall: boolean) => {
    setReinstall(asReinstall)
    setConfirmError(null)
    setConfirmOpen(true)
  }

  const closeConfirm = () => {
    if (actionBusy === 'install') return
    setConfirmOpen(false)
    setConfirmError(null)
  }

  const confirmInstall = async () => {
    if (actionBusy !== null) return
    setActionBusy('install')
    setConfirmError(null)
    try {
      const result = await startOpenMontageInstall({ confirm: true, reinstall })
      setInstall(result.install)
      setConfirmOpen(false)
      onToast('OpenMontage 引擎安装任务已启动', 'success')
    } catch (cause) {
      setConfirmError(errorMessage(cause, '启动安装任务失败'))
    } finally {
      setActionBusy(null)
    }
  }

  const cancelInstall = async () => {
    if (actionBusy !== null) return
    setActionBusy('cancel')
    try {
      const result = await cancelOpenMontageInstall()
      setInstall(result.install)
      onToast('已发送取消安装请求', 'warning')
      void load()
    } catch (cause) {
      onToast(errorMessage(cause, '取消安装失败'), 'warning')
    } finally {
      setActionBusy(null)
    }
  }

  const openUpgrade = () => {
    setModalError(null)
    setUpgradeTarget('')
    setUpgradeOpen(true)
  }

  const closeUpgrade = () => {
    if (actionBusy === 'upgrade') return
    setUpgradeOpen(false)
    setModalError(null)
  }

  const confirmUpgrade = async () => {
    if (actionBusy !== null) return
    const targetCommit = upgradeTarget.trim()
    if (!/^[0-9a-f]{40}$/i.test(targetCommit)) {
      setModalError('目标 engine commit 必须为 40 位十六进制')
      return
    }
    setActionBusy('upgrade')
    setModalError(null)
    try {
      const result = await startOpenMontageUpgrade({ targetCommit, confirm: true })
      setVersions(result.versions)
      setUpgradeOpen(false)
      onToast('OpenMontage 引擎升级任务已启动', 'success')
      void load()
    } catch (cause) {
      setModalError(errorMessage(cause, '启动升级任务失败'))
    } finally {
      setActionBusy(null)
    }
  }

  const openRollback = () => {
    setModalError(null)
    setRollbackOpen(true)
  }

  const closeRollback = () => {
    if (actionBusy === 'rollback') return
    setRollbackOpen(false)
    setModalError(null)
  }

  const confirmRollback = async () => {
    if (actionBusy !== null) return
    setActionBusy('rollback')
    setModalError(null)
    try {
      const result = await rollbackOpenMontage({ confirm: true })
      setVersions(result.versions)
      setRollbackOpen(false)
      onToast(`已回滚到 ${shortCommit(result.result.activeCommit)}`, 'success')
      void load()
    } catch (cause) {
      setModalError(errorMessage(cause, '回滚失败'))
    } finally {
      setActionBusy(null)
    }
  }

  const openUninstall = () => {
    setModalError(null)
    setUninstallOptions(DEFAULT_UNINSTALL_OPTIONS)
    setUninstallOpen(true)
  }

  const closeUninstall = () => {
    if (actionBusy === 'uninstall') return
    setUninstallOpen(false)
    setModalError(null)
  }

  const toggleUninstallOption = (key: keyof OpenMontageUninstallOptions) => {
    setUninstallOptions((current) => ({ ...current, [key]: !current[key] }))
  }

  const confirmUninstall = async () => {
    if (actionBusy !== null) return
    setActionBusy('uninstall')
    setModalError(null)
    try {
      const result = await uninstallOpenMontage({
        confirm: true,
        removeEngines: uninstallOptions.removeEngines,
        removeProjects: uninstallOptions.removeProjects,
        removeExports: uninstallOptions.removeExports,
        removeLogs: uninstallOptions.removeLogs,
        removeBackups: uninstallOptions.removeBackups,
      })
      setVersions(result.versions)
      setUninstallOpen(false)
      onToast(
        `卸载完成：移除 ${result.result.removed.engines} 个引擎版本，保留 ${result.result.preserved.userProjects} 个项目与素材库原始素材`,
        'success',
      )
      void load()
      setBackupsReloadKey((key) => key + 1)
    } catch (cause) {
      setModalError(errorMessage(cause, '卸载失败'))
    } finally {
      setActionBusy(null)
    }
  }

  const createBackup = async () => {
    if (actionBusy !== null || !backupProjectId) return
    setActionBusy('backup')
    try {
      const result = await createOpenMontageProjectBackup({ projectId: backupProjectId })
      onToast(`已创建项目备份 ${result.backup.id.slice(-8)}`, 'success')
      setBackupsReloadKey((key) => key + 1)
    } catch (cause) {
      setBackupsError(errorMessage(cause, '创建项目备份失败'))
      onToast(errorMessage(cause, '创建项目备份失败'), 'warning')
    } finally {
      setActionBusy(null)
    }
  }

  const requestRestore = (backup: OpenMontageProjectBackupSummary) => {
    setModalError(null)
    setRestoreTarget(backup)
  }

  const closeRestore = () => {
    if (actionBusy === 'restore') return
    setRestoreTarget(null)
    setModalError(null)
  }

  const confirmRestore = async () => {
    if (actionBusy !== null || !restoreTarget) return
    setActionBusy('restore')
    setModalError(null)
    try {
      const result = await restoreOpenMontageProjectBackup({ backupId: restoreTarget.id })
      setRestoreTarget(null)
      onToast(
        `已恢复备份：${result.result.restoredFiles} 个文件、${result.result.restoredRows} 条记录${result.result.preRestoreBackupId ? '（已创建 pre-restore 安全备份）' : ''}`,
        'success',
      )
      setBackupsReloadKey((key) => key + 1)
      void load()
    } catch (cause) {
      setModalError(errorMessage(cause, '恢复备份失败'))
    } finally {
      setActionBusy(null)
    }
  }

  return (
    <OpenMontageSettingsView
      engine={engine}
      install={install}
      capabilities={capabilities}
      backends={backends}
      versions={versions}
      projects={projects}
      backupProjectId={backupProjectId}
      backups={backups}
      backupsLoading={backupsLoading}
      backupsError={backupsError}
      loading={loading}
      error={error}
      actionBusy={actionBusy}
      confirmOpen={confirmOpen}
      confirmError={confirmError}
      reinstall={reinstall}
      modalError={modalError}
      upgradeOpen={upgradeOpen}
      upgradeTarget={upgradeTarget}
      rollbackOpen={rollbackOpen}
      uninstallOpen={uninstallOpen}
      uninstallOptions={uninstallOptions}
      restoreTarget={restoreTarget}
      onRefresh={() => void load()}
      onRequestInstall={requestInstall}
      onCloseConfirm={closeConfirm}
      onConfirmInstall={() => void confirmInstall()}
      onCancelInstall={() => void cancelInstall()}
      onSelectBackupProject={setBackupProjectId}
      onRefreshBackups={() => setBackupsReloadKey((key) => key + 1)}
      onCreateBackup={() => void createBackup()}
      onOpenUpgrade={openUpgrade}
      onCloseUpgrade={closeUpgrade}
      onChangeUpgradeTarget={setUpgradeTarget}
      onConfirmUpgrade={() => void confirmUpgrade()}
      onOpenRollback={openRollback}
      onCloseRollback={closeRollback}
      onConfirmRollback={() => void confirmRollback()}
      onOpenUninstall={openUninstall}
      onCloseUninstall={closeUninstall}
      onToggleUninstallOption={toggleUninstallOption}
      onConfirmUninstall={() => void confirmUninstall()}
      onRequestRestore={requestRestore}
      onCloseRestore={closeRestore}
      onConfirmRestore={() => void confirmRestore()}
    />
  )
}
