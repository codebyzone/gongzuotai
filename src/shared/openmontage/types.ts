import type { OpenMontagePlatformSupport } from './platformSupport'

/** 固定上游 commit 与探测所需版本基线（与本仓库 docs/openmontage/BASELINE.md 一致）。 */
export const OPENMONTAGE_ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
export const OPENMONTAGE_REPO_URL = 'https://github.com/OpenMontageInc/OpenMontage.git'
export const OPENMONTAGE_PYTHON_VERSION = '3.11'
export const OPENMONTAGE_NODE_VERSION = '22.23.4'
export const OPENMONTAGE_NODE_MAJOR = 22

export const OPENMONTAGE_INSTALL_STEPS = [
  'fetching-repo',
  'installing-node',
  'creating-venv',
  'installing-python',
  'installing-composer',
  'validating',
  'activating',
] as const

export type OpenMontageInstallStep = (typeof OPENMONTAGE_INSTALL_STEPS)[number]

export type OpenMontageInstallStage =
  | 'queued'
  | OpenMontageInstallStep
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface OpenMontageInstallError {
  code: string
  message: string
}

export interface OpenMontageInstallProgress {
  jobId: string
  commit: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  stage: OpenMontageInstallStage
  completedStages: OpenMontageInstallStep[]
  progress: number
  message: string
  resumed: boolean
  alreadyInstalled: boolean
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: OpenMontageInstallError | null
  warnings: string[]
}

export interface OpenMontageInstallStateFile {
  schemaVersion: 1
  commit: string
  status: 'in_progress' | 'completed' | 'failed' | 'cancelled'
  stage: OpenMontageInstallStage
  completedStages: OpenMontageInstallStep[]
  repoUrl: string
  pythonVersion: string | null
  nodeVersion: string | null
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: OpenMontageInstallError | null
  warnings: string[]
  previousEngineBackup: string | null
}

export type OpenMontageToolStatus =
  | 'ok'
  | 'missing'
  | 'version_conflict'
  | 'permission_denied'
  | 'timeout'
  | 'launch_failed'

export interface OpenMontageToolProbe {
  status: OpenMontageToolStatus
  executable: string | null
  version: string | null
  expected: string
  message: string
  hint?: string
}

export interface OpenMontageRepoProbe {
  status: 'ok' | 'missing' | 'commit_mismatch' | 'permission_denied' | 'launch_failed'
  path: string
  expectedCommit: string
  actualCommit: string | null
  message: string
}

export interface OpenMontageAgentProbe extends OpenMontageToolProbe {
  name: 'harness-headless'
  entry: string | null
}

export interface OpenMontageDirectories {
  root: string
  engines: string
  engine: string
  repo: string
  venv: string
  node: string
  installState: string
  projects: string
  exports: string
  logs: string
}

export interface OpenMontageEngineDiagnostics {
  generatedAt: string
  platform: NodeJS.Platform
  platformSupport: OpenMontagePlatformSupport
  commit: string
  featureFlag: {
    name: 'openmontage'
    enabled: boolean
  }
  policy: {
    installMode: 'opt-in'
    autoInstall: false
    modifiesGlobalPath: false
  }
  directories: OpenMontageDirectories
  probes: {
    repo: OpenMontageRepoProbe
    python: OpenMontageToolProbe
    node: OpenMontageToolProbe
    ffmpeg: OpenMontageToolProbe
    ffprobe: OpenMontageToolProbe
    agent: OpenMontageAgentProbe
  }
  engineReady: boolean
  renderReady: boolean
  agentReady: boolean
  ready: boolean
  status: 'ready' | 'degraded' | 'unavailable'
  issues: string[]
  notes: string[]
}

export type OpenMontageEngineActivationReason = 'install' | 'upgrade' | 'rollback' | 'activate'

export interface OpenMontageEngineActivationRecord {
  commit: string
  previousCommit: string | null
  activatedAt: string
  reason: OpenMontageEngineActivationReason
}

export interface OpenMontageEngineRegistryState {
  schemaVersion: 1
  activeCommit: string
  previousCommit: string | null
  updatedAt: string
  history: OpenMontageEngineActivationRecord[]
}

export interface OpenMontageEngineVersion {
  commit: string
  path: string
  active: boolean
  previous: boolean
  usable: boolean
  repoCommit: string | null
  pythonVersion: string | null
  nodeVersion: string | null
  installedAt: string | null
  installStatus: string | null
}

export interface OpenMontageLifecycleError {
  code: string
  message: string
}

export interface OpenMontageLifecycleOperation {
  jobId: string
  kind: 'upgrade' | 'rollback'
  status: 'running' | 'completed' | 'failed'
  targetCommit: string
  previousCommit: string | null
  stage: 'queued' | 'installing' | 'validating' | 'activating' | 'rollback' | 'completed' | 'failed'
  message: string
  progress: number
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: OpenMontageLifecycleError | null
  install: OpenMontageInstallProgress | null
}

export interface OpenMontageVersionsSnapshot {
  storageAvailable: boolean
  activeCommit: string
  previousCommit: string | null
  versions: OpenMontageEngineVersion[]
  install: OpenMontageInstallProgress | null
  operation: OpenMontageLifecycleOperation | null
  canRollback: boolean
  notes: string[]
}

export interface OpenMontageRollbackResult {
  activeCommit: string
  previousCommit: string | null
  rolledBackFrom: string
  versions: OpenMontageEngineVersion[]
}

export interface OpenMontageUninstallInput {
  confirm: true
  removeEngines?: boolean
  removeProjects?: boolean
  removeExports?: boolean
  removeLogs?: boolean
  removeBackups?: boolean
}

export interface OpenMontageUninstallResult {
  removed: {
    engines: number
    engineBackups: boolean
    projects: number
    exports: boolean
    logs: boolean
    backups: boolean
  }
  preserved: {
    userProjects: number
    sourceAssets: true
    exportedFiles: number
  }
  activeCommit: string | null
  registryReset: boolean
}

export interface OpenMontageProjectBackupFile {
  path: string
  sha256: string
  size: number
}

export interface OpenMontageProjectBackupManifest {
  schemaVersion: 1
  kind: 'openmontage-project-backup'
  id: string
  projectId: string
  title: string
  pipeline: string
  engineCommit: string
  projectRevision: number
  projectStatus: string
  createdAt: string
  label: string | null
  databaseSnapshot: string
  databaseSha256: string
  files: OpenMontageProjectBackupFile[]
  counts: {
    files: number
    totalBytes: number
    artifacts: number
    stages: number
    renderOutputs: number
    mp4Files: number
    checkpointFiles: number
  }
}

export interface OpenMontageProjectBackupSummary {
  id: string
  projectId: string
  title: string
  pipeline: string
  engineCommit: string
  projectRevision: number
  createdAt: string
  label: string | null
  counts: OpenMontageProjectBackupManifest['counts']
}

export interface OpenMontageProjectRestoreResult {
  backupId: string
  projectId: string
  projectRevision: number
  restoredFiles: number
  restoredRows: number
  integrityVerified: true
  preRestoreBackupId: string | null
  restartRequired: false
}
