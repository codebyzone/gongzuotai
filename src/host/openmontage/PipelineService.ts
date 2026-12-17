import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { buildBridgeEnv, redactBridgeText } from './BridgeClient'
import type { EngineManager } from './EngineManager'
import { terminateProcessTree } from './ProcessTree'

const MANIFEST_SCHEMA_RELATIVE = join('schemas', 'pipelines', 'pipeline_manifest.schema.json')
const PIPELINE_DEFS_RELATIVE = 'pipeline_defs'
const EXPECTED_SCHEMA_ID = 'openmontage/pipelines/pipeline_manifest'
const SUPPORTED_MANIFEST_MAJORS = new Set([0, 1, 2])
const PIPELINE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const DISCOVERY_MARKER = '__PAIPIANGE_CAPABILITIES__'
const DISCOVERY_TIMEOUT_MS = 25_000
const DISCOVERY_OUTPUT_LIMIT = 4 * 1024 * 1024
const DEFAULT_CACHE_TTL_MS = 60_000
const RENDERER_REQUIRED_TOOLS = new Set(['video_compose', 'hyperframes_compose', 'video_stitch', 'audio_mixer'])

const DISCOVERY_SCRIPT = [
  'import json, re, sys',
  'from concurrent.futures import ThreadPoolExecutor',
  'from tools.tool_registry import registry',
  'registry.discover()',
  'raw = sys.argv[1] if len(sys.argv) > 1 else "[]"',
  'try:',
  '    requested = json.loads(raw)',
  'except Exception:',
  '    requested = []',
  'if not isinstance(requested, list):',
  '    requested = []',
  'names = []',
  'seen = set()',
  'for item in requested:',
  '    if isinstance(item, str) and re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$", item) and item not in seen:',
  '        seen.add(item)',
  '        names.append(item)',
  'def inspect(name):',
  '    tool = registry.get(name)',
  '    if tool is None:',
  '        return None',
  '    base = {',
  '        "provider": getattr(tool, "provider", None),',
  '        "capability": getattr(tool, "capability", None),',
  '        "runtime": getattr(getattr(tool, "runtime", None), "value", None),',
  '    }',
  '    try:',
  '        if name in ("video_compose", "hyperframes_compose"):',
  '            info = tool.get_info()',
  '            if isinstance(info, dict):',
  '                base["status"] = info.get("status") if isinstance(info.get("status"), str) else "unknown"',
  '                if name == "video_compose" and isinstance(info.get("render_engines"), dict):',
  '                    base["render_engines"] = info.get("render_engines")',
  '                if name == "hyperframes_compose":',
  '                    rt = info.get("hyperframes_runtime")',
  '                    reasons = rt.get("reasons") if isinstance(rt, dict) else None',
  '                    if isinstance(reasons, list):',
  '                        base["runtime_warnings"] = ["hyperframes: " + str(line)[:240] for line in reasons[:8]]',
  '        else:',
  '            status = tool.get_status()',
  '            base["status"] = getattr(status, "value", str(status))',
  '    except Exception as exc:',
  '        base["status"] = "error"',
  '        base["error"] = str(exc)[:200]',
  '    return name, base',
  'tools = {}',
  'with ThreadPoolExecutor(max_workers=8) as executor:',
  '    for item in executor.map(inspect, names):',
  '        if item is not None:',
  '            tools[item[0]] = item[1]',
  'print("' + DISCOVERY_MARKER + '" + json.dumps({"tools": tools}, ensure_ascii=False))',
].join('\n')

export type PipelineErrorCode =
  | 'PIPELINE_NOT_FOUND'
  | 'PIPELINE_INVALID'
  | 'MANIFEST_SCHEMA_MISSING'
  | 'MANIFEST_SCHEMA_UNSUPPORTED'
  | 'MANIFEST_INVALID_YAML'
  | 'MANIFEST_SCHEMA_INVALID'
  | 'MANIFEST_VERSION_UNSUPPORTED'

export class PipelineServiceError extends Error {
  constructor(
    readonly code: PipelineErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'PipelineServiceError'
  }
}

export interface PipelineToolStatus {
  available: boolean
  status: string
  provider?: string | null
  capability?: string | null
  runtime?: string | null
  /** Explicit remote-cancel support; omit when the upstream does not declare it. */
  cancelSupported?: boolean
  cancelNote?: string | null
  /** True when using this tool sends user content to a remote service requiring explicit consent. */
  requiresConsent?: boolean
}

export interface PipelineCapabilitySummaryItem {
  capability: string
  configured: number
  total: number
  availableProviders: string[]
  unavailableProviders: string[]
}

export interface PipelineRendererStatus {
  ffmpeg: boolean
  remotion: boolean
  hyperframes: boolean
}

export interface PipelineCapabilitySnapshot {
  source: 'upstream-registry' | 'provided' | 'unavailable'
  generatedAt: string
  engineReady: boolean
  renderReady: boolean
  agent: { available: boolean; reason: string | null }
  renderers: PipelineRendererStatus
  tools: Record<string, PipelineToolStatus>
  capabilitySummary: PipelineCapabilitySummaryItem[]
  runtimeWarnings: string[]
  issues: string[]
}

export interface CapabilityProbe {
  probe(options?: { toolNames?: string[]; engineCommit?: string }): Promise<PipelineCapabilitySnapshot>
}

export interface PipelineStageSubStage {
  name: string
  description?: string
  condition?: string
  humanApprovalDefault: boolean
  toolsAvailable: string[]
  reviewFocus: string[]
}

