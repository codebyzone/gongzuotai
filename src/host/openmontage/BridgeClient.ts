import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { terminateProcessTree } from './ProcessTree'
import {
  BRIDGE_MAX_MESSAGE_BYTES,
  BRIDGE_REQUEST_ID_PATTERN,
  OPENMONTAGE_PROTOCOL_VERSION,
  isBridgeError,
  isBridgeEvent,
  isBridgeHelloResult,
  isBridgeMethod,
  isBridgeReply,
  type BridgeEvent,
  type BridgeHelloResult,
  type BridgeMethod,
  type BridgeReply,
  type BridgeRequest,
} from '../../shared/openmontage/protocol'

const MINIMAL_ENV_KEYS = new Set([
  'path',
  'systemroot',
  'windir',
  'comspec',
  'pathext',
  'temp',
  'tmp',
  'tmpdir',
  'home',
  'userprofile',
  'lang',
  'lc_all',
  'lc_ctype',
  'term',
])

export function buildBridgeEnv(parent: NodeJS.ProcessEnv = process.env, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  const seen = new Set<string>()
  for (const [key, value] of Object.entries(parent)) {
    if (value === undefined) continue
    const normalized = key.toLowerCase()
    if (!MINIMAL_ENV_KEYS.has(normalized) || seen.has(normalized)) continue
    seen.add(normalized)
    env[key] = value
  }
  return { ...env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...overrides }
}

