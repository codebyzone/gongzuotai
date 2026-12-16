import { describe, expect, it } from 'vitest'
import type { OpenMontageComposeResponse, OpenMontageEditResponse, OpenMontageSnapshot } from '../hostClient'
import {
  buildComposeSummary,
  buildEditSummary,
  extractComposeIssues,
  formatProductionBytes,
  formatProductionSeconds,
  isMissingProductionArtifactError,
  postProductionStageBlockReason,
  shortProductionHash,
} from './postProductionModel'

function snapshot(overrides: Partial<OpenMontageSnapshot> = {}): OpenMontageSnapshot {
  return {
    project: {
      id: 'proj-prod-1',
      title: '虚构后期项目',
      pipeline: 'animated-explainer',
      engineCommit: 'c'.repeat(40),
      manifestHash: 'm'.repeat(64),
      agentKind: 'local',
      revision: 3,
      status: 'draft',
      currentStage: 'assets',
      sourceType: null,
      sourceId: null,
      sourceRevision: null,
      settings: {},
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
      archivedAt: null,
    },
    revision: 3,
    stages: [],
    artifacts: [],
    approvals: [],
    costs: [],
    runs: [],
    activeRun: null,
    lastEventSeq: 0,
    ...overrides,
  }
}

function editResponse(overrides: Partial<OpenMontageEditResponse> = {}): OpenMontageEditResponse {
  return {
    artifact: {
      id: 'edit-art-1',
      projectId: 'proj-prod-1',
      stageKey: 'edit',
      type: 'edit_decisions',
      artifactRevision: 2,
      relativePath: 'artifacts/edit_decisions.r2.json',
      sha256: 'a'.repeat(64),
      mime: 'application/json',
      sizeBytes: 1200,
      metadata: {},
      assetId: null,
      createdAt: '2026-12-16T01:00:00.000Z',
    },
    artifactId: 'edit-art-1',
    editDecisions: {},
    editDecisionsRevision: 2,
    artifactHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    approvalStatus: 'not_required',
    timeline: { totalSeconds: 36.04 },
    cutCount: 4,
    narrationSegmentCount: 4,
    musicUsed: false,
    renderRuntime: 'remotion',
    networkUsed: false,
    paidCalls: false,
    ...overrides,
  }
}

function composeResponse(overrides: Partial<OpenMontageComposeResponse> = {}): OpenMontageComposeResponse {
  return {
    artifact: {
      id: 'report-art-1',
      projectId: 'proj-prod-1',
      stageKey: 'compose',
      type: 'render_report',
      artifactRevision: 1,
      relativePath: 'artifacts/render_report.r1.json',
      sha256: 'b'.repeat(64),
      mime: 'application/json',
      sizeBytes: 2000,
      metadata: {},
      assetId: null,
      createdAt: '2026-12-16T02:00:00.000Z',
    },
    artifactId: 'report-art-1',
    renderReport: {},
    finalReview: { status: 'pass', issues_found: [] },
    composeRevision: 1,
    bundleHash: '1234567890abcdef1234567890abcdef',
    approvalStatus: 'not_required',
    qcPassed: true,
    qc: { passed: true, issues: [], checks: {} },
    output: {
      width: 1080,
      height: 1920,
      fps: 30,
      durationSeconds: 36.04,
      sizeBytes: 8_388_608,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
    },
    renderRuntime: 'remotion',
    rendererFamily: 'explainer-teacher',
    attempt: 1,
    networkUsed: false,
    paidCalls: false,
    ...overrides,
  }
}

