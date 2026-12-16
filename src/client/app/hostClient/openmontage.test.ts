import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from './openmontage'

afterEach(() => vi.unstubAllGlobals())

function transport(result: unknown = {}) {
  const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('OpenMontage Host transport contract', () => {
  it('uses authenticated Host routes for status, pipelines and project list queries', async () => {
    const fetch = transport({ projects: [], pagination: { limit: 50, offset: 0, count: 0, hasMore: false, nextOffset: null }, paidCalls: false })
    await api.getOpenMontageStatus()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.status', expect.objectContaining({ headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }))
    await api.listOpenMontagePipelines(true)
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.pipelines?refresh=true', expect.any(Object))
    await api.listOpenMontageProjects({ status: 'draft', includeArchived: true, limit: 200, offset: 25 })
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.projects?status=draft&includeArchived=true&limit=200&offset=25')
    await api.listOpenMontageProjects()
    expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/paipiange.openmontage.projects')
  })

  it('creates projects with clientRequestId and omits undefined optional fields', async () => {
    const fetch = transport({ project: { id: 'p1' }, snapshot: { project: { id: 'p1' } } })
    const result = await api.createOpenMontageProject({
      clientRequestId: 'req-1',
      title: '虚构项目',
      pipeline: 'animated-explainer',
      topic: undefined,
      language: 'zh-CN',
      durationSec: 36,
      aspectRatio: '9:16',
      fps: 30,
    })
    expect(result.project.id).toBe('p1')
    expect(fetch).toHaveBeenCalledWith('/api/paipiange.openmontage.projects', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      clientRequestId: 'req-1',
      title: '虚构项目',
      pipeline: 'animated-explainer',
      language: 'zh-CN',
      durationSec: 36,
      aspectRatio: '9:16',
      fps: 30,
    })
  })

  it('encodes project ids and propagates Host feature-flag and offline errors', async () => {
    const fetch = transport({ project: { id: 'a&b' }, revision: 1, stages: [], artifacts: [], approvals: [], costs: [], runs: [], activeRun: null, lastEventSeq: 0 })
    await api.getOpenMontageProject('a&b')
    expect(fetch).toHaveBeenCalledWith('/api/paipiange.openmontage.project?id=a%26b', expect.any(Object))

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '未找到' }), { status: 404, headers: { 'Content-Type': 'application/json' } })))
    await expect(api.getOpenMontageStatus()).rejects.toMatchObject({ status: 404, message: '未找到' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(api.listOpenMontageProjects()).rejects.toMatchObject({ status: 0 })
  })

  it('updates projects, generates research/proposals and submits approvals with encoded ids and idempotency keys', async () => {
    const fetch = transport({ project: { id: 'a&b' }, snapshot: { project: { id: 'a&b' } }, duplicate: false })
    await api.updateOpenMontageProject('a&b', {
      clientRequestId: 'update-1',
      expectedRevision: 3,
      title: '虚构标题',
      topic: undefined,
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project?id=a%26b', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'update-1',
      expectedRevision: 3,
      title: '虚构标题',
      budget: { currency: 'USD', capMinor: 1000, requirePaidApproval: true },
    })

    await api.generateOpenMontageResearch('a&b', 'research-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.research?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'research-1' })

    await api.getOpenMontageProposal('a&b', 'packet-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.proposal?id=a%26b&artifactId=packet-1', expect.any(Object))
    await api.generateOpenMontageProposal('a&b', 'proposal-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.proposal?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'proposal-1' })

    await api.approveOpenMontageProject('a&b', {
      clientRequestId: 'approve-1',
      expectedRevision: 4,
      stageKey: 'proposal',
      stageRevision: 1,
      comment: '批准',
      renderRuntime: 'hyperframes',
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.approve?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'approve-1',
      expectedRevision: 4,
      stageKey: 'proposal',
      stageRevision: 1,
      comment: '批准',
      renderRuntime: 'hyperframes',
    })

    await api.rejectOpenMontageProject('a&b', {
      clientRequestId: 'reject-1',
      expectedRevision: 4,
      stageKey: 'proposal',
      comment: '需要修改',
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.reject?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'reject-1',
      expectedRevision: 4,
      stageKey: 'proposal',
      comment: '需要修改',
    })
  })

  it('reads and edits script, scene plan and asset artifacts with revision and idempotency payloads', async () => {
    const fetch = transport({
      artifact: { id: 'artifact-1', projectId: 'p1', stageKey: 'script', type: 'script', artifactRevision: 2, relativePath: 'artifacts/script.r2.json', sha256: 'a'.repeat(64), mime: 'application/json', sizeBytes: 1, metadata: {}, assetId: null, createdAt: '2026-12-16T00:00:00.000Z' },
      artifactId: 'artifact-1',
      artifactHash: 'a'.repeat(64),
      approvalStatus: 'pending',
    })
    await api.getOpenMontageResearchArtifact('a&b', 'research-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.artifact?id=a%26b&artifactId=research-1', expect.any(Object))

    await api.getOpenMontageScript('a&b', 'script-art-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.script?id=a%26b&artifactId=script-art-1', expect.any(Object))
    await api.generateOpenMontageScript('a&b', 'script-gen-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.script?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'script-gen-1' })
    await api.updateOpenMontageScript('a&b', 'script-art-1', {
      clientRequestId: 'script-save-1',
      expectedArtifactRevision: 2,
      script: { title: '虚构修订剧本' },
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.script?id=a%26b&artifactId=script-art-1', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'script-save-1',
      expectedArtifactRevision: 2,
      script: { title: '虚构修订剧本' },
    })
    await api.updateOpenMontageScript('p1', 'script-art-1', { clientRequestId: 'script-save-2', script: {} })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'script-save-2', script: {} })

    await api.getOpenMontageScenePlan('a&b', { artifactId: 'scene-art-1', sceneId: 'scene-1' })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.scene-plan?id=a%26b&artifactId=scene-art-1&sceneId=scene-1', expect.any(Object))
    await api.generateOpenMontageScenePlan('a&b', 'scene-gen-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.scene-plan?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'scene-gen-1' })
    await api.updateOpenMontageScenePlan('a&b', 'scene-art-1', {
      clientRequestId: 'scene-save-1',
      expectedArtifactRevision: 3,
      scenePlan: { scenes: [] },
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.scene-plan?id=a%26b&artifactId=scene-art-1', expect.objectContaining({ method: 'PATCH' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'scene-save-1',
      expectedArtifactRevision: 3,
      scenePlan: { scenes: [] },
    })

    await api.getOpenMontageAssets('a&b', { artifactId: 'assets-art-1', assetId: 'asset-1' })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.assets?id=a%26b&artifactId=assets-art-1&assetId=asset-1', expect.any(Object))
    await api.generateOpenMontageAssets('a&b', 'assets-gen-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.assets?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'assets-gen-1' })
    await api.regenerateOpenMontageSceneAssets('a&b', {
      clientRequestId: 'regen-1',
      sceneId: 'scene-1',
      expectedArtifactRevision: 4,
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.assets.regenerate?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'regen-1',
      sceneId: 'scene-1',
      expectedArtifactRevision: 4,
    })
  })

  it('surfaces Host error codes and details for conflict and approval guards', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: 'expectedRevision 已过期',
      code: 'REVISION_CONFLICT',
      details: { blockingReasons: ['revision mismatch'] },
    }), { status: 409, headers: { 'Content-Type': 'application/json' } })))
    await expect(api.updateOpenMontageProject('p1', { clientRequestId: 'req', expectedRevision: 1 }))
      .rejects.toMatchObject({
        name: 'HostError',
        status: 409,
        code: 'REVISION_CONFLICT',
        details: { blockingReasons: ['revision mismatch'] },
        message: 'expectedRevision 已过期',
      })
  })

  it('reads engine diagnostics, install state and capabilities and requires explicit confirm to install', async () => {
    const fetch = transport({ engine: null, install: null })
    await api.getOpenMontageEngine()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.engine', expect.any(Object))
    await api.getOpenMontageInstall()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.install', expect.any(Object))
    await api.getOpenMontageCapabilities()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.capabilities', expect.any(Object))

    await api.startOpenMontageInstall({ confirm: true })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.install', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ confirm: true })

    await api.startOpenMontageInstall({ confirm: true, reinstall: true })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ confirm: true, reinstall: true })

    await api.cancelOpenMontageInstall()
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.install.cancel', expect.objectContaining({ method: 'POST' }))
  })
})

