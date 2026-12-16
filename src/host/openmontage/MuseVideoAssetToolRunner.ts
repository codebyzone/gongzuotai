import { createHash } from 'node:crypto'
import type { AssetRepository } from '../storage/assetRepository'
import { MuseApiClient } from '../muse/MuseApiClient'
import { probeMuseCapabilities } from '../muse/MuseCapabilities'
import { probeMp4 } from '../muse/MuseMediaService'
import { aspectRatioFromRequest } from '../muse/MuseImageProvider'
import type { MuseTaskService } from '../muse/MuseTaskService'
import { QueueTaskError } from '../queue/GenerationQueue'
import { redactBridgeText } from './BridgeClient'
import { AssetToolError, safeProjectFile, writeAtomic, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import type { MuseBackendSettingsSource } from './MuseImageCapabilityProbe'
import {
  MUSE_VIDEO_CANCEL_NOTE,
  MUSE_VIDEO_CANCEL_SUPPORTED,
  parseMuseVideoProviderId,
  resolveMuseVideoConfig,
} from './MuseVideoCapabilityProbe'

export interface MuseVideoAssetToolRunnerOptions {
  settings: MuseBackendSettingsSource
  museTasks: Pick<MuseTaskService, 'runVideoItem'>
  assets: Pick<AssetRepository, 'getById' | 'readVerifiedContent'>
}

const ASPECT_RATIO_PATTERN = /^([1-9]\d{0,3}):([1-9]\d{0,3})$/
const DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpe?g|webp);base64,/i
const MAX_PHASE_TRACE = 32
const MAX_REFERENCE_IMAGES = 10
const MIN_DURATION_SEC = 1
const MAX_DURATION_SEC = 10

function positiveDimension(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined
}

function requestedAspectRatio(request: AssetToolRequest): string {
  const raw = typeof request.inputs.aspect_ratio === 'string' ? request.inputs.aspect_ratio.trim() : ''
  if (ASPECT_RATIO_PATTERN.test(raw)) return raw
  const width = request.targetResolution?.width ?? positiveDimension(request.inputs.width)
  const height = request.targetResolution?.height ?? positiveDimension(request.inputs.height)
  if (width && height) return aspectRatioFromRequest({ width, height }) ?? '16:9'
  return '16:9'
}

function requestedDurationSeconds(request: AssetToolRequest): number {
  const raw = typeof request.inputs.duration === 'string' || typeof request.inputs.duration === 'number'
    ? Number(request.inputs.duration)
    : NaN
  if (!Number.isFinite(raw) || raw <= 0) return 5
  return Math.max(MIN_DURATION_SEC, Math.min(MAX_DURATION_SEC, Math.round(raw)))
}

function requestedOperation(request: AssetToolRequest): 'text_to_video' | 'image_to_video' {
  const raw = typeof request.inputs.operation === 'string' ? request.inputs.operation.trim().toLowerCase() : ''
  if (!raw || raw === 'text_to_video') return 'text_to_video'
  if (raw === 'image_to_video') return 'image_to_video'
  throw new AssetToolError('ASSET_TOOL_FAILED', `Muse 视频运行器不支持 operation ${raw}，仅支持 text_to_video / image_to_video`)
}

function collectReferenceDataUrls(request: AssetToolRequest): string[] {
  const out: string[] = []
  const add = (value: unknown): void => {
    if (value === undefined || value === null) return
    if (Array.isArray(value)) {
      for (const item of value) add(item)
      return
    }
    if (typeof value !== 'string') {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图生视频参考图必须是图片 data URL')
    }
    const trimmed = value.trim()
    if (!trimmed) return
    if (!DATA_IMAGE_PATTERN.test(trimmed)) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图生视频参考图仅接受 data:image/...;base64 形式，拒绝读取本机路径')
    }
    if (!out.includes(trimmed) && out.length < MAX_REFERENCE_IMAGES) out.push(trimmed)
  }
  for (const key of ['reference_images', 'images', 'image', 'reference_image']) {
    if (request.inputs[key] !== undefined) add(request.inputs[key])
  }
  return out
}

