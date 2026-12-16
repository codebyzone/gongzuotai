import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type { OpenMontageReferenceExtraction, OpenMontageReferencePreviewState } from '../../shared/openmontage/referenceAnalysis'
import { getSchemaVersion, latestSchemaVersion, migrateDatabase } from './migrations'
import { VideoProjectRepository } from './videoProjectRepository'

const roots: string[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

function tempRoot(): string {
  const root = join(tmpdir(), `paipiange-reference-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function openMigrated(version = latestSchemaVersion): { db: Database.Database; file: string } {
  const file = join(tempRoot(), 'paipiange.sqlite')
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, version)
  return { db, file }
}

function extractionFixture(): OpenMontageReferenceExtraction {
  const sha = 'a'.repeat(64)
  return {
    version: '1.0',
    projectTitle: '参考视频分析测试',
    briefText: '测试创意 brief',
    source: {
      mode: 'asset',
      assetId: 'asset-video-1',
      url: null,
      label: '授权参考片',
      fileName: 'reference.mp4',
      mimeType: 'video/mp4',
      sha256: sha,
      sizeBytes: 2048,
      rights: { confirmed: true, note: '测试授权说明', license: 'CC-BY-4.0', attribution: '测试作者' },
      downloaded: false,
      remoteFetchUsed: false,
      remoteCalls: 0,
      networkUsed: false,
    },
    report: {
      schemaVersion: '1.0',
      generatedAt: '2026-12-17T10:00:00.000Z',
      method: 'local_ffprobe_ffmpeg',
      analystSkill: 'video-reference-analyst',
      media: {
        width: 640,
        height: 360,
        aspectRatio: '16:9',
        fps: 30,
        durationSec: 4,
        videoCodec: 'h264',
        audioCodec: null,
        hasAudio: false,
        hasEmbeddedSubtitle: false,
      },
      shots: {
        count: 2,
        averageSec: 2,
        minSec: 2,
        maxSec: 2,
        blitzCutCount: 0,
        cutsPerMinute: 15,
        detectionMethod: 'scene_detect',
        cutTimestamps: [2],
        items: [
          { id: 'shot-01', index: 0, startSec: 0, endSec: 2, durationSec: 2, keyframeId: 'kf-01' },
          { id: 'shot-02', index: 1, startSec: 2, endSec: 4, durationSec: 2, keyframeId: 'kf-02' },
        ],
      },
      rhythm: {
        audioAnalyzed: false,
        bpm: null,
        beatCount: 0,
        downbeatCount: 0,
        dropTimestamps: [],
        energyCurve: [],
        recommendedPacingMode: 'balanced',
        averageShotSec: 2,
        minShotSec: 2,
        maxShotSec: 2,
        blitzCutCount: 0,
        note: '无音轨',
      },
      keyframes: [
        {
          id: 'kf-01',
          fileName: 'kf-01.jpg',
          relativePath: 'reference/frames/kf-01.jpg',
          shotIndex: 0,
          timestampSec: 1,
          timecode: '00:00:01.000',
          width: 640,
          height: 360,
          sizeBytes: 100,
          sha256: 'b'.repeat(64),
        },
      ],
      contactSheet: {
        fileName: 'contact-sheet.jpg',
        relativePath: 'reference/contact-sheet.jpg',
        width: 640,
        height: 360,
        sizeBytes: 120,
        sha256: 'c'.repeat(64),
      },
      transcript: {
        status: 'not_available',
        origin: 'none',
        language: 'unknown',
        segmentCount: 0,
        segments: [],
        text: '',
        reason: '无内嵌字幕',
      },
      fiveAspect: {
        method: 'local_telemetry_only',
        subject: 'N/A',
        subjectMotion: '实测',
        scene: 'N/A',
        spatialFraming: '16:9',
        camera: 'N/A',
        manualReviewRequired: true,
        note: '零付费',
      },
      practicalNotes: ['测试'],
      noFrameByFramePromise: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
    },
    concepts: [],
    preview: {
      requestedUpstreamSampleFirst: true,
      durationSec: 12,
      conceptIds: [],
      note: 'sample-first',
      noFrameByFrameCopy: true,
    },
    warnings: [],
    notes: null,
    paidCalls: false,
    remoteFetchUsed: false,
    remoteCalls: 0,
    networkUsed: false,
    generatedAt: '2026-12-17T10:00:00.000Z',
  }
}

function previewStateFixture(projectId: string, overrides: Partial<OpenMontageReferencePreviewState> = {}): OpenMontageReferencePreviewState {
  return {
    projectId,
    conceptId: 'concept-structure',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:01:00.000Z',
    planHash: 'd'.repeat(64),
    output: {
      path: 'renders/reference-preview/preview-concept-structure.mp4',
      fileName: 'reference-preview-test-concept-structure.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'e'.repeat(64),
      durationSeconds: 12,
      width: 1280,
      height: 720,
      fps: 30,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      conceptId: 'concept-structure',
      conceptTitle: '同结构换主题',
      keyframeCount: 1,
      sourceSha256: 'a'.repeat(64),
      noFrameByFrameCopy: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      subtitlesBurnedIn: true,
      sourcesPath: 'renders/reference-preview/preview-concept-structure.sources.json',
      createdAt: '2026-12-17T10:01:00.000Z',
    },
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    noFrameByFrameCopy: true,
    createdAt: '2026-12-17T10:01:00.000Z',
    updatedAt: '2026-12-17T10:01:00.000Z',
    ...overrides,
  }
}

describe('video project reference analysis persistence (migration v31)', () => {
  it('creates reference tables/indexes/trigger and allows reference import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(31)
      expect(getSchemaVersion(db)).toBe(31)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name LIKE '%reference%' OR name LIKE '%import%' ORDER BY name",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      expect(names.has('video_project_reference_analyses')).toBe(true)
      expect(names.has('idx_video_project_reference_analyses_source')).toBe(true)
      expect(names.has('video_project_reference_analyses_immutable')).toBe(true)
      expect(names.has('video_project_reference_previews')).toBe(true)
      expect(names.has('video_project_import_snapshots_immutable')).toBe(true)
      expect(names.has('idx_video_project_imports_source')).toBe(true)
      expect(db.pragma('foreign_key_check')).toEqual([])

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const sha = 'f'.repeat(64)
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'reference',
        sourceId: 'reference:1234567890abcdef',
        sourceRevision: 1,
        snapshotHash: sha,
        title: '参考视频',
        text: { title: '参考视频', summary: 'brief', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: '授权说明' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T10:00:00.000Z',
      })
      expect(snapshot.sourceType).toBe('reference')
      const link = repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' })
      expect(link.snapshot.sourceType).toBe('reference')
    } finally {
      db.close()
    }
  })

  it('persists immutable analysis records, rejects duplicates, and cascades project delete', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const extraction = extractionFixture()
      expect(() => repo.saveProjectReferenceAnalysis({
        projectId: 'missing-project',
        sourceKey: 'reference:missing',
        sourceHash: extraction.source.sha256,
        extraction,
      })).toThrow(/Video project not found/)

      const saved = repo.saveProjectReferenceAnalysis({
        projectId: project.id,
        sourceKey: 'reference:aaaaaaaaaaaaaaaa',
        sourceHash: extraction.source.sha256,
        extraction,
      })
      expect(saved.extraction.source.sha256).toBe(extraction.source.sha256)
      expect(saved.sourceKey).toBe('reference:aaaaaaaaaaaaaaaa')
      expect(() => repo.saveProjectReferenceAnalysis({
        projectId: project.id,
        sourceKey: 'reference:aaaaaaaaaaaaaaaa',
        sourceHash: extraction.source.sha256,
        extraction,
      })).toThrow(/already exists/)

      expect(() => db.prepare(
        "UPDATE video_project_reference_analyses SET extraction_json = '{}' WHERE project_id = ?",
      ).run(project.id)).toThrow(/immutable/)

      expect(repo.getProjectReferenceAnalysis(project.id)?.extraction.report.keyframes[0].fileName).toBe('kf-01.jpg')

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectReferenceAnalysis(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_reference_analyses').get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('upserts preview state, keeps output_json in sync and clears output on failure', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const output = previewStateFixture(project.id).output!
      const saved = repo.saveProjectReferencePreview(project.id, previewStateFixture(project.id))
      expect(saved.output?.sha256).toBe(output.sha256)
      expect(saved.state.output?.path).toBe(output.path)

      const failed = previewStateFixture(project.id, { status: 'failed', output: null, error: '渲染失败' })
      const updated = repo.saveProjectReferencePreview(project.id, failed)
      expect(updated.state.status).toBe('failed')
      expect(updated.state.error).toBe('渲染失败')
      expect(updated.output).toBeNull()
      const row = db.prepare('SELECT output_json FROM video_project_reference_previews WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(row.output_json).toBeNull()

      expect(() => repo.saveProjectReferencePreview(project.id, {
        ...previewStateFixture(project.id),
        warnings: ['x'],
      })).not.toThrow()

      expect(() => repo.saveProjectReferencePreview('missing', previewStateFixture('missing'))).toThrow(/Video project not found/)

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectReferencePreview(project.id)).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates v30 import tables to v31 while preserving existing snapshots, links and GitHub promo records', () => {
    const { db, file } = openMigrated(30)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const sha = '9'.repeat(64)
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'github',
        sourceId: 'github:demo/repo',
        sourceRevision: 1,
        snapshotHash: sha,
        title: '既有 GitHub 导入',
        text: { title: '既有 GitHub 导入', summary: 's', body: 'body', language: 'zh-CN' },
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
      expect(getSchemaVersion(reopened)).toBe(31)
      expect(reopened.pragma('foreign_key_check')).toEqual([])

      const snapshotRow = reopened.prepare('SELECT id, source_type, title FROM video_project_import_snapshots WHERE id = ?').get(snapshotId) as { id: string; source_type: string; title: string } | undefined
      expect(snapshotRow).toEqual({ id: snapshotId, source_type: 'github', title: '既有 GitHub 导入' })
      const linkRow = reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId) as Record<string, unknown>
      expect(linkRow).toMatchObject({
        project_id: projectId,
        snapshot_id: snapshotId,
        source_type: 'github',
        retention_policy: 'retain_snapshot',
        import_version: 1,
      })
      expect(reopened.prepare("SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?").get(projectId)).toEqual({ count: 1 })

      const names = new Set((reopened.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots_immutable','idx_video_project_import_snapshots_source','idx_video_project_imports_source','video_project_reference_analyses','video_project_reference_previews')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_import_snapshots_immutable',
        'idx_video_project_import_snapshots_source',
        'idx_video_project_imports_source',
        'video_project_reference_analyses',
        'video_project_reference_previews',
      ]) expect(names.has(name)).toBe(true)

      expect(() => reopened.prepare(
        "UPDATE video_project_import_snapshots SET title = 'tampered' WHERE id = ?",
      ).run(snapshotId)).toThrow(/immutable/)

      const repo = new VideoProjectRepository(reopened)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'reference',
        sourceId: 'reference:0123456789abcdef',
        sourceRevision: 1,
        snapshotHash: '8'.repeat(64),
        title: '参考分析',
        text: { title: '参考分析', summary: 'brief', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: '授权' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('reference')
    } finally {
      reopened.close()
    }
  })
})
