import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../../../src/shared/openmontage/types'
import { EngineManager } from '../../../../src/host/openmontage/EngineManager'
import { PaipiangeDatabase } from '../../../../src/host/storage/database'
import { VideoProjectRepository } from '../../../../src/host/storage/videoProjectRepository'
import { createSyntheticWorkspace } from '../../../../src/host/openmontage/ProjectWorkspace.fixtures'
import { RenderOutputService } from '../../../../src/host/openmontage/RenderOutputService'
import { terminateProcessTree } from '../../../../src/host/openmontage/ProcessTree'
import { hasFfmpegTools } from '../../../../src/host/openmontage/testEnvironment'
import { describeOpenMontagePlatformSupport } from '../../../../src/shared/openmontage/platformSupport'

const hasFfmpeg = hasFfmpegTools()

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
  const target = join(rendersDir, 'source-t55-synthetic-long-chinese-name.mp4')
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1.5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', target,
  ], { stdio: 'ignore', timeout: 60_000 })
  return target
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function waitForFile(path: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(path)) return
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('fixture process did not write pid file')
}

async function waitForGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!alive(pid)) return true
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  return !alive(pid)
}

it.skipIf(process.platform !== 'win32' || !hasFfmpeg)(
  'validates Windows Chinese long paths, real render, process-tree cancel, and no-engine isolation',
  async () => {
    const base = mkdtempSync(join(tmpdir(), 'paipiange-t55-'))
    let longRoot = base
    let depth = 1
    while (longRoot.length < 125) {
      longRoot = join(longRoot, `中文长路径第${depth}层 带空格`)
      depth += 1
    }
    mkdirSync(longRoot, { recursive: true })
    const dataRoot = join(longRoot, '数据根目录')
    const evidenceDir = resolve(process.env.OPENMONTAGE_T55_EVIDENCE_DIR ?? join(process.cwd(), 'docs', 'openmontage', 'evidence', 'T55'))
    const mp4Dir = join(evidenceDir, 'real-mp4')
    let database: Awaited<ReturnType<typeof PaipiangeDatabase.open>> | null = null
    let noEngineDb: Awaited<ReturnType<typeof PaipiangeDatabase.open>> | null = null
    let childPid = 0
    let grandchildPid = 0
    try {
      expect(longRoot).toContain('中文长路径')
      expect(longRoot.length).toBeGreaterThanOrEqual(125)

      database = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
      const repo = new VideoProjectRepository(database.db)
      const project = repo.createProject({
        id: `t55-${randomUUID()}`,
        title: 'T55 Windows 中文长路径实机验证（虚构合成）',
        pipeline: 'animated-explainer',
        engineCommit: OPENMONTAGE_ENGINE_COMMIT,
      })
      const { workspace } = createSyntheticWorkspace(dataRoot)
      const projectDir = workspace.getProjectDir(project.id)
      const sourceFile = writeSyntheticSource(projectDir)
      const sourceProbe = probe(sourceFile)
      expect(sourceProbe).toMatchObject({ width: 320, height: 180, videoCodec: 'h264', audioCodec: 'aac' })
      const sourcePathLength = sourceFile.length
      expect(sourcePathLength).toBeGreaterThan(200)

      const service = new RenderOutputService({ repo, workspace })
      const catalog = await service.getRuntimeCatalog()
      expect(catalog).toMatchObject({ defaultRuntime: 'local-ffmpeg', paidCalls: false, remoteCalls: 0, networkUsed: false })
      const preview = await service.createPreview(project.id, { runtime: 'local-ffmpeg' })
      expect(preview.output).toMatchObject({ kind: 'preview', aspect: 'source', width: 320, height: 180, mimeType: 'video/mp4' })
      const previewReuse = await service.createPreview(project.id, { runtime: 'local-ffmpeg' })
      expect(previewReuse.reused).toBe(true)
      const aspect = await service.createAspectOutput(project.id, { runtime: 'local-ffmpeg', aspect: '9:16' })
      expect(aspect.output).toMatchObject({ kind: 'aspect', aspect: '9:16', width: 720, height: 1280, mimeType: 'video/mp4' })

      mkdirSync(mp4Dir, { recursive: true })
      const outputsReport: Array<Record<string, unknown>> = []
      for (const [fileName, output] of [
        ['long-path-preview-320x180.mp4', preview.output],
        ['long-path-aspect-9x16-720x1280.mp4', aspect.output],
      ] as const) {
        const sourceAbs = join(projectDir, ...output.relativePath.split('/'))
        const destAbs = join(mp4Dir, fileName)
        copyFileSync(sourceAbs, destAbs)
        const mediaProbe = probe(destAbs)
        expect(mediaProbe).toMatchObject({ width: output.width, height: output.height, videoCodec: 'h264' })
        const digest = sha256File(destAbs)
        expect(digest).toBe(output.sha256)
        expect(statSync(destAbs).size).toBe(output.sizeBytes)
        expect(sourceAbs.length).toBeGreaterThan(200)
        outputsReport.push({
          kind: output.kind,
          aspect: output.aspect,
          evidenceFile: fileName,
          width: mediaProbe.width,
          height: mediaProbe.height,
          durationSeconds: Number(mediaProbe.durationSeconds.toFixed(3)),
          sizeBytes: statSync(destAbs).size,
          sha256: digest,
          videoCodec: mediaProbe.videoCodec,
          audioCodec: mediaProbe.audioCodec,
          sourcePathLength: sourceAbs.length,
        })
      }

      const treeDir = join(longRoot, '进程树 中文目录')
      mkdirSync(treeDir, { recursive: true })
      const scriptPath = join(treeDir, 'tree.cjs')
      const pidFile = join(treeDir, 'pids.json')
      writeFileSync(scriptPath, [
        "const { spawn } = require('node:child_process')",
        "const fs = require('node:fs')",
        "const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })",
        'fs.writeFileSync(process.argv[2], JSON.stringify({ parent: process.pid, child: grandchild.pid }))',
        'setInterval(() => {}, 1000)',
      ].join('\n'))
      const proc = spawn(process.execPath, [scriptPath, pidFile], { stdio: 'ignore', windowsHide: true })
      childPid = proc.pid ?? 0
      await waitForFile(pidFile, 10_000)
      const pids = JSON.parse(readFileSync(pidFile, 'utf8')) as { parent: number; child: number }
      grandchildPid = pids.child
      expect(pids.parent).toBe(proc.pid)
      expect(alive(pids.parent)).toBe(true)
      expect(alive(pids.child)).toBe(true)
      const treeResult = await terminateProcessTree(proc, { graceMs: 3000, forceWaitMs: 2000 })
      const parentGone = await waitForGone(pids.parent, 5000)
      const childGone = await waitForGone(pids.child, 5000)
      expect(treeResult).toMatchObject({ terminated: true, method: 'taskkill' })
      expect(parentGone).toBe(true)
      expect(childGone).toBe(true)

      const noEngineRoot = join(longRoot, '无引擎 数据根')
      const manager = new EngineManager({
        storageRoot: noEngineRoot,
        env: { ...process.env, PATH: '', Path: '' },
        resourcesPath: '',
        probeTimeoutMs: 1_000,
      })
      const diagnostics = await manager.diagnose()
      const platformSupport = describeOpenMontagePlatformSupport()
      expect(platformSupport).toMatchObject({ key: 'win32-x64', status: 'supported' })
      expect(diagnostics.platformSupport).toEqual(platformSupport)
      expect(diagnostics.engineReady).toBe(false)
      expect(diagnostics.renderReady).toBe(false)
      expect(diagnostics.status).toBe('unavailable')

      noEngineDb = await PaipiangeDatabase.open({ dataRoot: noEngineRoot, seedBuiltin: false })
      const noEngineRepo = new VideoProjectRepository(noEngineDb.db)
      const offlineProject = noEngineRepo.createProject({
        id: `t55-no-engine-${randomUUID()}`,
        title: 'T55 无引擎时既有项目存储仍可用（虚构）',
        pipeline: 'animated-explainer',
        engineCommit: OPENMONTAGE_ENGINE_COMMIT,
      })
      expect(noEngineRepo.getProject(offlineProject.id)?.title).toContain('无引擎时既有项目存储仍可用')
      expect(existsSync(join(noEngineRoot, 'openmontage', 'engines'))).toBe(false)

      const report = {
        result: 'PASS',
        generatedAt: new Date().toISOString(),
        platform: process.platform,
        architecture: process.arch,
        platformSupport,
        chineseLongPath: {
          containsChinese: longRoot.includes('中文长路径'),
          rootDepthSegments: depth - 1,
          rootPathLength: longRoot.length,
          maxSourcePathLength: sourcePathLength,
          note: '绝对路径仅保留长度统计，不写入报告',
        },
        render: {
          runtime: 'local-ffmpeg',
          synthetic: true,
          previewReusedOnRepeat: previewReuse.reused,
          outputs: outputsReport,
          paidCalls: false,
          remoteCalls: 0,
          networkUsed: false,
        },
        processTreeCancel: {
          method: treeResult.method,
          terminated: treeResult.terminated,
          parentGone,
          grandchildGone: childGone,
          scriptLocatedInChineseLongPath: true,
        },
        noEngineMode: {
          engineReady: diagnostics.engineReady,
          renderReady: diagnostics.renderReady,
          status: diagnostics.status,
          engineDirectoryCreated: false,
          existingPluginStorageOperational: true,
        },
        evidenceFiles: {
          report: 'platform-report.json',
          preview: 'real-mp4/long-path-preview-320x180.mp4',
          aspect: 'real-mp4/long-path-aspect-9x16-720x1280.mp4',
        },
      }
      writeFileSync(join(evidenceDir, 'platform-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
    } finally {
      if (childPid > 0 && alive(childPid)) {
        try { process.kill(childPid, 'SIGKILL') } catch { /* ignore */ }
      }
      if (grandchildPid > 0 && alive(grandchildPid)) {
        try { process.kill(grandchildPid, 'SIGKILL') } catch { /* ignore */ }
      }
      noEngineDb?.close()
      database?.close()
      rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  },
  180_000,
)