export interface PipelineStageView {
  name: string
  skill?: string
  agent?: string
  requiredArtifactsIn: string[]
  optionalArtifactsIn: string[]
  produces: string[]
  requiredTools: string[]
  optionalTools: string[]
  toolsAvailable: string[]
  preferredTools: string[]
  fallbackTools: string[]
  reviewFocus: string[]
  successCriteria: string[]
  checkpointRequired: boolean
  humanApprovalDefault: boolean
  subStages: PipelineStageSubStage[]
  missingRequiredTools?: string[]
}

export interface PipelineCapabilityGap {
  tool: string
  stages: string[]
  status: string | null
  reason: string
}

export interface PipelineManifestView {
  name: string
  version: string
  description: string | null
  category: string | null
  stability: string | null
  requiredSkills: string[]
  compatiblePlaybooks: string[]
  stages: PipelineStageView[]
  requiredTools: string[]
  optionalTools: string[]
}

export interface PipelinePreflight {
  name: string
  version: string | null
  description: string | null
  category: string | null
  stability: string | null
  manifestHash: string | null
  valid: boolean
  available: boolean
  errors: string[]
  disabledReasons: string[]
  stages: PipelineStageView[]
  requiredTools: string[]
  optionalTools: string[]
  capabilityGaps: PipelineCapabilityGap[]
  optionalGaps: PipelineCapabilityGap[]
  renderers: PipelineRendererStatus & { available: string[] }
  agent: { available: boolean; reason: string | null }
  engine: { engineReady: boolean; renderReady: boolean; issues: string[] }
  capabilitySource: PipelineCapabilitySnapshot['source']
  capabilityGeneratedAt: string
  capabilityCached: boolean
  runtimeWarnings: string[]
  paidCalls: false
}

export interface PipelineListResult {
  available: boolean
  reason: string | null
  pipelines: PipelinePreflight[]
  capabilitySource: PipelineCapabilitySnapshot['source'] | null
  capabilityGeneratedAt: string | null
  capabilityCached: boolean
  capabilitySummary: PipelineCapabilitySummaryItem[]
  renderers: PipelineRendererStatus | null
  agent: { available: boolean; reason: string | null } | null
  engine: { engineReady: boolean; renderReady: boolean; issues: string[] } | null
  runtimeWarnings: string[]
  paidCalls: false
}

export interface LoadedPipelineManifest {
  name: string
  manifest: Record<string, unknown>
  manifestHash: string
  view: PipelineManifestView
}

export interface PipelineServiceOptions {
  engine?: EngineManager
  repoDir?: string
  capabilityProbe?: CapabilityProbe
  agentProbe?: () => Promise<{ available: boolean; reason?: string | null }>
  cacheTtlMs?: number
  now?: () => Date
}

type JsonObject = Record<string, unknown>

export class UpstreamCapabilityProbe implements CapabilityProbe {
  constructor(
    private readonly engine: EngineManager,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async probe(options: { toolNames?: string[]; engineCommit?: string } = {}): Promise<PipelineCapabilitySnapshot> {
    const generatedAt = this.now().toISOString()
    let diagnostics
    try {
      diagnostics = await this.engine.diagnose(options.engineCommit)
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
      return unavailableSnapshot(generatedAt, false, false, false, [`引擎诊断失败：${message}`])
    }
    const issueList = [...diagnostics.issues]
    const agent = {
      available: Boolean(diagnostics.agentReady),
      reason: diagnostics.agentReady ? null : (diagnostics.probes.agent.message || 'OpenMontage Agent 不可用'),
    }
    const base = unavailableSnapshot(generatedAt, diagnostics.engineReady, diagnostics.renderReady, diagnostics.agentReady, issueList)
    base.agent = agent
    base.renderers.ffmpeg = diagnostics.probes.ffmpeg.status === 'ok'
    if (!diagnostics.engineReady) {
      base.issues = issueList.length > 0 ? issueList : ['OpenMontage 引擎未就绪']
      return base
    }
    const python = diagnostics.probes.python
    const repo = diagnostics.probes.repo
    if (python.status !== 'ok' || !python.executable || repo.status !== 'ok') {
      base.issues = issueList.length > 0 ? issueList : ['隔离 Python 或引擎仓库不可用，无法探测上游工具能力']
      return base
    }

    const requestedTools = new Set<string>(RENDERER_REQUIRED_TOOLS)
    for (const name of options.toolNames ?? []) {
      if (PIPELINE_NAME_PATTERN.test(name)) requestedTools.add(name)
    }
    const outcome = await runDiscovery(python.executable, repo.path, [...requestedTools].sort())
    if (!outcome.ok) {
      base.issues = [...issueList, redactBridgeText(outcome.message)]
      return base
    }

    let parsed: unknown
    try {
      const markerIndex = outcome.stdout.lastIndexOf(DISCOVERY_MARKER)
      if (markerIndex === -1) throw new Error('未找到能力探测标记输出')
      const jsonText = outcome.stdout.slice(markerIndex + DISCOVERY_MARKER.length).split(/\r?\n/)[0]
      parsed = JSON.parse(jsonText)
    } catch (cause) {
      base.issues = [...issueList, `上游能力探测输出无效：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`]
      return base
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.tools)) {
      base.issues = [...issueList, '上游能力探测输出结构无效']
      return base
    }

    const tools: Record<string, PipelineToolStatus> = {}
    const capabilityBuckets = new Map<string, {
      configured: number
      total: number
      availableProviders: Set<string>
      unavailableProviders: Set<string>
    }>()
    const runtimeWarnings: string[] = []
    let videoComposeEngines: Record<string, unknown> | null = null
    for (const [name, raw] of Object.entries(parsed.tools)) {
      if (!isPlainObject(raw)) continue
      const status = typeof raw.status === 'string' ? raw.status : 'unknown'
      const available = status === 'available' || status === 'degraded'
      const provider = typeof raw.provider === 'string' ? raw.provider : null
      const capability = typeof raw.capability === 'string' ? raw.capability : null
      tools[name] = {
        status,
        available,
        provider,
        capability,
        runtime: typeof raw.runtime === 'string' ? raw.runtime : null,
      }
      if (isPlainObject(raw.render_engines) && name === 'video_compose') {
        videoComposeEngines = raw.render_engines
      }
      if (Array.isArray(raw.runtime_warnings)) {
        for (const line of raw.runtime_warnings) {
          if (typeof line === 'string') runtimeWarnings.push(redactBridgeText(line).slice(0, 300))
        }
      }
      if (!capability || provider === 'selector') continue
      const bucket = capabilityBuckets.get(capability) ?? {
        configured: 0,
        total: 0,
        availableProviders: new Set<string>(),
        unavailableProviders: new Set<string>(),
      }
      bucket.total += 1
      if (available) {
        bucket.configured += 1
        if (provider) bucket.availableProviders.add(provider)
      } else if (provider) {
        bucket.unavailableProviders.add(provider)
      }
      capabilityBuckets.set(capability, bucket)
    }
    const renderers: PipelineRendererStatus = {
      ffmpeg: videoComposeEngines?.ffmpeg === true,
      remotion: videoComposeEngines?.remotion === true,
      hyperframes: videoComposeEngines?.hyperframes === true,
    }
    const capabilitySummary: PipelineCapabilitySummaryItem[] = [...capabilityBuckets.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([capability, bucket]) => ({
        capability,
        configured: bucket.configured,
        total: bucket.total,
        availableProviders: [...bucket.availableProviders].sort(),
        unavailableProviders: [...bucket.unavailableProviders].filter((provider) => !bucket.availableProviders.has(provider)).sort(),
      }))
    return {
      source: 'upstream-registry',
      generatedAt,
      engineReady: diagnostics.engineReady,
      renderReady: diagnostics.renderReady,
      agent,
      renderers,
      tools,
      capabilitySummary,
      runtimeWarnings,
      issues: issueList,
    }
  }
}

