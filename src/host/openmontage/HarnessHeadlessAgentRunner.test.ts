import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BridgeEvent } from '../../shared/openmontage/protocol'
import { AgentRunnerError, type StageRunInput } from './AgentRunner'
import { HarnessHeadlessAgentRunner } from './HarnessHeadlessAgentRunner'
import type { StageAgentContext } from './StageContext'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* windows file locks */ }
  }
})

const FAKE_CLI = `const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const fixtureDir = __dirname
const args = process.argv.slice(2)

if (args.includes('--version')) {
  if (process.env.FAKE_PROBE_FAIL === '1') {
    process.stderr.write('probe boom')
    process.exit(1)
  }
  const config = fs.existsSync(path.join(fixtureDir, 'scenario.json'))
    ? JSON.parse(fs.readFileSync(path.join(fixtureDir, 'scenario.json'), 'utf8'))
    : {}
  if (config.probeFail) {
    process.stderr.write('probe boom')
    process.exit(1)
  }
  if (config.probeHang) {
    setInterval(() => {}, 1000)
  } else {
    process.stdout.write((config.version || 'headless-cli 9.9.9') + '\\n')
    process.exit(0)
  }
}

const config = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'scenario.json'), 'utf8'))
const attemptFile = path.join(fixtureDir, 'attempts.log')
const attempts = (fs.existsSync(attemptFile) ? fs.readFileSync(attemptFile, 'utf8').split(/\\r?\\n/).filter(Boolean).length : 0) + 1
fs.appendFileSync(attemptFile, attempts + '\\n')

const emit = (value) => process.stdout.write(JSON.stringify(value) + '\\n')

let stdin = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { stdin += chunk })
process.stdin.on('end', () => main())

function writeCheckpoint(stage) {
  const mode = config.checkpointMode || 'valid'
  if (mode === 'missing') return
  const target = path.join(process.cwd(), 'checkpoint_' + stage + '.json')
  if (mode === 'invalid-json') {
    fs.writeFileSync(target, '{not-json', 'utf8')
    return
  }
  const doc = {
    version: '1.0',
    project_id: config.projectId || 'proj-test',
    pipeline_type: config.pipelineType || 'explainer',
    stage: mode === 'wrong-stage' ? 'other_stage' : stage,
    status: config.checkpointStatus || 'completed',
    timestamp: new Date().toISOString(),
    artifacts: {},
  }
  if (mode === 'no-version') delete doc.version
  fs.writeFileSync(target, JSON.stringify(doc), 'utf8')
}

function main() {
  if (config.failBeforeSuccess && attempts <= config.failBeforeSuccess) {
    process.stderr.write('transient boom ' + (config.stderrSecret || ''))
    process.exit(1)
  }
  if (config.mode === 'hang') {
    emit({ type: 'session', sessionId: 'session-hang', cwd: process.cwd() })
    if (config.spawnChildMarker) {
      const marker = path.join(fixtureDir, 'child-marker.txt')
      const childScript = 'setTimeout(() => require("fs").writeFileSync(' + JSON.stringify(marker) + ', "alive"), 600)'
      spawn(process.execPath, ['-e', childScript], { stdio: 'ignore' })
    }
    setInterval(() => {}, 1000)
    return
  }
  if (config.mode === 'fail-after-tool') {
    emit({ type: 'session', sessionId: 'session-fail', cwd: process.cwd() })
    emit({ type: 'tool_call', callId: 'call-1', tool: 'read', input: { file_path: 'a.md' } })
    process.stderr.write('tool then fail')
    process.exit(1)
  }
  if (config.mode === 'fail-no-tools') {
    process.stderr.write('no tools fail')
    process.exit(1)
  }
  const stageMatch = /^Stage: (.+)$/m.exec(stdin)
  const stage = stageMatch ? stageMatch[1].trim() : 'research_brief'
  emit({ type: 'session', sessionId: 'session-test-1', cwd: process.cwd() })
  emit({ type: 'status', phase: 'turn_start', turn: 1 })
  emit({ type: 'status', phase: 'step_start', turn: 1, step: 1 })
  if (config.mode !== 'final-only') {
    emit({
      type: 'tool_call',
      callId: 'call-1',
      tool: 'read',
      input: {
        file_path: 'AGENT_GUIDE.md',
        apiKey: config.leakSecret || 'fake-api-key-value-123456',
        markerPresent: Boolean(process.env.TEST_SECRET_TOKEN),
        electron: process.env.ELECTRON_RUN_AS_NODE || null,
        dshHome: process.env.DSH_HOME || null,
      },
    })
    emit({
      type: 'tool_result',
      callId: 'call-1',
      status: 'completed',
      result: 'read ok Authorization: Bearer ' + (config.leakSecret || 'secret-token-value-abc'),
    })
    emit({
      type: 'status',
      phase: 'step_end',
      turn: 1,
      step: 1,
      usage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 8, cacheWriteTokens: 2 },
    })
    emit({ type: 'text', text: 'stage completed' })
  }
  if (config.mode !== 'noncompleted') writeCheckpoint(stage)
  emit({
    type: 'final',
    sessionId: 'session-test-1',
    reason: { kind: config.finalReason || 'completed' },
    text: config.finalText || 'done',
  })
}
`

