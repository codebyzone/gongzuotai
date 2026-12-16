import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ImportOpenMontageAnimationProjectResult,
  OpenMontageAnimationImportDetail,
  OpenMontageAnimationRenderState,
  RedoOpenMontageAnimationShotResult,
  RenderOpenMontageAnimationResult,
} from '../../shared/openmontage/animation'
import { apply } from '../index'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []
const originalFetch = globalThis.fetch

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(async () => {
  globalThis.fetch = originalFetch
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function makeTempRoot(): string {
  const root = join(tmpdir(), `paipiange-om-animation-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const ANIMATION_MANIFEST = {
  name: 'animation',
  version: '2.0',
  description: '2D motion graphics animation pipeline',
  category: 'animation',
  stability: 'beta',
  required_skills: ['pipelines/animation/idea-director', 'meta/animation-reviewer'],
  compatible_playbooks: {
    recommended: ['flat-motion-graphics', 'anime-ghibli'],
    also_works: ['clean-professional', 'minimalist-diagram'],
    custom_allowed: false,
  },
  reference_input: { supported: true, analysis_tools: ['video_reference_analyst'] },
  stages: [
    { name: 'research', required_tools: [], optional_tools: [] },
    { name: 'proposal', required_tools: [], optional_tools: [] },
    { name: 'script', required_tools: [], optional_tools: [] },
    { name: 'scene_plan', required_tools: [], optional_tools: [] },
    { name: 'assets', required_tools: ['image_gen'], optional_tools: ['svg_icons'] },
    { name: 'edit', required_tools: [], optional_tools: [] },
    { name: 'compose', required_tools: ['video_compose'], optional_tools: ['hyperframes_compose'] },
    { name: 'publish', required_tools: [], optional_tools: [] },
  ],
}

const CHARACTER_MANIFEST = {
  name: 'character-animation',
  version: '0.1',
  description: '2D character animation pipeline',
  category: 'animation',
  stability: 'experimental',
  required_skills: ['pipelines/character-animation/character-design-director'],
  compatible_playbooks: {
    recommended: ['flat-motion-graphics'],
    also_works: ['anime-ghibli'],
    custom_allowed: true,
  },
  stages: [
    { name: 'research', required_tools: [], optional_tools: [] },
    { name: 'proposal', required_tools: [], optional_tools: [] },
    { name: 'script', required_tools: [], optional_tools: [] },
    { name: 'character_design', required_tools: ['character_spec_generator'], optional_tools: [] },
    { name: 'rig_plan', required_tools: ['svg_rig_builder', 'pose_library_builder'], optional_tools: [] },
    { name: 'scene_plan', required_tools: ['action_timeline_compiler'], optional_tools: [] },
    { name: 'assets', required_tools: ['character_rig_renderer'], optional_tools: ['meshy_3d'] },
    { name: 'edit', required_tools: [], optional_tools: [] },
    { name: 'compose', required_tools: ['video_compose', 'character_animation_reviewer'], optional_tools: [] },
    { name: 'publish', required_tools: [], optional_tools: [] },
  ],
}

const PIPELINE_SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
})

function writeAnimationEngineRepo(dataRoot: string): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'animation'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'animation.yaml'), JSON.stringify(ANIMATION_MANIFEST, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'pipeline_defs', 'character-animation.yaml'), JSON.stringify(CHARACTER_MANIFEST, null, 2), 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), PIPELINE_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'animation', 'idea-director.md'), '# Demo\n\nSynthetic test skill.\n', 'utf8')
}

interface RouteHandler {
  (req: IncomingMessage, res: ServerResponse): void | Promise<void>
}

function createHarness() {
  let pluginCleanup: (() => void) | null = null
  const routes = new Map<string, RouteHandler>()
  const context = {
    webServer: {
      register: ({ path, handler }: { path: string; handler: RouteHandler }) => {
        routes.set(path, handler)
        return () => { routes.delete(path) }
      },
    },
    connection: {
      requestRejection(request: IncomingMessage) {
        return request.headers['x-harness-auth'] === 'ok' ? undefined : { reason: 'untrusted' }
      },
    },
    llm: {
      listProviders: () => [{ provider: 'harness-test' }],
      listModels: async () => [{ id: 'test-model' }],
      prepareCall: async () => ({ stream: async function* () { yield { type: 'finish', reason: 'stop' } } }),
    },
    effect(setup: () => (() => void)) {
      pluginCleanup = setup()
    },
  } as unknown as Context
  return {
    context,
    routes,
    cleanup: () => {
      pluginCleanup?.()
      pluginCleanup = null
    },
  }
}

async function startHarnessServer(routes: Map<string, RouteHandler>): Promise<string> {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const handler = routes.get(path)
    if (!handler) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    await handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

function rawFetch(base: string, path: string, init: RequestInit = {}): Promise<Response> {
  return originalFetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', ...init.headers },
  })
}

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await rawFetch(base, path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  return { status: response.status, data: await response.json() as T }
}

const syntheticProbe = {
  async probe() {
    return {
      source: 'provided' as const,
      generatedAt: '2026-12-17T00:00:00.000Z',
      engineReady: true,
      renderReady: true,
      agent: { available: true, reason: null },
      renderers: { ffmpeg: true, remotion: false, hyperframes: true },
      tools: {},
      capabilitySummary: [],
      runtimeWarnings: [],
      issues: [],
    }
  },
}

async function uploadAsset(base: string, bytes: Buffer, fileName: string, mimeType: string): Promise<{ id: string; name: string; mimeType: string; sizeBytes: number }> {
  const response = await rawFetch(base, '.asset.upload', {
    method: 'POST',
    headers: { 'Content-Type': mimeType, 'X-File-Name': fileName },
    body: new Uint8Array(bytes),
  })
  expect(response.status).toBe(201)
  const data = await response.json() as { asset: { id: string; name: string; mimeType: string; sizeBytes: number } }
  return data.asset
}

async function setupHarness() {
  const dataRoot = makeTempRoot()
  writeAnimationEngineRepo(dataRoot)
  const harness = createHarness()
  cleanups.push(harness.cleanup)
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!/^https?:\/\/127\.0\.0\.1[:/]/.test(url)) {
      throw new Error('external fetch blocked during animation test setup')
    }
    return originalFetch(input, init)
  }) as typeof fetch
  await apply(harness.context, {
    dataRoot,
    openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
    openmontageCapabilityProbe: syntheticProbe,
  })
  const base = await startHarnessServer(harness.routes)
  globalThis.fetch = originalFetch
  return { dataRoot, base }
}

function interceptExternalFetch(base: string): string[] {
  const externalCalls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (!url.startsWith(base)) {
      externalCalls.push(url)
      throw new Error(`unexpected external request during animation flow: ${url}`)
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return externalCalls
}

interface ErrorResponse {
  code: string
  message: string
  details?: Record<string, unknown>
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
)

function sceneFixture(seconds = 1.2) {
  return {
    id: 'shot-01',
    title: '开场镜头',
    description: '真实逐帧 2D 动画开场',
    startSec: 0,
    endSec: seconds,
    camera: { move: 'zoom_in', intensity: 1.2 },
    narrationText: '第一段旁白',
  }
}

function secondSceneFixture(seconds = 1.2) {
  return {
    id: 'shot-02',
    title: '收尾镜头',
    description: '横向平移展示动画收尾',
    startSec: seconds,
    endSec: seconds * 2,
    camera: 'pan_right',
    narrationText: '第二段旁白',
  }
}

describe('Animation product walkthrough API E2E (T47)', () => {
  it('imports, approves and renders a real character-animation sample with reference image, QA report, media and single-shot redo', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)

    const reference = await uploadAsset(base, PNG_1X1, 'hero-ref.png', 'image/png')
    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const email = 'alice' + '@example.com'
    const importBody = {
      clientRequestId: 'animation-char-e2e-import-1',
      pipeline: 'character-animation',
      title: `小鼠动画 ${secret}`,
      brief: `主角与伙伴登场 ${email}`,
      playbook: 'flat-motion-graphics',
      fps: 12,
      scenes: [
        {
          ...sceneFixture(),
          actions: [
            { characterId: 'hero', action: 'wave', emotion: 'happy', atSec: 0.1, durationSec: 0.8 },
            { characterId: 'buddy', action: 'jump', pose: 'surprised', emotion: 'surprised', atSec: 0.3, durationSec: 0.7 },
          ],
        },
        {
          ...secondSceneFixture(),
          actions: [{ characterId: 'hero', action: 'idle', emotion: 'neutral' }],
        },
      ],
      characters: [
        {
          id: 'hero',
          role: '主角',
          bodyType: 'mouse',
          displayName: '小鼠主角',
          palette: ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26'],
          requiredEmotions: ['happy', 'surprised'],
          requiredActions: ['wave', 'jump'],
          referenceAssetId: reference.id,
        },
        {
          id: 'buddy',
          role: '伙伴',
          bodyType: 'bird',
          displayName: '小鸟伙伴',
          requiredActions: ['jump'],
        },
      ],
    }
    const imported = await api<ImportOpenMontageAnimationProjectResult>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.paidCalls).toBe(false)
    expect(imported.data.remoteCalls).toBe(0)
    expect(imported.data.networkUsed).toBe(false)
    expect(imported.data.twoDOnly).toBe(true)
    expect(imported.data.threeDUsed).toBe(false)
    const projectId = (imported.data.project as { id: string }).id
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    const project = imported.data.project as { title: string; status: string; sourceType: string; manifestHash: string }
    expect(project.sourceType).toBe('animation')
    expect(project.status).toBe('draft')
    expect(project.title).not.toContain(secret)
    expect(project.title).toBe('小鼠动画 [密钥已遮蔽]')

    const extraction = imported.data.extraction
    expect(extraction.pipeline).toBe('character-animation')
    expect(extraction.manifest).toMatchObject({
      name: 'character-animation',
      version: '0.1',
      stability: 'experimental',
      detectedPipeline: 'character-animation',
    })
    expect(extraction.manifest.manifestHash).toMatch(/^[a-f0-9]{64}$/)
    expect(project.manifestHash).toBe(extraction.manifest.manifestHash)
    expect(extraction.playbook).toBe('flat-motion-graphics')
    expect(extraction.playbookSource).toBe('recommended')
    expect(extraction.brief).not.toContain(email)
    expect(extraction.characters).toHaveLength(2)
    expect(extraction.characters[0]).toMatchObject({
      id: 'hero',
      role: '主角',
      bodyType: 'mouse',
      requiredActions: ['wave', 'jump'],
      reference: {
        state: 'available',
        assetId: reference.id,
        name: 'hero-ref.png',
        mimeType: 'image/png',
        sizeBytes: PNG_1X1.length,
        sha256: sha256(PNG_1X1),
      },
    })
    expect(extraction.characters[0].reference.sha256).toBe(sha256(PNG_1X1))
    expect(extraction.characters[1].reference.state).toBe('none')
    expect(extraction.scenes).toHaveLength(2)
    expect(extraction.scenes[0].dimension).toBe('2d')
    expect(extraction.scenes[0].actions).toEqual([
      { atSec: 0.1, durationSec: 0.8, characterId: 'hero', action: 'wave', pose: 'wave', emotion: 'happy' },
      { atSec: 0.3, durationSec: 0.7, characterId: 'buddy', action: 'jump', pose: 'surprised', emotion: 'surprised' },
    ])
    expect(extraction.capabilities).toMatchObject({
      runtime: 'local-vector-2d',
      twoD: { supported: true, renderer: 'local-2d-vector' },
      threeD: {
        supported: false,
        declaredTools: ['meshy_3d'],
        availableTools: [],
        scenesRequested: 0,
      },
      output: { width: 1280, height: 720, fps: 12, aspectRatio: '16:9' },
    })
    expect(extraction.artifacts.characterDesign?.characters.map((character) => character.id)).toEqual(['hero', 'buddy'])
    expect(extraction.artifacts.rigPlan?.characters[0].parts.map((part) => part.id)).toContain('tail')
    expect(extraction.artifacts.rigPlan?.characters[1].parts.map((part) => part.id)).toContain('wing')
    expect(JSON.stringify(imported.data)).not.toContain(secret)
    expect(JSON.stringify(imported.data)).not.toContain(email)

    // 重复导入与合法性校验
    const duplicate = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'animation-char-e2e-import-dup' }),
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicate.data.details?.existingProjectId).toBe(projectId)
    const wrongPipeline = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'animation-char-e2e-wrong-pipeline', pipeline: 'screen-demo' }),
    })
    expect(wrongPipeline.status).toBe(422)
    expect(wrongPipeline.data.code).toBe('ANIMATION_INVALID')
    const extraField = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'animation-char-e2e-extra', unexpected: 1 }),
    })
    expect(extraField.status).toBe(422)
    expect(extraField.data.code).toBe('VALIDATION_ERROR')
    const rejected3D = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'animation-char-e2e-3d',
        title: '3D 拒绝测试',
        scenes: [{ ...sceneFixture(), dimension: '3d' }],
        characters: [{ ...importBody.characters[0] }],
      }),
    })
    expect(rejected3D.status).toBe(422)
    expect(rejected3D.data.code).toBe('ANIMATION_3D_UNSUPPORTED')
    expect(rejected3D.data.details).toMatchObject({
      declared3DTools: ['meshy_3d'],
      available3DTools: [],
      supportedDimensions: ['2d'],
    })
    const missingRef = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'animation-char-e2e-missing-ref',
        title: '缺失参考图测试',
        characters: [{ ...importBody.characters[0], referenceAssetId: 'missing-asset-id' }],
      }),
    })
    expect(missingRef.status).toBe(422)
    expect(missingRef.data.code).toBe('ANIMATION_ASSET_INVALID')

    // 详情与未批准/非法参数
    const detail = await api<OpenMontageAnimationImportDetail>(base, `.openmontage.animation.import?id=${encodeURIComponent(projectId)}`)
    expect(detail.status).toBe(200)
    expect(detail.data.render).toBeNull()
    expect(detail.data.extraction.manifest.name).toBe('character-animation')
    expect(detail.data.renderOptions).toMatchObject({
      rendererAvailable: true,
      twoDAvailable: true,
      threeDAvailable: false,
      browserPreviewAvailable: true,
    })
    const missingDetail = await api<ErrorResponse>(base, '.openmontage.animation.import?id=missing-project-id')
    expect(missingDetail.status).toBe(404)
    const mediaBefore = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}`)
    expect(mediaBefore.status).toBe(404)

    const unapproved = await api<ErrorResponse>(base, `.openmontage.animation.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'animation-char-e2e-render-unapproved', approvePlan: false }),
    })
    expect(unapproved.status).toBe(409)
    expect(unapproved.data.code).toBe('ANIMATION_PLAN_NOT_APPROVED')
    const invalidRenderBody = await api<ErrorResponse>(base, `.openmontage.animation.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'animation-char-e2e-render-extra', approvePlan: true, unexpected: 1 }),
    })
    expect(invalidRenderBody.status).toBe(422)
    expect(invalidRenderBody.data.code).toBe('VALIDATION_ERROR')

    // 真实逐帧渲染 + 无头浏览器预览 + FFmpeg 合成 + 上游质检
    const rendered = await api<RenderOpenMontageAnimationResult>(base, `.openmontage.animation.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'animation-char-e2e-render-1', approvePlan: true }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    expect(rendered.data.twoDOnly).toBe(true)
    expect(rendered.data.threeDUsed).toBe(false)
    const renderState = rendered.data.render
    expect(renderState).toMatchObject({
      projectId,
      pipeline: 'character-animation',
      status: 'succeeded',
      approved: true,
      error: null,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(renderState.planHash).toMatch(/^[a-f0-9]{64}$/)
    expect(renderState.shots).toHaveLength(2)
    for (const shot of renderState.shots) {
      expect(shot.status).toBe('succeeded')
      expect(shot.redoCount).toBe(0)
      expect(shot.attempts).toHaveLength(1)
      expect(shot.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(shot.outputPath).toBe(`renders/animation/shots/${shot.sceneId}.mp4`)
    }
    const qa = renderState.qa!
    expect(qa.status).toBe('pass')
    expect(qa.recommended_action).toBe('present_to_user')
    expect(qa.issues).toEqual([])
    expect(qa.checks).toEqual({
      schema_valid: true,
      assets_exist: true,
      pivots_defined: true,
      poses_defined: true,
      actions_timed: true,
      motion_detected: true,
      browser_preview_checked: true,
      frame_samples_checked: true,
    })
    expect(qa.metadata).toMatchObject({
      source: 'animation_local_qa',
      pipeline: 'character-animation',
      upstream_contract: 'schemas/artifacts/character_qa_report.schema.json',
      render_runtime: 'local-2d-vector',
      sampled_frames: 3,
      duration_ok: true,
      runtime_consistent: true,
      still_image_motion: false,
      two_d_only: true,
      character_qa_applicable: true,
    })
    expect(qa.metadata.motion_ratio).toBeGreaterThanOrEqual(0.002)
    expect(qa.metadata.browser_preview_engine).toBeTruthy()
    expect(qa.preview_path).toBe('renders/animation/preview.html')
    expect(qa.metadata.frame_paths).toEqual([
      'renders/animation/qa/frame-01.png',
      'renders/animation/qa/frame-02.png',
      'renders/animation/qa/frame-03.png',
    ])

    const output = renderState.output!
    expect(output).toMatchObject({
      path: 'renders/animation/animation.mp4',
      fileName: `character-animation-${projectId.slice(0, 8)}.mp4`,
      mimeType: 'video/mp4',
      width: 1280,
      height: 720,
      fps: 12,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sceneCount: 2,
      characterCount: 2,
      qaStatus: 'pass',
      previewPath: 'renders/animation/preview.html',
      artifactsPath: 'renders/animation/artifacts.json',
      qaReportPath: 'renders/animation/qa-report.json',
      sourcesPath: 'renders/animation/animation.sources.json',
    })
    expect(output.durationSeconds).toBeGreaterThan(2.1)
    expect(output.durationSeconds).toBeLessThan(2.6)

    const projectDir = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    const outputAbs = join(projectDir, 'renders', 'animation', 'animation.mp4')
    const outputBytes = readFileSync(outputAbs)
    expect(output.sizeBytes).toBe(outputBytes.length)
    expect(sha256(outputBytes)).toBe(output.sha256)
    for (const rel of [
      'renders/animation/preview.html',
      'renders/animation/preview.png',
      'renders/animation/artifacts.json',
      'renders/animation/qa-report.json',
      'renders/animation/animation.sources.json',
      'renders/animation/animation.ass',
      'renders/animation/qa/frame-01.png',
      'renders/animation/qa/frame-02.png',
      'renders/animation/qa/frame-03.png',
      'renders/animation/shots/shot-01.mp4',
      'renders/animation/shots/shot-02.mp4',
    ]) {
      expect(existsSync(join(projectDir, ...rel.split('/'))), rel).toBe(true)
    }
    const previewHtml = readFileSync(join(projectDir, 'renders', 'animation', 'preview.html'), 'utf8')
    expect(previewHtml).toContain('data-pipeline="character-animation"')
    expect(previewHtml).toContain('data-playbook="flat-motion-graphics"')
    expect(previewHtml).toContain('本地 2D 矢量动画预览')
    expect(previewHtml).toContain('3D 未接入')
    const artifacts = JSON.parse(readFileSync(join(projectDir, 'renders', 'animation', 'artifacts.json'), 'utf8'))
    expect(artifacts.pipeline).toBe('character-animation')
    expect(artifacts.artifacts.rigPlan.characters).toHaveLength(2)
    const qaOnDisk = JSON.parse(readFileSync(join(projectDir, 'renders', 'animation', 'qa-report.json'), 'utf8'))
    expect(qaOnDisk.status).toBe('pass')
    const sources = JSON.parse(readFileSync(join(projectDir, 'renders', 'animation', 'animation.sources.json'), 'utf8'))
    expect(sources.declarations).toMatchObject({
      renderRuntime: 'local-2d-vector',
      twoDOnly: true,
      threeDUsed: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      originalRecordingAudioMuted: true,
    })
    expect(sources.shots).toHaveLength(2)
    expect(sources.qualityAssurance.status).toBe('pass')

    // 媒体访问：完整、Range、HEAD、下载、非法范围
    const media = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}&v=${output.sha256}`)
    expect(media.status).toBe(200)
    expect(media.headers.get('content-type')).toBe('video/mp4')
    expect(media.headers.get('cache-control')).toBe('no-store')
    expect(media.headers.get('x-content-type-options')).toBe('nosniff')
    expect(media.headers.get('content-length')).toBe(String(output.sizeBytes))
    const mediaBody = Buffer.from(await media.arrayBuffer())
    expect(sha256(mediaBody)).toBe(output.sha256)

    const ranged = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: 'bytes=0-99' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe(`bytes 0-99/${output.sizeBytes}`)
    expect(ranged.headers.get('content-length')).toBe('100')
    const rangedBytes = Buffer.from(await ranged.arrayBuffer())
    expect(rangedBytes.length).toBe(100)
    expect(sha256(rangedBytes)).toBe(sha256(outputBytes.subarray(0, 100)))

    const head = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(output.sizeBytes))
    expect((await head.arrayBuffer()).byteLength).toBe(0)

    const download = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}&download=1`, { method: 'HEAD' })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain(`attachment; filename="character-animation-${projectId.slice(0, 8)}.mp4"`)

    const invalidRange = await rawFetch(base, `.openmontage.animation.render.media?id=${encodeURIComponent(projectId)}`, {
      headers: { Range: `bytes=${output.sizeBytes + 100}-` },
    })
    expect(invalidRange.status).toBe(416)
    const invalidRangeBody = await invalidRange.json() as { error: string; totalBytes: number }
    expect(invalidRangeBody.totalBytes).toBe(output.sizeBytes)

    // 单镜头重做：仅目标镜头文件变化，其余镜头 SHA 与文件字节保持不变，重新合成并再次通过 QA
    const shot01Before = renderState.shots.find((shot) => shot.sceneId === 'shot-01')!
    const shot02Before = renderState.shots.find((shot) => shot.sceneId === 'shot-02')!
    const shot02Abs = join(projectDir, 'renders', 'animation', 'shots', 'shot-02.mp4')
    const shot02BytesBefore = readFileSync(shot02Abs)
    const shot02HashBefore = sha256(shot02BytesBefore)
    expect(shot02HashBefore).toBe(shot02Before.sha256)

    const redoReason = `主角配色与上一镜头不一致 ${secret}`
    const redoBeforeState = await api<ErrorResponse>(base, `.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'animation-char-e2e-redo-missing',
        shotId: 'missing-shot',
        reason: redoReason,
      }),
    })
    expect(redoBeforeState.status).toBe(404)
    expect(redoBeforeState.data.code).toBe('ANIMATION_SHOT_NOT_FOUND')
    const redoInvalidCharacter = await api<ErrorResponse>(base, `.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'animation-char-e2e-redo-bad-char',
        shotId: 'shot-01',
        reason: redoReason,
        characterTweaks: [{ characterId: 'ghost', palette: ['#ffffff'] }],
      }),
    })
    expect(redoInvalidCharacter.status).toBe(422)
    expect(redoInvalidCharacter.data.code).toBe('ANIMATION_INVALID')

    const redone = await api<RedoOpenMontageAnimationShotResult>(base, `.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'animation-char-e2e-redo-1',
        shotId: 'shot-01',
        reason: redoReason,
        characterTweaks: [{ characterId: 'hero', palette: ['#6dc5b8', '#2e6f68', '#e6fbf7', '#243330'], bodyType: 'fox', pose: 'surprised' }],
        actionOverrides: [{ characterId: 'hero', action: 'jump', pose: 'surprised', emotion: 'surprised' }],
      }),
    })
    expect(redone.status, JSON.stringify(redone.data)).toBe(200)
    expect(redone.data.projectId).toBe(projectId)
    expect(redone.data.shotId).toBe('shot-01')
    expect(redone.data.twoDOnly).toBe(true)
    expect(redone.data.threeDUsed).toBe(false)
    expect(redone.data.paidCalls).toBe(false)
    expect(redone.data.remoteCalls).toBe(0)
    expect(redone.data.networkUsed).toBe(false)
    const redoneState = redone.data.render
    expect(redoneState.status).toBe('succeeded')
    expect(redoneState.qa?.status).toBe('pass')
    expect(redoneState.qa?.checks.motion_detected).toBe(true)
    expect(redoneState.qa?.checks.browser_preview_checked).toBe(true)
    const shot01After = redoneState.shots.find((shot) => shot.sceneId === 'shot-01')!
    const shot02After = redoneState.shots.find((shot) => shot.sceneId === 'shot-02')!
    expect(shot01After.redoCount).toBe(1)
    expect(shot01After.status).toBe('succeeded')
    expect(shot01After.lastRedoReason).not.toContain(secret)
    expect(shot01After.lastRedoReason).toContain('主角配色')
    expect(shot01After.lastRedoAt).toBeTruthy()
    expect(shot01After.sha256).not.toBe(shot01Before.sha256)
    expect(shot01After.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(shot01After.attempts).toHaveLength(2)
    expect(shot01After.attempts[0]).toMatchObject({ attempt: 1, status: 'succeeded', variant: 'base' })
    expect(shot01After.attempts[1]).toMatchObject({
      attempt: 2,
      status: 'succeeded',
      variant: 'redo-1',
      sha256: shot01After.sha256,
    })
    expect(shot01After.attempts[1].redoReason).toContain('主角配色')
    expect(shot01After.attempts[1].redoReason).not.toContain(secret)
    expect(shot01After.appliedTweaks).toEqual([{
      characterId: 'hero',
      palette: ['#6dc5b8', '#2e6f68', '#e6fbf7', '#243330'],
      bodyType: 'fox',
      pose: 'surprised',
    }])
    expect(shot01After.appliedActionOverrides).toEqual([{
      characterId: 'hero',
      action: 'jump',
      pose: 'surprised',
      emotion: 'surprised',
    }])
    expect(shot02After.sha256).toBe(shot02Before.sha256)
    expect(shot02After.redoCount).toBe(0)
    expect(shot02After.attempts).toHaveLength(1)
    expect(shot02After.appliedTweaks).toEqual([])
    expect(sha256(readFileSync(shot02Abs))).toBe(shot02HashBefore)
    const shot01Abs = join(projectDir, 'renders', 'animation', 'shots', 'shot-01.mp4')
    expect(sha256(readFileSync(shot01Abs))).toBe(shot01After.sha256)
    expect(redoneState.output?.sha256).not.toBe(output.sha256)
    expect(sha256(readFileSync(outputAbs))).toBe(redoneState.output?.sha256)

    const detailAfter = await api<OpenMontageAnimationImportDetail>(base, `.openmontage.animation.import?id=${encodeURIComponent(projectId)}`)
    expect(detailAfter.status).toBe(200)
    expect(detailAfter.data.render?.status).toBe('succeeded')
    expect(detailAfter.data.render?.shots.find((shot) => shot.sceneId === 'shot-01')?.redoCount).toBe(1)
    expect(detailAfter.data.render?.shots.find((shot) => shot.sceneId === 'shot-01')?.appliedTweaks[0]?.bodyType).toBe('fox')

    expect(externalCalls).toEqual([])
  }, 240_000)

  it('imports and renders a real animation (motion graphics) sample with camera moves and 2D playbook QA', async () => {
    const { dataRoot, base } = await setupHarness()
    const externalCalls = interceptExternalFetch(base)
    const importBody = {
      clientRequestId: 'animation-e2e-import-1',
      pipeline: 'animation',
      title: '动态图形动画样片',
      brief: '镜头推近与平移的 2D 动态图形',
      playbook: 'anime-ghibli',
      fps: 12,
      scenes: [
        { ...sceneFixture(), camera: { move: 'zoom_in', intensity: 1.3 } },
        { ...secondSceneFixture(), camera: { move: 'pan_right', intensity: 1 } },
      ],
    }
    const imported = await api<ImportOpenMontageAnimationProjectResult>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(imported.status, JSON.stringify(imported.data)).toBe(201)
    expect(imported.data.twoDOnly).toBe(true)
    expect(imported.data.threeDUsed).toBe(false)
    const projectId = (imported.data.project as { id: string }).id
    const extraction = imported.data.extraction
    expect(extraction.pipeline).toBe('animation')
    expect(extraction.manifest.name).toBe('animation')
    expect(extraction.manifest.version).toBe('2.0')
    expect(extraction.manifest.detectedPipeline).toBe('animation')
    expect(extraction.manifest.stages.map((stage) => stage.name)).toEqual([
      'research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish',
    ])
    expect(extraction.playbook).toBe('anime-ghibli')
    expect(extraction.playbookSource).toBe('recommended')
    expect(extraction.characters).toEqual([])
    expect(extraction.artifacts.characterDesign).toBeNull()
    expect(extraction.artifacts.rigPlan).toBeNull()
    expect(extraction.artifacts.poseLibrary).toBeNull()
    expect(extraction.scenes[0]).toMatchObject({
      camera: { move: 'zoom_in', intensity: 1.3 },
      dimension: '2d',
      actions: [{ characterId: 'graphic-primary', action: 'motion', pose: 'primary', emotion: 'neutral' }],
    })
    expect(extraction.scenes[1].camera).toEqual({ move: 'pan_right', intensity: 1 })
    expect(extraction.capabilities.threeD).toMatchObject({ supported: false, declaredTools: [], availableTools: [] })

    // 9:16 只在导入阶段验证规格，不做额外渲染
    const vertical = await api<ImportOpenMontageAnimationProjectResult>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'animation-e2e-import-vertical',
        title: '竖屏动态图形',
        aspectRatio: '9:16',
        scenes: [{ ...sceneFixture(), title: '竖屏开场' }],
      }),
    })
    expect(vertical.status, JSON.stringify(vertical.data)).toBe(201)
    expect(vertical.data.extraction.capabilities.output).toEqual({ width: 720, height: 1280, fps: 12, aspectRatio: '9:16' })
    expect(vertical.data.extraction.scenes).toHaveLength(1)

    // 角色参数/角色动作不能用于 animation 流水线
    const withActions = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'animation-e2e-actions',
        title: '非法动作',
        scenes: [{ ...sceneFixture(), actions: [{ characterId: 'hero', action: 'wave' }] }],
      }),
    })
    expect(withActions.status).toBe(422)
    expect(withActions.data.code).toBe('ANIMATION_INVALID')
    const withCharacters = await api<ErrorResponse>(base, '.openmontage.animation.import', {
      method: 'POST',
      body: JSON.stringify({
        ...importBody,
        clientRequestId: 'animation-e2e-characters',
        title: '非法角色',
        characters: [{ id: 'hero', role: '主角', bodyType: 'mouse' }],
      }),
    })
    expect(withCharacters.status).toBe(422)
    expect(withCharacters.data.code).toBe('ANIMATION_INVALID')

    const rendered = await api<RenderOpenMontageAnimationResult>(base, `.openmontage.animation.render?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'animation-e2e-render-1', approvePlan: true }),
    })
    expect(rendered.status, JSON.stringify(rendered.data)).toBe(200)
    expect(rendered.data.paidCalls).toBe(false)
    expect(rendered.data.remoteCalls).toBe(0)
    expect(rendered.data.networkUsed).toBe(false)
    const state: OpenMontageAnimationRenderState = rendered.data.render
    expect(state.status).toBe('succeeded')
    expect(state.shots.map((shot) => shot.status)).toEqual(['succeeded', 'succeeded'])
    const qa = state.qa!
    expect(qa.status).toBe('pass')
    expect(qa.issues).toEqual([])
    expect(qa.checks.motion_detected).toBe(true)
    expect(qa.checks.browser_preview_checked).toBe(true)
    expect(qa.checks.frame_samples_checked).toBe(true)
    expect(qa.checks.pivots_defined).toBe(true)
    expect(qa.checks.poses_defined).toBe(true)
    expect(qa.metadata.two_d_only).toBe(true)
    expect(qa.metadata.character_qa_applicable).toBe(false)
    expect(qa.metadata.motion_ratio).toBeGreaterThanOrEqual(0.002)
    expect(qa.preview_path).toBe('renders/animation/preview.html')
    const output = state.output!
    expect(output).toMatchObject({
      path: 'renders/animation/animation.mp4',
      width: 1280,
      height: 720,
      fps: 12,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sceneCount: 2,
      characterCount: 0,
      qaStatus: 'pass',
    })
    expect(output.durationSeconds).toBeGreaterThan(2.1)
    expect(output.durationSeconds).toBeLessThan(2.6)

    const projectDir = join(dataRoot, 'paipiange', 'openmontage', 'projects', projectId)
    const previewHtml = readFileSync(join(projectDir, 'renders', 'animation', 'preview.html'), 'utf8')
    expect(previewHtml).toContain('data-pipeline="animation"')
    expect(previewHtml).toContain('anime-ghibli')
    expect(previewHtml).toContain('本地 2D 矢量动画预览')
    const sources = JSON.parse(readFileSync(join(projectDir, 'renders', 'animation', 'animation.sources.json'), 'utf8'))
    expect(sources.declarations).toMatchObject({ twoDOnly: true, threeDUsed: false, paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(sources.artifacts.characterDesign).toBeNull()

    const redo = await api<RedoOpenMontageAnimationShotResult>(base, `.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'animation-e2e-redo-1',
        shotId: 'shot-02',
        reason: '镜头运动幅度需要调整',
      }),
    })
    expect(redo.status, JSON.stringify(redo.data)).toBe(200)
    expect(redo.data.render.qa?.status).toBe('pass')
    const shot02After = redo.data.render.shots.find((shot) => shot.sceneId === 'shot-02')!
    const shot01After = redo.data.render.shots.find((shot) => shot.sceneId === 'shot-01')!
    expect(shot02After.redoCount).toBe(1)
    expect(shot02After.sha256).not.toBe(state.shots[1].sha256)
    expect(shot01After.sha256).toBe(state.shots[0].sha256)
    expect(shot02After.attempts).toHaveLength(2)

    const redoWithTweaks = await api<ErrorResponse>(base, `.openmontage.animation.shot.redo?id=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'animation-e2e-redo-invalid',
        shotId: 'shot-01',
        reason: '非法角色参数',
        characterTweaks: [{ characterId: 'hero' }],
      }),
    })
    expect(redoWithTweaks.status).toBe(422)
    expect(redoWithTweaks.data.code).toBe('ANIMATION_INVALID')

    expect(externalCalls).toEqual([])
  }, 240_000)
})