function unavailableSnapshot(
  generatedAt: string,
  engineReady: boolean,
  renderReady: boolean,
  agentAvailable: boolean,
  issues: string[],
): PipelineCapabilitySnapshot {
  return {
    source: 'unavailable',
    generatedAt,
    engineReady,
    renderReady,
    agent: { available: agentAvailable, reason: agentAvailable ? null : (issues.find((line) => /agent/i.test(line)) ?? 'OpenMontage Agent 不可用') },
    renderers: { ffmpeg: false, remotion: false, hyperframes: false },
    tools: {},
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: issues.map((line) => redactBridgeText(line).slice(0, 400)),
  }
}

type DiscoveryOutcome =
  | { ok: true; stdout: string }
  | { ok: false; message: string }

function runDiscovery(pythonExecutable: string, repoDir: string, toolNames: string[]): Promise<DiscoveryOutcome> {
  return new Promise((resolvePromise) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let timer: NodeJS.Timeout | undefined
    const finish = (outcome: DiscoveryOutcome) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise(outcome)
    }
    let child
    try {
      child = spawn(pythonExecutable, ['-c', DISCOVERY_SCRIPT, JSON.stringify(toolNames)], {
        cwd: repoDir,
        env: buildBridgeEnv(process.env, {
          PYTHONPATH: repoDir,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        }),
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (cause) {
      finish({ ok: false, message: `无法启动上游能力探测：${cause instanceof Error ? cause.message : String(cause)}` })
      return
    }
    const append = (current: string, chunk: Buffer, limit: number) => {
      if (current.length >= limit) return current
      return current + chunk.toString('utf8').slice(0, limit - current.length)
    }
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk, DISCOVERY_OUTPUT_LIMIT) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk, 16 * 1024) })
    timer = setTimeout(() => {
      void terminateProcessTree(child, { graceMs: 1000, forceWaitMs: 500 }).catch(() => { /* best-effort */ })
      finish({ ok: false, message: `上游能力探测超时（>${DISCOVERY_TIMEOUT_MS}ms）` })
    }, DISCOVERY_TIMEOUT_MS)
    timer.unref?.()
    child.on('error', (cause) => {
      finish({ ok: false, message: `上游能力探测启动失败：${cause.message}` })
    })
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 500)
        finish({ ok: false, message: `上游能力探测失败（退出码 ${code ?? 'null'}${detail ? `：${detail}` : ''}）` })
        return
      }
      finish({ ok: true, stdout })
    })
  })
}

export class PipelineService {
  private readonly engine?: EngineManager
  private readonly explicitRepoDir: string | null
  private readonly probe: CapabilityProbe | null
  private readonly agentProbe: (() => Promise<{ available: boolean; reason?: string | null }>) | null
  private readonly cacheTtlMs: number
  private readonly now: () => Date
  private cached: { snapshot: PipelineCapabilitySnapshot; expiresAt: number } | null = null
  private inflight: Promise<PipelineCapabilitySnapshot> | null = null
  private readonly capabilityScope = new AsyncLocalStorage<{ snapshot?: PipelineCapabilitySnapshot }>()
  private readonly enginePin = new AsyncLocalStorage<{ commit: string }>()

  constructor(options: PipelineServiceOptions) {
    this.engine = options.engine
    this.explicitRepoDir = options.repoDir ? resolve(options.repoDir) : null
    this.probe = options.capabilityProbe ?? (options.engine ? new UpstreamCapabilityProbe(options.engine, options.now) : null)
    this.agentProbe = options.agentProbe ?? null
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
    this.now = options.now ?? (() => new Date())
  }