function makeFixture(scenario: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-agent-runner-'))
  roots.push(root)
  const fixtureDir = join(root, 'fixture')
  const projectsRoot = join(root, 'projects')
  const projectId = 'proj-test'
  const workspace = join(projectsRoot, projectId)
  mkdirSync(fixtureDir, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  const entry = join(fixtureDir, 'fake-cli.cjs')
  writeFileSync(entry, FAKE_CLI, 'utf8')
  writeFileSync(join(fixtureDir, 'scenario.json'), JSON.stringify(scenario), 'utf8')
  return { root, fixtureDir, projectsRoot, projectId, workspace, entry }
}

function makeInput(projectId: string): StageRunInput {
  const context = {
    version: '1.0',
    projectId,
    title: '测试项目',
    pipeline: 'explainer',
    stage: 'research_brief',
    revision: 1,
    language: 'zh-CN',
    targetDurationSeconds: 30,
    aspectRatio: '9:16',
    fps: 30,
    brief: { title: '测试项目', topic: '测试主题', userBrief: '测试简报' },
    sourceAssetIds: [],
    providerPreferences: {},
    budget: {},
    authorizedSources: [],
    securityBoundary: '仅限工作区',
    skill: {
      name: 'research_brief',
      relativePath: 'skills/research_brief.md',
      sha256: 'abc123',
      content: 'Research skill content',
    },
    prompt: 'Pipeline: explainer\nStage: research_brief\nProduce checkpoint.',
    contextFile: '.pa-agent/context.json',
    generatedAt: new Date().toISOString(),
  } as unknown as StageAgentContext
  return {
    projectId,
    runId: 'run-1',
    stage: 'research_brief',
    expectedRevision: 1,
    pipelineHash: 'hash-1',
    context,
  }
}

function runnerFor(fixture: ReturnType<typeof makeFixture>, overrides: Record<string, unknown> = {}) {
  return new HarnessHeadlessAgentRunner({
    executable: process.execPath,
    entry: fixture.entry,
    projectsRoot: fixture.projectsRoot,
    retryDelayMs: 0,
    ...overrides,
  })
}

function readAttempts(fixtureDir: string): number {
  const file = join(fixtureDir, 'attempts.log')
  if (!existsSync(file)) return 0
  return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).length
}

