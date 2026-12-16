import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { BridgeEvent } from '../../shared/openmontage/protocol'
import { AgentRunnerError, type AgentRunner, type StageOutcome, type StageRunInput } from './AgentRunner'
import { redactBridgeText } from './BridgeClient'
import {
  buildIsolatedAgentEnv,
  collectSecretEnvValues,
  createIsolatedAgentLaunch,
  isSecretKey,
  redactSensitiveText,
  terminateProcessTree,
  type WorkspaceSandbox,
} from './OpenMontageSecurity'
import type { StageAgentContext } from './StageContext'

const STAGE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const DEFAULT_PROBE_TIMEOUT_MS = 10_000
const DEFAULT_RUN_TIMEOUT_MS = 300_000
const DEFAULT_MAX_RETRIES = 1
const DEFAULT_RETRY_DELAY_MS = 500
const DEFAULT_MAX_LINE_BYTES = 1024 * 1024
const DEFAULT_MAX_STDERR_BYTES = 16 * 1024
const DEFAULT_MAX_EVENTS = 5_000
const DEFAULT_MAX_CHECKPOINT_BYTES = 5 * 1024 * 1024
const MAX_STAGED_FILE_BYTES = 512 * 1024
const CHECKPOINT_ARTIFACT_DIRS = ['schemas/artifacts', 'schemas/pipelines']

export interface HarnessHeadlessAgentRunnerOptions {
  /** Absolute path to the Harness executable (Electron exe in production). */
  executable?: string | null
  /** Absolute path to the Harness headless CLI entry (`.../lib/bin.js`). */
  entry?: string | null
  /** Projects root used to derive each stage workspace (`<projectsRoot>/<projectId>`). */
  projectsRoot?: string | null
  /** Optional explicit workspace resolver for embedding/testing. */
  workspaceRootFor?: (input: StageRunInput) => string
  /** Optional installed OpenMontage engine repo for staging read-only upstream references. */
  engineRepoDir?: string | null
  /** Optional isolated DSH home override (must be an explicit absolute directory). */
  dshHomeDir?: string | null
  env?: NodeJS.ProcessEnv
  probeTimeoutMs?: number
  timeoutMs?: number
  maxRetries?: number
  retryDelayMs?: number
  maxLineBytes?: number
  maxStderrBytes?: number
  maxEvents?: number
  maxCheckpointBytes?: number
  sessionIdFor?: (input: StageRunInput) => string | undefined
  now?: () => Date
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  collectSecrets?: () => string[]
}

interface AttemptUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

interface HeadlessFinal {
  reasonKind: string
  text: string
  sessionId: string | null
}

interface AttemptResult {
  exitCode: number | null
  signal: NodeJS.Signals | null
  spawnError: string | null
  timedOut: boolean
  aborted: boolean
  final: HeadlessFinal | null
  sessionId: string | null
  toolCalls: number
  toolResults: number
  usage: AttemptUsage
  stderr: string
}

/**
 * AgentRunner backed by the validated Harness headless CLI (see T03).
 *
 * The child process runs in a workspace-scoped isolated environment built by
 * `createIsolatedAgentLaunch` (no shell, no inherited secret env), streams
 * NDJSON tool/usage events into redacted BridgeEvents, enforces timeouts with
 * process-tree termination, and only auto-retries attempts that had zero tool
 * calls (so a partially executed stage is never blindly replayed).
 */
export class HarnessHeadlessAgentRunner implements AgentRunner {
  private readonly executable: string | null
  private readonly entry: string | null
  private readonly projectsRoot: string | null
  private readonly workspaceRootFor: ((input: StageRunInput) => string) | null
  private readonly engineRepoDir: string | null
  private readonly dshHomeDir: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly probeTimeoutMs: number
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly retryDelayMs: number
  private readonly maxLineBytes: number
  private readonly maxStderrBytes: number
  private readonly maxEvents: number
  private readonly maxCheckpointBytes: number
  private readonly sessionIdFor: ((input: StageRunInput) => string | undefined) | null
  private readonly now: () => Date
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly collectSecrets: () => string[]
  private seq = 0

