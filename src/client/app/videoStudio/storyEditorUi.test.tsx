import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HostError, type OpenMontageArtifactRecord, type OpenMontageAssetsResponse, type OpenMontageProjectRecord, type OpenMontageScenePlanResponse, type OpenMontageScriptResponse, type OpenMontageSnapshot } from '../hostClient'
import { describeOpenMontageError } from './projectReviewModel'
import { StoryEditorView, type StoryEditorViewProps } from './StoryEditorPanel'
import {
  buildInvalidationScope,
  buildStoryDependencyScope,
  createScenePlanDraft,
  createScriptDraft,
  viewAssetManifest,
} from './storyEditorModel'

const noop = () => {}

const providers = {
  image_selector: 'local-image',
  diagram_gen: 'local-diagram',
  video_selector: 'local-video',
  render_runtime: 'local-render',
}

function project(overrides: Partial<OpenMontageProjectRecord> = {}): OpenMontageProjectRecord {
  return {
    id: 'proj-story-ui-1',
    title: '虚构剧本编辑器项目',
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
    ...overrides,
  }
}

function artifact(overrides: Partial<OpenMontageArtifactRecord> = {}): OpenMontageArtifactRecord {
  return {
    id: 'script-art-1',
    projectId: 'proj-story-ui-1',
    stageKey: 'script',
    type: 'script',
    artifactRevision: 1,
    relativePath: 'artifacts/script.r1.json',
    sha256: 'a'.repeat(64),
    mime: 'application/json',
    sizeBytes: 100,
    metadata: { approvalStatus: 'pending' },
    assetId: null,
    createdAt: '2026-12-16T00:04:00.000Z',
    ...overrides,
  }
}

function snapshot(overrides: Partial<OpenMontageSnapshot> = {}): OpenMontageSnapshot {
  return {
    project: project(),
    revision: 5,
    stages: [
      {
        projectId: 'proj-story-ui-1',
        stageKey: 'script',
        stageRevision: 1,
        status: 'awaiting_approval',
        taskId: null,
        checkpointRef: null,
        checkpointHash: null,
        attempt: 1,
        errorCode: null,
        updatedAt: '2026-12-16T00:04:00.000Z',
      },
    ],
    artifacts: [
      artifact(),
      artifact({
        id: 'scene-art-1',
        type: 'scene_plan',
        stageKey: 'scene_plan',
        relativePath: 'artifacts/scene_plan.r1.json',
        sha256: 'b'.repeat(64),
        metadata: { approvalStatus: 'pending', scriptArtifactId: 'script-art-1', scriptArtifactSha256: 'a'.repeat(64), scriptArtifactRevision: 1, availableAssetProviders: providers },
      }),
      artifact({
        id: 'assets-art-1',
        type: 'asset_manifest',
        stageKey: 'assets',
        artifactRevision: 1,
        relativePath: 'artifacts/asset_manifest.r1.json',
        sha256: 'c'.repeat(64),
        metadata: { approvalStatus: 'pending', scenePlanArtifactId: 'scene-art-1', scenePlanArtifactSha256: 'b'.repeat(64), scenePlanArtifactRevision: 1, availableAssetProviders: providers },
      }),
    ],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 3,
    paidCalls: false,
    ...overrides,
  }
}

function rawScript() {
  return {
    version: '1.0',
    title: '虚构测试剧本',
    total_duration_seconds: 30,
    voice_performance: {
      performance_intent: '清晰说明虚构主题',
      pacing_profile: 'conversational',
      energy_curve: '平稳',
      pause_policy: '段间停顿',
      sample_section_id: 'hook-1',
    },
    sections: [
      {
        id: 'hook-1',
        label: '钩子',
        text: '每一条本地流水线都需要可追溯的起点。',
        start_seconds: 0,
        end_seconds: 15,
        speaker_directions: '面向镜头自然讲述',
        source_ref: 'https://example.org/data-1',
        delivery_cues: { pace: 'conversational', energy: 'medium', emphasis_words: ['本地'] },
        enhancement_cues: [{ type: 'overlay', description: '叠加关键词字幕', timestamp_seconds: 1 }],
        pronunciation_guides: [{ word: 'API', phonetic: 'A-P-I' }],
      },
      {
        id: 'landing-2',
        label: '收尾',
        text: '最后回顾核心结论并交付行动建议。',
        start_seconds: 15,
        end_seconds: 30,
        speaker_directions: '语气平稳收束',
        source_ref: '',
        delivery_cues: { pace: 'conversational', delivery_note: '放慢语速' },
        enhancement_cues: [{ type: 'animation', description: '收尾动效', timestamp_seconds: 16 }],
        pronunciation_guides: [],
      },
    ],
    metadata: { targetDurationSeconds: 30, approvalStatus: 'pending' },
  }
}

