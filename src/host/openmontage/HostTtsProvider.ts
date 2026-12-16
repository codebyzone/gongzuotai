import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StorybookLanguage, StorybookTtsVoice } from '../../shared/storybook/types'
import type { Backend, TtsBackendConfig } from '../imagegen/types'
import { StorybookError } from '../../shared/storybook/types'
import {
  CustomHttpTtsProvider,
  isLocalHttpUrl,
  parseWavDurationMs,
  targetLanguagesForScope,
  type StorybookTtsProvider,
} from '../storybook/StorybookNarrationService'
import {
  AssetToolError,
  LocalSapiAssetToolRunner,
  safeProjectFile,
  writeAtomic,
  type AssetToolRequest,
  type AssetToolResult,
  type AssetToolRunner,
} from './AssetTools'
import { redactBridgeText } from './BridgeClient'
import type { CapabilityProbe, PipelineCapabilitySnapshot } from './PipelineService'
import {
  LocalSapiNarrationMeasurer,
  ScriptTtsError,
  WINDOWS_SAPI_PROVIDER_ID,
  normalizeScriptTtsLanguage,
  ttsRateForPace,
  type ScriptTtsMeasureRequest,
  type ScriptTtsMeasureResult,
  type ScriptTtsMeasurer,
} from './ScriptTts'

export interface HostTtsSettingsSource {
  listBackendsWithSecrets(): Backend[]
}

export interface HostTtsOptions {
  /** Explicit host-level opt-in for remote TTS voice discovery; project consent is still required per synthesis. */
  allowRemoteProbe?: boolean
  ffmpegPath?: string
}

export interface HostTtsBackendConfig {
  backendId: string
  providerId: string
  name: string
  provider: CustomHttpTtsProvider
  isLocal: boolean
  languages: StorybookLanguage[]
  staticVoices: string[]
  protocol: TtsBackendConfig['protocol']
  model: string | null
}

export const HOST_TTS_RUNTIME = 'host-tts-gateway'
export const HOST_TTS_CONSENT_NOTE = '远程 TTS 服务会将旁白文本发送至外部服务，需在项目设置中显式设置 ttsRemoteConsent=true 才能使用'
export const HOST_TTS_UNKNOWN_COST_NOTE = '自定义 HTTP TTS 未返回价格与用量，真实费用未知，未计入总额，不得视为 $0'
export const HOST_TTS_LOCAL_ZERO_COST_NOTE = '本机/回环自定义 HTTP TTS 在本机运行，工作台不产生付费 API 账单'

type HostTtsErrorCode =
  | 'TTS_UNAVAILABLE'
  | 'TTS_FAILED'
  | 'TTS_CONSENT_REQUIRED'
  | 'TTS_VOICE_UNSUPPORTED'
  | 'TTS_LANGUAGE_UNSUPPORTED'
  | 'TTS_FORMAT_UNSUPPORTED'

export class HostTtsError extends Error {
  readonly authRevoked: boolean
  readonly billingUncertain: boolean

  constructor(
    readonly code: HostTtsErrorCode,
    message: string,
    readonly retryable = false,
    options: { authRevoked?: boolean; billingUncertain?: boolean } = {},
  ) {
    super(message)
    this.name = 'HostTtsError'
    this.authRevoked = options.authRevoked === true
    this.billingUncertain = options.billingUncertain === true
  }
}

export function hostTtsProviderId(backendId: string): string {
  return `tts-${backendId.replace(/[^a-zA-Z0-9_-]/g, '')}`
}

export function listHostTtsConfigs(settings: HostTtsSettingsSource): HostTtsBackendConfig[] {
  const backends = settings.listBackendsWithSecrets()
    .filter((backend) => backend.kind === 'tts' && Boolean(backend.tts?.baseUrl?.trim()))
    .slice()
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
  const configs: HostTtsBackendConfig[] = []
  for (const backend of backends) {
    try {
      const provider = new CustomHttpTtsProvider(backend)
      const tts = backend.tts!
      configs.push({
        backendId: backend.id,
        providerId: provider.id,
        name: backend.name,
        provider,
        isLocal: isLocalHttpUrl(tts.baseUrl),
        languages: targetLanguagesForScope(tts.language),
        staticVoices: (tts.voices ?? []).map((voice) => voice.trim()).filter(Boolean),
        protocol: tts.protocol,
        model: tts.model?.trim() || null,
      })
    } catch {
      // Invalid backend entries are skipped; secrets are never surfaced.
    }
  }
  return configs
}

