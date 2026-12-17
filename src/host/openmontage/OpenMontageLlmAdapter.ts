import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SettingsRepository, TextGenConfig } from '../storage/SettingsRepository'
import type { LlmService, StreamChunk, TokenUsage } from '../textgen/types'
import { providerRouteOf } from '../textgen/types'
import { redactBridgeText } from './BridgeClient'
import { collectSecretEnvValues, isSecretKey, redactSensitiveText } from './OpenMontageSecurity'

export const OPENMONTAGE_TEXT_STEP_CAPABILITY = {
  mode: 'text-only',
  supportsToolCalling: false,
  agentic: false,
  stageCapability: 'text-step',
} as const

const DEFAULT_MAX_CONTEXT_TOKENS = 16_000
const DEFAULT_MAX_OUTPUT_TOKENS = 1024
const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_MAX_RETRIES = 1
const DEFAULT_STRUCTURED_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 300
const DEFAULT_PROBE_TIMEOUT_MS = 5_000
const MAX_PROVIDER_ERROR_CHARS = 300

export class OpenMontageLlmError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'OpenMontageLlmError'
  }
}

export interface OpenMontageLlmProbeResult {
  available: boolean
  provider: string
  model: string
  route: string
  mode: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.mode
  supportsToolCalling: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.supportsToolCalling
  agentic: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.agentic
  stageCapability: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.stageCapability
  reason: string | null
  checkedAt: string
  modelsChecked: boolean
}

export interface OpenMontageLlmDecisionRecord {
  version: '1.0'
  ts: string
  kind: 'initial_probe' | 'model_switch_reprobe' | 'manual_reprobe'
  previous: TextGenConfig | null
  current: TextGenConfig
  available: boolean
  reason: string | null
  mode: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.mode
  supportsToolCalling: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.supportsToolCalling
  agentic: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.agentic
  stageCapability: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.stageCapability
}

export interface OpenMontageLlmUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  estimatedInputTokens: number
  calls: number
  attempts: number
}

export interface OpenMontageLlmTelemetryEvent {
  type: 'llm.decision' | 'llm.usage' | 'llm.retry' | 'llm.structured_retry'
  ts: string
  payload: Record<string, unknown>
}

export interface OpenMontageLlmProbeOptions {
  force?: boolean
  kind?: 'initial_probe' | 'model_switch_reprobe' | 'manual_reprobe'
}

export interface OpenMontageTextRequest {
  system: string
  user: string
  step?: string
  maxTokens?: number
  temperature?: number
  signal?: AbortSignal
  timeoutMs?: number
  maxRetries?: number
  retryDelayMs?: number
}

export interface OpenMontageTextResult {
  text: string
  finishReason: string
  usage: OpenMontageLlmUsage
  probe: OpenMontageLlmProbeResult
}

export interface OpenMontageStructuredResult<T> extends OpenMontageTextResult {
  value: T
}

export interface OpenMontageLlmAdapterOptions {
  llm?: LlmService | null
  settings: Pick<SettingsRepository, 'getTextGenConfig'>
  now?: () => Date
  decisionLogPath?: string | null
  usageLogPath?: string | null
  maxContextTokens?: number
  defaultTimeoutMs?: number
  defaultMaxRetries?: number
  defaultStructuredRetries?: number
  defaultRetryDelayMs?: number
  probeTimeoutMs?: number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  onTelemetry?: (event: OpenMontageLlmTelemetryEvent) => void
  env?: NodeJS.ProcessEnv
}

/**
 * Text-only adapter over the existing Harness `llm` service.
 *
 * `LlmService` has no tool API, so this adapter is deliberately never exposed
 * as an autonomous stage Agent: it only supports bounded text/structured steps.
 * Provider/model switching is detected from the persisted text config and
 * always triggers a fresh probe plus a redacted decision record.
 */
export class OpenMontageLlmAdapter {
  private readonly llm: LlmService | null
  private readonly settings: Pick<SettingsRepository, 'getTextGenConfig'>
  private readonly now: () => Date
  private readonly decisionLogPath: string | null
  private readonly usageLogPath: string | null
  private readonly maxContextTokens: number
  private readonly defaultTimeoutMs: number
  private readonly defaultMaxRetries: number
  private readonly defaultStructuredRetries: number
  private readonly defaultRetryDelayMs: number
  private readonly probeTimeoutMs: number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly onTelemetry: ((event: OpenMontageLlmTelemetryEvent) => void) | null
  private readonly env: NodeJS.ProcessEnv
  private cachedProbe: { key: string; result: OpenMontageLlmProbeResult } | null = null
  private lastConfig: TextGenConfig | null = null
  private lastDecision: OpenMontageLlmDecisionRecord | null = null
  private readonly decisions: OpenMontageLlmDecisionRecord[] = []

