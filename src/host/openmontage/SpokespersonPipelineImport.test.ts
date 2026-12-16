import { describe, expect, it } from 'vitest'
import {
  SpokespersonError,
  buildSpokespersonImport,
  buildSpokespersonTemplateAvailability,
  parseSpokespersonManifest,
  type BuildSpokespersonImportInput,
  type ResolvedSpokespersonSourceInput,
} from './SpokespersonPipelineImport'
import { buildSpokespersonAss, buildSpokespersonAssEvents } from './SpokespersonRenderer'

const MANIFEST_HASH = 'a'.repeat(64)
const CAPABILITIES = {
  localRenderAvailable: true,
  localRenderReason: null,
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
}

const SRT = `1
00:00:00,000 --> 00:00:03,000
说话人A：大家好，这是真实口播素材的第一段。

2
00:00:03,000 --> 00:00:06,000
说话人A：第二段继续讲真实口播内容。

3
00:00:06,000 --> 00:00:09,000
说话人B：第三段由另一位出镜人收尾。`

function manifest(kind: 'talking-head' | 'avatar-spokesperson' = 'talking-head') {
  return {
    name: kind,
    version: '2.0',
    manifestHash: MANIFEST_HASH,
    manifest: {
      name: kind,
      version: '2.0',
      description: '真实口播测试模板',
      category: kind === 'talking-head' ? 'talking_head' : 'custom',
      stability: kind === 'talking-head' ? 'beta' : 'production',
      required_skills: ['pipelines/media/editor'],
      compatible_playbooks: {
        recommended: ['clean-professional'],
        also_works: ['flat-motion-graphics'],
        custom_allowed: true,
      },
      stages: kind === 'talking-head'
        ? [
            { name: 'idea', required_tools: [], tools_available: [] },
            { name: 'script', required_tools: ['transcriber'], tools_available: ['face_tracker'] },
            { name: 'assets', required_tools: ['subtitle_gen'], tools_available: ['audio_mixer'] },
            { name: 'compose', required_tools: ['video_compose', 'audio_mixer'], tools_available: ['face_enhance'] },
          ]
        : [
            { name: 'assets', required_tools: [], tools_available: ['heygen_avatar', 'talking_head', 'lip_sync'] },
            { name: 'compose', required_tools: ['video_compose', 'audio_mixer'], tools_available: ['video_stitch'] },
          ],
    },
  }
}

function sourceVideo(overrides: Partial<ResolvedSpokespersonSourceInput> = {}): ResolvedSpokespersonSourceInput {
  return {
    assetId: 'asset-video-1',
    license: 'owner-produced',
    author: '测试出镜人',
    usageNotes: '自有口播录制授权剪辑',
    sourceKind: 'user-upload',
    presenterName: '虚构出镜人',
    probe: {
      durationSec: 12,
      width: 640,
      height: 360,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      hasVideo: true,
    },
    resolved: {
      name: 'talking.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'b'.repeat(64),
    },
    ...overrides,
  }
}

function input(overrides: Partial<BuildSpokespersonImportInput> = {}): BuildSpokespersonImportInput {
  return {
    pipeline: 'talking-head',
    title: '真实口播短片',
    brief: '按转录段剪辑授权口播',
    playbook: 'clean-professional',
    aspectRatio: '9:16',
    fps: 24,
    maxDurationSec: 20,
    requestedProvider: 'local-ffmpeg-talking-head',
    manifest: manifest(),
    sourceVideo: sourceVideo(),
    transcriptSource: {
      originHint: 'provided_srt',
      sourceName: 'talking.srt',
      sourceAssetId: null,
      sourceSha256: 'c'.repeat(64),
      text: SRT,
    },
    consent: {
      footageAuthorized: true,
      voiceAuthorized: true,
      costConfirmed: true,
    },
    budget: { currency: 'CNY', capMinor: 1000 },
    capabilities: CAPABILITIES,
    ...overrides,
  }
}

function expectError(fn: () => unknown, code: string): SpokespersonError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(SpokespersonError)
    expect((cause as SpokespersonError).code).toBe(code)
    return cause as SpokespersonError
  }
  throw new Error(`expected SpokespersonError ${code}`)
}

