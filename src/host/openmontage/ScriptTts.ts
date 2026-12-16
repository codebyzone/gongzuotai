import { redactBridgeText } from './BridgeClient'
import {
  WindowsSapiTtsProvider,
  clampTtsRate,
  parseWavDurationMs,
} from '../storybook/StorybookNarrationService'
import type { StorybookLanguage } from '../../shared/storybook/types'

export type ScriptTtsErrorCode = 'SCRIPT_TTS_UNAVAILABLE' | 'SCRIPT_TTS_FAILED'

export class ScriptTtsError extends Error {
  constructor(
    readonly code: ScriptTtsErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'ScriptTtsError'
  }
}

export interface ScriptTtsMeasureRequest {
  text: string
  language: string
  sectionId: string
  pace?: string
  voiceId?: string
  remoteConsent?: boolean
  signal?: AbortSignal
}

export interface ScriptTtsMeasureResult {
  durationSeconds: number
  providerId: string
  voiceId: string
  isLocal: boolean
  rate: number
}

export interface ScriptTtsMeasurer {
  readonly id: string
  measure(request: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult>
}

export function normalizeScriptTtsLanguage(language: string): StorybookLanguage {
  const value = String(language || '').trim().toLowerCase()
  if (value.startsWith('en')) return 'en-US'
  return 'zh-CN'
}

export function ttsRateForPace(pace: string | undefined): number {
  switch (pace) {
    case 'slow': return clampTtsRate(0.86)
    case 'measured': return clampTtsRate(0.93)
    case 'brisk': return clampTtsRate(1.07)
    case 'fast': return clampTtsRate(1.14)
    case 'conversational':
    case 'custom':
    default:
      return clampTtsRate(1.0)
  }
}

export const WINDOWS_SAPI_PROVIDER_ID = 'windows-sapi'
export const LOCAL_TTS_MEASURER_ID = WINDOWS_SAPI_PROVIDER_ID

/**
 * Local offline Windows System.Speech measurer. Synthesizes each section to a
 * temporary WAV and measures the real audio length via the WAV header.
 */
export class LocalSapiNarrationMeasurer implements ScriptTtsMeasurer {
  readonly id = LOCAL_TTS_MEASURER_ID
  private readonly provider: WindowsSapiTtsProvider

  constructor(provider?: WindowsSapiTtsProvider) {
    this.provider = provider ?? new WindowsSapiTtsProvider()
  }

  async measure(input: ScriptTtsMeasureRequest): Promise<ScriptTtsMeasureResult> {
    if (process.platform !== 'win32') {
      throw new ScriptTtsError('SCRIPT_TTS_UNAVAILABLE', '实际 TTS 时长测量需要本机 Windows System.Speech 语音包')
    }
    const text = String(input.text ?? '').trim()
    if (!text) throw new ScriptTtsError('SCRIPT_TTS_FAILED', 'TTS 测量文本不能为空')
    const language = normalizeScriptTtsLanguage(input.language)
    let voices
    try {
      voices = await this.provider.listVoices()
    } catch (cause) {
      throw new ScriptTtsError('SCRIPT_TTS_UNAVAILABLE', `无法读取本机 Windows 语音列表：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    const requestedVoice = String(input.voiceId ?? '').trim()
    const voice = requestedVoice
      ? voices.find((item) => item.id === requestedVoice && item.language === language)
      : voices.find((item) => item.language === language)
    if (!voice) {
      if (requestedVoice) {
        throw new ScriptTtsError(
          'SCRIPT_TTS_UNAVAILABLE',
          `本机 Windows 系统语音不支持音色 ${requestedVoice} 或该音色不支持语言 ${language}，该音色已禁用`,
          false,
        )
      }
      throw new ScriptTtsError('SCRIPT_TTS_UNAVAILABLE', `未检测到可朗读 ${language} 的本机 Windows 系统语音包，无法实测时长`, true)
    }
    const rate = ttsRateForPace(input.pace)
    try {
      const result = await this.provider.synthesize({
        text,
        language,
        voiceId: voice.id,
        rate,
        ...(input.signal ? { signal: input.signal } : {}),
      })
      const durationSeconds = Math.round((result.durationMs / 1000) * 1000) / 1000
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new ScriptTtsError('SCRIPT_TTS_FAILED', '本地 TTS 返回的音频时长无效')
      }
      if (result.mimeType === 'audio/wav') {
        const headerDurationMs = parseWavDurationMs(result.data)
        if (headerDurationMs > 0 && Math.abs(headerDurationMs - result.durationMs) > 250) {
          throw new ScriptTtsError('SCRIPT_TTS_FAILED', '本地 TTS 音频时长与 WAV 头不一致')
        }
      }
      return {
        durationSeconds,
        providerId: this.id,
        voiceId: voice.id,
        isLocal: true,
        rate,
      }
    } catch (cause) {
      if (cause instanceof ScriptTtsError) throw cause
      throw new ScriptTtsError(
        'SCRIPT_TTS_FAILED',
        `本地 TTS 实测时长失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`,
        true,
      )
    }
  }
}