  constructor(options: OpenMontageLlmAdapterOptions) {
    this.llm = options.llm ?? null
    this.settings = options.settings
    this.now = options.now ?? (() => new Date())
    this.decisionLogPath = options.decisionLogPath ? options.decisionLogPath : null
    this.usageLogPath = options.usageLogPath ? options.usageLogPath : null
    this.maxContextTokens = positiveInt(options.maxContextTokens, DEFAULT_MAX_CONTEXT_TOKENS)
    this.defaultTimeoutMs = positiveInt(options.defaultTimeoutMs, DEFAULT_TIMEOUT_MS)
    this.defaultMaxRetries = nonNegativeInt(options.defaultMaxRetries, DEFAULT_MAX_RETRIES)
    this.defaultStructuredRetries = nonNegativeInt(options.defaultStructuredRetries, DEFAULT_STRUCTURED_RETRIES)
    this.defaultRetryDelayMs = nonNegativeInt(options.defaultRetryDelayMs, DEFAULT_RETRY_DELAY_MS)
    this.probeTimeoutMs = positiveInt(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS)
    this.sleep = options.sleep ?? abortableSleep
    this.onTelemetry = options.onTelemetry ?? null
    this.env = options.env ?? process.env
  }

  /** Static capability view; text models are never advertised as autonomous Agents. */
  capability(): {
    mode: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.mode
    supportsToolCalling: false
    agentic: false
    stageCapability: typeof OPENMONTAGE_TEXT_STEP_CAPABILITY.stageCapability
    maxContextTokens: number
    config: TextGenConfig
    lastDecision: OpenMontageLlmDecisionRecord | null
  } {
    return {
      ...OPENMONTAGE_TEXT_STEP_CAPABILITY,
      maxContextTokens: this.maxContextTokens,
      config: this.settings.getTextGenConfig(),
      lastDecision: this.lastDecision,
    }
  }

  getDecisionLog(): OpenMontageLlmDecisionRecord[] {
    return [...this.decisions]
  }

  getUsageLogPath(): string | null {
    return this.usageLogPath
  }

  /**
   * Probe the configured provider route/model. When the persisted config has
   * changed since the previous probe, the cache is invalidated, a fresh probe
   * runs and a `model_switch_reprobe` decision is recorded.
   */
  async probe(options: OpenMontageLlmProbeOptions = {}): Promise<OpenMontageLlmProbeResult> {
    const config = this.normalizeConfig(this.settings.getTextGenConfig())
    const key = configKey(config)
    const changed = this.cachedProbe === null || this.cachedProbe.key !== key || this.lastConfig === null || configKey(this.lastConfig) !== key
    if (!changed && !options.force) {
      if (options.kind === 'manual_reprobe' || options.kind === 'model_switch_reprobe') {
        return this.runProbe(config, options.kind, this.lastConfig)
      }
      return this.cachedProbe!.result
    }
    const kind = options.kind ?? (this.lastConfig === null ? 'initial_probe' : 'model_switch_reprobe')
    return this.runProbe(config, kind, this.cachedProbe && this.cachedProbe.key !== key ? this.lastConfig : null)
  }

  /** Called after the text model config is saved; records a re-probe only when it changed. */
  async refreshIfConfigChanged(): Promise<OpenMontageLlmDecisionRecord | null> {
    const config = this.normalizeConfig(this.settings.getTextGenConfig())
    const key = configKey(config)
    if (this.cachedProbe && this.cachedProbe.key === key) return null
    const result = await this.runProbe(config, this.lastConfig === null ? 'initial_probe' : 'model_switch_reprobe', this.lastConfig)
    return this.decisionFor(result)
  }

