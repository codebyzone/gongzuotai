import { describe, expect, it } from 'vitest'
import {
  buildEcomGalleryCreationDraft,
  buildEcomProductExport,
  buildEcomScriptCreationDraft,
  buildEcomScriptVideoDraft,
  inferGalleryPublishPlatform,
  parseEcomGallery,
  parseEcomProductImport,
  parseEcomScripts,
  type GeneratedGalleryItem,
} from './ecomStorage'
import type { EcomProduct } from '../../../shared/ecom/catalog'

const sampleProduct: EcomProduct = {
  id: 'p1',
  name: '测试保温杯',
  category: '家居',
  price: '¥59',
  originPrice: '¥99',
  promo: '限时立减',
  targetAudience: '通勤人群',
  sellingPoints: ['长效保温', '轻量便携'],
  painPoints: ['冬天水凉快'],
  notes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('ecomStorage', () => {
  it('parses gallery JSON defensively and caps duplicates/invalid entries', () => {
    const items = parseEcomGallery(JSON.stringify([
      { id: 'a', toolId: 'video_cover', toolName: '9:16 抖音封面', label: '封面 · 本机', createdAt: '2026-01-01T00:00:00.000Z', aspectId: '9:16' },
      { id: 'a', toolId: 'x', toolName: '重复', label: '重复' },
      { id: '', toolId: 'x', toolName: '坏数据' },
      null,
    ]))
    expect(items).toHaveLength(1)
    expect(items[0].aspectId).toBe('9:16')
    expect(parseEcomGallery('not-json')).toEqual([])
  })

  it('infers publish platform and builds creation/video drafts', () => {
    const item: GeneratedGalleryItem = {
      id: 'asset-1', toolId: 'selling_point', toolName: '商品卖点图', label: '商品卖点图 · 本机合成', createdAt: '2026-01-01T00:00:00.000Z', aspectId: '3:4',
    }
    expect(inferGalleryPublishPlatform(item)).toBe('xiaohongshu')
    expect(inferGalleryPublishPlatform({ toolId: 'video_cover', aspectId: '1:1' })).toBe('douyin')
    const draft = buildEcomGalleryCreationDraft(item, sampleProduct)
    expect(draft.studio).toBe('image')
    expect(draft.title).toContain('测试保温杯')
    expect(draft.content).toContain('asset-1')
    const script = { angle: '痛点直击', hook: '还在喝凉水？', script: '测试口播稿' }
    expect(buildEcomScriptCreationDraft(script, '测试保温杯').content).toContain('测试口播稿')
    expect(buildEcomScriptVideoDraft(script, '测试保温杯').topic).toContain('还在喝凉水')
  })

  it('parses persisted script variants defensively', () => {
    const parsed = parseEcomScripts(JSON.stringify({
      productName: '测试保温杯',
      publishPack: '标题：一杯热水出发',
      variants: [
        { angle: '痛点直击', hook: '还在喝凉水？', script: '口播稿一' },
        { angle: '无脚本', script: '   ' },
        null,
      ],
    }))
    expect(parsed.productName).toBe('测试保温杯')
    expect(parsed.publishPack).toContain('标题')
    expect(parsed.variants).toEqual([{ angle: '痛点直击', hook: '还在喝凉水？', script: '口播稿一' }])
    expect(parseEcomScripts('bad').variants).toEqual([])
  })

  it('parses and exports product archive JSON', () => {
    const exported = buildEcomProductExport([sampleProduct])
    const imported = parseEcomProductImport(exported)
    expect(imported).toHaveLength(1)
    expect(imported[0].name).toBe('测试保温杯')
    expect(imported[0].sellingPoints).toEqual(['长效保温', '轻量便携'])
    expect(parseEcomProductImport(JSON.stringify([{ name: ' 单品 ', sellingPoints: ['a', ' ', 3] }]))[0]).toMatchObject({ name: '单品', sellingPoints: ['a', '3'] })
    expect(() => parseEcomProductImport('{"foo":1}')).toThrow(/products/)
    expect(() => parseEcomProductImport('bad')).toThrow(/JSON/)
  })
})