function staticVoicesFor(config: HostTtsBackendConfig): StorybookTtsVoice[] {
  const voices: StorybookTtsVoice[] = []
  for (const language of config.languages) {
    for (const id of config.staticVoices) {
      voices.push({
        id,
        providerId: config.providerId,
        language,
        label: `${config.name} · ${id}`,
        isLocal: config.isLocal,
        available: true,
      })
    }
  }
  return voices
}

async function fetchProviderVoices(provider: StorybookTtsProvider): Promise<StorybookTtsVoice[]> {
  try {
    const voices = await provider.listVoices()
    return Array.isArray(voices) ? voices : []
  } catch {
    return []
  }
}

function voicesForLanguage(config: HostTtsBackendConfig, voices: StorybookTtsVoice[], language: StorybookLanguage): StorybookTtsVoice[] {
  return voices.filter((voice) => voice.available !== false && config.languages.includes(voice.language) && voice.language === language)
}

function selectVoice(
  config: HostTtsBackendConfig,
  voices: StorybookTtsVoice[],
  language: StorybookLanguage,
  requestedVoiceId: string | undefined,
): StorybookTtsVoice {
  if (!config.languages.includes(language)) {
    throw new HostTtsError(
      'TTS_LANGUAGE_UNSUPPORTED',
      `TTS 后端 ${config.providerId} 配置的语种范围为 ${config.languages.join('/')}，不支持 ${language}，该语种已禁用`,
      false,
    )
  }
  const matchedLanguage = voicesForLanguage(config, voices, language)
  const requested = String(requestedVoiceId ?? '').trim()
  if (requested) {
    const voice = matchedLanguage.find((item) => item.id === requested)
    if (!voice) {
      throw new HostTtsError(
        'TTS_VOICE_UNSUPPORTED',
        `TTS 后端 ${config.providerId} 不支持音色 ${requested} 或该音色不支持语言 ${language}，已禁用`,
        false,
      )
    }
    return voice
  }
  const voice = matchedLanguage[0]
  if (!voice) {
    throw new HostTtsError(
      'TTS_UNAVAILABLE',
      `TTS 后端 ${config.providerId} 当前不可用，或没有可用于 ${language} 的音色`,
      true,
    )
  }
  return voice
}

async function resolveConfigVoices(
  config: HostTtsBackendConfig,
  allowNetwork: boolean,
): Promise<{ voices: StorybookTtsVoice[]; reachable: boolean }> {
  if (!config.isLocal && !allowNetwork) {
    const staticVoices = staticVoicesFor(config)
    return { voices: staticVoices, reachable: staticVoices.length > 0 }
  }
  const fetched = await fetchProviderVoices(config.provider)
  const available = fetched.filter((voice) => voice.available !== false)
  if (available.length > 0) return { voices: available, reachable: true }
  if (config.staticVoices.length > 0 && !config.isLocal && allowNetwork) {
    return { voices: staticVoicesFor(config), reachable: true }
  }
  return { voices: [], reachable: false }
}

/** First configured TTS backend that is actually usable, in deterministic order. */
async function findActiveHostTtsConfig(
  settings: HostTtsSettingsSource,
  options: HostTtsOptions = {},
  remoteConsent = false,
): Promise<HostTtsBackendConfig | null> {
  for (const config of listHostTtsConfigs(settings)) {
    if (!config.isLocal && !options.allowRemoteProbe && !remoteConsent) {
      if (config.staticVoices.length > 0) return config
      continue
    }
    const fetched = await fetchProviderVoices(config.provider)
    if (fetched.some((voice) => voice.available !== false && config.languages.includes(voice.language))) {
      return config
    }
  }
  return null
}

export class HostTtsCapabilityProbe implements CapabilityProbe {
  private readonly base: CapabilityProbe
  private readonly settings: HostTtsSettingsSource
  private readonly options: HostTtsOptions

  constructor(base: CapabilityProbe, settings: HostTtsSettingsSource, options: HostTtsOptions = {}) {
    this.base = base
    this.settings = settings
    this.options = options
  }

