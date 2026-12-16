import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from '../storage/database'
import { AssetRepository } from '../storage/assetRepository'
import { VideoProjectRepository } from '../storage/videoProjectRepository'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'
import { ReferenceAnalysisError, ReferenceAnalysisService } from './ReferenceAnalysisService'

const roots: string[] = []
const databases: PaipiangeDatabase[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(() => {
  for (const database of databases.splice(0)) database.close()
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})

function tempRoot(): string {
  const root = join(tmpdir(), `paipiange-reference-service-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

interface TestContext {
  root: string
  repo: VideoProjectRepository
  assets: AssetRepository
  workspace: ReturnType<typeof createSyntheticWorkspace>['workspace']
}

async function setup(overrides: Partial<ConstructorParameters<typeof ReferenceAnalysisService>[0]> = {}): Promise<TestContext & { service: ReferenceAnalysisService }> {
  const root = tempRoot()
  const database = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  databases.push(database)
  const repo = new VideoProjectRepository(database.db)
  const assets = new AssetRepository(database.db, database.paths)
  const { workspace } = createSyntheticWorkspace(root)
  const service = new ReferenceAnalysisService({ repo, workspace, assets, ...overrides })
  return { root, repo, assets, workspace, service }
}

function makeRichVideo(root: string): Buffer {
  const srt = join(root, 'subs.srt')
  writeFileSync(srt, [
    '1',
    '00:00:00,500 --> 00:00:02,000',
    '第一段字幕',
    '',
    '2',
    '00:00:02,500 --> 00:00:05,500',
    'Second subtitle line',
    '',
  ].join('\n'), 'utf8')
  const target = join(root, 'rich-reference.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=white:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-i', srt,
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
    '-map', '[v]', '-map', '3:a', '-map', '4:s',
    '-c:v', 'libx264', '-preset', 'veryfast', '-r', '30',
    '-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=chi',
    '-t', '6', target,
  ], { stdio: 'pipe' })
  return readFileSync(target)
}

function makeBareVideo(root: string): Buffer {
  const target = join(root, 'bare-reference.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=2',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast',
    '-movflags', '+faststart', target,
  ], { stdio: 'pipe' })
  return readFileSync(target)
}

function saveVideoAsset(assets: AssetRepository, bytes: Buffer, name = 'reference.mp4'): { id: string; name: string } {
  const record = assets.save({ kind: 'file', name, mimeType: 'video/mp4', data: bytes })
  return { id: record.id, name: record.name }
}

describe('ReferenceAnalysisService (T45 local ffmpeg analysis)', () => {
  it('analyzes a real authorized local video, extracts keyframes/transcript/rhythm and builds 3 zero-cost concepts', async () => {
    const context = await setup()
    const richVideo = makeRichVideo(context.root)
    const asset = saveVideoAsset(context.assets, richVideo)

    await expect(context.service.analyze({
      projectTitle: '未授权',
      briefText: '测试 brief',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '本地参考',
      rightsNote: '   ',
    })).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_UNAUTHORIZED' })

    const { extraction, files } = await context.service.analyze({
      projectTitle: '参考视频分析测试',
      briefText: '用参考节奏做一条新品预热短片',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '授权参考片',
      rightsNote: '已获得作者书面授权用于本地节奏分析',
      sourceLicense: 'CC-BY-4.0',
      sourceAttribution: '测试作者',
    })

    expect(extraction.version).toBe('1.0')
    expect(extraction.projectTitle).toBe('参考视频分析测试')
    expect(extraction.source.mode).toBe('asset')
    expect(extraction.source.assetId).toBe(asset.id)
    expect(extraction.source.fileName).toBe('reference.mp4')
    expect(extraction.source.mimeType).toBe('video/mp4')
    expect(extraction.source.sha256).toBe(sha256(richVideo))
    expect(extraction.source.sizeBytes).toBe(richVideo.length)
    expect(extraction.source.rights).toEqual({
      confirmed: true,
      note: '已获得作者书面授权用于本地节奏分析',
      license: 'CC-BY-4.0',
      attribution: '测试作者',
    })
    expect(extraction.source.downloaded).toBe(false)
    expect(extraction.source.remoteFetchUsed).toBe(false)
    expect(extraction.source.remoteCalls).toBe(0)
    expect(extraction.source.networkUsed).toBe(false)
    expect(extraction.paidCalls).toBe(false)
    expect(extraction.remoteFetchUsed).toBe(false)
    expect(extraction.remoteCalls).toBe(0)
    expect(extraction.networkUsed).toBe(false)

    expect(extraction.report.method).toBe('local_ffprobe_ffmpeg')
    expect(extraction.report.analystSkill).toBe('video-reference-analyst')
    expect(extraction.report.noFrameByFramePromise).toBe(true)
    expect(extraction.report.paidCalls).toBe(false)
    expect(extraction.report.networkUsed).toBe(false)
    expect(extraction.report.remoteCalls).toBe(0)
    expect(extraction.report.media).toMatchObject({
      width: 640,
      height: 360,
      aspectRatio: '16:9',
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      hasEmbeddedSubtitle: true,
    })
    expect(extraction.report.media.durationSec).toBeGreaterThan(5.5)
    expect(extraction.report.media.durationSec).toBeLessThan(6.6)

    expect(extraction.report.shots.detectionMethod).toBe('scene_detect')
    expect(extraction.report.shots.count).toBeGreaterThanOrEqual(3)
    expect(extraction.report.shots.cutTimestamps.length).toBe(extraction.report.shots.count - 1)
    expect(extraction.report.shots.items.length).toBe(extraction.report.shots.count)
    expect(extraction.report.shots.averageSec).toBeGreaterThan(0)

    expect(extraction.report.keyframes.length).toBeGreaterThanOrEqual(2)
    for (const keyframe of extraction.report.keyframes) {
      expect(keyframe.fileName).toMatch(/^kf-\d+\.jpg$/)
      expect(keyframe.relativePath).toBe(`reference/frames/${keyframe.fileName}`)
      expect(keyframe.width).toBe(640)
      expect(keyframe.height).toBe(360)
      expect(keyframe.timecode).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3}$/)
      const bytes = files.get(keyframe.relativePath)
      expect(bytes).toBeInstanceOf(Buffer)
      expect(sha256(bytes as Buffer)).toBe(keyframe.sha256)
      expect((bytes as Buffer).length).toBe(keyframe.sizeBytes)
    }
    expect(extraction.report.contactSheet).not.toBeNull()
    const sheet = extraction.report.contactSheet!
    expect(sheet.fileName).toBe('contact-sheet.jpg')
    expect(sheet.relativePath).toBe('reference/contact-sheet.jpg')
    expect(files.has(sheet.relativePath)).toBe(true)
    expect(sha256(files.get(sheet.relativePath) as Buffer)).toBe(sheet.sha256)

    expect(extraction.report.rhythm.audioAnalyzed).toBe(true)
    expect(extraction.report.rhythm.bpm).not.toBeNull()
    expect(extraction.report.rhythm.bpm as number).toBeGreaterThan(60)
    expect(extraction.report.rhythm.energyCurve.length).toBeGreaterThan(1)
    expect(extraction.report.rhythm.recommendedPacingMode).toBe('dynamic')

    expect(extraction.report.transcript.status).toBe('extracted')
    expect(extraction.report.transcript.origin).toBe('embedded_subtitle')
    expect(extraction.report.transcript.segmentCount).toBe(2)
    expect(extraction.report.transcript.segments.map((item) => item.text)).toEqual(['第一段字幕', 'Second subtitle line'])
    expect(extraction.report.transcript.text).toContain('第一段字幕')
    expect(extraction.report.transcript.text).toContain('Second subtitle line')
    expect(extraction.report.transcript.segments[0].startSec).toBeCloseTo(0.5, 2)
    expect(files.has('reference/transcript.srt')).toBe(true)

    expect(extraction.report.fiveAspect.method).toBe('local_telemetry_only')
    expect(extraction.report.fiveAspect.manualReviewRequired).toBe(true)
    expect(extraction.report.fiveAspect.note).toContain('未调用')

    expect(extraction.concepts).toHaveLength(3)
    expect(extraction.concepts.map((item) => item.id)).toEqual(['concept-structure', 'concept-treatment', 'concept-counter'])
    for (const concept of extraction.concepts) {
      expect(concept.noFrameByFrameCopy).toBe(true)
      expect(concept.durationSec).toBe(12)
      expect(concept.estimatedCost.currency).toBe('CNY')
      expect(concept.estimatedCost.totalMinor).toBe(0)
      expect(concept.estimatedCost.paidCalls).toBe(false)
      expect(concept.estimatedCost.lines.length).toBeGreaterThan(0)
      expect(concept.storyBeats.length).toBe(4)
      expect(concept.inspiredBy.length).toBeGreaterThan(0)
    }
    expect(extraction.concepts.filter((item) => item.creativeTwist.includes('新品预热')).length).toBeGreaterThanOrEqual(2)
    expect(new Set(extraction.concepts.map((item) => item.creativeTwist)).size).toBe(3)

    expect(extraction.preview.requestedUpstreamSampleFirst).toBe(true)
    expect(extraction.preview.durationSec).toBe(12)
    expect(extraction.preview.noFrameByFrameCopy).toBe(true)
    expect(extraction.preview.conceptIds).toEqual(extraction.concepts.map((item) => item.id))

    expect(extraction.warnings.length).toBeGreaterThan(0)
    const reportFile = files.get('reference/reference-analysis.json')
    expect(reportFile).toBeInstanceOf(Buffer)
    expect(JSON.parse((reportFile as Buffer).toString('utf8'))).toMatchObject({
      method: 'local_ffprobe_ffmpeg',
      analystSkill: 'video-reference-analyst',
      paidCalls: false,
    })
  }, 60_000)

  it('falls back to provided transcript and honest not_available when subtitle is absent', async () => {
    const context = await setup()
    const barVideo = makeBareVideo(context.root)
    const asset = saveVideoAsset(context.assets, barVideo, 'bare.mp4')

    const provided = await context.service.analyze({
      projectTitle: '提供转录',
      briefText: '测试 brief',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '本地测试',
      rightsNote: '自有素材',
      transcriptText: '第一句转录\n第二句转录\n第三句转录',
    })
    expect(provided.extraction.report.transcript.status).toBe('extracted')
    expect(provided.extraction.report.transcript.origin).toBe('provided_transcript')
    expect(provided.extraction.report.transcript.segmentCount).toBe(3)
    expect(provided.extraction.report.transcript.segments[0]).toMatchObject({ startSec: null, endSec: null, text: '第一句转录' })
    expect(provided.extraction.report.transcript.language).toBe('zh-CN')
    expect(provided.files.has('reference/transcript-provided.txt')).toBe(true)

    const missing = await context.service.analyze({
      projectTitle: '无字幕',
      briefText: '测试 brief',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '本地测试',
      rightsNote: '自有素材',
    })
    expect(missing.extraction.report.transcript.status).toBe('not_available')
    expect(missing.extraction.report.transcript.origin).toBe('none')
    expect(missing.extraction.report.transcript.segmentCount).toBe(0)
    expect(missing.extraction.report.transcript.reason).toContain('付费')
    expect(missing.extraction.report.rhythm.audioAnalyzed).toBe(false)
    expect(missing.extraction.report.rhythm.note).toContain('无音轨')
    expect(missing.extraction.warnings.some((item) => item.includes('付费语音识别'))).toBe(true)
    expect(missing.extraction.warnings.some((item) => item.includes('没有音轨'))).toBe(true)
    expect(missing.extraction.concepts).toHaveLength(3)
    expect(missing.extraction.source.sha256).toBe(sha256(barVideo))
  }, 60_000)

  it('rejects non-video or missing assets and invalid analyze inputs without remote calls', async () => {
    const context = await setup()
    const image = context.assets.save({ kind: 'image', name: 'x.png', mimeType: 'image/png', data: Buffer.from('not-a-video') })
    await expect(context.service.analyze({
      projectTitle: 't', briefText: 'b', sourceMode: 'asset', assetId: image.id,
      sourceLabel: 's', rightsNote: 'a',
    })).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
    await expect(context.service.analyze({
      projectTitle: 't', briefText: 'b', sourceMode: 'asset', assetId: 'missing',
      sourceLabel: 's', rightsNote: 'a',
    })).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
    await expect(context.service.analyze({
      projectTitle: 't', briefText: '   ', sourceMode: 'asset', assetId: image.id,
      sourceLabel: 's', rightsNote: 'a',
    })).rejects.toMatchObject({ code: 'REFERENCE_INVALID' })
  })

  it('validates remote URLs, refuses unauthenticated downloads and only downloads authorized https videos', async () => {
    const bareVideo = makeBareVideo(tempRoot())
    const fetched: Array<{ url: string; redirect: string | undefined }> = []
    const respond = (status: number, body?: Buffer, headers: Record<string, string> = {}) => new Response(
      body ? new Uint8Array(body) : null,
      { status, headers },
    )
    let nextResponse: () => Response = () => respond(401)
    const lookupCalls: string[] = []
    let lookupAddress = '93.184.216.34'
    const context = await setup({
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        fetched.push({ url, redirect: init?.redirect })
        return nextResponse()
      }) as typeof fetch,
      lookupHost: async (hostname: string) => {
        lookupCalls.push(hostname)
        return [{ address: lookupAddress }]
      },
    })
    const baseInput = {
      projectTitle: '链接测试',
      briefText: '测试 brief',
      sourceMode: 'url' as const,
      sourceLabel: '授权链接',
      rightsNote: '作者公开授权',
    }

    for (const badUrl of [
      'http://example.com/a.mp4',
      'https://user:pass@example.com/a.mp4',
      'https://localhost/a.mp4',
      'https://demo.local/a.mp4',
      'https://service.internal/a.mp4',
      'https://127.0.0.1/a.mp4',
      'https://10.0.0.8/a.mp4',
      'https://192.168.1.8/a.mp4',
      'https://[::1]/a.mp4',
      'not-a-url',
    ]) {
      await expect(context.service.analyze({ ...baseInput, sourceUrl: badUrl }))
        .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
    }
    expect(fetched).toHaveLength(0)

    lookupAddress = '10.0.0.7'
    await expect(context.service.analyze({ ...baseInput, sourceUrl: 'https://private.example.com/a.mp4' }))
      .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
    expect(fetched).toHaveLength(0)
    expect(lookupCalls).toContain('private.example.com')

    lookupAddress = '93.184.216.34'
    nextResponse = () => respond(401)
    await expect(context.service.analyze({ ...baseInput, sourceUrl: 'https://media.example.com/ref.mp4' }))
      .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_UNAUTHORIZED' })
    expect(fetched).toHaveLength(1)
    expect(fetched[0]).toEqual({ url: 'https://media.example.com/ref.mp4', redirect: 'manual' })

    fetched.length = 0
    nextResponse = () => respond(403, bareVideo)
    await expect(context.service.analyze({ ...baseInput, sourceUrl: 'https://media.example.com/ref.mp4' }))
      .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_UNAUTHORIZED' })
    expect(fetched).toHaveLength(1)

    fetched.length = 0
    nextResponse = () => respond(500)
    await expect(context.service.analyze({ ...baseInput, sourceUrl: 'https://media.example.com/ref.mp4' }))
      .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_AUTH_FAILED' })

    fetched.length = 0
    nextResponse = () => respond(302, undefined, { location: 'https://127.0.0.1/internal.mp4' })
    await expect(context.service.analyze({ ...baseInput, sourceUrl: 'https://media.example.com/ref.mp4' }))
      .rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
    expect(fetched).toHaveLength(1)

    fetched.length = 0
    nextResponse = () => respond(200, bareVideo, { 'content-length': String(bareVideo.length) })
    const success = await context.service.analyze({ ...baseInput, sourceUrl: 'https://media.example.com/authorized.mp4' })
    expect(success.extraction.source.mode).toBe('url')
    expect(success.extraction.source.url).toBe('https://media.example.com/authorized.mp4')
    expect(success.extraction.source.assetId).toBeNull()
    expect(success.extraction.source.fileName).toBe('authorized.mp4')
    expect(success.extraction.source.downloaded).toBe(true)
    expect(success.extraction.source.remoteFetchUsed).toBe(true)
    expect(success.extraction.source.remoteCalls).toBe(1)
    expect(success.extraction.source.networkUsed).toBe(true)
    expect(success.extraction.remoteCalls).toBe(1)
    expect(success.extraction.report.remoteCalls).toBe(1)
    expect(success.extraction.report.networkUsed).toBe(true)
    expect(success.extraction.report.paidCalls).toBe(false)
    expect(success.extraction.warnings.some((item) => item.includes('已按授权下载远程参考视频'))).toBe(true)
    expect(success.extraction.source.sha256).toBe(sha256(bareVideo))
  }, 60_000)

  it('enforces download size/empty limits', async () => {
    const body = Buffer.from('tiny-but-not-video')
    const context = await setup({
      maxDownloadBytes: 10,
      lookupHost: async () => [{ address: '93.184.216.34' }],
      fetchImpl: (async () => new Response(new Uint8Array(body), { status: 200 })) as typeof fetch,
    })
    const input = {
      projectTitle: 't', briefText: 'b', sourceMode: 'url' as const, sourceUrl: 'https://media.example.com/a.mp4',
      sourceLabel: 's', rightsNote: 'a',
    }
    await expect(context.service.analyze(input)).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })

    const emptyContext = await setup({
      lookupHost: async () => [{ address: '93.184.216.34' }],
      fetchImpl: (async () => new Response(new Uint8Array(0), { status: 200 })) as typeof fetch,
    })
    await expect(emptyContext.service.analyze(input)).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_INVALID' })
  })

  it('renders an approved 12s H.264/AAC concept preview from real keyframes with verifiable sources and media delivery', async () => {
    const context = await setup()
    const richVideo = makeRichVideo(context.root)
    const asset = saveVideoAsset(context.assets, richVideo)
    const { extraction, files } = await context.service.analyze({
      projectTitle: 'Preview Test',
      briefText: '用参考节奏做一条新品预热短片',
      sourceMode: 'asset',
      assetId: asset.id,
      sourceLabel: '授权参考片',
      rightsNote: '已获得书面授权',
    })
    const project = context.repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
    context.service.materialize(project.id, extraction, files)
    context.repo.saveProjectReferenceAnalysis({
      projectId: project.id,
      sourceKey: `reference:${extraction.source.sha256.slice(0, 16)}`,
      sourceHash: extraction.source.sha256,
      extraction,
    })

    const projectDir = context.workspace.getProjectDir(project.id)
    expect(existsSync(join(projectDir, 'reference', 'reference-analysis.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'reference', 'analysis-extraction.json'))).toBe(true)
    for (const keyframe of extraction.report.keyframes) {
      expect(existsSync(join(projectDir, ...keyframe.relativePath.split('/')))).toBe(true)
    }

    expect(context.service.getPreviewOptions()).toMatchObject({
      rendererAvailable: true,
      rendererReason: null,
      previewDurationSec: 12,
    })

    await expect(context.service.renderPreview({
      projectId: project.id, extraction, conceptId: 'concept-structure', approved: false,
    })).rejects.toMatchObject({ code: 'REFERENCE_PLAN_NOT_APPROVED' })
    expect(context.repo.getProjectReferencePreview(project.id)).toBeNull()

    const state = await context.service.renderPreview({
      projectId: project.id, extraction, conceptId: 'concept-structure', approved: true,
    })
    expect(state.status).toBe('succeeded')
    expect(state.approved).toBe(true)
    expect(state.error).toBeNull()
    expect(state.noFrameByFrameCopy).toBe(true)
    expect(state.paidCalls).toBe(false)
    expect(state.remoteCalls).toBe(0)
    expect(state.networkUsed).toBe(false)
    expect(state.planHash).toMatch(/^[a-f0-9]{64}$/)
    expect(state.planHash).toBe(context.service.computePlanHash(extraction, 'concept-structure'))
    const output = state.output!
    expect(output.path).toBe('renders/reference-preview/preview-concept-structure.mp4')
    expect(output.sourcesPath).toBe('renders/reference-preview/preview-concept-structure.sources.json')
    expect(output.fileName).toBe('reference-preview-preview-test-concept-structure.mp4')
    expect(output.mimeType).toBe('video/mp4')
    expect(output.width).toBe(1280)
    expect(output.height).toBe(720)
    expect(output.fps).toBe(30)
    expect(output.videoCodec).toBe('h264')
    expect(output.audioCodec).toBe('aac')
    expect(output.hasAudio).toBe(true)
    expect(output.subtitlesBurnedIn).toBe(true)
    expect(output.noFrameByFrameCopy).toBe(true)
    expect(output.paidCalls).toBe(false)
    expect(output.keyframeCount).toBeGreaterThanOrEqual(2)
    expect(output.sourceSha256).toBe(extraction.source.sha256)
    expect(output.durationSeconds).toBeGreaterThan(11.7)
    expect(output.durationSeconds).toBeLessThan(12.4)

    const outputAbs = join(projectDir, 'renders', 'reference-preview', 'preview-concept-structure.mp4')
    const outputBytes = readFileSync(outputAbs)
    expect(outputBytes.length).toBe(output.sizeBytes)
    expect(sha256(outputBytes)).toBe(output.sha256)
    expect(outputBytes.length).toBeGreaterThan(20_000)

    const probed = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', outputAbs,
    ], { encoding: 'utf8' })) as {
      format: { duration: string }
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>
    }
    const videoStream = probed.streams.find((stream) => stream.codec_type === 'video')
    const audioStream = probed.streams.find((stream) => stream.codec_type === 'audio')
    expect(videoStream).toMatchObject({ codec_name: 'h264', width: 1280, height: 720 })
    expect(audioStream).toMatchObject({ codec_name: 'aac' })
    expect(Number(probed.format.duration)).toBeGreaterThan(11.7)
    expect(Number(probed.format.duration)).toBeLessThan(12.4)

    const sources = JSON.parse(readFileSync(join(projectDir, 'renders', 'reference-preview', 'preview-concept-structure.sources.json'), 'utf8')) as Record<string, unknown>
    expect(sources).toMatchObject({
      projectId: project.id,
      planHash: state.planHash,
      previewDurationSec: 12,
      declarations: {
        visualPolicy: 'real_reference_keyframes_only',
        noFrameByFrameCopy: true,
        frameByFrameCopy: false,
        inspirationOnly: true,
        paidCalls: false,
        remoteCalls: 0,
        networkUsed: false,
      },
    })
    const selected = sources.selectedKeyframes as Array<{ keyframeId: string; sha256: string }>
    expect(selected.length).toBeGreaterThanOrEqual(2)
    expect(selected.map((item) => item.sha256)).toEqual(extraction.report.keyframes.map((item) => item.sha256))
    expect(existsSync(join(projectDir, 'renders', 'reference-preview', 'preview-concept-structure.ass'))).toBe(true)

    const persisted = context.repo.getProjectReferencePreview(project.id)
    expect(persisted?.state.status).toBe('succeeded')
    expect(persisted?.output?.sha256).toBe(output.sha256)

    const full = context.service.getPreviewMedia(project.id)
    expect(full.status).toBe(200)
    expect(full.headers['Content-Type']).toBe('video/mp4')
    expect(full.headers['Accept-Ranges']).toBe('bytes')
    expect(full.body.length).toBe(outputBytes.length)

    const range = context.service.getPreviewMedia(project.id, { rangeHeader: 'bytes=0-99' })
    expect(range.status).toBe(206)
    expect(range.body.length).toBe(100)
    expect(range.body.equals(outputBytes.subarray(0, 100))).toBe(true)
    expect(range.headers['Content-Range']).toBe(`bytes 0-99/${outputBytes.length}`)

    const head = context.service.getPreviewMedia(project.id, { head: true })
    expect(head.status).toBe(200)
    expect(head.body.length).toBe(0)
    expect(head.headers['Content-Length']).toBe(String(outputBytes.length))

    const invalidRange = context.service.getPreviewMedia(project.id, { rangeHeader: `bytes=${outputBytes.length + 10}-` })
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers['Content-Type']).toContain('application/json')
    expect(JSON.parse(invalidRange.body.toString('utf8'))).toMatchObject({ totalBytes: outputBytes.length })

    const download = context.service.getPreviewMedia(project.id, { download: true })
    expect(download.status).toBe(200)
    expect(download.headers['Content-Disposition']).toContain('attachment; filename=')
    expect(download.body.equals(outputBytes)).toBe(true)

    // 另一个概念也能独立渲染并复用同一关键帧校验
    const second = await context.service.renderPreview({
      projectId: project.id, extraction, conceptId: 'concept-counter', approved: true,
    })
    expect(second.status).toBe('succeeded')
    expect(second.output?.conceptId).toBe('concept-counter')
    expect(second.output?.path).toBe('renders/reference-preview/preview-concept-counter.mp4')
    expect(second.planHash).not.toBe(state.planHash)

    // 关键帧与联系表路由校验来源 sha
    const frame = extraction.report.keyframes[0]
    const assetResult = context.service.getReferenceAsset(project.id, frame.fileName)
    expect(assetResult.status).toBe(200)
    expect(assetResult.headers['Content-Type']).toBe('image/jpeg')
    expect(assetResult.body.length).toBe(frame.sizeBytes)
    expect(sha256(assetResult.body)).toBe(frame.sha256)
    const assetHead = context.service.getReferenceAsset(project.id, frame.fileName, { head: true })
    expect(assetHead.status).toBe(200)
    expect(assetHead.body.length).toBe(0)
    const sheetResult = context.service.getReferenceAsset(project.id, extraction.report.contactSheet!.fileName)
    expect(sheetResult.status).toBe(200)
    expect(sha256(sheetResult.body)).toBe(extraction.report.contactSheet!.sha256)
    expect(() => context.service.getReferenceAsset(project.id, 'missing.jpg')).toThrowError(ReferenceAnalysisError)
    try {
      context.service.getReferenceAsset(project.id, 'missing.jpg')
    } catch (error) {
      expect((error as ReferenceAnalysisError).code).toBe('REFERENCE_KEYFRAME_MISSING')
    }
    try {
      context.service.getReferenceAsset(project.id, '../evil.jpg')
    } catch (error) {
      expect((error as ReferenceAnalysisError).code).toBe('REFERENCE_INVALID')
    }

    // 篡改关键帧后路由与渲染都必须拒绝
    const frameAbs = join(projectDir, ...frame.relativePath.split('/'))
    writeFileSync(frameAbs, Buffer.from([0xff, 0xd8, 0xff, 0x00]))
    try {
      context.service.getReferenceAsset(project.id, frame.fileName)
      throw new Error('expected rejection')
    } catch (error) {
      expect(error).toBeInstanceOf(ReferenceAnalysisError)
      expect((error as ReferenceAnalysisError).code).toBe('REFERENCE_KEYFRAME_MISSING')
    }
    await expect(context.service.renderPreview({
      projectId: project.id, extraction, conceptId: 'concept-treatment', approved: true,
    })).rejects.toMatchObject({ code: 'REFERENCE_KEYFRAME_MISSING' })

    // 删除关键帧后同样拒绝
    rmSync(frameAbs)
    await expect(context.service.renderPreview({
      projectId: project.id, extraction, conceptId: 'concept-treatment', approved: true,
    })).rejects.toMatchObject({ code: 'REFERENCE_KEYFRAME_MISSING' })
  }, 120_000)
})
