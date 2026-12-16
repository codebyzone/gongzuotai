import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { BridgeClient, BridgeClientError, redactBridgeText } from './BridgeClient'
import { WINDOWS_SAPI_PROVIDER_ID, normalizeScriptTtsLanguage, ttsRateForPace } from './ScriptTts'
import {
  WindowsSapiTtsProvider,
  parseWavDurationMs,
} from '../storybook/StorybookNarrationService'

export type AssetToolErrorCode =
  | 'ASSET_TOOL_UNAVAILABLE'
  | 'ASSET_TOOL_FAILED'
  | 'ASSET_TOOL_COST_REQUIRED'

export interface AssetToolErrorOptions {
  /** The upstream request may have been accepted and billed; do not auto-retry. */
  billingUncertain?: boolean
  /** Remote billing job/task identifier when known. */
  remoteJobId?: string | null
  /** Provider credentials were rejected/revoked; never silently switch providers. */
  authRevoked?: boolean
}

export class AssetToolError extends Error {
  readonly billingUncertain: boolean
  readonly remoteJobId: string | null
  readonly authRevoked: boolean

  constructor(
    readonly code: AssetToolErrorCode,
    message: string,
    readonly retryable = false,
    options: AssetToolErrorOptions = {},
  ) {
    super(message)
    this.name = 'AssetToolError'
    this.billingUncertain = options.billingUncertain === true
    this.remoteJobId = typeof options.remoteJobId === 'string' && options.remoteJobId.trim()
      ? options.remoteJobId.trim().slice(0, 256)
      : null
    this.authRevoked = options.authRevoked === true
  }
}

export interface AssetToolRequest {
  projectId: string
  /** Project revision at execution time, used for asset provenance only. */
  projectRevision?: number
  projectRoot: string
  toolName: string
  provider: string
  assetType: string
  description: string
  inputs: Record<string, unknown>
  outputPath: string
  assetId: string
  targetResolution?: { width: number; height: number }
  signal?: AbortSignal
}

export interface AssetToolResult {
  outputPath: string
  artifacts?: string[]
  costUsd: number
  /** True when the runner called an external network service to produce the output. */
  networkUsed?: boolean
  durationSeconds?: number
  seed?: number
  model?: string
  provider?: string
  license?: string
  fromCache?: boolean
  generationSummary?: string
  resolution?: string
  format?: string
  mimeType?: string
  sha256?: string
  sizeBytes?: number
  metadata?: Record<string, unknown>
}

export interface AssetToolRunner {
  readonly id: string
  supports?(toolName: string, provider?: string): boolean
  execute(request: AssetToolRequest): Promise<AssetToolResult>
  close?(): Promise<void>
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function safeProjectFile(projectRoot: string, relativePath: string): string {
  if (!relativePath || isAbsolute(relativePath) || relativePath.includes('\\')) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '素材输出路径必须为项目内相对路径')
  }
  const segments = relativePath.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '素材输出路径包含非法片段')
  }
  const root = realpathSync(projectRoot)
  const target = resolve(root, ...segments)
  if (!isInside(root, target) || target === root) {
    throw new AssetToolError('ASSET_TOOL_FAILED', '素材输出路径超出项目目录')
  }
  return target
}

export function writeAtomic(target: string, data: Buffer): void {
  const parent = resolve(target, '..')
  if (existsSync(parent)) {
    const stat = lstatSync(parent)
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new AssetToolError('ASSET_TOOL_FAILED', '素材输出目录不安全')
    }
  } else {
    mkdirSync(parent, { recursive: true })
  }
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, data, { flag: 'wx' })
    renameSync(temp, target)
  } catch (cause) {
    try { rmSync(temp, { force: true }) } catch { /* best effort */ }
    throw cause
  }
}

export function normalizeRelativeOutput(outputPath: string): string {
  const value = outputPath.trim().replace(/\\/g, '/')
  if (value.startsWith('./')) return value.slice(2)
  return value
}

/**
 * Real local offline narration runner backed by Windows System.Speech (SAPI).
 * Writes the actual synthesized WAV buffer into the project assets directory.
 */
export class LocalSapiAssetToolRunner implements AssetToolRunner {
  readonly id = WINDOWS_SAPI_PROVIDER_ID
  private readonly provider: WindowsSapiTtsProvider

  constructor(provider?: WindowsSapiTtsProvider) {
    this.provider = provider ?? new WindowsSapiTtsProvider()
  }

