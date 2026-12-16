import type {
  OpenMontageComposeResponse,
  OpenMontageEditResponse,
  OpenMontageSnapshot,
} from '../hostClient'
import { redactSensitiveText } from './openmontageRedaction'

export type ProductionTone = 'success' | 'warning' | 'danger' | 'info' | 'muted'

export interface ProductionFact {
  key: string
  label: string
  value: string
}

export interface ProductionSummary {
  statusLabel: string
  statusTone: ProductionTone
  approvalLabel: string
  approvalTone: ProductionTone
  summary: string
  facts: ProductionFact[]
  issues: string[]
  hashShort: string
}

export function postProductionStageBlockReason(
  snapshot: OpenMontageSnapshot,
  stageKey: 'edit' | 'compose',
): string | null {
  const label = stageKey === 'edit' ? '剪辑决策' : '渲染合成'
  const project = snapshot.project
  if (project.archivedAt) return `项目已归档，不能生成${label}`
  if (['running', 'cancelling', 'succeeded'].includes(project.status)) {
    return `项目状态「${project.status}」不能生成${label}`
  }
  if (project.status === 'queued' && snapshot.activeRun) {
    return `项目存在活跃运行，暂不能生成${label}`
  }
  const stageRecord = snapshot.stages
    .filter((item) => item.stageKey === stageKey)
    .sort((a, b) => b.stageRevision - a.stageRevision)[0]
  if (stageRecord && ['queued', 'running'].includes(stageRecord.status)) {
    return `${label}阶段仍在执行，暂不能重新生成`
  }
  return null
}

export function isMissingProductionArtifactError(cause: unknown): boolean {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause
    ? (cause as { code?: unknown }).code
    : null
  return code === 'EDIT_ARTIFACT_NOT_FOUND' || code === 'COMPOSE_ARTIFACT_NOT_FOUND'
}

export function productionApprovalView(status: string | null | undefined): { label: string; tone: ProductionTone } {
  switch (status) {
    case 'not_required':
      return { label: '无需审批', tone: 'muted' }
    case 'pending':
      return { label: '待人工审批', tone: 'warning' }
    case 'approved':
      return { label: '已审批通过', tone: 'success' }
    case 'rejected':
      return { label: '审批已拒绝', tone: 'danger' }
    default:
      return { label: '审批状态未知', tone: 'muted' }
  }
}

export function shortProductionHash(hash: string | null | undefined): string {
  if (!hash) return '—'
  const safe = redactSensitiveText(hash)
  return safe.length > 16 ? `${safe.slice(0, 12)}…${safe.slice(-4)}` : safe
}

export function formatProductionBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '未知大小'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatProductionSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '未知时长'
  const whole = Math.floor(seconds)
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readEditTotalSeconds(edit: OpenMontageEditResponse): number | null {
  const timeline = edit.timeline
  if (!timeline) return null
  const seconds = finiteNumber(timeline.totalSeconds)
  if (seconds !== null) return seconds
  const millis = finiteNumber(timeline.totalMs)
  if (millis !== null) return millis / 1000
  return null
}

