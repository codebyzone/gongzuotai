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
  const root = join(tmpdir(), `paipiange-library-repo-${randomUUID()}`)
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

describe('video library repository', () => {
  it('migrates to schema 38 with library tables', () => {
    const { db } = openRepository()
    expect(latestSchemaVersion).toBe(39)
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'video_library_%' OR name = 'video_project_library_bindings'").all() as Array<{ name: string }>
    expect(tables.map((row) => row.name).sort()).toEqual([
      'video_library_asset_versions',
      'video_library_assets',
      'video_library_series',
      'video_library_template_versions',
      'video_library_templates',
      'video_project_library_bindings',
    ])
  })

  it('versions reusable assets and templates without mutating history', () => {
    const { db, repo } = openRepository()
    const series = repo.createLibrarySeries({ id: 'series-test', name: '虚构系列', description: '仅用于测试' })
    expect(repo.updateLibrarySeries(series.id, { name: '虚构系列改名' }).name).toBe('虚构系列改名')

    const asset = repo.createLibraryAsset({
      id: 'asset-test',
      kind: 'character',
      name: '虚构角色',
      description: '原创角色',
      source: '原创设定',
      license: 'CC0',
      payload: { description: '暖棕色外套' },
      contentHash: HASH_A,
    })
    expect(asset.currentVersion).toBe(1)
    const assetV2 = repo.updateLibraryAsset(asset.assetId, {
      kind: 'character',
      name: '虚构角色',
      description: '更新设定',
      source: '原创设定',
      license: 'CC0',
      licenseUrl: null,
      attribution: '',
      payload: { description: '改为金色外套' },
      contentHash: HASH_B,
    })
    expect(assetV2.currentVersion).toBe(2)
    expect(assetV2.versions.map((item) => item.version)).toEqual([1, 2])
    expect(assetV2.versions[0]).toMatchObject({ description: '原创角色', contentHash: HASH_A, payload: { description: '暖棕色外套' } })
    expect(assetV2.versions[1]).toMatchObject({ description: '更新设定', contentHash: HASH_B })

    const template = repo.createLibraryTemplate({
      id: 'template-test',
      name: '虚构模板',
      pipeline: 'animated-explainer',
      description: '竖屏模板',
      settings: { language: 'zh-CN', durationSec: 36, aspectRatio: '9:16', fps: 30 },
      costPolicy: 'no_paid_calls',
      contentHash: HASH_A,
    })
    const templateV2 = repo.updateLibraryTemplate(template.templateId, {
      name: '虚构模板',
      pipeline: 'animated-explainer',
      description: '更新模板',
      settings: { language: 'zh-CN', durationSec: 48, aspectRatio: '9:16', fps: 24 },
      costPolicy: 'paid_approval_required',
      contentHash: HASH_B,
    })
    expect(templateV2.currentVersion).toBe(2)
    expect(templateV2.versions[0]).toMatchObject({ costPolicy: 'no_paid_calls', contentHash: HASH_A })
    expect(templateV2.versions[0].settings).toMatchObject({ durationSec: 36, fps: 30 })
    expect(templateV2.versions[1].settings).toMatchObject({ durationSec: 48, fps: 24 })

    expect(() => db.prepare("UPDATE video_library_asset_versions SET name = '篡改' WHERE asset_id = 'asset-test' AND version = 1").run()).toThrow()
    expect(() => db.prepare("UPDATE video_library_template_versions SET name = '篡改' WHERE template_id = 'template-test' AND version = 1").run()).toThrow()
  })

  it('keeps immutable per-project binding snapshots independent', () => {
    const { db, repo } = openRepository()
    const series = repo.createLibrarySeries({ id: 'series-shared', name: '共享系列' })
    const template = repo.createLibraryTemplate({
      id: 'template-shared',
      name: '共享模板',
      pipeline: 'animated-explainer',
      settings: { durationSec: 36 },
      costPolicy: 'no_paid_calls',
      contentHash: HASH_A,
    })
    const asset = repo.createLibraryAsset({
      id: 'asset-shared',
      kind: 'voice',
      name: '共享音色',
      source: '原创配音',
      license: '授权自制',
      payload: { voiceId: 'demo-voice' },
      contentHash: HASH_A,
    })
    const projectA = createProject(repo, '项目 A')
    const projectB = createProject(repo, '项目 B')
    const snapshot = (topic: string) => ({
      series,
      template: {
        id: template.templateId,
        version: template.currentVersion,
        name: template.name,
        pipeline: template.pipeline,
        description: template.description,
        settings: template.settings,
        costPolicy: template.costPolicy,
        contentHash: template.contentHash,
      },
      assets: [{
        assetId: asset.assetId,
        version: asset.currentVersion,
        kind: asset.kind,
        name: asset.name,
        description: asset.description,
        source: asset.source,
        license: asset.license,
        licenseUrl: asset.licenseUrl,
        attribution: asset.attribution,
        authorized: true as const,
        payload: { ...asset.payload, topic },
        contentHash: asset.contentHash,
        createdAt: asset.createdAt,
      }],
    })
    const hashA = '1'.repeat(64)
    const hashB = '2'.repeat(64)
    repo.createProjectLibraryBinding({ projectId: projectA, binding: snapshot('A'), hash: hashA })
    repo.createProjectLibraryBinding({ projectId: projectB, binding: snapshot('B'), hash: hashB })

    expect(() => repo.createProjectLibraryBinding({ projectId: projectA, binding: snapshot('A2'), hash: HASH_B })).toThrow(/immutable/)
    expect(() => db.prepare("UPDATE video_project_library_bindings SET binding_hash = '" + HASH_B + "' WHERE project_id = ?").run(projectA)).toThrow()

    repo.updateLibraryTemplate(template.templateId, {
      name: '共享模板',
      pipeline: 'animated-explainer',
      description: '',
      settings: { durationSec: 60 },
      costPolicy: 'no_paid_calls',
      contentHash: HASH_B,
    })
    repo.updateLibraryAsset(asset.assetId, {
      kind: 'voice',
      name: '共享音色',
      description: '',
      source: '原创配音',
      license: '授权自制',
      licenseUrl: null,
      attribution: '',
      payload: { voiceId: 'demo-voice-v2' },
      contentHash: HASH_B,
    })

    const bindingA = repo.getProjectLibraryBinding(projectA)
    const bindingB = repo.getProjectLibraryBinding(projectB)
    expect(bindingA?.hash).toBe(hashA)
    expect(bindingB?.hash).toBe(hashB)
    expect(bindingA?.templateVersion).toBe(1)
    expect(bindingA?.binding.template?.settings).toMatchObject({ durationSec: 36 })
    expect(bindingA?.binding.series?.id).toBe('series-shared')
    expect(bindingA?.binding.assets[0].payload).toMatchObject({ topic: 'A', voiceId: 'demo-voice' })
    expect(bindingB?.binding.assets[0].payload).toMatchObject({ topic: 'B', voiceId: 'demo-voice' })
  })

  it('rejects invalid library inputs at the repository boundary', () => {
    const { repo } = openRepository()
    expect(() => repo.createLibraryAsset({
      kind: 'character',
      name: '坏资产',
      source: '原创',
      license: 'CC0',
      payload: {},
      contentHash: 'not-a-hash',
    })).toThrow(/contentHash/)
    expect(() => repo.createLibraryTemplate({
      name: '坏模板',
      pipeline: 'animated-explainer',
      settings: {},
      costPolicy: 'invalid-policy' as never,
      contentHash: HASH_A,
    })).toThrow(/cost policy/i)
    expect(() => repo.updateLibraryTemplate('missing', {
      name: '不存在',
      pipeline: 'animated-explainer',
      description: '',
      settings: {},
      costPolicy: 'no_paid_calls',
      contentHash: HASH_A,
    })).toThrow(/not found/)
  })
})