  withEngineCommit<T>(commit: string | null | undefined, fn: () => Promise<T>): Promise<T> {
    if (!commit || !/^[0-9a-f]{40}$/i.test(commit)) return fn()
    return this.enginePin.run({ commit: commit.toLowerCase() }, fn)
  }

  private pinnedCommit(): string | undefined {
    return this.enginePin.getStore()?.commit
  }

  private resolveRepoDir(commitOverride?: string): string | null {
    if (this.explicitRepoDir) return this.explicitRepoDir
    if (!this.engine) return null
    return this.engine.getDirectories(commitOverride ?? this.pinnedCommit()).repo
  }

  async runWithSharedCapabilityRefresh<T>(fn: () => Promise<T>): Promise<T> {
    const existing = this.capabilityScope.getStore()
    if (existing) {
      if (!existing.snapshot) {
        const fresh = await this.loadCapabilities({ refresh: true })
        existing.snapshot = fresh.snapshot
      }
      return fn()
    }
    return this.capabilityScope.run({}, async () => {
      const fresh = await this.loadCapabilities({ refresh: true })
      this.capabilityScope.getStore()!.snapshot = fresh.snapshot
      return fn()
    })
  }

  async getCapabilities(options: { refresh?: boolean } = {}): Promise<{ snapshot: PipelineCapabilitySnapshot; cached: boolean }> {
    const scope = this.capabilityScope.getStore()
    if (scope?.snapshot) return { snapshot: scope.snapshot, cached: !options.refresh }
    return this.loadCapabilities(options)
  }

  private async loadCapabilities(options: { refresh?: boolean } = {}): Promise<{ snapshot: PipelineCapabilitySnapshot; cached: boolean }> {
    const nowMs = this.now().getTime()
    if (!options.refresh && this.cached && this.cached.expiresAt > nowMs) {
      return { snapshot: this.cached.snapshot, cached: true }
    }
    if (this.inflight) {
      const shared = await this.inflight
      return { snapshot: shared, cached: false }
    }
    const probePromise = this.runProbe()
    this.inflight = probePromise
    try {
      const snapshot = await probePromise
      this.cached = { snapshot, expiresAt: this.now().getTime() + this.cacheTtlMs }
      return { snapshot, cached: false }
    } finally {
      if (this.inflight === probePromise) this.inflight = null
    }
  }

  private async runProbe(): Promise<PipelineCapabilitySnapshot> {
    const generatedAt = this.now().toISOString()
    if (!this.probe) {
      return unavailableSnapshot(generatedAt, false, false, false, ['未配置 OpenMontage 引擎或能力探测'])
    }
    try {
      const snapshot = await this.probe.probe({
        toolNames: this.collectReferencedTools(),
        ...(this.pinnedCommit() ? { engineCommit: this.pinnedCommit() } : {}),
      })
      if (!snapshot || typeof snapshot !== 'object') {
        return unavailableSnapshot(generatedAt, false, false, false, ['能力探测返回无效结果'])
      }
      const normalized = normalizeSnapshot(snapshot, generatedAt)
      if (this.agentProbe) {
        try {
          const agent = await this.agentProbe()
          normalized.agent = {
            available: Boolean(agent?.available),
            reason: agent?.available ? null : (typeof agent?.reason === 'string' && agent.reason ? agent.reason : 'OpenMontage Agent 不可用'),
          }
        } catch (cause) {
          const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
          normalized.agent = { available: false, reason: `Agent 探测失败：${message}` }
        }
      }
      return normalized
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
      return unavailableSnapshot(generatedAt, false, false, false, [`能力探测失败：${message}`])
    }
  }

