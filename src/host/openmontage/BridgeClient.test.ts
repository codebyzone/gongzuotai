import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BRIDGE_ALLOWED_METHODS, BRIDGE_MAX_MESSAGE_BYTES } from '../../shared/openmontage/protocol'
import {
  BridgeClient,
  BridgeClientError,
  BridgeRemoteError,
  buildBridgeEnv,
  redactBridgeText,
  type BridgeClientOptions,
} from './BridgeClient'

const FIXTURE_SOURCE = `
const readline = require('node:readline')
const env = process.env
function write(obj) { process.stdout.write(JSON.stringify(obj) + '\\n') }
function replyOk(req, result) { write({ requestId: req.requestId, ok: true, result }) }
function replyErr(req, code, message, retryable) { write({ requestId: req.requestId, ok: false, error: { code, message, retryable: retryable === true } }) }
function emit(req, seq, type, payload) {
  const p = req.params || {}
  const projectId = typeof p.projectId === 'string' ? p.projectId : 'proj-fixture'
  const runId = typeof p.runId === 'string' ? p.runId : 'run-fixture'
  write({ projectId, runId, seq, type, ts: new Date().toISOString(), payload })
}
if (env.FIXTURE_STARTUP_GARBAGE === '1') {
  process.stdout.write('this is not json\\n')
}
const rl = readline.createInterface({ input: process.stdin, terminal: false })
rl.on('line', (line) => {
  if (!line.trim()) return
  let req
  try { req = JSON.parse(line) } catch { process.exit(2) }
  const params = req.params || {}
  const fix = params.__fixture
  if (fix === 'malformed') { process.stdout.write('{bad json\\n'); return }
  if (fix === 'invalidReply') { write({ requestId: req.requestId, ok: true }); return }
  if (fix === 'unknownReply') { write({ requestId: 'ffffffff-unknown-id-0000', ok: true, result: {} }); return }
  if (fix === 'tooLarge') { write({ requestId: req.requestId, ok: true, result: { blob: 'x'.repeat(5000) } }); return }
  if (fix === 'error') { replyErr(req, 'TEST_ERROR', 'remote failed Authorization: Bearer secret-token-123', false); return }
  if (fix === 'badSeq') { emit(req, 2, 'health.tick', {}); emit(req, 1, 'health.tick', {}); replyOk(req, { ok: true }); return }
  if (fix === 'emitEvents') { emit(req, 1, 'tool.started', { tool: 'fixture' }); emit(req, 2, 'tool.finished', { ok: true }); replyOk(req, { emitted: 2 }); return }
  if (fix === 'stderrOnly') {
    const bs = String.fromCharCode(92)
    process.stderr.write('Authorization: Bearer super-secret-token-123\\n')
    process.stderr.write('OPENAI_API_KEY=sk-fixture-abcdef1234567890\\n')
    process.stderr.write('C:' + bs + 'Users' + bs + 'Alice' + bs + 'private' + bs + 'file.txt\\n')
    process.stderr.write('/home/bob/.ssh/id_rsa\\n')
    process.stderr.write('https://example.test/cb?token=urlsecretvalue&x=1\\n')
    replyOk(req, { logged: true })
    return
  }
  if (fix === 'exit') {
    process.stderr.write('Authorization: Bearer super-secret-token-123\\n')
    process.stderr.write('OPENAI_API_KEY=sk-fixture-abcdef1234567890\\n')
    process.stderr.write('api_key: another-secret\\n')
    process.exit(3)
    return
  }
  if (req.method === 'hello') {
    replyOk(req, {
      protocolVersion: Number(env.FIXTURE_PROTOCOL_VERSION || '1'),
      bridgeVersion: 'fixture-1.0.0',
      engineCommit: env.FIXTURE_ENGINE_COMMIT || 'fixture-commit',
    })
    return
  }
  if (req.method === 'health') {
    const delayMs = Number(params.delayMs || 0)
    const result = { tag: params.tag ?? null, delayMs, argvCount: process.argv.length, projectId: params.projectId ?? null }
    if (delayMs > 0) setTimeout(() => replyOk(req, result), delayMs)
    else replyOk(req, result)
    return
  }
  replyErr(req, 'METHOD_NOT_ALLOWED', 'unknown method ' + String(req.method))
})
rl.on('close', () => process.exit(0))
`

