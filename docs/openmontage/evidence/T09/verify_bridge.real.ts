import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { expect, it } from 'vitest'
import { BRIDGE_ALLOWED_METHODS, OPENMONTAGE_PROTOCOL_VERSION, type BridgeEvent, type BridgeHelloResult } from '../../../../src/shared/openmontage/protocol'
import { BridgeClient, BridgeRemoteError } from '../../../../src/host/openmontage/BridgeClient'
import { OPENMONTAGE_ENGINE_COMMIT } from '../../../../src/shared/openmontage/types'

function sanitizeReportText(value: string, replacements: Array<[string, string]>): string {
  let out = value
  for (const [from, to] of replacements) {
    if (!from) continue
    for (const variant of new Set([from, from.replace(/\\/g, '/'), from.replace(/\//g, '\\'), from.replace(/\\/g, '\\\\')])) {
      if (variant) out = out.split(variant).join(to)
    }
  }
  return out
}

async function expectRemoteError(promise: Promise<unknown>, code: string): Promise<BridgeRemoteError> {
  const error = await promise.then(
    () => {
      throw new Error(`expected BridgeRemoteError(${code}) but request resolved`)
    },
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(BridgeRemoteError)
  expect((error as BridgeRemoteError).code).toBe(code)
  return error as BridgeRemoteError
}

it('handshakes with the real AGPL bridge, real engine discovery, checkpoints and whitelisted tool execution', async () => {
  const engineRoot = process.env.OPENMONTAGE_T09_ENGINE_ROOT
  const bridgeDir = process.env.OPENMONTAGE_T09_BRIDGE_DIR
  const reportPath = process.env.OPENMONTAGE_T09_REPORT
  if (!engineRoot || !bridgeDir) throw new Error('OPENMONTAGE_T09_ENGINE_ROOT and OPENMONTAGE_T09_BRIDGE_DIR are required')
  expect(isAbsolute(engineRoot)).toBe(true)
  expect(isAbsolute(bridgeDir)).toBe(true)
  const pythonBinary = process.platform === 'win32' ? join(engineRoot, 'venv', 'Scripts', 'python.exe') : join(engineRoot, 'venv', 'bin', 'python')
  const engineRepo = join(engineRoot, 'repo')
  const bridgeScript = join(bridgeDir, 'bridge', 'openmontage_bridge.py')
  const fixturePath = join(process.cwd(), 'docs', 'openmontage', 'evidence', 'T03', 'sample', 'research_brief.json')
  const researchBrief = JSON.parse(readFileSync(fixturePath, 'utf8')) as Record<string, unknown>
  const workRoot = mkdtempSync(join(tmpdir(), 'paipiange-om-t09-'))
  const projectsDir = join(workRoot, 'projects')
  const reportReplacements: Array<[string, string]> = [
    [engineRoot, '<ENGINE_ROOT>'],
    [bridgeDir, '<BRIDGE_DIR>'],
    [workRoot, '<WORK_ROOT>'],
    [tmpdir(), '<TEMP>'],
  ]
  const startedAt = Date.now()
  const events: BridgeEvent[] = []
  const logs: string[] = []
  const observations: Array<Record<string, unknown>> = []
  let report: Record<string, unknown> = {}
  const client = new BridgeClient({
    command: pythonBinary,
    args: [
      bridgeScript,
      '--engine-repo',
      engineRepo,
      '--projects-dir',
      projectsDir,
      '--allow-tools',
      'video_trimmer',
    ],
    cwd: bridgeDir,
    engineCommit: OPENMONTAGE_ENGINE_COMMIT,
    requestTimeoutMs: 180_000,
    handshakeTimeoutMs: 60_000,
    onEvent: (event) => events.push(event),
    onLog: (line) => logs.push(line),
  })
  try {
    const hello = await client.start()
    expect(hello.protocolVersion).toBe(OPENMONTAGE_PROTOCOL_VERSION)
    expect(hello.engineCommit).toBe(OPENMONTAGE_ENGINE_COMMIT)
    expect(hello.whitelistedTools).toEqual(['video_trimmer'])
    expect(hello.pythonVersion).toMatch(/^3\.11\./)
    expect(client.currentState).toBe('ready')
    observations.push({ step: 'hello', result: hello as unknown as Record<string, unknown> })

    const health = await client.request<Record<string, unknown>>('health', {})
    expect(health.alive).toBe(true)
    expect(health.discoveryLoaded).toBe(false)
    expect(health.whitelistedTools).toEqual(['video_trimmer'])
    observations.push({ step: 'health', result: health })

    const capabilities = await client.request<{
      toolCount: number
      statusCounts: Record<string, number>
      whitelistedTools: string[]
      tools: Array<Record<string, unknown>>
      providerSummary: Record<string, unknown> | null
      costCapabilities: Record<string, unknown>
    }>('capabilities.list', { includeTools: true, includeSchemas: false, includeProviderSummary: true })
    expect(capabilities.toolCount).toBeGreaterThan(100)
    expect(capabilities.whitelistedTools).toEqual(['video_trimmer'])
    expect(Object.keys(capabilities.statusCounts).length).toBeGreaterThan(0)
    const trimmer = capabilities.tools.find((tool) => tool.name === 'video_trimmer')
    expect(trimmer).toBeTruthy()
    expect(trimmer?.whitelisted).toBe(true)
    expect(trimmer?.status).toBe('available')
    expect(trimmer?.runtime).toBe('local')
    expect(trimmer?.inputSchema).toBeUndefined()
    expect(trimmer?.outputSchema).toBeUndefined()
    for (const tool of capabilities.tools) {
      expect(tool.usage_location).toBeUndefined()
      expect(tool.module_path).toBeUndefined()
    }
    expect(capabilities.providerSummary).toBeTruthy()
    const disallowedTool = capabilities.tools.find(
      (tool) => tool.name !== 'video_trimmer' && typeof tool.name === 'string' && tool.capability === 'image_generation',
    ) ?? capabilities.tools.find((tool) => tool.name !== 'video_trimmer')
    expect(disallowedTool).toBeTruthy()
    const disallowedToolName = String(disallowedTool?.name)
    observations.push({
      step: 'capabilities.list',
      result: {
        toolCount: capabilities.toolCount,
        statusCounts: capabilities.statusCounts,
        whitelistedTools: capabilities.whitelistedTools,
        trimmer: {
          name: trimmer?.name,
          status: trimmer?.status,
          runtime: trimmer?.runtime,
          capability: trimmer?.capability,
          provider: trimmer?.provider,
          whitelisted: trimmer?.whitelisted,
        },
        providerSummaryPresent: capabilities.providerSummary !== null,
        costCapabilities: capabilities.costCapabilities,
      },
    })

    const pipelines = await client.request<{ pipelines: Array<{ name: string; stageOrder: string[]; compatible: boolean }> }>('pipelines.list', {})
    expect(pipelines.pipelines.length).toBeGreaterThanOrEqual(13)
    const explainer = pipelines.pipelines.find((pipeline) => pipeline.name === 'animated-explainer')
    expect(explainer?.compatible).toBe(true)
    const pipelineDetail = await client.request<{ name: string; stageOrder: string[]; manifest: Record<string, unknown> }>('pipelines.get', {
      pipelineType: 'animated-explainer',
    })
    expect(pipelineDetail.name).toBe('animated-explainer')
    expect(pipelineDetail.stageOrder).toEqual(['research', 'proposal', 'script', 'scene_plan', 'assets', 'edit', 'compose', 'publish'])
    expect(pipelineDetail.manifest.name).toBe('animated-explainer')
    await expectRemoteError(client.request('pipelines.get', { pipelineType: 'does-not-exist' }), 'PIPELINE_NOT_FOUND')
    observations.push({ step: 'pipelines', result: { count: pipelines.pipelines.length, explainerStageOrder: pipelineDetail.stageOrder } })

    const artifacts = await client.request<{ artifacts: string[]; count: number }>('artifact.list', {})
    expect(artifacts.count).toBeGreaterThanOrEqual(20)
    expect(artifacts.artifacts).toContain('research_brief')
    const validArtifact = await client.request<{ valid: boolean; artifactName: string }>('artifact.validate', {
      artifactName: 'research_brief',
      data: researchBrief,
    })
    expect(validArtifact).toEqual({ valid: true, artifactName: 'research_brief' })
    const artifactError = await expectRemoteError(
      client.request('artifact.validate', { artifactName: 'research_brief', data: { topic: 'incomplete' } }),
      'ARTIFACT_SCHEMA_INVALID',
    )
    expect(artifactError.message).toContain('version')
    await expectRemoteError(client.request('artifact.validate', { artifactName: 'unknown_artifact', data: {} }), 'ARTIFACT_SCHEMA_NOT_FOUND')
    observations.push({ step: 'artifacts', result: { count: artifacts.count, valid: validArtifact.valid } })

    const init = await client.request<{ projectId: string; existed: boolean; corruptMarkerBackup: string | null; marker: Record<string, unknown> }>('project.init', {
      projectId: 'proj-t09',
      title: 'T09 真实桥接测试',
      pipelineType: 'animated-explainer',
    })
    expect(init.projectId).toBe('proj-t09')
    expect(init.existed).toBe(false)
    expect(init.corruptMarkerBackup).toBeNull()
    expect(init.marker.project_id).toBe('proj-t09')
    const projectDir = join(projectsDir, 'proj-t09')
    expect(existsSync(join(projectDir, 'project.json'))).toBe(true)
    expect(existsSync(join(projectDir, 'artifacts'))).toBe(true)

    writeFileSync(join(projectDir, 'project.json'), '{broken marker', 'utf8')
    const reinit = await client.request<{ existed: boolean; corruptMarkerBackup: string | null }>('project.init', {
      projectId: 'proj-t09',
      title: 'T09 真实桥接测试',
      pipelineType: 'animated-explainer',
    })
    expect(reinit.existed).toBe(true)
    expect(reinit.corruptMarkerBackup).toMatch(/^project\.json\.corrupt-/)
    expect(existsSync(join(projectDir, String(reinit.corruptMarkerBackup)))).toBe(true)
    expect(JSON.parse(readFileSync(join(projectDir, 'project.json'), 'utf8')).project_id).toBe('proj-t09')
    await expectRemoteError(
      client.request('project.init', { projectId: 'CON', title: 'reserved', pipelineType: 'animated-explainer' }),
      'INVALID_PROJECT_ID',
    )
    const shellTitle = "x'; touch pwned.txt; echo ' & calc.exe"
    const shellInit = await client.request<{ projectId: string; marker: Record<string, unknown> }>('project.init', {
      projectId: 'proj-shell',
      title: shellTitle,
      pipelineType: 'animated-explainer',
    })
    expect(shellInit.projectId).toBe('proj-shell')
    expect(shellInit.marker.title).toBe(shellTitle)
    expect(existsSync(join(workRoot, 'pwned.txt'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'pwned.txt'))).toBe(false)
    expect(existsSync(join(bridgeDir, 'pwned.txt'))).toBe(false)
    observations.push({ step: 'project.init', result: { existed: reinit.existed, corruptMarkerBackupPrefix: 'project.json.corrupt-' } })

    const beforeRead = await client.request<{ completedStages: string[]; nextStage: string | null; latestCheckpoint: unknown }>('project.read', {
      projectId: 'proj-t09',
    })
    expect(beforeRead.completedStages).toEqual([])
    expect(beforeRead.nextStage).toBe('research')
    expect(beforeRead.latestCheckpoint).toBeNull()

    const missingCheckpoint = await client.request<{ found: boolean; checkpoint: unknown }>('checkpoint.read', {
      projectId: 'proj-t09',
      stage: 'research',
    })
    expect(missingCheckpoint).toEqual({ found: false, checkpoint: null })

    const written = await client.request<{ projectId: string; stage: string; status: string; checkpointPath: string; checkpoint: Record<string, unknown> }>('checkpoint.write', {
      projectId: 'proj-t09',
      stage: 'research',
      status: 'completed',
      artifacts: { research_brief: researchBrief },
      pipelineType: 'animated-explainer',
    })
    expect(written.checkpointPath).toBe('proj-t09/checkpoint_research.json')
    expect(written.checkpoint.stage).toBe('research')
    expect(written.checkpoint.status).toBe('completed')
    const readBack = await client.request<{ found: boolean; checkpoint: Record<string, unknown> }>('checkpoint.read', {
      projectId: 'proj-t09',
      stage: 'research',
    })
    expect(readBack.found).toBe(true)
    expect(readBack.checkpoint.stage).toBe('research')
    expect((readBack.checkpoint.artifacts as Record<string, unknown>).research_brief).toEqual(researchBrief)
    const afterRead = await client.request<{ completedStages: string[]; nextStage: string | null }>('project.read', { projectId: 'proj-t09' })
    expect(afterRead.completedStages).toEqual(['research'])
    expect(afterRead.nextStage).toBe('proposal')
    await expectRemoteError(
      client.request('checkpoint.write', {
        projectId: 'proj-t09',
        stage: 'proposal',
        status: 'completed',
        artifacts: { proposal_packet: { bad: true } },
        pipelineType: 'animated-explainer',
      }),
      'CHECKPOINT_VALIDATION_FAILED',
    )

    await client.request('project.init', { projectId: 'proj-corrupt', title: 'Corrupt CP', pipelineType: 'animated-explainer' })
    writeFileSync(join(projectsDir, 'proj-corrupt', 'checkpoint_research.json'), '{not-json', 'utf8')
    await expectRemoteError(client.request('checkpoint.read', { projectId: 'proj-corrupt', stage: 'research' }), 'CORRUPT_CHECKPOINT')
    await expectRemoteError(client.request('project.read', { projectId: 'proj-corrupt' }), 'CORRUPT_CHECKPOINT')
    observations.push({ step: 'checkpoints', result: { checkpointPath: written.checkpointPath, completedStages: afterRead.completedStages, nextStage: afterRead.nextStage } })

    const status = await client.request<{ tool: Record<string, unknown>; whitelisted: boolean }>('tool.status', { toolName: 'video_trimmer' })
    expect(status.whitelisted).toBe(true)
    expect(status.tool.status).toBe('available')
    expect(status.tool.runtime).toBe('local')
    expect(status.tool.inputSchema).toBeTruthy()
    expect(status.tool.usage_location).toBeUndefined()
    await expectRemoteError(client.request('tool.status', { toolName: 'no_such_tool_t09' }), 'TOOL_NOT_FOUND')
    const disallowedStatus = await client.request<{ tool: Record<string, unknown>; whitelisted: boolean }>('tool.status', { toolName: disallowedToolName })
    expect(disallowedStatus.whitelisted).toBe(false)
    await expectRemoteError(
      client.request('tool.estimate', { toolName: disallowedToolName, inputs: {} }),
      'TOOL_NOT_ALLOWED',
    )
    const estimate = await client.request<{ toolName: string; estimate: Record<string, unknown> }>('tool.estimate', {
      toolName: 'video_trimmer',
      inputs: { operation: 'cut', input_path: 'assets/in.mp4', output_path: 'renders/out.mp4', start_seconds: 0, end_seconds: 0.5 },
    })
    expect(estimate.toolName).toBe('video_trimmer')
    expect(estimate.estimate.cost_status).toBe('estimated')
    expect(estimate.estimate.estimated_cost_usd).toBe(0)
    expect(estimate.estimate.would_execute).toBe(true)
    observations.push({ step: 'tool.estimate', result: { toolName: estimate.toolName, estimate: estimate.estimate } })

    await expectRemoteError(
      client.request('tool.execute', {
        projectId: 'proj-t09',
        toolName: disallowedToolName,
        inputs: {},
      }),
      'TOOL_NOT_ALLOWED',
    )
    await expectRemoteError(
      client.request('tool.execute', {
        projectId: 'proj-t09',
        toolName: 'video_trimmer',
        inputs: { operation: 'cut', input_path: '../outside.mp4', output_path: 'renders/out.mp4', start_seconds: 0, end_seconds: 0.5 },
      }),
      'PATH_OUTSIDE_PROJECT',
    )
    await expectRemoteError(
      client.request('tool.execute', {
        projectId: 'proj-t09',
        toolName: 'video_trimmer',
        inputs: { operation: 'cut', input_path: join(projectDir, 'assets', 'in.mp4'), output_path: 'renders/out.mp4', start_seconds: 0, end_seconds: 0.5 },
      }),
      'PATH_NOT_RELATIVE',
    )
    await expectRemoteError(
      client.request('tool.execute', {
        projectId: 'proj-t09',
        toolName: 'video_trimmer',
        inputs: { operation: 'cut', input_path: 'project.json', output_path: 'renders/out.mp4', start_seconds: 0, end_seconds: 0.5 },
      }),
      'RESERVED_PROJECT_PATH',
    )
    await expectRemoteError(
      client.request('tool.execute', {
        projectId: 'proj-t09',
        toolName: 'video_trimmer',
        inputs: { operation: 'bogus', input_path: 'assets/in.mp4', output_path: 'renders/out.mp4' },
      }),
      'INVALID_TOOL_INPUTS',
    )

    mkdirSync(join(projectDir, 'assets'), { recursive: true })
    mkdirSync(join(projectDir, 'renders'), { recursive: true })
    const ffmpegGen = spawnSync(
      'ffmpeg',
      ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(projectDir, 'assets', 'in.mp4')],
      { shell: false, windowsHide: true, encoding: 'utf8', timeout: 30_000 },
    )
    expect(ffmpegGen.status, ffmpegGen.stderr).toBe(0)
    expect(existsSync(join(projectDir, 'assets', 'in.mp4'))).toBe(true)

    const executed = await client.request<{
      success: boolean
      data: Record<string, unknown>
      artifacts: string[]
      costUsd: number
      durationSeconds: number
      model: string | null
      fromCache: boolean
    }>('tool.execute', {
      projectId: 'proj-t09',
      toolName: 'video_trimmer',
      runId: 'run-t09-1',
      inputs: { operation: 'cut', input_path: 'assets/in.mp4', output_path: 'renders/out.mp4', start_seconds: 0, end_seconds: 0.5 },
    })
    expect(executed.success).toBe(true)
    expect(executed.artifacts).toEqual(['renders/out.mp4'])
    expect(executed.data.input).toBe('assets/in.mp4')
    expect(executed.data.output).toBe('renders/out.mp4')
    expect(executed.costUsd).toBe(0)
    const outputPath = join(projectDir, 'renders', 'out.mp4')
    expect(existsSync(outputPath)).toBe(true)
    const outputSize = statSync(outputPath).size
    expect(outputSize).toBeGreaterThan(500)
    const ffprobe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', outputPath], {
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(ffprobe.status, ffprobe.stderr).toBe(0)
    const probedDuration = Number(ffprobe.stdout.trim())
    expect(probedDuration).toBeGreaterThan(0.3)
    expect(probedDuration).toBeLessThan(0.9)
    const runEvents = events.filter((event) => event.runId === 'run-t09-1')
    expect(runEvents.map((event) => [event.seq, event.type])).toEqual([
      [1, 'tool.started'],
      [2, 'tool.finished'],
    ])
    expect(runEvents[0]?.projectId).toBe('proj-t09')
    expect(runEvents[1]?.payload.artifactCount).toBe(1)

    const cancel = await client.request<{ cancelled: boolean; reason: string }>('run.cancel', { projectId: 'proj-t09', runId: 'run-t09-1' })
    expect(cancel).toEqual({ cancelled: false, reason: 'NO_ACTIVE_RUN' })

    await expect(client.request('shell.exec' as never, {})).rejects.toMatchObject({ code: 'METHOD_NOT_ALLOWED' })

    const allReplyPayload = JSON.stringify({ hello, health, capabilities, pipelines, pipelineDetail, artifacts, validArtifact, init, reinit, beforeRead, written, readBack, afterRead, status, estimate, executed, cancel, events })
    const leakTargets = [engineRoot, engineRepo, bridgeDir, workRoot, projectsDir, tmpdir()]
    const leaked: string[] = []
    for (const target of leakTargets) {
      for (const variant of new Set([target, target.replace(/\\/g, '/'), target.replace(/\\/g, '/').toLowerCase(), target.replace(/\\/g, '\\\\')])) {
        if (variant && allReplyPayload.toLowerCase().includes(variant.toLowerCase())) leaked.push('[local-path]')
      }
    }
    const filteredLogs = logs.join('\n')
    const logLeaked = leakTargets.some((target) => filteredLogs.toLowerCase().includes(target.replace(/\\/g, '/').toLowerCase()))
    expect(leaked).toEqual([])
    expect(logLeaked).toBe(false)
    expect(filteredLogs).not.toMatch(/Bearer\s+[A-Za-z0-9._~+/=-]+/)
    expect(filteredLogs).not.toMatch(/sk-[A-Za-z0-9_-]{8,}/)

    await client.close()
    expect(client.currentState).toBe('closed')

    report = {
      result: 'PASS',
      platform: process.platform,
      architecture: process.arch,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      durationMs: Date.now() - startedAt,
      protocolVersion: OPENMONTAGE_PROTOCOL_VERSION,
      allowedMethodsCount: BRIDGE_ALLOWED_METHODS.length,
      hello: {
        bridgeVersion: hello.bridgeVersion,
        protocolVersion: hello.protocolVersion,
        engineCommitMatches: hello.engineCommit === OPENMONTAGE_ENGINE_COMMIT,
        pythonVersion: hello.pythonVersion,
        whitelistedTools: hello.whitelistedTools,
      },
      capabilities: observations.find((item) => item.step === 'capabilities.list')?.result,
      pipelines: observations.find((item) => item.step === 'pipelines')?.result,
      artifacts: observations.find((item) => item.step === 'artifacts')?.result,
      projectInit: observations.find((item) => item.step === 'project.init')?.result,
      checkpoints: observations.find((item) => item.step === 'checkpoints')?.result,
      tool: {
        estimate: observations.find((item) => item.step === 'tool.estimate')?.result,
        executed: {
          success: executed.success,
          artifacts: executed.artifacts,
          dataKeys: Object.keys(executed.data),
          costUsd: executed.costUsd,
          durationSeconds: executed.durationSeconds,
          outputSizeBytes: outputSize,
          ffprobeDurationSeconds: Number(probedDuration.toFixed(3)),
          events: runEvents.map((event) => ({ seq: event.seq, type: event.type, payloadKeys: Object.keys(event.payload) })),
        },
        whitelistRejections: ['TOOL_NOT_ALLOWED', 'TOOL_NOT_FOUND'],
        pathRejections: ['PATH_NOT_RELATIVE', 'PATH_OUTSIDE_PROJECT', 'RESERVED_PROJECT_PATH', 'INVALID_TOOL_INPUTS'],
        cancel,
      },
      protocolNegativeChecks: {
        unknownMethodLocallyRejected: true,
        corruptCheckpoint: ['CORRUPT_CHECKPOINT'],
        invalidArtifact: ['ARTIFACT_SCHEMA_INVALID', 'ARTIFACT_SCHEMA_NOT_FOUND'],
        invalidProjectId: ['INVALID_PROJECT_ID'],
      },
      privacy: { localPathLeaksInReplies: leaked.length, localPathLeaksInLogs: logLeaked },
      logsLineCount: logs.length,
    }
  } catch (cause) {
    report = {
      result: 'FAIL',
      platform: process.platform,
      commit: OPENMONTAGE_ENGINE_COMMIT,
      durationMs: Date.now() - startedAt,
      error: sanitizeReportText(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause), reportReplacements),
      logsTail: logs.slice(-20).map((line) => sanitizeReportText(line, reportReplacements)),
    }
    throw cause
  } finally {
    await client.close().catch(() => undefined)
    if (reportPath) writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    rmSync(workRoot, { recursive: true, force: true })
  }
})
