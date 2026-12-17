import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import {
  OPENMONTAGE_RENDER_ASPECT_DIMENSIONS,
  OPENMONTAGE_RENDER_OUTPUT_ASPECTS,
  OPENMONTAGE_RENDER_RUNTIME_IDS,
  type OpenMontageRenderAspect,
  type OpenMontageRenderOutput,
  type OpenMontageRenderRuntimeCatalog,
  type OpenMontageRenderRuntimeId,
  type OpenMontageRenderRuntimeStatus,
  type OpenMontageRenderSourceSummary,
} from '../../shared/openmontage/batch'
import type { VideoProjectRepository } from '../storage/videoProjectRepository'
import type { ProjectWorkspaceService } from './ProjectWorkspace'
import { safeProjectFile } from './AssetTools'
import { selectByteRange, type DeliveryMediaResult } from './Delivery'

export class RenderOutputError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'RenderOutputError'
  }
}

export interface RenderOutputServiceOptions {
  repo: VideoProjectRepository
  workspace: ProjectWorkspaceService
  ffmpegPath?: string
  ffprobePath?: string
  previewMaxWidth?: number
  now?: () => string
  probeFfmpeg?: () => Promise<boolean>
}

export interface RenderCreateResult {
  output: OpenMontageRenderOutput
  reused: boolean
  source: OpenMontageRenderSourceSummary
}

export interface RenderMediaOptions {
  rangeHeader?: string | null
  download?: boolean
  head?: boolean
}

interface CommandOutput {
  stdout: string
  stderr: string
}

interface ProbedVideo {
  width: number
  height: number
  durationSeconds: number
  hasAudio: boolean
}

interface ResolvedSource {
  absPath: string
  summary: OpenMontageRenderSourceSummary
  probe: ProbedVideo
}

interface SourceCandidate {
  absPath: string
  relativePath: string
  sizeBytes: number
  mtimeMs: number
}

const UNSUPPORTED_RUNTIME_REASONS: Record<'hyperframes' | '3d', string> = {
  hyperframes: 'HyperFrames runtime 尚未完成端到端验证，未开放选择',
  '3d': '3D 渲染 runtime 尚未完成端到端验证，未开放选择',
}

const RUNTIME_LABELS: Record<OpenMontageRenderRuntimeId, string> = {
  'local-ffmpeg': '本地 FFmpeg 转码',
  hyperframes: 'HyperFrames 渲染',
  '3d': '3D 渲染',
}

export class RenderOutputService {
  private readonly ffmpegPath: string
  private readonly ffprobePath: string
  private readonly previewMaxWidth: number
  private readonly now: () => string
  private readonly probeFfmpeg: () => Promise<boolean>

  constructor(private readonly options: RenderOutputServiceOptions) {
    this.ffmpegPath = options.ffmpegPath ?? 'ffmpeg'
    this.ffprobePath = options.ffprobePath ?? 'ffprobe'
    this.previewMaxWidth = options.previewMaxWidth ?? 640
    this.now = options.now ?? (() => new Date().toISOString())
    this.probeFfmpeg = options.probeFfmpeg ?? (() => this.defaultProbeFfmpeg())
  }

  async getRuntimeCatalog(): Promise<OpenMontageRenderRuntimeCatalog> {
    const available = await this.isFfmpegAvailable()
    const checkedAt = this.now()
    const local: OpenMontageRenderRuntimeStatus = {
      id: 'local-ffmpeg',
      label: RUNTIME_LABELS['local-ffmpeg'],
      kind: 'video',
      implemented: true,
      verified: available,
      selectable: available,
      reason: available ? null : '本机未检测到可用的 FFmpeg，无法生成预览与多比例成片',
      checkedAt,
    }
    const hyperframes: OpenMontageRenderRuntimeStatus = {
      id: 'hyperframes',
      label: RUNTIME_LABELS.hyperframes,
      kind: 'video',
      implemented: false,
      verified: false,
      selectable: false,
      reason: UNSUPPORTED_RUNTIME_REASONS.hyperframes,
      checkedAt,
    }
    const threeD: OpenMontageRenderRuntimeStatus = {
      id: '3d',
      label: RUNTIME_LABELS['3d'],
      kind: '3d',
      implemented: false,
      verified: false,
      selectable: false,
      reason: UNSUPPORTED_RUNTIME_REASONS['3d'],
      checkedAt,
    }
    return {
      runtimes: [local, hyperframes, threeD],
      defaultRuntime: available ? 'local-ffmpeg' : null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    }
  }

