import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { AssetRepository } from '../storage/assetRepository'
import { MuseApiClient } from '../muse/MuseApiClient'
import { probeMuseCapabilities } from '../muse/MuseCapabilities'
import { aspectRatioFromRequest } from '../muse/MuseImageProvider'
import type { MuseTaskService } from '../muse/MuseTaskService'
import { QueueTaskError } from '../queue/GenerationQueue'
import { redactBridgeText } from './BridgeClient'
import { AssetToolError, safeProjectFile, writeMappedPng, type AssetToolRequest, type AssetToolResult, type AssetToolRunner } from './AssetTools'
import { parseMuseImageProviderId, resolveMuseImageConfig, type MuseBackendSettingsSource } from './MuseImageCapabilityProbe'

export interface MuseImageAssetToolRunnerOptions {
  settings: MuseBackendSettingsSource
  museTasks: Pick<MuseTaskService, 'runImageItem'>
  assets: Pick<AssetRepository, 'getById' | 'readVerifiedContent'>
  ffmpegPath?: string
}

const ASPECT_RATIO_PATTERN = /^([1-9]\d{0,3}):([1-9]\d{0,3})$/
const MAX_PHASE_TRACE = 32

function positiveDimension(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined
}

function requestedAspectRatio(request: AssetToolRequest): string | undefined {
  const raw = typeof request.inputs.aspect_ratio === 'string' ? request.inputs.aspect_ratio.trim() : ''
  if (ASPECT_RATIO_PATTERN.test(raw)) return raw
  const width = request.targetResolution?.width ?? positiveDimension(request.inputs.width)
  const height = request.targetResolution?.height ?? positiveDimension(request.inputs.height)
  if (width && height) return aspectRatioFromRequest({ width, height })
  return undefined
}

function imageTaskId(request: AssetToolRequest, endpointFingerprint: string, model: string, prompt: string, size: string | undefined): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([
      request.projectId,
      request.assetId,
      request.toolName,
      request.provider,
      endpointFingerprint,
      model,
      prompt,
      size ?? null,
      request.targetResolution?.width ?? null,
      request.targetResolution?.height ?? null,
    ]))
    .digest('hex')
    .slice(0, 32)
  return `openmontage-${digest}`
}

/**
 * OpenMontage image_selector runner backed by the Host Muse2API gateway.
 * Generation goes through MuseTaskService (persistent checkpoints, idempotency
 * and per-backend concurrency), then the saved workspace asset is mapped into
 * the project as PNG and recorded with provider/job/elapsed/unknown-cost metadata.
 */
export class MuseImageAssetToolRunner implements AssetToolRunner {
  readonly id = 'host-muse-gateway'
  private readonly options: MuseImageAssetToolRunnerOptions

  constructor(options: MuseImageAssetToolRunnerOptions) {
    this.options = options
  }

