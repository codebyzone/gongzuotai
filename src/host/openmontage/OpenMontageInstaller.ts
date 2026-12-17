import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { promises as fsPromises } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import {
  OPENMONTAGE_ENGINE_COMMIT,
  OPENMONTAGE_INSTALL_STEPS,
  OPENMONTAGE_NODE_MAJOR,
  OPENMONTAGE_NODE_VERSION,
  OPENMONTAGE_PYTHON_VERSION,
  OPENMONTAGE_REPO_URL,
  type OpenMontageDirectories,
  type OpenMontageInstallError,
  type OpenMontageInstallProgress,
  type OpenMontageInstallStage,
  type OpenMontageInstallStateFile,
  type OpenMontageInstallStep,
} from '../../shared/openmontage/types'
import { buildBridgeEnv, redactBridgeText } from './BridgeClient'
import { resolveOpenMontageDirectories } from './EngineManager'
import { extractZipSafely, redactSensitiveText } from './OpenMontageSecurity'

const DEFAULT_COMMAND_TIMEOUT_MS = 15 * 60 * 1000
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_PROBE_TIMEOUT_MS = 10_000
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
const OUTPUT_LIMIT = 64 * 1024

const STEP_WEIGHTS: Record<OpenMontageInstallStep, number> = {
  'fetching-repo': 20,
  'installing-node': 20,
  'creating-venv': 10,
  'installing-python': 20,
  'installing-composer': 15,
  validating: 10,
  activating: 5,
}

const STEP_MESSAGES: Record<OpenMontageInstallStep, string> = {
  'fetching-repo': '获取 OpenMontage 固定 commit 仓库',
  'installing-node': `下载并校验隔离 Node ${OPENMONTAGE_NODE_VERSION}`,
  'creating-venv': `创建隔离 Python ${OPENMONTAGE_PYTHON_VERSION} 虚拟环境`,
  'installing-python': '安装隔离 Python 依赖',
  'installing-composer': '安装隔离 Node 合成器依赖',
  validating: '校验仓库、版本与依赖',
  activating: '激活已验证的引擎版本',
}

export interface NodeDistribution {
  archiveName: string
  url: string
  sha256: string
  rootDir: string
}

export interface OpenMontageInstallerOptions {
  /** 私有数据根（既有 storage.paths.root）。 */
  storageRoot: string
  commit?: string
  platform?: NodeJS.Platform
  arch?: NodeJS.Architecture
  env?: NodeJS.ProcessEnv
  repoUrl?: string
  /** 仅用于本地测试仓库（file 路径）；生产固定使用官方 HTTPS 仓库。 */
  allowLocalRepo?: boolean
  nodeDistribution?: NodeDistribution
  uvPath?: string
  gitPath?: string
  tarPath?: string
  /** 测试/高级配置：用于创建 venv 的命令，args 之后追加 venv 目录。 */
  venvCreator?: { command: string; args: string[] }
  expectedPythonVersion?: string
  expectedNodeVersion?: string
  expectedNodeMajor?: number
  pipUpgradeSpec?: string | null
  commandTimeoutMs?: number
  downloadTimeoutMs?: number
  probeTimeoutMs?: number
}

type CommandOutcome =
  | { ok: true; code: number; stdout: string; stderr: string }
  | { ok: false; status: 'cancelled' | 'timeout' | 'missing' | 'permission_denied' | 'launch_failed'; message: string }

const PINNED_NODE_DISTRIBUTIONS: Partial<Record<string, NodeDistribution>> = {
  'win32-x64': {
    archiveName: `node-v${OPENMONTAGE_NODE_VERSION}-win-x64.zip`,
    url: `https://nodejs.org/dist/v${OPENMONTAGE_NODE_VERSION}/node-v${OPENMONTAGE_NODE_VERSION}-win-x64.zip`,
    sha256: 'cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20',
    rootDir: `node-v${OPENMONTAGE_NODE_VERSION}-win-x64`,
  },
  'linux-x64': {
    archiveName: `node-v${OPENMONTAGE_NODE_VERSION}-linux-x64.tar.xz`,
    url: `https://nodejs.org/dist/v${OPENMONTAGE_NODE_VERSION}/node-v${OPENMONTAGE_NODE_VERSION}-linux-x64.tar.xz`,
    sha256: '1805bcd35e6815559bd2eb97db438d3fdb0eb3a5e6a977b7c1badca76337e9ce',
    rootDir: `node-v${OPENMONTAGE_NODE_VERSION}-linux-x64`,
  },
  'darwin-arm64': {
    archiveName: `node-v${OPENMONTAGE_NODE_VERSION}-darwin-arm64.tar.gz`,
    url: `https://nodejs.org/dist/v${OPENMONTAGE_NODE_VERSION}/node-v${OPENMONTAGE_NODE_VERSION}-darwin-arm64.tar.gz`,
    sha256: 'c9e1dbc748b33ed2d14f42445191ecaf14c56259c7a9a26d0042c49ec2b66428',
    rootDir: `node-v${OPENMONTAGE_NODE_VERSION}-darwin-arm64`,
  },
}

export class OpenMontageInstallFailure extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'OpenMontageInstallFailure'
    this.code = code
  }
}

class InstallCancelledError extends Error {
  constructor() {
    super('安装已取消')
    this.name = 'InstallCancelledError'
  }
}

function toInstallError(cause: unknown): OpenMontageInstallError {
  if (cause instanceof OpenMontageInstallFailure) return { code: cause.code, message: cause.message }
  if (cause instanceof InstallCancelledError) return { code: 'CANCELLED', message: cause.message }
  return { code: 'INSTALL_FAILED', message: cause instanceof Error ? cause.message : String(cause) }
}

function isoNow(): string {
  return new Date().toISOString()
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function tailOutput(value: string, limit = 800): string {
  return value.replace(/\r/g, '').trim().split('\n').slice(-6).join(' | ').slice(-limit)
}

function parseVersion(output: string, pattern: RegExp): string | null {
  const match = pattern.exec(output)
  return match?.[1] ?? null
}

function resolveOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const pathValue = env.PATH ?? env.Path ?? env.path ?? ''
  if (!pathValue) return null
  const extensions = platform === 'win32'
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1')
    if (!dir) continue
    for (const ext of extensions) {
      const candidate = join(dir, platform === 'win32' ? `${name}${ext}` : name)
      if (isFile(candidate)) return resolve(candidate)
    }
  }
  return null
}