  async listProjectRenderOutputs(projectId: string): Promise<{
    projectId: string
    catalog: OpenMontageRenderRuntimeCatalog
    outputs: OpenMontageRenderOutput[]
    source: OpenMontageRenderSourceSummary | null
  }> {
    this.requireProject(projectId)
    const catalog = await this.getRuntimeCatalog()
    const outputs = this.options.repo.listRenderOutputs(projectId)
    let source: OpenMontageRenderSourceSummary | null = null
    if (catalog.defaultRuntime) {
      try {
        const resolved = await this.resolveSourceVideo(projectId)
        source = resolved.summary
      } catch {
        source = null
      }
    }
    return { projectId, catalog, outputs, source }
  }

  async createPreview(projectId: string, input: { runtime?: unknown } = {}): Promise<RenderCreateResult> {
    this.requireProject(projectId)
    const runtime = await this.resolveRuntime(input.runtime)
    const projectDir = this.getProjectDir(projectId)
    const source = await this.resolveSourceVideo(projectId)
    const existing = this.findReusableOutput(projectDir, projectId, 'preview', runtime, 'source', source.summary.sha256)
    if (existing) return { output: existing, reused: true, source: source.summary }

    const requestedWidth = Math.min(this.previewMaxWidth, source.probe.width)
    const targetWidth = Math.max(2, requestedWidth - (requestedWidth % 2))
    const fileName = `preview-${source.summary.sha256.slice(0, 12)}.mp4`
    const relativePath = `renders/advanced/${fileName}`
    const vf = `scale=${targetWidth}:-2:flags=lanczos`
    return this.generateOutput({
      projectId,
      projectDir,
      source,
      kind: 'preview',
      runtime,
      aspect: 'source',
      label: `低码率预览 ${targetWidth}px`,
      fileName,
      relativePath,
      vf,
      crf: 28,
      audioBitrate: '96k',
      failureCode: 'RENDER_PREVIEW_FAILED',
      failureMessage: '本地预览转码失败',
      eventType: 'render.preview.created',
      verifyOutput: null,
    })
  }

  async createAspectOutput(
    projectId: string,
    input: { runtime?: unknown; aspect?: unknown } = {},
  ): Promise<RenderCreateResult> {
    this.requireProject(projectId)
    const runtime = await this.resolveRuntime(input.runtime)
    const aspect = this.requireAspect(input.aspect)
    const projectDir = this.getProjectDir(projectId)
    const source = await this.resolveSourceVideo(projectId)
    const existing = this.findReusableOutput(projectDir, projectId, 'aspect', runtime, aspect, source.summary.sha256)
    if (existing) return { output: existing, reused: true, source: source.summary }

    const dims = OPENMONTAGE_RENDER_ASPECT_DIMENSIONS[aspect]
    const fileName = `aspect-${aspect.replace(':', 'x')}-${source.summary.sha256.slice(0, 12)}.mp4`
    const relativePath = `renders/advanced/${fileName}`
    const vf = `scale=${dims.width}:${dims.height}:force_original_aspect_ratio=increase,crop=${dims.width}:${dims.height},setsar=1`
    return this.generateOutput({
      projectId,
      projectDir,
      source,
      kind: 'aspect',
      runtime,
      aspect,
      label: `${aspect} 多比例成片`,
      fileName,
      relativePath,
      vf,
      crf: 26,
      audioBitrate: '128k',
      failureCode: 'RENDER_ASPECT_FAILED',
      failureMessage: `${aspect} 多比例成片转码失败`,
      eventType: 'render.aspect.created',
      verifyOutput: { width: dims.width, height: dims.height, failureCode: 'RENDER_ASPECT_FAILED' },
    })
  }

