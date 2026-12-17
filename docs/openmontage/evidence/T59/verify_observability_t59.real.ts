import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PaipiangeDatabase } from '../../../../src/host/storage/database'
import { VideoProjectRepository } from '../../../../src/host/storage/videoProjectRepository'
import {
  OpenMontageDiagnosticsService,
  OpenMontageResourceError,
  OpenMontageResourceGuard,
} from '../../../../src/host/openmontage/OpenMontageObservability'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../../../src/shared/openmontage/types'

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function ffmpegVersion(): string {
  const firstLine = execFileSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 15_000 })
    .split(/\r?\n/)[0]
    ?.trim() ?? ''
  return firstLine
}

function probe(filePath: string) {
  const raw = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration,size',
    '-of', 'json',
    filePath,
  ], { encoding: 'utf8', timeout: 30_000 })
  const parsed = JSON.parse(raw) as {
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }>
    format?: { duration?: string; size?: string }
  }
  const video = parsed.streams?.find((stream) => stream.codec_type === 'video')
  const audio = parsed.streams?.find((stream) => stream.codec_type === 'audio')
  return {
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    frameRate: String(video?.r_frame_rate ?? ''),
    videoCodec: String(video?.codec_name ?? ''),
    audioCodec: String(audio?.codec_name ?? ''),
    durationSeconds: Number(parsed.format?.duration ?? 0),
    sizeBytes: Number(parsed.format?.size ?? 0),
  }
}

