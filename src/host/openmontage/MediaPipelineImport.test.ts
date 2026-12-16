import { describe, expect, it } from 'vitest'
import {
  MediaPipelineError,
  buildMediaPipelineImport,
  buildMediaTemplateAvailability,
  computeMediaSourceHash,
  parseMediaManifestStages,
  parseMediaPipelineManifest,
  type BuildMediaPipelineImportInput,
  type ResolvedMediaMaterialInput,
} from './MediaPipelineImport'

const MANIFEST_HASH = 'a'.repeat(64)
const CAPABILITIES = {
  localRenderAvailable: true,
  localRenderReason: null,
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
}

function manifest(kind: 'cinematic' | 'hybrid' | 'documentary-montage' = 'cinematic') {
  return {
    name: kind,
    version: '2.0',
    manifestHash: MANIFEST_HASH,
    manifest: {
      name: kind,
      version: '2.0',
      description: '真实素材短片测试模板',
      category: 'video',
      stability: 'beta',
      required_skills: ['pipelines/media/editor'],
      compatible_playbooks: kind === 'documentary-montage'
        ? { custom_allowed: true }
        : { recommended: ['flat-motion-graphics'], also_works: ['clean-professional'], custom_allowed: false },
      stages: [
        {
          name: 'assets',
          required_tools: [],
          tools_available: ['direct_clip_search'],
          sub_stages: [{ name: 'sample', tools_available: ['frame_sampler'] }],
        },
        { name: 'compose', required_tools: ['video_compose'], tools_available: ['audio_mixer', 'subtitle_gen', 'pixabay_music'] },
      ],
    },
  }
}

function material(overrides: Partial<ResolvedMediaMaterialInput> = {}): ResolvedMediaMaterialInput {
  const role = overrides.role ?? 'footage'
  const base: ResolvedMediaMaterialInput = {
    assetId: 'asset-footage-1',
    role,
    sourceKind: 'user-upload',
    author: '张三',
    license: 'owner-produced',
    usageNotes: '自己拍摄',
    probe: role === 'music'
      ? { durationSec: 3, width: 0, height: 0, fps: 0, videoCodec: '', audioCodec: 'mp3', hasAudio: true, hasVideo: false }
      : { durationSec: 2, width: 320, height: 180, fps: 24, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasVideo: true },
    resolved: {
      name: role === 'music' ? 'bgm.mp3' : 'clip.mp4',
      kind: role === 'music' ? 'file' : 'video',
      mimeType: role === 'music' ? 'audio/mpeg' : 'video/mp4',
      sizeBytes: 1024,
      sha256: 'b'.repeat(64),
    },
  }
  return { ...base, ...overrides }
}

function stillMaterial(overrides: Partial<ResolvedMediaMaterialInput> = {}): ResolvedMediaMaterialInput {
  return material({
    assetId: 'asset-still-1',
    role: 'still',
    resolved: { name: 'still.png', kind: 'image', mimeType: 'image/png', sizeBytes: 512, sha256: 'c'.repeat(64) },
    probe: { durationSec: 0, width: 640, height: 360, fps: 0, videoCodec: 'png', audioCodec: '', hasAudio: false, hasVideo: true },
    ...overrides,
  })
}

function musicMaterial(overrides: Partial<ResolvedMediaMaterialInput> = {}): ResolvedMediaMaterialInput {
  return material({
    assetId: 'asset-music-1',
    role: 'music',
    author: '作曲家',
    license: 'CC-BY-4.0',
    resolved: { name: 'bgm.mp3', kind: 'file', mimeType: 'audio/mpeg', sizeBytes: 2048, sha256: 'd'.repeat(64) },
    ...overrides,
  })
}

function input(overrides: Partial<BuildMediaPipelineImportInput> = {}): BuildMediaPipelineImportInput {
  return {
    pipeline: 'cinematic',
    title: '测试短片',
    brief: '测试简报',
    playbook: 'flat-motion-graphics',
    aspectRatio: '16:9',
    fps: 24,
    requestedProvider: 'local-ffmpeg-assets',
    manifest: manifest(),
    materials: [material(), musicMaterial()],
    beats: [
      { title: '开场', materialId: 'mat-01', durationSec: 1.5, shotType: 'establishing', transition: 'cut', narration: '开场旁白' },
      { title: '推进', materialId: 'mat-01', durationSec: 1.5, shotType: 'broll', transition: 'fade' },
    ],
    musicPlan: { mode: 'uploaded_licensed_audio', assetId: 'asset-music-1' },
    budget: { currency: 'CNY', capMinor: 1000 },
    capabilities: CAPABILITIES,
    ...overrides,
  }
}

