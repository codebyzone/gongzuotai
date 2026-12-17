import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { buildBridgeEnv, redactBridgeText } from './BridgeClient'
import type { EngineManager } from './EngineManager'
import { AGENT_SECURITY_BOUNDARY, collectSecretEnvValues, redactSensitiveText } from './OpenMontageSecurity'
import { terminateProcessTree } from './ProcessTree'

const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const RESERVED_WINDOWS_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const PROJECT_MARKER_FILE = 'project.json'
const PROJECT_CONTEXT_FILE = 'project_context.json'
const PROJECT_LAYOUT_DIRS = [
  'artifacts',
  'assets/images',
  'assets/video',
  'assets/audio',
  'assets/music',
  'renders',
] as const
const INIT_MARKER = '__PAIPIANGE_PROJECT_INIT__'
const INIT_TIMEOUT_MS = 20_000
const INIT_STDOUT_LIMIT = 64 * 1024
const INIT_STDERR_LIMIT = 16 * 1024
const WORKSPACE_VERSION = '1.0'

const INIT_SCRIPT = [
  'import json, re, sys',
  'from pathlib import Path',
  'from lib.checkpoint import init_project',
  'marker = "' + INIT_MARKER + '"',
  'payload = json.loads(sys.argv[1])',
  'project_id = payload.get("projectId")',
  'title = payload.get("title")',
  'pipeline = payload.get("pipeline")',
  'root_raw = payload.get("projectsRoot")',
  'if not isinstance(project_id, str) or not re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", project_id) or project_id.endswith("."):',
  '    raise SystemExit("invalid project id")',
  'if not isinstance(title, str) or not isinstance(pipeline, str) or not isinstance(root_raw, str) or not root_raw:',
  '    raise SystemExit("invalid init payload")',
  'root = Path(root_raw)',
  'root.mkdir(parents=True, exist_ok=True)',
  'project_dir = root / project_id',
  'existed = project_dir.exists()',
  'out = init_project(project_id, title=title, pipeline_type=pipeline, pipeline_dir=root)',
  'print(marker + json.dumps({"projectDir": str(out), "existed": existed}, ensure_ascii=False))',
].join('\n')

type JsonObject = Record<string, unknown>

export type ProjectWorkspaceErrorCode =
  | 'PROJECT_ID_INVALID'
  | 'WORKSPACE_UNAVAILABLE'
  | 'WORKSPACE_PATH_UNSAFE'
  | 'WORKSPACE_CORRUPT_BACKUP_FAILED'
  | 'WORKSPACE_INIT_FAILED'
  | 'WORKSPACE_MARKER_INVALID'
  | 'WORKSPACE_CONTEXT_INVALID'

export class ProjectWorkspaceError extends Error {
  constructor(
    readonly code: ProjectWorkspaceErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'ProjectWorkspaceError'
  }
}

export interface ProjectWorkspaceProjectInput {
  id: string
  title: string
  pipeline: string
  engineCommit: string
  manifestHash?: string
  manifestVersion?: string | null
  revision?: number
  settings?: Record<string, unknown>
}

export interface UpstreamProjectInitRequest {
  projectId: string
  title: string
  pipeline: string
  projectsRoot: string
}

export interface UpstreamProjectInitResult {
  projectDir: string
  existed: boolean
}

export interface ProjectInitializer {
  initialize(input: UpstreamProjectInitRequest): Promise<UpstreamProjectInitResult>
}

export interface ProjectWorkspaceOptions {
  engine?: EngineManager
  repoDir?: string
  projectsRoot?: string
  pythonPath?: string
  initializer?: ProjectInitializer
  timeoutMs?: number
  now?: () => Date
  env?: NodeJS.ProcessEnv
}

export interface ProjectWorkspaceContext {
  version: string
  project_id: string
  pipeline: string
  engine_commit: string
  manifest_hash: string | null
  manifest_version: string | null
  project_revision: number | null
  title: string
  language: string | null
  target_duration_seconds: number | null
  aspect_ratio: string | null
  fps: number | null
  brief: {
    title: string
    topic: string
    user_brief: string
  }
  source_asset_ids: string[]
  provider_preferences: Record<string, string>
  budget: JsonObject | null
  security_boundary: string
  updated_at: string
}