let fixtureRoot = ''
let fixtureScript = ''

beforeAll(() => {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'paipiange-bridge-test-'))
  const scriptDir = join(fixtureRoot, 'bridge dir & 中文')
  mkdirSync(scriptDir, { recursive: true, mode: 0o700 })
  fixtureScript = join(scriptDir, 'fixture bridge.cjs')
  writeFileSync(fixtureScript, FIXTURE_SOURCE, 'utf8')
})

afterAll(() => {
  if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true })
})

function createClient(overrides: Partial<BridgeClientOptions> = {}): BridgeClient {
  return new BridgeClient({
    command: process.execPath,
    args: [fixtureScript],
    cwd: fixtureRoot,
    requestTimeoutMs: 2000,
    handshakeTimeoutMs: 2000,
    ...overrides,
  })
}

async function startClient(overrides: Partial<BridgeClientOptions> = {}): Promise<BridgeClient> {
  const client = createClient(overrides)
  await client.start()
  return client
}

describe('bridge protocol schema', () => {
  it('keeps TypeScript constants aligned with the documented JSON schema', () => {
    const schema = JSON.parse(
      readFileSync(join(process.cwd(), 'docs/openmontage/protocol/bridge-protocol.v1.schema.json'), 'utf8'),
    ) as {
      'x-maxMessageBytes': number
      $defs: { method: { enum: string[] }; request: { properties: { protocolVersion: { const: number } } } }
    }
    expect(schema.$defs.method.enum).toEqual([...BRIDGE_ALLOWED_METHODS])
    expect(schema.$defs.request.properties.protocolVersion.const).toBe(1)
    expect(schema['x-maxMessageBytes']).toBe(BRIDGE_MAX_MESSAGE_BYTES)
  })

  it('redacts common credentials and local user paths', () => {
    const input = [
      'Authorization: Bearer abc.def-123',
      'OPENAI_API_KEY=sk-fixture-abcdef1234567890',
      '{"api_key":"super-secret","password":"pass123","note":"ok"}',
      'x-api-key: header-secret',
      'C:\\Users\\Alice\\secret.txt C:/Users/Bob/x',
      '/home/carol/.ssh/id_rsa',
      '/Users/dave/Library/file',
      'https://example.test/path?token=topsecret&x=1',
    ].join('\n')
    const out = redactBridgeText(input)
    for (const secret of [
      'abc.def-123',
      'sk-fixture-abcdef1234567890',
      'super-secret',
      'pass123',
      'header-secret',
      'Alice',
      'Bob',
      'carol',
      'dave',
      'topsecret',
    ]) {
      expect(out).not.toContain(secret)
    }
    expect(out).toContain('Bearer [REDACTED]')
    expect(out).toContain('[USER]')
    expect(out).toContain('[REDACTED]')
  })

  it('builds a minimal environment without unrelated secret variables', () => {
    const env = buildBridgeEnv(
      {
        Path: 'C:\\bin',
        SYSTEMROOT: 'C:\\Windows',
        OPENAI_API_KEY: 'sk-parent-secret',
        AWS_SECRET_ACCESS_KEY: 'aws-secret',
        TEMP: 'C:\\Temp',
      },
      { CUSTOM_FLAG: '1' },
    )
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(env.Path).toBe('C:\\bin')
    expect(env.SYSTEMROOT).toBe('C:\\Windows')
    expect(env.CUSTOM_FLAG).toBe('1')
    expect(env.PYTHONUTF8).toBe('1')
  })
})

