import { describe, expect, it } from 'vitest'
import museData from './datasets/muse-prompts.data'
import manifest from './datasets/manifest.json'
import {
  MUSE_PROMPT_MAX_DURATION,
  MUSE_PROMPT_MAX_LENGTH,
  buildMuseCatalog,
  filterMusePrompts,
  musePromptCategories,
  resolveMusePromptApply,
  type RawMusePromptDataset,
  type RawMusePromptRecord,
} from './catalog'

function record(overrides: Partial<RawMusePromptRecord> = {}): RawMusePromptRecord {
  return {
    slug: 'mv001',
    title: '示例标题',
    category: '男友 POV',
    tags: ['Vlog'],
    prompt: '镜头缓慢推进',
    aspectRatio: '9:16',
    durationSec: 10,
    referenceRequired: false,
    mode: 'unknown',
    author: '@author',
    originalUrl: 'https://x.com/author/status/1',
    license: 'CC-BY-4.0',
    siteUrl: 'https://paipiange.com/video-prompts/mv001/',
    posterUrl: 'https://example.com/poster.jpg',
    ...overrides,
  }
}

function dataset(items: RawMusePromptRecord[]): RawMusePromptDataset {
  return { items }
}

describe('buildMuseCatalog', () => {
  it('归一化记录并保留来源、画幅、时长等字段', () => {
    const entries = buildMuseCatalog(dataset([record()]))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      slug: 'mv001',
      title: '示例标题',
      category: '男友 POV',
      aspectRatio: '9:16',
      durationSec: 10,
      siteUrl: 'https://paipiange.com/video-prompts/mv001/',
      author: '@author',
      license: 'CC-BY-4.0',
    })
  })

  it('跳过缺少标题、提示词或 slug 的记录，并补齐默认值', () => {
    const entries = buildMuseCatalog(dataset([
      record({ slug: '', title: '无 slug' }),
      record({ slug: 'mv002', title: '  ' }),
      record({ slug: 'mv003', prompt: '   ' }),
      record({ slug: 'mv004', category: undefined, tags: undefined, aspectRatio: null, durationSec: null, posterUrl: null, siteUrl: undefined }),
    ]))
    expect(entries.map((entry) => entry.slug)).toEqual(['mv004'])
    expect(entries[0]).toMatchObject({
      category: '',
      tags: [],
      aspectRatio: null,
      durationSec: null,
      posterUrl: null,
      siteUrl: 'https://paipiange.com/video-prompts/mv004/',
    })
  })

  it('空数据集返回空目录', () => {
    expect(buildMuseCatalog(undefined)).toEqual([])
    expect(buildMuseCatalog({ items: [] })).toEqual([])
  })
})

describe('filterMusePrompts / musePromptCategories', () => {
  const entries = buildMuseCatalog(dataset([
    record({ slug: 'mv001', title: '午后居家', category: '多镜头卡点（参考图模板）', prompt: '爱心吐司 黑猫', tags: ['X'] }),
    record({ slug: 'mv002', title: '赛博都市', category: '男友 POV', prompt: 'neon city night', tags: ['English'], author: '@neon' }),
    record({ slug: 'mv003', title: '古风独白', category: '古风 / 历史', prompt: '汉服 庭院', author: '@hanfu' }),
  ]))

  it('关键词分词后全部命中才匹配（标题/提示词/标签/作者）', () => {
    expect(filterMusePrompts(entries, { query: '爱心 黑猫', category: '' }).map((e) => e.slug)).toEqual(['mv001'])
    expect(filterMusePrompts(entries, { query: 'neon', category: '' }).map((e) => e.slug)).toEqual(['mv002'])
    expect(filterMusePrompts(entries, { query: '@hanfu', category: '' }).map((e) => e.slug)).toEqual(['mv003'])
    expect(filterMusePrompts(entries, { query: '爱心 不存在', category: '' })).toEqual([])
  })

  it('按分类筛选', () => {
    expect(filterMusePrompts(entries, { query: '', category: '男友 POV' }).map((e) => e.slug)).toEqual(['mv002'])
  })

  it('分类按条数降序统计', () => {
    const counts = musePromptCategories(entries)
    expect(counts).toHaveLength(3)
    expect(counts.every((item) => item.count === 1)).toBe(true)
  })
})

