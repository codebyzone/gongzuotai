import {
  openMontageDeliveryDownloadUrl,
  openMontageDeliveryMediaUrl,
  type OpenMontageDeliveryInspection,
  type OpenMontageDeliveryIssue,
  type OpenMontageDeliverableKind,
} from '../hostClient'
import { redactSensitiveText } from './openmontageRedaction'

export type DeliveryTone = 'success' | 'warning' | 'danger' | 'info' | 'muted'

export const DELIVERY_DELIVERABLES: readonly OpenMontageDeliverableKind[] = ['video', 'subtitles', 'cover', 'project_zip']

export const DELIVERY_LABELS: Record<string, string> = {
  video: '成片视频',
  audio: '配音音轨',
  subtitles: '字幕',
  cover: '封面',
  project_zip: '项目 ZIP',
}

export const DELIVERY_MEDIA_KIND_LABELS: Record<string, string> = {
  video: '成片视频',
  audio: '配音音轨',
  subtitles: '字幕',
  cover: '封面',
  project_zip: '项目 ZIP',
}

const STATUS_VIEW: Record<string, { label: string; tone: DeliveryTone; summary: string }> = {
  ready: { label: '已验证，可预览导出', tone: 'success', summary: '成片质检与人工审批均已通过，输入未过期，可安全预览、导出并导入素材库。' },
  pending_approval: { label: '待审批', tone: 'warning', summary: '成片可预览，但导出与导入素材库前必须先完成人工审批。' },
  qc_failed: { label: '质检未通过', tone: 'danger', summary: '失败质检的产物不会被标记完成，也不会允许预览、导出或导入素材库。' },
  rejected: { label: '审批已拒绝', tone: 'danger', summary: '被拒绝的成片不可预览、导出或导入素材库，请修改后重新生成。' },
  stale: { label: '成片已过期', tone: 'warning', summary: '项目设置或上游输入已变化，当前成片不可预览或导出，请重新渲染并审批。' },
  stage_not_succeeded: { label: '阶段未成功', tone: 'warning', summary: '成片阶段尚未成功完成，暂时不能预览或导出。' },
  blocked: { label: '交付受阻', tone: 'danger', summary: '当前项目状态阻止成片交付，请检查问题列表并刷新项目。' },
  not_ready: { label: '尚未生成成片', tone: 'muted', summary: '尚未检测到可交付成片，请先完成剪辑渲染、质检与审批。' },
}

const APPROVAL_VIEW: Record<string, { label: string; tone: DeliveryTone }> = {
  not_required: { label: '无需审批', tone: 'muted' },
  pending: { label: '待人工审批', tone: 'warning' },
  approved: { label: '已审批通过', tone: 'success' },
  rejected: { label: '审批已拒绝', tone: 'danger' },
}

const DELIVERABLE_HINTS: Record<OpenMontageDeliverableKind, string> = {
  video: 'MP4 成片视频',
  subtitles: 'SRT 字幕文件',
  cover: 'PNG 封面图',
  project_zip: '项目 ZIP（含清单与全部交付物）',
}

export function formatDeliveryBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知大小'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function shortDeliveryHash(hash: string | null | undefined): string {
  if (!hash) return '—'
  const safe = redactSensitiveText(hash)
  return safe.length > 16 ? `${safe.slice(0, 12)}…${safe.slice(-4)}` : safe
}

export function formatDeliverySeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '未知时长'
  const whole = Math.floor(seconds)
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

export function formatDeliveryCueRange(startMs: number, endMs: number): string {
  const format = (ms: number) => {
    if (!Number.isFinite(ms) || ms < 0) return '00:00.000'
    const total = Math.floor(ms)
    const minutes = Math.floor(total / 60000)
    const seconds = Math.floor((total % 60000) / 1000)
    const millis = total % 1000
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
  }
  return `${format(startMs)} → ${format(endMs)}`
}

export interface DeliveryFactRow {
  key: string
  label: string
  value: string
}

export interface DeliveryMediaModel {
  available: boolean
  label: string
  url: string | null
  downloadUrl: string | null
  summary: string
  metaRows: DeliveryFactRow[]
  emptyText: string
}

export interface DeliveryCueRow {
  key: string
  index: number
  rangeText: string
  text: string
}

export interface DeliverySubtitleModel extends DeliveryMediaModel {
  cueRows: DeliveryCueRow[]
  cueSummary: string
}

export interface DeliveryIssueRow {
  key: string
  code: string
  message: string
  tone: DeliveryTone
  blockingLabel: string
  detailsText: string | null
}

export interface DeliveryExportRow {
  key: string
  deliverableLabel: string
  formatLabel: string
  fileName: string
  sizeText: string
  shaShort: string
  createdAt: string
  downloadUrl: string | null
  downloadAvailable: boolean
  duplicateLabel: string | null
  composeLabel: string
}

