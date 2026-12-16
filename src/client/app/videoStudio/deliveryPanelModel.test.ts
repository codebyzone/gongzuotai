import { describe, expect, it } from 'vitest'
import { HostError, type OpenMontageDeliveryInspection } from '../hostClient'
import {
  buildDeliveryPanelModel,
  formatDeliveryBytes,
  formatDeliveryCueRange,
  formatDeliverySeconds,
  shortDeliveryHash,
} from './deliveryPanelModel'
import { describeOpenMontageError } from './projectReviewModel'

function inspection(overrides: Partial<OpenMontageDeliveryInspection> = {}): OpenMontageDeliveryInspection {
  return {
    projectId: 'proj-delivery-1',
    title: '虚构成片交付项目',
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
      durationSeconds: 12.5,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
    },
    audio: {
      format: 'wav',
      mimeType: 'audio/wav',
      sizeBytes: 1024,
      sha256: 'c'.repeat(64),
      durationSeconds: 12.5,
      sampleRate: 48000,
      channels: 2,
      hasAudio: true,
    },
    subtitles: {
      format: 'srt',
      mimeType: 'application/x-subrip',
      sizeBytes: 120,
      sha256: 'd'.repeat(64),
      cueCount: 1,
      cues: [{ index: 1, startMs: 0, endMs: 1500, startTime: '00:00:00,000', endTime: '00:00:01,500', text: '虚构字幕内容' }],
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
        projectId: 'proj-delivery-1',
        composeArtifactId: 'compose-art-1',
        composeRevision: 2,
        bundleHash: 'b'.repeat(64),
        deliverable: 'video',
        format: 'mp4',
        fileName: 'paipiange-proj-delivery-1-r2.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
        sha256: 'a'.repeat(64),
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        downloadAvailable: true,
      },
      {
        id: 'export-zip',
        projectId: 'proj-delivery-1',
        composeArtifactId: 'compose-art-1',
        composeRevision: 2,
        bundleHash: 'b'.repeat(64),
        deliverable: 'project_zip',
        format: 'zip',
        fileName: 'paipiange-proj-delivery-1-r2.zip',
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
        sourceProjectId: 'proj-delivery-1',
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

describe('OpenMontage delivery panel model', () => {
  it('builds ready delivery model with media URLs, deterministic downloads and library metadata', () => {
    const model = buildDeliveryPanelModel(inspection())
    expect(model.statusLabel).toBe('已验证，可预览导出')
    expect(model.statusTone).toBe('success')
    expect(model.previewable).toBe(true)
    expect(model.exportable).toBe(true)
    expect(model.previewBlockReason).toBeNull()
    expect(model.exportBlockReason).toBeNull()
    expect(model.importBlockReason).toBeNull()
    expect(model.video.available).toBe(true)
    expect(model.video.url).toBe('/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-1&kind=video')
    expect(model.video.downloadUrl).toBe('/api/paipiange.openmontage.project.delivery.media?id=proj-delivery-1&kind=video&download=1')
    expect(model.audio.url).toContain('kind=audio')
    expect(model.cover.url).toContain('kind=cover')
    expect(model.subtitles.downloadUrl).toContain('kind=subtitles')
    expect(model.subtitles.cueRows).toEqual([{ key: '1-0-1500', index: 1, rangeText: '00:00.000 → 00:01.500', text: '虚构字幕内容' }])
    expect(model.video.metaRows.find((row) => row.key === 'codec')?.value).toBe('h264 / aac')
    expect(model.exports[0].downloadUrl).toBe('/api/paipiange.openmontage.project.delivery.download?id=proj-delivery-1&exportId=export-video')
    expect(model.exports[1].downloadAvailable).toBe(false)
    expect(model.exports[1].downloadUrl).toBeNull()
    expect(model.libraryImports[0].sourceLabel).toBe('openmontage · r2 · video')
    expect(model.libraryImports[0].tagsLabel).toBe('openmontage、delivery、video')
    expect(model.composeRows.find((row) => row.key === 'qc')?.value).toBe('已通过')
    expect(model.stats.map((stat) => stat.key)).toEqual(['status', 'approval', 'media', 'exports'])
    expect(JSON.stringify(model)).not.toMatch(/[A-Za-z]:\\|\/(?:Users|home|tmp)\//)
  })

  it('gates preview, export and import for pending, failed QC, rejected, stale and empty states', () => {
    const pending = buildDeliveryPanelModel(inspection({
      status: 'pending_approval',
      ready: false,
      previewable: true,
      exportable: false,
      approvalStatus: 'pending',
      issues: [{ code: 'DELIVERY_APPROVAL_REQUIRED', message: '成片待人工审批', blocking: true }],
    }))
    expect(pending.previewable).toBe(true)
    expect(pending.video.available).toBe(true)
    expect(pending.exportable).toBe(false)
    expect(pending.exportBlockReason).toContain('DELIVERY_APPROVAL_REQUIRED')

    const qcFailed = buildDeliveryPanelModel(inspection({
      status: 'qc_failed',
      ready: false,
      previewable: false,
      exportable: false,
      issues: [{ code: 'DELIVERY_QC_FAILED', message: '成片质检未通过：音频时长不足', blocking: true, details: { deliverable: 'video' } }],
    }))
    expect(qcFailed.previewable).toBe(false)
    expect(qcFailed.exportable).toBe(false)
    expect(qcFailed.video.available).toBe(false)
    expect(qcFailed.video.url).toBeNull()
    expect(qcFailed.video.downloadUrl).toBeNull()
    expect(qcFailed.audio.available).toBe(false)
    expect(qcFailed.cover.available).toBe(false)
    expect(qcFailed.subtitles.available).toBe(false)
    expect(qcFailed.issues[0].tone).toBe('danger')
    expect(qcFailed.issues[0].detailsText).toContain('deliverable')
    expect(qcFailed.previewBlockReason).toContain('DELIVERY_QC_FAILED')
    expect(qcFailed.exportBlockReason).toContain('DELIVERY_QC_FAILED')

    const rejected = buildDeliveryPanelModel(inspection({
      status: 'rejected',
      ready: false,
      previewable: false,
      exportable: false,
      approvalStatus: 'rejected',
    }))
    expect(rejected.statusTone).toBe('danger')
    expect(rejected.approvalLabel).toBe('审批已拒绝')
    expect(rejected.exportBlockReason).toContain('被拒绝')

    const stale = buildDeliveryPanelModel(inspection({
      status: 'stale',
      ready: false,
      previewable: false,
      exportable: false,
      issues: [{ code: 'DELIVERY_STALE', message: '项目输入已变化', blocking: true, details: { reason: 'input_changed' } }],
    }))
    expect(stale.statusTone).toBe('warning')
    expect(stale.exportBlockReason).toContain('DELIVERY_STALE')
    expect(stale.issues[0].detailsText).toContain('input_changed')

    const empty = buildDeliveryPanelModel(inspection({
      status: 'not_ready',
      ready: false,
      previewable: false,
      exportable: false,
      compose: null,
      video: null,
      audio: null,
      subtitles: null,
      cover: null,
      exports: [],
      libraryImports: [],
      issues: [],
    }))
    expect(empty.statusLabel).toBe('尚未生成成片')
    expect(empty.previewBlockReason).toContain('尚未检测到可交付成片')
    expect(empty.composeRows).toEqual([])
    expect(empty.video.emptyText).toContain('尚未检测到可交付成片')
    expect(empty.exports).toEqual([])
  })

  it('formats bytes, seconds, cue ranges and hashes defensively', () => {
    expect(formatDeliveryBytes(0)).toBe('0 B')
    expect(formatDeliveryBytes(1536)).toBe('1.5 KB')
    expect(formatDeliveryBytes(2048 * 1024)).toBe('2.00 MB')
    expect(formatDeliveryBytes(-1)).toBe('未知大小')
    expect(formatDeliverySeconds(65.9)).toBe('1:05')
    expect(formatDeliverySeconds(Number.NaN)).toBe('未知时长')
    expect(formatDeliveryCueRange(1500, 65000)).toBe('00:01.500 → 01:05.000')
    expect(shortDeliveryHash('a'.repeat(64))).toBe('aaaaaaaaaaaa…aaaa')
    expect(shortDeliveryHash(null)).toBe('—')
  })

  it('maps delivery Host errors to actionable Chinese messages', () => {
    const qc = describeOpenMontageError(new HostError('成片质检未通过', 409, 'DELIVERY_QC_FAILED'))
    expect(qc.title).toContain('质检未通过')
    expect(qc.hint).toContain('不会被标记完成')
    const approval = describeOpenMontageError(new HostError('待审批', 409, 'DELIVERY_APPROVAL_REQUIRED'))
    expect(approval.title).toContain('审批')
    expect(approval.requiresRefresh).toBe(true)
    const stale = describeOpenMontageError(new HostError('成片已过期', 409, 'DELIVERY_STALE'))
    expect(stale.title).toBe('成片已过期')
    const zip = describeOpenMontageError(new HostError('ZIP 无效', 422, 'DELIVERY_ZIP_INVALID'))
    expect(zip.title).toContain('ZIP')
    const conflict = describeOpenMontageError(new HostError('冲突', 409, 'IDEMPOTENCY_CONFLICT'))
    expect(conflict.title).toContain('重复请求')
  })
})
