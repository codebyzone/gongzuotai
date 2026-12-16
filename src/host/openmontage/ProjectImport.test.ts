import { describe, expect, it } from 'vitest'
import {
  ProjectImportError,
  buildProjectImportDetail,
  buildProjectImportSummary,
  normalizeProjectImportSource,
  redactImportStrings,
} from './ProjectImport'
import type { VideoProjectImportRecord } from '../storage/videoProjectRepository'

const validSource = () => ({
  type: 'gzh',
  id: 'article-001',
  revision: 3,
  title: '虚构公众号文章',
  capturedAt: '2026-12-16T08:00:00.000Z',
  text: {
    title: '虚构公众号文章标题',
    summary: '匿名摘要',
    body: '这是完全虚构的正文内容，用于统一作品导入契约测试。',
    language: 'zh-CN',
  },
  assets: [
    {
      ref: 'cover',
      assetId: 'asset-cover-001',
      kind: 'image',
      name: '虚构封面.png',
      mimeType: 'IMAGE/PNG',
      sha256: 'A'.repeat(64),
      sizeBytes: 1024,
      licenseStatus: 'declared',
      license: 'CC-BY-4.0',
      attribution: '匿名作者',
    },
    {
      ref: 'inline-1',
      kind: 'image',
      name: '无本地引用的插图.jpg',
    },
  ],
  license: {
    licenseStatus: 'declared',
    license: 'CC-BY-4.0',
    attribution: '匿名作者',
    usageNotes: '仅用于虚构测试',
  },
})

describe('ProjectImport contract normalization', () => {
  it('normalizes source revision, assets, license and snapshot hash deterministically', () => {
    const normalized = normalizeProjectImportSource(validSource())
    expect(normalized).toMatchObject({
      type: 'gzh',
      id: 'article-001',
      revision: 3,
      title: '虚构公众号文章',
      status: 'available',
      capturedAt: '2026-12-16T08:00:00.000Z',
    })
    expect(normalized.snapshotHash).toMatch(/^[a-f0-9]{64}$/)
    expect(normalized.text).toEqual({
      title: '虚构公众号文章标题',
      summary: '匿名摘要',
      body: '这是完全虚构的正文内容，用于统一作品导入契约测试。',
      language: 'zh-CN',
    })
    expect(normalized.assets).toHaveLength(2)
    expect(normalized.assets[0]).toMatchObject({
      ref: 'cover',
      assetId: 'asset-cover-001',
      kind: 'image',
      mimeType: 'image/png',
      sha256: 'a'.repeat(64),
      sizeBytes: 1024,
      licenseStatus: 'declared',
      license: 'CC-BY-4.0',
      attribution: '匿名作者',
    })
    expect(normalized.assets[1]).toMatchObject({
      ref: 'inline-1',
      assetId: null,
      kind: 'image',
      licenseStatus: 'not_declared',
      license: null,
    })
    expect(normalized.license).toEqual({
      licenseStatus: 'declared',
      license: 'CC-BY-4.0',
      attribution: '匿名作者',
      usageNotes: '仅用于虚构测试',
    })

    const reorderedKeys = normalizeProjectImportSource({
      license: { usageNotes: '仅用于虚构测试', attribution: '匿名作者', license: 'CC-BY-4.0', licenseStatus: 'declared' },
      assets: validSource().assets,
      text: {
        language: 'zh-CN',
        body: '这是完全虚构的正文内容，用于统一作品导入契约测试。',
        summary: '匿名摘要',
        title: '虚构公众号文章标题',
      },
      capturedAt: '2026-12-16T08:00:00.000Z',
      title: '虚构公众号文章',
      revision: 3,
      id: 'article-001',
      type: 'gzh',
    })
    expect(reorderedKeys.snapshotHash).toBe(normalized.snapshotHash)

    const deletedStatus = normalizeProjectImportSource({ ...validSource(), status: 'deleted' })
    expect(deletedStatus.status).toBe('deleted')
    expect(deletedStatus.snapshotHash).toBe(normalized.snapshotHash)

    const nextRevision = normalizeProjectImportSource({ ...validSource(), revision: 4 })
    expect(nextRevision.snapshotHash).not.toBe(normalized.snapshotHash)

    const changedText = normalizeProjectImportSource({
      ...validSource(),
      text: { ...validSource().text, body: '来源作品被修改后的虚构正文。' },
    })
    expect(changedText.snapshotHash).not.toBe(normalized.snapshotHash)
  })

  it('defaults missing license to not_declared and preserves source status default', () => {
    const source = validSource()
    const { license: _license, ...withoutLicense } = source
    const normalized = normalizeProjectImportSource({
      ...withoutLicense,
      assets: [],
    })
    expect(normalized.license).toEqual({
      licenseStatus: 'not_declared',
      license: null,
      attribution: null,
      usageNotes: null,
    })
    expect(normalized.status).toBe('available')
  })

  it('rejects invalid source types, revisions, fields, assets and licenses', () => {
    const cases: Array<[unknown, string]> = [
      [{ ...validSource(), type: 'manual' }, 'source.type'],
      [{ ...validSource(), id: '' }, 'source.id'],
      [{ ...validSource(), revision: -1 }, 'source.revision'],
      [{ ...validSource(), revision: 1.5 }, 'source.revision'],
      [{ ...validSource(), capturedAt: 'not-a-date' }, 'source.capturedAt'],
      [{ ...validSource(), unknown: true }, '不支持的字段'],
      [{ ...validSource(), status: 'missing' }, 'source.status'],
      [{ ...validSource(), text: { ...validSource().text, body: '  ' } }, 'source.text.body'],
      [{ ...validSource(), text: { ...validSource().text, language: 'chinese' } }, 'source.text.language'],
      [{ ...validSource(), assets: [validSource().assets[0], validSource().assets[0]] }, 'source.assets[1].ref'],
      [{ ...validSource(), assets: [{ ref: 'a', name: 'x', sha256: 'xyz' }] }, 'sha256'],
      [{ ...validSource(), assets: [{ ref: 'a', name: 'x', sizeBytes: -1 }] }, 'sizeBytes'],
      [{ ...validSource(), assets: [{ ref: 'a', name: 'x', licenseStatus: 'declared' }] }, 'source.assets[0].license'],
      [{ ...validSource(), license: { licenseStatus: 'declared' } }, 'source.license.license'],
      [{ ...validSource(), license: { licenseStatus: 'maybe' } }, 'source.license.licenseStatus'],
    ]
    for (const [input, expected] of cases) {
      let error: unknown
      try {
        normalizeProjectImportSource(input)
      } catch (cause) {
        error = cause
      }
      expect(error, JSON.stringify(input)).toBeInstanceOf(ProjectImportError)
      expect((error as Error).message).toContain(expected)
    }
  })
})