function expectError(fn: () => unknown, code: string): MediaPipelineError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(MediaPipelineError)
    expect((cause as MediaPipelineError).code).toBe(code)
    return cause as MediaPipelineError
  }
  throw new Error(`expected MediaPipelineError ${code}`)
}

describe('MediaPipelineImport manifest and availability', () => {
  it('parses tools_available and nested sub_stages from upstream manifests', () => {
    const stages = parseMediaManifestStages(manifest().manifest.stages)
    expect(stages[0].optionalTools).toEqual(['direct_clip_search', 'frame_sampler'])
    expect(stages[1].requiredTools).toEqual(['video_compose'])
    expect(stages[1].optionalTools).toEqual(['audio_mixer', 'subtitle_gen', 'pixabay_music'])

    const info = parseMediaPipelineManifest({ pipeline: 'cinematic', manifest: manifest() })
    expect(info.declaredTools).toContain('frame_sampler')
    expect(info.composeTools).toEqual(['video_compose', 'audio_mixer', 'subtitle_gen', 'pixabay_music'])
    expect(info.retrievalTools).toEqual(['direct_clip_search'])
    expect(info.generationTools).toEqual(['pixabay_music'])
  })

  it('rejects invalid or mismatched manifests', () => {
    expectError(() => parseMediaPipelineManifest({ pipeline: 'cinematic', manifest: { ...manifest(), name: 'hybrid' } }), 'MEDIA_PIPELINE_MANIFEST_INVALID')
    expectError(() => parseMediaPipelineManifest({ pipeline: 'cinematic', manifest: { ...manifest(), version: '' } }), 'MEDIA_PIPELINE_MANIFEST_INVALID')
    expectError(() => parseMediaPipelineManifest({ pipeline: 'cinematic', manifest: { ...manifest(), manifestHash: 'short' } }), 'MEDIA_PIPELINE_MANIFEST_INVALID')
    expectError(() => parseMediaPipelineManifest({
      pipeline: 'cinematic',
      manifest: { ...manifest(), manifest: { name: 'cinematic', version: '2.0', stages: [{ name: 'assets' }] } },
    }), 'MEDIA_PIPELINE_MANIFEST_INVALID')
  })

  it('returns explicit disabled reasons instead of pretending unavailable templates work', () => {
    const ok = buildMediaTemplateAvailability({
      pipeline: 'cinematic',
      manifest: manifest(),
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(ok.available).toBe(true)
    expect(ok.disabledReasons).toEqual([])
    expect(ok.manifestName).toBe('cinematic')
    expect(ok.localTools).toEqual(['video_compose', 'audio_mixer', 'subtitle_gen'])
    expect(ok.remoteTools).toContain('pixabay_music')
    expect(ok.providerOptions.find((option) => option.value === 'local-ffmpeg-assets')?.available).toBe(true)
    expect(ok.providerOptions.filter((option) => option.value.startsWith('remote')).every((option) => !option.available)).toBe(true)

    const missing = buildMediaTemplateAvailability({
      pipeline: 'hybrid',
      manifest: null,
      manifestError: '未找到 hybrid manifest',
      capabilities: CAPABILITIES,
    })
    expect(missing.available).toBe(false)
    expect(missing.disabledReasons.join(' ')).toContain('未找到 hybrid manifest')

    const unsupported = buildMediaTemplateAvailability({
      pipeline: 'cinematic',
      manifest: {
        ...manifest(),
        manifest: {
          ...manifest().manifest,
          stages: [{ name: 'compose', required_tools: ['remote_compose_engine'] }],
        },
      },
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(unsupported.available).toBe(false)
    expect(unsupported.disabledReasons.join(' ')).toContain('remote_compose_engine')

    const noFfmpeg = buildMediaTemplateAvailability({
      pipeline: 'cinematic',
      manifest: manifest(),
      manifestError: null,
      capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' },
    })
    expect(noFfmpeg.available).toBe(false)
    expect(noFfmpeg.disabledReasons).toContain('未检测到 FFmpeg')
  })
})

describe('MediaPipelineImport validation and extraction', () => {
  it('builds a real licensed story with contiguous beats, budget, provider status and source snapshot', () => {
    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const bundle = buildMediaPipelineImport(input({
      title: `短片 ${secret}`,
      materials: [material({ author: `作者 ${secret}` }), stillMaterial(), musicMaterial()],
      beats: [
        { title: '开场', materialId: 'mat-01', durationSec: 1.5, shotType: 'establishing', transition: 'fade', narration: `旁白 ${secret}` },
        { title: '定格', materialId: 'mat-02', durationSec: 2, shotType: 'detail', transition: 'dissolve', continuityNote: '保持暖色调' },
      ],
    }))
    const { extraction, source } = bundle
    expect(extraction.pipeline).toBe('cinematic')
    expect(extraction.projectTitle).toBe('短片 [密钥已遮蔽]')
    expect(extraction.redactionCount).toBeGreaterThanOrEqual(3)
    expect(JSON.stringify(extraction)).not.toContain(secret)
    expect(extraction.playbook).toBe('flat-motion-graphics')
    expect(extraction.playbookSource).toBe('recommended')
    expect(extraction.materials.map((item) => item.role)).toEqual(['footage', 'still', 'music'])
    expect(extraction.licenses).toHaveLength(3)
    expect(extraction.licenses[0]).toMatchObject({ declared: true, license: 'owner-produced' })
    expect(extraction.licenses[2]).toMatchObject({ role: 'music', license: 'CC-BY-4.0' })
    expect(extraction.musicPlan.attribution).toBe('作曲家')
    expect(extraction.story.beats.map((beat) => [beat.id, beat.startSec, beat.endSec])).toEqual([
      ['beat-01', 0, 1.5],
      ['beat-02', 1.5, 3.5],
    ])
    expect(extraction.story.beats[0].transition).toBe('cut')
    expect(extraction.story.totalDurationSec).toBe(3.5)
    expect(extraction.story.continuity).toMatchObject({ aspectRatio: '16:9', width: 1280, height: 720, fps: 24 })
    expect(extraction.story.continuity.adjacentShots).toEqual([{ from: 'beat-01', to: 'beat-02', transition: 'dissolve', note: '保持暖色调' }])
    expect(extraction.musicPlan).toMatchObject({ mode: 'uploaded_licensed_audio', materialId: 'mat-03', assetId: 'asset-music-1', license: 'CC-BY-4.0' })
    expect(extraction.budget).toMatchObject({ currency: 'CNY', capMinor: 1000, estimatedCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false, approvalRequired: true })
    expect(extraction.budget.lineItems.every((line) => line.costMinor === 0)).toBe(true)
    expect(extraction.provider).toMatchObject({ mode: 'local_ffmpeg_assets', activeProvider: 'local-ffmpeg-assets', paidCalls: false, remoteCalls: 0, networkUsed: false, remoteProvidersAvailable: false })
    expect(extraction.provider.tools.find((tool) => tool.name === 'video_compose')).toMatchObject({ available: true, kind: 'local' })
    expect(extraction.provider.tools.find((tool) => tool.name === 'pixabay_music')).toMatchObject({ available: false, kind: 'remote' })
    expect(extraction.provider.remoteRequested).toContain('pixabay_music')
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.remoteCalls).toBe(0)
    expect(extraction.networkUsed).toBe(false)
    expect(source.type).toBe('media_pipeline')
    expect(source.id).toBe(`media-pipeline:cinematic:${computeMediaSourceHash(extraction).slice(0, 12)}`)
    expect(source.assets).toHaveLength(3)
    expect((source.assets ?? []).every((asset) => asset.licenseStatus === 'declared')).toBe(true)
    expect(source.assets?.[0]).toMatchObject({ ref: 'mat-01', assetId: 'asset-footage-1', kind: 'video', sha256: 'b'.repeat(64), licenseStatus: 'declared' })
  })

  it('accepts uploaded assetId or canonical material id in beat references', () => {
    const bundle = buildMediaPipelineImport(input({
      materials: [material(), stillMaterial(), musicMaterial()],
      beats: [
        { title: '按 assetId 引用', materialId: 'asset-footage-1', durationSec: 1.5 },
        { title: '按 mat id 引用', materialId: 'mat-02', durationSec: 1.5, transition: 'fade' },
      ],
    }))
    expect(bundle.extraction.story.beats.map((beat) => [beat.materialId, beat.materialName])).toEqual([
      ['mat-01', 'clip.mp4'],
      ['mat-02', 'still.png'],
    ])
    expect(bundle.source.assets?.map((asset) => asset.ref)).toEqual(['mat-01', 'mat-02', 'mat-03'])
  })

  it('enforces license, material role and music requirements', () => {
    expectError(() => buildMediaPipelineImport(input({ materials: [material({ license: 'unknown' }), musicMaterial()] })), 'MEDIA_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildMediaPipelineImport(input({ materials: [material({ license: '未声明' }), musicMaterial()] })), 'MEDIA_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildMediaPipelineImport(input({ materials: [material({ licenseUrl: 'javascript:alert(1)' }), musicMaterial()] })), 'MEDIA_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildMediaPipelineImport(input({ materials: [material(), musicMaterial()], beats: [{ title: '用音乐当画面', materialId: 'mat-02', durationSec: 1 }] })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ materials: [material({ probe: { durationSec: 0, width: 0, height: 0, fps: 0, videoCodec: '', audioCodec: '', hasAudio: false, hasVideo: false } }), musicMaterial()] })), 'MEDIA_PIPELINE_MATERIAL_INVALID')
    expectError(() => buildMediaPipelineImport(input({ materials: [material()] })), 'MEDIA_PIPELINE_MUSIC_REQUIRED')
    expectError(() => buildMediaPipelineImport(input({ musicPlan: { mode: 'silent_opt_out', silentOptOutReason: '  ' } })), 'MEDIA_PIPELINE_MUSIC_REQUIRED')
    const silent = buildMediaPipelineImport(input({ materials: [material()], musicPlan: { mode: 'silent_opt_out', silentOptOutReason: '仅有现场同期声' } }))
    expect(silent.extraction.musicPlan).toMatchObject({ mode: 'silent_opt_out', materialName: null, license: null, silentOptOutReason: '仅有现场同期声' })
  })

  it('requires two hero beats for documentary-montage and validates providers/playbooks/aspect/budget', () => {
    const docsManifest = manifest('documentary-montage')
    expectError(() => buildMediaPipelineImport(input({
      pipeline: 'documentary-montage',
      manifest: docsManifest,
      playbook: 'first-person-doc',
      beats: [{ title: '唯一 hero', materialId: 'mat-01', durationSec: 1, hero: true }],
    })), 'MEDIA_PIPELINE_INVALID')
    const ok = buildMediaPipelineImport(input({
      pipeline: 'documentary-montage',
      manifest: docsManifest,
      playbook: 'first-person-doc',
      aspectRatio: '9:16',
      beats: [
        { title: 'hero 一', materialId: 'mat-01', durationSec: 1, hero: true, transition: 'cut' },
        { title: '过渡', materialId: 'mat-01', durationSec: 1, transition: 'fade' },
        { title: 'hero 二', materialId: 'mat-02', durationSec: 1, hero: true, transition: 'dissolve' },
      ],
      materials: [material(), stillMaterial(), musicMaterial()],
    }))
    expect(ok.extraction.story.heroBeatCount).toBe(2)
    expect(ok.extraction.story.continuity).toMatchObject({ aspectRatio: '9:16', width: 720, height: 1280 })
    expect(ok.extraction.playbookSource).toBe('custom')

    const blocked = expectError(() => buildMediaPipelineImport(input({ requestedProvider: 'remote-generation' })), 'MEDIA_PIPELINE_PROVIDER_UNAVAILABLE')
    expect(blocked.details?.disabledReasons).toBeTruthy()
    expectError(() => buildMediaPipelineImport(input({ playbook: 'custom-not-allowed' })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ aspectRatio: '4:3' })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ fps: 31 })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ budget: { currency: 'CNY', capMinor: -1 } })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ budget: { currency: 'CN1', capMinor: 100 } })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ pipeline: 'unknown' })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' } })), 'MEDIA_PIPELINE_TEMPLATE_UNAVAILABLE')
    expectError(() => buildMediaPipelineImport(input({ materials: [] })), 'MEDIA_PIPELINE_MATERIAL_INVALID')
    expectError(() => buildMediaPipelineImport(input({ materials: [material(), musicMaterial()], beats: [] })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ beats: [{ title: 'x', materialId: 'mat-01', durationSec: 0.2 }] })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ beats: Array.from({ length: 9 }, () => ({ title: 'x', materialId: 'mat-01', durationSec: 1 })) })), 'MEDIA_PIPELINE_INVALID')
    expectError(() => buildMediaPipelineImport(input({ beats: Array.from({ length: 5 }, () => ({ title: 'x', materialId: 'mat-01', durationSec: 30 })) })), 'MEDIA_PIPELINE_INVALID')
  })
})