export interface ProjectWorkspaceResult {
  projectId: string
  projectDir: string
  marker: JsonObject
  context: ProjectWorkspaceContext
  existed: boolean
  created: boolean
  rebuilt: boolean
  corruptMarkerBackup: string | null
}

export interface ProjectWorkspaceSnapshot {
  projectDir: string
  marker: JsonObject
  context: ProjectWorkspaceContext
}

export class UpstreamPythonProjectInitializer implements ProjectInitializer {
  constructor(private readonly options: {
    pythonPath: string
    repoDir: string
    projectsRoot: string
    timeoutMs?: number
    env?: NodeJS.ProcessEnv
  }) {}

  initialize(input: UpstreamProjectInitRequest): Promise<UpstreamProjectInitResult> {
    const timeoutMs = this.options.timeoutMs ?? INIT_TIMEOUT_MS
    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false
      let stdout = ''
      let stderr = ''
      let timer: NodeJS.Timeout | undefined
      const finish = (error: Error | null, result?: UpstreamProjectInitResult) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (error) rejectPromise(error)
        else resolvePromise(result!)
      }
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(this.options.pythonPath, ['-c', INIT_SCRIPT, JSON.stringify(input)], {
          cwd: this.options.repoDir,
          env: buildBridgeEnv(this.options.env ?? process.env, {
            PYTHONPATH: this.options.repoDir,
            OPENMONTAGE_PROJECTS_DIR: input.projectsRoot,
          }),
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (cause) {
        finish(new ProjectWorkspaceError(
          'WORKSPACE_INIT_FAILED',
          `无法启动上游项目初始化：${redactWorkspacePaths(errorMessage(cause), [this.options.repoDir, input.projectsRoot])}`,
          true,
        ))
        return
      }
      const append = (current: string, chunk: Buffer, limit: number) => {
        if (current.length >= limit) return current
        return current + chunk.toString('utf8').slice(0, limit - current.length)
      }
      child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk, INIT_STDOUT_LIMIT) })
      child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk, INIT_STDERR_LIMIT) })
      timer = setTimeout(() => {
        void terminateProcessTree(child, { graceMs: 1000, forceWaitMs: 500 }).catch(() => { /* best-effort */ })
        finish(new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', `上游项目初始化超时（>${timeoutMs}ms）`, true))
      }, timeoutMs)
      child.on('error', (cause) => {
        finish(new ProjectWorkspaceError(
          'WORKSPACE_INIT_FAILED',
          `上游项目初始化进程启动失败：${redactWorkspacePaths(errorMessage(cause), [this.options.repoDir, input.projectsRoot])}`,
          true,
        ))
      })
      child.on('close', (code) => {
        if (settled) return
        if (code !== 0) {
          const detail = redactWorkspacePaths((stderr || stdout).trim(), [this.options.repoDir, input.projectsRoot]).slice(0, 500)
          finish(new ProjectWorkspaceError(
            'WORKSPACE_INIT_FAILED',
            `上游项目初始化失败（退出码 ${code ?? 'null'}）${detail ? `：${detail}` : ''}`,
            true,
          ))
          return
        }
        try {
          const markerIndex = stdout.lastIndexOf(INIT_MARKER)
          if (markerIndex === -1) throw new Error('未找到初始化结果标记')
          const raw = stdout.slice(markerIndex + INIT_MARKER.length).split(/\r?\n/)[0]
          const parsed = JSON.parse(raw) as unknown
          if (!isPlainObject(parsed) || typeof parsed.projectDir !== 'string') {
            throw new Error('初始化结果结构无效')
          }
          const expectedDir = resolve(input.projectsRoot, input.projectId)
          const actualDir = resolve(parsed.projectDir)
          if (actualDir !== expectedDir) throw new Error('初始化结果项目目录不一致')
          finish(null, {
            projectDir: actualDir,
            existed: parsed.existed === true,
          })
        } catch (cause) {
          finish(new ProjectWorkspaceError(
            'WORKSPACE_INIT_FAILED',
            `上游项目初始化结果无效：${redactWorkspacePaths(errorMessage(cause), [this.options.repoDir, input.projectsRoot])}`,
            true,
          ))
        }
      })
    })
  }
}