export interface DeliveryLibraryRow {
  key: string
  kindLabel: string
  name: string
  sizeText: string
  shaShort: string
  sourceLabel: string
  tagsLabel: string
  createdAt: string
}

export interface DeliveryStatModel {
  key: string
  label: string
  value: string
  note: string
  tone: DeliveryTone
}

export interface DeliveryPanelModel {
  projectId: string
  title: string
  pipeline: string
  statusLabel: string
  statusTone: DeliveryTone
  statusSummary: string
  approvalLabel: string
  approvalTone: DeliveryTone
  ready: boolean
  previewable: boolean
  exportable: boolean
  previewLabel: string
  previewTone: DeliveryTone
  exportLabel: string
  exportTone: DeliveryTone
  previewBlockReason: string | null
  exportBlockReason: string | null
  importBlockReason: string | null
  issues: DeliveryIssueRow[]
  composeRows: DeliveryFactRow[]
  video: DeliveryMediaModel
  audio: DeliveryMediaModel
  subtitles: DeliverySubtitleModel
  cover: DeliveryMediaModel
  exports: DeliveryExportRow[]
  libraryImports: DeliveryLibraryRow[]
  stats: DeliveryStatModel[]
  exportSummary: string
  librarySummary: string
  mediaNote: string
}

function issueText(issue: OpenMontageDeliveryIssue): string {
  return redactSensitiveText(issue.message)
}

function firstBlockingReason(issues: OpenMontageDeliveryIssue[]): string | null {
  const blocking = issues.find((issue) => issue.blocking)
  if (!blocking) return null
  return `${blocking.code}：${issueText(blocking)}`
}

function statusDefaultBlockReason(status: string): string {
  return STATUS_VIEW[status]?.summary ?? '当前成片状态不允许此操作，请刷新项目确认最新状态。'
}

function issueRows(issues: OpenMontageDeliveryIssue[]): DeliveryIssueRow[] {
  return issues.map((issue, index) => {
    const details = issue.details && Object.keys(issue.details).length > 0 ? JSON.stringify(issue.details) : null
    return {
      key: `${issue.code}-${index}`,
      code: issue.code,
      message: issueText(issue),
      tone: issue.blocking ? 'danger' : 'warning',
      blockingLabel: issue.blocking ? '阻塞交付' : '提示',
      detailsText: details ? redactSensitiveText(details) : null,
    }
  })
}

function buildMedia(
  inspection: OpenMontageDeliveryInspection,
  kind: 'video' | 'audio' | 'cover',
): DeliveryMediaModel {
  const projectId = inspection.projectId
  const previewable = inspection.previewable
  if (kind === 'video') {
    const video = inspection.video
    const available = Boolean(previewable && video)
    return {
      available,
      label: DELIVERY_LABELS.video,
      url: available ? openMontageDeliveryMediaUrl(projectId, 'video') : null,
      downloadUrl: available ? openMontageDeliveryMediaUrl(projectId, 'video', { download: true }) : null,
      summary: video
        ? `${video.width}×${video.height} · ${video.fps} fps · ${formatDeliverySeconds(video.durationSeconds)}`
        : '尚未生成成片视频',
      metaRows: video
        ? [
            { key: 'resolution', label: '分辨率', value: `${video.width}×${video.height}` },
            { key: 'fps', label: '帧率', value: `${video.fps} fps` },
            { key: 'duration', label: '时长', value: `${formatDeliverySeconds(video.durationSeconds)}（${video.durationSeconds.toFixed(2)} 秒）` },
            { key: 'codec', label: '编码', value: `${video.videoCodec} / ${video.audioCodec || (video.hasAudio ? '音频' : '无音频')}` },
            { key: 'size', label: '大小', value: formatDeliveryBytes(video.sizeBytes) },
            { key: 'sha', label: 'SHA-256', value: shortDeliveryHash(video.sha256) },
          ]
        : [],
      emptyText: previewable ? '尚未生成成片视频，完成剪辑渲染后即可在此预览。' : statusDefaultBlockReason(inspection.status),
    }
  }
  if (kind === 'audio') {
    const audio = inspection.audio
    const available = Boolean(previewable && audio)
    return {
      available,
      label: DELIVERY_LABELS.audio,
      url: available ? openMontageDeliveryMediaUrl(projectId, 'audio') : null,
      downloadUrl: available ? openMontageDeliveryMediaUrl(projectId, 'audio', { download: true }) : null,
      summary: audio
        ? `${formatDeliverySeconds(audio.durationSeconds)} · ${audio.sampleRate} Hz · ${audio.channels} 声道`
        : '尚未检测到配音音轨',
      metaRows: audio
        ? [
            { key: 'duration', label: '时长', value: formatDeliverySeconds(audio.durationSeconds) },
            { key: 'rate', label: '采样率', value: `${audio.sampleRate} Hz` },
            { key: 'channels', label: '声道', value: String(audio.channels) },
            { key: 'size', label: '大小', value: formatDeliveryBytes(audio.sizeBytes) },
            { key: 'sha', label: 'SHA-256', value: shortDeliveryHash(audio.sha256) },
          ]
        : [],
      emptyText: previewable ? '成片未包含配音音轨。' : statusDefaultBlockReason(inspection.status),
    }
  }
  const cover = inspection.cover
  const available = Boolean(previewable && cover)
  return {
    available,
    label: DELIVERY_LABELS.cover,
    url: available ? openMontageDeliveryMediaUrl(projectId, 'cover') : null,
    downloadUrl: available ? openMontageDeliveryMediaUrl(projectId, 'cover', { download: true }) : null,
    summary: cover ? `${cover.width}×${cover.height} · ${formatDeliveryBytes(cover.sizeBytes)}` : '尚未生成封面',
    metaRows: cover
      ? [
          { key: 'resolution', label: '分辨率', value: `${cover.width}×${cover.height}` },
          { key: 'size', label: '大小', value: formatDeliveryBytes(cover.sizeBytes) },
          { key: 'sha', label: 'SHA-256', value: shortDeliveryHash(cover.sha256) },
        ]
      : [],
    emptyText: previewable ? '尚未生成封面图，可通过导出生成真实封面帧。' : statusDefaultBlockReason(inspection.status),
  }
}

