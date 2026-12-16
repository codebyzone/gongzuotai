import { describe, expect, it } from 'vitest'
import type { OpenMontageArtifactRecord, OpenMontageSnapshot } from '../hostClient'
import { HostError } from '../hostClient'
import { describeOpenMontageError } from './projectReviewModel'
import {
  addEnhancementCue,
  addSceneRequiredAsset,
  applyMissingPronunciationGuides,
  assetsForScene,
  buildInvalidationScope,
  buildScriptPayload,
  buildScenePlanPayload,
  buildStoryDependencyScope,
  buildVersionDetail,
  createScenePlanDraft,
  createScriptDraft,
  deferredAssetsForScene,
  detectArcRole,
  diffAssetManifests,
  diffScenePlanVersions,
  diffScriptVersions,
  extractPronunciationTokens,
  extractResearchCitationContext,
  extractScenePlanValidationContext,
  formatVersionCopyText,
  getAssetTypeOptions,
  getMutationBlockReason,
  getStageApproveBlockReason,
  listStageVersions,
  removeSceneRequiredAsset,
  replaceSceneRequiredAsset,
  setSectionEmphasisWords,
  updateEnhancementCue,
  updateScenePlanScene,
  updateSceneRequiredAsset,
  updateSceneShotLanguage,
  updateSceneTextureKeywords,
  updateScriptFields,
  updateScriptSection,
  updateScriptVoice,
  validateScenePlanDraft,
  validateScriptDraft,
  viewAssetManifest,
} from './storyEditorModel'

const providers = {
  image_selector: 'local-image',
  diagram_gen: 'local-diagram',
  video_selector: 'local-video',
  render_runtime: 'local-render',
}

const CITATION_A = 'https://example.org/source-a'
const DATA_1 = 'https://example.org/data-1'
const DATA_2 = 'https://example.org/data-2'

function researchBrief() {
  return {
    sources: [
      { title: '虚构来源 A', url: CITATION_A },
      { title: '虚构来源 B', url: 'https://example.org/source-b' },
    ],
    data_points: [
      { claim: '虚构数据点 1', source_url: DATA_1 },
      { claim: '虚构数据点 2', source_url: DATA_2 },
    ],
  }
}

function rawScript() {
  const baseCues = {
    pace: 'conversational',
    energy: 'medium',
    emphasis_words: ['关键'],
    pause_before_seconds: 0.1,
    pause_after_seconds: 0.2,
  }
  const section = (id: string, label: string, start: number, end: number, text: string, sourceRef: string) => ({
    id,
    label,
    text,
    start_seconds: start,
    end_seconds: end,
    speaker_directions: '面向镜头自然讲述，保持清晰停顿',
    source_ref: sourceRef,
    delivery_cues: baseCues,
    enhancement_cues: [{ type: 'overlay', description: '叠加关键词字幕', timestamp_seconds: start }],
    pronunciation_guides: [],
  })
  return {
    version: '1.0',
    title: '虚构标题：本地流水线剧本',
    total_duration_seconds: 30,
    voice_performance: {
      performance_intent: '清晰解释虚构流程',
      pacing_profile: 'conversational',
      energy_curve: '平稳上升后收束',
      pause_policy: '段间停顿半秒',
      sample_section_id: 'climax-3',
    },
    sections: [
      section('hook-1', '钩子', 0, 5, '每一条本地流水线都需要可追溯的起点。', DATA_1),
      section('setup-2', '背景', 5, 12, '先说明虚构背景与目标，让观众建立整体预期。', DATA_2),
      section('climax-3', '高潮', 12, 22, '关键步骤通过真实校验，结果与费用记录保持一致。', CITATION_A),
      section('landing-4', '收尾', 22, 30, '最后回顾核心结论，并把行动建议交付给观众。', ''),
    ],
    metadata: { targetDurationSeconds: 30, approvalStatus: 'pending', generationMode: 'fixture' },
  }
}