  getRenderMedia(projectId: string, outputId: string, options: RenderMediaOptions = {}): DeliveryMediaResult {
    this.requireProject(projectId)
    if (typeof outputId !== 'string' || !outputId.trim() || outputId.length > 200) {
      throw new RenderOutputError('RENDER_OUTPUT_NOT_FOUND', '渲染输出不存在')
    }
    const record = this.options.repo.getRenderOutput(outputId.trim())
    if (!record || record.projectId !== projectId) {
      throw new RenderOutputError('RENDER_OUTPUT_NOT_FOUND', '渲染输出不存在')
    }
    const projectDir = this.getProjectDir(projectId)
    let absPath: string
    try {
      absPath = safeProjectFile(projectDir, record.relativePath)
    } catch {
      throw new RenderOutputError('RENDER_PATH_UNSAFE', '渲染输出路径超出项目目录')
    }
    if (!existsSync(absPath) || !lstatSync(absPath).isFile()) {
      throw new RenderOutputError('RENDER_OUTPUT_FILE_MISSING', '渲染输出文件不存在，请重新生成', { outputId: record.id })
    }
    const bytes = readFileSync(absPath)
    const selection = selectByteRange(bytes, options.rangeHeader)
    const headers: Record<string, string> = {
      ...selection.headers,
      'Content-Type': selection.status === 416 ? 'application/json; charset=utf-8' : record.mimeType || 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (options.download === true && selection.status !== 416) {
      const safeName = record.fileName.replace(/["\\\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    if (selection.status === 416) {
      const body = options.head === true
        ? Buffer.alloc(0)
        : Buffer.from(JSON.stringify({ error: '请求的字节范围无效', totalBytes: selection.total }), 'utf8')
      headers['Content-Length'] = String(body.length)
      return { status: 416, headers, body }
    }
    return {
      status: selection.status,
      headers,
      body: options.head === true ? Buffer.alloc(0) : selection.body,
    }
  }

  private async generateOutput(input: {
    projectId: string
    projectDir: string
    source: ResolvedSource
    kind: 'preview' | 'aspect'
    runtime: OpenMontageRenderRuntimeId
    aspect: OpenMontageRenderAspect | 'source'
    label: string
    fileName: string
    relativePath: string
    vf: string
    crf: number
    audioBitrate: string
    failureCode: string
    failureMessage: string
    eventType: string
    verifyOutput: { width: number; height: number; failureCode: string } | null
  }): Promise<RenderCreateResult> {
    let finalAbs: string
    try {
      finalAbs = safeProjectFile(input.projectDir, input.relativePath)
    } catch {
      throw new RenderOutputError('RENDER_PATH_UNSAFE', '渲染输出路径超出项目目录')
    }
    mkdirSync(dirname(finalAbs), { recursive: true })
    const tempAbs = join(dirname(finalAbs), `.tmp-${randomUUID()}.mp4`)
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      input.source.absPath,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-vf',
      input.vf,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(input.crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      input.audioBitrate,
      tempAbs,
    ]
    try {
      await runCommand(this.ffmpegPath, args)
    } catch (cause) {
      safeUnlink(tempAbs)
      throw new RenderOutputError(input.failureCode, input.failureMessage, {
        stage: 'ffmpeg',
        stderrTail: commandErrorTail(cause),
      })
    }
    let probed: ProbedVideo
    try {
      probed = await this.ffprobeVideo(tempAbs)
    } catch (cause) {
      safeUnlink(tempAbs)
      throw new RenderOutputError(input.failureCode, `${input.failureMessage}（输出视频校验失败）`, {
        stage: 'ffprobe',
        stderrTail: commandErrorTail(cause),
      })
    }
    if (input.verifyOutput && (probed.width !== input.verifyOutput.width || probed.height !== input.verifyOutput.height)) {
      safeUnlink(tempAbs)
      throw new RenderOutputError(input.verifyOutput.failureCode, '输出尺寸与目标比例不一致', {
        expectedWidth: input.verifyOutput.width,
        expectedHeight: input.verifyOutput.height,
        actualWidth: probed.width,
        actualHeight: probed.height,
      })
    }
    const tempSize = statSize(tempAbs)
    if (tempSize <= 0) {
      safeUnlink(tempAbs)
      throw new RenderOutputError(input.failureCode, `${input.failureMessage}（输出文件为空）`)
    }
    if (existsSync(finalAbs)) safeUnlink(finalAbs)
    renameSync(tempAbs, finalAbs)
    const sha256 = await hashFile(finalAbs)
    const sizeBytes = statSize(finalAbs)
    const createdAt = this.now()
    try {
      const output = this.options.repo.createRenderOutput({
        projectId: input.projectId,
        kind: input.kind,
        runtime: input.runtime,
        aspect: input.aspect,
        label: input.label,
        width: probed.width,
        height: probed.height,
        durationSeconds: probed.durationSeconds,
        mimeType: 'video/mp4',
        fileName: input.fileName,
        relativePath: input.relativePath,
        sizeBytes,
        sha256,
        sourceSha256: input.source.summary.sha256,
        createdAt,
      })
      try {
        this.options.repo.appendEvent({
          projectId: input.projectId,
          eventType: input.eventType,
          payload: {
            outputId: output.id,
            runtime: output.runtime,
            kind: output.kind,
            aspect: output.aspect,
            width: output.width,
            height: output.height,
            durationSeconds: output.durationSeconds,
            sizeBytes: output.sizeBytes,
            sha256: output.sha256,
            sourceSha256: output.sourceSha256,
            paidCalls: false,
            remoteCalls: 0,
          },
        })
      } catch {
        // Event projection is best-effort; the render output file and record are already durable.
      }
      return { output, reused: false, source: input.source.summary }
    } catch (cause) {
      const existing = this.options.repo.findRenderOutput(
        input.projectId,
        input.kind,
        input.runtime,
        input.aspect,
        input.source.summary.sha256,
      )
      if (existing && existsSync(finalAbs)) {
        return { output: existing, reused: true, source: input.source.summary }
      }
      throw cause
    }
  }

  private findReusableOutput(
    projectDir: string,
    projectId: string,
    kind: 'preview' | 'aspect',
    runtime: OpenMontageRenderRuntimeId,
    aspect: OpenMontageRenderAspect | 'source',
    sourceSha256: string,
  ): OpenMontageRenderOutput | null {
    const existing = this.options.repo.findRenderOutput(projectId, kind, runtime, aspect, sourceSha256)
    if (!existing) return null
    try {
      const abs = safeProjectFile(projectDir, existing.relativePath)
      if (existsSync(abs) && lstatSync(abs).isFile() && statSize(abs) > 0) return existing
    } catch {
      // Fall through and regenerate after dropping the stale record.
    }
    this.options.repo.deleteRenderOutput(existing.id)
    return null
  }

  private async resolveRuntime(requested: unknown): Promise<OpenMontageRenderRuntimeId> {
    if (requested === undefined || requested === null || requested === '') return 'local-ffmpeg'
    if (typeof requested !== 'string') {
      throw new RenderOutputError('RENDER_INVALID_INPUT', 'runtime 必须为字符串')
    }
    const runtime = requested.trim()
    if (!OPENMONTAGE_RENDER_RUNTIME_IDS.includes(runtime as OpenMontageRenderRuntimeId)) {
      throw new RenderOutputError('RENDER_INVALID_INPUT', `不支持的渲染 runtime: ${runtime}`)
    }
    const typed = runtime as OpenMontageRenderRuntimeId
    if (typed !== 'local-ffmpeg') {
      throw new RenderOutputError('RENDER_RUNTIME_UNVERIFIED', UNSUPPORTED_RUNTIME_REASONS[typed], {
        runtime: typed,
        verified: false,
      })
    }
    const catalog = await this.getRuntimeCatalog()
    const status = catalog.runtimes.find((item) => item.id === 'local-ffmpeg')
    if (!status?.verified || !status.selectable) {
      throw new RenderOutputError('RENDER_RUNTIME_UNAVAILABLE', status?.reason ?? '本地 FFmpeg 渲染不可用', {
        runtime: typed,
      })
    }
    return typed
  }

  private requireAspect(value: unknown): OpenMontageRenderAspect {
    if (typeof value !== 'string') {
      throw new RenderOutputError('RENDER_INVALID_ASPECT', 'aspect 必须为 16:9、9:16 或 1:1')
    }
    const aspect = value.trim()
    if (!OPENMONTAGE_RENDER_OUTPUT_ASPECTS.includes(aspect as OpenMontageRenderAspect)) {
      throw new RenderOutputError('RENDER_INVALID_ASPECT', `不支持的画面比例: ${aspect}`, {
        allowed: [...OPENMONTAGE_RENDER_OUTPUT_ASPECTS],
      })
    }
    return aspect as OpenMontageRenderAspect
  }

  private async resolveSourceVideo(projectId: string): Promise<ResolvedSource> {
    const projectDir = this.getProjectDir(projectId)
    const candidate = this.findLatestRenderedVideo(projectDir)
    if (!candidate) {
      throw new RenderOutputError('RENDER_OUTPUT_NOT_READY', '项目还没有可用的本地渲染成片（请先完成本地渲染）', { projectId })
    }
    let probe: ProbedVideo
    try {
      probe = await this.ffprobeVideo(candidate.absPath)
    } catch (cause) {
      throw new RenderOutputError('RENDER_OUTPUT_NOT_READY', '项目渲染成片无法解析为有效视频', {
        relativePath: candidate.relativePath,
        stderrTail: commandErrorTail(cause),
      })
    }
    const sha256 = await hashFile(candidate.absPath)
    return {
      absPath: candidate.absPath,
      probe,
      summary: {
        relativePath: candidate.relativePath,
        width: probe.width,
        height: probe.height,
        durationSeconds: probe.durationSeconds,
        sizeBytes: candidate.sizeBytes,
        sha256,
      },
    }
  }

  private findLatestRenderedVideo(projectDir: string): SourceCandidate | null {
    const rendersDir = join(projectDir, 'renders')
    if (!existsSync(rendersDir)) return null
    let rendersStat
    try {
      rendersStat = lstatSync(rendersDir)
    } catch {
      return null
    }
    if (!rendersStat.isDirectory() || rendersStat.isSymbolicLink()) return null
    let best: SourceCandidate | null = null
    const visit = (dirAbs: string, depth: number): void => {
      if (depth > 6) return
      let entries
      try {
        entries = readdirSync(dirAbs, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        const abs = join(dirAbs, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          if (depth === 0 && entry.name === 'advanced') continue
          visit(abs, depth + 1)
          continue
        }
        if (!entry.isFile()) continue
        if (!entry.name.toLowerCase().endsWith('.mp4')) continue
        let stat
        try {
          stat = statSync(abs)
        } catch {
          continue
        }
        if (!stat.isFile() || stat.size <= 0) continue
        const rel = relative(projectDir, abs).split(sep).join('/')
        if (!best || stat.mtimeMs > best.mtimeMs || (stat.mtimeMs === best.mtimeMs && rel > best.relativePath)) {
          best = { absPath: abs, relativePath: rel, sizeBytes: stat.size, mtimeMs: stat.mtimeMs }
        }
      }
    }
    visit(rendersDir, 0)
    return best
  }

  private async ffprobeVideo(absPath: string): Promise<ProbedVideo> {
    const result = await runCommand(this.ffprobePath, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      absPath,
    ])
    let parsed: {
      streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>
      format?: { duration?: string }
    }
    try {
      parsed = JSON.parse(result.stdout) as typeof parsed
    } catch {
      throw new Error('ffprobe output is not valid JSON')
    }
    const streams = Array.isArray(parsed.streams) ? parsed.streams : []
    const video = streams.find((stream) => stream.codec_type === 'video')
    if (!video) throw new Error('no video stream found')
    const width = Number(video.width)
    const height = Number(video.height)
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new Error('video stream dimensions are invalid')
    }
    const durationRaw = parsed.format?.duration ?? video.duration
    const durationSeconds = Number(durationRaw)
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error('video duration is invalid')
    }
    return {
      width,
      height,
      durationSeconds,
      hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
    }
  }

  private async isFfmpegAvailable(): Promise<boolean> {
    try {
      return await this.probeFfmpeg()
    } catch {
      return false
    }
  }

  private async defaultProbeFfmpeg(): Promise<boolean> {
    try {
      const result = await runCommand(this.ffmpegPath, ['-hide_banner', '-version'])
      return result.stdout.includes('ffmpeg version')
    } catch {
      return false
    }
  }

  private requireProject(projectId: string): void {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new RenderOutputError('RENDER_INVALID_INPUT', '缺少项目 ID')
    }
    const project = this.options.repo.getProject(projectId)
    if (!project) throw new RenderOutputError('RENDER_PROJECT_NOT_FOUND', '视频项目不存在', { projectId })
  }