  /** Single-shot text step with context guard, timeout, cancellation and retry. */
  async completeText(input: OpenMontageTextRequest): Promise<OpenMontageTextResult> {
    const probe = await this.probe()
    if (!probe.available) {
      throw new OpenMontageLlmError('LLM_UNAVAILABLE', this.redact(probe.reason ?? '文字模型不可用'), false)
    }
    const config = this.normalizeConfig(this.settings.getTextGenConfig())
    if (configKey(config) !== configKey({ provider: probe.provider, model: probe.model })) {
      const refreshed = await this.probe({ force: true })
      if (!refreshed.available) {
        throw new OpenMontageLlmError('LLM_UNAVAILABLE', this.redact(refreshed.reason ?? '文字模型不可用'), false)
      }
      return this.completeText(input)
    }
    const maxTokens = positiveInt(input.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS)
    const system = typeof input.system === 'string' ? input.system : ''
    const user = typeof input.user === 'string' ? input.user : ''
    if (!user.trim()) throw new OpenMontageLlmError('LLM_INPUT_INVALID', '文字步骤缺少用户输入', false)
    const estimatedInputTokens = estimateTokenCount(`${system}\n${user}`) + 16
    if (estimatedInputTokens + maxTokens > this.maxContextTokens) {
      throw new OpenMontageLlmError(
        'LLM_CONTEXT_LIMIT_EXCEEDED',
        `输入上下文估计 ${estimatedInputTokens} tokens + 输出上限 ${maxTokens} 超过模型安全上限 ${this.maxContextTokens} tokens，已停止调用`,
        false,
      )
    }
    const timeoutMs = positiveInt(input.timeoutMs, this.defaultTimeoutMs)
    const maxRetries = nonNegativeInt(input.maxRetries, this.defaultMaxRetries)
    const retryDelayMs = nonNegativeInt(input.retryDelayMs, this.defaultRetryDelayMs)
    const step = typeof input.step === 'string' && input.step.trim() ? input.step.trim().slice(0, 80) : 'text'
    const usage: OpenMontageLlmUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedInputTokens,
      calls: 0,
      attempts: 0,
    }