  constructor(options: HarnessHeadlessAgentRunnerOptions = {}) {
    this.executable = nonEmptyString(options.executable)
    this.entry = nonEmptyString(options.entry)
    this.projectsRoot = nonEmptyString(options.projectsRoot)
    this.workspaceRootFor = options.workspaceRootFor ?? null
    this.engineRepoDir = nonEmptyString(options.engineRepoDir)
    this.dshHomeDir = nonEmptyString(options.dshHomeDir)
    this.env = options.env ?? process.env
    this.probeTimeoutMs = positiveInt(options.probeTimeoutMs, DEFAULT_PROBE_TIMEOUT_MS)
    this.timeoutMs = positiveInt(options.timeoutMs, DEFAULT_RUN_TIMEOUT_MS)
    this.maxRetries = nonNegativeInt(options.maxRetries, DEFAULT_MAX_RETRIES)
    this.retryDelayMs = nonNegativeInt(options.retryDelayMs, DEFAULT_RETRY_DELAY_MS)
    this.maxLineBytes = positiveInt(options.maxLineBytes, DEFAULT_MAX_LINE_BYTES)
    this.maxStderrBytes = positiveInt(options.maxStderrBytes, DEFAULT_MAX_STDERR_BYTES)
    this.maxEvents = positiveInt(options.maxEvents, DEFAULT_MAX_EVENTS)
    this.maxCheckpointBytes = positiveInt(options.maxCheckpointBytes, DEFAULT_MAX_CHECKPOINT_BYTES)
    this.sessionIdFor = options.sessionIdFor ?? null
    this.now = options.now ?? (() => new Date())
    this.sleep = options.sleep ?? abortableSleep
    this.collectSecrets = options.collectSecrets ?? (() => collectSecretEnvValues(this.env))
  }

  async probe(): Promise<{ available: boolean; reason?: string }> {
    if (!this.executable || !this.entry) {
      return {
        available: false,
        reason: '尚未配置 Harness headless CLI 可执行文件与入口（不伪造 Agent 可用）',
      }
    }
    const invalid = validateConfiguredFile(this.executable, 'Harness 可执行文件')
      ?? validateConfiguredFile(this.entry, 'Harness headless CLI 入口')
    if (invalid) return { available: false, reason: this.redact(invalid) }
    const env = buildIsolatedAgentEnv(this.env, {
      envOverrides: { ELECTRON_RUN_AS_NODE: '1' },
      additionalAllowedKeys: ['ELECTRON_RUN_AS_NODE'],
    })
    const outcome = await runProbeProcess(this.executable, [this.entry, '--version'], env, this.probeTimeoutMs)
    if (!outcome.ok) {
      return {
        available: false,
        reason: this.redact(`Harness headless CLI 探测失败：${outcome.message}`),
      }
    }
    const version = outcome.output.split(/\r?\n/)[0]?.trim().slice(0, 120)
    if (!version) {
      return { available: false, reason: 'Harness headless CLI 探测输出为空' }
    }
    return { available: true, reason: `Harness headless CLI ${version} 可用` }
  }

