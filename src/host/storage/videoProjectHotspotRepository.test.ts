import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from './database'
import { VideoProjectRepository } from './videoProjectRepository'
import type { OpenMontageHotspotExtraction } from '../../shared/openmontage/hotspotImport'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

async function openStorage() {
  const root = join(tmpdir(), `paipiange-hotspot-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
}

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

function extraction(): OpenMontageHotspotExtraction {
  return {
    version: '1.0',
    topicId: 'topic-1',
    topicTitle: '虚构热点',
    topicKind: 'aggregate',
    order: 1,
    platforms: ['weibo'],
    fetchedAt: '2026-12-16T08:00:00.000Z',
    snapshotOrigin: 'cache',
    favoriteStatus: null,
    sources: [],
    sourceState: 'needs_verification',
    facts: [],
    factSummary: { total: 0, snapshotRecord: 0, needsReview: 0, unverified: 0 },
    narration: { title: '热点解说草稿：虚构热点', segments: [] },
    storyboard: { aspectRatio: '9:16', shots: [] },
    warnings: [],
    estimatedDurationSec: 4,
    requiresApproval: true,
    paidCalls: false,
    remoteRefreshUsed: false,
  }
}

describe('video project hotspot import persistence (migration v29)', () => {
  it('creates hotspot import table, index and immutability triggers', async () => {
    const storage = await openStorage()
    try {
      const objects = storage.db.prepare(
        "SELECT type, name FROM sqlite_master WHERE name LIKE '%hotspot_import%' ORDER BY name",
      ).all() as Array<{ type: string; name: string }>
      const names = new Set(objects.map((item) => item.name))
      expect(names.has('video_project_hotspot_imports')).toBe(true)
      expect(names.has('idx_video_project_hotspot_imports_source')).toBe(true)
      expect(names.has('video_project_hotspot_imports_immutable')).toBe(true)
      expect(names.has('video_project_hotspot_imports_approval_immutable')).toBe(true)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })

  it('saves immutable snapshots, approves once and cascades delete', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })
      const other = repo.createProject({ pipeline: 'animated-explainer', engineCommit: ENGINE_COMMIT })

      expect(() => repo.saveProjectHotspotImport({
        projectId: 'missing-project',
        sourceTopicId: 'topic-1',
        sourceRevision: 1,
        sourceOrigin: 'cache',
        extraction: extraction(),
        researchSources: [],
      })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectHotspotImport({
        projectId: project.id,
        sourceTopicId: 'topic-1',
        sourceRevision: -1,
        sourceOrigin: 'cache',
        extraction: extraction(),
        researchSources: [],
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repo.saveProjectHotspotImport({
        projectId: project.id,
        sourceTopicId: 'topic-1',
        sourceRevision: 1,
        sourceOrigin: 'bogus' as never,
        extraction: extraction(),
        researchSources: [],
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const saved = repo.saveProjectHotspotImport({
        projectId: project.id,
        sourceTopicId: 'topic-1',
        sourceRevision: 1,
        sourceOrigin: 'cache',
        extraction: extraction(),
        researchSources: [{ id: 'source-1', title: '来源', url: 'https://example.com/a' }],
      })
      expect(saved).toMatchObject({
        projectId: project.id,
        sourceTopicId: 'topic-1',
        sourceRevision: 1,
        sourceOrigin: 'cache',
        approvedAt: null,
        approvalNote: null,
      })
      expect(repo.getProjectHotspotImport(other.id)).toBeNull()
      expect(() => repo.saveProjectHotspotImport({
        projectId: project.id,
        sourceTopicId: 'topic-2',
        sourceRevision: 1,
        sourceOrigin: 'cache',
        extraction: extraction(),
        researchSources: [],
      })).toThrowError(expect.objectContaining({ code: 'OPERATION_CONFLICT' }))

      expect(() => storage.db.prepare(
        'UPDATE video_project_hotspot_imports SET extraction_json = ? WHERE project_id = ?',
      ).run(JSON.stringify({ ...extraction(), topicTitle: '篡改' }), project.id)).toThrowError(/immutable/i)
      expect(() => storage.db.prepare(
        'UPDATE video_project_hotspot_imports SET source_origin = ? WHERE project_id = ?',
      ).run('favorite', project.id)).toThrowError(/immutable/i)

      expect(() => repo.approveProjectHotspotImport('missing-project', null))
        .toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.approveProjectHotspotImport(other.id, null))
        .toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))

      const approved = repo.approveProjectHotspotImport(project.id, '已人工核对来源')
      expect(approved.approvedAt).toBeTruthy()
      expect(approved.approvalNote).toBe('已人工核对来源')
      const again = repo.approveProjectHotspotImport(project.id, '重复批准')
      expect(again.approvedAt).toBe(approved.approvedAt)
      expect(again.approvalNote).toBe('已人工核对来源')

      expect(() => storage.db.prepare(
        'UPDATE video_project_hotspot_imports SET approval_note = ? WHERE project_id = ?',
      ).run('篡改批准', project.id)).toThrowError(/approval_immutable/i)

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_hotspot_imports WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
    } finally {
      storage.close()
    }
  })
})