function videoTaskId(
  request: AssetToolRequest,
  endpointFingerprint: string,
  model: string,
  prompt: string,
  operation: string,
  durationSec: number,
  size: string,
  referenceDataUrls: string[],
): string {
  const refHashes = referenceDataUrls.map((url) => createHash('sha256').update(url).digest('hex'))
  const digest = createHash('sha256')
    .update(JSON.stringify([
      request.projectId,
      request.assetId,
      request.toolName,
      request.provider,
      endpointFingerprint,
      model,
      prompt,
      operation,
      durationSec,
      size,
      refHashes,
    ]))
    .digest('hex')
    .slice(0, 32)
  return `openmontage-${digest}`
}

/**
 * OpenMontage video_selector runner backed by the Host Muse2API gateway.
 * Reuses MuseTaskService persistent checkpoints: interruptions resume by
 * polling the original remote task id, and an unknown submit outcome is never
 * automatically re-POSTed. Muse2API exposes no public cancel endpoint, so the
 * runner reports cancel as unsupported instead of pretending to cancel remotely.
 */
export class MuseVideoAssetToolRunner implements AssetToolRunner {
  readonly id = 'host-muse-gateway'
  private readonly options: MuseVideoAssetToolRunnerOptions

  constructor(options: MuseVideoAssetToolRunnerOptions) {
    this.options = options
  }