  loadManifest(name: string): LoadedPipelineManifest {
    assertPipelineName(name)
    const repoDir = this.requireRepoDir()
    const defsDir = join(repoDir, PIPELINE_DEFS_RELATIVE)
    const filePath = join(defsDir, `${name}.yaml`)
    if (!isFile(filePath)) {
      throw new PipelineServiceError('PIPELINE_NOT_FOUND', `未找到流水线 manifest：${name}`)
    }
    const schema = this.loadSchema(repoDir)
    let raw: Buffer
    try {
      raw = readFileSync(filePath)
    } catch (cause) {
      throw new PipelineServiceError('PIPELINE_INVALID', `读取流水线 manifest 失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    let parsed: unknown
    try {
      parsed = parseYaml(raw.toString('utf8'))
    } catch (cause) {
      throw new PipelineServiceError('MANIFEST_INVALID_YAML', `流水线 ${name} YAML 解析失败：${redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}`)
    }
    if (!isPlainObject(parsed)) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_INVALID', `流水线 ${name} manifest 顶层必须为对象`)
    }
    const errors = validateJsonSchema(parsed, schema)
    if (errors.length > 0) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_INVALID', `流水线 ${name} 未通过 schema 校验：${errors.slice(0, 5).join('；')}`)
    }
    const manifestName = typeof parsed.name === 'string' ? parsed.name : name
    if (manifestName !== name) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_INVALID', `流水线文件名 ${name} 与 manifest.name ${manifestName} 不一致`)
    }
    const version = typeof parsed.version === 'string' ? parsed.version.trim() : ''
    const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(version)
    if (!match) {
      throw new PipelineServiceError('MANIFEST_VERSION_UNSUPPORTED', `流水线 ${name} version 格式不受支持：${version || '（空）'}`)
    }
    if (!SUPPORTED_MANIFEST_MAJORS.has(Number(match[1]))) {
      throw new PipelineServiceError('MANIFEST_VERSION_UNSUPPORTED', `流水线 ${name} 主版本 ${match[1]} 不受支持（支持主版本 0/1/2）`)
    }
    const manifestHash = createHash('sha256').update(raw).digest('hex')
    return {
      name,
      manifest: parsed,
      manifestHash,
      view: normalizeManifest(parsed, version),
    }
  }

  async listPipelines(options: { refresh?: boolean } = {}): Promise<PipelineListResult> {
    let snapshot: PipelineCapabilitySnapshot
    let cached: boolean
    try {
      const result = await this.getCapabilities({ refresh: options.refresh })
      snapshot = result.snapshot
      cached = result.cached
    } catch (cause) {
      const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause))
      snapshot = unavailableSnapshot(this.now().toISOString(), false, false, false, [message])
      cached = false
    }
    const repoDir = this.resolveRepoDir()
    if (!repoDir || !isDirectory(repoDir)) {
      return {
        available: false,
        reason: '未找到 OpenMontage 引擎仓库，无法读取真实流水线 manifest',
        pipelines: [],
        capabilitySource: snapshot.source,
        capabilityGeneratedAt: snapshot.generatedAt,
        capabilityCached: cached,
        capabilitySummary: snapshot.capabilitySummary,
        renderers: snapshot.renderers,
        agent: snapshot.agent,
        engine: { engineReady: snapshot.engineReady, renderReady: snapshot.renderReady, issues: snapshot.issues },
        runtimeWarnings: snapshot.runtimeWarnings,
        paidCalls: false,
      }
    }
    const defsDir = join(repoDir, PIPELINE_DEFS_RELATIVE)
    if (!isDirectory(defsDir)) {
      return {
        available: false,
        reason: '引擎仓库缺少 pipeline_defs 目录，无法读取真实流水线 manifest',
        pipelines: [],
        capabilitySource: snapshot.source,
        capabilityGeneratedAt: snapshot.generatedAt,
        capabilityCached: cached,
        capabilitySummary: snapshot.capabilitySummary,
        renderers: snapshot.renderers,
        agent: snapshot.agent,
        engine: { engineReady: snapshot.engineReady, renderReady: snapshot.renderReady, issues: snapshot.issues },
        runtimeWarnings: snapshot.runtimeWarnings,
        paidCalls: false,
      }
    }
    const names = readdirSync(defsDir)
      .filter((entry) => entry.endsWith('.yaml') || entry.endsWith('.yml'))
      .map((entry) => entry.replace(/\.ya?ml$/i, ''))
      .filter((name) => PIPELINE_NAME_PATTERN.test(name))
      .sort()
    const pipelines: PipelinePreflight[] = []
    for (const name of names) {
      try {
        const loaded = this.loadManifest(name)
        pipelines.push(analyzePipeline(name, loaded.view, loaded.manifestHash, snapshot, cached))
      } catch (cause) {
        pipelines.push(invalidPreflight(name, cause, snapshot, cached))
      }
    }
    const anyValid = pipelines.some((pipeline) => pipeline.valid)
    const capabilityKnown = snapshot.source !== 'unavailable' || snapshot.engineReady
    const reasons: string[] = []
    if (!anyValid) reasons.push(pipelines.length === 0 ? '未找到可解析的流水线 manifest' : '所有流水线 manifest 均无效')
    if (snapshot.source === 'unavailable') reasons.push(...snapshot.issues.slice(0, 3))
    return {
      available: anyValid && capabilityKnown,
      reason: anyValid && capabilityKnown ? null : (reasons.join('；') || '流水线预检不可用'),
      pipelines,
      capabilitySource: snapshot.source,
      capabilityGeneratedAt: snapshot.generatedAt,
      capabilityCached: cached,
      capabilitySummary: snapshot.capabilitySummary,
      renderers: snapshot.renderers,
      agent: snapshot.agent,
      engine: { engineReady: snapshot.engineReady, renderReady: snapshot.renderReady, issues: snapshot.issues },
      runtimeWarnings: snapshot.runtimeWarnings,
      paidCalls: false,
    }
  }

  async getPipeline(name: string, options: { refresh?: boolean } = {}): Promise<PipelinePreflight> {
    assertPipelineName(name)
    const repoDir = this.resolveRepoDir()
    if (!repoDir || !isDirectory(repoDir)) {
      throw new PipelineServiceError('PIPELINE_NOT_FOUND', '未找到 OpenMontage 引擎仓库，无法读取真实流水线 manifest')
    }
    const loaded = this.loadManifest(name)
    const { snapshot, cached } = await this.getCapabilities({ refresh: options.refresh })
    return analyzePipeline(name, loaded.view, loaded.manifestHash, snapshot, cached)
  }

  getRepoDir(engineCommit?: string): string | null {
    return this.resolveRepoDir(engineCommit)
  }

  private collectReferencedTools(): string[] {
    const tools = new Set<string>(RENDERER_REQUIRED_TOOLS)
    const repoDir = this.resolveRepoDir()
    if (!repoDir || !isDirectory(repoDir)) return [...tools].sort()
    const defsDir = join(repoDir, PIPELINE_DEFS_RELATIVE)
    if (!isDirectory(defsDir)) return [...tools].sort()
    let names: string[]
    try {
      names = readdirSync(defsDir)
        .filter((entry) => entry.endsWith('.yaml') || entry.endsWith('.yml'))
        .map((entry) => entry.replace(/\.ya?ml$/i, ''))
        .filter((name) => PIPELINE_NAME_PATTERN.test(name))
    } catch {
      return [...tools].sort()
    }
    for (const name of names) {
      try {
        const loaded = this.loadManifest(name)
        for (const tool of loaded.view.requiredTools) tools.add(tool)
        for (const tool of loaded.view.optionalTools) tools.add(tool)
      } catch {
        // Invalid manifests are reported individually by listPipelines.
      }
    }
    return [...tools].sort()
  }

  private requireRepoDir(): string {
    const repoDir = this.resolveRepoDir()
    if (!repoDir || !isDirectory(repoDir)) {
      throw new PipelineServiceError('PIPELINE_NOT_FOUND', '未找到 OpenMontage 引擎仓库，无法读取真实流水线 manifest')
    }
    return repoDir
  }

  private loadSchema(repoDir: string): JsonObject {
    const schemaPath = join(repoDir, MANIFEST_SCHEMA_RELATIVE)
    if (!isFile(schemaPath)) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_MISSING', `引擎仓库缺少 pipeline manifest schema：${MANIFEST_SCHEMA_RELATIVE}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(schemaPath, 'utf8'))
    } catch (cause) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_UNSUPPORTED', `pipeline manifest schema 无法解析：${redactBridgeText(cause instanceof Error ? cause.message : String(cause))}`)
    }
    if (!isPlainObject(parsed)) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_UNSUPPORTED', 'pipeline manifest schema 顶层必须为对象')
    }
    if (parsed.$id !== undefined && parsed.$id !== EXPECTED_SCHEMA_ID) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_UNSUPPORTED', `pipeline manifest schema $id 不兼容：${String(parsed.$id).slice(0, 120)}`)
    }
    if (parsed.type !== 'object' || !Array.isArray(parsed.required) || !parsed.required.includes('stages')) {
      throw new PipelineServiceError('MANIFEST_SCHEMA_UNSUPPORTED', 'pipeline manifest schema 缺少必需的 object/required(stages) 定义')
    }
    return parsed
  }
}

