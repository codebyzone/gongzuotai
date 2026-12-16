import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageClipPipelineExtraction,
  OpenMontageClipPipelineRenderOutput,
  OpenMontageClipPipelineRenderState,
} from '../../shared/openmontage/clipPipeline'
import { getSchemaVersion, latestSchemaVersion, migrateDatabase } from './migrations'
import { VideoProjectRepository } from './videoProjectRepository'

const roots: string[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

function openMigrated(version = latestSchemaVersion): { db: Database.Database; file: string } {
  const root = join(tmpdir(), `paipiange-clip-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const file = join(root, 'paipiange.sqlite')
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, version)
  return { db, file }
}

function extractionFixture(): OpenMontageClipPipelineExtraction {
  return {
    version: '1.0',
    pipeline: 'clip-factory',
    projectTitle: '真实长视频切片测试',
    brief: '抽取核心片段',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    requestedCandidateCount: 2,
    minClipDurationSec: 3,
    maxClipDurationSec: 20,
    manifest: {
      name: 'clip-factory',
      version: '2.0',
      manifestHash: 'a'.repeat(64),
      description: '测试 manifest',
      category: 'video',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional'], alsoWorks: [], customAllowed: false },
      stages: [{ name: 'compose', checkpointRequired: false, requiredTools: ['video_compose', 'video_trimmer', 'audio_mixer'], optionalTools: [], produces: [] }],
      declaredTools: ['video_compose', 'video_trimmer', 'audio_mixer', 'transcriber', 'subtitle_gen'],
      composeTools: ['video_compose', 'video_trimmer', 'audio_mixer'],
      retrievalTools: [],
      generationTools: [],
      requiredSkillsNote: '本地切片',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'long.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'b'.repeat(64),
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试作者',
      usageNotes: '自有内容',
      provenance: { provider: 'user_upload_asset', originalName: 'long.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 20, width: 1280, height: 720, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: 'long.srt',
      sourceAssetId: 'asset-srt-1',
      sourceSha256: 'c'.repeat(64),
      segmentCount: 2,
      segments: [{
        id: 'seg-001',
        index: 1,
        startSec: 0,
        endSec: 4,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:04.000',
        speaker: '说话人A',
        speakerLabeled: true,
        text: '大家好，今天聊聊三个关键方法。',
      }, {
        id: 'seg-002',
        index: 2,
        startSec: 4,
        endSec: 8,
        sourceStartTimecode: '00:00:04.000',
        sourceEndTimecode: '00:00:08.000',
        speaker: '说话人B',
        speakerLabeled: true,
        text: '第一，先明确核心目标。',
      }],
      speakers: ['说话人A', '说话人B'],
      speakerLabelsComplete: true,
      durationSec: 8,
      srtPath: null,
      note: '用户提供带时间码转录',
      noFabricatedSpeech: true,
    },
    subtitlePolicy: {
      aspectRatio: '9:16',
      width: 720,
      height: 1280,
      fontName: 'Microsoft YaHei',
      fontSize: 26,
      sideMarginPx: 40,
      bottomMarginPx: 70,
      topMarginPx: 58,
      maxLines: 3,
      maxCharsPerLine: 24,
      wrapStyle: 'manual',
      noFabricatedSpeech: true,
      note: '安全区字幕',
    },
    candidates: [{
      id: 'candidate-01',
      order: 1,
      title: '候选 1：大家好',
      sourceStartSec: 0,
      sourceEndSec: 4,
      sourceStartTimecode: '00:00:00.000',
      sourceEndTimecode: '00:00:04.000',
      durationSec: 4,
      aspectRatio: '9:16',
      width: 720,
      height: 1280,
      fps: 24,
      segmentIds: ['seg-001'],
      speakers: ['说话人A'],
      text: '大家好，今天聊聊三个关键方法。',
      subtitleLines: [],
      selectionReason: '完整句段边界',
      score: 13,
      noFabricatedSpeech: true,
      sourceTimecodePreserved: true,
    }],
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'long.mp4',
      author: '测试作者',
      license: 'owner-produced',
      licenseUrl: null,
      usageNotes: '自有内容',
      sha256: 'b'.repeat(64),
      provenance: '用户上传授权源视频 asset-video-1',
      declared: true,
    }],
    budget: {
      currency: 'CNY',
      capMinor: 1000,
      estimatedCostMinor: 0,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      approvalRequired: true,
      lineItems: [{ stage: 'compose', tool: 'video_compose', provider: 'local-ffmpeg', costMinor: 0, note: '本机' }],
      note: '零付费',
    },
    provider: {
      mode: 'local_ffmpeg_clips',
      label: '本机 FFmpeg 切片',
      requestedProvider: 'local-ffmpeg-clips',
      activeProvider: 'local-ffmpeg-clips',
      remoteProvidersAvailable: false,
      remoteRequested: [],
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [{ name: 'video_compose', available: true, kind: 'local', reason: '本机' }],
      disabledReasons: [],
      note: '零付费',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      activeProvider: 'local-ffmpeg-clips',
      transcriptMode: 'embedded_or_provided_only',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '本机 FFmpeg',
    },
    warnings: [],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
}

function outputFixture(): OpenMontageClipPipelineRenderOutput {
  return {
    path: 'renders/clip-pipeline/candidates/candidate-01.mp4',
    fileName: 'clip-factory-candidate-01.mp4',
    mimeType: 'video/mp4',
    candidateCount: 2,
    totalDurationSeconds: 8,
    sourceAssetId: 'asset-video-1',
    transcriptOrigin: 'provided_srt',
    licenseCount: 1,
    candidates: [{
      candidateId: 'candidate-01',
      order: 1,
      title: '候选 1：大家好',
      path: 'renders/clip-pipeline/candidates/candidate-01.mp4',
      fileName: 'clip-factory-candidate-01-720x1280.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2048,
      sha256: 'e'.repeat(64),
      durationSeconds: 4,
      width: 720,
      height: 1280,
      fps: 24,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      sourceStartSec: 0,
      sourceEndSec: 4,
      sourceStartTimecode: '00:00:00.000',
      sourceEndTimecode: '00:00:04.000',
      segmentIds: ['seg-001'],
      speakers: ['说话人A'],
      subtitlePath: 'renders/clip-pipeline/candidates/candidate-01.ass',
      subtitleSrtPath: 'renders/clip-pipeline/candidates/candidate-01.srt',
      subtitleLineCount: 1,
      subtitleEventCount: 1,
      subtitleWithinBounds: true,
      sourceTimecodePreserved: true,
      noFabricatedSpeech: true,
      createdAt: '2026-12-17T10:01:00.000Z',
    }],
    transcriptPath: 'renders/clip-pipeline/transcript.srt',
    candidatesPath: 'renders/clip-pipeline/candidates.json',
    licensesPath: 'renders/clip-pipeline/licenses.json',
    budgetPath: 'renders/clip-pipeline/budget.json',
    sourcesPath: 'renders/clip-pipeline/clip-pipeline.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
}

function renderStateFixture(projectId: string, overrides: Partial<OpenMontageClipPipelineRenderState> = {}): OpenMontageClipPipelineRenderState {
  return {
    projectId,
    pipeline: 'clip-factory',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    planHash: 'd'.repeat(64),
    output: outputFixture(),
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:01:00.000Z',
    ...overrides,
  }
}

describe('video project clip pipeline persistence (migration v35)', () => {
  it('creates clip pipeline tables/indexes/triggers and allows clip_pipeline import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(36)
      expect(getSchemaVersion(db)).toBe(36)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name LIKE '%clip_pipeline%' OR name LIKE '%import%' ORDER BY name",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_clip_pipelines',
        'idx_video_project_clip_pipelines_source',
        'video_project_clip_pipelines_immutable',
        'video_project_clip_pipeline_renders',
        'video_project_import_snapshots_immutable',
        'idx_video_project_imports_source',
      ]) expect(names.has(name)).toBe(true)
      expect(db.pragma('foreign_key_check')).toEqual([])

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'clip_pipeline',
        sourceId: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceRevision: 1,
        snapshotHash: 'b'.repeat(64),
        title: '真实长视频切片',
        text: { title: '真实长视频切片', summary: 'summary', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权切片' },
        sourceStatus: 'available',
        capturedAt: null,
      })
      expect(snapshot.sourceType).toBe('clip_pipeline')
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('clip_pipeline')
    } finally {
      db.close()
    }
  })

  it('persists immutable extraction records, validates inputs, rejects duplicates and cascades delete', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      const extraction = extractionFixture()
      expect(() => repo.saveProjectClipPipelineImport({
        projectId: 'missing',
        pipeline: 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Video project not found/)
      expect(() => repo.saveProjectClipPipelineImport({
        projectId: project.id,
        pipeline: 'screen-demo' as 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Invalid clip pipeline/)
      expect(() => repo.saveProjectClipPipelineImport({
        projectId: project.id,
        pipeline: 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'not-a-sha',
        extraction,
      })).toThrow(/Invalid clip pipeline source hash/)

      const saved = repo.saveProjectClipPipelineImport({
        projectId: project.id,
        pipeline: 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'A'.repeat(64),
        extraction,
      })
      expect(saved).toMatchObject({
        projectId: project.id,
        pipeline: 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
      })
      expect(saved.extraction.transcript.segments[0].text).toBe('大家好，今天聊聊三个关键方法。')
      expect(saved.extraction.candidates[0].sourceStartTimecode).toBe('00:00:00.000')
      expect(() => repo.saveProjectClipPipelineImport({
        projectId: project.id,
        pipeline: 'clip-factory',
        sourceKey: 'clip-pipeline:clip-factory:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/already exists/)

      expect(() => db.prepare(
        "UPDATE video_project_clip_pipelines SET extraction_json = '{}' WHERE project_id = ?",
      ).run(project.id)).toThrow(/immutable/)
      expect(() => db.prepare(
        'UPDATE video_project_clip_pipelines SET pipeline = ? WHERE project_id = ?',
      ).run('podcast-repurpose', project.id)).toThrow(/immutable/)

      expect(() => db.prepare(`
        INSERT INTO video_project_clip_pipelines (project_id, pipeline, source_key, source_hash, extraction_json, created_at)
        VALUES ('missing-project', 'clip-factory', 'k', ?, '{}', '2026-12-17T00:00:00.000Z')
      `).run('f'.repeat(64))).toThrow(/FOREIGN KEY/i)

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectClipPipelineImport(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_clip_pipelines').get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('upserts render state, keeps output_json in sync and clears output on failure', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      const other = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      expect(repo.getProjectClipPipelineRender(project.id)).toBeNull()
      expect(() => repo.saveProjectClipPipelineRender('missing', renderStateFixture('missing'))).toThrow(/Video project not found/)
      expect(() => repo.saveProjectClipPipelineRender(project.id, [] as never)).toThrow(/Invalid clip pipeline render state/)

      const state = renderStateFixture(project.id)
      const saved = repo.saveProjectClipPipelineRender(project.id, state)
      expect(saved.output?.candidates[0].candidateId).toBe('candidate-01')
      expect(saved.state.output?.fileName).toBe(state.output?.fileName)
      expect(saved.state.pipeline).toBe('clip-factory')
      expect(saved.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      const failed = repo.saveProjectClipPipelineRender(project.id, renderStateFixture(project.id, { status: 'failed', output: null, error: '渲染失败' }))
      expect(failed.state.status).toBe('failed')
      expect(failed.state.error).toBe('渲染失败')
      expect(failed.output).toBeNull()
      const row = db.prepare('SELECT output_json FROM video_project_clip_pipeline_renders WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(row.output_json).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_clip_pipeline_renders WHERE project_id = ?').get(project.id)).toEqual({ count: 1 })
      expect(repo.getProjectClipPipelineRender(other.id)).toBeNull()

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectClipPipelineRender(project.id)).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates v34 import tables to v35 preserving existing snapshots, links and events', () => {
    const { db, file } = openMigrated(34)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'media_pipeline',
        sourceId: 'media-pipeline:cinematic:1234567890ab',
        sourceRevision: 1,
        snapshotHash: '9'.repeat(64),
        title: '既有素材短片导入',
        text: { title: '既有素材短片导入', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: null },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T08:00:00.000Z',
      })
      snapshotId = snapshot.id
      repo.createProjectImportLink({ projectId, snapshotId, retentionPolicy: 'retain_snapshot' })
      repo.appendEvent({ projectId, eventType: 'project.created', payload: { ok: true } })
    } finally {
      db.close()
    }

    const reopened = new Database(file)
    try {
      reopened.pragma('foreign_keys = ON')
      migrateDatabase(reopened)
      expect(getSchemaVersion(reopened)).toBe(36)
      expect(reopened.pragma('foreign_key_check')).toEqual([])
      expect(reopened.prepare('SELECT id, source_type, title FROM video_project_import_snapshots WHERE id = ?').get(snapshotId))
        .toEqual({ id: snapshotId, source_type: 'media_pipeline', title: '既有素材短片导入' })
      expect(reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId))
        .toMatchObject({ project_id: projectId, snapshot_id: snapshotId, source_type: 'media_pipeline', retention_policy: 'retain_snapshot', import_version: 1 })
      expect(reopened.prepare('SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?').get(projectId)).toEqual({ count: 1 })
      const names = new Set((reopened.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots_immutable','idx_video_project_import_snapshots_source','idx_video_project_imports_source','video_project_clip_pipelines','video_project_clip_pipeline_renders')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_import_snapshots_immutable',
        'idx_video_project_import_snapshots_source',
        'idx_video_project_imports_source',
        'video_project_clip_pipelines',
        'video_project_clip_pipeline_renders',
      ]) expect(names.has(name)).toBe(true)

      expect(() => reopened.prepare(
        "UPDATE video_project_import_snapshots SET title = 'tampered' WHERE id = ?",
      ).run(snapshotId)).toThrow(/immutable/)

      const repo = new VideoProjectRepository(reopened)
      const project = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'clip_pipeline',
        sourceId: 'clip-pipeline:clip-factory:0123456789ab',
        sourceRevision: 1,
        snapshotHash: '8'.repeat(64),
        title: '长视频切片',
        text: { title: '长视频切片', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权切片' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('clip_pipeline')
    } finally {
      reopened.close()
    }
  })
})