  private getProjectDir(projectId: string): string {
    try {
      const dir = this.options.workspace.getProjectDir(projectId)
      if (!existsSync(dir)) throw new Error('project workspace is missing')
      return dir
    } catch {
      throw new RenderOutputError('RENDER_WORKSPACE_UNAVAILABLE', '项目工作区不可用，无法处理渲染成片', { projectId })
    }
  }
}

function runCommand(file: string, args: string[]): Promise<CommandOutput> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(file, args, { windowsHide: true, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const enriched = error as Error & { stderr?: string; stdout?: string }
        enriched.stderr = typeof stderr === 'string' && stderr ? stderr : enriched.stderr
        enriched.stdout = typeof stdout === 'string' && stdout ? stdout : enriched.stdout
        rejectPromise(enriched)
        return
      }
      resolvePromise({
        stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
        stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
      })
    })
  })
}

function commandErrorTail(cause: unknown): string {
  const error = cause as { stderr?: unknown; message?: unknown } | null
  const raw = typeof error?.stderr === 'string' && error.stderr.trim()
    ? error.stderr
    : typeof error?.message === 'string'
      ? error.message
      : String(cause)
  return raw.trim().slice(-300)
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', (error) => rejectPromise(error))
    stream.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

function statSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

function safeUnlink(path: string): void {
  try {
    rmSync(path, { force: true })
  } catch {
    // Best-effort cleanup for temporary/partial files.
  }
}