function normalizeSnapshot(input: PipelineCapabilitySnapshot, fallbackGeneratedAt: string): PipelineCapabilitySnapshot {
  const tools: Record<string, PipelineToolStatus> = {}
  if (input.tools && typeof input.tools === 'object') {
    for (const [name, raw] of Object.entries(input.tools)) {
      if (!raw || typeof raw !== 'object') continue
      const status = typeof raw.status === 'string' ? raw.status : 'unknown'
      tools[name] = {
        status,
        available: typeof raw.available === 'boolean' ? raw.available : (status === 'available' || status === 'degraded'),
        provider: typeof raw.provider === 'string' ? raw.provider : null,
        capability: typeof raw.capability === 'string' ? raw.capability : null,
        runtime: typeof raw.runtime === 'string' ? raw.runtime : null,
        ...(typeof raw.cancelSupported === 'boolean' ? { cancelSupported: raw.cancelSupported } : {}),
        ...(typeof raw.cancelNote === 'string' && raw.cancelNote ? { cancelNote: raw.cancelNote } : {}),
        ...(typeof raw.requiresConsent === 'boolean' ? { requiresConsent: raw.requiresConsent } : {}),
      }
    }
  }
  const renderers: PipelineRendererStatus = {
    ffmpeg: Boolean(input.renderers?.ffmpeg),
    remotion: Boolean(input.renderers?.remotion),
    hyperframes: Boolean(input.renderers?.hyperframes),
  }
  return {
    source: input.source === 'upstream-registry' || input.source === 'provided' ? input.source : 'unavailable',
    generatedAt: typeof input.generatedAt === 'string' && input.generatedAt ? input.generatedAt : fallbackGeneratedAt,
    engineReady: Boolean(input.engineReady),
    renderReady: Boolean(input.renderReady),
    agent: {
      available: Boolean(input.agent?.available),
      reason: typeof input.agent?.reason === 'string' && input.agent.reason ? input.agent.reason : (input.agent?.available ? null : 'OpenMontage Agent 不可用'),
    },
    renderers,
    tools,
    capabilitySummary: Array.isArray(input.capabilitySummary)
      ? input.capabilitySummary.filter((item) => item && typeof item.capability === 'string').map((item) => ({
          capability: item.capability,
          configured: Number.isFinite(item.configured) ? item.configured : 0,
          total: Number.isFinite(item.total) ? item.total : 0,
          availableProviders: stringArray(item.availableProviders),
          unavailableProviders: stringArray(item.unavailableProviders),
        }))
      : [],
    runtimeWarnings: stringArray(input.runtimeWarnings),
    issues: stringArray(input.issues),
  }
}

