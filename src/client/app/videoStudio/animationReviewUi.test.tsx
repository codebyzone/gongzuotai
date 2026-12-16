import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type {
  OpenMontageAnimationExtraction,
  OpenMontageAnimationImportDetail,
  OpenMontageAnimationRenderState,
  OpenMontageSnapshot,
} from '../hostClient'
import { AnimationLauncher } from './AnimationLauncher'
import { AnimationReviewContent, AnimationReviewPanel } from './AnimationReviewPanel'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)
const SHA_E = 'e'.repeat(64)

function extractionFixture(overrides: Partial<OpenMontageAnimationExtraction> = {}): OpenMontageAnimationExtraction {
  const base: OpenMontageAnimationExtraction = {
    version: '1.0',
    pipeline: 'character-animation',
    projectTitle: '角色动画测试',
    brief: '小鼠主角挥手登场',
    playbook: 'flat-motion-graphics',
    playbookSource: 'recommended',
    manifest: {
      name: 'character-animation',
      version: '0.1',
      manifestHash: SHA_A,
      description: '2D 角色动画流水线',
      category: 'animation',
      stability: 'experimental',
      requiredSkills: ['pipelines/character-animation/character-design-director'],
      compatiblePlaybooks: { recommended: ['flat-motion-graphics'], alsoWorks: ['clean-professional'], customAllowed: false },
      stages: [
        { name: 'character_design', checkpointRequired: false, requiredTools: ['character_spec_generator'], optionalTools: [], produces: [] },
        { name: 'rig_plan', checkpointRequired: false, requiredTools: ['svg_rig_builder'], optionalTools: [], produces: [] },
        { name: 'compose', checkpointRequired: true, requiredTools: ['video_compose', 'character_animation_reviewer'], optionalTools: [], produces: [] },
      ],
      tools: ['character_spec_generator', 'svg_rig_builder', 'video_compose', 'character_animation_reviewer', 'meshy_3d'],
      assetTools: ['character_spec_generator'],
      composeTools: ['video_compose', 'character_animation_reviewer'],
      referenceInputSupported: false,
      analysisTools: [],
      detectedPipeline: 'character-animation',
    },
    capabilities: {
      runtime: 'local-vector-2d',
      twoD: { supported: true, renderer: 'local-2d-vector', note: '本机软件矢量光栅化 + FFmpeg 编码。' },
      threeD: { supported: false, declaredTools: ['meshy_3d'], availableTools: [], scenesRequested: 0, note: 'manifest 声明了 3D 工具，但本机未接入 3D 渲染。' },
      browserPreviewAvailable: true,
      browserPreviewNote: '渲染时将调用本机无头浏览器打开预览页截图用于质检。',
      output: { width: 1280, height: 720, fps: 24, aspectRatio: '16:9' },
    },
    characters: [{
      id: 'hero',
      role: '主角',
      bodyType: 'mouse',
      displayName: '小鼠主角',
      style: 'local-vector-2d',
      palette: ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26'],
      requiredEmotions: ['happy', 'surprised'],
      requiredActions: ['wave', 'jump'],
      reference: {
        state: 'available',
        assetId: 'asset-ref-1',
        name: 'hero-ref.png',
        mimeType: 'image/png',
        sha256: SHA_B,
        sizeBytes: 2048,
      },
    }],
    scenes: [{
      id: 'shot-01',
      order: 1,
      title: '小鼠登场',
      description: '小鼠挥手登场',
      startSec: 0,
      endSec: 1.5,
      durationSec: 1.5,
      camera: { move: 'zoom_in', intensity: 1.2 },
      dimension: '2d',
      actions: [{ atSec: 0.2, durationSec: 1, characterId: 'hero', action: 'wave', pose: 'wave', emotion: 'happy' }],
      narrationText: '你好呀',
    }],
    artifacts: {
      characterDesign: {
        version: '1.0',
        style: { visual_style: 'flat-motion-graphics', palette: ['#f2a65a'], line_style: 'ink-outline' },
        characters: [{
          id: 'hero',
          role: '主角',
          body_type: 'mouse',
          display_name: '小鼠主角',
          style: 'local-vector-2d',
          required_emotions: ['happy'],
          required_actions: ['wave'],
          required_views: ['front'],
          reference_ref: 'character:hero:reference',
        }],
      },
      rigPlan: {
        version: '1.0',
        characters: [{
          character_id: 'hero',
          rig_type: 'svg_rig',
          parts: [{ id: 'torso', kind: 'body', layer: 2 }],
          joints: { root: { pivot: [0.5, 0.92] } },
          layers: ['torso'],
          views: ['front'],
          required_poses: ['idle'],
          required_actions: ['wave'],
          risks: [],
        }],
      },
      poseLibrary: {
        version: '1.0',
        characters: [{
          character_id: 'hero',
          poses: { idle: { description: 'idle', parts: {}, expression: 'neutral', hold_frames: 12, transition: 'ease-in-out' } },
          mouth_shapes: { neutral: 'line' },
          action_cycles: { breathe: 'idle-hold-return' },
        }],
      },
      actionTimeline: {
        version: '1.0',
        fps: 24,
        scenes: [{
          scene_id: 'shot-01',
          start_seconds: 0,
          end_seconds: 1.5,
          camera: { move: 'zoom_in', intensity: 1.2 },
          background: 'flat-motion-graphics',
          effects: ['camera_zoom_in'],
          actions: [{
            at_seconds: 0.2,
            duration_seconds: 1,
            character_id: 'hero',
            action: 'wave',
            pose: 'wave',
            emotion: 'happy',
            easing: 'ease-in-out',
            notes: 'local 2d vector timeline',
          }],
        }],
        metadata: { pipeline: 'character-animation', source: 'workbench-animation-import' },
      },
    },
    estimatedDurationSec: 1.5,
    warnings: ['manifest 声明了 3D 工具但本机未接入；本次仅使用 2D 实际能力渲染，未调用任何 3D 工具。'],
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
  return { ...base, ...overrides }
}

function renderFixture(overrides: Partial<OpenMontageAnimationRenderState> = {}): OpenMontageAnimationRenderState {
  return {
    projectId: 'video-project-1',
    pipeline: 'character-animation',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:01:00.000Z',
    planHash: SHA_C,
    shots: [{
      sceneId: 'shot-01',
      order: 1,
      title: '小鼠登场',
      status: 'succeeded',
      redoCount: 1,
      lastRedoReason: '主角配色不一致已修正',
      lastRedoAt: '2026-12-17T10:05:00.000Z',
      inputHash: 'f'.repeat(64),
      outputPath: 'renders/animation/shots/shot-01.mp4',
      sha256: SHA_E,
      durationSec: 1.5,
      attempts: [
        {
          attempt: 1,
          status: 'succeeded',
          startedAt: '2026-12-17T10:00:00.000Z',
          finishedAt: '2026-12-17T10:00:05.000Z',
          error: null,
          sha256: SHA_E,
          redoReason: null,
          variant: 'base',
        },
        {
          attempt: 2,
          status: 'succeeded',
          startedAt: '2026-12-17T10:04:00.000Z',
          finishedAt: '2026-12-17T10:05:00.000Z',
          error: null,
          sha256: SHA_E,
          redoReason: '主角配色不一致已修正',
          variant: 'redo-1',
        },
      ],
      appliedTweaks: [{ characterId: 'hero', palette: ['#f2a65a', '#8c4a2f'] }],
      appliedActionOverrides: [{ characterId: 'hero', action: 'jump' }],
    }],
    qa: {
      version: '1.0',
      status: 'pass',
      preview_path: 'renders/animation/preview.html',
      checks: {
        schema_valid: true,
        assets_exist: true,
        pivots_defined: true,
        poses_defined: true,
        actions_timed: true,
        motion_detected: true,
        browser_preview_checked: true,
        frame_samples_checked: true,
      },
      issues: [],
      recommended_action: 'present_to_user',
      metadata: {
        source: 'animation_local_qa',
        pipeline: 'character-animation',
        upstream_contract: 'schemas/artifacts/character_qa_report.schema.json',
        render_runtime: 'local-2d-vector',
        motion_ratio: 0.1234,
        sampled_frames: 3,
        duration_ok: true,
        runtime_consistent: true,
        still_image_motion: false,
        two_d_only: true,
        character_qa_applicable: true,
        browser_preview_engine: 'msedge',
        frame_paths: ['renders/animation/qa/frame-01.png', 'renders/animation/qa/frame-02.png', 'renders/animation/qa/frame-03.png'],
      },
    },
    output: {
      path: 'renders/animation/animation.mp4',
      fileName: 'character-animation-video-pro.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 512000,
      sha256: SHA_D,
      durationSeconds: 1.5,
      width: 1280,
      height: 720,
      fps: 24,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sceneCount: 1,
      characterCount: 1,
      qaStatus: 'pass',
      previewPath: 'renders/animation/preview.html',
      artifactsPath: 'renders/animation/artifacts.json',
      qaReportPath: 'renders/animation/qa-report.json',
      sourcesPath: 'renders/animation/animation.sources.json',
      createdAt: '2026-12-17T10:05:00.000Z',
    },
    warnings: ['成片由本机确定性 2D 矢量逐帧渲染 + FFmpeg 合成，音轨为静音占位；零付费、零远端调用。'],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:05:00.000Z',
    ...overrides,
  }
}

function detailFixture(overrides: Partial<OpenMontageAnimationImportDetail> = {}): OpenMontageAnimationImportDetail {
  const extraction = extractionFixture()
  return {
    projectId: 'video-project-1',
    importVersion: 1,
    retentionPolicy: 'retain_snapshot',
    snapshot: {
      id: 'snapshot-1',
      sourceType: 'animation',
      sourceId: 'animation:character-animation:bbbbbbbbbbbb',
      sourceRevision: 1,
      snapshotHash: SHA_E,
      title: '角色动画测试',
      text: { title: '角色动画测试', summary: 'summary', body: 'body', language: 'zh-CN' },
      assets: [],
      license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: '本机渲染' },
      sourceStatus: 'available',
      capturedAt: '2026-12-17T10:00:00.000Z',
      createdAt: '2026-12-17T10:00:00.000Z',
    },
    sourceReference: {
      state: 'available',
      sourceType: 'animation',
      sourceId: 'animation:character-animation:bbbbbbbbbbbb',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    },
    paidCalls: false,
    extraction,
    render: null,
    renderOptions: {
      rendererAvailable: true,
      rendererReason: null,
      twoDAvailable: true,
      threeDAvailable: false,
      threeDReason: '工作台本地仅实现 2D 矢量角色/动态图形渲染；manifest 中的 3D 工具尚未接入，3D 镜头会被明确拒绝。',
      browserPreviewAvailable: true,
      browserPreviewNote: '渲染质检时会调用本机无头浏览器打开预览页并截图。',
    },
    ...overrides,
  }
}

