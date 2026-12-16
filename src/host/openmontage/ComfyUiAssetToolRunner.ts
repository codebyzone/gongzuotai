import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyComfyWorkflowMapping, validateComfyApiWorkflow } from '../imagegen/ComfyUIProvider'
import { probeMp4 } from '../muse/MuseMediaService'
import { SerialGate } from '../queue/SerialGate'
import { encodeFramesToMp4 } from '../videogen/encoder'
import { redactBridgeText } from './BridgeClient'
import {
  AssetToolError,
  safeProjectFile,
  writeAtomic,
  writeMappedPng,
  type AssetToolRequest,
  type AssetToolResult,
  type AssetToolRunner,
} from './AssetTools'
import {
  COMFYUI_CANCEL_NOTE,
  COMFYUI_CANCEL_SUPPORTED,
  comfyUiProviderId,
  comfyUiWorkflowMatchesBackend,
  comfyUiWorkflowOutputKind,
  comfyUiWorkflowToolKind,
  inspectComfyUiEnvironment,
  parseComfyUiProviderId,
  resolveComfyUiBackend,
  type ComfyUiSettingsSource,
  type ComfyUiWorkflowSource,
  type ResolvedComfyUiBackend,
} from './ComfyUiWorkflowSupport'
import type { ComicWorkflowRecord } from '../../shared/comic/types'

export interface ComfyUiAssetToolRunnerOptions {
  settings: ComfyUiSettingsSource
  workflows: ComfyUiWorkflowSource
  scheduler?: ComfyUiResourceScheduler
  ffmpegPath?: string
  /** Overall generation deadline including queue wait; default 10 minutes. */
  timeoutMs?: number
  inspectTimeoutMs?: number
  pollIntervalMs?: number
}

type ComfyMediaKind = 'png' | 'jpeg' | 'webp' | 'mp4' | 'other'

interface ComfyOutputFile {
  filename: string
  subfolder: string
  type: string
  data: Buffer
}

const MAX_VIDEO_FRAMES = 1200
const MAX_IMAGE_OUTPUTS = 1
const MAX_SEED = 0xffffffff
const MODEL_INPUT_KEY_PATTERN = /(?:ckpt|checkpoint|unet|diffusion|model|clip_name|clip_vision|clip_projection|projection|vae|lora|control_net|controlnet|gligen|style|upscale|encoder)$/i
const MODEL_FILE_PATTERN = /\.(?:safetensors|ckpt|pt|pth|bin|gguf|sft)$/i

/** Per-ComfyUI-server serial FIFO gate so local GPU inference never overlaps. */
export class ComfyUiResourceScheduler {
  private readonly gates = new Map<string, SerialGate>()

  private gateFor(server: string): SerialGate {
    const key = server.trim().replace(/\/+$/, '')
    let gate = this.gates.get(key)
    if (!gate) {
      gate = new SerialGate()
      this.gates.set(key, gate)
    }
    return gate
  }

  run<T>(server: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.gateFor(server).run(fn, signal)
  }

  isBusy(server: string): boolean {
    return this.gateFor(server).isBusy
  }

  waitingCount(server: string): number {
    return this.gateFor(server).waitingCount
  }
}

function cancelledError(): AssetToolError {
  return new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 生成已取消：${COMFYUI_CANCEL_NOTE}`, false)
}

function timeoutError(timeoutMs: number): AssetToolError {
  return new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 生成超时（>${timeoutMs}ms），已停止本地等待且不会自动重复提交`, true)
}

function redactError(cause: unknown): string {
  return redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 240)
}

function positiveNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  if (typeof value === 'string' && !value.trim()) return undefined
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

function integerInRange(value: unknown, min: number, max: number): number | undefined {
  const n = positiveNumber(value)
  if (n === undefined) return undefined
  const rounded = Math.trunc(n)
  return rounded >= min && rounded <= max ? rounded : undefined
}