    let lastError: OpenMontageLlmError | null = null
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      this.throwIfAborted(input.signal)
      usage.calls += 1
      usage.attempts += 1
      const attemptSignal = combineSignals(input.signal, AbortSignal.timeout(timeoutMs))
      try {
        const prepared = await this.llm!.prepareCall(
          {
            provider: config.provider,
            model: config.model,
            system,
            messages: [{ role: 'user', content: user }],
            maxTokens,
            ...(typeof input.temperature === 'number' && Number.isFinite(input.temperature) ? { temperature: input.temperature } : {}),
            signal: attemptSignal,
          },
          attemptSignal,
        )
        let text = ''
        let finishReason = 'stop'
        let attemptUsage: TokenUsage | null = null
        for await (const chunk of prepared.stream()) {
          if (attemptSignal.aborted) {
            throw abortError(input.signal, timeoutMs)
          }
          this.applyChunk(chunk, (delta) => { text += delta }, (reason) => { finishReason = reason }, (next) => { attemptUsage = next })
        }
        if (attemptSignal.aborted) throw abortError(input.signal, timeoutMs)
        if (finishReason === 'aborted') throw abortError(input.signal, timeoutMs)
        if (!attemptUsage) {
          attemptUsage = { inputTokens: estimatedInputTokens, outputTokens: Math.max(0, estimateTokenCount(text)) }
        }
        usage.inputTokens += nonNegativeInt(attemptUsage.inputTokens, 0)
        usage.outputTokens += nonNegativeInt(attemptUsage.outputTokens, 0)
        usage.cacheReadTokens += nonNegativeInt(attemptUsage.cacheReadTokens, 0)
        usage.cacheWriteTokens += nonNegativeInt(attemptUsage.cacheWriteTokens, 0)
        this.emitUsage(step, config, attempt, attemptUsage, usage)
        return { text, finishReason, usage, probe }
      } catch (cause) {
        const mapped = this.mapError(cause, input.signal, attemptSignal, timeoutMs)
        lastError = mapped
        if (!mapped.retryable || attempt > maxRetries) break
        this.emitTelemetry('llm.retry', {
          step,
          provider: config.provider,
          model: config.model,
          attempt,
          nextAttempt: attempt + 1,
          code: mapped.code,
          message: mapped.message,
        })
        await this.sleep(retryDelayMs * 2 ** (attempt - 1), input.signal)
      }
    }
    throw lastError ?? new OpenMontageLlmError('LLM_FAILED', '文字生成失败', false)
  }

  /**
   * Structured JSON text step. Parses fenced/direct JSON, validates it with the
   * supplied validator, and retries with the validation error as repair context.
   */
  async completeJson<T>(
    input: OpenMontageTextRequest,
    validate: (value: unknown) => T,
    maxStructuredRetries: number = this.defaultStructuredRetries,
  ): Promise<OpenMontageStructuredResult<T>> {
    const retries = nonNegativeInt(maxStructuredRetries, this.defaultStructuredRetries)
    const step = typeof input.step === 'string' && input.step.trim() ? input.step.trim().slice(0, 80) : 'structured'
    const system = [
      input.system.trim(),
      '输出要求：只输出一个严格合法的 JSON（对象或数组），不要输出 Markdown 代码块、解释或多余文字。',
    ].filter(Boolean).join('\n\n')
    let user = input.user
    const totalUsage: OpenMontageLlmUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedInputTokens: 0,
      calls: 0,
      attempts: 0,
    }
    let lastValidationMessage = ''
    let lastRawText = ''
    for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
      this.throwIfAborted(input.signal)
      const result = await this.completeText({
        ...input,
        step,
        system,
        user,
      })
      mergeUsage(totalUsage, result.usage)
      lastRawText = result.text
      try {
        const parsed = parseStructuredJson(result.text)
        const value = validate(parsed)
        return { ...result, value, usage: { ...result.usage, ...totalUsage } }
      } catch (cause) {
        lastValidationMessage = this.redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)
        if (attempt > retries) {
          throw new OpenMontageLlmError(
            'LLM_STRUCTURED_OUTPUT_INVALID',
            `结构化输出校验失败（已尝试 ${attempt} 次）：${lastValidationMessage || '输出不是合法 JSON'}`,
            false,
          )
        }
        this.emitTelemetry('llm.structured_retry', {
          step,
          provider: result.probe.provider,
          model: result.probe.model,
          attempt,
          nextAttempt: attempt + 1,
          message: lastValidationMessage,
        })
        user = [
          input.user,
          '',
          '上一次输出未通过结构校验：',
          `错误：${lastValidationMessage || '输出不是合法 JSON'}`,
          `上次输出摘要：${lastRawText.slice(0, 400)}`,
          '请只重新输出一个严格合法且满足要求的 JSON，不要添加任何解释。',
        ].join('\n')
      }
    }
    throw new OpenMontageLlmError('LLM_STRUCTURED_OUTPUT_INVALID', '结构化输出校验失败', false)
  }

  private async runProbe(
    config: TextGenConfig,
    kind: OpenMontageLlmDecisionRecord['kind'],
    previous: TextGenConfig | null,
  ): Promise<OpenMontageLlmProbeResult> {
    let available = true
    let reason: string | null = null
    let modelsChecked = false
    if (!this.llm || typeof this.llm.prepareCall !== 'function' || typeof this.llm.listProviders !== 'function') {
      available = false
      reason = 'Harness llm 服务不可用，无法使用文字模型'
    } else {
      let routes: string[] = []
      try {
        routes = (this.llm.listProviders() ?? []).map((item) => providerRouteOf(item)).filter(Boolean)
      } catch (cause) {
        available = false
        reason = `读取文字模型路由失败：${this.redact(errorMessage(cause))}`
      }
      if (available && !routes.includes(config.provider)) {
        available = false
        reason = `未在 Harness 找到文字模型路由：${this.redact(config.provider).slice(0, 80)}`
      }
      if (available && typeof this.llm.listModels === 'function') {
        try {
          const models = await withTimeout(Promise.resolve(this.llm.listModels(config.provider)), this.probeTimeoutMs)
          modelsChecked = true
          const ids = Array.isArray(models) ? models.map((model) => typeof model?.id === 'string' ? model.id : '').filter(Boolean) : []
          if (ids.length > 0 && !ids.includes(config.model)) {
            available = false
            reason = `模型 ${this.redact(config.model).slice(0, 80)} 不在路由 ${this.redact(config.provider).slice(0, 80)} 的可用列表中`
          }
        } catch {
          // Model catalog discovery is best-effort; provider presence remains the fallback.
          modelsChecked = false
        }
      }
    }
    const result: OpenMontageLlmProbeResult = {
      available,
      provider: config.provider,
      model: config.model,
      route: config.provider,
      ...OPENMONTAGE_TEXT_STEP_CAPABILITY,
      reason,
      checkedAt: this.now().toISOString(),
      modelsChecked,
    }
    this.cachedProbe = { key: configKey(config), result }
    this.lastConfig = config
    const decision: OpenMontageLlmDecisionRecord = {
      version: '1.0',
      ts: result.checkedAt,
      kind,
      previous,
      current: config,
      available,
      reason,
      ...OPENMONTAGE_TEXT_STEP_CAPABILITY,
    }
    this.lastDecision = decision
    this.decisions.push(decision)
    this.appendLog(this.decisionLogPath, decision)
    this.emitTelemetry('llm.decision', decision as unknown as Record<string, unknown>)
    return result
  }

  private decisionFor(result: OpenMontageLlmProbeResult): OpenMontageLlmDecisionRecord | null {
    if (!this.lastDecision) return null
    if (this.lastDecision.current.provider !== result.provider || this.lastDecision.current.model !== result.model) return null
    if (this.lastDecision.ts !== result.checkedAt) return null
    return this.lastDecision
  }

  private normalizeConfig(value: TextGenConfig): TextGenConfig {
    return {
      provider: typeof value?.provider === 'string' ? value.provider.trim() : '',
      model: typeof value?.model === 'string' ? value.model.trim() : '',
    }
  }

  private applyChunk(
    chunk: StreamChunk,
    onText: (text: string) => void,
    onFinish: (reason: string) => void,
    onUsage: (usage: TokenUsage) => void,
  ): void {
    if (!chunk || typeof chunk !== 'object') return
    switch (chunk.type) {
      case 'text-delta':
        if (typeof chunk.text === 'string') onText(chunk.text)
        break
      case 'usage':
        if (chunk.usage && typeof chunk.usage === 'object') onUsage(chunk.usage)
        break
      case 'finish':
        if (typeof chunk.reason === 'string' && chunk.reason) onFinish(chunk.reason)
        break
      default:
        break
    }
  }

  private throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false)
  }

  private mapError(
    cause: unknown,
    callerSignal: AbortSignal | undefined,
    attemptSignal: AbortSignal,
    timeoutMs: number,
  ): OpenMontageLlmError {
    if (cause instanceof OpenMontageLlmError) return cause
    if (callerSignal?.aborted) return new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false)
    if (attemptSignal.aborted) {
      return new OpenMontageLlmError('LLM_TIMEOUT', `文字模型响应超时（>${timeoutMs}ms）`, true)
    }
    const message = this.redact(errorMessage(cause))
    if ((cause as { name?: string } | null)?.name === 'TimeoutError' || /timeout|timed out/i.test(message)) {
      return new OpenMontageLlmError('LLM_TIMEOUT', `文字模型响应超时（>${timeoutMs}ms）：${message.slice(0, MAX_PROVIDER_ERROR_CHARS)}`, true)
    }
    if ((cause as { name?: string } | null)?.name === 'AbortError') {
      return new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false)
    }
    const retryable = /(?:^|\b)(?:429|500|502|503|504)(?:\b|$)|rate.?limit|too many requests|temporar|unavailable|overloaded|econnreset|econnrefused|etimedout|enotfound|eai_again|socket hang up|network/i.test(message)
    return new OpenMontageLlmError('LLM_PROVIDER_ERROR', `文字模型调用失败：${message.slice(0, MAX_PROVIDER_ERROR_CHARS)}`, retryable)
  }

  private emitUsage(
    step: string,
    config: TextGenConfig,
    attempt: number,
    attemptUsage: TokenUsage,
    total: OpenMontageLlmUsage,
  ): void {
    const payload = {
      step,
      provider: config.provider,
      model: config.model,
      mode: OPENMONTAGE_TEXT_STEP_CAPABILITY.mode,
      supportsToolCalling: OPENMONTAGE_TEXT_STEP_CAPABILITY.supportsToolCalling,
      agentic: OPENMONTAGE_TEXT_STEP_CAPABILITY.agentic,
      attempt,
      inputTokens: nonNegativeInt(attemptUsage.inputTokens, 0),
      outputTokens: nonNegativeInt(attemptUsage.outputTokens, 0),
      cacheReadTokens: nonNegativeInt(attemptUsage.cacheReadTokens, 0),
      cacheWriteTokens: nonNegativeInt(attemptUsage.cacheWriteTokens, 0),
      totalInputTokens: total.inputTokens,
      totalOutputTokens: total.outputTokens,
      ts: this.now().toISOString(),
    }
    this.appendLog(this.usageLogPath, payload)
    this.emitTelemetry('llm.usage', payload)
  }

  private emitTelemetry(type: OpenMontageLlmTelemetryEvent['type'], payload: Record<string, unknown>): void {
    if (!this.onTelemetry) return
    try {
      this.onTelemetry({ type, ts: this.now().toISOString(), payload: this.sanitizePayload(payload) })
    } catch {
      // Observability hooks must never break model calls.
    }
  }

  private sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
    return this.sanitizeValue(payload, 0) as Record<string, unknown>
  }

  // Structured redaction: only strings/secret-named string fields are masked so numeric token usage survives.
  private sanitizeValue(value: unknown, depth: number): unknown {
    if (depth > 8) return '[TRUNCATED]'
    if (typeof value === 'string') return this.redact(value).slice(0, 8000)
    if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return value
    if (Array.isArray(value)) return value.slice(0, 100).map((item) => this.sanitizeValue(item, depth + 1))
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        out[key] = isSecretKey(key) && !/^session_?id$/i.test(key) && typeof child === 'string'
          ? '[REDACTED]'
          : this.sanitizeValue(child, depth + 1)
      }
      return out
    }
    return this.redact(String(value))
  }

  private appendLog(path: string | null, record: unknown): void {
    if (!path) return
    try {
      mkdirSync(dirname(path), { recursive: true })
      appendFileSync(path, `${JSON.stringify(this.sanitizePayload(record as Record<string, unknown>))}\n`, 'utf8')
    } catch {
      // Runtime observability logs are best-effort and must not break generation.
    }
  }

  private redact(text: string): string {
    return redactSensitiveText(redactBridgeText(text), collectSecretEnvValues(this.env))
  }
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x2e80 && code <= 0x9fff || code >= 0xf900 && code <= 0xfaff || code >= 0xff00 && code <= 0xffef) cjk += 1
    else other += 1
  }
  return cjk + Math.ceil(other / 4)
}