describe('ProjectImport snapshot views', () => {
  const source = normalizeProjectImportSource(validSource())
  const record = (): VideoProjectImportRecord => ({
    projectId: 'project-001',
    snapshotId: 'snapshot-001',
    retentionPolicy: 'retain_snapshot',
    importVersion: 2,
    createdAt: '2026-12-16T08:01:00.000Z',
    snapshot: {
      id: 'snapshot-001',
      sourceType: source.type,
      sourceId: source.id,
      sourceRevision: source.revision,
      snapshotHash: source.snapshotHash,
      title: source.title,
      text: source.text,
      assets: source.assets,
      license: source.license,
      sourceStatus: 'available',
      capturedAt: source.capturedAt,
      createdAt: '2026-12-16T08:01:00.000Z',
    },
  })

  it('reports available snapshot and asset reference states', () => {
    const summary = buildProjectImportSummary(record(), () => 'present')
    expect(summary).toMatchObject({
      projectId: 'project-001',
      snapshotId: 'snapshot-001',
      sourceType: 'gzh',
      sourceId: 'article-001',
      sourceRevision: 3,
      importVersion: 2,
      retentionPolicy: 'retain_snapshot',
      sourceStatus: 'available',
      sourceReferenceState: 'available',
      snapshotRetained: true,
      assetCount: 2,
      missingAssetCount: 0,
      warnings: [],
    })
    const detail = buildProjectImportDetail(record(), () => 'present')
    expect(detail.paidCalls).toBe(false)
    expect(detail.snapshot.assets.map((asset) => asset.referenceState)).toEqual(['present', 'snapshot_only'])
    expect(detail.sourceReference).toMatchObject({
      state: 'available',
      snapshotRetained: true,
      missingAssetRefs: [],
      warnings: [],
    })
  })

  it('retains snapshot but flags missing source and missing asset references', () => {
    const deleted = record()
    deleted.snapshot.sourceStatus = 'deleted'
    deleted.snapshot.license = { licenseStatus: 'not_declared', license: null, attribution: null, usageNotes: null }
    const summary = buildProjectImportSummary(deleted, (assetId) => assetId === 'asset-cover-001' ? 'missing' : 'present')
    expect(summary.sourceReferenceState).toBe('missing')
    expect(summary.snapshotRetained).toBe(true)
    expect(summary.missingAssetCount).toBe(1)
    expect(summary.warnings.join('\n')).toContain('来源作品（gzh:article-001 版本 3）已删除，保留导入时的合法快照')
    expect(summary.warnings.join('\n')).toContain('来源许可未声明')
    expect(summary.warnings.join('\n')).toContain('素材引用缺失：cover')

    const detail = buildProjectImportDetail(deleted, () => 'missing')
    expect(detail.snapshot.text.body).toBe(source.text.body)
    expect(detail.snapshot.assets[0].referenceState).toBe('missing')
    expect(detail.sourceReference).toMatchObject({
      state: 'missing',
      snapshotRetained: true,
      missingAssetRefs: ['cover'],
    })
    expect(detail.sourceReference.warnings.length).toBeGreaterThanOrEqual(3)
  })

  it('redacts secret-like strings without truncating snapshot text', () => {
    const longBody = `BEGIN ${'合'.repeat(12_000)} Bearer abcdef123456 END`
    const detail = buildProjectImportDetail({
      ...record(),
      snapshot: {
        ...record().snapshot,
        text: { ...source.text, body: longBody },
      },
    }, () => 'present')
    const redacted = redactImportStrings(detail)
    expect(redacted.snapshot.text.body.length).toBeGreaterThan(10_000)
    expect(redacted.snapshot.text.body).not.toContain('Bearer abcdef123456')
    expect(redacted.snapshot.text.body).toContain('BEGIN')
    expect(redacted.snapshot.text.body).toContain('END')
  })
})