  supports(toolName: string, provider?: string): boolean {
    if (toolName !== 'image_selector') return false
    return provider === undefined || parseMuseImageProviderId(provider) !== null
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    if (request.toolName !== 'image_selector') {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `Muse 图片运行器不支持工具 ${request.toolName}`)
    }
    const backendId = parseMuseImageProviderId(request.provider)
    if (!backendId) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', 'Muse 图片运行器仅支持 muse2api:<后端ID> provider，未执行任何外部调用')
    }
    const config = resolveMuseImageConfig(this.options.settings, backendId)
    if (!config) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', '未找到已启用图片能力的 Muse2API 后端配置，请先在设置中心配置并启用图片能力')
    }
    const promptRaw = typeof request.inputs.prompt === 'string' ? request.inputs.prompt.trim() : ''
    const prompt = promptRaw || request.description.trim()
    if (!prompt) throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图片提示词不能为空')
    let model = config.imageModel
    if (!model) {
      const client = new MuseApiClient({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        requestTimeoutMs: Math.min(config.requestTimeoutMs, 10_000),
      })
      const view = await probeMuseCapabilities(client, request.signal)
      model = view.ok ? view.suggestedImageModel : undefined
      if (!model) {
        throw new AssetToolError(
          'ASSET_TOOL_UNAVAILABLE',
          `Muse2API 后端未配置图片模型且模型发现失败：${redactBridgeText(view.message)}`,
          false,
        )
      }
    }
    const size = requestedAspectRatio(request)
    const localTaskId = imageTaskId(request, config.endpointFingerprint, model, prompt, size)
    const phaseTrace: Array<{ phase: string; elapsedMs: number }> = []
    let outcome
    try {
      outcome = await this.options.museTasks.runImageItem({
        localTaskId,
        index: 0,
        backendId: config.backendId,
        prompt,
        ...(size ? { size } : {}),
        model,
        referenceDataUrls: [],
        sourceCreationId: null,
        signal: request.signal ?? new AbortController().signal,
        assetTags: ['openmontage', 'muse2api', 'image_selector'],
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
          `Muse 图片生成失败：${redactBridgeText(cause.message)}${hint}`,
          cause.retryable && !billingUncertain && !authRevoked,
          { billingUncertain, authRevoked, ...(remoteJobId ? { remoteJobId } : {}) },
        )
      }
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `Muse 图片生成失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const saved = outcome.assets[0]
    if (!saved) throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图片任务未返回已保存素材')
    const libraryAsset = this.options.assets.getById(saved.id)
    if (!libraryAsset || libraryAsset.deletedAt) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图片已保存到素材库但无法读取素材记录，请检查素材库状态')
    }
    const data = this.options.assets.readVerifiedContent(libraryAsset.id)
    if (!data) {
      throw new AssetToolError('ASSET_TOOL_FAILED', 'Muse 图片素材库内容校验失败，无法写入项目素材')
    }
    let mapped: { width: number; height: number; adaptedFrom?: { width: number; height: number } }
    try {
      mapped = writeMappedPng({
        projectRoot: request.projectRoot,
        outputPath: request.outputPath,
        data,
        sourceMimeType: libraryAsset.mimeType,
        ...(request.targetResolution ? { target: request.targetResolution } : {}),
        ...(this.options.ffmpegPath ? { ffmpegPath: this.options.ffmpegPath } : {}),
      })
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError(
        'ASSET_TOOL_FAILED',
        `Muse 图片写入项目失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
    const provider = `muse2api:${config.backendId}`
    const resolution = `${mapped.width}x${mapped.height}`
    const outputBytes = readFileSync(safeProjectFile(request.projectRoot, request.outputPath))
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      networkUsed: true,
      model,
      provider,
      license: 'Muse2API remote generation; license not declared by provider',
      format: 'png',
      mimeType: 'image/png',
      sha256: createHash('sha256').update(outputBytes).digest('hex'),
      sizeBytes: outputBytes.length,
      resolution,
      generationSummary: `Muse2API 图片生成（后端 ${config.backendId}，模型 ${model}，远端任务 ${outcome.remoteTaskId ?? '未返回'}，耗时 ${Math.round(outcome.elapsedMs)}ms，费用未知）`,
      metadata: {
        backendId: config.backendId,
        model,
        remoteTaskId: outcome.remoteTaskId,
        licenseStatus: 'not_declared',
        elapsedMs: Math.round(outcome.elapsedMs),
        reused: outcome.reused,
        assetLibraryAssetId: libraryAsset.id,
        libraryName: libraryAsset.name,
        libraryMimeType: libraryAsset.mimeType,
        librarySizeBytes: libraryAsset.sizeBytes,
        librarySha256: libraryAsset.contentSha256,
        libraryTags: libraryAsset.tags,
        sourceResolution: mapped.adaptedFrom ? `${mapped.adaptedFrom.width}x${mapped.adaptedFrom.height}` : resolution,
        outputResolution: resolution,
        ...(mapped.adaptedFrom ? { canvasAdaptedFrom: `${mapped.adaptedFrom.width}x${mapped.adaptedFrom.height}`, canvasTarget: resolution } : {}),
        outputMappedTo: 'png',
        costStatus: 'unknown',
        costNote: 'Muse2API 当前协议未返回费用/用量，真实费用未知，不得视为 $0',
        networkUsed: true,
        phaseTrace,
      },
    }
  }
}