  async runStage(
    input: StageRunInput,
    signal: AbortSignal,
    onEvent: (event: BridgeEvent) => void,
  ): Promise<StageOutcome> {
    if (!input || typeof input.projectId !== 'string' || !PROJECT_ID_PATTERN.test(input.projectId)) {
      throw new AgentRunnerError('AGENT_INPUT_INVALID', '阶段输入缺少合法的项目 ID', false)
    }
    if (typeof input.stage !== 'string' || !STAGE_KEY_PATTERN.test(input.stage)) {
      throw new AgentRunnerError('AGENT_INPUT_INVALID', '阶段输入缺少合法的阶段标识', false)
    }
    const context = input.context
    if (!context) {
      throw new AgentRunnerError('STAGE_CONTEXT_MISSING', '阶段运行缺少 Agent 上下文，无法执行真实阶段', false)
    }
    if (signal.aborted) {
      throw new AgentRunnerError('AGENT_CANCELLED', '阶段运行已取消', false)
    }
    if (!this.executable || !this.entry) {
      throw new AgentRunnerError('AGENT_UNAVAILABLE', '尚未配置 Harness headless CLI 可执行文件与入口（不伪造 Agent 可用）', false)
    }
    const invalid = validateConfiguredFile(this.executable, 'Harness 可执行文件')
      ?? validateConfiguredFile(this.entry, 'Harness headless CLI 入口')
    if (invalid) {
      throw new AgentRunnerError('AGENT_UNAVAILABLE', this.redact(invalid), false)
    }

    const workspaceRoot = this.resolveWorkspaceRoot(input)
    const sessionId = this.sessionIdFor ? normalizeSessionId(this.sessionIdFor(input)) : undefined
    const prompt = buildStagePrompt(input, context, workspaceRoot, this.engineRepoDir !== null)
    this.seq = 0

    const args = [
      this.entry,
      '--profile', 'headless',
      '--json',
      '--permission-mode', 'workspace-write',
      '--approval-policy', 'never',
      ...(sessionId ? ['--session-id', sessionId] : []),
      '-',
    ]
    const envOverrides: Record<string, string> = {
      ELECTRON_RUN_AS_NODE: '1',
      PYTHONUTF8: '1',
    }
    if (this.dshHomeDir) {
      if (!isAbsolute(this.dshHomeDir) || !isDirectory(this.dshHomeDir)) {
        throw new AgentRunnerError('AGENT_CONFIG_INVALID', '配置的 DSH_HOME 不是可用的绝对目录', false)
      }
      envOverrides.DSH_HOME = this.dshHomeDir
    }
    let launch
    try {
      launch = createIsolatedAgentLaunch({
        command: this.executable,
        args,
        workspaceRoot,
        env: this.env,
        envOverrides,
        additionalAllowedEnvKeys: ['ELECTRON_RUN_AS_NODE'],
      })
    } catch (cause) {
      throw new AgentRunnerError(
        'AGENT_LAUNCH_FAILED',
        this.redact(`无法创建隔离 Agent 启动环境：${errorMessage(cause)}`),
        false,
      )
    }
    if (this.engineRepoDir) {
      try {
        this.stageReferenceInputs(launch.workspace, context)
      } catch (cause) {
        throw new AgentRunnerError(
          'STAGE_INPUT_PREPARE_FAILED',
          this.redact(`准备阶段参考文件失败：${errorMessage(cause)}`),
          false,
        )
      }
    }

    let lastCode = 'AGENT_FAILED'
    let lastMessage = '阶段执行失败'
    let lastRetryable = false
    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      if (signal.aborted) throw new AgentRunnerError('AGENT_CANCELLED', '阶段运行已取消', false)
      if (attempt > 1) {
        this.emit(onEvent, input, 'agent.retry', {
          attempt,
          reason: lastCode,
          message: lastMessage,
        })
      }
      const result = await this.executeAttempt(launch, prompt, input, signal, onEvent)
      if (result.aborted || signal.aborted) {
        throw new AgentRunnerError('AGENT_CANCELLED', '阶段运行已取消', false)
      }
      if (result.timedOut) {
        const safeRetry = result.toolCalls === 0
        lastCode = 'AGENT_TIMEOUT'
        lastMessage = `Agent 运行超时（>${this.timeoutMs}ms），已终止进程树`
        lastRetryable = safeRetry
        if (safeRetry && attempt <= this.maxRetries) {
          await this.sleep(this.retryDelayMs * 2 ** (attempt - 1), signal)
          continue
        }
        throw new AgentRunnerError(lastCode, lastMessage, lastRetryable)
      }
      if (result.spawnError) {
        lastCode = 'AGENT_LAUNCH_FAILED'
        lastMessage = `无法启动 Agent 进程：${this.redact(result.spawnError)}`
        lastRetryable = result.toolCalls === 0
        if (lastRetryable && attempt <= this.maxRetries) {
          await this.sleep(this.retryDelayMs * 2 ** (attempt - 1), signal)
          continue
        }
        throw new AgentRunnerError(lastCode, lastMessage, lastRetryable)
      }
      if (result.exitCode !== 0 || !result.final) {
        const safeRetry = result.toolCalls === 0
        lastCode = result.final ? 'AGENT_EXIT_NONZERO' : 'AGENT_OUTPUT_INVALID'
        const detail = result.stderr.trim() || (result.final ? '' : '未收到 final 事件')
        lastMessage = `Agent 未正常完成（退出码 ${result.exitCode ?? 'null'}）${detail ? `：${this.redact(detail).slice(0, 300)}` : ''}`
        lastRetryable = safeRetry
        if (safeRetry && attempt <= this.maxRetries) {
          await this.sleep(this.retryDelayMs * 2 ** (attempt - 1), signal)
          continue
        }
        throw new AgentRunnerError(lastCode, lastMessage, lastRetryable)
      }
      if (result.final.reasonKind !== 'completed') {
        const kind = sanitizeReasonKind(result.final.reasonKind)
        throw new AgentRunnerError(
          kind === 'cancelled' ? 'AGENT_CANCELLED' : 'AGENT_STAGE_FAILED',
          `Agent 阶段结束原因：${kind}${result.final.text ? `（${this.redact(result.final.text).slice(0, 200)}）` : ''}`,
          false,
        )
      }
      const outcome = this.resolveCheckpoint(workspaceRoot, input, context)
      this.emit(onEvent, input, 'agent.completed', {
        checkpointRef: outcome.checkpointRef,
        toolCalls: result.toolCalls,
        toolResults: result.toolResults,
        usage: result.usage,
        sessionId: result.final.sessionId,
      })
      return outcome
    }
    throw new AgentRunnerError(lastCode, lastMessage, lastRetryable)
  }

  private async executeAttempt(
    launch: ReturnType<typeof createIsolatedAgentLaunch>,
    prompt: string,
    input: StageRunInput,
    signal: AbortSignal,
    onEvent: BufferEventEmitter,
  ): Promise<AttemptResult> {
    const result: AttemptResult = {
      exitCode: null,
      signal: null,
      spawnError: null,
      timedOut: false,
      aborted: false,
      final: null,
      sessionId: null,
      toolCalls: 0,
      toolResults: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      stderr: '',
    }
    let child: ChildProcess
    try {
      child = spawn(launch.command, launch.args, {
        cwd: launch.cwd,
        env: launch.env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (cause) {
      result.spawnError = errorMessage(cause)
      return result
    }
    return await new Promise<AttemptResult>((resolveAttempt) => {
      let settled = false
      let stdoutBuffer = ''
      let eventCount = 0
      let terminating = false
      let timer: ReturnType<typeof setTimeout> | null = null
      let hardStopTimer: ReturnType<typeof setTimeout> | null = null

      const finish = () => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (hardStopTimer) clearTimeout(hardStopTimer)
        signal.removeEventListener('abort', onAbort)
        resolveAttempt(result)
      }

      const terminate = (graceMs = 1000) => {
        if (terminating) return
        terminating = true
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        void terminateProcessTree(child, { graceMs, forceWaitMs: 1000 }).catch(() => { /* best effort */ })
        hardStopTimer = setTimeout(finish, graceMs + 2000)
        hardStopTimer.unref?.()
      }

      const onAbort = () => {
        result.aborted = true
        terminate(800)
      }

      if (signal.aborted) {
        result.aborted = true
        terminate(800)
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }

      timer = setTimeout(() => {
        result.timedOut = true
        terminate(1000)
      }, this.timeoutMs)
      timer.unref?.()

      const handleLine = (line: string) => {
        const trimmed = line.replace(/\r$/, '').trim()
        if (!trimmed) return
        let event: Record<string, unknown>
        try {
          const parsed = JSON.parse(trimmed) as unknown
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
          event = parsed as Record<string, unknown>
        } catch {
          return
        }
        eventCount += 1
        if (eventCount > this.maxEvents) {
          result.spawnError = `Agent 事件数量超过上限 ${this.maxEvents}`
          terminate(800)
          return
        }
        this.handleHeadlessEvent(event, input, result, onEvent)
      }

      const consumeStdout = (chunk: string) => {
        stdoutBuffer += chunk
        let newline = stdoutBuffer.indexOf('\n')
        while (newline !== -1) {
          const line = stdoutBuffer.slice(0, newline)
          stdoutBuffer = stdoutBuffer.slice(newline + 1)
          if (line.length <= this.maxLineBytes) handleLine(line)
          newline = stdoutBuffer.indexOf('\n')
        }
        if (stdoutBuffer.length > this.maxLineBytes) stdoutBuffer = ''
      }

      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string | Buffer) => consumeStdout(typeof chunk === 'string' ? chunk : chunk.toString('utf8')))
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string | Buffer) => {
        if (result.stderr.length >= this.maxStderrBytes) return
        const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
        result.stderr += text.slice(0, this.maxStderrBytes - result.stderr.length)
      })
      child.once('error', (cause) => {
        result.spawnError = errorMessage(cause)
        if (result.exitCode === null) finish()
      })
      child.once('close', (code, closeSignal) => {
        result.exitCode = code
        result.signal = closeSignal
        if (stdoutBuffer.trim()) {
          const rest = stdoutBuffer
          stdoutBuffer = ''
          for (const line of rest.split(/\r?\n/)) handleLine(line)
        }
        finish()
      })
      try {
        child.stdin?.on('error', () => { /* child exited before reading prompt */ })
        child.stdin?.end(prompt, 'utf8')
      } catch {
        // handled by process error/close
      }
    })
  }

  private handleHeadlessEvent(
    event: Record<string, unknown>,
    input: StageRunInput,
    result: AttemptResult,
    onEvent: BufferEventEmitter,
  ): void {
    const type = typeof event.type === 'string' ? event.type : ''
    if (type === 'session') {
      const sessionId = typeof event.sessionId === 'string' ? event.sessionId.slice(0, 200) : null
      result.sessionId = sessionId
      this.emit(onEvent, input, 'agent.session', { sessionId })
      return
    }
    if (type === 'tool_call') {
      result.toolCalls += 1
      const tool = typeof event.tool === 'string' ? this.redact(event.tool).slice(0, 80) : 'unknown'
      const callId = typeof event.callId === 'string' ? event.callId.slice(0, 160) : null
      this.emit(onEvent, input, 'agent.tool_call', {
        callId,
        tool,
        inputSummary: this.redact(safeJson(event.input)).slice(0, 500),
      })
      return
    }
    if (type === 'tool_result') {
      result.toolResults += 1
      const callId = typeof event.callId === 'string' ? event.callId.slice(0, 160) : null
      const status = typeof event.status === 'string' ? this.redact(event.status).slice(0, 80) : 'unknown'
      const summarySource = typeof event.result === 'string'
        ? event.result
        : (event.error !== undefined ? safeJson(event.error) : safeJson(event.result))
      this.emit(onEvent, input, 'agent.tool_result', {
        callId,
        status,
        resultSummary: this.redact(summarySource).slice(0, 500),
      })
      return
    }
    if (type === 'status') {
      const phase = typeof event.phase === 'string' ? event.phase : ''
      if (phase === 'step_end' && event.usage && typeof event.usage === 'object' && !Array.isArray(event.usage)) {
        const usage = event.usage as Record<string, unknown>
        const stepUsage: AttemptUsage = {
          inputTokens: nonNegativeInt(usage.inputTokens, 0),
          outputTokens: nonNegativeInt(usage.outputTokens, 0),
          cacheReadTokens: nonNegativeInt(usage.cacheReadTokens, 0),
          cacheWriteTokens: nonNegativeInt(usage.cacheWriteTokens, 0),
        }
        result.usage.inputTokens += stepUsage.inputTokens
        result.usage.outputTokens += stepUsage.outputTokens
        result.usage.cacheReadTokens += stepUsage.cacheReadTokens
        result.usage.cacheWriteTokens += stepUsage.cacheWriteTokens
        this.emit(onEvent, input, 'agent.usage', {
          turn: nonNegativeInt(event.turn, 0),
          step: nonNegativeInt(event.step, 0),
          usage: stepUsage,
          totalUsage: { ...result.usage },
        })
      }
      return
    }
    if (type === 'text') {
      if (typeof event.text === 'string' && event.text.trim()) {
        this.emit(onEvent, input, 'agent.text', { textSummary: this.redact(event.text).slice(0, 2000) })
      }
      return
    }
    if (type === 'final') {
      const reason = event.reason && typeof event.reason === 'object' && !Array.isArray(event.reason)
        ? event.reason as Record<string, unknown>
        : {}
      const reasonKind = typeof reason.kind === 'string' ? reason.kind : 'unknown'
      const final: HeadlessFinal = {
        reasonKind,
        text: typeof event.text === 'string' ? event.text : '',
        sessionId: typeof event.sessionId === 'string' ? event.sessionId.slice(0, 200) : result.sessionId,
      }
      result.final = final
      result.sessionId = final.sessionId
      this.emit(onEvent, input, 'agent.final', {
        reasonKind: sanitizeReasonKind(reasonKind),
        sessionId: final.sessionId,
        usage: { ...result.usage },
        toolCalls: result.toolCalls,
        toolResults: result.toolResults,
      })
    }
  }

  private resolveWorkspaceRoot(input: StageRunInput): string {
    let root: string
    if (this.workspaceRootFor) {
      root = this.workspaceRootFor(input)
    } else if (this.projectsRoot) {
      if (!isAbsolute(this.projectsRoot)) {
        throw new AgentRunnerError('AGENT_WORKSPACE_UNAVAILABLE', '项目根目录必须为绝对路径', false)
      }
      root = resolve(this.projectsRoot, input.projectId)
      if (!isInside(resolve(this.projectsRoot), root) || root === resolve(this.projectsRoot)) {
        throw new AgentRunnerError('AGENT_WORKSPACE_UNAVAILABLE', '项目工作区路径超出项目根目录', false)
      }
    } else {
      throw new AgentRunnerError('AGENT_WORKSPACE_UNAVAILABLE', '未配置 Agent 项目工作区根目录', false)
    }
    if (!isAbsolute(root) || !isDirectory(root)) {
      throw new AgentRunnerError('AGENT_WORKSPACE_UNAVAILABLE', '项目工作区目录不存在或不可用', false)
    }
    const stat = lstatSync(root)
    if (stat.isSymbolicLink()) {
      throw new AgentRunnerError('AGENT_WORKSPACE_UNAVAILABLE', '项目工作区不能是符号链接', false)
    }
    return realpathSync(root)
  }

  private resolveCheckpoint(workspaceRoot: string, input: StageRunInput, context: StageAgentContext): Extract<StageOutcome, { checkpointRef: string }> {
    const filename = `checkpoint_${input.stage}.json`
    const abs = resolve(workspaceRoot, filename)
    if (!isInside(workspaceRoot, abs)) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '检查点路径超出项目工作区', false)
    }
    if (!existsSync(abs)) {
      throw new AgentRunnerError(
        'CHECKPOINT_MISSING',
        `Agent 已结束但未生成阶段检查点 ${filename}，未回写阶段成功状态`,
        false,
      )
    }
    let stat
    try {
      stat = lstatSync(abs)
    } catch {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '无法读取阶段检查点', false)
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点必须是工作区内的普通文件', false)
    }
    if (stat.size <= 0 || stat.size > this.maxCheckpointBytes) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', `阶段检查点大小非法（${stat.size} bytes）`, false)
    }
    let real: string
    try {
      real = realpathSync(abs)
    } catch {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '无法解析阶段检查点路径', false)
    }
    if (!isInside(workspaceRoot, real)) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点真实路径超出项目工作区', false)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(abs, 'utf8')) as unknown
    } catch (cause) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', `阶段检查点不是合法 JSON：${this.redact(errorMessage(cause)).slice(0, 160)}`, false)
    }
    if (!isPlainObject(parsed)) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点必须是 JSON 对象', false)
    }
    if (typeof parsed.version !== 'string' || !parsed.version.trim()) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点缺少 version', false)
    }
    if (parsed.project_id !== input.projectId) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点 project_id 与当前项目不一致', false)
    }
    if (parsed.stage !== input.stage) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点 stage 与当前阶段不一致', false)
    }
    if (context.pipeline && parsed.pipeline_type !== context.pipeline) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点 pipeline_type 与当前流水线不一致', false)
    }
    if (!isPlainObject(parsed.artifacts)) {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点缺少 artifacts 对象', false)
    }
    const status = parsed.status
    if (status !== 'completed' && status !== 'awaiting_approval') {
      throw new AgentRunnerError('CHECKPOINT_INVALID', '阶段检查点 status 必须是 completed 或 awaiting_approval', false)
    }
    return {
      type: status === 'awaiting_approval' ? 'awaiting_approval' : 'completed',
      checkpointRef: `${input.projectId}/${filename}`,
    }
  }

  private stageReferenceInputs(sandbox: WorkspaceSandbox, context: StageAgentContext): void {
    const repoDir = this.engineRepoDir
    if (!repoDir) return
    if (!isAbsolute(repoDir) || !isDirectory(repoDir)) return
    const inputsDir = dirname(sandbox.resolveWritePath('.pa-agent/inputs/.keep', { createParents: true }))
    const copyFile = (sourceRelative: string, targetRelative: string) => {
      const source = resolve(repoDir, ...sourceRelative.split('/'))
      if (!isInside(repoDir, source)) return
      let stat
      try {
        stat = lstatSync(source)
      } catch {
        return
      }
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_STAGED_FILE_BYTES) return
      const target = join(inputsDir, ...targetRelative.split('/'))
      if (!isInside(inputsDir, target)) return
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, readFileSync(source))
    }
    copyFile('AGENT_GUIDE.md', 'AGENT_GUIDE.md')
    copyFile('PROJECT_CONTEXT.md', 'PROJECT_CONTEXT.md')
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(context.pipeline)) {
      copyFile(`pipeline_defs/${context.pipeline}.yaml`, `pipeline_defs/${context.pipeline}.yaml`)
    }
    if (context.skill?.relativePath && /^skills\/[A-Za-z0-9._/-]+\.md$/.test(context.skill.relativePath) && !context.skill.relativePath.includes('..')) {
      copyFile(context.skill.relativePath, context.skill.relativePath)
    }
    for (const dir of CHECKPOINT_ARTIFACT_DIRS) {
      const sourceDir = resolve(repoDir, ...dir.split('/'))
      if (!isDirectory(sourceDir)) continue
      for (const name of readdirSync(sourceDir)) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.json$/.test(name)) continue
        copyFile(`${dir}/${name}`, `${dir}/${name}`)
      }
    }
  }

  private emit(
    onEvent: BufferEventEmitter,
    input: StageRunInput,
    type: string,
    payload: Record<string, unknown>,
  ): void {
    try {
      this.seq += 1
      onEvent({
        projectId: input.projectId,
        runId: input.runId,
        seq: this.seq,
        type,
        ts: this.now().toISOString(),
        payload: this.sanitizePayload(payload),
      })
    } catch {
      // Progress listeners must not break the agent process.
    }
  }

  private sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
    return this.sanitizeValue(payload, 0) as Record<string, unknown>
  }

  // Structured redaction keeps numeric usage counters intact while masking string secrets.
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

  private redact(text: string): string {
    return redactSensitiveText(redactBridgeText(text), this.collectSecrets())
  }
}