function rawScenePlan() {
  const scene = (id: string, type: string, start: number, end: number, assetType: string, tool: string, provider: string) => ({
    id,
    type,
    description: `虚构镜头 ${id} 展示具体画面细节与构图`,
    start_seconds: start,
    end_seconds: end,
    script_section_id: 'hook-1',
    framing: '主体居中偏左',
    movement: '平稳推进',
    transition_in: '淡入',
    transition_out: '淡出',
    overlay_notes: '叠加简短标题',
    shot_language: {
      shot_size: 'medium',
      camera_movement: 'dolly_in',
      lens_mm: 35,
      lighting_key: 'natural',
      depth_of_field: 'shallow',
      color_temperature: 'warm',
    },
    shot_intent: '让观众理解当前信息',
    narrative_role: 'establish_context',
    information_role: '展示背景',
    hero_moment: id === 'scene-2',
    texture_keywords: ['纸张质感'],
    character_actions: [],
    required_assets: [{ type: assetType, description: `描述 ${id} 素材`, source: 'generate', tool, provider }],
  })
  return {
    version: '1.0',
    style_playbook: '暖棕金风格',
    scenes: [
      scene('scene-1', 'broll', 0, 15, 'image', 'image_selector', 'local-image'),
      scene('scene-2', 'diagram', 15, 30, 'diagram', 'diagram_gen', 'local-diagram'),
    ],
    metadata: { targetDurationSeconds: 30, availableAssetProviders: providers },
  }
}

function rawManifest() {
  return {
    metadata: {
      totalTasks: 4,
      cachedHits: 1,
      generatedCount: 1,
      deferredAssets: [
        { scene_id: 'scene-2', type: 'video', description: '延后显示的视频', tool: 'video_selector', provider: 'local-video', source: 'generate', reason: '预算不足' },
      ],
      samples: { narration: { assetId: 'asset-1', path: 'assets/narration.wav', status: 'pending' } },
      regeneration: {
        sceneId: 'scene-1',
        previousArtifactId: 'assets-art-0',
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
        path: 'assets/assets-art/scene-1.webp',
        scene_id: 'scene-1',
        source_tool: 'image_selector',
        provider: 'local-image',
        cost_usd: 1.25,
        prompt: '脱敏提示词预览',
        generation_summary: '新生成',
      },
      {
        id: 'asset-2',
        type: 'diagram',
        path: 'assets/assets-art/scene-2.png',
        scene_id: 'scene-2',
        source_tool: 'diagram_gen',
        provider: 'local-diagram',
        cost_usd: 0.5,
        generation_summary: '缓存复用',
      },
    ],
  }
}

