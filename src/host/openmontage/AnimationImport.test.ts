import { describe, expect, it } from 'vitest'
import type { OpenMontageAnimationExtraction } from '../../shared/openmontage/animation'
import {
  AnimationError,
  buildAnimationImport,
  computeAnimationSourceHash,
  detectAnimationPipelineFromManifest,
  listAnimationPipelines,
  parseAnimationManifest,
  type AnimationManifestInput,
} from './AnimationImport'
import { validateAnimationArtifacts, validateCharacterQaReportShape } from './AnimationQA'

const MANIFEST_HASH = 'a'.repeat(64)

function animationManifest(): AnimationManifestInput {
  const manifest = {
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
  return { name: 'animation', version: '2.0', manifestHash: MANIFEST_HASH, manifest }
}

function characterManifest(): AnimationManifestInput {
  const manifest = {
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
      { name: 'assets', required_tools: ['character_rig_renderer'], optional_tools: [] },
      { name: 'edit', required_tools: [], optional_tools: [] },
      { name: 'compose', required_tools: ['video_compose', 'character_animation_reviewer'], optional_tools: [] },
      { name: 'publish', required_tools: [], optional_tools: [] },
    ],
  }
  return { name: 'character-animation', version: '0.1', manifestHash: MANIFEST_HASH, manifest }
}

function animationScenes() {
  return [
    {
      id: 'shot-01',
      title: '开场图形',
      description: '标题卡片随镜头推近出现',
      startSec: 0,
      endSec: 1.5,
      camera: { move: 'zoom_in', intensity: 1.2 },
      narrationText: '开场旁白',
    },
    {
      id: 'shot-02',
      title: '收尾图形',
      description: '横向平移展示要点',
      startSec: 1.5,
      endSec: 3,
      camera: 'pan_right',
    },
  ]
}

function characterScenes() {
  return [
    {
      id: 'shot-01',
      title: '小鼠登场',
      description: '小鼠挥手登场',
      startSec: 0,
      endSec: 1.5,
      camera: { move: 'static', intensity: 1 },
      narrationText: '你好',
      actions: [
        { characterId: 'hero', action: 'wave', emotion: 'happy', atSec: 0.2, durationSec: 1 },
        { characterId: 'buddy', action: 'jump', pose: 'surprised', emotion: 'surprised', atSec: 0.5, durationSec: 0.8 },
      ],
    },
    {
      id: 'shot-02',
      title: '合影',
      description: '两个角色并排站立',
      startSec: 1.5,
      endSec: 3,
      camera: { move: 'tilt_up', intensity: 0.8 },
    },
  ]
}

function charactersInput(referenceAssetId?: string) {
  return [
    {
      id: 'Hero',
      role: '主角',
      bodyType: 'mouse',
      displayName: '小鼠主角',
      palette: ['#f2a65a', '#8c4a2f', '#ffe8c2', '#2f2a26'],
      requiredEmotions: ['happy', 'surprised'],
      requiredActions: ['wave', 'jump'],
      ...(referenceAssetId ? { referenceAssetId } : {}),
    },
    {
      id: 'buddy',
      role: '伙伴',
      bodyType: 'bird',
      displayName: '小鸟伙伴',
      requiredActions: ['fly'],
    },
  ]
}

function expectAnimationError(fn: () => unknown, code: AnimationError['code'], pattern?: RegExp): AnimationError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(AnimationError)
    const error = cause as AnimationError
    expect(error.code).toBe(code)
    if (pattern) expect(error.message).toMatch(pattern)
    return error
  }
  throw new Error(`expected AnimationError ${code}`)
}