  async probe(options: { toolNames?: string[] } = {}): Promise<PipelineCapabilitySnapshot> {
    const snapshot = await this.base.probe(options)
    const requested = options.toolNames
    if (requested && !requested.includes('tts_selector')) return snapshot
    const warnings: string[] = []
    for (const config of listHostTtsConfigs(this.settings)) {
      if (!config.isLocal && !this.options.allowRemoteProbe && config.staticVoices.length === 0) {
        warnings.push(`TTS 后端 ${config.providerId} 为远程服务且未配置静态音色列表，未在预检中发起远端探测`)
        continue
      }
      const { voices, reachable } = await resolveConfigVoices(config, Boolean(this.options.allowRemoteProbe))
      if (!reachable || voices.length === 0) continue
      const previous = snapshot.tools.tts_selector
      const requiresConsent = !config.isLocal
      return {
        ...snapshot,
        tools: {
          ...snapshot.tools,
          tts_selector: {
            status: 'available',
            available: true,
            provider: config.providerId,
            capability: previous?.capability ?? 'tts',
            runtime: HOST_TTS_RUNTIME,
            ...(requiresConsent ? { requiresConsent: true } : {}),
          },
        },
        runtimeWarnings: [
          ...snapshot.runtimeWarnings,
          ...warnings,
          ...(requiresConsent ? [`TTS 工具 tts_selector（provider ${config.providerId}）为远程服务：${HOST_TTS_CONSENT_NOTE}`] : []),
        ],
      }
    }
    return warnings.length > 0
      ? { ...snapshot, runtimeWarnings: [...snapshot.runtimeWarnings, ...warnings] }
      : snapshot
  }
}

function looksLikeWav(data: Buffer): boolean {
  return data.length >= 44
    && data.subarray(0, 4).toString('ascii') === 'RIFF'
    && data.subarray(8, 12).toString('ascii') === 'WAVE'
}

function looksLikeMp3(data: Buffer): boolean {
  if (data.length < 4) return false
  if (data.subarray(0, 3).toString('ascii') === 'ID3') return true
  return data[0] === 0xff && (data[1] & 0xe0) === 0xe0
}

function allowedAudioMime(mimeType: string): boolean {
  const value = mimeType.split(';')[0].trim().toLowerCase()
  if (!value) return true
  return value === 'audio/wav'
    || value === 'audio/x-wav'
    || value === 'audio/wave'
    || value === 'audio/mpeg'
    || value === 'audio/mp3'
    || value === 'application/octet-stream'
}

function convertMp3ToWav(data: Buffer, ffmpegPath: string, signal?: AbortSignal): Buffer {
  if (signal?.aborted) throw new HostTtsError('TTS_FAILED', 'TTS 合成已取消', false)
  const workDir = mkdtempSync(join(tmpdir(), 'paipiange-om-tts-'))
  const inputPath = join(workDir, 'source.mp3')
  const outputPath = join(workDir, 'output.wav')
  try {
    writeFileSync(inputPath, data, { flag: 'wx' })
    const run = spawnSync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', inputPath,
      '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le',
      outputPath,
    ], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
    if (signal?.aborted) throw new HostTtsError('TTS_FAILED', 'TTS 合成已取消', false)
    if (run.error || run.status !== 0) {
      const detail = run.error?.message ?? (run.stderr || `exit=${run.status}`).trim()
      throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', `TTS 返回的 MP3 音频无法转码为 WAV：${redactBridgeText(detail)}`, false)
    }
    return readFileSync(outputPath)
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
}

