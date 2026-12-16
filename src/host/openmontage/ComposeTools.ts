import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { BridgeClient, BridgeClientError, redactBridgeText } from './BridgeClient'

type JsonObject = Record<string, unknown>

export type ComposeToolErrorCode =
  | 'COMPOSE_TOOL_UNAVAILABLE'
  | 'COMPOSE_TOOL_FAILED'
  | 'COMPOSE_TOOL_COST_REQUIRED'

export class ComposeToolError extends Error {
  constructor(
    readonly code: ComposeToolErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'ComposeToolError'
  }
}

export interface ComposeToolRequest {
  projectId: string
  projectRoot: string
  toolName: string
  inputs: Record<string, unknown>
  outputPath: string
  signal?: AbortSignal
}

export interface ComposeToolResult {
  outputPath: string
  artifacts: string[]
  data: JsonObject
  finalReview?: JsonObject
  renderRuntime?: string
  rendererFamily?: string
  costUsd: number
  durationSeconds?: number
  fromCache?: boolean
}

export interface ComposeToolRunner {
  readonly id: string
  supports?(toolName: string): boolean
  execute(request: ComposeToolRequest): Promise<ComposeToolResult>
  close?(): Promise<void>
}

function normalizeRelativeOutput(outputPath: string): string {
  const value = outputPath.trim().replace(/\\/g, '/')
  return value.startsWith('./') ? value.slice(2) : value
}

function engineNodeBin(engineRoot: string): string | null {
  const nodeRoot = join(engineRoot, 'node')
  if (!existsSync(nodeRoot)) return null
  try {
    for (const entry of readdirSync(nodeRoot)) {
      const candidate = join(nodeRoot, entry)
      if (!statSync(candidate).isDirectory()) continue
      if (existsSync(join(candidate, 'node.exe')) || existsSync(join(candidate, 'bin', 'node'))) {
        return process.platform === 'win32' ? candidate : join(candidate, 'bin')
      }
    }
  } catch {
    return null
  }
  return null
}

/**
 * Locate a locally installed headless Chromium/Chrome for Remotion so the
 * render does not attempt to download a browser at render time. Runtime-only
 * detection; never persists the probed path into repository files.
 */