type BufferEventEmitter = (event: BridgeEvent) => void

function buildStagePrompt(
  input: StageRunInput,
  context: StageAgentContext,
  workspaceRoot: string,
  hasStagedInputs: boolean,
): string {
  const lines = [
    'Execute the OpenMontage production stage defined below.',
    `Project ID: ${input.projectId}`,
    `Run ID: ${input.runId}`,
    `Stage: ${input.stage}`,
    `Expected revision: ${input.expectedRevision}`,
    `Pipeline hash: ${input.pipelineHash}`,
    ...(input.checkpointRef ? [`Previous checkpoint: ${input.checkpointRef}`] : []),
    `Workspace root: ${workspaceRoot}`,
    'You may read and write only inside the workspace using the upstream OpenMontage rules.',
    'Before finishing, write the stage checkpoint JSON to the workspace root as checkpoint_<stage>.json.',
    'Checkpoint document shape: { "version": "1.0", "project_id": "...", "pipeline_type": "...", "stage": "...", "status": "completed" | "awaiting_approval", "timestamp": "...", "artifacts": { ... } }.',
    'Use the real project_id, pipeline_type and stage from this task; do not invent artifacts.',
    'Do not call paid provider APIs or remote services unless the project context explicitly authorizes them. Do not read or print credentials.',
    ...(hasStagedInputs ? ['Upstream reference files are staged read-only under .pa-agent/inputs/ (AGENT_GUIDE.md, skills, pipeline_defs, schemas).'] : []),
    '',
    context.prompt,
  ]
  if (context.skill?.content) {
    lines.push(
      '',
      `Stage skill content (${context.skill.relativePath}, sha256=${context.skill.sha256}):`,
      context.skill.content,
    )
  }
  return lines.join('\n')
}