export class ProjectWorkspaceService {
  private readonly engine?: EngineManager
  private readonly explicitRepoDir: string | null
  private readonly repoDir: string | null
  private readonly explicitProjectsRoot: string | null
  private readonly explicitPythonPath: string | null
  private readonly explicitInitializer: ProjectInitializer | null
  private readonly timeoutMs: number
  private readonly now: () => Date
  private readonly env: NodeJS.ProcessEnv | undefined
  private readonly initializerPromises = new Map<string, Promise<ProjectInitializer>>()

  constructor(options: ProjectWorkspaceOptions) {
    this.engine = options.engine
    const directories = options.engine?.getDirectories()
    this.explicitRepoDir = options.repoDir ? resolve(options.repoDir) : null
    this.repoDir = this.explicitRepoDir ?? directories?.repo ?? null
    this.explicitProjectsRoot = options.projectsRoot ? resolve(options.projectsRoot) : null
    this.explicitPythonPath = options.pythonPath ?? null
    this.explicitInitializer = options.initializer ?? null
    this.timeoutMs = options.timeoutMs ?? INIT_TIMEOUT_MS
    this.now = options.now ?? (() => new Date())
    this.env = options.env
    this.engineProjectsRoot = directories?.projects ?? null
  }

  private readonly engineProjectsRoot: string | null

  getRepoDir(engineCommit?: string): string | null {
    if (this.explicitRepoDir) return this.explicitRepoDir
    if (this.engine) return this.engine.getDirectories(engineCommit).repo
    return this.repoDir
  }

  getProjectsRoot(): string {
    const root = this.explicitProjectsRoot ?? this.engineProjectsRoot
    if (!root) {
      throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', '未配置 OpenMontage 项目目录（projects root 不可用）')
    }
    return root
  }

  getProjectDir(projectId: string): string {
    assertProjectId(projectId)
    const root = this.getProjectsRoot()
    const dir = resolve(root, projectId)
    if (!isPathInside(root, dir) || dir === root) {
      throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目目录必须位于 OpenMontage 项目根目录内')
    }
    return dir
  }

  async syncProject(project: ProjectWorkspaceProjectInput): Promise<ProjectWorkspaceResult> {
    assertProjectInput(project)
    const root = this.getProjectsRoot()
    try {
      mkdirSync(root, { recursive: true })
    } catch (cause) {
      throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', `无法创建项目根目录：${redactWorkspacePaths(errorMessage(cause), [root])}`)
    }
    const paths = this.resolveSafePaths(root, project.id)
    const nowIso = this.now().toISOString()
    const sawExisting = existsSync(paths.projectDir)
    let markerState = readMarkerState(paths.markerPath, project.id)
    let corruptMarkerBackup: string | null = null
    let rebuilt = false

    if (markerState.kind === 'corrupt') {
      corruptMarkerBackup = backupCorruptMarker(paths.markerPath, this.now())
      markerState = { kind: 'missing' }
      rebuilt = true
    }

    const dirsReady = markerState.kind === 'valid' && layoutDirectoriesReady(paths.projectDir)
    const needsInit = markerState.kind !== 'valid' || !dirsReady
    let currentMarker: JsonObject | null = markerState.kind === 'valid' ? markerState.marker : null
    let initializerExisted = sawExisting

    if (needsInit) {
      const repoDir = this.getRepoDir(project.engineCommit)
      const initializer = await this.resolveInitializer(root, repoDir, project.engineCommit)
      try {
        const initialized = await initializer.initialize({
          projectId: project.id,
          title: project.title,
          pipeline: project.pipeline,
          projectsRoot: root,
        })
        initializerExisted = initialized.existed
      } catch (cause) {
        if (cause instanceof ProjectWorkspaceError) throw cause
        throw new ProjectWorkspaceError(
          'WORKSPACE_INIT_FAILED',
          `上游项目初始化失败：${redactWorkspacePaths(errorMessage(cause), [root, repoDir])}`,
          true,
        )
      }
      const afterInit = readMarkerState(paths.markerPath, project.id)
      if (afterInit.kind !== 'valid') {
        throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', '上游项目初始化后未生成有效的 project.json', true)
      }
      if (!layoutDirectoriesReady(paths.projectDir)) {
        throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', '上游项目初始化后缺少标准项目目录', true)
      }
      currentMarker = afterInit.marker
      if (sawExisting) rebuilt = true
    }

    if (!currentMarker) {
      throw new ProjectWorkspaceError('WORKSPACE_MARKER_INVALID', '项目标记文件不可用')
    }
    const nextMarker = buildMarker(currentMarker, project, nowIso)
    writeJsonAtomic(paths.markerPath, nextMarker)
    const context = buildContext(project, nextMarker, nowIso)
    writeJsonAtomic(paths.contextPath, context)
    const result: ProjectWorkspaceResult = {
      projectId: project.id,
      projectDir: paths.projectDir,
      marker: nextMarker,
      context,
      existed: initializerExisted || sawExisting,
      created: !sawExisting,
      rebuilt,
      corruptMarkerBackup,
    }
    return result
  }

