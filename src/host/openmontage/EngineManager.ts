import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import {
  OPENMONTAGE_ENGINE_COMMIT,
  OPENMONTAGE_NODE_MAJOR,
  OPENMONTAGE_PYTHON_VERSION,
  type OpenMontageAgentProbe,
  type OpenMontageDirectories,
  type OpenMontageEngineDiagnostics,
  type OpenMontageRepoProbe,
  type OpenMontageToolProbe,
  type OpenMontageToolStatus,
} from '../../shared/openmontage/types'
import { describeOpenMontagePlatformSupport } from '../../shared/openmontage/platformSupport'
import { listEngineVersions, readEngineRegistry } from './EngineVersions'

const OUTPUT_LIMIT = 16 * 1024
const DEFAULT_PROBE_TIMEOUT_MS = 5_000
const AGENT_PROBE_TIMEOUT_MS = 10_000

export interface EngineManagerOptions {
  /** 私有数据根（既有 storage.paths.root），其下创建/选择 openmontage 子目录。 */
  storageRoot: string
  commit?: string
  platform?: NodeJS.Platform
  arch?: NodeJS.Architecture
  env?: NodeJS.ProcessEnv
  expectedPythonVersion?: string
  expectedNodeMajor?: number
  pythonPath?: string
  nodePath?: string
  ffmpegPath?: string
  ffprobePath?: string
  agentExecutable?: string
  agentEntry?: string
  resourcesPath?: string
  probeTimeoutMs?: number
}

type RunOutcome =
  | { ok: true; code: number | null; stdout: string; stderr: string }
  | { ok: false; status: 'missing' | 'permission_denied' | 'timeout' | 'launch_failed'; message: string }

export function resolveOpenMontageDirectories(storageRoot: string, commit = OPENMONTAGE_ENGINE_COMMIT): OpenMontageDirectories {
  if (!/^[0-9a-f]{40}$/i.test(commit)) throw new Error('OpenMontage commit 必须为 40 位十六进制')
  const root = resolve(storageRoot, 'openmontage')
  const engines = resolve(root, 'engines')
  const engine = resolve(engines, commit)
  return {
    root,
    engines,
    engine,
    repo: resolve(engine, 'repo'),
    venv: resolve(engine, 'venv'),
    node: resolve(engine, 'node'),
    installState: resolve(engine, 'install-state.json'),
    projects: resolve(root, 'projects'),
    exports: resolve(root, 'exports'),
    logs: resolve(root, 'logs'),
  }
}

function outputSummary(...parts: string[]): string {
  return parts
    .join('\n')
    .replace(/\r/g, '')
    .trim()
    .split('\n')
    .slice(0, 4)
    .join(' | ')
    .slice(0, 400)
}

function runCommand(executable: string, args: string[], options: { env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<RunOutcome> {
  return new Promise((resolvePromise) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let timer: NodeJS.Timeout | undefined

    const finish = (outcome: RunOutcome) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise(outcome)
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(executable, args, {
        env: options.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code
      finish({ ok: false, status: mapSpawnError(code, cause), message: `无法启动命令：${cause instanceof Error ? cause.message : String(cause)}` })
      return
    }

    const append = (current: string, chunk: Buffer) => {
      if (current.length >= OUTPUT_LIMIT) return current
      return current + chunk.toString('utf8').slice(0, OUTPUT_LIMIT - current.length)
    }
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk) })

    timer = setTimeout(() => {
      try { child.kill() } catch { /* best-effort */ }
      finish({ ok: false, status: 'timeout', message: `命令探测超时（>${options.timeoutMs}ms）` })
    }, options.timeoutMs)

    child.on('error', (cause: NodeJS.ErrnoException) => {
      finish({ ok: false, status: mapSpawnError(cause.code, cause), message: `命令启动失败：${cause.message}` })
    })
    child.on('close', (code) => {
      if (settled) return
      finish({ ok: true, code, stdout, stderr })
    })
  })
}

