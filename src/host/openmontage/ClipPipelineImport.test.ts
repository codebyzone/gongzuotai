import { describe, expect, it } from 'vitest'
import {
  ClipPipelineError,
  buildClipPipelineImport,
  buildClipTemplateAvailability,
  computeClipSourceHash,
  parseClipManifestStages,
  parseClipPipelineManifest,
  parseClipTranscript,
  type BuildClipPipelineImportInput,
  type ResolvedClipSourceInput,
} from './ClipPipelineImport'
import { buildCandidateAss, wrapSubtitleText } from './ClipPipelineRenderer'

const MANIFEST_HASH = 'a'.repeat(64)
const CAPABILITIES = {
  localRenderAvailable: true,
  localRenderReason: null,
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
}

const SRT = `1
00:00:00,000 --> 00:00:02,500
说话人A：大家好，今天聊聊三个关键方法。

2
00:00:02,500 --> 00:00:05,000
说话人B：第一，先明确核心目标。

3
00:00:05,000 --> 00:00:07,500
说话人A：第二，把结果拆成小步骤。

4
00:00:07,500 --> 00:00:10,000
说话人B：最后，坚持复盘才能看到真正结果。`

function manifest(kind: 'clip-factory' | 'podcast-repurpose' = 'clip-factory') {
  return {
    name: kind,
    version: '2.0',
    manifestHash: MANIFEST_HASH,
    manifest: {
      name: kind,
      version: '2.0',
      description: '真实长视频切片测试模板',
      category: 'video',
      stability: 'beta',
      required_skills: ['pipelines/media/editor'],
      compatible_playbooks: {
        recommended: ['clean-professional', 'flat-motion-graphics'],
        also_works: ['documentary'],
        custom_allowed: false,
      },
      stages: [
        {
          name: 'script',
          required_tools: ['transcriber'],
          tools_available: ['scene_detect'],
          sub_stages: [{ name: 'sample', tools_available: ['frame_sampler'] }],
        },
        { name: 'assets', required_tools: ['subtitle_gen'], tools_available: ['audio_enhance'] },
        {
          name: 'compose',
          required_tools: ['video_compose', 'video_trimmer', 'audio_mixer'],
          tools_available: ['audio_enhance', 'color_grade'],
        },
      ],
    },
  }
}

function sourceVideo(overrides: Partial<ResolvedClipSourceInput> = {}): ResolvedClipSourceInput {
  return {
    assetId: 'asset-video-1',
    license: 'owner-produced',
    author: '王五',
    usageNotes: '自有播客录像授权切片',
    sourceKind: 'user-upload',
    probe: {
      durationSec: 20,
      width: 1920,
      height: 1080,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      hasVideo: true,
    },
    resolved: {
      name: 'long-video.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'b'.repeat(64),
    },
    ...overrides,
  }
}

function input(overrides: Partial<BuildClipPipelineImportInput> = {}): BuildClipPipelineImportInput {
  return {
    pipeline: 'clip-factory',
    title: '真实长视频切片',
    brief: '抽取核心观点',
    playbook: 'clean-professional',
    aspectRatio: '9:16',
    fps: 24,
    candidateCount: 2,
    minClipDurationSec: 3,
    maxClipDurationSec: 20,
    requestedProvider: 'local-ffmpeg-clips',
    manifest: manifest(),
    sourceVideo: sourceVideo(),
    transcriptSource: {
      originHint: 'provided_srt',
      sourceName: 'long-video.srt',
      sourceAssetId: 'asset-srt-1',
      sourceSha256: 'c'.repeat(64),
      text: SRT,
    },
    budget: { currency: 'CNY', capMinor: 1000 },
    capabilities: CAPABILITIES,
    ...overrides,
  }
}

function expectError(fn: () => unknown, code: string): ClipPipelineError {
  try {
    fn()
  } catch (cause) {
    expect(cause).toBeInstanceOf(ClipPipelineError)
    expect((cause as ClipPipelineError).code).toBe(code)
    return cause as ClipPipelineError
  }
  throw new Error(`expected ClipPipelineError ${code}`)
}