function streamResponse(chunks: Uint8Array[] | string[], headers: Record<string, string> = { 'Content-Type': 'text/event-stream' }): Response {
  const encoder = new TextEncoder()
  const parts = chunks.map((chunk) => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk))
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part)
      controller.close()
    },
  }), { status: 200, headers })
}

describe('OpenMontage SSE and control transport', () => {
  it('parses SSE blocks with comments, multiline data and CRLF', () => {
    expect(api.parseOpenMontageSseBlock(': keepalive\r\nevent: snapshot\r\ndata: {"a":1}\r\ndata: {"b":2}')).toEqual({
      event: 'snapshot',
      data: '{"a":1}\n{"b":2}',
    })
    expect(api.parseOpenMontageSseBlock('event: ping')).toBeNull()
    expect(api.parseOpenMontageSseBlock('data: plain')).toEqual({ event: 'message', data: 'plain' })
  })

  it('streams snapshot, project events and reset frames across split chunks', async () => {
    const fullText = [
      ': comment\r\nevent: snapshot\r\ndata: {"project":{"id":"p1"},"revision":1,"lastEventSeq":2,"stages":[],"artifacts":[],"approvals":[],"costs":[],"runs":[],"activeRun":null,"cursor":2,"resumedFrom":0}\r\n\r\n',
      'event: project-event\r\ndata: {"seq":1,"projectId":"p1","runId":null,"eventType":"project.created","payload":{"title":"虚构"},"createdAt":"2026-12-16T00:00:00.000Z"}\n\n',
      'event: project-event\ndata: {"seq":2,"projectId":"p1","runId":null,"eventType":"stage.queued","payload":{"stageKey":"research"},"createdAt":"2026-12-16T00:00:01.000Z"}\n\n',
      'event: reset\ndata: {"reason":"cursor_before_retention","cursor":5,"snapshot":{"project":{"id":"p1"},"revision":2,"lastEventSeq":5,"stages":[],"artifacts":[],"approvals":[],"costs":[],"runs":[],"activeRun":null,"cursor":5}}\n\n',
    ].join('')
    const encoded = new TextEncoder().encode(fullText)
    const chunks: Uint8Array[] = []
    for (let offset = 0; offset < encoded.length; offset += 11) chunks.push(encoded.slice(offset, offset + 11))
    const fetch = vi.fn().mockResolvedValue(streamResponse(chunks))
    vi.stubGlobal('fetch', fetch)
    const snapshots: api.OpenMontageSnapshotFrame[] = []
    const events: api.OpenMontageProjectEvent[] = []
    const resets: api.OpenMontageResetEvent[] = []
    let opened = 0
    await api.streamOpenMontageProjectEvents('p1', {
      cursor: 0,
      onOpen: () => { opened += 1 },
      onSnapshot: (frame) => snapshots.push(frame),
      onEvent: (event) => events.push(event),
      onReset: (reset) => resets.push(reset),
    })
    expect(opened).toBe(1)
    expect(fetch).toHaveBeenCalledWith(
      '/api/paipiange.openmontage.project.events?id=p1&cursor=0',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Accept: 'text/event-stream' }),
      }),
    )
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].cursor).toBe(2)
    expect(snapshots[0].resumedFrom).toBe(0)
    expect(events.map((item) => item.seq)).toEqual([1, 2])
    expect(events[1].payload.stageKey).toBe('research')
    expect(resets).toHaveLength(1)
    expect(resets[0]).toMatchObject({ reason: 'cursor_before_retention', cursor: 5 })

    fetch.mockResolvedValueOnce(streamResponse([': ping\n\n']))
    await api.streamOpenMontageProjectEvents('p1', {})
    const lastUrl = fetch.mock.calls.at(-1)?.[0]
    expect(lastUrl).toBe('/api/paipiange.openmontage.project.events?id=p1')
  })

  it('surfaces SSE HTTP errors, non-SSE responses and error frames', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: '视频项目不存在',
      code: 'PROJECT_NOT_FOUND',
      details: { projectId: 'missing' },
    }), { status: 404, headers: { 'Content-Type': 'application/json' } })))
    await expect(api.streamOpenMontageProjectEvents('missing')).rejects.toMatchObject({
      status: 404,
      code: 'PROJECT_NOT_FOUND',
      details: { projectId: 'missing' },
      message: '视频项目不存在',
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>no sse</html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    })))
    await expect(api.streamOpenMontageProjectEvents('p1')).rejects.toMatchObject({ status: 200 })

    const onError = vi.fn()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse([
      'event: error\ndata: {"message":"事件流刷新失败","code":"EVENT_STREAM_FAILED"}\n\n',
    ])))
    await expect(api.streamOpenMontageProjectEvents('p1', { onError })).rejects.toMatchObject({
      code: 'EVENT_STREAM_FAILED',
      message: '事件流刷新失败',
    })
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toMatchObject({ code: 'EVENT_STREAM_FAILED' })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse([
      'event: project-event\ndata: {broken-json}\n\n',
    ])))
    await expect(api.streamOpenMontageProjectEvents('p1')).rejects.toMatchObject({
      status: 0,
      message: '实时事件帧无法解析',
    })
  })

  it('posts run, pause, resume, cancel and retry control requests with encoded ids and idempotency keys', async () => {
    const fetch = transport({ snapshot: { project: { id: 'a&b' } }, duplicate: false })
    await api.runOpenMontageProject('a&b', { clientRequestId: 'run-1', expectedRevision: 3 })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.run?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'run-1', expectedRevision: 3 })
    await api.runOpenMontageProject('a&b', {
      clientRequestId: 'run-2',
      expectedRevision: 3,
      stageKey: 'assets',
      stageRevision: 2,
      priority: 5,
      maxAttempts: 3,
    })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'run-2',
      expectedRevision: 3,
      stageKey: 'assets',
      stageRevision: 2,
      priority: 5,
      maxAttempts: 3,
    })

    await api.pauseOpenMontageProject('a&b', { clientRequestId: 'pause-1', expectedRevision: 3 })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.pause?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'pause-1', expectedRevision: 3 })
    await api.pauseOpenMontageProject('a&b', { clientRequestId: 'pause-2', expectedRevision: 3, reason: '虚构暂停原因' })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'pause-2',
      expectedRevision: 3,
      reason: '虚构暂停原因',
    })

    await api.resumeOpenMontageProject('a&b', { clientRequestId: 'resume-1', expectedRevision: 4 })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.resume?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'resume-1', expectedRevision: 4 })

    await api.cancelOpenMontageProject('a&b', { clientRequestId: 'cancel-1', expectedRevision: 4 })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.cancel?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'cancel-1', expectedRevision: 4 })
    await api.cancelOpenMontageProject('a&b', { clientRequestId: 'cancel-2', expectedRevision: 4, reason: '虚构取消原因' })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'cancel-2',
      expectedRevision: 4,
      reason: '虚构取消原因',
    })

    await api.retryOpenMontageProject('a&b', {
      clientRequestId: 'retry-1',
      expectedRevision: 5,
      stageKey: 'assets',
      stageRevision: 2,
      artifactId: 'manifest-1',
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.retry?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'retry-1',
      expectedRevision: 5,
      stageKey: 'assets',
      stageRevision: 2,
      artifactId: 'manifest-1',
    })
  })

  it('reads and generates edit decisions and compose renders through Host routes', async () => {
    const fetch = transport({ artifactId: 'art-1', snapshot: { project: { id: 'a&b' } } })
    await api.getOpenMontageEdit('a&b')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.edit?id=a%26b', expect.any(Object))
    await api.getOpenMontageEdit('a&b', 'edit-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.edit?id=a%26b&artifactId=edit-1', expect.any(Object))
    await api.generateOpenMontageEdit('a&b', 'edit-req-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.edit?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'edit-req-1' })

    await api.getOpenMontageCompose('a&b')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.compose?id=a%26b', expect.any(Object))
    await api.getOpenMontageCompose('a&b', 'report-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.compose?id=a%26b&artifactId=report-1', expect.any(Object))
    await api.generateOpenMontageCompose('a&b', 'compose-req-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.compose?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'compose-req-1' })
  })

  it('starts background compose jobs and polls until success or failure', async () => {
    const json = (body: unknown) => new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({
        accepted: true,
        job: {
          projectId: 'a&b', clientRequestId: 'compose-job-1', state: 'running',
          startedAt: '2026-12-16T09:00:00.000Z', finishedAt: null,
        },
      }))
      .mockResolvedValueOnce(json({
        job: {
          projectId: 'a&b', clientRequestId: 'compose-job-1', state: 'succeeded',
          startedAt: '2026-12-16T09:00:00.000Z', finishedAt: '2026-12-16T09:06:00.000Z',
          status: 201, response: { composeRevision: 2, qcPassed: true },
        },
      }))
    vi.stubGlobal('fetch', fetch)
    const started = await api.startOpenMontageCompose('a&b', 'compose-job-1')
    expect(started.accepted).toBe(true)
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/api/paipiange.openmontage.project.compose?id=a%26b&background=1',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ clientRequestId: 'compose-job-1' })
    const response = await api.waitForOpenMontageCompose('a&b', { pollIntervalMs: 100 })
    expect(response.composeRevision).toBe(2)
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/paipiange.openmontage.project.compose.job?id=a%26b',
      expect.any(Object),
    )

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      job: {
        projectId: 'a&b', clientRequestId: 'compose-job-2', state: 'failed',
        startedAt: '2026-12-16T09:00:00.000Z', finishedAt: '2026-12-16T09:01:00.000Z',
        status: 409, error: { error: '成片质检未通过', code: 'COMPOSE_QC_FAILED', details: { reason: 'qc_failed' } },
      },
    })))
    await expect(api.waitForOpenMontageCompose('a&b', { pollIntervalMs: 100 })).rejects.toMatchObject({
      name: 'HostError',
      message: '成片质检未通过',
      status: 409,
      code: 'COMPOSE_QC_FAILED',
      details: { reason: 'qc_failed' },
    })
  })

  it('reads delivery inspection, exports and imports with idempotency and builds media URLs', async () => {
    const fetch = transport({ projectId: 'a&b', status: 'ready', ready: true, previewable: true, exportable: true, exports: [], imports: [], duplicate: false })
    const inspection = await api.getOpenMontageDelivery('a&b')
    expect(inspection.projectId).toBe('a&b')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.delivery?id=a%26b', expect.any(Object))

    await api.getOpenMontageDelivery('a&b', 'compose-art-1')
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.delivery?id=a%26b&artifactId=compose-art-1', expect.any(Object))

    await api.exportOpenMontageDelivery('a&b', {
      clientRequestId: 'export-1',
      deliverables: ['video', 'subtitles', 'cover', 'project_zip'],
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.delivery.export?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'export-1',
      deliverables: ['video', 'subtitles', 'cover', 'project_zip'],
    })

    await api.exportOpenMontageDelivery('a&b', { clientRequestId: 'export-2' })
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({ clientRequestId: 'export-2' })

    await api.importOpenMontageDeliveryAssets('a&b', {
      clientRequestId: 'import-1',
      deliverables: ['video', 'project_zip'],
    })
    expect(fetch).toHaveBeenLastCalledWith('/api/paipiange.openmontage.project.delivery.import-assets?id=a%26b', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(fetch.mock.calls.at(-1)?.[1].body)).toEqual({
      clientRequestId: 'import-1',
      deliverables: ['video', 'project_zip'],
    })

    expect(api.openMontageDeliveryMediaUrl('a&b', 'video')).toBe('/api/paipiange.openmontage.project.delivery.media?id=a%26b&kind=video')
    expect(api.openMontageDeliveryMediaUrl('a&b', 'subtitles', { artifactId: 'c&d', download: true }))
      .toBe('/api/paipiange.openmontage.project.delivery.media?id=a%26b&kind=subtitles&artifactId=c%26d&download=1')
    expect(api.openMontageDeliveryDownloadUrl('a&b', 'exp&1'))
      .toBe('/api/paipiange.openmontage.project.delivery.download?id=a%26b&exportId=exp%261')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '成片质检未通过', code: 'DELIVERY_QC_FAILED', details: { deliverable: 'video' } }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    })))
    await expect(api.exportOpenMontageDelivery('p1', { clientRequestId: 'x' })).rejects.toMatchObject({
      status: 409,
      code: 'DELIVERY_QC_FAILED',
      message: '成片质检未通过',
      details: { deliverable: 'video' },
    })
  })
})
