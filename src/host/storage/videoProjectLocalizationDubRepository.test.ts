import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  OpenMontageLocalizationDubExtraction,
  OpenMontageLocalizationDubRenderState,
} from '../../shared/openmontage/localizationDub'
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
  const root = join(tmpdir(), `paipiange-localization-dub-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const file = join(root, 'paipiange.sqlite')
  const db = new Database(file)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, version)
  return { db, file }
}

function extractionFixture(): OpenMontageLocalizationDubExtraction {
  return {
    version: '1.0',
    pipeline: 'localization-dub',
    projectTitle: '视频翻译与配音测试',
    brief: '中文到英文配音',
    playbook: 'clean-professional',
    playbookSource: 'recommended',
    sourceLanguage: 'zh-CN',
    targetLanguage: 'en-US',
    aspectRatio: '16:9',
    width: 1280,
    height: 720,
    fps: 30,
    manifest: {
      name: 'localization-dub',
      version: '2.0',
      manifestHash: 'a'.repeat(64),
      description: '测试 manifest',
      category: 'localization',
      stability: 'beta',
      requiredSkills: [],
      compatiblePlaybooks: { recommended: ['clean-professional'], alsoWorks: [], customAllowed: true },
      stages: [{ name: 'compose', checkpointRequired: false, requiredTools: ['video_compose', 'audio_mixer'], optionalTools: [], produces: [] }],
      declaredTools: ['transcriber', 'subtitle_gen', 'tts_selector', 'video_compose', 'audio_mixer'],
      composeTools: ['video_compose', 'audio_mixer'],
      retrievalTools: [],
      generationTools: [],
      requiredSkillsNote: '本地翻译配音',
    },
    sourceVideo: {
      id: 'src-01',
      assetId: 'asset-video-1',
      name: 'source.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      sha256: 'b'.repeat(64),
      sourceKind: 'user-upload',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试作者',
      usageNotes: '自有内容',
      provenance: { provider: 'user_upload_asset', originalName: 'source.mp4', assetId: 'asset-video-1' },
      probe: { durationSec: 4, width: 640, height: 360, fps: 30, videoCodec: 'h264', audioCodec: 'aac', hasAudio: true, hasVideo: true },
    },
    transcript: {
      origin: 'provided_srt',
      language: 'zh-CN',
      sourceName: 'source.srt',
      sourceAssetId: null,
      sourceSha256: 'c'.repeat(64),
      segmentCount: 1,
      segments: [{
        id: 'seg-001',
        index: 1,
        startSec: 0,
        endSec: 4,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:04.000',
        speaker: '说话人A',
        speakerLabeled: true,
        text: '大家好，这是真实视频翻译素材。',
      }],
      speakers: ['说话人A'],
      speakerLabelsComplete: true,
      durationSec: 4,
      srtPath: null,
      note: '用户提供带时间码转录',
      noFabricatedSpeech: true,
    },
    translation: {
      mode: 'local_llm_translation',
      backend: {
        backendId: 'backend-local',
        backendKind: 'muse2api',
        providerId: 'muse2api:local',
        model: 'muse-spark',
        isLocal: true,
        loopback: true,
        baseUrlHost: 'loopback',
      },
      sourceLanguage: 'zh-CN',
      targetLanguage: 'en-US',
      callCount: 1,
      promptVersion: 'localization-dub-v1',
      segments: [{
        id: 'seg-001',
        index: 1,
        startSec: 0,
        endSec: 4,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:04.000',
        speaker: '说话人A',
        speakerLabeled: true,
        sourceText: '大家好，这是真实视频翻译素材。',
        translatedText: 'Hello everyone, this is a real video localization sample.',
        targetCharCount: 54,
        targetWordCount: 10,
      }],
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: '本机回环翻译',
    },
    alignmentPlan: {
      mode: 'preserve_source_segment_timing',
      totalDurationSec: 4,
      sourceVideoDurationSec: 4,
      segmentCount: 1,
      segments: [{
        id: 'align-01',
        order: 1,
        transcriptSegmentId: 'seg-001',
        startSec: 0,
        endSec: 4,
        sourceStartTimecode: '00:00:00.000',
        sourceEndTimecode: '00:00:04.000',
        durationSec: 4,
        speaker: '说话人A',
        speakerLabeled: true,
        sourceText: '大家好，这是真实视频翻译素材。',
        translatedText: 'Hello everyone, this is a real video localization sample.',
        subtitleLines: [{
          id: 'sub-001',
          segmentId: 'align-01',
          speaker: '说话人A',
          speakerLabeled: true,
          text: 'Hello everyone, this is a real video localization sample.',
          sourceStartSec: 0,
          sourceEndSec: 4,
          startSec: 0,
          endSec: 4,
          sourceStartTimecode: '00:00:00.000',
          sourceEndTimecode: '00:00:04.000',
        }],
      }],
      timingToleranceSec: 0,
      subtitleLanguage: 'en-US',
      note: '保留源时间码',
    },
    subtitlePolicy: {
      width: 1280,
      height: 720,
      aspectRatio: '16:9',
      fontName: 'Microsoft YaHei',
      fontSize: 34,
      sideMarginPx: 80,
      bottomMarginPx: 64,
      topMarginPx: 48,
      maxLines: 3,
      maxCharsPerLine: 42,
      wrapStyle: 'manual',
      noFabricatedSpeech: true,
      note: '字幕安全区',
    },
    consent: {
      sourceRightsAuthorized: true,
      translationAuthorized: true,
      voiceSynthesisAuthorized: true,
      consentNotes: '',
      costConfirmed: true,
      currency: 'CNY',
      capMinor: 1000,
      note: '已确认授权与成本',
    },
    licenses: [{
      ref: 'src-01',
      assetId: 'asset-video-1',
      kind: 'source_video',
      name: 'source.mp4',
      license: 'owner-produced',
      licenseUrl: null,
      author: '测试作者',
      usageNotes: '自有内容',
      sha256: 'b'.repeat(64),
      provenance: '用户上传的已授权源视频',
      declared: true,
    }],
    budget: {
      currency: 'CNY',
      capMinor: 1000,
      estimatedCostMinor: 0,
      lineItems: [],
      approvalRequired: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      note: '零付费',
    },
    provider: {
      mode: 'local_ffmpeg_localization_dub',
      label: '本机 FFmpeg 视频翻译配音',
      requestedProvider: 'local-ffmpeg-dub',
      activeProvider: 'local-ffmpeg-dub',
      translationBackend: {
        backendId: 'backend-local',
        backendKind: 'muse2api',
        providerId: 'muse2api:local',
        model: 'muse-spark',
        isLocal: true,
        loopback: true,
        baseUrlHost: 'loopback',
      },
      ttsProviderId: 'local-windows-sapi',
      ttsVoiceId: 'Microsoft Zira Desktop',
      ttsLocal: true,
      lipSync: {
        mode: 'lipsync_disabled_unverified',
        available: false,
        providerLipSyncUsed: false,
        interfaceVerified: false,
        manualReviewRequired: true,
        manualReviewInstructions: '渲染前人工复核',
        note: '不做唇同步',
      },
      remoteProvidersAvailable: false,
      remoteRequested: [],
      voiceCloned: false,
      providerLipSyncUsed: false,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      tools: [],
      disabledReasons: [],
      note: '本地渲染',
    },
    capabilities: {
      localRenderAvailable: true,
      localRenderReason: null,
      ffmpegPath: 'ffmpeg',
      ffprobePath: 'ffprobe',
      transcriptMode: 'embedded_or_provided_only',
      translationAvailable: true,
      translationProvider: {
        backendId: 'backend-local',
        backendKind: 'muse2api',
        providerId: 'muse2api:local',
        model: 'muse-spark',
        isLocal: true,
        loopback: true,
        baseUrlHost: 'loopback',
      },
      translationReason: null,
      ttsAvailable: true,
      ttsReason: null,
      ttsProviders: [],
      lipSyncAvailable: false,
      activeProvider: 'local-ffmpeg-dub',
      localOnly: true,
      paidCalls: false,
      remoteCalls: 0,
      networkUsed: false,
      missingTools: [],
      note: '本地能力',
    },
    warnings: [],
    redactionCount: 0,
    notes: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
  }
}

function renderStateFixture(projectId: string, overrides: Partial<OpenMontageLocalizationDubRenderState> = {}): OpenMontageLocalizationDubRenderState {
  const output: OpenMontageLocalizationDubRenderState['output'] = {
    path: 'renders/localization-dub/dub.mp4',
    fileName: 'dub.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 1024,
    sha256: 'e'.repeat(64),
    durationSeconds: 4,
    width: 640,
    height: 360,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    sourceAssetId: 'asset-video-1',
    originalPath: 'renders/localization-dub/original.mp4',
    originalFileName: 'original.mp4',
    originalSizeBytes: 1000,
    originalSha256: 'f'.repeat(64),
    originalSubtitleSrtPath: 'renders/localization-dub/original.srt',
    targetSubtitleSrtPath: 'renders/localization-dub/target.srt',
    subtitlePath: 'renders/localization-dub/target.ass',
    subtitleLineCount: 1,
    subtitleEventCount: 1,
    subtitleWithinBounds: true,
    transcriptOrigin: 'provided_srt',
    sourceLanguage: 'zh-CN',
    targetLanguage: 'en-US',
    translationBackend: extractionFixture().translation.backend,
    ttsProviderId: 'local-windows-sapi',
    ttsVoiceId: 'Microsoft Zira Desktop',
    segments: [],
    segmentCount: 0,
    allSegmentsWithinTiming: true,
    timingMaxDriftSec: 0,
    sourceTimingPreserved: true,
    originalAudioReplaced: true,
    originalAudioRetained: false,
    voiceCloned: false,
    providerLipSyncUsed: false,
    translationActual: true,
    translationSourceSegmentsPreserved: true,
    review: {
      required: true,
      confirmed: true,
      confirmedAt: '2026-12-17T10:00:00.000Z',
      method: 'manual',
      outcome: 'accepted',
      translationReviewConfirmed: true,
      timingReviewConfirmed: true,
      pronunciationReviewConfirmed: true,
      instructions: '人工复核',
      note: '已确认',
    },
    planPath: 'renders/localization-dub/plan.json',
    licensesPath: 'renders/localization-dub/licenses.json',
    consentPath: 'renders/localization-dub/consent.json',
    budgetPath: 'renders/localization-dub/budget.json',
    sourcesPath: 'renders/localization-dub/localization-dub.sources.json',
    createdAt: '2026-12-17T10:01:00.000Z',
  }
  return {
    projectId,
    pipeline: 'localization-dub',
    status: 'succeeded',
    approved: true,
    approvedAt: '2026-12-17T10:00:00.000Z',
    translationReviewConfirmed: true,
    timingReviewConfirmed: true,
    pronunciationReviewConfirmed: true,
    review: output.review,
    planHash: 'd'.repeat(64),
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

describe('video project localization-dub persistence (migration v37)', () => {
  it('creates localization-dub tables/indexes/triggers and allows localization_dub import source type', () => {
    const { db } = openMigrated()
    try {
      expect(latestSchemaVersion).toBe(39)
      expect(getSchemaVersion(db)).toBe(39)
      const names = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('video_project_import_snapshots','video_project_imports','video_project_localization_dubs','video_project_localization_dub_renders','video_project_localization_dubs_immutable','idx_video_project_localization_dubs_source')",
      ).all() as Array<{ name: string }>).map((row) => row.name))
      expect(names.size).toBe(6)

      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'localization-dub', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'localization_dub',
        sourceId: 'localization-dub:en-US:1234567890ab',
        sourceRevision: 1,
        snapshotHash: '8'.repeat(64),
        title: '视频翻译与配音',
        text: { title: '视频翻译与配音', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权翻译配音' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' })

      const extraction = extractionFixture()
      const saved = repo.saveProjectLocalizationDubImport({
        projectId: project.id,
        pipeline: 'localization-dub',
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })
      expect(saved.pipeline).toBe('localization-dub')
      expect(saved.extraction.translation.segments).toHaveLength(1)
      expect(repo.getProjectLocalizationDubImport(project.id)?.extraction.consent.sourceRightsAuthorized).toBe(true)

      expect(() => db.prepare("UPDATE video_project_localization_dubs SET pipeline = 'other' WHERE project_id = ?").run(project.id)).toThrow(/immutable/)
      expect(() => repo.saveProjectLocalizationDubImport({
        projectId: project.id,
        pipeline: 'localization-dub',
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })).toThrow(/already exists/)
      expect(() => repo.saveProjectLocalizationDubImport({
        projectId: repo.createProject({ pipeline: 'localization-dub', engineCommit: ENGINE_COMMIT }).id,
        pipeline: 'bogus' as never,
        sourceKey: snapshot.sourceId,
        sourceHash: 'd'.repeat(64),
        extraction,
      })).toThrow('Invalid localization-dub pipeline')
    } finally {
      db.close()
    }
  })

  it('persists render state, upserts failures clearing output, and cascades on project delete', () => {
    const { db } = openMigrated()
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'localization-dub', engineCommit: ENGINE_COMMIT })
      const saved = repo.saveProjectLocalizationDubRender(project.id, renderStateFixture(project.id))
      expect(saved.output?.review.method).toBe('manual')
      expect(saved.output?.originalSha256).toBe('f'.repeat(64))

      const failed = repo.saveProjectLocalizationDubRender(project.id, renderStateFixture(project.id, {
        status: 'failed',
        output: null,
        error: '渲染失败',
      }))
      expect(failed.output).toBeNull()
      expect(failed.state.error).toBe('渲染失败')
      expect(repo.getProjectLocalizationDubRender(project.id)?.state.status).toBe('failed')

      repo.deleteProject(project.id, project.revision)
      expect(repo.getProjectLocalizationDubRender(project.id)).toBeNull()
      expect(db.prepare('SELECT COUNT(*) AS count FROM video_project_localization_dubs WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  })

  it('migrates v36 import tables to v37 preserving existing snapshots, links, spokesperson extraction and events', () => {
    const { db, file } = openMigrated(36)
    let projectId = ''
    let snapshotId = ''
    try {
      const repo = new VideoProjectRepository(db)
      const project = repo.createProject({ pipeline: 'talking-head', engineCommit: ENGINE_COMMIT })
      projectId = project.id
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'spokesperson_pipeline',
        sourceId: 'spokesperson-pipeline:talking-head:abcdef123456',
        sourceRevision: 1,
        snapshotHash: '9'.repeat(64),
        title: '既有口播导入',
        text: { title: '既有口播导入', summary: 's', body: 'body', language: 'zh-CN' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权口播' },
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
        .toEqual({ id: snapshotId, source_type: 'spokesperson_pipeline', title: '既有口播导入' })
      expect(reopened.prepare('SELECT project_id, snapshot_id, source_type, retention_policy, import_version FROM video_project_imports WHERE project_id = ?').get(projectId))
        .toMatchObject({ project_id: projectId, snapshot_id: snapshotId, source_type: 'spokesperson_pipeline', retention_policy: 'retain_snapshot', import_version: 1 })
      expect(reopened.prepare('SELECT COUNT(*) AS count FROM video_project_events WHERE project_id = ?').get(projectId)).toEqual({ count: 1 })
      expect(() => reopened.prepare("UPDATE video_project_import_snapshots SET title = 'tampered' WHERE id = ?").run(snapshotId)).toThrow(/immutable/)

      const repo = new VideoProjectRepository(reopened)
      const project = repo.createProject({ pipeline: 'localization-dub', engineCommit: ENGINE_COMMIT })
      const snapshot = repo.ensureImportSnapshot({
        sourceType: 'localization_dub',
        sourceId: 'localization-dub:zh-CN:fedcba654321',
        sourceRevision: 1,
        snapshotHash: '7'.repeat(64),
        title: '视频翻译与配音',
        text: { title: '视频翻译与配音', summary: 's', body: 'body', language: 'en-US' },
        assets: [],
        license: { licenseStatus: 'declared', license: 'owner-produced', attribution: null, usageNotes: '授权翻译配音' },
        sourceStatus: 'available',
        capturedAt: '2026-12-17T11:00:00.000Z',
      })
      repo.createProjectImportLink({ projectId: project.id, snapshotId: snapshot.id, retentionPolicy: 'retain_snapshot' })
      repo.saveProjectLocalizationDubImport({
        projectId: project.id,
        pipeline: 'localization-dub',
        sourceKey: snapshot.sourceId,
        sourceHash: 'e'.repeat(64),
        extraction: extractionFixture(),
      })
      const state = repo.saveProjectLocalizationDubRender(project.id, renderStateFixture(project.id))
      expect(state.state.status).toBe('succeeded')
      expect(reopened.pragma('foreign_key_check')).toEqual([])
    } finally {
      reopened.close()
    }
  })
})