  supports(toolName: string): boolean {
    return toolName === 'tts_selector'
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    if (process.platform !== 'win32') {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', '本地旁白合成需要 Windows System.Speech 语音包')
    }
    if (request.toolName !== 'tts_selector') {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `本地运行器不支持工具 ${request.toolName}`)
    }
    const text = typeof request.inputs.text === 'string' ? request.inputs.text.trim() : ''
    if (!text) throw new AssetToolError('ASSET_TOOL_FAILED', '旁白合成文本不能为空')
    const languageRaw = typeof request.inputs.language === 'string' ? request.inputs.language : 'zh-CN'
    const language = normalizeScriptTtsLanguage(languageRaw)
    const pace = typeof request.inputs.pace === 'string' ? request.inputs.pace : 'conversational'
    const requestedVoice = typeof request.inputs.voice_id === 'string' ? request.inputs.voice_id.trim() : ''
    let voices
    try {
      voices = await this.provider.listVoices()
    } catch (cause) {
      throw new AssetToolError(
        'ASSET_TOOL_UNAVAILABLE',
        `无法读取本机 Windows 语音列表：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const voice = requestedVoice
      ? voices.find((item) => item.id === requestedVoice && item.language === language)
      : voices.find((item) => item.language === language)
    if (!voice) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `未检测到可朗读 ${language} 的本机 Windows 系统语音包`, true)
    }
    const rate = ttsRateForPace(pace)
    let synthesized: { data: Buffer; mimeType: string; durationMs: number }
    try {
      synthesized = await this.provider.synthesize({
        text,
        language,
        voiceId: voice.id,
        rate,
        ...(request.signal ? { signal: request.signal } : {}),
      })
    } catch (cause) {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `本地旁白合成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const headerDurationMs = parseWavDurationMs(synthesized.data)
    const durationMs = headerDurationMs > 0 ? headerDurationMs : synthesized.durationMs
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new AssetToolError('ASSET_TOOL_FAILED', '本地旁白音频时长无效')
    }
    const target = safeProjectFile(request.projectRoot, request.outputPath)
    try {
      writeAtomic(target, synthesized.data)
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `写入旁白音频失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      )
    }
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      durationSeconds: Math.round(durationMs) / 1000,
      model: 'System.Speech',
      provider: WINDOWS_SAPI_PROVIDER_ID,
      license: 'Local OS speech synthesis (Windows SAPI); generated locally',
      format: 'wav',
      mimeType: 'audio/wav',
      sha256: createHash('sha256').update(synthesized.data).digest('hex'),
      sizeBytes: synthesized.data.length,
      generationSummary: `本地 Windows SAPI 合成旁白（音色 ${voice.id}，语速 ${rate}）`,
      metadata: {
        voiceId: voice.id,
        language,
        rate,
        pace,
        isLocal: true,
        networkUsed: false,
        costStatus: 'local-zero',
        costNote: '本机 Windows SAPI 语音合成，工作台不产生付费 API 账单',
      },
    }
  }
}

export interface BridgeAssetToolRunnerOptions {
  /** Absolute path to the private AGPL bridge repository directory. */
  bridgeDir: string
  /** Absolute path to an OpenMontage engine root containing repo/ and venv/. */
  engineRoot: string
  /** Absolute path to the project workspace root passed to the bridge. */
  projectsDir: string
  engineCommit: string
  /** Explicit tool whitelist; defaults to zero-cost local visual tools only. */
  allowTools?: string[]
  pythonPath?: string
  ffmpegPath?: string
  requestTimeoutMs?: number
  handshakeTimeoutMs?: number
}

export function readPngDimensions(buffer: Buffer): { width: number; height: number } | null {
  const signature = '89504e470d0a1a0a'
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== signature) return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

export function normalizePngCanvas(input: {
  projectRoot: string
  outputPath: string
  target: { width: number; height: number }
  ffmpegPath: string
}): { width: number; height: number } {
  const targetFile = safeProjectFile(input.projectRoot, input.outputPath)
  const currentBytes = readFileSync(targetFile)
  const current = readPngDimensions(currentBytes)
  if (!current) {
    throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材 ${input.outputPath} 不是有效 PNG，无法适配目标画布`)
  }
  const { width, height } = input.target
  if (current.width === width && current.height === height) return current
  const tempFile = `${targetFile}.${randomUUID()}.canvas.png`
  try {
    const filter = `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x1B140E`
    const run = spawnSync(input.ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', targetFile,
      '-vf', filter,
      '-frames:v', '1',
      tempFile,
    ], { encoding: 'utf8', timeout: 60_000 })
    if (run.error || run.status !== 0) {
      const detail = run.error?.message ?? (run.stderr || `exit=${run.status}`).trim()
      throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材适配目标画布失败：${redactBridgeText(detail)}`, true)
    }
    const adapted = readPngDimensions(readFileSync(tempFile))
    if (!adapted || adapted.width !== width || adapted.height !== height) {
      throw new AssetToolError('ASSET_TOOL_FAILED', '图片素材画布适配结果尺寸无效')
    }
    writeAtomic(targetFile, readFileSync(tempFile))
    return adapted
  } finally {
    try { rmSync(tempFile, { force: true }) } catch { /* best effort */ }
  }
}

/**
 * Map generated image bytes (PNG/JPEG/WebP) into the project as a PNG file,
 * optionally scaling/padding to the target canvas. Non-PNG sources require ffmpeg.
 */
export function writeMappedPng(input: {
  projectRoot: string
  outputPath: string
  data: Buffer
  sourceMimeType: string
  target?: { width: number; height: number }
  ffmpegPath?: string
}): { width: number; height: number; adaptedFrom?: { width: number; height: number } } {
  if (input.data.length === 0) {
    throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材 ${input.outputPath} 内容为空`)
  }
  const targetFile = safeProjectFile(input.projectRoot, input.outputPath)
  const target = input.target
  const sourceMime = input.sourceMimeType.trim().toLowerCase()
  if (sourceMime === 'image/png') {
    const current = readPngDimensions(input.data)
    if (!current) throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材 ${input.outputPath} 不是有效 PNG`)
    if (!target || (current.width === target.width && current.height === target.height)) {
      writeAtomic(targetFile, input.data)
      return current
    }
    writeAtomic(targetFile, input.data)
    const adapted = normalizePngCanvas({
      projectRoot: input.projectRoot,
      outputPath: input.outputPath,
      target,
      ffmpegPath: input.ffmpegPath ?? 'ffmpeg',
    })
    return { width: adapted.width, height: adapted.height, adaptedFrom: current }
  }
  const extension = sourceMime === 'image/jpeg' || sourceMime === 'image/jpg'
    ? '.jpg'
    : sourceMime === 'image/webp'
      ? '.webp'
      : null
  if (!extension) {
    throw new AssetToolError('ASSET_TOOL_FAILED', `不支持的 Muse 图片类型 ${input.sourceMimeType}`)
  }
  const workDir = mkdtempSync(join(tmpdir(), 'paipiange-image-map-'))
  const sourceFile = join(workDir, `source${extension}`)
  const convertedFile = join(workDir, 'converted.png')
  try {
    writeFileSync(sourceFile, input.data, { flag: 'wx' })
    const filter = target
      ? `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2:color=0x1B140E`
      : undefined
    const run = spawnSync(input.ffmpegPath ?? 'ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', sourceFile,
      ...(filter ? ['-vf', filter] : []),
      '-frames:v', '1',
      convertedFile,
    ], { encoding: 'utf8', timeout: 60_000 })
    if (run.error || run.status !== 0) {
      const detail = run.error?.message ?? (run.stderr || `exit=${run.status}`).trim()
      throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材 ${input.outputPath} 转码 PNG 失败：${redactBridgeText(detail)}`, true)
    }
    const converted = readFileSync(convertedFile)
    const dims = readPngDimensions(converted)
    if (!dims) throw new AssetToolError('ASSET_TOOL_FAILED', `图片素材 ${input.outputPath} 转码结果不是有效 PNG`)
    writeAtomic(targetFile, converted)
    return dims
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