it('records a real local FFmpeg benchmark, real diagnostics and real resource abort', async () => {
  const root = join(tmpdir(), `paipiange-t59-benchmark-${randomUUID()}`)
  const exportsDir = join(root, 'openmontage', 'exports')
  const projectsDir = join(root, 'openmontage', 'projects')
  const logsDir = join(root, 'openmontage', 'logs')
  const backupsDir = join(root, 'openmontage', 'backups')
  mkdirSync(exportsDir, { recursive: true })
  mkdirSync(projectsDir, { recursive: true })
  mkdirSync(logsDir, { recursive: true })
  mkdirSync(backupsDir, { recursive: true })

  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  try {
    const repo = new VideoProjectRepository(storage.db)
    const project = repo.createProject({
      title: 'T59 本地基准项目',
      pipeline: 'animated-explainer',
      engineCommit: OPENMONTAGE_ENGINE_COMMIT,
      settings: { budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true } },
    })

    const taskParameters = {
      width: 1280,
      height: 720,
      fps: 24,
      durationSeconds: 2,
      videoEncoder: 'libx264',
      preset: 'ultrafast',
      pixelFormat: 'yuv420p',
      audioCodec: 'aac',
      audioBitrate: '64k',
      source: 'lavfi testsrc2 + sine 440Hz',
    }
    const outputPath = join(exportsDir, 'benchmark-preview.mp4')
    const ffmpegArgs = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc2=size=${taskParameters.width}x${taskParameters.height}:rate=${taskParameters.fps}:duration=${taskParameters.durationSeconds}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${taskParameters.durationSeconds}`,
      '-c:v', taskParameters.videoEncoder, '-preset', taskParameters.preset, '-pix_fmt', taskParameters.pixelFormat,
      '-c:a', taskParameters.audioCodec, '-b:a', taskParameters.audioBitrate,
      '-shortest', '-movflags', '+faststart', outputPath,
    ]
    const startedAt = performance.now()
    execFileSync('ffmpeg', ffmpegArgs, { stdio: 'ignore', timeout: 60_000 })
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt))
    const output = readFileSync(outputPath)
    const outputStats = statSync(outputPath)
    const probed = probe(outputPath)
    expect(probed).toMatchObject({
      width: taskParameters.width,
      height: taskParameters.height,
      frameRate: '24/1',
      videoCodec: 'h264',
      audioCodec: 'aac',
    })
    expect(probed.durationSeconds).toBeGreaterThan(1.5)
    expect(probed.sizeBytes).toBe(outputStats.size)

    const outputSha256 = sha256(output)
    const sourceSha256 = sha256(Buffer.from(JSON.stringify(taskParameters), 'utf8'))
    repo.appendEvent({
      projectId: project.id,
      eventType: 'render.preview.created',
      payload: { runtime: 'local-ffmpeg', benchmark: true },
    })
    repo.appendEvent({
      projectId: project.id,
      eventType: 'performance.operation',
      payload: { operation: 'project.render.preview', durationMs, ok: true, cached: false },
    })
    repo.createRenderOutput({
      projectId: project.id,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '本地基准预览',
      width: probed.width,
      height: probed.height,
      durationSeconds: probed.durationSeconds,
      mimeType: 'video/mp4',
      fileName: 'benchmark-preview.mp4',
      relativePath: 'benchmark-preview.mp4',
      sizeBytes: outputStats.size,
      sha256: outputSha256,
      sourceSha256,
    })

    const guard = new OpenMontageResourceGuard({ storageRoot: root, targetDir: exportsDir })
    const service = new OpenMontageDiagnosticsService({
      repo,
      storageRoot: root,
      resourceGuard: guard,
      projectsDir,
      exportsDir,
      logsDir,
      backupsDir,
      usageLogPath: null,
    })
    const diagnostics = await service.diagnose(project.id)
    const serializedDiagnostics = JSON.stringify(diagnostics)
    expect(serializedDiagnostics).not.toContain(root)
    expect(serializedDiagnostics).not.toContain('T59 本地基准项目')
    expect(serializedDiagnostics).not.toContain('benchmark-preview.mp4')
    expect(diagnostics.telemetry).toMatchObject({
      externalTransmission: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    })
    expect(diagnostics.privacy).toMatchObject({
      redacted: true,
      containsAbsolutePaths: false,
      sensitiveValuesRedacted: true,
    })
    expect(diagnostics.operations).toEqual([
      expect.objectContaining({
        operation: 'project.render.preview',
        count: 1,
        okCount: 1,
        failureCount: 0,
        avgDurationMs: durationMs,
        maxDurationMs: durationMs,
      }),
    ])
    expect(diagnostics.storage.renderOutputs).toMatchObject({ count: 1, totalBytes: outputStats.size })
    expect(diagnostics.storage.roots.find((item) => item.key === 'exports')).toMatchObject({
      exists: true,
      files: 1,
      bytes: outputStats.size,
    })
    expect(diagnostics.costs.entryCount).toBe(0)
    expect(diagnostics.commercialization.remoteWorker).toMatchObject({
      state: 'reserved',
      enabled: false,
      forcedCloud: false,
      networkUsed: false,
    })

    const lowGuard = new OpenMontageResourceGuard({
      storageRoot: root,
      targetDir: exportsDir,
      policy: { minFreeDiskMb: 1_000_000_000, minFreeMemoryMb: 0 },
    })
    const beforeAbort = await lowGuard.check()
    let abortError: unknown
    try {
      await lowGuard.assertAvailable('project.render.preview')
    } catch (cause) {
      abortError = cause
    }
    expect(abortError).toBeInstanceOf(OpenMontageResourceError)
    const resourceError = abortError as OpenMontageResourceError
    expect(resourceError.code).toBe('INSUFFICIENT_RESOURCES')
    expect(resourceError.snapshot.issues.map((issue) => issue.code)).toContain('DISK_LOW')
    expect(JSON.stringify(resourceError.details)).not.toContain(root)

    const report = {
      version: '1.0',
      generatedAt: diagnostics.generatedAt,
      environment: {
        ...diagnostics.environment,
        ffmpeg: ffmpegVersion(),
      },
      task: {
        operation: 'project.render.preview',
        runtime: 'local-ffmpeg',
        parameters: taskParameters,
        measured: {
          durationMs,
          outputBytes: outputStats.size,
          outputSha256,
          sourceSha256,
          ffprobe: probed,
        },
        ffmpegOutputFlags: ffmpegArgs.slice(ffmpegArgs.indexOf('-c:v'), -1),
      },
      diagnostics: {
        scope: { kind: diagnostics.scope.kind },
        resources: diagnostics.resources,
        stagePerformance: diagnostics.stagePerformance,
        cache: diagnostics.cache,
        storage: diagnostics.storage,
        tokens: diagnostics.tokens,
        costs: diagnostics.costs,
        operations: diagnostics.operations,
        resourceGuard: diagnostics.resourceGuard,
        telemetry: diagnostics.telemetry,
        commercialization: diagnostics.commercialization,
        privacy: diagnostics.privacy,
        limits: diagnostics.limits,
      },
      resourceAbort: {
        operation: 'project.render.preview',
        policy: lowGuard.getPolicy(),
        realDiskFreeMb: beforeAbort.disk.freeMb,
        realDiskTotalMb: beforeAbort.disk.totalMb,
        sufficient: beforeAbort.sufficient,
        blocked: true,
        errorCode: resourceError.code,
        issueCodes: resourceError.snapshot.issues.map((issue) => issue.code),
        blockingIssueCodes: resourceError.snapshot.issues.filter((issue) => issue.blocking).map((issue) => issue.code),
        paidCalls: resourceError.details.paidCalls,
        remoteCalls: resourceError.details.remoteCalls,
      },
      checks: {
        realFfmpegOutputValid: true,
        defaultDiagnosticsTelemetryDisabled: diagnostics.telemetry.externalTransmission === false
          && diagnostics.telemetry.paidCalls === false
          && diagnostics.telemetry.remoteCalls === 0
          && diagnostics.telemetry.networkUsed === false,
        diagnosticsSanitizedNoAbsolutePaths: !serializedDiagnostics.includes(root),
        resourceAbortBlockedWithoutPaidOrRemoteCalls: resourceError.code === 'INSUFFICIENT_RESOURCES'
          && resourceError.details.paidCalls === false
          && resourceError.details.remoteCalls === 0,
      },
    }
    const reportPath = join(process.cwd(), 'docs', 'openmontage', 'evidence', 'T59', 'benchmark-report.json')
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  } finally {
    storage.close()
    rmSync(root, { recursive: true, force: true })
  }
})