function rawScenePlan() {
  const sceneWith = (
    id: string,
    type: string,
    sectionId: string,
    start: number,
    end: number,
    shotSize: string,
    movement: string,
    lighting: string,
    hero: boolean,
    asset: Record<string, unknown>,
  ) => ({
    id,
    type,
    description: `虚构镜头 ${id}：展示与段落对应的具体画面细节与构图安排`,
    start_seconds: start,
    end_seconds: end,
    script_section_id: sectionId,
    framing: '主体位于画面右侧三分线',
    movement: '镜头沿引导线平稳推进',
    transition_in: '柔和淡入',
    transition_out: '干净切入下一镜',
    overlay_notes: '下方叠加简短关键词说明',
    shot_language: {
      shot_size: shotSize,
      camera_movement: movement,
      lens_mm: 35,
      lighting_key: lighting,
      depth_of_field: 'shallow',
      color_temperature: 'warm',
    },
    shot_intent: '让观众快速理解当前段落核心信息',
    narrative_role: 'establish_context',
    information_role: '展示背景与关键步骤',
    hero_moment: hero,
    texture_keywords: ['纸张质感', '暖色颗粒'],
    character_actions: [],
    required_assets: [asset],
  })
  return {
    version: '1.0',
    style_playbook: '暖棕金纪录片风格',
    scenes: [
      sceneWith('scene-1', 'broll', 'hook-1', 0, 5, 'wide', 'dolly_in', 'natural', false, {
        type: 'image',
        description: '展示开场空间环境',
        source: 'generate',
        tool: 'image_selector',
        provider: 'local-image',
      }),
      sceneWith('scene-2', 'diagram', 'setup-2', 5, 12, 'medium', 'static', 'high_key', true, {
        type: 'diagram',
        description: '展示流程结构图解',
        source: 'generate',
        tool: 'diagram_gen',
        provider: 'local-diagram',
      }),
      sceneWith('scene-3', 'animation', 'climax-3', 12, 22, 'medium_close', 'pan_left', 'golden_hour', false, {
        type: 'video',
        description: '展示关键步骤动态演示',
        source: 'generate',
        tool: 'video_selector',
        provider: 'local-video',
      }),
      sceneWith('scene-4', 'broll', 'landing-4', 22, 30, 'close_up', 'tracking_right', 'natural', false, {
        type: 'title_card',
        description: '展示收尾标题卡片',
        source: 'generate',
        tool: 'render_runtime',
        provider: 'local-render',
      }),
    ],
    metadata: {
      targetDurationSeconds: 30,
      availableAssetProviders: providers,
      characterReferences: [],
      approvalStatus: 'pending',
    },
  }
}

function artifact(overrides: Partial<OpenMontageArtifactRecord> = {}): OpenMontageArtifactRecord {
  return {
    id: 'artifact-1',
    projectId: 'proj-story-1',
    stageKey: 'script',
    type: 'script',
    artifactRevision: 1,
    relativePath: 'artifacts/script.r1.json',
    sha256: 'a'.repeat(64),
    mime: 'application/json',
    sizeBytes: 100,
    metadata: {},
    assetId: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  }
}

function snapshotWith(artifacts: OpenMontageArtifactRecord[], projectOverrides: Record<string, unknown> = {}, stages: Array<Record<string, unknown>> = []): OpenMontageSnapshot {
  return {
    project: {
      id: 'proj-story-1',
      title: '虚构剧本项目',
      pipeline: 'animated-explainer',
      engineCommit: 'commit-test',
      manifestHash: '',
      agentKind: 'harness-headless',
      revision: 5,
      status: 'awaiting_approval',
      currentStage: 'script',
      sourceType: null,
      sourceId: null,
      sourceRevision: null,
      settings: { durationSec: 30 },
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:05:00.000Z',
      archivedAt: null,
      ...(projectOverrides as Record<string, never>),
    },
    revision: 5,
    stages: stages.map((stage, index) => ({
      projectId: 'proj-story-1',
      stageKey: 'script',
      stageRevision: 1,
      status: 'awaiting_approval',
      taskId: null,
      checkpointRef: null,
      checkpointHash: null,
      attempt: 1,
      errorCode: null,
      updatedAt: '2026-12-16T00:02:00.000Z',
      ...stage,
      ...(index === 0 ? {} : {}),
    })),
    artifacts,
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 4,
    paidCalls: false,
  } as OpenMontageSnapshot
}