function normalizeTtsAudioToWav(input: {
  data: Buffer
  mimeType: string
  ffmpegPath: string
  signal?: AbortSignal
}): { wav: Buffer; durationMs: number; sourceFormat: 'wav' | 'mp3'; converted: boolean } {
  if (!input.data || input.data.length < 44) {
    throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', 'TTS 返回的音频内容为空或过短，已拒绝', false)
  }
  if (!allowedAudioMime(input.mimeType)) {
    throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', `TTS 返回了不支持的音频 MIME 类型 ${input.mimeType}，已拒绝`, false)
  }
  if (looksLikeWav(input.data)) {
    const headerDurationMs = parseWavDurationMs(input.data)
    if (!Number.isFinite(headerDurationMs) || headerDurationMs <= 0) {
      throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', 'TTS 返回的 WAV 音频头无效，已拒绝', false)
    }
    return { wav: input.data, durationMs: headerDurationMs, sourceFormat: 'wav', converted: false }
  }
  if (looksLikeMp3(input.data)) {
    const wav = convertMp3ToWav(input.data, input.ffmpegPath, input.signal)
    if (!looksLikeWav(wav)) {
      throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', 'TTS 返回的 MP3 转码结果不是有效 WAV，已拒绝', false)
    }
    const headerDurationMs = parseWavDurationMs(wav)
    if (!Number.isFinite(headerDurationMs) || headerDurationMs <= 0) {
      throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', 'TTS 返回的 MP3 音频时长无效，已拒绝', false)
    }
    return { wav, durationMs: headerDurationMs, sourceFormat: 'mp3', converted: true }
  }
  throw new HostTtsError('TTS_FORMAT_UNSUPPORTED', 'TTS 返回的内容不是受支持的 WAV 或 MP3 音频格式，已拒绝', false)
}

function ttsErrorMessage(cause: unknown): string {
  return redactBridgeText(cause instanceof Error ? cause.message : String(cause))
}

async function synthesizeConfigToWav(input: {
  config: HostTtsBackendConfig
  text: string
  language: StorybookLanguage
  voiceId?: string
  rate: number
  consent: boolean
  ffmpegPath: string
  signal?: AbortSignal
}): Promise<{ wav: Buffer; durationMs: number; voice: StorybookTtsVoice; sourceFormat: 'wav' | 'mp3'; converted: boolean }> {
  const { config } = input
  if (!config.isLocal && !input.consent) {
    throw new HostTtsError('TTS_CONSENT_REQUIRED', HOST_TTS_CONSENT_NOTE, false)
  }
  const fetched = await fetchProviderVoices(config.provider)
  let voices = fetched.filter((voice) => voice.available !== false)
  if (voices.length === 0 && config.staticVoices.length > 0) voices = staticVoicesFor(config)
  const voice = selectVoice(config, voices, input.language, input.voiceId)
  let synthesized: { data: Buffer; mimeType: string; durationMs: number }
  try {
    synthesized = await config.provider.synthesize({
      text: input.text,
      language: input.language,
      voiceId: voice.id,
      rate: input.rate,
      ...(input.signal ? { signal: input.signal } : {}),
    })
  } catch (cause) {
    const story = cause instanceof StorybookError ? cause : null
    const authRevoked = story?.code === 'storybook_tts_auth' || story?.status === 401 || story?.status === 403
    const networkInterrupted = story?.code === 'storybook_tts_timeout' || story?.code === 'storybook_tts_unreachable'
    const billingUncertain = !config.isLocal && networkInterrupted
    const baseMessage = `TTS 合成失败（${config.providerId}）：${ttsErrorMessage(cause)}`
    if (authRevoked) {
      throw new HostTtsError(
        'TTS_FAILED',
        `${baseMessage}（凭据被拒绝或已撤销，禁止自动重试或切换供应商，请更新 TTS 配置）`,
        false,
        { authRevoked: true },
      )
    }
    if (billingUncertain) {
      throw new HostTtsError(
        'TTS_FAILED',
        `${baseMessage}（远端 TTS 请求网络中断或超时，无法确认上游是否已受理，禁止自动重试）`,
        false,
        { billingUncertain: true },
      )
    }
    const status = story ? story.status : 502
    const retryable = status >= 500 || status === 499
    throw new HostTtsError('TTS_FAILED', baseMessage, retryable)
  }
  const normalized = normalizeTtsAudioToWav({
    data: synthesized.data,
    mimeType: synthesized.mimeType,
    ffmpegPath: input.ffmpegPath,
    ...(input.signal ? { signal: input.signal } : {}),
  })
  return {
    wav: normalized.wav,
    durationMs: normalized.durationMs,
    voice,
    sourceFormat: normalized.sourceFormat,
    converted: normalized.converted,
  }
}