function analyzePipeline(
  name: string,
  view: PipelineManifestView,
  manifestHash: string,
  snapshot: PipelineCapabilitySnapshot,
  cached: boolean,
): PipelinePreflight {
  const disabledReasons: string[] = []
  const capabilityGaps: PipelineCapabilityGap[] = []
  const optionalGaps: PipelineCapabilityGap[] = []
  const toolsByStage = new Map<string, Set<string>>()
  const optionalToolsByStage = new Map<string, Set<string>>()
  for (const stage of view.stages) {
    for (const tool of stage.requiredTools) {
      const bucket = toolsByStage.get(tool) ?? new Set<string>()
      bucket.add(stage.name)
      toolsByStage.set(tool, bucket)
    }
    for (const tool of stage.optionalTools) {
      const bucket = optionalToolsByStage.get(tool) ?? new Set<string>()
      bucket.add(stage.name)
      optionalToolsByStage.set(tool, bucket)
    }
  }
  const evaluateTool = (tool: string, stages: string[]): PipelineCapabilityGap | null => {
    const info = snapshot.tools[tool]
    if (!info) {
      if (snapshot.source === 'unavailable') {
        return {
          tool,
          stages,
          status: null,
          reason: `上游能力探测不可用，无法确认工具 ${tool} 是否可用${snapshot.issues[0] ? `：${snapshot.issues[0]}` : ''}`,
        }
      }
      return {
        tool,
        stages,
        status: null,
        reason: `上游 registry 未注册工具 ${tool}`,
      }
    }
    if (!info.available) {
      return {
        tool,
        stages,
        status: info.status,
        reason: `工具状态 ${info.status}${info.provider ? `（provider: ${info.provider}）` : ''}`,
      }
    }
    return null
  }
  for (const tool of view.requiredTools) {
    const gap = evaluateTool(tool, [...(toolsByStage.get(tool) ?? [])])
    if (gap) capabilityGaps.push(gap)
  }
  for (const tool of view.optionalTools) {
    if (view.requiredTools.includes(tool)) continue
    const gap = evaluateTool(tool, [...(optionalToolsByStage.get(tool) ?? [])])
    if (gap) optionalGaps.push(gap)
  }
  if (!snapshot.engineReady) {
    disabledReasons.push(`引擎未就绪${snapshot.issues.length > 0 ? `：${snapshot.issues.slice(0, 3).join('；')}` : ''}`)
  }
  if (snapshot.source === 'unavailable') {
    disabledReasons.push(`上游能力探测不可用${snapshot.issues[0] ? `：${snapshot.issues[0]}` : ''}`)
  }
  if (!snapshot.agent.available) {
    disabledReasons.push(`OpenMontage Agent 不可用：${snapshot.agent.reason ?? '未知原因'}`)
  }
  const needsRenderer = view.requiredTools.some((tool) => RENDERER_REQUIRED_TOOLS.has(tool))
  const rendererAvailable = snapshot.renderers.ffmpeg || snapshot.renderers.remotion || snapshot.renderers.hyperframes
  if (needsRenderer && !snapshot.renderReady) {
    disabledReasons.push(`渲染依赖未就绪：${snapshot.issues.length > 0 ? snapshot.issues.slice(0, 2).join('；') : 'ffmpeg/ffprobe 或合成运行时不可用'}`)
  }
  if (needsRenderer && !rendererAvailable) {
    disabledReasons.push('没有可用渲染器（ffmpeg/remotion/hyperframes 均不可用）')
  }
  for (const gap of capabilityGaps) {
    disabledReasons.push(`缺少必需工具 ${gap.tool}：${gap.reason}${gap.stages.length > 0 ? `（阶段：${gap.stages.join('、')}）` : ''}`)
  }
  const dedupReasons = [...new Set(disabledReasons)]
  const available = dedupReasons.length === 0 && capabilityGaps.length === 0
  const stages = view.stages.map((stage) => ({
    ...stage,
    missingRequiredTools: stage.requiredTools.filter((tool) => capabilityGaps.some((gap) => gap.tool === tool && gap.stages.includes(stage.name))),
  }))
  const rendererAvailableList = (['ffmpeg', 'remotion', 'hyperframes'] as const)
    .filter((key) => snapshot.renderers[key])
  return {
    name,
    version: view.version,
    description: view.description,
    category: view.category,
    stability: view.stability,
    manifestHash,
    valid: true,
    available,
    errors: [],
    disabledReasons: dedupReasons,
    stages,
    requiredTools: view.requiredTools,
    optionalTools: view.optionalTools,
    capabilityGaps,
    optionalGaps: optionalGaps.sort((a, b) => a.tool.localeCompare(b.tool)),
    renderers: { ...snapshot.renderers, available: rendererAvailableList },
    agent: snapshot.agent,
    engine: { engineReady: snapshot.engineReady, renderReady: snapshot.renderReady, issues: snapshot.issues },
    capabilitySource: snapshot.source,
    capabilityGeneratedAt: snapshot.generatedAt,
    capabilityCached: cached,
    runtimeWarnings: snapshot.runtimeWarnings,
    paidCalls: false,
  }
}

function invalidPreflight(
  name: string,
  cause: unknown,
  snapshot: PipelineCapabilitySnapshot,
  cached: boolean,
): PipelinePreflight {
  const code = cause instanceof PipelineServiceError ? cause.code : 'PIPELINE_INVALID'
  const message = redactBridgeText(cause instanceof Error ? cause.message : String(cause)).slice(0, 500)
  const disabledReasons = [`manifest 无效（${code}）：${message}`]
  if (!snapshot.agent.available) disabledReasons.push(`OpenMontage Agent 不可用：${snapshot.agent.reason ?? '未知原因'}`)
  return {
    name,
    version: null,
    description: null,
    category: null,
    stability: null,
    manifestHash: null,
    valid: false,
    available: false,
    errors: [message],
    disabledReasons,
    stages: [],
    requiredTools: [],
    optionalTools: [],
    capabilityGaps: [],
    optionalGaps: [],
    renderers: { ...snapshot.renderers, available: (['ffmpeg', 'remotion', 'hyperframes'] as const).filter((key) => snapshot.renderers[key]) },
    agent: snapshot.agent,
    engine: { engineReady: snapshot.engineReady, renderReady: snapshot.renderReady, issues: snapshot.issues },
    capabilitySource: snapshot.source,
    capabilityGeneratedAt: snapshot.generatedAt,
    capabilityCached: cached,
    runtimeWarnings: snapshot.runtimeWarnings,
    paidCalls: false,
  }
}