describe('BridgeClient subprocess contract', () => {
  it('rejects non-absolute commands at construction', () => {
    expect(() => createClient({ command: 'node' })).toThrowError(BridgeClientError)
    try {
      createClient({ command: 'node' })
    } catch (error) {
      expect((error as BridgeClientError).code).toBe('INVALID_COMMAND')
    }
  })

  it('performs hello handshake and checks protocol version and engine commit', async () => {
    const client = await startClient({ engineCommit: 'fixture-commit' })
    try {
      expect(client.currentState).toBe('ready')
      const health = await client.request<{ tag: string }>('health', { tag: 'first' })
      expect(health.tag).toBe('first')
    } finally {
      await client.close()
    }
    expect(client.currentState).toBe('closed')

    const wrongVersion = createClient({ envOverrides: { FIXTURE_PROTOCOL_VERSION: '2' } })
    await expect(wrongVersion.start()).rejects.toMatchObject({ code: 'PROTOCOL_VERSION_MISMATCH' })
    await wrongVersion.close()

    const wrongCommit = createClient({
      engineCommit: 'expected-commit',
      envOverrides: { FIXTURE_ENGINE_COMMIT: 'actual-commit' },
    })
    await expect(wrongCommit.start()).rejects.toMatchObject({ code: 'ENGINE_COMMIT_MISMATCH' })
    await wrongCommit.close()
  })

  it('enforces the method allowlist locally without sending unknown methods', async () => {
    const client = await startClient()
    try {
      await expect(client.request('evil.method' as never, {})).rejects.toMatchObject({
        code: 'METHOD_NOT_ALLOWED',
      })
      await expect(client.request('health', null as never)).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
      await expect(client.request('health', { tag: 'still-alive' })).resolves.toMatchObject({ tag: 'still-alive' })
    } finally {
      await client.close()
    }
  })

  it('correlates concurrent out-of-order replies and enforces max pending', async () => {
    const client = await startClient({ maxPendingRequests: 2 })
    try {
      const order: string[] = []
      const slow = client.request<{ tag: string }>('health', { delayMs: 250, tag: 'slow' }).then((value) => {
        order.push(value.tag)
        return value
      })
      const fast = client.request<{ tag: string }>('health', { delayMs: 10, tag: 'fast' }).then((value) => {
        order.push(value.tag)
        return value
      })
      await expect(client.request('health', { tag: 'overflow' })).rejects.toMatchObject({ code: 'TOO_MANY_PENDING' })
      await expect(Promise.all([slow, fast])).resolves.toHaveLength(2)
      expect(order).toEqual(['fast', 'slow'])
      await expect(client.request('health', { tag: 'after' })).resolves.toMatchObject({ tag: 'after' })
    } finally {
      await client.close()
    }
  })

  it('times out requests, ignores late replies and keeps the session usable', async () => {
    const client = await startClient({ requestTimeoutMs: 100, handshakeTimeoutMs: 2000 })
    try {
      await expect(client.request('health', { delayMs: 350, tag: 'late' })).rejects.toMatchObject({ code: 'TIMEOUT' })
      await new Promise((resolve) => setTimeout(resolve, 450))
      expect(client.currentState).toBe('ready')
      await expect(client.request('health', { tag: 'recovered' })).resolves.toMatchObject({ tag: 'recovered' })
    } finally {
      await client.close()
    }
  })

  it('aborts an in-flight request with AbortSignal without breaking the session', async () => {
    const client = await startClient()
    try {
      const controller = new AbortController()
      const pending = client.request('health', { delayMs: 300, tag: 'abort' }, { signal: controller.signal })
      controller.abort()
      await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(client.currentState).toBe('ready')
      await expect(client.request('health', { tag: 'after-abort' })).resolves.toMatchObject({ tag: 'after-abort' })
    } finally {
      await client.close()
    }
  })

  it('maps remote errors and sanitizes their messages', async () => {
    const client = await startClient()
    try {
      const error = await client.request('health', { __fixture: 'error' }).catch((cause) => cause)
      expect(error).toBeInstanceOf(BridgeRemoteError)
      expect(error).toMatchObject({ code: 'TEST_ERROR', retryable: false })
      expect(String((error as Error).message)).not.toContain('secret-token-123')
      expect(String((error as Error).message)).toContain('Bearer [REDACTED]')
    } finally {
      await client.close()
    }
  })

  it('fails closed on malformed JSON, invalid replies, unknown replies and oversized messages', async () => {
    const cases: Array<{ fixture: string; code: string; maxMessageBytes?: number }> = [
      { fixture: 'malformed', code: 'MALFORMED_JSON' },
      { fixture: 'invalidReply', code: 'INVALID_REPLY' },
      { fixture: 'unknownReply', code: 'UNKNOWN_REPLY' },
      { fixture: 'tooLarge', code: 'MESSAGE_TOO_LARGE', maxMessageBytes: 2048 },
    ]
    for (const item of cases) {
      const client = await startClient({ maxMessageBytes: item.maxMessageBytes })
      try {
        await expect(client.request('health', { __fixture: item.fixture })).rejects.toMatchObject({
          code: item.code,
        })
        expect(client.currentState).toBe('failed')
      } finally {
        await client.close()
      }
    }
    const startupGarbage = createClient({ envOverrides: { FIXTURE_STARTUP_GARBAGE: '1' } })
    await expect(startupGarbage.start()).rejects.toMatchObject({ code: 'MALFORMED_JSON' })
    await startupGarbage.close()
  })

  it('rejects oversized outgoing requests before writing', async () => {
    const client = await startClient({ maxMessageBytes: 1024 })
    try {
      await expect(client.request('health', { tag: 'x'.repeat(5000) })).rejects.toMatchObject({
        code: 'MESSAGE_TOO_LARGE',
      })
      expect(client.currentState).toBe('ready')
    } finally {
      await client.close()
    }
  })

  it('rejects pending requests when the bridge exits and redacts stderr secrets', async () => {
    const logs: string[] = []
    const client = await startClient({ onLog: (line) => logs.push(line) })
    try {
      const error = await client.request('health', { __fixture: 'exit' }).catch((cause) => cause)
      expect(error).toBeInstanceOf(BridgeClientError)
      expect(error).toMatchObject({ code: 'PROCESS_EXITED' })
      const message = String((error as Error).message)
      expect(message).toContain('code=3')
      expect(message).toContain('[REDACTED]')
      for (const secret of ['super-secret-token-123', 'sk-fixture-abcdef1234567890', 'another-secret']) {
        expect(message).not.toContain(secret)
      }
      expect(client.stderrTail).not.toContain('super-secret-token-123')
      expect(logs.join('\n')).not.toContain('sk-fixture-abcdef1234567890')
    } finally {
      await client.close()
    }
  })

  it('redacts stderr logs and validates monotonic event sequence numbers', async () => {
    const logs: string[] = []
    const events: Array<{ projectId: string; runId: string; seq: number; type: string }> = []
    const client = await startClient({
      onLog: (line) => logs.push(line),
      onEvent: (event) => events.push({ projectId: event.projectId, runId: event.runId, seq: event.seq, type: event.type }),
    })
    try {
      await expect(client.request('health', { __fixture: 'stderrOnly' })).resolves.toMatchObject({ logged: true })
      await new Promise((resolve) => setTimeout(resolve, 50))
      const allLogs = logs.join('\n') + '\n' + client.stderrTail
      for (const secret of ['super-secret-token-123', 'sk-fixture-abcdef1234567890', 'Alice', 'bob', 'urlsecretvalue']) {
        expect(allLogs).not.toContain(secret)
      }
      expect(allLogs).toContain('[REDACTED]')
      expect(allLogs).toContain('[USER]')

      await expect(
        client.request('health', { __fixture: 'emitEvents', projectId: 'proj_1', runId: 'run_1' }),
      ).resolves.toMatchObject({ emitted: 2 })
      expect(events).toEqual([
        { projectId: 'proj_1', runId: 'run_1', seq: 1, type: 'tool.started' },
        { projectId: 'proj_1', runId: 'run_1', seq: 2, type: 'tool.finished' },
      ])
      await expect(client.request('health', { __fixture: 'badSeq' })).rejects.toMatchObject({ code: 'INVALID_EVENT' })
    } finally {
      await client.close()
    }
  })

  it('keeps shell metacharacters inert in command path and request params', async () => {
    const client = await startClient()
    try {
      const tag = "x'; touch pwned.txt; echo ' & calc.exe"
      await expect(client.request('health', { tag })).resolves.toMatchObject({ tag })
      expect(existsSync(join(fixtureRoot, 'pwned.txt'))).toBe(false)
      expect(existsSync(join(process.cwd(), 'pwned.txt'))).toBe(false)
    } finally {
      await client.close()
    }
  })

  it('rejects in-flight requests on close and blocks later requests', async () => {
    const client = await startClient()
    const pending = client.request('health', { delayMs: 1000, tag: 'close-me' }).catch((cause) => cause)
    await client.close()
    await expect(pending).resolves.toMatchObject({ code: 'CLOSED' })
    expect(client.currentState).toBe('closed')
    await expect(client.request('health', { tag: 'late' })).rejects.toMatchObject({ code: 'NOT_READY' })
  })
})
