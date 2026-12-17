import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../../../src/shared/openmontage/types'
import { PaipiangeDatabase } from '../../../../src/host/storage/database'
import { VideoProjectRepository } from '../../../../src/host/storage/videoProjectRepository'
import { createSyntheticWorkspace } from '../../../../src/host/openmontage/ProjectWorkspace.fixtures'
import { RenderOutputService } from '../../../../src/host/openmontage/RenderOutputService'

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function probe(filePath: string): { width: number; height: number; durationSeconds: number; videoCodec: string; audioCodec: string } {
  const raw = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration',
    '-of', 'json',
    filePath,
  ], { encoding: 'utf8', timeout: 30_000 })
  const parsed = JSON.parse(raw) as {
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>
    format?: { duration?: string }
  }
  const video = parsed.streams?.find((stream) => stream.codec_type === 'video')
  const audio = parsed.streams?.find((stream) => stream.codec_type === 'audio')
  return {
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    durationSeconds: Number(parsed.format?.duration ?? 0),
    videoCodec: String(video?.codec_name ?? ''),
    audioCodec: String(audio?.codec_name ?? ''),
  }
}

function writeSyntheticSource(projectDir: string): string {
  const rendersDir = join(projectDir, 'renders')
  mkdirSync(rendersDir, { recursive: true })
  const target = join(rendersDir, 'source-t54-synthetic.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1.5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', target,
  ], { stdio: 'ignore', timeout: 60_000 })
  return target
}

it('renders real preview and 9:16 MP4 evidence through RenderOutputService', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'paipiange-om-t54-evidence-'))
  const evidenceDir = resolve(process.env.OPENMONTAGE_T54_EVIDENCE_DIR ?? join(process.cwd(), 'docs', 'openmontage', 'evidence', 'T54', 'real-mp4'))
  let database: Awaited<ReturnType<typeof PaipiangeDatabase.open>> | null = null
  try {
    database = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    const repo = new VideoProjectRepository(database.db)
    const project = repo.createProject({
      id: `t54-${randomUUID()}`,
      title: 'T54 真实 MP4 证据（虚构合成）',
      pipeline: 'animated-explainer',
      engineCommit: OPENMONTAGE_ENGINE_COMMIT,
    })
    const { workspace } = createSyntheticWorkspace(dataRoot)
    const projectDir = workspace.getProjectDir(project.id)
    const sourceFile = writeSyntheticSource(projectDir)
    const sourceProbe = probe(sourceFile)
    expect(sourceProbe).toMatchObject({ width: 320, height: 180, videoCodec: 'h264', audioCodec: 'aac' })

    const service = new RenderOutputService({ repo, workspace })
    const catalog = await service.getRuntimeCatalog()
    expect(catalog).toMatchObject({ defaultRuntime: 'local-ffmpeg', paidCalls: false, remoteCalls: 0, networkUsed: false })
    expect(catalog.runtimes.find((runtime) => runtime.id === 'local-ffmpeg')).toMatchObject({ verified: true, selectable: true })
    expect(catalog.runtimes.find((runtime) => runtime.id === 'hyperframes')).toMatchObject({ verified: false, selectable: false })
    expect(catalog.runtimes.find((runtime) => runtime.id === '3d')).toMatchObject({ verified: false, selectable: false })

    const preview = await service.createPreview(project.id, { runtime: 'local-ffmpeg' })
    expect(preview.reused).toBe(false)
    expect(preview.output).toMatchObject({ kind: 'preview', aspect: 'source', width: 320, height: 180, mimeType: 'video/mp4' })
    const previewReuse = await service.createPreview(project.id, { runtime: 'local-ffmpeg' })
    expect(previewReuse.reused).toBe(true)
    expect(previewReuse.output.id).toBe(preview.output.id)

    const aspect = await service.createAspectOutput(project.id, { runtime: 'local-ffmpeg', aspect: '9:16' })
    expect(aspect.reused).toBe(false)
    expect(aspect.output).toMatchObject({ kind: 'aspect', aspect: '9:16', width: 720, height: 1280, mimeType: 'video/mp4' })

    mkdirSync(evidenceDir, { recursive: true })
    const evidenceFiles: Array<{ output: typeof preview.output; fileName: string }> = [
      { output: preview.output, fileName: 'preview-320x180.mp4' },
      { output: aspect.output, fileName: 'aspect-9x16-720x1280.mp4' },
    ]
    const outputsReport: Array<Record<string, unknown>> = []
    for (const entry of evidenceFiles) {
      const sourceAbs = join(projectDir, ...entry.output.relativePath.split('/'))
      const destAbs = join(evidenceDir, entry.fileName)
      copyFileSync(sourceAbs, destAbs)
      const mediaProbe = probe(destAbs)
      expect(mediaProbe).toMatchObject({
        width: entry.output.width,
        height: entry.output.height,
        videoCodec: 'h264',
      })
      expect(Math.abs(mediaProbe.durationSeconds - entry.output.durationSeconds)).toBeLessThan(0.25)
      const digest = sha256File(destAbs)
      expect(digest).toBe(entry.output.sha256)
      expect(statSync(destAbs).size).toBe(entry.output.sizeBytes)
      outputsReport.push({
        kind: entry.output.kind,
        aspect: entry.output.aspect,
        evidenceFile: entry.fileName,
        relativePath: entry.output.relativePath,
        width: mediaProbe.width,
        height: mediaProbe.height,
        durationSeconds: Number(mediaProbe.durationSeconds.toFixed(3)),
        sizeBytes: statSync(destAbs).size,
        sha256: digest,
        sourceSha256: entry.output.sourceSha256,
        videoCodec: mediaProbe.videoCodec,
        audioCodec: mediaProbe.audioCodec,
      })
    }

    const ffmpegVersion = execFileSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 15_000 })
      .split(/\r?\n/)[0]
      ?.trim() ?? ''
    const report = {
      result: 'PASS',
      generatedAt: new Date().toISOString(),
      platform: process.platform,
      architecture: process.arch,
      ffmpegVersion,
      synthetic: true,
      runtime: 'local-ffmpeg',
      runtimeCatalog: catalog.runtimes.map((runtime) => ({
        id: runtime.id,
        implemented: runtime.implemented,
        verified: runtime.verified,
        selectable: runtime.selectable,
      })),
      source: {
        relativePath: preview.source.relativePath,
        width: preview.source.width,
        height: preview.source.height,
        durationSeconds: Number(preview.source.durationSeconds.toFixed(3)),
        sizeBytes: preview.source.sizeBytes,
        sha256: preview.source.sha256,
        videoCodec: sourceProbe.videoCodec,
        audioCodec: sourceProbe.audioCodec,
      },
      outputs: outputsReport,
      previewReusedOnRepeat: previewReuse.reused,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    }
    writeFileSync(join(evidenceDir, 'real-render-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
  } finally {
    database?.close()
    rmSync(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 120_000)