describe('SpokespersonPipelineImport manifest and availability', () => {
  it('parses real manifests and enables talking-head while keeping avatar providers disabled', () => {
    const info = parseSpokespersonManifest({ pipeline: 'talking-head', manifest: manifest() })
    expect(info.name).toBe('talking-head')
    expect(info.declaredTools).toContain('face_tracker')
    expect(info.declaredTools).toContain('video_compose')
    expect(info.compatiblePlaybooks.recommended).toEqual(['clean-professional'])

    const talking = buildSpokespersonTemplateAvailability({
      pipeline: 'talking-head',
      manifest: manifest(),
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(talking.available).toBe(true)
    expect(talking.disabledReasons).toEqual([])
    expect(talking.path).toBe('real_footage')
    expect(talking.supportedLocalTools).toEqual(expect.arrayContaining(['transcriber', 'subtitle_gen', 'video_compose', 'audio_mixer']))
    expect(talking.unsupportedTools).toEqual(expect.arrayContaining(['face_tracker', 'face_enhance']))
    expect(talking.providerOptions.find((option) => option.value === 'local-ffmpeg-talking-head')?.available).toBe(true)
    expect(talking.providerOptions.find((option) => option.value === 'heygen_avatar')?.available).toBe(false)
    expect(talking.lipSyncMode).toBe('original_footage_preserved')

    const avatar = buildSpokespersonTemplateAvailability({
      pipeline: 'avatar-spokesperson',
      manifest: manifest('avatar-spokesperson'),
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(avatar.available).toBe(false)
    expect(avatar.path).toBe('avatar_provider')
    expect(avatar.disabledReasons.join(' ')).toContain('数字人')
    expect(avatar.providerOptions.every((option) => !option.available)).toBe(true)
    expect(avatar.lipSyncMode).toBe('provider_lipsync_unverified')

    const missing = buildSpokespersonTemplateAvailability({
      pipeline: 'talking-head',
      manifest: null,
      manifestError: '未找到 talking-head manifest',
      capabilities: CAPABILITIES,
    })
    expect(missing.available).toBe(false)
    expect(missing.disabledReasons.join(' ')).toContain('未找到 talking-head manifest')

    const unsupported = buildSpokespersonTemplateAvailability({
      pipeline: 'talking-head',
      manifest: { ...manifest(), manifest: { ...manifest().manifest, stages: [{ name: 'compose', required_tools: ['remote_avatar'] }] } },
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(unsupported.available).toBe(false)
    expect(unsupported.disabledReasons.join(' ')).toContain('remote_avatar')

    const noFfmpeg = buildSpokespersonTemplateAvailability({
      pipeline: 'talking-head',
      manifest: manifest(),
      manifestError: null,
      capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' },
    })
    expect(noFfmpeg.available).toBe(false)
    expect(noFfmpeg.disabledReasons).toContain('未检测到 FFmpeg')

    expectError(() => parseSpokespersonManifest({ pipeline: 'talking-head', manifest: { ...manifest(), name: 'avatar-spokesperson' } }), 'SPOKESPERSON_MANIFEST_INVALID')
    expectError(() => parseSpokespersonManifest({ pipeline: 'talking-head', manifest: { ...manifest(), manifestHash: 'short' } }), 'SPOKESPERSON_MANIFEST_INVALID')
  })
})

describe('SpokespersonPipelineImport validation and edit plan', () => {
  it('builds deterministic transcript-segment edit plan with source timecodes and zero-cost declarations', () => {
    const bundle = buildSpokespersonImport(input())
    const extraction = bundle.extraction
    expect(extraction.pipeline).toBe('talking-head')
    expect(extraction.path).toBe('real_footage')
    expect(extraction.editPlan.mode).toBe('transcript_segment_cuts')
    expect(extraction.editPlan.segments).toHaveLength(3)
    expect(extraction.editPlan.cutCount).toBe(3)
    expect(extraction.editPlan.totalDurationSec).toBe(9)
    expect(extraction.editPlan.segments.map((segment) => ({
      source: segment.sourceStartTimecode,
      outputStart: segment.outputStartSec,
      outputEnd: segment.outputEndSec,
    }))).toEqual([
      { source: '00:00:00.000', outputStart: 0, outputEnd: 3 },
      { source: '00:00:03.000', outputStart: 3, outputEnd: 6 },
      { source: '00:00:06.000', outputStart: 6, outputEnd: 9 },
    ])
    expect(extraction.consent).toMatchObject({ footageAuthorized: true, voiceAuthorized: true, costConfirmed: true })
    expect(extraction.lipSync).toMatchObject({
      mode: 'original_footage_preserved',
      providerSynthesis: false,
      verified: true,
      manualReviewRequired: true,
    })
    expect(extraction.provider.activeProvider).toBe('local-ffmpeg-talking-head')
    expect(extraction.provider.avatarProvidersAvailable).toBe(false)
    expect(extraction.provider.realtimeConversation).toBe(false)
    expect(extraction.budget).toMatchObject({ paidCalls: false, remoteCalls: 0, estimatedCostMinor: 0 })
    expect(extraction.paidCalls).toBe(false)
    expect(bundle.source.type).toBe('spokesperson_pipeline')
    expect(bundle.source.id).toMatch(/^spokesperson-pipeline:talking-head:[a-f0-9]{12}$/)
    expect(bundle.source.assets?.[0]).toMatchObject({ ref: 'src-01', assetId: 'asset-video-1', license: 'owner-produced' })

    const selected = buildSpokespersonImport(input({ selectedSegmentIds: ['seg-001', 'seg-003'], maxDurationSec: 10 }))
    expect(selected.extraction.editPlan.segments.map((segment) => segment.transcriptSegmentId)).toEqual(['seg-001', 'seg-003'])
    expect(selected.extraction.editPlan.segments[1].outputStartSec).toBe(3)
    expect(selected.extraction.editPlan.totalDurationSec).toBe(6)

    const limited = buildSpokespersonImport(input({ maxDurationSec: 6 }))
    expect(limited.extraction.editPlan.segments.map((segment) => segment.transcriptSegmentId)).toEqual(['seg-001', 'seg-002'])

    const single = buildSpokespersonImport(input({ selectedSegmentIds: ['seg-002'], maxDurationSec: 6 }))
    expect(single.extraction.editPlan.mode).toBe('single_take')
    expect(single.extraction.editPlan.cutCount).toBe(1)

    const ass = buildSpokespersonAss(extraction.editPlan, extraction.subtitlePolicy)
    expect(ass.events).toHaveLength(3)
    expect(ass.lineWithinBounds).toBe(true)
    expect(ass.buffer.toString('utf8')).toContain('Dialogue:')
    expect(ass.buffer.toString('utf8')).toContain('说话人A：大家好')
    expect(buildSpokespersonAssEvents(extraction.editPlan, extraction.subtitlePolicy).every((event) => event.startSec >= 0 && event.endSec <= extraction.editPlan.totalDurationSec + 0.001)).toBe(true)
  })

  it('rejects avatar provider, unauthorized footage/voice, unconfirmed cost, missing license and invalid transcripts', () => {
    const provider = expectError(() => buildSpokespersonImport(input({
      pipeline: 'avatar-spokesperson',
      manifest: manifest('avatar-spokesperson'),
      requestedProvider: 'avatar-provider',
    })), 'SPOKESPERSON_PROVIDER_UNAVAILABLE')
    expect(provider.details?.disabledReasons).toBeTruthy()

    expectError(() => buildSpokespersonImport(input({ requestedProvider: 'heygen_avatar' })), 'SPOKESPERSON_PROVIDER_UNAVAILABLE')

    expectError(() => buildSpokespersonImport(input({
      consent: { footageAuthorized: false, voiceAuthorized: true, costConfirmed: true },
    })), 'SPOKESPERSON_AUTHORIZATION_REQUIRED')
    expectError(() => buildSpokespersonImport(input({
      consent: { footageAuthorized: true, voiceAuthorized: false, costConfirmed: true },
    })), 'SPOKESPERSON_AUTHORIZATION_REQUIRED')
    expectError(() => buildSpokespersonImport(input({
      consent: { footageAuthorized: true, voiceAuthorized: true, costConfirmed: false },
    })), 'SPOKESPERSON_COST_NOT_CONFIRMED')

    expectError(() => buildSpokespersonImport(input({
      sourceVideo: sourceVideo({ license: '' }),
    })), 'SPOKESPERSON_LICENSE_REQUIRED')

    expectError(() => buildSpokespersonImport(input({
      sourceVideo: sourceVideo({
        probe: { durationSec: 12, width: 640, height: 360, fps: 30, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasVideo: true },
      }),
    })), 'SPOKESPERSON_SOURCE_INVALID')

    expectError(() => buildSpokespersonImport(input({
      transcriptSource: {
        originHint: 'provided_plain',
        sourceName: 'plain.txt',
        sourceAssetId: null,
        sourceSha256: 'c'.repeat(64),
        text: '没有时间码的纯文本不能被当作真实转录。',
      },
    })), 'SPOKESPERSON_TRANSCRIPT_REQUIRED')

    expectError(() => buildSpokespersonImport(input({ selectedSegmentIds: ['seg-999'] })), 'SPOKESPERSON_INVALID')
    expectError(() => buildSpokespersonImport(input({ selectedSegmentIds: ['seg-001', 'seg-002', 'seg-003'], maxDurationSec: 5 })), 'SPOKESPERSON_INVALID')
    expectError(() => buildSpokespersonImport(input({ fps: 60 })), 'SPOKESPERSON_INVALID')
    expectError(() => buildSpokespersonImport(input({ maxDurationSec: 2 })), 'SPOKESPERSON_INVALID')
    expectError(() => buildSpokespersonImport(input({ aspectRatio: '4:3' })), 'SPOKESPERSON_INVALID')
    expectError(() => buildSpokespersonImport(input({
      capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' },
    })), 'SPOKESPERSON_TEMPLATE_UNAVAILABLE')
  })

  it('redacts secrets from notes and consent fields', () => {
    const fakeEmail = 'test' + '@' + 'example.com'
    const fakeSecret = 'sk-' + 'test1234567890abcdefSECRET'
    const fakePhone = '138' + '0013' + '8000'
    const bundle = buildSpokespersonImport(input({
      notes: `联系 ${fakeEmail}，令牌 ${fakeSecret}`,
      consent: {
        footageAuthorized: true,
        voiceAuthorized: true,
        costConfirmed: true,
        consentNotes: `授权人联系 ${fakePhone}`,
      },
    }))
    expect(bundle.extraction.redactionCount).toBeGreaterThan(0)
    expect(JSON.stringify(bundle.extraction)).not.toContain(fakeEmail)
    expect(JSON.stringify(bundle.extraction)).not.toContain(fakePhone)
  })
})