function validateConfiguredFile(path: string, label: string): string | null {
  if (!isAbsolute(path)) return `${label}必须为绝对路径`
  if (/[\0\r\n]/.test(path)) return `${label}路径包含非法字符`
  try {
    const stat = lstatSync(path)
    const resolvedStat = stat.isSymbolicLink() ? statSync(realpathSync(path)) : stat
    if (!resolvedStat.isFile()) return `${label}不是普通文件`
    return null
  } catch {
    // Electron exposes app.asar entries through its patched fs; plain Node cannot stat them directly.
    const match = /^(.*?\.asar)[\\/](.+)$/i.exec(path)
    if (match) {
      const archive = match[1]
      const inner = match[2]
      const segments = inner.split(/[\\/]/)
      if (inner && !segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes(':'))) {
        try {
          const archiveStat = statSync(archive)
          if (archiveStat.isFile()) return null
        } catch {
          // fall through to missing file error
        }
      }
    }
    return `${label}不存在或不可访问`
  }
}

function runProbeProcess(
  executable: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ ok: boolean; output: string; message: string }> {
  return new Promise((resolveProbe) => {
    let settled = false
    let output = ''
    let stderr = ''
    const child = spawn(executable, args, {
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const finish = (ok: boolean, message: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveProbe({ ok, output: output.trim(), message })
    }
    const timer = setTimeout(() => {
      void terminateProcessTree(child, { graceMs: 500, forceWaitMs: 500 }).catch(() => { /* best effort */ })
      finish(false, `探测超时（>${timeoutMs}ms）`)
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (chunk: Buffer) => {
      if (output.length < 4096) output += chunk.toString('utf8').slice(0, 4096 - output.length)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2048) stderr += chunk.toString('utf8').slice(0, 2048 - stderr.length)
    })
    child.once('error', (cause) => finish(false, errorMessage(cause)))
    child.once('close', (code) => {
      if (code === 0) finish(true, '')
      else finish(false, `退出码 ${code ?? 'null'}${(stderr || output).trim() ? `：${(stderr || output).trim().slice(0, 160)}` : ''}`)
    })
  })
}

function normalizeSessionId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(trimmed)) return undefined
  return trimmed
}

function sanitizeReasonKind(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return (normalized || 'unknown').slice(0, 40)
}

function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value)
    return typeof json === 'string' ? json : ''
  } catch {
    return ''
  }
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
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

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>((resolveSleep, rejectSleep) => {
    if (signal?.aborted) {
      rejectSleep(new AgentRunnerError('AGENT_CANCELLED', '阶段运行已取消', false))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolveSleep()
    }, ms)
    timer.unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      rejectSleep(new AgentRunnerError('AGENT_CANCELLED', '阶段运行已取消', false))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