  supports(toolName: string, provider?: string): boolean {
    if (toolName !== 'video_selector') return false
    return provider === undefined || parseMuseVideoProviderId(provider) !== null
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    if (request.toolName !== 'video_selector') {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `Muse 视频运行器不支持工具 ${request.toolName}`)
    }
    const backendId = parseMuseVideoProviderId(request.provider)
    if (!backendId) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', 'Muse 视频运行器仅支持 muse2api:<后端ID> provider，未执行任何外部调用')
    }
    const config = resolveMuseVideoConfig(this.options.settings, backendId)
    if (!config) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', '未找到已启用视频能力的 Muse2API 后端配置，请先在设置中心配置并启用视频能力')
    }
    const promptRaw = typeof request.inputs.prompt === 'string' ? request.inputs.prompt.trim() : ''
    const prompt = promptRaw || request.description.trim()
    if (!prompt) throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 视频提示词不能为空')
    const operation = requestedOperation(request)
    const referenceDataUrls = operation === 'image_to_video' ? collectReferenceDataUrls(request) : []
    if (operation === 'image_to_video' && referenceDataUrls.length === 0) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图生视频需要至少一张图片 data URL 作为参考图')
    }
    let model = config.videoModel
    if (!model) {
      const client = new MuseApiClient({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requestTimeoutMs: Math.min(config.requestTimeoutMs, 10_000),
      })
      const view = await probeMuseCapabilities(client, request.signal)
      model = view.ok ? view.suggestedVideoModel : undefined
      if (!model) {
        throw new AssetToolError(
          'ASSET_TOOL_UNAVAILABLE',
          `Muse2API 后端未配置视频模型且模型发现失败：${redactBridgeText(view.message)}`,
          false,
        )
      }
    }
    const size = requestedAspectRatio(request)
    const durationSec = requestedDurationSeconds(request)
    const localTaskId = videoTaskId(
      request,
      config.endpointFingerprint,
      model,
      prompt,
      operation,
      durationSec,
      size,
      referenceDataUrls,
    )
    const phaseTrace: Array<{ phase: string; elapsedMs: number }> = []
    let outcome
    try {
      outcome = await this.options.museTasks.runVideoItem({
        localTaskId,
        backendId: config.backendId,
        prompt,
        durationSec,
        size,
        model,
        referenceDataUrls,
        sourceCreationId: null,
        signal: request.signal ?? new AbortController().signal,
        assetTags: ['openmontage', 'muse2api', 'video_selector'],
        assetSource: {
          sourceType: 'openmontage',
          sourceProjectId: request.projectId,
          ...(request.projectRevision !== undefined ? { sourceRevision: request.projectRevision } : {}),
          sourceDeliverable: `asset:${request.assetId}`,
        },
        onPhase: (phase, _remoteStatus, elapsedMs) => {
          if (phaseTrace.length < MAX_PHASE_TRACE && typeof elapsedMs === 'number') {
            phaseTrace.push({ phase, elapsedMs: Math.round(elapsedMs) })
          }
        },
      })
    } catch (cause) {
      if (cause instanceof QueueTaskError) {
        const details = cause.result && typeof cause.result === 'object' && !Array.isArray(cause.result)
          ? cause.result as Record<string, unknown>
          : {}
        const billingUncertain = details.billingUncertain === true
        const authRevoked = details.authRevoked === true || cause.code === 'muse_auth'
        const remoteJobId = typeof details.remoteJobId === 'string' && details.remoteJobId.trim()
          ? details.remoteJobId.trim()
          : null
        const hint = authRevoked
          ? '（凭据被拒绝或已撤销，禁止自动重试或切换供应商，请更新 Muse 配置）'
          : billingUncertain
            ? '（远端任务已受理或状态未知，费用待人工对账，禁止自动重试）'
            : ''
        throw new AssetToolError(
          'ASSET_TOOL_FAILED',
          `Muse 视频生成失败：${redactBridgeText(cause.message)}${hint}（${MUSE_VIDEO_CANCEL_NOTE}）`,
          cause.retryable && !billingUncertain && !authRevoked,
          { billingUncertain, authRevoked, ...(remoteJobId ? { remoteJobId } : {}) },
        )
      }
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `Muse 视频生成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const libraryAsset = this.options.assets.getById(outcome.assetId)
    if (!libraryAsset || libraryAsset.deletedAt) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 视频已保存到素材库但无法读取素材记录，请检查素材库状态')
    }
    const data = this.options.assets.readVerifiedContent(libraryAsset.id)
    if (!data) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 视频素材库内容校验失败，无法写入项目素材')
    }
    const meta = probeMp4(data)
    const width = meta.width ?? outcome.width ?? libraryAsset.width
    const height = meta.height ?? outcome.height ?? libraryAsset.height
    const actualDurationSec = meta.durationSec ?? outcome.durationSec
    const fps = meta.fps ?? outcome.fps
    const resolution = width && height ? `${width}x${height}` : undefined
    try {
      const target = safeProjectFile(request.projectRoot, request.outputPath)
      writeAtomic(target, data)
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `Muse 视频写入项目失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const provider = `muse2api:${config.backendId}`
    const submittedThisRun = phaseTrace.some((item) => item.phase === 'submitting')
    const resumedExistingTask = !outcome.reused && !submittedThisRun
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      networkUsed: true,
      durationSeconds: actualDurationSec,
      model,
      provider,
      license: 'Muse2API remote generation; license not declared by provider',
      format: 'mp4',
      mimeType: 'video/mp4',
      sha256: createHash('sha256').update(data).digest('hex'),
      sizeBytes: data.length,
      ...(resolution ? { resolution } : {}),
      generationSummary: `Muse2API 视频生成（后端 ${config.backendId}，模型 ${model}，远端任务 ${outcome.remoteTaskId ?? '未返回'}，${operation === 'image_to_video' ? '图生视频' : '文生视频'}，耗时 ${Math.round(outcome.elapsedMs)}ms，${outcome.reused ? '复用已保存素材' : '真实生成'}，费用未知；协议不支持远端取消）`,
      metadata: {
        backendId: config.backendId,
        model,
        remoteTaskId: outcome.remoteTaskId,
        licenseStatus: 'not_declared',
        operation,
        elapsedMs: Math.round(outcome.elapsedMs),
        reused: outcome.reused,
        resumedExistingTask,
        assetLibraryAssetId: libraryAsset.id,
        libraryName: libraryAsset.name,
        libraryMimeType: libraryAsset.mimeType,
        librarySizeBytes: libraryAsset.sizeBytes,
        librarySha256: libraryAsset.contentSha256,
        libraryTags: libraryAsset.tags,
        requestedDurationSec: durationSec,
        requestedAspectRatio: size,
        referenceImageCount: referenceDataUrls.length,
        ...(resolution ? { sourceResolution: resolution, outputResolution: resolution } : {}),
        ...(actualDurationSec !== undefined ? { durationSec: actualDurationSec } : {}),
        ...(fps !== undefined ? { fps } : {}),
        outputFormat: 'mp4',
        outputMappedTo: 'mp4',
        cancelSupported: MUSE_VIDEO_CANCEL_SUPPORTED,
        cancelNote: MUSE_VIDEO_CANCEL_NOTE,
        costStatus: 'unknown',
        costNote: 'Muse2API 当前协议未返回费用/用量，真实费用未知，不得视为 $0',
        networkUsed: true,
        phaseTrace,
      },
    }
  }
}
