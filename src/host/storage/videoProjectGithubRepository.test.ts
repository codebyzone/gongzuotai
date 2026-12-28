import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { OpenMontageGithubPromoExtraction, OpenMontageGithubPromoRenderOutput, OpenMontageGithubPromoRenderState } from '../../shared/openmontage/githubPromo'
import { buildGithubPromoImport } from '../openmontage/GithubPromoImport'
import { PaipiangeDatabase } from './database'
import { latestSchemaVersion, getSchemaVersion } from './migrations'
import { VideoProjectRepository } from './videoProjectRepository'

const roots: string[] = []
const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'

afterEach(() => {
  for (const root of roots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

async function openStorage() {
  const root = join(tmpdir(), `paipiange-github-promo-repo-${randomUUID()}`)
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
}

function extractionFixture(): OpenMontageGithubPromoExtraction {
  const sha = 'a'.repeat(64)
  return buildGithubPromoImport(
    {
      repoUrl: 'https://github.com/paipiange2/gongzuotai',
      version: '0.5.3',
      readme: ['# 拍片哥工作台', '', '本地内容创作工作台。', '', '## 当前已实现', '', '- 文章工坊：支持多模板创作'].join('\n'),
      screenshots: [{ assetId: 'asset-shot-1', source: '真实截图' }],
      capturedAt: '2026-12-17T08:00:00.000Z',
    },
    {
      lookupAsset: () => ({
        id: 'asset-shot-1',
        name: 'home.jpg',
        kind: 'image',
        mimeType: 'image/jpeg',
        contentSha256: sha,
        sizeBytes: 1024,
        deleted: false,
        readable: true,
        width: null,
        height: null,
      }),
    },
  ).extraction
}

function outputFixture(): OpenMontageGithubPromoRenderOutput {
  return {
    path: 'renders/github-promo/promo-16x9-zh-CN.mp4',
    fileName: 'github-promo-gongzuotai-0.5.3-16x9-zh-CN.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 2048,
    sha256: 'b'.repeat(64),
    durationSeconds: 6.2,
    width: 1280,
    height: 720,
    fps: 30,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    aspectRatio: '16:9',
    subtitleLanguage: 'zh-CN',
    sceneCount: 3,
    featureCount: 1,
    projectVersion: '0.5.3',
    license: 'MIT',
    visualCount: 1,
    screenshotCount: 1,
    recordingCount: 0,
    realVisualsOnly: true,
    aiSimulatedUiUsed: false,
    subtitlesBurnedIn: true,
    sourcesPath: 'renders/github-promo/promo-16x9-zh-CN.sources.json',
    createdAt: '2026-12-17T09:00:00.000Z',
  }
}

function renderStateFixture(overrides: Partial<OpenMontageGithubPromoRenderState> = {}): OpenMontageGithubPromoRenderState {
  return {
    projectId: 'unused',
    aspectRatio: '16:9',
    subtitleLanguage: 'zh-CN',
    status: 'rendering',
    approved: true,
    approvedAt: '2026-12-17T09:00:00.000Z',
    planHash: 'c'.repeat(64),
    sceneCount: 3,
    output: null,
    warnings: [],
    error: null,
    paidCalls: false,
    remoteCalls: 0,
    networkUsed: false,
    aiSimulatedUiUsed: false,
    createdAt: '2026-12-17T09:00:00.000Z',
    updatedAt: '2026-12-17T09:00:00.000Z',
    ...overrides,
  }
}

describe('video project GitHub promo persistence (migration v30)', () => {
  it('creates GitHub promo import/render tables, index and immutability trigger', async () => {
    const storage = await openStorage()
    try {
      expect(latestSchemaVersion).toBe(39)
      expect(getSchemaVersion(storage.db)).toBe(39)
      const objects = storage.db.prepare(
        "SELECT type, name FROM sqlite_master WHERE name LIKE '%github_promo%' ORDER BY name",
      ).all() as Array<{ type: string; name: string }>
      const names = new Set(objects.map((item) => item.name))
      expect(names.has('video_project_github_promos')).toBe(true)
      expect(names.has('idx_video_project_github_promos_source')).toBe(true)
      expect(names.has('video_project_github_promos_immutable')).toBe(true)
      expect(names.has('video_project_github_promo_renders')).toBe(true)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })

  it('saves immutable extraction snapshots, rejects duplicates and cascades project delete', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const other = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const extraction = extractionFixture()

      expect(() => repo.saveProjectGithubPromoImport({
        projectId: 'missing-project',
        sourceRepo: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectGithubPromoImport({
        projectId: project.id,
        sourceRepo: '',
        sourceRevision: 1,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repo.saveProjectGithubPromoImport({
        projectId: project.id,
        sourceRepo: 'github:paipiange2/gongzuotai',
        sourceRevision: -1,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
      expect(() => repo.saveProjectGithubPromoImport({
        projectId: project.id,
        sourceRepo: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        extraction: [] as never,
      })).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const saved = repo.saveProjectGithubPromoImport({
        projectId: project.id,
        sourceRepo: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
        extraction,
      })
      expect(saved).toMatchObject({
        projectId: project.id,
        sourceRepo: 'github:paipiange2/gongzuotai',
        sourceRevision: 1,
      })
      expect(saved.extraction).toEqual(extraction)
      expect(saved.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(repo.getProjectGithubPromoImport(other.id)).toBeNull()
      expect(repo.getProjectGithubPromoImport(project.id)?.extraction.features[0].textZh).toBe('文章工坊：支持多模板创作')

      expect(() => repo.saveProjectGithubPromoImport({
        projectId: project.id,
        sourceRepo: 'github:other/repo',
        sourceRevision: 2,
        extraction,
      })).toThrowError(expect.objectContaining({ code: 'OPERATION_CONFLICT' }))

      expect(() => storage.db.prepare(
        'UPDATE video_project_github_promos SET extraction_json = ? WHERE project_id = ?',
      ).run(JSON.stringify({ ...extraction, projectVersion: '9.9.9' }), project.id)).toThrowError(/immutable/i)
      expect(() => storage.db.prepare(
        'UPDATE video_project_github_promos SET source_repo = ? WHERE project_id = ?',
      ).run('github:other/repo', project.id)).toThrowError(/immutable/i)
      expect(() => storage.db.prepare(
        'UPDATE video_project_github_promos SET source_revision = ? WHERE project_id = ?',
      ).run(99, project.id)).toThrowError(/immutable/i)

      expect(() => storage.db.prepare(`
        INSERT INTO video_project_github_promos (project_id, source_repo, source_revision, extraction_json, created_at)
        VALUES ('missing-project', 'github:a/b', 1, '{}', '2026-12-17T00:00:00.000Z')
      `).run()).toThrowError(/FOREIGN KEY/i)

      const renderState = renderStateFixture({ projectId: project.id })
      repo.saveProjectGithubPromoRender(project.id, renderState)
      expect(repo.getProjectGithubPromoRender(project.id)).not.toBeNull()

      expect(repo.deleteProject(project.id, 1)).toBe(true)
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_github_promos WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
      expect(storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_github_promo_renders WHERE project_id = ?').get(project.id)).toEqual({ count: 0 })
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }
  })

  it('upserts render state and keeps output_json in sync with state.output', async () => {
    const storage = await openStorage()
    const repo = new VideoProjectRepository(storage.db)
    try {
      const project = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      const other = repo.createProject({ pipeline: 'demo-pipeline', engineCommit: ENGINE_COMMIT })
      expect(repo.getProjectGithubPromoRender(project.id)).toBeNull()
      expect(() => repo.saveProjectGithubPromoRender('missing-project', renderStateFixture()))
        .toThrowError(expect.objectContaining({ code: 'PROJECT_NOT_FOUND' }))
      expect(() => repo.saveProjectGithubPromoRender(project.id, [] as never))
        .toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }))

      const rendering = renderStateFixture({ projectId: project.id })
      const first = repo.saveProjectGithubPromoRender(project.id, rendering)
      expect(first).toMatchObject({
        projectId: project.id,
        state: { status: 'rendering', output: null },
        output: null,
      })
      expect(first.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

      const output = outputFixture()
      const succeeded = renderStateFixture({
        projectId: project.id,
        status: 'succeeded',
        output,
        updatedAt: '2026-12-17T09:05:00.000Z',
      })
      const second = repo.saveProjectGithubPromoRender(project.id, succeeded)
      expect(second.state).toMatchObject({ status: 'succeeded', output })
      expect(second.output).toEqual(output)
      const rows = storage.db.prepare('SELECT COUNT(*) AS count FROM video_project_github_promo_renders').get() as { count: number }
      expect(rows.count).toBe(1)
      const raw = storage.db.prepare('SELECT output_json FROM video_project_github_promo_renders WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(JSON.parse(raw.output_json ?? 'null')).toEqual(output)

      // A failed retry clears the previous output and keeps a single row.
      const failed = renderStateFixture({
        projectId: project.id,
        status: 'failed',
        aspectRatio: '9:16',
        subtitleLanguage: 'en-US',
        output: null,
        error: '渲染失败',
        updatedAt: '2026-12-17T09:10:00.000Z',
      })
      const third = repo.saveProjectGithubPromoRender(project.id, failed)
      expect(third.state).toMatchObject({ status: 'failed', aspectRatio: '9:16', subtitleLanguage: 'en-US', output: null, error: '渲染失败' })
      expect(third.output).toBeNull()
      const failedRaw = storage.db.prepare('SELECT output_json FROM video_project_github_promo_renders WHERE project_id = ?').get(project.id) as { output_json: string | null }
      expect(failedRaw.output_json).toBeNull()
      expect(repo.getProjectGithubPromoRender(other.id)).toBeNull()
    } finally {
      storage.close()
    }
  })
})