export function buildEditSummary(edit: OpenMontageEditResponse): ProductionSummary {
  const approval = productionApprovalView(edit.approvalStatus)
  const totalSeconds = readEditTotalSeconds(edit)
  const facts: ProductionFact[] = [
    { key: 'revision', label: '剪辑修订', value: `r${edit.editDecisionsRevision}` },
    { key: 'cuts', label: '时间轴镜头', value: `${finiteNumber(edit.cutCount) ?? 0} 个` },
    { key: 'narration', label: '旁白分段', value: `${finiteNumber(edit.narrationSegmentCount) ?? 0} 段` },
    { key: 'music', label: '本地配乐', value: edit.musicUsed ? '已混入' : '未使用' },
    { key: 'runtime', label: '渲染运行时', value: edit.renderRuntime || '未记录' },
    { key: 'hash', label: '产物哈希', value: shortProductionHash(edit.artifactHash) },
  ]
  if (totalSeconds !== null) {
    facts.splice(3, 0, { key: 'duration', label: '剪辑总时长', value: `${totalSeconds.toFixed(2)} 秒` })
  }
  const pending = edit.approvalStatus === 'pending' || edit.approvalRequired === true
  return {
    statusLabel: pending ? '已生成，待审批' : '剪辑决策已生成',
    statusTone: pending ? 'warning' : 'success',
    approvalLabel: approval.label,
    approvalTone: approval.tone,
    summary: pending
      ? '剪辑决策已生成并固化时间轴、字幕与音轨，需完成人工审批后才能进入渲染合成。'
      : '剪辑决策已生成并固化时间轴、字幕与音轨，可继续执行本地渲染合成与成片质检。',
    facts,
    issues: [],
    hashShort: shortProductionHash(edit.artifactHash),
  }
}

export function extractComposeIssues(compose: OpenMontageComposeResponse): string[] {
  const found: string[] = []
  const push = (value: unknown) => {
    if (typeof value !== 'string') return
    const text = redactSensitiveText(value.trim())
    if (text && !found.includes(text)) found.push(text)
  }
  if (Array.isArray(compose.qc?.issues)) {
    for (const item of compose.qc.issues) push(item)
  }
  const review = compose.finalReview
  if (review && typeof review === 'object') {
    const raw = (review as Record<string, unknown>).issues_found
    if (Array.isArray(raw)) {
      for (const item of raw) push(item)
    }
  }
  return found.slice(0, 12)
}

export function buildComposeSummary(compose: OpenMontageComposeResponse): ProductionSummary {
  const approval = productionApprovalView(compose.approvalStatus)
  const passed = compose.qcPassed === true
  const output = compose.output
  const issues = extractComposeIssues(compose)
  const facts: ProductionFact[] = [
    { key: 'revision', label: '合成修订', value: `r${compose.composeRevision}` },
    { key: 'runtime', label: '渲染运行时', value: `${compose.renderRuntime || '—'} / ${compose.rendererFamily || '—'}` },
    { key: 'attempt', label: '渲染尝试', value: `第 ${finiteNumber(compose.attempt) ?? 1} 次` },
    { key: 'bundle', label: '成片包哈希', value: shortProductionHash(compose.bundleHash) },
  ]
  if (output) {
    const resolution = output.width && output.height ? `${output.width}×${output.height}` : '分辨率未知'
    const fps = finiteNumber(output.fps)
    const duration = finiteNumber(output.durationSeconds)
    const codecs = [output.videoCodec, output.audioCodec].filter((item): item is string => Boolean(item)).join(' / ')
    facts.push({
      key: 'output',
      label: '成片输出',
      value: `${resolution}${fps !== null ? ` · ${fps} fps` : ''}${duration !== null ? ` · ${formatProductionSeconds(duration)}` : ''}${codecs ? ` · ${codecs}` : ''} · ${formatProductionBytes(output.sizeBytes)}`,
    })
  }
  const pending = compose.approvalStatus === 'pending' || compose.approvalRequired === true
  return {
    statusLabel: passed ? (pending ? '质检通过，待审批' : '质检通过，渲染完成') : '质检未通过',
    statusTone: passed ? (pending ? 'warning' : 'success') : 'danger',
    approvalLabel: approval.label,
    approvalTone: approval.tone,
    summary: passed
      ? pending
        ? '渲染输出已通过技术质检，待人工审批后可在成片交付面板导出与入库。'
        : '渲染输出已通过技术质检，可在下方成片交付面板预览、导出并导入素材库。'
      : '渲染质检未通过，成片不会被标记为可交付，也不会允许预览或导出；请查看问题后修正并重新渲染。',
    facts,
    issues,
    hashShort: shortProductionHash(compose.bundleHash),
  }
}