describe('resolveMusePromptApply', () => {
  function entry(overrides: Partial<RawMusePromptRecord> = {}) {
    return buildMuseCatalog(dataset([record(overrides)]))[0]
  }

  it('支持 16:9 / 9:16 / 1:1 自动回填画幅', () => {
    expect(resolveMusePromptApply(entry({ aspectRatio: '16:9' })).aspect).toBe('16:9')
    expect(resolveMusePromptApply(entry({ aspectRatio: '9:16' })).aspect).toBe('9:16')
    expect(resolveMusePromptApply(entry({ aspectRatio: '1:1' })).aspect).toBe('1:1')
  })

  it('不支持的画幅不强行回填并给出提示', () => {
    const applied = resolveMusePromptApply(entry({ aspectRatio: '4:3' }))
    expect(applied.aspect).toBeNull()
    expect(applied.notices.some((note) => note.includes('4:3'))).toBe(true)
  })

  it('画幅未知时不提示', () => {
    const applied = resolveMusePromptApply(entry({ aspectRatio: null }))
    expect(applied.aspect).toBeNull()
    expect(applied.notices).toEqual([])
  })

  it('时长四舍五入并限制在 1–120 秒，超限时给出提示', () => {
    expect(resolveMusePromptApply(entry({ durationSec: 10.11 })).durationSec).toBe(10)
    expect(resolveMusePromptApply(entry({ durationSec: 0.4 })).durationSec).toBeNull()
    expect(resolveMusePromptApply(entry({ durationSec: null })).durationSec).toBeNull()
    const clamped = resolveMusePromptApply(entry({ durationSec: 360 }))
    expect(clamped.durationSec).toBe(MUSE_PROMPT_MAX_DURATION)
    expect(clamped.notices.some((note) => note.includes('360'))).toBe(true)
  })

  it('超过字数上限时提示精简但不截断正文', () => {
    const longPrompt = '字'.repeat(MUSE_PROMPT_MAX_LENGTH + 5)
    const applied = resolveMusePromptApply(entry({ prompt: longPrompt }))
    expect(applied.prompt).toBe(longPrompt)
    expect(applied.notices.some((note) => note.includes(String(MUSE_PROMPT_MAX_LENGTH)))).toBe(true)
  })
})

describe('Muse 视频提示词数据集', () => {
  it('条数与 manifest 一致且不低于基准', () => {
    expect(museData.items.length).toBe(manifest.count)
    expect(museData.items.length).toBeGreaterThanOrEqual(205)
    expect(museData.museVersion).toBe(manifest.museVersion)
  })

  it('每条记录都有标题和提示词，归一化后不丢失记录', () => {
    for (const item of museData.items) {
      expect(item.title.trim().length, `${item.slug} 缺少标题`).toBeGreaterThan(0)
      expect(item.prompt.trim().length, `${item.slug} 缺少提示词`).toBeGreaterThan(0)
    }
    expect(buildMuseCatalog(museData).length).toBe(manifest.count)
  })

  it('所有提示词长度不超过输入上限', () => {
    const longest = Math.max(...museData.items.map((item) => item.prompt.length))
    expect(longest).toBeLessThanOrEqual(MUSE_PROMPT_MAX_LENGTH)
  })

  it('manifest 不记录本机绝对路径', () => {
    expect(manifest.source.path ?? '').not.toMatch(/^[A-Za-z]:[\\/]/)
    expect(manifest.source.path ?? '').not.toMatch(/[\\/]code[\\/]/i)
  })
})