function mapTtsErrorToScript(cause: unknown): ScriptTtsError {
  if (cause instanceof ScriptTtsError) return cause
  if (cause instanceof HostTtsError) {
    const code = cause.code === 'TTS_UNAVAILABLE' || cause.code === 'TTS_CONSENT_REQUIRED' || cause.code === 'TTS_VOICE_UNSUPPORTED' || cause.code === 'TTS_LANGUAGE_UNSUPPORTED' || cause.code === 'TTS_FORMAT_UNSUPPORTED'
      ? 'SCRIPT_TTS_UNAVAILABLE'
      : 'SCRIPT_TTS_FAILED'
    return new ScriptTtsError(code, cause.message, cause.retryable)
  }
  return new ScriptTtsError('SCRIPT_TTS_FAILED', `实际 TTS 时长测量失败：${ttsErrorMessage(cause)}`, true)
}

export class HostTtsNarrationMeasurer implements ScriptTtsMeasurer {
  readonly id = 'host-tts'
  private readonly settings: HostTtsSettingsSource
  private readonly options: HostTtsOptions
  private readonly sapi: ScriptTtsMeasurer

  constructor(
    settings: HostTtsSettingsSource,
    options: HostTtsOptions = {},
    sapi: ScriptTtsMeasurer = new LocalSapiNarrationMeasurer(),
  ) {
    this.settings = settings
    this.options = options
    this.sapi = sapi
  }

  async measure(input: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult> {
    const text = String(input.text ?? '').trim()
    if (!text) throw new ScriptTtsError('SCRIPT_TTS_FAILED', 'TTS 测量文本不能为空')
    const language = normalizeScriptTtsLanguage(input.language)
    const rate = ttsRateForPace(input.pace)
    const config = await findActiveHostTtsConfig(this.settings, this.options, input.remoteConsent === true)
    if (!config) {
      try {
        return await this.sapi.measure({ ...input, text, language })
      } catch (cause) {
        throw mapTtsErrorToScript(cause)
      }
    }
    try {
      const result = await synthesizeConfigToWav({
        config,
        text,
        language,
        ...(input.voiceId ? { voiceId: input.voiceId } : {}),
        rate,
        consent: input.remoteConsent === true,
        ffmpegPath: this.options.ffmpegPath ?? 'ffmpeg',
        ...(input.signal ? { signal: input.signal } : {}),
      })
      const durationSeconds = Math.round((result.durationMs / 1000) * 1000) / 1000
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new ScriptTtsError('SCRIPT_TTS_FAILED', 'TTS 返回的音频时长无效')
      }
      return {
        durationSeconds,
        providerId: config.providerId,
        voiceId: result.voice.id,
        isLocal: config.isLocal,
        rate,
      }
    } catch (cause) {
      throw mapTtsErrorToScript(cause)
    }
  }
}

function mapTtsErrorToAsset(cause: unknown): AssetToolError {
  if (cause instanceof AssetToolError) return cause
  if (cause instanceof HostTtsError) {
    const unavailable = cause.code === 'TTS_UNAVAILABLE' || cause.code === 'TTS_VOICE_UNSUPPORTED' || cause.code === 'TTS_LANGUAGE_UNSUPPORTED' || cause.code === 'TTS_CONSENT_REQUIRED'
    const retryable = cause.retryable && !cause.authRevoked && !cause.billingUncertain
    return new AssetToolError(
      unavailable ? 'ASSET_TOOL_UNAVAILABLE' : 'ASSET_TOOL_FAILED',
      cause.message,
      retryable,
      {
        ...(cause.authRevoked ? { authRevoked: true } : {}),
        ...(cause.billingUncertain ? { billingUncertain: true } : {}),
      },
    )
  }
  return new AssetToolError('ASSET_TOOL_FAILED', `旁白合成失败：${ttsErrorMessage(cause)}`, true)
}

export class HostTtsAssetToolRunner implements AssetToolRunner {
  readonly id = HOST_TTS_RUNTIME
  private readonly settings: HostTtsSettingsSource
  private readonly options: HostTtsOptions
  private readonly sapi: AssetToolRunner

  constructor(
    settings: HostTtsSettingsSource,
    options: HostTtsOptions = {},
    sapi: AssetToolRunner = new LocalSapiAssetToolRunner(),
  ) {
    this.settings = settings
    this.options = options
    this.sapi = sapi
  }

  supports(toolName: string): boolean {
    return toolName === 'tts_selector'
  }