function baseProps(overrides: Partial<StoryEditorViewProps> = {}): StoryEditorViewProps {
  const baseSnapshot = snapshot()
  const dependencyScope = buildStoryDependencyScope(baseSnapshot)
  const scriptRaw = rawScript()
  const sceneRaw = rawScenePlan()
  const manifestRaw = rawManifest()
  return {
    snapshot: baseSnapshot,
    tab: 'script',
    onTabChange: noop,
    loading: false,
    loadError: null,
    onReload: noop,
    dependencyScope,
    invalidationItems: buildInvalidationScope(dependencyScope, { script: false, scenePlan: false }),
    notice: null,
    externalNotice: null,
    actionError: null,
    onRefreshProject: noop,
    onToast: noop,
    busy: null,
    scriptResponse: {
      artifact: artifact(),
      artifactId: 'script-art-1',
      script: scriptRaw,
      scriptRevision: 1,
      artifactHash: 'a'.repeat(64),
      approvalStatus: 'pending',
      targetDurationSeconds: 30,
    } satisfies OpenMontageScriptResponse,
    scriptDraft: createScriptDraft(scriptRaw),
    scriptDirty: false,
    scriptIssues: [],
    scriptTargetDuration: 30,
    researchContext: {
      authorizedUrls: ['https://example.org/data-1', 'https://example.org/source-a'],
      dataPointUrls: ['https://example.org/data-1'],
      loaded: true,
    },
    generateScriptReason: null,
    saveScriptReason: null,
    approveScriptReason: null,
    rejectScriptReason: null,
    onGenerateScript: noop,
    onSaveScript: noop,
    onResetScript: noop,
    onScriptChange: noop,
    onApplyPronunciationGuides: noop,
    scenePlanResponse: {
      artifact: artifact({ id: 'scene-art-1', type: 'scene_plan', stageKey: 'scene_plan', relativePath: 'artifacts/scene_plan.r1.json', sha256: 'b'.repeat(64) }),
      artifactId: 'scene-art-1',
      scenePlan: sceneRaw,
      scenePlanRevision: 1,
      artifactHash: 'b'.repeat(64),
      approvalStatus: 'pending',
      targetDurationSeconds: 30,
    } satisfies OpenMontageScenePlanResponse,
    scenePlanDraft: createScenePlanDraft(sceneRaw),
    scenePlanDirty: false,
    scenePlanIssues: [],
    scenePlanContext: {
      scriptSections: [{ id: 'hook-1', start: 0, end: 15 }, { id: 'landing-2', start: 15, end: 30 }],
      scriptTotalSeconds: 30,
      targetDurationSeconds: 30,
      availableAssetProviders: providers,
      characterReferences: [],
    },
    availableAssetProviders: providers,
    manifest: viewAssetManifest(manifestRaw),
    generateScenePlanReason: null,
    saveScenePlanReason: null,
    approveScenePlanReason: null,
    rejectScenePlanReason: null,
    onGenerateScenePlan: noop,
    onSaveScenePlan: noop,
    onResetScenePlan: noop,
    onScenePlanChange: noop,
    regenerateBlockReason: null,
    onRegenerateScene: noop,
    assetsResponse: {
      artifact: artifact({ id: 'assets-art-1', type: 'asset_manifest', stageKey: 'assets', relativePath: 'artifacts/asset_manifest.r1.json', sha256: 'c'.repeat(64) }),
      artifactId: 'assets-art-1',
      assetManifest: manifestRaw,
      assetManifestRevision: 1,
      artifactHash: 'c'.repeat(64),
      approvalStatus: 'pending',
      assetCount: 2,
      totalCostUsd: 1.75,
      cachedHits: 1,
      generatedCount: 1,
      deferredCount: 1,
      samples: manifestRaw.metadata.samples,
    } satisfies OpenMontageAssetsResponse,
    generateAssetsReason: null,
    approveAssetsReason: null,
    rejectAssetsReason: null,
    onGenerateAssets: noop,
    stageComments: { script: '', scene_plan: '', assets: '' },
    onStageCommentChange: noop,
    onApprove: noop,
    onReject: noop,
    versionStage: 'script',
    versions: [
      artifact({ id: 'script-art-2', artifactRevision: 2, relativePath: 'artifacts/script.r2.json', sha256: 'd'.repeat(64) }),
      artifact({ id: 'script-art-1', artifactRevision: 1, relativePath: 'artifacts/script.r1.json', sha256: 'a'.repeat(64) }),
    ],
    selectedVersionId: 'script-art-1',
    versionLoading: false,
    versionError: null,
    versionView: null,
    onVersionStageChange: noop,
    onSelectVersion: noop,
    onEditLatest: noop,
    ...overrides,
  }
}

