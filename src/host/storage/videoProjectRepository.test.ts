import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from './database'
import { getSchemaVersion, latestSchemaVersion, migrateDatabase } from './migrations'
import { VideoProjectRepository } from './videoProjectRepository'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

describe('T10 SQLite migration v22', () => {
  it('creates OpenMontage tables, indexes and constraints on an empty database', async () => {
    const opened = await openTemporaryStorage()
    const { db } = opened.storage
    try {
      expect(getSchemaVersion(db)).toBe(latestSchemaVersion)
      expect(latestSchemaVersion).toBeGreaterThanOrEqual(22)
      const objects = db.prepare("SELECT type, name FROM sqlite_master WHERE name LIKE 'video_%' OR name LIKE 'idx_video_%'").all() as Array<{ type: string; name: string }>
      const names = new Set(objects.map((item) => item.name))
      for (const table of [
        'video_projects',
        'video_project_stages',
        'video_project_artifacts',
        'video_project_approvals',
        'video_project_events',
        'video_project_costs',
        'video_engine_configs',
        'video_project_runs',
      ]) {
        expect(names.has(table), `missing table ${table}`).toBe(true)
      }
      for (const index of [
        'idx_video_projects_status_updated',
        'idx_video_project_stages_project_status',
        'idx_video_project_artifacts_project',
        'idx_video_project_approvals_project',
        'idx_video_project_events_project_seq',
        'idx_video_project_costs_project_status',
        'idx_video_project_runs_project_status',
        'idx_video_project_runs_single_active',
      ]) {
        expect(names.has(index), `missing index ${index}`).toBe(true)
      }
      expect(objects.some((item) => item.type === 'trigger' && item.name === 'video_project_approvals_no_update')).toBe(true)
      expect(db.pragma('foreign_key_check')).toEqual([])
      expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
    } finally {
      opened.storage.close()
    }
  })

  it('upgrades a real v9 database fixture without losing legacy rows or dropping existing tables', async () => {
    const root = temporaryRoot()
    const dbPath = fixtureDatabasePath(root)
    const raw = new Database(dbPath)
    try {
      raw.pragma('foreign_keys = ON')
      migrateDatabase(raw, 9)
      expect(getSchemaVersion(raw)).toBe(9)
      raw.prepare(`
        INSERT INTO creations (id, type, title, summary, body_md, body_html, status, prompt, params_json, source, is_favorite, tags_json, created_at, updated_at)
        VALUES ('legacy-creation', 'article', '旧版虚构文章', '摘要', '正文', '<p>正文</p>', 'draft', 'prompt', '{"tone":"warm"}', 'user', 0, '["legacy"]', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.prepare(`
        INSERT INTO assets (id, kind, name, mime_type, relative_path, size_bytes, tags_json, source_creation_id, created_at)
        VALUES ('legacy-asset', 'image', '旧版虚构素材.png', 'image/png', 'media/images/legacy.png', 12, '["legacy"]', 'legacy-creation', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.prepare(`
        INSERT INTO tasks (id, kind, status, creation_id, input_json, result_json, created_at)
        VALUES ('legacy-task', 'text', 'success', 'legacy-creation', '{}', '{"ok":true}', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.prepare(`
        INSERT INTO templates (id, category, name, description, prompt_template, fields_json, is_builtin, created_at, updated_at)
        VALUES ('legacy-template', '通用', '旧版模板', '', 'prompt', '[]', 0, '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.prepare(`
        INSERT INTO storybooks (id, title, settings_json, created_at, updated_at)
        VALUES ('legacy-book', '旧版虚构绘本', '{"protagonistName":"小星"}', '2026-12-09T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
      `).run()
      const beforeTables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => (row as { name: string }).name)
      raw.close()

      const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
      try {
        expect(getSchemaVersion(storage.db)).toBe(latestSchemaVersion)
        const afterTables = storage.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => (row as { name: string }).name)
        for (const name of beforeTables) expect(afterTables, `table dropped: ${name}`).toContain(name)
        expect(storage.db.prepare("SELECT title, tags_json FROM creations WHERE id = 'legacy-creation'").get()).toMatchObject({ title: '旧版虚构文章' })
        expect(storage.db.prepare("SELECT name, source_creation_id FROM assets WHERE id = 'legacy-asset'").get()).toMatchObject({ name: '旧版虚构素材.png', source_creation_id: 'legacy-creation' })
        expect(storage.db.prepare("SELECT status FROM tasks WHERE id = 'legacy-task'").get()).toEqual({ status: 'success' })
        expect(storage.db.prepare("SELECT name FROM templates WHERE id = 'legacy-template'").get()).toEqual({ name: '旧版模板' })
        expect(storage.db.prepare("SELECT title FROM storybooks WHERE id = 'legacy-book'").get()).toEqual({ title: '旧版虚构绘本' })
        expect(storage.db.pragma('foreign_key_check')).toEqual([])
        expect(storage.db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
        const backups = readdirSync(storage.paths.backups)
        expect(backups.some((name) => name.startsWith('pre-migration-v9-'))).toBe(true)
      } finally {
        storage.close()
      }
    } finally {
      if (raw.open) raw.close()
    }
  })

  it('upgrades a real v21 database fixture, creates a pre-migration backup and supports repeated migration', async () => {
    const root = temporaryRoot()
    const raw = new Database(fixtureDatabasePath(root))
    try {
      raw.pragma('foreign_keys = ON')
      migrateDatabase(raw, 21)
      expect(getSchemaVersion(raw)).toBe(21)
      raw.prepare(`
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES ('legacy-setting', '{"theme":"warm"}', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.prepare(`
        INSERT INTO inspiration_saves (id, source_url, title, summary, source_platform, created_at)
        VALUES ('legacy-inspiration', 'https://example.invalid/public', '旧版虚构灵感', '摘要', 'gzh', 1796860800000)
      `).run()
      raw.prepare(`
        INSERT INTO hotspot_favorites (topic_id, topic_json, status, note, created_at, updated_at)
        VALUES ('legacy-hotspot', '{"title":"虚构热点"}', 'saved', '', 1796860800000, 1796860800000)
      `).run()
      raw.close()

      const migrated = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
      try {
        expect(getSchemaVersion(migrated.db)).toBe(latestSchemaVersion)
        expect(migrated.db.prepare("SELECT value_json FROM app_settings WHERE key = 'legacy-setting'").get()).toEqual({ value_json: '{"theme":"warm"}' })
        expect(migrated.db.prepare("SELECT title FROM inspiration_saves WHERE id = 'legacy-inspiration'").get()).toEqual({ title: '旧版虚构灵感' })
        expect(migrated.db.prepare("SELECT topic_id FROM hotspot_favorites WHERE topic_id = 'legacy-hotspot'").get()).toEqual({ topic_id: 'legacy-hotspot' })
        expect(migrated.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_projects'").get()).toBeTruthy()
        const backups = readdirSync(migrated.paths.backups)
        expect(backups.some((name) => name.startsWith('pre-migration-v21-'))).toBe(true)

        migrateDatabase(migrated.db)
        migrateDatabase(migrated.db)
        expect(getSchemaVersion(migrated.db)).toBe(latestSchemaVersion)
        expect(migrated.db.prepare("SELECT COUNT(*) AS count FROM app_settings WHERE key = 'legacy-setting'").get()).toEqual({ count: 1 })
        expect(migrated.db.prepare("SELECT COUNT(*) AS count FROM inspiration_saves WHERE id = 'legacy-inspiration'").get()).toEqual({ count: 1 })
        expect(migrated.db.prepare("SELECT COUNT(*) AS count FROM video_projects").get()).toEqual({ count: 0 })
      } finally {
        migrated.close()
      }
    } finally {
      if (raw.open) raw.close()
    }
  })

  it('rolls back the entire v22 migration on failure and can retry after fixing the conflict', () => {
    const root = temporaryRoot()
    const dbPath = join(root, 'fixture-v21.sqlite')
    const raw = new Database(dbPath)
    try {
      raw.pragma('foreign_keys = ON')
      migrateDatabase(raw, 21)
      raw.prepare(`
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES ('rollback-keep', '{"ok":true}', '2026-12-09T00:00:00.000Z')
      `).run()
      raw.exec('CREATE TABLE video_project_stages (blocker INTEGER)')
      expect(() => migrateDatabase(raw)).toThrow()
      expect(getSchemaVersion(raw)).toBe(21)
      expect(raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_projects'").get()).toBeUndefined()
      expect(raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_project_events'").get()).toBeUndefined()
      expect(raw.prepare("SELECT value_json FROM app_settings WHERE key = 'rollback-keep'").get()).toEqual({ value_json: '{"ok":true}' })
      expect(raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_project_stages'").get()).toBeTruthy()

      raw.exec('DROP TABLE video_project_stages')
      migrateDatabase(raw)
      expect(getSchemaVersion(raw)).toBe(latestSchemaVersion)
      expect(raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_projects'").get()).toBeTruthy()
      expect(raw.prepare("SELECT value_json FROM app_settings WHERE key = 'rollback-keep'").get()).toEqual({ value_json: '{"ok":true}' })
      expect(raw.pragma('foreign_key_check')).toEqual([])
    } finally {
      raw.close()
    }
  })

  it('includes new OpenMontage tables, indexes and rows in backup and restore', async () => {
    const opened = await openTemporaryStorage(false)
    const { root, storage } = opened
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({
      title: '备份验收虚构项目',
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      status: 'awaiting_approval',
    })
    repository.ensureStage(project.id, 'research', 1)
    repository.transitionStage({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      status: 'awaiting_approval',
      fromStatus: 'pending',
    })
    repository.recordApproval({
      projectId: project.id,
      stageKey: 'research',
      stageRevision: 1,
      decision: 'approved',
      actor: 'anonymous-reviewer',
      artifactHash: 'a'.repeat(64),
      budgetHash: 'b'.repeat(64),
    })
    repository.createArtifact({
      projectId: project.id,
      stageKey: 'research',
      type: 'research_brief',
      relativePath: 'artifacts/research.json',
      sha256: 'c'.repeat(64),
      mime: 'application/json',
    })
    const backup = await storage.createBackup('om-test')
    const extra = repository.createProject({ pipeline: 'animated-explainer', engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41' })
    expect(extra.id).not.toBe(project.id)

    await storage.restoreBackup(backup.filename)
    const reopened = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
    try {
      const restored = new VideoProjectRepository(reopened.db)
      expect(restored.listProjects({ includeArchived: true })).toHaveLength(1)
      expect(restored.getProject(project.id)).toMatchObject({ title: '备份验收虚构项目', status: 'queued', revision: 2 })
      expect(restored.listApprovals(project.id)).toHaveLength(1)
      expect(restored.listEvents(project.id).map((event) => event.eventType)).toEqual(['approval.approved'])
      expect(restored.listArtifacts(project.id)).toHaveLength(1)
      const indexes = reopened.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_video_%'").all() as Array<{ name: string }>
      expect(indexes.map((item) => item.name)).toEqual(expect.arrayContaining([
        'idx_video_projects_status_updated',
        'idx_video_project_stages_project_status',
        'idx_video_project_artifacts_project',
        'idx_video_project_approvals_project',
        'idx_video_project_events_project_seq',
        'idx_video_project_costs_project_status',
        'idx_video_project_runs_project_status',
        'idx_video_project_runs_single_active',
      ]))
      expect(reopened.db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
      expect(reopened.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      reopened.close()
    }
  })
})

describe('T10 VideoProjectRepository', () => {
  it('supports project CRUD, optimistic locking, archive and guarded delete', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    try {
      const created = repository.createProject({
        title: '  乐观锁虚构项目  ',
        pipeline: 'animated-explainer',
        engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        manifestHash: 'manifest-hash',
        agentKind: 'harness-headless',
        settings: { language: 'zh-CN', providerPreferences: { image: 'backend-1' } },
      })
      expect(created).toMatchObject({ title: '乐观锁虚构项目', revision: 1, status: 'draft', archivedAt: null })
      expect(repository.getProject(created.id)).toEqual(created)

      const updated = repository.updateProject(created.id, 1, {
        title: '更新后的虚构项目',
        status: 'queued',
        currentStage: 'research',
        settings: { language: 'zh-CN', durationSec: 45 },
      })
      expect(updated).toMatchObject({ revision: 2, title: '更新后的虚构项目', status: 'queued', currentStage: 'research' })
      expect(() => repository.updateProject(created.id, 1, { title: '过期写入' })).toThrowError(expect.objectContaining({ code: 'REVISION_CONFLICT' }))
      expect(repository.getProject(created.id)?.title).toBe('更新后的虚构项目')
      expect(() => repository.updateProject(created.id, 2, { status: 'invalid' as never })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repository.updateProject(created.id, 2, { settings: { apiKey: 'should-not-store' } })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repository.updateProject('missing-project', 1, { title: 'x' })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))

      const second = repository.createProject({ pipeline: 'animated-explainer', engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41', status: 'failed' })
      expect(repository.listProjects().map((project) => project.id)).toEqual(expect.arrayContaining([created.id, second.id]))
      expect(repository.listProjects({ status: 'failed' }).map((project) => project.id)).toEqual([second.id])

      const archived = repository.archiveProject(second.id, 1)
      expect(archived.archivedAt).toBeTruthy()
      expect(archived.revision).toBe(2)
      expect(repository.listProjects().map((project) => project.id)).not.toContain(second.id)
      expect(repository.listProjects({ includeArchived: true }).map((project) => project.id)).toContain(second.id)
      expect(() => repository.archiveProject(second.id, 2)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))

      expect(() => repository.deleteProject(created.id, 2)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))
      const draft = repository.createProject({ pipeline: 'animated-explainer', engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41' })
      expect(repository.deleteProject(draft.id, 1)).toBe(true)
      expect(repository.getProject(draft.id)).toBeNull()
    } finally {
      storage.close()
    }
  })

  it('transitions stages with expected status and atomically appends an event or rolls both back', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({ pipeline: 'animated-explainer', engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41' })
    try {
      storage.db.prepare(`
        INSERT INTO tasks (id, kind, status, input_json, result_json, created_at)
        VALUES ('task-legacy', 'video', 'running', '{}', '{}', @now)
      `).run({ now: new Date().toISOString() })
      const stage = repository.ensureStage(project.id, 'research', 1)
      expect(stage).toMatchObject({ status: 'pending', attempt: 0 })
      const same = repository.ensureStage(project.id, 'research', 1)
      expect(same).toEqual(stage)

      const running = repository.transitionStage({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        status: 'running',
        fromStatus: 'pending',
        taskId: 'task-legacy',
        incrementAttempt: true,
        event: { runId: 'run-1', eventType: 'stage.started', payload: { stageKey: 'research' } },
      })
      expect(running).toMatchObject({ status: 'running', taskId: 'task-legacy', attempt: 1 })
      expect(repository.listEvents(project.id)).toEqual([
        expect.objectContaining({ seq: 1, runId: 'run-1', eventType: 'stage.started', payload: { stageKey: 'research' } }),
      ])

      expect(() => repository.transitionStage({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        status: 'succeeded',
        fromStatus: 'pending',
        event: { eventType: 'stage.should-not-exist' },
      })).toThrowError(expect.objectContaining({ code: 'STAGE_TRANSITION_CONFLICT' }))
      expect(repository.listEvents(project.id)).toHaveLength(1)
      expect(repository.getStage(project.id, 'research', 1)?.status).toBe('running')

      storage.db.exec(`
        CREATE TRIGGER fail_stage_event BEFORE INSERT ON video_project_events
        WHEN NEW.event_type = 'stage.awaiting'
        BEGIN SELECT RAISE(ABORT, 'forced event failure'); END;
      `)
      expect(() => repository.transitionStage({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'running',
        checkpointRef: 'checkpoint_research.json',
        checkpointHash: 'd'.repeat(64),
        event: { eventType: 'stage.awaiting', payload: { ok: true } },
      })).toThrow('forced event failure')
      expect(repository.getStage(project.id, 'research', 1)).toMatchObject({
        status: 'running',
        checkpointRef: null,
        checkpointHash: null,
      })
      expect(repository.listEvents(project.id)).toHaveLength(1)
      storage.db.exec('DROP TRIGGER fail_stage_event')

      const waiting = repository.transitionStage({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'running',
        checkpointRef: 'checkpoint_research.json',
        checkpointHash: 'd'.repeat(64),
        event: { eventType: 'stage.awaiting' },
      })
      expect(waiting).toMatchObject({ status: 'awaiting_approval', checkpointRef: 'checkpoint_research.json' })
      expect(repository.listEvents(project.id).map((event) => event.seq)).toEqual([1, 2])
      expect(() => repository.transitionStage({
        projectId: project.id,
        stageKey: 'missing',
        stageRevision: 1,
        status: 'running',
      })).toThrowError(expect.objectContaining({ code: 'STAGE_NOT_FOUND' }))
    } finally {
      storage.close()
    }
  })

  it('records append-only approvals atomically with stage/project updates and rolls back on failure', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      status: 'awaiting_approval',
    })
    try {
      repository.ensureStage(project.id, 'research', 1)
      repository.transitionStage({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        status: 'awaiting_approval',
        fromStatus: 'pending',
      })

      storage.db.exec(`
        CREATE TRIGGER fail_approval_event BEFORE INSERT ON video_project_events
        WHEN NEW.event_type = 'approval.approved'
        BEGIN SELECT RAISE(ABORT, 'forced approval event failure'); END;
      `)
      expect(() => repository.recordApproval({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        decision: 'approved',
        actor: 'anonymous-reviewer',
        artifactHash: 'a'.repeat(64),
        budgetHash: 'b'.repeat(64),
        expectedProjectRevision: 1,
      })).toThrow('forced approval event failure')
      expect(repository.listApprovals(project.id)).toHaveLength(0)
      expect(repository.getStage(project.id, 'research', 1)?.status).toBe('awaiting_approval')
      expect(repository.getProject(project.id)).toMatchObject({ status: 'awaiting_approval', revision: 1 })
      expect(repository.listEvents(project.id)).toHaveLength(0)
      storage.db.exec('DROP TRIGGER fail_approval_event')

      expect(() => repository.recordApproval({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        decision: 'approved',
        actor: 'anonymous-reviewer',
        artifactHash: 'a'.repeat(64),
        budgetHash: 'b'.repeat(64),
        expectedProjectRevision: 99,
      })).toThrowError(expect.objectContaining({ code: 'REVISION_CONFLICT' }))

      const approval = repository.recordApproval({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        decision: 'approved',
        actor: 'anonymous-reviewer',
        artifactHash: 'a'.repeat(64),
        budgetHash: 'b'.repeat(64),
        comment: '虚构审核通过',
        expectedProjectRevision: 1,
      })
      expect(approval).toMatchObject({ decision: 'approved', comment: '虚构审核通过' })
      expect(repository.getStage(project.id, 'research', 1)?.status).toBe('approved')
      expect(repository.getProject(project.id)).toMatchObject({ status: 'queued', revision: 2 })
      expect(repository.listApprovals(project.id)).toEqual([approval])
      expect(repository.listEvents(project.id)).toEqual([
        expect.objectContaining({ seq: 1, eventType: 'approval.approved' }),
      ])
      expect(() => storage.db.prepare("UPDATE video_project_approvals SET comment = 'tampered' WHERE id = ?").run(approval.id)).toThrow(/append_only/)
      expect(() => repository.recordApproval({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        decision: 'approved',
        actor: 'anonymous-reviewer',
        artifactHash: 'a'.repeat(64),
        budgetHash: 'b'.repeat(64),
      })).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))

      const rejectedProject = repository.createProject({
        pipeline: 'animated-explainer',
        engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        status: 'awaiting_approval',
      })
      repository.ensureStage(rejectedProject.id, 'script', 1)
      repository.transitionStage({ projectId: rejectedProject.id, stageKey: 'script', stageRevision: 1, status: 'awaiting_approval', fromStatus: 'pending' })
      const rejection = repository.recordApproval({
        projectId: rejectedProject.id,
        stageKey: 'script',
        stageRevision: 1,
        decision: 'rejected',
        actor: 'anonymous-reviewer',
        artifactHash: 'e'.repeat(64),
        budgetHash: 'f'.repeat(64),
        comment: '需要修改',
      })
      expect(rejection.decision).toBe('rejected')
      expect(repository.getStage(rejectedProject.id, 'script', 1)?.status).toBe('pending')
      expect(repository.getProject(rejectedProject.id)).toMatchObject({ status: 'draft', revision: 2 })
      expect(repository.listEvents(rejectedProject.id).map((event) => event.eventType)).toEqual(['approval.rejected'])
    } finally {
      storage.close()
    }
  })

  it('enforces a single active run lease, expires stale leases and completes runs', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      status: 'running',
    })
    try {
      const t0 = new Date('2026-12-15T10:00:00.000Z')
      const lease1 = new Date(t0.getTime() + 300_000)
      const active = repository.acquireRun({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        leaseOwner: 'worker-a',
        leaseExpiresAt: lease1.toISOString(),
      }, t0)
      expect(active).toMatchObject({ status: 'active', leaseOwner: 'worker-a' })
      expect(repository.getActiveRun(project.id)?.runId).toBe(active.runId)

      expect(() => repository.acquireRun({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        leaseOwner: 'worker-b',
        leaseExpiresAt: new Date(t0.getTime() + 600_000).toISOString(),
      }, new Date(t0.getTime() + 60_000))).toThrowError(expect.objectContaining({ code: 'ACTIVE_RUN_CONFLICT' }))

      expect(() => repository.renewRunLease(active.runId, 'worker-b', new Date(t0.getTime() + 600_000).toISOString(), t0))
        .toThrowError(expect.objectContaining({ code: 'RUN_LEASE_LOST' }))
      const renewedExpiry = new Date(t0.getTime() + 600_000).toISOString()
      const renewed = repository.renewRunLease(active.runId, 'worker-a', renewedExpiry, new Date(t0.getTime() + 120_000))
      expect(renewed.leaseExpiresAt).toBe(renewedExpiry)

      expect(() => repository.renewRunLease(active.runId, 'worker-a', new Date(t0.getTime() + 900_000).toISOString(), new Date(t0.getTime() + 601_000)))
        .toThrowError(expect.objectContaining({ code: 'RUN_LEASE_LOST' }))

      const nextExpiry = new Date(t0.getTime() + 1_200_000).toISOString()
      const replacement = repository.acquireRun({
        projectId: project.id,
        stageKey: 'script',
        stageRevision: 1,
        leaseOwner: 'worker-b',
        leaseExpiresAt: nextExpiry,
      }, new Date(t0.getTime() + 610_000))
      expect(repository.getRun(active.runId)?.status).toBe('expired')
      expect(repository.getActiveRun(project.id)?.runId).toBe(replacement.runId)
      expect(repository.listRuns(project.id).map((run) => run.status)).toEqual(expect.arrayContaining(['active', 'expired']))

      const completed = repository.completeRun(replacement.runId, 'succeeded', { remoteRef: 'checkpoint-research-1' })
      expect(completed).toMatchObject({ status: 'succeeded', remoteRef: 'checkpoint-research-1' })
      expect(() => repository.completeRun(replacement.runId, 'failed')).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))
      expect(repository.getActiveRun(project.id)).toBeNull()

      const third = repository.acquireRun({
        projectId: project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        leaseOwner: 'worker-c',
        leaseExpiresAt: new Date(t0.getTime() + 1_500_000).toISOString(),
      }, new Date(t0.getTime() + 700_000))
      expect(() => repository.acquireRun({
        projectId: project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        leaseOwner: 'worker-d',
        leaseExpiresAt: new Date(t0.getTime() + 2_000_000).toISOString(),
      }, new Date(t0.getTime() + 1_400_000))).toThrowError(expect.objectContaining({ code: 'ACTIVE_RUN_CONFLICT' }))
      expect(repository.expireStaleRuns(new Date(t0.getTime() + 1_500_000))).toBe(1)
      expect(repository.getRun(third.runId)?.status).toBe('expired')
      const fourth = repository.acquireRun({
        projectId: project.id,
        stageKey: 'scene_plan',
        stageRevision: 1,
        leaseOwner: 'worker-d',
        leaseExpiresAt: new Date(t0.getTime() + 2_000_000).toISOString(),
      }, new Date(t0.getTime() + 1_500_000))
      expect(repository.getActiveRun(project.id)?.runId).toBe(fourth.runId)

      storage.db.prepare("UPDATE video_projects SET status = 'draft' WHERE id = ?").run(project.id)
      expect(() => repository.deleteProject(project.id, 1)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))
    } finally {
      storage.close()
    }
  })

  it('reserves, submits and settles costs atomically with events and rejects duplicate operations', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({ pipeline: 'animated-explainer', engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41' })
    try {
      const reserved = repository.reserveCost({
        projectId: project.id,
        operationId: 'op-project-stage-rev-asset-provider-hash',
        provider: 'local-ffmpeg',
        currency: 'USD',
        estimatedMinor: 0,
      })
      expect(reserved).toMatchObject({ status: 'reserved', estimatedMinor: 0, reservedMinor: 0, actualMinor: null, remoteJobId: null })
      expect(repository.listEvents(project.id).map((event) => event.eventType)).toEqual(['cost.reserved'])
      expect(() => repository.reserveCost({
        projectId: project.id,
        operationId: 'op-project-stage-rev-asset-provider-hash',
        provider: 'local-ffmpeg',
        currency: 'USD',
        estimatedMinor: 0,
      })).toThrowError(expect.objectContaining({ code: 'COST_OPERATION_CONFLICT' }))
      expect(repository.listCosts(project.id)).toHaveLength(1)
      expect(repository.listEvents(project.id)).toHaveLength(1)

      const submitted = repository.markCostSubmitted('op-project-stage-rev-asset-provider-hash', 'remote-job-123')
      expect(submitted).toMatchObject({ status: 'submitted', remoteJobId: 'remote-job-123' })
      expect(repository.listEvents(project.id).map((event) => event.eventType)).toEqual(['cost.reserved', 'cost.submitted'])
      expect(() => repository.markCostSubmitted('op-project-stage-rev-asset-provider-hash', 'remote-job-456'))
        .toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))

      expect(() => repository.settleCost('op-project-stage-rev-asset-provider-hash', { status: 'succeeded' }))
        .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      storage.db.exec(`
        CREATE TRIGGER fail_cost_event BEFORE INSERT ON video_project_events
        WHEN NEW.event_type = 'cost.succeeded'
        BEGIN SELECT RAISE(ABORT, 'forced cost event failure'); END;
      `)
      expect(() => repository.settleCost('op-project-stage-rev-asset-provider-hash', { status: 'succeeded', actualMinor: 120 }))
        .toThrow('forced cost event failure')
      expect(repository.getCostByOperationId('op-project-stage-rev-asset-provider-hash')).toMatchObject({ status: 'submitted', actualMinor: null })
      expect(repository.listEvents(project.id).map((event) => event.eventType)).toEqual(['cost.reserved', 'cost.submitted'])
      storage.db.exec('DROP TRIGGER fail_cost_event')

      const settled = repository.settleCost('op-project-stage-rev-asset-provider-hash', { status: 'succeeded', actualMinor: 120 })
      expect(settled).toMatchObject({ status: 'succeeded', actualMinor: 120, remoteJobId: 'remote-job-123' })
      expect(repository.listEvents(project.id).map((event) => event.eventType)).toEqual(['cost.reserved', 'cost.submitted', 'cost.succeeded'])
      expect(repository.listEvents(project.id)[2].payload).toMatchObject({ costId: reserved.id, status: 'succeeded', actualMinor: 120 })
      expect(() => repository.settleCost('op-project-stage-rev-asset-provider-hash', { status: 'failed', actualMinor: 0 }))
        .toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))
      expect(() => repository.settleCost('missing-operation', { status: 'failed' }))
        .toThrowError(expect.objectContaining({ code: 'COST_NOT_FOUND' }))

      const unknown = repository.reserveCost({
        projectId: project.id,
        operationId: 'op-unknown',
        provider: 'external-provider',
        currency: 'USD',
        estimatedMinor: 200,
        reservedMinor: 200,
      })
      expect(unknown.status).toBe('reserved')
      expect(repository.settleCost('op-unknown', { status: 'unknown' }).status).toBe('unknown')
      expect(repository.settleCost('op-unknown', { status: 'reconciled', actualMinor: 150 }).status).toBe('reconciled')
      expect(repository.listCosts(project.id, 'reconciled')).toHaveLength(1)
      expect(repository.listCosts(project.id)).toHaveLength(2)
    } finally {
      storage.close()
    }
  })

  it('validates artifacts, secrets, engine configs, events and cascades project deletion', async () => {
    const { storage } = await openTemporaryStorage()
    const repository = new VideoProjectRepository(storage.db)
    const project = repository.createProject({
      pipeline: 'animated-explainer',
      engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
      status: 'awaiting_approval',
    })
    try {
      const artifact = repository.createArtifact({
        projectId: project.id,
        stageKey: 'research',
        type: 'research_brief',
        relativePath: 'artifacts\\research.json',
        sha256: 'A'.repeat(64),
        mime: 'application/json',
        sizeBytes: 42,
        metadata: { sources: 2 },
      })
      expect(artifact).toMatchObject({ relativePath: 'artifacts/research.json', sha256: 'a'.repeat(64), sizeBytes: 42 })
      expect(repository.listArtifacts(project.id, { stageKey: 'research', type: 'research_brief' })).toHaveLength(1)
      expect(repository.getArtifact(artifact.id)).toEqual(artifact)
      expect(() => repository.createArtifact({
        projectId: project.id,
        stageKey: 'research',
        type: 'research_brief',
        relativePath: 'artifacts/research.json',
        sha256: 'a'.repeat(64),
        mime: 'application/json',
      })).toThrowError(expect.objectContaining({ code: 'ARTIFACT_DUPLICATE' }))
      for (const badPath of ['../escape.json', '/absolute.json', 'C:\\temp\\escape.json', 'artifacts//double.json', 'artifacts/./dot.json']) {
        expect(() => repository.createArtifact({
          projectId: project.id,
          stageKey: 'research',
          type: 'other',
          relativePath: badPath,
          sha256: 'a'.repeat(64),
          mime: 'application/json',
        })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      }
      expect(() => repository.createArtifact({
        projectId: project.id,
        stageKey: 'research',
        type: 'other',
        relativePath: 'artifacts/other.json',
        sha256: 'not-a-hash',
        mime: 'application/json',
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      repository.ensureStage(project.id, 'research', 1)
      repository.transitionStage({ projectId: project.id, stageKey: 'research', stageRevision: 1, status: 'awaiting_approval', fromStatus: 'pending' })
      repository.recordApproval({
        projectId: project.id,
        stageKey: 'research',
        stageRevision: 1,
        decision: 'approved',
        actor: 'anonymous-reviewer',
        artifactHash: 'a'.repeat(64),
        budgetHash: 'b'.repeat(64),
      })
      repository.reserveCost({
        projectId: project.id,
        operationId: 'op-cascade',
        provider: 'local-ffmpeg',
        currency: 'USD',
        estimatedMinor: 0,
      })
      const afterApproval = repository.getProject(project.id)
      expect(afterApproval?.status).toBe('queued')
      expect(() => repository.deleteProject(project.id, afterApproval?.revision ?? 0)).toThrowError(expect.objectContaining({ code: 'INVALID_STATE' }))
      const draftProject = repository.updateProject(project.id, afterApproval?.revision ?? 0, { status: 'draft' })

      const engine = repository.upsertEngineConfig({
        engineId: 'primary',
        commit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        protocolVersion: 1,
        installState: 'installed',
        settings: { render: 'remotion', locale: 'zh-CN' },
      })
      expect(repository.getEngineConfig('primary')).toEqual(engine)
      const updatedEngine = repository.upsertEngineConfig({
        engineId: 'primary',
        commit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        protocolVersion: 1,
        installState: 'incompatible',
        settings: { render: 'remotion' },
      })
      expect(updatedEngine.installState).toBe('incompatible')
      expect(repository.listEngineConfigs()).toHaveLength(1)
      expect(() => repository.upsertEngineConfig({
        engineId: 'bad-secret',
        commit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        protocolVersion: 1,
        installState: 'installed',
        settings: { nested: { accessToken: 'not-a-real-token' } },
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repository.createProject({
        pipeline: 'animated-explainer',
        engineCommit: 'f8caaff1a75e4ebd231748890d311dd7bed89e41',
        settings: { password: 'not-a-real-password' },
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const events = repository.listEvents(project.id)
      expect(events.map((event) => event.seq)).toEqual([1, 2])
      const afterCursor = repository.listEvents(project.id, { afterSeq: 1 })
      expect(afterCursor.map((event) => event.seq)).toEqual([2])
      expect(repository.listEvents(project.id, { afterSeq: 2 })).toEqual([])
      expect(() => repository.appendEvent({ projectId: project.id, eventType: 'bad', payload: [] as never }))
        .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      expect(repository.deleteProject(project.id, draftProject.revision)).toBe(true)
      expect(repository.getProject(project.id)).toBeNull()
      for (const table of [
        'video_project_stages',
        'video_project_artifacts',
        'video_project_approvals',
        'video_project_events',
        'video_project_costs',
        'video_project_runs',
      ]) {
        expect(storage.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE project_id = ?`).get(project.id)).toEqual({ count: 0 })
      }
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })
})

async function openTemporaryStorage(seedBuiltin = false) {
  const root = temporaryRoot()
  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin })
  return { root, storage }
}

function temporaryRoot() {
  const root = join(tmpdir(), `paipiange-t10-${randomUUID()}`)
  temporaryRoots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function fixtureDatabasePath(root: string) {
  const directory = join(root, 'paipiange')
  mkdirSync(join(directory, 'backups'), { recursive: true })
  return join(directory, 'paipiange.sqlite')
}