function requestedSeed(request: AssetToolRequest): number {
  for (const key of ['seed', 'noise_seed']) {
    const n = Number(request.inputs[key])
    if (Number.isFinite(n) && n >= 0 && n <= MAX_SEED) return Math.trunc(n)
  }
  return Math.floor(Math.random() * (MAX_SEED + 1))
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

function isUnauthorizedPrivateReference(key: string, value: unknown): boolean {
  if (!hasMeaningfulValue(value)) return false
  const normalized = key.trim().toLowerCase().replace(/[-\s]/g, '_')
  return /^images?$/.test(normalized)
    || normalized.startsWith('image_')
    || /(^|_)(reference|style|character)(_|$)/.test(normalized)
    || normalized.endsWith('_data_url')
    || normalized.endsWith('dataurl')
}

function detectMediaKind(buffer: Buffer): ComfyMediaKind {
  if (buffer.length >= 8
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'mp4'
  return 'other'
}

function isMp4Buffer(buffer: Buffer): boolean {
  return detectMediaKind(buffer) === 'mp4'
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(cancelledError())
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(cancelledError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function modelNamesOf(workflow: Record<string, unknown>): string[] {
  const checked = validateComfyApiWorkflow(workflow)
  if (!checked.ok) return []
  const names = new Set<string>()
  for (const node of Object.values(checked.nodes)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string' || !value.trim()) continue
      if (MODEL_INPUT_KEY_PATTERN.test(key) || MODEL_FILE_PATTERN.test(value.trim())) {
        names.add(value.trim())
      }
    }
  }
  return Array.from(names)
}

/**
 * OpenMontage image_selector/video_selector runner backed by a user-configured
 * local ComfyUI server and one explicitly configured, verified workflow.
 * It never builds ad-hoc workflows, never uploads private reference assets,
 * serializes per-server GPU work, and validates GPU/node/model availability and
 * actual output format before reporting success.
 */
export class ComfyUiAssetToolRunner implements AssetToolRunner {
  readonly id = 'host-comfyui-gateway'
  private readonly options: ComfyUiAssetToolRunnerOptions
  private readonly scheduler: ComfyUiResourceScheduler

  constructor(options: ComfyUiAssetToolRunnerOptions) {
    this.options = options
    this.scheduler = options.scheduler ?? new ComfyUiResourceScheduler()
  }

  supports(toolName: string, provider?: string): boolean {
    if (!comfyUiWorkflowToolKind(toolName)) return false
    return provider === undefined || parseComfyUiProviderId(provider) !== null
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    const toolKind = comfyUiWorkflowToolKind(request.toolName)
    if (!toolKind) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `ComfyUI 运行器不支持工具 ${request.toolName}`)
    }
    const parsed = parseComfyUiProviderId(request.provider)
    if (!parsed) {
      throw new AssetToolError(
        'ASSET_TOOL_UNAVAILABLE',
        'ComfyUI 运行器仅支持 comfyui:<backendId>:<workflowId> provider，未执行任何外部调用',
      )
    }
    const backend = resolveComfyUiBackend(this.options.settings, parsed.backendId)
    if (!backend) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `未找到已配置的 ComfyUI 后端 ${parsed.backendId}，请先在设置中心配置 ComfyUI 服务`)
    }
    const workflow = this.options.workflows.getWorkflow(parsed.workflowId)
    if (!workflow) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `未找到已配置的 ComfyUI 工作流 ${parsed.workflowId}；仅允许执行已配置工作流`)
    }
    this.validateWorkflow(backend, workflow, toolKind)
    this.rejectUnauthorizedPrivateInputs(request)

    const promptRaw = typeof request.inputs.prompt === 'string' ? request.inputs.prompt.trim() : ''
    const prompt = promptRaw || request.description.trim()
    if (!prompt) throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI 提示词不能为空')

    const mapping = workflow.mapping
    const seed = requestedSeed(request)
    const width = integerInRange(request.targetResolution?.width ?? request.inputs.width, 1, 16_384)
    const height = integerInRange(request.targetResolution?.height ?? request.inputs.height, 1, 16_384)
    const steps = integerInRange(request.inputs.steps, 1, 500)
    const cfg = positiveNumber(request.inputs.cfg)
    const denoiseRaw = Number(request.inputs.denoise)
    const denoise = Number.isFinite(denoiseRaw) && denoiseRaw > 0 && denoiseRaw <= 1 ? denoiseRaw : undefined
    const negativeRaw = typeof request.inputs.negative_prompt === 'string'
      ? request.inputs.negative_prompt
      : typeof request.inputs.negativePrompt === 'string'
        ? request.inputs.negativePrompt
        : undefined
    const fittedFps = toolKind === 'video'
      ? integerInRange(
          mapping.fps ?? request.inputs.fps ?? request.inputs.frame_rate,
          1,
          120,
        ) ?? 24
      : undefined
    let frameCount: number | undefined
    if (toolKind === 'video') {
      const explicitFrames = integerInRange(request.inputs.frame_count ?? request.inputs.frameCount, 1, MAX_VIDEO_FRAMES)
      const durationSeconds = positiveNumber(request.inputs.duration)
      if (explicitFrames !== undefined) {
        frameCount = explicitFrames
      } else if (durationSeconds !== undefined) {
        frameCount = Math.max(1, Math.min(MAX_VIDEO_FRAMES, Math.round(durationSeconds * (fittedFps ?? 24))))
      }
    }

    let prepared: Record<string, unknown>
    try {
      prepared = applyComfyWorkflowMapping(workflow.workflow, mapping, {
        positivePrompt: prompt,
        negativePrompt: typeof negativeRaw === 'string' && negativeRaw.trim() ? negativeRaw.trim() : undefined,
        width,
        height,
        seed,
        steps,
        cfg,
        denoise,
        ...(frameCount !== undefined ? { frameCount } : {}),
        ...(fittedFps !== undefined ? { fps: fittedFps } : {}),
      })
    } catch (cause) {
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 工作流映射失败：${redactError(cause)}`, false)
    }

    const timeoutMs = this.options.timeoutMs ?? 600_000
    const inspectTimeoutMs = this.options.inspectTimeoutMs ?? 5_000
    const pollIntervalMs = this.options.pollIntervalMs ?? 2_000
    const startedAt = Date.now()
    const deadline = startedAt + timeoutMs
    const internalAbort = new AbortController()
    let timedOut = false
    const onExternalAbort = () => internalAbort.abort()
    if (request.signal?.aborted) throw cancelledError()
    request.signal?.addEventListener('abort', onExternalAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      internalAbort.abort()
    }, timeoutMs)
    try {
      return await this.scheduler.run(backend.server, async () => {
        if (request.signal?.aborted) throw cancelledError()
        if (timedOut || Date.now() >= deadline) throw timeoutError(timeoutMs)
        const inspection = await inspectComfyUiEnvironment({
          server: backend.server,
          workflow: workflow.workflow,
          label: workflow.name,
          timeoutMs: Math.min(inspectTimeoutMs, Math.max(1, deadline - Date.now())),
          signal: internalAbort.signal,
        })
        if (request.signal?.aborted) throw cancelledError()
        if (timedOut) throw timeoutError(timeoutMs)
        if (!inspection.ok) {
          const detail = inspection.messages.join('；') || 'ComfyUI 环境检查未通过'
          if (!inspection.reachable) {
            throw new AssetToolError('ASSET_TOOL_FAILED', detail, true)
          }
          throw new AssetToolError('ASSET_TOOL_FAILED', detail, false)
        }
        const promptId = await this.submitWorkflow(
          backend.server,
          prepared,
          internalAbort.signal,
          deadline,
          timeoutMs,
        )
        const entry = await this.pollHistory(
          backend.server,
          promptId,
          internalAbort.signal,
          deadline,
          timeoutMs,
          pollIntervalMs,
          request.signal,
        )
        const outputs = await this.fetchOutputs(
          backend.server,
          entry,
          mapping.outputNodeIds,
          internalAbort.signal,
          deadline,
          timeoutMs,
        )
        if (request.signal?.aborted) throw cancelledError()
        if (timedOut) throw timeoutError(timeoutMs)
        const elapsedMs = Date.now() - startedAt
        return toolKind === 'image'
          ? this.writeImageResult(request, backend, workflow, outputs, { seed, promptId, elapsedMs, width, height })
          : await this.writeVideoResult(request, backend, workflow, outputs, {
              seed,
              promptId,
              elapsedMs,
              fps: fittedFps ?? 24,
              frameCount,
            })
      }, internalAbort.signal)
    } catch (cause) {
      if (cause instanceof AssetToolError) {
        if (request.signal?.aborted) throw cancelledError()
        if (timedOut) throw timeoutError(timeoutMs)
        throw cause
      }
      if (request.signal?.aborted) throw cancelledError()
      if (timedOut) throw timeoutError(timeoutMs)
      const message = redactError(cause)
      if (/任务已取消/.test(message)) throw cancelledError()
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 生成失败：${message}`, true)
    } finally {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onExternalAbort)
    }
  }

  private validateWorkflow(backend: ResolvedComfyUiBackend, workflow: ComicWorkflowRecord, toolKind: 'image' | 'video'): void {
    if (!workflow.enabled) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `ComfyUI 工作流「${workflow.name}」尚未启用，请先核验并启用`)
    }
    if (!workflow.verified) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `ComfyUI 工作流「${workflow.name}」尚未通过节点核验，请先验证并启用`)
    }
    if (!comfyUiWorkflowMatchesBackend(workflow, backend.backendId)) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `ComfyUI 工作流「${workflow.name}」绑定了其他后端，不能用于后端 ${backend.backendId}`)
    }
    if (comfyUiWorkflowOutputKind(workflow) !== toolKind) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `ComfyUI 工作流「${workflow.name}」输出类型 ${comfyUiWorkflowOutputKind(workflow)} 与工具 ${toolKind} 不匹配`)
    }
    const checked = validateComfyApiWorkflow(workflow.workflow)
    if (!checked.ok) {
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 工作流配置无效：${checked.message}`, false)
    }
    const positiveRef = workflow.mapping?.inputs?.positivePrompt
    if (!positiveRef?.nodeId || !positiveRef.input || !checked.nodes[positiveRef.nodeId]) {
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 工作流「${workflow.name}」映射的正向提示词节点不存在`, false)
    }
  }

  private rejectUnauthorizedPrivateInputs(request: AssetToolRequest): void {
    for (const [key, value] of Object.entries(request.inputs)) {
      if (isUnauthorizedPrivateReference(key, value)) {
        throw new AssetToolError(
          'ASSET_TOOL_UNAVAILABLE',
          `ComfyUI 运行器不会上传未经授权或私有参考素材（检测到 inputs.${key}）；请使用不含私有输入且已配置的工作流`,
        )
      }
    }
  }

  private async fetchWithDeadline(
    url: string,
    init: RequestInit,
    signal: AbortSignal,
    deadline: number,
    timeoutMs: number,
  ): Promise<Response> {
    if (signal.aborted) throw cancelledError()
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw timeoutError(timeoutMs)
    const perRequest = AbortSignal.timeout(Math.max(1, Math.min(remaining, 30_000)))
    const combined = AbortSignal.any([signal, perRequest])
    try {
      return await fetch(url, { ...init, signal: combined })
    } catch (cause) {
      if (signal.aborted) throw cancelledError()
      if (Date.now() >= deadline) throw timeoutError(timeoutMs)
      if (cause instanceof Error && cause.name === 'TimeoutError') {
        throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 请求超时：${url}`, true)
      }
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 请求失败：${redactError(cause)}`, true)
    }
  }

  private async submitWorkflow(
    server: string,
    prepared: Record<string, unknown>,
    signal: AbortSignal,
    deadline: number,
    timeoutMs: number,
  ): Promise<string> {
    const response = await this.fetchWithDeadline(
      `${server}/prompt`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: prepared }),
      },
      signal,
      deadline,
      timeoutMs,
    )
    let json: Record<string, unknown> = {}
    try {
      const parsed = await response.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed as Record<string, unknown>
    } catch {
      json = {}
    }
    if (!response.ok) {
      const errorRecord = json.error && typeof json.error === 'object' ? json.error as Record<string, unknown> : null
      const detail = errorRecord && typeof errorRecord.message === 'string'
        ? errorRecord.message
        : (typeof json.error === 'string' ? json.error : `HTTP ${response.status}`)
      const nodeErrors = json.node_errors && typeof json.node_errors === 'object'
        ? Object.keys(json.node_errors as Record<string, unknown>).slice(0, 5).join(', ')
        : ''
      const suffix = nodeErrors ? `（节点错误：${nodeErrors}）` : ''
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `ComfyUI 拒绝工作流（HTTP ${response.status}）：${redactBridgeText(detail).slice(0, 200)}${suffix}；请检查模型与节点兼容性`,
        response.status >= 500,
      )
    }
    if (json.error) {
      const errorRecord = typeof json.error === 'object' ? json.error as Record<string, unknown> : null
      const detail = errorRecord && typeof errorRecord.message === 'string' ? errorRecord.message : '工作流被拒绝'
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 拒绝工作流：${redactBridgeText(detail).slice(0, 200)}`, false)
    }
    const promptId = typeof json.prompt_id === 'string' ? json.prompt_id.trim() : ''
    if (!promptId) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI /prompt 未返回 prompt_id', true)
    }
    return promptId
  }

  private async pollHistory(
    server: string,
    promptId: string,
    signal: AbortSignal,
    deadline: number,
    timeoutMs: number,
    pollIntervalMs: number,
    externalSignal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    while (true) {
      if (externalSignal?.aborted || signal.aborted) throw cancelledError()
      if (Date.now() >= deadline) throw timeoutError(timeoutMs)
      const response = await this.fetchWithDeadline(
        `${server}/history/${encodeURIComponent(promptId)}`,
        { method: 'GET' },
        signal,
        deadline,
        timeoutMs,
      )
      if (!response.ok) {
        throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI /history 查询失败（HTTP ${response.status}）`, response.status >= 500)
      }
      let history: Record<string, unknown> = {}
      try {
        const parsed = await response.json()
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) history = parsed as Record<string, unknown>
      } catch {
        history = {}
      }
      const rawEntry = history[promptId]
      if (rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)) {
        const entry = rawEntry as Record<string, unknown>
        const status = entry.status && typeof entry.status === 'object' && !Array.isArray(entry.status)
          ? entry.status as Record<string, unknown>
          : {}
        if (status.completed === true) return entry
        if (status.status_str === 'error') {
          const messages = Array.isArray(status.messages) ? status.messages : []
          const execError = messages.find((item) => Array.isArray(item) && item[0] === 'execution_error')?.[1] as Record<string, unknown> | undefined
          const errorText = `${String(execError?.exception_type ?? '')} ${String(execError?.exception_message ?? '')}`
          if (/hostbuf_file_reader_read|out of memory|allocation on device|cuda out of memory/i.test(errorText)) {
            throw new AssetToolError(
              'ASSET_TOOL_FAILED',
              'ComfyUI 显存或系统虚拟内存不足（模型加载失败），请释放 ComfyUI 缓存或关闭占用显存的程序后重试',
              true,
            )
          }
          const detail = errorText.trim() ? `：${redactBridgeText(errorText.trim()).slice(0, 200)}` : ''
          throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 工作流执行失败${detail}`, false)
        }
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw timeoutError(timeoutMs)
      await sleep(Math.min(pollIntervalMs, remaining), signal)
    }
  }

  private async fetchOutputs(
    server: string,
    entry: Record<string, unknown>,
    outputNodeIds: string[],
    signal: AbortSignal,
    deadline: number,
    timeoutMs: number,
  ): Promise<ComfyOutputFile[]> {
    const outputs = entry.outputs && typeof entry.outputs === 'object' && !Array.isArray(entry.outputs)
      ? entry.outputs as Record<string, unknown>
      : {}
    const allowed = outputNodeIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
    const allowedSet = allowed.length > 0 ? new Set(allowed) : null
    const nodeEntries = Object.entries(outputs)
      .filter(([nodeId]) => !allowedSet || allowedSet.has(nodeId))
      .sort(([a], [b]) => a.localeCompare(b))
    const files: ComfyOutputFile[] = []
    for (const [, node] of nodeEntries) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) continue
      const record = node as Record<string, unknown>
      const lists: unknown[] = []
      for (const key of ['images', 'gifs', 'videos', 'files']) {
        if (Array.isArray(record[key])) lists.push(...(record[key] as unknown[]))
      }
      for (const item of lists) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const file = item as Record<string, unknown>
        const filename = typeof file.filename === 'string' ? file.filename.trim() : ''
        if (!filename) continue
        const subfolder = typeof file.subfolder === 'string' ? file.subfolder : ''
        const type = typeof file.type === 'string' && file.type.trim() ? file.type.trim() : 'output'
        const query = new URLSearchParams({ filename, subfolder, type })
        const response = await this.fetchWithDeadline(
          `${server}/view?${query.toString()}`,
          { method: 'GET' },
          signal,
          deadline,
          timeoutMs,
        )
        if (!response.ok) {
          throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI /view 读取输出失败（HTTP ${response.status}）`, response.status >= 500)
        }
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length === 0) {
          throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 输出文件 ${filename} 为空`, true)
        }
        files.push({ filename, subfolder, type, data: buffer })
      }
    }
    if (files.length === 0) {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        allowed.length > 0
          ? `ComfyUI 工作流未从指定输出节点（${allowed.join(', ')}）产出文件，请检查 outputNodeIds 映射`
          : 'ComfyUI 工作流未产出任何输出文件',
        false,
      )
    }
    return files
  }

  private writeImageResult(
    request: AssetToolRequest,
    backend: ResolvedComfyUiBackend,
    workflow: ComicWorkflowRecord,
    outputs: ComfyOutputFile[],
    meta: { seed: number; promptId: string; elapsedMs: number; width?: number; height?: number },
  ): AssetToolResult {
    if (outputs.length > MAX_IMAGE_OUTPUTS) {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `ComfyUI 图片工作流产出 ${outputs.length} 个文件，当前 image_selector 仅支持单张输出，请调整工作流 batch 或输出节点`,
        false,
      )
    }
    const output = outputs[0]
    const mediaKind = detectMediaKind(output.data)
    if (mediaKind !== 'png' && mediaKind !== 'jpeg' && mediaKind !== 'webp') {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `ComfyUI 图片工作流输出格式无效（期望 PNG/JPEG/WebP，实际 ${mediaKind}）；请检查 outputKind 与 workflow 输出节点`,
        false,
      )
    }
    const sourceMimeType = mediaKind === 'jpeg' ? 'image/jpeg' : `image/${mediaKind}`
    let mapped: { width: number; height: number }
    try {
      mapped = writeMappedPng({
        projectRoot: request.projectRoot,
        outputPath: request.outputPath,
        data: output.data,
        sourceMimeType,
        ...(request.targetResolution ? { target: request.targetResolution } : {}),
        ...(this.options.ffmpegPath ? { ffmpegPath: this.options.ffmpegPath } : {}),
      })
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 图片写入项目失败：${redactError(cause)}`, true)
    }
    const provider = comfyUiProviderId(backend.backendId, workflow.id)
    const resolution = `${mapped.width}x${mapped.height}`
    const models = modelNamesOf(workflow.workflow)
    const model = models.length > 0 ? models.join(', ') : workflow.name
    const outputBytes = readFileSync(safeProjectFile(request.projectRoot, request.outputPath))
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      networkUsed: false,
      seed: meta.seed,
      model,
      provider,
      license: `Local user-configured ComfyUI workflow (${workflow.name}); workflow/model license terms not declared`,
      format: 'png',
      mimeType: 'image/png',
      sha256: createHash('sha256').update(outputBytes).digest('hex'),
      sizeBytes: outputBytes.length,
      resolution,
      generationSummary: `ComfyUI 本地图片生成（后端 ${backend.name}，工作流「${workflow.name}」，prompt_id ${meta.promptId}，输出 ${sourceMimeType} 映射为 PNG，耗时 ${meta.elapsedMs}ms）`,
      metadata: {
        backendId: backend.backendId,
        workflowId: workflow.id,
        workflowName: workflow.name,
        promptId: meta.promptId,
        seed: meta.seed,
        models,
        outputKind: 'image',
        sourceFormat: mediaKind,
        outputFormat: 'png',
        outputMappedTo: 'png',
        outputResolution: resolution,
        elapsedMs: meta.elapsedMs,
        isLocal: true,
        networkUsed: false,
        costStatus: 'local-zero',
        costNote: '本机/局域网 ComfyUI 计算，工作台不产生付费 API 账单',
        licenseStatus: 'not_declared',
        cancelSupported: COMFYUI_CANCEL_SUPPORTED,
        cancelNote: COMFYUI_CANCEL_NOTE,
      },
    }
  }

  private async writeVideoResult(
    request: AssetToolRequest,
    backend: ResolvedComfyUiBackend,
    workflow: ComicWorkflowRecord,
    outputs: ComfyOutputFile[],
    meta: { seed: number; promptId: string; elapsedMs: number; fps: number; frameCount?: number },
  ): Promise<AssetToolResult> {
    const kinds = outputs.map((file) => detectMediaKind(file.data))
    const allMp4 = kinds.every((kind) => kind === 'mp4')
    const allImages = kinds.every((kind) => kind === 'png' || kind === 'jpeg' || kind === 'webp')
    if (!allMp4 && !allImages) {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `ComfyUI 视频工作流输出格式无效（${Array.from(new Set(kinds)).join('/')}）；仅支持 MP4 或图片帧序列`,
        false,
      )
    }
    if (allMp4 && outputs.length !== 1) {
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `ComfyUI 视频工作流产出 ${outputs.length} 个视频文件，当前 video_selector 仅支持单个视频输出`,
        false,
      )
    }
    const target = safeProjectFile(request.projectRoot, request.outputPath)
    let mp4: Buffer
    let outputSource: 'mp4' | 'frames'
    if (allMp4) {
      mp4 = outputs[0].data
      outputSource = 'mp4'
    } else {
      if (outputs.length < 2) {
        throw new AssetToolError(
          'ASSET_TOOL_FAILED',
          'ComfyUI 视频工作流仅产出 1 帧图片，无法合成视频；请检查工作流输出节点与帧数配置',
          false,
        )
      }
      const kindsSet = new Set(kinds)
      if (!kindsSet.has('png') && !kindsSet.has('jpeg')) {
        throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI 视频帧序列仅支持同格式 PNG 或 JPEG 图片', false)
      }
      if (kindsSet.size !== 1 || (kindsSet.has('png') ? detectMediaKind(outputs[0].data) !== 'png' : detectMediaKind(outputs[0].data) !== 'jpeg')) {
        throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI 视频帧序列必须为同格式 PNG 或 JPEG 图片', false)
      }
      const frameExt: 'png' | 'jpg' = kinds[0] === 'png' ? 'png' : 'jpg'
      const workDir = mkdtempSync(join(tmpdir(), 'paipiange-comfy-video-'))
      const tempOut = join(workDir, 'comfy-output.mp4')
      try {
        try {
          await encodeFramesToMp4({
            frames: outputs.map((file) => file.data),
            fps: meta.fps,
            outMp4Path: tempOut,
            frameExt,
            ...(this.options.ffmpegPath ? { ffmpegPath: this.options.ffmpegPath } : {}),
          })
        } catch (cause) {
          throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 帧序列合成 MP4 失败：${redactError(cause)}`, false)
        }
        mp4 = readFileSync(tempOut)
      } finally {
        try { rmSync(workDir, { recursive: true, force: true }) } catch { /* best effort */ }
      }
      outputSource = 'frames'
    }
    if (!isMp4Buffer(mp4)) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI 视频输出不是有效 MP4（缺少 ftyp 容器标识）', false)
    }
    const probe = probeMp4(mp4)
    if (!probe.durationSec || !probe.width || !probe.height) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'ComfyUI 视频输出 MP4 缺少可解析的时长或尺寸元数据', false)
    }
    try {
      writeAtomic(target, mp4)
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError('ASSET_TOOL_FAILED', `ComfyUI 视频写入项目失败：${redactError(cause)}`, true)
    }
    const provider = comfyUiProviderId(backend.backendId, workflow.id)
    const resolution = `${probe.width}x${probe.height}`
    const models = modelNamesOf(workflow.workflow)
    const model = models.length > 0 ? models.join(', ') : workflow.name
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      networkUsed: false,
      durationSeconds: probe.durationSec,
      seed: meta.seed,
      model,
      provider,
      license: `Local user-configured ComfyUI workflow (${workflow.name}); workflow/model license terms not declared`,
      format: 'mp4',
      mimeType: 'video/mp4',
      sha256: createHash('sha256').update(mp4).digest('hex'),
      sizeBytes: mp4.length,
      resolution,
      generationSummary: `ComfyUI 本地视频生成（后端 ${backend.name}，工作流「${workflow.name}」，prompt_id ${meta.promptId}，${outputSource === 'frames' ? `帧序列 ${outputs.length} 帧 @${meta.fps}fps 合成 MP4` : '直接输出 MP4'}，耗时 ${meta.elapsedMs}ms）`,
      metadata: {
        backendId: backend.backendId,
        workflowId: workflow.id,
        workflowName: workflow.name,
        promptId: meta.promptId,
        seed: meta.seed,
        models,
        outputKind: 'video',
        outputSource,
        frameCount: outputSource === 'frames' ? outputs.length : (meta.frameCount ?? null),
        fps: outputSource === 'frames' ? meta.fps : probe.fps,
        requestedFps: meta.fps,
        requestedFrameCount: meta.frameCount ?? null,
        outputFormat: 'mp4',
        outputMappedTo: 'mp4',
        outputResolution: resolution,
        durationSec: probe.durationSec,
        elapsedMs: meta.elapsedMs,
        isLocal: true,
        networkUsed: false,
        costStatus: 'local-zero',
        costNote: '本机/局域网 ComfyUI 计算，工作台不产生付费 API 账单',
        licenseStatus: 'not_declared',
        cancelSupported: COMFYUI_CANCEL_SUPPORTED,
        cancelNote: COMFYUI_CANCEL_NOTE,
      },
    }
  }
}
