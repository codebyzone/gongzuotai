import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageMediaPipelineExtraction,
  OpenMontageMediaPipelineRenderState,
} from '../../shared/openmontage/mediaPipeline'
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
  const root = join(tmpdir(), `paipiange-media-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const file = join(root, 'paipiange.sqlite')
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, version)
  return { db, file }
}

function extractionFixture(): OpenMontageMediaPipelineExtraction {
  return {
    version: '1.0',
    pipeline: 'cinematic',
    projectTitle: '素材短片测试',
    brief: '真实素材测试',
    playbook: 'flat-motion-graphics',
    playbookSource: 'recommended',
    aspectRatio: '16:9',
    fps: 24,
    manifest: {
      name: 'cinematic',
      version: '2.0',
      manifestHash: 'a'.repeat(64),
      description: '测试 manifest',
      category: 'video',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['flat-motion-graphics'], alsoWorks: [], customAllowed: false },
      stages: [{ name: 'compose', checkpointRequired: false, requiredTools: ['video_compose'], optionalTools: [], produces: [] }],
      declaredTools: ['video_compose'],
      composeTools: ['video_compose'],
      retrievalTools: [],
      generationTools: [],
      requiredSkillsNote: '本地素材管线',
    },
    materials: [{
      id: 'mat-01',
      assetId: 'asset-1',
      name: 'clip.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 1024,
      sha256: 'b'.repeat(64),
      role: 'footage',
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '',
      usageNotes: '',
      provenance: { provider: 'user_upload_asset', originalName: 'clip.mp4', assetId: 'asset-1' },
      probe: { durationSec: 2, width: 320, height: 180, fps: 24, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasVideo: true },
    }],
    story: {
      beats: [{
        id: 'beat-01',
        order: 1,
        title: '开场',
        narration: '',
        startSec: 0,
        endSec: 1.5,
        durationSec: 1.5,
        materialId: 'mat-01',
        materialName: 'clip.mp4',
        shotType: 'establishing',
        transition: 'cut',
        continuityNote: '开场建立主视觉',
        hero: false,
      }],
      totalDurationSec: 1.5,
      heroBeatCount: 0,
      slotCount: 1,
      continuity: { aspectRatio: '16:9', width: 1280, height: 720, fps: 24, adjacentShots: [] },
    },
    musicPlan: {
      mode: 'silent_opt_out',
      materialId: null,
      assetId: null,
      materialName: null,
      license: null,
      attribution: null,
      note: '无背景音乐',
      silentOptOutReason: '无背景音乐',
    },
    licenses: [{
      materialId: 'mat-01',
      assetId: 'asset-1',
      name: 'clip.mp4',
      role: 'footage',
      author: '',
      license: 'owner-produced',
      licenseUrl: null,
      usageNotes: '',
      sha256: 'b'.repeat(64),
      provenance: '用户上传素材 asset-1',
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
      mode: 'local_ffmpeg_assets',
      label: '本机',
      requestedProvider: 'local-ffmpeg-assets',
      activeProvider: 'local-ffmpeg-assets',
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
      activeProvider: 'local-ffmpeg-assets',
      twoDOnly: true,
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

function renderStateFixture(projectId: string, overrides: Partial<OpenMontageMediaPipelineRenderState> = {}): OpenMontageMediaPipelineRenderState {
  const output: NonNullable<OpenMontageMediaPipelineRenderState['output']> = {
    path: 'renders/media-pipeline/sample.mp4',
    fileName: 'cinematic-test.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 2048,
    sha256: 'e'.repeat(64),
    durationSeconds: 1.5,
    width: 1280,
    height: 720,
    fps: 24,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    beatCount: 1,
    materialCount: 1,
    licenseCount: 1,
    musicMode: 'silent_opt_out',
    musicMixed: false,
    budgetCostMinor: 0,
    sourcesPath: 'renders/media-pipeline/media-pipeline.sources.json',
    manifestPath: 'renders/media-pipeline/media-pipeline.manifest.json',
    licensesPath: 'renders/media-pipeline/media-pipeline.licenses.json',
    budgetPath: 'renders/media-pipeline/media-pipeline.budget.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
  return {
    projectId,
    pipeline: 'cinematic',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    planHash: 'f'.repeat(64),
    output,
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

describe('video project media pipeline persistence (migration v34)', () => {
  it('creates media pipeline tables/indexes/triggers and allows media_pipeline import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(39)
      expect(getSchemaVersion(db)).toBe(39)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name LIKE '%media_pipeline%' ORDER BY name",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_media_pipelines',
        'idx_video_project_media_pipelines_source',
        'video_project_media_pipelines_immutable',
        'video_project_media_pipeline_renders',
      ]) expect(names.has(name)).toBe(true)
      expect(db.pragma('foreign_key_check')).toEqual([])

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'cinematic', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'media_pipeline',
        sourceId: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceRevision: 1,
        snapshotHash: 'b'.repeat(64),
        title: '素材短片样片',
        text: { title: '素材短片样片', summary: 'summary', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '真实素材' },
        sourceStatus: 'available',
        capturedAt: null,
      })
      expect(snapshot.sourceType).toBe('media_pipeline')
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('media_pipeline')
    } finally {
      db.close()
    }
  })

  it('persists immutable extraction records, validates inputs, rejects duplicates and cascades delete', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'cinematic', engineCommit: ENGINE_COMMIT })
      const extraction = extractionFixture()
      expect(() => repo.saveProjectMediaPipelineImport({
        projectId: 'missing',
        pipeline: 'cinematic',
        sourceKey: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Video project not found/)
      expect(() => repo.saveProjectMediaPipelineImport({
        projectId: project.id,
        pipeline: 'screen-demo' as 'cinematic',
        sourceKey: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Invalid media pipeline/)
      expect(() => repo.saveProjectMediaPipelineImport({
        projectId: project.id,
        pipeline: 'cinematic',
        sourceKey: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceHash: 'not-a-sha',
        extraction,
      })).toThrow(/Invalid media pipeline source hash/)

      const saved = repo.saveProjectMediaPipelineImport({
        projectId: project.id,
        pipeline: 'cinematic',
        sourceKey: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceHash: 'A'.repeat(64),
        extraction,
      })
      expect(saved.pipeline).toBe('cinematic')
      expect(saved.sourceHash).toBe('a'.repeat(64))
      expect(saved.extraction.story.beats).toHaveLength(1)
      expect(saved.extraction.licenses[0].license).toBe('owner-produced')
      expect(() => repo.saveProjectMediaPipelineImport({
        projectId: project.id,
        pipeline: 'cinematic',
        sourceKey: 'media-pipeline:cinematic:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/already exists/)

      expect(() => db.prepare(
        "UPDATE video_project_media_pipelines SET extraction_json = '{}' WHERE project_id = ?",
      ).run(project.id)).toThrow(/immutable/)

      expect(repo.getProjectMediaPipelineImport(project.id)?.extraction.projectTitle).toBe('素材短片测试')

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectMediaPipelineImport(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_media_pipelines').get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('upserts render state, keeps output_json in sync and clears output on failure', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'cinematic', engineCommit: ENGINE_COMMIT })
      const state = renderStateFixture(project.id)
      const saved = repo.saveProjectMediaPipelineRender(project.id, state)
      expect(saved.output?.sha256).toBe(state.output?.sha256)
      expect(saved.state.pipeline).toBe('cinematic')
      expect(saved.state.output?.fileName).toBe('cinematic-test.mp4')

      const updated = repo.saveProjectMediaPipelineRender(project.id, renderStateFixture(project.id, { status: 'rendering', output: null }))
      expect(updated.state.status).toBe('rendering')
      expect(updated.output).toBeNull()
      const rowAfterClear = db.prepare('SELECT output_json FROM video_project_media_pipeline_renders WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(rowAfterClear.output_json).toBeNull()

      const failed = repo.saveProjectMediaPipelineRender(project.id, renderStateFixture(project.id, { status: 'failed', output: null, error: '渲染失败' }))
      expect(failed.state.status).toBe('failed')
      expect(failed.state.error).toBe('渲染失败')
      expect(failed.output).toBeNull()

      expect(() => repo.saveProjectMediaPipelineRender('missing', renderStateFixture('missing'))).toThrow(/Video project not found/)

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectMediaPipelineRender(project.id)).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates v33 import tables to v34 preserving existing snapshots, links and events', () => {
    const { db, file } = openMigrated(33)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'animation',
        sourceId: 'animation:character-animation:1234567890ab',
        sourceRevision: 1,
        snapshotHash: '9'.repeat(64),
        title: '既有动画导入',
        text: { title: '既有动画导入', summary: 's', body: 'body', language: 'zh-CN' },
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
      expect(getSchemaVersion(reopened)).toBe(39)
      expect(reopened.pragma('foreign_key_check')).toEqual([])
      expect(reopened.prepare('SELECT id, source_type, title FROM video_project_import_snapshots WHERE id = ?').get(snapshotId))
        .toEqual({ id: snapshotId, source_type: 'animation', title: '既有动画导入' })
      expect(reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId))
        .toMatchObject({ project_id: projectId, snapshot_id: snapshotId, source_type: 'animation', retention_policy: 'retain_snapshot', import_version: 1 })
      expect(reopened.prepare('SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?').get(projectId)).toEqual({ count: 1 })
      const names = new Set((reopened.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots_immutable','idx_video_project_import_snapshots_source','idx_video_project_imports_source','video_project_media_pipelines','video_project_media_pipeline_renders')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_import_snapshots_immutable',
        'idx_video_project_import_snapshots_source',
        'idx_video_project_imports_source',
        'video_project_media_pipelines',
        'video_project_media_pipeline_renders',
      ]) expect(names.has(name)).toBe(true)
    } finally {
      reopened.close()
    }
  })
})
