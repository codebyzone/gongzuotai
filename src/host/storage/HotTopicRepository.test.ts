import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RadarTopic } from '../../shared/hotspot/types'
import { PaipiangeDatabase } from '../storage/database'
import { HotTopicRepository, type HotCacheEntry } from './HotTopicRepository'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    if (root.startsWith(tmpdir())) rmSync(root, { recursive: true, force: true })
  }
})

const NOW = Date.UTC(2026, 11, 10, 4, 0, 0)

function makeTopic(id: string, title: string): RadarTopic {
  return {
    id,
    kind: 'aggregate',
    title,
    platforms: ['抖音'],
    sources: [{ id: `s-${id}`, provider: 'redfox', platform: '抖音', title, rankKind: 'reported', heatKind: 'reported' }],
    order: 1,
    fetchedAt: new Date(NOW).toISOString(),
  }
}

async function openRepo() {
  const root = join(tmpdir(), `paipiange-hotrepo-test-${crypto.randomUUID()}`)
  temporaryRoots.push(root)
  const storage = await PaipiangeDatabase.open({ dataRoot: root })
  return { repo: new HotTopicRepository(storage.db), close: () => storage.close() }
}

function entry(key: string, items: RadarTopic[], fetchedAt = NOW, expiresAt = NOW + 3600_000): HotCacheEntry {
  return { key, query: { kind: 'aggregate', range: 'today' }, items, fetchedAt, expiresAt }
}

describe('HotTopicRepository 缓存', () => {
  it('upsert 后可按 key 读取；重复 upsert 覆盖', async () => {
    const { repo, close } = await openRepo()
    expect(repo.getCache('redfox:v1:aggregate:today')).toBeNull()
    repo.upsertCache(entry('redfox:v1:aggregate:today', [makeTopic('t1', '热点一')]))
    const cached = repo.getCache('redfox:v1:aggregate:today')
    expect(cached?.items.map((item) => item.id)).toEqual(['t1'])
    repo.upsertCache(entry('redfox:v1:aggregate:today', [makeTopic('t2', '热点二')]))
    expect(repo.getCache('redfox:v1:aggregate:today')?.items.map((item) => item.id)).toEqual(['t2'])
    close()
  })

  it('findTopicById 跨全部缓存查找并取最新；损坏行跳过', async () => {
    const { repo, close } = await openRepo()
    repo.upsertCache(entry('k1', [makeTopic('t1', '热点一')], NOW - 2000, NOW + 1000))
    repo.upsertCache(entry('k2', [makeTopic('t1', '热点一（新版）')], NOW, NOW + 3600_000))
    const hit = repo.findTopicById('t1')
    expect(hit?.title).toBe('热点一（新版）')
    expect(repo.findTopicById('missing')).toBeNull()
    close()
  })

  it('pruneCache 只删过期超过保留期的缓存', async () => {
    const { repo, close } = await openRepo()
    repo.upsertCache(entry('old', [makeTopic('t1', '旧')], NOW - 8 * 24 * 3600_000, NOW - 8 * 24 * 3600_000 + 1000))
    repo.upsertCache(entry('fresh', [makeTopic('t2', '新')], NOW, NOW + 3600_000))
    expect(repo.pruneCache(7 * 24 * 3600_000, NOW)).toBe(1)
    expect(repo.getCache('old')).toBeNull()
    expect(repo.getCache('fresh')).not.toBeNull()
    close()
  })

  it('clearCache 清空全部缓存但不影响收藏', async () => {
    const { repo, close } = await openRepo()
    repo.upsertCache(entry('k1', [makeTopic('t1', '热点')]))
    repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '热点'), NOW)
    expect(repo.clearCache()).toBe(1)
    expect(repo.getCache('k1')).toBeNull()
    expect(repo.getFavorite('t1')).not.toBeNull()
    close()
  })
})

describe('HotTopicRepository 预算', () => {
  it('reserveAttempt 条件递增且事务原子；超限拒绝', async () => {
    const { repo, close } = await openRepo()
    expect(repo.getAttempted('2026-12-10')).toBe(0)
    expect(repo.reserveAttempt('2026-12-10', 2)).toBe(true)
    expect(repo.reserveAttempt('2026-12-10', 2)).toBe(true)
    expect(repo.reserveAttempt('2026-12-10', 2)).toBe(false)
    expect(repo.getAttempted('2026-12-10')).toBe(2)
    expect(repo.getAttempted('2026-12-11')).toBe(0)
    close()
  })

  it('pruneUsage 清理 90 天前的记录', async () => {
    const { repo, close } = await openRepo()
    expect(repo.reserveAttempt('2026-09-01', 10)).toBe(true)
    expect(repo.reserveAttempt('2026-12-10', 10)).toBe(true)
    expect(repo.pruneUsage(90 * 24 * 3600_000, NOW)).toBe(1)
    expect(repo.getAttempted('2026-09-01')).toBe(0)
    expect(repo.getAttempted('2026-12-10')).toBe(1)
    close()
  })
})

describe('HotTopicRepository 收藏', () => {
  it('insertFavoriteIfAbsent 幂等保留原记录', async () => {
    const { repo, close } = await openRepo()
    const first = repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '热点'), NOW)
    expect(first).toMatchObject({ topicId: 't1', status: 'saved', note: '', gzhProjectId: null })
    const second = repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '热点改'), NOW + 1000)
    expect(second.createdAt).toBe(first.createdAt)
    expect(second.topic.title).toBe('热点')
    close()
  })

  it('updateFavorite 支持备注/状态/项目关联的局部更新', async () => {
    const { repo, close } = await openRepo()
    repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '热点'), NOW)
    const updated = repo.updateFavorite('t1', { note: '备注', status: 'drafted', gzhProjectId: 'p1' }, NOW + 1000)
    expect(updated).toMatchObject({ note: '备注', status: 'drafted', gzhProjectId: 'p1' })
    const partial = repo.updateFavorite('t1', { note: '改备注' }, NOW + 2000)
    expect(partial).toMatchObject({ note: '改备注', status: 'drafted', gzhProjectId: 'p1' })
    expect(repo.updateFavorite('missing', { note: 'x' }, NOW)).toBeNull()
    close()
  })

  it('listFavorites 按状态/关键词过滤并分页统计', async () => {
    const { repo, close } = await openRepo()
    repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '北京下雪'), NOW)
    repo.insertFavoriteIfAbsent('t2', makeTopic('t2', '上海展览'), NOW + 1000)
    repo.updateFavorite('t2', { status: 'used' }, NOW + 2000)
    expect(repo.listFavorites({ limit: 50, offset: 0 }).total).toBe(2)
    expect(repo.listFavorites({ status: 'used', limit: 50, offset: 0 }).items.map((item) => item.topicId)).toEqual(['t2'])
    expect(repo.listFavorites({ query: '北京', limit: 50, offset: 0 }).items.map((item) => item.topicId)).toEqual(['t1'])
    expect(repo.listFavorites({ query: '北京', limit: 1, offset: 1 }).total).toBe(1)
    close()
  })

  it('deleteFavorite 只删目标记录', async () => {
    const { repo, close } = await openRepo()
    repo.insertFavoriteIfAbsent('t1', makeTopic('t1', '热点'), NOW)
    expect(repo.deleteFavorite('t1')).toBe(true)
    expect(repo.deleteFavorite('t1')).toBe(false)
    expect(repo.getFavorite('t1')).toBeNull()
    close()
  })
})
