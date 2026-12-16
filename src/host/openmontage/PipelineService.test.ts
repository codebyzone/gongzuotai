import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../shared/openmontage/types'
import { EngineManager } from './EngineManager'
import {
  PipelineService,
  PipelineServiceError,
  type CapabilityProbe,
  type PipelineCapabilitySnapshot,
} from './PipelineService'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const MANIFEST_SCHEMA = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, pattern: '^[a-z0-9-]+$' },
    version: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string', enum: ['explainer', 'story', 'demo'] },
    stability: { type: 'string' },
    required_skills: { type: 'array', items: { type: 'string' } },
    compatible_playbooks: {
      oneOf: [
        { type: 'array', items: { type: 'string' } },
        { type: 'object', additionalProperties: true },
      ],
    },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          skill: { type: 'string' },
          agent: { type: 'string' },
          required_artifacts_in: { type: 'array', items: { type: 'string' } },
          optional_artifacts_in: { type: 'array', items: { type: 'string' } },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
          tools_available: { type: 'array', items: { type: 'string' } },
          preferred_tools: { type: 'array', items: { type: 'string' } },
          fallback_tools: { type: 'array', items: { type: 'string' } },
          review_focus: { type: 'array', items: { type: 'string' } },
          success_criteria: { type: 'array', items: { type: 'string' } },
          checkpoint_required: { type: 'boolean' },
          human_approval_default: { type: 'boolean' },
          sub_stages: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                condition: { type: 'string' },
                human_approval_default: { type: 'boolean' },
                tools_available: { type: 'array', items: { type: 'string' } },
                review_focus: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  },
}, null, 2)

const ANIMATED_EXPLAINER_MANIFEST = `name: animated-explainer
version: "2.1"
description: 合成测试 manifest，仅用于解析校验
category: explainer
stability: stable
required_skills:
  - explainer
compatible_playbooks:
  - classic
  - clean
stages:
  - name: research
    skill: research-director
    agent: researcher
    produces: [research_brief]
    review_focus: [sources]
  - name: proposal
    skill: proposal-director
    produces: [proposal]
    sub_stages:
      - name: outline
        description: 结构草案
        human_approval_default: false
      - name: visual_direction
        condition: has_visuals
        tools_available: [image_selector]
  - name: script
    required_artifacts_in: [proposal]
    produces: [script]
  - name: scene_plan
    required_artifacts_in: [script]
    produces: [scene_plan]
  - name: assets
    required_artifacts_in: [scene_plan]
    produces: [asset_manifest]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_selector]
    tools_available: [tts_selector, image_selector, video_selector]
  - name: edit
    required_artifacts_in: [asset_manifest]
    produces: [edit_plan]
  - name: compose
    required_artifacts_in: [edit_plan]
    produces: [final_video]
    required_tools: [video_compose, audio_mixer]
    optional_tools: [hyperframes_compose]
    tools_available: [video_compose, hyperframes_compose, audio_mixer, ffmpeg]
  - name: publish
    produces: [export_bundle]
    tools_available: [export_bundle]
`

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成 demo manifest
stages:
  - name: script
    produces: [script]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_compose]