/**
 * Routes each tool to the first runner that supports it, preserving runner
 * ownership and close() semantics when multiple local/Host gateways coexist.
 */
export class CompositeAssetToolRunner implements AssetToolRunner {
  readonly id = 'composite'
  private readonly runners: AssetToolRunner[]

  constructor(runners: AssetToolRunner[]) {
    this.runners = runners
  }

  supports(toolName: string, provider?: string): boolean {
    return this.runners.some((runner) => !runner.supports || runner.supports(toolName, provider))
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    const runner = this.runners.find((item) => !item.supports || item.supports(request.toolName, request.provider))
    if (!runner) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `未找到支持工具 ${request.toolName} 的运行器`)
    }
    return runner.execute(request)
  }

  async close(): Promise<void> {
    for (const runner of this.runners) {
      try { await runner.close?.() } catch { /* best effort */ }
    }
  }
}

/**
 * Real tool runner that executes whitelisted local upstream tools through the
 * private AGPL bridge. Paid/API tools are never granted cost approval here.
 */
export class BridgeAssetToolRunner implements AssetToolRunner {
  readonly id = 'openmontage-bridge'
  private readonly options: BridgeAssetToolRunnerOptions
  private readonly allowTools: string[]
  private client: BridgeClient | null = null
  private startPromise: Promise<void> | null = null