describe('story editor script model', () => {
  it('builds schema-safe script payload and trims optional fields', () => {
    const raw = rawScript()
    raw.sections[0].source_ref = '  https://example.org/data-1  '
    const draft = createScriptDraft(raw)
    const payload = buildScriptPayload(draft)
    expect(payload.title).toBe('虚构标题：本地流水线剧本')
    expect(payload.total_duration_seconds).toBe(30)
    expect((payload.metadata as Record<string, unknown>).generationMode).toBe('fixture')
    const sections = payload.sections as Array<Record<string, unknown>>
    expect(sections[0].source_ref).toBe('https://example.org/data-1')
    expect(sections[3]).not.toHaveProperty('source_ref')
    expect(sections[0].delivery_cues).toMatchObject({ pace: 'conversational', energy: 'medium', emphasis_words: ['关键'] })
    expect(payload).not.toHaveProperty('unexpected')
  })

  it('validates a complete script against mirrored Host rules and reports field/timing/citation issues', () => {
    const research = extractResearchCitationContext(researchBrief())
    expect(research).toMatchObject({
      loaded: true,
      authorizedUrls: expect.arrayContaining([CITATION_A, DATA_1, DATA_2]),
      dataPointUrls: expect.arrayContaining([DATA_1, DATA_2]),
    })
    const draft = createScriptDraft(rawScript())
    const context = {
      targetDurationSeconds: 30,
      authorizedUrls: research.authorizedUrls,
      dataPointUrls: research.dataPointUrls,
      citationContextLoaded: true,
    }
    expect(validateScriptDraft(draft, context)).toEqual([])
    expect(detectArcRole({ id: 'hook-1', label: '钩子' })).toBe('hook')
    expect(detectArcRole({ id: 'climax-3', label: '高潮' })).toBe('climax')
    expect(detectArcRole({ id: 'landing-4', label: '收尾' })).toBe('landing')
    expect(detectArcRole({ id: 'x-1', label: '普通段落' })).toBeNull()

    let invalid = updateScriptFields(draft, { title: '' })
    invalid = updateScriptVoice(invalid, { pacing_profile: '' })
    invalid = updateScriptSection(invalid, 0, { id: 'setup-2', start_seconds: 1 })
    invalid = updateScriptSection(invalid, 1, { source_ref: 'https://evil.example/unauthorized' })
    invalid = setSectionEmphasisWords(invalid, 0, '')
    const codes = validateScriptDraft(invalid, { ...context, targetDurationSeconds: 10 }).map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining([
      'script_title_missing',
      'script_section_id_duplicate',
      'script_timing_start',
      'script_source_ref_unauthorized',
      'script_duration_tolerance',
    ]))

    const missingVoice = updateScriptVoice(draft, { performance_intent: '', sample_section_id: 'missing-section' })
    const voiceCodes = validateScriptDraft(missingVoice, context).map((issue) => issue.code)
    expect(voiceCodes).toEqual(expect.arrayContaining(['script_voice_performance_incomplete', 'script_voice_sample_invalid']))

    const lateCue = updateEnhancementCue(draft, 0, 0, { timestamp_seconds: 99 })
    expect(validateScriptDraft(lateCue, context).map((issue) => issue.code)).toContain('script_enhancement_timestamp_invalid')

    const noCitation = updateScriptSection(draft, 0, { source_ref: '' })
    const noCitation2 = updateScriptSection(noCitation, 1, { source_ref: '' })
    expect(validateScriptDraft(noCitation2, context).map((issue) => issue.code)).toContain('script_citation_coverage')
  })

  it('extracts pronunciation tokens, applies missing guides and validates coverage', () => {
    const draft = createScriptDraft(rawScript())
    const withTokens = updateScriptSection(draft, 0, { text: '增长达到 25% 并由 API 实时返回结果。' })
    expect(extractPronunciationTokens(withTokens.sections[0].text)).toEqual(['25%', 'API'])
    const before = validateScriptDraft(withTokens, {
      targetDurationSeconds: 30,
      citationContextLoaded: false,
    }).map((issue) => issue.code)
    expect(before).toContain('script_pronunciation_guide_missing')
    const applied = applyMissingPronunciationGuides(withTokens)
    expect(applied.added).toEqual(expect.arrayContaining(['hook-1:25%', 'hook-1:API']))
    const after = validateScriptDraft(applied.draft, {
      targetDurationSeconds: 30,
      citationContextLoaded: false,
    }).map((issue) => issue.code)
    expect(after).not.toContain('script_pronunciation_guide_missing')
    expect(validateScriptDraft(draft, { targetDurationSeconds: 30, citationContextLoaded: false }).some((issue) => issue.code === 'script_citation_context_missing' && issue.severity === 'warning')).toBe(true)
  })
})

