import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageLibraryCatalog } from '../../../shared/openmontage/library'
import type { OpenMontageSnapshot } from '../hostClient'
import { LibraryAssociationPanel } from './LibraryAssociationPanel'
import { LibraryManager } from './LibraryManager'

const libraryStyles = readFileSync(new URL('./library.css', import.meta.url), 'utf8')
const noop = () => {}

describe('library association UI', () => {
  it('shows immutable binding snapshot, source/license and template settings', () => {
    const hash = 'a'.repeat(64)
    const snapshot = {
      project: {
        id: 'project-1',
        title: '虚构系列项目',
        pipeline: 'animated-explainer',
        settings: {
          series: { id: 'series-1', name: '虚构系列' },
          template: { id: 'template-1', name: '虚构模板', version: 2, pipeline: 'animated-explainer', contentHash: 'b'.repeat(64) },
          libraryAssets: [{ id: 'asset-1', version: 1, kind: 'character', name: '虚构角色', source: '原创设定', license: 'CC0' }],
        },
      },
      library: {
        hash,
        immutable: true,
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        binding: {
          series: { id: 'series-1', name: '虚构系列', description: '同系列设定' },
          template: {
            id: 'template-1',
            version: 2,
            name: '虚构模板',
            pipeline: 'animated-explainer',
            description: '竖屏默认模板',
            settings: { language: 'zh-CN', durationSec: 36, aspectRatio: '9:16', fps: 30 },
            costPolicy: 'paid_approval_required',
            contentHash: 'b'.repeat(64),
          },
          assets: [{
            assetId: 'asset-1',
            version: 1,
            kind: 'character',
            name: '虚构角色',
            description: '暖棕色外套',
            source: '原创设定',
            license: 'CC0',
            licenseUrl: 'https://example.com/license',
            attribution: '拍片哥工作台测试',
            authorized: true,
            payload: { description: '暖棕色外套' },
            contentHash: 'c'.repeat(64),
            createdAt: '2026-12-17T00:00:00.000Z',
          }],
        },
      },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<LibraryAssociationPanel snapshot={snapshot} />)
    expect(html).toContain('绑定快照不可变')
    expect(html).toContain(hash.slice(0, 16))
    expect(html).toContain('虚构系列')
    expect(html).toContain('虚构模板')
    expect(html).toContain('v2')
    expect(html).toContain('付费前需审批')
    expect(html).toContain('默认规格：语言 zh-CN · 36 秒 · 9:16 · 30 fps')
    expect(html).toContain('虚构角色')
    expect(html).toContain('原创设定')
    expect(html).toContain('CC0')
    expect(html).toContain('拍片哥工作台测试')
    expect(html).toContain('href="https://example.com/license"')
    expect(html).toContain('暖棕色外套')
  })

  it('shows an empty explanation when a project has no library association', () => {
    const snapshot = {
      project: { id: 'project-2', title: '独立项目', pipeline: 'animated-explainer', settings: {} },
    } as unknown as OpenMontageSnapshot
    const html = renderToStaticMarkup(<LibraryAssociationPanel snapshot={snapshot} />)
    expect(html).toContain('未绑定库')
    expect(html).toContain('没有关联系列、模板或复用资产')
  })
})

describe('library manager UI', () => {
  it('renders create forms and existing catalog entries under the pa-root scoped styles', () => {
    const catalog = {
      series: [{ id: 'series-1', name: '虚构系列', description: '系列说明', createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z' }],
      assets: [{
        assetId: 'asset-1',
        currentVersion: 2,
        version: 2,
        kind: 'character',
        name: '虚构角色',
        description: '角色设定',
        source: '原创设定',
        license: 'CC0',
        licenseUrl: null,
        attribution: '',
        authorized: true,
        payload: { description: '角色设定' },
        contentHash: 'd'.repeat(64),
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        versions: [],
      }],
      templates: [{
        templateId: 'template-1',
        currentVersion: 1,
        version: 1,
        name: '虚构模板',
        pipeline: 'animated-explainer',
        description: '模板说明',
        settings: { durationSec: 36 },
        costPolicy: 'no_paid_calls',
        contentHash: 'e'.repeat(64),
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        versions: [],
      }],
      paidCalls: false,
    } as unknown as OpenMontageLibraryCatalog
    const html = renderToStaticMarkup(
      <LibraryManager
        open
        catalog={catalog}
        loading={false}
        error={null}
        pipelines={[]}
        onRefresh={noop}
        onClose={noop}
        onToast={noop}
      />,
    )
    expect(html).toContain('data-testid="library-manager"')
    expect(html).toContain('系列、复用资产与模板库')
    expect(html).toContain('系列（1）')
    expect(html).toContain('角色/音色/风格（1）')
    expect(html).toContain('模板（1）')
    expect(html).toContain('新建系列')
    expect(html).toContain('虚构系列')
    expect(html).toContain('>编辑<')
  })

  it('keeps library styles scoped to .pa-root with accessible hit areas and responsive rules', () => {
    expect(libraryStyles).toContain('.pa-root .pa-library-panel')
    expect(libraryStyles).toContain('.pa-root .pa-library-manager')
    expect(libraryStyles).toContain('min-height: 44px')
    expect(libraryStyles).toContain('@container')
    expect(libraryStyles).toContain('@media (max-width: 720px)')
    expect(libraryStyles).toContain('prefers-reduced-motion')
    expect(libraryStyles).not.toMatch(/^\s*\.pa-(?!root)/m)
  })
})
