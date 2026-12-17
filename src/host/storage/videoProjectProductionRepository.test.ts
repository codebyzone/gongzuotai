import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { latestSchemaVersion, migrateDatabase } from './migrations'
import { VideoProjectRepository } from './videoProjectRepository'

const roots: string[] = []
const dbs: Database.Database[] = []
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

function openRepository(): { db: Database.Database; repo: VideoProjectRepository } {
  const root = join(tmpdir(), `paipiange-production-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const db = new Database(join(root, 'paipiange.sqlite'))
  dbs.push(db)
  db.pragma('foreign_keys = ON')
  migrateDatabase(db, latestSchemaVersion)
  return { db, repo: new VideoProjectRepository(db) }
}

function createProject(repo: VideoProjectRepository, title: string): string {
  const project = repo.createProject({
    title,
    pipeline: 'animated-explainer',
    engineCommit: 'test-commit',
    manifestHash: '',
    status: 'draft',
    settings: { topic: '虚构主题' },
  })
  return project.id
}

describe('production batch and render output repository', () => {
  it('migrates to schema 39 with batch and render output tables', () => {
    const { db } = openRepository()
    expect(latestSchemaVersion).toBe(39)
    const tables = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name IN ('video_production_batches', 'video_production_batch_items', 'video_project_render_outputs')
      ORDER BY name
    `).all() as Array<{ name: string }>
    expect(tables.map((row) => row.name)).toEqual([
      'video_production_batch_items',
      'video_production_batches',
      'video_project_render_outputs',
    ])
    const indexes = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'index' AND name IN (
        'idx_video_production_batch_items_project',
        'idx_video_production_batch_items_task',
        'idx_video_project_render_outputs_project',
        'idx_video_project_render_outputs_unique'
      )
      ORDER BY name
    `).all() as Array<{ name: string }>
    expect(indexes).toHaveLength(4)
  })

  it('creates batches with ordered items and updates item lifecycle fields', () => {
    const { repo } = openRepository()
    const projectA = createProject(repo, '虚构项目甲')
    const projectB = createProject(repo, '虚构项目乙')
    const batch = repo.createProductionBatch({
      id: 'batch-test-1',
      name: '合成批量任务',
      concurrencyLimit: 2,
      currency: 'CNY',
      totalCapMinor: 500,
      requirePaidApproval: true,
      items: [
        { projectId: projectB, position: 1, capMinor: 150 },
        { projectId: projectA, position: 0, capMinor: 350 },
      ],
    })
    expect(batch).toMatchObject({
      id: 'batch-test-1',
      name: '合成批量任务',
      status: 'draft',
      concurrencyLimit: 2,
      currency: 'CNY',
      totalCapMinor: 500,
      requirePaidApproval: true,
    })
    const items = repo.listProductionBatchItems(batch.id)
    expect(items.map((item) => item.projectId)).toEqual([projectA, projectB])
    expect(items[0]).toMatchObject({ position: 0, status: 'pending', budgetCurrency: 'CNY', budgetCapMinor: 350, step: 0 })

    const updated = repo.updateProductionBatchItem(batch.id, projectA, {
      status: 'queued',
      taskId: 'task-a',
      requestId: 'batch:batch-test-1:step:1',
      stageKey: 'script',
      stageRevision: 1,
      step: 1,
      startedAt: '2026-12-17T01:00:00.000Z',
    })
    expect(updated).toMatchObject({ status: 'queued', taskId: 'task-a', stageKey: 'script', step: 1 })
    expect(repo.findProductionBatchItemByTaskId('task-a')).toMatchObject({ batchId: batch.id, projectId: projectA })

    const cleared = repo.updateProductionBatchItem(batch.id, projectA, { taskId: null, requestId: null })
    expect(cleared.taskId).toBeNull()
    expect(repo.findProductionBatchItemByTaskId('task-a')).toBeNull()

    const running = repo.updateProductionBatchStatus(batch.id, 'running')
    expect(running.status).toBe('running')
    expect(repo.findActiveProductionBatchForProject(projectA)).toEqual({ batchId: batch.id, batchName: batch.name, status: 'running' })
    expect(repo.findActiveProductionBatchForProject(projectA, batch.id)).toBeNull()
    expect(repo.listProductionBatches()).toHaveLength(1)

    expect(() => repo.updateProductionBatchStatus(batch.id, 'unknown' as never)).toThrow(/Unsupported batch status/)
    expect(() => repo.updateProductionBatchItem(batch.id, projectA, { status: 'unknown' as never })).toThrow(/Unsupported batch item status/)
    expect(() => repo.updateProductionBatchItem(batch.id, projectA, { step: -1 })).toThrow()
    expect(() => repo.updateProductionBatchItem(batch.id, projectA, { requestId: '' })).toThrow(/requestId/)
    expect(() => repo.updateProductionBatchItem(batch.id, 'missing-project', { status: 'queued' })).toThrow(/not found/)
    expect(() => repo.createProductionBatch({
      name: '重复项目',
      concurrencyLimit: 1,
      currency: 'CNY',
      totalCapMinor: 100,
      requirePaidApproval: false,
      items: [
        { projectId: projectA, position: 0, capMinor: 50 },
        { projectId: projectA, position: 1, capMinor: 50 },
      ],
    })).toThrow(/duplicate project/)
    expect(() => repo.createProductionBatch({
      name: '并发越界',
      concurrencyLimit: 9,
      currency: 'CNY',
      totalCapMinor: 100,
      requirePaidApproval: false,
      items: [{ projectId: projectA, position: 0, capMinor: 50 }],
    })).toThrow(/between 1 and 8/)
    expect(() => repo.createProductionBatch({
      name: '空项目',
      concurrencyLimit: 1,
      currency: 'CNY',
      totalCapMinor: 100,
      requirePaidApproval: false,
      items: [],
    })).toThrow(/at least one project/)
  })

  it('stores render outputs with dedupe lookup and ownership checks', () => {
    const { repo } = openRepository()
    const projectA = createProject(repo, '虚构渲染项目甲')
    const projectB = createProject(repo, '虚构渲染项目乙')
    const created = repo.createRenderOutput({
      id: 'render-test-1',
      projectId: projectA,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '预览成片',
      width: 640,
      height: 360,
      durationSeconds: 2.5,
      mimeType: 'video/mp4',
      fileName: 'preview-aaaaaaaaaaaa.mp4',
      relativePath: 'renders/advanced/preview-aaaaaaaaaaaa.mp4',
      sizeBytes: 1234,
      sha256: HASH_A.toUpperCase(),
      sourceSha256: HASH_B,
    })
    expect(created.sha256).toBe(HASH_A)
    expect(created).toMatchObject({ id: 'render-test-1', projectId: projectA, kind: 'preview', aspect: 'source', width: 640 })
    expect(repo.getRenderOutput('render-test-1')).toEqual(created)
    expect(repo.findRenderOutput(projectA, 'preview', 'local-ffmpeg', 'source', HASH_B)).toEqual(created)
    expect(repo.findRenderOutput(projectB, 'preview', 'local-ffmpeg', 'source', HASH_B)).toBeNull()
    expect(repo.listRenderOutputs(projectA)).toHaveLength(1)
    expect(repo.listRenderOutputs(projectB)).toHaveLength(0)

    expect(() => repo.createRenderOutput({
      projectId: projectA,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '重复来源',
      width: 640,
      height: 360,
      durationSeconds: 2.5,
      mimeType: 'video/mp4',
      fileName: 'preview-2.mp4',
      relativePath: 'renders/advanced/preview-2.mp4',
      sizeBytes: 1,
      sha256: HASH_A,
      sourceSha256: HASH_B,
    })).toThrow()
    expect(() => repo.createRenderOutput({
      projectId: 'missing-project',
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '不存在项目',
      width: 640,
      height: 360,
      durationSeconds: 1,
      mimeType: 'video/mp4',
      fileName: 'x.mp4',
      relativePath: 'renders/advanced/x.mp4',
      sizeBytes: 1,
      sha256: HASH_A,
      sourceSha256: HASH_A,
    })).toThrow(/Video project not found/)
    expect(() => repo.createRenderOutput({
      projectId: projectA,
      kind: 'aspect',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '缺比例',
      width: 640,
      height: 360,
      durationSeconds: 1,
      mimeType: 'video/mp4',
      fileName: 'x.mp4',
      relativePath: 'renders/advanced/x.mp4',
      sizeBytes: 1,
      sha256: HASH_A,
      sourceSha256: HASH_B,
    })).toThrow(/concrete aspect/)
    expect(() => repo.createRenderOutput({
      projectId: projectA,
      kind: 'preview',
      runtime: 'unknown-runtime' as never,
      aspect: 'source',
      label: '未知 runtime',
      width: 640,
      height: 360,
      durationSeconds: 1,
      mimeType: 'video/mp4',
      fileName: 'x.mp4',
      relativePath: 'renders/advanced/x.mp4',
      sizeBytes: 1,
      sha256: HASH_A,
      sourceSha256: HASH_B,
    })).toThrow(/Unsupported render runtime/)
    expect(() => repo.createRenderOutput({
      projectId: projectA,
      kind: 'preview',
      runtime: 'local-ffmpeg',
      aspect: 'source',
      label: '坏哈希',
      width: 640,
      height: 360,
      durationSeconds: 1,
      mimeType: 'video/mp4',
      fileName: 'x.mp4',
      relativePath: 'renders/advanced/x.mp4',
      sizeBytes: 1,
      sha256: 'not-a-sha',
      sourceSha256: HASH_B,
    })).toThrow()
    expect(repo.deleteRenderOutput('render-test-1')).toBe(true)
    expect(repo.deleteRenderOutput('render-test-1')).toBe(false)
    expect(repo.getRenderOutput('render-test-1')).toBeNull()
  })
})