describe('AnimationImport manifest detection and validation', () => {
  it('dynamically detects animation vs character-animation from manifest stages/tools/skills', () => {
    expect(listAnimationPipelines()).toEqual(['animation', 'character-animation'])
    expect(detectAnimationPipelineFromManifest(animationManifest().manifest)).toBe('animation')
    expect(detectAnimationPipelineFromManifest(characterManifest().manifest)).toBe('character-animation')
    const skillsOnly = {
      stages: [{ name: 'script' }, { name: 'scene_plan' }, { name: 'compose', required_tools: ['video_compose'] }],
      required_skills: ['pipelines/character-animation/character-design-director'],
    }
    expect(detectAnimationPipelineFromManifest(skillsOnly)).toBe('character-animation')
    expectAnimationError(
      () => detectAnimationPipelineFromManifest({ stages: [{ name: 'research' }], required_skills: [] }),
      'ANIMATION_MANIFEST_INVALID',
    )
  })

  it('rejects forged or mismatched manifests and invalid hashes/versions', () => {
    expectAnimationError(
      () => parseAnimationManifest('screen-demo', animationManifest()),
      'ANIMATION_MANIFEST_INVALID',
      /仅支持 animation 与 character-animation/,
    )
    expectAnimationError(
      () => parseAnimationManifest('animation', characterManifest()),
      'ANIMATION_MANIFEST_INVALID',
      /manifest 名称/,
    )
    expectAnimationError(
      () => parseAnimationManifest('animation', { ...animationManifest(), name: 'other' }),
      'ANIMATION_MANIFEST_INVALID',
      /名称/,
    )
    expectAnimationError(
      () => parseAnimationManifest('animation', { ...animationManifest(), version: '  ' }),
      'ANIMATION_MANIFEST_INVALID',
      /版本号/,
    )
    expectAnimationError(
      () => parseAnimationManifest('animation', { ...animationManifest(), manifestHash: 'short' }),
      'ANIMATION_MANIFEST_INVALID',
      /SHA-256/,
    )
    const wrongPipeline = {
      ...animationManifest(),
      manifest: {
        ...animationManifest().manifest,
        required_skills: ['pipelines/character-animation/character-design-director'],
      },
    }
    const error = expectAnimationError(
      () => parseAnimationManifest('animation', wrongPipeline),
      'ANIMATION_MANIFEST_INVALID',
      /识别为 character-animation/,
    )
    expect(error.details).toMatchObject({ declaredPipeline: 'animation', detectedPipeline: 'character-animation' })

    const missingSkills = {
      ...animationManifest(),
      manifest: { ...animationManifest().manifest, required_skills: [] },
    }
    expectAnimationError(() => parseAnimationManifest('animation', missingSkills), 'ANIMATION_MANIFEST_INVALID', /required_skills/)

    const missingComposeTool = {
      ...animationManifest(),
      manifest: {
        ...animationManifest().manifest,
        stages: (animationManifest().manifest.stages as Array<Record<string, unknown>>).map((stage) => stage.name === 'compose' ? { ...stage, required_tools: [], optional_tools: [] } : stage),
      },
    }
    expectAnimationError(() => parseAnimationManifest('animation', missingComposeTool), 'ANIMATION_MANIFEST_INVALID', /compose 阶段/)

    const missingPlaybooks = {
      ...animationManifest(),
      manifest: { ...animationManifest().manifest, compatible_playbooks: { recommended: [], also_works: [] } },
    }
    expectAnimationError(() => parseAnimationManifest('animation', missingPlaybooks), 'ANIMATION_MANIFEST_INVALID', /compatible_playbooks/)

    const missingCharacterTool = {
      ...characterManifest(),
      manifest: {
        ...characterManifest().manifest,
        stages: (characterManifest().manifest.stages as Array<Record<string, unknown>>).map((stage) => stage.name === 'rig_plan' ? { ...stage, required_tools: ['svg_rig_builder'] } : stage),
      },
    }
    const missingToolError = expectAnimationError(
      () => parseAnimationManifest('character-animation', missingCharacterTool),
      'ANIMATION_MANIFEST_INVALID',
      /缺少角色动画工具声明/,
    )
    expect(missingToolError.details).toMatchObject({ missingTools: ['pose_library_builder'] })
  })

  it('parses manifest metadata, stages, playbooks, tools and reference input', () => {
    const parsed = parseAnimationManifest('animation', animationManifest())
    expect(parsed).toMatchObject({
      name: 'animation',
      version: '2.0',
      manifestHash: MANIFEST_HASH,
      stability: 'beta',
      detectedPipeline: 'animation',
      referenceInputSupported: true,
      analysisTools: ['video_reference_analyst'],
      assetTools: ['image_gen', 'svg_icons'],
      composeTools: ['video_compose', 'hyperframes_compose'],
    })
    expect(parsed.stages.map((stage) => stage.name)).toEqual(['research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish'])
    expect(parsed.compatiblePlaybooks).toEqual({
      recommended: ['flat-motion-graphics', 'anime-ghibli'],
      alsoWorks: ['clean-professional', 'minimalist-diagram'],
      customAllowed: false,
    })
  })
})