function mapSpawnError(code: string | undefined, cause: unknown): 'missing' | 'permission_denied' | 'timeout' | 'launch_failed' {
  if (code === 'ENOENT') return 'missing'
  if (code === 'EACCES' || code === 'EPERM') return 'permission_denied'
  if (code === 'ETIMEDOUT') return 'timeout'
  void cause
  return 'launch_failed'
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function readdirSafe(path: string): string[] {
  try {
    return readdirSync(path).sort()
  } catch {
    return []
  }
}

function resolveExecutableOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const pathValue = env.PATH ?? env.Path ?? env.path ?? ''
  if (!pathValue) return null
  const extensions = platform === 'win32'
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const rawDir of pathValue.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1')
    if (!dir) continue
    for (const ext of extensions) {
      const candidates = platform === 'win32'
        ? [join(dir, `${name}${ext}`), join(dir, `${name}${ext.toLowerCase()}`)]
        : [join(dir, name)]
      for (const candidate of candidates) {
        if (isFile(candidate)) return resolve(candidate)
      }
    }
  }
  return null
}

function resolveIsolatedNode(engineDir: string, platform: NodeJS.Platform): string | null {
  const nodeRoot = join(engineDir, 'node')
  const candidates: string[] = []
  if (platform === 'win32') {
    candidates.push(join(nodeRoot, 'node.exe'))
    for (const entry of readdirSafe(nodeRoot)) candidates.push(join(nodeRoot, entry, 'node.exe'))
  } else {
    candidates.push(join(nodeRoot, 'bin', 'node'), join(nodeRoot, 'node'))
    for (const entry of readdirSafe(nodeRoot)) candidates.push(join(nodeRoot, entry, 'bin', 'node'), join(nodeRoot, entry, 'node'))
  }
  return candidates.find(isFile) ?? null
}

function resolveIsolatedPython(engineDir: string, platform: NodeJS.Platform): string {
  return platform === 'win32'
    ? join(engineDir, 'venv', 'Scripts', 'python.exe')
    : join(engineDir, 'venv', 'bin', 'python')
}

function readGitHead(repoPath: string): { status: 'ok'; commit: string } | { status: 'missing' | 'permission_denied' | 'launch_failed'; message: string } {
  try {
    const repoStat = statSync(repoPath)
    if (!repoStat.isDirectory()) {
      return { status: 'missing', message: `引擎仓库路径不是目录：${repoPath}` }
    }
  } catch (cause) {
    return mapFsRepoError(cause, `未找到引擎仓库：${repoPath}`)
  }

  const dotGit = join(repoPath, '.git')
  let gitDir = dotGit
  try {
    const gitStat = statSync(dotGit)
    if (gitStat.isFile()) {
      const pointer = readFileSync(dotGit, 'utf8').trim()
      const match = /^gitdir:\s*(.+)$/i.exec(pointer)
      if (!match) return { status: 'launch_failed', message: '.git 文件缺少 gitdir 指针' }
      const target = match[1].trim()
      gitDir = isAbsolute(target) ? target : resolve(repoPath, target)
    } else if (!gitStat.isDirectory()) {
      return { status: 'launch_failed', message: '.git 不是目录或 gitdir 指针文件' }
    }
  } catch (cause) {
    const mapped = mapFsRepoError(cause, `未找到 Git 元数据：${dotGit}`)
    if (mapped.status === 'missing') {
      return { status: 'launch_failed', message: '引擎仓库缺少 .git 元数据，无法确认固定 commit' }
    }
    return mapped
  }

  let head: string
  try {
    head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim()
  } catch (cause) {
    return mapFsRepoError(cause, `无法读取 Git HEAD：${join(gitDir, 'HEAD')}`)
  }
  if (/^[0-9a-f]{40}$/i.test(head)) return { status: 'ok', commit: head.toLowerCase() }
  const refMatch = /^ref:\s*(\S+)$/i.exec(head)
  if (!refMatch) return { status: 'launch_failed', message: '无法解析 Git HEAD 内容' }
  const refName = refMatch[1]
  try {
    const refValue = readFileSync(join(gitDir, ...refName.split('/')), 'utf8').trim()
    if (/^[0-9a-f]{40}$/i.test(refValue)) return { status: 'ok', commit: refValue.toLowerCase() }
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') return mapFsRepoError(cause, `无法读取 Git 引用：${refName}`)
  }
  try {
    const packed = readFileSync(join(gitDir, 'packed-refs'), 'utf8')
    for (const line of packed.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('^')) continue
      const [sha, name] = trimmed.split(/\s+/)
      if (name === refName && /^[0-9a-f]{40}$/i.test(sha ?? '')) return { status: 'ok', commit: sha.toLowerCase() }
    }
  } catch (cause) {
    return mapFsRepoError(cause, `无法读取 packed-refs 解析 ${refName}`)
  }
  return { status: 'launch_failed', message: `Git HEAD 引用不存在：${refName}` }
}