describe('ClipPipelineImport manifest and availability', () => {
  it('parses upstream stage tools, retrieval/generation tools and availability', () => {
    const stages = parseClipManifestStages(manifest().manifest.stages)
    expect(stages[0].requiredTools).toEqual(['transcriber'])
    expect(stages[0].optionalTools).toEqual(['scene_detect', 'frame_sampler'])
    expect(stages[2].requiredTools).toEqual(['video_compose', 'video_trimmer', 'audio_mixer'])

    const info = parseClipPipelineManifest({ pipeline: 'clip-factory', manifest: manifest() })
    expect(info.declaredTools).toContain('scene_detect')
    expect(info.declaredTools).toContain('frame_sampler')
    expect(info.composeTools).toContain('video_trimmer')
    expect(info.retrievalTools).toEqual(['scene_detect', 'frame_sampler'])
    expect(info.compatiblePlaybooks.recommended).toEqual(['clean-professional', 'flat-motion-graphics'])

    const ok = buildClipTemplateAvailability({
      pipeline: 'clip-factory',
      manifest: manifest(),
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(ok.available).toBe(true)
    expect(ok.disabledReasons).toEqual([])
    expect(ok.manifestName).toBe('clip-factory')
    expect([...ok.localTools].sort()).toEqual(['audio_enhance', 'audio_mixer', 'color_grade', 'subtitle_gen', 'transcriber', 'video_compose', 'video_trimmer'])
    expect(ok.remoteTools).toEqual(['scene_detect', 'frame_sampler'])
    expect(ok.providerOptions.find((option) => option.value === 'local-ffmpeg-clips')?.available).toBe(true)
    expect(ok.providerOptions.filter((option) => option.value.startsWith('remote')).every((option) => !option.available)).toBe(true)

    const missing = buildClipTemplateAvailability({
      pipeline: 'podcast-repurpose',
      manifest: null,
      manifestError: '未找到 podcast-repurpose manifest',
      capabilities: CAPABILITIES,
    })
    expect(missing.available).toBe(false)
    expect(missing.disabledReasons.join(' ')).toContain('未找到 podcast-repurpose manifest')

    const unsupported = buildClipTemplateAvailability({
      pipeline: 'clip-factory',
      manifest: {
        ...manifest(),
        manifest: {
          ...manifest().manifest,
          stages: [{ name: 'compose', required_tools: ['remote_transcriber'] }],
        },
      },
      manifestError: null,
      capabilities: CAPABILITIES,
    })
    expect(unsupported.available).toBe(false)
    expect(unsupported.disabledReasons.join(' ')).toContain('remote_transcriber')

    const noFfmpeg = buildClipTemplateAvailability({
      pipeline: 'clip-factory',
      manifest: manifest(),
      manifestError: null,
      capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' },
    })
    expect(noFfmpeg.available).toBe(false)
    expect(noFfmpeg.disabledReasons).toContain('未检测到 FFmpeg')

    expectError(() => parseClipPipelineManifest({ pipeline: 'clip-factory', manifest: { ...manifest(), name: 'podcast-repurpose' } }), 'CLIP_PIPELINE_MANIFEST_INVALID')
    expectError(() => parseClipPipelineManifest({ pipeline: 'clip-factory', manifest: { ...manifest(), manifestHash: 'short' } }), 'CLIP_PIPELINE_MANIFEST_INVALID')
  })
})

describe('ClipPipelineImport transcript parsing and candidates', () => {
  it('parses SRT/VTT/bracket transcript with explicit speakers and rejects plain or invalid transcripts', () => {
    const srt = parseClipTranscript({
      originHint: 'provided_srt',
      sourceName: 'long.srt',
      sourceAssetId: 'asset-srt-1',
      sourceSha256: 'c'.repeat(64),
      text: SRT,
      sourceDurationSec: 20,
    })
    expect(srt.origin).toBe('provided_srt')
    expect(srt.language).toBe('zh-CN')
    expect(srt.segmentCount).toBe(4)
    expect(srt.speakers).toEqual(['说话人A', '说话人B'])
    expect(srt.speakerLabelsComplete).toBe(true)
    expect(srt.noFabricatedSpeech).toBe(true)
    expect(srt.segments[0]).toMatchObject({
      id: 'seg-001',
      startSec: 0,
      endSec: 2.5,
      sourceStartTimecode: '00:00:00.000',
      sourceEndTimecode: '00:00:02.500',
      speaker: '说话人A',
      speakerLabeled: true,
      text: '大家好，今天聊聊三个关键方法。',
    })

    const vtt = parseClipTranscript({
      originHint: 'provided_vtt',
      sourceName: 'long.vtt',
      sourceAssetId: null,
      sourceSha256: 'd'.repeat(64),
      text: 'WEBVTT\n\n00:00.000 --> 00:02.000\n<v 主持人>欢迎来到节目。\n\n00:02.000 --> 00:04.000\n<v 嘉宾>这里是真实回答。',
      sourceDurationSec: 10,
    })
    expect(vtt.origin).toBe('provided_vtt')
    expect(vtt.segments.map((segment) => [segment.speaker, segment.text])).toEqual([
      ['主持人', '欢迎来到节目。'],
      ['嘉宾', '这里是真实回答。'],
    ])

    const bracketed = parseClipTranscript({
      originHint: 'provided_timed',
      sourceName: 'lines.txt',
      sourceAssetId: null,
      sourceSha256: 'e'.repeat(64),
      text: '[00:00:00.000 - 00:00:02.000] 说话人A：第一段。\n[00:00:02.000 - 00:00:04.000] 说话人B：第二段。',
      sourceDurationSec: 10,
    })
    expect(bracketed.origin).toBe('provided_timed')
    expect(bracketed.segments.every((segment) => segment.speakerLabeled)).toBe(true)

    const unlabeled = parseClipTranscript({
      originHint: 'provided_srt',
      sourceName: 'plain.srt',
      sourceAssetId: null,
      sourceSha256: 'f'.repeat(64),
      text: '1\n00:00:00,000 --> 00:00:02,000\n没有标注说话人的文本。',
      sourceDurationSec: 10,
    })
    expect(unlabeled.segments[0]).toMatchObject({ speaker: '未标注', speakerLabeled: false })
    expect(unlabeled.speakerLabelsComplete).toBe(false)

    expectError(() => parseClipTranscript({
      originHint: 'provided_plain',
      sourceName: 'plain.txt',
      sourceAssetId: null,
      sourceSha256: 'f'.repeat(64),
      text: '只有纯文本没有时间码，不允许虚构时间码或说话内容。',
      sourceDurationSec: 10,
    }), 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED')
    expectError(() => parseClipTranscript({
      originHint: 'provided_srt',
      sourceName: 'bad.srt',
      sourceAssetId: null,
      sourceSha256: 'f'.repeat(64),
      text: '1\n00:00:00,000 --> 00:00:30,000\n超出源视频时长。',
      sourceDurationSec: 10,
    }), 'CLIP_PIPELINE_TRANSCRIPT_INVALID')
    expectError(() => parseClipTranscript({
      originHint: 'provided_srt',
      sourceName: 'empty.srt',
      sourceAssetId: null,
      sourceSha256: 'f'.repeat(64),
      text: '   ',
      sourceDurationSec: 10,
    }), 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED')
  })

  it('builds deterministic extractive candidates preserving exact transcript text, timecodes and speakers', () => {
    const bundle = buildClipPipelineImport(input())
    const { extraction, source } = bundle
    expect(extraction.pipeline).toBe('clip-factory')
    expect(extraction.aspectRatio).toBe('9:16')
    expect(extraction.width).toBe(720)
    expect(extraction.height).toBe(1280)
    expect(extraction.fps).toBe(24)
    expect(extraction.candidates.length).toBeGreaterThanOrEqual(2)
    expect(extraction.candidates.length).toBeLessThanOrEqual(2)
    const segmentsById = new Map(extraction.transcript.segments.map((segment) => [segment.id, segment]))
    for (const candidate of extraction.candidates) {
      expect(candidate.segmentIds.length).toBeGreaterThan(0)
      const indexes = candidate.segmentIds.map((id) => {
        const segment = segmentsById.get(id)
        expect(segment).toBeTruthy()
        return segment!.index - 1
      })
      expect(indexes).toEqual(indexes.slice().sort((a, b) => a - b))
      expect(indexes[indexes.length - 1] - indexes[0]).toBe(indexes.length - 1)
      const first = segmentsById.get(candidate.segmentIds[0])!
      const last = segmentsById.get(candidate.segmentIds[candidate.segmentIds.length - 1])!
      const expectedText = candidate.segmentIds.map((id) => segmentsById.get(id)!.text).join(' ')
      expect(candidate.text).toBe(expectedText)
      expect(candidate.sourceStartSec).toBe(first.startSec)
      expect(candidate.sourceEndSec).toBe(last.endSec)
      expect(candidate.sourceStartTimecode).toBe(first.sourceStartTimecode)
      expect(candidate.sourceEndTimecode).toBe(last.sourceEndTimecode)
      expect(candidate.durationSec).toBeCloseTo(last.endSec - first.startSec, 3)
      expect(candidate.speakers).toEqual([...new Set(candidate.segmentIds.map((id) => segmentsById.get(id)!.speaker))])
      expect(candidate.noFabricatedSpeech).toBe(true)
      expect(candidate.sourceTimecodePreserved).toBe(true)
      expect(candidate.subtitleLines.length).toBeGreaterThan(0)
      for (const line of candidate.subtitleLines) {
        expect(line.startSec).toBeGreaterThanOrEqual(0)
        expect(line.endSec).toBeLessThanOrEqual(candidate.durationSec + 0.001)
        expect(line.sourceStartTimecode).toBe(segmentsById.get(line.segmentId)!.sourceStartTimecode)
        expect(line.text).toBe(segmentsById.get(line.segmentId)!.text)
        expect(line.speaker).toBe(segmentsById.get(line.segmentId)!.speaker)
      }
      expect(candidate.text).not.toContain('虚构')
    }
    expect(JSON.stringify(extraction)).not.toContain('fabricated speech')
    expect(extraction.subtitlePolicy).toMatchObject({
      aspectRatio: '9:16',
      width: 720,
      height: 1280,
      maxLines: 3,
      wrapStyle: 'manual',
      noFabricatedSpeech: true,
    })
    expect(extraction.subtitlePolicy.sideMarginPx).toBeGreaterThanOrEqual(32)
    expect(extraction.subtitlePolicy.bottomMarginPx).toBeGreaterThanOrEqual(28)
    expect(extraction.subtitlePolicy.maxCharsPerLine).toBeGreaterThan(8)
    expect(extraction.budget).toMatchObject({ currency: 'CNY', capMinor: 1000, estimatedCostMinor: 0, paidCalls: false, remoteCalls: 0, networkUsed: false, approvalRequired: true })
    expect(extraction.budget.lineItems.every((line) => line.costMinor === 0)).toBe(true)
    expect(extraction.provider).toMatchObject({
      mode: 'local_ffmpeg_clips',
      activeProvider: 'local-ffmpeg-clips',
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      remoteProvidersAvailable: false,
    })
    expect(extraction.provider.tools.find((tool) => tool.name === 'transcriber')).toMatchObject({ available: true, kind: 'local' })
    expect(extraction.provider.tools.find((tool) => tool.name === 'scene_detect')).toMatchObject({ available: false, kind: 'remote' })
    expect(extraction.capabilities).toMatchObject({ localOnly: true, activeProvider: 'local-ffmpeg-clips', transcriptMode: 'embedded_or_provided_only', missingTools: [] })
    expect(extraction.sourceVideo.probe).toMatchObject({ durationSec: 20, width: 1920, height: 1080, hasAudio: true, hasVideo: true })
    expect(extraction.licenses).toHaveLength(1)
    expect(extraction.licenses[0]).toMatchObject({ declared: true, kind: 'source_video', license: 'owner-produced', assetId: 'asset-video-1' })
    expect(source.type).toBe('clip_pipeline')
    expect(source.id).toBe(`clip-pipeline:clip-factory:${computeClipSourceHash(extraction).slice(0, 12)}`)
    expect(source.assets).toHaveLength(1)
    expect(source.assets?.[0]).toMatchObject({ ref: 'src-01', assetId: 'asset-video-1', kind: 'video', licenseStatus: 'declared' })
  })

  it('wraps long subtitle text into sequential safe-area events without losing characters', () => {
    const bundle = buildClipPipelineImport(input({
      title: '切片',
      transcriptSource: {
        originHint: 'provided_srt',
        sourceName: 'long.srt',
        sourceAssetId: 'asset-srt-1',
        sourceSha256: 'c'.repeat(64),
        text: `1
00:00:00,000 --> 00:00:04,000
说话人A：${'这是一段需要按安全区行长自动换行并在超过三行时拆分为连续字幕的长文本，'.repeat(4)}

2
00:00:04,000 --> 00:00:06,000
说话人B：${'另一段关键结果同样需要真实字幕烧录。'.repeat(2)}`,
      },
    }))
    const candidate = bundle.extraction.candidates[0]
    const policy = bundle.extraction.subtitlePolicy
    const ass = buildCandidateAss(candidate, policy)
    expect(ass.events.length).toBeGreaterThan(candidate.subtitleLines.length)
    expect(ass.buffer.toString('utf8')).toContain('[Events]')
    expect(ass.buffer.toString('utf8')).toContain(`PlayResX: ${policy.width}`)
    for (const event of ass.events) {
      expect(event.lines.length).toBeLessThanOrEqual(policy.maxLines)
      for (const line of event.lines) expect([...line].length).toBeLessThanOrEqual(policy.maxCharsPerLine)
      expect(event.startSec).toBeGreaterThanOrEqual(0)
      expect(event.endSec).toBeLessThanOrEqual(candidate.durationSec + 0.001)
      expect(event.endSec).toBeGreaterThan(event.startSec)
    }
    expect(wrapSubtitleText('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
    expect(wrapSubtitleText('Hello everyone, this is a fictional authorized product video.', 50))
      .toEqual(['Hello everyone, this is a fictional authorized', 'product video.'])
    expect(wrapSubtitleText('supercalifragilistic word', 6)).toEqual(['superc', 'alifra', 'gilist', 'ic', 'word'])
    // Every character of the original transcript text (apart from whitespace) survives wrapping.
    const original = candidate.subtitleLines.map((line) => line.text).join('').replace(/\s+/g, '')
    const rendered = ass.events.flatMap((event) => event.lines.map((line) => line.replace(/^[^：:]{1,24}[：:]/, ''))).join('').replace(/\s+/g, '')
    expect(rendered).toBe(original)
  })

  it('enforces source license, transcript speaker rules and parameter validation', () => {
    expectError(() => buildClipPipelineImport(input({ sourceVideo: sourceVideo({ license: 'unknown' }) })), 'CLIP_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildClipPipelineImport(input({ sourceVideo: sourceVideo({ license: '未声明' }) })), 'CLIP_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildClipPipelineImport(input({ sourceVideo: sourceVideo({ licenseUrl: 'javascript:alert(1)' }) })), 'CLIP_PIPELINE_LICENSE_REQUIRED')
    expectError(() => buildClipPipelineImport(input({ sourceVideo: sourceVideo({ probe: { ...sourceVideo().probe, hasAudio: false, audioCodec: '' } }) })), 'CLIP_PIPELINE_SOURCE_INVALID')
    expectError(() => buildClipPipelineImport(input({ sourceVideo: sourceVideo({ resolved: { ...sourceVideo().resolved, kind: 'document', mimeType: 'text/plain' } }) })), 'CLIP_PIPELINE_SOURCE_INVALID')
    expectError(() => buildClipPipelineImport(input({ transcriptSource: undefined as unknown as BuildClipPipelineImportInput['transcriptSource'] })), 'CLIP_PIPELINE_TRANSCRIPT_REQUIRED')
    expectError(() => buildClipPipelineImport(input({ requestedProvider: 'remote-generated' })), 'CLIP_PIPELINE_PROVIDER_UNAVAILABLE')
    expectError(() => buildClipPipelineImport(input({ capabilities: { ...CAPABILITIES, localRenderAvailable: false, localRenderReason: '未检测到 FFmpeg' } })), 'CLIP_PIPELINE_TEMPLATE_UNAVAILABLE')
    expectError(() => buildClipPipelineImport(input({ aspectRatio: '4:3' })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ fps: 31 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ fps: 23.5 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ candidateCount: 1 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ candidateCount: 5 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ minClipDurationSec: 1 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ maxClipDurationSec: 31 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ minClipDurationSec: 10, maxClipDurationSec: 5 })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ budget: { currency: 'CN1', capMinor: 100 } })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ budget: { currency: 'CNY', capMinor: -1 } })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ playbook: 'not-allowed' })), 'CLIP_PIPELINE_INVALID')
    expectError(() => buildClipPipelineImport(input({ pipeline: 'unknown' })), 'CLIP_PIPELINE_INVALID')

    const unlabeledSrt = '1\n00:00:00,000 --> 00:00:02,500\n第一段没有标注说话人。\n\n2\n00:00:02,500 --> 00:00:05,000\n第二段也没有标注。\n\n3\n00:00:05,000 --> 00:00:07,500\n第三段没有标注。\n\n4\n00:00:07,500 --> 00:00:10,000\n第四段没有标注。'
    const factory = buildClipPipelineImport(input({
      transcriptSource: {
        originHint: 'provided_srt',
        sourceName: 'unlabeled.srt',
        sourceAssetId: null,
        sourceSha256: 'c'.repeat(64),
        text: unlabeledSrt,
      },
    }))
    expect(factory.extraction.transcript.speakerLabelsComplete).toBe(false)
    expect(factory.extraction.transcript.segments.every((segment) => segment.speaker === '未标注' && !segment.speakerLabeled)).toBe(true)
    expect(factory.extraction.warnings.join(' ')).toContain('未自动推测或编造说话人')
    expectError(() => buildClipPipelineImport(input({
      pipeline: 'podcast-repurpose',
      manifest: manifest('podcast-repurpose'),
      transcriptSource: {
        originHint: 'provided_srt',
        sourceName: 'unlabeled.srt',
        sourceAssetId: null,
        sourceSha256: 'c'.repeat(64),
        text: unlabeledSrt,
      },
    })), 'CLIP_PIPELINE_TRANSCRIPT_INVALID')
  })

  it('redacts sensitive strings from title, source metadata and transcript text', () => {
    const secret = 'sk-' + 'test1234567890abcdefSECRET'
    const bundle = buildClipPipelineImport(input({
      title: `切片 ${secret}`,
      sourceVideo: sourceVideo({ author: `作者 ${secret}`, usageNotes: `授权 ${secret}` }),
      transcriptSource: {
        originHint: 'provided_srt',
        sourceName: 'long.srt',
        sourceAssetId: 'asset-srt-1',
        sourceSha256: 'c'.repeat(64),
        text: SRT.replace('大家好', `大家好 ${secret}`),
      },
    }))
    expect(JSON.stringify(bundle.extraction)).not.toContain(secret)
    expect(JSON.stringify(bundle.source)).not.toContain(secret)
    expect(bundle.extraction.redactionCount).toBeGreaterThanOrEqual(3)
    expect(bundle.extraction.transcript.segments[0].text).toContain('[密钥已遮蔽]')
    expect(bundle.extraction.warnings.join(' ')).toContain('自动脱敏')
  })
})