describe('story editor scene plan model', () => {
  it('validates timeline, references, providers and variation; edits preserve payload shape', () => {
    const script = rawScript()
    const draft = createScenePlanDraft(rawScenePlan())
    const planMeta = (rawScenePlan().metadata as Record<string, unknown>)
    const context = extractScenePlanValidationContext(
      rawScenePlan(),
      { availableAssetProviders: providers },
      script,
      30,
    )
    expect(context.scriptSections.map((section) => section.id)).toEqual(['hook-1', 'setup-2', 'climax-3', 'landing-4'])
    expect(context.availableAssetProviders).toEqual(providers)
    expect(validateScenePlanDraft(draft, context)).toEqual([])
    expect(planMeta.availableAssetProviders).toEqual(providers)

    const payload = buildScenePlanPayload(draft)
    expect(payload.style_playbook).toBe('暖棕金纪录片风格')
    expect((payload.metadata as Record<string, unknown>).availableAssetProviders).toEqual(providers)

    const replaced = replaceSceneRequiredAsset(draft, 0, 0, 'diagram', providers)
    expect(replaced.scenes[0].required_assets[0]).toMatchObject({
      type: 'diagram',
      tool: 'diagram_gen',
      provider: 'local-diagram',
      description: '展示开场空间环境',
    })
    const added = addSceneRequiredAsset(replaced, 0, 'image', providers)
    expect(added.scenes[0].required_assets).toHaveLength(2)
    expect(added.scenes[0].required_assets[1]).toMatchObject({ type: 'image', tool: 'image_selector', provider: 'local-image' })
    const removed = removeSceneRequiredAsset(added, 0, 1)
    expect(removed.scenes[0].required_assets).toHaveLength(1)
    expect(getAssetTypeOptions(providers).find((option) => option.type === 'image')?.available).toBe(true)
    expect(getAssetTypeOptions({}).find((option) => option.type === 'image')?.available).toBe(false)

    let mutated = updateScenePlanScene(draft, 1, { script_section_id: 'unknown-section', start_seconds: 6 })
    mutated = updateSceneRequiredAsset(mutated, 1, 0, { provider: 'wrong-provider' })
    mutated = updateSceneTextureKeywords(mutated, 1, '')
    mutated = updateSceneShotLanguage(mutated, 1, { shot_size: 'not-a-size' })
    mutated = updateScenePlanScene(mutated, 0, { type: 'talking_head' })
    const codes = validateScenePlanDraft(mutated, context).map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining([
      'scene_plan_script_section_missing',
      'scene_plan_timeline_gap',
      'scene_plan_provider_mismatch',
      'scene_plan_texture_keywords_missing',
      'scene_plan_shot_size_invalid',
      'scene_plan_character_actions_missing',
      'scene_plan_character_reference_asset_missing',
    ]))

    const uniform = createScenePlanDraft(rawScenePlan())
    uniform.scenes = uniform.scenes.map((scene, index) => ({
      ...scene,
      type: 'broll',
      shot_language: { ...scene.shot_language, shot_size: 'medium', camera_movement: 'static', lighting_key: 'natural' },
      description: 'general visual',
      texture_keywords: [],
      shot_intent: '',
      hero_moment: index === 0,
    }))
    const variationCodes = validateScenePlanDraft(uniform, context).map((issue) => issue.code)
    expect(variationCodes.some((code) => code.startsWith('scene_plan_variation:'))).toBe(true)
    expect(variationCodes).toEqual(expect.arrayContaining([
      'scene_plan_variation:scene_type_variety_insufficient',
      'scene_plan_variation:shot_size_homogeneous',
      'scene_plan_variation:movement_static_excess',
      'scene_plan_variation:lighting_variety_insufficient',
      'scene_plan_variation:hero_shot_size_repeats_neighbor',
    ]))
    const noHero = createScenePlanDraft(rawScenePlan())
    noHero.scenes = noHero.scenes.map((scene) => ({ ...scene, hero_moment: false }))
    expect(validateScenePlanDraft(noHero, context).map((issue) => issue.code)).toContain('scene_plan_variation:hero_moment_missing')
  })
})