describe('AnimationReviewPanel', () => {
  it('renders real manifest detection, 2D/3D capability distinction, character reference, actions and gated render controls', () => {
    const html = renderToStaticMarkup(
      <AnimationReviewContent detail={detailFixture()} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('data-testid="animation-paid-badge"')
    expect(html).toContain('零付费（paidCalls: false）')
    expect(html).toContain('data-testid="animation-2d-only-badge"')
    expect(html).toContain('仅 2D 实际能力 · 3D 未接入')
    expect(html).toContain('data-testid="animation-manifest-name"')
    expect(html).toContain('character-animation · v0.1')
    expect(html).toContain('character-animation（声明 character-animation）')
    expect(html).toContain('experimental')
    expect(html).toContain('data-testid="animation-playbook"')
    expect(html).toContain('flat-motion-graphics（recommended）')
    expect(html).toContain('推荐 flat-motion-graphics；也可 clean-professional')
    expect(html).toContain('character_design → rig_plan → compose')
    expect(html).toContain('data-testid="animation-output-spec"')
    expect(html).toContain('1280×720 · 24 fps · 16:9 · 预计 1.50s')
    expect(html).toContain('data-testid="animation-capability-2d"')
    expect(html).toContain('2D：已开放')
    expect(html).toContain('data-testid="animation-capability-3d"')
    expect(html).toContain('3D：未接入（supported: false）')
    expect(html).toContain('manifest 声明 3D 工具：meshy_3d；本机可用 3D 工具：无')
    expect(html).toContain('无头浏览器预览：可用')
    expect(html).toContain('data-testid="animation-characters-table"')
    expect(html).toContain('小鼠主角')
    expect(html).toContain('mouse')
    expect(html).toContain('#f2a65a #8c4a2f #ffe8c2 #2f2a26')
    expect(html).toContain('动作：wave, jump')
    expect(html).toContain('表情：happy, surprised')
    expect(html).toContain('已关联：hero-ref.png（image/png · 2.0 KB）')
    expect(html).toContain('data-testid="animation-scenes-table"')
    expect(html).toContain('小鼠登场')
    expect(html).toContain('zoom_in')
    expect(html).toContain('强度 1.2')
    expect(html).toContain('2D')
    expect(html).toContain('旁白：你好呀')
    expect(html).toContain('hero')
    expect(html).toContain('wave / wave / happy')
    expect(html).toContain('data-testid="animation-warnings"')
    expect(html).toContain('manifest 声明了 3D 工具但本机未接入')
    expect(html).toContain('data-testid="animation-approve-checkbox"')
    expect(html).toContain('data-testid="animation-render-blocked"')
    expect(html).toContain('请先核对 manifest、风格 playbook、角色/镜头动作与 2D/3D 能力，并勾选确认后再渲染')
    expect(html).toMatch(/disabled="" data-testid="animation-render-button"/)
    expect(html).not.toContain('data-testid="animation-qa-report"')
    expect(html).not.toContain('data-testid="animation-video"')
  })

  it('explains disabled renderer, missing browser preview and failed render state', () => {
    const detail = detailFixture({
      renderOptions: {
        rendererAvailable: false,
        rendererReason: '未检测到 FFmpeg',
        twoDAvailable: false,
        threeDAvailable: false,
        threeDReason: '3D 未接入',
        browserPreviewAvailable: false,
        browserPreviewNote: '未检测到本机无头浏览器',
      },
      render: renderFixture({ status: 'failed', output: null, qa: null, error: '动画上游契约质检未通过（fix_timeline）' }),
    })
    const html = renderToStaticMarkup(
      <AnimationReviewContent detail={detail} projectId="video-project-1" onRenderChange={() => {}} />,
    )
    expect(html).toContain('未检测到 FFmpeg')
    expect(html).toContain('无头浏览器预览：不可用')
    expect(html).toContain('未检测到本机无头浏览器')
    expect(html).toContain('data-testid="animation-render-status"')
    expect(html).toContain('data-status="failed"')
    expect(html).toContain('data-testid="animation-render-error"')
    expect(html).toContain('动画上游契约质检未通过（fix_timeline）')
    expect(html).toContain('data-testid="animation-shots-table"')
    expect(html).toContain('data-testid="animation-shot-row-shot-01"')
    expect(html).toContain('主角配色不一致已修正')
    expect(html).toContain('2 次尝试')
    expect(html).not.toContain('data-testid="animation-video"')
  })

  it('renders succeeded output metadata, QA checks, shots and same-origin media/download URLs', () => {
    const html = renderToStaticMarkup(
      <AnimationReviewContent
        detail={{ ...detailFixture(), render: renderFixture() }}
        projectId="video-project-1"
        onRenderChange={() => {}}
      />,
    )
    expect(html).toContain('data-testid="animation-render-status"')
    expect(html).toContain('data-status="succeeded"')
    expect(html).toContain('已完成')
    expect(html).toContain('data-testid="animation-qa-report"')
    expect(html).toContain('QA 状态：通过 pass')
    expect(html).toContain('建议动作：可交付用户查看（present_to_user）')
    expect(html).toContain('抽帧运动比例：12.34%')
    expect(html).toContain('抽帧数：3')
    expect(html).toContain('仅 2D：是')
    expect(html).toContain('角色检查适用：是')
    for (const key of [
      'schema_valid', 'assets_exist', 'pivots_defined', 'poses_defined',
      'actions_timed', 'motion_detected', 'browser_preview_checked', 'frame_samples_checked',
    ]) {
      expect(html).toContain(`${key}: true`)
    }
    expect(html).toContain('上游 schema 有效')
    expect(html).toContain('真实抽帧检测到运动')
    expect(html).toContain('无头浏览器预览已截图验证')
    expect(html).toContain('schemas/artifacts/character_qa_report.schema.json')
    expect(html).toContain('local-2d-vector（runtime_consistent: true）')
    expect(html).toContain('msedge')
    expect(html).toContain('renders/animation/qa/frame-01.png')
    expect(html).toContain('data-testid="animation-shots-table"')
    expect(html).toContain('data-testid="animation-redo-toggle-shot-01"')
    expect(html).toContain('单镜头重做')
    expect(html).toContain('主角配色不一致已修正')
    expect(html).toContain('data-testid="animation-video"')
    expect(html).toContain('src="/api/paipiange.openmontage.animation.render.media?id=video-project-1&amp;v=dddddddddddd"')
    expect(html).toContain('data-testid="animation-download-link"')
    expect(html).toContain('href="/api/paipiange.openmontage.animation.render.media?id=video-project-1&amp;download=1&amp;v=dddddddddddd"')
    expect(html).toContain('renders/animation/animation.mp4')
    expect(html).toContain('1280×720 · 24 fps · 1.50s · h264 / aac（hasAudio: true）')
    expect(html).toContain('1 镜头 · 1 角色 · QA pass')
    expect(html).toContain('renders/animation/qa-report.json')
    expect(html).toContain('renders/animation/animation.sources.json')
    expect(html).not.toContain('data-testid="animation-render-error"')
  })

  it('renders the panel shell for animation snapshots and nothing for non-animation snapshots', () => {
    const snapshot = {
      project: {
        id: 'video-project-1',
        title: '角色动画测试',
        pipeline: 'character-animation',
        sourceType: 'animation',
      },
    } as unknown as OpenMontageSnapshot
    const animationHtml = renderToStaticMarkup(<AnimationReviewPanel snapshot={snapshot} />)
    expect(animationHtml).toContain('data-testid="animation-review"')
    expect(animationHtml).toContain('动画（animation / character-animation）')
    expect(animationHtml).toContain('2D VECTOR')
    expect(animationHtml).toContain('data-testid="animation-local-badge"')
    expect(animationHtml).toContain('本机 2D · 零付费')
    expect(animationHtml).not.toContain('data-testid="animation-manifest-name"')

    const other = {
      project: {
        id: 'video-project-2',
        title: '产品演示',
        pipeline: 'screen-demo',
        sourceType: 'screen_demo',
      },
    } as unknown as OpenMontageSnapshot
    expect(renderToStaticMarkup(<AnimationReviewPanel snapshot={other} />)).toBe('')
  })
})

describe('AnimationLauncher', () => {
  it('renders the trigger without opening the modal by default', () => {
    const html = renderToStaticMarkup(
      <AnimationLauncher onImported={() => {}} onToast={() => {}} />,
    )
    expect(html).toContain('data-testid="animation-launcher-button"')
    expect(html).toContain('动画')
    expect(html).not.toContain('data-testid="animation-launcher-modal"')
  })
})