function parseNodeVersion(output: string): string | null {
  return parseVersion(output, /v?(\d+\.\d+\.\d+)/)
}

function parsePythonVersion(output: string): string | null {
  return parseVersion(output, /Python\s+(\d+\.\d+(?:\.\d+)?)/i)
}

function matchesMajorMinor(version: string | null, expected: string): boolean {
  if (!version) return false
  const actual = version.split('.').map(Number)
  const wanted = expected.split('.').map(Number)
  return actual[0] === wanted[0] && actual[1] === wanted[1]
}

function runCommand(
  executable: string,
  args: string[],
  options: {
    cwd?: string
    env: NodeJS.ProcessEnv
    signal: AbortSignal
    timeoutMs: number
  },
): Promise<CommandOutcome> {
  return new Promise((resolvePromise) => {
    if (options.signal.aborted) {
      resolvePromise({ ok: false, status: 'cancelled', message: '安装已取消' })
      return
    }
    let settled = false
    let stdout = ''
    let stderr = ''
    let timer: NodeJS.Timeout | undefined
    let killTimer: NodeJS.Timeout | undefined
    let termination: 'cancelled' | 'timeout' | null = null
    let child: ChildProcess

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      options.signal.removeEventListener('abort', onAbort)
    }
    const finish = (outcome: CommandOutcome) => {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise(outcome)
    }
    const terminationOutcome = (): CommandOutcome => termination === 'cancelled'
      ? { ok: false, status: 'cancelled', message: '安装已取消' }
      : { ok: false, status: 'timeout', message: `命令执行超时（>${options.timeoutMs}ms）` }
    const terminate = (reason: 'cancelled' | 'timeout') => {
      if (settled || termination) return
      termination = reason
      terminateTree(child)
      killTimer = setTimeout(() => finish(terminationOutcome()), 5_000)
    }
    const onAbort = () => terminate('cancelled')

    try {
      child = spawn(executable, args, {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code
      finish({ ok: false, status: code === 'ENOENT' ? 'missing' : 'launch_failed', message: cause instanceof Error ? cause.message : String(cause) })
      return
    }

    const append = (current: string, chunk: Buffer) => {
      const next = current + chunk.toString('utf8')
      return next.length > OUTPUT_LIMIT ? next.slice(next.length - OUTPUT_LIMIT) : next
    }
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk) })
    child.on('error', (cause: NodeJS.ErrnoException) => {
      if (termination) {
        finish(terminationOutcome())
        return
      }
      const status = cause.code === 'ENOENT' ? 'missing' : (cause.code === 'EACCES' || cause.code === 'EPERM') ? 'permission_denied' : 'launch_failed'
      finish({ ok: false, status, message: cause.message })
    })
    child.on('close', (code) => {
      if (settled) return
      if (termination) {
        finish(terminationOutcome())
        return
      }
      if (code === null) {
        finish({ ok: false, status: 'launch_failed', message: '进程被信号终止' })
        return
      }
      finish({ ok: true, code, stdout, stderr })
    })
    timer = setTimeout(() => terminate('timeout'), options.timeoutMs)
    options.signal.addEventListener('abort', onAbort, { once: true })
    if (options.signal.aborted) onAbort()
  })
}

function terminateTree(child: ChildProcess): void {
  if (!child.pid) return
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      })
    } catch { /* best-effort */ }
  } else {
    try { child.kill('SIGTERM') } catch { /* best-effort */ }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* best-effort */ }
    }, 2_000)
    timer.unref()
  }
}

function resolveNodeBinary(nodeRootDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? join(nodeRootDir, 'node.exe') : join(nodeRootDir, 'bin', 'node')
}

