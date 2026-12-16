import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OpenMontageDeliveryInspection } from '../hostClient'
import { DeliveryPanelView, canSeekMediaElement } from './DeliveryPanel'
import { buildDeliveryPanelModel } from './deliveryPanelModel'

function inspection(overrides: Partial<OpenMontageDeliveryInspection> = {}): OpenMontageDeliveryInspection {
  return {
    projectId: 'proj-delivery-ui-1',
    title: '虚构成片界面项目',
    pipeline: 'animated-explainer',
    status: 'ready',
    ready: true,
    previewable: true,
    exportable: true,
    approvalStatus: 'not_required',
    issues: [],
    compose: {
      artifactId: 'compose-art-1',
      composeRevision: 2,
      bundleHash: 'b'.repeat(64),
      inputHash: 'i'.repeat(64),
      qcPassed: true,
      approvalStatus: 'not_required',
      renderRuntime: 'ffmpeg',
      rendererFamily: 'ffmpeg',
      stageStatus: 'succeeded',
      stageRevision: 2,
      checkpointHashMatched: true,
      inputHashFresh: true,
    },
    video: {
      format: 'mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2048,
      sha256: 'a'.repeat(64),
      width: 1280,
      height: 720,
      fps: 30,
      durationSeconds: 4,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
    },
    audio: {
      format: 'wav',
      mimeType: 'audio/wav',
      sizeBytes: 1024,
      sha256: 'c'.repeat(64),
      durationSeconds: 4,
      sampleRate: 48000,
      channels: 2,
      hasAudio: true,
    },
    subtitles: {
      format: 'srt',
      mimeType: 'application/x-subrip',
      sizeBytes: 120,
      sha256: 'd'.repeat(64),
      cueCount: 2,
      cues: [
        { index: 1, startMs: 0, endMs: 1500, startTime: '00:00:00,000', endTime: '00:00:01,500', text: '虚构字幕第一条' },
        { index: 2, startMs: 1500, endMs: 3000, startTime: '00:00:01,500', endTime: '00:00:03,000', text: '虚构字幕第二条' },
      ],
    },
    cover: {
      format: 'png',
      mimeType: 'image/png',
      sizeBytes: 512,
      sha256: 'e'.repeat(64),
      width: 720,
      height: 405,
    },
    exports: [
      {
        id: 'export-video',
        projectId: 'proj-delivery-ui-1',
        composeArtifactId: 'compose-art-1',
        composeRevision: 2,
        bundleHash: 'b'.repeat(64),
        deliverable: 'video',
        format: 'mp4',
        fileName: 'paipiange-proj-delivery-ui-1-r2.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        sha256: 'a'.repeat(64),
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        downloadAvailable: true,
        duplicate: false,
      },
      {
        id: 'export-zip',
        projectId: 'proj-delivery-ui-1',
        composeArtifactId: 'compose-art-1',
        composeRevision: 2,
        bundleHash: 'b'.repeat(64),
        deliverable: 'project_zip',
        format: 'zip',
        fileName: 'paipiange-proj-delivery-ui-1-r2.zip',
        mimeType: 'application/zip',
        sizeBytes: 4096,
        sha256: 'f'.repeat(64),
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        downloadAvailable: false,
      },
    ],
    libraryImports: [
      {
        id: 'asset-1',
        kind: 'video',
        name: '成片视频',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        contentSha256: 'a'.repeat(64),
        sourceType: 'openmontage',
        sourceProjectId: 'proj-delivery-ui-1',
        sourceRevision: 2,
        sourceArtifactId: 'compose-art-1',
        sourceDeliverable: 'video',
        tags: ['openmontage', 'delivery', 'video'],
        createdAt: '2026-12-16T00:00:00.000Z',
      },
    ],
    networkUsed: false,
    paidCalls: false,
    ...overrides,
  }
}

function buttonTag(html: string, label: string): string {
  const match = html.match(new RegExp(`<button[^>]*>[^<]*(?:<[^>]+>[^<]*)*${label}`))
  const index = html.indexOf(label)
  if (!match && index < 0) return ''
  const start = html.lastIndexOf('<button', index)
  const end = html.indexOf('>', start)
  return html.slice(start, end + 1)
}