`

function createRepo(files: Record<string, string>, options: { withSchema?: boolean; schema?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'paipiange-om-pipeline-'))
  roots.push(root)
  const defs = join(root, 'pipeline_defs')
  mkdirSync(defs, { recursive: true })
  if (options.withSchema !== false) {
    const schemaDir = join(root, 'schemas', 'pipelines')
    mkdirSync(schemaDir, { recursive: true })
    writeFileSync(join(schemaDir, 'pipeline_manifest.schema.json'), options.schema ?? MANIFEST_SCHEMA, 'utf8')
  }
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(defs, name), content, 'utf8')
  }
  return root
}

const ALL_TOOLS = [
  'tts_selector',
  'image_selector',
  'video_selector',
  'video_compose',
  'audio_mixer',
  'hyperframes_compose',
  'export_bundle',
]

function makeSnapshot(options: {
  agentAvailable?: boolean
  engineReady?: boolean
  renderReady?: boolean
  tools?: Record<string, string | boolean>
  renderers?: Partial<PipelineCapabilitySnapshot['renderers']>
  source?: PipelineCapabilitySnapshot['source']
  generatedAt?: string
} = {}): PipelineCapabilitySnapshot {
  const rawTools = options.tools ?? Object.fromEntries(ALL_TOOLS.map((name) => [name, true]))
  const tools: PipelineCapabilitySnapshot['tools'] = {}
  for (const [name, value] of Object.entries(rawTools)) {
    const status = typeof value === 'string' ? value : (value ? 'available' : 'unavailable')
    tools[name] = {
      status,
      available: status === 'available' || status === 'degraded',
      provider: null,
      capability: null,
      runtime: null,
    }
  }
  const agentAvailable = options.agentAvailable ?? true
  const engineReady = options.engineReady ?? true
  return {
    source: options.source ?? 'provided',
    generatedAt: options.generatedAt ?? '2026-12-15T00:00:00.000Z',
    engineReady,
    renderReady: options.renderReady ?? true,
    agent: { available: agentAvailable, reason: agentAvailable ? null : 'Agent 探测不可用' },
    renderers: { ffmpeg: true, remotion: false, hyperframes: true, ...(options.renderers ?? {}) },
    tools,
    capabilitySummary: [],
    runtimeWarnings: [],
    issues: engineReady ? [] : ['引擎探测不可用'],
  }
}

function mutableProbe(initial: PipelineCapabilitySnapshot) {
  let snapshot = initial
  let calls = 0
  const probe: CapabilityProbe = {
    async probe() {
      calls += 1
      return snapshot
    },
  }
  return {
    probe,
    get calls() { return calls },
    set next(value: PipelineCapabilitySnapshot) { snapshot = value },
  }
}

describe('PipelineService manifest parsing and schema checks', () => {
  it('recognizes animated-explainer-like manifest stages, tools, renderers and dependencies', async () => {
    const repoDir = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST })
    const supplied = mutableProbe(makeSnapshot())
    const service = new PipelineService({ repoDir, capabilityProbe: supplied.probe })
    const loaded = service.loadManifest('animated-explainer')
    const expectedHash = createHash('sha256').update(ANIMATED_EXPLAINER_MANIFEST, 'utf8').digest('hex')
    expect(loaded.manifestHash).toBe(expectedHash)
    expect(loaded.view.version).toBe('2.1')
    expect(loaded.view.category).toBe('explainer')
    expect(loaded.view.stages.map((stage) => stage.name)).toEqual([
      'research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish',
    ])
    expect(loaded.view.stages.find((stage) => stage.name === 'proposal')?.subStages.map((sub) => sub.name))
      .toEqual(['outline', 'visual_direction'])
    expect(loaded.view.stages.find((stage) => stage.name === 'proposal')?.subStages[1]).toMatchObject({
      condition: 'has_visuals',
      toolsAvailable: ['image_selector'],
      humanApprovalDefault: false,
    })
    expect(loaded.view.requiredTools).toEqual([
      'audio_mixer', 'image_selector', 'tts_selector', 'video_compose',
    ])
    expect(loaded.view.compatiblePlaybooks).toEqual(['classic', 'clean'])

    const detail = await service.getPipeline('animated-explainer')
    expect(detail).toMatchObject({
      name: 'animated-explainer',
      valid: true,
      available: true,
      manifestHash: expectedHash,
      capabilitySource: 'provided',
      capabilityCached: false,
      paidCalls: false,
    })
    expect(detail.capabilityGaps).toEqual([])
    expect(detail.optionalGaps).toEqual([])
    expect(detail.disabledReasons).toEqual([])
    expect(detail.stages.find((stage) => stage.name === 'assets')).toMatchObject({
      requiredTools: ['tts_selector', 'image_selector'],
      optionalTools: ['video_selector'],
      missingRequiredTools: [],
    })
    expect(detail.stages.find((stage) => stage.name === 'compose')?.toolsAvailable)
      .toContain('hyperframes_compose')
    expect(detail.renderers).toMatchObject({ ffmpeg: true, remotion: false, hyperframes: true })
    expect(detail.renderers.available).toEqual(['ffmpeg', 'hyperframes'])
    expect(detail.agent.available).toBe(true)
    expect(supplied.calls).toBe(1)
  })

  it('reports schema, version, YAML and missing-file errors without inventing pipelines', async () => {
    const repoDir = createRepo({
      'wrong-name.yaml': ANIMATED_EXPLAINER_MANIFEST,
      'missing-stages.yaml': 'name: missing-stages\nversion: "1.0"\n',
      'extra-field.yaml': DEMO_MANIFEST.replace('name: demo-pipeline', 'name: extra-field') + '\nbogus: true\n',
      'bad-version.yaml': DEMO_MANIFEST.replace('name: demo-pipeline', 'name: bad-version').replace('version: "1.0"', 'version: "9.0"'),
      'bad-version-format.yaml': DEMO_MANIFEST.replace('name: demo-pipeline', 'name: bad-version-format').replace('version: "1.0"', 'version: "v1"'),
      'invalid-category.yaml': DEMO_MANIFEST.replace('name: demo-pipeline', 'name: invalid-category').replace('description: 合成 demo manifest', 'description: x\ncategory: unknown'),
      'bad-stage-type.yaml': 'name: bad-stage-type\nversion: "1.0"\nstages:\n  - just-a-string\n',
      'empty-stages.yaml': 'name: empty-stages\nversion: "1.0"\nstages: []\n',
      'bad-playbooks.yaml': DEMO_MANIFEST.replace('name: demo-pipeline', 'name: bad-playbooks') + 'compatible_playbooks: classic\n',
      'broken-yaml.yaml': 'name: [unterminated\n',
    })
    const supplied = mutableProbe(makeSnapshot())
    const service = new PipelineService({ repoDir, capabilityProbe: supplied.probe })
    const cases: Array<[string, string]> = [
      ['wrong-name', 'MANIFEST_SCHEMA_INVALID'],
      ['missing-stages', 'MANIFEST_SCHEMA_INVALID'],
      ['extra-field', 'MANIFEST_SCHEMA_INVALID'],
      ['bad-version', 'MANIFEST_VERSION_UNSUPPORTED'],
      ['bad-version-format', 'MANIFEST_VERSION_UNSUPPORTED'],
      ['invalid-category', 'MANIFEST_SCHEMA_INVALID'],
      ['bad-stage-type', 'MANIFEST_SCHEMA_INVALID'],
      ['empty-stages', 'MANIFEST_SCHEMA_INVALID'],
      ['bad-playbooks', 'MANIFEST_SCHEMA_INVALID'],
      ['broken-yaml', 'MANIFEST_INVALID_YAML'],
    ]
    for (const [name, code] of cases) {
      expect(() => service.loadManifest(name), name).toThrowError(PipelineServiceError)
      try {
        service.loadManifest(name)
      } catch (cause) {
        expect((cause as PipelineServiceError).code, name).toBe(code)
      }
    }
    expect(() => service.loadManifest('missing-pipeline')).toThrowError(PipelineServiceError)
    try {
      service.loadManifest('missing-pipeline')
    } catch (cause) {
      expect((cause as PipelineServiceError).code).toBe('PIPELINE_NOT_FOUND')
    }
    expect(() => service.loadManifest('../escape')).toThrowError(PipelineServiceError)

    const listed = await service.listPipelines()
    expect(listed.available).toBe(false)
    expect(listed.paidCalls).toBe(false)
    expect(listed.pipelines).toHaveLength(cases.length)
    expect(listed.pipelines.every((pipeline) => !pipeline.valid)).toBe(true)
    expect(listed.pipelines.every((pipeline) => pipeline.available === false)).toBe(true)
    for (const [name] of cases) {
      const entry = listed.pipelines.find((pipeline) => pipeline.name === name)
      expect(entry?.errors.length, name).toBeGreaterThan(0)
      expect(entry?.disabledReasons[0], name).toContain('manifest 无效')
    }
    expect(listed.reason).toContain('无效')
  })

  it('fails clearly when schema is missing and lists unavailable without an engine repo', async () => {
    const noSchema = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST }, { withSchema: false })
    const supplied = mutableProbe(makeSnapshot())
    const service = new PipelineService({ repoDir: noSchema, capabilityProbe: supplied.probe })
    try {
      service.loadManifest('animated-explainer')
      throw new Error('expected loadManifest to throw')
    } catch (cause) {
      expect(cause).toBeInstanceOf(PipelineServiceError)
      expect((cause as PipelineServiceError).code).toBe('MANIFEST_SCHEMA_MISSING')
    }
    const listed = await service.listPipelines()
    expect(listed.available).toBe(false)
    expect(listed.pipelines[0]).toMatchObject({ valid: false, available: false })
    expect(listed.pipelines[0].errors[0]).toContain('schema')

    const missingRepo = new PipelineService({ repoDir: join(tmpdir(), 'paipiange-missing-repo'), capabilityProbe: supplied.probe })
    const missingList = await missingRepo.listPipelines()
    expect(missingList).toMatchObject({ available: false, pipelines: [], paidCalls: false })
    expect(missingList.reason).toContain('引擎仓库')
  })
})

describe('PipelineService capability preflight diagnostics', () => {
  it('reports missing TTS, image and Agent capabilities with stages and disabled reasons', async () => {
    const repoDir = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST })
    const supplied = mutableProbe(makeSnapshot({
      agentAvailable: false,
      tools: {
        tts_selector: 'unavailable',
        image_selector: 'unavailable',
        video_selector: 'unavailable',
        video_compose: 'available',
        audio_mixer: 'degraded',
        hyperframes_compose: 'available',
        export_bundle: 'available',
      },
    }))
    const service = new PipelineService({ repoDir, capabilityProbe: supplied.probe })
    const preflight = await service.getPipeline('animated-explainer')
    expect(preflight.valid).toBe(true)
    expect(preflight.available).toBe(false)
    expect(preflight.capabilityGaps.map((gap) => ({ tool: gap.tool, stages: gap.stages }))).toEqual([
      { tool: 'image_selector', stages: ['assets'] },
      { tool: 'tts_selector', stages: ['assets'] },
    ])
    expect(preflight.optionalGaps).toEqual([
      expect.objectContaining({ tool: 'video_selector', stages: ['assets'] }),
    ])
    expect(preflight.agent).toEqual({ available: false, reason: 'Agent 探测不可用' })
    expect(preflight.disabledReasons.join('；')).toContain('OpenMontage Agent 不可用')
    expect(preflight.disabledReasons.join('；')).toContain('缺少必需工具 tts_selector')
    expect(preflight.disabledReasons.join('；')).toContain('缺少必需工具 image_selector')
    expect(preflight.disabledReasons.join('；')).toContain('阶段：assets')
    expect(preflight.stages.find((stage) => stage.name === 'assets')?.missingRequiredTools)
      .toEqual(['tts_selector', 'image_selector'])
    expect(preflight.stages.find((stage) => stage.name === 'research')?.missingRequiredTools)
      .toEqual([])
    expect(preflight.stages.find((stage) => stage.name === 'compose')?.missingRequiredTools)
      .toEqual([])

    const listed = await service.listPipelines()
    expect(listed.available).toBe(true)
    expect(listed.pipelines[0].available).toBe(false)
  })

  it('blocks pipelines when engine/probe/render pipeline dependencies are unavailable', async () => {
    const repoDir = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST })
    const supplied = mutableProbe(makeSnapshot({
      engineReady: false,
      renderReady: false,
      renderers: { ffmpeg: false, remotion: false, hyperframes: false },
    }))
    const service = new PipelineService({ repoDir, capabilityProbe: supplied.probe })
    const preflight = await service.getPipeline('animated-explainer')
    expect(preflight.available).toBe(false)
    expect(preflight.disabledReasons.join('；')).toContain('引擎未就绪')
    expect(preflight.disabledReasons.join('；')).toContain('渲染依赖未就绪')
    expect(preflight.disabledReasons.join('；')).toContain('没有可用渲染器')
    expect(preflight.renderers.available).toEqual([])

    const unavailable = mutableProbe(makeSnapshot({ source: 'unavailable', engineReady: false, renderReady: false, tools: {} }))
    const noProbeService = new PipelineService({ repoDir, capabilityProbe: unavailable.probe })
    const listed = await noProbeService.listPipelines({ refresh: true })
    expect(listed.available).toBe(false)
    expect(listed.reason).toContain('引擎探测不可用')
    const gapPipelines = listed.pipelines[0]
    expect(gapPipelines.available).toBe(false)
    expect(gapPipelines.disabledReasons.join('；')).toContain('上游能力探测不可用')
    expect(gapPipelines.capabilityGaps.length).toBeGreaterThan(0)
    expect(gapPipelines.capabilityGaps[0].reason).toContain('上游能力探测不可用')
  })
})

describe('PipelineService capability cache and refresh', () => {
  it('caches capability probes, coalesces concurrent probes, and refreshes on demand/TTL', async () => {
    const repoDir = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST })
    let now = new Date('2026-12-15T00:00:00.000Z')
    let resolveProbe: (snapshot: PipelineCapabilitySnapshot) => void = () => {}
    let calls = 0
    const probe: CapabilityProbe = {
      probe() {
        calls += 1
        if (calls === 1) {
          return new Promise<PipelineCapabilitySnapshot>((resolve) => { resolveProbe = resolve })
        }
        return Promise.resolve(makeSnapshot())
      },
    }
    const service = new PipelineService({ repoDir, capabilityProbe: probe, cacheTtlMs: 60_000, now: () => now })
    const pending = [service.getCapabilities(), service.getCapabilities(), service.getCapabilities()]
    await Promise.resolve()
    resolveProbe(makeSnapshot())
    const results = await Promise.all(pending)
    expect(calls).toBe(1)
    expect(results[0].snapshot.source).toBe('provided')
    expect(results.every((result) => result.snapshot === results[0].snapshot)).toBe(true)

    const cachedResult = await service.getCapabilities()
    expect(calls).toBe(1)
    expect(cachedResult.cached).toBe(true)

    const refreshed = await service.getCapabilities({ refresh: true })
    expect(calls).toBe(2)
    expect(refreshed.cached).toBe(false)

    now = new Date('2026-12-15T00:01:01.000Z')
    const afterTtl = await service.getCapabilities()
    expect(calls).toBe(3)
    expect(afterTtl.cached).toBe(false)
  })

  it('shares one fresh capability probe inside a scoped stage verification', async () => {
    const repoDir = createRepo({ 'animated-explainer.yaml': ANIMATED_EXPLAINER_MANIFEST })
    let calls = 0
    const probe: CapabilityProbe = {
      probe() {
        calls += 1
        return Promise.resolve(makeSnapshot())
      },
    }
    const service = new PipelineService({ repoDir, capabilityProbe: probe, cacheTtlMs: 60_000 })
    const snapshots = await service.runWithSharedCapabilityRefresh(async () => {
      const first = await service.getCapabilities({ refresh: true })
      const second = await service.getCapabilities({ refresh: true })
      const cached = await service.getCapabilities()
      return [first.snapshot, second.snapshot, cached.snapshot]
    })
    expect(calls).toBe(1)
    expect(snapshots[0]).toBe(snapshots[1])
    expect(snapshots[1]).toBe(snapshots[2])

    const next = await service.runWithSharedCapabilityRefresh(() => service.getCapabilities({ refresh: true }))
    expect(calls).toBe(2)
    expect(next.snapshot).not.toBe(snapshots[0])
    await service.getCapabilities({ refresh: true })
    expect(calls).toBe(3)
  })

  it('returns updated capability gaps only after cache refresh and exposes cache metadata', async () => {
    const repoDir = createRepo({ 'demo-pipeline.yaml': DEMO_MANIFEST })
    const supplied = mutableProbe(makeSnapshot({
      tools: { tts_selector: true, image_selector: true, video_compose: true },
    }))
    const service = new PipelineService({ repoDir, capabilityProbe: supplied.probe })
    const first = await service.listPipelines()
    expect(first.capabilityCached).toBe(false)
    expect(first.pipelines[0].available).toBe(true)
    expect(supplied.calls).toBe(1)

    supplied.next = makeSnapshot({
      agentAvailable: false,
      tools: { tts_selector: 'unavailable', image_selector: true, video_compose: true },
    })
    const cached = await service.listPipelines()
    expect(cached.capabilityCached).toBe(true)
    expect(cached.capabilityGeneratedAt).toBe(first.capabilityGeneratedAt)
    expect(cached.pipelines[0].available).toBe(true)
    expect(supplied.calls).toBe(1)

    const refreshed = await service.listPipelines({ refresh: true })
    expect(supplied.calls).toBe(2)
    expect(refreshed.capabilityCached).toBe(false)
    expect(refreshed.pipelines[0].available).toBe(false)
    expect(refreshed.pipelines[0].capabilityGaps).toEqual([
      expect.objectContaining({ tool: 'tts_selector', stages: ['script'] }),
    ])
    expect(refreshed.pipelines[0].disabledReasons.join('；')).toContain('Agent 探测不可用')
  })
})

describe('PipelineService real installed upstream manifest', () => {
  const installedRepo = join(
    homedir(),
    '.dsh',
    'paipiange',
    'openmontage',
    'engines',
    OPENMONTAGE_ENGINE_COMMIT,
    'repo',
  )
  const hasRealRepo = existsSync(join(installedRepo, 'pipeline_defs', 'animated-explainer.yaml'))

  it.skipIf(!hasRealRepo)('recognizes the installed animated-explainer manifest and real upstream capability probe', async () => {
    const engine = new EngineManager({ storageRoot: join(homedir(), '.dsh', 'paipiange') })
    const service = new PipelineService({ engine, repoDir: installedRepo, cacheTtlMs: 0 })
    const loaded = service.loadManifest('animated-explainer')
    expect(loaded.view.version).toBeTruthy()
    expect(loaded.view.stages.map((stage) => stage.name)).toEqual(expect.arrayContaining([
      'research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish',
    ]))
    expect(loaded.view.requiredTools).toEqual(expect.arrayContaining(['tts_selector', 'image_selector']))
    expect(loaded.manifestHash).toMatch(/^[0-9a-f]{64}$/)

    const preflight = await service.getPipeline('animated-explainer', { refresh: true })
    expect(preflight.valid).toBe(true)
    expect(preflight.manifestHash).toBe(loaded.manifestHash)
    expect(preflight.paidCalls).toBe(false)
    expect(preflight.capabilitySource).toBe('upstream-registry')
    expect(preflight.capabilityCached).toBe(false)
    expect(preflight.capabilityGeneratedAt).toBeTruthy()
    expect(preflight.engine.engineReady).toBe(true)
    expect(typeof preflight.agent.available).toBe('boolean')
    expect(preflight.renderers.ffmpeg).toBe(true)
    expect(preflight.renderers.available).toEqual(
      (['ffmpeg', 'remotion', 'hyperframes'] as const).filter((key) => preflight.renderers[key]),
    )
    expect(preflight.requiredTools).toEqual(expect.arrayContaining(['tts_selector', 'image_selector', 'video_compose', 'audio_mixer']))
    expect(preflight.available).toBe(preflight.disabledReasons.length === 0 && preflight.capabilityGaps.length === 0)
    for (const gap of preflight.capabilityGaps) {
      expect(preflight.disabledReasons.some((line) => line.includes(`缺少必需工具 ${gap.tool}`))).toBe(true)
      const stage = preflight.stages.find((item) => item.name === gap.stages[0])
      expect(stage?.missingRequiredTools).toContain(gap.tool)
    }
    if (!preflight.agent.available) {
      expect(preflight.disabledReasons.some((line) => line.includes('OpenMontage Agent 不可用'))).toBe(true)
    }
  }, 60_000)
})
