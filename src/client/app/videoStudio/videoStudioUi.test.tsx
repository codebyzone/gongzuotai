import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Sidebar } from '../chrome'
import { navigation, pageMeta, quickActions } from '../data'
import type { OpenMontageStatus } from '../hostClient'
import { VideoStudioPage } from './VideoStudioPage'

const noop = () => {}

describe('video studio navigation and page shell', () => {
  it('adds AI 视频工坊 to the sidebar while keeping the original video entry', () => {
    expect(navigation.find((item) => item.id === 'videoStudio')).toMatchObject({ label: 'AI 视频工坊', group: 'create' })
    expect(pageMeta.videoStudio.title).toBe('AI 视频工坊')
    expect(quickActions.find((item) => item.id === 'video')).toMatchObject({ title: 'AI 视频生成' })

    const enabled = renderToStaticMarkup(
      <Sidebar activePage="videoStudio" collapsed={false} mobileOpen={false} showVideoStudio onNavigate={noop} onCollapse={noop} onCloseMobile={noop} />,
    )
    expect(enabled).toContain('AI 视频工坊')
    expect(enabled).toContain('aria-current="page"')
    expect(enabled).toContain('AI 创作')
    expect(enabled).toContain('Muse 创作')

    const disabled = renderToStaticMarkup(
      <Sidebar activePage="home" collapsed={false} mobileOpen={false} showVideoStudio={false} onNavigate={noop} onCollapse={noop} onCloseMobile={noop} />,
    )
    expect(disabled).not.toContain('AI 视频工坊')
    expect(disabled).toContain('首页')
    expect(disabled).toContain('AI 创作')
    expect(disabled).toContain('Muse 创作')
    expect(disabled).toContain('爆款文章')
  })

  it('renders the real-data studio shell with search, status filter and create action', () => {
    const status: OpenMontageStatus = {
      engine: { engineReady: true, renderReady: true, agentReady: false, issues: [] },
      install: null,
      engineConfigs: [],
      agentRunner: { available: true, reason: null },
      paidCalls: false,
    }
    const html = renderToStaticMarkup(<VideoStudioPage status={status} onToast={noop} />)
    expect(html).toContain('AI 视频工坊')
    expect(html).toContain('搜索视频项目')
    expect(html).toContain('按项目状态筛选')
    expect(html).toContain('新建视频项目')
    expect(html).toContain('引擎已就绪')
    expect(html).toContain('不发起付费调用')
    expect(html).toContain('正在读取真实视频项目')
    expect(html).toContain('class="pa-vstudio"')
  })
})