  async readProject(projectId: string): Promise<ProjectWorkspaceSnapshot> {
    assertProjectId(projectId)
    const root = this.getProjectsRoot()
    const paths = this.resolveSafePaths(root, projectId, { requireRoot: false })
    const markerState = readMarkerState(paths.markerPath, projectId)
    if (markerState.kind !== 'valid') {
      throw new ProjectWorkspaceError(
        'WORKSPACE_MARKER_INVALID',
        markerState.kind === 'missing' ? '项目标记文件不存在' : '项目标记文件无法解析或与项目不匹配',
      )
    }
    if (existsSync(paths.contextPath)) {
      const stat = lstatSync(paths.contextPath)
      if (stat.isSymbolicLink()) {
        throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目上下文文件不能是符号链接')
      }
    }
    let contextRaw: unknown
    try {
      contextRaw = JSON.parse(readFileSync(paths.contextPath, 'utf8'))
    } catch (cause) {
      throw new ProjectWorkspaceError('WORKSPACE_CONTEXT_INVALID', `项目上下文文件无法解析：${redactWorkspacePaths(errorMessage(cause), [root])}`)
    }
    if (!isPlainObject(contextRaw) || contextRaw.project_id !== projectId || contextRaw.version !== WORKSPACE_VERSION) {
      throw new ProjectWorkspaceError('WORKSPACE_CONTEXT_INVALID', '项目上下文文件结构无效或项目不匹配')
    }
    return {
      projectDir: paths.projectDir,
      marker: markerState.marker,
      context: contextRaw as unknown as ProjectWorkspaceContext,
    }
  }

