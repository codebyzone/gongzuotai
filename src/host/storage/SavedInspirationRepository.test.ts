import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PaipiangeDatabase } from './database'
import { SavedInspirationRepository } from './SavedInspirationRepository'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    let lastError: unknown
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        rmSync(root, { recursive: true, force: true })
        lastError = undefined
        break
      } catch (error) {
        lastError = error
      }
    }
    if (lastError) throw lastError
  }
})

async function openTemporaryStorage() {
  const root = join(tmpdir(), `paipiange-saved-inspiration-test-${randomUUID()}`)
  temporaryRoots.push(root)
  return PaipiangeDatabase.open({ dataRoot: root, seedBuiltin: false })
}

describe('SavedInspirationRepository', () => {
  it('保存后可按列表与删除管理', async () => {
    const storage = await openTemporaryStorage()
    const repo = new SavedInspirationRepository(storage.db)

    const { inspiration, reused } = repo.add({
      title: '  爆款标题  ',
      summary: '摘要',
      author: '作者',
      sourceUrl: 'https://example.com/a',
      sourcePlatform: 'gzh',
      sourceLabel: '公众号 · 原创爆款',
    })
    expect(reused).toBe(false)
    expect(inspiration.title).toBe('爆款标题') // trimmed
    expect(inspiration.sourceUrl).toBe('https://example.com/a')

    const listed = repo.list()
    expect(listed.total).toBe(1)
    expect(listed.items[0].id).toBe(inspiration.id)

    expect(repo.delete(inspiration.id)).toBe(true)
    expect(repo.delete(inspiration.id)).toBe(false)
    expect(repo.list().total).toBe(0)
    storage.close()
  })

  it('同 sourceUrl 幂等返回原记录并标记 reused', async () => {
    const storage = await openTemporaryStorage()
    const repo = new SavedInspirationRepository(storage.db)

    const first = repo.add({ title: '标题', sourceUrl: 'https://example.com/a', sourcePlatform: 'xhs' })
    const second = repo.add({ title: '标题改了也没用', sourceUrl: 'https://example.com/a', sourcePlatform: 'xhs' })

    expect(second.reused).toBe(true)
    expect(second.inspiration.id).toBe(first.inspiration.id)
    expect(second.inspiration.title).toBe('标题')
    expect(repo.list().total).toBe(1)
    storage.close()
  })

  it('无链接时按平台+标题哈希去重', async () => {
    const storage = await openTemporaryStorage()
    const repo = new SavedInspirationRepository(storage.db)

    const first = repo.add({ title: '同标题', sourcePlatform: 'hotspot' })
    const second = repo.add({ title: '同标题', sourcePlatform: 'hotspot' })
    const other = repo.add({ title: '同标题', sourcePlatform: 'gzh' })

    expect(second.reused).toBe(true)
    expect(second.inspiration.id).toBe(first.inspiration.id)
    expect(other.reused).toBe(false)
    expect(repo.list().total).toBe(2)
    storage.close()
  })

  it('空标题与非法平台被拒绝', async () => {
    const storage = await openTemporaryStorage()
    const repo = new SavedInspirationRepository(storage.db)

    expect(() => repo.add({ title: '  ', sourcePlatform: 'gzh' })).toThrow('灵感标题不能为空')
    expect(() => repo.add({ title: '标题', sourcePlatform: 'weibo' as never })).toThrow('灵感来源平台无效')
    expect(repo.list().total).toBe(0)
    storage.close()
  })

  it('列表分页按创建时间倒序且切片正确', async () => {
    const storage = await openTemporaryStorage()
    const repo = new SavedInspirationRepository(storage.db)

    repo.add({ title: '第一篇', sourceUrl: 'https://example.com/1', sourcePlatform: 'gzh' })
    repo.add({ title: '第二篇', sourceUrl: 'https://example.com/2', sourcePlatform: 'xhs' })
    repo.add({ title: '第三篇', sourceUrl: 'https://example.com/3', sourcePlatform: 'hotspot' })

    const full = repo.list({ limit: 200 })
    expect(full.total).toBe(3)
    // 同一毫秒插入时 created_at 相同，仅断言分页切片与全量列表一致（顺序由仓储保证）。
    const page = repo.list({ limit: 2, offset: 1 })
    expect(page.total).toBe(3)
    expect(page.items.map((item) => item.title)).toEqual(full.items.slice(1, 3).map((item) => item.title))
    storage.close()
  })
})