function buildSubtitles(inspection: OpenMontageDeliveryInspection): DeliverySubtitleModel {
  const subtitles = inspection.subtitles
  const available = Boolean(inspection.previewable && subtitles)
  const cues = subtitles?.cues ?? []
  return {
    available,
    label: DELIVERY_LABELS.subtitles,
    url: available ? openMontageDeliveryMediaUrl(inspection.projectId, 'subtitles') : null,
    downloadUrl: available ? openMontageDeliveryMediaUrl(inspection.projectId, 'subtitles', { download: true }) : null,
    summary: subtitles ? `${subtitles.cueCount} 条字幕 · ${formatDeliveryBytes(subtitles.sizeBytes)}` : '尚未生成字幕',
    metaRows: subtitles
      ? [
          { key: 'format', label: '格式', value: 'SRT' },
          { key: 'cues', label: '字幕条数', value: String(subtitles.cueCount) },
          { key: 'size', label: '大小', value: formatDeliveryBytes(subtitles.sizeBytes) },
          { key: 'sha', label: 'SHA-256', value: shortDeliveryHash(subtitles.sha256) },
        ]
      : [],
    emptyText: available ? '字幕文件暂无字幕条目。' : statusDefaultBlockReason(inspection.status),
    cueSummary: subtitles ? `共 ${cues.length} 条预览字幕` : '暂无可预览字幕',
    cueRows: cues.map((cue) => ({
      key: `${cue.index}-${cue.startMs}-${cue.endMs}`,
      index: cue.index,
      rangeText: formatDeliveryCueRange(cue.startMs, cue.endMs),
      text: redactSensitiveText(cue.text),
    })),
  }
}