export function detectRemotionBrowserExecutable(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.OPENMONTAGE_REMOTION_BROWSER_EXECUTABLE?.trim()
  if (explicit && existsSync(explicit)) return explicit
  const candidates: string[] = []
  const cacheRoots = [
    env.PLAYWRIGHT_BROWSERS_PATH?.trim(),
    process.platform === 'win32'
      ? join(homedir(), 'AppData', 'Local', 'ms-playwright')
      : join(homedir(), '.cache', 'ms-playwright'),
  ].filter((item): item is string => Boolean(item))
  for (const root of cacheRoots) {
    if (!existsSync(root)) continue
    let dirs: string[]
    try {
      dirs = readdirSync(root)
    } catch {
      continue
    }
    const prioritized = [
      ...dirs.filter((dir) => /^chromium_headless_shell-/.test(dir)),
      ...dirs.filter((dir) => /^chromium-/.test(dir)),
    ]
    for (const dir of prioritized) {
      const base = join(root, dir)
      const group = /^chromium_headless_shell-/.test(dir)
        ? process.platform === 'win32'
          ? [join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')]
          : process.platform === 'darwin'
            ? []
            : [join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'), join(base, 'chrome-linux', 'headless_shell')]
        : process.platform === 'win32'
          ? [join(base, 'chrome-win64', 'chrome.exe'), join(base, 'chrome-win', 'chrome.exe')]
          : process.platform === 'darwin'
            ? [join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')]
            : [join(base, 'chrome-linux', 'chrome')]
      for (const candidate of group) {
        if (candidate && existsSync(candidate)) return candidate
      }
    }
  }
  if (process.platform === 'win32') {
    const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows'
    candidates.push(
      join(systemRoot, 'System32', 'config', 'systemprofile', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(env['ProgramFiles'] ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    )
  }
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate
  }
  return null
}

export interface BridgeComposeToolRunnerOptions {
  bridgeDir: string
  engineRoot: string
  projectsDir: string
  engineCommit: string
  allowTools?: string[]
  pythonPath?: string
  requestTimeoutMs?: number
  handshakeTimeoutMs?: number
  env?: NodeJS.ProcessEnv
}

/**
 * Executes the real upstream video_compose tool through the private bridge and
 * preserves the upstream result data including final_review.
 */
export class BridgeComposeToolRunner implements ComposeToolRunner {
  readonly id = 'openmontage-bridge-compose'
  private readonly options: BridgeComposeToolRunnerOptions
  private readonly allowTools: string[]
  private client: BridgeClient | null = null
  private startPromise: Promise<void> | null = null

  constructor(options: BridgeComposeToolRunnerOptions) {
    this.options = options
    this.allowTools = options.allowTools ?? ['video_compose']
  }

  supports(toolName: string): boolean {
    return this.allowTools.includes(toolName)
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const pathKey = Object.keys(this.options.env ?? process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
    const currentPath = (this.options.env ?? process.env)[pathKey] ?? ''
    const segments: string[] = []
    const nodeBin = engineNodeBin(this.options.engineRoot)
    if (nodeBin) segments.push(nodeBin)
    const venvScripts = process.platform === 'win32'
      ? join(this.options.engineRoot, 'venv', 'Scripts')
      : join(this.options.engineRoot, 'venv', 'bin')
    if (existsSync(venvScripts)) segments.push(venvScripts)
    if (currentPath) segments.push(currentPath)
    const env: NodeJS.ProcessEnv = {
      ...(this.options.env ?? process.env),
      [pathKey]: segments.join(delimiter),
    }
    return env
  }

  private async ensureClient(): Promise<BridgeClient> {
    if (this.client && this.client.currentState === 'ready') return this.client
    if (!this.startPromise) {
      const { engineRoot, bridgeDir, projectsDir } = this.options
      if (!isAbsolute(engineRoot) || !isAbsolute(bridgeDir) || !isAbsolute(projectsDir)) {
        throw new ComposeToolError('COMPOSE_TOOL_UNAVAILABLE', 'Compose Bridge 运行器配置路径必须为绝对路径')
      }
      const python = this.options.pythonPath ?? (process.platform === 'win32'
        ? join(engineRoot, 'venv', 'Scripts', 'python.exe')
        : join(engineRoot, 'venv', 'bin', 'python'))
      const bridgeScript = join(bridgeDir, 'bridge', 'openmontage_bridge.py')
      if (!existsSync(python) || !existsSync(bridgeScript)) {
        throw new ComposeToolError('COMPOSE_TOOL_UNAVAILABLE', '未找到可用的 OpenMontage Compose Bridge 运行环境')
      }
      const client = new BridgeClient({
        command: python,
        args: [
          bridgeScript,
          '--engine-repo',
          join(engineRoot, 'repo'),
          '--projects-dir',
          projectsDir,
          '--allow-tools',
          this.allowTools.join(','),
        ],
        cwd: bridgeDir,
        env: this.buildEnv(),
        engineCommit: this.options.engineCommit,
        requestTimeoutMs: this.options.requestTimeoutMs ?? 1_800_000,
        handshakeTimeoutMs: this.options.handshakeTimeoutMs ?? 60_000,
      })
      this.client = client
      this.startPromise = (async () => {
        try {
          await client.start()
        } catch (cause) {
          this.client = null
          this.startPromise = null
          throw cause
        }
      })()
    }
    try {
      await this.startPromise
    } catch (cause) {
      throw this.mapBridgeError(cause)
    }
    if (!this.client || this.client.currentState !== 'ready') {
      throw new ComposeToolError('COMPOSE_TOOL_UNAVAILABLE', 'OpenMontage Compose Bridge 未就绪', true)
    }
    return this.client
  }

  async execute(request: ComposeToolRequest): Promise<ComposeToolResult> {
    if (!this.allowTools.includes(request.toolName)) {
      throw new ComposeToolError('COMPOSE_TOOL_UNAVAILABLE', `工具 ${request.toolName} 未在允许清单中`)
    }
    const client = await this.ensureClient()
    const timeoutMs = this.options.requestTimeoutMs ?? 1_800_000
    let raw: {
      success?: boolean
      data?: Record<string, unknown>
      artifacts?: unknown
      costUsd?: unknown
      durationSeconds?: unknown
      fromCache?: unknown
      error?: unknown
    }
    try {
      raw = await client.request('tool.execute', {
        projectId: request.projectId,
        toolName: request.toolName,
        inputs: { ...request.inputs, output_path: request.outputPath },
      }, {
        ...(request.signal ? { signal: request.signal } : {}),
        timeoutMs,
      })
    } catch (cause) {
      throw this.mapBridgeError(cause)
    }
    if (!raw || raw.success !== true) {
      const detail = raw && typeof raw.error === 'string' ? raw.error : `上游工具 ${request.toolName} 未返回成功结果`
      throw new ComposeToolError('COMPOSE_TOOL_FAILED', redactBridgeText(detail), true)
    }
    const data = raw.data && typeof raw.data === 'object' ? raw.data as JsonObject : {}
    const rawArtifacts = Array.isArray(raw.artifacts) ? raw.artifacts.filter((item): item is string => typeof item === 'string') : []
    const dataOutput = typeof data.output === 'string' ? normalizeRelativeOutput(data.output) : ''
    const outputPath = normalizeRelativeOutput(rawArtifacts[0] ?? (dataOutput || request.outputPath))
    if (outputPath !== request.outputPath) {
      throw new ComposeToolError('COMPOSE_TOOL_FAILED', `上游工具输出路径与请求不一致：${outputPath}`)
    }
    const finalReview = data.final_review && typeof data.final_review === 'object' && !Array.isArray(data.final_review)
      ? data.final_review as JsonObject
      : undefined
    const costUsd = typeof raw.costUsd === 'number' && Number.isFinite(raw.costUsd) && raw.costUsd >= 0 ? raw.costUsd : 0
    const durationSeconds = typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds >= 0
      ? raw.durationSeconds
      : undefined
    return {
      outputPath,
      artifacts: rawArtifacts,
      data,
      ...(finalReview ? { finalReview } : {}),
      ...(typeof data.render_runtime === 'string' ? { renderRuntime: data.render_runtime } : {}),
      ...(typeof data.renderer_family === 'string' ? { rendererFamily: data.renderer_family } : {}),
      costUsd,
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      fromCache: raw.fromCache === true,
    }
  }

  async close(): Promise<void> {
    const client = this.client
    this.client = null
    this.startPromise = null
    if (client) {
      try { await client.close() } catch { /* best effort */ }
    }
  }

  private mapBridgeError(cause: unknown): ComposeToolError {
    if (cause instanceof ComposeToolError) return cause
    if (cause instanceof BridgeClientError) {
      const message = redactBridgeText(cause.message || cause.code)
      if (/COST|BUDGET|APPROVAL/i.test(cause.code)) {
        return new ComposeToolError('COMPOSE_TOOL_COST_REQUIRED', `工具调用需要显式费用审批：${message}`, cause.retryable)
      }
      const unavailable = /UNAVAILABLE|NOT_ALLOWED|MISSING|STARTUP|EXITED|TIMEOUT/i.test(cause.code)
      return new ComposeToolError(
        unavailable ? 'COMPOSE_TOOL_UNAVAILABLE' : 'COMPOSE_TOOL_FAILED',
        `上游渲染工具执行失败（${cause.code}）：${message}`,
        cause.retryable || unavailable,
      )
    }
    return new ComposeToolError(
      'COMPOSE_TOOL_FAILED',
      `上游渲染工具执行失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      true,
    )
  }
}

export function resolveComposeBridgePaths(options: {
  env?: NodeJS.ProcessEnv
  fallbackBridgeDir?: string
} = {}): string {
  const env = options.env ?? process.env
  return env.OPENMONTAGE_BRIDGE_DIR?.trim() || options.fallbackBridgeDir || resolve(process.cwd(), '..', 'paipiange-openmontage-bridge')
}