  deleteProjectWorkspace(projectId: string): boolean {
    assertProjectId(projectId)
    const root = this.getProjectsRoot()
    const paths = this.resolveSafePaths(root, projectId, { requireRoot: false })
    if (!existsSync(paths.projectDir)) return false
    const stat = lstatSync(paths.projectDir)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '拒绝清理非标准项目目录')
    }
    const realRoot = realpathSync(root)
    const realDir = realpathSync(paths.projectDir)
    if (!isPathInside(realRoot, realDir) || realDir === realRoot) {
      throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '拒绝清理项目根目录之外的项目目录')
    }
    rmSync(paths.projectDir, { recursive: true, force: true })
    return true
  }

  discardNewProject(projectId: string): void {
    this.deleteProjectWorkspace(projectId)
  }

  private resolveSafePaths(
    root: string,
    projectId: string,
    options: { requireRoot?: boolean } = {},
  ): { projectDir: string; markerPath: string; contextPath: string } {
    assertProjectId(projectId)
    if (options.requireRoot !== false && !existsSync(root)) {
      throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', 'OpenMontage 项目根目录不存在')
    }
    const projectDir = resolve(root, projectId)
    if (!isPathInside(root, projectDir) || projectDir === root) {
      throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目目录必须位于 OpenMontage 项目根目录内')
    }
    if (existsSync(projectDir)) {
      const stat = lstatSync(projectDir)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目目录不能是符号链接或普通文件')
      }
      if (existsSync(root)) {
        const realRoot = realpathSync(root)
        const realDir = realpathSync(projectDir)
        if (!isPathInside(realRoot, realDir) || realDir === realRoot) {
          throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目目录解析后超出项目根目录')
        }
      }
    }
    const markerPath = join(projectDir, PROJECT_MARKER_FILE)
    const contextPath = join(projectDir, PROJECT_CONTEXT_FILE)
    for (const candidate of [markerPath, contextPath]) {
      if (!existsSync(candidate)) continue
      const stat = lstatSync(candidate)
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目元数据文件不能是符号链接或目录')
      }
    }
    for (const sub of PROJECT_LAYOUT_DIRS) {
      const candidate = join(projectDir, ...sub.split('/'))
      if (!existsSync(candidate)) continue
      const stat = lstatSync(candidate)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目子目录不能是符号链接或普通文件')
      }
    }
    return { projectDir, markerPath, contextPath }
  }

  private async resolveInitializer(root: string, repoDir: string | null, engineCommit?: string): Promise<ProjectInitializer> {
    if (this.explicitInitializer) return this.explicitInitializer
    const cacheKey = `${repoDir ?? ''}|${engineCommit ?? ''}`
    const cached = this.initializerPromises.get(cacheKey)
    if (cached) {
      try {
        return await cached
      } catch (cause) {
        this.initializerPromises.delete(cacheKey)
        throw cause
      }
    }
    const promise = (async (): Promise<ProjectInitializer> => {
      if (!repoDir || !isDirectory(repoDir)) {
        throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', '未找到 OpenMontage 引擎仓库，无法初始化真实上游项目')
      }
      if (!existsSync(join(repoDir, 'lib', 'checkpoint.py'))) {
        throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', 'OpenMontage 引擎仓库缺少 lib/checkpoint.py，无法初始化真实上游项目')
      }
      let pythonPath = this.explicitPythonPath
      if (!pythonPath) {
        if (!this.engine) {
          throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', '未配置 OpenMontage 隔离 Python 或引擎管理器')
        }
        let diagnostics
        try {
          diagnostics = await this.engine.diagnose(
            engineCommit && /^[0-9a-f]{40}$/i.test(engineCommit) ? engineCommit.toLowerCase() : undefined,
          )
        } catch (cause) {
          throw new ProjectWorkspaceError(
            'WORKSPACE_UNAVAILABLE',
            `引擎诊断失败：${redactWorkspacePaths(errorMessage(cause), [repoDir, root])}`,
          )
        }
        if (diagnostics.probes.repo.status !== 'ok') {
          throw new ProjectWorkspaceError(
            'WORKSPACE_UNAVAILABLE',
            `引擎仓库未就绪：${diagnostics.probes.repo.message}`,
          )
        }
        if (diagnostics.probes.python.status !== 'ok') {
          throw new ProjectWorkspaceError(
            'WORKSPACE_UNAVAILABLE',
            `隔离 Python 未就绪：${diagnostics.probes.python.message}`,
          )
        }
        pythonPath = diagnostics.probes.python.executable
        if (!pythonPath) {
          throw new ProjectWorkspaceError('WORKSPACE_UNAVAILABLE', '引擎诊断未提供隔离 Python 路径')
        }
      }
      return new UpstreamPythonProjectInitializer({
        pythonPath,
        repoDir,
        projectsRoot: root,
        timeoutMs: this.timeoutMs,
        ...(this.env ? { env: this.env } : {}),
      })
    })()
    this.initializerPromises.set(cacheKey, promise)
    try {
      return await promise
    } catch (cause) {
      this.initializerPromises.delete(cacheKey)
      throw cause
    }
  }
}