  constructor(options: BridgeAssetToolRunnerOptions) {
    this.options = options
    this.allowTools = options.allowTools ?? ['diagram_gen', 'code_snippet']
  }

  supports(toolName: string): boolean {
    return this.allowTools.includes(toolName)
  }

  private async ensureClient(): Promise<BridgeClient> {
    if (this.client && this.client.currentState === 'ready') return this.client
    if (!this.startPromise) {
      const engineRoot = this.options.engineRoot
      if (!isAbsolute(engineRoot) || !isAbsolute(this.options.bridgeDir) || !isAbsolute(this.options.projectsDir)) {
        throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', 'Bridge 运行器配置路径必须为绝对路径')
      }
      const python = this.options.pythonPath ?? (process.platform === 'win32'
        ? join(engineRoot, 'venv', 'Scripts', 'python.exe')
        : join(engineRoot, 'venv', 'bin', 'python'))
      const bridgeScript = join(this.options.bridgeDir, 'bridge', 'openmontage_bridge.py')
      if (!existsSync(python) || !existsSync(bridgeScript)) {
        throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', '未找到可用的 OpenMontage Bridge 运行环境')
      }
      const client = new BridgeClient({
        command: python,
        args: [
          bridgeScript,
          '--engine-repo',
          join(engineRoot, 'repo'),
          '--projects-dir',
          this.options.projectsDir,
          '--allow-tools',
          this.allowTools.join(','),
        ],
        cwd: this.options.bridgeDir,
        engineCommit: this.options.engineCommit,
        requestTimeoutMs: this.options.requestTimeoutMs ?? 180_000,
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
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', 'OpenMontage Bridge 未就绪', true)
    }
    return this.client
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    if (!this.allowTools.includes(request.toolName)) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `工具 ${request.toolName} 未在允许清单中`)
    }
    const client = await this.ensureClient()
    const inputs: Record<string, unknown> = { ...request.inputs, output_path: request.outputPath }
    let raw: {
      success?: boolean
      data?: Record<string, unknown>
      artifacts?: unknown
      costUsd?: unknown
      durationSeconds?: unknown
      seed?: unknown
      model?: unknown
      fromCache?: unknown
    }
    try {
      raw = await client.request('tool.execute', {
        projectId: request.projectId,
        toolName: request.toolName,
        inputs,
      }, {
        ...(request.signal ? { signal: request.signal } : {}),
        timeoutMs: this.options.requestTimeoutMs ?? 180_000,
      })
    } catch (cause) {
      throw this.mapBridgeError(cause)
    }
    if (!raw || raw.success !== true) {
      throw new AssetToolError('ASSET_TOOL_FAILED', `上游工具 ${request.toolName} 未返回成功结果`, true)
    }
    const data = raw.data && typeof raw.data === 'object' ? raw.data : {}
    const rawArtifacts = Array.isArray(raw.artifacts) ? raw.artifacts.filter((item): item is string => typeof item === 'string') : []
    const dataOutput = typeof data.output === 'string' ? normalizeRelativeOutput(data.output) : ''
    const outputPath = normalizeRelativeOutput(rawArtifacts[0] ?? (dataOutput || request.outputPath))
    if (outputPath !== request.outputPath) {
      throw new AssetToolError('ASSET_TOOL_FAILED', `上游工具输出路径与请求不一致：${outputPath}`)
    }
    const costUsd = typeof raw.costUsd === 'number' && Number.isFinite(raw.costUsd) && raw.costUsd >= 0 ? raw.costUsd : 0
    const durationSeconds = typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds >= 0
      ? raw.durationSeconds
      : undefined
    const seed = typeof raw.seed === 'number' && Number.isInteger(raw.seed) ? raw.seed : undefined
    const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : undefined
    let resolution = typeof data.width === 'number' && typeof data.height === 'number'
      ? `${data.width}x${data.height}`
      : undefined
    let canvasAdaptedFrom: string | undefined
    const requestedTarget = request.targetResolution
    if (outputPath.toLowerCase().endsWith('.png')
      && requestedTarget
      && Number.isInteger(requestedTarget.width) && requestedTarget.width > 0
      && Number.isInteger(requestedTarget.height) && requestedTarget.height > 0) {
      const targetFile = safeProjectFile(request.projectRoot, outputPath)
      const original = readPngDimensions(readFileSync(targetFile))
      if (!original) {
        throw new AssetToolError('ASSET_TOOL_FAILED', `上游工具 ${request.toolName} 输出的图片不是有效 PNG`)
      }
      const adapted = normalizePngCanvas({
        projectRoot: request.projectRoot,
        outputPath,
        target: requestedTarget,
        ffmpegPath: this.options.ffmpegPath ?? 'ffmpeg',
      })
      resolution = `${adapted.width}x${adapted.height}`
      if (original.width !== adapted.width || original.height !== adapted.height) {
        canvasAdaptedFrom = `${original.width}x${original.height}`
      }
    }
    const outputBytes = readFileSync(safeProjectFile(request.projectRoot, outputPath))
    const extension = outputPath.toLowerCase().includes('.') ? outputPath.slice(outputPath.lastIndexOf('.') + 1) : ''
    const mimeType = extension === 'png' ? 'image/png'
      : extension === 'wav' ? 'audio/wav'
        : extension === 'mp4' ? 'video/mp4'
          : extension === 'mp3' ? 'audio/mpeg'
            : undefined
    const costMetadata = {
      networkUsed: false,
      costStatus: costUsd > 0 ? 'known' : 'local-zero',
      costNote: costUsd > 0
        ? 'OpenMontage Bridge 工具声明了费用，按声明金额入账'
        : '本机 OpenMontage Bridge 工具执行，工作台不产生付费 API 账单',
    }
    return {
      outputPath,
      artifacts: rawArtifacts,
      costUsd,
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(model ? { model } : {}),
      provider: request.provider,
      license: 'Tool-generated output produced by local OpenMontage tool execution',
      fromCache: raw.fromCache === true,
      generationSummary: `${request.toolName} executed via OpenMontage bridge (${request.provider})${canvasAdaptedFrom && requestedTarget ? `；画布由 ${canvasAdaptedFrom} 等比适配到 ${requestedTarget.width}x${requestedTarget.height}` : ''}`,
      ...(resolution ? { resolution } : {}),
      ...(extension ? { format: extension } : {}),
      ...(mimeType ? { mimeType } : {}),
      sha256: createHash('sha256').update(outputBytes).digest('hex'),
      sizeBytes: outputBytes.length,
      metadata: {
        ...(typeof data.method === 'string' ? { method: data.method } : {}),
        ...(canvasAdaptedFrom && requestedTarget
          ? {
              canvasAdaptedFrom,
              canvasTarget: `${requestedTarget.width}x${requestedTarget.height}`,
            }
          : {}),
        ...costMetadata,
      },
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

  private mapBridgeError(cause: unknown): AssetToolError {
    if (cause instanceof AssetToolError) return cause
    if (cause instanceof BridgeClientError) {
      const message = redactBridgeText(cause.message || cause.code)
      if (/COST|BUDGET|APPROVAL/i.test(cause.code)) {
        return new AssetToolError('ASSET_TOOL_COST_REQUIRED', `工具调用需要显式费用审批：${message}`, cause.retryable)
      }
      const unavailable = /UNAVAILABLE|NOT_ALLOWED|MISSING|STARTUP|EXITED|TIMEOUT/i.test(cause.code)
      return new AssetToolError(
        unavailable ? 'ASSET_TOOL_UNAVAILABLE' : 'ASSET_TOOL_FAILED',
        `上游工具执行失败（${cause.code}）：${message}`,
        cause.retryable || unavailable,
      )
    }
    return new AssetToolError(
      'ASSET_TOOL_FAILED',
      `上游工具执行失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
      true,
    )
  }
}
