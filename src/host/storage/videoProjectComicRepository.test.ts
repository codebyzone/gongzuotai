import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from './database'
import { VideoProjectRepository } from './videoProjectRepository'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

async function openStorage() {
  const root = join(tmpdir(), `paipiange-comic-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  const storage = await PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
  return storage
}

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

function motionState(projectId: string, withOutput: boolean) {
  const output = withOutput
    ? {
        path: 'renders/comic-motion/comic-motion.mp4',
        fileName: 'dynamic-comic.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 1024,
        sha256: 'a'.repeat(64),
        durationSeconds: 3.2,
        width: 720,
        height: 960,
        fps: 30,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        shotCount: 2,
        createdAt: '2026-12-16T08:00:00.000Z',
      }
    : null
  return {
    projectId,
    mode: 'static_motion' as const,
    status: withOutput ? 'succeeded' as const : 'pending' as const,
    approved: true,
    approvedAt: '2026-12-16T08:00:00.000Z',
    planHash: 'b'.repeat(64),
    maxRetries: 1,
    allowRemoteAssets: false,
    shots: [],
    succeededShots: withOutput ? 2 : 0,
    failedShots: 0,
    output,
    warnings: [],
    paidCalls: false,
    networkUsed: false,
    remoteCalls: 0,
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  }
}

describe('video project comic import persistence (migration v27)', () => {
  it('creates immutable comic import and mutable comic motion tables', async () => {
    const storage = await openStorage()
    try {
      const objects = storage.db.prepare(
        "SELECT type, name FROM sqlite_master WHERE name LIKE '%comic_%' ORDER BY name",
      ).all() as Array<{ type: string; name: string }>
      const names = new Set(objects.map((item) => item.name))
      expect(names.has('video_project_comic_imports')).toBe(true)
      expect(names.has('video_project_comic_motions')).toBe(true)
      expect(names.has('idx_video_project_comic_imports_source')).toBe(true)
      expect(names.has('video_project_comic_imports_immutable')).toBe(true)
      expect(objects.some((item) => item.type === 'trigger' && item.name === 'video_project_comic_imports_immutable')).toBe(true)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })

  it('saves, reads and protects comic import snapshots', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      const missing = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })

      expect(() => repo.saveProjectComicImport({
        projectId: 'missing-project',
        sourceProjectId: 'comic-1',
        sourceRevision: 1,
        extraction: { version: '1.0' } as unknown as import('../../shared/openmontage/comicImport').OpenMontageComicExtraction,
      })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectComicImport({
        projectId: project.id,
        sourceProjectId: 'comic-1',
        sourceRevision: -1,
        extraction: { version: '1.0' } as unknown as import('../../shared/openmontage/comicImport').OpenMontageComicExtraction,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repo.saveProjectComicImport({
        projectId: project.id,
        sourceProjectId: 'comic-1',
        sourceRevision: 1,
        extraction: [] as never,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const extraction = {
        version: '1.0',
        sourceProjectId: 'comic-1',
        sourceRevision: 2,
        comicTitle: '虚构漫画',
        shots: [{ id: 'shot-1' }],
        paidCalls: false,
      } as unknown as import('../../shared/openmontage/comicImport').OpenMontageComicExtraction
      const saved = repo.saveProjectComicImport({
        projectId: project.id,
        sourceProjectId: 'comic-1',
        sourceRevision: 2,
        extraction,
      })
      expect(saved).toMatchObject({
        projectId: project.id,
        sourceProjectId: 'comic-1',
        sourceRevision: 2,
        extraction,
      })
      expect(repo.getProjectComicImport(project.id)).toEqual(saved)
      expect(repo.getProjectComicImport(missing.id)).toBeNull()
      expect(() => repo.saveProjectComicImport({
        projectId: project.id,
        sourceProjectId: 'comic-2',
        sourceRevision: 1,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'OPERATION_CONFLICT' }))

      expect(() => storage.db.prepare(
        'UPDATE video_project_comic_imports SET extraction_json = ? WHERE project_id = ?',
      ).run(JSON.stringify({ ...extraction, comicTitle: '篡改' }), project.id)).toThrowError(/immutable/i)
      expect(repo.getProjectComicImport(project.id)?.extraction).toEqual(extraction)

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_comic_imports WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      storage.close()
    }
  })

  it('upserts comic motion state and mirrors the output record', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      expect(repo.getProjectComicMotion(project.id)).toBeNull()
      expect(() => repo.saveProjectComicMotion('missing-project', motionState('missing-project', false)))
        .toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectComicMotion(project.id, null as never))
        .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const pending = motionState(project.id, false)
      const first = repo.saveProjectComicMotion(project.id, pending)
      expect(first.state).toEqual(pending)
      expect(first.output).toBeNull()

      const completed = motionState(project.id, true)
      const second = repo.saveProjectComicMotion(project.id, completed)
      expect(second.state).toEqual(completed)
      expect(second.output).toEqual(completed.output)
      expect(repo.getProjectComicMotion(project.id)?.state.status).toBe('succeeded')

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_comic_motions WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      storage.close()
    }
  })
})