  async execute(request: AssetToolRequest): Promise<AssetToolResult> {
    if (request.toolName !== 'tts_selector') {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', `TTS 运行器不支持工具 ${request.toolName}`)
    }
    if (request.provider === WINDOWS_SAPI_PROVIDER_ID) {
      return this.sapi.execute(request)
    }
    const config = listHostTtsConfigs(this.settings).find((item) => item.providerId === request.provider)
    if (!config) {
      throw new AssetToolError(
        'ASSET_TOOL_UNAVAILABLE',
        `未找到 provider ${request.provider} 对应的 TTS 后端配置，请先在设置中心配置并启用该 TTS 后端`,
      )
    }
    if (!config.isLocal && request.inputs.remote_tts_consent !== true) {
      throw new AssetToolError('ASSET_TOOL_UNAVAILABLE', HOST_TTS_CONSENT_NOTE, false)
    }
    const text = typeof request.inputs.text === 'string' ? request.inputs.text.trim() : ''
    if (!text) throw new AssetToolError('ASSET_TOOL_FAILED', '旁白合成文本不能为空')
    const languageRaw = typeof request.inputs.language === 'string' ? request.inputs.language : 'zh-CN'
    const language = normalizeScriptTtsLanguage(languageRaw)
    const pace = typeof request.inputs.pace === 'string' ? request.inputs.pace : 'conversational'
    const voiceId = typeof request.inputs.voice_id === 'string' ? request.inputs.voice_id.trim() : ''
    const rate = ttsRateForPace(pace)
    let synthesized: Awaited<ReturnType<typeof synthesizeConfigToWav>>
    try {
      synthesized = await synthesizeConfigToWav({
        config,
        text,
        language,
        ...(voiceId ? { voiceId } : {}),
        rate,
        consent: request.inputs.remote_tts_consent === true,
        ffmpegPath: this.options.ffmpegPath ?? 'ffmpeg',
        ...(request.signal ? { signal: request.signal } : {}),
      })
    } catch (cause) {
      throw mapTtsErrorToAsset(cause)
    }
    const target = safeProjectFile(request.projectRoot, request.outputPath)
    try {
      writeAtomic(target, synthesized.wav)
    } catch (cause) {
      if (cause instanceof AssetToolError) throw cause
      throw new AssetToolError('ASSET_TOOL_FAILED', `写入旁白音频失败：${ttsErrorMessage(cause)}`)
    }
    const modeLabel = config.isLocal ? '本机 TTS 后端' : '远程 TTS 后端'
    const costStatus = config.isLocal ? 'local-zero' : 'unknown'
    const costNote = config.isLocal ? HOST_TTS_LOCAL_ZERO_COST_NOTE : HOST_TTS_UNKNOWN_COST_NOTE
    const licenseStatus = config.isLocal ? 'declared' : 'not_declared'
    return {
      outputPath: request.outputPath,
      artifacts: [request.outputPath],
      costUsd: 0,
      networkUsed: !config.isLocal,
      durationSeconds: Math.round(synthesized.durationMs) / 1000,
      model: config.model ?? config.protocol,
      provider: config.providerId,
      license: config.isLocal
        ? `Local user-configured TTS backend (${config.providerId}); generated on this machine`
        : `User-configured remote TTS backend (${config.providerId}); provider license terms apply`,
      format: 'wav',
      mimeType: 'audio/wav',
      sha256: createHash('sha256').update(synthesized.wav).digest('hex'),
      sizeBytes: synthesized.wav.length,
      generationSummary: `${modeLabel}合成旁白（${config.protocol}/${config.model ?? 'default'}，音色 ${synthesized.voice.id}，语速 ${rate}，${synthesized.converted ? `${synthesized.sourceFormat.toUpperCase()} 统一转码为 WAV` : 'WAV'}）`,
      metadata: {
        voiceId: synthesized.voice.id,
        language,
        rate,
        pace,
        isLocal: config.isLocal,
        providerId: config.providerId,
        backendProtocol: config.protocol,
        backendModel: config.model,
        sourceFormat: synthesized.sourceFormat,
        outputFormat: 'wav',
        convertedToWav: synthesized.converted,
        costStatus,
        costNote,
        licenseStatus,
        networkUsed: !config.isLocal,
        ...(config.isLocal ? {} : { requiresConsent: true }),
      },
    }
  }
}