export function redactBridgeText(text: string): string {
  let out = text
  out = out.replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s:"'<>|]+/gi, '$1[USER]')
  out = out.replace(/([A-Za-z]:[\\/]+Documents and Settings[\\/]+)[^\\/\s:"'<>|]+/gi, '$1[USER]')
  out = out.replace(/(\/home\/|\/Users\/)[^/\s:"'<>|]+/g, '$1[USER]')
  out = out.replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
  out = out.replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, 'sk-[REDACTED]')
  out = out.replace(/\b(x-api-key)\s*:\s*\S+/gi, '$1: [REDACTED]')
  out = out.replace(
    /(["'])([A-Za-z0-9_]*(?:api[_-]?key|token|secret|password|passwd|authorization|cookie)[A-Za-z0-9_]*)\1\s*:\s*("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
    '$1$2$1: "[REDACTED]"',
  )
  out = out.replace(
    /\b([A-Z0-9_]*(?:API[_-]?KEY|ACCESS[_-]?TOKEN|REFRESH[_-]?TOKEN|SECRET|PASSWORD|PASSWD|COOKIE|AUTHORIZATION|PRIVATE[_-]?KEY)[A-Z0-9_]*)\s*([:=])\s*(?!\[REDACTED\]|Bearer\s+\[REDACTED\])("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    '$1$2[REDACTED]',
  )
  out = out.replace(
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|authorization|cookie|private[_-]?key)\b\s*([:=])\s*(?!\[REDACTED\]|Bearer\s+\[REDACTED\])("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    '$1$2[REDACTED]',
  )
  out = out.replace(/([?&](?:api[_-]?key|access[_-]?token|token|key)=)[^&\s]+/gi, '$1[REDACTED]')
  return out
}

export type BridgeClientState = 'idle' | 'starting' | 'ready' | 'closing' | 'closed' | 'failed'

export interface BridgeClientOptions {
  command: string
  args?: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  envOverrides?: NodeJS.ProcessEnv
  requestTimeoutMs?: number
  handshakeTimeoutMs?: number
  maxMessageBytes?: number
  maxPendingRequests?: number
  maxStderrBytes?: number
  engineCommit?: string
  onEvent?: (event: BridgeEvent) => void
  onLog?: (line: string) => void
  logWriter?: { write(line: string): void }
}

export interface BridgeRequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

export class BridgeClientError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(code: string, message: string, retryable = false) {
    super(message)
    this.name = 'BridgeClientError'
    this.code = code
    this.retryable = retryable
  }
}

export class BridgeRemoteError extends BridgeClientError {
  constructor(code: string, message: string, retryable = false) {
    super(code, message, retryable)
    this.name = 'BridgeRemoteError'
  }
}

interface PendingRequest {
  method: BridgeMethod
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  cleanupAbort?: () => void
}

export class BridgeClient {
  private readonly options: BridgeClientOptions
  private readonly maxMessageBytes: number
  private readonly maxPendingRequests: number
  private readonly maxStderrBytes: number
  private readonly requestTimeoutMs: number
  private readonly handshakeTimeoutMs: number
  private child: ChildProcessWithoutNullStreams | null = null
  private state: BridgeClientState = 'idle'
  private stdoutBuffer = ''
  private stderrRaw = ''
  private stderrLineBuffer = ''
  private pending = new Map<string, PendingRequest>()
  private issued = new Set<string>()
  private lastEventSeq = new Map<string, number>()
  private exitWaiters: Array<() => void> = []

  constructor(options: BridgeClientOptions) {
    if (!options.command || !isAbsolute(options.command)) {
      throw new BridgeClientError('INVALID_COMMAND', 'Bridge 命令必须为绝对路径')
    }
    if (!options.cwd || !isAbsolute(options.cwd)) {
      throw new BridgeClientError('INVALID_CWD', 'Bridge 工作目录必须为绝对路径')
    }
    this.options = options
    this.maxMessageBytes = options.maxMessageBytes ?? BRIDGE_MAX_MESSAGE_BYTES
    this.maxPendingRequests = options.maxPendingRequests ?? 16
    this.maxStderrBytes = options.maxStderrBytes ?? 64 * 1024
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 10_000
  }

  get currentState(): BridgeClientState {
    return this.state
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  get stderrTail(): string {
    return redactBridgeText(this.stderrRaw)
  }

  async start(): Promise<BridgeHelloResult> {
    if (this.state !== 'idle') {
      throw new BridgeClientError('ALREADY_STARTED', `BridgeClient 当前状态为 ${this.state}，不能重复启动`)
    }
    this.state = 'starting'
    const env = this.options.env ?? buildBridgeEnv(process.env, this.options.envOverrides)
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(this.options.command, this.options.args ?? [], {
        cwd: this.options.cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      this.state = 'failed'
      throw new BridgeClientError('PROCESS_ERROR', `无法启动 Bridge 进程: ${redactBridgeText(errorMessage(error))}`)
    }
    this.child = child
    this.attachProcess(child)
    try {
      const result = await this.sendRequest(
        'hello',
        { client: 'paipiange', protocolVersion: OPENMONTAGE_PROTOCOL_VERSION },
        { timeoutMs: this.handshakeTimeoutMs },
        true,
      )
      if (!isBridgeHelloResult(result)) {
        throw new BridgeClientError('INVALID_HELLO', 'Bridge hello 响应缺少协议版本或 bridgeVersion')
      }
      if (result.protocolVersion !== OPENMONTAGE_PROTOCOL_VERSION) {
        throw new BridgeClientError(
          'PROTOCOL_VERSION_MISMATCH',
          `Bridge 协议版本不兼容：期望 ${OPENMONTAGE_PROTOCOL_VERSION}，实际 ${result.protocolVersion}`,
        )
      }
      if (this.options.engineCommit && result.engineCommit !== this.options.engineCommit) {
        throw new BridgeClientError(
          'ENGINE_COMMIT_MISMATCH',
          `Bridge 引擎 commit 不匹配：期望 ${this.options.engineCommit}，实际 ${result.engineCommit ?? 'unknown'}`,
        )
      }
      this.state = 'ready'
      return result
    } catch (error) {
      const failure =
        error instanceof BridgeClientError
          ? error
          : new BridgeClientError('HANDSHAKE_FAILED', redactBridgeText(errorMessage(error)))
      if ((this.state as BridgeClientState) !== 'failed') this.state = 'failed'
      this.rejectAllPending(failure)
      await this.killChildProcess()
      throw failure
    }
  }

  request<Result = unknown>(
    method: BridgeMethod,
    params: Record<string, unknown> = {},
    options: BridgeRequestOptions = {},
  ): Promise<Result> {
    if (!isBridgeMethod(method)) {
      return Promise.reject(new BridgeClientError('METHOD_NOT_ALLOWED', `不允许的 Bridge 方法: ${String(method)}`))
    }
    if (this.state !== 'ready') {
      return Promise.reject(new BridgeClientError('NOT_READY', `Bridge 尚未就绪（当前状态 ${this.state}）`))
    }
    return this.sendRequest(method, params, options, false) as Promise<Result>
  }

  async close(): Promise<void> {
    if (this.state === 'closed') return
    if (this.state === 'idle') {
      this.state = 'closed'
      return
    }
    const wasFailed = this.state === 'failed'
    this.state = 'closing'
    this.rejectAllPending(new BridgeClientError('CLOSED', 'Bridge 连接已关闭'))
    try {
      this.child?.stdin.end()
    } catch {
      // 子进程可能已退出
    }
    if (!wasFailed) await this.killChildProcess()
    else await this.waitForExit(1000)
    this.state = 'closed'
  }

  private sendRequest(
    method: BridgeMethod,
    params: Record<string, unknown>,
    options: BridgeRequestOptions,
    allowStarting: boolean,
  ): Promise<unknown> {
    if (!(params !== null && typeof params === 'object' && !Array.isArray(params))) {
      return Promise.reject(new BridgeClientError('INVALID_PARAMS', 'Bridge 请求 params 必须是对象'))
    }
    if (allowStarting && this.state !== 'starting') {
      return Promise.reject(new BridgeClientError('NOT_READY', `Bridge 尚未就绪（当前状态 ${this.state}）`))
    }
    if (!allowStarting && this.state !== 'ready') {
      return Promise.reject(new BridgeClientError('NOT_READY', `Bridge 尚未就绪（当前状态 ${this.state}）`))
    }
    const child = this.child
    if (!child || !child.stdin || child.stdin.destroyed) {
      return Promise.reject(new BridgeClientError('NOT_READY', 'Bridge stdin 不可用'))
    }
    const signal = options.signal
    if (signal?.aborted) {
      return Promise.reject(new BridgeClientError('ABORTED', 'Bridge 请求已取消'))
    }
    if (this.pending.size >= this.maxPendingRequests) {
      return Promise.reject(new BridgeClientError('TOO_MANY_PENDING', `并发请求超过上限 ${this.maxPendingRequests}`))
    }
    const requestId = randomUUID()
    if (!BRIDGE_REQUEST_ID_PATTERN.test(requestId)) {
      return Promise.reject(new BridgeClientError('INVALID_REQUEST_ID', '生成的 requestId 不符合协议'))
    }
    const request: BridgeRequest = {
      protocolVersion: OPENMONTAGE_PROTOCOL_VERSION,
      requestId,
      method,
      params,
    }
    let line: string
    try {
      line = `${JSON.stringify(request)}\n`
    } catch (error) {
      return Promise.reject(new BridgeClientError('INVALID_PARAMS', `params 无法序列化: ${redactBridgeText(errorMessage(error))}`))
    }
    if (Buffer.byteLength(line, 'utf8') > this.maxMessageBytes) {
      return Promise.reject(
        new BridgeClientError('MESSAGE_TOO_LARGE', `请求消息超过 ${this.maxMessageBytes} 字节上限`),
      )
    }
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        const pending = this.pending.get(requestId)
        if (!pending) return
        this.pending.delete(requestId)
        pending.cleanupAbort?.()
        pending.reject(new BridgeClientError('TIMEOUT', `Bridge 请求 ${method} 超时（${timeoutMs}ms）`, true))
      }, timeoutMs)
      timer.unref?.()
      const cleanupAbort = signal
        ? (() => {
            const onAbort = () => {
              const pending = this.pending.get(requestId)
              if (!pending) return
              this.pending.delete(requestId)
              clearTimeout(pending.timer)
              pending.cleanupAbort?.()
              pending.reject(new BridgeClientError('ABORTED', `Bridge 请求 ${method} 已取消`))
            }
            signal.addEventListener('abort', onAbort, { once: true })
            return () => signal.removeEventListener('abort', onAbort)
          })()
        : undefined
      this.pending.set(requestId, { method, resolve, reject, timer, cleanupAbort })
      this.issued.add(requestId)
      try {
        child.stdin.write(line, 'utf8', (error) => {
          if (!error) return
          const pending = this.pending.get(requestId)
          if (!pending) return
          this.pending.delete(requestId)
          clearTimeout(pending.timer)
          pending.cleanupAbort?.()
          pending.reject(new BridgeClientError('WRITE_FAILED', `无法写入 Bridge 请求: ${redactBridgeText(error.message)}`))
        })
      } catch (error) {
        this.pending.delete(requestId)
        clearTimeout(timer)
        cleanupAbort?.()
        reject(new BridgeClientError('WRITE_FAILED', `无法写入 Bridge 请求: ${redactBridgeText(errorMessage(error))}`))
      }
    })
  }

  private attachProcess(child: ChildProcessWithoutNullStreams): void {
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.handleStdout(chunk))
    child.stderr.on('data', (chunk: string) => this.handleStderr(chunk))
    child.stdin.on('error', (error) => {
      if (this.state === 'closing' || this.state === 'closed') return
      this.failConnection('PROCESS_ERROR', `Bridge stdin 错误: ${redactBridgeText(error.message)}`)
    })
    child.on('error', (error) => {
      if (this.state === 'closing' || this.state === 'closed') return
      this.failConnection('PROCESS_ERROR', `Bridge 进程错误: ${redactBridgeText(error.message)}`)
    })
    child.on('exit', (code, signal) => {
      this.flushStderr()
      for (const waiter of this.exitWaiters.splice(0)) waiter()
      if (this.state === 'closing' || this.state === 'closed') {
        this.state = 'closed'
        return
      }
      if (this.state === 'failed') return
      const tail = this.stderrTail.trim()
      const message = `Bridge 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'})${tail ? `: ${tail.slice(-2000)}` : ''}`
      this.state = 'failed'
      this.rejectAllPending(new BridgeClientError('PROCESS_EXITED', message))
    })
  }

  private handleStderr(chunk: string): void {
    this.stderrLineBuffer += chunk
    let newlineIndex: number
    while ((newlineIndex = this.stderrLineBuffer.indexOf('\n')) !== -1) {
      let line = this.stderrLineBuffer.slice(0, newlineIndex)
      this.stderrLineBuffer = this.stderrLineBuffer.slice(newlineIndex + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      this.recordStderrLine(line)
    }
  }

  private flushStderr(): void {
    if (!this.stderrLineBuffer) return
    const line = this.stderrLineBuffer
    this.stderrLineBuffer = ''
    this.recordStderrLine(line)
  }

  private recordStderrLine(rawLine: string): void {
    const sanitized = redactBridgeText(rawLine)
    this.stderrRaw += `${sanitized}\n`
    while (this.stderrRaw.length > 0 && Buffer.byteLength(this.stderrRaw, 'utf8') > this.maxStderrBytes) {
      const overflow = Buffer.byteLength(this.stderrRaw, 'utf8') - this.maxStderrBytes
      this.stderrRaw = Buffer.from(this.stderrRaw, 'utf8').subarray(overflow).toString('utf8')
      const firstNewline = this.stderrRaw.indexOf('\n')
      if (firstNewline >= 0 && this.stderrRaw.length > this.maxStderrBytes) {
        this.stderrRaw = this.stderrRaw.slice(firstNewline + 1)
      } else if (firstNewline < 0) {
        this.stderrRaw = ''
      }
    }
    try {
      this.options.onLog?.(sanitized)
    } catch {
      // 日志回调异常不影响协议
    }
    try {
      this.options.logWriter?.write(sanitized)
    } catch {
      // 日志写入异常不影响协议
    }
  }

  private handleStdout(chunk: string): void {
    if (this.state !== 'starting' && this.state !== 'ready') return
    this.stdoutBuffer += chunk
    let newlineIndex: number
    while ((newlineIndex = this.stdoutBuffer.indexOf('\n')) !== -1) {
      let line = this.stdoutBuffer.slice(0, newlineIndex)
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (Buffer.byteLength(line, 'utf8') > this.maxMessageBytes) {
        this.failConnection('MESSAGE_TOO_LARGE', `Bridge 单条消息超过 ${this.maxMessageBytes} 字节上限`)
        return
      }
      if (line.trim().length === 0) continue
      this.handleProtocolLine(line)
      if (this.state !== 'starting' && this.state !== 'ready') return
    }
    if (Buffer.byteLength(this.stdoutBuffer, 'utf8') > this.maxMessageBytes) {
      this.failConnection('MESSAGE_TOO_LARGE', `Bridge 单条消息超过 ${this.maxMessageBytes} 字节上限`)
    }
  }

  private handleProtocolLine(line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      this.failConnection('MALFORMED_JSON', 'Bridge stdout 输出非法 JSON')
      return
    }
    if (isPlainRecord(parsed) && ('ok' in parsed || 'requestId' in parsed)) {
      if (!isBridgeReply(parsed)) {
        this.failConnection('INVALID_REPLY', 'Bridge 回复不符合协议 schema')
        return
      }
      this.handleReply(parsed)
      return
    }
    if (isBridgeEvent(parsed)) {
      this.handleEvent(parsed)
      return
    }
    this.failConnection('INVALID_MESSAGE', 'Bridge stdout 消息既不是合法回复也不是合法事件')
  }

  private handleReply(reply: BridgeReply): void {
    const pending = this.pending.get(reply.requestId)
    if (!pending) {
      if (this.issued.has(reply.requestId)) return
      this.failConnection('UNKNOWN_REPLY', `收到未知 requestId 的回复: ${reply.requestId}`)
      return
    }
    this.pending.delete(reply.requestId)
    clearTimeout(pending.timer)
    pending.cleanupAbort?.()
    if (reply.ok) {
      pending.resolve(reply.result)
      return
    }
    if (!isBridgeError(reply.error)) {
      this.failConnection('INVALID_REPLY', 'Bridge 错误回复缺少合法 error 对象')
      return
    }
    pending.reject(
      new BridgeRemoteError(
        reply.error.code,
        redactBridgeText(reply.error.message).slice(0, 4000),
        reply.error.retryable,
      ),
    )
  }

  private handleEvent(event: BridgeEvent): void {
    const key = `${event.projectId}\u0000${event.runId}`
    const lastSeq = this.lastEventSeq.get(key) ?? 0
    if (event.seq <= lastSeq) {
      this.failConnection('INVALID_EVENT', `Bridge 事件 seq 非单调: ${event.projectId}/${event.runId} seq=${event.seq}`)
      return
    }
    this.lastEventSeq.set(key, event.seq)
    try {
      this.options.onEvent?.(event)
    } catch {
      // 事件回调异常不影响协议
    }
  }

  private failConnection(code: string, message: string): void {
    if (this.state === 'closing' || this.state === 'closed' || this.state === 'failed') {
      return
    }
    this.state = 'failed'
    this.rejectAllPending(new BridgeClientError(code, redactBridgeText(message)))
    void this.killChildProcess()
  }

  private rejectAllPending(error: Error): void {
    const entries = [...this.pending.values()]
    this.pending.clear()
    for (const pending of entries) {
      clearTimeout(pending.timer)
      pending.cleanupAbort?.()
      pending.reject(error)
    }
  }

  private async killChildProcess(): Promise<void> {
    const child = this.child
    if (!child) return
    if (child.exitCode !== null || child.signalCode !== null) return
    await terminateProcessTree(child, { graceMs: 3000, forceWaitMs: 1000 })
  }

  private waitForExit(timeoutMs: number): Promise<void> {
    const child = this.child
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      timer.unref?.()
      this.exitWaiters.push(done)
    })
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