export function parseStructuredJson(text: string): unknown {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (!trimmed) throw new Error('输出为空')
  const withoutFence = stripCodeFence(trimmed)
  const candidates = [withoutFence]
  for (let i = 0; i < withoutFence.length; i += 1) {
    const ch = withoutFence[i]
    if (ch !== '{' && ch !== '[') continue
    const end = findMatchingBracket(withoutFence, i)
    if (end > i) {
      candidates.push(withoutFence.slice(i, end + 1))
      break
    }
  }
  let lastError: unknown = null
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown
    } catch (cause) {
      lastError = cause
    }
  }
  throw new Error(`输出不是合法 JSON：${errorMessage(lastError)}`)
}

function stripCodeFence(text: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text)
  return match ? match[1].trim() : text
}

function findMatchingBracket(text: string, start: number): number {
  const open = text[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function configKey(config: TextGenConfig): string {
  return `${config.provider}\u0000${config.model}`
}

function combineSignals(caller: AbortSignal | undefined, timeout: AbortSignal): AbortSignal {
  return caller ? AbortSignal.any([caller, timeout]) : timeout
}

function abortError(caller: AbortSignal | undefined, timeoutMs: number): OpenMontageLlmError {
  if (caller?.aborted) return new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false)
  return new OpenMontageLlmError('LLM_TIMEOUT', `文字模型响应超时（>${timeoutMs}ms）`, true)
}

function mergeUsage(target: OpenMontageLlmUsage, source: OpenMontageLlmUsage): void {
  target.inputTokens += source.inputTokens
  target.outputTokens += source.outputTokens
  target.cacheReadTokens += source.cacheReadTokens
  target.cacheWriteTokens += source.cacheWriteTokens
  target.estimatedInputTokens += source.estimatedInputTokens
  target.calls += source.calls
  target.attempts += source.attempts
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

function nonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('probe timeout')), timeoutMs)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (cause) => {
        clearTimeout(timer)
        reject(cause)
      },
    )
  })
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      reject(new OpenMontageLlmError('LLM_CANCELLED', '文字步骤已取消', false))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