function assertProjectInput(project: ProjectWorkspaceProjectInput): void {
  assertProjectId(project.id)
  if (typeof project.title !== 'string') {
    throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', '项目标题必须为字符串')
  }
  if (typeof project.pipeline !== 'string' || !project.pipeline.trim()) {
    throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', '项目流水线不能为空')
  }
  if (typeof project.engineCommit !== 'string' || !project.engineCommit.trim()) {
    throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', '项目引擎 commit 不能为空')
  }
}

function assertProjectId(projectId: string): void {
  if (
    typeof projectId !== 'string'
    || !PROJECT_ID_PATTERN.test(projectId)
    || projectId.endsWith('.')
    || RESERVED_WINDOWS_NAME.test(projectId)
  ) {
    throw new ProjectWorkspaceError('PROJECT_ID_INVALID', '项目 ID 不符合安全目录命名规则')
  }
}

function readMarkerState(
  markerPath: string,
  projectId: string,
): { kind: 'missing' } | { kind: 'corrupt' } | { kind: 'valid'; marker: JsonObject } {
  if (!existsSync(markerPath)) return { kind: 'missing' }
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = lstatSync(markerPath)
  } catch {
    return { kind: 'missing' }
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new ProjectWorkspaceError('WORKSPACE_PATH_UNSAFE', '项目标记文件不能是符号链接或目录')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(markerPath, 'utf8'))
  } catch {
    return { kind: 'corrupt' }
  }
  if (
    !isPlainObject(parsed)
    || parsed.project_id !== projectId
    || typeof parsed.version !== 'string'
    || typeof parsed.created_at !== 'string'
    || typeof parsed.title !== 'string'
    || typeof parsed.pipeline_type !== 'string'
  ) {
    return { kind: 'corrupt' }
  }
  return { kind: 'valid', marker: parsed }
}

function backupCorruptMarker(markerPath: string, now: Date): string {
  const stamp = now.toISOString().replace(/[-:.]/g, '')
  const dir = resolve(markerPath, '..')
  let filename = `${PROJECT_MARKER_FILE}.corrupt-${stamp}`
  let candidate = join(dir, filename)
  let suffix = 1
  while (existsSync(candidate)) {
    filename = `${PROJECT_MARKER_FILE}.corrupt-${stamp}-${suffix++}`
    candidate = join(dir, filename)
  }
  try {
    renameSync(markerPath, candidate)
  } catch (cause) {
    throw new ProjectWorkspaceError(
      'WORKSPACE_CORRUPT_BACKUP_FAILED',
      `无法备份损坏的 project.json：${redactBridgeText(errorMessage(cause))}`,
    )
  }
  return filename
}

function layoutDirectoriesReady(projectDir: string): boolean {
  for (const sub of PROJECT_LAYOUT_DIRS) {
    const target = join(projectDir, ...sub.split('/'))
    try {
      if (!statSync(target).isDirectory()) return false
    } catch {
      return false
    }
  }
  return true
}

function buildMarker(existing: JsonObject, project: ProjectWorkspaceProjectInput, nowIso: string): JsonObject {
  const settings = isPlainObject(project.settings) ? project.settings : {}
  const marker: JsonObject = {
    ...existing,
    version: typeof existing.version === 'string' ? existing.version : WORKSPACE_VERSION,
    created_at: typeof existing.created_at === 'string' ? existing.created_at : nowIso,
    project_id: project.id,
    title: project.title,
    pipeline_type: project.pipeline,
    engine_commit: project.engineCommit,
    workspace_version: WORKSPACE_VERSION,
  }
  if (typeof project.manifestHash === 'string' && project.manifestHash) {
    marker.manifest_hash = project.manifestHash
  }
  if (typeof project.manifestVersion === 'string' && project.manifestVersion) {
    marker.manifest_version = project.manifestVersion
  }
  if (typeof project.revision === 'number' && Number.isInteger(project.revision) && project.revision > 0) {
    marker.project_revision = project.revision
  }
  delete marker.language
  delete marker.target_duration_seconds
  delete marker.aspect_ratio
  delete marker.fps
  if (typeof settings.language === 'string' && settings.language) marker.language = settings.language
  if (typeof settings.durationSec === 'number' && Number.isFinite(settings.durationSec)) {
    marker.target_duration_seconds = settings.durationSec
  }
  if (typeof settings.aspectRatio === 'string' && settings.aspectRatio) marker.aspect_ratio = settings.aspectRatio
  if (typeof settings.fps === 'number' && Number.isInteger(settings.fps)) marker.fps = settings.fps
  return marker
}