describe('StoryEditorView UI', () => {
  it('renders per-section script editor, validation issues, dirty scope and approval/disabled reasons', () => {
    const props = baseProps({
      scriptDirty: true,
      invalidationItems: buildInvalidationScope(buildStoryDependencyScope(snapshot()), { script: true, scenePlan: false }),
      scriptIssues: [
        { code: 'script_section_text_too_short', message: '段落 hook-1 旁白文本过短', severity: 'error', sectionId: 'hook-1' },
        { code: 'script_citation_context_missing', message: '研究简报引用信息不可用', severity: 'warning' },
      ],
      saveScriptReason: '段落 hook-1 旁白文本过短',
      generateScriptReason: '请先保存或撤销剧本未保存修改后再重新生成',
      externalNotice: '检测到剧本更新版本 r2，已保留你未保存的剧本修改。',
      notice: '剧本已保存为修订 r2（待审批）。',
    })
    const html = renderToStaticMarkup(<StoryEditorView {...props} />)
    expect(html).toContain('剧本与分镜编辑器')
    expect(html).toContain('逐段剧本文案')
    expect(html).toContain('虚构测试剧本')
    expect(html).toContain('段落 ID')
    expect(html).toContain('播报细节 delivery_cues')
    expect(html).toContain('视觉增强提示 enhancement_cues')
    expect(html).toContain('发音指南 pronunciation_guides')
    expect(html).toContain('自动补齐发音指南')
    expect(html).toContain('保存剧本修订')
    expect(html).toContain('段落 hook-1 旁白文本过短')
    expect(html).toContain('保存不可用：段落 hook-1 旁白文本过短')
    expect(html).toContain('生成剧本不可用：请先保存或撤销剧本未保存修改后再重新生成')
    expect(html).toContain('检测到剧本更新版本 r2')
    expect(html).toContain('批准剧本')
    expect(html).toContain('驳回剧本')
    expect(html).toContain('修订与失效范围')
    expect(html).toContain('现有剧本批准失效')
    expect(html).toContain('撤销未保存修改')
    expect(html).toContain('https://example.org/data-1')
  })

  it('renders timeline shot cards with asset replacement, per-scene assets, regeneration and disabled reasons', () => {
    const props = baseProps({
      tab: 'scene_plan',
      regenerateBlockReason: '分镜计划存在未保存修改，请先保存或撤销后再单镜头重新生成',
    })
    const html = renderToStaticMarkup(<StoryEditorView {...props} />)
    expect(html).toContain('时间轴式镜头卡片')
    expect(html).toContain('替换素材类型')
    expect(html).toContain('替换镜头 scene-1 素材 1 的类型')
    expect(html).toContain('图片 image')
    expect(html).toContain('图解 diagram')
    expect(html).toContain('供应商：local-image')
    expect(html).toContain('镜头 scene-1 素材与单镜头重新生成')
    expect(html).toContain('asset-1')
    expect(html).toContain('assets/assets-art/scene-1.webp')
    expect(html).toContain('保留无关资产 2 项')
    expect(html).toContain('单镜头重新生成')
    expect(html).toContain('单镜头重新生成不可用：分镜计划存在未保存修改，请先保存或撤销后再单镜头重新生成')
    expect(html).toContain('该镜头类型不是角色/口播镜头')
    expect(html).toContain('分镜校验')
  })

  it('renders asset manifest summary without fake progress and approval controls', () => {
    const props = baseProps({ tab: 'assets' })
    const html = renderToStaticMarkup(<StoryEditorView {...props} />)
    expect(html).toContain('素材清单与费用')
    expect(html).toContain('前往分镜卡片单镜头重新生成')
    expect(html).toContain('assets/assets-art/scene-2.png')
    expect(html).toContain('缓存命中')
    expect(html).toContain('延后素材')
    expect(html).toContain('样片记录')
    expect(html).toContain('批准素材清单')
    expect(html).not.toContain('完成 50%')
    expect(html).not.toContain('进度 100')

    const noTotals = baseProps({
      tab: 'assets',
      manifest: viewAssetManifest({ assets: rawManifest().assets }),
    })
    const noTotalsHtml = renderToStaticMarkup(<StoryEditorView {...noTotals} />)
    expect(noTotalsHtml).toContain('Host 未提供总任务数，不伪造完成百分比。')
    expect(noTotalsHtml).toContain('未提供')
  })

  it('renders read-only version history with diff and copyable summary', () => {
    const versionArtifact = artifact({ id: 'script-art-1', artifactRevision: 1, relativePath: 'artifacts/script.r1.json' })
    const props = baseProps({
      tab: 'versions',
      selectedVersionId: 'script-art-1',
      versionView: {
        artifact: versionArtifact,
        detail: [
          { title: '剧本概览', facts: [{ label: '标题', value: '虚构测试剧本' }, { label: '总时长', value: '30 秒' }], lines: [] },
          { title: '段落 hook-1 · 钩子', facts: [{ label: '时间', value: '0–15s' }], lines: ['每一条本地流水线都需要可追溯的起点。'] },
        ],
        diff: [
          { key: 'title', label: '标题', kind: 'changed', detail: '虚构旧标题 → 虚构测试剧本' },
          { key: 'sections.hook-1', label: '段落 hook-1', kind: 'changed', detail: '文案已更新' },
        ],
        diffNote: null,
        copyText: '剧本版本 r1\n产物 script-art-1\nartifacts/script.r1.json',
        isLatest: false,
      },
    })
    const html = renderToStaticMarkup(<StoryEditorView {...props} />)
    expect(html).toContain('版本历史（只读）')
    expect(html).toContain('当前最新')
    expect(html).toContain('r1')
    expect(html).toContain('r2')
    expect(html).toContain('与当前最新版本的差异')
    expect(html).toContain('虚构旧标题 → 虚构测试剧本')
    expect(html).toContain('段落 hook-1 · 钩子')
    expect(html).toContain('复制版本摘要')
    expect(html).toContain('编辑最新版本')
    expect(html).toContain('通过 Host 项目产物接口按 artifactId 读取')
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('逐段剧本文案')
  })

  it('renders copyable redacted errors, refresh actions and loading/empty states', () => {
    const error = describeOpenMontageError(new HostError('素材清单修订冲突 Bearer sk-ui-secret-123456 已过期', 409, 'REVISION_CONFLICT'), '操作失败')
    const html = renderToStaticMarkup(<StoryEditorView {...baseProps({
      actionError: error,
      loadError: describeOpenMontageError(new HostError('读取失败', 500, 'INTERNAL_ERROR'), '读取失败'),
      loading: true,
      scriptDraft: null,
      scriptResponse: null,
      scenePlanDraft: null,
      scenePlanResponse: null,
      assetsResponse: null,
    })} />)
    expect(html).toContain('复制错误')
    expect(html).toContain('刷新项目')
    expect(html).toContain('读取阶段产物失败')
    expect(html).toContain('正在读取剧本、分镜与素材阶段产物')
    expect(html).not.toContain('sk-ui-secret-123456')
    expect(html).toContain('尚未生成剧本')
    expect(html).toContain('读取中…')
  })
})