describe('AnimationImport bundle building', () => {
  it('builds an animation bundle with playbook resolution, camera moves, action timeline and 2D-only capabilities', () => {
    const { source, extraction } = buildAnimationImport({
      pipeline: 'animation',
      title: '动态图形样片',
      brief: '演示推近与平移镜头',
      playbook: 'anime-ghibli',
      aspectRatio: '9:16',
      fps: 24,
      manifest: animationManifest(),
      scenes: animationScenes(),
    })
    expect(source.type).toBe('animation')
    expect(source.id).toMatch(/^animation:animation:[a-f0-9]{12}$/)
    expect(source.assets).toEqual([])
    expect(extraction.playbook).toBe('anime-ghibli')
    expect(extraction.playbookSource).toBe('recommended')
    expect(extraction.characters).toEqual([])
    expect(extraction.scenes).toHaveLength(2)
    expect(extraction.scenes[0]).toMatchObject({
      id: 'shot-01',
      order: 1,
      startSec: 0,
      endSec: 1.5,
      dimension: '2d',
      camera: { move: 'zoom_in', intensity: 1.2 },
      narrationText: '开场旁白',
    })
    expect(extraction.scenes[0].actions).toEqual([{
      atSec: 0,
      durationSec: 1.5,
      characterId: 'graphic-primary',
      action: 'motion',
      pose: 'primary',
      emotion: 'neutral',
    }])
    expect(extraction.scenes[1].camera).toEqual({ move: 'pan_right', intensity: 1 })
    expect(extraction.estimatedDurationSec).toBe(3)
    expect(extraction.capabilities).toMatchObject({
      runtime: 'local-vector-2d',
      output: { width: 720, height: 1280, fps: 24, aspectRatio: '9:16' },
      twoD: { supported: true, renderer: 'local-2d-vector' },
      threeD: { supported: false, declaredTools: [], availableTools: [], scenesRequested: 0 },
    })
    expect(extraction.artifacts.characterDesign).toBeNull()
    expect(extraction.artifacts.rigPlan).toBeNull()
    expect(extraction.artifacts.poseLibrary).toBeNull()
    expect(extraction.artifacts.actionTimeline.scenes).toHaveLength(2)
    expect(extraction.artifacts.actionTimeline.scenes[0].effects).toEqual(['camera_zoom_in'])
    expect(validateAnimationArtifacts(extraction)).toEqual([])
    expect(computeAnimationSourceHash(extraction)).toMatch(/^[a-f0-9]{64}$/)

    const defaulted = buildAnimationImport({
      pipeline: 'animation',
      manifest: animationManifest(),
      scenes: animationScenes(),
    }).extraction
    expect(defaulted.playbook).toBe('flat-motion-graphics')
    expect(defaulted.playbookSource).toBe('default')
    expect(defaulted.capabilities.output).toEqual({ width: 1280, height: 720, fps: 24, aspectRatio: '16:9' })
    expect(defaulted.projectTitle).toBe('动态图形动画')

    const alsoWorks = buildAnimationImport({
      pipeline: 'animation',
      playbook: 'clean-professional',
      manifest: animationManifest(),
      scenes: animationScenes(),
    }).extraction
    expect(alsoWorks.playbookSource).toBe('also_works')

    const rejectedCustom = expectAnimationError(
      () => buildAnimationImport({
        pipeline: 'animation',
        playbook: 'my-custom-style',
        manifest: animationManifest(),
        scenes: animationScenes(),
      }),
      'ANIMATION_INVALID',
      /不在 manifest 兼容列表/,
    )
    expect(rejectedCustom.details).toMatchObject({ allowedPlaybooks: ['flat-motion-graphics', 'anime-ghibli', 'clean-professional', 'minimalist-diagram'] })
  })

  it('builds a character bundle with character spec, reference image asset, rig, poses and action resolution', () => {
    const refSha = 'c'.repeat(64)
    const { source, extraction } = buildAnimationImport(
      {
        pipeline: 'character-animation',
        title: '角色动画样片',
        manifest: characterManifest(),
        scenes: characterScenes(),
        characters: charactersInput('asset-ref-1'),
      },
      {
        lookupAsset: (id) => id === 'asset-ref-1'
          ? {
              id,
              name: 'hero-ref.png',
              kind: 'file',
              mimeType: 'image/png',
              contentSha256: refSha,
              sizeBytes: 2048,
              deleted: false,
              readable: true,
            }
          : null,
      },
    )
    expect(source.type).toBe('animation')
    expect(source.assets).toEqual([{
      ref: 'character:hero:reference',
      assetId: 'asset-ref-1',
      kind: 'image',
      name: 'hero-ref.png',
      mimeType: 'image/png',
      sha256: refSha,
      sizeBytes: 2048,
      licenseStatus: 'not_declared',
      attribution: 'character reference',
    }])
    expect(extraction.playbook).toBe('flat-motion-graphics')
    expect(extraction.characters).toHaveLength(2)
    expect(extraction.characters[0]).toMatchObject({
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
        sha256: refSha,
        sizeBytes: 2048,
      },
    })
    expect(extraction.characters[1].reference).toMatchObject({ state: 'none', assetId: null })
    expect(extraction.characters[1].palette).toHaveLength(4)
    expect(extraction.scenes[0].actions).toEqual([
      { atSec: 0.2, durationSec: 1, characterId: 'hero', action: 'wave', pose: 'wave', emotion: 'happy' },
      { atSec: 0.5, durationSec: 0.8, characterId: 'buddy', action: 'jump', pose: 'surprised', emotion: 'surprised' },
    ])
    expect(extraction.scenes[1].actions).toEqual([
      { atSec: 0, durationSec: 1.5, characterId: 'hero', action: 'idle', pose: 'idle', emotion: 'neutral' },
      { atSec: 0, durationSec: 1.5, characterId: 'buddy', action: 'idle', pose: 'idle', emotion: 'neutral' },
    ])
    expect(extraction.artifacts.characterDesign?.characters.map((character) => character.id)).toEqual(['hero', 'buddy'])
    expect(extraction.artifacts.characterDesign?.characters[0].reference_ref).toBe('character:hero:reference')
    expect(extraction.artifacts.rigPlan?.characters[0].parts.map((part) => part.id)).toContain('tail')
    expect(extraction.artifacts.rigPlan?.characters[1].parts.map((part) => part.id)).toContain('wing')
    expect(Object.keys(extraction.artifacts.poseLibrary?.characters[0].poses ?? {})).toEqual(expect.arrayContaining(['idle', 'wave', 'jump']))
    expect(validateAnimationArtifacts(extraction)).toEqual([])
  })

  it('rejects invalid characters, references, scenes, cameras, actions and 3D requests', () => {
    const base = {
      pipeline: 'character-animation',
      manifest: characterManifest(),
      scenes: characterScenes(),
      characters: charactersInput(),
    }
    expectAnimationError(
      () => buildAnimationImport({ pipeline: 'animation', manifest: animationManifest(), characters: charactersInput(), scenes: animationScenes() }),
      'ANIMATION_INVALID',
      /不接受角色 spec/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: [] }),
      'ANIMATION_INVALID',
      /至少需要 1 个角色/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: Array.from({ length: 5 }, (_, index) => ({ ...charactersInput()[0], id: `char-${index}` })) }),
      'ANIMATION_INVALID',
      /最多支持 4 个角色/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: [charactersInput()[0], charactersInput()[0]] }),
      'ANIMATION_INVALID',
      /角色 id/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: [{ ...charactersInput()[0], id: 'Bad Id' }] }),
      'ANIMATION_INVALID',
      /只能包含小写字母/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: [{ ...charactersInput()[0], palette: ['#fff'] }] }),
      'ANIMATION_INVALID',
      /#RRGGBB/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: [{ ...charactersInput()[0], palette: ['#ffffff', '#000000', '#111111', '#222222', '#333333', '#444444', '#555555'] }] }),
      'ANIMATION_INVALID',
      /最多 6 种颜色/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, characters: charactersInput('missing-ref') }, { lookupAsset: () => null }),
      'ANIMATION_ASSET_INVALID',
      /不存在、已删除或不可读/,
    )
    expectAnimationError(
      () => buildAnimationImport(
        { ...base, characters: charactersInput('asset-doc') },
        {
          lookupAsset: (id) => ({
            id,
            name: 'notes.pdf',
            kind: 'file',
            mimeType: 'application/pdf',
            contentSha256: 'd'.repeat(64),
            sizeBytes: 100,
            deleted: false,
            readable: true,
          }),
        },
      ),
      'ANIMATION_ASSET_INVALID',
      /PNG\/JPEG\/WebP\/GIF/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [] }),
      'ANIMATION_INVALID',
      /至少需要 1 个动画镜头/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: Array.from({ length: 9 }, (_, index) => ({ ...animationScenes()[0], id: `shot-${index + 1}`, startSec: index, endSec: index + 1 })) }),
      'ANIMATION_INVALID',
      /最多支持 8 个动画镜头/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [{ ...characterScenes()[0], camera: 'spin_wildly' }] }),
      'ANIMATION_INVALID',
      /相机动作/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [{ ...characterScenes()[0], actions: [{ characterId: 'ghost', action: 'wave' }] }] }),
      'ANIMATION_INVALID',
      /未定义角色/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [{ ...characterScenes()[0], actions: [{ characterId: 'hero', action: 'wave', atSec: 1.2, durationSec: 1 }] }] }),
      'ANIMATION_INVALID',
      /超出镜头范围/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [{ ...characterScenes()[0], startSec: 0, endSec: 0.2 }] }),
      'ANIMATION_INVALID',
      /至少 0.5 秒/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [characterScenes()[0], { ...characterScenes()[1], startSec: 1, endSec: 2 }] }),
      'ANIMATION_INVALID',
      /时间重叠/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, scenes: [{ ...animationScenes()[0], dimension: '3d' }], characters: undefined, pipeline: 'animation', manifest: animationManifest() }),
      'ANIMATION_3D_UNSUPPORTED',
      /本地仅支持 2D/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, aspectRatio: '1:1' }),
      'ANIMATION_INVALID',
      /aspectRatio/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, fps: 10 }),
      'ANIMATION_INVALID',
      /12–30/,
    )
    expectAnimationError(
      () => buildAnimationImport({ ...base, fps: 12.5 }),
      'ANIMATION_INVALID',
      /整数/,
    )
    expectAnimationError(
      () => buildAnimationImport({
        pipeline: 'animation',
        manifest: animationManifest(),
        scenes: [{ ...animationScenes()[0], actions: [{ characterId: 'hero', action: 'wave' }] }],
      }),
      'ANIMATION_INVALID',
      /不接受角色动作/,
    )
  })

  it('declares manifest 3D tools as unavailable without faking 3D output, and redacts sensitive text', () => {
    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const email = 'alice' + '@example.com'
    const manifest = characterManifest()
    manifest.manifest = {
      ...manifest.manifest,
      stages: (manifest.manifest.stages as Array<Record<string, unknown>>).map((stage) => stage.name === 'assets' ? { ...stage, optional_tools: ['meshy_3d', 'threejs_world'] } : stage),
    }
    const { extraction } = buildAnimationImport({
      pipeline: 'character-animation',
      title: `角色 ${secret}`,
      brief: `联系 ${email}`,
      manifest,
      scenes: [{
        ...characterScenes()[0],
        title: `标题 ${secret}`,
        description: `描述 ${email}`,
        actions: [{ characterId: 'hero', action: `wave ${secret}`, emotion: 'happy' }],
      }],
      characters: charactersInput(),
    })
    expect(extraction.projectTitle).not.toContain(secret)
    expect(extraction.brief).not.toContain(email)
    expect(extraction.scenes[0].title).not.toContain(secret)
    expect(extraction.scenes[0].description).not.toContain(email)
    expect(extraction.scenes[0].actions[0].action).not.toContain(secret)
    expect(extraction.capabilities.threeD).toMatchObject({
      supported: false,
      declaredTools: ['meshy_3d', 'threejs_world'],
      availableTools: [],
      scenesRequested: 0,
    })
    expect(extraction.capabilities.threeD.note).toContain('2D')
    expect(extraction.warnings.some((warning) => warning.includes('3D 工具'))).toBe(true)
    expect(extraction.warnings.some((warning) => warning.includes('敏感文本'))).toBe(true)

    const error = expectAnimationError(
      () => buildAnimationImport({
        pipeline: 'character-animation',
        manifest,
        scenes: [{ ...characterScenes()[0], dimension: '3d' }],
        characters: charactersInput(),
      }),
      'ANIMATION_3D_UNSUPPORTED',
      /3D/,
    )
    expect(error.details).toMatchObject({
      declared3DTools: ['meshy_3d', 'threejs_world'],
      available3DTools: [],
      supportedDimensions: ['2d'],
    })
  })
})

