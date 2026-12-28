import { describe, expect, it } from 'vitest'
import { ECOM_IMAGE_TOOLS, buildEcomToolPrompts, checkEcomCompliance } from './catalog'

describe('ecom catalog & compliance', () => {
  it('exposes all 18 e-commerce visual tools with 4 local-capable compositors', () => {
    expect(ECOM_IMAGE_TOOLS).toHaveLength(18)
    const ids = new Set(ECOM_IMAGE_TOOLS.map((t) => t.id))
    expect(ids.size).toBe(18)
    const localIds = ECOM_IMAGE_TOOLS.filter((t) => t.supportsLocal).map((t) => t.id).sort()
    expect(localIds).toEqual(['detail_slice', 'promo_poster', 'selling_point', 'video_cover'])
  })

  it('builds distinct multi-shot suites for product_suite and multi_angle and interpolates product name', () => {
    const suite = buildEcomToolPrompts({
      toolId: 'product_suite',
      productName: '橙色尼龙表带运动手表',
      sellingPoints: ['轻量化表壳', '50米防水'],
      count: 3,
      hasRefImage: true,
    })
    expect(suite).toHaveLength(3)
    expect(new Set(suite).size).toBe(3)
    expect(suite[0]).toContain('橙色尼龙表带运动手表')
    expect(suite[0]).toContain('轻量化表壳')

    const tryon = buildEcomToolPrompts({
      toolId: 'virtual_tryon',
      productName: '红色短款羊毛外套',
      hasRefImage: true,
      hasRef2: true,
    })
    expect(tryon).toHaveLength(1)
    expect(tryon[0]).toContain('第二张参考图中的模特')
  })

  it('flags extreme words and medical claims while passing clean copy', () => {
    const clean = checkEcomCompliance('面料轻薄透气，日常通勤穿很舒服，支持7天无理由退换。')
    expect(clean.passed).toBe(true)
    expect(clean.count).toBe(0)

    const risky = checkEcomCompliance('全网最低价，三天见效根治痘痘，绝对稳赚！')
    expect(risky.passed).toBe(false)
    expect(risky.hits.map((h) => h.word)).toEqual(expect.arrayContaining(['全网最低', '三天见效', '根治', '绝对', '稳赚']))
  })
})