export function buildDeliveryPanelModel(inspection: OpenMontageDeliveryInspection): DeliveryPanelModel {
  const statusView = STATUS_VIEW[inspection.status] ?? {
    label: inspection.status,
    tone: 'muted' as DeliveryTone,
    summary: '成片状态未知，请刷新项目确认最新状态。',
  }
  const approvalView = APPROVAL_VIEW[inspection.approvalStatus] ?? { label: inspection.approvalStatus, tone: 'muted' as DeliveryTone }
  const previewBlockReason = inspection.previewable ? null : firstBlockingReason(inspection.issues) ?? statusDefaultBlockReason(inspection.status)
  const exportBlockReason = inspection.exportable ? null : firstBlockingReason(inspection.issues) ?? statusDefaultBlockReason(inspection.status)
  const importBlockReason = inspection.exportable ? null : firstBlockingReason(inspection.issues) ?? statusDefaultBlockReason(inspection.status)
  const compose = inspection.compose
  const composeRows: DeliveryFactRow[] = compose
    ? [
        { key: 'artifact', label: '成片产物', value: compose.artifactId },
        { key: 'revision', label: '成片修订', value: `r${compose.composeRevision}` },
        { key: 'bundle', label: '交付包 hash', value: shortDeliveryHash(compose.bundleHash) },
        { key: 'runtime', label: '渲染运行时', value: `${compose.renderRuntime} / ${compose.rendererFamily}` },
        { key: 'qc', label: '成片质检', value: compose.qcPassed ? '已通过' : '未通过' },
        { key: 'stage', label: '阶段状态', value: compose.stageStatus ? `${compose.stageStatus}${compose.stageRevision !== null ? ` (r${compose.stageRevision})` : ''}` : '未知' },
        { key: 'fresh', label: '输入一致性', value: compose.inputHashFresh ? '输入未变化' : '输入已变化' },
        { key: 'checkpoint', label: '检查点校验', value: compose.checkpointHashMatched ? '一致' : '不一致' },
      ]
    : []

  const video = buildMedia(inspection, 'video')
  const audio = buildMedia(inspection, 'audio')
  const cover = buildMedia(inspection, 'cover')
  const subtitles = buildSubtitles(inspection)

  const exports: DeliveryExportRow[] = inspection.exports.map((item) => ({
    key: item.id,
    deliverableLabel: DELIVERY_LABELS[item.deliverable] ?? item.deliverable,
    formatLabel: item.format.toUpperCase(),
    fileName: item.fileName,
    sizeText: formatDeliveryBytes(item.sizeBytes),
    shaShort: shortDeliveryHash(item.sha256),
    createdAt: item.createdAt,
    downloadUrl: item.downloadAvailable ? openMontageDeliveryDownloadUrl(inspection.projectId, item.id) : null,
    downloadAvailable: item.downloadAvailable,
    duplicateLabel: item.duplicate ? '幂等命中' : null,
    composeLabel: `r${item.composeRevision} · ${shortDeliveryHash(item.bundleHash)}`,
  }))

  const libraryImports: DeliveryLibraryRow[] = inspection.libraryImports.map((item) => ({
    key: item.id,
    kindLabel: DELIVERY_MEDIA_KIND_LABELS[item.kind] ?? item.kind,
    name: item.name,
    sizeText: formatDeliveryBytes(item.sizeBytes),
    shaShort: shortDeliveryHash(item.contentSha256),
    sourceLabel: item.sourceType
      ? `${item.sourceType} · r${item.sourceRevision ?? '?'} · ${item.sourceDeliverable ?? '未知交付项'}`
      : '未知来源',
    tagsLabel: item.tags.length > 0 ? item.tags.join('、') : '无标签',
    createdAt: item.createdAt,
  }))

  const previewCount = [video.available, audio.available, cover.available, subtitles.available].filter(Boolean).length
  const stats: DeliveryStatModel[] = [
    {
      key: 'status',
      label: '成片验证状态',
      value: statusView.label,
      note: inspection.ready ? '质检、审批与输入校验全部通过' : '未通过验证的成片不会被误标为可交付',
      tone: statusView.tone,
    },
    {
      key: 'approval',
      label: '人工审批',
      value: approvalView.label,
      note: inspection.approvalStatus === 'pending' ? '可预览，需批准后才能导出与入库' : '审批状态来自 Host 权威记录',
      tone: approvalView.tone,
    },
    {
      key: 'media',
      label: '可预览产物',
      value: `${previewCount} / 4 类`,
      note: '视频、配音、封面与字幕均通过 Host 认证媒体路由读取',
      tone: inspection.previewable ? (previewCount > 0 ? 'info' : 'muted') : 'warning',
    },
    {
      key: 'exports',
      label: '已验证导出 / 素材库',
      value: `${inspection.exports.length} / ${inspection.libraryImports.length}`,
      note: '导出文件与素材库副本均按内容 hash 去重并可校验',
      tone: inspection.exportable ? 'success' : 'muted',
    },
  ]

  return {
    projectId: inspection.projectId,
    title: redactSensitiveText(inspection.title),
    pipeline: inspection.pipeline,
    statusLabel: statusView.label,
    statusTone: statusView.tone,
    statusSummary: statusView.summary,
    approvalLabel: approvalView.label,
    approvalTone: approvalView.tone,
    ready: inspection.ready,
    previewable: inspection.previewable,
    exportable: inspection.exportable,
    previewLabel: inspection.previewable ? '允许预览' : '禁止预览',
    previewTone: inspection.previewable ? 'success' : 'danger',
    exportLabel: inspection.exportable ? '允许导出与入库' : '禁止导出与入库',
    exportTone: inspection.exportable ? 'success' : 'danger',
    previewBlockReason,
    exportBlockReason,
    importBlockReason,
    issues: issueRows(inspection.issues),
    composeRows,
    video,
    audio,
    subtitles,
    cover,
    exports,
    libraryImports,
    stats,
    exportSummary: DELIVERY_DELIVERABLES.map((item) => DELIVERABLE_HINTS[item]).join('、'),
    librarySummary: inspection.libraryImports.length > 0
      ? `已引用 ${inspection.libraryImports.length} 个素材库副本（只读源文件，不改变导出一致性）`
      : '尚未将会话成片导入素材库',
    mediaNote: '视频使用认证媒体路由流式播放并支持 Range 拖动定位；导出与素材库引用均基于已验证成片，不访问外部付费服务。',
  }
}