describe('post-production model', () => {
  it('summarizes edit decisions and compose QC results with safe hashes and outputs', () => {
    const edit = buildEditSummary(editResponse())
    expect(edit.statusLabel).toBe('剪辑决策已生成')
    expect(edit.statusTone).toBe('success')
    expect(edit.approvalLabel).toBe('无需审批')
    expect(edit.facts.map((fact) => fact.label)).toContain('剪辑总时长')
    expect(edit.facts.find((fact) => fact.key === 'duration')?.value).toBe('36.04 秒')
    expect(edit.facts.find((fact) => fact.key === 'cuts')?.value).toBe('4 个')
    expect(edit.hashShort).toBe('a1b2c3d4e5f6…8f90')

    const pendingEdit = buildEditSummary(editResponse({ approvalStatus: 'pending', approvalRequired: true }))
    expect(pendingEdit.statusLabel).toBe('已生成，待审批')
    expect(pendingEdit.statusTone).toBe('warning')

    const compose = buildComposeSummary(composeResponse())
    expect(compose.statusLabel).toBe('质检通过，渲染完成')
    expect(compose.statusTone).toBe('success')
    expect(compose.facts.find((fact) => fact.key === 'output')?.value)
      .toBe('1080×1920 · 30 fps · 0:36 · h264 / aac · 8.00 MB')
    expect(compose.issues).toEqual([])

    const failed = buildComposeSummary(composeResponse({
      qcPassed: false,
      qc: { passed: false, issues: ['video_duration_short'], checks: {} },
      finalReview: { status: 'fail', issues_found: ['video_duration_short', 'audio_missing'] },
    }))
    expect(failed.statusLabel).toBe('质检未通过')
    expect(failed.statusTone).toBe('danger')
    expect(failed.issues).toEqual(['video_duration_short', 'audio_missing'])
    expect(extractComposeIssues(composeResponse({
      qc: { passed: false, issues: ['secret token=abc', 'video_duration_short'], checks: {} },
      finalReview: { issues_found: ['audio_missing'] },
    }))).toEqual(['secret token=[REDACTED]', 'video_duration_short', 'audio_missing'])
  })

  it('blocks late-stage generation for archived, running or active-stage projects', () => {
    expect(postProductionStageBlockReason(snapshot(), 'edit')).toBeNull()
    expect(postProductionStageBlockReason(snapshot({ project: { ...snapshot().project, archivedAt: '2026-12-16T03:00:00.000Z' } }), 'edit'))
      .toContain('项目已归档')
    expect(postProductionStageBlockReason(snapshot({ project: { ...snapshot().project, status: 'running' } }), 'compose'))
      .toContain('项目状态「running」')
    expect(postProductionStageBlockReason(snapshot({
      project: { ...snapshot().project, status: 'queued' },
      activeRun: {
        runId: 'run-1', projectId: 'proj-prod-1', stageKey: 'compose', stageRevision: 1, taskId: null,
        leaseOwner: null, leaseExpiresAt: null, status: 'running', remoteRef: null, createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z',
      },
    }), 'compose')).toContain('活跃运行')
    expect(postProductionStageBlockReason(snapshot({
      stages: [{
        projectId: 'proj-prod-1', stageKey: 'edit', stageRevision: 2, status: 'running', taskId: null,
        checkpointRef: null, checkpointHash: null, attempt: 1, errorCode: null, updatedAt: '2026-12-16T00:00:00.000Z',
      }],
    }), 'edit')).toBe('剪辑决策阶段仍在执行，暂不能重新生成')
  })

  it('recognizes missing artifact errors and formats helper values', () => {
    expect(isMissingProductionArtifactError({ code: 'EDIT_ARTIFACT_NOT_FOUND' })).toBe(true)
    expect(isMissingProductionArtifactError({ code: 'COMPOSE_ARTIFACT_NOT_FOUND' })).toBe(true)
    expect(isMissingProductionArtifactError({ code: 'OTHER' })).toBe(false)
    expect(isMissingProductionArtifactError(null)).toBe(false)
    expect(shortProductionHash(null)).toBe('—')
    expect(shortProductionHash('short')).toBe('short')
    expect(formatProductionBytes(undefined)).toBe('未知大小')
    expect(formatProductionBytes(512)).toBe('512 B')
    expect(formatProductionBytes(2048)).toBe('2.0 KB')
    expect(formatProductionSeconds(125)).toBe('2:05')
    expect(formatProductionSeconds(-1)).toBe('未知时长')
  })
})