describe('AnimationQA schema validators', () => {
  it('validates artifacts, detects missing rig/pose fields and validates character_qa_report shape', () => {
    const { extraction } = buildAnimationImport({
      pipeline: 'character-animation',
      manifest: characterManifest(),
      scenes: characterScenes(),
      characters: charactersInput(),
    })
    expect(validateAnimationArtifacts(extraction)).toEqual([])

    const bad = JSON.parse(JSON.stringify(extraction)) as OpenMontageAnimationExtraction
    bad.artifacts.characterDesign = { version: '1.0', style: { visual_style: 'x', palette: [], line_style: 'ink-outline' }, characters: [] }
    bad.artifacts.rigPlan = { version: '1.0', characters: [{ character_id: 'hero', rig_type: 'svg_rig', parts: [{ id: 'x', kind: 'body', layer: 1.5 }], joints: { root: { pivot: [1] as unknown as [number, number] } }, layers: [], views: ['front'], required_poses: ['idle'], required_actions: [], risks: [] }] }
    bad.artifacts.poseLibrary = { version: '1.0', characters: [{ character_id: 'hero', poses: {}, mouth_shapes: {}, action_cycles: {} }] }
    bad.artifacts.actionTimeline = { version: '1.0', fps: 24, scenes: [], metadata: { pipeline: 'character-animation', source: 'test' } }
    const issues = validateAnimationArtifacts(bad)
    expect(issues.some((issue) => issue.includes('character_design.characters'))).toBe(true)
    expect(issues.some((issue) => issue.includes('layer 必须是整数'))).toBe(true)
    expect(issues.some((issue) => issue.includes('pivot 必须是两个数字'))).toBe(true)
    expect(issues.some((issue) => issue.includes('poses 必须是非空对象'))).toBe(true)
    expect(issues.some((issue) => issue.includes('action_timeline.scenes'))).toBe(true)

    expect(validateCharacterQaReportShape({
      version: '1.0',
      status: 'pass',
      preview_path: 'renders/animation/preview.html',
      issues: [],
      recommended_action: 'present_to_user',
      metadata: { source: 'animation_local_qa' },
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
    })).toEqual([])
    expect(validateCharacterQaReportShape({ version: '1.0', status: 'pass', checks: { motion_detected: 'yes' } }))
      .toEqual(expect.arrayContaining(['character_qa_report.checks.motion_detected 必须是布尔值']))
  })

  it('reads real upstream tools_available declarations including sub_stages', () => {
    const manifest = {
      name: 'character-animation',
      version: '0.1',
      description: 'real upstream shape',
      category: 'animation',
      stability: 'beta',
      required_skills: ['pipelines/character-animation/character-design-director'],
      compatible_playbooks: { recommended: ['flat-motion-graphics'], also_works: ['clean-professional'], custom_allowed: true },
      stages: [
        { name: 'proposal', tools_available: [], sub_stages: [{ name: 'sample', tools_available: ['character_spec_generator', 'svg_rig_builder', 'pose_library_builder', 'action_timeline_compiler', 'character_rig_renderer', 'character_animation_reviewer', 'video_compose'] }] },
        { name: 'character_design', tools_available: ['character_spec_generator', 'image_selector'] },
        { name: 'rig_plan', tools_available: ['svg_rig_builder', 'pose_library_builder'] },
        { name: 'scene_plan', tools_available: [] },
        { name: 'assets', tools_available: ['character_rig_renderer', 'meshy_3d'] },
        { name: 'edit', tools_available: ['action_timeline_compiler'] },
        { name: 'compose', tools_available: ['character_rig_renderer', 'character_animation_reviewer', 'video_compose', 'audio_mixer'] },
        { name: 'publish', tools_available: [] },
      ],
    }
    const input: AnimationManifestInput = { name: 'character-animation', version: '0.1', manifestHash: MANIFEST_HASH, manifest }
    expect(detectAnimationPipelineFromManifest(manifest)).toBe('character-animation')
    const parsed = parseAnimationManifest('character-animation', input)
    expect(parsed.stages.find((stage) => stage.name === 'compose')?.optionalTools).toEqual(expect.arrayContaining(['video_compose', 'character_animation_reviewer']))
    expect(parsed.stages.find((stage) => stage.name === 'proposal')?.optionalTools).toContain('character_spec_generator')
    expect(parsed.composeTools).toEqual(expect.arrayContaining(['video_compose', 'character_animation_reviewer']))
    expect(parsed.assetTools).toContain('meshy_3d')
  })
})
