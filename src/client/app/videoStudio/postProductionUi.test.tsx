import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageComposeResponse, OpenMontageEditResponse } from '../hostClient'
import { PostProductionPanelView } from './PostProductionPanel'

const edit: OpenMontageEditResponse = {
  artifact: {
    id: 'edit-art-1', projectId: 'proj-prod-ui', stageKey: 'edit', type: 'edit_decisions', artifactRevision: 2,
    relativePath: 'artifacts/edit_decisions.r2.json', sha256: 'a'.repeat(64), mime: 'application/json',
    sizeBytes: 1200, metadata: {}, assetId: null, createdAt: '2026-12-16T01:00:00.000Z',
  },
  artifactId: 'edit-art-1',
  editDecisions: {},
  editDecisionsRevision: 2,
  artifactHash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  approvalStatus: 'not_required',
  timeline: { totalSeconds: 36.04 },
  cutCount: 4,
  narrationSegmentCount: 4,
  musicUsed: false,
  renderRuntime: 'remotion',
  networkUsed: false,
  paidCalls: false,
}

const compose: OpenMontageComposeResponse = {
  artifact: {
    id: 'report-art-1', projectId: 'proj-prod-ui', stageKey: 'compose', type: 'render_report', artifactRevision: 1,
    relativePath: 'artifacts/render_report.r1.json', sha256: 'b'.repeat(64), mime: 'application/json',
    sizeBytes: 2000, metadata: {}, assetId: null, createdAt: '2026-12-16T02:00:00.000Z',
  },
  artifactId: 'report-art-1',
  renderReport: {},
  finalReview: { status: 'pass', issues_found: [] },
  composeRevision: 1,
  bundleHash: '1234567890abcdef1234567890abcdef',
  approvalStatus: 'not_required',
  qcPassed: true,
  qc: { passed: true, issues: [], checks: {} },
  output: {
    width: 1080, height: 1920, fps: 30, durationSeconds: 36.04, sizeBytes: 8_388_608,
    videoCodec: 'h264', audioCodec: 'aac', hasAudio: true,
  },
  renderRuntime: 'remotion',
  rendererFamily: 'explainer-teacher',
  attempt: 1,
  networkUsed: false,
  paidCalls: false,
}

function buttonTag(html: string, label: string): string {
  const index = html.indexOf(label)
  if (index < 0) return ''
  const start = html.lastIndexOf('<button', index)
  const end = html.indexOf('>', start)
  return html.slice(start, end + 1)
}

describe('OpenMontage post-production panel UI', () => {
  it('renders edit and compose summaries with active generation actions', () => {
    const html = renderToStaticMarkup(
      <PostProductionPanelView
        edit={edit}
        compose={compose}
        onRefresh={() => {}}
        onGenerateEdit={() => {}}
        onGenerateCompose={() => {}}
      />,
    )
    expect(html).toContain('剪辑决策与本地渲染合成')
    expect(html).toContain('剪辑决策已生成')
    expect(html).toContain('时间轴镜头')
    expect(html).toContain('36.04 秒')
    expect(html).toContain('4 个')
    expect(html).toContain('remotion')
    expect(html).toContain('质检通过，渲染完成')
    expect(html).toContain('1080×1920 · 30 fps · 0:36 · h264 / aac · 8.00 MB')
    expect(html).toContain('explainer-teacher')
    expect(buttonTag(html, '重新生成剪辑决策')).not.toContain('disabled')
    expect(buttonTag(html, '重新渲染并质检成片')).not.toContain('disabled')
    expect(html).not.toMatch(/[A-Za-z]:\\|\/(?:Users|home|tmp)\//)
    expect(html).not.toMatch(/secret|authorization|bearer|api[_-]?key/i)
  })

  it('disables compose until edit exists and shows the blocking reason', () => {
    const html = renderToStaticMarkup(
      <PostProductionPanelView
        edit={null}
        compose={null}
        editBlockReason={null}
        composeBlockReason="需先生成剪辑决策，再渲染合成成片"
        onGenerateEdit={() => {}}
        onGenerateCompose={() => {}}
      />,
    )
    expect(html).toContain('尚未生成剪辑决策')
    expect(html).toContain('尚未生成成片渲染报告')
    expect(html).toContain('渲染合成：需先生成剪辑决策，再渲染合成成片')
    expect(html).toContain('id="pa-prod-compose-reason"')
    expect(buttonTag(html, '生成剪辑决策')).not.toContain('disabled')
    expect(buttonTag(html, '渲染并质检成片')).toContain('disabled')
  })

  it('shows loading, action errors and QC issues clearly', () => {
    const loadingHtml = renderToStaticMarkup(<PostProductionPanelView edit={null} compose={null} loading />)
    expect(loadingHtml).toContain('正在加载剪辑与渲染状态')
    expect(loadingHtml).toContain('正在加载剪辑决策')

    const failedCompose: OpenMontageComposeResponse = {
      ...compose,
      qcPassed: false,
      qc: { passed: false, issues: ['video_duration_short', 'audio_missing'], checks: {} },
      finalReview: { status: 'fail', issues_found: ['video_duration_short'] },
    }
    const failedHtml = renderToStaticMarkup(
      <PostProductionPanelView
        edit={edit}
        compose={failedCompose}
        notice="合成 r1 质检未通过：video_duration_short；audio_missing"
        noticeTone="warning"
        actionError={{
          code: 'EDIT_BLOCKED',
          title: '当前无法生成剪辑决策',
          message: '需先批准最新素材清单',
          hint: '请满足上游审批与项目状态要求后再操作。',
          isRevisionConflict: false,
          isStaleProposal: false,
          requiresRefresh: false,
          blockingReasons: [],
        }}
        onRefresh={() => {}}
      />,
    )
    expect(failedHtml).toContain('质检未通过')
    expect(failedHtml).toContain('video_duration_short')
    expect(failedHtml).toContain('audio_missing')
    expect(failedHtml).toContain('渲染质检未通过，成片不会被标记为可交付')
    expect(failedHtml).toContain('当前无法生成剪辑决策')
    expect(failedHtml).toContain('需先批准最新素材清单')
    expect(failedHtml).toContain('data-testid="production-action-error"')
    expect(failedHtml).toContain('data-tone="warning"')
  })
})
