import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageSpokespersonExtraction,
  OpenMontageSpokespersonRenderOutput,
  OpenMontageSpokespersonRenderState,
} from '../../shared/openmontage/spokespersonPipeline'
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
  const root = join(tmpdir(), `paipiange-spokesperson-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const file = join(root, 'paipiange.sqlite')
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, version)
  return { db, file }
}

function extractionFixture(): OpenMontageSpokespersonExtraction {
  return {
    version: '1.0',
    pipeline: 'talking-head',
    path: 'real_footage',
    projectTitle: '真实口播短片测试',
    brief: '口播剪辑',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    aspectRatio: '9:16',
    width: 720,
    height: 1280,
    fps: 24,
    maxDurationSec: 20,
    manifest: {
      name: 'talking-head',
      version: '2.0',
      manifestHash: 'a'.repeat(64),
      description: '测试 manifest',
      category: 'talking_head',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional'], alsoWorks: [], customAllowed: true },
      stages: [{ name: 'compose', checkpointRequired: false, requiredTools: ['video_compose', 'audio_mixer'], optionalTools: [], produces: [] }],
      declaredTools: ['transcriber', 'subtitle_gen', 'video_compose', 'audio_mixer'],
      composeTools: ['video_compose', 'audio_mixer'],
      retrievalTools: [],
      generationTools: [],
      requiredSkillsNote: '本地口播',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'talking.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'b'.repeat(64),
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试作者',
      usageNotes: '自有内容',
      provenance: { provider: 'user_upload_asset', originalName: 'talking.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 8, width: 1280, height: 720, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: 'talking.srt',
      sourceAssetId: null,
      sourceSha256: 'c'.repeat(64),
      segmentCount: 1,
      segments: [{
        id: 'seg-001',
        index: 1,
        startSec: 0,
        endSec: 8,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:08.000',
        speaker: '说话人A',
        speakerLabeled: true,
        text: '大家好，这是真实口播素材。',
      }],
      speakers: ['说话人A'],
      speakerLabelsComplete: true,
      durationSec: 8,
      srtPath: null,
      note: '用户提供带时间码转录',
      noFabricatedSpeech: true,
    },
    consent: {
      footageAuthorized: true,
      voiceAuthorized: true,
      avatarAuthorized: false,
      authorizedAvatarName: '',
      authorizedVoiceName: '',
      consentNotes: '',
      costConfirmed: true,
      currency: 'CNY',
      capMinor: 1000,
      note: '已确认授权与成本',
    },
    lipSync: {
      mode: 'original_footage_preserved',
      providerSynthesis: false,
      interfaceVerified: true,
      verified: true,
      manualReviewRequired: true,
      manualReviewInstructions: '渲染前人工复核口型与原声同步',
      note: '不克隆声音',
    },
    editPlan: {
      mode: 'single_take',
      maxDurationSec: 20,
      selectedSegmentIds: ['seg-001'],
      segments: [{
        id: 'edit-01',
        order: 1,
        transcriptSegmentId: 'seg-001',
        sourceStartSec: 0,
        sourceEndSec: 8,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:08.000',
        outputStartSec: 0,
        outputEndSec: 8,
        durationSec: 8,
        speaker: '说话人A',
        speakerLabeled: true,
        text: '大家好，这是真实口播素材。',
        subtitleLines: [],
      }],
      cutCount: 0,
      totalDurationSec: 8,
      note: '按完整转录段边界剪辑',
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
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'talking.mp4',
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
      path: 'real_footage',
      mode: 'local_ffmpeg_talking_head',
      label: '本机 FFmpeg 真实口播',
      requestedProvider: 'local-ffmpeg-talking-head',
      activeProvider: 'local-ffmpeg-talking-head',
      avatarProvidersAvailable: false,
      avatarProviders: [],
      realtimeConversation: false,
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
      activeProvider: 'local-ffmpeg-talking-head',
      path: 'real_footage',
      transcriptMode: 'embedded_or_provided_only',
      realtimeConversation: false,
      avatarProviders: [],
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

function outputFixture(): OpenMontageSpokespersonRenderOutput {
  return {
    path: 'renders/spokesperson/talking-head-test.mp4',
    fileName: 'talking-head-test.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 2048,
    sha256: 'e'.repeat(64),
    durationSeconds: 8,
    width: 720,
    height: 1280,
    fps: 24,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sourceAssetId: 'asset-video-1',
    transcriptOrigin: 'provided_srt',
    licenseCount: 1,
    editSegments: [{
      id: 'edit-01',
      order: 1,
      transcriptSegmentId: 'seg-001',
      sourceStartSec: 0,
      sourceEndSec: 8,
      sourceStartTimecode: '00:00:00.000',
      sourceEndTimecode: '00:00:08.000',
      outputStartSec: 0,
      outputEndSec: 8,
      durationSec: 8,
      speaker: '说话人A',
      speakerLabeled: true,
      text: '大家好，这是真实口播素材。',
      subtitleLineCount: 1,
    }],
    cutCount: 0,
    subtitlePath: 'renders/spokesperson/edit.ass',
    subtitleSrtPath: 'renders/spokesperson/edit.srt',
    subtitleLineCount: 1,
    subtitleEventCount: 1,
    subtitleWithinBounds: true,
    lipSyncReview: {
      required: true,
      confirmed: true,
      confirmedAt: '2026-12-17T10:00:00.000Z',
      method: 'manual',
      outcome: 'accepted',
      instructions: '人工复核口型与原声同步',
      note: '用户已确认',
    },
    transcriptPath: 'renders/spokesperson/transcript.srt',
    editPlanPath: 'renders/spokesperson/edit-plan.json',
    licensesPath: 'renders/spokesperson/licenses.json',
    consentPath: 'renders/spokesperson/consent.json',
    budgetPath: 'renders/spokesperson/budget.json',
    sourcesPath: 'renders/spokesperson/spokesperson.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
}

function renderStateFixture(projectId: string, overrides: Partial<OpenMontageSpokespersonRenderState> = {}): OpenMontageSpokespersonRenderState {
  return {
    projectId,
    pipeline: 'talking-head',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    lipSyncReviewConfirmed: true,
    lipSyncReview: outputFixture().lipSyncReview,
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

describe('video project spokesperson pipeline persistence (migration v36)', () => {
  it('creates spokesperson tables/indexes/triggers and allows spokesperson_pipeline import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(37)
      expect(getSchemaVersion(db)).toBe(37)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots','video_project_imports','video_project_spokesperson_pipelines','video_project_spokesperson_renders','video_project_spokesperson_pipelines_immutable','idx_video_project_spokesperson_pipelines_source')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      expect(names.size).toBe(6)

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'talking-head', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'spokesperson_pipeline',
        sourceId: 'spokesperson-pipeline:talking-head:1234567890ab',
        sourceRevision: 1,
        snapshotHash: '8'.repeat(64),
        title: '口播短片',
        text: { title: '口播短片', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权口播' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' })

      const extraction = extractionFixture()
      const saved = repo.saveProjectSpokespersonImport({
        projectId: project.id,
        pipeline: 'talking-head',
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })
      expect(saved.pipeline).toBe('talking-head')
      expect(saved.extraction.editPlan.segments).toHaveLength(1)
      expect(repo.getProjectSpokespersonImport(project.id)?.extraction.consent.footageAuthorized).toBe(true)

      expect(() => db.prepare("UPDATE video_project_spokesperson_pipelines SET pipeline = 'avatar-spokesperson' WHERE project_id = ?").run(project.id)).toThrow(/immutable/)
      expect(() => repo.saveProjectSpokespersonImport({
        projectId: project.id,
        pipeline: 'talking-head',
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })).toThrow(/already exists/)
      expect(() => repo.saveProjectSpokespersonImport({
        projectId: repo.createProject({ pipeline: 'talking-head', engineCommit: ENGINE_COMMIT }).id,
        pipeline: 'bogus' as never,
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })).toThrow('Invalid spokesperson pipeline')
    } finally {
      db.close()
    }
  })

  it('persists render state, upserts failures clearing output, and cascades on project delete', () => {
    const { db } = openMigrated()
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'talking-head', engineCommit: ENGINE_COMMIT })
      const saved = repo.saveProjectSpokespersonRender(project.id, renderStateFixture(project.id))
      expect(saved.output?.lipSyncReview.method).toBe('manual')
      expect(saved.output?.sha256).toBe('e'.repeat(64))

      const failed = repo.saveProjectSpokespersonRender(project.id, renderStateFixture(project.id, {
        status: 'failed',
        output: null,
        error: '渲染失败',
      }))
      expect(failed.output).toBeNull()
      expect(failed.state.error).toBe('渲染失败')
      expect(repo.getProjectSpokespersonRender(project.id)?.state.status).toBe('failed')

      repo.deleteProject(project.id, project.revision)
      expect(repo.getProjectSpokespersonRender(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_spokesperson_pipelines WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('migrates v35 import tables to v36 preserving existing snapshots, links, clip extraction and events', () => {
    const { db, file } = openMigrated(35)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'clip-factory', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'clip_pipeline',
        sourceId: 'clip-pipeline:clip-factory:abcdef123456',
        sourceRevision: 1,
        snapshotHash: '9'.repeat(64),
        title: '既有切片导入',
        text: { title: '既有切片导入', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权切片' },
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
      expect(getSchemaVersion(reopened)).toBe(37)
      expect(reopened.pragma('foreign_key_check')).toEqual([])
      expect(reopened.prepare('SELECT id, source_type, title FROM video_project_import_snapshots WHERE id = ?').get(snapshotId))
        .toEqual({ id: snapshotId, source_type: 'clip_pipeline', title: '既有切片导入' })
      expect(reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId))
        .toMatchObject({ project_id: projectId, snapshot_id: snapshotId, source_type: 'clip_pipeline', retention_policy: 'retain_snapshot', import_version: 1 })
      expect(reopened.prepare('SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?').get(projectId)).toEqual({ count: 1 })
      expect(() => reopened.prepare("UPDATE video_project_import_snapshots SET title = 'tampered' WHERE id = ?").run(snapshotId)).toThrow(/immutable/)

      const repo = new VideoProjectRepository(reopened)
      const project = repo.createProject({ pipeline: 'talking-head', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'spokesperson_pipeline',
        sourceId: 'spokesperson-pipeline:talking-head:fedcba654321',
        sourceRevision: 1,
        snapshotHash: '7'.repeat(64),
        title: '口播短片',
        text: { title: '口播短片', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权口播' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' })
      const extraction = extractionFixture()
      repo.saveProjectSpokespersonImport({
        projectId: project.id,
        pipeline: 'talking-head',
        sourceKey: snapshot.sourceId,
        sourceHash: 'e'.repeat(64),
        extraction,
      })
      const state = repo.saveProjectSpokespersonRender(project.id, renderStateFixture(project.id))
      expect(state.state.status).toBe('succeeded')
      expect(reopened.pragma('foreign_key_check')).toEqual([])
    } finally {
      reopened.close()
    }
  })
})