describe('story editor assets, dependencies and versions', () => {
  it('views real asset manifest metadata, groups by scene and redacts prompt previews', () => {
    const manifest = {
      metadata: {
        totalTasks: 4,
        cachedHits: 1,
        generatedCount: 2,
        deferredAssets: [
          { scene_id: 'scene-2', type: 'video', description: '延后素材', tool: 'video_selector', provider: 'local-video', source: 'generate', reason: '预算不足' },
        ],
        samples: {
          narration: { assetId: 'asset-2', path: 'assets/narration.wav', status: 'pending' },
        },
        regeneration: {
          sceneId: 'scene-1',
          previousArtifactId: 'asset-manifest-0',
          previousArtifactRevision: 1,
          regeneratedAssetIds: ['scene-1-image-r2'],
          preservedAssetIds: ['asset-2', 'asset-3'],
          replacedAssetIds: ['asset-1'],
        },
      },
      assets: [
        {
          id: 'asset-1',
          type: 'image',
          path: 'assets/asset-1.png',
          scene_id: 'scene-1',
          source_tool: 'image_selector',
          provider: 'local-image',
          cost_usd: 1.5,
          prompt: '包含 sk-secret123456 的提示词',
          generation_summary: '新生成',
        },
        {
          id: 'asset-2',
          type: 'video',
          path: 'assets/asset-2.mp4',
          scene_id: 'scene-2',
          source_tool: 'video_selector',
          provider: 'local-video',
          cost_usd: 1,
          generation_summary: '缓存复用',
        },
        {
          id: 'asset-3',
          type: 'music',
          path: 'assets/asset-3.mp3',
          scene_id: null,
          source_tool: 'music_gen',
          provider: 'local-music',
          cost_usd: 0,
        },
      ],
    }
    const view = viewAssetManifest(manifest)
    expect(view.assets).toHaveLength(3)
    expect(view.sceneGroups.map((group) => group.sceneId)).toEqual(['scene-1', 'scene-2'])
    expect(view.unassignedAssets.map((asset) => asset.id)).toEqual(['asset-3'])
    expect(view.totalCostUsd).toBe(2.5)
    expect(view.cachedHits).toBe(1)
    expect(view.generatedCount).toBe(2)
    expect(view.totalTasks).toBe(4)
    expect(view.deferredCount).toBe(1)
    expect(view.regeneration).toMatchObject({
      sceneId: 'scene-1',
      regeneratedAssetIds: ['scene-1-image-r2'],
      preservedAssetIds: ['asset-2', 'asset-3'],
      replacedAssetIds: ['asset-1'],
    })
    expect(view.assets[0].promptPreview).not.toContain('sk-secret123456')
    expect(assetsForScene(view, 'scene-1').map((asset) => asset.id)).toEqual(['asset-1'])
    expect(deferredAssetsForScene(view, 'scene-2')).toHaveLength(1)
    expect(view.samples[0].label).toBe('旁白试听样片')
    expect(view.samples[0].assetId).toBe('asset-2')

    const withoutTotals = viewAssetManifest({ assets: manifest.assets.slice(0, 1) })
    expect(withoutTotals.totalTasks).toBeNull()
    expect(withoutTotals.cachedHits).toBeNull()
    expect(withoutTotals.totalCostUsd).toBe(1.5)
  })

  it('computes stale downstream scope, invalidation messages and approval guards', () => {
    const script1 = artifact({ id: 'script-approved-1', type: 'script', stageKey: 'script', artifactRevision: 1, relativePath: 'artifacts/script.r1.json', sha256: 's1', metadata: { approvalStatus: 'approved' } })
    const scene1 = artifact({
      id: 'scene-approved-1',
      type: 'scene_plan',
      stageKey: 'scene_plan',
      artifactRevision: 1,
      relativePath: 'artifacts/scene_plan.r1.json',
      sha256: 'p1',
      metadata: {
        approvalStatus: 'approved',
        scriptArtifactId: 'script-approved-1',
        scriptArtifactSha256: 's1',
        scriptArtifactRevision: 1,
        availableAssetProviders: providers,
      },
    })
    const assets1 = artifact({
      id: 'assets-approved-1',
      type: 'asset_manifest',
      stageKey: 'assets',
      artifactRevision: 1,
      relativePath: 'artifacts/asset_manifest.r1.json',
      sha256: 'm1',
      metadata: {
        approvalStatus: 'approved',
        scenePlanArtifactId: 'scene-approved-1',
        scenePlanArtifactSha256: 'p1',
        scenePlanArtifactRevision: 1,
        scriptArtifactId: 'script-approved-1',
        scriptArtifactSha256: 's1',
        availableAssetProviders: providers,
      },
    })
    const freshSnapshot = snapshotWith([script1, scene1, assets1], { status: 'awaiting_approval', currentStage: 'assets' }, [{ stageKey: 'assets', status: 'awaiting_approval' }])
    const freshScope = buildStoryDependencyScope(freshSnapshot)
    expect(freshScope.script).toMatchObject({ approvalStatus: 'approved', approved: true, stale: false })
    expect(freshScope.scenePlan).toMatchObject({ approvalStatus: 'approved', approved: true, stale: false })
    expect(freshScope.assets).toMatchObject({ approvalStatus: 'approved', approved: true, stale: false })
    expect(buildInvalidationScope(freshScope, { script: false, scenePlan: false }).every((item) => !item.stale)).toBe(true)
    expect(getMutationBlockReason(freshSnapshot, 'assets')).toBeNull()
    expect(getMutationBlockReason(freshSnapshot, 'script')).toBeNull()

    const script2 = artifact({ id: 'script-pending-2', type: 'script', stageKey: 'script', artifactRevision: 2, relativePath: 'artifacts/script.r2.json', sha256: 's2', metadata: { approvalStatus: 'pending' }, createdAt: '2026-12-16T00:03:00.000Z' })
    const staleSnapshot = snapshotWith([script1, script2, scene1, assets1], { status: 'awaiting_approval', currentStage: 'script' }, [{ stageKey: 'script', status: 'awaiting_approval' }])
    const staleScope = buildStoryDependencyScope(staleSnapshot)
    expect(staleScope.script.approvalStatus).toBe('pending')
    expect(staleScope.scenePlan.stale).toBe(true)
    expect(staleScope.scenePlan.staleReasons.join(' ')).toContain('尚未批准')
    expect(staleScope.assets.stale).toBe(true)
    expect(getStageApproveBlockReason(staleSnapshot, 'scene_plan', staleScope)).toContain('不能重复审批')
    expect(getStageApproveBlockReason(staleSnapshot, 'script', staleScope)).toBeNull()
    const dirtyItems = buildInvalidationScope(staleScope, { script: true, scenePlan: false })
    expect(dirtyItems.find((item) => item.stage === 'script')?.messages.join(' ')).toContain('现有剧本批准失效')
    expect(dirtyItems.find((item) => item.stage === 'scene_plan')?.stale).toBe(true)

    const pendingScript = artifact({ id: 'script-pending-3', artifactRevision: 2, relativePath: 'artifacts/script.r2.json', sha256: 's3', metadata: { approvalStatus: 'pending' } })
    const draftSnapshot = snapshotWith([pendingScript, scene1], { status: 'draft', currentStage: null }, [{ stageKey: 'script', status: 'succeeded' }])
    expect(getStageApproveBlockReason(draftSnapshot, 'script')).toContain('不允许审批')
    const archivedSnapshot = snapshotWith([script1], { archivedAt: '2026-12-16T01:00:00.000Z' })
    expect(getMutationBlockReason(archivedSnapshot, 'script')).toContain('归档')
    const runningSnapshot = snapshotWith([script1], { status: 'running' })
    expect(getMutationBlockReason(runningSnapshot, 'script')).toContain('不能修改剧本')
    expect(listStageVersions(staleSnapshot, 'script').map((item) => item.artifactRevision)).toEqual([2, 1])
  })

  it('diffs versions, builds read-only detail blocks and formats copy text', () => {
    const olderScript = rawScript()
    const newerScript = rawScript()
    newerScript.title = '虚构标题：修订后的剧本'
    newerScript.sections[0].text = '修改后的开场文案，仍然满足长度与时间要求。'
    const scriptDiff = diffScriptVersions(olderScript, newerScript)
    expect(scriptDiff.some((entry) => entry.kind === 'changed' && entry.label.includes('标题'))).toBe(true)
    expect(scriptDiff.some((entry) => entry.detail.includes('文案已修改'))).toBe(true)
    expect(diffScriptVersions(olderScript, rawScript())).toEqual([])

    const olderPlan = rawScenePlan()
    const newerPlan = rawScenePlan()
    newerPlan.scenes[0].description = '更新后的开场镜头具体描述与空间布局说明'
    newerPlan.scenes.splice(1, 1)
    const planDiff = diffScenePlanVersions(olderPlan, newerPlan)
    expect(planDiff.some((entry) => entry.kind === 'removed')).toBe(true)
    expect(planDiff.some((entry) => entry.kind === 'changed' && entry.label.includes('scene-1'))).toBe(true)
    expect(diffScenePlanVersions(olderPlan, rawScenePlan())).toEqual([])

    const olderAssets = { assets: [{ id: 'a1', path: 'assets/a1.png', cost_usd: 1 }] }
    const newerAssets = { assets: [{ id: 'a1', path: 'assets/a1.png', cost_usd: 2 }, { id: 'a2', path: 'assets/a2.png', cost_usd: 1 }] }
    const assetDiff = diffAssetManifests(olderAssets, newerAssets)
    expect(assetDiff.some((entry) => entry.kind === 'added' && entry.label.includes('a2'))).toBe(true)
    expect(assetDiff.some((entry) => entry.kind === 'changed' && entry.label.includes('a1'))).toBe(true)

    const blocks = buildVersionDetail('script', olderScript)
    expect(blocks[0].title).toContain('剧本')
    expect(blocks.some((block) => block.lines.some((line) => line.includes('每一条本地流水线')))).toBe(true)
    const versionArtifact = artifact({ id: 'script-r1', relativePath: 'artifacts/script.r1.json' })
    const copyText = formatVersionCopyText('script', versionArtifact, blocks)
    expect(copyText).toContain('剧本 版本 r1（待审批）')
    expect(copyText).toContain('artifacts/script.r1.json')
    expect(copyText).toContain('【剧本概览】')

    const planBlocks = buildVersionDetail('scene_plan', olderPlan)
    expect(planBlocks.some((block) => block.title.includes('scene-1'))).toBe(true)
    const assetBlocks = buildVersionDetail('assets', {
      assets: [{ id: 'a1', scene_id: 'scene-1', type: 'image', path: 'assets/a1.png', cost_usd: 1 }],
      deferred: [{ scene_id: 'scene-2', type: 'video', reason: '延后原因' }],
    })
    expect(assetBlocks.length).toBeGreaterThan(0)
  })

  it('maps T29 Host errors into actionable Chinese messages', () => {
    const stale = describeOpenMontageError(new HostError('剧本输入已变化', 409, 'SCRIPT_STALE'))
    expect(stale.title).toContain('剧本')
    expect(stale.message).not.toContain('sk-')
    expect(stale.requiresRefresh).toBe(true)
    const missing = describeOpenMontageError(new HostError('artifact 不存在', 404, 'ASSET_ARTIFACT_NOT_FOUND'))
    expect(missing.title).toContain('素材')
    const blocked = describeOpenMontageError(new HostError('阶段正在运行', 409, 'SCENE_PLAN_BLOCKED'))
    expect(blocked.title.length).toBeGreaterThan(0)
  })
})