function normalizeManifest(manifest: JsonObject, version: string): PipelineManifestView {
  const stagesRaw = Array.isArray(manifest.stages) ? manifest.stages : []
  const stages: PipelineStageView[] = []
  const requiredTools = new Set<string>()
  const optionalTools = new Set<string>()
  for (const rawStage of stagesRaw) {
    if (!isPlainObject(rawStage)) continue
    const name = typeof rawStage.name === 'string' ? rawStage.name : ''
    if (!name) continue
    const required = stringArray(rawStage.required_tools)
    const optional = stringArray(rawStage.optional_tools)
    for (const tool of required) requiredTools.add(tool)
    for (const tool of optional) optionalTools.add(tool)
    const subStages: PipelineStageSubStage[] = []
    if (Array.isArray(rawStage.sub_stages)) {
      for (const rawSub of rawStage.sub_stages) {
        if (!isPlainObject(rawSub) || typeof rawSub.name !== 'string') continue
        subStages.push({
          name: rawSub.name,
          ...(typeof rawSub.description === 'string' ? { description: rawSub.description } : {}),
          ...(typeof rawSub.condition === 'string' ? { condition: rawSub.condition } : {}),
          humanApprovalDefault: rawSub.human_approval_default === true,
          toolsAvailable: stringArray(rawSub.tools_available),
          reviewFocus: stringArray(rawSub.review_focus),
        })
      }
    }
    stages.push({
      name,
      ...(typeof rawStage.skill === 'string' ? { skill: rawStage.skill } : {}),
      ...(typeof rawStage.agent === 'string' ? { agent: rawStage.agent } : {}),
      requiredArtifactsIn: stringArray(rawStage.required_artifacts_in),
      optionalArtifactsIn: stringArray(rawStage.optional_artifacts_in),
      produces: stringArray(rawStage.produces),
      requiredTools: required,
      optionalTools: optional,
      toolsAvailable: stringArray(rawStage.tools_available),
      preferredTools: stringArray(rawStage.preferred_tools),
      fallbackTools: stringArray(rawStage.fallback_tools),
      reviewFocus: stringArray(rawStage.review_focus),
      successCriteria: stringArray(rawStage.success_criteria),
      checkpointRequired: rawStage.checkpoint_required !== false,
      humanApprovalDefault: rawStage.human_approval_default === true,
      subStages,
    })
  }
  const compatiblePlaybooks: string[] = []
  const rawPlaybooks = manifest.compatible_playbooks
  if (Array.isArray(rawPlaybooks)) compatiblePlaybooks.push(...stringArray(rawPlaybooks))
  else if (isPlainObject(rawPlaybooks)) {
    compatiblePlaybooks.push(...stringArray(rawPlaybooks.recommended), ...stringArray(rawPlaybooks.also_works))
  }
  return {
    name: typeof manifest.name === 'string' ? manifest.name : '',
    version,
    description: typeof manifest.description === 'string' ? manifest.description.trim() : null,
    category: typeof manifest.category === 'string' ? manifest.category : null,
    stability: typeof manifest.stability === 'string' ? manifest.stability : null,
    requiredSkills: stringArray(manifest.required_skills),
    compatiblePlaybooks: [...new Set(compatiblePlaybooks)],
    stages,
    requiredTools: [...requiredTools].sort(),
    optionalTools: [...optionalTools].sort(),
  }
}

export function validateJsonSchema(value: unknown, schema: unknown, path = '$', depth = 0): string[] {
  if (depth > 40) return [`${path}: schema 嵌套过深`]
  if (schema === true || schema === undefined) return []
  if (schema === false) return [`${path}: 不允许出现该值`]
  if (!isPlainObject(schema)) return []
  const errors: string[] = []
  if (Array.isArray(schema.oneOf)) {
    let matches = 0
    let branchErrors: string[][] = []
    for (const branch of schema.oneOf) {
      const branchResult = validateJsonSchema(value, branch, path, depth + 1)
      if (branchResult.length === 0) matches += 1
      else branchErrors.push(branchResult)
    }
    if (matches !== 1) {
      if (matches === 0) errors.push(`${path}: 不满足 oneOf 任一分支（${branchErrors[0]?.slice(0, 2).join('；') ?? '无匹配'}）`)
      else errors.push(`${path}: 同时满足 oneOf 多个分支（${matches}）`)
    }
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((type) => matchesJsonType(value, type))) {
      errors.push(`${path}: 类型应为 ${types.join('|')}，实际为 ${describeJsonType(value)}`)
      return errors
    }
  }
  if (Object.prototype.hasOwnProperty.call(schema, 'const') && !deepEqual(value, schema.const)) {
    errors.push(`${path}: 值必须等于固定值 ${String(schema.const)}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => deepEqual(item, value))) {
    errors.push(`${path}: 值不在允许枚举内（${schema.enum.map((item) => String(item)).slice(0, 6).join(', ')}）`)
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) errors.push(`${path}: 字符串长度小于 ${schema.minLength}`)
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) errors.push(`${path}: 字符串长度大于 ${schema.maxLength}`)
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${path}: 不匹配模式 ${schema.pattern}`)
      } catch { /* ignore invalid schema pattern */ }
    }
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${path}: 数值小于 ${schema.minimum}`)
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${path}: 数值大于 ${schema.maximum}`)
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${path}: 数组元素少于 ${schema.minItems}`)
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${path}: 数组元素多于 ${schema.maxItems}`)
    if (schema.items !== undefined) {
      for (let index = 0; index < value.length; index += 1) {
        errors.push(...validateJsonSchema(value[index], schema.items, `${path}[${index}]`, depth + 1))
      }
    }
  }
  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties) ? schema.properties : {}
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !(key in value)) errors.push(`${path}: 缺少必需字段 ${key}`)
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key in properties) {
        errors.push(...validateJsonSchema(child, properties[key], `${path}.${key}`, depth + 1))
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: 不允许的字段 ${key}`)
      } else if (isPlainObject(schema.additionalProperties)) {
        errors.push(...validateJsonSchema(child, schema.additionalProperties, `${path}.${key}`, depth + 1))
      }
    }
  }
  return errors
}

function matchesJsonType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'object': return isPlainObject(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    default: return true
  }
}

function describeJsonType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  return typeof value
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function assertPipelineName(name: string): void {
  if (!PIPELINE_NAME_PATTERN.test(name)) {
    throw new PipelineServiceError('PIPELINE_NOT_FOUND', '流水线名称包含不支持的字符')
  }
}

function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
