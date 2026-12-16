import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { SettingsRepository } from '../storage/SettingsRepository'
import type { GenerateOptions, LlmService, StreamChunk } from '../textgen/types'
import {
  OpenMontageLlmAdapter,
  OpenMontageLlmError,
  estimateTokenCount,
  parseStructuredJson,
  type OpenMontageLlmTelemetryEvent,
} from './OpenMontageLlmAdapter'

const roots: string[] = []
const storages: PaipiangeDatabase[] = []

afterEach(() => {
  for (const storage of storages.splice(0)) {
    try { storage.close() } catch { /* already closed */ }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function createSettings(): Promise<{ root: string; settings: SettingsRepository }> {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-llm-adapter-'))
  roots.push(root)
  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  storages.push(storage)
  return { root, settings: new SettingsRepository(storage.db) }
}

function chunksFor(text: string, usage?: Partial<{ inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>, finish = 'stop'): StreamChunk[] {
  const list: StreamChunk[] = []
  if (usage) {
    list.push({
      type: 'usage',
      usage: {
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      },
    })
  }
  if (text) list.push({ type: 'text-delta', index: 0, text })
  list.push({ type: 'finish', reason: finish })
  return list
}

function createLlm(options: {
  providers?: Array<Record<string, unknown>>
  models?: Record<string, Array<{ id: string }>>
  onCall?: (config: GenerateOptions, callIndex: number) => AsyncIterable<StreamChunk> | Promise<AsyncIterable<StreamChunk>>
} = {}) {
  const calls: GenerateOptions[] = []
  let listProvidersCount = 0
  let listModelsCount = 0
  const llm: LlmService = {
    listProviders() {
      listProvidersCount += 1
      return options.providers ?? [{ id: 'deepseek-official', name: 'DeepSeek' }]
    },
    async listModels(provider: string) {
      listModelsCount += 1
      return options.models?.[provider] ?? [{ id: 'deepseek-chat' }]
    },
    async prepareCall(config) {
      const index = calls.length
      calls.push(config)
      const handler = options.onCall
      return {
        stream: () => {
          const produced = handler
            ? handler(config, index)
            : chunksFor('默认回复', { inputTokens: 10, outputTokens: 4 })
          return (async function* () {
            const stream = await produced
            for await (const chunk of stream) yield chunk
          })()
        },
      }
    },
  }
  return {
    llm,
    calls,
    get listProvidersCount() { return listProvidersCount },
    get listModelsCount() { return listModelsCount },
  }
}

describe('OpenMontage LLM adapter (T36)', () => {
  it('probes the configured provider route/model and classifies it as text-step-only, never an autonomous Agent', async () => {
    const { root, settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })
    const fake = createLlm({
      providers: [{ id: 'route-a', provider: 'legacy-name' }],
      models: { 'route-a': [{ id: 'model-a' }] },
    })
    const telemetry: OpenMontageLlmTelemetryEvent[] = []
    const decisionLogPath = join(root, 'openmontage', 'llm-decisions.jsonl')
    const adapter = new OpenMontageLlmAdapter({
      llm: fake.llm,
      settings,
      decisionLogPath,
      onTelemetry: (event) => telemetry.push(event),
      env: { ...process.env, TEST_SECRET_TOKEN: 'secret-token-value-123456' },
    })
    const probe = await adapter.probe()
    expect(probe).toMatchObject({
      available: true,
      provider: 'route-a',
      model: 'model-a',
      route: 'route-a',
      mode: 'text-only',
      supportsToolCalling: false,
      agentic: false,
      stageCapability: 'text-step',
      reason: null,
      modelsChecked: true,
    })
    expect(adapter.capability()).toMatchObject({
      mode: 'text-only',
      supportsToolCalling: false,
      agentic: false,
      stageCapability: 'text-step',
      config: { provider: 'route-a', model: 'model-a' },
    })
    expect(fake.calls).toHaveLength(0)
    // Cached while config is unchanged.
    await adapter.probe()
    expect(fake.listProvidersCount).toBe(1)
    const decisions = adapter.getDecisionLog()
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({
      kind: 'initial_probe',
      previous: null,
      current: { provider: 'route-a', model: 'model-a' },
      available: true,
      mode: 'text-only',
      supportsToolCalling: false,
      agentic: false,
    })
    const lines = readFileSync(decisionLogPath, 'utf8').trim().split(/\r?\n/)
    expect(lines).toHaveLength(1)
    const logged = JSON.parse(lines[0]) as Record<string, unknown>
    expect(logged).toMatchObject({ kind: 'initial_probe', available: true, supportsToolCalling: false, agentic: false })
    expect(JSON.stringify(logged)).not.toContain('secret-token-value-123456')
    expect(telemetry.some((event) => event.type === 'llm.decision')).toBe(true)
  })

  it('re-probes and records a model-switch decision when the persisted text config changes', async () => {
    const { root, settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })
    const fake = createLlm({
      providers: [{ id: 'route-a' }, { id: 'route-b' }],
      models: { 'route-a': [{ id: 'model-a' }], 'route-b': [{ id: 'model-b' }] },
    })
    const decisionLogPath = join(root, 'decisions.jsonl')
    const adapter = new OpenMontageLlmAdapter({ llm: fake.llm, settings, decisionLogPath })
    expect((await adapter.probe()).available).toBe(true)
    expect(fake.listProvidersCount).toBe(1)

    settings.setTextGenConfig({ provider: 'route-b', model: 'model-b' })
    const switched = await adapter.probe()
    expect(switched).toMatchObject({ available: true, provider: 'route-b', model: 'model-b', supportsToolCalling: false })
    expect(fake.listProvidersCount).toBe(2)
    const decisions = adapter.getDecisionLog()
    expect(decisions).toHaveLength(2)
    expect(decisions[1]).toMatchObject({
      kind: 'model_switch_reprobe',
      previous: { provider: 'route-a', model: 'model-a' },
      current: { provider: 'route-b', model: 'model-b' },
      available: true,
    })
    const lines = readFileSync(decisionLogPath, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatchObject({ kind: 'model_switch_reprobe', current: { provider: 'route-b', model: 'model-b' } })

    // Route-level refresh helper records nothing when the config did not change.
    expect(await adapter.refreshIfConfigChanged()).toBeNull()
    settings.setTextGenConfig({ provider: 'route-a', model: 'missing-model' })
    const refreshed = await adapter.refreshIfConfigChanged()
    expect(refreshed).toMatchObject({
      kind: 'model_switch_reprobe',
      current: { provider: 'route-a', model: 'missing-model' },
      available: false,
    })
    expect(refreshed?.reason).toContain('不在路由 route-a 的可用列表中')
    expect(fake.listProvidersCount).toBe(3)
  })

  it('reports unavailable provider/model/llm honestly without inventing availability', async () => {
    const { settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'missing-route', model: 'model-a' })
    const missingRoute = new OpenMontageLlmAdapter({ llm: createLlm().llm, settings })
    const routeProbe = await missingRoute.probe()
    expect(routeProbe.available).toBe(false)
    expect(routeProbe.reason).toContain('未在 Harness 找到文字模型路由')
    expect(routeProbe.supportsToolCalling).toBe(false)
    await expect(missingRoute.completeText({ system: 's', user: 'u' })).rejects.toMatchObject({ code: 'LLM_UNAVAILABLE' })

    const { settings: settings2 } = await createSettings()
    settings2.setTextGenConfig({ provider: 'route-a', model: 'missing-model' })
    const missingModel = new OpenMontageLlmAdapter({
      llm: createLlm({ providers: [{ id: 'route-a' }], models: { 'route-a': [{ id: 'other' }] } }).llm,
      settings: settings2,
    })
    const modelProbe = await missingModel.probe()
    expect(modelProbe.available).toBe(false)
    expect(modelProbe.reason).toContain('不在路由 route-a 的可用列表中')

    const noLlm = new OpenMontageLlmAdapter({ llm: null, settings: settings2 })
    const noLlmProbe = await noLlm.probe()
    expect(noLlmProbe.available).toBe(false)
    expect(noLlmProbe.reason).toContain('Harness llm 服务不可用')
  })

  it('completes a text step with providerRoute config, token usage telemetry and usage log', async () => {
    const { root, settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })
    const fake = createLlm({
      providers: [{ id: 'route-a' }],
      models: { 'route-a': [{ id: 'model-a' }] },
      onCall: () => (async function* () {
        yield* chunksFor('生成文本', { inputTokens: 123, outputTokens: 45, cacheReadTokens: 20, cacheWriteTokens: 5 })
      })(),
    })
    const telemetry: OpenMontageLlmTelemetryEvent[] = []
    const usageLogPath = join(root, 'usage.jsonl')
    const adapter = new OpenMontageLlmAdapter({
      llm: fake.llm,
      settings,
      usageLogPath,
      onTelemetry: (event) => telemetry.push(event),
    })
    const result = await adapter.completeText({
      system: '你是测试助手',
      user: '写一句测试',
      step: 'script-draft',
      maxTokens: 200,
      temperature: 0.3,
    })
    expect(result.text).toBe('生成文本')
    expect(result.finishReason).toBe('stop')
    expect(result.usage).toMatchObject({
      inputTokens: 123,
      outputTokens: 45,
      cacheReadTokens: 20,
      cacheWriteTokens: 5,
      calls: 1,
      attempts: 1,
    })
    expect(result.usage.estimatedInputTokens).toBeGreaterThan(0)
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]).toMatchObject({
      provider: 'route-a',
      model: 'model-a',
      system: '你是测试助手',
      messages: [{ role: 'user', content: '写一句测试' }],
      maxTokens: 200,
      temperature: 0.3,
    })
    const usageEvent = telemetry.find((event) => event.type === 'llm.usage')
    expect(usageEvent?.payload).toMatchObject({
      step: 'script-draft',
      provider: 'route-a',
      model: 'model-a',
      inputTokens: 123,
      outputTokens: 45,
      cacheReadTokens: 20,
      cacheWriteTokens: 5,
      mode: 'text-only',
      supportsToolCalling: false,
      agentic: false,
    })
    const logged = JSON.parse(readFileSync(usageLogPath, 'utf8').trim()) as Record<string, unknown>
    expect(logged).toMatchObject({ step: 'script-draft', inputTokens: 123, outputTokens: 45, cacheReadTokens: 20 })
  })

  it('rejects over-limit context before any provider call', async () => {
    const { settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })
    const fake = createLlm({ providers: [{ id: 'route-a' }], models: { 'route-a': [{ id: 'model-a' }] } })
    const adapter = new OpenMontageLlmAdapter({ llm: fake.llm, settings, maxContextTokens: 100 })
    await expect(adapter.completeText({
      system: '系统',
      user: '这是一段明显超过上下文安全上限的中文输入'.repeat(20),
      maxTokens: 50,
    })).rejects.toMatchObject({ code: 'LLM_CONTEXT_LIMIT_EXCEEDED', retryable: false })
    expect(fake.calls).toHaveLength(0)
    expect(estimateTokenCount('中文abc')).toBeGreaterThan(0)
  })

  it('parses structured JSON, validates it, retries invalid output with repair context and aggregates usage', async () => {
    const { settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })
    const outputs = ['不是 JSON', '```json\n{"title":"合成标题","count":2}\n```']
    const fake = createLlm({
      providers: [{ id: 'route-a' }],
      models: { 'route-a': [{ id: 'model-a' }] },
      onCall: (_config, index) => (async function* () {
        yield* chunksFor(outputs[Math.min(index, outputs.length - 1)], { inputTokens: 50 + index, outputTokens: 10 + index })
      })(),
    })
    const telemetry: OpenMontageLlmTelemetryEvent[] = []
    const adapter = new OpenMontageLlmAdapter({ llm: fake.llm, settings, onTelemetry: (event) => telemetry.push(event) })
    const result = await adapter.completeJson<{ title: string; count: number }>(
      { system: '你是脚本助手', user: '返回 JSON', step: 'script-json' },
      (value) => {
        const record = value as Record<string, unknown>
        if (typeof record?.title !== 'string' || typeof record?.count !== 'number') throw new Error('字段不完整')
        return { title: record.title, count: record.count }
      },
    )
    expect(result.value).toEqual({ title: '合成标题', count: 2 })
    expect(fake.calls).toHaveLength(2)
    expect(fake.calls[1].messages[0].content).toContain('上一次输出未通过结构校验')
    expect(fake.calls[1].messages[0].content).toContain('输出不是合法 JSON')
    expect(fake.calls[0].system).toContain('只输出一个严格合法的 JSON')
    expect(result.usage).toMatchObject({
      inputTokens: 101,
      outputTokens: 21,
      calls: 2,
      attempts: 2,
    })
    expect(telemetry.some((event) => event.type === 'llm.structured_retry')).toBe(true)

    const failing = new OpenMontageLlmAdapter({
      llm: createLlm({
        onCall: () => (async function* () { yield* chunksFor('{"wrong":true}') })(),
      }).llm,
      settings: { getTextGenConfig: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }) },
      defaultStructuredRetries: 1,
      defaultRetryDelayMs: 0,
    })
    await expect(failing.completeJson({ system: 's', user: 'u' }, () => { throw new Error('结构不符合') }))
      .rejects.toMatchObject({ code: 'LLM_STRUCTURED_OUTPUT_INVALID', retryable: false })
    expect(() => parseStructuredJson('prefix {"a":1} suffix')).not.toThrow()
  })

  it('supports cancellation, timeout and retryable provider errors with token usage preserved', async () => {
    const { settings } = await createSettings()
    settings.setTextGenConfig({ provider: 'route-a', model: 'model-a' })

    // Caller cancellation aborts an in-flight stream without retrying.
    let cancelledCalls = 0
    const cancelling = new OpenMontageLlmAdapter({
      llm: {
        listProviders: () => [{ id: 'route-a' }],
        listModels: async () => [{ id: 'model-a' }],
        prepareCall: async (config) => {
          cancelledCalls += 1
          return {
            stream: () => (async function* () {
              await new Promise<void>((_resolve, reject) => {
                const signal = config.signal
                if (signal?.aborted) {
                  reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
                  return
                }
                signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
              })
              yield { type: 'text-delta', index: 0, text: 'late' }
            })(),
          }
        },
      },
      settings,
      defaultMaxRetries: 2,
      defaultRetryDelayMs: 0,
    })
    const caller = new AbortController()
    setTimeout(() => caller.abort(), 20)
    await expect(cancelling.completeText({ system: 's', user: 'u', signal: caller.signal }))
      .rejects.toMatchObject({ code: 'LLM_CANCELLED', retryable: false })
    expect(cancelledCalls).toBe(1)

    // Timeout maps to a retryable LLM_TIMEOUT and retries until attempts are exhausted.
    let timeoutCalls = 0
    const timingOut = new OpenMontageLlmAdapter({
      llm: {
        listProviders: () => [{ id: 'route-a' }],
        listModels: async () => [{ id: 'model-a' }],
        prepareCall: async (config) => {
          timeoutCalls += 1
          return {
            stream: () => (async function* () {
              await new Promise<void>((_resolve, reject) => {
                const signal = config.signal
                signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
              })
              yield { type: 'text-delta', index: 0, text: 'late' }
            })(),
          }
        },
      },
      settings,
      defaultMaxRetries: 1,
      defaultRetryDelayMs: 0,
    })
    await expect(timingOut.completeText({ system: 's', user: 'u', timeoutMs: 25 }))
      .rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
    expect(timeoutCalls).toBe(2)

    // A retryable provider error retries and succeeds; a secret in the error is redacted.
    let errorCalls = 0
    const retrying = new OpenMontageLlmAdapter({
      llm: {
        listProviders: () => [{ id: 'route-a' }],
        listModels: async () => [{ id: 'model-a' }],
        prepareCall: async () => {
          const index = errorCalls
          errorCalls += 1
          return {
            stream: () => (async function* () {
              if (index === 0) {
                throw new Error('HTTP 429 rate limit Bearer very-secret-token-value')
              }
              yield* chunksFor('重试成功', { inputTokens: 30, outputTokens: 8 })
            })(),
          }
        },
      },
      settings,
      defaultRetryDelayMs: 0,
      env: { ...process.env, TEST_API_KEY: 'very-secret-token-value' },
      onTelemetry: () => {},
    })
    const recovered = await retrying.completeText({ system: 's', user: 'u' })
    expect(recovered.text).toBe('重试成功')
    expect(recovered.usage).toMatchObject({ inputTokens: 30, outputTokens: 8, calls: 2, attempts: 2 })
    expect(errorCalls).toBe(2)

    let failIndex = 0
    const alwaysFails = new OpenMontageLlmAdapter({
      llm: {
        listProviders: () => [{ id: 'route-a' }],
        listModels: async () => [{ id: 'model-a' }],
        prepareCall: async () => {
          failIndex += 1
          return {
            stream: () => (async function* () {
              throw new Error('HTTP 503 upstream unavailable Authorization: Bearer very-secret-token-value')
            })(),
          }
        },
      },
      settings,
      defaultMaxRetries: 0,
      env: { ...process.env, TEST_API_KEY: 'very-secret-token-value' },
    })
    const failure = await alwaysFails.completeText({ system: 's', user: 'u' }).catch((cause: unknown) => cause)
    expect(failure).toBeInstanceOf(OpenMontageLlmError)
    expect((failure as OpenMontageLlmError).code).toBe('LLM_PROVIDER_ERROR')
    expect((failure as OpenMontageLlmError).retryable).toBe(true)
    expect((failure as OpenMontageLlmError).message).not.toContain('very-secret-token-value')
    expect(failIndex).toBe(1)
  })
})