function buildContext(project: ProjectWorkspaceProjectInput, marker: JsonObject, nowIso: string): ProjectWorkspaceContext {
  const settings = isPlainObject(project.settings) ? project.settings : {}
  const knownSecrets = collectSecretEnvValues()
  const clean = (value: string, maxLength: number) => redactSensitiveText(value, knownSecrets).slice(0, maxLength)
  const title = clean(project.title, 500)
  const topic = typeof settings.topic === 'string' ? clean(settings.topic, 8000) : ''
  const language = typeof settings.language === 'string' ? settings.language : null
  const targetDuration = typeof settings.durationSec === 'number' && Number.isFinite(settings.durationSec)
    ? settings.durationSec
    : null
  const aspectRatio = typeof settings.aspectRatio === 'string' ? settings.aspectRatio : null
  const fps = typeof settings.fps === 'number' && Number.isInteger(settings.fps) ? settings.fps : null
  const sourceAssetIds = Array.isArray(settings.sourceAssetIds)
    ? settings.sourceAssetIds.filter((item): item is string => typeof item === 'string').slice(0, 200)
    : []
  const providerPreferences: Record<string, string> = {}
  if (isPlainObject(settings.providerPreferences)) {
    for (const [key, value] of Object.entries(settings.providerPreferences).slice(0, 50)) {
      if (typeof value === 'string') providerPreferences[key] = clean(value, 500)
    }
  }
  const budget = isPlainObject(settings.budget) ? { ...settings.budget } : null
  const manifestHash = typeof project.manifestHash === 'string' && project.manifestHash
    ? project.manifestHash
    : (typeof marker.manifest_hash === 'string' ? marker.manifest_hash : null)
  const manifestVersion = typeof marker.manifest_version === 'string'
    ? marker.manifest_version
    : (typeof project.manifestVersion === 'string' ? project.manifestVersion : null)
  return {
    version: WORKSPACE_VERSION,
    project_id: project.id,
    pipeline: project.pipeline,
    engine_commit: project.engineCommit,
    manifest_hash: manifestHash,
    manifest_version: manifestVersion,
    project_revision: typeof project.revision === 'number' ? project.revision : null,
    title,
    language,
    target_duration_seconds: targetDuration,
    aspect_ratio: aspectRatio,
    fps,
    brief: {
      title,
      topic,
      user_brief: topic || title,
    },
    source_asset_ids: sourceAssetIds,
    provider_preferences: providerPreferences,
    budget,
    security_boundary: AGENT_SECURITY_BOUNDARY,
    updated_at: nowIso,
  }
}

function writeJsonAtomic(target: string, value: unknown): void {
  const temp = `${target}.tmp-${randomUUID()}`
  const serialized = `${JSON.stringify(value, null, 2)}\n`
  try {
    writeFileSync(temp, serialized, 'utf8')
    try {
      renameSync(temp, target)
    } catch {
      writeFileSync(target, serialized, 'utf8')
      try { rmSync(temp, { force: true }) } catch { /* best-effort */ }
    }
  } catch (cause) {
    try { rmSync(temp, { force: true }) } catch { /* best-effort */ }
    throw new ProjectWorkspaceError('WORKSPACE_INIT_FAILED', `写入项目元数据失败：${redactBridgeText(errorMessage(cause))}`)
  }
}

function redactWorkspacePaths(text: string, roots: Array<string | null | undefined>): string {
  let out = redactBridgeText(text)
  for (const root of roots) {
    if (!root) continue
    const variants = [root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')]
    for (const variant of variants) {
      if (!variant) continue
      out = out.split(variant).join('[WORKSPACE_ROOT]')
      out = out.split(variant.toLowerCase()).join('[WORKSPACE_ROOT]')
    }
  }
  return out
}

function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
