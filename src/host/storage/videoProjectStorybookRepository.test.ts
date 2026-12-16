import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from './database'
import { VideoProjectRepository } from './videoProjectRepository'
import type { OpenMontageStorybookExtraction, OpenMontageStorybookMotionState } from '../../shared/openmontage/storybookImport'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

async function openStorage() {
  const root = join(tmpdir(), `paipiange-storybook-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  return storage
}

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

function motionState(projectId: string, withOutput: boolean): OpenMontageStorybookMotionState {
  const output = withOutput
    ? {
        path: 'renders/storybook-motion/story-zh-CN.mp4',
        fileName: 'animated-storybook-zh-CN.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        sha256: 'a'.repeat(64),
        durationSeconds: 4.2,
        width: 720,
        height: 900,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        pageCount: 2,
        variant: 'zh-CN' as const,
        createdAt: '2026-12-16T08:00:00.000Z',
      }
    : null
  return {
    projectId,
    mode: 'local_page_motion',
    variant: 'zh-CN',
    status: withOutput ? 'succeeded' : 'pending',
    approved: true,
    approvedAt: '2026-12-16T08:00:00.000Z',
    planHash: 'b'.repeat(64),
    maxRetries: 1,
    allowRemoteAssets: false,
    pages: [],
    succeededPages: withOutput ? 2 : 0,
    failedPages: 0,
    output,
    warnings: [],
    paidCalls: false,
    networkUsed: false,
    remoteCalls: 0,
    privateAssetsExported: false,
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  }
}

describe('video project storybook import persistence (migration v28)', () => {
  it('creates immutable storybook import and mutable storybook motion tables', async () => {
    const storage = await openStorage()
    try {
      const objects = storage.db.prepare(
        "SELECT type, name FROM sqlite_master WHERE name LIKE '%storybook_%' ORDER BY name",
      ).all() as Array<{ type: string; name: string }>
      const names = new Set(objects.map((item) => item.name))
      expect(names.has('video_project_storybook_imports')).toBe(true)
      expect(names.has('video_project_storybook_motions')).toBe(true)
      expect(names.has('idx_video_project_storybook_imports_source')).toBe(true)
      expect(objects.some((item) => item.type === 'trigger' && item.name === 'video_project_storybook_imports_immutable')).toBe(true)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })

  it('saves, reads and protects storybook import snapshots', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      const missing = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })

      expect(() => repo.saveProjectStorybookImport({
        projectId: 'missing-project',
        sourceProjectId: 'book-1',
        sourceRevision: 1,
        extraction: { version: '1.0' } as unknown as OpenMontageStorybookExtraction,
      })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectStorybookImport({
        projectId: project.id,
        sourceProjectId: 'book-1',
        sourceRevision: -1,
        extraction: { version: '1.0' } as unknown as OpenMontageStorybookExtraction,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repo.saveProjectStorybookImport({
        projectId: project.id,
        sourceProjectId: 'book-1',
        sourceRevision: 1,
        extraction: [] as never,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const extraction = {
        version: '1.0',
        sourceProjectId: 'book-1',
        sourceRevision: 2,
        bookTitle: '虚构童话书',
        pages: [{ id: 'page-1' }],
        paidCalls: false,
      } as unknown as OpenMontageStorybookExtraction
      const saved = repo.saveProjectStorybookImport({
        projectId: project.id,
        sourceProjectId: 'book-1',
        sourceRevision: 2,
        extraction,
      })
      expect(saved).toMatchObject({
        projectId: project.id,
        sourceProjectId: 'book-1',
        sourceRevision: 2,
        extraction,
      })
      expect(repo.getProjectStorybookImport(project.id)).toEqual(saved)
      expect(repo.getProjectStorybookImport(missing.id)).toBeNull()
      expect(() => repo.saveProjectStorybookImport({
        projectId: project.id,
        sourceProjectId: 'book-2',
        sourceRevision: 1,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'OPERATION_CONFLICT' }))

      expect(() => storage.db.prepare(
        'UPDATE video_project_storybook_imports SET extraction_json = ? WHERE project_id = ?',
      ).run(JSON.stringify({ ...extraction, bookTitle: '篡改' }), project.id)).toThrowError(/immutable/i)
      expect(repo.getProjectStorybookImport(project.id)?.extraction).toEqual(extraction)

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_storybook_imports WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      storage.close()
    }
  })

  it('upserts storybook motion state and mirrors the output record', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      expect(repo.getProjectStorybookMotion(project.id)).toBeNull()
      expect(() => repo.saveProjectStorybookMotion('missing-project', motionState('missing-project', false)))
        .toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectStorybookMotion(project.id, null as never))
        .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const pending = motionState(project.id, false)
      const first = repo.saveProjectStorybookMotion(project.id, pending)
      expect(first.state).toEqual(pending)
      expect(first.output).toBeNull()

      const completed = motionState(project.id, true)
      const second = repo.saveProjectStorybookMotion(project.id, completed)
      expect(second.state).toEqual(completed)
      expect(second.output).toEqual(completed.output)
      expect(repo.getProjectStorybookMotion(project.id)?.state.status).toBe('succeeded')

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_storybook_motions WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      storage.close()
    }
  })
})
