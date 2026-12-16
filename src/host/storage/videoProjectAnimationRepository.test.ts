import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type { OpenMontageAnimationExtraction, OpenMontageAnimationRenderState } from '../../shared/openmontage/animation'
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
  const root = join(tmpdir(), `paipiange-anim-repo-${randomUUID()}`)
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

function extractionFixture(): OpenMontageAnimationExtraction {
  return {
    version: '1.0',
    pipeline: 'character-animation',
    projectTitle: '角色动画测试',
    brief: '测试角色与镜头动作',
    playbook: 'flat-motion-graphics',
    playbookSource: 'recommended',
    manifest: {
      name: 'character-animation',
      version: '0.1',
      manifestHash: 'a'.repeat(64),
      description: '角色动画测试 manifest',
      category: 'animation',
      stability: 'experimental',
      requiredSkills: ['pipelines/character-animation/character-design-director'],
      compatiblePlaybooks: { recommended: ['flat-motion-graphics'], alsoWorks: [], customAllowed: false },
      stages: [{ name: 'character_design', checkpointRequired: false, requiredTools: ['character_spec_generator'], optionalTools: [], produces: [] }],
      tools: ['character_spec_generator'],
      assetTools: [],
      composeTools: [],
      referenceInputSupported: false,
      analysisTools: [],
      detectedPipeline: 'character-animation',
    },
    capabilities: {
      runtime: 'local-vector-2d',
      twoD: { supported: true, renderer: 'local-2d-vector', note: '2D 可用' },
      threeD: { supported: false, declaredTools: [], availableTools: [], scenesRequested: 0, note: '3D 未接入' },
      browserPreviewAvailable: true,
      browserPreviewNote: '无头浏览器预览',
      output: { width: 1280, height: 720, fps: 24, aspectRatio: '16:9' },
    },
    characters: [],
    scenes: [],
    artifacts: {
      characterDesign: null,
      rigPlan: null,
      poseLibrary: null,
      actionTimeline: {
        version: '1.0',
        fps: 24,
        scenes: [],
        metadata: { pipeline: 'character-animation', source: 'workbench-animation-import' },
      },
    },
    estimatedDurationSec: 1.5,
    warnings: [],
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
}

function renderStateFixture(projectId: string, overrides: Partial<OpenMontageAnimationRenderState> = {}): OpenMontageAnimationRenderState {
  const output: NonNullable<OpenMontageAnimationRenderState['output']> = {
    path: 'renders/animation/animation.mp4',
    fileName: 'character-animation-test.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 4096,
    sha256: 'e'.repeat(64),
    durationSeconds: 1.5,
    width: 1280,
    height: 720,
    fps: 24,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sceneCount: 1,
    characterCount: 1,
    qaStatus: 'pass',
    previewPath: 'renders/animation/preview.html',
    artifactsPath: 'renders/animation/artifacts.json',
    qaReportPath: 'renders/animation/qa-report.json',
    sourcesPath: 'renders/animation/animation.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
  return {
    projectId,
    pipeline: 'character-animation',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:01:00.000Z',
    planHash: 'd'.repeat(64),
    shots: [{
      sceneId: 'shot-01',
      order: 1,
      title: '开场',
      status: 'succeeded',
      redoCount: 0,
      lastRedoReason: null,
      lastRedoAt: null,
      inputHash: 'f'.repeat(64),
      outputPath: 'renders/animation/shots/shot-01.mp4',
      sha256: 'c'.repeat(64),
      durationSec: 1.5,
      attempts: [{
        attempt: 1,
        status: 'succeeded',
        startedAt: '2026-12-17T10:00:00.000Z',
        finishedAt: '2026-12-17T10:00:05.000Z',
        error: null,
        sha256: 'c'.repeat(64),
        redoReason: null,
        variant: 'base',
      }],
      appliedTweaks: [],
      appliedActionOverrides: [],
    }],
    qa: null,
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

describe('video project animation persistence (migration v33)', () => {
  it('creates animation tables/indexes/triggers and allows animation import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(35)
      expect(getSchemaVersion(db)).toBe(35)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name LIKE '%animation%' ORDER BY name",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_animations',
        'idx_video_project_animations_source',
        'video_project_animations_immutable',
        'video_project_animation_renders',
      ]) expect(names.has(name)).toBe(true)
      expect(db.pragma('foreign_key_check')).toEqual([])

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'animation', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'animation',
        sourceId: 'animation:animation:aaaaaaaaaaaa',
        sourceRevision: 1,
        snapshotHash: 'b'.repeat(64),
        title: '动画样片',
        text: { title: '动画样片', summary: 'summary', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: '本机渲染' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T10:00:00.000Z',
      })
      expect(snapshot.sourceType).toBe('animation')
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('animation')
    } finally {
      db.close()
    }
  })

  it('persists immutable extraction records, validates inputs, rejects duplicates and cascades delete', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'character-animation', engineCommit: ENGINE_COMMIT })
      const extraction = extractionFixture()
      expect(() => repo.saveProjectAnimationImport({
        projectId: 'missing',
        pipeline: 'character-animation',
        sourceKey: 'animation:character-animation:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Video project not found/)
      expect(() => repo.saveProjectAnimationImport({
        projectId: project.id,
        pipeline: 'screen-demo' as 'animation',
        sourceKey: 'animation:character-animation:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/Invalid animation pipeline/)
      expect(() => repo.saveProjectAnimationImport({
        projectId: project.id,
        pipeline: 'character-animation',
        sourceKey: 'animation:character-animation:aaaaaaaaaaaa',
        sourceHash: 'not-a-sha',
        extraction,
      })).toThrow(/Invalid animation source hash/)

      const saved = repo.saveProjectAnimationImport({
        projectId: project.id,
        pipeline: 'character-animation',
        sourceKey: 'animation:character-animation:aaaaaaaaaaaa',
        sourceHash: 'A'.repeat(64),
        extraction,
      })
      expect(saved.pipeline).toBe('character-animation')
      expect(saved.sourceHash).toBe('a'.repeat(64))
      expect(saved.extraction.playbook).toBe('flat-motion-graphics')
      expect(() => repo.saveProjectAnimationImport({
        projectId: project.id,
        pipeline: 'character-animation',
        sourceKey: 'animation:character-animation:aaaaaaaaaaaa',
        sourceHash: 'a'.repeat(64),
        extraction,
      })).toThrow(/already exists/)

      expect(() => db.prepare(
        "UPDATE video_project_animations SET extraction_json = '{}' WHERE project_id = ?",
      ).run(project.id)).toThrow(/immutable/)

      expect(repo.getProjectAnimationImport(project.id)?.extraction.projectTitle).toBe('角色动画测试')

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectAnimationImport(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_animations').get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('upserts render state, keeps output_json in sync and clears output on failure', () => {
    const { db } = openMigrated()
    const repo = new VideoProjectRepository(db)
    try {
      const project = repo.createProject({ pipeline: 'character-animation', engineCommit: ENGINE_COMMIT })
      const state = renderStateFixture(project.id)
      const saved = repo.saveProjectAnimationRender(project.id, state)
      expect(saved.output?.sha256).toBe(state.output?.sha256)
      expect(saved.state.shots[0].sceneId).toBe('shot-01')

      const updatedState = renderStateFixture(project.id, {
        shots: [{ ...state.shots[0], redoCount: 1, lastRedoReason: '角色配色修正' }],
      })
      const updated = repo.saveProjectAnimationRender(project.id, updatedState)
      expect(updated.state.shots[0].redoCount).toBe(1)
      expect(updated.state.shots[0].lastRedoReason).toBe('角色配色修正')

      const failed = renderStateFixture(project.id, { status: 'failed', output: null, error: '渲染失败' })
      const failedSaved = repo.saveProjectAnimationRender(project.id, failed)
      expect(failedSaved.state.status).toBe('failed')
      expect(failedSaved.state.error).toBe('渲染失败')
      expect(failedSaved.output).toBeNull()
      const row = db.prepare('SELECT output_json FROM video_project_animation_renders WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(row.output_json).toBeNull()

      expect(() => repo.saveProjectAnimationRender('missing', renderStateFixture('missing'))).toThrow(/Video project not found/)

      repo.deleteProject(project.id, 1)
      expect(repo.getProjectAnimationRender(project.id)).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates v32 import tables to v33 preserving existing snapshots, links and events', () => {
    const { db, file } = openMigrated(32)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'gzh',
        sourceId: 'gzh:1234567890abcdef',
        sourceRevision: 1,
        snapshotHash: '9'.repeat(64),
        title: '既有公众号导入',
        text: { title: '既有公众号导入', summary: 's', body: 'body', language: 'zh-CN' },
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
      expect(getSchemaVersion(reopened)).toBe(35)
      expect(reopened.pragma('foreign_key_check')).toEqual([])
      const snapshotRow = reopened.prepare('SELECT id, source_type, title FROM video_project_import_snapshots WHERE id = ?').get(snapshotId)
      expect(snapshotRow).toEqual({ id: snapshotId, source_type: 'gzh', title: '既有公众号导入' })
      const linkRow = reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId)
      expect(linkRow).toMatchObject({
        project_id: projectId,
        snapshot_id: snapshotId,
        source_type: 'gzh',
        retention_policy: 'retain_snapshot',
        import_version: 1,
      })
      expect(reopened.prepare("SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?").get(projectId)).toEqual({ count: 1 })
      const names = new Set((reopened.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots_immutable','idx_video_project_import_snapshots_source','idx_video_project_imports_source','video_project_animations','video_project_animation_renders')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      for (const name of [
        'video_project_import_snapshots_immutable',
        'idx_video_project_import_snapshots_source',
        'idx_video_project_imports_source',
        'video_project_animations',
        'video_project_animation_renders',
      ]) expect(names.has(name)).toBe(true)

      const repo = new VideoProjectRepository(reopened)
      const project = repo.createProject({ pipeline: 'animation', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'animation',
        sourceId: 'animation:animation:0123456789ab',
        sourceRevision: 1,
        snapshotHash: '8'.repeat(64),
        title: '动画导入',
        text: { title: '动画导入', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: '本机渲染' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      expect(repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' }).snapshot.sourceType).toBe('animation')
    } finally {
      reopened.close()
    }
  })
})
