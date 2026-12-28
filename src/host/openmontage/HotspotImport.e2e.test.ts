import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type { HotQuery, RadarTopic } from '../../shared/hotspot/types'
import { apply } from '../index'
import { PaipiangeDatabase } from '../storage/database'
import { HotTopicRepository } from '../storage/HotTopicRepository'
import { SettingsRepository } from '../storage/SettingsRepository'
import { createSyntheticWorkspace } from './ProjectWorkspace.fixtures'

const roots: string[] = []
const servers: ReturnType<typeof createServer>[] = []
const cleanups: Array<() => void> = []
const originalFetch = globalThis.fetch

const ENGINE_COMMIT = 'f8caaff1a75e4ebd231748890d311dd7bed89e41'
// Relative to test run time so seeded cache stays within the 7-day retention window.
const FETCHED_AT = new Date(Date.now() - 60_000).toISOString()
const FETCHED_AT_MS = Date.parse(FETCHED_AT)
const AGGREGATE_QUERY: HotQuery = { kind: 'aggregate', range: 'today' }

afterEach(async () => {
  globalThis.fetch = originalFetch
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const DEMO_MANIFEST = `name: demo-pipeline
version: "1.0"
description: 合成测试流水线，仅用于热点导入测试 fixture
category: demo
stages:
  - name: script
    skill: pipelines/demo/script-director
    produces: [script]
    required_tools: [tts_selector, image_selector]
    optional_tools: [video_compose]
`

const DEMO_SCHEMA = JSON.stringify({
  $id: 'openmontage/pipelines/pipeline_manifest',
  type: 'object',
  required: ['name', 'version', 'stages'],
  properties: {
    name: { type: 'string' },
    version: { type: 'string' },
    stages: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          produces: { type: 'array', items: { type: 'string' } },
          required_tools: { type: 'array', items: { type: 'string' } },
          optional_tools: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
})

function writeDemoEngineRepo(dataRoot: string): void {
  const repoDir = join(dataRoot, 'paipiange', 'openmontage', 'engines', ENGINE_COMMIT, 'repo')
  mkdirSync(join(repoDir, 'pipeline_defs'), { recursive: true })
  mkdirSync(join(repoDir, 'schemas', 'pipelines'), { recursive: true })
  mkdirSync(join(repoDir, 'skills', 'pipelines', 'demo'), { recursive: true })
  writeFileSync(join(repoDir, 'pipeline_defs', 'demo-pipeline.yaml'), DEMO_MANIFEST, 'utf8')
  writeFileSync(join(repoDir, 'schemas', 'pipelines', 'pipeline_manifest.schema.json'), DEMO_SCHEMA, 'utf8')
  writeFileSync(join(repoDir, 'skills', 'pipelines', 'demo', 'script-director.md'), '# Demo Script Director\n\nSynthetic test skill.\n', 'utf8')
}

const cachedTopic: RadarTopic = {
  id: 'topic-cache',
  kind: 'aggregate',
  title: '虚构缓存热点：月光花园风筝节',
  platforms: ['weibo', 'douyin'],
  sources: [
    {
      id: 'source-1',
      provider: 'redfox',
      platform: 'weibo',
      title: '虚构来源一',
      url: 'https://example.com/news/1',
      rank: 3,
      rankKind: 'reported',
      heat: '120000',
      heatKind: 'reported',
      firstRankAt: FETCHED_AT,
      latestRankAt: FETCHED_AT,
    },
    {
      id: 'source-2',
      provider: 'redfox',
      platform: 'douyin',
      title: '无链接来源二',
      rankKind: 'reported',
      heatKind: 'reported',
    },
  ],
  order: 2,
  fetchedAt: FETCHED_AT,
}

const favoriteTopic: RadarTopic = {
  id: 'topic-favorite',
  kind: 'aggregate',
  title: '虚构收藏热点：暖棕金国风市集',
  platforms: ['weibo'],
  sources: [
    {
      id: 'fav-source-1',
      provider: 'redfox',
      platform: 'weibo',
      title: '虚构收藏来源一',
      url: 'https://example.com/news/favorite',
      rank: 1,
      rankKind: 'reported',
      heat: '98000',
      heatKind: 'reported',
    },
  ],
  order: 1,
  fetchedAt: FETCHED_AT,
}

const staleFavoriteCacheTopic: RadarTopic = {
  ...favoriteTopic,
  title: '缓存旧版：不应被优先使用的收藏热点',
}

const noSourceTopic: RadarTopic = {
  id: 'topic-nosource',
  kind: 'aggregate',
  title: '虚构无来源热点：未经核实的传言',
  platforms: ['weibo'],
  sources: [],
  order: 5,
  fetchedAt: FETCHED_AT,
}

async function seedHotspotCache(dataRoot: string): Promise<void> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const repo = new HotTopicRepository(storage.db)
    const settings = new SettingsRepository(storage.db)
    settings.setRedFoxConfig({ enabled: true, apiKey: 'synthetic-redfox-key-for-e2e', dailyLimit: 20 })
    repo.upsertCache({
      key: 'redfox:v1:aggregate:today',
      query: AGGREGATE_QUERY,
      items: [cachedTopic, staleFavoriteCacheTopic, noSourceTopic],
      fetchedAt: FETCHED_AT_MS,
      expiresAt: FETCHED_AT_MS + 3_600_000,
    })
    repo.insertFavoriteIfAbsent('topic-favorite', favoriteTopic, FETCHED_AT_MS)
    repo.updateFavorite('topic-favorite', { note: '虚构收藏备注' }, FETCHED_AT_MS)
  } finally {
    storage.close()
  }
}

interface SourceStateSnapshot {
  cacheItems: unknown
  favorite: unknown
  usageCount: number
}

async function readSourceState(dataRoot: string): Promise<SourceStateSnapshot> {
  const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
  try {
    const cache = storage.db.prepare('SELECT items_json FROM hotspot_cache WHERE cache_key = ?').get('redfox:v1:aggregate:today') as { items_json: string } | undefined
    const favorite = storage.db.prepare('SELECT topic_id, topic_json, status, note, gzh_project_id, created_at, updated_at FROM hotspot_favorites WHERE topic_id = ?').get('topic-favorite')
    const usage = storage.db.prepare('SELECT COUNT(*) AS count FROM hotspot_usage').get() as { count: number }
    return {
      cacheItems: cache ? JSON.parse(cache.items_json) : null,
      favorite,
      usageCount: usage.count,
    }
  } finally {
    storage.close()
  }
}

interface RouteHandler {
  (req: IncomingMessage, res: ServerResponse): void | Promise<void>
}

function createHarness() {
  let pluginCleanup: (() => void) | null = null
  const routes = new Map<string, RouteHandler>()
  const context = {
    webServer: {
      register: ({ path, handler }: { path: string; handler: RouteHandler }) => {
        routes.set(path, handler)
        return () => { routes.delete(path) }
      },
    },
    connection: {
      requestRejection(request: IncomingMessage) {
        return request.headers['x-harness-auth'] === 'ok' ? undefined : { reason: 'untrusted' }
      },
    },
    llm: {
      listProviders: () => [{ provider: 'harness-test' }],
      listModels: async () => [{ id: 'test-model' }],
      prepareCall: async () => ({ stream: async function* () { yield { type: 'finish', reason: 'stop' } } }),
    },
    effect(setup: () => (() => void)) {
      pluginCleanup = setup()
    },
  } as unknown as Context
  return {
    context,
    routes,
    cleanup: () => {
      pluginCleanup?.()
      pluginCleanup = null
    },
  }
}

async function startHarnessServer(routes: Map<string, RouteHandler>): Promise<string> {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const handler = routes.get(path)
    if (!handler) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    await handler(req, res)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function api<T>(base: string, path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const response = await fetch(`${base}/api/paipiange${path}`, {
    ...init,
    headers: { 'x-harness-auth': 'ok', 'Content-Type': 'application/json', ...init.headers },
  })
  return { status: response.status, data: await response.json() as T }
}

const syntheticProbe = {
  async probe() {
    return {
      source: 'provided' as const,
      generatedAt: '2026-12-16T00:00:00.000Z',
      engineReady: true,
      renderReady: true,
      agent: { available: true, reason: null },
      renderers: { ffmpeg: true, remotion: false, hyperframes: true },
      tools: {},
      capabilitySummary: [],
      runtimeWarnings: [],
      issues: [],
    }
  },
}

interface HotspotExtractionResponse {
  version: string
  topicId: string
  topicTitle: string
  topicKind: string
  order: number
  platforms: string[]
  fetchedAt: string
  snapshotOrigin: 'cache' | 'favorite'
  favoriteStatus: string | null
  sources: Array<{
    sourceId: string
    platform: string
    platformLabel: string
    title: string
    url: string | null
    rank: number | null
    rankKind: string
    heat: string | null
    heatKind: string
    linkState: string
    verification: string
    notes: string[]
  }>
  sourceState: string
  facts: Array<{ factId: string; statement: string; status: string; basis: string; sourceIds: string[]; note: string }>
  factSummary: { total: number; snapshotRecord: number; needsReview: number; unverified: number }
  narration: { title: string; segments: Array<{ id: string; order: number; kind: string; title: string; text: string; estimatedDurationSec: number }> }
  storyboard: { aspectRatio: string; shots: Array<{ id: string; order: number; kind: string; title: string; visualBrief: string; narrationSegmentIds: string[]; estimatedDurationSec: number }> }
  warnings: string[]
  estimatedDurationSec: number
  requiresApproval: boolean
  paidCalls: boolean
  remoteRefreshUsed: boolean
}

interface HotspotImportResponse {
  duplicate: boolean
  paidCalls: boolean
  remoteRefreshUsed: boolean
  project: {
    id: string
    title: string
    status: string
    revision: number
    sourceType?: string
    sourceId?: string
    sourceRevision?: number
    settings: {
      topic?: string
      language?: string
      durationSec?: number
      aspectRatio?: string
      fps?: number
      budget?: { currency?: string; capMinor?: number; requirePaidApproval?: boolean }
      researchSources?: unknown[]
    }
  }
  snapshot: {
    stages: unknown[]
    artifacts: unknown[]
    costs: unknown[]
    runs: unknown[]
    approvals: unknown[]
    activeRun: unknown
  }
  import: {
    projectId: string
    snapshotId: string
    sourceType: string
    sourceId: string
    sourceRevision: number
    snapshotHash: string
    importVersion: number
    retentionPolicy: string
    sourceStatus: string
    sourceReferenceState: string
    snapshotRetained: boolean
    assetCount: number
    missingAssetCount: number
    warnings: string[]
  }
  extraction: HotspotExtractionResponse
}

interface HotspotImportDetailResponse {
  projectId: string
  importVersion: number
  retentionPolicy: string
  paidCalls: boolean
  remoteRefreshUsed: boolean
  sourceReference: {
    state: string
    sourceType: string
    sourceId: string
    sourceRevision: number
    snapshotRetained: boolean
    missingAssetRefs: string[]
    warnings: string[]
  }
  snapshot: {
    id: string
    title: string
    text: { title: string; summary: string; body: string; language: string | null }
    license: { licenseStatus: string; license: string | null; attribution: string | null; usageNotes: string | null }
    assets: unknown[]
    sourceStatus: string
  }
  extraction: HotspotExtractionResponse
  approval: { approvedAt: string | null; approvalNote: string | null }
}

interface HotspotApproveResponse {
  duplicate: boolean
  projectId: string
  approval: { approvedAt: string | null; approvalNote: string | null }
  alreadyApproved: boolean
  paidCalls: boolean
  remoteRefreshUsed: boolean
}

describe('OpenMontage hotspot video import (T43)', () => {
  it('imports cached and favorited hotspots with zero RedFox calls, real source/fact review, approval gate and immutable snapshots', async () => {
    const dataRoot = join(tmpdir(), `paipiange-om-hotspot-import-${randomUUID()}`)
    roots.push(dataRoot)
    writeDemoEngineRepo(dataRoot)
    await seedHotspotCache(dataRoot)
    const before = await readSourceState(dataRoot)

    const externalCalls: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (/redfox\.hk/i.test(url)) {
        externalCalls.push(url)
        throw new Error(`unexpected RedFox request during hotspot import: ${url}`)
      }
      return originalFetch(input, init)
    }) as typeof fetch

    const harness = createHarness()
    cleanups.push(harness.cleanup)
    await apply(harness.context, {
      dataRoot,
      openmontageWorkspace: createSyntheticWorkspace(dataRoot).workspace,
      openmontageCapabilityProbe: syntheticProbe,
    })
    const base = await startHarnessServer(harness.routes)

    const importBody = {
      clientRequestId: 'hotspot-import-e2e-cache',
      topicId: 'topic-cache',
      pipeline: 'demo-pipeline',
      retentionPolicy: 'retain_snapshot',
    }
    const first = await api<HotspotImportResponse>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(first.status).toBe(201)
    expect(first.data.duplicate).toBe(false)
    expect(first.data.paidCalls).toBe(false)
    expect(first.data.remoteRefreshUsed).toBe(false)
    expect(first.data.project).toMatchObject({
      title: '虚构缓存热点：月光花园风筝节',
      status: 'draft',
      revision: 1,
      sourceType: 'hotspot',
      sourceId: 'topic-cache',
      sourceRevision: 1,
      settings: {
        topic: '虚构缓存热点：月光花园风筝节',
        language: 'zh-CN',
        aspectRatio: '9:16',
        fps: 30,
        budget: { currency: 'CNY', capMinor: 10000, requirePaidApproval: true },
      },
    })
    expect(first.data.project.settings.durationSec).toBeGreaterThanOrEqual(15)
    expect(first.data.project.settings.researchSources).toHaveLength(1)
    expect(first.data.snapshot).toMatchObject({
      stages: [],
      artifacts: [],
      costs: [],
      runs: [],
      approvals: [],
      activeRun: null,
    })
    expect(first.data.import).toMatchObject({
      sourceType: 'hotspot',
      sourceId: 'topic-cache',
      sourceRevision: 1,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      sourceStatus: 'available',
      sourceReferenceState: 'available',
      snapshotRetained: true,
      assetCount: 0,
      missingAssetCount: 0,
    })
    expect(first.data.import.snapshotHash).toMatch(/^[a-f0-9]{64}$/)

    const extraction = first.data.extraction
    expect(extraction).toMatchObject({
      version: '1.0',
      topicId: 'topic-cache',
      topicTitle: '虚构缓存热点：月光花园风筝节',
      topicKind: 'aggregate',
      order: 2,
      platforms: ['weibo', 'douyin'],
      fetchedAt: FETCHED_AT,
      snapshotOrigin: 'cache',
      favoriteStatus: null,
      sourceState: 'sources_available',
      requiresApproval: true,
      paidCalls: false,
      remoteRefreshUsed: false,
    })
    expect(extraction.sources).toHaveLength(2)
    expect(extraction.sources[0]).toMatchObject({
      sourceId: 'source-1',
      platform: 'weibo',
      platformLabel: '微博',
      title: '虚构来源一',
      url: 'https://example.com/news/1',
      rank: 3,
      heat: '120000',
      linkState: 'link_available',
      verification: 'needs_review',
    })
    expect(extraction.sources[0].notes.join('\n')).toContain('需人工打开')
    expect(extraction.sources[1]).toMatchObject({
      sourceId: 'source-2',
      platform: 'douyin',
      platformLabel: '抖音',
      title: '无链接来源二',
      url: null,
      linkState: 'link_missing',
      verification: 'unverified',
    })
    expect(extraction.sources[1].notes.join('\n')).toContain('待核实')
    expect(extraction.facts.map((fact) => fact.status)).toContain('snapshot_record')
    expect(extraction.facts.map((fact) => fact.status)).toContain('needs_review')
    expect(extraction.factSummary).toMatchObject({
      total: extraction.facts.length,
      snapshotRecord: extraction.facts.filter((fact) => fact.status === 'snapshot_record').length,
      needsReview: extraction.facts.filter((fact) => fact.status === 'needs_review').length,
      unverified: extraction.facts.filter((fact) => fact.status === 'unverified').length,
    })
    expect(extraction.narration.segments.map((segment) => segment.kind)).toEqual(['hook', 'ranking', 'evidence', 'confirmation'])
    expect(extraction.storyboard.aspectRatio).toBe('9:16')
    expect(extraction.storyboard.shots).toHaveLength(4)
    expect(extraction.warnings.join('\n')).toContain('零付费')
    expect(extraction.warnings.join('\n')).toContain('不等同于已核实事实')
    expect(extraction.estimatedDurationSec).toBeGreaterThan(0)

    const projectId = first.data.project.id
    const snapshotHash = first.data.import.snapshotHash

    const detail = await api<HotspotImportDetailResponse>(base, `.openmontage.hotspot.import?id=${projectId}`)
    expect(detail.status).toBe(200)
    expect(detail.data).toMatchObject({
      projectId,
      importVersion: 1,
      retentionPolicy: 'retain_snapshot',
      paidCalls: false,
      remoteRefreshUsed: false,
      approval: { approvedAt: null, approvalNote: null },
    })
    expect(detail.data.sourceReference).toMatchObject({
      state: 'available',
      sourceType: 'hotspot',
      sourceId: 'topic-cache',
      sourceRevision: 1,
      snapshotRetained: true,
      missingAssetRefs: [],
    })
    expect(detail.data.snapshot).toMatchObject({
      title: '虚构缓存热点：月光花园风筝节',
      sourceStatus: 'available',
      license: { licenseStatus: 'not_declared', license: null, attribution: null },
      assets: [],
    })
    expect(detail.data.snapshot.text.title).toBe('虚构缓存热点：月光花园风筝节')
    expect(detail.data.snapshot.text.body).toContain('请先人工核对全部来源链接与事实表述')
    expect(detail.data.extraction.topicId).toBe('topic-cache')

    const replay = await api<HotspotImportResponse>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify(importBody),
    })
    expect(replay.status).toBe(201)
    expect(replay.data.duplicate).toBe(true)
    expect(replay.data.project.id).toBe(projectId)
    expect(replay.data.import.importVersion).toBe(1)

    const conflictingKey = await api<{ code: string }>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, title: '同 key 不同载荷' }),
    })
    expect(conflictingKey.status).toBe(409)
    expect(conflictingKey.data.code).toBe('IDEMPOTENCY_CONFLICT')

    const duplicateVersion = await api<{ code: string; details?: { existingProjectId?: string; existingImportVersion?: number } }>(
      base,
      '.openmontage.hotspot.import',
      {
        method: 'POST',
        body: JSON.stringify({ ...importBody, clientRequestId: 'hotspot-import-e2e-duplicate' }),
      },
    )
    expect(duplicateVersion.status).toBe(409)
    expect(duplicateVersion.data.code).toBe('IMPORT_VERSION_EXISTS')
    expect(duplicateVersion.data.details).toMatchObject({
      existingProjectId: projectId,
      existingImportVersion: 1,
    })

    const explicitVersion = await api<HotspotImportResponse>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify({ ...importBody, clientRequestId: 'hotspot-import-e2e-new-version', newVersion: true }),
    })
    expect(explicitVersion.status).toBe(201)
    expect(explicitVersion.data.duplicate).toBe(false)
    expect(explicitVersion.data.project.id).not.toBe(projectId)
    expect(explicitVersion.data.import).toMatchObject({
      sourceType: 'hotspot',
      sourceId: 'topic-cache',
      sourceRevision: 1,
      importVersion: 2,
      snapshotHash,
    })

    const missing = await api<{ code: string; error: string; details?: { topicId?: string; remoteRefreshUsed?: boolean; paidCalls?: boolean } }>(
      base,
      '.openmontage.hotspot.import',
      {
        method: 'POST',
        body: JSON.stringify({ ...importBody, clientRequestId: 'hotspot-import-e2e-missing', topicId: 'missing-topic' }),
      },
    )
    expect(missing.status).toBe(404)
    expect(missing.data.code).toBe('HOTSPOT_TOPIC_NOT_FOUND')
    expect(missing.data.error).toContain('不会自动刷新')
    expect(missing.data.details).toMatchObject({ topicId: 'missing-topic', remoteRefreshUsed: false, paidCalls: false })

    const invalidCases: Array<[Record<string, unknown>, string]> = [
      [{ ...importBody, clientRequestId: 'hotspot-import-e2e-no-topic', topicId: undefined }, 'topicId'],
      [{ ...importBody, clientRequestId: 'hotspot-import-e2e-secret', apiKey: 'should-not-pass' }, ''],
      [{ ...importBody, clientRequestId: 'hotspot-import-e2e-pipeline', pipeline: 'missing-pipeline' }, '流水线'],
      [{ ...importBody, clientRequestId: 'hotspot-import-e2e-new-version-type', newVersion: 'yes' }, 'newVersion'],
      [{ ...importBody, clientRequestId: 'hotspot-import-e2e-unknown', extraField: true }, ''],
    ]
    for (const [body, message] of invalidCases) {
      const rejected = await api<{ code: string; error: string }>(base, '.openmontage.hotspot.import', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      expect(rejected.status, JSON.stringify(body)).toBe(422)
      expect(rejected.data.code, JSON.stringify(body)).toBe('VALIDATION_ERROR')
      if (message) expect(rejected.data.error, JSON.stringify(body)).toContain(message)
    }

    const favoriteImport = await api<HotspotImportResponse>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'hotspot-import-e2e-favorite',
        topicId: 'topic-favorite',
        pipeline: 'demo-pipeline',
        retentionPolicy: 'retain_snapshot',
      }),
    })
    expect(favoriteImport.status).toBe(201)
    expect(favoriteImport.data.paidCalls).toBe(false)
    expect(favoriteImport.data.remoteRefreshUsed).toBe(false)
    expect(favoriteImport.data.project).toMatchObject({
      title: '虚构收藏热点：暖棕金国风市集',
      sourceType: 'hotspot',
      sourceId: 'topic-favorite',
      sourceRevision: 1,
    })
    expect(favoriteImport.data.extraction).toMatchObject({
      topicId: 'topic-favorite',
      snapshotOrigin: 'favorite',
      favoriteStatus: 'saved',
      sourceState: 'sources_available',
    })
    expect(favoriteImport.data.extraction.sources).toHaveLength(1)
    expect(favoriteImport.data.extraction.sources[0]).toMatchObject({
      sourceId: 'fav-source-1',
      title: '虚构收藏来源一',
      url: 'https://example.com/news/favorite',
      linkState: 'link_available',
      verification: 'needs_review',
    })
    expect(favoriteImport.data.extraction.warnings.join('\n')).toContain('已优先使用本地收藏快照')
    expect(favoriteImport.data.project.settings.researchSources).toHaveLength(1)

    const noSourceImport = await api<HotspotImportResponse>(base, '.openmontage.hotspot.import', {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'hotspot-import-e2e-nosource',
        topicId: 'topic-nosource',
        pipeline: 'demo-pipeline',
        retentionPolicy: 'retain_snapshot',
      }),
    })
    expect(noSourceImport.status).toBe(201)
    expect(noSourceImport.data.paidCalls).toBe(false)
    expect(noSourceImport.data.remoteRefreshUsed).toBe(false)
    expect(noSourceImport.data.import.snapshotRetained).toBe(true)
    expect(noSourceImport.data.extraction).toMatchObject({
      topicId: 'topic-nosource',
      sourceState: 'needs_verification',
      sources: [],
      paidCalls: false,
      remoteRefreshUsed: false,
    })
    expect(noSourceImport.data.project.settings.durationSec).toBeGreaterThanOrEqual(15)
    expect(noSourceImport.data.extraction.facts.every((fact) => fact.status !== 'needs_review')).toBe(true)
    expect(noSourceImport.data.extraction.factSummary.unverified).toBeGreaterThanOrEqual(1)
    expect(noSourceImport.data.extraction.warnings).toContain('该热点快照没有任何来源，来源与事实均标记为“待核实”，请在生成前补充并人工核对。')

    const blockedResearch = await api<{ code: string; error: string; details?: Record<string, unknown> }>(
      base,
      `.openmontage.project.research?id=${projectId}`,
      { method: 'POST', body: JSON.stringify({ clientRequestId: 'hotspot-gate-research' }) },
    )
    expect(blockedResearch.status).toBe(409)
    expect(blockedResearch.data.code).toBe('HOTSPOT_APPROVAL_REQUIRED')
    expect(blockedResearch.data.error).toContain('生成前批准')
    expect(blockedResearch.data.details).toMatchObject({
      projectId,
      topicId: 'topic-cache',
      sourceState: 'sources_available',
      paidCalls: false,
      remoteRefreshUsed: false,
    })

    const blockedRun = await api<{ code: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-gate-run', expectedRevision: 1 }),
    })
    expect(blockedRun.status).toBe(409)
    expect(blockedRun.data.code).toBe('HOTSPOT_APPROVAL_REQUIRED')

    const blockedProposal = await api<{ code: string }>(base, `.openmontage.project.proposal?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-gate-proposal' }),
    })
    expect(blockedProposal.status).toBe(409)
    expect(blockedProposal.data.code).toBe('HOTSPOT_APPROVAL_REQUIRED')

    const blockedApprove = await api<{ code: string }>(base, `.openmontage.project.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'hotspot-gate-approve',
        expectedRevision: 1,
        stageKey: 'proposal',
        stageRevision: 1,
        comment: '尝试审批',
      }),
    })
    expect(blockedApprove.status).toBe(409)
    expect(blockedApprove.data.code).toBe('HOTSPOT_APPROVAL_REQUIRED')

    const invalidApprove = await api<{ code: string; error: string }>(base, `.openmontage.hotspot.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-approve-e2e-invalid', confirm: false }),
    })
    expect(invalidApprove.status).toBe(422)
    expect(invalidApprove.data.code).toBe('HOTSPOT_APPROVAL_INVALID')
    expect(invalidApprove.data.error).toContain('confirm 必须为 true')

    const missingConfirm = await api<{ code: string }>(base, `.openmontage.hotspot.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-approve-e2e-missing-confirm' }),
    })
    expect(missingConfirm.status).toBe(422)
    expect(missingConfirm.data.code).toBe('HOTSPOT_APPROVAL_INVALID')

    const regular = await api<{ project: { id: string } }>(base, '.openmontage.projects', {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'regular-project-for-hotspot-check', title: '普通草稿', pipeline: 'demo-pipeline' }),
    })
    expect(regular.status).toBe(201)
    const nonHotspotDetail = await api<{ code: string }>(base, `.openmontage.hotspot.import?id=${regular.data.project.id}`)
    expect(nonHotspotDetail.status).toBe(404)
    expect(nonHotspotDetail.data.code).toBe('HOTSPOT_IMPORT_NOT_FOUND')
    const nonHotspotApprove = await api<{ code: string }>(base, `.openmontage.hotspot.approve?id=${regular.data.project.id}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-approve-e2e-regular', confirm: true }),
    })
    expect(nonHotspotApprove.status).toBe(404)
    expect(nonHotspotApprove.data.code).toBe('HOTSPOT_IMPORT_NOT_FOUND')

    const approveBody = {
      clientRequestId: 'hotspot-approve-e2e-first',
      confirm: true,
      note: '已打开原始链接核对标题与榜单数字',
    }
    const approved = await api<HotspotApproveResponse>(base, `.openmontage.hotspot.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(approveBody),
    })
    expect(approved.status).toBe(200)
    expect(approved.data.duplicate).toBe(false)
    expect(approved.data.projectId).toBe(projectId)
    expect(approved.data.alreadyApproved).toBe(false)
    expect(approved.data.approval.approvedAt).toBeTruthy()
    expect(approved.data.approval.approvalNote).toBe('已打开原始链接核对标题与榜单数字')
    expect(approved.data.paidCalls).toBe(false)
    expect(approved.data.remoteRefreshUsed).toBe(false)

    const approveReplay = await api<HotspotApproveResponse>(base, `.openmontage.hotspot.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify(approveBody),
    })
    expect(approveReplay.status).toBe(200)
    expect(approveReplay.data.duplicate).toBe(true)
    expect(approveReplay.data.approval.approvedAt).toBe(approved.data.approval.approvedAt)

    const approveAgain = await api<HotspotApproveResponse>(base, `.openmontage.hotspot.approve?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({
        clientRequestId: 'hotspot-approve-e2e-second',
        confirm: true,
        note: '重复批准不应覆盖原备注',
      }),
    })
    expect(approveAgain.status).toBe(200)
    expect(approveAgain.data.alreadyApproved).toBe(true)
    expect(approveAgain.data.approval).toEqual(approved.data.approval)

    const approvedDetail = await api<HotspotImportDetailResponse>(base, `.openmontage.hotspot.import?id=${projectId}`)
    expect(approvedDetail.status).toBe(200)
    expect(approvedDetail.data.approval).toEqual(approved.data.approval)
    expect(approvedDetail.data.extraction.topicId).toBe('topic-cache')

    const afterGateRun = await api<{ code: string }>(base, `.openmontage.project.run?id=${projectId}`, {
      method: 'POST',
      body: JSON.stringify({ clientRequestId: 'hotspot-run-after-approve', expectedRevision: 999 }),
    })
    expect(afterGateRun.status).toBe(409)
    expect(afterGateRun.data.code).toBe('REVISION_CONFLICT')

    const after = await readSourceState(dataRoot)
    expect(after).toEqual(before)
    expect(after.usageCount).toBe(0)
    expect(externalCalls).toEqual([])

    const projectCheck = await api<{ project: { status: string; revision: number }; stages: unknown[]; artifacts: unknown[]; costs: unknown[]; runs: unknown[]; approvals: unknown[]; activeRun: unknown }>(
      base,
      `.openmontage.project?id=${projectId}`,
    )
    expect(projectCheck.status).toBe(200)
    expect(projectCheck.data.project).toMatchObject({ status: 'draft', revision: 1 })
    expect(projectCheck.data).toMatchObject({
      stages: [],
      artifacts: [],
      costs: [],
      runs: [],
      approvals: [],
      activeRun: null,
    })

    const storage = await PaipiangeDatabase.open({ dataRoot, seedBuiltin: false })
    try {
      const row = storage.db.prepare('SELECT source_topic_id, source_revision, source_origin, approved_at, approval_note FROM video_project_hotspot_imports WHERE project_id = ?').get(projectId) as {
        source_topic_id: string
        source_revision: number
        source_origin: string
        approved_at: string | null
        approval_note: string | null
      }
      expect(row).toMatchObject({
        source_topic_id: 'topic-cache',
        source_revision: 1,
        source_origin: 'cache',
        approved_at: approved.data.approval.approvedAt,
        approval_note: '已打开原始链接核对标题与榜单数字',
      })
      const createdEvents = storage.db.prepare("SELECT payload_json FROM video_project_events WHERE project_id = ? AND event_type = 'project.created'").all(projectId) as Array<{ payload_json: string }>
      expect(createdEvents).toHaveLength(1)
      const createdPayload = JSON.parse(createdEvents[0].payload_json) as { import?: Record<string, unknown>; hotspotExtraction?: Record<string, unknown> }
      expect(createdPayload.import).toMatchObject({
        sourceType: 'hotspot',
        sourceId: 'topic-cache',
        sourceRevision: 1,
        snapshotHash,
        importVersion: 1,
        paidCalls: false,
        remoteRefreshUsed: false,
      })
      expect(createdPayload.hotspotExtraction).toMatchObject({
        sourceTopicId: 'topic-cache',
        snapshotOrigin: 'cache',
        sourceCount: 2,
        factCount: extraction.facts.length,
        sourceState: 'sources_available',
        requiresApproval: true,
      })
      const approvedEvents = storage.db.prepare("SELECT payload_json FROM video_project_events WHERE project_id = ? AND event_type = 'hotspot.import.approved'").all(projectId) as Array<{ payload_json: string }>
      expect(approvedEvents).toHaveLength(1)
      expect(JSON.parse(approvedEvents[0].payload_json)).toMatchObject({
        topicId: 'topic-cache',
        approvedAt: approved.data.approval.approvedAt,
        approvalNote: '已打开原始链接核对标题与榜单数字',
        sourceState: 'sources_available',
        paidCalls: false,
        remoteRefreshUsed: false,
      })
      const tables = storage.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'video_project_hotspot_imports'").all()
      expect(tables).toHaveLength(1)
      expect(storage.db.pragma('foreign_key_check')).toEqual([])
    } finally {
      storage.close()
    }

    expect(externalCalls).toEqual([])
  }, 60_000)
})