describe('OpenMontage delivery panel UI', () => {
  it('renders real video/audio/cover/cue previews, export downloads and library rows for verified delivery', () => {
    const model = buildDeliveryPanelModel(inspection())
    const html = renderToStaticMarkup(
      <DeliveryPanelView
        model={model}
        onRefresh={() => {}}
        onExport={() => {}}
        onImport={() => {}}
      />,
    )
    expect(html).toContain('成片交付、预览与素材库')
    expect(html).toContain('已验证，可预览导出')
    expect(html).toContain('<video')
    expect(html).toContain('controls=""')
    expect(html).toContain('src="/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-ui-1&amp;kind=video"')
    expect(html).toContain('data-preview-source="direct"')
    expect(html).toContain('<audio')
    expect(html).toContain('src="/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-ui-1&amp;kind=audio"')
    expect(html).toContain('<img')
    expect(html).toContain('src="/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-ui-1&amp;kind=cover"')
    expect(html).toContain('虚构字幕第一条')
    expect(html).toContain('虚构字幕第二条')
    expect(html).toContain('00:00.000 → 00:01.500')
    expect(html).toContain('href="/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-ui-1&amp;kind=video&amp;download=1"')
    expect(html).toContain('href="/api/paipiange.openmontage.project.delivery.download?id=proj-delivery-ui-1&amp;exportId=export-video"')
    expect(html).toContain('paipiange-proj-delivery-ui-1-r2.zip')
    expect(html).toContain('不可下载')
    expect(html).toContain('openmontage · r2 · video')
    expect(html).toContain('openmontage、delivery、video')
    expect(buttonTag(html, '导出 MP4 / SRT / 封面 / ZIP')).not.toContain('disabled')
    expect(buttonTag(html, '无损导入素材库')).not.toContain('disabled')
    expect(html).not.toMatch(/[A-Za-z]:\\|\/(?:Users|home|tmp)\//)
    expect(html).not.toMatch(/secret|authorization|bearer|api[_-]?key/i)
  })

  it('keeps preview available but disables export and import for pending approval', () => {
    const model = buildDeliveryPanelModel(inspection({
      status: 'pending_approval',
      ready: false,
      previewable: true,
      exportable: false,
      approvalStatus: 'pending',
      issues: [{ code: 'DELIVERY_APPROVAL_REQUIRED', message: '成片待人工审批', blocking: true }],
    }))
    const html = renderToStaticMarkup(
      <DeliveryPanelView
        model={model}
        onRefresh={() => {}}
        onExport={() => {}}
        onImport={() => {}}
      />,
    )
    expect(html).toContain('待审批')
    expect(html).toContain('允许预览')
    expect(html).toContain('禁止导出与入库')
    expect(html).toContain('<video')
    expect(html).toContain('DELIVERY_APPROVAL_REQUIRED')
    expect(html).not.toContain('预览限制')
    expect(html).toContain('导出限制')
    expect(buttonTag(html, '导出 MP4 / SRT / 封面 / ZIP')).toContain('disabled')
    expect(buttonTag(html, '无损导入素材库')).toContain('disabled')
  })

  it('blocks preview, export and import for failed QC and shows a clear issue', () => {
    const model = buildDeliveryPanelModel(inspection({
      status: 'qc_failed',
      ready: false,
      previewable: false,
      exportable: false,
      issues: [{ code: 'DELIVERY_QC_FAILED', message: '成片质检未通过：视频时长不足', blocking: true, details: { deliverable: 'video' } }],
    }))
    const html = renderToStaticMarkup(
      <DeliveryPanelView
        model={model}
        onRefresh={() => {}}
        onExport={() => {}}
        onImport={() => {}}
      />,
    )
    expect(html).toContain('质检未通过')
    expect(html).toContain('失败质检的产物不会被标记完成')
    expect(html).toContain('DELIVERY_QC_FAILED')
    expect(html).toContain('成片质检未通过：视频时长不足')
    expect(html).not.toContain('<video')
    expect(html).not.toContain('<audio')
    expect(html).not.toContain('虚构字幕第一条')
    expect(html).not.toContain('kind=cover')
    expect(buttonTag(html, '导出 MP4 / SRT / 封面 / ZIP')).toContain('disabled')
    expect(buttonTag(html, '无损导入素材库')).toContain('disabled')
  })

  it('renders loading, error, action error and notice states', () => {
    const loadingHtml = renderToStaticMarkup(<DeliveryPanelView model={null} loading />)
    expect(loadingHtml).toContain('正在加载成片验证与交付状态')

    const errorHtml = renderToStaticMarkup(
      <DeliveryPanelView
        model={null}
        error={{
          code: 'DELIVERY_SERVICE_UNAVAILABLE',
          title: '成片交付服务不可用',
          message: '未配置成片交付服务',
          hint: '请确认 OpenMontage 工作区与本地交付服务已就绪后重试。',
          isRevisionConflict: false,
          isStaleProposal: false,
          requiresRefresh: false,
          blockingReasons: [],
        }}
      />,
    )
    expect(errorHtml).toContain('成片交付服务不可用')
    expect(errorHtml).toContain('未配置成片交付服务')

    const model = buildDeliveryPanelModel(inspection())
    const actionHtml = renderToStaticMarkup(
      <DeliveryPanelView
        model={model}
        actionError={{
          code: 'DELIVERY_EXPORT_FAILED',
          title: '成片导出或入库失败',
          message: '本地导出失败',
          hint: '可幂等重试',
          isRevisionConflict: false,
          isStaleProposal: false,
          requiresRefresh: false,
          blockingReasons: [],
        }}
        notice="已导出 4 项已验证产物"
      />,
    )
    expect(actionHtml).toContain('本地导出失败')
    expect(actionHtml).toContain('可幂等重试')
    expect(actionHtml).toContain('已导出 4 项已验证产物')
  })

  it('treats empty or zero-range media streams as needing the blob seek fallback', () => {
    const ranges = (ends: number[]) => ({
      length: ends.length,
      start: (index: number) => 0,
      end: (index: number) => ends[index] ?? 0,
    }) as TimeRanges
    expect(canSeekMediaElement(ranges([]), 28.752)).toBe(false)
    expect(canSeekMediaElement(ranges([0]), 28.752)).toBe(false)
    expect(canSeekMediaElement(ranges([28.752]), Number.POSITIVE_INFINITY)).toBe(false)
    expect(canSeekMediaElement(ranges([28.752]), 28.752)).toBe(true)
    expect(canSeekMediaElement(null, 28.752)).toBe(false)
  })
})