function resolveNpmCli(nodeRootDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? join(nodeRootDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : join(nodeRootDir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
}

function resolveVenvPython(venvDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')
}

export class OpenMontageInstaller {
  private readonly options: OpenMontageInstallerOptions
  private readonly platform: NodeJS.Platform
  private readonly arch: NodeJS.Architecture
  private readonly env: NodeJS.ProcessEnv
  private readonly commit: string
  private readonly directories: OpenMontageDirectories
  private readonly stagingDir: string
  private readonly backupsDir: string
  private status: OpenMontageInstallProgress | null = null
  private controller: AbortController | null = null
  private runPromise: Promise<void> | null = null

  constructor(options: OpenMontageInstallerOptions) {
    this.options = options
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.env = options.env ?? process.env
    this.commit = options.commit ?? OPENMONTAGE_ENGINE_COMMIT
    if (!/^[0-9a-f]{40}$/i.test(this.commit)) throw new OpenMontageInstallFailure('INVALID_COMMIT', 'OpenMontage commit 必须为 40 位十六进制')
    this.directories = resolveOpenMontageDirectories(options.storageRoot, this.commit)
    this.stagingDir = resolve(this.directories.engines, '.staging', this.commit)
    this.backupsDir = resolve(this.directories.engines, '.backups')
  }

  getDirectories(): OpenMontageDirectories {
    return { ...this.directories }
  }

  getCommit(): string {
    return this.commit
  }

  isRunning(): boolean {
    return this.controller !== null
  }

  createForCommit(commit: string): OpenMontageInstaller {
    return new OpenMontageInstaller({ ...this.options, commit })
  }

  getStatus(): OpenMontageInstallProgress | null {
    return this.status ? { ...this.status, completedStages: [...this.status.completedStages], warnings: [...this.status.warnings], error: this.status.error ? { ...this.status.error } : null } : null
  }

  startInstall(options: { confirm: boolean; reinstall?: boolean }): OpenMontageInstallProgress {
    if (!options.confirm) throw new OpenMontageInstallFailure('CONFIRMATION_REQUIRED', '需要显式确认后才能安装 OpenMontage 引擎')
    if (this.controller) throw new OpenMontageInstallFailure('INSTALL_IN_PROGRESS', '已有 OpenMontage 安装任务正在运行')
    const now = isoNow()
    const jobId = randomUUID()
    this.status = {
      jobId,
      commit: this.commit,
      status: 'running',
      stage: 'queued',
      completedStages: [],
      progress: 0,
      message: '安装任务已排队',
      resumed: false,
      alreadyInstalled: false,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      error: null,
      warnings: [],
    }
    this.controller = new AbortController()
    const controller = this.controller
    this.runPromise = this.runJob(jobId, controller.signal, Boolean(options.reinstall))
    return this.getStatus()!
  }

  async waitForCompletion(): Promise<OpenMontageInstallProgress | null> {
    const promise = this.runPromise
    if (promise) await promise
    return this.getStatus()
  }

  async cancel(): Promise<OpenMontageInstallProgress | null> {
    const controller = this.controller
    if (!controller) return this.getStatus()
    controller.abort()
    await this.runPromise
    return this.getStatus()
  }

  private update(patch: Partial<OpenMontageInstallProgress>): void {
    if (!this.status) return
    this.status = {
      ...this.status,
      ...patch,
      updatedAt: isoNow(),
    }
  }

  private progressFor(completed: OpenMontageInstallStep[], current?: OpenMontageInstallStep): number {
    const total = OPENMONTAGE_INSTALL_STEPS.reduce((sum, step) => sum + STEP_WEIGHTS[step], 0)
    const done = completed.reduce((sum, step) => sum + STEP_WEIGHTS[step], 0)
    if (done >= total) return 100
    const partial = current ? Math.floor(STEP_WEIGHTS[current] * 0.5) : 0
    return Math.min(99, Math.floor(((done + partial) / total) * 99))
  }

  private persistState(filePath: string, state: OpenMontageInstallStateFile): void {
    mkdirSync(resolve(filePath, '..'), { recursive: true })
    writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  }

  private readState(filePath: string): OpenMontageInstallStateFile | null {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<OpenMontageInstallStateFile>
      if (parsed.schemaVersion !== 1 || parsed.commit !== this.commit) return null
      if (parsed.status !== 'in_progress' && parsed.status !== 'completed' && parsed.status !== 'failed' && parsed.status !== 'cancelled') return null
      return {
        schemaVersion: 1,
        commit: parsed.commit,
        status: parsed.status,
        stage: (parsed.stage ?? 'queued') as OpenMontageInstallStage,
        completedStages: Array.isArray(parsed.completedStages)
          ? parsed.completedStages.filter((item): item is OpenMontageInstallStep => (OPENMONTAGE_INSTALL_STEPS as readonly string[]).includes(item))
          : [],
        repoUrl: typeof parsed.repoUrl === 'string' ? parsed.repoUrl : this.repoUrl(),
        pythonVersion: typeof parsed.pythonVersion === 'string' ? parsed.pythonVersion : null,
        nodeVersion: typeof parsed.nodeVersion === 'string' ? parsed.nodeVersion : null,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : isoNow(),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : isoNow(),
        finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
        error: parsed.error && typeof parsed.error.code === 'string' && typeof parsed.error.message === 'string'
          ? { code: parsed.error.code, message: parsed.error.message }
          : null,
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings.filter((item): item is string => typeof item === 'string') : [],
        previousEngineBackup: typeof parsed.previousEngineBackup === 'string' ? parsed.previousEngineBackup : null,
      }
    } catch {
      return null
    }
  }

  private repoUrl(): string {
    return this.options.repoUrl ?? OPENMONTAGE_REPO_URL
  }

  private validateRepoUrl(): void {
    const url = this.repoUrl()
    if (url === OPENMONTAGE_REPO_URL) return
    if (this.options.allowLocalRepo && url.length > 0 && !url.includes('\0')) return
    throw new OpenMontageInstallFailure('UNTRUSTED_REPO', `仓库来源不在允许列表：${url}`)
  }

  private expectedPythonVersion(): string {
    return this.options.expectedPythonVersion ?? OPENMONTAGE_PYTHON_VERSION
  }

  private expectedNodeVersion(): string {
    return this.options.expectedNodeVersion ?? OPENMONTAGE_NODE_VERSION
  }

  private nodeDistribution(): NodeDistribution {
    if (this.options.nodeDistribution) return this.options.nodeDistribution
    const pinned = PINNED_NODE_DISTRIBUTIONS[`${this.platform}-${this.arch}`]
    if (!pinned) throw new OpenMontageInstallFailure('UNSUPPORTED_PLATFORM', `当前平台 ${this.platform}-${this.arch} 暂无固定校验值的隔离 Node 发行包`)
    return pinned
  }

  private baseEnv(): NodeJS.ProcessEnv {
    return buildBridgeEnv(this.env, { GIT_TERMINAL_PROMPT: '0', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', CI: '1' })
  }

  private async runJob(jobId: string, signal: AbortSignal, reinstall: boolean): Promise<void> {
    const startedAt = this.status?.startedAt ?? isoNow()
    let completed: OpenMontageInstallStep[] = []
    let warnings: string[] = []
    let previousBackup: string | null = null
    let state: OpenMontageInstallStateFile = {
      schemaVersion: 1,
      commit: this.commit,
      status: 'in_progress',
      stage: 'queued',
      completedStages: [],
      repoUrl: this.repoUrl(),
      pythonVersion: null,
      nodeVersion: null,
      startedAt,
      updatedAt: startedAt,
      finishedAt: null,
      error: null,
      warnings: [],
      previousEngineBackup: null,
    }
    const staging = this.stagingPaths()
    const persist = (stage: OpenMontageInstallStage, extra?: Partial<OpenMontageInstallStateFile>) => {
      state = { ...state, stage, completedStages: [...completed], warnings: [...warnings], updatedAt: isoNow(), ...extra }
      this.persistState(staging.stateFile, state)
    }

    try {
      this.validateRepoUrl()
      if (!reinstall && this.hasUsableEngine()) {
        const now = isoNow()
        const existingState: OpenMontageInstallStateFile = {
          ...state,
          status: 'completed',
          stage: 'completed',
          finishedAt: now,
          pythonVersion: this.expectedPythonVersion(),
          nodeVersion: this.expectedNodeVersion(),
        }
        this.persistState(this.directories.installState, existingState)
        this.update({
          jobId,
          status: 'completed',
          stage: 'completed',
          completedStages: [...OPENMONTAGE_INSTALL_STEPS],
          progress: 100,
          message: '已检测到可用的 OpenMontage 引擎，未重新安装',
          alreadyInstalled: true,
          finishedAt: now,
        })
        return
      }

      mkdirSync(staging.root, { recursive: true })
      const priorState = this.readState(staging.stateFile)
      if (priorState?.status === 'in_progress') {
        completed = priorState.completedStages.filter((step) => this.isStageReusable(step, staging))
        warnings = [...priorState.warnings]
        state = { ...priorState, completedStages: [...completed], warnings: [...warnings] }
        this.update({ resumed: true, completedStages: [...completed], progress: this.progressFor(completed) })
      } else {
        rmSync(staging.root, { recursive: true, force: true })
        mkdirSync(staging.root, { recursive: true })
      }

      const runStep = async (step: OpenMontageInstallStep, action: () => Promise<void>) => {
        if (signal.aborted) throw new InstallCancelledError()
        if (completed.includes(step)) return
        this.update({ stage: step, message: STEP_MESSAGES[step], progress: this.progressFor(completed, step) })
        persist(step)
        await action()
        if (signal.aborted) throw new InstallCancelledError()
        completed = [...completed, step]
        this.update({ completedStages: [...completed], progress: this.progressFor(completed), message: `${STEP_MESSAGES[step]} 完成` })
        // 激活步骤已把 staging 重命名到正式目录，不能再向 staging 写入状态（否则会重建残留目录）。
        if (step !== 'activating') persist(step)
      }

      await runStep('fetching-repo', async () => {
        await this.fetchRepo(staging, signal)
      })
      await runStep('installing-node', async () => {
        await this.installNode(staging, signal)
      })
      const python = await this.runPythonSteps(staging, signal, runStep, warnings)
      await runStep('installing-composer', async () => {
        await this.installComposer(staging, signal)
      })
      await runStep('validating', async () => {
        const validated = await this.validateStaging(staging, signal)
        state = { ...state, pythonVersion: validated.pythonVersion, nodeVersion: validated.nodeVersion }
      })
      await runStep('activating', async () => {
        previousBackup = this.activateStaging(staging, reinstall)
      })

      const finalized: OpenMontageInstallStateFile = {
        ...state,
        status: 'completed',
        stage: 'completed',
        completedStages: [...OPENMONTAGE_INSTALL_STEPS],
        pythonVersion: python ?? this.readVersionFromEngine('python'),
        nodeVersion: this.readVersionFromEngine('node'),
        updatedAt: isoNow(),
        finishedAt: isoNow(),
        error: null,
        warnings: [...warnings],
        previousEngineBackup: previousBackup,
      }
      this.persistState(this.directories.installState, finalized)
      this.update({
        jobId,
        status: 'completed',
        stage: 'completed',
        completedStages: [...OPENMONTAGE_INSTALL_STEPS],
        progress: 100,
        message: 'OpenMontage 引擎安装并校验完成',
        error: null,
        warnings: [...warnings],
        finishedAt: finalized.finishedAt,
      })
    } catch (cause) {
      const cancelled = cause instanceof InstallCancelledError || signal.aborted
      const status = cancelled ? 'cancelled' : 'failed'
      const now = isoNow()
      const error = cancelled ? { code: 'CANCELLED', message: '安装已取消，未完成内容已清理' } : toInstallError(cause)
      if (!cancelled) {
        this.persistState(staging.stateFile, {
          ...state,
          status: 'failed',
          stage: 'failed',
          completedStages: [...completed],
          updatedAt: now,
          finishedAt: now,
          error,
          warnings: [...warnings],
        })
      }
      rmSync(staging.root, { recursive: true, force: true })
      this.update({
        jobId,
        status,
        stage: status,
        completedStages: [...completed],
        progress: cancelled ? this.progressFor(completed) : Math.min(this.status?.progress ?? 0, 99),
        message: error.message,
        error,
        warnings: [...warnings],
        finishedAt: now,
      })
    } finally {
      this.controller = null
    }
  }

  private stagingPaths() {
    return {
      root: this.stagingDir,
      stateFile: join(this.stagingDir, 'install-state.json'),
      repo: join(this.stagingDir, 'repo'),
      venv: join(this.stagingDir, 'venv'),
      node: join(this.stagingDir, 'node'),
      downloads: join(this.stagingDir, '.downloads'),
    }
  }

  private isStageReusable(step: OpenMontageInstallStep, staging: ReturnType<OpenMontageInstaller['stagingPaths']>): boolean {
    switch (step) {
      case 'fetching-repo':
        return this.repoHead(staging.repo) === this.commit.toLowerCase() && this.gitOrigin(staging.repo) === this.repoUrl()
      case 'installing-node':
        return this.probeStagedNodeVersion(staging) === `v${this.expectedNodeVersion()}`
      case 'creating-venv':
        return matchesMajorMinor(this.probePythonVersionSync(staging.venv), this.expectedPythonVersion())
      case 'installing-python':
        return matchesMajorMinor(this.probePythonVersionSync(staging.venv), this.expectedPythonVersion()) && isFile(join(staging.repo, 'requirements.txt'))
      case 'installing-composer':
        return this.composerDependenciesPresent(staging)
      default:
        return false
    }
  }

  private hasUsableEngine(): boolean {
    if (!isDirectory(this.directories.engine)) return false
    if (this.repoHead(this.directories.repo) !== this.commit.toLowerCase()) return false
    if (!matchesMajorMinor(this.probePythonVersionSync(this.directories.venv), this.expectedPythonVersion())) return false
    const nodeBinary = this.findEngineNode(this.directories.node)
    if (!nodeBinary) return false
    const nodeVersion = this.nodeVersionAt(nodeBinary)
    if (nodeVersion !== `v${this.expectedNodeVersion()}`) return false
    return this.composerDependenciesPresent({ repo: this.directories.repo })
  }

  private readVersionFromEngine(kind: 'python' | 'node'): string | null {
    if (kind === 'python') return this.probePythonVersionSync(this.directories.venv)
    const node = this.findEngineNode(this.directories.node)
    return node ? this.nodeVersionAt(node)?.replace(/^v/, '') ?? null : null
  }

  private findEngineNode(nodeDir: string): string | null {
    const candidates: string[] = []
    if (this.platform === 'win32') {
      candidates.push(join(nodeDir, 'node.exe'))
      for (const entry of this.safeReaddir(nodeDir)) candidates.push(join(nodeDir, entry, 'node.exe'))
    } else {
      candidates.push(join(nodeDir, 'bin', 'node'), join(nodeDir, 'node'))
      for (const entry of this.safeReaddir(nodeDir)) {
        candidates.push(join(nodeDir, entry, 'bin', 'node'), join(nodeDir, entry, 'node'))
      }
    }
    return candidates.find(isFile) ?? null
  }

  private safeReaddir(dir: string): string[] {
    try { return readdirSync(dir) } catch { return [] }
  }

  private repoHead(repoDir: string): string | null {
    const dotGit = join(repoDir, '.git')
    let gitDir = dotGit
    try {
      if (statSync(dotGit).isFile()) {
        const pointer = readFileSync(dotGit, 'utf8').trim()
        const match = /^gitdir:\s*(.+)$/i.exec(pointer)
        if (!match) return null
        gitDir = resolve(repoDir, match[1].trim())
      }
      const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim()
      if (/^[0-9a-f]{40}$/i.test(head)) return head.toLowerCase()
      const ref = /^ref:\s*(\S+)$/i.exec(head)?.[1]
      if (!ref) return null
      try {
        const value = readFileSync(join(gitDir, ...ref.split('/')), 'utf8').trim()
        if (/^[0-9a-f]{40}$/i.test(value)) return value.toLowerCase()
      } catch { /* try packed refs */ }
      const packed = readFileSync(join(gitDir, 'packed-refs'), 'utf8')
      for (const line of packed.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('^')) continue
        const [sha, name] = trimmed.split(/\s+/)
        if (name === ref && /^[0-9a-f]{40}$/i.test(sha ?? '')) return sha.toLowerCase()
      }
    } catch {
      return null
    }
    return null
  }

  private gitOrigin(repoDir: string): string | null {
    try {
      const text = readFileSync(join(repoDir, '.git', 'config'), 'utf8')
      const sectionMatch = /\[remote "origin"\]([\s\S]*?)(?:\n\[|$)/.exec(text)
      if (!sectionMatch) return null
      const urlMatch = /^\s*url\s*=\s*(.+)$/mi.exec(sectionMatch[1])
      return urlMatch ? urlMatch[1].trim() : null
    } catch {
      return null
    }
  }

  private async fetchRepo(staging: ReturnType<OpenMontageInstaller['stagingPaths']>, signal: AbortSignal): Promise<void> {
    if (isDirectory(staging.repo)) rmSync(staging.repo, { recursive: true, force: true })
    const git = this.options.gitPath ?? 'git'
    const timeoutMs = this.options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    const env = this.baseEnv()
    const runGit = async (args: string[], cwd: string, label: string) => {
      const outcome = await runCommand(git, args, { cwd, env, signal, timeoutMs })
      if (!outcome.ok) {
        if (outcome.status === 'cancelled') throw new InstallCancelledError()
        throw new OpenMontageInstallFailure('REPO_FETCH_FAILED', `${label}失败（${outcome.status}）：${outcome.message}`)
      }
      if (outcome.code !== 0) {
        throw new OpenMontageInstallFailure('REPO_FETCH_FAILED', `${label}失败（退出码 ${outcome.code}）：${tailOutput(`${outcome.stdout}\n${outcome.stderr}`)}`)
      }
      return outcome.stdout.trim()
    }
    mkdirSync(staging.root, { recursive: true })
    await runGit(['init', staging.repo], staging.root, '初始化引擎仓库')
    await runGit(['remote', 'add', 'origin', this.repoUrl()], staging.repo, '配置仓库来源')
    await runGit(['fetch', '--depth', '1', 'origin', this.commit], staging.repo, `获取固定 commit ${this.commit}`)
    const fetched = (await runGit(['rev-parse', 'FETCH_HEAD'], staging.repo, '读取 FETCH_HEAD')).trim().toLowerCase()
    if (fetched !== this.commit.toLowerCase()) {
      throw new OpenMontageInstallFailure('COMMIT_MISMATCH', `获取的 commit 不匹配：需要 ${this.commit}，实际 ${fetched}`)
    }
    await runGit(['checkout', '--detach', this.commit], staging.repo, '检出固定 commit')
    const head = (await runGit(['rev-parse', 'HEAD'], staging.repo, '校验仓库 HEAD')).trim().toLowerCase()
    if (head !== this.commit.toLowerCase()) {
      throw new OpenMontageInstallFailure('COMMIT_MISMATCH', `检出后的 HEAD 不匹配：需要 ${this.commit}，实际 ${head}`)
    }
  }

  private async installNode(staging: ReturnType<OpenMontageInstaller['stagingPaths']>, signal: AbortSignal): Promise<void> {
    const distribution = this.nodeDistribution()
    if (!/^[0-9a-f]{64}$/i.test(distribution.sha256)) {
      throw new OpenMontageInstallFailure('INVALID_CHECKSUM', 'Node 发行包缺少有效的 SHA-256 校验值')
    }
    mkdirSync(staging.downloads, { recursive: true })
    const archivePath = join(staging.downloads, distribution.archiveName)
    const partPath = `${archivePath}.part`
    rmSync(partPath, { force: true })
    let response: Response
    const controller = new AbortController()
    const timeoutMs = this.options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      response = await fetch(distribution.url, { signal: controller.signal, redirect: 'follow' })
    } catch (cause) {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (signal.aborted) throw new InstallCancelledError()
      throw new OpenMontageInstallFailure('NODE_DOWNLOAD_FAILED', `下载 Node 发行包失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }
    try {
      if (!response.ok || !response.body) {
        throw new OpenMontageInstallFailure('NODE_DOWNLOAD_FAILED', `下载 Node 发行包失败：HTTP ${response.status}`)
      }
      const hash = createHash('sha256')
      let received = 0
      const handle = await fsPromises.open(partPath, 'w')
      try {
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          received += value.byteLength
          if (received > MAX_DOWNLOAD_BYTES) {
            throw new OpenMontageInstallFailure('NODE_ARCHIVE_TOO_LARGE', 'Node 发行包超过大小限制')
          }
          hash.update(value)
          await handle.write(value)
        }
      } finally {
        await handle.close()
      }
      const actual = hash.digest('hex').toLowerCase()
      if (actual !== distribution.sha256.toLowerCase()) {
        throw new OpenMontageInstallFailure('CHECKSUM_MISMATCH', `Node 发行包 SHA-256 校验失败：期望 ${distribution.sha256}，实际 ${actual}`)
      }
      renameSync(partPath, archivePath)
    } catch (cause) {
      rmSync(partPath, { force: true })
      if (cause instanceof OpenMontageInstallFailure) throw cause
      if (signal.aborted) throw new InstallCancelledError()
      throw new OpenMontageInstallFailure('NODE_DOWNLOAD_FAILED', `下载 Node 发行包失败：${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }

    if (isDirectory(staging.node)) rmSync(staging.node, { recursive: true, force: true })
    mkdirSync(staging.node, { recursive: true })
    if (/\.zip$/i.test(archivePath)) {
      try {
        extractZipSafely(archivePath, staging.node, {
          maxEntries: 20_000,
          maxEntryBytes: 128 * 1024 * 1024,
          maxTotalBytes: 512 * 1024 * 1024,
          maxCompressionRatio: 250,
          maxArchiveBytes: 300 * 1024 * 1024,
        })
      } catch (cause) {
        throw new OpenMontageInstallFailure('NODE_EXTRACT_FAILED', `安全解压 Node 发行包失败：${redactSensitiveText(cause instanceof Error ? cause.message : String(cause))}`)
      }
    } else {
      const tar = this.resolveTar()
      if (!tar) throw new OpenMontageInstallFailure('TAR_MISSING', '未找到 tar 解压工具，无法解包隔离 Node')
      const tarArgs = distribution.archiveName.endsWith('.tar.xz')
        ? ['-xJf', archivePath, '-C', staging.node]
        : ['-xzf', archivePath, '-C', staging.node]
      const outcome = await runCommand(tar, tarArgs, {
        env: this.baseEnv(),
        signal,
        timeoutMs: this.options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
      })
      if (!outcome.ok) {
        if (outcome.status === 'cancelled') throw new InstallCancelledError()
        throw new OpenMontageInstallFailure('NODE_EXTRACT_FAILED', `解压 Node 发行包失败（${outcome.status}）：${redactBridgeText(outcome.message)}`)
      }
      if (outcome.code !== 0) {
        throw new OpenMontageInstallFailure('NODE_EXTRACT_FAILED', `解压 Node 发行包失败（退出码 ${outcome.code}）：${redactBridgeText(tailOutput(`${outcome.stdout}\n${outcome.stderr}`))}`)
      }
    }
    const nodeRoot = join(staging.node, distribution.rootDir)
    const nodeBinary = resolveNodeBinary(nodeRoot, this.platform)
    if (!isFile(nodeBinary)) {
      throw new OpenMontageInstallFailure('NODE_EXTRACT_FAILED', `解压后未找到预期的 Node 可执行文件：${distribution.rootDir}`)
    }
    const actualVersion = this.nodeVersionAt(nodeBinary)
    const expected = `v${this.expectedNodeVersion()}`
    if (actualVersion !== expected) {
      throw new OpenMontageInstallFailure('VERSION_CONFLICT', `隔离 Node 版本不兼容：需要 ${expected}，实际 ${actualVersion ?? '未知'}`)
    }
  }

  private resolveTar(): string | null {
    if (this.options.tarPath) return this.options.tarPath
    if (this.platform === 'win32') {
      const systemTar = join(this.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      if (isFile(systemTar)) return systemTar
    }
    return resolveOnPath('tar', this.env, this.platform)
  }

  private probeStagedNodeVersion(staging: ReturnType<OpenMontageInstaller['stagingPaths']>): string | null {
    try {
      const dist = this.nodeDistribution()
      const binary = resolveNodeBinary(join(staging.node, dist.rootDir), this.platform)
      return isFile(binary) ? this.nodeVersionAt(binary) : null
    } catch {
      return null
    }
  }

  private nodeVersionAt(binary: string): string | null {
    try {
      const out = requireChildExecFile(binary, ['-v'], this.baseEnv(), this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)
      const version = parseNodeVersion(out)
      return version ? `v${version}` : null
    } catch {
      return null
    }
  }

  private probePythonVersionSync(venvDir: string): string | null {
    const python = resolveVenvPython(venvDir, this.platform)
    if (!isFile(python)) return null
    try {
      const out = requireChildExecFile(python, ['--version'], this.baseEnv(), this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)
      return parsePythonVersion(out)
    } catch {
      return null
    }
  }

  private async runPythonSteps(
    staging: ReturnType<OpenMontageInstaller['stagingPaths']>,
    signal: AbortSignal,
    runStep: (step: OpenMontageInstallStep, action: () => Promise<void>) => Promise<void>,
    warnings: string[],
  ): Promise<string | null> {
    let pythonVersion: string | null = null
    await runStep('creating-venv', async () => {
      pythonVersion = await this.createVenv(staging, signal)
    })
    if (!pythonVersion) pythonVersion = this.probePythonVersionSync(staging.venv)
    await runStep('installing-python', async () => {
      await this.installPythonDeps(staging, signal, warnings)
    })
    return pythonVersion
  }

  private async createVenv(staging: ReturnType<OpenMontageInstaller['stagingPaths']>, signal: AbortSignal): Promise<string> {
    if (isDirectory(staging.venv)) rmSync(staging.venv, { recursive: true, force: true })
    const expected = this.expectedPythonVersion()
    const timeoutMs = this.options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    const env = this.baseEnv()
    type Creator = { command: string; args: string[]; label: string; optional?: boolean }
    const creators: Creator[] = []
    if (this.options.venvCreator) {
      creators.push({ ...this.options.venvCreator, label: '自定义 venv 创建器' })
    } else {
      const uv = this.options.uvPath ?? resolveOnPath('uv', this.env, this.platform)
      if (uv) creators.push({ command: uv, args: ['venv', '--python', expected], label: `uv venv --python ${expected}` })
      if (this.platform === 'win32') {
        const py = resolveOnPath('py', this.env, this.platform)
        if (py) creators.push({ command: py, args: [`-${expected}`, '-m', 'venv'], label: `py -${expected} -m venv` })
      }
      const direct = resolveOnPath(`python${expected}`, this.env, this.platform)
      if (direct) creators.push({ command: direct, args: ['-m', 'venv'], label: `python${expected} -m venv` })
    }
    if (creators.length === 0) {
      throw new OpenMontageInstallFailure('PYTHON_BOOTSTRAP_MISSING', `未找到可创建 Python ${expected} 隔离环境的工具；请安装 uv 或 Python ${expected}，不会修改系统全局环境`)
    }
    const failures: string[] = []
    for (const creator of creators) {
      if (signal.aborted) throw new InstallCancelledError()
      if (isDirectory(staging.venv)) rmSync(staging.venv, { recursive: true, force: true })
      const outcome = await runCommand(creator.command, [...creator.args, staging.venv], {
        env,
        signal,
        timeoutMs,
      })
      if (!outcome.ok) {
        if (outcome.status === 'cancelled') throw new InstallCancelledError()
        failures.push(`${creator.label}：${outcome.message}`)
        continue
      }
      if (outcome.code !== 0) {
        failures.push(`${creator.label}：退出码 ${outcome.code} ${tailOutput(`${outcome.stdout}\n${outcome.stderr}`, 300)}`.trim())
        continue
      }
      const python = resolveVenvPython(staging.venv, this.platform)
      if (!isFile(python)) {
        failures.push(`${creator.label}：未生成 ${python}`)
        continue
      }
      const ensurePip = await runCommand(python, ['-m', 'pip', '--version'], { env, signal, timeoutMs: 60_000 })
      if (!ensurePip.ok && ensurePip.status === 'cancelled') throw new InstallCancelledError()
      if (!ensurePip.ok || ensurePip.code !== 0) {
        const pipBootstrap = await runCommand(python, ['-m', 'ensurepip', '--upgrade'], { env, signal, timeoutMs })
        if (!pipBootstrap.ok && pipBootstrap.status === 'cancelled') throw new InstallCancelledError()
        if (!pipBootstrap.ok || pipBootstrap.code !== 0) {
          failures.push(`${creator.label}：无法初始化 pip`)
          continue
        }
      }
      const versionOutcome = await runCommand(python, ['--version'], { env, signal, timeoutMs: this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS })
      if (!versionOutcome.ok) {
        if (versionOutcome.status === 'cancelled') throw new InstallCancelledError()
        failures.push(`${creator.label}：${versionOutcome.message}`)
        continue
      }
      const version = parsePythonVersion(`${versionOutcome.stdout}\n${versionOutcome.stderr}`)
      if (!matchesMajorMinor(version, expected)) {
        failures.push(`${creator.label}：版本不兼容（需要 ${expected}.x，实际 ${version ?? '未知'}）`)
        continue
      }
      return version!
    }
    throw new OpenMontageInstallFailure('PYTHON_BOOTSTRAP_FAILED', `创建隔离 Python ${expected} 虚拟环境失败：${failures.join('；')}`)
  }

  private async installPythonDeps(
    staging: ReturnType<OpenMontageInstaller['stagingPaths']>,
    signal: AbortSignal,
    warnings: string[],
  ): Promise<void> {
    const python = resolveVenvPython(staging.venv, this.platform)
    if (!isFile(python)) {
      throw new OpenMontageInstallFailure('VENV_MISSING', '隔离 Python 虚拟环境不存在，无法安装依赖')
    }
    const requirements = join(staging.repo, 'requirements.txt')
    if (!isFile(requirements)) {
      throw new OpenMontageInstallFailure('REQUIREMENTS_MISSING', '引擎仓库缺少 requirements.txt')
    }
    const timeoutMs = this.options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    const env = { ...this.baseEnv(), PIP_DISABLE_PIP_VERSION_CHECK: '1' }
    const runPip = async (args: string[], label: string, fatal: boolean) => {
      const outcome = await runCommand(python, ['-m', 'pip', ...args], {
        cwd: staging.repo,
        env,
        signal,
        timeoutMs,
      })
      if (!outcome.ok) {
        if (outcome.status === 'cancelled') throw new InstallCancelledError()
        if (fatal) throw new OpenMontageInstallFailure('PIP_FAILED', `${label}失败（${outcome.status}）：${outcome.message}`)
        warnings.push(`${label}失败：${outcome.message}`)
        return
      }
      if (outcome.code !== 0) {
        const detail = tailOutput(`${outcome.stdout}\n${outcome.stderr}`)
        if (fatal) throw new OpenMontageInstallFailure('PIP_FAILED', `${label}失败（退出码 ${outcome.code}）：${detail}`)
        warnings.push(`${label}失败（退出码 ${outcome.code}）：${detail}`)
      }
    }
    const pipSpec = this.options.pipUpgradeSpec === undefined ? 'pip>=26.2.2' : this.options.pipUpgradeSpec
    if (pipSpec) await runPip(['install', '--disable-pip-version-check', pipSpec], '升级 pip', false)
    await runPip(['install', '--disable-pip-version-check', '-r', 'requirements.txt'], '安装 Python 依赖', true)
    await runPip(['check'], 'Python 依赖一致性检查', true)
  }

  private async installComposer(staging: ReturnType<OpenMontageInstaller['stagingPaths']>, signal: AbortSignal): Promise<void> {
    const dist = this.nodeDistribution()
    const nodeRoot = join(staging.node, dist.rootDir)
    const nodeBinary = resolveNodeBinary(nodeRoot, this.platform)
    const npmCli = resolveNpmCli(nodeRoot, this.platform)
    if (!isFile(nodeBinary) || !isFile(npmCli)) {
      throw new OpenMontageInstallFailure('NODE_RUNTIME_MISSING', '隔离 Node 或 npm 不存在，无法安装合成器依赖')
    }
    const composerDir = join(staging.repo, 'remotion-composer')
    if (!isFile(join(composerDir, 'package.json'))) {
      throw new OpenMontageInstallFailure('COMPOSER_MISSING', '引擎仓库缺少 remotion-composer/package.json')
    }
    const nodeDir = this.platform === 'win32' ? nodeRoot : join(nodeRoot, 'bin')
    const pathKeys = ['PATH', 'Path'].filter((key) => key in this.env)
    if (pathKeys.length === 0) pathKeys.push('PATH')
    const env: NodeJS.ProcessEnv = {
      ...this.baseEnv(),
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
    }
    for (const key of pathKeys) {
      env[key] = `${nodeDir}${delimiter}${this.env[key] ?? ''}`
    }
    const hasLock = isFile(join(composerDir, 'package-lock.json'))
    const args = hasLock
      ? ['ci', '--no-audit', '--no-fund', '--update-notifier=false']
      : ['install', '--no-audit', '--no-fund', '--no-package-lock', '--update-notifier=false']
    const outcome = await runCommand(nodeBinary, [npmCli, ...args], {
      cwd: composerDir,
      env,
      signal,
      timeoutMs: this.options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
    })
    if (!outcome.ok) {
      if (outcome.status === 'cancelled') throw new InstallCancelledError()
      throw new OpenMontageInstallFailure('NPM_FAILED', `安装合成器依赖失败（${outcome.status}）：${outcome.message}`)
    }
    if (outcome.code !== 0) {
      throw new OpenMontageInstallFailure('NPM_FAILED', `安装合成器依赖失败（退出码 ${outcome.code}）：${tailOutput(`${outcome.stdout}\n${outcome.stderr}`)}`)
    }
  }

  private composerDependenciesPresent(staging: { repo: string }): boolean {
    const composerDir = join(staging.repo, 'remotion-composer')
    const packagePath = join(composerDir, 'package.json')
    if (!isFile(packagePath)) return false
    try {
      const pkg = JSON.parse(readFileSync(packagePath, 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      const deps = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })
      if (deps.length === 0) return true
      const nodeModules = join(composerDir, 'node_modules')
      if (!isDirectory(nodeModules)) return false
      return deps.every((dep) => {
        const depParts = dep.split('/')
        const depDir = join(nodeModules, ...depParts)
        return isFile(join(depDir, 'package.json')) || isDirectory(depDir)
      })
    } catch {
      return false
    }
  }

  private async validateStaging(
    staging: ReturnType<OpenMontageInstaller['stagingPaths']>,
    signal: AbortSignal,
  ): Promise<{ pythonVersion: string; nodeVersion: string }> {
    if (signal.aborted) throw new InstallCancelledError()
    const head = this.repoHead(staging.repo)
    if (head !== this.commit.toLowerCase()) {
      throw new OpenMontageInstallFailure('COMMIT_MISMATCH', `校验失败：仓库 HEAD 不匹配（需要 ${this.commit}，实际 ${head ?? '未知'}）`)
    }
    if (this.gitOrigin(staging.repo) !== this.repoUrl()) {
      throw new OpenMontageInstallFailure('REPO_SOURCE_MISMATCH', '校验失败：仓库来源与配置不一致')
    }
    const dist = this.nodeDistribution()
    const nodeRoot = join(staging.node, dist.rootDir)
    const nodeBinary = resolveNodeBinary(nodeRoot, this.platform)
    if (!isFile(nodeBinary)) throw new OpenMontageInstallFailure('NODE_RUNTIME_MISSING', '校验失败：隔离 Node 不存在')
    const nodeExpected = `v${this.expectedNodeVersion()}`
    const nodeActual = this.nodeVersionAt(nodeBinary)
    if (nodeActual !== nodeExpected) {
      throw new OpenMontageInstallFailure('VERSION_CONFLICT', `隔离 Node 版本不兼容：需要 ${nodeExpected}，实际 ${nodeActual ?? '未知'}`)
    }
    const python = resolveVenvPython(staging.venv, this.platform)
    if (!isFile(python)) throw new OpenMontageInstallFailure('VENV_MISSING', '校验失败：隔离 Python 不存在')
    const expectedPython = this.expectedPythonVersion()
    const pythonOutcome = await runCommand(python, ['--version'], {
      env: this.baseEnv(),
      signal,
      timeoutMs: this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    })
    if (!pythonOutcome.ok) {
      if (pythonOutcome.status === 'cancelled') throw new InstallCancelledError()
      throw new OpenMontageInstallFailure('PYTHON_PROBE_FAILED', `校验隔离 Python 失败：${pythonOutcome.message}`)
    }
    const pythonVersion = parsePythonVersion(`${pythonOutcome.stdout}\n${pythonOutcome.stderr}`)
    if (!matchesMajorMinor(pythonVersion, expectedPython)) {
      throw new OpenMontageInstallFailure('VERSION_CONFLICT', `隔离 Python 版本不兼容：需要 ${expectedPython}.x，实际 ${pythonVersion ?? '未知'}`)
    }
    const pipCheck = await runCommand(python, ['-m', 'pip', 'check'], { env: this.baseEnv(), signal, timeoutMs: 60_000 })
    if (!pipCheck.ok) {
      if (pipCheck.status === 'cancelled') throw new InstallCancelledError()
      throw new OpenMontageInstallFailure('PIP_CHECK_FAILED', `Python 依赖检查失败：${pipCheck.message}`)
    }
    if (pipCheck.code !== 0) {
      throw new OpenMontageInstallFailure('PIP_CHECK_FAILED', `Python 依赖检查失败：${tailOutput(`${pipCheck.stdout}\n${pipCheck.stderr}`)}`)
    }
    if (!this.composerDependenciesPresent(staging)) {
      throw new OpenMontageInstallFailure('COMPOSER_DEPS_MISSING', '校验失败：合成器依赖不完整')
    }
    this.validateRepoVersionHints(staging.repo, expectedPython, this.expectedNodeVersion())
    return { pythonVersion: pythonVersion!, nodeVersion: nodeExpected.replace(/^v/, '') }
  }

  private validateRepoVersionHints(repoDir: string, expectedPython: string, expectedNode: string): void {
    try {
      const pythonHint = readFileSync(join(repoDir, '.python-version'), 'utf8').trim()
      if (pythonHint && matchesMajorMinor(pythonHint, expectedPython) === false) {
        throw new OpenMontageInstallFailure('SOURCE_VERSION_MISMATCH', `仓库 .python-version=${pythonHint} 与期望 Python ${expectedPython}.x 不一致`)
      }
    } catch (cause) {
      if (cause instanceof OpenMontageInstallFailure) throw cause
    }
    try {
      const nodeHint = readFileSync(join(repoDir, '.node-version'), 'utf8').trim()
      if (nodeHint && nodeHint !== expectedNode) {
        const major = Number(nodeHint.split('.')[0])
        if (major !== (this.options.expectedNodeMajor ?? OPENMONTAGE_NODE_MAJOR)) {
          throw new OpenMontageInstallFailure('SOURCE_VERSION_MISMATCH', `仓库 .node-version=${nodeHint} 与期望 Node ${expectedNode} 不兼容`)
        }
      }
    } catch (cause) {
      if (cause instanceof OpenMontageInstallFailure) throw cause
    }
  }

  private activateStaging(staging: ReturnType<OpenMontageInstaller['stagingPaths']>, reinstall: boolean): string | null {
    let backupName: string | null = null
    if (existsSync(this.directories.engine)) {
      if (!reinstall && this.hasUsableEngine()) {
        throw new OpenMontageInstallFailure('ENGINE_IN_USE', '已有可用引擎，拒绝覆盖')
      }
      mkdirSync(this.backupsDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '')
      backupName = `${this.commit}-${stamp}-${randomUUID().slice(0, 8)}`
      renameSync(this.directories.engine, join(this.backupsDir, backupName))
    }
    try {
      renameSync(staging.root, this.directories.engine)
    } catch (cause) {
      if (backupName) {
        try { renameSync(join(this.backupsDir, backupName), this.directories.engine) } catch { /* keep backup */ }
      }
      throw new OpenMontageInstallFailure('ACTIVATION_FAILED', `激活引擎失败：${cause instanceof Error ? cause.message : String(cause)}`)
    }
    return backupName
  }
}

function requireChildExecFile(command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): string {
  const result = spawnSync(command, args, {
    env,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    timeout: timeoutMs,
  })
  if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr || `退出码 ${result.status}`)
  return `${result.stdout}\n${result.stderr}`
}