function mapFsRepoError(cause: unknown, missingMessage: string): { status: 'missing' | 'permission_denied' | 'launch_failed'; message: string } {
  const code = (cause as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return { status: 'missing', message: missingMessage }
  if (code === 'EACCES' || code === 'EPERM') {
    return { status: 'permission_denied', message: `权限不足：无法读取引擎仓库或 Git 元数据（${code}）` }
  }
  return { status: 'launch_failed', message: `读取引擎仓库失败：${cause instanceof Error ? cause.message : String(cause)}` }
}

function toolFailure(
  status: Exclude<OpenMontageToolStatus, 'ok'>,
  executable: string | null,
  expected: string,
  message: string,
  hint?: string,
): OpenMontageToolProbe {
  return { status, executable, version: null, expected, message, ...(hint ? { hint } : {}) }
}

function probeToolFromOutcome(
  outcome: RunOutcome,
  executable: string,
  expected: string,
  hint?: string,
): OpenMontageToolProbe {
  if (!outcome.ok) {
    const labels: Record<typeof outcome.status, string> = {
      missing: '未找到命令或文件（ENOENT）',
      permission_denied: '权限不足，无法执行（EACCES/EPERM）',
      timeout: '命令探测超时',
      launch_failed: '命令启动失败',
    }
    const prefix = outcome.status === 'permission_denied'
      ? `权限不足：无法执行 ${executable}（EACCES/EPERM）`
      : `${labels[outcome.status]}：${executable}`
    return toolFailure(outcome.status, executable, expected, outcome.message.startsWith(prefix) ? outcome.message : `${prefix}；${outcome.message}`, hint)
  }
  if (outcome.code !== 0) {
    const detail = outputSummary(outcome.stdout, outcome.stderr)
    return toolFailure('launch_failed', executable, expected, `命令退出码 ${outcome.code ?? 'null'}${detail ? `：${detail}` : ''}`, hint)
  }
  return { status: 'ok', executable, version: null, expected, message: '可用' }
}

export class EngineManager {
  private readonly options: EngineManagerOptions
  private readonly storageRoot: string
  private readonly platform: NodeJS.Platform
  private readonly arch: NodeJS.Architecture
  private readonly env: NodeJS.ProcessEnv
  private readonly explicitCommit: string | null

  constructor(options: EngineManagerOptions) {
    this.options = options
    this.storageRoot = options.storageRoot
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.env = options.env ?? process.env
    this.explicitCommit = options.commit ? options.commit.toLowerCase() : null
    resolveOpenMontageDirectories(options.storageRoot, this.explicitCommit ?? OPENMONTAGE_ENGINE_COMMIT)
  }

  getActiveCommit(): string {
    return this.resolveCommit()
  }

  getDirectories(commit?: string): OpenMontageDirectories {
    return { ...resolveOpenMontageDirectories(this.storageRoot, this.resolveCommit(commit)) }
  }

  getInstalledVersions() {
    return listEngineVersions(this.storageRoot, {
      platform: this.platform,
      registry: readEngineRegistry(this.storageRoot),
    })
  }

  resolveProjectEngine(projectEngineCommit: string): {
    commit: string
    directories: OpenMontageDirectories
    pinned: boolean
    fallback: boolean
  } {
    const normalized = /^[0-9a-f]{40}$/i.test(projectEngineCommit) ? projectEngineCommit.toLowerCase() : null
    if (normalized) {
      const candidate = resolveOpenMontageDirectories(this.storageRoot, normalized)
      if (existsSync(candidate.repo)) {
        return { commit: normalized, directories: candidate, pinned: true, fallback: false }
      }
    }
    const active = this.resolveCommit()
    return {
      commit: active,
      directories: resolveOpenMontageDirectories(this.storageRoot, active),
      pinned: false,
      fallback: normalized !== null,
    }
  }

  private resolveCommit(override?: string): string {
    if (override) return override.toLowerCase()
    if (this.explicitCommit) return this.explicitCommit
    return readEngineRegistry(this.storageRoot).activeCommit
  }

  async diagnose(commitOverride?: string): Promise<OpenMontageEngineDiagnostics> {
    const commit = this.resolveCommit(commitOverride)
    const directories = resolveOpenMontageDirectories(this.storageRoot, commit)
    const repo = this.probeRepo(directories, commit)
    const [python, node, ffmpeg, ffprobe, agent] = await Promise.all([
      this.probePython(directories),
      this.probeNode(directories),
      this.probeFfmpeg(),
      this.probeFfprobe(),
      this.probeAgent(),
    ])
    const engineReady = repo.status === 'ok' && python.status === 'ok' && node.status === 'ok'
    const renderReady = engineReady && ffmpeg.status === 'ok' && ffprobe.status === 'ok'
    const agentReady = agent.status === 'ok'
    const ready = engineReady && renderReady && agentReady
    const ordered = [repo, python, node, ffmpeg, ffprobe, agent]
    const issues = ordered.filter((probe) => probe.status !== 'ok').map((probe) => probe.message)
    const platformSupport = describeOpenMontagePlatformSupport(this.platform, this.arch)
    return {
      generatedAt: new Date().toISOString(),
      platform: this.platform,
      platformSupport,
      commit,
      featureFlag: { name: 'openmontage', enabled: true },
      policy: { installMode: 'opt-in', autoInstall: false, modifiesGlobalPath: false },
      directories: { ...directories },
      probes: { repo, python, node, ffmpeg, ffprobe, agent },
      engineReady,
      renderReady,
      agentReady,
      ready,
      status: ready ? 'ready' : engineReady ? 'degraded' : 'unavailable',
      issues,
      notes: [
        '默认不自动安装引擎；安装必须由用户显式 opt-in（T08 实现）。',
        '探测只读取本地路径与版本，不修改系统全局 PATH，不调用付费或远端生成接口。',
        '诊断仅含版本与本地路径，不包含 API Key 或供应商凭证。',
      ],
    }
  }

  private probeRepo(directories: OpenMontageDirectories, expectedCommit: string): OpenMontageRepoProbe {
    const path = directories.repo
    const head = readGitHead(path)
    if (head.status !== 'ok') {
      return {
        status: head.status,
        path,
        expectedCommit,
        actualCommit: null,
        message: head.message,
      }
    }
    if (head.commit.toLowerCase() !== expectedCommit.toLowerCase()) {
      return {
        status: 'commit_mismatch',
        path,
        expectedCommit,
        actualCommit: head.commit,
        message: `引擎仓库 commit 不匹配：需要 ${expectedCommit}，实际 ${head.commit}`,
      }
    }
    return {
      status: 'ok',
      path,
      expectedCommit,
      actualCommit: head.commit,
      message: '仓库存在且 commit 匹配',
    }
  }

  private async probePython(directories: OpenMontageDirectories): Promise<OpenMontageToolProbe> {
    const expectedVersion = this.options.expectedPythonVersion ?? OPENMONTAGE_PYTHON_VERSION
    const expected = `Python ${expectedVersion}.x`
    const hint = `请通过显式安装流程创建隔离 venv（Python ${expectedVersion}），不要修改系统 Python`
    const executable = this.options.pythonPath ?? resolveIsolatedPython(directories.engine, this.platform)
    const outcome = await runCommand(executable, ['--version'], {
      env: { ...this.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      timeoutMs: this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    })
    const base = probeToolFromOutcome(outcome, executable, expected, hint)
    if (base.status !== 'ok' || !outcome.ok) return base
    const parsed = outputSummary(outcome.stdout, outcome.stderr)
    const match = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(parsed)
    if (!match) {
      return toolFailure('launch_failed', executable, expected, `无法识别 Python 版本输出：${parsed || '（空）'}`, hint)
    }
    const major = Number(match[1])
    const minor = Number(match[2])
    const patch = match[3]
    const version = `${major}.${minor}${patch ? `.${patch}` : ''}`
    const wanted = expectedVersion.split('.').map(Number)
    if (major !== wanted[0] || minor !== wanted[1]) {
      return { status: 'version_conflict', executable, version, expected, message: `隔离 Python 版本不兼容：需要 ${expectedVersion}.x，实际 ${version}`, hint }
    }
    return { status: 'ok', executable, version, expected, message: `Python ${version} 可用` }
  }

  private async probeNode(directories: OpenMontageDirectories): Promise<OpenMontageToolProbe> {
    const expectedMajor = this.options.expectedNodeMajor ?? OPENMONTAGE_NODE_MAJOR
    const expected = `Node ${expectedMajor}.x`
    const hint = `请在私有引擎目录提供隔离 Node ${expectedMajor}.x，不使用并修改系统 Node/PATH`
    const executable = this.options.nodePath ?? resolveIsolatedNode(directories.engine, this.platform)
    if (!executable) {
      return toolFailure('missing', null, expected, `未找到隔离 Node（期望 ${expected}）：${join(directories.node, this.platform === 'win32' ? '*/node.exe' : 'bin/node')}`, hint)
    }
    const outcome = await runCommand(executable, ['-v'], {
      env: this.env,
      timeoutMs: this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    })
    const base = probeToolFromOutcome(outcome, executable, expected, hint)
    if (base.status !== 'ok' || !outcome.ok) return base
    const parsed = outputSummary(outcome.stdout, outcome.stderr)
    const match = /v?(\d+)\.(\d+)\.(\d+)/.exec(parsed)
    if (!match) {
      return toolFailure('launch_failed', executable, expected, `无法识别 Node 版本输出：${parsed || '（空）'}`, hint)
    }
    const major = Number(match[1])
    const version = `v${match[1]}.${match[2]}.${match[3]}`
    if (major !== expectedMajor) {
      return { status: 'version_conflict', executable, version, expected, message: `隔离 Node 版本不兼容：需要 Node ${expectedMajor}.x，实际 ${version}`, hint }
    }
    return { status: 'ok', executable, version, expected, message: `Node ${version} 可用` }
  }

  private async probeFfmpeg(): Promise<OpenMontageToolProbe> {
    return this.probeMediaBinary('ffmpeg', 'ffmpeg 可执行（系统 PATH 或配置路径）')
  }

  private async probeFfprobe(): Promise<OpenMontageToolProbe> {
    return this.probeMediaBinary('ffprobe', 'ffprobe 可执行（系统 PATH 或配置路径）')
  }

  private async probeMediaBinary(name: 'ffmpeg' | 'ffprobe', expected: string): Promise<OpenMontageToolProbe> {
    const hint = `请安装 ${name} 并确保仅在探测时从当前 PATH 可发现，或通过安装配置提供私有路径`
    const override = name === 'ffmpeg' ? this.options.ffmpegPath : this.options.ffprobePath
    const executable = override ?? resolveExecutableOnPath(name, this.env, this.platform)
    if (!executable) {
      return toolFailure('missing', null, expected, `未在当前 PATH 中找到 ${name}`, hint)
    }
    const outcome = await runCommand(executable, ['-version'], {
      env: this.env,
      timeoutMs: this.options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    })
    const base = probeToolFromOutcome(outcome, executable, expected, hint)
    if (base.status !== 'ok' || !outcome.ok) return base
    const parsed = outputSummary(outcome.stdout, outcome.stderr)
    const match = new RegExp(`${name}\\s+version\\s+(\\S+)`, 'i').exec(parsed)
    if (!match) {
      return toolFailure('launch_failed', executable, expected, `无法识别 ${name} 版本输出：${parsed || '（空）'}`, hint)
    }
    return { status: 'ok', executable, version: match[1], expected, message: `${name} ${match[1]} 可用` }
  }

  private async probeAgent(): Promise<OpenMontageAgentProbe> {
    const expected = 'Harness headless CLI'
    const name = 'harness-headless' as const
    const resourcesPath = this.options.resourcesPath ?? (process as unknown as { resourcesPath?: string }).resourcesPath
    const defaultEntry = resourcesPath
      ? resolve(resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
      : null
    const executable = this.options.agentExecutable ?? process.execPath
    const entry = this.options.agentEntry ?? defaultEntry
    const hint = '请从 Harness 运行时启动插件，或显式提供 Harness 可执行文件与 headless CLI 入口；无需也不应复制 API Key'
    if (!entry) {
      return {
        ...toolFailure('missing', null, expected, '未检测到 Harness headless CLI：缺少 resourcesPath 与显式 Agent 入口配置', hint),
        name,
        entry: null,
      }
    }
    const outcome = await runCommand(executable, [entry, '--version'], {
      env: { ...this.env, ELECTRON_RUN_AS_NODE: '1' },
      timeoutMs: this.options.probeTimeoutMs ?? AGENT_PROBE_TIMEOUT_MS,
    })
    const base = probeToolFromOutcome(outcome, executable, expected, hint)
    if (base.status !== 'ok' || !outcome.ok) {
      return { ...base, name, entry }
    }
    const version = outputSummary(outcome.stdout, outcome.stderr).split('|')[0]?.trim().slice(0, 80) || null
    if (!version) {
      return { ...toolFailure('launch_failed', executable, expected, 'Harness headless CLI 未输出版本号', hint), name, entry }
    }
    return { status: 'ok', executable, version, expected, message: `Harness headless CLI ${version} 可用`, name, entry }
  }
}
