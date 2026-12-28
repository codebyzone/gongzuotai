import { describe, expect, it } from 'vitest'
import type { OpenMontageGithubPromoExtraction } from '../../shared/openmontage/githubPromo'
import { buildAssFile } from './GithubPromoRenderer'

const LONG_ZH = '这是一个用于验证竖屏字幕自动换行的很长中文功能说明，包含标点符号与英文 Hero 以及更多内容使文本明显超过两行以上的宽度限制，确保不会在画面两侧被裁切。'
const LONG_EN = 'Warm brown-gold Chinese-style homepage with toolbar, carousel hero with online update check, inspiration cards, category filters, quick creation, featured templates and real recent creation records.'

function extractionFixture(): OpenMontageGithubPromoExtraction {
  return {
    script: {
      scenes: [
        {
          id: 'scene-1',
          order: 1,
          kind: 'intro',
          durationSec: 3,
          titleZh: '拍片哥工作台（paipiange） / Paipiange Workbench',
          titleEn: 'Paipiange Workbench',
          subtitleZh: 'paipiange2/gongzuotai · v0.5.3 · 许可证 MIT',
          subtitleEn: 'paipiange2/gongzuotai · v0.5.3 · License MIT',
        },
        {
          id: 'scene-2',
          order: 2,
          kind: 'feature',
          durationSec: 3.2,
          titleZh: '核心功能 4',
          titleEn: 'Feature 4',
          subtitleZh: LONG_ZH,
          subtitleEn: LONG_EN,
        },
      ],
    },
  } as unknown as OpenMontageGithubPromoExtraction
}

function dialogueTexts(ass: string, style: string): string[] {
  return ass
    .split('\n')
    .filter((line) => line.startsWith('Dialogue:') && line.includes(`,${style},`))
    .map((line) => line.split(',,').slice(-1)[0].replace(/^\{\\[^}]+\}/, ''))
}

function styleMarginV(ass: string, styleName: string): number {
  const line = ass.split('\n').find((item) => item.startsWith(`Style: ${styleName},`))
  if (!line) throw new Error(`missing style ${styleName}`)
  return Number(line.split(',').at(-2))
}

function estimateWidth(line: string, fontSize: number): number {
  let total = 0
  for (const char of line) {
    const code = char.codePointAt(0) ?? 0
    if (char === ' ') total += fontSize * 0.33
    else if (code >= 0x2e80) total += fontSize
    else if (/[A-Z0-9]/.test(char)) total += fontSize * 0.64
    else if (/[a-z]/.test(char)) total += fontSize * 0.55
    else total += fontSize * 0.46
  }
  return total
}

describe('GitHub promo ASS subtitle layout', () => {
  it('wraps long portrait Chinese subtitles inside the frame instead of clipping at the edges', () => {
    const ass = buildAssFile({
      width: 720,
      height: 1280,
      extraction: extractionFixture(),
      aspectRatio: '9:16',
      subtitleLanguage: 'zh-CN',
    }).toString('utf8')
    expect(ass).toContain('PlayResX: 720')
    expect(ass).toContain('PlayResY: 1280')
    expect(ass).toContain('WrapStyle: 2')
    const defaultTexts = dialogueTexts(ass, 'Default')
    expect(defaultTexts).toHaveLength(2)
    const longLines = defaultTexts[1].split('\\N')
    expect(longLines.length).toBeGreaterThanOrEqual(3)
    for (const line of longLines) {
      expect(estimateWidth(line, 26)).toBeLessThanOrEqual(596 + 26)
      expect(line.startsWith('，')).toBe(false)
      expect(line.startsWith('。')).toBe(false)
    }
    expect(longLines.join('').replace(/\s+/g, '')).toBe(LONG_ZH.replace(/\s+/g, ''))
    const titleLines = dialogueTexts(ass, 'Title')[0].split('\\N')
    expect(titleLines.length).toBeLessThanOrEqual(2)
    for (const line of titleLines) {
      expect(estimateWidth(line, 34)).toBeLessThanOrEqual(596 + 34)
    }
  })

  it('does not include English subtitles in the Chinese-only variant and keeps ASCII 16:9 text intact', () => {
    const ass = buildAssFile({
      width: 1280,
      height: 720,
      extraction: extractionFixture(),
      aspectRatio: '16:9',
      subtitleLanguage: 'zh-CN',
    }).toString('utf8')
    expect(dialogueTexts(ass, 'En')).toHaveLength(0)
    expect(ass).not.toContain('Warm brown-gold')
    const zhLong = dialogueTexts(ass, 'Default')[1].split('\\N')
    expect(zhLong.length).toBeLessThanOrEqual(2)
  })

  it('raises the bilingual English block above the tallest wrapped Chinese block to avoid overlap', () => {
    const ass = buildAssFile({
      width: 720,
      height: 1280,
      extraction: extractionFixture(),
      aspectRatio: '9:16',
      subtitleLanguage: 'bilingual',
    }).toString('utf8')
    const zhLines = dialogueTexts(ass, 'Default')[1].split('\\N')
    const enLines = dialogueTexts(ass, 'En')[1].split('\\N')
    expect(zhLines.length).toBeGreaterThanOrEqual(3)
    expect(enLines.length).toBeGreaterThanOrEqual(2)
    const zhMargin = styleMarginV(ass, 'Default')
    const enMargin = styleMarginV(ass, 'En')
    expect(zhMargin).toBe(83)
    expect(enMargin).toBe(83 + zhLines.length * 35 + 12)
    const enDialogues = ass
      .split('\n')
      .filter((line) => line.startsWith('Dialogue:') && line.includes(',En,'))
    expect(enDialogues).toHaveLength(2)
    const introMargin = 83 + 1 * 35 + 12
    expect(enDialogues[0]).toContain(`,En,,0,0,${introMargin},,{\\fad`)
    expect(enDialogues[1]).toContain(`,En,,0,0,${83 + zhLines.length * 35 + 12},,{\\fad`)
    for (const line of enLines) {
      expect(estimateWidth(line, 23)).toBeLessThanOrEqual(596 + 23)
    }
    for (const line of zhLines) {
      expect(estimateWidth(line, 26)).toBeLessThanOrEqual(596 + 26)
    }
  })
})
