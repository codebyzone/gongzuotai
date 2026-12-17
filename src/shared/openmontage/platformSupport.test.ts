import { describe, expect, it } from 'vitest'
import { describeOpenMontagePlatformSupport } from './platformSupport'

describe('describeOpenMontagePlatformSupport', () => {
  it('marks Windows x64 as the supported first release platform', () => {
    const support = describeOpenMontagePlatformSupport('win32', 'x64')
    expect(support).toMatchObject({
      key: 'win32-x64',
      displayName: 'Windows',
      status: 'supported',
      label: 'Windows x64 · 首版支持',
    })
  })

  it('marks untested macOS arm64 and Linux x64 as experimental', () => {
    for (const [platform, arch, expectedLabel] of [
      ['darwin', 'arm64', 'macOS arm64 · 实验性（未实机验证）'],
      ['linux', 'x64', 'Linux x64 · 实验性（未实机验证）'],
    ] as const) {
      const support = describeOpenMontagePlatformSupport(platform, arch)
      expect(support.status).toBe('experimental')
      expect(support.label).toBe(expectedLabel)
      expect(support.note).toContain('尚未在该平台实机验证')
    }
  })

  it('marks platforms without pinned distributions as unsupported without affecting other plugin features', () => {
    const support = describeOpenMontagePlatformSupport('darwin', 'x64')
    expect(support.status).toBe('unsupported')
    expect(support.label).toBe('macOS x64 · 不支持')
    expect(support.note).toContain('插件其余功能仍可使用')
  })
})