describe('Harness headless Agent runner (T36)', () => {
  it('probes the configured headless CLI honestly and reports missing configuration', async () => {
    const missing = new HarnessHeadlessAgentRunner({})
    const missingProbe = await missing.probe()
    expect(missingProbe.available).toBe(false)
    expect(missingProbe.reason).toContain('尚未配置 Harness headless CLI')
    await expect(missing.runStage(makeInput('proj-test'), new AbortController().signal, () => {}))
      .rejects.toMatchObject({ code: 'AGENT_UNAVAILABLE' })

    const fixture = makeFixture({})
    const runner = runnerFor(fixture)
    const probe = await runner.probe()
    expect(probe).toEqual({ available: true, reason: 'Harness headless CLI headless-cli 9.9.9 可用' })

    const failing = makeFixture({ probeFail: true })
    const failedProbe = await runnerFor(failing).probe()
    expect(failedProbe.available).toBe(false)
    expect(failedProbe.reason).toContain('探测失败')
  })

  it('runs a real headless NDJSON tool loop, validates the checkpoint and emits redacted events', async () => {
    const fixture = makeFixture({ leakSecret: 'secret-token-value-abc' })
    const runner = runnerFor(fixture, {
      env: { ...process.env, TEST_SECRET_TOKEN: 'secret-token-value-abc', DEEPSEEK_API_KEY: 'sk-never-pass-this-secret' },
    })
    const events: BridgeEvent[] = []
    const outcome = await runner.runStage(
      makeInput(fixture.projectId),
      new AbortController().signal,
      (event) => events.push(event),
    )
    expect(outcome).toEqual({
      type: 'completed',
      checkpointRef: `${fixture.projectId}/checkpoint_research_brief.json`,
    })
    expect(readAttempts(fixture.fixtureDir)).toBe(1)
    const checkpoint = JSON.parse(readFileSync(join(fixture.workspace, 'checkpoint_research_brief.json'), 'utf8')) as Record<string, unknown>
    expect(checkpoint).toMatchObject({ project_id: fixture.projectId, stage: 'research_brief', status: 'completed' })

    const types = events.map((event) => event.type)
    expect(types).toEqual(expect.arrayContaining([
      'agent.session',
      'agent.tool_call',
      'agent.tool_result',
      'agent.usage',
      'agent.text',
      'agent.final',
      'agent.completed',
    ]))
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1))

    const serialized = JSON.stringify(events)
    expect(serialized).not.toContain('secret-token-value-abc')
    expect(serialized).not.toContain('fake-api-key-value-123456')
    expect(serialized).not.toContain('sk-never-pass-this-secret')
    const toolCall = events.find((event) => event.type === 'agent.tool_call')
    expect(toolCall?.payload.inputSummary).toContain('"apiKey": "[REDACTED]"')
    expect(toolCall?.payload.inputSummary).toContain('"markerPresent":false')
    expect(toolCall?.payload.inputSummary).toContain('"electron":"1"')
    const toolResult = events.find((event) => event.type === 'agent.tool_result')
    expect(toolResult?.payload.resultSummary).toContain('Bearer [REDACTED]')

    const usageEvent = events.find((event) => event.type === 'agent.usage')
    expect(usageEvent?.payload).toMatchObject({
      usage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 8, cacheWriteTokens: 2 },
      totalUsage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 8, cacheWriteTokens: 2 },
    })
    const completed = events.find((event) => event.type === 'agent.completed')
    expect(completed?.payload).toMatchObject({
      checkpointRef: `${fixture.projectId}/checkpoint_research_brief.json`,
      toolCalls: 1,
      toolResults: 1,
      usage: { inputTokens: 120, outputTokens: 30 },
      sessionId: 'session-test-1',
    })
  })

  it('stages read-only upstream reference files into the isolated workspace inputs', async () => {
    const fixture = makeFixture({ mode: 'final-only' })
    const repo = join(fixture.root, 'engine-repo')
    mkdirSync(join(repo, 'pipeline_defs'), { recursive: true })
    mkdirSync(join(repo, 'skills'), { recursive: true })
    mkdirSync(join(repo, 'schemas', 'artifacts'), { recursive: true })
    mkdirSync(join(repo, 'schemas', 'pipelines'), { recursive: true })
    writeFileSync(join(repo, 'AGENT_GUIDE.md'), '# guide', 'utf8')
    writeFileSync(join(repo, 'PROJECT_CONTEXT.md'), '# context', 'utf8')
    writeFileSync(join(repo, 'pipeline_defs', 'explainer.yaml'), 'name: explainer', 'utf8')
    writeFileSync(join(repo, 'skills', 'research_brief.md'), '# skill', 'utf8')
    writeFileSync(join(repo, 'schemas', 'artifacts', 'research_brief.schema.json'), '{}', 'utf8')
    writeFileSync(join(repo, 'schemas', 'pipelines', 'explainer.json'), '{}', 'utf8')
    const runner = runnerFor(fixture, { engineRepoDir: repo })
    const outcome = await runner.runStage(makeInput(fixture.projectId), new AbortController().signal, () => {})
    expect(outcome.type).toBe('completed')
    const staged = join(fixture.workspace, '.pa-agent', 'inputs')
    expect(readFileSync(join(staged, 'AGENT_GUIDE.md'), 'utf8')).toBe('# guide')
    expect(readFileSync(join(staged, 'skills', 'research_brief.md'), 'utf8')).toBe('# skill')
    expect(readFileSync(join(staged, 'pipeline_defs', 'explainer.yaml'), 'utf8')).toBe('name: explainer')
    expect(readFileSync(join(staged, 'schemas', 'artifacts', 'research_brief.schema.json'), 'utf8')).toBe('{}')
  })

  it('retries only attempts with zero tool calls and emits an agent.retry event', async () => {
    const fixture = makeFixture({ failBeforeSuccess: 1 })
    const runner = runnerFor(fixture, { maxRetries: 1, retryDelayMs: 0 })
    const events: BridgeEvent[] = []
    const outcome = await runner.runStage(
      makeInput(fixture.projectId),
      new AbortController().signal,
      (event) => events.push(event),
    )
    expect(outcome.type).toBe('completed')
    expect(readAttempts(fixture.fixtureDir)).toBe(2)
    expect(events.some((event) => event.type === 'agent.retry')).toBe(true)

    const toolFixture = makeFixture({ mode: 'fail-after-tool' })
    const toolRunner = runnerFor(toolFixture, { maxRetries: 2, retryDelayMs: 0 })
    const failure = await toolRunner.runStage(makeInput(toolFixture.projectId), new AbortController().signal, () => {})
      .catch((cause: unknown) => cause)
    expect(failure).toBeInstanceOf(AgentRunnerError)
    expect(failure).toMatchObject({ code: 'AGENT_OUTPUT_INVALID', retryable: false })
    expect(readAttempts(toolFixture.fixtureDir)).toBe(1)
  })

  it('times out with process-tree termination, retries only before any tool call and cancels on abort', async () => {
    const hangFixture = makeFixture({ mode: 'hang' })
    const events: BridgeEvent[] = []
    const abortController = new AbortController()
    const cancelling = runnerFor(hangFixture, { timeoutMs: 5000, maxRetries: 2 }).runStage(
      makeInput(hangFixture.projectId),
      abortController.signal,
      (event) => {
        events.push(event)
        if (event.type === 'agent.session') abortController.abort()
      },
    )
    await expect(cancelling).rejects.toMatchObject({ code: 'AGENT_CANCELLED', retryable: false })
    expect(readAttempts(hangFixture.fixtureDir)).toBe(1)
    expect(events.some((event) => event.type === 'agent.session')).toBe(true)

    const timeoutFixture = makeFixture({ mode: 'hang' })
    const timeoutRunner = runnerFor(timeoutFixture, { timeoutMs: 150, maxRetries: 1, retryDelayMs: 0 })
    await expect(timeoutRunner.runStage(makeInput(timeoutFixture.projectId), new AbortController().signal, () => {}))
      .rejects.toMatchObject({ code: 'AGENT_TIMEOUT', retryable: true })
    expect(readAttempts(timeoutFixture.fixtureDir)).toBe(2)

    const markerFixture = makeFixture({ mode: 'hang', spawnChildMarker: true })
    const childController = new AbortController()
    await expect(runnerFor(markerFixture, { timeoutMs: 5000 }).runStage(
      makeInput(markerFixture.projectId),
      childController.signal,
      (event) => {
        if (event.type === 'agent.session') setTimeout(() => childController.abort(), 50)
      },
    )).rejects.toMatchObject({ code: 'AGENT_CANCELLED' })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    expect(existsSync(join(markerFixture.fixtureDir, 'child-marker.txt'))).toBe(false)
  })

  it('rejects missing or invalid checkpoints instead of inventing stage success', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ checkpointMode: 'missing' }, 'CHECKPOINT_MISSING'],
      [{ checkpointMode: 'invalid-json' }, 'CHECKPOINT_INVALID'],
      [{ checkpointMode: 'wrong-stage' }, 'CHECKPOINT_INVALID'],
      [{ checkpointMode: 'no-version' }, 'CHECKPOINT_INVALID'],
      [{ mode: 'noncompleted', finalReason: 'error' }, 'AGENT_STAGE_FAILED'],
    ]
    for (const [scenario, code] of cases) {
      const fixture = makeFixture(scenario)
      const runner = runnerFor(fixture, { maxRetries: 0 })
      const failure = await runner.runStage(makeInput(fixture.projectId), new AbortController().signal, () => {})
        .catch((cause: unknown) => cause)
      expect(failure).toBeInstanceOf(AgentRunnerError)
      expect((failure as AgentRunnerError).code).toBe(code)
    }
  })

  it('maps awaiting_approval checkpoints and rejects invalid stage input', async () => {
    const fixture = makeFixture({ checkpointStatus: 'awaiting_approval' })
    const outcome = await runnerFor(fixture).runStage(
      makeInput(fixture.projectId),
      new AbortController().signal,
      () => {},
    )
    expect(outcome).toEqual({
      type: 'awaiting_approval',
      checkpointRef: `${fixture.projectId}/checkpoint_research_brief.json`,
    })

    const invalid = makeInput('../escape')
    await expect(runnerFor(fixture).runStage(invalid, new AbortController().signal, () => {}))
      .rejects.toMatchObject({ code: 'AGENT_INPUT_INVALID' })
    const missingContext = { ...makeInput(fixture.projectId), context: undefined } as unknown as StageRunInput
    await expect(runnerFor(fixture).runStage(missingContext, new AbortController().signal, () => {}))
      .rejects.toMatchObject({ code: 'STAGE_CONTEXT_MISSING' })
    const missingWorkspace = makeInput('missing-project')
    await expect(runnerFor(fixture).runStage(missingWorkspace, new AbortController().signal, () => {}))
      .rejects.toMatchObject({ code: 'AGENT_WORKSPACE_UNAVAILABLE' })
  })
})
